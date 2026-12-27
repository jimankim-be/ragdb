/**
 * 디스크 정리 — 드라이브의 남은 공간.
 *
 *   freeSpaceOf      드라이브의 남은 공간과 전체 크기(statfs 한 번, 시간 한도)
 *
 * 원래 파일을 바꾸는 호출은 없습니다(statfs 뿐). 파일 이름도 내용도 읽지 않습니다.
 * (살펴본 줄을 다시 보던 도우미 recheckFile · hasDirBeside · sameSmallFiles 는 드라이브를 직접 훑게 되면서 쓰는 곳이 없어져 지웠습니다.)
 */
import { statfs } from 'node:fs/promises'

/** 그 경로가 있는 드라이브의 남은 공간과 전체 크기(바이트). 못 재거나 제때 답하지 않으면 null */
export async function freeSpaceOf(path: string, timeoutMs = 2000): Promise<{ freeBytes: number; totalBytes: number } | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    const stats = await Promise.race([
      statfs(path),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)
      }),
    ])
    const freeBytes = Number(stats.bavail) * Number(stats.bsize)
    const totalBytes = Number(stats.blocks) * Number(stats.bsize)
    if (!Number.isFinite(freeBytes) || !Number.isFinite(totalBytes) || freeBytes < 0 || totalBytes < 0) return null
    return { freeBytes: Math.trunc(freeBytes), totalBytes: Math.trunc(totalBytes) }
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
