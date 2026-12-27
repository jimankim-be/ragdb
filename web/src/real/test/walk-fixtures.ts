import { http, HttpResponse, type RequestHandler } from 'msw'
import type { EstimateResponse, ReceiveSurveyResponse, SelectionBody, SurveyResult, SurveyState } from '../api/survey'
import { clearWalk, setRowSurvey, startWalk } from '../pages/survey/walk-memory'
import { batchList, status } from './fixtures'
import { apiAt, fail, getJson } from './render'
import { estimate, places, surveyDone, surveyList, surveyRunning } from './survey-fixtures'

/**
 * 여러 곳 살펴보기 화면 시험의 작은 가짜 서버. 곳은 survey-fixtures 의 세 곳(지어낸 것)이고,
 * 시험이 states 를 고치면 다음 조회부터 그 답이 나간다. 요청은 모두 적어 둔다.
 */

export const KEYS = ['downloads', 'desktop-onedrive', 'src_01example'] as const
export type WalkKey = (typeof KEYS)[number]

/** 곳마다 처음 받는 살펴보기 번호 */
export const WALK_ID: Record<WalkKey, string> = {
  downloads: 'svy_11example',
  'desktop-onedrive': 'svy_12example',
  src_01example: 'svy_13example',
}

export function placeOf(key: WalkKey) {
  return places.places.find((place) => place.key === key)!
}

function stateOf(key: WalkKey, base: SurveyState, surveyId: string): SurveyState {
  const place = placeOf(key)
  return { ...base, surveyId, place: { label: place.label, path: place.path, kind: place.kind, cloud: place.cloud } }
}

export function runningAt(key: WalkKey, progress: Partial<SurveyState['progress']> = {}, surveyId = WALK_ID[key]): SurveyState {
  return stateOf(key, { ...surveyRunning, progress: { ...surveyRunning.progress, ...progress } }, surveyId)
}

export function doneAt(key: WalkKey, result: Partial<SurveyResult> = {}, surveyId = WALK_ID[key]): SurveyState {
  return stateOf(key, surveyDone(result), surveyId)
}

export function failedAt(key: WalkKey, error: string | null, surveyId = WALK_ID[key]): SurveyState {
  return stateOf(key, { ...surveyRunning, status: 'failed', error, finishedAt: '2026-12-25T01:00:01.000Z' }, surveyId)
}

/** 작은 곳 하나의 결과: 12 = 4 + 8 */
export const SMALL: Partial<SurveyResult> = {
  total: { count: 12, bytes: 90000, oldest: null },
  picked: { count: 4, bytes: 40000, repos: 0 },
  left: { count: 12, bytes: 90000 },
}

export function receivedOne(surveyId: string, no: number, count: number | null = 4): ReceiveSurveyResponse {
  return {
    surveyId,
    skipped: [],
    batches: [{ batchId: `bat_${no}example`, batchNo: no, sourceId: `src_${no}example`, kind: 'files', label: `고른 ${count ?? 0}개`, count }],
  }
}

export interface FakeWalk {
  /** 번호 → 살펴보기 상태. 없으면 404 */
  states: Record<string, SurveyState | undefined>
  /** 시작 요청의 본문 */
  starts: Array<{ path?: string }>
  /** 곳마다 다음에 줄 번호(다시 살펴보기 시험에서 바꾼다) */
  nextId: Record<WalkKey, string>
  /** 시작 요청의 답. 정하지 않으면 도는 상태를 만들어 준다 */
  onStart: ((key: WalkKey, nth: number) => Response | Promise<Response> | null) | null
  /** 살펴보기 조회를 받은 번호들 */
  gets: string[]
  estimates: Record<string, Partial<EstimateResponse>>
  estimateAsked: string[]
  /** 받기 요청: 번호와 본문 */
  receives: Array<{ surveyId: string; body: unknown }>
  onReceive: ((surveyId: string, nth: number) => Response | Promise<Response> | null) | null
  cancels: string[]
  selections: Array<{ surveyId: string; body: SelectionBody }>
  /** 선택을 바꾼 뒤의 상태를 정한다. 정하지 않으면 그대로 */
  onSelect: ((state: SurveyState, body: SelectionBody) => SurveyState) | null
  handlers: RequestHandler[]
}

export function fakeWalk(states: Record<string, SurveyState | undefined> = {}): FakeWalk {
  const fake: FakeWalk = {
    states: { ...states },
    starts: [],
    nextId: { ...WALK_ID },
    onStart: null,
    gets: [],
    estimates: {},
    estimateAsked: [],
    receives: [],
    onReceive: null,
    cancels: [],
    selections: [],
    onSelect: null,
    handlers: [],
  }
  const idOf = (params: Record<string, unknown>) => String(params.surveyId)
  fake.handlers = [
    getJson('/v1/status', status()),
    getJson('/batches', batchList([])),
    getJson('/v1/places', places),
    getJson('/v1/surveys', surveyList),
    http.post(apiAt('/v1/surveys'), async ({ request }) => {
      const body = (await request.json()) as { path?: string }
      fake.starts.push(body)
      const key = KEYS.find((one) => placeOf(one).path === body.path)
      if (key === undefined) return fail(400, '없는 폴더입니다')
      const custom = (await fake.onStart?.(key, fake.starts.length)) ?? null
      if (custom !== null) return custom
      const made = runningAt(key, {}, fake.nextId[key])
      fake.states[made.surveyId] = made
      return HttpResponse.json(made)
    }),
    http.get(apiAt('/v1/surveys/:surveyId'), ({ params }) => {
      const surveyId = idOf(params)
      fake.gets.push(surveyId)
      const state = fake.states[surveyId]
      return state === undefined ? fail(404, '없는 살펴보기입니다') : HttpResponse.json(state)
    }),
    http.get(apiAt('/v1/surveys/:surveyId/estimate'), ({ params }) => {
      const surveyId = idOf(params)
      fake.estimateAsked.push(surveyId)
      return HttpResponse.json({ ...estimate, ...fake.estimates[surveyId] })
    }),
    http.post(apiAt('/v1/surveys/:surveyId/cancel'), ({ params }) => {
      const surveyId = idOf(params)
      fake.cancels.push(surveyId)
      const state = fake.states[surveyId]
      if (state === undefined) return fail(404, '없는 살펴보기입니다')
      const next: SurveyState = { ...state, status: 'canceled', finishedAt: '2026-12-25T01:00:01.000Z' }
      fake.states[surveyId] = next
      return HttpResponse.json(next)
    }),
    http.put(apiAt('/v1/surveys/:surveyId/selection'), async ({ params, request }) => {
      const surveyId = idOf(params)
      const body = (await request.json()) as SelectionBody
      fake.selections.push({ surveyId, body })
      const state = fake.states[surveyId]
      if (state === undefined) return fail(404, '없는 살펴보기입니다')
      const next = fake.onSelect?.(state, body) ?? state
      fake.states[surveyId] = next
      return HttpResponse.json(next)
    }),
    http.post(apiAt('/v1/surveys/:surveyId/receive'), async ({ params, request }) => {
      const surveyId = idOf(params)
      fake.receives.push({ surveyId, body: await request.json() })
      const nth = fake.receives.length
      const custom = (await fake.onReceive?.(surveyId, nth)) ?? null
      if (custom !== null) return custom
      const answer = receivedOne(surveyId, nth, fake.states[surveyId]?.result?.picked.count ?? null)
      handOver(fake, surveyId, answer)
      return HttpResponse.json(answer)
    }),
  ]
  return fake
}

/** 받기가 받아들여진 뒤의 서버 상태: 받으려던 것이 넘어가고 묶음이 붙는다 */
export function handOver(fake: FakeWalk, surveyId: string, answer: ReceiveSurveyResponse): void {
  const state = fake.states[surveyId]
  if (state === undefined || state.result === null) return
  const moved = state.result.picked.count
  fake.states[surveyId] = {
    ...state,
    result: {
      ...state.result,
      // 넘긴 줄 수는 무더기에 붙어 온다 — 첫 무더기에 몰아 적는다(시험의 셈에는 합만 쓰인다).
      bundles: state.result.bundles.map((bundle, index) => (index === 0 ? { ...bundle, handed: moved, pickedCount: 0 } : { ...bundle, pickedCount: 0 })),
      picked: { count: 0, bytes: 0, repos: 0 },
      left: { count: Math.max(0, state.result.left.count - moved), bytes: state.result.left.bytes },
      batches: [...state.result.batches, ...answer.batches],
    },
  }
}

/** 이 브라우저의 기억에 묶음을 적는다. 번호를 주지 않은 곳은 차례를 기다린다 */
export function seedWalk(rows: Array<[WalkKey, string | null]>): void {
  clearWalk()
  startWalk(rows.map(([key]) => key))
  for (const [key, surveyId] of rows) if (surveyId !== null) setRowSurvey(key, surveyId)
}
