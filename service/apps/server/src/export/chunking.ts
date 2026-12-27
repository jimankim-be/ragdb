/**
 * 조각 나누기 — 읽어 낸 글(.md)을 제목과 문단을 따라 자릅니다. 모델을 쓰지 않습니다.
 *
 *   1. 제목 줄(#, ##, …)에서 구역을 가릅니다. 조각은 구역을 넘지 않습니다(제목이 다른 글이 한 조각에 섞이지 않게).
 *   2. 구역 안에서는 문단(빈 줄로 나뉜 덩어리)을 한도까지 이어 담습니다.
 *   3. 문단 하나가 한도를 넘으면 줄 → 문장 → 낱말 순서로 더 잘게 자르고, 그래도 넘으면 글자 수로 자릅니다.
 *   4. 제목만 있고 글이 없는 구역은 다음 구역의 첫 조각 앞에 붙입니다(제목 한 줄짜리 조각을 만들지 않습니다).
 *   5. 쪽 표지 `<!-- p.3 -->` 는 글에서 떼고, 조각이 시작하는 쪽 번호로 남깁니다.
 *   6. 코드 울타리(```) 안의 # 줄은 제목으로 보지 않습니다.
 *
 * 겹침(overlapChars)은 같은 구역 안에서 이어지는 조각 사이에만 둡니다(앞 조각의 끝부분을 다음 조각 앞에 다시 싣습니다).
 */
export interface ChunkSettings {
  maxChars: number
  overlapChars: number
}

export interface TextChunk {
  index: number
  text: string
  /** 제목의 길(바깥 → 안쪽) */
  headings: string[]
  page: number | null
  chars: number
}

interface Block {
  text: string
  page: number | null
}

interface Section {
  headings: string[]
  /** 제목 줄 그대로(없으면 null — 첫 제목 앞의 글) */
  headingLine: string | null
  blocks: Block[]
  page: number | null
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const PAGE_MARK = /^<!--\s*p\.(\d+)\s*-->$/
const FENCE = /^\s*(```|~~~)/

function sectionsOf(text: string): Section[] {
  const sections: Section[] = []
  const path: Array<{ level: number; title: string }> = []
  let page: number | null = null
  let current: Section = { headings: [], headingLine: null, blocks: [], page: null }
  let paragraph: string[] = []
  let paragraphPage: number | null = null
  let fenced = false

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const body = paragraph.join('\n').replace(/\s+$/u, '')
    if (body.trim() !== '') current.blocks.push({ text: body, page: paragraphPage })
    paragraph = []
  }
  const pushSection = (): void => {
    flushParagraph()
    if (current.headingLine !== null || current.blocks.length > 0) sections.push(current)
  }

  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE.test(line)) fenced = !fenced
    if (!fenced) {
      const mark = PAGE_MARK.exec(line.trim())
      if (mark !== null) {
        flushParagraph()
        page = Number(mark[1])
        continue
      }
      const heading = HEADING.exec(line)
      if (heading !== null) {
        pushSection()
        const level = (heading[1] as string).length
        while (path.length > 0 && (path[path.length - 1] as { level: number }).level >= level) path.pop()
        path.push({ level, title: (heading[2] as string).trim() })
        current = { headings: path.map((one) => one.title).filter((title) => title !== ''), headingLine: line.trim(), blocks: [], page }
        continue
      }
      if (line.trim() === '') {
        flushParagraph()
        continue
      }
    }
    if (paragraph.length === 0) paragraphPage = page
    paragraph.push(line)
  }
  pushSection()
  return sections
}

/** 긴 글을 한도 아래의 토막으로 자릅니다: 줄 → 문장 → 낱말 → 글자 수 */
export function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text]
  const separators: Array<{ split: RegExp; glue: string }> = [
    { split: /\n/, glue: '\n' },
    { split: /(?<=[.!?。？！])\s+/u, glue: ' ' },
    { split: /\s+/u, glue: ' ' },
  ]
  let pieces = [text]
  for (const { split, glue } of separators) {
    const next: string[] = []
    for (const piece of pieces) {
      if (piece.length <= maxChars) {
        next.push(piece)
        continue
      }
      let buffer = ''
      for (const part of piece.split(split)) {
        if (part === '') continue
        if (buffer !== '' && buffer.length + glue.length + part.length > maxChars) {
          next.push(buffer)
          buffer = part
        } else {
          buffer = buffer === '' ? part : `${buffer}${glue}${part}`
        }
      }
      if (buffer !== '') next.push(buffer)
    }
    pieces = next
    if (pieces.every((piece) => piece.length <= maxChars)) return pieces
  }
  // 띄어쓰기도 없는 긴 글(예: 한 줄짜리 데이터)
  const cut: string[] = []
  for (const piece of pieces) {
    for (let at = 0; at < piece.length; at += maxChars) cut.push(piece.slice(at, at + maxChars))
  }
  return cut
}

/** 앞 조각의 끝부분(겹침). 낱말 가운데서 시작하지 않게 첫 공백 뒤부터 씁니다 */
function tailOf(text: string, overlapChars: number): string {
  if (overlapChars <= 0 || text.length <= overlapChars) return ''
  const tail = text.slice(-overlapChars)
  const space = tail.search(/\s/u)
  return (space === -1 ? tail : tail.slice(space + 1)).trim()
}

export function chunkText(text: string, settings: ChunkSettings): TextChunk[] {
  const maxChars = Math.max(1, Math.trunc(settings.maxChars))
  const overlapChars = Math.max(0, Math.min(Math.trunc(settings.overlapChars), Math.floor(maxChars / 2)))
  const chunks: TextChunk[] = []
  /** 글이 없는 구역의 제목 줄들 — 다음 조각 앞에 붙입니다 */
  let carried: string[] = []
  let carriedPage: number | null = null

  const emit = (body: string, headings: string[], page: number | null): void => {
    const trimmed = body.trim()
    if (trimmed === '') return
    chunks.push({ index: chunks.length, text: trimmed, headings, page, chars: trimmed.length })
  }

  for (const section of sectionsOf(text)) {
    if (section.blocks.length === 0) {
      if (section.headingLine !== null) {
        if (carried.length === 0) carriedPage = section.page
        carried.push(section.headingLine)
      }
      continue
    }
    const lead = [...carried, ...(section.headingLine === null ? [] : [section.headingLine])].join('\n')
    const leadPage = carried.length > 0 ? carriedPage : section.page
    carried = []

    let buffer = lead
    let bufferPage: number | null = lead === '' ? null : leadPage
    let hasBody = false
    const flush = (): void => {
      if (!hasBody) return
      emit(buffer, section.headings, bufferPage)
      buffer = tailOf(buffer, overlapChars)
      bufferPage = null
      hasBody = false
    }
    for (const block of section.blocks) {
      // 제목 줄과 겹침이 차지하는 자리를 빼고도 한 토막은 들어가야 합니다.
      const room = Math.max(Math.floor(maxChars / 2), maxChars - buffer.length - 2)
      const pieces = block.text.length + (buffer === '' ? 0 : buffer.length + 2) <= maxChars ? [block.text] : splitLong(block.text, room)
      for (const piece of pieces) {
        if (hasBody && buffer.length + 2 + piece.length > maxChars) flush()
        if (bufferPage === null) bufferPage = block.page
        buffer = buffer === '' ? piece : `${buffer}\n\n${piece}`
        hasBody = true
      }
    }
    flush()
  }
  // 끝까지 글이 없던 제목들(제목만 있는 문서)
  if (carried.length > 0) emit(carried.join('\n'), [], carriedPage)
  return chunks
}

/** 글자 수만으로 조각 수를 어림합니다(글을 읽지 않고 장부의 글자 수로 셈) */
export function estimateChunks(chars: number, settings: ChunkSettings): number {
  if (chars <= 0) return 0
  const step = Math.max(1, settings.maxChars - settings.overlapChars)
  // 제목과 문단 경계에서 끊기 때문에 조각은 한도보다 덜 찹니다 — 평균 8할쯤 찬다고 봅니다.
  return Math.max(1, Math.ceil(chars / (step * 0.8)))
}
