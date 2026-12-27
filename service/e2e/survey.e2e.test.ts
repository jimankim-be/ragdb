/**
 * 끝에서 끝까지(서버): 찾은 곳 → 살펴보기 → 무더기 → 확실한 것만 받기 → 영수증 → 카테고리 → 본문 검색 → 둔 것.
 *
 * 포트를 열지 않습니다(fastify.inject). 자료는 임시 폴더에 만든 가상의 '이 PC'이고 시험용 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 봅니다.
 * 이 PC의 실제 다운로드·바탕 화면·문서는 읽지 않습니다.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1, views } from '@ragdb/contract'
import { assembleServices, buildApp, type Services } from '@ragdb/server'
import { createSurveySandbox, createTempDir, createTempHome, SURVEY_EXPECTED, type SurveySandbox, type TempDir, type TempHome } from '@ragdb/testkit'

const SANDBOX_ENV = 'RAGDB_SURVEY_SANDBOX'

let temp: TempHome
let pc: TempDir
let box: SurveySandbox
let services: Services | null = null
let app: FastifyInstance | null = null
let savedEnv: string | undefined

beforeEach(async () => {
  temp = await createTempHome('ragdb-e2e-survey-')
  pc = createTempDir('ragdb-e2e-survey-pc-')
  box = createSurveySandbox(pc.path, { nowMs: Date.now() })
  savedEnv = process.env[SANDBOX_ENV]
  process.env[SANDBOX_ENV] = pc.path
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  if (savedEnv === undefined) delete process.env[SANDBOX_ENV]
  else process.env[SANDBOX_ENV] = savedEnv
  pc.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method, url, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

async function waitForIdle(): Promise<void> {
  for (let at = 0; at < 1200; at += 1) {
    const status = await call<v1.StatusResponse>('GET', '/api/v1/status')
    if (status.batches.every((batch) => batch.stage === 'done')) return
    await sleep(150)
  }
  throw new Error('묶음이 끝나지 않았습니다')
}

describe('살펴보고 가려 받기', () => {
  it('섞인 다운로드 폴더에서 확실한 것만 받고, 나머지는 둔 것으로 남습니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)

    // 찾은 곳
    const found = await call<v1.PlacesResponse>('GET', '/api/v1/places')
    const downloads = found.places.find((place) => place.key === 'downloads') as v1.PlaceRow
    expect([downloads.label, downloads.path, downloads.top]).toEqual(['다운로드', box.downloads, { folders: 4, files: 25 }])

    // 살펴보기(바로 답하고 뒤에서 돕니다)
    const started = await call<v1.SurveyState>('POST', '/api/v1/surveys', { path: downloads.path })
    let state = started
    for (let at = 0; at < 600 && state.status === 'running'; at += 1) {
      await sleep(50)
      state = await call<v1.SurveyState>('GET', `/api/v1/surveys/${started.surveyId}`)
    }
    expect(state.status).toBe('done')
    const result = state.result as v1.SurveyResult
    expect([result.verdict, result.total.count, result.picked.count, result.picked.repos]).toEqual(['mixed', SURVEY_EXPECTED.total, SURVEY_EXPECTED.picked, SURVEY_EXPECTED.repos])
    expect(Object.fromEntries(result.bundles.map((bundle) => [bundle.key, bundle.count]))).toEqual(SURVEY_EXPECTED.bundles)
    // 살펴보기만으로는 아무것도 들어오지 않습니다.
    expect((await call<views.Summary>('GET', '/api/summary')).scene).toBe('empty')
    expect((await call<views.BatchList>('GET', '/api/batches')).batches).toEqual([])

    // 용량 어림 → 받기(기본 선택 그대로)
    const estimate = await call<v1.EstimateResponse>('GET', `/api/v1/surveys/${state.surveyId}/estimate`)
    expect([estimate.count, estimate.repos, estimate.enough]).toEqual([SURVEY_EXPECTED.picked, SURVEY_EXPECTED.repos, true])
    const received = await call<v1.ReceiveSurveyResponse>('POST', `/api/v1/surveys/${state.surveyId}/receive`, {})
    const files = received.batches.find((batch) => batch.kind === 'files') as v1.StartedBatch
    expect(files.count).toBe(SURVEY_EXPECTED.pickedFiles)
    expect(received.batches.length + received.skipped.length).toBe(3)
    await waitForIdle()

    // 영수증
    const receipt = (await call<views.BatchDetail>('GET', `/api/batches/${files.batchId}`)).receipt
    expect([receipt.scanned, receipt.received, receipt.readFailed]).toEqual([SURVEY_EXPECTED.pickedFiles, SURVEY_EXPECTED.pickedFiles, 0])

    // 카테고리와 본문 검색
    const overview = await call<v1.ClassifyOverview>('GET', '/api/v1/categories')
    expect(overview.totals.items).toBeGreaterThanOrEqual(SURVEY_EXPECTED.pickedFiles)
    expect(overview.totals.pending).toBe(0)
    const search = await call<v1.SearchResponse>('GET', `/api/v1/search?q=${encodeURIComponent('연체료')}&limit=50`)
    expect(JSON.stringify(search)).toContain('대출 규정 개정안.docx')
    // 두기로 한 것(개인 서류 꼴 이름의 파일)은 들어오지 않았습니다.
    const personal = await call<v1.SearchResponse>('GET', `/api/v1/search?q=${encodeURIComponent('명세서')}&limit=50`)
    expect(JSON.stringify(personal)).not.toContain('급여명세서')

    // 둔 것
    const handed = received.batches.length === 3 ? 9 : 7
    const list = await call<v1.SurveyListResponse>('GET', '/api/v1/surveys')
    expect(list.surveys.map((row) => [row.surveyId, row.label, row.handed, row.left.count])).toEqual([[state.surveyId, '다운로드', handed, SURVEY_EXPECTED.total - handed]])
  }, 240_000)
})
