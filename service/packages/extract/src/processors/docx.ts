/**
 * DOCX 처리기 — mammoth 1.13.1 로 문서를 HTML 로 바꾼 뒤 마크다운으로 옮깁니다(제목, 문단, 목록, 표).
 *
 * mammoth 는 zip 을 스스로 풉니다(JSZip). 그래서 넘기기 전에 우리 zip 읽기로 먼저 확인합니다:
 * 항목 수 상한, 풀린 크기 상한, 적힌 크기와 실제 크기, CRC. 그림(word/media/**)은 확인에서 빼고, mammoth 에도
 * 그림을 읽지 않는 변환기를 줍니다(그림 바이트를 풀지 않습니다). 문서 밖의 파일을 가리키는 그림도 읽지 않습니다
 * (externalFileAccess 는 기본값 false 를 명시합니다).
 *
 * 암호를 건 워드 문서는 zip 이 아니라 복합 문서(CFB) 안에 'EncryptedPackage' 로 들어 있습니다 → '암호'.
 */
import mammoth from 'mammoth'
import { isCfb } from '../detect.ts'
import { describeError, ReadFailure } from '../failure.ts'
import { markdownTable } from '../markdown.ts'
import { decodeXmlEntities } from '../xml.ts'
import { looksLikeZip, openZip } from '../zip.ts'
import type { ExtractProcessor } from './types.ts'

export const DOCX_ENGINE = { mammoth: '1.13.1' } as const

/** 복합 문서 안에 암호화된 꾸러미가 들었는지: 스트림 이름 'EncryptedPackage' 가 UTF-16LE 로 적혀 있습니다 */
export function hasEncryptedPackage(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(Buffer.from('EncryptedPackage', 'utf16le'))
}

/** zip 이 아닌 워드·엑셀·파워포인트 파일을 가립니다: 암호화된 꾸러미면 '암호', 옛 이진 형식이면 '미지원', 그 밖은 '손상' */
export function rejectNonZipOffice(bytes: Uint8Array, what: string): never {
  if (isCfb(bytes)) {
    if (hasEncryptedPackage(bytes)) throw new ReadFailure('password', `${what}에 암호가 걸려 있습니다(암호화된 꾸러미)`)
    throw new ReadFailure('unsupported', `${what}의 확장자를 가졌지만 옛 이진 문서 형식입니다`)
  }
  throw new ReadFailure('corrupt', `${what}가 zip 형식이 아닙니다`)
}

const VOID_TAGS = new Set(['br', 'img', 'hr'])
const HTML_ENTITIES: Record<string, string> = { nbsp: ' ' }

function decodeHtmlText(text: string): string {
  return decodeXmlEntities(text).replace(/&([a-zA-Z]+);/g, (whole, name: string) => HTML_ENTITIES[name] ?? whole)
}

function attributeOf(attrs: string, name: string): string | null {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)
  return match === null ? null : decodeHtmlText(match[1] as string)
}

interface ListState {
  ordered: boolean
  count: number
}

/**
 * mammoth 가 내는 HTML(p, h1~h6, ul·ol·li, table·tr·td·th, strong·em, a, br, img, sup·sub)을 마크다운으로 옮깁니다.
 * mammoth 는 글의 < > & 를 엔티티로 적으므로 '<' 는 언제나 꼬리표의 시작입니다. 모르는 꼬리표는 글만 남깁니다.
 */
export function htmlToMarkdown(html: string): string {
  const blocks: string[] = []
  let inline = ''
  const lists: ListState[] = []
  /** 표를 겹쳐 쓸 수 있어 더미로 둡니다. 안쪽 표는 바깥 칸의 글로 납작하게 적습니다 */
  const tables: Array<{ rows: string[][]; row: string[] | null; cellParts: string[] | null }> = []
  let linkHref: string | null = null
  let linkStart = 0

  const flushInline = (prefix = ''): void => {
    const text = inline.replace(/[ \t]+\n/g, '\n').trim()
    inline = ''
    if (text === '') return
    const table = tables[tables.length - 1]
    if (table !== undefined && table.cellParts !== null) table.cellParts.push(text)
    else blocks.push(prefix + text)
  }

  const tokens = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s[^<>]*?)?)\s*\/?>|([^<]+)/g
  for (const match of html.matchAll(tokens)) {
    if (match[4] !== undefined) {
      inline += decodeHtmlText(match[4])
      continue
    }
    const closing = match[1] === '/'
    const tag = (match[2] as string).toLowerCase()
    const attrs = match[3] ?? ''
    if (VOID_TAGS.has(tag)) {
      if (tag === 'br') inline += '\n'
      if (tag === 'img') {
        const alt = attributeOf(attrs, 'alt')
        if (alt !== null && alt.trim() !== '') inline += `[그림: ${alt.trim()}]`
      }
      continue
    }
    switch (tag) {
      case 'p':
        if (closing) {
          const list = lists[lists.length - 1]
          flushInline(list === undefined ? '' : listPrefix(lists))
        } else if (inline.trim() !== '') flushInline()
        break
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        if (closing) flushInline(`${'#'.repeat(Number(tag[1]))} `)
        else flushInline()
        break
      case 'ul':
      case 'ol':
        flushInline(lists.length > 0 ? listPrefix(lists) : '')
        if (closing) lists.pop()
        else lists.push({ ordered: tag === 'ol', count: 0 })
        break
      case 'li': {
        const list = lists[lists.length - 1]
        if (closing) {
          if (list !== undefined) flushInline(listPrefix(lists))
          else flushInline()
        } else if (list !== undefined) list.count += 1
        break
      }
      case 'table':
        flushInline()
        if (closing) {
          const done = tables.pop()
          if (done !== undefined) {
            const outer = tables[tables.length - 1]
            if (outer !== undefined && outer.cellParts !== null) outer.cellParts.push(done.rows.map((row) => row.join(' / ')).join('\n'))
            else blocks.push(markdownTable(done.rows))
          }
        } else tables.push({ rows: [], row: null, cellParts: null })
        break
      case 'tr': {
        const table = tables[tables.length - 1]
        if (table === undefined) break
        if (closing) {
          if (table.row !== null) table.rows.push(table.row)
          table.row = null
        } else table.row = []
        break
      }
      case 'td':
      case 'th': {
        const table = tables[tables.length - 1]
        if (table === undefined) break
        if (closing) {
          flushInline()
          if (table.row !== null && table.cellParts !== null) table.row.push(table.cellParts.join('\n'))
          table.cellParts = null
        } else {
          inline = ''
          table.cellParts = []
        }
        break
      }
      case 'a':
        if (closing) {
          if (linkHref !== null) {
            const label = inline.slice(linkStart)
            if (label.trim() !== '' && label.trim() !== linkHref) inline = `${inline.slice(0, linkStart)}[${label}](${linkHref})`
          }
          linkHref = null
        } else {
          const href = attributeOf(attrs, 'href')
          linkHref = href !== null && /^(https?:|mailto:)/i.test(href) ? href : null
          linkStart = inline.length
        }
        break
      default:
        // strong · em · sup · sub 등: 글만 남깁니다.
        break
    }
  }
  flushInline()
  // 이어지는 목록 항목은 빈 줄 없이 붙입니다.
  const LIST_ITEM = /^\s*(?:- |\d+\. )/
  let out = ''
  let previousWasItem = false
  for (const block of blocks) {
    if (block.trim() === '') continue
    const isItem = LIST_ITEM.test(block)
    if (out !== '') out += isItem && previousWasItem ? '\n' : '\n\n'
    out += block
    previousWasItem = isItem
  }
  return out
}

function listPrefix(lists: readonly ListState[]): string {
  const list = lists[lists.length - 1] as ListState
  return `${'  '.repeat(lists.length - 1)}${list.ordered ? `${list.count}. ` : '- '}`
}

export const docxProcessor: ExtractProcessor = {
  info: { name: 'docx-mammoth', version: '1', formats: ['docx'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({
    zipMaxFileBytes: limits.zipMaxFileBytes,
    zipMaxEntries: limits.zipMaxEntries,
    zipMaxEntryBytes: limits.zipMaxEntryBytes,
    zipMaxTotalBytes: limits.zipMaxTotalBytes,
    engine: DOCX_ENGINE,
  }),
  async read(input) {
    if (!looksLikeZip(input.bytes)) rejectNonZipOffice(input.bytes, '워드 문서')
    const archive = openZip(input.bytes, input.limits)
    if (!archive.has('word/document.xml')) throw new ReadFailure('corrupt', '워드 문서의 본문(word/document.xml)이 없습니다')
    // mammoth 가 풀 조각을 먼저 우리 상한 안에서 풀어 봅니다(그림은 mammoth 도 풀지 않습니다).
    archive.verify((entry) => !/^word\/media\//i.test(entry.name) && !/\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|bin)$/i.test(entry.name))

    let html: string
    try {
      const result = await mammoth.convertToHtml(
        { buffer: Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength) },
        {
          // 그림의 바이트를 읽지 않습니다(읽기 함수를 부르지 않음). 대체 글만 남습니다.
          convertImage: mammoth.images.imgElement(async () => ({ src: '' })),
          externalFileAccess: false,
          includeEmbeddedStyleMap: false,
        },
      )
      html = result.value
    } catch (error) {
      throw new ReadFailure('corrupt', `워드 문서를 읽지 못했습니다 (${describeError(error)})`)
    }
    return { text: htmlToMarkdown(html), method: 'text', pages: null }
  },
}
