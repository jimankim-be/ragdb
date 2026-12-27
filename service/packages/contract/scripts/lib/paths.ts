/**
 * 계약 검사 스크립트가 쓰는 자리와 작은 도우미.
 *
 * 쓰는 곳은 service 폴더(schema/, definitions/)와 운영체제 임시 폴더뿐입니다.
 * 모든 쓰기는 service/scripts/lib/safe-write.ts 의 문을 거칩니다 — web 폴더 아래의 경로면 예외가 납니다.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeWritePath, safeRemove, SERVICE_ROOT } from '../../../../scripts/lib/safe-write.ts'

export { SERVICE_ROOT }

/** packages/contract */
export const CONTRACT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** 화면 형식의 사본(일반 점검이 보는 것) */
export const SNAPSHOT_DIR = join(CONTRACT_ROOT, 'web-snapshot')
export const SNAPSHOT_INDEX = join(SNAPSHOT_DIR, 'SNAPSHOT.json')
export const CHECK_DIR = join(CONTRACT_ROOT, 'check')
export const SCHEMA_DIR = join(CONTRACT_ROOT, 'schema')
export const DEFINITIONS_DIR = join(CONTRACT_ROOT, 'definitions')
export const VIEWS_DIR = join(CONTRACT_ROOT, 'src', 'views')
/** 살아 있는 화면의 소스 폴더. 읽기만 합니다 */
export const LIVE_WEB_SRC = resolve(SERVICE_ROOT, '..', 'web', 'src')

/** 실행 파일(전부 service/node_modules 안의 것). 셸 없이 Node 로 직접 띄웁니다 */
export const TOOL = {
  tsc: join(SERVICE_ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
  schemaGenerator: join(SERVICE_ROOT, 'node_modules', 'ts-json-schema-generator', 'bin', 'ts-json-schema-generator.js'),
} as const

/** Node 로 .ts 를 그대로 실행할 때의 인자 */
export const STRIP_TYPES_ARGV = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'] as const

/** 구분자를 / 로 통일합니다(tsconfig 와 보고에 적는 경로) */
export function posix(path: string): string {
  return path.replace(/\\/g, '/')
}

export function sha256OfFile(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

export function sha256OfText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** 운영체제 임시 폴더에 고유한 작업 폴더를 만듭니다 */
export function makeTempDir(prefix: string): string {
  return assertSafeWritePath(mkdtempSync(join(tmpdir(), prefix)))
}

export function removeTempDir(dir: string): void {
  safeRemove(dir)
}

/** 폴더의 파일 목록(경로, 크기, 고친 시각). '실행 전후에 아무것도 바뀌지 않았다'를 확인할 때 씁니다 */
export interface TreeEntry {
  path: string
  bytes: number
  mtimeMs: number
}

export function listTree(root: string): TreeEntry[] {
  const out: TreeEntry[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        out.push({ path: `${posix(relative(root, abs))}/`, bytes: 0, mtimeMs: 0 })
        walk(abs)
      } else {
        const stat = statSync(abs)
        out.push({ path: posix(relative(root, abs)), bytes: stat.size, mtimeMs: stat.mtimeMs })
      }
    }
  }
  walk(root)
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** 두 목록의 차이를 사람이 읽는 줄로 돌려줍니다. 같으면 빈 배열 */
export function diffTrees(before: TreeEntry[], after: TreeEntry[]): string[] {
  const lines: string[] = []
  const prior = new Map(before.map((entry) => [entry.path, entry]))
  const next = new Map(after.map((entry) => [entry.path, entry]))
  for (const [path, entry] of prior) {
    const now = next.get(path)
    if (now === undefined) lines.push(`사라짐: ${path}`)
    else if (now.bytes !== entry.bytes || now.mtimeMs !== entry.mtimeMs) lines.push(`바뀜: ${path}`)
  }
  for (const path of next.keys()) if (!prior.has(path)) lines.push(`새로 생김: ${path}`)
  return lines
}
