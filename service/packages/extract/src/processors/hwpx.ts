/**
 * HWPX 처리기 — zip + XML(OWPML)을 직접 읽습니다. kordoc 을 쓰지 않습니다.
 *
 * 읽는 것
 *   - 본문 구역: Contents/content.hpf 의 읽는 순서(spine)를 따르고, 없으면 Contents/section<N>.xml 을 번호 순서로.
 *   - 문단 <hp:p> 안의 글 <hp:t>(줄바꿈 <hp:lineBreak/>, 탭 <hp:tab/> 포함)
 *   - 표 <hp:tbl> → 마크다운 표. 칸 안의 문단은 <br> 로 잇고, 칸 안의 표는 글로 납작하게 적습니다.
 *   - 문단에 딸린 것(각주·미주, 머리말·꼬리말, 글상자)의 문단은 그 문단 바로 뒤에 적습니다.
 * 읽지 않는 것: 글자 모양, 개요 수준(제목으로 바꾸지 않습니다), 수식, 그림, 쪽 나눔(쪽 표지가 없습니다).
 *
 * 암호를 건 HWPX 는 META-INF/manifest.xml 에 암호화 정보(encryption-data)가 있습니다 → '암호'.
 * 옛 한글(HWP, 이진 형식)은 이 처리기가 아니라 판별 단계에서 '미지원'으로 갑니다.
 */
import { ReadFailure } from '../failure.ts'
import { joinBlocks, markdownTable } from '../markdown.ts'
import { childElements, findAll, firstChild, isElement, parseXml, type XmlNode } from '../xml.ts'
import { looksLikeZip, openZip, resolvePartPath, type ZipArchive } from '../zip.ts'
import type { ExtractProcessor } from './types.ts'

const SECTION_NAME = /^Contents\/section(\d+)\.xml$/i

/** <hp:t> 안의 글. 줄바꿈·탭 같은 안쪽 요소를 글자로 바꿉니다 */
function textOf(node: XmlNode): string {
  let text = ''
  for (const child of node.children) {
    if (!isElement(child)) {
      text += child
      continue
    }
    if (child.name === 'lineBreak') text += '\n'
    else if (child.name === 'tab') text += '\t'
    else if (child.name === 'nbSpace' || child.name === 'fwSpace') text += ' '
    else if (child.name === 'hyphen') text += '-'
  }
  return text
}

interface ParagraphParts {
  text: string
  /** 문단에 딸린 덩어리(표, 각주·글상자의 문단) */
  attached: string[]
}

function collectParagraph(node: XmlNode, parts: ParagraphParts): void {
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === 't') parts.text += textOf(child)
    else if (child.name === 'tbl') parts.attached.push(renderTable(child))
    else if (child.name === 'p') parts.attached.push(...renderParagraph(child))
    else collectParagraph(child, parts)
  }
}

function renderParagraph(node: XmlNode): string[] {
  const parts: ParagraphParts = { text: '', attached: [] }
  collectParagraph(node, parts)
  const text = parts.text.replace(/[ \t]+\n/g, '\n').trim()
  return text === '' ? parts.attached : [text, ...parts.attached]
}

/** 요소 아래의 문단과 표를 문서 순서대로 덩어리로 냅니다 */
function renderBlocks(node: XmlNode): string[] {
  const blocks: string[] = []
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === 'p') blocks.push(...renderParagraph(child))
    else if (child.name === 'tbl') blocks.push(renderTable(child))
    else blocks.push(...renderBlocks(child))
  }
  return blocks
}

/** 칸 안의 글: 문단은 줄바꿈으로 잇고, 안쪽 표는 '칸 / 칸' 줄로 납작하게 적습니다 */
function cellText(cell: XmlNode): string {
  const lines: string[] = []
  const walk = (node: XmlNode): void => {
    for (const child of node.children) {
      if (!isElement(child)) continue
      if (child.name === 'p') {
        const parts: ParagraphParts = { text: '', attached: [] }
        collectCellParagraph(child, parts)
        const text = parts.text.trim()
        if (text !== '') lines.push(text)
        lines.push(...parts.attached)
      } else walk(child)
    }
  }
  walk(cell)
  return lines.join('\n')
}

function collectCellParagraph(node: XmlNode, parts: ParagraphParts): void {
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === 't') parts.text += textOf(child)
    else if (child.name === 'tbl') {
      for (const row of childElements(child, 'tr')) {
        const cells = childElements(row, 'tc').map((inner) => cellText(inner).replace(/\n+/g, ' '))
        if (cells.some((text) => text !== '')) parts.attached.push(cells.join(' / '))
      }
    } else if (child.name === 'p') {
      const nested: ParagraphParts = { text: '', attached: [] }
      collectCellParagraph(child, nested)
      if (nested.text.trim() !== '') parts.attached.push(nested.text.trim())
      parts.attached.push(...nested.attached)
    } else collectCellParagraph(child, parts)
  }
}

function renderTable(table: XmlNode): string {
  const rows: string[][] = []
  for (const row of childElements(table, 'tr')) {
    const cells: string[] = []
    for (const cell of childElements(row, 'tc')) {
      const address = firstChild(cell, 'cellAddr')
      const col = address === undefined ? Number.NaN : Number.parseInt(address.attrs.colAddr ?? '', 10)
      const text = cellText(cell)
      // 칸 주소가 있으면 그 열에 놓습니다(합친 칸 때문에 빈 열이 생길 수 있습니다).
      if (Number.isInteger(col) && col >= cells.length && col < 1024) {
        while (cells.length < col) cells.push('')
      }
      cells.push(text)
    }
    if (cells.length > 0) rows.push(cells)
  }
  return markdownTable(rows)
}

function sectionNames(archive: ZipArchive, limits: { xmlMaxPartBytes: number }): string[] {
  const numbered = archive.entries
    .map((entry) => ({ name: entry.name, match: SECTION_NAME.exec(entry.name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    .map((item) => item.name)

  // 읽는 순서(spine)가 적혀 있으면 그것을 따릅니다.
  if (archive.has('Contents/content.hpf')) {
    const pkg = parseXml(archive.readText('Contents/content.hpf'), 'Contents/content.hpf', limits.xmlMaxPartBytes)
    const hrefById = new Map<string, string>()
    for (const item of findAll(pkg, 'item')) {
      if (item.attrs.id !== undefined && item.attrs.href !== undefined) hrefById.set(item.attrs.id, item.attrs.href)
    }
    const ordered: string[] = []
    for (const ref of findAll(pkg, 'itemref')) {
      const href = hrefById.get(ref.attrs.idref ?? '')
      if (href === undefined) continue
      const path = resolvePartPath('', href)
      if (!/section\d+\.xml$/i.test(path)) continue
      const found = archive.find(path) ?? archive.find(`Contents/${path}`)
      if (found !== undefined && !ordered.includes(found.name)) ordered.push(found.name)
    }
    if (ordered.length > 0) return ordered
  }
  return numbered
}

export const hwpxProcessor: ExtractProcessor = {
  info: { name: 'hwpx', version: '1', formats: ['hwpx'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({
    zipMaxFileBytes: limits.zipMaxFileBytes,
    zipMaxEntries: limits.zipMaxEntries,
    zipMaxEntryBytes: limits.zipMaxEntryBytes,
    zipMaxTotalBytes: limits.zipMaxTotalBytes,
    xmlMaxPartBytes: limits.xmlMaxPartBytes,
  }),
  async read(input) {
    if (!looksLikeZip(input.bytes)) throw new ReadFailure('corrupt', 'HWPX 문서가 zip 형식이 아닙니다')
    const archive = openZip(input.bytes, input.limits)

    if (archive.has('META-INF/manifest.xml')) {
      const manifest = archive.readText('META-INF/manifest.xml')
      if (/<[a-zA-Z0-9]*:?encryption-data\b/.test(manifest)) throw new ReadFailure('password', 'HWPX 문서에 암호가 걸려 있습니다')
    }

    const sections = sectionNames(archive, input.limits)
    if (sections.length === 0) throw new ReadFailure('corrupt', 'HWPX 문서의 본문 구역(Contents/section0.xml)이 없습니다')

    const blocks: string[] = []
    for (const name of sections) {
      const root = parseXml(archive.readText(name), name, input.limits.xmlMaxPartBytes)
      blocks.push(...renderBlocks(root))
    }
    return { text: joinBlocks(blocks), method: 'hwp', pages: null }
  },
}
