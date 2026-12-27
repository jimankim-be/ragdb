import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Batch } from '@/model/source'
import { buttonVariants } from '@/components/ui/button'
import { classifyKeys, type ClassifyOverview } from '../api/classify'
import { BATCH_ID, batch, receipt, status, statusBatch } from '../test/fixtures'
import { overview } from '../test/guide-fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'
import { SORTING_RECHECKS } from './NextSteps'
import { LLM_FREE, NEXT, SHORT } from './text'

const CLEAN: Batch['receipt'] = { ...receipt, readFailed: 0, readFailedLines: [] }

/** 끝난 묶음 화면. 분류를 돌리는 요청이 나가는지도 센다 */
function open(categories: RequestHandler, data: Batch = batch({ receipt: CLEAN }), line = status(), path = `/ingest/batches/${BATCH_ID}`) {
  const asked = { run: 0 }
  const app = renderRealApp(path, [
    getJson('/v1/status', line),
    getJson(`/batches/${BATCH_ID}`, data),
    getJson('/v1/surveys', { surveys: [] }),
    categories,
    http.post(apiAt('/v1/classify/run'), () => {
      asked.run += 1
      return HttpResponse.json({ changed: 0, placed: 0, unplaced: 0, asked: 0 })
    }),
  ])
  return Object.assign(asked, { app })
}

const cardTitles = (next: HTMLElement) => within(next).getAllByTestId('next-card').map((card) => card.querySelector('p')?.textContent ?? '')

describe("영수증 끝의 '이제 할 수 있는 것'", () => {
  it('개요를 받지 못해도 가는 길은 있다: 수 없이 찾기 · 카테고리 · 질문함, 오류 띠 없음', async () => {
    open(http.get(apiAt('/v1/categories'), () => fail(500, '카테고리를 읽지 못했습니다')))
    const view = await page.findByTestId('real-batch')
    const next = await within(view).findByTestId('batch-next')
    expect(within(next).getByRole('heading', { level: 2 })).toHaveTextContent('이제 할 수 있는 것')
    await waitFor(() => expect(within(next).getByTestId('next-inbox-plain')).toBeInTheDocument())

    const search = within(next).getByTestId('next-search')
    expect(search).toHaveTextContent('찾기 열기')
    expect(search).toHaveAttribute('href', '/search')
    const categories = within(next).getByTestId('batch-classify-link')
    expect(categories).toHaveTextContent('카테고리 보기')
    expect(categories).toHaveAttribute('href', '/categories')
    expect(within(next).getByRole('link', { name: '질문함 열기' })).toHaveAttribute('href', '/organize/coordinator')
    expect(cardTitles(next)).toEqual([`② 찾아보기${LLM_FREE}`, `③ ${NEXT.categoriesPlain}`])

    // 모르는 수를 0 이라고도, 다른 수로도 적지 않는다.
    expect(next.textContent ?? '').not.toMatch(/[0-9]/)
    expect(within(next).queryByTestId('next-inbox')).not.toBeInTheDocument()
    expect(within(next).queryByTestId('next-scope')).not.toBeInTheDocument()
    expect(within(next).queryByTestId('next-sorting')).not.toBeInTheDocument()
    expect(within(view).queryByRole('alert')).not.toBeInTheDocument()
    expect(next).not.toHaveTextContent('읽지 못했습니다')
    // 자리는 영수증과 아래 링크 줄 사이다.
    const paper = within(view).getByTestId('batch-receipt')
    const links = within(view).getByTestId('batch-links')
    expect(paper.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(next.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('질문이 있으면 세 칸: 찾아보기가 첫째이고 주된 단추 모양, 질문 N건, 자료가 든 카테고리 N개', async () => {
    const asked = open(getJson('/v1/categories', overview({ openQuestions: 4, filled: 9, empty: 2 })))
    const view = await page.findByTestId('real-batch')
    const next = await within(view).findByTestId('batch-next')
    const inbox = await within(next).findByTestId('next-inbox')
    expect(inbox).toHaveTextContent('질문함 열기')
    expect(inbox).toHaveAttribute('href', '/organize/coordinator')
    expect(inbox).toHaveAttribute('data-value', '4')
    expect(cardTitles(next)).toEqual([`② 찾아보기${LLM_FREE}`, '③ 질문 4건에 답하기', '③ 카테고리 9개에 자료가 있습니다'])
    expect(next).toHaveTextContent(NEXT.questionsLine)
    expect(within(next).getByTestId('batch-classify-link')).toHaveAttribute('data-value', '9')
    expect(within(next).queryByTestId('next-inbox-plain')).not.toBeInTheDocument()
    // 이 수는 이 묶음만의 것이 아니다.
    expect(within(next).getByTestId('next-scope')).toHaveTextContent(NEXT.scope)

    // 주된 단추 모양은 찾아보기 하나. 낱말은 권하지 않는다(찾기를 여는 링크만 있고 쿼리가 없다).
    expect(within(next).getByTestId('next-search')).toHaveAttribute('data-kind', 'primary')
    expect(within(next).getAllByRole('link').map((link) => link.getAttribute('data-kind'))).toEqual(['primary', 'plain', 'plain'])
    // data-kind 만 보지 않는다: 단추 모양의 클래스도 찾아보기 링크에만 있다.
    expect(within(next).getAllByRole('link').map((link) => link.className.includes(buttonVariants().split(' ')[0]!))).toEqual([true, false, false])
    expect(within(next).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/search', '/organize/coordinator', '/categories'])
    // 축하하는 화면이 아니다. 걸리는 시간도 어림하지 않는다.
    expect(next.textContent ?? '').not.toMatch(/축하|완료|분쯤|초|!/)
    // 구역 안에 단추가 없고, 끝난 묶음의 단추는 되돌리기 하나뿐이다.
    expect(within(next).queryAllByRole('button')).toHaveLength(0)
    expect(within(view).queryAllByRole('button').map((button) => button.textContent)).toEqual(['이 묶음 되돌리기'])
    expect(within(next).queryByRole('progressbar')).not.toBeInTheDocument()
    // 이 화면은 분류를 돌리지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(asked.run).toBe(0)
  })

  it('질문이 0건이면 그 칸을 빼고 둘만 보인다', async () => {
    open(getJson('/v1/categories', overview({ openQuestions: 0, filled: 3, empty: 0 })))
    const next = await page.findByTestId('batch-next')
    await waitFor(() => expect(cardTitles(next)).toEqual([`② 찾아보기${LLM_FREE}`, '③ 카테고리 3개에 자료가 있습니다']))
    expect(within(next).queryByTestId('next-inbox')).not.toBeInTheDocument()
    expect(within(next).queryByTestId('next-inbox-plain')).not.toBeInTheDocument()
    for (const card of within(next).getAllByTestId('next-card')) expect(card).not.toHaveTextContent('질문')
    expect(within(next).queryByTestId('next-scope')).toHaveTextContent('프로젝트 전체')
  })

  it('자료가 든 카테고리가 없으면 수를 적지 않는다', async () => {
    open(getJson('/v1/categories', overview({ openQuestions: 0, filled: 0, empty: 2 })))
    const next = await page.findByTestId('batch-next')
    await waitFor(() => expect(within(next).queryByTestId('next-inbox-plain')).not.toBeInTheDocument())
    expect(cardTitles(next)).toEqual([`② 찾아보기${LLM_FREE}`, `③ ${NEXT.categoriesPlain}`])
    expect(next.textContent ?? '').not.toMatch(/[0-9]/)
    expect(within(next).queryByTestId('next-scope')).not.toBeInTheDocument()
  })

  it('아직 나누는 중이면 수를 적지 않고 그렇게 알리며, 다시 받아 끝나 있으면 수로 바뀐다', async () => {
    const now: { answer: ClassifyOverview; calls: number } = { answer: overview({ pending: 3, openQuestions: 7 }), calls: 0 }
    const asked = open(
      http.get(apiAt('/v1/categories'), () => {
        now.calls += 1
        return HttpResponse.json(now.answer)
      }),
    )
    const next = await page.findByTestId('batch-next')
    expect(await within(next).findByTestId('next-sorting')).toHaveTextContent(NEXT.sorting)
    expect(next.textContent ?? '').not.toMatch(/[0-9]/)
    expect(within(next).queryByTestId('next-inbox')).not.toBeInTheDocument()
    expect(within(next).getByTestId('next-inbox-plain')).toHaveAttribute('href', '/organize/coordinator')

    now.answer = overview({ pending: 0, openQuestions: 2, filled: 5 })
    await waitFor(() => expect(within(next).getByTestId('next-inbox')).toHaveAttribute('data-value', '2'))
    expect(cardTitles(next)).toEqual([`② 찾아보기${LLM_FREE}`, '③ 질문 2건에 답하기', '③ 카테고리 5개에 자료가 있습니다'])
    expect(within(next).queryByTestId('next-sorting')).not.toBeInTheDocument()
    // 끝난 뒤에는 더 묻지 않는다.
    const calls = now.calls
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(now.calls).toBe(calls)
    expect(asked.run).toBe(0)
  })

  it('나누는 일이 끝나지 않아도 정해 둔 횟수까지만 다시 받는다', async () => {
    let calls = 0
    let done = false
    open(
      http.get(apiAt('/v1/categories'), () => {
        calls += 1
        return HttpResponse.json(done ? overview({ pending: 0, openQuestions: 2, filled: 5 }) : overview({ pending: 3 }))
      }),
    )
    await page.findByTestId('next-sorting')
    await waitFor(() => expect(calls).toBe(1 + SORTING_RECHECKS), { timeout: 4000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(calls).toBe(1 + SORTING_RECHECKS)
    // 다시 묻기를 그친 뒤에는 '아직 남아 있다'고 하지 않는다(지금은 모른다). 마지막으로 본 것만 적는다.
    await waitFor(() => expect(page.getByTestId('next-sorting')).toHaveAttribute('data-last', 'true'))
    expect(page.getByTestId('next-sorting')).toHaveTextContent(NEXT.sortingLast)
    expect(page.getByTestId('next-sorting')).not.toHaveTextContent('아직 남아 있습니다')
    expect(page.getByTestId('batch-next').textContent ?? '').not.toMatch(/[0-9]/)

    // 이 탭을 다시 보면(visibilitychange) 한 번 다시 받고, 끝나 있으면 수로 바뀐다.
    const before = calls
    done = true
    window.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(page.getByTestId('next-inbox')).toHaveAttribute('data-value', '2'))
    expect(calls).toBe(before + 1)
    expect(page.queryByTestId('next-sorting')).not.toBeInTheDocument()
  })

  it('다시 묻는 동안에는 문장이 "아직 남아 있습니다"이다(그친 뒤의 문장과 다르다)', () => {
    expect(NEXT.sorting).not.toBe(NEXT.sortingLast)
    expect(NEXT.sortingLast).toContain('마지막으로 확인했을 때')
  })

  it('이 화면을 열기 전에 받아 둔 개요의 수는 적지 않는다: 새로 받은 답이 오면 그 수를 적는다', async () => {
    // 카테고리 화면을 먼저 열어 개요를 받아 둔다(질문 7건). 그 뒤 묶음이 끝나 수가 바뀌었다(질문 2건, 카테고리 5개).
    const now: { answer: ClassifyOverview; hold: Promise<void> | null; calls: number } = { answer: overview({ openQuestions: 7, filled: 9 }), hold: null, calls: 0 }
    const { app } = open(
      http.get(apiAt('/v1/categories'), async () => {
        now.calls += 1
        const answer = now.answer
        if (now.hold !== null) await now.hold
        return HttpResponse.json(answer)
      }),
      batch({ receipt: CLEAN }),
      status(),
      '/categories',
    )
    await waitFor(() => expect(now.calls).toBeGreaterThanOrEqual(1))
    await waitFor(() => expect(app.queryClient.getQueryData(classifyKeys.overview)).toBeDefined())
    const callsBefore = now.calls

    let release: () => void = () => undefined
    now.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    now.answer = overview({ openQuestions: 2, filled: 5 })
    await app.router.navigate(`/ingest/batches/${BATCH_ID}`)
    const next = await page.findByTestId('batch-next')
    // 새 답을 기다리는 동안: 받아 둔 옛 수(질문 7건 · 카테고리 9개)를 적지 않는다.
    await waitFor(() => expect(now.calls).toBe(callsBefore + 1))
    expect(next.textContent ?? '').not.toMatch(/[0-9]/)
    expect(within(next).queryByTestId('next-inbox')).not.toBeInTheDocument()
    expect(within(next).getByTestId('next-inbox-plain')).toBeInTheDocument()
    expect(within(next).queryByTestId('next-sorting')).not.toBeInTheDocument()

    release()
    await waitFor(() => expect(within(next).getByTestId('next-inbox')).toHaveAttribute('data-value', '2'))
    expect(within(next).getByTestId('batch-classify-link')).toHaveAttribute('data-value', '5')
  })

  it('읽지 못한 것이 있으면 그 수(영수증의 값)와 보기 링크를 한 줄로 더한다', async () => {
    open(getJson('/v1/categories', overview()), batch())
    const next = await page.findByTestId('batch-next')
    const line = within(next).getByTestId('next-read-failed')
    expect(line).toHaveAttribute('data-value', '4')
    expect(line).toHaveTextContent('이번에 읽지 못한 것 4개 · 보기')
    expect(within(line).getByRole('link', { name: '보기' })).toHaveAttribute('href', `/organize/items?batchId=${BATCH_ID}&state=failed`)
    expect(within(next).queryByTestId('next-nothing-new')).not.toBeInTheDocument()
  })

  it('이번 묶음으로 새로 들어온 것이 없으면 그렇게 적는다(이미 있던 것이 있을 때만 받아 둔 자료를 말한다)', async () => {
    open(getJson('/v1/categories', overview()), batch({ receipt: { ...CLEAN, alreadyHad: 18 } }))
    const view = await page.findByTestId('real-batch')
    const next = await within(view).findByTestId('batch-next')
    expect(within(next).getByTestId('next-nothing-new')).toHaveTextContent(NEXT.nothingNew)
    expect(within(next).queryByTestId('next-read-failed')).not.toBeInTheDocument()
    // 새로 들어온 것이 없는 영수증에는 '새로 받은 자료는 카테고리로 나뉩니다'를 적지 않는다.
    expect(within(view).getByTestId('batch-receipt')).not.toHaveTextContent(SHORT.receiptNote)
  })

  it('이번 묶음이 받은 것이 하나도 없으면 받아 둔 자료가 있다고 하지 않는다', async () => {
    open(getJson('/v1/categories', overview({ filled: 0, empty: 0, items: 0 })), batch({ receipt: { ...CLEAN, received: 0, alreadyHad: 0 } }))
    const view = await page.findByTestId('real-batch')
    const line = await within(view).findByTestId('next-nothing-new')
    expect(line).toHaveTextContent(NEXT.nothingReceived)
    expect(line).toHaveAttribute('data-had', 'false')
    expect(view).not.toHaveTextContent('이미 받아 둔 자료')
    expect(NEXT.nothingReceived).not.toMatch(/받아 둔|이미/)
    expect(within(view).getByTestId('batch-receipt')).not.toHaveTextContent(SHORT.receiptNote)
  })

  it.each([
    ['도는 중', batch({ status: 'receiving', finishedAt: null }), status([statusBatch()]), 'batch-progress'],
    [
      '멈춤',
      batch({ status: 'reading', finishedAt: null }),
      status([statusBatch({ stage: 'reading', jobs: { total: 40, done: 37, failed: 2, blocked: 1, active: 0 }, progress: { done: 10, total: 18 } })]),
      'batch-stalled',
    ],
    ['되돌림', batch({ status: 'reverted' }), status(), 'batch-step'],
  ])('%s 묶음에는 나오지 않고, 분류 개요도 묻지 않는다', async (_name, data, line, waitFor_) => {
    let calls = 0
    open(
      http.get(apiAt('/v1/categories'), () => {
        calls += 1
        return HttpResponse.json(overview({ openQuestions: 4 }))
      }),
      data,
      line,
    )
    const view = await page.findByTestId('real-batch')
    await within(view).findByTestId(waitFor_)
    expect(within(view).queryByTestId('batch-next')).not.toBeInTheDocument()
    // 아래에 그 구역이 없는 영수증에는 '아래에서 봅니다'라는 알림글도 없다.
    expect(view).not.toHaveTextContent('이제 할 수 있는 것')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(calls).toBe(0)
  })
})
