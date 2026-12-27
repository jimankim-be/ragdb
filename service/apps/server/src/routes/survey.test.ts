/**
 * 넣을 곳 찾기 · 살펴보기 · 가려 받기 — 실제 장부와 실제 일꾼으로 돌려 봅니다(포트는 열지 않음, fastify.inject).
 * 자료는 임시 폴더에 만든 가상의 '이 PC'(testkit 의 createSurveySandbox)이고, 시험용 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 보게 합니다.
 * 이 PC의 실제 다운로드·바탕 화면·문서는 읽지 않습니다.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1, type views } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { createSurveySandbox, createTempDir, createTempHome, SURVEY_EXPECTED, type SurveySandbox, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { loadOrCreateAccessKey } from '../lock.ts'
import { assembleServices, type Services } from '../main.ts'
import { createSurveyService, MAX_REPOS_PER_RECEIVE, SANDBOX_ENV } from '../survey/service.ts'
import { badPathReason, isNetworkPath } from './v1/index.ts'

let temp: TempHome
let pc: TempDir
let box: SurveySandbox
let services: Services
let app: FastifyInstance
let savedEnv: string | undefined

const json = { 'content-type': 'application/json' }

async function scopeNow(): Promise<Scope> {
  const resolved = await services.auth.resolve({})
  if (resolved.status !== 'ok') throw new Error('작업 공간을 찾지 못했습니다')
  return resolved.value
}

beforeAll(async () => {
  temp = await createTempHome('ragdb-survey-')
  pc = createTempDir('ragdb-survey-pc-')
  box = createSurveySandbox(pc.path, { nowMs: Date.now() })
  savedEnv = process.env[SANDBOX_ENV]
  process.env[SANDBOX_ENV] = pc.path
  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
}, 120_000)

afterAll(async () => {
  await app?.close()
  await services?.close()
  if (savedEnv === undefined) delete process.env[SANDBOX_ENV]
  else process.env[SANDBOX_ENV] = savedEnv
  pc.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await app.inject({ method, url, ...(method === 'GET' ? {} : { headers: json, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 400)]).toEqual([url, status, response.body.slice(0, 400)])
  return response.json() as T
}
const get = <T>(url: string, status = 200): Promise<T> => call<T>('GET', url, undefined, status)
const post = <T>(url: string, body: unknown = {}, status = 200): Promise<T> => call<T>('POST', url, body, status)

async function surveyOf(path: string): Promise<v1.SurveyState> {
  const started = await post<v1.SurveyState>('/api/v1/surveys', { path })
  for (let at = 0; at < 600; at += 1) {
    const state = await get<v1.SurveyState>(`/api/v1/surveys/${started.surveyId}`)
    if (state.status !== 'running') return state
    await sleep(50)
  }
  throw new Error('살펴보기가 끝나지 않았습니다')
}

async function waitForIdle(): Promise<void> {
  for (let at = 0; at < 1200; at += 1) {
    const status = await get<v1.StatusResponse>('/api/v1/status')
    if (status.batches.every((batch) => batch.stage === 'done')) return
    await sleep(150)
  }
  throw new Error('묶음이 끝나지 않았습니다')
}

function snapshot(dir: string, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const key = rel === '' ? dirent.name : `${rel}/${dirent.name}`
    if (dirent.isSymbolicLink()) out[key] = 'link'
    else if (dirent.isDirectory()) Object.assign(out, snapshot(join(dir, dirent.name), key))
    else {
      const info = statSync(join(dir, dirent.name))
      out[key] = `${info.size}:${Math.trunc(info.mtimeMs)}`
    }
  }
  return out
}

function filesUnder(dir: string): number {
  if (!existsSync(dir)) return 0
  let count = 0
  for (const dirent of readdirSync(dir, { withFileTypes: true })) count += dirent.isDirectory() ? filesUnder(join(dir, dirent.name)) : 1
  return count
}

describe('이 PC에서 찾은 곳과 폴더 탐색', () => {
  it('찾은 곳은 이름과 맨 위 층의 개수만 냅니다', async () => {
    const found = await get<v1.PlacesResponse>('/api/v1/places')
    expect(v1.PlacesResponse.safeParse(found).success).toBe(true)
    expect(found.note).toBe('폴더의 이름과 개수만 봤고 아무것도 받지 않았습니다.')
    expect(found.places.map((place) => [place.key, place.label, place.cloud, place.top, place.sourceId, place.lastSurvey])).toEqual([
      ['downloads', '다운로드', null, { folders: 4, files: 25 }, null, null],
      ['desktop', '바탕 화면', null, { folders: 0, files: 2 }, null, null],
      ['desktop-onedrive', '바탕 화면', 'onedrive', { folders: 1, files: 4 }, null, null],
    ])
    // 파일 이름은 한 글자도 싣지 않습니다.
    for (const name of ['이용 안내', '급여명세서', 'viewer-setup', '.env']) expect(JSON.stringify(found)).not.toContain(name)
  })

  it('폴더 탐색은 폴더 이름만 내주고 파일 내용·이름을 내주지 않습니다', async () => {
    const roots = await post<v1.DirsResponse>('/api/v1/fs/dirs', {})
    expect([roots.path, roots.canSurvey, roots.dirs.map((dir) => dir.path)]).toEqual([null, false, [pc.path]])
    expect(roots.quick.map((quick) => quick.label)).toEqual(['다운로드', '바탕 화면', '바탕 화면(OneDrive)'])
    const listed = await post<v1.DirsResponse>('/api/v1/fs/dirs', { path: box.downloads })
    expect(listed.dirs.map((dir) => [dir.name, dir.marks])).toEqual([
      ['kiosk-poc', ['repo']],
      ['library-loans-old', ['repo']],
      ['node_modules', []],
      ['대출 통계', []],
    ])
    expect([listed.path, listed.parent, listed.canSurvey, listed.truncated]).toEqual([box.downloads, pc.path, true, false])
    const text = JSON.stringify(listed)
    for (const name of ['이용 안내', '급여명세서', 'viewer-setup', '.env', 'EXAMPLE', '연체료']) expect(text).not.toContain(name)
    // 파일을 가리키면 400 — 파일 내용을 읽는 길이 아닙니다.
    const file = await post<v1.ErrorResponse>('/api/v1/fs/dirs', { path: join(box.downloads, '이용 안내.pdf') }, 400)
    expect(file.message).toContain('폴더만')
    // GET 으로는 부를 수 없습니다(경로를 주소에 싣지 않습니다).
    expect((await app.inject({ url: `/api/v1/fs/dirs?path=${encodeURIComponent(box.downloads)}` })).statusCode).toBe(404)
  })

  it('`..` · 상대 경로 · 네트워크 경로 · 링크 · 데이터 폴더 · 울타리 밖을 거절합니다(탐색과 살펴보기 모두)', async () => {
    const refused: Array<[string, string]> = [
      [`${box.downloads}\\..\\Desktop`, "'..'"],
      [`${box.downloads}/../Desktop`, "'..'"],
      ['Downloads', '절대 경로'],
      ['\\\\files.example\\share\\docs', '네트워크 위치'],
      ['//files.example/share/docs', '네트워크 위치'],
      [temp.root, '데이터 폴더'],
      [join(temp.root, 'blobs'), '데이터 폴더'],
      [dirname(pc.path), '울타리'],
    ]
    if (box.junction !== null) refused.push([box.junction, '링크'], [join(box.junction, '대출 통계'), '링크'])
    for (const [path, word] of refused) {
      for (const url of ['/api/v1/fs/dirs', '/api/v1/surveys']) {
        const response = await post<v1.ErrorResponse>(url, { path }, 400)
        expect([path, response.message.includes(word), response.message]).toEqual([path, true, response.message])
      }
    }
    await post('/api/v1/fs/dirs', { path: join(box.downloads, '없는 폴더') }, 404)
    await post('/api/v1/surveys', { path: join(box.downloads, '이용 안내.pdf') }, 400)
    await post('/api/v1/surveys', {}, 400)
    await post('/api/v1/surveys', { path: box.downloads, extra: 1 }, 400)
    // 정션은 목록에 '링크'로 보이지만 들어갈 수 없습니다.
    if (box.junction !== null) {
      const listed = await post<v1.DirsResponse>('/api/v1/fs/dirs', { path: join(pc.path, '자료') })
      expect(listed.dirs.find((dir) => dir.name === '옛 자료 바로가기')).toMatchObject({ marks: ['link'], enterable: false })
    }
    expect((await get<v1.SurveyListResponse>('/api/v1/surveys')).surveys).toEqual([])
  })

  it('울타리가 없어도 데이터 폴더는 보여 주지 않고, 드라이브 전체는 살펴보지 않습니다', async () => {
    // 울타리 없는 서비스를 따로 만들어 임시 폴더만 가리켜 봅니다(이 PC의 폴더를 훑는 호출은 하지 않습니다).
    const open = createSurveyService({ services, guard: { receiving: new Set(), movingBatchNoOf: async () => null }, env: {}, homeDir: null, isNetworkPath, badPathReason })
    const scope = await scopeNow()
    await expect(open.dirs(scope, temp.root)).rejects.toThrow('데이터 폴더')
    await expect(open.dirs(scope, join(temp.root, 'blobs'))).rejects.toThrow('데이터 폴더')
    await expect(open.start(scope, temp.root)).rejects.toThrow('데이터 폴더')
    const parent = await open.dirs(scope, join(temp.root, '..').replace(/[\\/]+$/, ''))
    expect(parent.dirs.some((dir) => dir.path === temp.root)).toBe(false)
    if (process.platform === 'win32') await expect(open.start(scope, `${pc.path.slice(0, 2)}\\`)).rejects.toThrow('드라이브 전체는 살펴보지 않습니다')
  })
})

describe('안전 장치 뒤에 있습니다', () => {
  it('다른 출처의 요청은 403 이고 살펴보기가 시작되지 않습니다', async () => {
    for (const [method, url, payload] of [
      ['POST', '/api/v1/surveys', { path: box.downloads }],
      ['POST', '/api/v1/fs/dirs', { path: box.downloads }],
      ['GET', '/api/v1/places', undefined],
    ] as const) {
      const response = await app.inject({ method, url, headers: { ...(payload === undefined ? {} : json), origin: 'https://evil.example' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) })
      expect([url, response.statusCode]).toEqual([url, 403])
      expect(response.body).not.toContain('kiosk-poc')
    }
    const badHost = await app.inject({ method: 'POST', url: '/api/v1/fs/dirs', headers: { ...json, host: 'evil.example' }, payload: '{}' })
    expect(badHost.statusCode).toBe(403)
    // JSON 이 아닌 본문(다른 출처의 단순 요청 꼴)도 받지 않습니다.
    const form = await app.inject({ method: 'POST', url: '/api/v1/surveys', headers: { 'content-type': 'text/plain' }, payload: JSON.stringify({ path: box.downloads }) })
    expect([400, 415]).toContain(form.statusCode)
    expect((await get<v1.SurveyListResponse>('/api/v1/surveys')).surveys).toEqual([])
  })

  it('잠금이 켜져 있으면 열쇠 없이는 401 입니다', async () => {
    const { key } = loadOrCreateAccessKey(temp.home)
    const locked = await buildApp(services, { lock: { key } })
    try {
      const calls: Array<['GET' | 'POST' | 'PUT', string]> = [
        ['GET', '/api/v1/places'],
        ['POST', '/api/v1/fs/dirs'],
        ['POST', '/api/v1/surveys'],
        ['GET', '/api/v1/surveys'],
        ['GET', '/api/v1/surveys/svy_x'],
        ['POST', '/api/v1/surveys/svy_x/cancel'],
        ['GET', '/api/v1/surveys/svy_x/bundles/docs-recent/entries'],
        ['PUT', '/api/v1/surveys/svy_x/selection'],
        ['GET', '/api/v1/surveys/svy_x/estimate'],
        ['POST', '/api/v1/surveys/svy_x/receive'],
      ]
      for (const [method, url] of calls) {
        const response = await locked.inject({ method, url, ...(method === 'GET' ? {} : { headers: json, payload: JSON.stringify({ path: box.downloads }) }) })
        expect([method, url, response.statusCode]).toEqual([method, url, 401])
        expect(response.body).not.toContain('kiosk-poc')
      }
      const opened = await locked.inject({ method: 'POST', url: '/api/v1/fs/dirs', headers: { ...json, authorization: `Bearer ${key}` }, payload: JSON.stringify({ path: box.downloads }) })
      expect(opened.statusCode).toBe(200)
    } finally {
      await locked.close()
    }
  })
})

describe('살펴보기 → 무더기 → 가려 받기', () => {
  let surveyId = ''
  let before: Record<string, string> = {}

  it('살펴보기는 읽기만 합니다: 원본의 크기·고친 시각이 그대로이고 보관소에 복사본이 없습니다', async () => {
    before = snapshot(box.downloads)
    const blobsBefore = filesUnder(services.home.blobsDir)
    const state = await surveyOf(box.downloads)
    surveyId = state.surveyId
    expect(v1.SurveyState.safeParse(state).success).toBe(true)
    expect([state.status, state.error, state.place.label, state.place.kind, state.place.path]).toEqual(['done', null, '다운로드', 'downloads', box.downloads])
    expect(snapshot(box.downloads)).toEqual(before)
    expect(filesUnder(services.home.blobsDir)).toBe(blobsBefore)
    expect(blobsBefore).toBe(0)
    // 장부에도 자료·묶음·수집 경로가 생기지 않았습니다.
    expect((await get<views.BatchList>('/api/batches')).batches).toEqual([])
    expect((await get<views.SourceList>('/api/sources')).sources).toEqual([])
    expect((await get<views.Summary>('/api/summary')).scene).toBe('empty')
  })

  it('무더기 한 장: 31줄 = 받을 만한 것 9 + 두는 것 22, 섞인 폴더로 판정', async () => {
    const state = await get<v1.SurveyState>(`/api/v1/surveys/${surveyId}`)
    const result = state.result as v1.SurveyResult
    expect(result.total.count).toBe(SURVEY_EXPECTED.total)
    expect(result.verdict).toBe('mixed')
    expect(result.verdictReason).toMatch(/^종류가 9가지이고 설치 파일과 그림·영상이 \d+%이고 .*입니다\.$/)
    expect(Object.fromEntries(result.bundles.map((bundle) => [bundle.key, bundle.count]))).toEqual(SURVEY_EXPECTED.bundles)
    // 정한 순서대로, 받을 만한 것이 먼저
    expect(result.bundles.map((bundle) => bundle.key)).toEqual(v1.BUNDLE_KEYS.filter((key) => key in SURVEY_EXPECTED.bundles))
    expect(result.bundles.filter((bundle) => bundle.picked).map((bundle) => bundle.key)).toEqual(['docs-recent', 'repos', 'mail-export'])
    expect(result.bundles.filter((bundle) => !bundle.selectable).map((bundle) => bundle.key)).toEqual(['system', 'chunks'])
    expect(result.picked).toMatchObject({ count: SURVEY_EXPECTED.picked, repos: 2 })
    expect(result.left.count).toBe(SURVEY_EXPECTED.total)
    expect(result.batches).toEqual([])
    const personal = result.bundles.find((bundle) => bundle.key === 'personal') as v1.BundleLine
    expect([personal.nameOnly, personal.picked, personal.side]).toEqual([true, false, 'leave'])
    expect(result.bundles.find((bundle) => bundle.key === 'docs-recent')?.note).toBe('docx 2 · xlsx 2 · md 1 · pdf 1')
    expect(result.bundles.find((bundle) => bundle.key === 'docs-old')?.note).toBe('2023년 3월 ~ 2025년 6월')

    // 찾은 곳에 지난 살펴보기가 실립니다.
    const found = await get<v1.PlacesResponse>('/api/v1/places')
    expect(found.places[0]?.lastSurvey).toMatchObject({ surveyId, left: SURVEY_EXPECTED.total })
  })

  it('무더기 안의 줄과 까닭, 쪽 나눔', async () => {
    const personal = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/personal/entries`)
    expect(personal.rows.map((row) => [row.name, row.why, row.picked, row.handed])).toEqual([
      ['급여명세서_11월_EXAMPLE.pdf', "이름에 '급여명세서'", false, false],
      ['주민등록등본_EXAMPLE.pdf', "이름에 '주민등록'", false, false],
    ])
    const dups = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/duplicates/entries`)
    expect(dups.rows.map((row) => row.why).sort()).toEqual(["'대출 규정 개정안.docx'의 복사본(내용이 같음)", "'이용 안내.pdf'의 복사본(내용이 같음)"])
    const paged = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/media/entries?page=2&pageSize=2`)
    expect([paged.total, paged.page, paged.rows.length]).toEqual([5, 2, 2])
    const repos = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/repos/entries`)
    expect(repos.rows.map((row) => [row.name, row.kind, row.typeLabel, row.sizeBytes, row.picked])).toEqual([
      ['kiosk-poc', 'repo', '저장소', null, true],
      ['library-loans-old', 'repo', '저장소', null, true],
    ])
    await get(`/api/v1/surveys/${surveyId}/bundles/nope/entries`, 400)
    await get(`/api/v1/surveys/${surveyId}/bundles/media/entries?pageSize=9999`, 400)
    await get('/api/v1/surveys/svy_none', 404)
  })

  it('선택을 저장하고 되돌립니다. 받지 않는 무더기는 고를 수 없습니다', async () => {
    const url = `/api/v1/surveys/${surveyId}/selection`
    const more = await call<v1.SurveyState>('PUT', url, { bundles: { 'docs-old': true } })
    expect(more.result?.picked.count).toBe(SURVEY_EXPECTED.picked + 3)
    const oldDocs = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/docs-old/entries`)
    const one = oldDocs.rows[0] as v1.SurveyEntry
    const less = await call<v1.SurveyState>('PUT', url, { entries: [{ seq: one.seq, picked: false }] })
    expect(less.result?.picked.count).toBe(SURVEY_EXPECTED.picked + 2)
    expect(less.result?.bundles.find((bundle) => bundle.key === 'docs-old')).toMatchObject({ picked: true, pickedCount: 2 })
    expect((await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/docs-old/entries`)).rows[0]).toMatchObject({ picked: false, overridden: true })
    // 두는 무더기에서 한 개만 고르기
    const media = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/media/entries`)
    const picture = media.rows[0] as v1.SurveyEntry
    expect((await call<v1.SurveyState>('PUT', url, { entries: [{ seq: picture.seq, picked: true }] })).result?.picked.count).toBe(SURVEY_EXPECTED.picked + 3)
    // 되돌리기
    const back = await call<v1.SurveyState>('PUT', url, { bundles: { 'docs-old': false }, entries: [{ seq: one.seq, picked: null }, { seq: picture.seq, picked: null }] })
    expect(back.result?.picked).toMatchObject({ count: SURVEY_EXPECTED.picked, repos: 2 })
    // 임시·잠금·비밀 값 파일과 내려가지 않은 폴더는 고를 수 없습니다.
    const refused = await call<v1.ErrorResponse>('PUT', url, { bundles: { system: true } }, 400)
    expect(refused.message).toContain('고를 수 없습니다')
    await call('PUT', url, { bundles: { chunks: true } }, 400)
    const system = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/system/entries`)
    await call('PUT', url, { entries: system.rows.map((row) => ({ seq: row.seq, picked: true })) })
    expect((await get<v1.SurveyState>(`/api/v1/surveys/${surveyId}`)).result?.picked.count).toBe(SURVEY_EXPECTED.picked)
    await call('PUT', url, { bundles: { nope: true } }, 400)
  })

  it('용량 어림: 고른 것의 수·크기와 데이터 폴더의 남은 공간', async () => {
    const estimate = await get<v1.EstimateResponse>(`/api/v1/surveys/${surveyId}/estimate`)
    expect(v1.EstimateResponse.safeParse(estimate).success).toBe(true)
    expect(estimate).toMatchObject({ storage: 'default', count: 9, repos: 2, dataDir: temp.root, enough: true, reposUnknown: false })
    expect(estimate.bytes).toBeGreaterThan(0)
    expect(estimate.copyBytes).toBe(estimate.bytes)
    expect(estimate.freeBytes === null || estimate.freeBytes > 0).toBe(true)
    const reference = await get<v1.EstimateResponse>(`/api/v1/surveys/${surveyId}/estimate?storage=reference`)
    expect([reference.copyBytes, reference.bytes, reference.enough]).toEqual([0, estimate.bytes, true])
    expect((await get<v1.EstimateResponse>(`/api/v1/surveys/${surveyId}/estimate?storage=copy`)).reposUnknown).toBe(true)
    await get(`/api/v1/surveys/${surveyId}/estimate?storage=nope`, 400)

    // 남은 공간이 모자라면 복사 방식의 받기는 409, 위치만 기억은 어림이 0 이라 통과합니다(받지는 않고 어림만 봅니다).
    const tight = createSurveyService({ services, guard: { receiving: new Set(), movingBatchNoOf: async () => null }, env: { [SANDBOX_ENV]: pc.path }, homeDir: null, isNetworkPath, badPathReason, freeBytes: async () => 1000 })
    const scope = await scopeNow()
    expect(await tight.estimate(scope, surveyId, 'default')).toMatchObject({ freeBytes: 1000, enough: false })
    expect(await tight.estimate(scope, surveyId, 'reference')).toMatchObject({ freeBytes: 1000, enough: true })
    await expect(tight.receive(scope, surveyId, {})).rejects.toThrow('남은 공간이 모자랍니다')
    expect((await get<views.BatchList>('/api/batches')).batches).toEqual([])
  })

  it('확실한 것만 받기: 파일 7개는 한 묶음으로, 저장소 둘은 저장소로. 영수증과 카테고리까지', async () => {
    const received = await post<v1.ReceiveSurveyResponse>(`/api/v1/surveys/${surveyId}/receive`, {})
    expect(v1.ReceiveSurveyResponse.safeParse(received).success).toBe(true)
    const files = received.batches.find((batch) => batch.kind === 'files') as v1.StartedBatch
    expect(files).toMatchObject({ kind: 'files', count: SURVEY_EXPECTED.pickedFiles, label: 'Downloads/ 에서 고른 7개' })
    if (box.realGit) {
      expect(received.skipped).toEqual([])
      expect(received.batches.filter((batch) => batch.kind === 'repo').map((batch) => batch.label).sort()).toEqual(['kiosk-poc 저장소', 'library-loans-old 저장소'].sort())
    } else {
      expect(received.batches).toHaveLength(1)
      expect(received.skipped).toHaveLength(2)
    }
    await waitForIdle()

    // 영수증: 고른 7개만 훑고 7개를 받았습니다. 두는 것(설치 파일·개인 서류·복사본…)은 묶음에 없습니다.
    const receipt = (await get<views.BatchDetail>(`/api/batches/${files.batchId}`)).receipt
    expect([receipt.scanned, receipt.received, receipt.notReceived, receipt.readFailed]).toEqual([7, 7, 0, 0])
    const items = await get<{ items: Array<{ title?: string; name?: string; path?: string }> }>('/api/items?pageSize=200')
    const text = JSON.stringify(items)
    for (const name of ['대출 규정 개정안.docx', '회의록 12월.md', '도서 구입 문의.eml']) expect(text).toContain(name)
    for (const name of ['급여명세서', '주민등록등본', 'viewer-setup', '복사본', '이용 안내 (1)', '옛 규정', 'crdownload', 'left-pad']) expect(text).not.toContain(name)

    // 카테고리(분류)까지 갔습니다. 분류는 묶음이 닫힌 뒤에 돌아 조금 늦게 끝납니다(classify/step.ts).
    let overview = await get<v1.ClassifyOverview>('/api/v1/categories')
    for (let at = 0; at < 200 && overview.totals.pending > 0; at += 1) {
      await sleep(150)
      overview = await get<v1.ClassifyOverview>('/api/v1/categories')
    }
    expect(overview.totals.items).toBeGreaterThanOrEqual(7)
    expect(overview.totals.pending).toBe(0)

    // 살펴보기에는 넘긴 것과 둔 것이 남습니다.
    const state = await get<v1.SurveyState>(`/api/v1/surveys/${surveyId}`)
    const handed = box.realGit ? 9 : 7
    expect(state.result?.left.count).toBe(SURVEY_EXPECTED.total - handed)
    expect(state.result?.picked.count).toBe(box.realGit ? 0 : 2)
    expect(state.result?.batches.map((batch) => batch.kind).sort()).toEqual(box.realGit ? ['files', 'repo', 'repo'] : ['files'])
    expect(state.result?.bundles.find((bundle) => bundle.key === 'docs-recent')).toMatchObject({ handed: 6, pickedCount: 0 })
    const docs = await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/docs-recent/entries`)
    expect(docs.rows.every((row) => row.handed && row.batchId === files.batchId)).toBe(true)
    expect((await get<v1.EntriesResponse>(`/api/v1/surveys/${surveyId}/bundles/docs-recent/entries?state=left`)).total).toBe(0)

    // 둔 것 목록, 묶음으로 찾기
    const list = await get<v1.SurveyListResponse>('/api/v1/surveys')
    expect(list.surveys).toHaveLength(1)
    expect(list.surveys[0]).toMatchObject({ surveyId, label: '다운로드', total: 31, handed, left: { count: 31 - handed }, verdict: 'mixed' })
    expect((await get<v1.SurveyListResponse>(`/api/v1/surveys?batchId=${files.batchId}`)).surveys.map((row) => row.surveyId)).toEqual([surveyId])
    expect((await get<v1.SurveyListResponse>('/api/v1/surveys?batchId=bat_none')).surveys).toEqual([])

    // 원본은 받은 뒤에도 그대로입니다(저장소를 받을 때 git 이 .git 안에 쓰는 것은 빼고 봅니다).
    const after = snapshot(box.downloads)
    const outside = (shot: Record<string, string>) => Object.fromEntries(Object.entries(shot).filter(([key]) => !key.includes('/.git/')))
    expect(outside(after)).toEqual(outside(before))

    // 고른 것이 없으면 400(저장소를 못 받은 경우는 다시 받을 것이 남아 있습니다)
    if (box.realGit) {
      const none = await post<v1.ErrorResponse>(`/api/v1/surveys/${surveyId}/receive`, {}, 400)
      expect(none.message).toContain('받을 것을 고르지 않았습니다')
    }
  }, 240_000)

  it('둔 것에서 한 무더기를 더 받고, 다시 살펴보면 지난 선택이 기본값이 되고 앞선 살펴보기는 지워집니다', async () => {
    await call('PUT', `/api/v1/surveys/${surveyId}/selection`, { bundles: { 'docs-old': true, repos: false } })
    const more = await post<v1.ReceiveSurveyResponse>(`/api/v1/surveys/${surveyId}/receive`, { storage: 'reference' })
    expect(more.batches.map((batch) => [batch.kind, batch.count])).toEqual([['files', 3]])
    await waitForIdle()
    const receipt = (await get<views.BatchDetail>(`/api/batches/${more.batches[0]?.batchId}`)).receipt
    expect([receipt.scanned, receipt.received]).toEqual([3, 3])

    await call('PUT', `/api/v1/surveys/${surveyId}/selection`, { bundles: { media: true } })
    const again = await surveyOf(box.downloads)
    expect(again.surveyId).not.toBe(surveyId)
    await get(`/api/v1/surveys/${surveyId}`, 404)
    const result = again.result as v1.SurveyResult
    expect(result.bundles.find((bundle) => bundle.key === 'media')?.picked).toBe(true)
    expect(result.bundles.find((bundle) => bundle.key === 'docs-old')).toBeUndefined()
    expect(result.bundles.find((bundle) => bundle.key === 'repos')?.picked).toBe(false)
    // 이 곳에서 이미 받았고 그대로인 문서는 복사본 무더기(이미 받은 것)로 갑니다.
    const dups = await get<v1.EntriesResponse>(`/api/v1/surveys/${again.surveyId}/bundles/duplicates/entries?pageSize=50`)
    expect(dups.rows.filter((row) => row.why.includes('이미 받')).length).toBeGreaterThanOrEqual(9)
    expect(again.place.kind).toBe('downloads')
    expect((await get<v1.PlacesResponse>('/api/v1/places')).places[0]).toMatchObject({ key: 'downloads', lastSurvey: { surveyId: again.surveyId } })
    expect((await get<v1.PlacesResponse>('/api/v1/places')).places[0]?.sourceId).not.toBeNull()
  }, 240_000)

  it('정돈된 폴더와 저장소 폴더의 판정, 통째로 받기, 멈추기', async () => {
    const tidy = await surveyOf(box.tidyDocs)
    expect([tidy.result?.verdict, tidy.result?.total.count, tidy.place.kind]).toEqual(['tidy', 4, 'picked'])
    const whole = await post<v1.ReceiveSurveyResponse>(`/api/v1/surveys/${tidy.surveyId}/receive`, { mode: 'whole' })
    expect(whole.batches.map((batch) => [batch.kind, batch.count])).toEqual([['whole', null]])
    await waitForIdle()
    expect((await get<views.BatchDetail>(`/api/batches/${whole.batches[0]?.batchId}`)).receipt.received).toBe(4)
    expect((await get<v1.SurveyState>(`/api/v1/surveys/${tidy.surveyId}`)).result?.left.count).toBe(0)

    const repo = await surveyOf(box.repoRoot)
    expect([repo.result?.verdict, repo.result?.total.count, repo.result?.bundles.map((bundle) => bundle.key)]).toEqual(['repo', 1, ['repos']])

    // 끝난 살펴보기를 멈추라고 하면 그대로 돌려줍니다.
    expect((await post<v1.SurveyState>(`/api/v1/surveys/${repo.surveyId}/cancel`)).status).toBe('done')
    await post('/api/v1/surveys/svy_none/cancel', {}, 404)
    // 도는 중에 멈추기: 파일이 많은 폴더를 살펴보다 멈춥니다.
    const many = join(pc.path, '자료', '많은 메모')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(many, { recursive: true })
    for (let at = 0; at < 3000; at += 1) writeFileSync(join(many, `메모 ${at}.txt`), '')
    const started = await post<v1.SurveyState>('/api/v1/surveys', { path: many })
    const same = await post<v1.SurveyState>('/api/v1/surveys', { path: many })
    const stopped = await post<v1.SurveyState>(`/api/v1/surveys/${started.surveyId}/cancel`)
    expect(['canceled', 'done']).toContain(stopped.status)
    if (same.status === 'running') expect(same.surveyId).toBe(started.surveyId)
    if (stopped.status === 'canceled') {
      expect(stopped.result).toBeNull()
      await get(`/api/v1/surveys/${started.surveyId}/estimate`, 409)
      await post(`/api/v1/surveys/${started.surveyId}/receive`, {}, 409)
    }
  }, 240_000)

  it('서버가 꺼져 멈춘 살펴보기는 다음 조회에서 실패로 바뀝니다', async () => {
    const scope = await scopeNow()
    const id = services.ids.newId('survey')
    await services.store.write(async (trx) => {
      await trx
        .insertInto('survey')
        .values({ id, workspace_id: scope.workspaceId, root_path: join(pc.path, 'Desktop'), root_key: 'x:/stale', place_kind: 'picked', cloud: null, source_id: null, status: 'running', verdict: null, verdict_reason: null, total_files: 0, total_bytes: 0, oldest_mtime_ms: null, truncated: 0, error: null, started_at: services.clock.now(), finished_at: null, member_id: scope.memberId })
        .execute()
    })
    const state = await get<v1.SurveyState>(`/api/v1/surveys/${id}`)
    expect([state.status, state.error, state.result]).toEqual(['failed', '서버가 꺼져 멈췄습니다', null])
  })
})

describe('개인 서류 · 통째로 받기 · 지난 선택', () => {
  const put = async (path: string, text: string): Promise<void> => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  let records = ''

  it('문서만 있는 폴더라도 개인 서류로 보이는 것이 있으면 정돈된 폴더로 보지 않습니다. 로그와 자격 증명 파일은 기본으로 받지 않습니다', async () => {
    records = join(pc.path, '자료', '운영 기록')
    await put(join(records, '운영 일지.md'), '# 운영 일지\n\n반납함 점검을 마쳤습니다.\n')
    await put(join(records, '서가 배치.md'), '# 서가 배치\n\nA 서가는 총류입니다.\n')
    await put(join(records, '행사 계획.md'), '# 행사 계획\n\n가을 독서 행사.\n')
    await put(join(records, '직원 비밀번호 EXAMPLE.txt'), '가상의 값 EXAMPLE-not-a-real-password\n')
    await put(join(records, 'server.log'), '2026-12-01 00:00:00 대출 서버 시작 EXAMPLE\n')
    await put(join(records, '.git-credentials'), 'https://user:EXAMPLE-not-a-real-token@git.example\n')
    await put(join(records, '.cache', '큰 캐시.txt'), '캐시 안의 글 EXAMPLE\n')
    const state = await surveyOf(records)
    const result = state.result as v1.SurveyResult
    expect([result.verdict, result.verdictReason]).toEqual(['mixed', '개인 서류로 보이는 것이 1개입니다.'])
    expect(Object.fromEntries(result.bundles.map((bundle) => [bundle.key, bundle.count]))).toEqual({ 'docs-recent': 3, personal: 1, unknown: 1, system: 1, chunks: 1 })
    expect(result.picked.count).toBe(3)
    const entries = async (key: string) => (await get<v1.EntriesResponse>(`/api/v1/surveys/${state.surveyId}/bundles/${key}/entries`)).rows.map((row) => [row.name, row.why])
    expect(await entries('personal')).toEqual([['직원 비밀번호 EXAMPLE.txt', "이름에 '비밀번호'"]])
    expect(await entries('unknown')).toEqual([['server.log', '확장자 .log']])
    expect(await entries('system')).toEqual([['.git-credentials', '비밀 값 파일(.env, 키 파일 등)']])
  })

  it('개인 서류·모르는 것 무더기의 체크는 다음 살펴보기로 넘어가지 않습니다(다른 무더기의 지난 선택은 남습니다)', async () => {
    const first = await surveyOf(records)
    const picked = await call<v1.SurveyState>('PUT', `/api/v1/surveys/${first.surveyId}/selection`, { bundles: { personal: true, unknown: true, 'docs-recent': false } })
    expect(picked.result?.bundles.filter((bundle) => bundle.picked).map((bundle) => bundle.key)).toEqual(['personal', 'unknown'])
    const again = await surveyOf(records)
    expect(again.surveyId).not.toBe(first.surveyId)
    expect(Object.fromEntries((again.result as v1.SurveyResult).bundles.map((bundle) => [bundle.key, bundle.picked]))).toMatchObject({ personal: false, unknown: false, 'docs-recent': false })
    await call('PUT', `/api/v1/surveys/${again.surveyId}/selection`, { bundles: { 'docs-recent': true } })
  })

  it('통째로 받기: 용량은 실제 훑기로 재고, 살펴보기가 안을 보지 않은 폴더는 받지 않으며, 고를 수 없는 줄은 받음으로 세지 않습니다', async () => {
    const state = await surveyOf(records)
    const scope = await scopeNow()
    // 남은 공간이 모자라면 복사 방식의 통째로 받기는 409 이고, 수집 경로도 남지 않습니다.
    const tight = createSurveyService({ services, guard: { receiving: new Set(), movingBatchNoOf: async () => null }, env: { [SANDBOX_ENV]: pc.path }, homeDir: null, isNetworkPath, badPathReason, freeBytes: async () => 1000 })
    const sourcesBefore = (await get<views.SourceList>('/api/sources')).sources.length
    await expect(tight.receive(scope, state.surveyId, { mode: 'whole' })).rejects.toThrow('남은 공간이 모자랍니다')
    expect((await get<views.SourceList>('/api/sources')).sources.length).toBe(sourcesBefore)
    expect((await get<v1.SurveyState>(`/api/v1/surveys/${state.surveyId}`)).result?.batches).toEqual([])

    const whole = await post<v1.ReceiveSurveyResponse>(`/api/v1/surveys/${state.surveyId}/receive`, { mode: 'whole' })
    await waitForIdle()
    const receipt = (await get<views.BatchDetail>(`/api/batches/${whole.batches[0]?.batchId}`)).receipt
    // 문서 3 + 개인 서류 1 + 로그 1 을 받고, 자격 증명 파일과 .cache 폴더는 받지 않습니다.
    expect([receipt.scanned, receipt.received]).toEqual([7, 5])
    expect(Object.fromEntries(receipt.notReceivedLines.map((line) => [line.key, line.count]))).toEqual({ 'secret-file': 1, 'skipped-dir': 1 })
    expect(JSON.stringify(await get('/api/items?pageSize=200'))).not.toContain('큰 캐시')
    const after = (await get<v1.SurveyState>(`/api/v1/surveys/${state.surveyId}`)).result as v1.SurveyResult
    // 고를 수 없는 두 줄(자격 증명 파일, .cache)은 둔 것으로 남습니다.
    expect([after.left.count, after.bundles.find((bundle) => bundle.key === 'system')?.handed, after.bundles.find((bundle) => bundle.key === 'chunks')?.handed]).toEqual([2, 0, 0])
    // 남은 것이 없으면 통째로 받기를 다시 할 수 없습니다.
    await post(`/api/v1/surveys/${state.surveyId}/receive`, { mode: 'whole' }, 400)

    // 다시 살펴보면 이미 받은 것은 '둔 것'으로 세지 않습니다.
    const again = (await surveyOf(records)).result as v1.SurveyResult
    expect(again.already).toBeGreaterThanOrEqual(3)
    expect(again.left.count).toBe(again.total.count - (again.already ?? 0))
  }, 240_000)

  it('저장소가 많으면 한 번에 정해진 수까지만 시작하고 나머지는 둔 것으로 남깁니다', async () => {
    const many = join(pc.path, '자료', '저장소 모음')
    const count = MAX_REPOS_PER_RECEIVE + 2
    // git 이 읽지 못하는 흉내 저장소(.git 폴더만) — 시작은 실패하지만 몇 개를 시도했는지는 볼 수 있습니다.
    for (let at = 0; at < count; at += 1) await put(join(many, `kiosk-${String(at).padStart(2, '0')}`, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    await put(join(many, '안내.md'), '# 안내\n\n저장소 모음입니다.\n')
    const state = await surveyOf(many)
    expect(state.result?.picked).toMatchObject({ count: count + 1, repos: count })
    const received = await post<v1.ReceiveSurveyResponse>(`/api/v1/surveys/${state.surveyId}/receive`, {})
    await waitForIdle()
    const repoBatches = received.batches.filter((batch) => batch.kind === 'repo').length
    const tried = received.skipped.filter((line) => line.label.endsWith(' 저장소')).length
    expect(repoBatches + tried).toBe(MAX_REPOS_PER_RECEIVE)
    expect(received.skipped.at(-1)).toMatchObject({ label: '저장소 2개' })
    expect(received.skipped.at(-1)?.message).toContain(`한 번에 저장소 ${MAX_REPOS_PER_RECEIVE}개까지`)
  }, 240_000)
})
