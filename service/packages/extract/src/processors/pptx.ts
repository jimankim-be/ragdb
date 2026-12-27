/**
 * PPTX 처리기 — zip + XML 을 직접 읽어 슬라이드마다 글과 발표자 메모를 옮깁니다.
 *
 *   - 슬라이드 순서는 ppt/presentation.xml 의 목록과 ppt/_rels/presentation.xml.rels 를 따릅니다
 *     (없으면 ppt/slides/slide<N>.xml 을 번호 순서로).
 *   - 슬라이드마다 표지 `<!-- p.N -->`, 제목(`## …`), 도형의 문단, 표(마크다운 표), 메모(`### 메모`)를 적습니다.
 *   - 문단이 둘 이상인 도형은 목록으로 적습니다(들여쓰기 수준 유지).
 *   - 쪽 번호·날짜·바닥글 자리, 슬라이드 본(마스터)·배치의 글, 그림 속 글, 차트, 숨김 여부는 읽지 않습니다.
 *
 * 암호를 건 파워포인트 문서는 zip 이 아니라 복합 문서 안에 들어 있습니다 → '암호'.
 */
import { ReadFailure } from '../failure.ts'
import { joinBlocks, markdownTable, pageMarker } from '../markdown.ts'
import { attr, childElements, descend, findAll, firstChild, isElement, parseXml, readRelationships, type XmlNode } from '../xml.ts'
import { looksLikeZip, openZip, resolvePartPath, type ZipArchive } from '../zip.ts'
import { rejectNonZipOffice } from './docx.ts'
import type { ExtractProcessor } from './types.ts'

const SLIDE_NAME = /^ppt\/slides\/slide(\d+)\.xml$/i
/** 글을 옮기지 않는 자리(쪽 번호, 날짜, 바닥글, 머리글, 메모 쪽의 슬라이드 그림) */
const SKIPPED_PLACEHOLDERS = new Set(['sldNum', 'dt', 'ftr', 'hdr', 'sldImg'])
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle'])

interface Paragraph {
  text: string
  level: number
}

/** <a:p> 하나의 글: 글 조각(<a:r>, <a:fld>)의 <a:t> 를 잇고 <a:br> 은 줄바꿈으로 */
function paragraphOf(node: XmlNode): Paragraph {
  let text = ''
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === 'r' || child.name === 'fld') {
      for (const inner of childElements(child, 't')) for (const piece of inner.children) if (!isElement(piece)) text += piece
    } else if (child.name === 'br') text += '\n'
  }
  const level = Number.parseInt(firstChild(node, 'pPr')?.attrs.lvl ?? '0', 10)
  return { text: text.trim(), level: Number.isInteger(level) && level > 0 ? Math.min(level, 8) : 0 }
}

function paragraphsOf(textBody: XmlNode | undefined): Paragraph[] {
  if (textBody === undefined) return []
  return childElements(textBody, 'p')
    .map(paragraphOf)
    .filter((paragraph) => paragraph.text !== '')
}

function placeholderType(shape: XmlNode): string | null {
  const placeholder = descend(shape, 'nvSpPr', 'nvPr', 'ph')
  if (placeholder === undefined) return null
  // 종류를 적지 않은 자리는 본문 자리입니다.
  return placeholder.attrs.type ?? 'body'
}

function renderParagraphs(paragraphs: readonly Paragraph[]): string {
  if (paragraphs.length === 0) return ''
  const asList = paragraphs.length > 1 || paragraphs.some((paragraph) => paragraph.level > 0)
  if (!asList) return (paragraphs[0] as Paragraph).text
  return paragraphs.map((paragraph) => `${'  '.repeat(paragraph.level)}- ${paragraph.text.replace(/\n/g, ' ')}`).join('\n')
}

function renderTable(table: XmlNode): string {
  const rows = childElements(table, 'tr').map((row) =>
    childElements(row, 'tc').map((cell) =>
      paragraphsOf(firstChild(cell, 'txBody'))
        .map((paragraph) => paragraph.text)
        .join('\n'),
    ),
  )
  return markdownTable(rows)
}

interface SlideParts {
  title: string | null
  blocks: string[]
}

/** 도형 나무를 문서 순서대로 걷습니다: 도형(sp), 묶음(grpSp), 표가 든 틀(graphicFrame) */
function walkShapes(node: XmlNode, parts: SlideParts): void {
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === 'sp') {
      const type = placeholderType(child)
      if (type !== null && SKIPPED_PLACEHOLDERS.has(type)) continue
      const paragraphs = paragraphsOf(firstChild(child, 'txBody'))
      if (paragraphs.length === 0) continue
      if (type !== null && TITLE_PLACEHOLDERS.has(type) && parts.title === null) {
        parts.title = paragraphs.map((paragraph) => paragraph.text.replace(/\n/g, ' ')).join(' ')
      } else parts.blocks.push(renderParagraphs(paragraphs))
    } else if (child.name === 'graphicFrame') {
      for (const table of findAll(child, 'tbl')) {
        const rendered = renderTable(table)
        if (rendered !== '') parts.blocks.push(rendered)
      }
    } else if (child.name === 'Fallback') {
      // 같은 내용의 옛 표현입니다(Choice 쪽을 읽습니다).
      continue
    } else if (child.name === 'grpSp' || child.name === 'AlternateContent' || child.name === 'Choice') {
      walkShapes(child, parts)
    }
  }
}

function slidePaths(archive: ZipArchive, xmlMaxPartBytes: number): string[] {
  const numbered = archive.entries
    .map((entry) => ({ name: entry.name, match: SLIDE_NAME.exec(entry.name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    .map((item) => item.name)
  if (!archive.has('ppt/_rels/presentation.xml.rels')) return numbered

  const presentation = parseXml(archive.readText('ppt/presentation.xml'), 'ppt/presentation.xml', xmlMaxPartBytes)
  const relations = readRelationships(parseXml(archive.readText('ppt/_rels/presentation.xml.rels'), 'ppt/_rels/presentation.xml.rels', xmlMaxPartBytes))
  const targetById = new Map(relations.filter((rel) => !rel.external).map((rel) => [rel.id, resolvePartPath('ppt', rel.target)]))
  const list = descend(presentation, 'sldIdLst')
  if (list === undefined) return numbered
  const ordered: string[] = []
  for (const slide of childElements(list, 'sldId')) {
    const id = attr(slide, 'id', true)
    const path = id === undefined ? undefined : targetById.get(id)
    const found = path === undefined ? undefined : archive.find(path)
    if (found !== undefined && !ordered.includes(found.name)) ordered.push(found.name)
  }
  return ordered.length > 0 ? ordered : numbered
}

function notesOf(archive: ZipArchive, slidePath: string, xmlMaxPartBytes: number): string {
  const cut = slidePath.lastIndexOf('/')
  const dir = slidePath.slice(0, cut)
  const relsPath = `${dir}/_rels/${slidePath.slice(cut + 1)}.rels`
  if (!archive.has(relsPath)) return ''
  const relations = readRelationships(parseXml(archive.readText(relsPath), relsPath, xmlMaxPartBytes))
  const notesRel = relations.find((rel) => rel.type.endsWith('/notesSlide') && !rel.external)
  if (notesRel === undefined) return ''
  const notesPath = resolvePartPath(dir, notesRel.target)
  if (!archive.has(notesPath)) return ''
  const tree = descend(parseXml(archive.readText(notesPath), notesPath, xmlMaxPartBytes), 'cSld', 'spTree')
  if (tree === undefined) return ''
  const parts: SlideParts = { title: null, blocks: [] }
  walkShapes(tree, parts)
  return joinBlocks(parts.title === null ? parts.blocks : [parts.title, ...parts.blocks])
}

export const pptxProcessor: ExtractProcessor = {
  info: { name: 'pptx', version: '1', formats: ['pptx'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({
    zipMaxFileBytes: limits.zipMaxFileBytes,
    zipMaxEntries: limits.zipMaxEntries,
    zipMaxEntryBytes: limits.zipMaxEntryBytes,
    zipMaxTotalBytes: limits.zipMaxTotalBytes,
    xmlMaxPartBytes: limits.xmlMaxPartBytes,
  }),
  async read(input) {
    if (!looksLikeZip(input.bytes)) rejectNonZipOffice(input.bytes, '파워포인트 문서')
    const archive = openZip(input.bytes, input.limits)
    if (!archive.has('ppt/presentation.xml')) throw new ReadFailure('corrupt', '파워포인트 문서의 목차(ppt/presentation.xml)가 없습니다')
    const { xmlMaxPartBytes } = input.limits

    const paths = slidePaths(archive, xmlMaxPartBytes)
    const slides: string[] = []
    paths.forEach((path, index) => {
      const tree = descend(parseXml(archive.readText(path), path, xmlMaxPartBytes), 'cSld', 'spTree')
      const parts: SlideParts = { title: null, blocks: [] }
      if (tree !== undefined) walkShapes(tree, parts)
      const blocks = [pageMarker(index + 1)]
      if (parts.title !== null) blocks.push(`## ${parts.title}`)
      blocks.push(...parts.blocks)
      const notes = notesOf(archive, path, xmlMaxPartBytes)
      if (notes !== '') blocks.push('### 메모', notes)
      slides.push(joinBlocks(blocks))
    })
    return { text: slides.join('\n\n'), method: 'slides', pages: paths.length }
  },
}
