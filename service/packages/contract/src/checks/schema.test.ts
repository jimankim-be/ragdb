/**
 * 스키마 만들기(contract:gen)와 실행 시점 검사(validate)의 시험.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { assertSafeWritePath } from '../../../../scripts/lib/safe-write.ts'
import { REQUIRED_DEFINITIONS, schemaRootTypes } from '../../check/routes.ts'
import { createValidator, loadWebSchema, validate } from '../../check/validate.ts'
import { CONTRACT_ROOT, diffTrees, listTree, LIVE_WEB_SRC, makeTempDir, removeTempDir, SCHEMA_DIR, SNAPSHOT_DIR, STRIP_TYPES_ARGV } from '../../scripts/lib/paths.ts'
import { disambiguateTypeNames, SCHEMA_FILE_NAME, SCHEMA_META_NAME, templatePatterns, writeSchemaFiles, type SchemaMeta } from '../../scripts/lib/schema-gen.ts'
import { readSnapshotIndex } from '../../scripts/lib/web-source.ts'
import { createFakeWeb } from './fake-web.ts'

const GEN = join(CONTRACT_ROOT, 'scripts', 'gen-schema.ts')
const temps: string[] = []
afterAll(() => {
  for (const dir of temps) removeTempDir(dir)
})

function runGen(args: string[]): { status: number | null; output: string } {
  const run = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, GEN, ...args], { encoding: 'utf8', shell: false, windowsHide: true })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}

/** 올바른 Summary 본보기(가상의 도서관 대출 관리 시스템) */
function summarySample(): Record<string, unknown> {
  return {
    scene: 'first-ingest',
    projects: [{ id: 'prj_library_loans', name: '도서관 대출 관리', itemCount: 17 }],
    counts: { sources: 1, rawItems: 17, curatedItems: 0, questions: 0, outbox: 0, categoriesConfirmed: 0, categoryCandidates: 0, datasets: 0, portalConnected: 0, members: 1 },
    job: { label: '연체료 정책 문서를 읽는 중', percent: 40 },
  }
}

describe('contract:gen — 화면 형식에서 스키마 만들기', () => {
  it('여섯 정의가 든 스키마 파일과 기록(만든 시각, 읽은 파일의 해시)을 만들고, 읽은 폴더는 그대로입니다', () => {
    const out = makeTempDir('ragdb-contract-schema-test-')
    temps.push(out)
    const before = listTree(SNAPSHOT_DIR)
    const run = runGen(['--out', out])
    expect(run.output).toContain('web 폴더에는 아무것도 쓰지 않았습니다')
    expect(run.status).toBe(0)
    expect(diffTrees(before, listTree(SNAPSHOT_DIR))).toEqual([])

    const schema = JSON.parse(readFileSync(join(out, SCHEMA_FILE_NAME), 'utf8')) as { definitions: Record<string, unknown> }
    for (const name of REQUIRED_DEFINITIONS) expect(Object.keys(schema.definitions)).toContain(name)
    for (const name of schemaRootTypes()) expect(Object.keys(schema.definitions)).toContain(name)

    const meta = JSON.parse(readFileSync(join(out, SCHEMA_META_NAME), 'utf8')) as SchemaMeta
    expect(meta.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(meta.generator.options).toContain('--no-type-check')
    const index = readSnapshotIndex()
    expect(index).not.toBeNull()
    expect(meta.files.map((file) => `${file.path} ${file.sha256}`)).toEqual((index?.files ?? []).map((file) => `${file.path} ${file.sha256}`))
    expect(meta.snapshotTakenAt).toBe(index?.takenAt)

    // 떠 둔 schema/web.schema.json 이 지금의 사본에서 만든 것과 같은 바이트입니다.
    expect(readFileSync(join(out, SCHEMA_FILE_NAME), 'utf8')).toBe(readFileSync(join(SCHEMA_DIR, SCHEMA_FILE_NAME), 'utf8'))
  }, 120_000)

  it('--check 는 떠 둔 스키마가 지금의 사본과 같다고 보고하고 아무것도 쓰지 않습니다', () => {
    const before = listTree(SCHEMA_DIR)
    const run = runGen(['--check'])
    expect(run.output).toContain('같습니다')
    expect(run.status).toBe(0)
    expect(diffTrees(before, listTree(SCHEMA_DIR))).toEqual([])
  }, 120_000)

  it('web 노릇을 하는 폴더를 원천으로 읽어도 그 폴더의 파일 목록과 고친 시각이 그대로입니다', () => {
    const web = createFakeWeb('ragdb-contract-schema-web-')
    const out = makeTempDir('ragdb-contract-schema-out-')
    temps.push(out)
    try {
      const before = listTree(web.src)
      const run = runGen(['--from', web.src, '--out', out])
      expect(run.status).toBe(0)
      expect(diffTrees(before, listTree(web.src))).toEqual([])
      expect(existsSync(join(out, SCHEMA_FILE_NAME))).toBe(true)
      // 같은 형식 파일이면 폴더가 달라도 같은 스키마가 나옵니다(경로에 묶인 정의 이름이 없음).
      expect(readFileSync(join(out, SCHEMA_FILE_NAME), 'utf8')).toBe(readFileSync(join(SCHEMA_DIR, SCHEMA_FILE_NAME), 'utf8'))
    } finally {
      web.cleanup()
    }
  }, 120_000)

  it('다른 원천을 읽으면서 쓸 폴더를 주지 않으면 거절합니다(schema/ 는 사본에서만 만듭니다)', () => {
    const run = runGen(['--from', SNAPSHOT_DIR])
    expect(run.status).toBe(2)
  })

  it('web 폴더 아래에는 쓰지 못합니다', () => {
    expect(() => assertSafeWritePath(join(LIVE_WEB_SRC, 'schema'))).toThrow(/허용되지 않은 경로/)
    const empty = { schema: { $schema: '', definitions: {} }, files: [], roots: [], missingRoots: [], renamed: [], idPatterns: {} }
    expect(() => writeSchemaFiles(join(LIVE_WEB_SRC, '..', 'schema'), empty, {} as SchemaMeta)).toThrow(/허용되지 않은 경로/)
    expect(existsSync(join(LIVE_WEB_SRC, '..', 'schema', SCHEMA_FILE_NAME))).toBe(false)
  })

  it('이름이 같은 형식 둘을 서로 다른 정의로 냅니다(ItemFacets)', () => {
    const schema = loadWebSchema()
    const response = schema.definitions.ItemListResponse as { properties: { facets: { $ref: string } } }
    expect(response.properties.facets.$ref).toBe('#/definitions/ItemFacets__api_items')
    expect(Object.keys((schema.definitions.ItemFacets__api_items as { properties: object }).properties).sort()).toEqual(['classification', 'kind', 'source', 'state'])
    expect(schema.definitions.ItemFacets).toBeDefined()

    const { sources, renamed } = disambiguateTypeNames(
      new Map([
        ['model/loan.ts', 'export interface LoanFacets { overdue: number }\n'],
        ['api/loans.ts', "import type { Member } from '@/model/member'\nexport interface LoanFacets { member: Member }\nexport interface LoanList { facets: LoanFacets }\n"],
      ]),
    )
    expect(renamed).toEqual([{ name: 'LoanFacets', file: 'api/loans.ts', as: 'LoanFacets__api_loans', keptBy: 'model/loan.ts' }])
    expect(sources.get('api/loans.ts')).toContain('facets: LoanFacets__api_loans')
    expect(sources.get('model/loan.ts')).toContain('interface LoanFacets {')
  })

  it('접두어 글자값 형식에서 pattern 을 만듭니다', () => {
    const patterns = templatePatterns('export type LoanId = `loan_${string}`\nexport type LoanRevision = `${LoanId}@v${number}`\nexport type Plain = string\n')
    expect(patterns.LoanId).toBe('^loan_')
    expect(new RegExp(patterns.LoanRevision as string).test('loan_abc@v3')).toBe(true)
    expect(new RegExp(patterns.LoanRevision as string).test('loan_abc@vx')).toBe(false)
    expect(patterns.Plain).toBeUndefined()
    expect((loadWebSchema().definitions.ItemId as { pattern?: string }).pattern).toBe('^itm_')
  })
})

describe('validate — 값이 화면 형식의 스키마에 맞는가', () => {
  it('올바른 Summary 본보기는 통과합니다', () => {
    const result = validate('Summary', summarySample())
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
  })

  it('칸 하나를 빼고 하나를 더한 본보기에서 오류 2건을 냅니다', () => {
    const { scene: _scene, ...rest } = summarySample()
    const result = validate('Summary', { ...rest, lateFeeTotal: 1200 })
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors.map((issue) => issue.keyword).sort()).toEqual(['additionalProperties', 'required'])
    expect(result.errors.map((issue) => issue.message).sort()).toEqual(['남는 칸입니다: lateFeeTotal', '칸이 없습니다: scene'])
  })

  it('null 과 칸 없음을 구분합니다', () => {
    expect(validate('Summary', { ...summarySample(), job: null }).ok).toBe(true)
    const { job: _job, ...withoutJob } = summarySample()
    const result = validate('Summary', withoutJob)
    expect(result.errors.map((issue) => issue.message)).toEqual(['칸이 없습니다: job'])
  })

  it('안쪽 칸의 형식과 남는 칸도 자리와 함께 잡습니다', () => {
    const sample = summarySample()
    const result = validate('Summary', { ...sample, counts: { ...(sample.counts as object), rawItems: '17', reservations: 3 } })
    expect(result.errors.map((issue) => `${issue.path} ${issue.keyword}`).sort()).toEqual(['/counts additionalProperties', '/counts/rawItems type'])
  })

  it('접두어 글자값과 정해진 글자값을 잡습니다', () => {
    expect(validate('ItemId', 'itm_01jloanreturn').ok).toBe(true)
    expect(validate('ItemId', 'src_01jloanreturn').errors.map((issue) => issue.keyword)).toEqual(['pattern'])
    expect(validate('SceneId', 'first-ingest').ok).toBe(true)
    expect(validate('SceneId', 'late-fee').ok).toBe(false)
  })

  it('판별 합집합의 어느 갈래에도 맞지 않는 값을 잡습니다', () => {
    const result = validate('RawItem', { kind: 'loan-slip', id: 'itm_x' })
    expect(result.ok).toBe(false)
    expect(result.errors.some((issue) => issue.keyword === 'anyOf')).toBe(true)
  })

  it('실패 응답의 본문은 { message } 입니다', () => {
    expect(validate('ErrorBody', { message: '그런 자료가 없습니다.' }).ok).toBe(true)
    expect(validate('ErrorBody', { error: '없음' }).errors).toHaveLength(2)
  })

  it('스키마에 없는 정의 이름은 예외입니다', () => {
    expect(() => validate('LoanCancelService', {})).toThrow(/스키마에 없는 정의 이름/)
    expect(createValidator({ definitions: {} }).has('ErrorBody')).toBe(true)
  })
})
