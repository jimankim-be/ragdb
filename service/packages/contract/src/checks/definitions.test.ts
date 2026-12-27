/**
 * 제품 정의 값의 스냅숏 — 떠 둔 JSON 이 원본(형식 파일의 실행 값)과 같은가.
 * 일반 점검은 사본(web-snapshot)만 봅니다. 살아 있는 web 과의 비교는 contract:check 가 합니다(여기서는 web 노릇을 하는 임시 폴더로 시험).
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as productDefinitions from '../product-definitions.ts'
import {
  diffValuesFiles,
  loadValues,
  MODEL_VALUES_FILE,
  MODEL_VALUES_NOTE,
  modelValueSources,
  readDefinitionsMeta,
  readValuesFile,
  valuesFileOf,
  WORLD_VALUE_SOURCES,
  WORLD_VALUES_FILE,
  WORLD_VALUES_NOTE,
} from '../../scripts/lib/definitions.ts'
import { diffJson, sameJson, toJsonValue } from '../../scripts/lib/json-value.ts'
import { CONTRACT_ROOT, diffTrees, listTree, sha256OfFile, SNAPSHOT_DIR, STRIP_TYPES_ARGV } from '../../scripts/lib/paths.ts'
import { createFakeWeb } from './fake-web.ts'

const SCRIPT = join(CONTRACT_ROOT, 'scripts', 'snapshot-definitions.ts')

function runScript(args: string[]): { status: number | null; output: string } {
  const run = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, SCRIPT, ...args], { encoding: 'utf8', shell: false, windowsHide: true })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}

describe('제품 정의 값의 스냅숏', () => {
  it('떠 둔 값이 원본(사본의 형식 파일을 하나씩 불러 읽은 값)과 같습니다', () => {
    const saved = readValuesFile(MODEL_VALUES_FILE)
    expect(saved).not.toBeNull()
    const before = listTree(SNAPSHOT_DIR)
    const now = loadValues(SNAPSHOT_DIR, modelValueSources(SNAPSHOT_DIR))
    expect(now.errors).toEqual([])
    expect(diffValuesFiles(saved!, valuesFileOf(now, MODEL_VALUES_NOTE))).toEqual([])
    expect(diffTrees(before, listTree(SNAPSHOT_DIR))).toEqual([])
    // 서버가 쓰는 값이 들어 있습니다.
    expect(Object.keys(saved!.files['model/llm.ts'] ?? {})).toEqual(expect.arrayContaining(['SCOPE_GRADES', 'SEND_POLICY_LABEL']))
    expect(Object.keys(saved!.files['model/coordinator.ts'] ?? {})).toEqual(expect.arrayContaining(['QUESTION_INTENSITY_LEVELS', 'ALWAYS_ASKED_QUESTIONS']))
  }, 60_000)

  it('index.ts 를 거치지 않고 파일을 하나씩 불러옵니다', () => {
    const sources = modelValueSources(SNAPSHOT_DIR).map((source) => source.path)
    expect(sources).not.toContain('model/index.ts')
    expect(sources).toEqual(expect.arrayContaining(['model/llm.ts', 'model/coordinator.ts', 'model/item.ts', 'model/source.ts', 'demo/state.ts']))
    // 뜬 기록의 파일 해시가 지금의 사본과 같습니다(사본을 새로 뜨고 값을 다시 뜨지 않은 것을 잡습니다).
    const meta = readDefinitionsMeta()
    expect(meta).not.toBeNull()
    expect(meta!.model.files.map((file) => file.path)).toEqual([...sources].sort())
    for (const file of meta!.model.files) expect(`${file.path} ${sha256OfFile(join(SNAPSHOT_DIR, file.path))}`).toBe(`${file.path} ${file.sha256}`)
  })

  it('--check 가 사본과 같다고 보고합니다', () => {
    const run = runScript(['--check'])
    expect(run.output).toContain('떠 둔 제품 정의 값이 지금의 사본과 같습니다')
    expect(run.status).toBe(0)
  }, 60_000)

  it('서버가 쓰는 값(product-definitions.ts)이 떠 둔 값과 같습니다', () => {
    const saved = readValuesFile(MODEL_VALUES_FILE)!
    const where: Record<string, string> = {
      SCOPE_GRADES: 'model/llm.ts',
      SEND_POLICY_LABEL: 'model/llm.ts',
      SEND_POLICY_HELP: 'model/llm.ts',
      QUESTION_INTENSITY_LEVELS: 'model/coordinator.ts',
      DEFAULT_QUESTION_INTENSITY: 'model/coordinator.ts',
      ALWAYS_ASKED_QUESTIONS: 'model/coordinator.ts',
      READ_FAILURE_LABEL: 'model/item.ts',
      QUARANTINE_REASON_LABEL: 'model/item.ts',
      STORAGE_MODE_LABEL: 'model/item.ts',
      SOURCE_METHOD_LABEL: 'model/source.ts',
      SOURCE_STATUS_LABEL: 'model/source.ts',
      BATCH_STATUS_LABEL: 'model/source.ts',
    }
    const exported = productDefinitions as Record<string, unknown>
    for (const [name, file] of Object.entries(where)) {
      const savedValue = saved.files[file]?.[name]
      expect(savedValue, `${file} 의 ${name}`).toBeDefined()
      expect(diffJson(savedValue, toJsonValue(exported[name])), name).toEqual([])
    }
  })

  it('손으로 옮긴 ROLE_PERMISSIONS 가 떠 둔 world 값과 같습니다', () => {
    const world = readValuesFile(WORLD_VALUES_FILE)
    expect(world).not.toBeNull()
    const savedRoles = world!.files['mocks/data/world/members.ts']?.ROLE_PERMISSIONS
    expect(savedRoles).toBeDefined()
    expect(sameJson(savedRoles!, toJsonValue(productDefinitions.ROLE_PERMISSIONS))).toBe(true)
    expect(Object.keys(world!.files['mocks/data/world/datasets.ts'] ?? {})).toEqual(['READINESS_CHECKS', 'PORTAL_QUESTIONS'])
  })

  it('web 의 지금 값과 같으면 같다고, 값이 바뀌면 어디가 바뀌었는지 보고합니다(web 폴더는 그대로)', () => {
    const web = createFakeWeb('ragdb-contract-defs-web-')
    try {
      const before = listTree(web.src)
      const same = runScript(['--live', '--web', web.src])
      expect(same.output).toContain('떠 둔 제품 정의 값이 web 의 지금 값과 같습니다')
      expect(same.status).toBe(0)
      expect(diffTrees(before, listTree(web.src))).toEqual([])

      web.edit('model/coordinator.ts', (text) => `${text}\nexport const LATE_FEE_QUESTION_LIMIT = 3\n`)
      web.edit('mocks/data/world/members.ts', (text) => text.replace('"올리기"', '"대출 등록"'))
      const changed = runScript(['--live', '--web', web.src])
      expect(changed.status).toBe(1)
      expect(changed.output).toContain('값이 새로 생김: model/coordinator.ts 의 LATE_FEE_QUESTION_LIMIT')
      expect(changed.output).toContain('값이 바뀜: mocks/data/world/members.ts 의 ROLE_PERMISSIONS')

      const world = loadValues(web.src, WORLD_VALUE_SOURCES)
      expect(diffValuesFiles(readValuesFile(WORLD_VALUES_FILE)!, valuesFileOf(world, WORLD_VALUES_NOTE))).toHaveLength(1)
    } finally {
      web.cleanup()
    }
  }, 120_000)

  it('정규식·Map 같은 값도 JSON 으로 옮겨 견줍니다', () => {
    expect(toJsonValue(/^loan_[0-9]+$/i)).toEqual({ $regexp: '^loan_[0-9]+$', flags: 'i' })
    expect(toJsonValue(new Map([['member_grade', 2]]))).toEqual({ $map: [['member_grade', 2]] })
    expect(diffJson({ lateFee: 100, grade: ['일반'] }, { lateFee: 200, grade: ['일반', '우수'] })).toEqual(['lateFee: 100 → 200', 'grade: 개수 1 → 2'])
    expect(diffJson({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual(['(뿌리): 칸의 순서가 바뀜'])
  })
})
