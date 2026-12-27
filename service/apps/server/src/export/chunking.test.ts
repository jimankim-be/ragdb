import { describe, expect, it } from 'vitest'
import { chunkText, estimateChunks, splitLong } from './chunking.ts'

describe('조각 나누기', () => {
  it('제목에서 구역을 가르고, 제목의 길과 쪽 번호를 조각에 남깁니다', () => {
    const text = ['<!-- p.1 -->', '# 대출 규정', '', '## 기간', '', '책은 두 주 동안 빌립니다.', '', '<!-- p.2 -->', '## 연체', '', '연체료는 하루에 백 원입니다.'].join('\n')
    const chunks = chunkText(text, { maxChars: 1200, overlapChars: 0 })
    expect(chunks.map((chunk) => chunk.headings)).toEqual([['대출 규정', '기간'], ['대출 규정', '연체']])
    // 글이 없는 구역의 제목('# 대출 규정')은 다음 조각 앞에 붙습니다.
    expect(chunks[0]?.text).toBe('# 대출 규정\n## 기간\n\n책은 두 주 동안 빌립니다.')
    expect(chunks.map((chunk) => chunk.page)).toEqual([1, 2])
    expect(chunks.every((chunk) => !chunk.text.includes('<!--'))).toBe(true)
  })

  it('한도를 넘으면 문단 경계에서 끊고, 어느 조각도 한도를 넘지 않습니다', () => {
    const paragraph = (n: number): string => `문단 ${n} `.repeat(30).trim()
    const text = `# 안내\n\n${[1, 2, 3, 4, 5, 6].map(paragraph).join('\n\n')}`
    const chunks = chunkText(text, { maxChars: 400, overlapChars: 0 })
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.chars).toBeLessThanOrEqual(400)
    // 잃은 글이 없습니다.
    for (const n of [1, 2, 3, 4, 5, 6]) expect(chunks.some((chunk) => chunk.text.includes(`문단 ${n}`))).toBe(true)
    expect(chunks.map((chunk) => chunk.index)).toEqual(chunks.map((_, index) => index))
  })

  it('문단 하나가 한도보다 길면 문장·낱말·글자 수 순서로 더 자릅니다', () => {
    expect(splitLong('가'.repeat(950), 400).map((piece) => piece.length)).toEqual([400, 400, 150])
    const sentences = Array.from({ length: 20 }, (_, n) => `열람실 안내 문장 ${n} 입니다.`).join(' ')
    const chunks = chunkText(sentences, { maxChars: 200, overlapChars: 0 })
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.chars).toBeLessThanOrEqual(200)
  })

  it('겹침을 주면 같은 구역의 다음 조각이 앞 조각의 끝부분으로 시작합니다', () => {
    const text = Array.from({ length: 12 }, (_, n) => `낱말${n} `.repeat(12).trim()).join('\n\n')
    const chunks = chunkText(text, { maxChars: 300, overlapChars: 60 })
    expect(chunks.length).toBeGreaterThan(1)
    const first = chunks[0] as { text: string }
    const second = chunks[1] as { text: string }
    const at = second.text.indexOf(first.text.slice(-40))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(60)
    for (const chunk of chunks) expect(chunk.chars).toBeLessThanOrEqual(300)
  })

  it('코드 울타리 안의 # 줄은 제목으로 보지 않고, 빈 글은 조각이 없습니다', () => {
    const chunks = chunkText('# 설치\n\n```sh\n# 주석입니다\nnpm install\n```\n', { maxChars: 1200, overlapChars: 0 })
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.headings).toEqual(['설치'])
    expect(chunkText('   \n\n', { maxChars: 1200, overlapChars: 0 })).toEqual([])
    expect(estimateChunks(0, { maxChars: 1200, overlapChars: 0 })).toBe(0)
    expect(estimateChunks(5000, { maxChars: 1200, overlapChars: 0 })).toBeGreaterThanOrEqual(5)
  })
})
