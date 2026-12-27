/**
 * 수집 경로 밖으로 새지 않게 하는 경로 검사.
 *
 * git 의 목록(.git/index)과 장부의 줄(batch_entry.rel_path)에 든 경로는 데이터입니다. 그대로 이어 붙여 읽으면
 * `../` 가 든 경로나 정션 아래의 경로로 수집 경로 밖의 파일을 받게 됩니다. 파일을 열기 전에 이 파일의 검사를 거칩니다.
 *
 *   safeRelParts     상대 경로를 조각으로 나눕니다. 밖을 가리킬 수 있는 모양이면 null
 *   resolveInside    뿌리 아래의 절대 경로로 바꿉니다. 뿌리 밖이면 null
 *   createLinkGuard  부모 폴더 가운데 링크(심볼릭 링크, 정션)가 있는지 봅니다(폴더별로 한 번만 살핍니다)
 */
import type { Dirent } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * 구분자 `/` 로 적힌 상대 경로를 조각으로 나눕니다.
 * 빈 조각 · `.` · `..` · 역슬래시 · NUL 이 있거나 `/` 로 시작하면 null 입니다.
 * Windows 에서는 `:` 가 든 조각도 받지 않습니다(드라이브 글자, 대체 데이터 스트림).
 */
export function safeRelParts(relPath: string): string[] | null {
  if (relPath === '' || relPath.includes('\\') || relPath.includes('\0')) return null
  const parts = relPath.split('/')
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') return null
    if (process.platform === 'win32' && part.includes(':')) return null
  }
  return parts
}

/** 뿌리 아래의 절대 경로. 정규화한 결과가 뿌리 밖(또는 뿌리 자신)이면 null */
export function resolveInside(rootAbs: string, relPath: string): string | null {
  const parts = safeRelParts(relPath)
  if (parts === null) return null
  const root = resolve(rootAbs)
  const abs = resolve(root, ...parts)
  const rel = relative(root, abs)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return abs
}

export interface LinkGuard {
  /**
   * rootAbs 아래 parts 의 앞 count 개 조각이 이루는 폴더들을 차례로 보아, 링크인 첫 폴더까지의 조각 수를 돌려줍니다.
   * 링크가 없으면 null. 살필 수 없는 폴더(없음, 권한)는 링크가 아닌 것으로 칩니다(그 뒤의 파일 읽기가 사정을 적습니다).
   */
  firstLinkDepth(rootAbs: string, parts: readonly string[], count: number): Promise<number | null>
}

export function createLinkGuard(): LinkGuard {
  const seen = new Map<string, Promise<boolean>>()
  const isLink = (abs: string): Promise<boolean> => {
    let known = seen.get(abs)
    if (known === undefined) {
      known = lstat(abs).then(
        (info) => info.isSymbolicLink(),
        () => false,
      )
      seen.set(abs, known)
    }
    return known
  }
  return {
    async firstLinkDepth(rootAbs, parts, count) {
      let dir = rootAbs
      for (let depth = 1; depth <= Math.min(count, parts.length); depth += 1) {
        dir = join(dir, parts[depth - 1] as string)
        if (await isLink(dir)) return depth
      }
      return null
    },
  }
}

export type DirentKind = 'link' | 'dir' | 'file' | 'other'

/**
 * readdir 가 알려 준 항목의 종류. '링크'라고 알린 항목은 lstat 로 한 번 더 봅니다 —
 * Windows 의 readdir 는 클라우드 동기화 폴더(OneDrive 등)의 재분석 지점까지 링크로 알릴 수 있는데,
 * lstat 는 진짜 링크(심볼릭 링크·정션)만 링크라고 합니다. 확인하지 못하면 링크로 둡니다(따라가지 않는 쪽).
 */
export async function direntKind(dirent: Pick<Dirent, 'isSymbolicLink' | 'isDirectory' | 'isFile'>, abs: string): Promise<DirentKind> {
  if (!dirent.isSymbolicLink()) return dirent.isDirectory() ? 'dir' : dirent.isFile() ? 'file' : 'other'
  try {
    const info = await lstat(abs)
    if (info.isSymbolicLink()) return 'link'
    return info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other'
  } catch {
    return 'link'
  }
}

/** 실제 경로(짧은 이름 8.3 · 대소문자를 디스크의 모양으로 푼 것). 풀지 못하면 받은 값 그대로 */
export async function realPathOf(abs: string): Promise<string> {
  try {
    return await realpath(abs)
  } catch {
    return resolve(abs)
  }
}
