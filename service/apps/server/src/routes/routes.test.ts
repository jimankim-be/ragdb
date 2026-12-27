/**
 * 요청 시험 — 포트를 열지 않고 fastify.inject 로 부릅니다.
 *
 * 장부의 줄은 씨앗 도우미로 직접 넣습니다(가상의 도서관 대출 관리 시스템).
 * 수집·대기열·검색·읽기 포트는 대역입니다(부른 것을 적어 두고 정해 둔 값을 돌려줍니다).
 * 응답은 화면 형식에서 만든 스키마(packages/contract/schema/web.schema.json)에도 대어 봅니다.
 */
import { readFileSync } from 'node:fs'
import { Ajv } from 'ajv'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { views } from '@ragdb/contract'
import {
  blocked,
  createNoEmbedder,
  ok,
  type BlobStore,
  type Closeable,
  type Extractor,
  type Ingest,
  type JobQueue,
  type JobRunner,
  type PartInfo,
  type PortResult,
  type SearchHit,
  type SearchIndex,
} from '@ragdb/core'
import { createItemQueries } from '@ragdb/queries'
import { createLocalAuth } from '@ragdb/store'
import { createTempHome, openTestStore, type SeededItem, type TempHome, type TestStore } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import type { Services } from '../main.ts'
import { badPathReason, isNetworkPath } from './v1/index.ts'

const DAY = 24 * 60 * 60 * 1000
const FEE_POLICY = '# 연체료 정책\n\n연체료는 하루 100원이며 회원 등급에 따라 감면합니다.\n'
const GRADE_TABLE = '회원 등급표: 일반, 우수, 명예'
const MISSING_SOURCE = 'src_00000000000000000000000000'

interface Call {
  name: string
  args: unknown[]
}

/** 포트 대역. calls 에 부른 것이 쌓이고, mode 가 blocked 면 수집 포트가 '막힘'을 냅니다 */
interface Stubs {
  calls: Call[]
  mode: 'ok' | 'blocked'
  pending: number
  hits: SearchHit[]
  searchTotal: number
  /** 대기열 대역이 내는 작업 수. null 이면 대기열이 '막힘'을 냅니다 */
  jobProgress: JobCounts | null
  /** 주면 수집 대역의 scan 이 이 약속이 풀릴 때까지 답하지 않습니다(훑는 중인 요청을 흉내) */
  scanHold: Promise<void> | null
}

type JobCounts = { total: number; queued: number; leased: number; done: number; failed: number; blocked: number; awaitingApproval: number; cancelled: number }
/** 멈춘 묶음: 끝난 작업 2, 막힌 작업 1 — 기다리거나 도는 작업이 없습니다 */
const STALLED: JobCounts = { total: 3, queued: 0, leased: 0, done: 2, failed: 0, blocked: 1, awaitingApproval: 0, cancelled: 0 }
/** 움직이는 묶음: 기다리는 작업 1 */
const MOVING: JobCounts = { total: 3, queued: 1, leased: 0, done: 2, failed: 0, blocked: 0, awaitingApproval: 0, cancelled: 0 }

function freshStubs(pending: number): Stubs {
  return { calls: [], mode: 'ok', pending, hits: [], searchTotal: 0, jobProgress: STALLED, scanHold: null }
}

interface World {
  temp: TempHome
  t: TestStore
  app: FastifyInstance
  stubs: Stubs
  docsId: string
  codeId: string
  removedId: string
  docsBatchId: string
  runningBatchId: string
  otherProjectId: string
  items: Record<string, SeededItem>
}

const VISIBLE = 8
const VISIBLE_DOCS = 5
const VISIBLE_CODE = 3

function makeServices(t: TestStore, stubs: Stubs, world: () => World): Services {
  const record = (name: string, args: unknown[]): void => {
    stubs.calls.push({ name, args })
  }
  const gate = <T>(name: string, value: () => T): PortResult<T> => (stubs.mode === 'blocked' ? blocked(`${name}: 아직 구현되지 않음`, 'implementation:ingest') : ok(value()))

  const ingest: Ingest = {
    async registerSource(scope, input) {
      record('ingest.registerSource', [scope, input])
      return gate('ingest.registerSource', () => ({
        sourceId: world().docsId as never,
        created: false,
        name: input.name ?? '도서관 운영 문서',
        rootPath: input.path,
        rootKey: input.path.toLowerCase(),
        kind: 'folder' as const,
        method: 'local-agent' as never,
        storage: 'copied' as const,
        scopePath: null,
      }))
    },
    async preview(scope, sourceId, options) {
      record('ingest.preview', [scope, sourceId, options])
      return gate('ingest.preview', () => ({
        sourceId,
        scanMode: 'walk' as const,
        repos: 0,
        total: { count: 7, bytes: 7000 },
        receive: { count: 5, bytes: 5000 },
        skipped: [
          { key: 'empty-file', count: 1, bytes: 0 },
          { key: 'link', count: 1, bytes: null },
        ],
        extraBytes: 5000,
      }))
    },
    async scan(scope, sourceId, options) {
      record('ingest.scan', [scope, sourceId, options])
      if (stubs.scanHold !== null) await stubs.scanHold
      return gate('ingest.scan', () => ({
        sourceId,
        batchId: world().runningBatchId as never,
        batchNo: 3,
        scanMode: 'walk' as const,
        repos: 0,
        scanned: 4,
        pending: stubs.pending,
      }))
    },
    async receive() {
      throw new Error('요청이 받기를 직접 부르면 안 됩니다(대기열의 작업이 합니다).')
    },
    async receipt() {
      throw new Error('쓰지 않는 함수입니다.')
    },
  }

  const queue = {
    async enqueue(scope: unknown, jobs: unknown[]) {
      record('queue.enqueue', [scope, jobs])
      return ok({ ids: [], enqueued: jobs.length, deduped: 0 })
    },
    async progress(scope: unknown, batchId: unknown) {
      record('queue.progress', [scope, batchId])
      return stubs.jobProgress === null ? blocked('jobs: 아직 구현되지 않음', 'implementation:jobs') : ok({ ...stubs.jobProgress })
    },
  } as unknown as JobQueue

  const runner = {
    async start(scope: unknown) {
      record('runner.start', [scope])
      return ok(undefined)
    },
    async stop() {},
  } as unknown as JobRunner

  const extractor = {
    list: () => [{ name: 'plain-text', version: '1', formats: ['text', 'markdown', 'code'], grade: 'none' as const }],
    async readText(scope: unknown, sha256: string) {
      record('extractor.readText', [scope, sha256])
      return ok({ text: FEE_POLICY, derivationId: 'drv_x' as never, outputPath: 'derived/x.md' })
    },
  } as unknown as Extractor

  const search = {
    async search(scope: unknown, request: unknown) {
      record('search.search', [scope, request])
      return ok({ total: stubs.searchTotal, hits: stubs.hits })
    },
    async close() {},
  } as unknown as SearchIndex & Closeable

  const parts: PartInfo[] = [
    { name: 'ingest', label: '수집', implemented: false },
    { name: 'queries', label: '조회 계산', implemented: true },
  ]

  return {
    home: t.home,
    store: t.store,
    clock: t.clock,
    ids: t.ids,
    auth: createLocalAuth(t.store),
    blobStore: {} as BlobStore,
    ingest,
    jobs: { queue, runner },
    extractor,
    search,
    embedder: createNoEmbedder(),
    queries: createItemQueries({ store: t.store, clock: t.clock }),
    parts,
    firstRun: null,
    async close() {},
  }
}

/** 보이는 자료 8건(문서 5, 저장소 3)과 보이지 않는 자료 1건을 넣습니다 */
async function seedLibrary(t: TestStore): Promise<Omit<World, 'temp' | 't' | 'app' | 'stubs'>> {
  const items: Record<string, SeededItem> = {}
  const add = async (name: string, input: Parameters<TestStore['seed']['item']>[0]): Promise<SeededItem> => {
    t.clock.tick(DAY)
    const seeded = await t.seed.item(input)
    items[name] = seeded
    return seeded
  }

  const docs = await t.seed.source({ name: '도서관 운영 문서', root_path: 'X:/example/library-docs', last_received_at: t.clock.now() })
  const docsBatch = await t.seed.batch({ source_id: docs.id, label: '운영 문서 첫 묶음' })
  const base = { sourceId: docs.id, batchId: docsBatch.id }
  const feePolicy = await add('feePolicy', { ...base, path: '규정/연체료 정책.md', content: FEE_POLICY, kind: 'document/markdown' })
  const loanRule = await add('loanRule', { ...base, path: '규정/대출 규정.hwp', content: '대출 규정(암호 걸림)', kind: 'document/hwp' })
  await add('gradeTable', { ...base, path: '회원/회원 등급표.xlsx', content: GRADE_TABLE, kind: 'document/xlsx' })
  await add('gradeTableCopy', { ...base, path: '회원/회원 등급표 사본.xlsx', content: GRADE_TABLE, kind: 'document/xlsx' })
  const secret = await add('secret', { ...base, path: '설정/접속 정보.txt', content: 'api_key=EXAMPLE-KEY-0000', kind: 'document/text', secretSuspect: true })

  const code = await t.seed.source({ name: '대출 시스템 저장소', kind: 'code', root_path: 'X:/example/library-loans' })
  const repo = await t.seed.repo({ source_id: code.id, name: 'library-loans' })
  const codeBatch = await t.seed.batch({ source_id: code.id, label: '저장소 첫 묶음' })
  const codeBase = { sourceId: code.id, batchId: codeBatch.id, repoId: repo.id }
  const cancel = await add('cancel', { ...codeBase, path: 'src/LoanCancelService.java', content: 'class LoanCancelService {}', kind: 'code/code' })
  await add('feeRule', { ...codeBase, path: 'src/late_fee_rule.py', content: 'def late_fee_rule(days): return days * 100', kind: 'code/code' })
  await add('feeGuide', { ...codeBase, path: 'docs/연체료 안내.md', content: '반납이 늦으면 member_grade 에 따라 계산합니다', kind: 'code/doc' })

  const otherProject = await t.seed.project({ name: '분관 프로젝트' })
  await add('otherProject', { ...base, path: '분관 예약 현황.md', content: '분관의 예약 현황', projectId: otherProject.id })

  const done = (item: SeededItem) =>
    t.seed.derivation({ input_key: item.revision.sha256, chars: 40, output_path: `derived/text/${item.revision.sha256.slice(0, 8)}.md` })
  await done(feePolicy)
  await done(secret)
  await done(cancel)
  await t.seed.derivation({ input_key: loanRule.revision.sha256, status: 'failed', failure_reason: 'password', failure_detail: '암호가 걸린 문서', quality: null, method: null, chars: null })

  let seq = 0
  const entry = (batchId: string, sourceId: string, relPath: string, over: Record<string, unknown>) =>
    t.seed.entry({ batch_id: batchId as never, source_id: sourceId as never, rel_path: relPath, seq: seq++, ...over })
  for (const name of ['feePolicy', 'loanRule', 'gradeTable', 'gradeTableCopy', 'secret']) {
    await entry(docsBatch.id, docs.id, items[name]!.item.display_path, { outcome: 'received', item_id: items[name]!.item.id })
  }
  await entry(docsBatch.id, docs.id, '빈 파일.txt', { outcome: 'excluded', reason: 'empty-file' })
  await entry(docsBatch.id, docs.id, '바로가기.lnk', { outcome: 'not_received', reason: 'link' })
  for (const name of ['cancel', 'feeRule', 'feeGuide']) {
    await entry(codeBatch.id, code.id, items[name]!.item.display_path, { outcome: 'received', item_id: items[name]!.item.id })
  }

  t.clock.tick(DAY)
  const running = await t.seed.batch({ source_id: docs.id, label: '추가 문서 묶음', status: 'receiving', finished_at: null })
  await entry(running.id, docs.id, '추가/반납 절차.md', { outcome: 'received' })
  await entry(running.id, docs.id, '추가/예약 절차.md', { outcome: 'pending' })
  await entry(running.id, docs.id, '추가/회원 가입 절차.md', { outcome: 'pending' })

  const removed = await t.seed.source({ name: '뗀 경로', root_path: 'X:/example/removed', removed_at: t.clock.now() })

  t.clock.tick(1000)
  await t.seed.activity({ text: '운영 문서 첫 묶음을 받음', kind: 'ingest', item_count: 5, batch_id: docsBatch.id })
  t.clock.tick(1000)
  await t.seed.activity({ text: '저장소 첫 묶음을 받음', kind: 'ingest', item_count: 3, batch_id: codeBatch.id, actor_type: 'auto', actor_member_id: null })

  return {
    docsId: docs.id,
    codeId: code.id,
    removedId: removed.id,
    docsBatchId: docsBatch.id,
    runningBatchId: running.id,
    otherProjectId: otherProject.id,
    items,
  }
}

let w: World

beforeAll(async () => {
  const temp = await createTempHome('ragdb-routes-')
  const t = await openTestStore({ home: temp.home })
  const stubs: Stubs = freshStubs(2)
  const seeded = await seedLibrary(t)
  const app = await buildApp(makeServices(t, stubs, () => w))
  w = { temp, t, app, stubs, ...seeded }
})

afterAll(async () => {
  await w.app.close()
  await w.t.cleanup()
  await w.temp.cleanup()
})

beforeEach(() => {
  w.stubs.calls.length = 0
  w.stubs.mode = 'ok'
  w.stubs.pending = 2
  w.stubs.hits = []
  w.stubs.searchTotal = 0
  w.stubs.jobProgress = STALLED
  w.stubs.scanHold = null
})

const idOf = (name: string): string => w.items[name]!.item.id
const callsOf = (name: string): Call[] => w.stubs.calls.filter((call) => call.name === name)

async function get(url: string, headers: Record<string, string> = {}) {
  return w.app.inject({ method: 'GET', url, headers })
}

async function post(url: string, body: unknown) {
  return w.app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) })
}

function expectJson(response: { headers: Record<string, unknown> }): void {
  expect(String(response.headers['content-type'])).toContain('application/json')
}

function expectError(response: { statusCode: number; headers: Record<string, unknown>; json(): unknown }, status: number): void {
  expect(response.statusCode).toBe(status)
  expectJson(response)
  const body = response.json() as { message?: unknown }
  expect(Object.keys(body as object)).toEqual(['message'])
  expect(typeof body.message).toBe('string')
  expect((body.message as string).length).toBeGreaterThan(0)
}

// ───────────────────────────── 화면 형식의 스키마 ─────────────────────────────

interface WebSchema {
  $schema?: string
  definitions: Record<string, unknown>
}

function schemaChecker(): (definition: string, value: unknown) => string[] {
  const schema = JSON.parse(readFileSync(new URL('../../../../packages/contract/schema/web.schema.json', import.meta.url), 'utf8')) as WebSchema
  const ajv = new Ajv({ allErrors: true, strictTypes: false, strictTuples: false })
  ajv.addSchema({ $schema: schema.$schema ?? 'http://json-schema.org/draft-07/schema#', definitions: schema.definitions }, 'web')
  return (definition, value) => {
    const validate = ajv.getSchema(`web#/definitions/${encodeURIComponent(definition)}`)
    if (validate === undefined) return [`스키마에 없는 정의: ${definition}`]
    return validate(value) ? [] : (validate.errors ?? []).map((error) => `${error.instancePath || '(뿌리)'} ${error.keyword} ${JSON.stringify(error.params)}`)
  }
}

/** 조회 요청과 그 응답이 따라야 하는 화면 형식의 이름 */
function compatRoutes(): Array<[string, string]> {
  return [
    ['/api/summary', 'Summary'],
    ['/api/home', 'HomeOverview'],
    ['/api/sources', 'SourceList'],
    [`/api/sources/${w.docsId}`, 'SourceDetail'],
    [`/api/sources/${w.codeId}`, 'SourceDetail'],
    ['/api/batches', 'BatchList'],
    [`/api/batches/${w.docsBatchId}`, 'Batch'],
    [`/api/batches/${w.runningBatchId}`, 'Batch'],
    ['/api/items', 'ItemListResponse'],
    ['/api/items?q=연체료&kind=document&page=1&pageSize=2&sort=title', 'ItemListResponse'],
    [`/api/items/${idOf('feePolicy')}`, 'ItemDetail'],
    [`/api/items/${idOf('loanRule')}`, 'ItemDetail'],
    [`/api/items/${idOf('secret')}`, 'ItemDetail'],
    [`/api/items/${idOf('cancel')}`, 'ItemDetail'],
    ['/api/duplicates', 'DuplicatesResponse'],
    ['/api/activity', 'ActivityList'],
    ['/api/activity?tab=ingest&limit=1', 'ActivityList'],
    ['/api/rules', 'Rulebook'],
    ['/api/members', 'MemberList'],
    ['/api/settings', 'Settings'],
    ['/api/llm', 'LlmStatus'],
    ['/api/categories', 'CategoryTree'],
    ['/api/questions', 'QuestionInbox'],
    ['/api/suggestions', 'SuggestionList'],
    ['/api/assumptions', 'AssumptionList'],
    ['/api/datasets', 'DatasetList'],
    ['/api/outbox', 'Outbox'],
    ['/api/directory', 'Directory'],
  ]
}

describe('화면 호환 조회 요청', () => {
  it('모두 200 과 application/json 을 내고 화면 형식의 스키마에 맞습니다', async () => {
    const check = schemaChecker()
    const problems: string[] = []
    for (const [url, definition] of compatRoutes()) {
      const response = await get(url)
      if (response.statusCode !== 200) problems.push(`${url}: 상태 ${response.statusCode} ${response.body}`)
      else if (!String(response.headers['content-type']).includes('application/json')) problems.push(`${url}: ${String(response.headers['content-type'])}`)
      else for (const issue of check(definition, response.json())) problems.push(`${url} (${definition}): ${issue}`)
    }
    expect(problems).toEqual([])
  })

  it('자료가 없는 장부에서도 모두 200 이고 scene 은 empty 입니다', async () => {
    const temp = await createTempHome('ragdb-routes-empty-')
    const t = await openTestStore({ home: temp.home })
    const stubs: Stubs = freshStubs(0)
    const app = await buildApp(makeServices(t, stubs, () => w))
    try {
      const check = schemaChecker()
      const problems: string[] = []
      for (const [url, definition] of compatRoutes()) {
        if (/\/(sources|batches|items)\/./.test(url)) continue
        const response = await app.inject({ method: 'GET', url })
        if (response.statusCode !== 200) problems.push(`${url}: 상태 ${response.statusCode} ${response.body}`)
        else for (const issue of check(definition, response.json())) problems.push(`${url} (${definition}): ${issue}`)
      }
      expect(problems).toEqual([])
      const summary = (await app.inject({ method: 'GET', url: '/api/summary' })).json() as views.Summary
      expect(summary.scene).toBe('empty')
      expect(summary.counts).toMatchObject({ sources: 0, rawItems: 0, members: 1 })
      const home = (await app.inject({ method: 'GET', url: '/api/home' })).json() as views.HomeOverview
      expect(home.scene).toBe('empty')
      expect(home.funnel.raw).toBe(0)
    } finally {
      await app.close()
      await t.cleanup()
      await temp.cleanup()
    }
  })

  it('/api/summary 의 수집 경로·원본 건수가 넣은 줄 수와 같고 scene 은 first-ingest 입니다', async () => {
    const summary = (await get('/api/summary')).json() as views.Summary
    expect(summary.scene).toBe('first-ingest')
    // 뗀 수집 경로는 세지 않습니다.
    expect(summary.counts.sources).toBe(2)
    expect(summary.counts.rawItems).toBe(VISIBLE)
    expect(summary.projects.map((project) => project.itemCount)).toEqual([VISIBLE, 1])
  })

  it('/api/home 의 깔때기 합이 넣은 줄 수와 같습니다', async () => {
    const home = (await get('/api/home')).json() as views.HomeOverview
    const { funnel } = home
    expect(funnel.raw).toBe(VISIBLE)
    expect(funnel.read + funnel.readFailed + funnel.excluded + funnel.pendingRead).toBe(VISIBLE)
    // 읽음 3(연체료 정책, 접속 정보, LoanCancelService), 실패 1(대출 규정), 나머지는 읽기 전
    expect(funnel).toMatchObject({ read: 3, readFailed: 1, excluded: 0, pendingRead: 4 })
    expect(home.raw.total).toBe(VISIBLE)
    expect(home.raw.sourceCount).toBe(2)
    expect(home.raw.sources.reduce((sum, line) => sum + line.raw, 0)).toBe(VISIBLE)
    expect(home.job).not.toBeNull()
  })

  it('X-Project 로 프로젝트를 바꾸면 그 프로젝트의 자료만 나오고, 없는 프로젝트·작업 공간은 404 입니다', async () => {
    const other = (await get('/api/items', { 'x-project': w.otherProjectId })).json() as views.ItemListResponse
    expect(other.rows.map((row) => row.fileName)).toEqual(['분관 예약 현황.md'])
    expectError(await get('/api/items', { 'x-project': 'prj_none' }), 404)
    expectError(await get('/api/summary', { 'x-workspace': 'ws_none' }), 404)
    // 빈 응답을 내는 요청도 같은 규칙입니다.
    expectError(await get('/api/questions', { 'x-project': 'prj_none' }), 404)
  })
})

describe('GET /api/items', () => {
  const list = async (query = ''): Promise<views.ItemListResponse> => {
    const response = await get(`/api/items${query}`)
    expect(response.statusCode).toBe(200)
    return response.json() as views.ItemListResponse
  }
  const names = (body: views.ItemListResponse): string[] => body.rows.map((row) => row.fileName).sort()

  it('조건이 없으면 볼 수 있는 자료 전체와 면별 건수를 냅니다', async () => {
    const body = await list()
    expect(body.total).toBe(VISIBLE)
    expect(body.rows).toHaveLength(VISIBLE)
    expect(body.facets.kind).toEqual([
      { key: 'document', label: '문서', count: VISIBLE_DOCS },
      { key: 'code', label: '소스코드', count: VISIBLE_CODE },
    ])
    expect(body.facets.source.map((line) => [line.key, line.count])).toEqual([
      [w.docsId, VISIBLE_DOCS],
      [w.codeId, VISIBLE_CODE],
    ])
    expect(body.facets.state.reduce((sum, line) => sum + line.count, 0)).toBe(VISIBLE)
  })

  it('q 는 제목·파일 이름·경로 일치이고 낱말 색인(검색 포트)을 부르지 않습니다', async () => {
    expect(names(await list(`?q=${encodeURIComponent('연체료')}`))).toEqual(['연체료 안내.md', '연체료 정책.md'])
    // 대소문자를 가리지 않습니다.
    expect(names(await list('?q=loancancel'))).toEqual(['LoanCancelService.java'])
    // 폴더 이름(경로)에도 댑니다.
    expect(names(await list(`?q=${encodeURIComponent('회원/')}`))).toEqual(['회원 등급표 사본.xlsx', '회원 등급표.xlsx'])
    // 본문에만 있는 낱말은 맞지 않습니다.
    expect((await list(`?q=${encodeURIComponent('감면')}`)).total).toBe(0)
    expect(callsOf('search.search')).toEqual([])
  })

  it('kind · sourceId 조건과 그때의 면별 건수', async () => {
    const code = await list('?kind=code')
    expect(code.total).toBe(VISIBLE_CODE)
    expect(code.rows.every((row) => row.kind.startsWith('code/'))).toBe(true)
    expect(code.facets.kind).toEqual([{ key: 'code', label: '소스코드', count: VISIBLE_CODE }])

    const docs = await list(`?sourceId=${w.docsId}`)
    expect(docs.total).toBe(VISIBLE_DOCS)
    expect(docs.rows.every((row) => row.sourceId === w.docsId)).toBe(true)
    expect(docs.facets.source).toEqual([{ key: w.docsId, label: '도서관 운영 문서', count: VISIBLE_DOCS }])

    // 조건을 겹치면 둘 다 지킵니다.
    const both = await list(`?kind=code&sourceId=${w.docsId}`)
    expect(both.total).toBe(0)
    expect(both.rows).toEqual([])
    const narrowed = await list(`?sourceId=${w.codeId}&q=${encodeURIComponent('연체료')}`)
    expect(names(narrowed)).toEqual(['연체료 안내.md'])
    expect(narrowed.facets.kind).toEqual([{ key: 'code', label: '소스코드', count: 1 }])
  })

  it('page: 쪽을 이으면 전체와 같고 겹치지 않으며, 면별 건수는 쪽과 무관합니다', async () => {
    const all = await list('?pageSize=200')
    const seen: string[] = []
    for (const page of [1, 2, 3]) {
      const body = await list(`?page=${page}&pageSize=3`)
      expect(body.page).toBe(page)
      expect(body.pageSize).toBe(3)
      expect(body.total).toBe(VISIBLE)
      expect(body.facets).toEqual(all.facets)
      seen.push(...body.rows.map((row) => row.id))
    }
    expect(seen).toEqual(all.rows.map((row) => row.id))
    expect(new Set(seen).size).toBe(VISIBLE)
    // 마지막 쪽을 넘기면 마지막 쪽을 냅니다.
    expect((await list('?page=99&pageSize=3')).page).toBe(3)
  })

  it('같은 요청은 같은 순서를 냅니다', async () => {
    for (const query of ['', '?sort=title', '?sort=date-asc', '?sort=received-desc', '?kind=document&pageSize=2&page=2']) {
      const first = await list(query)
      const second = await list(query)
      expect(second.rows.map((row) => row.id)).toEqual(first.rows.map((row) => row.id))
    }
  })

  it('모르는 조건 값은 버립니다(400 을 내지 않음)', async () => {
    expect((await list('?kind=unknown&page=abc&sort=none')).total).toBe(VISIBLE)
  })
})

describe('자료 상세 · 중복 · 묶음', () => {
  it('읽은 자료의 정리본은 읽기 포트로 가져오고, 비밀 의심 자료의 글은 가져오지 않습니다', async () => {
    const detail = (await get(`/api/items/${idOf('feePolicy')}`)).json() as views.ItemDetail
    expect(detail.row.id).toBe(idOf('feePolicy'))
    expect(detail.curated).not.toBeNull()
    expect(callsOf('extractor.readText').map((call) => call.args[1])).toEqual([w.items.feePolicy!.revision.sha256])

    w.stubs.calls.length = 0
    expect((await get(`/api/items/${idOf('secret')}`)).statusCode).toBe(200)
    expect(callsOf('extractor.readText')).toEqual([])
  })

  it('완전 동일 중복은 지금 판이 같은 내용을 가리키는 자료의 묶음입니다', async () => {
    const body = (await get('/api/duplicates')).json() as views.DuplicatesResponse
    expect(body.groups).toHaveLength(1)
    expect([...body.groups[0]!.itemIds].sort()).toEqual([idOf('gradeTable'), idOf('gradeTableCopy')].sort())
    expect(body.totals).toMatchObject({ identicalGroups: 1, identicalItems: 2 })
    const inGroup = (await get(`/api/items?duplicateGroup=${body.groups[0]!.id}`)).json() as views.ItemListResponse
    expect(inGroup.total).toBe(2)
  })

  it('묶음 하나의 영수증: 장부의 줄 수와 맞고, 받지 않은 것의 사유가 목록에 보입니다', async () => {
    const batch = (await get(`/api/batches/${w.docsBatchId}`)).json() as views.BatchDetail
    const receipt = batch.receipt
    expect(receipt).not.toBeNull()
    // 장부: 훑음 7 = 받음 5 + 이미 있음 0 + 제외 1 + 받지 않음 1.
    // 화면의 영수증은 '보관소에 들어오지 않은 것'(제외 + 받지 않음)을 notReceived 한 칸에 모읍니다(contract 의 toBatchReceipt).
    expect(receipt).toMatchObject({ scanned: 7, received: 5, alreadyHad: 0, notReceived: 2, readFailed: 1 })
    expect(receipt!.received + receipt!.notReceived).toBe(receipt!.scanned)
    expect(receipt!.notReceivedLines.map((line) => [line.key, line.count])).toEqual([
      ['empty-file', 1],
      ['link', 1],
    ])
  })
})

describe('오류 약속', () => {
  it('없는 ID 는 404 와 { message }, application/json 입니다', async () => {
    for (const url of [
      '/api/items/itm_00000000000000000000000000',
      '/api/items/아무거나',
      `/api/sources/${MISSING_SOURCE}`,
      // 뗀 수집 경로도 없는 것으로 봅니다.
      `/api/sources/${w.removedId}`,
      '/api/batches/bat_00000000000000000000000000',
      '/api/categories/cat_none',
      '/api/datasets/ds_none',
      '/api/datasets/ds_none/readiness',
      '/api/dialogues',
      '/api/dialogues/first-ingest',
      '/api/none',
      '/api/v1/none',
    ]) {
      expectError(await get(url), 404)
    }
    // 다른 프로젝트의 자료는 이 Scope 에서 없는 자료입니다.
    expectError(await get(`/api/items/${idOf('otherProject')}`), 404)
    expectError(await post(`/api/v1/sources/${MISSING_SOURCE}/preview`, {}), 404)
    expectError(await post(`/api/v1/sources/${w.removedId}/receive`, {}), 404)
    expect(w.stubs.calls).toEqual([])
  })

  it('틀린 본문과 틀린 조건은 400 입니다', async () => {
    // 꼭 있어야 하는 칸이 없음, 모르는 칸, 틀린 값, 상대 경로
    expectError(await post('/api/v1/sources', {}), 400)
    expectError(await post('/api/v1/sources', { path: 'X:/example/library-docs', extra: 1 }), 400)
    expectError(await post('/api/v1/sources', { path: 'X:/example/library-docs', kind: 'ftp' }), 400)
    expectError(await post('/api/v1/sources', { path: 'docs/library' }), 400)
    expectError(await post('/api/v1/sources', { path: 12 }), 400)
    expectError(await post(`/api/v1/sources/${w.docsId}/preview`, { storage: 'move' }), 400)
    expectError(await post(`/api/v1/sources/${w.docsId}/receive`, { rehash: 'yes' }), 400)
    // ID 의 모양이 틀림
    expectError(await post('/api/v1/sources/not-an-id/preview', {}), 400)
    // JSON 이 아닌 본문
    expectError(await w.app.inject({ method: 'POST', url: '/api/v1/sources', headers: { 'content-type': 'application/json' }, payload: '{"path": ' }), 400)
    // 검색 조건
    expectError(await get('/api/v1/search'), 400)
    expectError(await get('/api/v1/search?q='), 400)
    expectError(await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&limit=0`), 400)
    expectError(await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&nope=1`), 400)
    expect(w.stubs.calls).toEqual([])
  })

  it('입력 검사에 걸린 응답의 메시지는 한국어입니다(검사 도구의 영어 문장이 섞이지 않음)', async () => {
    const messageOf = (response: { json(): unknown }): string => String((response.json() as { message: unknown }).message)
    const responses = [
      await post('/api/v1/sources', {}),
      await post('/api/v1/sources', { path: 12 }),
      await post('/api/v1/sources', { path: 'X:/example/library-docs', extra: 1 }),
      await post('/api/v1/sources', { path: 'X:/example/library-docs', kind: 'ftp' }),
      await post(`/api/v1/sources/${w.docsId}/receive`, { rehash: 'yes' }),
      await post('/api/v1/sources/not-an-id/preview', {}),
      await post('/api/v1/sources/..%2f..%2fx/receive', {}),
      await get('/api/v1/search'),
      await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&limit=999999`),
      await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&limit=0`),
      await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&nope=1`),
    ]
    for (const response of responses) {
      expectError(response, 400)
      const message = messageOf(response)
      // 영어 낱말이 둘 이상 이어진 구절(Invalid input, Too big, expected string …)이 없어야 합니다. 칸 이름 하나는 괜찮습니다.
      expect([message, /[A-Za-z]{3,}[ :,]+[A-Za-z]{3,}/.test(message.replace(/:\s/g, ' — '))]).toEqual([message, false])
      expect(message).toMatch(/의 값이 올바르지 않습니다: /)
      expect(message).not.toMatch(/ID이|본문이 올바르지/)
    }
    expect(messageOf(responses[0] as never)).toBe('요청 본문의 값이 올바르지 않습니다: path: 글자열 값이 필요합니다(없거나 다른 형의 값입니다)')
    expect(messageOf(responses[8] as never)).toContain('limit: 100 이하여야 합니다')
    expect(messageOf(responses[5] as never)).toMatch(/^수집 경로 ID의 값이 올바르지 않습니다: /)
  })

  it("포트가 '막힘'을 내면 409 입니다", async () => {
    w.stubs.mode = 'blocked'
    expectError(await post('/api/v1/sources', { path: 'X:/example/library-docs' }), 409)
    expectError(await post(`/api/v1/sources/${w.docsId}/preview`, {}), 409)
    expectError(await post(`/api/v1/sources/${w.docsId}/receive`, {}), 409)
    expect(callsOf('queue.enqueue')).toEqual([])
  })
})

describe('/api/v1 — 포트를 통해 부릅니다', () => {
  it('POST /api/v1/sources: 수집 포트에 Scope 와 입력을 넘깁니다', async () => {
    const response = await post('/api/v1/sources', { path: 'X:/example/library-docs', name: '운영 문서', kind: 'folder', storage: 'copy' })
    expect(response.statusCode).toBe(200)
    expectJson(response)
    expect(response.json()).toEqual({
      sourceId: w.docsId,
      created: false,
      name: '운영 문서',
      location: 'X:/example/library-docs',
      kind: 'folder',
      method: 'local-agent',
      storage: 'copied',
      scanMode: 'walk',
      scope: null,
    })
    const calls = callsOf('ingest.registerSource')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args).toEqual([w.t.scope, { path: 'X:/example/library-docs', name: '운영 문서', kind: 'folder', storage: 'copy' }])
  })

  it('POST /api/v1/sources/:id/preview: 사유에 이름표를 붙여 돌려줍니다', async () => {
    const response = await post(`/api/v1/sources/${w.docsId}/preview`, { scope: '규정' })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { total: unknown; receive: unknown; skipped: Array<{ key: string; label: string; count: number }> }
    expect(body.total).toEqual({ count: 7, bytes: 7000 })
    expect(body.receive).toEqual({ count: 5, bytes: 5000 })
    expect(body.skipped.map((line) => line.key)).toEqual(['empty-file', 'link'])
    expect(body.skipped.every((line) => line.label.length > 0)).toBe(true)
    expect(callsOf('ingest.preview')[0]!.args).toEqual([w.t.scope, w.docsId, { scopePath: '규정' }])
  })

  it('POST /api/v1/sources/:id/receive: 훑은 뒤 받기 작업을 대기열에 넣고 일꾼을 띄웁니다', async () => {
    const response = await post(`/api/v1/sources/${w.docsId}/receive`, { storage: 'reference', rehash: true })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ sourceId: w.docsId, batchId: w.runningBatchId, batchNo: 3, stage: 'receiving' })
    // 이 수집 경로에는 끝나지 않은 묶음이 있어, 훑기 전에 그 묶음에 움직이는 작업이 있는지 먼저 봅니다(여기서는 멈춘 묶음).
    expect(w.stubs.calls.map((call) => call.name)).toEqual(['queue.progress', 'ingest.scan', 'queue.enqueue', 'runner.start'])
    expect(callsOf('ingest.scan')[0]!.args).toEqual([w.t.scope, w.docsId, { storage: 'reference', rehash: true }])
    const jobs = callsOf('queue.enqueue')[0]!.args[1] as Array<{ kind: string; batchId: string; payload: { batchId: string } }>
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ kind: 'receive_files', batchId: w.runningBatchId, payload: { batchId: w.runningBatchId } })
  })

  it('받을 줄이 없어도 받기 작업을 넣습니다(그 작업이 묶음을 닫습니다). 단계는 reading 이고, 본문이 없어도 받습니다', async () => {
    w.stubs.pending = 0
    const response = await w.app.inject({ method: 'POST', url: `/api/v1/sources/${w.docsId}/receive` })
    expect(response.statusCode).toBe(200)
    expect((response.json() as { stage: string }).stage).toBe('reading')
    expect(w.stubs.calls.map((call) => call.name)).toEqual(['queue.progress', 'ingest.scan', 'queue.enqueue', 'runner.start'])
  })

  it('GET /api/v1/search: 검색 포트의 결과를 조회 시점에 장부로 한 번 더 거릅니다', async () => {
    const hit = (name: string, score: number): SearchHit => {
      const seeded = w.items[name]!
      return {
        unitId: seeded.revision.id,
        unitKind: 'revision',
        itemId: seeded.item.id,
        revisionId: seeded.revision.id,
        sourceId: seeded.item.source_id,
        title: seeded.item.file_name,
        path: seeded.item.display_path,
        score,
        snippets: [{ text: '연체료는 하루 100원', matches: [[0, 3]], start: 10, line: 3 }],
      }
    }
    // 색인이 낡아 비밀 의심 자료와 다른 프로젝트의 자료를 내놓았다고 칩니다.
    w.stubs.hits = [hit('feePolicy', 3), hit('secret', 2), hit('otherProject', 1)]
    w.stubs.searchTotal = 3
    const response = await get(`/api/v1/search?q=${encodeURIComponent('연체료')}&limit=10`)
    expect(response.statusCode).toBe(200)
    expectJson(response)
    const body = response.json() as { q: string; total: number; limit: number; offset: number; rows: Array<Record<string, unknown>> }
    expect(body).toMatchObject({ q: '연체료', total: 1, limit: 10, offset: 0 })
    expect(body.rows).toEqual([
      {
        itemId: idOf('feePolicy'),
        revisionId: w.items.feePolicy!.revision.id,
        sourceId: w.docsId,
        title: '연체료 정책.md',
        path: '규정/연체료 정책.md',
        kind: 'document/markdown',
        score: 3,
        // 발췌에는 글 전체 기준의 시작 위치와 줄 번호가 함께 있습니다.
        snippets: [{ text: '연체료는 하루 100원', matches: [[0, 3]], start: 10, line: 3 }],
      },
    ])
    expect(callsOf('search.search')[0]!.args).toEqual([w.t.scope, { q: '연체료', limit: 10, offset: 0 }])
  })

  it('GET /api/v1/status: 돌고 있는 묶음, 읽기 처리기, 막힌 부품', async () => {
    w.stubs.jobProgress = MOVING
    const response = await get('/api/v1/status')
    expect(response.statusCode).toBe(200)
    expectJson(response)
    expect(response.json()).toEqual({
      batches: [
        {
          batchId: w.runningBatchId,
          batchNo: expect.any(Number),
          sourceId: w.docsId,
          stage: 'receiving',
          entries: { pending: 2, received: 1, already_had: 0, excluded: 0, not_received: 0 },
          // active = 기다리는 작업 + 도는 작업
          jobs: { total: 3, done: 2, failed: 0, blocked: 0, active: 1 },
          // 받는 중의 진행: 판정이 끝난 줄 1 / 훑은 줄 3 (조회가 준 done·total 그대로)
          progress: { done: 1, total: 3 },
          label: '추가 문서 묶음',
          // 걸음별 진행: 받기 1/3, 읽기·색인은 아직 없음. 합친 퍼센트는 남은 두 줄의 읽기·색인까지 쳐서 1 / (3 + 2×2)
          steps: { receive: { done: 1, total: 3 }, read: { done: 0, total: 0 }, index: { done: 0, total: 0 } },
          percent: 14,
        },
      ],
      extractors: [{ name: 'plain-text', version: '1', formats: ['text', 'markdown', 'code'], grade: 'none' }],
      embedding: { state: 'none', model: null },
      llm: { state: 'off' },
      blockedParts: ['ingest'],
      lastFinished: { batchId: expect.stringMatching(/^bat_/), finishedAt: expect.stringMatching(/Z$/) },
    })
    expect(callsOf('queue.progress')[0]!.args).toEqual([w.t.scope, w.runningBatchId])
  })

  it('GET /api/v1/status: 도는 작업도 active 에 들고, 멈춘 묶음은 active 0, 대기열을 못 읽으면 작업 수가 모두 0 입니다', async () => {
    const jobsOf = async (): Promise<unknown> => {
      const response = await get('/api/v1/status')
      expect(response.statusCode).toBe(200)
      return (response.json() as { batches: Array<{ jobs: unknown }> }).batches[0]!.jobs
    }
    w.stubs.jobProgress = { ...MOVING, total: 9, queued: 2, leased: 3 }
    expect(await jobsOf()).toEqual({ total: 9, done: 2, failed: 0, blocked: 0, active: 5 })
    w.stubs.jobProgress = STALLED
    expect(await jobsOf()).toEqual({ total: 3, done: 2, failed: 0, blocked: 1, active: 0 })
    w.stubs.jobProgress = null
    expect(await jobsOf()).toEqual({ total: 0, done: 0, failed: 0, blocked: 0, active: 0 })
  })
})

describe('POST /api/v1/sources/:id/receive — 실제로 받고 있는 동안 또 받기는 409', () => {
  const messageOf = (response: { json(): unknown }): string => String((response.json() as { message: unknown }).message)
  const receive = (sourceId: string) => post(`/api/v1/sources/${sourceId}/receive`, {})
  const runningNo = async (): Promise<number> =>
    Number((await w.t.store.db.selectFrom('batch').select('no').where('id', '=', w.runningBatchId as never).executeTakeFirstOrThrow()).no)

  it('끝나지 않은 묶음에 기다리는(또는 도는) 작업이 있으면 409 이고 수집 포트를 부르지 않습니다', async () => {
    const no = await runningNo()
    for (const counts of [MOVING, { ...MOVING, queued: 0, leased: 2 }]) {
      w.stubs.calls.length = 0
      w.stubs.jobProgress = counts
      const response = await receive(w.docsId)
      expectError(response, 409)
      expect(messageOf(response)).toBe(`이 수집 경로는 지금 받는 중입니다(묶음 #${no}). 끝난 뒤에 다시 받을 수 있습니다.`)
      expect(w.stubs.calls.map((call) => call.name)).toEqual(['queue.progress'])
      expect(callsOf('queue.progress')[0]!.args).toEqual([w.t.scope, w.runningBatchId])
    }
  })

  it('다른 수집 경로는 그대로 받습니다(끝나지 않은 묶음이 없으면 대기열을 묻지도 않습니다)', async () => {
    w.stubs.jobProgress = MOVING
    const response = await receive(w.codeId)
    expect(response.statusCode).toBe(200)
    expect(w.stubs.calls.map((call) => call.name)).toEqual(['ingest.scan', 'queue.enqueue', 'runner.start'])
  })

  it('끝나지 않은 묶음이 있어도 남은 작업이 막힘·실패뿐이면 받습니다(새 묶음)', async () => {
    for (const counts of [STALLED, { ...STALLED, blocked: 0, failed: 1 }, { ...STALLED, total: 0, done: 0, blocked: 0 }]) {
      w.stubs.calls.length = 0
      w.stubs.jobProgress = counts
      const response = await receive(w.docsId)
      expect([response.statusCode, response.body]).toEqual([200, response.body])
      expect(callsOf('ingest.scan')).toHaveLength(1)
      expect(callsOf('queue.enqueue')).toHaveLength(1)
    }
  })

  it("대기열을 읽지 못하면 '작업 없음'으로 보고 넘깁니다", async () => {
    w.stubs.jobProgress = null
    expect((await receive(w.docsId)).statusCode).toBe(200)
    expect(callsOf('ingest.scan')).toHaveLength(1)
  })

  it('훑기가 끝나지 않은 요청이 있는 동안 같은 수집 경로의 두 번째 요청은 409 이고, 앞 요청이 끝나면 다시 받을 수 있습니다', async () => {
    let release = (): void => {}
    w.stubs.scanHold = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = receive(w.codeId)
    // 앞 요청이 훑기에 들어갈 때까지 기다립니다.
    for (let waited = 0; callsOf('ingest.scan').length === 0 && waited < 400; waited += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(callsOf('ingest.scan')).toHaveLength(1)

    const second = await receive(w.codeId)
    expectError(second, 409)
    expect(messageOf(second)).toBe('이 수집 경로는 지금 훑는 중입니다. 잠시 뒤에 다시 해 주세요.')
    // 두 번째 요청은 수집 포트에도 대기열에도 닿지 않았습니다.
    expect(callsOf('ingest.scan')).toHaveLength(1)
    expect(callsOf('queue.enqueue')).toEqual([])

    release()
    expect((await first).statusCode).toBe(200)
    w.stubs.scanHold = null
    expect((await receive(w.codeId)).statusCode).toBe(200)
    expect(callsOf('ingest.scan')).toHaveLength(2)
  })

  it('앞 요청이 실패로 끝난 뒤에도 다시 받을 수 있습니다', async () => {
    w.stubs.mode = 'blocked'
    const failedOnce = await receive(w.codeId)
    expectError(failedOnce, 409)
    // 부품이 막혀서 난 409 입니다('받는 중'의 409 와 메시지가 다릅니다).
    expect(messageOf(failedOnce)).toMatch(/^지금은 할 수 없습니다: /)
    w.stubs.mode = 'ok'
    expect((await receive(w.codeId)).statusCode).toBe(200)
  })

  it('틀린 본문은 대기열을 묻기 전에 400 입니다', async () => {
    w.stubs.jobProgress = MOVING
    expectError(await post(`/api/v1/sources/${w.docsId}/receive`, { rehash: 'yes' }), 400)
    expect(w.stubs.calls).toEqual([])
  })
})

describe('POST /api/v1/sources — 네트워크 위치는 받지 않습니다', () => {
  it('네트워크 위치로 보이는 경로를 가립니다(Windows 에서만)', () => {
    for (const path of ['\\\\server.example\\share\\docs', '//server.example/share', '\\\\?\\X:\\example', '\\\\.\\pipe\\example', '\\/server.example/share']) {
      expect([path, isNetworkPath(path, 'win32')]).toEqual([path, true])
      expect([path, isNetworkPath(path, 'linux')]).toEqual([path, false])
    }
    for (const path of ['X:/example/library-docs', 'X:\\example\\library-docs', '\\example', '/example/docs']) {
      expect([path, isNetworkPath(path, 'win32')]).toEqual([path, false])
    }
  })

  it.runIf(process.platform === 'win32')('400 과 메시지를 내고 수집 포트를 부르지 않습니다', async () => {
    for (const path of ['\\\\server.example\\share\\docs', '//server.example/share', '\\\\?\\X:\\example\\library-docs']) {
      const response = await post('/api/v1/sources', { path })
      expectError(response, 400)
      expect((response.json() as { message: string }).message).toBe(`요청 본문의 값이 올바르지 않습니다: 네트워크 위치는 아직 받지 않습니다: ${path}`)
    }
    expect(w.stubs.calls).toEqual([])
    // 드라이브 글자로 시작하는 값은 그대로 통과합니다.
    expect((await post('/api/v1/sources', { path: 'X:/example/library-docs' })).statusCode).toBe(200)
    expect(callsOf('ingest.registerSource')).toHaveLength(1)
  })
})

describe('POST /api/v1/sources — 경로로 쓸 수 없는 글자는 400 입니다', () => {
  it('NUL 글자와(어느 운영체제든) Windows 에서 드라이브 글자 뒤가 아닌 자리의 콜론을 가립니다', () => {
    expect(badPathReason('X:\\example\\a\0b', 'win32')).toBe('경로에 쓸 수 없는 글자(NUL)가 있습니다')
    expect(badPathReason('/example/a\0b', 'linux')).toBe('경로에 쓸 수 없는 글자(NUL)가 있습니다')
    for (const path of ['X:\\example\\library-docs::$DATA', 'X:\\example\\memo.txt:hidden', 'X:/example/a:b', '\\example\\a:b']) {
      expect([path, badPathReason(path, 'win32')]).toEqual([path, "경로에 쓸 수 없는 글자(':')가 있습니다"])
    }
    for (const path of ['X:\\example\\library-docs', 'X:/example/library-docs', 'x:\\', '\\example\\docs']) {
      expect([path, badPathReason(path, 'win32')]).toEqual([path, null])
    }
    // 다른 운영체제에서는 콜론이 이름에 들 수 있습니다.
    expect(badPathReason('/example/a:b', 'linux')).toBeNull()
  })

  it('NUL 이 든 경로는 500 이 아니라 400 이고, 수집 포트를 부르지 않으며 값을 되적지 않습니다', async () => {
    const response = await post('/api/v1/sources', { path: `${process.platform === 'win32' ? 'X:\\example\\a' : '/example/a'}\0b` })
    expectError(response, 400)
    const message = (response.json() as { message: string }).message
    expect(message).toBe('요청 본문의 값이 올바르지 않습니다: 경로에 쓸 수 없는 글자(NUL)가 있습니다')
    expect(message).not.toContain('\0')
    expect(w.stubs.calls).toEqual([])
  })

  it.runIf(process.platform === 'win32')("대체 데이터 스트림 꼴(…::$DATA)은 '권한 없음'이 아니라 쓸 수 없는 글자로 400 입니다", async () => {
    const response = await post('/api/v1/sources', { path: 'X:\\example\\library-docs::$DATA' })
    expectError(response, 400)
    expect((response.json() as { message: string }).message).toBe("요청 본문의 값이 올바르지 않습니다: 경로에 쓸 수 없는 글자(':')가 있습니다")
    expect(w.stubs.calls).toEqual([])
  })
})

describe('장부를 고치지 않습니다', () => {
  it('조회 요청을 모두 부른 뒤에도 표의 줄 수가 그대로입니다', async () => {
    const tables = ['item', 'item_revision', 'batch', 'batch_entry', 'activity', 'source', 'derivation', 'job', 'setting'] as const
    const count = async (): Promise<number[]> => {
      const counts: number[] = []
      for (const table of tables) {
        const row = await w.t.store.db.selectFrom(table).select((eb) => eb.fn.countAll().as('n')).executeTakeFirst()
        counts.push(Number(row?.n ?? 0))
      }
      return counts
    }
    const before = await count()
    for (const [url] of compatRoutes()) await get(url)
    await get('/api/v1/status')
    expect(await count()).toEqual(before)
  })
})
