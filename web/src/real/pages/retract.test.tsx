import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { ActivityList } from '@/api/activity'
import type { BatchRevertPlan, RemovalNumbers, SourceDetachPlan } from '../api/retract'
import { BATCH_ID, SOURCE_ID, LOCATION, batch, batchList, sourceList, sourceView, status, statusBatch } from '../test/fixtures'
import { apiAt, fail, getJson, quietServer, renderRealApp } from '../test/render'

const numbers: RemovalNumbers = {
  itemsRemoved: 17,
  itemsRolledBack: 1,
  itemsHistoryOnly: 0,
  revisions: 18,
  indexed: 12,
  blobsDeleted: 16,
  blobBytes: 24_000,
  contentsKept: 2,
}

function revertPlan(over: Partial<BatchRevertPlan> = {}): BatchRevertPlan {
  return {
    batchId: BATCH_ID,
    batchNo: 1,
    label: 'library-docs/',
    sourceId: SOURCE_ID,
    allowed: true,
    reason: null,
    reverted: false,
    numbers,
    seenByLaterBatches: 0,
    ...over,
  }
}

function detachPlan(over: Partial<SourceDetachPlan> = {}): SourceDetachPlan {
  return {
    sourceId: SOURCE_ID,
    name: 'library-docs',
    location: LOCATION,
    received: true,
    batches: 1,
    items: 18,
    allowed: true,
    reason: null,
    numbers: { ...numbers, itemsRemoved: 18, itemsRolledBack: 0 },
    ...over,
  }
}

describe('묶음 되돌리기', () => {
  it('되돌리기를 누르면 사라지는 것을 숫자로 먼저 보이고, 한 번 더 눌러야 되돌린다', async () => {
    const now = { batch: batch(), reverts: 0, plans: 0 }
    renderRealApp(`/ingest/batches/${BATCH_ID}`, [
      ...quietServer(),
      http.get(apiAt(`/batches/${BATCH_ID}`), () => HttpResponse.json(now.batch)),
      http.get(apiAt(`/v1/batches/${BATCH_ID}/revert-plan`), () => {
        now.plans += 1
        return HttpResponse.json(revertPlan({ seenByLaterBatches: 3 }))
      }),
      http.post(apiAt(`/v1/batches/${BATCH_ID}/revert`), () => {
        now.reverts += 1
        now.batch = batch({ status: 'reverted' })
        return HttpResponse.json({ batchId: BATCH_ID, batchNo: 1, numbers })
      }),
    ])

    const view = await page.findByTestId('real-batch')
    // 누르기 전에는 숫자를 묻지 않는다.
    fireEvent.click(await within(view).findByRole('button', { name: '이 묶음 되돌리기' }))
    expect(now.reverts).toBe(0)
    const box = await within(view).findByTestId('batch-revert')
    const list = await within(box).findByTestId('removal-numbers')
    expect(list).toHaveTextContent('목록에서 사라지는 자료 17')
    expect(list).toHaveTextContent('앞선 내용으로 돌아가는 자료 1')
    expect(list).toHaveTextContent('찾기에서 빠지는 자료 12')
    expect(list).toHaveTextContent('보관소에서 지워지는 복사본 16개')
    expect(list).toHaveTextContent('다른 자료가 같은 내용을 쓰고 있어 보관소에 남는 것 2')
    expect(within(box).getByTestId('revert-later')).toHaveTextContent('3건은 뒤의 묶음이')
    expect(box).toHaveTextContent('넣은 자리의 원본 파일은 그대로 둡니다.')

    fireEvent.click(within(box).getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(now.reverts).toBe(1))
    expect(await within(view).findByTestId('batch-step')).toHaveTextContent('되돌린 묶음')
    // 되돌린 묶음에는 되돌리기 단추가 없고, 되돌리기 전의 영수증은 다시 볼 수 있다.
    await waitFor(() => expect(within(view).queryByRole('button', { name: '이 묶음 되돌리기' })).not.toBeInTheDocument())
    expect(within(view).getByTestId('batch-receipt')).toHaveTextContent('되돌리기 전의 영수증')
  })

  it('지금 받는 중이면 까닭만 보이고 되돌리기 단추를 그리지 않는다', async () => {
    renderRealApp(`/ingest/batches/${BATCH_ID}`, [
      ...quietServer(),
      getJson(`/batches/${BATCH_ID}`, batch()),
      getJson(
        `/v1/batches/${BATCH_ID}/revert-plan`,
        revertPlan({ allowed: false, reason: '지금 받는 중인 묶음이 있습니다(묶음 #2). 끝난 뒤에 할 수 있습니다.' }),
      ),
    ])
    const view = await page.findByTestId('real-batch')
    fireEvent.click(await within(view).findByRole('button', { name: '이 묶음 되돌리기' }))
    expect(await within(view).findByTestId('revert-blocked')).toHaveTextContent('지금 받는 중인 묶음이 있습니다(묶음 #2)')
    expect(within(view).queryByRole('button', { name: '되돌리기' })).not.toBeInTheDocument()
    expect(within(view).getByRole('button', { name: '그만두기' })).toBeInTheDocument()
  })
})

describe('걸음별 진행', () => {
  it('받기·읽기·색인을 한꺼번에 보이고, 위쪽 띠에 합친 퍼센트가 보인다', async () => {
    const line = statusBatch({
      stage: 'reading',
      label: 'library-docs/',
      entries: { pending: 0, received: 18, already_had: 0, excluded: 3, not_received: 0 },
      jobs: { total: 40, done: 30, failed: 0, blocked: 0, active: 4 },
      progress: { done: 18, total: 18 },
      steps: { receive: { done: 21, total: 21 }, read: { done: 18, total: 18 }, index: { done: 5, total: 12 } },
      percent: 86,
    })
    renderRealApp(`/ingest/batches/${BATCH_ID}`, [
      getJson('/v1/status', status([line])),
      getJson(`/batches/${BATCH_ID}`, batch({ status: 'reading', finishedAt: null })),
    ])
    const view = await page.findByTestId('real-batch')
    const bars = await within(view).findByTestId('batch-step-bars')
    // 읽기는 다 끝났지만 색인이 남아 전체가 다 차지 않는다.
    expect(within(bars).getByTestId('batch-percent')).toHaveTextContent('전체 86% · 남은 일 7')
    expect(within(bars).getByTestId('step-receive')).toHaveTextContent('21 / 21')
    expect(within(bars).getByTestId('step-read')).toHaveTextContent('18 / 18')
    expect(within(bars).getByTestId('step-index')).toHaveTextContent('5 / 12')
    expect(page.getByTestId('running-chip')).toHaveTextContent('묶음 #1 읽는 중 86%')
    // 도는 동안에는 되돌리기 단추가 없다.
    expect(within(view).queryByRole('button', { name: '이 묶음 되돌리기' })).not.toBeInTheDocument()
  })
})

describe('수집 경로 떼기', () => {
  it('받은 자료가 있는 경로는 남길지 함께 뺄지 숫자와 함께 묻는다', async () => {
    const now = { sources: sourceList(), body: null as unknown }
    renderRealApp('/ingest/sources', [
      ...quietServer(),
      http.get(apiAt('/sources'), () => HttpResponse.json(now.sources)),
      getJson(`/v1/sources/${SOURCE_ID}/detach-plan`, detachPlan()),
      http.post(apiAt(`/v1/sources/${SOURCE_ID}/detach`), async ({ request }) => {
        now.body = await request.json()
        now.sources = sourceList([])
        return HttpResponse.json({ sourceId: SOURCE_ID, removedItems: true, items: 18, numbers })
      }),
    ])
    const view = await page.findByTestId('real-sources')
    fireEvent.click(await within(view).findByRole('button', { name: '떼기' }))
    const box = await within(view).findByTestId(`detach-${SOURCE_ID}`)
    expect(await within(box).findByText('이 경로로 받은 자료가 18건 있습니다. 자료는 어떻게 할까요?')).toBeInTheDocument()
    expect(within(box).getByTestId('detach-remove-numbers')).toHaveTextContent(
      '자료 18건이 목록과 찾기에서 빠지고, 보관소의 복사본 16개',
    )
    expect(within(box).getByRole('button', { name: '자료는 남기고 경로만 떼기' })).toBeInTheDocument()
    expect(now.body).toBeNull()

    fireEvent.click(within(box).getByRole('button', { name: '자료도 함께 빼기' }))
    await waitFor(() => expect(now.body).toEqual({ items: 'remove' }))
    expect(await within(view).findByTestId('sources-notice')).toHaveTextContent(
      "'library-docs' 경로를 떼고 자료 18건을 함께 뺐습니다.",
    )
    expect(await within(view).findByText('아직 등록된 수집 경로가 없습니다.')).toBeInTheDocument()
  })

  it('받은 적이 없는 경로는 묻지 않고 바로 뗀다', async () => {
    const now = { sources: sourceList([sourceView({ lastReceivedAt: null, batchCount: 0 })]), body: null as unknown }
    renderRealApp('/ingest/sources', [
      ...quietServer(),
      http.get(apiAt('/sources'), () => HttpResponse.json(now.sources)),
      http.post(apiAt(`/v1/sources/${SOURCE_ID}/detach`), async ({ request }) => {
        now.body = await request.json()
        now.sources = sourceList([])
        return HttpResponse.json({ sourceId: SOURCE_ID, removedItems: false, items: 0, numbers })
      }),
    ])
    const view = await page.findByTestId('real-sources')
    fireEvent.click(await within(view).findByRole('button', { name: '떼기' }))
    await waitFor(() => expect(now.body).toEqual({}))
    expect(await within(view).findByTestId('sources-notice')).toHaveTextContent("'library-docs' 경로를 뗐습니다.")
  })

  it('서버가 거절하면 그 문장을 보인다', async () => {
    renderRealApp('/ingest/sources', [
      ...quietServer(),
      getJson('/sources', sourceList([sourceView({ lastReceivedAt: null, batchCount: 0 })])),
      http.post(apiAt(`/v1/sources/${SOURCE_ID}/detach`), () => fail(409, '이 수집 경로는 지금 받는 중입니다(묶음 #1). 끝난 뒤에 뗄 수 있습니다.')),
    ])
    const view = await page.findByTestId('real-sources')
    fireEvent.click(await within(view).findByRole('button', { name: '떼기' }))
    expect(await within(view).findByRole('alert')).toHaveTextContent('이 수집 경로는 지금 받는 중입니다(묶음 #1)')
  })
})

describe('활동 기록', () => {
  const activity: ActivityList = {
    tab: 'all',
    total: 2,
    counts: { all: 2, ingest: 1, llm: 0, outbound: 0 },
    rows: [
      {
        id: 'act_2',
        at: '2026-12-25T10:10:00+09:00',
        actor: { type: 'member', memberId: 'mem_owner' },
        kind: 'revert',
        text: '묶음 #1 library-docs/ 되돌림: 자료 17건을 물리고 1건을 앞선 판으로 되돌림',
        itemCount: 18,
        undoable: false,
        undone: false,
        detail: null,
        refs: { batchId: BATCH_ID },
        outbound: false,
      },
      {
        id: 'act_1',
        at: '2026-12-25T10:02:30+09:00',
        actor: { type: 'auto' },
        kind: 'ingest',
        text: '묶음 #1 library-docs/: 훑음 21 · 받지 않음 3 · 받음 18',
        itemCount: 18,
        undoable: false,
        undone: true,
        detail: null,
        refs: { batchId: BATCH_ID },
        outbound: false,
      },
    ] as unknown as ActivityList['rows'],
  }
  const members = { members: [{ id: 'mem_owner', name: '김가상' }], currentMemberId: 'mem_owner', team: false, roles: [] }

  it('누가·언제·무엇을 했는지 보이고, 묶음 줄에서 영수증으로 간다', async () => {
    renderRealApp('/activity', [...quietServer(), getJson('/activity', activity), getJson('/members', members)])
    const view = await page.findByTestId('real-activity')
    const rows = await within(view).findByTestId('activity-rows')
    const first = within(rows).getByTestId('activity-act_2')
    await waitFor(() => expect(first).toHaveTextContent('김가상'))
    expect(first).toHaveTextContent('되돌리기')
    expect(first).toHaveTextContent('12월 25일 10:10')
    const second = within(rows).getByTestId('activity-act_1')
    expect(second).toHaveTextContent('자동')
    expect(second).toHaveTextContent('되돌림')
    expect(within(second).getByRole('link', { name: '영수증 보기' })).toHaveAttribute('href', `/ingest/batches/${BATCH_ID}`)
    // 메뉴에 제 자리가 있다.
    expect(within(page.getByTestId('real-menu')).getByRole('link', { name: '활동 기록' })).toHaveAttribute('href', '/activity')
  })

  it("'넣은 묶음'에서 묶음 목록을 보고 영수증을 다시 연다", async () => {
    renderRealApp('/activity?view=batches', [
      ...quietServer(),
      getJson('/batches', batchList([batch(), batch({ id: 'bat_old' as never, no: 2, status: 'reverted' })])),
    ])
    const view = await page.findByTestId('real-activity')
    const rows = await within(view).findByTestId('batch-rows')
    const done = within(rows).getByTestId(`batch-row-${BATCH_ID}`)
    expect(done).toHaveTextContent('#1')
    expect(done).toHaveTextContent('끝남')
    expect(within(done).getByRole('link', { name: '영수증' })).toHaveAttribute('href', `/ingest/batches/${BATCH_ID}`)
    expect(within(rows).getByTestId('batch-row-bat_old')).toHaveTextContent('되돌림')
  })
})
