/**
 * 읽어 낸 글을 마크다운으로 적는 작은 도우미 — 표, 쪽 표지.
 */

/** 쪽·슬라이드 표지. 화면 형식의 약속과 같은 모양입니다(`<!-- p.1 -->`) */
export function pageMarker(pageNo: number): string {
  return `<!-- p.${pageNo} -->`
}

const PAGE_MARKER_LINE = /^<!-- p\.\d+ -->$/gm

/** 쪽 표지를 뺀 글(글자 수와 품질을 셀 때 씁니다) */
export function withoutPageMarkers(text: string): string {
  return text.replace(PAGE_MARKER_LINE, '')
}

/** 표의 칸 하나: 세로줄을 피하고 줄바꿈을 <br> 로 바꿉니다 */
export function tableCell(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/\|/g, '\\|')
    .replace(/\n+/g, '<br>')
}

/** 행의 배열을 마크다운 표로 적습니다. 첫 행이 머리 행입니다. 빈 표는 빈 글 */
export function markdownTable(rows: readonly string[][]): string {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (rows.length === 0 || width === 0) return ''
  const line = (row: readonly string[]): string => {
    const cells: string[] = []
    for (let col = 0; col < width; col += 1) cells.push(tableCell(row[col] ?? ''))
    return `| ${cells.join(' | ')} |`
  }
  const out = [line(rows[0] as string[]), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`]
  for (let index = 1; index < rows.length; index += 1) out.push(line(rows[index] as string[]))
  return out.join('\n')
}

/** 덩어리들을 빈 줄 하나로 잇습니다(빈 덩어리는 건너뜁니다) */
export function joinBlocks(blocks: readonly string[]): string {
  return blocks
    .map((block) => block.replace(/\s+$/, ''))
    .filter((block) => block.trim() !== '')
    .join('\n\n')
}
