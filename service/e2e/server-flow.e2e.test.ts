/**
 * 끝에서 끝까지(서버): 수집 경로 만들기 → 미리보기 → 받기 → 읽기 → 색인 → 화면 호환 조회 → 본문 검색.
 *
 * 포트를 열지 않습니다(fastify.inject). 받기부터는 서버가 띄운 일꾼 스레드가 대기열을 비웁니다.
 * 응답은 화면 형식에서 만든 스키마(@ragdb/contract 의 검사기)에 대어 봅니다.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1, views } from '@ragdb/contract'
import { assembleServices, buildApp, type Services } from '@ragdb/server'
import { createTempHome, expectedFixture, expectedMode, fixturePath, loadExpected, type TempHome } from '@ragdb/testkit'
import { checkCompatRoutes } from '../packages/contract/check/route-check.ts'
import { formatIssues, validate } from '../packages/contract/check/validate.ts'
import { createFilledApp } from './contract-factory.ts'

let temp: TempHome
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-e2e-http-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  await temp.cleanup()
})

async function get<T>(url: string): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method: 'GET', url })
  expect([url, response.statusCode, String(response.headers['content-type']).includes('application/json')]).toEqual([url, 200, true])
  return response.json() as T
}

async function post<T>(url: string, body: unknown, status = 200): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

function expectSchema(definition: string, value: unknown, what: string): void {
  const result = validate(definition, value)
  expect([what, formatIssues(result.errors)]).toEqual([what, []])
}

/** 돌고 있는 묶음이 없어질 때까지 기다립니다. 기다리는 동안 홈 요청이 답하는지도 봅니다 */
async function waitForIdle(timeoutMs = 90_000): Promise<{ polls: number; stages: Set<string> }> {
  const started = Date.now()
  const stages = new Set<string>()
  let polls = 0
  for (;;) {
    const status = await get<v1.StatusResponse>('/api/v1/status')
    polls += 1
    for (const batch of status.batches) {
      stages.add(batch.stage)
      // 묶음 줄마다 움직이는 작업 수와 지금 걸음의 진행이 실립니다(화면의 진행 표시와 '멈춤' 판정의 재료).
      expect(Number.isInteger(batch.jobs.active) && batch.jobs.active >= 0).toBe(true)
      expect(batch.jobs.active).toBeLessThanOrEqual(batch.jobs.total)
      expect(batch.progress.done).toBeGreaterThanOrEqual(0)
      expect(batch.progress.done).toBeLessThanOrEqual(batch.progress.total)
    }
    expectSchema('HomeOverview', await get('/api/home'), '진행 중의 /api/home')
    if (status.batches.every((batch) => batch.stage === 'done')) return { polls, stages }
    if (Date.now() - started > timeoutMs) throw new Error(`묶음이 끝나지 않았습니다: ${JSON.stringify(status.batches)}`)
    await sleep(150)
  }
}

describe('서버를 통한 같은 흐름', () => {
  it('수집 경로 만들기 → 미리보기 → 받기 뒤에 화면 호환 조회와 본문 검색이 실제 수집 결과를 냅니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    // 디스크 정리가 이 PC의 실제 드라이브를 내지 않게 합니다(listDrives 덮어쓰기 — 드라이브 없음).
    app = await buildApp(services, { disk: { listDrives: async () => [] } })
    const expected = expectedMode('library-docs', 'walk')
    const files = expectedFixture('library-docs').files

    // 빈 작업 공간
    expect((await get<views.Summary>('/api/summary')).scene).toBe('empty')

    // 수집 경로 만들기
    const created = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: fixturePath('library-docs') })
    expect(created).toMatchObject({ created: true, kind: 'folder', storage: 'copied', scanMode: 'walk', scope: null })
    expect((await post<v1.CreateSourceResponse>('/api/v1/sources', { path: fixturePath('library-docs') })).sourceId).toBe(created.sourceId)
    await post('/api/v1/sources', { path: 'relative/path' }, 400)
    await post('/api/v1/sources', { path: fixturePath('library-docs', '없는-폴더') }, 404)
    // 네트워크 위치는 받지 않습니다(그 서버로 접속을 시도하기 전에 400). 수집 경로는 늘지 않습니다.
    if (process.platform === 'win32') {
      const refused = await post<v1.ErrorResponse>('/api/v1/sources', { path: '\\\\server.example\\share\\docs' }, 400)
      expect(refused.message).toBe('요청 본문의 값이 올바르지 않습니다: 네트워크 위치는 아직 받지 않습니다: \\\\server.example\\share\\docs')
      await post('/api/v1/sources', { path: '//server.example/share' }, 400)
    }
    expect((await get<views.SourceList>('/api/sources')).sources).toHaveLength(1)

    // 미리보기: 장부에 묶음을 만들지 않습니다
    const preview = await post<v1.PreviewSourceResponse>(`/api/v1/sources/${created.sourceId}/preview`, {})
    expect(preview.total.count).toBe(expected.counts.scanned)
    expect(preview.receive.count).toBe(expected.counts.received)
    expect(Object.fromEntries(preview.skipped.map((line) => [line.key, line.count]))).toEqual({ ...expected.excludedByReason, ...expected.notReceivedByReason })
    expect((await get<views.BatchList>('/api/batches')).batches).toEqual([])

    // 받기: 훑기는 요청 안에서 끝나고, 받기부터는 일꾼이 합니다
    const started = await post<v1.ReceiveSourceResponse>(`/api/v1/sources/${created.sourceId}/receive`, {})
    expect(started.batchNo).toBe(1)
    expect(started.stage).toBe('receiving')

    // 받는 중: 상태의 묶음 줄에 움직이는 작업 수와 진행이 있고, 같은 수집 경로를 또 받으려 하면 409 입니다(새 묶음이 생기지 않습니다).
    const during = await get<v1.StatusResponse>('/api/v1/status')
    expect(during.batches.map((batch) => batch.batchId)).toEqual([started.batchId])
    expect(during.batches[0]!.jobs.active).toBeGreaterThanOrEqual(1)
    expect(during.batches[0]!.progress.total).toBeGreaterThan(0)
    const busy = await post<v1.ErrorResponse>(`/api/v1/sources/${created.sourceId}/receive`, {}, 409)
    expect(busy.message).toBe('이 수집 경로는 지금 받는 중입니다(묶음 #1). 끝난 뒤에 다시 받을 수 있습니다.')
    expect((await get<views.BatchList>('/api/batches')).batches).toHaveLength(1)
    await waitForIdle()

    // 요약과 홈
    const summary = await get<views.Summary>('/api/summary')
    expectSchema('Summary', summary, '/api/summary')
    expect(summary.scene).toBe('first-ingest')
    expect(summary.counts).toMatchObject({ sources: 1, rawItems: expected.afterExpand.items })
    const home = await get<views.HomeOverview>('/api/home')
    expectSchema('HomeOverview', home, '/api/home')
    expect(home.funnel.raw).toBe(expected.afterExpand.items)

    // 묶음의 영수증: 화면 쪽 등식은 받음 + 받지 않음 = 훑음
    const batches = await get<views.BatchList>('/api/batches')
    expectSchema('BatchList', batches, '/api/batches')
    expect(batches.batches).toHaveLength(1)
    expect(batches.latestBatchId).toBe(started.batchId)
    const batch = await get<views.BatchDetail>(`/api/batches/${started.batchId}`)
    expectSchema('Batch', batch, '/api/batches/:id')
    expect(batch.status).toBe('done')
    expect(batch.receipt.scanned).toBe(expected.afterExpand.counts.scanned)
    expect(batch.receipt.received + batch.receipt.notReceived).toBe(batch.receipt.scanned)
    expect(batch.receipt.notReceived).toBe(expected.counts.excluded + expected.counts.notReceived)

    // 자료 목록과 자료 하나
    const list = await get<views.ItemListResponse>('/api/items?pageSize=200')
    expectSchema('ItemListResponse', list, '/api/items')
    expect(list.total).toBe(expected.afterExpand.items)
    const receivedPaths = [...expected.entries.filter((entry) => entry.outcome === 'received').map((entry) => entry.path), ...expected.afterExpand.members]
    expect(list.rows.map((row) => row.path).sort()).toEqual([...receivedPaths].sort())
    for (const row of list.rows) {
      const detail = await get<views.ItemDetail>(`/api/items/${row.id}`)
      expectSchema('ItemDetail', detail, `/api/items/${row.path}`)
      const file = files.find((one) => one.path === row.path)
      // 글을 읽어 낸 자료는 정리본에 기대 낱말이 들어 있습니다(비밀 의심 자료는 본문을 내지 않습니다)
      if (file?.indexed === true) for (const word of file.contains) expect([row.path, word, JSON.stringify(detail.curated).includes(word)]).toEqual([row.path, word, true])
    }

    // GET /api/items?q= 는 제목·파일 이름·경로 일치입니다(본문 검색이 아님)
    const byName = await get<views.ItemListResponse>(`/api/items?q=${encodeURIComponent('연체료')}&pageSize=200`)
    expect(byName.rows.map((row) => row.path).sort()).toEqual(receivedPaths.filter((path) => path.includes('연체료')).sort())
    expect((await get<views.ItemListResponse>(`/api/items?q=${encodeURIComponent('무인반납기')}`)).total).toBe(0)

    // 본문 검색
    for (const search of loadExpected().search.filter((one) => one.fixture === 'library-docs')) {
      const found = await get<v1.SearchResponse>(`/api/v1/search?q=${encodeURIComponent(search.q)}&limit=100`)
      const paths = found.rows.map((row) => row.path)
      for (const path of search.mustHit) expect([search.q, path, paths.includes(path)]).toEqual([search.q, path, true])
      for (const path of search.mustNotHit) expect([search.q, path, paths.includes(path)]).toEqual([search.q, path, false])
      for (const row of found.rows) for (const snippet of row.snippets) expect(snippet.line).toBeGreaterThanOrEqual(1)
    }

    // 같은 것을 다시 받으면 모두 이미 있음
    const again = await post<v1.ReceiveSourceResponse>(`/api/v1/sources/${created.sourceId}/receive`, {})
    expect(again.batchNo).toBe(2)
    await waitForIdle()
    const second = await get<views.BatchDetail>(`/api/batches/${again.batchId}`)
    expect(second.status).toBe('done')
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(expected.afterExpand.items)

    // 활동 기록과 수집 경로
    expectSchema('ActivityList', await get('/api/activity'), '/api/activity')
    const sources = await get<views.SourceList>('/api/sources')
    expectSchema('SourceList', sources, '/api/sources')
    expectSchema('SourceDetail', await get(`/api/sources/${created.sourceId}`), '/api/sources/:id')
    expectSchema('DuplicatesResponse', await get('/api/duplicates'), '/api/duplicates')

    // 상태: 읽기 처리기 목록, 빈 구현 없음
    const status = await get<v1.StatusResponse>('/api/v1/status')
    expect(status.blockedParts).toEqual([])
    expect(status.extractors.length).toBeGreaterThan(0)
  })

  it('자료를 넣은 앱에서 호환 요청 전부가 화면 형식의 스키마에 맞습니다(contract:test 와 같은 검사)', async () => {
    const filled = await createFilledApp(temp.env)
    try {
      const report = await checkCompatRoutes(filled.app, { strict: true })
      const failures = report.checks.filter((check) => check.outcome === 'fail').map((check) => `${check.url}: ${check.reason}`)
      expect(failures).toEqual([])
      const passed = report.checks.filter((check) => check.outcome === 'pass').map((check) => check.url ?? '')
      // '있는 ID' 응답이 실제로 검사됐는지: 자료 하나, 수집 경로 하나, 묶음 하나
      expect(passed.some((url) => /^\/api\/items\/itm_[0-9a-z]{26}$/.test(url))).toBe(true)
      expect(passed.some((url) => /^\/api\/sources\/src_[0-9a-z]{26}$/.test(url))).toBe(true)
      expect(passed.some((url) => /^\/api\/batches\/bat_[0-9a-z]{26}$/.test(url))).toBe(true)

      // 자료 전부의 상세 응답도 대어 봅니다
      const list = (await filled.app.inject({ method: 'GET', url: '/api/items?pageSize=200' })).json() as views.ItemListResponse
      expect(list.total).toBe(expectedMode('library-docs', 'walk').afterExpand.items + expectedMode('library-loans', 'walk').afterExpand.items)
      for (const row of list.rows) {
        const response = await filled.app.inject({ method: 'GET', url: `/api/items/${row.id}` })
        expect([row.path, response.statusCode]).toEqual([row.path, 200])
        expectSchema('ItemDetail', response.json(), `/api/items/${row.path}`)
      }
    } finally {
      await filled.close()
    }
  })
})
