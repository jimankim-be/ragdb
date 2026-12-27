import { mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * service 의 스크립트가 파일을 쓸 때 거치는 문.
 * 쓸 수 있는 곳은 셋뿐입니다: service 폴더, 운영체제 임시 폴더, 환경 변수 RAGDB_HOME.
 * 그 밖의 경로(특히 ../web)에 쓰려 하면 예외를 던집니다.
 */
export const SERVICE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

function isInside(child: string, parent: string): boolean {
  const c = resolve(child).toLowerCase()
  const p = resolve(parent).toLowerCase()
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep)
}

/** 쓸 수 있는 뿌리 목록(지금 환경 기준) */
export function allowedWriteRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = [SERVICE_ROOT, tmpdir()]
  if (env.RAGDB_HOME && env.RAGDB_HOME.trim() !== '') roots.push(resolve(env.RAGDB_HOME))
  return roots
}

/** 쓸 수 없는 경로면 예외. 쓸 수 있으면 절대 경로를 돌려줍니다 */
export function assertSafeWritePath(target: string, env: NodeJS.ProcessEnv = process.env): string {
  const abs = resolve(target)
  if (!allowedWriteRoots(env).some((root) => isInside(abs, root))) {
    throw new Error(`쓰기가 허용되지 않은 경로입니다: ${abs} (service, 임시 폴더, RAGDB_HOME 아래만 씁니다)`)
  }
  return abs
}

export function safeWriteFile(target: string, data: string | Uint8Array): void {
  const abs = assertSafeWritePath(target)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, data)
}

export function safeCopyFile(from: string, to: string): void {
  const abs = assertSafeWritePath(to)
  mkdirSync(dirname(abs), { recursive: true })
  copyFileSync(from, abs)
}

export function safeMkdir(target: string): void {
  mkdirSync(assertSafeWritePath(target), { recursive: true })
}

export function safeRemove(target: string): void {
  rmSync(assertSafeWritePath(target), { recursive: true, force: true })
}
