/**
 * 문서의 글에서 '무엇이 적혀 있나'만 뽑습니다 — '빠진 것'(missing.ts)이 헛알림을 내지 않도록 이름 뽑기(drift/mentions.ts)보다 느슨하게 봅니다.
 * 이름 뽑기는 코드 표시가 없는 주소, curl 의 https://… 주소, '예전에는' 이라고 적은 줄을 일부러 건너뜁니다. 그런 것도 문서에 적힌 것이므로
 * '문서에 없음'이라고 하면 틀립니다. 여기서 뽑은 것은 어긋남 판정에 쓰지 않습니다.
 *
 * 글은 담아 두지 않습니다. 같은 글(지문)은 한 번만 읽고 뽑은 것만 기억합니다(메모리에만, 정한 수까지).
 */
import type { Extractor, Scope } from '@ragdb/core'
import { isPastOrPlan } from '../drift/mentions.ts'
import { apiKey, partsOf } from '../drift/routes.ts'

export interface DocText {
  /** 변경 이력 · 회의록 · 계획. 주소와 환경 변수는 뽑지 않고 저장소 이름만 봅니다 */
  past: boolean
  /** 글이 길어 뒤를 보지 못함 */
  cut: boolean
  /** 적힌 주소(견줄 모양의 마디). 어림이라 문서가 주소를 적는지를 이것만으로 정하지 않습니다 */
  paths: string[][]
  /** 같은 문서의 앞 주소에 자리로 시작하는 뒷부분('/{id}')을 이어 본 것. 표 위에 앞머리만 한 번 적은 문서가 많습니다 */
  joined: string[][]
  /** '/admin/*' 처럼 아래를 통째로 적은 것(별표를 뗀 마디) */
  trees: string[][]
  /** 환경 변수일 수 있는 이름(소문자) */
  words: ReadonlySet<string>
  /** LOAN_DB_* 처럼 앞머리만 적은 것(소문자, 별표를 뗌) */
  heads: readonly string[]
  /** 이름이 그대로 적힌 저장소의 열쇠 · 띄어 쓰거나 붙여 쓴 것까지 */
  repos: ReadonlySet<string>
  nearRepos: ReadonlySet<string>
}

const TEXT_MAX = 2 * 1024 * 1024
const CACHE_MAX = 20_000
const READ_AT_ONCE = 16

const PLACE = /\{[^{}\n/]{1,60}\}+|<[^<>\n/]{1,60}>|(?<=\/):[\w가-힣]+/g
const RUN = /[\w.\-~:{}<>[\]$%@]*(?:\/[\w.\-~:{}<>[\]$%]*)+/g
/** 상대 경로의 첫 마디가 이것이면 주소가 아니라 파일의 자리입니다 */
const SOURCE_DIR = /^(?:\.|src|app|apps|lib|libs|docs?|tests?|packages|cmd|internal|pkg|node_modules|scripts|config|resources|main|java)/i
const FILE_TAIL = /\.[A-Za-z][A-Za-z0-9]{0,7}$/

/** 글에 적힌 주소. 'https://호스트/길' · '{{base}}/길' · '$BASE/길' 의 앞은 떼고 봅니다 */
export function pathsIn(text: string): string[][] {
  const out = new Map<string, string[]>()
  for (const found of text.replace(PLACE, (hit) => (hit.startsWith(':') ? ':x' : '{x}')).matchAll(RUN)) {
    let run = found[0].replace(/[.:~\-<[{$%]+$/, '')
    const host = /^(?:[A-Za-z][\w+]*:)?\/\/[^/]*/.exec(run)
    if (host !== null) run = run.slice(host[0].length)
    else if (/^(?:[{$<%]|[\w.-]+:\d|[\w-]+(?:\.[\w-]+)+\/)/.test(run)) run = run.slice(run.indexOf('/'))
    else if (!run.startsWith('/') && (SOURCE_DIR.test(run) || FILE_TAIL.test(run))) continue
    const key = apiKey(run)
    const parts = partsOf(key)
    if (parts.length > 0 && parts.length <= 20) out.set(key, parts)
  }
  return [...out.values()]
}

const JOIN_MAX = 60
export function joinedPaths(paths: readonly string[][]): string[][] {
  const tails = paths.filter((parts) => parts[0] === ':').slice(0, JOIN_MAX)
  const heads = paths.filter((parts) => parts[0] !== ':' && parts.every((part) => part !== ':')).slice(0, JOIN_MAX)
  return tails.flatMap((tail) => heads.map((head) => [...head, ...tail]))
}

/** '/admin/*' · '/api/admin/**' 처럼 아래를 통째로 말한 주소 */
export function treesIn(text: string): string[][] {
  return [...text.matchAll(/((?:\/[\w.-]+)+)\/\*/g)].map((found) => partsOf(apiKey(found[1] as string)))
}

const NAME_WORD = /[A-Z][A-Z0-9_]{2,}(?![a-z])|[A-Za-z][A-Za-z0-9]*_\w*/g
const DOTTED = /[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+/g

/** 저장소 이름에서 견줄 열쇠: 소문자로, 기호를 걷은 것. 한글이 든 이름은 그대로 */
export const repoKey = (name: string): string => name.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '')

/** 글에 적힌 저장소 이름. names 는 이름(적힌 모양) → 열쇠 */
export function reposIn(text: string, names: ReadonlyMap<string, string>): { repos: Set<string>; near: Set<string> } {
  const repos = new Set<string>()
  const near = new Set<string>()
  const wanted = new Set(names.values())
  if (wanted.size === 0) return { repos, near }
  const lower = text.normalize('NFC').toLowerCase()
  // 영문 낱말을 넷까지 이어 붙여 견줍니다(loan-api · Loan API · loan_api · LoanApi). 이름마다 글을 훑지 않습니다.
  const words = [...lower.matchAll(/[a-z0-9]+/g)].map((found) => ({ text: found[0], from: found.index ?? 0, to: (found.index ?? 0) + found[0].length }))
  for (let at = 0; at < words.length; at += 1) {
    let joined = ''
    for (let next = at; next < Math.min(words.length, at + 6); next += 1) {
      const word = words[next] as (typeof words)[number]
      if (next > at && word.from - (words[next - 1] as (typeof words)[number]).to > 1) break
      joined += word.text
      if (!wanted.has(joined)) continue
      near.add(joined)
      const { from } = words[at] as (typeof words)[number]
      // 다른 이름의 일부가 아니어야 합니다: loan-api-v2 · old-loan-api · loan-api.library.example 은 loan-api 가 아닙니다(loan-api.git 은 맞습니다).
      const around = !/[\w.-]$/.test(lower.slice(Math.max(0, from - 1), from)) && !/^(?:[-_]\w|\.(?!git\b)\w|\w)/.test(lower.slice(word.to, word.to + 5))
      if (names.get(lower.slice(from, word.to)) === joined && around) repos.add(joined)
    }
  }
  for (const [name, key] of names) {
    if (!/[^\x20-\x7e]/.test(name)) continue
    const found = lower.indexOf(name)
    if (found < 0) continue
    near.add(key)
    if (found === 0 || !/[\p{L}\p{N}]/u.test(lower[found - 1] as string)) repos.add(key)
  }
  return { repos, near }
}

export function readDocText(path: string, text: string, names: ReadonlyMap<string, string>): DocText {
  const body = text.slice(0, TEXT_MAX)
  const past = isPastOrPlan(path, body)
  const { repos, near } = reposIn(`${path.slice(path.lastIndexOf('/') + 1)}\n${body}`, names)
  const words = new Set<string>()
  if (!past) {
    for (const found of body.matchAll(NAME_WORD)) words.add(found[0].toLowerCase())
    // 설정 열쇠로 적은 것도 적은 것입니다(loan.db.url ↔ LOAN_DB_URL).
    for (const found of body.matchAll(DOTTED)) if (found[0].length <= 100) words.add(found[0].toLowerCase().replace(/[.-]/g, '_'))
  }
  const paths = past ? [] : pathsIn(body)
  return { past, cut: text.length > TEXT_MAX, paths, joined: joinedPaths(paths), trees: past ? [] : treesIn(body), words, heads: past ? [] : [...new Set([...body.matchAll(/\b([A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*)\*/g)].map((found) => (found[1] as string).toLowerCase()))], repos, nearRepos: near }
}

export interface DocTexts {
  /** 자료 ID → 뽑은 것. 글을 읽지 못한 문서는 들지 않습니다 */
  of(scope: Scope, docs: ReadonlyArray<{ id: string; path: string; sha256: string }>, names: ReadonlyMap<string, string>): Promise<Map<string, DocText>>
}

export function createDocTexts(extractor: Pick<Extractor, 'readText'>): DocTexts {
  const cache = new Map<string, DocText>()
  let stamp = ''
  return {
    async of(scope, docs, names) {
      // 저장소가 늘거나 이름이 바뀌면 다시 읽습니다(뽑은 것에 저장소 이름이 들어 있습니다).
      const now = [...names.keys()].sort().join('\n')
      if (now !== stamp) {
        cache.clear()
        stamp = now
      }
      const out = new Map<string, DocText>()
      const left: Array<{ id: string; path: string; sha256: string; key: string }> = []
      for (const doc of docs) {
        const key = `${doc.sha256}\n${doc.path}`
        const have = cache.get(key)
        if (have === undefined) left.push({ ...doc, key })
        else out.set(doc.id, have)
      }
      for (let at = 0; at < left.length; at += READ_AT_ONCE) {
        await Promise.all(
          left.slice(at, at + READ_AT_ONCE).map(async (doc) => {
            const read = await extractor.readText(scope, doc.sha256)
            if (read.status !== 'ok') return
            const made = readDocText(doc.path, read.value.text, names)
            out.set(doc.id, made)
            if (now !== stamp) return
            if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string)
            cache.set(doc.key, made)
          }),
        )
      }
      return out
    },
  }
}
