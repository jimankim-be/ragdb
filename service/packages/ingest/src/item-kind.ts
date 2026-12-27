/**
 * 자료 종류(화면의 ItemKind) 정하기 — 파일 이름으로 먼저 보고, 확장자로 알 수 없을 때만 내용의 앞머리를 봅니다(file-type).
 *
 *   저장소 안의 파일         code/<구실>   code · doc · config · test · asset
 *   저장소 밖의 소스코드     code/code
 *   그 밖                    document/<형식>
 *
 * 여기서 정하는 것은 목록에 보일 종류뿐입니다. 글을 어떻게 읽을지는 읽기 처리기(extract)가 따로 정합니다.
 */
import { fileTypeFromBuffer } from 'file-type'
import type { CodeRole, DocumentFormat, ItemKind } from '@ragdb/contract'

const DOCUMENT_BY_EXT: Record<string, DocumentFormat> = {
  pdf: 'pdf',
  hwp: 'hwp',
  hwpx: 'hwp',
  doc: 'docx',
  docx: 'docx',
  xls: 'xlsx',
  xlsx: 'xlsx',
  xlsm: 'xlsx',
  csv: 'xlsx',
  tsv: 'xlsx',
  ppt: 'pptx',
  pptx: 'pptx',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  bmp: 'image',
  webp: 'image',
  tif: 'image',
  tiff: 'image',
  heic: 'image',
  svg: 'image',
  ico: 'image',
  txt: 'text',
  text: 'text',
  log: 'text',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  zip: 'zip',
  '7z': 'zip',
  rar: 'zip',
  tar: 'zip',
  gz: 'zip',
  tgz: 'zip',
  bz2: 'zip',
  xz: 'zip',
  psd: 'design',
  ai: 'design',
  fig: 'design',
  sketch: 'design',
  xd: 'design',
  dwg: 'dwg',
  dxf: 'dwg',
  gdoc: 'shortcut',
  gsheet: 'shortcut',
  gslides: 'shortcut',
  gform: 'shortcut',
  gdraw: 'shortcut',
  gsite: 'shortcut',
  gmap: 'shortcut',
  url: 'shortcut',
  webloc: 'shortcut',
}

const CODE_EXT = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'pyi', 'java', 'kt', 'kts', 'scala', 'groovy', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'vb', 'fs',
  'rb', 'php', 'swift', 'm', 'mm', 'dart', 'lua', 'pl', 'r', 'jl', 'sql', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'html', 'htm', 'css', 'scss', 'sass', 'less',
  'vue', 'svelte', 'astro', 'graphql', 'gql', 'proto', 'tf', 'ipynb', 'ex', 'exs', 'erl', 'clj', 'hs', 'ml', 'asm', 'sol', 'gradle', 'cmake', 'mk',
])

const CONFIG_EXT = new Set(['json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'xml', 'env', 'editorconfig', 'lock', 'plist'])
const CONFIG_NAMES = new Set([
  '.gitignore', '.gitattributes', '.gitmodules', '.editorconfig', '.npmrc', '.nvmrc', '.prettierrc', '.eslintrc', '.dockerignore', 'dockerfile', 'makefile', 'procfile',
  '.env.example', '.env.sample', '.env.template', '.env.dist',
])
const DOC_EXT = new Set(['md', 'markdown', 'mdx', 'txt', 'rst', 'adoc', 'pdf', 'doc', 'docx', 'hwp', 'hwpx', 'ppt', 'pptx', 'xls', 'xlsx'])
const DOC_NAMES = new Set(['readme', 'license', 'licence', 'changelog', 'contributing', 'authors', 'notice', 'copying'])
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e'])

function codeRoleOf(pathKey: string, extension: string): CodeRole {
  const parts = pathKey.split('/')
  const name = parts[parts.length - 1] as string
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  if (parts.slice(0, -1).some((part) => TEST_DIRS.has(part)) || /(^|[._-])(test|spec)([._-]|$)/.test(name) || /_test\.[a-z0-9]+$/.test(name) || name.startsWith('test_')) return 'test'
  // notice.ts · license.py 는 이름만 문서와 같은 코드입니다(license.html 은 문서).
  const sourceFile = CODE_EXT.has(extension) && !/^html?$/.test(extension)
  if (DOC_EXT.has(extension) || (!sourceFile && (DOC_NAMES.has(stem) || DOC_NAMES.has(name)))) return 'doc'
  if (CONFIG_NAMES.has(name) || CONFIG_EXT.has(extension)) return 'config'
  if (CODE_EXT.has(extension)) return 'code'
  if (extension in DOCUMENT_BY_EXT) return 'asset'
  // 확장자가 없거나 모르는 파일: 글로 읽히는지는 읽기 처리기가 봅니다. 목록에서는 코드로 둡니다.
  return 'code'
}

/** 파일 이름만으로 정합니다. 알 수 없으면 null */
export function kindByName(pathKey: string, extension: string, inRepo: boolean): ItemKind | null {
  if (inRepo) return `code/${codeRoleOf(pathKey, extension)}`
  const format = DOCUMENT_BY_EXT[extension]
  if (format !== undefined) return `document/${format}`
  if (CODE_EXT.has(extension)) return 'code/code'
  if (CONFIG_EXT.has(extension)) return 'code/config'
  return null
}

const MIME_PREFIX: Array<[prefix: string, format: DocumentFormat]> = [
  ['application/pdf', 'pdf'],
  ['image/', 'image'],
  ['application/zip', 'zip'],
  ['application/x-7z-compressed', 'zip'],
  ['application/gzip', 'zip'],
  ['application/x-tar', 'zip'],
  ['application/vnd.rar', 'zip'],
  ['application/x-rar', 'zip'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml', 'xlsx'],
  ['application/vnd.openxmlformats-officedocument.presentationml', 'pptx'],
  ['application/x-hwp', 'hwp'],
]

/** 글처럼 보이는지: 앞머리에 NUL 이 없으면 글로 봅니다(UTF-16 BOM 이 있으면 글) */
function looksLikeText(head: Uint8Array): boolean {
  if (head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff))) return true
  const limit = Math.min(head.length, 8192)
  for (let at = 0; at < limit; at += 1) if (head[at] === 0) return false
  return true
}

/**
 * 자료 종류를 정합니다. head 는 파일의 앞머리 바이트(없으면 이름만으로 정합니다).
 * 내용은 데이터로만 봅니다(형식 표지를 읽을 뿐 실행하지 않습니다).
 */
export async function detectItemKind(input: { pathKey: string; extension: string; inRepo: boolean; head: Uint8Array | null }): Promise<ItemKind> {
  const byName = kindByName(input.pathKey, input.extension, input.inRepo)
  if (byName !== null) return byName
  if (input.head !== null && input.head.length > 0) {
    try {
      const sniffed = await fileTypeFromBuffer(input.head.subarray(0, 4100))
      if (sniffed !== undefined) {
        for (const [prefix, format] of MIME_PREFIX) if (sniffed.mime.startsWith(prefix)) return `document/${format}`
        return 'document/other'
      }
    } catch {
      // 형식 표지를 읽다 실패하면 이름만으로 정한 것과 같이 둡니다.
    }
    if (looksLikeText(input.head)) return 'document/text'
  }
  return 'document/other'
}
