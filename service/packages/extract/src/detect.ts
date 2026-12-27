/**
 * 형식 판별 — 파일의 앞부분(매직 바이트, file-type)과 파일 이름의 확장자를 함께 봅니다.
 *
 * 결과는 네 갈래입니다.
 *   read           읽기 처리기가 있는 형식: text · markdown · code · docx · pdf · hwpx · xlsx · pptx · hwp(HWP 5.x) · html · shortcut(바로가기)
 *   zip-unknown    zip 인데 확장자로는 무엇인지 모름 → 안의 조각 이름을 보고 정합니다(sniffZipFormat). 문서가 아니면 압축 파일(archive)
 *   unsupported    문서나 압축 파일인데 처리기가 없음 → 읽기 실패 '미지원'(HWP 3.x, 옛 오피스 이진 형식, 7z·rar·tar 등)
 *   metadata-only  글로 읽을 수 없는 형식(그림, 소리, 영상, 실행 파일, 글꼴 등) → 실패가 아니라 '파일 정보만'
 *
 * 순서: 내용(매직 바이트)이 확장자보다 먼저입니다. 확장자가 .txt 여도 내용이 PNG 면 그림입니다.
 * 내용으로 알 수 없을 때만 확장자를 보고, 확장자도 모르면 글로 읽어 봅니다(글이 아니면 처리기가 '파일 정보만'으로 돌립니다).
 * 파일 이름은 힌트일 뿐입니다 — 이름에 든 어떤 것도 실행하거나 경로로 쓰지 않습니다.
 */
import { fileTypeFromBuffer } from 'file-type'
import { looksLikeZip, type ZipArchive } from './zip.ts'

export type FormatId = 'text' | 'markdown' | 'code' | 'docx' | 'pdf' | 'hwpx' | 'xlsx' | 'pptx' | 'hwp' | 'html' | 'shortcut' | 'archive' | 'mail' | 'mailbox'
export type TextFormatId = 'text' | 'markdown' | 'code'

export type Detection =
  | { outcome: 'read'; format: FormatId }
  | { outcome: 'zip-unknown' }
  | { outcome: 'unsupported'; what: string }
  | { outcome: 'metadata-only'; what: string }

/** 판별에 읽는 앞부분의 크기 */
export const DETECT_HEAD_BYTES = 8192

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'mdown', 'mkd'])

const CODE_EXTENSIONS = new Set([
  // 소스코드
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'pyi', 'java', 'kt', 'kts', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs', 'rb', 'php',
  'swift', 'scala', 'sql', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'lua', 'pl', 'pm', 'r', 'dart', 'ex', 'exs', 'erl', 'clj', 'cljs', 'hs', 'fs',
  'vb', 'vbs', 'asm', 's', 'm', 'mm', 'groovy', 'gradle', 'proto', 'graphql', 'gql', 'tf', 'hcl', 'sol', 'zig', 'nim', 'jl', 'pas', 'ipynb',
  // 화면
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less', 'vue', 'svelte', 'astro', 'jsp', 'asp', 'aspx', 'erb', 'ejs', 'hbs', 'mustache', 'svg',
  // 구조가 있는 설정·자료
  'json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'xml', 'xsd', 'xsl', 'xslt', 'plist', 'csproj', 'sln', 'cmake', 'mk',
])

const CODE_FILE_NAMES = new Set(['dockerfile', 'makefile', 'gnumakefile', 'cmakelists.txt', 'rakefile', 'gemfile', 'jenkinsfile', 'vagrantfile', 'procfile'])

const TEXT_EXTENSIONS = new Set([
  'txt', 'text', 'log', 'csv', 'tsv', 'conf', 'cfg', 'cnf', 'ini', 'env', 'properties', 'rst', 'adoc', 'asciidoc', 'tex', 'bib', 'srt', 'vtt', 'sub', 'smi', 'ics',
  'vcf', 'eml', 'nfo', 'diff', 'patch', 'org', 'info', 'list', 'lst', 'out', 'err', 'me', 'readme', 'license', 'authors', 'changelog', 'reg', 'gitignore',
  'gitattributes', 'editorconfig', 'dockerignore', 'npmignore', 'example', 'sample', 'template', 'tmpl', 'lock',
])

/** 글만 뽑아 읽는 HTML */
const HTML_EXTENSIONS = new Set(['html', 'htm', 'xhtml'])
/** 내용이 이 PC 에 없고 다른 곳을 가리키는 바로가기 파일(processors/shortcut.ts) */
export const SHORTCUT_EXTENSIONS = new Set(['url', 'webloc', 'desktop', 'gdoc', 'gsheet', 'gslides', 'gdraw', 'gform', 'gmap', 'gsite', 'gtable', 'gjam', 'gscript', 'glink'])

const DOCX_EXTENSIONS = new Set(['docx', 'docm', 'dotx', 'dotm'])
const XLSX_EXTENSIONS = new Set(['xlsx', 'xlsm', 'xltx', 'xltm'])
const PPTX_EXTENSIONS = new Set(['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm'])

/** 복합 문서(CFB) 머리글을 쓰는 옛 문서 형식의 확장자 */
const LEGACY_DOCUMENT_EXTENSIONS = new Set(['hwp', 'hwt', 'doc', 'dot', 'xls', 'xlt', 'ppt', 'pps', 'pot', 'msg', 'vsd', 'pub', 'mpp'])

/** 내용이 글이 아니어도(판별 실패) 문서로 보아 '미지원'으로 적는 확장자 */
const DOCUMENT_ONLY_EXTENSIONS = new Set([...LEGACY_DOCUMENT_EXTENSIONS, 'rtf', 'odt', 'ods', 'odp', 'epub', 'xlsb'])

/** file-type 이 알아보는 형식 가운데 압축 파일 */
const ARCHIVE_TYPES = new Set(['zip', '7z', 'rar', 'tar', 'tar.gz', 'gz', 'bz2', 'xz', 'zst', 'lz', 'lz4', 'lzh', 'arj', 'ace', 'cab', 'cpio', 'ar'])
/** file-type 이 알아보는 형식 가운데 처리기가 없는 문서·메일 보관 파일 */
const UNSUPPORTED_DOCUMENT_TYPES = new Set(['rtf', 'mobi', 'chm', 'pst', 'indd'])
/** file-type 이 알아보지만 실제로는 글인 형식 → 글로 읽습니다 */
const TEXT_LIKE_TYPES = new Set(['xml', 'ics', 'vcf', 'vtt', 'reg', 'pgp'])

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const HWP3_MAGIC = 'HWP Document File'

/** 경로가 섞여 와도 마지막 마디만 봅니다 */
export function baseNameOf(fileName: string): string {
  const cut = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'))
  return cut < 0 ? fileName : fileName.slice(cut + 1)
}

/** 확장자(점 없이, 소문자). 없으면 빈 글자. `.gitignore` 처럼 점으로 시작하는 이름은 점 뒤를 확장자로 봅니다 */
export function extensionOfName(fileName: string): string {
  const base = baseNameOf(fileName)
  const dot = base.lastIndexOf('.')
  if (dot < 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

/** 이름으로 본 글 형식. 모르는 확장자면 null(내용을 읽어 보고 정합니다) */
export function textFormatByName(fileName: string): TextFormatId | null {
  const base = baseNameOf(fileName).toLowerCase()
  if (CODE_FILE_NAMES.has(base)) return 'code'
  const ext = extensionOfName(base)
  if (MARKDOWN_EXTENSIONS.has(ext)) return 'markdown'
  if (CODE_EXTENSIONS.has(ext)) return 'code'
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  return null
}

function startsWith(head: Uint8Array, magic: readonly number[], at = 0): boolean {
  if (head.length < at + magic.length) return false
  for (let i = 0; i < magic.length; i += 1) if (head[at + i] !== magic[i]) return false
  return true
}

/** PDF 머리글은 맨 앞이 아니라 앞의 1024바이트 안에 있으면 됩니다 */
function hasPdfHeader(head: Uint8Array): boolean {
  const end = Math.min(head.length - PDF_MAGIC.length, 1024)
  for (let at = 0; at <= end; at += 1) if (head[at] === 0x25 && startsWith(head, PDF_MAGIC, at)) return true
  return false
}

export function isCfb(head: Uint8Array): boolean {
  return startsWith(head, CFB_MAGIC)
}

function ooxmlFormatByExtension(ext: string): FormatId | null {
  if (DOCX_EXTENSIONS.has(ext)) return 'docx'
  if (XLSX_EXTENSIONS.has(ext)) return 'xlsx'
  if (PPTX_EXTENSIONS.has(ext)) return 'pptx'
  return null
}

export async function detectFormat(input: { fileName: string; head: Uint8Array }): Promise<Detection> {
  const { head } = input
  const ext = extensionOfName(input.fileName)

  if (hasPdfHeader(head)) return { outcome: 'read', format: 'pdf' }

  if (looksLikeZip(head)) {
    const ooxml = ooxmlFormatByExtension(ext)
    if (ooxml !== null) return { outcome: 'read', format: ooxml }
    if (ext === 'hwpx') return { outcome: 'read', format: 'hwpx' }
    return { outcome: 'zip-unknown' }
  }

  if (isCfb(head)) {
    // 암호를 건 워드·엑셀·파워포인트 문서는 zip 이 아니라 복합 문서 안에 암호화돼 들어 있습니다. 그 처리기가 '암호'로 적습니다.
    const ooxml = ooxmlFormatByExtension(ext)
    if (ooxml !== null) return { outcome: 'read', format: ooxml }
    if (ext === 'hwp' || ext === 'hwt') return { outcome: 'read', format: 'hwp' }
    if (LEGACY_DOCUMENT_EXTENSIONS.has(ext)) return { outcome: 'unsupported', what: `옛 이진 문서 형식(.${ext})` }
    return { outcome: 'metadata-only', what: '복합 문서 형식의 파일' }
  }

  if (Buffer.from(head.subarray(0, HWP3_MAGIC.length)).toString('latin1') === HWP3_MAGIC) {
    return { outcome: 'unsupported', what: '옛 한글 문서(HWP 3.x)' }
  }

  let sniffed: { ext: string; mime: string } | undefined
  try {
    sniffed = await fileTypeFromBuffer(head)
  } catch {
    sniffed = undefined
  }
  if (sniffed !== undefined && !TEXT_LIKE_TYPES.has(sniffed.ext)) {
    if (ARCHIVE_TYPES.has(sniffed.ext)) return { outcome: 'unsupported', what: `압축 파일(${sniffed.ext})` }
    if (UNSUPPORTED_DOCUMENT_TYPES.has(sniffed.ext)) return { outcome: 'unsupported', what: `처리기가 없는 문서 형식(${sniffed.ext})` }
    return { outcome: 'metadata-only', what: `글이 아닌 형식(${sniffed.mime})` }
  }

  // 메일 내보내기 파일(processors/mail.ts)
  if (ext === 'eml') return { outcome: 'read', format: 'mail' }
  if (ext === 'mbox') return { outcome: 'read', format: 'mailbox' }
  if (SHORTCUT_EXTENSIONS.has(ext)) return { outcome: 'read', format: 'shortcut' }
  if (HTML_EXTENSIONS.has(ext)) return { outcome: 'read', format: 'html' }
  const byName = textFormatByName(input.fileName)
  if (byName !== null) return { outcome: 'read', format: byName }
  // 내용이 그 형식의 모양이 아닌데 확장자는 문서인 파일(깨졌거나 다른 것).
  if (ext === 'pdf' || ext === 'hwpx' || ooxmlFormatByExtension(ext) !== null) {
    return { outcome: 'read', format: ext === 'pdf' ? 'pdf' : ext === 'hwpx' ? 'hwpx' : (ooxmlFormatByExtension(ext) as FormatId) }
  }
  if (DOCUMENT_ONLY_EXTENSIONS.has(ext)) return { outcome: 'unsupported', what: `처리기가 없는 문서 형식(.${ext})` }
  if (ARCHIVE_TYPES.has(ext) || ext === 'tgz' || ext === 'jar' || ext === 'war') return { outcome: 'unsupported', what: `압축 파일(.${ext})` }
  // 모르는 확장자: 글로 읽어 봅니다. 글이 아니면 글 처리기가 '파일 정보만'으로 돌립니다.
  return { outcome: 'read', format: 'text' }
}

/** zip 안의 조각 이름으로 문서 형식을 정합니다. 문서가 아니면 null(보통의 압축 파일) */
export function sniffZipFormat(archive: Pick<ZipArchive, 'has'>): FormatId | null {
  if (archive.has('word/document.xml')) return 'docx'
  if (archive.has('xl/workbook.xml')) return 'xlsx'
  if (archive.has('ppt/presentation.xml')) return 'pptx'
  if (archive.has('Contents/content.hpf') || archive.has('Contents/section0.xml')) return 'hwpx'
  return null
}
