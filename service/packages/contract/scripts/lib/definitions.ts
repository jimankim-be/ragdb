/**
 * 제품 정의 값의 스냅숏 — 화면과 서버가 같은 값을 가져야 하는 실행 값(SCOPE_GRADES, QUESTION_INTENSITY_LEVELS,
 * ALWAYS_ASKED_QUESTIONS, 표기 표, 역할 표, 준비도 점검 항목 …)을 JSON 으로 떠 둡니다.
 *
 *   definitions/model-values.json   형식 파일(model/*.ts, demo/state.ts)의 값. 사본(web-snapshot)에서 뜹니다.
 *   definitions/world-values.json   형식 파일에 없는 제품 정의(ROLE_PERMISSIONS, READINESS_CHECKS, PORTAL_QUESTIONS).
 *                                   web 에 같은 경로의 파일이 있으면 거기서 뜨고, 없으면 이 JSON 이 원본입니다.
 *   definitions/DEFINITIONS.json    뜬 시각과 읽은 파일의 해시
 *
 * 값은 파일을 하나씩 불러 읽습니다(index.ts 를 거치지 않습니다). 불러오기는 자식 프로세스(load-values.ts)가 합니다.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeWriteFile } from '../../../../scripts/lib/safe-write.ts'
import { diffJson, type JsonValue } from './json-value.ts'
import { CONTRACT_ROOT, DEFINITIONS_DIR, sha256OfFile, STRIP_TYPES_ARGV } from './paths.ts'
import { listWebFiles } from './web-source.ts'

export interface ValueSource {
  /** 원천 폴더 기준 경로 */
  path: string
  /** 뜰 이름. 없으면 함수가 아닌 내보낸 값 전부 */
  names?: readonly string[]
}

/** 형식 파일에 없는 제품 정의 값 */
export const WORLD_VALUE_SOURCES: readonly ValueSource[] = [
  { path: 'mocks/data/world/members.ts', names: ['ROLE_PERMISSIONS'] },
  { path: 'mocks/data/world/datasets.ts', names: ['READINESS_CHECKS', 'PORTAL_QUESTIONS'] },
]

/** web 에 world 값의 파일이 하나라도 있으면 전부, 하나도 없으면 빈 목록(world-values.json 이 원본이라 견줄 것이 없습니다) */
export function worldValueSources(root: string): readonly ValueSource[] {
  return WORLD_VALUE_SOURCES.some((source) => existsSync(join(root, source.path))) ? WORLD_VALUE_SOURCES : []
}

/** 형식 파일 가운데 값을 뜰 것: model/*.ts(index.ts 제외)와 demo/state.ts */
export function modelValueSources(root: string): ValueSource[] {
  return listWebFiles(root)
    .filter((file) => file.role === 'typechecked' && file.path !== 'model/index.ts')
    .map((file) => ({ path: file.path }))
}

export interface LoadedFile {
  path: string
  sha256: string
  values: Record<string, JsonValue>
  /** 내보낸 함수의 이름(값으로 뜨지 않습니다) */
  functions: string[]
}

export interface LoadResult {
  files: LoadedFile[]
  /** 불러오지 못한 파일, 찾지 못한 이름 */
  errors: Array<{ path: string; message: string }>
}

const LOADER = join(CONTRACT_ROOT, 'scripts', 'load-values.ts')

/** 원천 폴더의 파일을 하나씩 불러 값을 읽습니다. 원천 폴더에는 아무것도 쓰지 않습니다 */
export function loadValues(root: string, sources: readonly ValueSource[]): LoadResult {
  const present = sources.filter((source) => existsSync(join(root, source.path)))
  const errors = sources.filter((source) => !present.includes(source)).map((source) => ({ path: source.path, message: '파일이 없습니다' }))
  if (present.length === 0) return { files: [], errors }
  const specs = present.map((source) => (source.names === undefined ? source.path : `${source.path}:${source.names.join(',')}`))
  const run = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, LOADER, root, ...specs], { encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0 || run.error !== undefined) {
    throw new Error(`값을 불러오는 프로세스가 실패했습니다(끝 번호 ${run.status ?? '없음'}): ${(run.stderr ?? '').trim() || run.error?.message || ''}`)
  }
  const out = JSON.parse(run.stdout) as {
    files: Array<{ path: string; values: Record<string, JsonValue>; functions: string[]; missing: string[] }>
    errors: Array<{ path: string; message: string }>
  }
  for (const file of out.files) for (const name of file.missing) errors.push({ path: file.path, message: `내보낸 값이 없습니다: ${name}` })
  return {
    files: out.files.map((file) => ({ path: file.path, sha256: sha256OfFile(join(root, file.path)), values: file.values, functions: file.functions })),
    errors: [...errors, ...out.errors.map((error) => ({ path: error.path, message: `불러오지 못했습니다: ${error.message}` }))],
  }
}

/** 값 파일(model-values.json, world-values.json)의 모양 */
export interface ValuesFile {
  note: string
  /** 파일 경로 → 이름 → 값 */
  files: Record<string, Record<string, JsonValue>>
}

export function valuesFileOf(load: LoadResult, note: string): ValuesFile {
  const files: ValuesFile['files'] = {}
  for (const file of [...load.files].sort((a, b) => (a.path < b.path ? -1 : 1))) if (Object.keys(file.values).length > 0) files[file.path] = file.values
  return { note, files }
}

/** 두 값 파일의 차이를 줄로 돌려줍니다(base 가 떠 둔 것, next 가 지금 값). 같으면 빈 배열 */
export function diffValuesFiles(base: ValuesFile, next: ValuesFile): string[] {
  const lines: string[] = []
  for (const path of new Set([...Object.keys(base.files), ...Object.keys(next.files)])) {
    const before = base.files[path]
    const after = next.files[path]
    if (before === undefined) lines.push(`값이 든 파일이 새로 생김: ${path} (${Object.keys(after ?? {}).join(', ')})`)
    else if (after === undefined) lines.push(`값이 든 파일이 사라짐: ${path}`)
    else {
      for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!(name in before)) lines.push(`값이 새로 생김: ${path} 의 ${name}`)
        else if (!(name in after)) lines.push(`값이 사라짐: ${path} 의 ${name}`)
        else {
          const detail = diffJson(before[name], after[name], '', 4)
          if (detail.length > 0) lines.push(`값이 바뀜: ${path} 의 ${name} — ${detail.join(' / ')}`)
        }
      }
    }
  }
  return lines
}

export const MODEL_VALUES_FILE = join(DEFINITIONS_DIR, 'model-values.json')
export const WORLD_VALUES_FILE = join(DEFINITIONS_DIR, 'world-values.json')
export const DEFINITIONS_META_FILE = join(DEFINITIONS_DIR, 'DEFINITIONS.json')

export const MODEL_VALUES_NOTE = '형식 파일(model/*.ts, demo/state.ts)의 실행 값입니다. packages/contract/scripts/snapshot-definitions.ts 가 사본(web-snapshot)에서 뜹니다. 손으로 고치지 않습니다.'
export const WORLD_VALUES_NOTE = '형식 파일에 없는 제품 정의 값입니다. web 에 같은 경로의 파일이 있으면 packages/contract/scripts/snapshot-definitions.ts 가 거기서 뜨고, 없으면 이 파일이 원본입니다.'

export interface DefinitionsMetaFile {
  path: string
  sha256: string
  values: string[]
  functions: string[]
}

export interface DefinitionsMeta {
  note: string
  takenAt: string
  model: { source: string; snapshotTakenAt: string | null; files: DefinitionsMetaFile[] }
  /** takenAt 은 world 값을 마지막으로 뜬 시각(web 이 없어 뜨지 못한 실행에서는 앞의 값을 그대로 둡니다) */
  world: { source: string; takenAt: string | null; files: DefinitionsMetaFile[] }
}

export function metaFilesOf(load: LoadResult): DefinitionsMetaFile[] {
  return [...load.files]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((file) => ({ path: file.path, sha256: file.sha256, values: Object.keys(file.values), functions: file.functions }))
}

export function readValuesFile(file: string): ValuesFile | null {
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as ValuesFile
}

export function readDefinitionsMeta(): DefinitionsMeta | null {
  if (!existsSync(DEFINITIONS_META_FILE)) return null
  return JSON.parse(readFileSync(DEFINITIONS_META_FILE, 'utf8')) as DefinitionsMeta
}

export function writeJsonFile(file: string, value: unknown): void {
  safeWriteFile(file, `${JSON.stringify(value, null, 2)}\n`)
}
