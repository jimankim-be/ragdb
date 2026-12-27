/**
 * 살아 있는 web 과 service 가 떠 둔 것(사본, 스키마, 제품 정의 값, views)의 차이를 모읍니다(`contract:check` 의 몸통).
 * web 폴더는 읽기만 합니다. 임시로 만드는 것(스키마, tsconfig)은 운영체제 임시 폴더에 두고 지웁니다.
 *
 * 네 가지를 봅니다:
 *   1. 파일      사본을 뜬 뒤 web 의 형식 파일이 바뀌었는가(경로와 해시), 사본을 손으로 고쳤는가
 *   2. 스키마    지금의 web 에서 스키마를 다시 뽑아 떠 둔 것과 정의 단위로 견줍니다 — 어느 요청이 영향을 받는지
 *   3. 값        제품 정의 값(형식 파일의 실행 값, world 의 역할 표·준비도 항목)이 떠 둔 것과 같은가
 *   4. 형식      src/views 가 지금의 web 훅 파일의 형식과 같은가(형식 동등 검사)
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { diffSchemas, type DefinitionChange } from '../../check/schema-diff.ts'
import { ROLE_PERMISSIONS } from '../../src/product-definitions.ts'
import { diffValuesFiles, loadValues, MODEL_VALUES_FILE, MODEL_VALUES_NOTE, modelValueSources, readValuesFile, valuesFileOf, WORLD_VALUES_FILE, WORLD_VALUES_NOTE, worldValueSources } from './definitions.ts'
import { sameJson, toJsonValue } from './json-value.ts'
import { SCHEMA_DIR, sha256OfFile, SNAPSHOT_DIR } from './paths.ts'
import { generateWebSchema, readSchemaFile, readSchemaMeta, SCHEMA_FILE_NAME, SchemaGenError } from './schema-gen.ts'
import { runTypeEquality, shortenPaths } from './type-equality.ts'
import { diffWebFiles, listWebFiles, readSnapshotIndex } from './web-source.ts'

export interface LiveReport {
  webSrc: string
  snapshotTakenAt: string | null
  /** 1. 파일 차이 */
  files: string[]
  /** 2. 스키마 정의의 차이 */
  definitions: DefinitionChange[]
  /** web 에서 사라진 뿌리 형식 */
  missingRoots: string[]
  /** 3. 제품 정의 값의 차이 */
  values: string[]
  /** 4. 형식 동등 검사 */
  types: { ok: boolean; output: string }
  /** 떠 둔 것끼리 어긋난 곳(사본을 새로 떴는데 스키마를 다시 만들지 않은 경우 등) */
  stale: string[]
  /** 확인하지 못한 것 */
  unverified: string[]
  /** 차이의 수(확인하지 못한 것은 세지 않습니다) */
  differences: number
}

export function compareWithLiveWeb(webSrc: string): LiveReport {
  const index = readSnapshotIndex()
  const report: LiveReport = { webSrc, snapshotTakenAt: index?.takenAt ?? null, files: [], definitions: [], missingRoots: [], values: [], types: { ok: true, output: '' }, stale: [], unverified: [], differences: 0 }
  if (index === null) throw new Error('SNAPSHOT.json 이 없습니다. 먼저 `npm run contract:snapshot` 을 돌립니다.')
  if (!existsSync(webSrc)) throw new Error(`web 폴더를 찾지 못했습니다: ${webSrc}`)

  // 1. 파일
  report.files = diffWebFiles(index.files, listWebFiles(webSrc))
  for (const file of index.files) {
    const copy = join(SNAPSHOT_DIR, file.path)
    if (!existsSync(copy)) report.files.push(`사본이 없음: ${file.path}`)
    else if (sha256OfFile(copy) !== file.sha256) report.files.push(`사본이 손으로 고쳐짐: ${file.path}`)
  }

  // 2. 스키마
  const saved = readSchemaFile(join(SCHEMA_DIR, SCHEMA_FILE_NAME))
  const meta = readSchemaMeta(SCHEMA_DIR)
  if (saved === null || meta === null) report.stale.push('스키마 파일이 없습니다. contract:gen 을 돌립니다.')
  else {
    const hashOf = new Map(index.files.map((file) => [file.path, file.sha256]))
    if (meta.files.length !== index.files.length || meta.files.some((file) => hashOf.get(file.path) !== file.sha256)) {
      report.stale.push('스키마가 지금의 사본에서 만든 것이 아닙니다. contract:gen 을 다시 돌립니다.')
    }
    try {
      const live = generateWebSchema(webSrc)
      report.missingRoots = live.missingRoots
      report.definitions = diffSchemas(saved, live.schema)
    } catch (error) {
      report.unverified.push(`지금의 web 에서 스키마를 만들지 못했습니다: ${error instanceof SchemaGenError ? `${error.message} ${error.output.split('\n')[0] ?? ''}` : String(error)}`)
    }
  }

  // 3. 값
  const savedModel = readValuesFile(MODEL_VALUES_FILE)
  const savedWorld = readValuesFile(WORLD_VALUES_FILE)
  if (savedModel === null || savedWorld === null) report.stale.push('떠 둔 제품 정의 값이 없습니다. snapshot-definitions.ts --write 를 돌립니다.')
  else {
    const model = loadValues(webSrc, modelValueSources(webSrc))
    const worldSources = worldValueSources(webSrc)
    const world = loadValues(webSrc, worldSources)
    report.values = diffValuesFiles(savedModel, valuesFileOf(model, MODEL_VALUES_NOTE))
    if (worldSources.length > 0) report.values.push(...diffValuesFiles(savedWorld, valuesFileOf(world, WORLD_VALUES_NOTE)))
    for (const error of [...model.errors, ...world.errors]) report.unverified.push(`값을 읽지 못함: ${error.path} — ${error.message}`)
    // 손으로 옮긴 사본(src/product-definitions.ts 의 ROLE_PERMISSIONS)이 떠 둔 값과 같은지도 봅니다.
    const savedRoles = savedWorld.files['mocks/data/world/members.ts']?.ROLE_PERMISSIONS
    if (savedRoles === undefined) report.stale.push('world-values.json 에 ROLE_PERMISSIONS 가 없습니다.')
    else if (!sameJson(savedRoles, toJsonValue(ROLE_PERMISSIONS))) report.stale.push('손 사본이 다름: src/product-definitions.ts 의 ROLE_PERMISSIONS ↔ definitions/world-values.json')
  }

  // 4. 형식
  const types = runTypeEquality({ webSrc })
  report.types = { ok: types.ok, output: shortenPaths(types.output) }

  report.differences = report.files.length + report.definitions.length + report.missingRoots.length + report.values.length + report.stale.length + (report.types.ok ? 0 : 1)
  return report
}
