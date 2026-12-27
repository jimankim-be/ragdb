/**
 * 화면 형식의 원천 — '사본'(web-snapshot)이든 '살아 있는 web/src'든 같은 모양(model/, demo/, api/)의 폴더로 다룹니다.
 *
 * 무엇을 형식 파일로 볼지는 사본을 뜨는 스크립트(service/scripts/contract-snapshot.ts)의 규칙과 같습니다:
 *   model/*.ts(시험 파일 제외) · demo/state.ts · api/*.ts(시험 파일과 b2·b7·b8 제외)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { sha256OfFile, SNAPSHOT_INDEX } from './paths.ts'

export type WebFileRole = 'typechecked' | 'reference'

export interface WebFile {
  /** 원천 폴더 기준 경로(구분자 /). 예: model/item.ts */
  path: string
  sha256: string
  bytes: number
  role: WebFileRole
}

/** SNAPSHOT.json 의 모양(사본을 뜬 스크립트가 적습니다) */
export interface SnapshotIndex {
  note: string
  source: string
  takenAt: string
  files: WebFile[]
}

const SETS: ReadonlyArray<{ dir: string; role: WebFileRole; pick: (name: string) => boolean }> = [
  { dir: 'model', role: 'typechecked', pick: (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') },
  { dir: 'demo', role: 'typechecked', pick: (name) => name === 'state.ts' },
  { dir: 'api', role: 'reference', pick: (name) => name.endsWith('.ts') && !name.includes('.test.') && !/^b\d+\./.test(name) },
]

/** 원천 폴더에서 형식 파일을 찾아 해시와 함께 돌려줍니다(읽기만 합니다) */
export function listWebFiles(root: string): WebFile[] {
  const out: WebFile[] = []
  for (const set of SETS) {
    const dir = join(root, set.dir)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name)
      const stat = statSync(abs)
      if (!stat.isFile() || !set.pick(name)) continue
      out.push({ path: `${set.dir}/${name}`, sha256: sha256OfFile(abs), bytes: stat.size, role: set.role })
    }
  }
  return out
}

export function readSnapshotIndex(): SnapshotIndex | null {
  if (!existsSync(SNAPSHOT_INDEX)) return null
  return JSON.parse(readFileSync(SNAPSHOT_INDEX, 'utf8')) as SnapshotIndex
}

/** 두 원천의 파일 차이(경로와 해시). base 는 사본, next 는 살아 있는 web */
export function diffWebFiles(base: WebFile[], next: WebFile[]): string[] {
  const lines: string[] = []
  const nextByPath = new Map(next.map((file) => [file.path, file]))
  const baseByPath = new Map(base.map((file) => [file.path, file]))
  for (const file of base) {
    const now = nextByPath.get(file.path)
    const kind = file.role === 'typechecked' ? '형식 검사에 들어가는 파일' : '참고용 파일'
    if (now === undefined) lines.push(`web 에서 사라짐: ${file.path} (${kind})`)
    else if (now.sha256 !== file.sha256) lines.push(`web 에서 바뀜: ${file.path} (${kind})`)
  }
  for (const file of next) if (!baseByPath.has(file.path)) lines.push(`web 에 새로 생김: ${file.path}`)
  return lines
}
