/**
 * contract:defs — 제품 정의 값의 스냅숏을 뜨거나, 떠 둔 것이 원본과 같은지 봅니다.
 *
 *     … snapshot-definitions.ts --write          definitions/ 에 씁니다(형식 파일의 값은 사본에서, world 값은 web 에 파일이 있을 때만)
 *     … snapshot-definitions.ts --check          떠 둔 model-values.json 이 지금의 사본과 같은지(web 을 보지 않습니다)
 *     … snapshot-definitions.ts --live           떠 둔 값이 살아 있는 web 의 지금 값과 같은지
 *     … --web <폴더>                             살아 있는 web/src 대신 볼 폴더(시험용)
 *
 * 값은 파일을 하나씩 불러 읽습니다(index.ts 를 거치지 않습니다). web 폴더는 읽기만 합니다.
 * 쓰는 곳은 packages/contract/definitions 뿐입니다.
 */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import {
  DEFINITIONS_META_FILE,
  diffValuesFiles,
  loadValues,
  metaFilesOf,
  MODEL_VALUES_FILE,
  MODEL_VALUES_NOTE,
  modelValueSources,
  readDefinitionsMeta,
  readValuesFile,
  valuesFileOf,
  WORLD_VALUES_FILE,
  WORLD_VALUES_NOTE,
  worldValueSources,
  writeJsonFile,
  type DefinitionsMeta,
  type LoadResult,
} from './lib/definitions.ts'
import { LIVE_WEB_SRC, posix, SERVICE_ROOT, sha256OfFile, SNAPSHOT_DIR } from './lib/paths.ts'
import { readSnapshotIndex } from './lib/web-source.ts'
import { join } from 'node:path'

function argOf(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : undefined
}

function rel(path: string): string {
  return posix(relative(SERVICE_ROOT, path))
}

function reportErrors(load: LoadResult): void {
  for (const error of load.errors) console.log(`  [확인하지 못함] ${error.path}: ${error.message}`)
}

function countOf(load: LoadResult): number {
  return load.files.reduce((sum, file) => sum + Object.keys(file.values).length, 0)
}

function write(webSrc: string): number {
  const model = loadValues(SNAPSHOT_DIR, modelValueSources(SNAPSHOT_DIR))
  if (model.errors.length > 0) {
    console.error('사본의 형식 파일에서 값을 읽지 못했습니다:')
    reportErrors(model)
    return 1
  }
  const takenAt = new Date().toISOString()
  const before = readDefinitionsMeta()
  writeJsonFile(MODEL_VALUES_FILE, valuesFileOf(model, MODEL_VALUES_NOTE))
  console.log(`형식 파일의 값을 떴습니다: 파일 ${model.files.length}개 · 값 ${countOf(model)}개 → ${rel(MODEL_VALUES_FILE)}`)

  let world: DefinitionsMeta['world'] = before?.world ?? { source: 'web/src', takenAt: null, files: [] }
  const worldSources = worldValueSources(webSrc)
  if (worldSources.length > 0) {
    const loaded = loadValues(webSrc, worldSources)
    if (loaded.errors.length > 0) {
      console.log('world 값 가운데 읽지 못한 것이 있어 world-values.json 은 그대로 둡니다:')
      reportErrors(loaded)
    } else {
      writeJsonFile(WORLD_VALUES_FILE, valuesFileOf(loaded, WORLD_VALUES_NOTE))
      world = { source: 'web/src', takenAt, files: metaFilesOf(loaded) }
      console.log(`world 의 제품 정의 값을 떴습니다: 파일 ${loaded.files.length}개 · 값 ${countOf(loaded)}개 → ${rel(WORLD_VALUES_FILE)}`)
    }
  } else {
    console.log(`web 에 world 값의 파일이 없어 ${rel(WORLD_VALUES_FILE)} 을 원본으로 그대로 둡니다.`)
  }

  const meta: DefinitionsMeta = {
    note: '제품 정의 값을 뜬 기록입니다. packages/contract/scripts/snapshot-definitions.ts 가 씁니다. 손으로 고치지 않습니다.',
    takenAt,
    model: { source: rel(SNAPSHOT_DIR), snapshotTakenAt: readSnapshotIndex()?.takenAt ?? null, files: metaFilesOf(model) },
    world,
  }
  writeJsonFile(DEFINITIONS_META_FILE, meta)
  console.log(`기록: ${rel(DEFINITIONS_META_FILE)}. web 폴더에는 아무것도 쓰지 않았습니다.`)
  return 0
}

/** 떠 둔 형식 파일의 값이 지금의 사본과 같은가 */
function check(): number {
  const saved = readValuesFile(MODEL_VALUES_FILE)
  const meta = readDefinitionsMeta()
  if (saved === null || meta === null) {
    console.error('떠 둔 값이 없습니다. 먼저 snapshot-definitions.ts --write 를 돌립니다.')
    return 1
  }
  const now = loadValues(SNAPSHOT_DIR, modelValueSources(SNAPSHOT_DIR))
  const problems = [...now.errors.map((error) => `${error.path}: ${error.message}`), ...diffValuesFiles(saved, valuesFileOf(now, MODEL_VALUES_NOTE))]
  for (const file of meta.model.files) {
    const abs = join(SNAPSHOT_DIR, file.path)
    if (!existsSync(abs)) problems.push(`사본에 없는 파일: ${file.path}`)
    else if (sha256OfFile(abs) !== file.sha256) problems.push(`뜬 뒤에 사본이 바뀜: ${file.path}`)
  }
  if (problems.length === 0) {
    console.log(`떠 둔 제품 정의 값이 지금의 사본과 같습니다(파일 ${now.files.length}개 · 값 ${countOf(now)}개).`)
    return 0
  }
  console.log(`차이 ${problems.length}건:`)
  for (const problem of problems) console.log(`  - ${problem}`)
  console.log('다시 뜨려면 snapshot-definitions.ts --write 를 돌립니다.')
  return 1
}

/** 떠 둔 값이 살아 있는 web 의 지금 값과 같은가 */
function live(webSrc: string): number {
  const savedModel = readValuesFile(MODEL_VALUES_FILE)
  const savedWorld = readValuesFile(WORLD_VALUES_FILE)
  if (savedModel === null || savedWorld === null) {
    console.error('떠 둔 값이 없습니다. 먼저 snapshot-definitions.ts --write 를 돌립니다.')
    return 1
  }
  if (!existsSync(webSrc)) {
    console.error(`web 폴더를 찾지 못했습니다: ${webSrc}`)
    return 1
  }
  const model = loadValues(webSrc, modelValueSources(webSrc))
  const worldSources = worldValueSources(webSrc)
  const world = loadValues(webSrc, worldSources)
  const problems = diffValuesFiles(savedModel, valuesFileOf(model, MODEL_VALUES_NOTE))
  if (worldSources.length > 0) problems.push(...diffValuesFiles(savedWorld, valuesFileOf(world, WORLD_VALUES_NOTE)))
  reportErrors(model)
  reportErrors(world)
  const unread = model.errors.length + world.errors.length
  if (problems.length === 0 && unread === 0) {
    console.log(`떠 둔 제품 정의 값이 web 의 지금 값과 같습니다(형식 파일 ${model.files.length}개 · 값 ${countOf(model)}개, world 값 ${countOf(world)}개).`)
    return 0
  }
  if (problems.length > 0) {
    console.log(`차이 ${problems.length}건:`)
    for (const problem of problems) console.log(`  - ${problem}`)
  }
  return 1
}

const webSrc = resolve(argOf('--web') ?? LIVE_WEB_SRC)
const mode = process.argv.includes('--write') ? 'write' : process.argv.includes('--check') ? 'check' : process.argv.includes('--live') ? 'live' : null
if (mode === null) {
  console.error('쓰는 법: snapshot-definitions.ts --write | --check | --live [--web <폴더>]')
  process.exitCode = 2
} else {
  process.exitCode = mode === 'write' ? write(webSrc) : mode === 'check' ? check() : live(webSrc)
}
