/**
 * 살펴보기 — 화면 안의 폴더 탐색기와, 살펴볼 폴더의 경로 검사. 답은 폴더 이름뿐입니다(파일 이름·개수·내용 없음).
 *
 *   checkFolderPath   절대 경로인지, `..` 조각이 없는지, 어느 조각도 링크·정션이 아닌지, 데이터 폴더(와 그 안)가 아닌지,
 *                     시험용 울타리(sandbox) 밖이 아닌지. 걸리면 까닭을 돌려줍니다. 네트워크 위치와 쓸 수 없는 글자는
 *                     HTTP 쪽(routes/v1)의 검사가 먼저 거릅니다.
 *   listDirs          폴더 하나의 하위 폴더 이름(이름순, 많아야 2000). 링크는 표시만 하고 안을 읽지 않습니다.
 *   listRoots         뿌리 목록: 로컬 디스크의 드라이브 글자(네트워크로 이은 드라이브는 뺌). sandbox 가 있으면 그 폴더 하나.
 *
 * 원본을 고치는 호출은 없습니다(readdir · lstat · existsSync · realpath 뿐).
 */
import { existsSync } from 'node:fs'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { toRootKey } from '@ragdb/core'
import { direntKind, realPathOf } from '../safe-path.ts'

export const DIR_LIST_LIMIT = 2000
/** 목록에서 빼는 시스템 폴더 이름(소문자) */
const HIDDEN_DIRS: ReadonlySet<string> = new Set(['$recycle.bin', 'system volume information'])

export interface BrowseGuard {
  /** 데이터 폴더(RAGDB_HOME). 자신과 그 안은 보여 주지 않습니다 */
  dataRoot: string
  /** 시험용 울타리. 있으면 그 폴더(와 그 안)만 */
  sandbox: string | null
}

export type FolderCheck = { ok: true; abs: string } | { ok: false; status: 'invalid_input' | 'not_found'; message: string }

const isInside = (parentKey: string, childKey: string): boolean => childKey === parentKey || childKey.startsWith(parentKey.endsWith('/') ? parentKey : `${parentKey}/`)

/** 드라이브(또는 파일 시스템)의 뿌리인지 */
export function isDriveRoot(abs: string): boolean {
  const resolved = resolve(abs)
  return parse(resolved).root === resolved
}

/** 뿌리에서부터의 조각들: ['C:\\', 'sandbox', '자료'] */
function partsOf(abs: string): { root: string; parts: string[] } {
  const resolved = resolve(abs)
  const root = parse(resolved).root
  return { root, parts: resolved.slice(root.length).split(sep).filter((part) => part !== '') }
}

/**
 * 살펴보거나 탐색할 폴더의 경로를 검사합니다. 디스크는 lstat 로만 봅니다(링크를 따라가지 않습니다).
 * needDir 이 true 면 있는 폴더여야 합니다(파일이면 '폴더만 살펴봅니다').
 */
export async function checkFolderPath(path: string, guard: BrowseGuard): Promise<FolderCheck> {
  const bad = (message: string): FolderCheck => ({ ok: false, status: 'invalid_input', message })
  if (!isAbsolute(path)) return bad('이 PC 의 절대 경로여야 합니다')
  if (path.split(/[\\/]/).some((part) => part === '..' || part === '.')) return bad("경로에 '..' 이나 '.' 조각을 쓸 수 없습니다")
  const abs = resolve(path)
  const key = toRootKey(abs)
  if (isInside(toRootKey(guard.dataRoot), key)) return bad('이 프로그램의 데이터 폴더는 살펴보지 않습니다')
  if (guard.sandbox !== null && !isInside(toRootKey(guard.sandbox), key)) return bad('시험용 울타리 밖의 경로입니다')

  // 어느 조각이든 링크·정션이면 받지 않습니다(따라가면 엉뚱한 곳을 읽게 됩니다).
  const { root, parts } = partsOf(abs)
  let at = root
  for (let depth = 0; depth < parts.length; depth += 1) {
    at = join(at, parts[depth] as string)
    let info
    try {
      info = await lstat(at)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, status: 'not_found', message: '없는 폴더입니다' }
      if (code === 'EACCES' || code === 'EPERM') return bad('이 폴더를 읽을 권한이 없습니다')
      return bad(`경로를 확인하지 못했습니다(${code ?? 'UNKNOWN'})`)
    }
    if (info.isSymbolicLink()) return bad('링크(바로 가는 폴더·정션)는 따라가지 않습니다. 실제 폴더를 골라 주세요')
    if (depth === parts.length - 1 && !info.isDirectory()) return bad('폴더만 살펴봅니다')
    if (depth < parts.length - 1 && !info.isDirectory()) return { ok: false, status: 'not_found', message: '없는 폴더입니다' }
  }
  // 글자 비교만으로는 짧은 이름(8.3)이나 다른 모양으로 적힌 경로가 빠져나갑니다. 실제 경로로 한 번 더 견줍니다.
  const realKey = toRootKey(await realPathOf(abs))
  if (isInside(toRootKey(await realPathOf(guard.dataRoot)), realKey) || isInside(toRootKey(guard.dataRoot), realKey)) return bad('이 프로그램의 데이터 폴더는 살펴보지 않습니다')
  return { ok: true, abs }
}

export interface DirRow {
  name: string
  path: string
  marks: Array<'repo' | 'added' | 'link' | 'cloud'>
  enterable: boolean
}

export interface ListDirsInput extends BrowseGuard {
  /** 이미 넣은 곳의 뿌리 열쇠 */
  addedKeys: ReadonlySet<string>
  /** OneDrive 폴더의 뿌리 열쇠 */
  cloudKeys: readonly string[]
  limit?: number
}

/** 폴더 하나의 하위 폴더 목록. abs 는 checkFolderPath 를 지난 값이어야 합니다 */
export async function listDirs(abs: string, input: ListDirsInput): Promise<{ dirs: DirRow[]; truncated: boolean }> {
  const limit = input.limit ?? DIR_LIST_LIMIT
  const dataKey = toRootKey(input.dataRoot)
  const dataRealKey = toRootKey(await realPathOf(input.dataRoot))
  const dirents = await readdir(abs, { withFileTypes: true })
  const names: Array<{ name: string; link: boolean }> = []
  for (const dirent of dirents) {
    // 폴더와 링크만 봅니다. 파일은 이름도 세지 않습니다.
    // readdir 가 링크라고 알린 것은 lstat 로 한 번 더 봅니다(동기화 폴더의 폴더가 링크로 읽히는 경우를 가립니다).
    if (!dirent.isSymbolicLink() && !dirent.isDirectory()) continue
    const kind = await direntKind(dirent, join(abs, dirent.name))
    if (kind !== 'link' && kind !== 'dir') continue
    const link = kind === 'link'
    if (HIDDEN_DIRS.has(dirent.name.toLowerCase())) continue
    names.push({ name: dirent.name, link })
  }
  names.sort((a, b) => {
    const left = a.name.normalize('NFC').toLowerCase()
    const right = b.name.normalize('NFC').toLowerCase()
    return left < right ? -1 : left > right ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  })
  const dirs: DirRow[] = []
  let truncated = false
  for (const entry of names) {
    const path = join(abs, entry.name)
    const key = toRootKey(path)
    if (isInside(dataKey, key) || isInside(dataRealKey, key)) continue
    if (dirs.length >= limit) {
      truncated = true
      break
    }
    if (entry.link) {
      // 링크·정션: 표시만 하고 들어가지 않습니다. 대상이 무엇인지 살피지 않습니다.
      dirs.push({ name: entry.name, path, marks: ['link'], enterable: false })
      continue
    }
    const marks: DirRow['marks'] = []
    if (existsSync(join(path, '.git'))) marks.push('repo')
    if (input.addedKeys.has(key)) marks.push('added')
    if (input.cloudKeys.some((cloudKey) => isInside(cloudKey, key))) marks.push('cloud')
    dirs.push({ name: entry.name, path, marks, enterable: true })
  }
  return { dirs, truncated }
}

/** 위치 마디: 첫 마디는 '이 PC'(뿌리 목록) */
export function crumbsOf(abs: string): Array<{ label: string; path: string | null }> {
  const { root, parts } = partsOf(abs)
  const crumbs: Array<{ label: string; path: string | null }> = [{ label: '이 PC', path: null }]
  crumbs.push({ label: root.length > 1 ? root.replace(/[\\/]+$/, '') : root, path: root })
  let at = root
  for (const part of parts) {
    at = join(at, part)
    crumbs.push({ label: part, path: at })
  }
  return crumbs
}

/** 위 폴더. 드라이브 뿌리(와 울타리의 뿌리)에서는 null — 뿌리 목록으로 갑니다 */
export function parentOf(abs: string, sandbox: string | null): string | null {
  if (isDriveRoot(abs)) return null
  if (sandbox !== null && toRootKey(sandbox) === toRootKey(abs)) return null
  return dirname(resolve(abs))
}

export interface RootProbe {
  /** 드라이브 뿌리의 실제 경로를 돌려줍니다(없으면 예외). 기본은 fs.realpath */
  realpath(path: string): Promise<string>
  timeoutMs?: number
}

let rootsCache: { at: number; roots: DirRow[] } | null = null
const ROOTS_CACHE_MS = 30_000

/**
 * 뿌리 목록. sandbox 가 있으면 그 폴더 하나뿐입니다.
 * Windows: C~Z 가운데 있는 드라이브만. 실제 경로가 `\\서버\공유` 로 풀리는 드라이브(네트워크로 이은 것)와 제때 답하지 않는 드라이브는 뺍니다.
 * 그 밖의 운영체제: `/` 하나.
 */
export async function listRoots(input: { sandbox: string | null; platform?: NodeJS.Platform; probe?: RootProbe; nowMs?: number }): Promise<DirRow[]> {
  if (input.sandbox !== null) {
    const path = resolve(input.sandbox)
    return [{ name: basename(path), path, marks: [], enterable: true }]
  }
  const platform = input.platform ?? process.platform
  if (platform !== 'win32') return [{ name: '/', path: '/', marks: [], enterable: true }]
  const now = input.nowMs ?? Date.now()
  if (input.probe === undefined && rootsCache !== null && now - rootsCache.at < ROOTS_CACHE_MS) return rootsCache.roots
  const probe = input.probe ?? { realpath: (path: string) => realpath(path) }
  const timeoutMs = probe.timeoutMs ?? 1500
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
  const checked = await Promise.all(
    letters.map(async (letter): Promise<DirRow | null> => {
      const path = `${letter}:\\`
      let timer: NodeJS.Timeout | undefined
      try {
        const real = await Promise.race([
          probe.realpath(path),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
          }),
        ])
        // 네트워크로 이은 드라이브는 실제 경로가 \\서버\공유 로 풀립니다.
        if (/^[\\/]{2}/.test(real)) return null
        return { name: `${letter}:`, path, marks: [], enterable: true }
      } catch {
        return null
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }),
  )
  const roots = checked.filter((row): row is DirRow => row !== null)
  if (input.probe === undefined) rootsCache = { at: now, roots }
  return roots
}
