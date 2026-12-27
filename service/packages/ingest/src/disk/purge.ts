/**
 * 디스크 정리 — 바로 지우기. 이 프로그램에서 원래 파일을 완전히 지우는 곳은 이 파일 하나입니다.
 *
 * 지우는 부름은 둘뿐입니다: unlink(파일 하나 또는 링크 하나)와 rmdir(빈 폴더 하나 또는 접합점 하나 — 옵션 없이).
 * 이 둘은 운영 체제의 뜻으로 안쪽을 지우지 못합니다 — rmdir 은 안이 차 있으면 실패하고, 접합점에 부르면 고리만 끊습니다.
 * 한꺼번에 지우는 부름(fs 의 rm)은 쓰지 않습니다. 다시 해 보지 않고, 읽기 전용을 풀지 않습니다.
 *
 * 지울 수 있는 것은 "다시 만들 수 있는 부품 폴더"(이름이 PARTS_DIR_NAMES 에 든 폴더)뿐입니다. 차례:
 *   1. 울타리 안쪽인가(insideFence) — 시험 러너와 울타리가 켜진 서버에서는 울타리 밖을 절대 지우지 않습니다
 *   2. 이름이 허용 목록에 드는가
 *   3. 대상: 폴더 · 링크 아님 · 경로에 링크가 끼지 않음 · 같은 볼륨
 *   4. 첫 돌기(아무것도 지우지 않습니다): 안을 세어 찾을 때의 값과 같은지, 붙인 자리 · 자리 표시가 없는지 봅니다
 *   5. 둘째 돌기(지웁니다): 링크는 고리만 끊고 들어가지 않습니다. 폴더는 들어가기 직전에 다시 봅니다
 *   6. 맨 끝에 자신을 rmdir
 * 항목 판정은 cleanup-check.ts 의 머리 주석(1 · 2 · 3)과 같습니다 — 목록의 항목 종류와 dev 로 막습니다.
 */
import { lstat, opendir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { countDir, insideFence, statTarget } from './cleanup-check.ts'
import { PARTS_DIR_NAMES } from './rules.ts'

export type PurgeResult =
  | { done: true; files: number; bytes: number }
  /** 아무것도 지우지 않음 */
  | { done: false; why: 'refused'; reason: 'outside-fence' | 'link' | 'mount' | 'name' | 'changed' | 'has-reparse' | 'vanished' | 'unreadable' }
  /** 일부만 지움 */
  | { done: false; why: 'partial'; files: number; bytes: number; left: number; code: string }

export interface PurgeExpect {
  /** 장부의 값: 파일 수 · 크기 · 함께 쓰는 크기 */
  files: number
  bytes: number
  sharedBytes: number
  /** 찾기를 시작한 때. 안의 것이 이보다 새로우면 바뀐 것으로 칩니다 */
  notAfterMs: number
}

const MAX_DEPTH = 64
const MAX_ENTRIES = 5_000_000
const lowerOf = (name: string): string => name.normalize('NFC').toLowerCase()
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code ?? 'UNKNOWN')
const hasSeparator = (name: string): boolean => name.includes('/') || name.includes('\\') || name === '.' || name === '..' || name === ''

interface Tally {
  files: number
  bytes: number
  left: number
  code: string
}

/** expect 는 장부의 값. signal 은 줄 사이에서만 봅니다 — 폴더 하나는 시작하면 끝까지 갑니다 */
export async function purgeDir(rootAbs: string, relParts: readonly string[], expect: PurgeExpect, signal?: AbortSignal): Promise<PurgeResult> {
  const refuse = (reason: Extract<PurgeResult, { why: 'refused' }>['reason']): PurgeResult => ({ done: false, why: 'refused', reason })
  if (relParts.length === 0 || relParts.some(hasSeparator)) return refuse('name')
  const abs = join(rootAbs, ...relParts)
  // 1. 지우는 함수 자신이 울타리를 한 번 더 봅니다.
  if (!(await insideFence(abs))) return refuse('outside-fence')
  // 2. 이름
  if (!PARTS_DIR_NAMES.has(lowerOf(relParts.at(-1) as string))) return refuse('name')
  if (signal?.aborted === true) return refuse('changed')
  // 3. 대상
  const target = await statTarget(rootAbs, relParts)
  if (!target.found) return refuse(target.why)
  if (target.isLink || !target.sameReal) return refuse('link')
  if (target.kind !== 'dir') return refuse('changed')
  if (!target.sameVolume) return refuse('mount')
  // statTarget 과 이 사이에 폴더가 사라지거나 읽을 수 없게 되어도 던지지 않습니다(아무것도 지우지 않고 거절합니다).
  let rootDev: string
  try {
    rootDev = String((await lstat(abs)).dev)
  } catch (error) {
    return refuse(codeOf(error) === 'ENOENT' ? 'vanished' : 'unreadable')
  }
  // 4. 첫 돌기: 아무것도 지우지 않습니다.
  const counted = await countDir(abs, { rootDev, maxEntries: MAX_ENTRIES, maxDepth: MAX_DEPTH, names: false })
  if (counted.reparse > 0) return refuse('has-reparse')
  if (counted.cut || counted.unreadable > 0) return refuse('unreadable')
  if (counted.files !== expect.files || counted.bytes !== expect.bytes || counted.sharedBytes !== expect.sharedBytes) return refuse('changed')
  if (counted.newestMs !== null && counted.newestMs > expect.notAfterMs) return refuse('changed')
  // 5. 둘째 돌기: 지웁니다.
  const tally: Tally = { files: 0, bytes: 0, left: 0, code: '' }
  await emptyDir(abs, 0, rootDev, tally)
  // 6. 자신
  if (tally.left === 0) {
    try {
      await rmdir(abs)
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') {
        tally.left += 1
        tally.code ||= codeOf(error)
      }
    }
  }
  if (tally.left > 0) return { done: false, why: 'partial', files: tally.files, bytes: tally.bytes, left: tally.left, code: tally.code }
  return { done: true, files: tally.files, bytes: tally.bytes }
}

/** 폴더 하나의 안을 비웁니다(자신은 지우지 않습니다). 지우지 못한 것은 세고 넘어갑니다 */
async function emptyDir(dirAbs: string, depth: number, rootDev: string, tally: Tally): Promise<void> {
  const missed = (error: unknown): void => {
    // 지우는 중에 누가 먼저 지운 것은 지운 것으로 칩니다.
    if (codeOf(error) === 'ENOENT') return
    tally.left += 1
    tally.code ||= codeOf(error)
  }
  let handle
  try {
    handle = await opendir(dirAbs, { bufferSize: 256 })
  } catch (error) {
    missed(error)
    return
  }
  const links: string[] = []
  const dirs: string[] = []
  const files: string[] = []
  try {
    for (;;) {
      const dirent = await handle.read()
      if (dirent === null) break
      // 항목 이름은 운영 체제가 준 것만 씁니다. 구분 글자가 든 이름은 건너뜁니다(남깁니다).
      if (hasSeparator(dirent.name)) {
        tally.left += 1
        tally.code ||= 'EINVAL'
        continue
      }
      if (dirent.isSymbolicLink()) links.push(dirent.name)
      else if (dirent.isDirectory()) dirs.push(dirent.name)
      else files.push(dirent.name)
    }
  } catch (error) {
    missed(error)
  } finally {
    await handle.close().catch(() => undefined)
  }
  // 목록이 링크라 한 항목: 들어가지 않습니다. lstat 도 링크라 할 때만 고리를 끊습니다.
  for (const name of links) {
    const child = join(dirAbs, name)
    const info = await lstat(child).catch(() => null)
    if (info === null || !info.isSymbolicLink()) {
      // 첫 돌기 뒤에 생긴 붙인 자리 · 자리 표시: 손대지 않고 남깁니다.
      tally.left += 1
      tally.code ||= 'EREPARSE'
      continue
    }
    try {
      await unlink(child)
    } catch {
      try {
        await rmdir(child)
      } catch (error) {
        missed(error)
      }
    }
  }
  for (const name of files) {
    const child = join(dirAbs, name)
    const info = await lstat(child).catch(() => null)
    try {
      await unlink(child)
      tally.files += 1
      tally.bytes += info === null ? 0 : Number(info.size)
    } catch (error) {
      missed(error)
    }
  }
  for (const name of dirs) {
    const child = join(dirAbs, name)
    // 들어가기 직전에 다시 봅니다: 폴더 · 링크 아님 · 같은 볼륨.
    const info = await lstat(child).catch(() => null)
    if (info === null) continue
    if (info.isSymbolicLink() || !info.isDirectory() || String(info.dev) !== rootDev || depth + 1 > MAX_DEPTH) {
      tally.left += 1
      tally.code ||= info.isDirectory() && !info.isSymbolicLink() && String(info.dev) === rootDev ? 'EDEPTH' : 'EREPARSE'
      continue
    }
    const before = tally.left
    await emptyDir(child, depth + 1, rootDev, tally)
    if (tally.left !== before) continue
    try {
      await rmdir(child)
    } catch (error) {
      missed(error)
    }
  }
}
