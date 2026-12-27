/**
 * 문서의 한 줄이 든 절의 제목(순수 함수). 읽어 낸 글에서 그때 뽑고 장부에 적지 않습니다.
 * 마크다운의 # 제목과 밑줄 제목만 봅니다. 코드 울타리와 머리말(front matter)의 안은 제목이 아닙니다.
 */
import { plainLine } from '../plain-line.ts'

const TITLE_MAX = 120
/** 줄 번호가 원본의 줄인 꼴. PDF · 워드 · 표는 읽어 낸 글의 줄이라 절을 말하지 않습니다 */
const LINED = new Set(['md', 'markdown', 'mdx', 'txt', 'rst', 'adoc', ''])

export const hasSections = (extension: string): boolean => LINED.has(extension.toLowerCase())

/** 제목에 든 꾸밈을 걷습니다: `이름` → 이름, [글](주소) → 글, **굵게** → 굵게 */
function plainTitle(raw: string): string {
  const text = raw
    .replace(/\s+#+\s*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`+/g, '')
  return plainLine(text, TITLE_MAX)
}

/** line(1부터)이 든 절의 제목: 그 줄까지에서 가장 가까운 제목. 없으면 null */
export function sectionOf(text: string, line: number): string | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  let at = 0
  if (/^---\s*$/.test(lines[0] ?? '') && /^["']?[\p{L}\p{N}_.-]+["']?\s*:/u.test(lines[1] ?? '')) {
    const end = lines.findIndex((one, index) => index > 0 && /^---\s*$/.test(one))
    if (end > 0) at = end + 1
  }
  let title: string | null = null
  let fence: string | null = null
  const last = Math.min(line, lines.length)
  for (; at < last; at += 1) {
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
    const head = /^\s{0,3}#{1,6}\s+(.*)$/.exec(one)
    if (head !== null) {
      title = plainTitle(head[1] as string) || title
      continue
    }
    // 밑줄 제목: 제목 줄 자체를 물었을 때도 그 제목이 나오도록 다음 줄을 함께 봅니다. 표와 목록의 줄은 제목이 아닙니다.
    const next = lines[at + 1]
    if (next !== undefined && /^(?:={3,}|-{3,})\s*$/.test(next) && /^\s{0,3}[^\s|>*+-]/.test(one) && (at === 0 || (lines[at - 1] as string).trim() === '' || /^---\s*$/.test(lines[at - 1] as string))) title = plainTitle(one) || title
  }
  return title
}
