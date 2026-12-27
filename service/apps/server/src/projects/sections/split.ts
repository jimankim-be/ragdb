/**
 * 문서를 절로 나누고, 절마다 적힌 이름을 뽑습니다(순수 함수).
 *
 * 절은 제목 하나부터 다음 제목 앞까지입니다. 제목으로 보는 것은 ../section.ts 와 같습니다(split.test.ts 가 견줍니다).
 * 이름은 절의 글만 떼어 뽑지 않습니다: '## 앞으로 할 것' 아래의 ### 절에서 이름이 되살아나지 않게, 앞의 제목을 이름만 지워 앞에 붙입니다.
 */
import { createHash } from 'node:crypto'
import { extractMentions, type Mention } from '../../drift/mentions.ts'
import { plainLine } from '../../plain-line.ts'
import { hasSections } from '../section.ts'
import type { Section } from './types.ts'

const TITLE_MAX = 120
/** 제목의 줄에서 읽는 글자 */
const RAW_MAX = 1000
/** 이보다 짧은 절은 글만으로는 다른 절과 구분되지 않아 제목의 길을 함께 봅니다 */
const SHORT_BODY = 40

export interface CutSection extends Section {
  /** 이 절의 앞에서 아직 끝나지 않은 제목들. 이름은 지웠습니다 */
  above: readonly string[]
  /** 주석을 지운 이 절의 줄들 */
  lines: readonly string[]
}

function plainTitle(raw: string): string {
  const text = raw
    .slice(0, RAW_MAX)
    .replace(/\s+#+\s*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`+/g, '')
  return plainLine(text, TITLE_MAX)
}

/** 줄의 수를 지키며 <!-- --> 를 지웁니다 */
function withoutHidden(text: string): string {
  let out = ''
  let at = 0
  for (;;) {
    const open = text.indexOf('<!--', at)
    const close = open < 0 ? -1 : text.indexOf('-->', open + 4)
    if (close < 0) return out + text.slice(at)
    out += text.slice(at, open) + text.slice(open, close + 3).replace(/[^\n]/g, ' ')
    at = close + 3
  }
}

/** 지난 일 · 할 일의 절인지는 그대로 알아보면서 이름은 뽑히지 않는 꼴 */
const withoutNames = (heading: string): string => heading.toLowerCase().replace(/_/g, '0').replace(/[^\p{L}\p{N}\s#]/gu, ',')

/** # 제목. 빈칸이 길게 이어진 줄에서 되짚지 않게, 표시만 정규식으로 보고 나머지는 잘라 봅니다 */
function atxOf(line: string): { level: number; raw: string } | null {
  const mark = /^\s{0,3}(#{1,6})\s/.exec(line)
  if (mark === null) return null
  const raw = line.slice(mark[0].length).trimStart()
  return /[\r\n\u2028\u2029]/.test(raw) ? null : { level: (mark[1] as string).length, raw }
}

function bodyKeyOf(title: string | null, trail: string, body: readonly string[]): string {
  const text = body.join('\n').replace(/\s+/g, ' ').trim()
  const named = title !== null && (/`|\w\(/.test(title) || extractMentions(title.slice(0, RAW_MAX)).length > 0)
  return createHash('sha256').update(`${named ? title.trim() : ''}\n${text.length < SHORT_BODY ? trail : ''}\n${text}`).digest('hex').slice(0, 16)
}

/** 절마다의 글까지. 빈 글이면 빈 목록 */
export function cutSections(extension: string, text: string): CutSection[] {
  const body = text.replace(/^\uFEFF/, '')
  const lines = body.split(/\r?\n/)
  const seen = withoutHidden(body).split(/\r?\n/)
  const out: CutSection[] = []
  /** 앞의 제목들. 이름 뽑기가 알아보는 # 제목만 셉니다 */
  let above: Array<{ level: number; text: string }> = []
  const trail: Array<{ level: number; title: string }> = []
  let open: { raw: string | null; title: string | null; trail: string; level: number; from: number; skip: number; above: string[] } = { raw: null, title: null, trail: '', level: 0, from: 1, skip: 0, above: [] }

  const close = (to: number): void => {
    const own = lines.slice(open.from - 1 + open.skip, to)
    if (to < open.from || (open.raw === null && own.every((line) => line.trim() === ''))) return
    out.push({ title: open.title, trail: open.trail, level: open.level, from: open.from, to, bodyKey: bodyKeyOf(open.raw, open.trail, own), above: open.above, lines: seen.slice(open.from - 1, to) })
  }
  const begin = (index: number, level: number, raw: string, skip: number): void => {
    const title = plainTitle(raw)
    if (title === '') return
    close(index)
    while (trail.length > 0 && (trail[trail.length - 1] as { level: number }).level >= level) trail.pop()
    trail.push({ level, title })
    open = { raw, title, trail: trail.map((one) => one.title).join(' > '), level, from: index + 1, skip, above: above.map((one) => one.text) }
  }

  if (hasSections(extension)) {
    let at = 0
    if (/^---\s*$/.test(lines[0] ?? '') && /^["']?[\p{L}\p{N}_.-]+["']?\s*:/u.test(lines[1] ?? '')) {
      const end = lines.findIndex((one, index) => index > 0 && /^---\s*$/.test(one))
      if (end > 0) at = end + 1
    }
    let fence: string | null = null
    for (; at < lines.length; at += 1) {
      const one = lines[at] as string
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(one)?.[1]
      if (fence !== null) {
        if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length) fence = null
        continue
      }
      if (mark !== undefined) {
        fence = mark
        continue
      }
      const head = atxOf(one)
      if (head !== null) {
        begin(at, head.level, head.raw, 1)
        const shown = atxOf(seen[at] as string)
        if (shown !== null) above = [...above.filter((had) => had.level < shown.level), { level: shown.level, text: withoutNames(seen[at] as string) }]
        continue
      }
      const next = lines[at + 1]
      if (next !== undefined && /^(?:={3,}|-{3,})\s*$/.test(next) && /^\s{0,3}[^\s|>*+-]/.test(one) && (at === 0 || (lines[at - 1] as string).trim() === '' || /^---\s*$/.test(lines[at - 1] as string))) begin(at, next.startsWith('=') ? 1 : 2, one, 2)
    }
  }
  close(lines.length)
  return out
}

/** 문서의 절. 줄은 읽어 낸 글의 줄입니다. 워드 · PDF 처럼 제목을 알 수 없는 꼴은 전체가 한 절 */
export function splitSections(extension: string, text: string): Section[] {
  return cutSections(extension, text).map(({ title, trail, level, from, to, bodyKey }) => ({ title, trail, level, from, to, bodyKey }))
}

/** 이 절에 적힌 이름. line 은 문서의 줄 */
export function mentionsIn(section: CutSection): Mention[] {
  const before = section.above.length
  // 남은 '<!--' 는 닫히지 않은 것입니다. 지워 두지 않으면 하나하나 끝까지 짝을 찾습니다.
  return extractMentions([...section.above, ...section.lines].join('\n').replaceAll('<!--', '    '))
    .filter((one) => one.line > before)
    .map((one) => ({ ...one, line: one.line - before + section.from - 1 }))
}
