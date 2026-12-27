/**
 * 발췌 — 읽어 낸 글(원문)에서 질의가 맞은 자리를 다시 찾아 잘라 냅니다.
 *
 * 색인에는 토큰만 있고 글은 없습니다(search.db 는 글을 보관하지 않습니다). 그래서 검색 결과로 뽑힌 자료의 글을
 * 색인과 같은 토큰화로 한 번 더 훑어, 질의의 구가 이어진 자리를 원문의 글자 위치로 돌려줍니다.
 *
 * 발췌 하나는 맞은 자리가 든 줄입니다. 줄이 길면 맞은 자리 둘레만 자릅니다. 줄 앞의 들여쓰기는 뗍니다.
 * 위치(start)는 NFC 로 정규화한 글 전체 기준의 UTF-16 위치이고, 줄 번호(line)는 발췌가 시작하는 줄입니다(1부터).
 */
import type { SearchSnippet } from '@ragdb/core'
import type { QueryPhrase, QueryTerm } from './query.ts'
import { scanTokens, type Token } from './tokenizer.ts'

/** 자료 하나에 붙이는 발췌 수 */
export const MAX_SNIPPETS = 3
/** 발췌 하나의 길이 상한(글자) */
export const MAX_SNIPPET_CHARS = 160
/** 맞은 자리를 찾느라 훑는 글의 길이 상한. 이 뒤에서만 맞은 자료는 발췌 없이 나옵니다 */
export const SNIPPET_SCAN_CHARS = 2_000_000
/** 맞은 자리를 모으는 창의 수 상한(질의의 낱말이 본문에 끝내 없을 때 끝없이 모으지 않게) */
const MAX_WINDOWS = 64

interface Window {
  start: number
  end: number
  /** 맞은 자리(글 전체 기준) */
  matches: Array<[number, number]>
  /** 이 창에서 맞은 질의 낱말의 번호 */
  terms: Set<number>
}

interface FlatPhrase {
  term: number
  phrase: QueryPhrase
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/** 맞은 자리 [from, to) 둘레의 발췌 범위를 정합니다 */
function windowAround(text: string, from: number, to: number): [number, number] {
  let lineStart = text.lastIndexOf('\n', from - 1) + 1
  let lineEnd = text.indexOf('\n', to)
  if (lineEnd === -1) lineEnd = text.length
  if (lineEnd > to && text.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1
  // 들여쓰기는 뗍니다.
  while (lineStart < from && (text[lineStart] === ' ' || text[lineStart] === '\t')) lineStart += 1
  if (lineEnd - lineStart <= MAX_SNIPPET_CHARS) return [lineStart, lineEnd]

  const room = Math.max(0, MAX_SNIPPET_CHARS - (to - from))
  let start = Math.max(lineStart, from - Math.floor(room / 3))
  let end = Math.min(lineEnd, start + MAX_SNIPPET_CHARS)
  start = Math.max(lineStart, Math.min(start, end - MAX_SNIPPET_CHARS))
  // 대리 쌍의 가운데를 끊지 않습니다.
  if (start > 0 && isLowSurrogate(text.charCodeAt(start)) && isHighSurrogate(text.charCodeAt(start - 1))) start += 1
  if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))) end -= 1
  return [start, Math.max(end, start)]
}

/** 최근 토큰의 끝이 구와 맞는지 보고, 맞으면 원문의 범위를 돌려줍니다 */
function matchAtTail(recent: readonly Token[], phrase: QueryPhrase): [number, number] | null {
  const size = phrase.terms.length
  if (recent.length < size) return null
  const offset = recent.length - size
  const lastToken = recent[recent.length - 1] as Token
  const lastTerm = phrase.terms[size - 1] as string
  if (phrase.prefix ? !lastToken.term.startsWith(lastTerm) : lastToken.term !== lastTerm) return null
  for (let at = 0; at + 1 < size; at += 1) {
    if ((recent[offset + at] as Token).term !== phrase.terms[at]) return null
  }
  let start = lastToken.start
  let end = phrase.headOnly ? Math.min(lastToken.end, lastToken.start + lastTerm.length) : lastToken.end
  for (let at = 0; at + 1 < size; at += 1) {
    const token = recent[offset + at] as Token
    if (token.start < start) start = token.start
    if (token.end > end) end = token.end
  }
  return [start, end]
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Array<[number, number]> = []
  for (const [start, end] of sorted) {
    const previous = merged[merged.length - 1]
    if (previous !== undefined && start <= previous[1]) previous[1] = Math.max(previous[1], end)
    else merged.push([start, end])
  }
  return merged
}

/**
 * 글에서 질의가 맞은 자리를 찾아 발췌를 만듭니다. 글은 NFC 여야 합니다.
 * 질의의 낱말마다 적어도 하나씩 보이도록 고르고, 남는 자리는 앞에서부터 채웁니다.
 */
export function buildSnippets(text: string, terms: readonly QueryTerm[], maxSnippets: number = MAX_SNIPPETS): SearchSnippet[] {
  if (terms.length === 0 || text === '' || maxSnippets <= 0) return []
  const phrases: FlatPhrase[] = terms.flatMap((term, index) => term.alternatives.map((phrase) => ({ term: index, phrase })))
  const longest = phrases.reduce((size, flat) => Math.max(size, flat.phrase.terms.length), 1)
  const scanned = text.length > SNIPPET_SCAN_CHARS ? text.slice(0, SNIPPET_SCAN_CHARS) : text

  const windows: Window[] = []
  const covered = new Set<number>()
  const recent: Token[] = []
  scanTokens(scanned, (token) => {
    recent.push(token)
    if (recent.length > longest) recent.shift()
    for (const flat of phrases) {
      const found = matchAtTail(recent, flat.phrase)
      if (found === null) continue
      covered.add(flat.term)
      const current = windows[windows.length - 1]
      if (current !== undefined && found[0] >= current.start && found[1] <= current.end) {
        current.matches.push(found)
        current.terms.add(flat.term)
      } else {
        const [start, end] = windowAround(text, found[0], found[1])
        // 맞은 자리가 상한보다 길면 창이 맞은 자리의 앞부분만 담습니다.
        windows.push({ start, end, matches: [found], terms: new Set([flat.term]) })
      }
    }
    // 낱말마다 하나씩 찾았고 창이 넉넉하면 그만 훑습니다.
    if (windows.length > maxSnippets && covered.size === terms.length) return false
    return windows.length < MAX_WINDOWS
  })
  if (windows.length === 0) return []

  // 낱말마다 그 낱말이 처음 나온 창을 먼저 고르고, 남는 자리는 앞에서부터 채웁니다.
  const chosen = new Set<Window>()
  for (let term = 0; term < terms.length && chosen.size < maxSnippets; term += 1) {
    if ([...chosen].some((window) => window.terms.has(term))) continue
    const first = windows.find((window) => window.terms.has(term))
    if (first !== undefined) chosen.add(first)
  }
  for (const window of windows) {
    if (chosen.size >= maxSnippets) break
    chosen.add(window)
  }

  const ordered = [...chosen].sort((a, b) => a.start - b.start)
  const snippets: SearchSnippet[] = []
  let line = 1
  let counted = 0
  for (const window of ordered) {
    for (let at = text.indexOf('\n', counted); at !== -1 && at < window.start; at = text.indexOf('\n', at + 1)) line += 1
    counted = window.start
    const matches = mergeRanges(
      window.matches
        .map(([start, end]): [number, number] => [Math.max(start, window.start) - window.start, Math.min(end, window.end) - window.start])
        .filter(([start, end]) => end > start),
    )
    snippets.push({ text: text.slice(window.start, window.end), matches, start: window.start, line })
  }
  return snippets
}
