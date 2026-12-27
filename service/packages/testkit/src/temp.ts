/**
 * 임시 폴더 — 운영체제 임시 폴더 아래에만 만듭니다.
 */
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface TempDir {
  path: string
  /** 폴더를 지웁니다(긴 경로가 있어도 지웁니다). 잠긴 파일 때문에 실패하면 짧게 다시 시도합니다 */
  cleanup(): void
}

export function createTempDir(prefix = 'ragdb-kit-'): TempDir {
  const path = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  return {
    path,
    cleanup: () => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  }
}

/**
 * 폴더 정션을 만듭니다(Windows 에서 관리자 권한 없이 됩니다. 다른 운영체제에서는 폴더 심볼릭 링크).
 * '링크는 따라가지 않고 받지 않음(사유: link)' 시험에 씁니다.
 */
export function makeJunction(targetDir: string, linkPath: string): void {
  symlinkSync(targetDir, linkPath, 'junction')
}
