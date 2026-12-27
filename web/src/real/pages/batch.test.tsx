import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Batch } from '@/model/source'
import type { StatusBatch } from '../api/v1'
import { BATCH_ID, SOURCE_ID, batch, receipt, status, statusBatch } from '../test/fixtures'
import { apiAt, getJson, renderRealApp } from '../test/render'

const AT = `/ingest/batches/${BATCH_ID}`

const EMPTY_RECEIPT: Batch['receipt'] = {
  ...receipt,
  received: 0,
  readFailed: 0,
  readFailedLines: [],
}

/** 시험이 바꿔 끼우는 서버의 지금 모습 */
function liveServer(first: { line: StatusBatch | null; batch: Batch }) {
  const now = { ...first, statusCalls: 0, batchCalls: 0 }
  const handlers = [
    http.get(apiAt('/v1/status'), () => {
      now.statusCalls += 1
      return HttpResponse.json(status(now.line === null ? [] : [now.line]))
    }),
    http.get(apiAt(`/batches/${BATCH_ID}`), () => {
      now.batchCalls += 1
      return HttpResponse.json(now.batch)
    }),
  ]
  return { now, handlers }
}

describe('묶음 진행과 영수증', () => {
  it('받는 중 → 읽는 중 → 끝남으로 바뀌는 응답을 따라 걸음·숫자·영수증이 바뀐다', async () => {
    const { now, handlers } = liveServer({
      line: statusBatch(),
      batch: batch({ status: 'receiving', finishedAt: null, receipt: EMPTY_RECEIPT }),
    })
    renderRealApp(AT, handlers)

    // 받는 중
    const view = await page.findByTestId('real-batch')
    await waitFor(() => expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('묶음 #1'))
    expect(await within(view).findByTestId('batch-receiving')).toHaveTextContent('받음 0 · 이미 있음 0 · 남음 18')
    expect(within(view).getByText('받는 중')).toHaveAttribute('data-state', 'now')
    expect(within(view).queryByTestId('batch-receipt')).not.toBeInTheDocument()
    expect(page.getByTestId('real-top-status')).toHaveTextContent('묶음 #1 받는 중')

    // 읽는 중 — 숫자는 progress 에서 나오고 jobs.total(불어나는 수)은 보이지 않는다
    now.line = statusBatch({
      stage: 'reading',
      entries: { pending: 0, received: 18, already_had: 0, excluded: 3, not_received: 0 },
      jobs: { total: 57, done: 55, failed: 0, blocked: 0, active: 2 },
      progress: { done: 7, total: 18 },
    })
    now.batch = batch({ status: 'reading', finishedAt: null, receipt: { ...receipt, readFailed: 1, readFailedLines: [] } })
    expect(await within(view).findByTestId('batch-reading')).toHaveTextContent('읽기가 끝난 자료 7 / 18')
    expect(within(view).getByText('읽는 중')).toHaveAttribute('data-state', 'now')
    expect(view).not.toHaveTextContent('57')
    expect(view).not.toHaveTextContent('55')
    expect(page.getByTestId('real-top-status')).toHaveTextContent('묶음 #1 읽는 중')
    expect(view).toHaveTextContent('이 창을 닫아도 서버가 끝까지 받습니다.')

    // 끝남 — 상태 응답에서 사라지면 묶음을 다시 받아 영수증을 보인다
    now.line = null
    now.batch = batch()
    const paper = await within(view).findByTestId('batch-receipt')
    expect(within(view).getByText('끝남')).toHaveAttribute('data-state', 'now')
    expect(within(paper).getByTestId('receipt-scanned')).toHaveTextContent('훑음21')
    expect(within(paper).getByTestId('receipt-not-received')).toHaveTextContent(
      '받지 않음30바이트 파일 1 · 운영체제·편집기 임시 파일 2',
    )
    expect(within(paper).getByTestId('receipt-received')).toHaveTextContent(
      '받음18새로 받았거나 바뀐 것 18 · 이미 있던 것 0',
    )
    expect(within(paper).getByTestId('receipt-read-failed')).toHaveTextContent(
      '이번에 새로 읽다가 실패4손상 1 · 암호 걸림 1 · 지원하지 않는 형식 2',
    )
    expect(within(paper).queryByTestId('receipt-excluded')).not.toBeInTheDocument()
    expect(within(paper).queryByTestId('receipt-mismatch')).not.toBeInTheDocument()
    expect(within(paper).queryByTestId('receipt-already-note')).not.toBeInTheDocument()
    expect(paper).toHaveTextContent("새로 받은 자료는 카테고리로 나뉩니다. 어떻게 나뉘었는지는 아래 '이제 할 수 있는 것'에서 봅니다.")
    expect(within(view).queryByTestId('batch-progress')).not.toBeInTheDocument()
    await waitFor(() => expect(page.getByTestId('real-top-status')).not.toHaveTextContent('묶음 #1'))

    const links = within(view).getByTestId('batch-links')
    expect(within(links).getByRole('link', { name: '이 묶음이 새로 들여온 자료 보기' })).toHaveAttribute(
      'href',
      `/organize/items?batchId=${BATCH_ID}`,
    )
    expect(within(links).getByRole('link', { name: '그 가운데 읽기 실패만 보기' })).toHaveAttribute(
      'href',
      `/organize/items?batchId=${BATCH_ID}&state=failed`,
    )
    // 찾기 · 카테고리로 가는 길은 '이제 할 수 있는 것'에 있고, 아래 링크 줄에는 다시 두지 않는다.
    expect(within(links).queryByRole('link', { name: '낱말로 찾기' })).not.toBeInTheDocument()
    expect(within(within(view).getByTestId('batch-next')).getByRole('link', { name: '찾기 열기' })).toHaveAttribute('href', '/search')
    expect(within(links).getByRole('link', { name: '다른 것 넣기' })).toHaveAttribute('href', '/ingest/drop')

    // 끝난 뒤에는 묶음을 더 묻지 않는다.
    const asked = now.batchCalls
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(now.batchCalls).toBe(asked)
    // 끝난 묶음의 단추는 되돌리기 하나뿐이다(멈춤 단추는 없다).
    expect(within(view).queryAllByRole('button').map((button) => button.textContent)).toEqual(['이 묶음 되돌리기'])
  })

  it('도는 동안 묶음 조회는 상태 조회보다 드물게 묻는다', async () => {
    const { now, handlers } = liveServer({
      line: statusBatch(),
      batch: batch({ status: 'receiving', finishedAt: null, receipt: EMPTY_RECEIPT }),
    })
    renderRealApp(AT, handlers, { statusMinMs: 20, statusMaxMs: 20, idleMs: 1000, batchMs: 400 })
    await page.findByTestId('batch-receiving')
    await waitFor(() => expect(now.statusCalls).toBeGreaterThanOrEqual(6))
    expect(now.batchCalls).toBeLessThanOrEqual(2)
  })

  it('읽을 것이 없으면 막대 없이 마무리 중이라고 알린다', async () => {
    const { handlers } = liveServer({
      line: statusBatch({ stage: 'reading', progress: { done: 0, total: 0 } }),
      batch: batch({ status: 'reading', finishedAt: null }),
    })
    renderRealApp(AT, handlers)
    expect(await page.findByTestId('batch-reading')).toHaveTextContent(
      '새로 읽을 자료가 없습니다. 마무리하는 중입니다.',
    )
    expect(page.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('읽기 숫자는 다 찼는데 작업이 남았으면 꽉 찬 막대 대신 남은 작업 수를 보인다', async () => {
    const { now, handlers } = liveServer({
      line: statusBatch({
        stage: 'reading',
        entries: { pending: 0, received: 3600, already_had: 0, excluded: 600, not_received: 0 },
        jobs: { total: 5000, done: 3818, failed: 0, blocked: 0, active: 1182 },
        progress: { done: 3600, total: 3600 },
      }),
      batch: batch({ status: 'reading', finishedAt: null }),
    })
    renderRealApp(AT, handlers)
    const view = await page.findByTestId('real-batch')
    const finishing = await within(view).findByTestId('batch-finishing')
    expect(finishing).toHaveTextContent(
      '읽기가 끝난 자료 3,600 / 3,600. 찾을 수 있게 낱말 색인을 만드는 등 마무리 작업이 남았습니다 — 남은 작업 1,182',
    )
    expect(within(view).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(view).queryByTestId('batch-reading')).not.toBeInTheDocument()
    expect(within(view).getByText('읽는 중')).toHaveAttribute('data-state', 'now')

    // 남은 작업 수는 상태 응답을 따라 줄어든다.
    now.line = { ...now.line!, jobs: { ...now.line!.jobs, active: 474 } }
    await waitFor(() => expect(within(view).getByTestId('batch-finishing')).toHaveTextContent('남은 작업 474'))
  })

  it('읽기 숫자가 다 찼고 남은 작업도 없으면(닫히는 틈) 막대를 그대로 보인다', async () => {
    const { handlers } = liveServer({
      line: statusBatch({
        stage: 'reading',
        jobs: { total: 20, done: 20, failed: 0, blocked: 0 },
        progress: { done: 18, total: 18 },
      }),
      batch: batch({ status: 'reading', finishedAt: null }),
    })
    renderRealApp(AT, handlers)
    expect(await page.findByTestId('batch-reading')).toHaveTextContent('읽기가 끝난 자료 18 / 18')
    expect(page.queryByTestId('batch-finishing')).not.toBeInTheDocument()
  })

  it('상태 응답에 이 묶음의 줄이 없으면 걸음만 보이고 퍼센트를 지어내지 않는다', async () => {
    const { handlers } = liveServer({ line: null, batch: batch({ status: 'reading', finishedAt: null }) })
    renderRealApp(AT, handlers)
    const view = await page.findByTestId('real-batch')
    expect(await within(view).findByText('읽는 중')).toHaveAttribute('data-state', 'now')
    expect(within(view).getByTestId('batch-progress')).toHaveTextContent('지금 걸음만 알 수 있습니다.')
    expect(page.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(view.textContent ?? '').not.toContain('%')
  })

  it('progress·jobs.active 칸이 없는 서버의 응답이면 막대 없이 걸음만 보이고 멈춤 판정을 하지 않는다', async () => {
    const old = statusBatch({ stage: 'reading', jobs: { total: 5, done: 5, failed: 0, blocked: 0 } })
    delete old.progress
    const { now, handlers } = liveServer({ line: old, batch: batch({ status: 'reading', finishedAt: null }) })
    renderRealApp(AT, handlers)
    const view = await page.findByTestId('real-batch')
    expect(await within(view).findByTestId('batch-progress')).toHaveTextContent(
      '이 서버는 읽기 진행 숫자를 알려 주지 않습니다.',
    )
    await waitFor(() => expect(now.statusCalls).toBeGreaterThanOrEqual(4))
    expect(within(view).queryByTestId('batch-stalled')).not.toBeInTheDocument()
  })

  it("jobs.active 가 0 인 답이 두 번 이어지면 '멈춤'과 지금까지의 숫자를 보인다", async () => {
    const stuck = statusBatch({
      stage: 'reading',
      entries: { pending: 0, received: 18, already_had: 0, excluded: 3, not_received: 0 },
      jobs: { total: 40, done: 37, failed: 2, blocked: 1, active: 0 },
      progress: { done: 10, total: 18 },
    })
    const { handlers } = liveServer({ line: stuck, batch: batch({ status: 'reading', finishedAt: null }) })
    renderRealApp(AT, handlers)
    const view = await page.findByTestId('real-batch')
    const stalled = await within(view).findByTestId('batch-stalled')
    expect(stalled).toHaveTextContent(
      '이 묶음은 끝나지 않고 멈춰 있습니다. 막힌 작업 1 · 실패한 작업 2. 지금까지 받은 것은 아래 숫자와 같습니다. 같은 수집 경로를 다시 받을 수 있습니다.',
    )
    const paper = within(view).getByTestId('batch-receipt')
    expect(within(paper).getByRole('heading', { level: 2 })).toHaveTextContent('지금까지')
    expect(within(paper).getByTestId('receipt-received')).toHaveTextContent('받음18')
    expect(within(view).queryByTestId('batch-progress')).not.toBeInTheDocument()
    expect(page.getByTestId('real-top-status')).toHaveTextContent('묶음 #1 멈춤')
  })

  it("받다가 멈춘 묶음: 아직 판정하지 않은 줄을 따로 보이고 '숫자가 맞지 않습니다'를 붙이지 않는다", async () => {
    // 훑음 21 = 받지 않음 3 + 받음 12 + 아직 판정하지 않은 것 6 — 끝나지 않은 묶음에서는 맞지 않는 것이 정상이다.
    const stuck = statusBatch({
      stage: 'receiving',
      entries: { pending: 6, received: 12, already_had: 0, excluded: 3, not_received: 0 },
      jobs: { total: 3, done: 1, failed: 1, blocked: 1, active: 0 },
      progress: { done: 15, total: 21 },
    })
    const partial = batch({ status: 'receiving', finishedAt: null, receipt: { ...receipt, received: 12, readFailed: 0, readFailedLines: [] } })
    const { handlers } = liveServer({ line: stuck, batch: partial })
    renderRealApp(AT, handlers)
    await page.findByTestId('batch-stalled')
    const paper = page.getByTestId('batch-receipt')
    expect(within(paper).getByTestId('receipt-scanned')).toHaveTextContent('훑음21')
    expect(within(paper).getByTestId('receipt-received')).toHaveTextContent('받음12')
    expect(within(paper).getByTestId('receipt-pending')).toHaveTextContent('아직 판정하지 않은 것6')
    expect(within(paper).queryByTestId('receipt-mismatch')).not.toBeInTheDocument()
  })

  it('멈춘 묶음만 남으면 상태를 느린 간격으로 묻는다(1초마다 묻지 않는다)', async () => {
    const stuck = statusBatch({
      stage: 'reading',
      jobs: { total: 40, done: 37, failed: 2, blocked: 1, active: 0 },
      progress: { done: 10, total: 18 },
    })
    const { now, handlers } = liveServer({ line: stuck, batch: batch({ status: 'reading', finishedAt: null }) })
    // 움직일 때 20ms, 멈췄을 때 500ms
    renderRealApp(AT, handlers, { statusMinMs: 20, statusMaxMs: 20, idleMs: 500, batchMs: 500 })
    await page.findByTestId('real-batch')
    await waitFor(() => expect(now.statusCalls).toBeGreaterThanOrEqual(1))
    const asked = now.statusCalls
    await new Promise((resolve) => setTimeout(resolve, 350))
    // 20ms 간격이면 이 사이에 열 번 넘게 묻는다.
    expect(now.statusCalls - asked).toBeLessThanOrEqual(1)
  })

  it('jobs.active 가 한 번만 0 이면(작업이 넘어가는 틈) 멈춤으로 보지 않는다', async () => {
    const gap = statusBatch({ stage: 'reading', jobs: { total: 4, done: 3, failed: 0, blocked: 0, active: 0 }, progress: { done: 1, total: 18 } })
    const { now, handlers } = liveServer({ line: gap, batch: batch({ status: 'reading', finishedAt: null }) })
    // 첫 답만 0, 그 뒤로는 움직인다.
    const flip = http.get(apiAt('/v1/status'), () => {
      now.statusCalls += 1
      const line = now.statusCalls === 1 ? gap : { ...gap, jobs: { ...gap.jobs, active: 1 } }
      return HttpResponse.json(status([line]))
    })
    renderRealApp(AT, [flip, ...handlers])
    await page.findByTestId('batch-reading')
    await waitFor(() => expect(now.statusCalls).toBeGreaterThanOrEqual(4))
    expect(page.queryByTestId('batch-stalled')).not.toBeInTheDocument()
  })

  it('다시 받은 묶음(새것 0): 읽기 실패 덧말을 붙이고, 묶음 링크 대신 수집 경로 링크를 준다', async () => {
    const again = batch({
      no: 2,
      receipt: { ...receipt, alreadyHad: 18, readFailed: 0, readFailedLines: [] },
    })
    renderRealApp(AT, [getJson('/v1/status', status()), getJson(`/batches/${BATCH_ID}`, again)])
    const paper = await page.findByTestId('batch-receipt')
    expect(within(paper).getByTestId('receipt-received')).toHaveTextContent(
      '새로 받았거나 바뀐 것 0 · 이미 있던 것 18',
    )
    const note = within(paper).getByTestId('receipt-already-note')
    expect(note).toHaveTextContent('이미 있던 자료의 읽기 결과는 이 숫자에 들어 있지 않습니다.')
    expect(within(note).getByRole('link')).toHaveAttribute('href', '/organize/items?state=failed')

    const links = page.getByTestId('batch-links')
    expect(within(links).queryByRole('link', { name: '이 묶음이 새로 들여온 자료 보기' })).not.toBeInTheDocument()
    expect(within(links).getByRole('link', { name: '이 수집 경로의 자료 보기' })).toHaveAttribute(
      'href',
      `/organize/items?sourceId=${SOURCE_ID}`,
    )
  })

  it('끝난 묶음의 영수증 숫자가 서로 맞지 않으면 고치지 않고 그대로 보이며 한 줄을 붙인다', async () => {
    const odd = batch({ receipt: { ...receipt, scanned: 25, excluded: 2, excludedLines: [{ key: 'x', label: '정리 규칙', count: 2 }] } })
    renderRealApp(AT, [getJson('/v1/status', status()), getJson(`/batches/${BATCH_ID}`, odd)])
    const paper = await page.findByTestId('batch-receipt')
    expect(within(paper).getByTestId('receipt-scanned')).toHaveTextContent('훑음25')
    expect(within(paper).getByTestId('receipt-mismatch')).toHaveTextContent('숫자가 서로 맞지 않습니다.')
    expect(within(paper).getByTestId('receipt-excluded')).toHaveTextContent('받은 뒤 정리에서 뺌2정리 규칙 2')
    expect(within(paper).queryByTestId('receipt-pending')).not.toBeInTheDocument()
  })

  it('없는 묶음(404)은 없다고 알린다', async () => {
    renderRealApp(AT, [
      getJson('/v1/status', status()),
      http.get(apiAt(`/batches/${BATCH_ID}`), () => HttpResponse.json({ message: '묶음을 찾지 못했습니다' }, { status: 404 })),
    ])
    expect(await page.findByText('없는 묶음입니다.')).toBeInTheDocument()
    expect(page.queryByTestId('batch-receipt')).not.toBeInTheDocument()
  })
})
