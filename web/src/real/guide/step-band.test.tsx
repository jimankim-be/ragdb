import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Batch } from '@/model/source'
import type { StatusBatch } from '../api/v1'
import { BATCH_ID, batch, batchList, status, statusBatch } from '../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'
import { SURVEY_ID, estimate, places, receivedThree, surveyDone, surveyList, surveyRunning } from '../test/survey-fixtures'
import { SMALL, WALK_ID, doneAt, failedAt, fakeWalk, runningAt, seedWalk } from '../test/walk-fixtures'
import { clearWalk } from '../pages/survey/walk-memory'
import { BAND, LLM_FREE, STEPS, effectLine } from './text'

const SURVEY_AT = `/v1/surveys/${SURVEY_ID}`
const NAMES = ['① 어디를 볼까요', '② 살펴보기', '③ 받을 것 정하기', '④ 받기']

/** 띠의 네 칸: 상태와, 화면 읽개가 읽는 말을 뺀 글자 */
function band(view: HTMLElement) {
  const cells = [...within(view).getByTestId('ingest-steps').querySelectorAll('li')]
  return {
    states: cells.map((cell) => cell.getAttribute('data-state')),
    names: cells.map((cell) => (cell.textContent ?? '').replace('→', '').replace('✓', '').replace(BAND.doneSpoken, '').trim()),
    current: cells.filter((cell) => cell.getAttribute('aria-current') === 'step').length,
    checks: cells.map((cell) => (cell.textContent ?? '').includes('✓')),
  }
}

function openSurvey(handlers: RequestHandler[], search = '') {
  return renderRealApp(`/ingest/surveys/${SURVEY_ID}${search}`, [getJson('/v1/status', status()), ...handlers, getJson(`${SURVEY_AT}/estimate`, estimate)])
}

function openBatch(now: { line: StatusBatch | null; batch: Batch }, surveys: RequestHandler) {
  return renderRealApp(`/ingest/batches/${BATCH_ID}`, [
    getJson('/v1/status', status(now.line === null ? [] : [now.line])),
    getJson(`/batches/${BATCH_ID}`, now.batch),
    surveys,
  ])
}

const fromSurvey = getJson('/v1/surveys', surveyList)
const notFromSurvey = getJson('/v1/surveys', { surveys: [] })

describe('넣기의 네 걸음 띠', () => {
  it('문장은 한 파일(guide/text.ts)의 것이다: 걸음 넷, LLM 없이 되는 걸음은 ③', () => {
    expect(STEPS.map((step, index) => `${'①②③④'[index]} ${step.name}`)).toEqual(NAMES)
    expect(STEPS.map((step) => step.llmFree)).toEqual([false, false, true, false])
    // 'LLM 없이 됩니다'를 붙일 때는 마침표 뒤에 가운뎃점이 오지 않는다.
    expect(effectLine(3)).toBe(`이걸 하면 — 받은 글을 읽어 낱말로 찾을 수 있게 하고, 카테고리로 나눕니다 · ${LLM_FREE}`)
    expect(effectLine(4)).toBe('이걸 하면 — 받기가 끝나면 찾기 · 질문함 · 카테고리에서 이 자료를 볼 수 있습니다.')
    for (const step of [1, 2, 3, 4] as const) expect(effectLine(step)).not.toMatch(/\. ·|— 끝나면/)
    // 띠에는 숫자도 퍼센트도, 묶음 화면의 알약이 쓰는 글자('끝남')도 없다.
    for (const text of [...[1, 2, 3, 4].map((step) => effectLine(step as 1)), BAND.started, BAND.doneSpoken, BAND.inside, BAND.insideNow]) {
      expect(text).not.toMatch(/[0-9%]|끝남/)
    }
  })

  it('넣기 화면: ①이 지금이고 ✓는 없다', async () => {
    renderRealApp('/ingest/drop', [getJson('/v1/status', status()), getJson('/batches', batchList([])), getJson('/v1/places', places)])
    const view = await page.findByTestId('real-places')
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['now', 'plain', 'plain', 'plain'])
    expect(now.current).toBe(1)
    expect(now.checks).toEqual([false, false, false, false])
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(1))
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent('아직 아무것도 받지 않습니다.')
    // 띠가 말하는 것을 화면이 또 말하지 않는다.
    expect(view).toHaveTextContent('체크하고 아래 단추를 누르면 됩니다.')
    expect(view).not.toHaveTextContent('받을지는 그다음에 정합니다')
  })

  it.each([
    ['도는 중', surveyRunning],
    ['멈춤', { ...surveyRunning, status: 'canceled' as const, finishedAt: '2026-12-25T01:00:01.000Z' }],
    ['실패', { ...surveyRunning, status: 'failed' as const, error: '폴더를 읽을 권한이 없습니다', finishedAt: '2026-12-25T01:00:01.000Z' }],
  ])('살펴보기 %s: ①은 마쳤고 ②가 지금이다', async (_name, state) => {
    openSurvey([getJson(SURVEY_AT, state)])
    await page.findByTestId('survey-progress')
    const view = page.getByTestId('real-survey')
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'now', 'plain', 'plain'])
    expect(now.current).toBe(1)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(2))
  })

  it('없는 살펴보기에는 띠가 없다', async () => {
    openSurvey([http.get(apiAt(SURVEY_AT), () => fail(404, '없는 살펴보기입니다'))])
    await page.findByTestId('survey-error')
    const view = page.getByTestId('real-survey')
    expect(within(view).queryByTestId('ingest-steps')).not.toBeInTheDocument()
    expect(within(view).queryByTestId('ingest-effect')).not.toBeInTheDocument()
  })

  it.each([
    ['처음 살펴본 결과', surveyDone(), ''],
    ['이미 받은 적 있는 곳', surveyDone({ already: 12 }), ''],
    ['전에 받기 시작한 묶음이 있는 채 다시 엶', surveyDone({ batches: receivedThree.batches.slice(0, 1) }), ''],
    ['둔 것 보기', surveyDone(), '?view=left'],
  ])('살펴보기 끝남(%s): ①②는 마쳤고 ③이 지금이다', async (_name, state, search) => {
    openSurvey([getJson(SURVEY_AT, state)], search)
    await page.findByTestId('survey-total')
    const view = page.getByTestId('real-survey')
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'done', 'now', 'plain'])
    expect(now.checks).toEqual([true, true, false, false])
    expect(now.current).toBe(1)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(3))
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(LLM_FREE)
  })

  it("둔 것이 없는 곳을 다시 열면 ③을 '지금'이라 하지 않고 '이걸 하면'도 적지 않는다(③ · ④에 ✓도 없다)", async () => {
    openSurvey([getJson(SURVEY_AT, surveyDone({ left: { count: 0, bytes: 0 } }))])
    await page.findByTestId('survey-total')
    const view = page.getByTestId('real-survey')
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'done', 'plain', 'plain'])
    expect(now.checks).toEqual([true, true, false, false])
    expect(now.current).toBe(0)
    expect(within(view).queryByTestId('ingest-effect')).not.toBeInTheDocument()
  })

  it('받기를 눌러 묶음이 여럿 시작되면 ④가 지금이고, 다 받았다고 하지 않는다', async () => {
    openSurvey([getJson(SURVEY_AT, surveyDone()), http.post(apiAt(`${SURVEY_AT}/receive`), () => HttpResponse.json(receivedThree))])
    const button = await page.findByTestId('survey-receive')
    const view = page.getByTestId('real-survey')
    await waitFor(() => expect(button).toBeEnabled())
    // 받기 단추 아래의 덧말도 띠와 겹치지 않게 줄였다.
    expect(view).toHaveTextContent('체크한 것만 받습니다. 받지 않은 것은 둔 것 목록에 남습니다.')
    expect(view).not.toHaveTextContent('낱말 색인을 만들고')
    fireEvent.click(button)
    await within(view).findByTestId('survey-started')
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'done', 'done', 'now'])
    expect(now.checks).toEqual([true, true, true, false])
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(BAND.started)
  })

  const running = () => ({ line: statusBatch(), batch: batch({ status: 'receiving', finishedAt: null }) })

  it('묶음 도는 중: 살펴보기에서 온 묶음이면 ①②③에 ✓, ④가 지금이고, 지금 걸음은 화면에 하나뿐이다', async () => {
    openBatch(running(), fromSurvey)
    const view = await page.findByTestId('real-batch')
    await within(view).findByTestId('batch-progress')
    await waitFor(() => expect(band(view).states).toEqual(['done', 'done', 'done', 'now']))
    expect(band(view).names).toEqual(NAMES)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(4))
    expect(view.querySelectorAll('[aria-current="step"]')).toHaveLength(1)
    // 알약 줄은 '받기 안에서 하는 일'로 층을 내렸다.
    expect(view).toHaveTextContent(BAND.inside)
    const pills = within(view).getByTestId('batch-steps')
    expect(within(pills).getByText('받는 중')).toHaveAttribute('data-state', 'now')
    // 알약 줄의 지금 하는 일은 색과 굵기만이 아니라 aria-current 와 읽개용 글로도 알린다(띠의 'step'과는 다른 값).
    expect(pills.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(within(pills).getByText('받는 중')).toHaveAttribute('aria-current', 'true')
    expect(within(pills).getByText('받는 중')).toHaveTextContent(`받는 중 ${BAND.insideNow}`)
  })

  it.each([
    ['바로 받은 묶음(목록이 비어 옴)', notFromSurvey],
    ['목록을 받지 못함', http.get(apiAt('/v1/surveys'), () => fail(500, '목록을 읽지 못했습니다'))],
  ])('묶음 도는 중 — %s: 하지 않은 걸음에 ✓를 붙이지 않는다', async (_name, surveys) => {
    openBatch(running(), surveys)
    const view = await page.findByTestId('real-batch')
    await within(view).findByTestId('batch-progress')
    await new Promise((resolve) => setTimeout(resolve, 100))
    const now = band(view)
    expect(now.states).toEqual(['plain', 'plain', 'plain', 'now'])
    expect(now.checks).toEqual([false, false, false, false])
    expect(within(view).queryByRole('alert')).not.toBeInTheDocument()
  })

  it("멈춘 묶음: ④가 지금이지만 ✓도 '이걸 하면' 줄도 없다", async () => {
    const stuck = statusBatch({
      stage: 'reading',
      entries: { pending: 0, received: 18, already_had: 0, excluded: 3, not_received: 0 },
      jobs: { total: 40, done: 37, failed: 2, blocked: 1, active: 0 },
      progress: { done: 10, total: 18 },
    })
    openBatch({ line: stuck, batch: batch({ status: 'reading', finishedAt: null }) }, fromSurvey)
    const view = await page.findByTestId('real-batch')
    await within(view).findByTestId('batch-stalled')
    await waitFor(() => expect(band(view).states).toEqual(['done', 'done', 'done', 'now']))
    expect(band(view).checks[3]).toBe(false)
    expect(within(view).queryByTestId('ingest-effect')).not.toBeInTheDocument()
  })

  it('끝난 묶음: ④에 ✓가 붙고 지금 걸음은 없다. 살펴보기를 거치지 않았으면 ①②③은 표시 없이 둔다', async () => {
    const first = openBatch({ line: null, batch: batch() }, fromSurvey)
    const view = await page.findByTestId('real-batch')
    await within(view).findByTestId('batch-receipt')
    await waitFor(() => expect(band(view).states).toEqual(['done', 'done', 'done', 'done']))
    expect(band(view).current).toBe(0)
    expect(band(view).names).toEqual(NAMES)
    expect(within(view).queryByTestId('ingest-effect')).not.toBeInTheDocument()
    expect(view.querySelectorAll('[aria-current="step"]')).toHaveLength(0)
    // 끝난 묶음의 알약 줄: '끝남'이 지금이다.
    const pills = within(view).getByTestId('batch-steps')
    expect(pills.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(within(pills).getByText('끝남')).toHaveAttribute('aria-current', 'true')
    first.unmount()

    openBatch({ line: null, batch: batch() }, notFromSurvey)
    const direct = await page.findByTestId('real-batch')
    await within(direct).findByTestId('batch-receipt')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(band(direct).states).toEqual(['plain', 'plain', 'plain', 'done'])
  })

  it('되돌린 묶음 · 없는 묶음에는 띠가 없다', async () => {
    const asked: string[] = []
    const surveys = http.get(apiAt('/v1/surveys'), ({ request }) => {
      asked.push(request.url)
      return HttpResponse.json(surveyList)
    })
    const reverted = openBatch({ line: null, batch: batch({ status: 'reverted' }) }, surveys)
    const view = await page.findByTestId('real-batch')
    expect(await within(view).findByTestId('batch-step')).toHaveTextContent('되돌린 묶음')
    expect(within(view).queryByTestId('ingest-steps')).not.toBeInTheDocument()
    // 이어서 할 걸음이 없는 묶음에는 살펴보기 목록도 묻지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toEqual([])
    reverted.unmount()

    renderRealApp(`/ingest/batches/${BATCH_ID}`, [getJson('/v1/status', status()), http.get(apiAt(`/batches/${BATCH_ID}`), () => fail(404, '없는 묶음입니다'))])
    const missing = await page.findByTestId('real-batch')
    expect(await within(missing).findByText('없는 묶음입니다.')).toBeInTheDocument()
    expect(within(missing).queryByTestId('ingest-steps')).not.toBeInTheDocument()
  })
})

describe('넣기의 네 걸음 띠 — 여러 곳 살펴보기 화면', () => {
  beforeEach(() => clearWalk())
  const A = WALK_ID.downloads
  const B = WALK_ID['desktop-onedrive']
  const both = () =>
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
  const shown = async (phase: string) => {
    const view = await page.findByTestId('real-survey-group')
    await waitFor(() => expect(view).toHaveAttribute('data-phase', phase))
    return view
  }

  it('살펴보던 곳이 없으면 ①이 지금이다', async () => {
    renderRealApp('/ingest/surveys', fakeWalk().handlers)
    const view = await shown('empty')
    expect(band(view).states).toEqual(['now', 'plain', 'plain', 'plain'])
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(1))
  })

  it.each([
    ['살펴보는 중', 'looking', () => ({ [A]: runningAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL) })],
    ['모두 실패', 'none', () => ({ [A]: failedAt('downloads', '폴더를 읽을 권한이 없습니다'), [B]: failedAt('desktop-onedrive', null) })],
  ])('%s: ①은 마쳤고 ②가 지금이다', async (_name, phase, states) => {
    both()
    renderRealApp('/ingest/surveys', fakeWalk(states()).handlers)
    const view = await shown(phase)
    const now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'now', 'plain', 'plain'])
    expect(now.current).toBe(1)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(2))
  })

  it('다 살펴보면 같은 화면에서 ③이 지금이 되고, 받기를 시작하면 ④가 지금이다(다 받았다고 하지 않는다)', async () => {
    both()
    const fake = fakeWalk({ [A]: runningAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL) })
    const { router } = renderRealApp('/ingest/surveys', fake.handlers)
    const view = await shown('looking')
    fake.states[A] = doneAt('downloads')
    await shown('pick')
    expect(router.state.location.pathname).toBe('/ingest/surveys')
    let now = band(view)
    expect(now.names).toEqual(NAMES)
    expect(now.states).toEqual(['done', 'done', 'now', 'plain'])
    expect(now.checks).toEqual([true, true, false, false])
    expect(now.current).toBe(1)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(effectLine(3))
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(LLM_FREE)
    expect(view).not.toHaveTextContent('받을지는 그다음에 정합니다')

    const button = within(view).getByTestId('group-receive')
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await shown('sent')
    now = band(view)
    expect(now.states).toEqual(['done', 'done', 'done', 'now'])
    expect(now.checks).toEqual([true, true, true, false])
    expect(now.current).toBe(1)
    expect(within(view).getByTestId('ingest-effect')).toHaveTextContent(BAND.started)
  })
})
