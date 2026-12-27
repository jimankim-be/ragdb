/**
 * 종류 묶음 — 섞인 폴더(다운로드 폴더 등)를 "설치 파일 40 · 압축 12 · 문서 85"처럼 한눈에 보는 큰 갈래.
 *
 * 장부의 자료 종류(item.kind)는 읽기 처리기를 고르려고 만든 값이라 설치 파일·영상·소리·글꼴이 모두 'document/other' 입니다.
 * 그래서 확장자를 먼저 보고, 확장자로 알 수 없을 때 자료 종류로 정합니다. 내용은 보지 않습니다(LLM 없이 됨).
 */
import { v1 } from '@ragdb/contract'

type TypeGroup = v1.TypeGroup

const BY_EXT: Record<string, TypeGroup> = {}
const put = (group: TypeGroup, extensions: string): void => {
  for (const extension of extensions.split(' ')) BY_EXT[extension] = group
}
// 자료 종류로는 갈리지 않는 것들
put('installer', 'exe msi msix msixbundle appx appxbundle dmg pkg deb rpm apk ipa appimage iso img vhd vhdx')
put('video', 'mp4 mkv avi mov wmv webm flv m4v mpg mpeg ts m2ts 3gp')
put('audio', 'mp3 wav flac m4a aac ogg wma opus mid midi')
put('font', 'ttf otf woff woff2 ttc eot')
put('shortcut', 'lnk url webloc desktop gdoc gsheet gslides')
put('mail', 'eml msg mbox pst ost')
put('archive', 'zip 7z rar tar gz tgz bz2 xz zst cab jar war egg alz')
put('document', 'pdf hwp hwpx doc docx odt rtf txt text md markdown mdx epub pages')
put('sheet', 'xls xlsx xlsm xlsb csv tsv ods numbers')
put('slides', 'ppt pptx odp key')
put('image', 'png jpg jpeg gif bmp webp tif tiff heic heif svg ico raw cr2 nef')
put('design', 'psd ai fig sketch xd dwg dxf indd')
// 'ts' 는 영상(MPEG-TS)보다 TypeScript 인 경우가 훨씬 많습니다 — 자료 종류가 코드면 아래에서 코드로 갑니다.

const BY_DOCUMENT_FORMAT: Record<string, TypeGroup> = {
  pdf: 'document',
  'pdf-scan': 'document',
  hwp: 'document',
  docx: 'document',
  text: 'document',
  markdown: 'document',
  xlsx: 'sheet',
  pptx: 'slides',
  image: 'image',
  zip: 'archive',
  design: 'design',
  dwg: 'design',
  shortcut: 'shortcut',
}

/** 자료 종류(ItemKind)와 확장자(점 없이 소문자)로 종류 묶음을 정합니다 */
export function typeGroupOf(kind: string, extension: string): TypeGroup {
  if (kind.startsWith('mail/')) return 'mail'
  if (kind.startsWith('code/')) {
    const role = kind.slice('code/'.length)
    if (role === 'config') return 'config'
    if (role === 'code' || role === 'test') return 'code'
    // 저장소 안의 문서·자산은 확장자로 봅니다(README.md → 문서, logo.png → 그림).
    return BY_EXT[extension] ?? (role === 'doc' ? 'document' : 'other')
  }
  const byExt = BY_EXT[extension]
  if (byExt !== undefined) return byExt
  const format = kind.startsWith('document/') ? kind.slice('document/'.length) : ''
  return BY_DOCUMENT_FORMAT[format] ?? 'other'
}

export function typeGroupLabel(group: TypeGroup): string {
  return v1.TYPE_GROUP_LABEL[group]
}

const KB = 1024
const MB = 1024 * 1024

export function sizeBucketOf(bytes: number): v1.SizeBucket {
  if (bytes <= 0) return 'empty'
  if (bytes < 100 * KB) return 'tiny'
  if (bytes < MB) return 'small'
  if (bytes < 10 * MB) return 'medium'
  if (bytes < 100 * MB) return 'large'
  return 'huge'
}
