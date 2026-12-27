/**
 * XLSX 처리기 — zip + XML 을 직접 읽어 시트마다 칸의 글을 마크다운 표로 옮깁니다.
 *
 *   - 시트 순서와 이름은 xl/workbook.xml, 시트 파일의 자리는 xl/_rels/workbook.xml.rels 에서 읽습니다.
 *   - 칸의 값: 공유 문자열(t="s"), 칸 안의 글(inlineStr), 수식의 글 결과(str), 참·거짓(b), 오류(e), 숫자.
 *     수식은 계산하지 않습니다. 파일에 저장돼 있는 마지막 계산 결과를 적습니다.
 *   - 날짜 서식이 걸린 숫자는 날짜로 적습니다(1900·1904 날짜 체계). 그 밖의 숫자 서식(천 단위 쉼표, 통화 등)은 따르지 않고 값을 그대로 적습니다.
 *   - 시트마다 행·열 상한이 있습니다. 넘으면 줄이고 그 사실을 글에 적으며 품질을 낮춥니다.
 *   - 빈 행은 건너뜁니다. 합친 칸, 숨긴 행·열, 차트, 메모는 읽지 않습니다.
 *
 * 시트와 공유 문자열은 수십 MB 가 될 수 있어 나무로 풀지 않고 정규식으로 훑습니다(메모리와 시간 때문에).
 * 암호를 건 엑셀 문서는 zip 이 아니라 복합 문서 안에 들어 있습니다 → '암호'.
 */
import { ReadFailure } from '../failure.ts'
import { joinBlocks, markdownTable } from '../markdown.ts'
import { attr, childElements, decodeXmlEntities, descend, findAll, parseXml, readRelationships } from '../xml.ts'
import { looksLikeZip, openZip, resolvePartPath, type ZipArchive } from '../zip.ts'
import { rejectNonZipOffice } from './docx.ts'
import type { ExtractProcessor } from './types.ts'

/** 미리 정해진 숫자 서식 번호 가운데 날짜·시각인 것 */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

/** 서식 글이 날짜·시각 서식인지: 따옴표 안과 대괄호 안을 빼고 y m d h s 가 있으면 날짜입니다 */
export function isDateFormatCode(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '')
  if (/general/i.test(bare)) return false
  return /[ymdhs]/i.test(bare)
}

/** 엑셀의 날짜 일련번호를 글로: 날짜만이면 YYYY-MM-DD, 시각이 있으면 YYYY-MM-DD HH:mm:ss, 1보다 작으면 HH:mm:ss */
export function serialToDateText(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return String(serial)
  const wholeDays = Math.floor(serial)
  let seconds = Math.round((serial - wholeDays) * 86_400)
  let days = wholeDays
  if (seconds >= 86_400) {
    seconds -= 86_400
    days += 1
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  const time = `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`
  if (days === 0 && !date1904) return time
  // 1900 체계: 일련번호 1 = 1900-01-01. 있지도 않은 1900-02-29(60)를 세므로 61부터는 하루를 뺍니다.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)
  const adjusted = !date1904 && days >= 61 ? days - 1 : days
  const date = new Date(epoch + adjusted * 86_400_000)
  const ymd = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
  return seconds === 0 ? ymd : `${ymd} ${time}`
}

/** 숫자 값을 다듬습니다: 0.1+0.2 같은 꼬리(0.30000000000000004)를 없앱니다 */
function tidyNumber(raw: string): string {
  const value = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(value)) return raw
  return String(Number(value.toPrecision(15)))
}

/** 칸 글의 `_x000D_` 같은 적기 방식을 글자로 풉니다 */
function unescapeCellText(text: string): string {
  if (!text.includes('_x')) return text
  return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_whole, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
}

const T_ELEMENT = /<(?:[A-Za-z0-9]+:)?t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>)/g
const PHONETIC = /<(?:[A-Za-z0-9]+:)?rPh\b[\s\S]*?<\/(?:[A-Za-z0-9]+:)?rPh>/g

/** <si> 나 <is> 안의 글: 글 조각 <t> 를 잇습니다(발음 표기 <rPh> 는 뺍니다) */
function richText(inner: string): string {
  let text = ''
  for (const match of inner.replace(PHONETIC, '').matchAll(T_ELEMENT)) text += match[1] ?? ''
  return unescapeCellText(decodeXmlEntities(text))
}

function readSharedStrings(archive: ZipArchive, path: string | null): string[] {
  if (path === null || !archive.has(path)) return []
  const xml = archive.readText(path)
  const strings: string[] = []
  const pattern = /<(?:[A-Za-z0-9]+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>)/g
  for (const match of xml.matchAll(pattern)) strings.push(richText(match[1] ?? ''))
  return strings
}

/** 칸 서식 번호 → 날짜 서식인가 */
function readDateStyles(archive: ZipArchive, path: string | null, xmlMaxPartBytes: number): boolean[] {
  if (path === null || !archive.has(path)) return []
  const root = parseXml(archive.readText(path), path, xmlMaxPartBytes)
  const custom = new Map<number, boolean>()
  for (const format of findAll(root, 'numFmt')) {
    const id = Number.parseInt(format.attrs.numFmtId ?? '', 10)
    if (Number.isInteger(id)) custom.set(id, isDateFormatCode(format.attrs.formatCode ?? ''))
  }
  const cellXfs = descend(root, 'cellXfs')
  if (cellXfs === undefined) return []
  return childElements(cellXfs, 'xf').map((xf) => {
    const id = Number.parseInt(xf.attrs.numFmtId ?? '0', 10)
    return custom.get(id) ?? BUILTIN_DATE_FORMATS.has(id)
  })
}

function columnIndex(ref: string): number {
  let index = 0
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i) & ~0x20
    if (code < 65 || code > 90) break
    index = index * 26 + (code - 64)
  }
  return index - 1
}

function attributeIn(attrs: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)
  return match === null ? null : match[1] as string
}

interface SheetContext {
  shared: readonly string[]
  dateStyles: readonly boolean[]
  date1904: boolean
  maxRows: number
  maxCols: number
}

interface SheetRows {
  rows: string[][]
  truncatedRows: boolean
  truncatedCols: boolean
}

const ROW = /<(?:[A-Za-z0-9]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?row>)/g
const CELL = /<(?:[A-Za-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g
const VALUE = /<(?:[A-Za-z0-9]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/
const INLINE = /<(?:[A-Za-z0-9]+:)?is(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?is>/

function cellValue(attrs: string, inner: string, context: SheetContext): string {
  const type = attributeIn(attrs, 't') ?? 'n'
  if (type === 'inlineStr') {
    const inline = INLINE.exec(inner)
    return inline === null ? '' : richText(inline[1] as string)
  }
  const valueMatch = VALUE.exec(inner)
  if (valueMatch === null) return ''
  const raw = decodeXmlEntities(valueMatch[1] as string)
  if (type === 's') return context.shared[Number.parseInt(raw, 10)] ?? ''
  if (type === 'str' || type === 'e' || type === 'd') return unescapeCellText(raw)
  if (type === 'b') return raw.trim() === '1' ? 'TRUE' : 'FALSE'
  const style = Number.parseInt(attributeIn(attrs, 's') ?? '', 10)
  if (Number.isInteger(style) && context.dateStyles[style] === true) {
    const serial = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(serial)) return serialToDateText(serial, context.date1904)
  }
  return tidyNumber(raw)
}

export function readSheetRows(xml: string, context: SheetContext): SheetRows {
  const rows: string[][] = []
  let truncatedRows = false
  let truncatedCols = false
  for (const rowMatch of xml.matchAll(ROW)) {
    const inner = rowMatch[2]
    if (inner === undefined) continue
    const cells: string[] = []
    let nextCol = 0
    for (const cellMatch of inner.matchAll(CELL)) {
      const attrs = cellMatch[1] ?? ''
      const ref = attributeIn(attrs, 'r')
      const col = ref === null ? nextCol : columnIndex(ref)
      nextCol = col + 1
      if (col < 0) continue
      const value = cellValue(attrs, cellMatch[2] ?? '', context)
      if (value === '') continue
      if (col >= context.maxCols) {
        truncatedCols = true
        continue
      }
      while (cells.length < col) cells.push('')
      cells[col] = value
    }
    if (cells.length === 0) continue
    if (rows.length >= context.maxRows) {
      truncatedRows = true
      break
    }
    rows.push(cells)
  }
  return { rows, truncatedRows, truncatedCols }
}

export const xlsxProcessor: ExtractProcessor = {
  info: { name: 'xlsx', version: '1', formats: ['xlsx'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({
    zipMaxFileBytes: limits.zipMaxFileBytes,
    zipMaxEntries: limits.zipMaxEntries,
    zipMaxEntryBytes: limits.zipMaxEntryBytes,
    zipMaxTotalBytes: limits.zipMaxTotalBytes,
    xmlMaxPartBytes: limits.xmlMaxPartBytes,
    sheetMaxRows: limits.sheetMaxRows,
    sheetMaxCols: limits.sheetMaxCols,
  }),
  async read(input) {
    if (!looksLikeZip(input.bytes)) rejectNonZipOffice(input.bytes, '엑셀 문서')
    const archive = openZip(input.bytes, input.limits)
    if (!archive.has('xl/workbook.xml')) throw new ReadFailure('corrupt', '엑셀 문서의 목차(xl/workbook.xml)가 없습니다')
    const { xmlMaxPartBytes } = input.limits

    const workbook = parseXml(archive.readText('xl/workbook.xml'), 'xl/workbook.xml', xmlMaxPartBytes)
    const date1904 = ['1', 'true'].includes(descend(workbook, 'workbookPr')?.attrs.date1904 ?? '')
    const relations = archive.has('xl/_rels/workbook.xml.rels')
      ? readRelationships(parseXml(archive.readText('xl/_rels/workbook.xml.rels'), 'xl/_rels/workbook.xml.rels', xmlMaxPartBytes))
      : []
    const targetById = new Map(relations.filter((rel) => !rel.external).map((rel) => [rel.id, resolvePartPath('xl', rel.target)]))
    const partOfType = (suffix: string, fallback: string): string | null => {
      const found = relations.find((rel) => rel.type.endsWith(suffix) && !rel.external)
      if (found !== undefined) return resolvePartPath('xl', found.target)
      return archive.has(fallback) ? fallback : null
    }

    const context: SheetContext = {
      shared: readSharedStrings(archive, partOfType('/sharedStrings', 'xl/sharedStrings.xml')),
      dateStyles: readDateStyles(archive, partOfType('/styles', 'xl/styles.xml'), xmlMaxPartBytes),
      date1904,
      maxRows: input.limits.sheetMaxRows,
      maxCols: input.limits.sheetMaxCols,
    }

    const sheetsNode = descend(workbook, 'sheets')
    const sheets = sheetsNode === undefined ? [] : childElements(sheetsNode, 'sheet')
    const blocks: string[] = []
    let truncated = false
    sheets.forEach((sheet, index) => {
      const name = (sheet.attrs.name ?? '').trim() || `시트 ${index + 1}`
      const relationId = attr(sheet, 'id', true)
      const path = (relationId === undefined ? undefined : targetById.get(relationId)) ?? `xl/worksheets/sheet${index + 1}.xml`
      blocks.push(`## ${name}`)
      // 차트 시트처럼 칸이 없는 시트는 이름만 적습니다.
      if (!archive.has(path) || !/worksheets\//i.test(path)) return
      const result = readSheetRows(archive.readText(path), context)
      const table = markdownTable(result.rows)
      if (table !== '') blocks.push(table)
      if (result.truncatedRows || result.truncatedCols) {
        truncated = true
        const what = [result.truncatedRows ? `행 ${context.maxRows}개` : null, result.truncatedCols ? `열 ${context.maxCols}개` : null].filter((part) => part !== null).join(', ')
        blocks.push(`<!-- 상한(${what})을 넘는 부분은 옮겨 적지 않았습니다 -->`)
      }
    })
    return { text: joinBlocks(blocks), method: 'table', pages: null, truncated }
  },
}
