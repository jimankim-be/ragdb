/**
 * 폴더로 내보낼 때의 이름과 경로(순수 함수).
 */
import { v1 } from '@ragdb/contract'
import { toPathKey } from '@ragdb/core'
import { disk } from '@ragdb/ingest'
import { plainLine } from '../../plain-line.ts'
import { maskText } from './clean.ts'
import type { FolderMarker } from './files.ts'

export interface NamedDoc {
  itemId: string
  fileName: string
  /** 점 없이, 소문자 */
  extension: string
  /** 갈래의 열쇠 또는 'etc' */
  folder: string
}

const NAME_MAX = 60
const MARKDOWN = new Set(['md', 'markdown', 'mdx'])
/** 도구가 그 폴더의 지침으로 저절로 읽는 이름. 저장소의 CLAUDE.md 를 그대로 베끼면 사본이 지침이 되고 안의 '@경로' 도 풀립니다 */
const INSTRUCTIONS = /^(claude|claude\.local|agents|agents\.override|gemini)$/i
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
/** 파일 이름에 쓸 수 없는 글자에 더해, nameText 가 지우거나 바꾸는 글자(「」 와 보이지 않는 글자)도 파일 이름에 두지 않습니다. 글에 적힌 경로가 파일과 같아야 합니다 */
const NOT_IN_NAME = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>:"/\\|?*@#[\]`「」]/gu

/** 표의 칸과 지도의 표시를 만들지 못하게 바꾸는 글자. 지우면 `/loans/<id>` 가 `/loans/id` 라는 다른 주소로 읽힙니다 */
const WIDE: Record<string, string> = { '<': '＜', '>': '＞', '|': '／' }

const cut = (text: string, max: number): string => [...text].slice(0, max).join('')
const trimmed = (text: string): string => text.replace(/^[\s.]+|[\s.]+$/gu, '')

/** 어느 PC에서나 파일 이름으로 쓸 수 있는 이름. 쓸 글자가 없으면 자료 번호 */
export function safeName(name: string, itemId: string): string {
  const clean = trimmed(cut(trimmed(name.normalize('NFC').replace(NOT_IN_NAME, '_').replace(/\s+/gu, ' ')), NAME_MAX))
  const safe = RESERVED.test(clean) ? `_${clean}` : clean
  return disk.badNamePart(safe) ? itemId : safe
}

/** 자료에서 온 이름 · 제목 · 경로를 글에 싣는 유일한 길. map 이면(CLAUDE.md) '@' 를 '＠' 로 바꿔 끌어오기가 되지 않게 합니다 */
export function nameText(text: string, max: number, roots: readonly string[], opts: { map?: boolean } = {}): string {
  const mask = (value: string): string => maskText(value, roots).text
  // 가린 뒤에 글자를 지우고, 지우거나 잘라서 새로 드러난 것이 없게 그때마다 다시 가립니다.
  let out = mask(mask(plainLine(text, Infinity)).replace(/[`「」]/g, '').replace(/[<>|]/g, (char) => WIDE[char] as string))
  if (opts.map === true) out = out.replace(/@/g, '＠')
  return cut(mask(cut(out, max)), max).trim()
}

export const linkPathOf = (docPath: string): string => docPath.replace(/^guide\//, 'guide/links/')

/**
 * 자료 번호 → 'guide/…/….md'. docs 는 경로 차례(같으면 자료 번호 차례)로 줍니다.
 * 전에 준 이름은 지키고, 표지에 남은 다른 자료의 경로는 주지 않습니다(그 파일을 지우거나 남의 글을 가리키게 됩니다).
 */
export function assignPaths(docs: readonly NamedDoc[], before: FolderMarker['files']): Map<string, string> {
  const owners = new Map<string, string>()
  const mine = new Map<string, string[]>()
  for (const [path, file] of Object.entries(before)) {
    owners.set(toPathKey(path), file.item ?? '')
    if (file.item !== undefined && !path.startsWith('guide/links/')) mine.set(file.item, [...(mine.get(file.item) ?? []), path])
  }
  const out = new Map<string, string>()
  const used = new Set<string>()
  const give = (itemId: string, path: string): boolean => {
    const keys = [toPathKey(path), toPathKey(linkPathOf(path))]
    if (used.has(keys[0] as string) || keys.some((key) => (owners.get(key) ?? itemId) !== itemId)) return false
    used.add(keys[0] as string)
    out.set(itemId, path)
    return true
  }
  const candidates = (doc: NamedDoc): string[] => {
    const name = MARKDOWN.has(doc.extension) ? doc.fileName.replace(/\.[^.]*$/, '') : doc.fileName
    const safe = safeName(name, doc.itemId)
    const base = `guide/${doc.folder}/${INSTRUCTIONS.test(safe) ? '_' : ''}${safe}`
    return [`${base}.md`, `${base}~${doc.itemId.slice(-6)}.md`, `${base}~${doc.itemId}.md`]
  }
  const rest: { doc: NamedDoc; paths: string[] }[] = []
  for (const doc of docs) {
    const paths = candidates(doc)
    const keys = new Set(paths.map(toPathKey))
    const kept = (mine.get(doc.itemId) ?? []).find((path) => keys.has(toPathKey(path)))
    if (kept === undefined || !give(doc.itemId, kept)) rest.push({ doc, paths })
  }
  for (const { doc, paths } of rest) paths.some((path) => give(doc.itemId, path))
  return out
}

const TOP_FILES = new Set(['CLAUDE.md', 'AGENTS.md', 'repos.md', '.gitignore', 'guide/index.md'])
const FOLDERS = new Set<string>([...v1.DOC_KIND_KEYS, 'etc'])

/** 우리가 쓰는 자리인가. 표지는 남이 고칠 수 있는 파일이라, 쓰거나 지우기 전에 모든 경로를 이것으로 봅니다 */
export function isOurPath(rel: string): boolean {
  const parts = disk.cleanupRelParts(rel)
  if (parts === null || parts.some(disk.badNamePart)) return false
  if (TOP_FILES.has(rel)) return true
  const [folder, name, ...more] = parts[1] === 'links' ? parts.slice(2) : parts.slice(1)
  return parts[0] === 'guide' && more.length === 0 && folder !== undefined && FOLDERS.has(folder) && name !== undefined && name.length > 3 && name.endsWith('.md')
}
