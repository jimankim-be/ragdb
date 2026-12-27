/**
 * 대기열(표를 다루는 쪽)의 시험 — 일꾼 없이, 고정한 시계로 돌립니다.
 * 시험 자료의 낱말은 가상의 도서관 대출 관리 시스템 것입니다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'kysely'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BatchId, JobId, WorkspaceId } from '@ragdb/contract'
import { unwrap, type JobProgress, type LeaseOptions, type NewJob, type Scope } from '@ragdb/core'
import { openStore, type JobTable, type Store } from '@ragdb/store'
import { createTempHome, openTestStore, type TempHome, type TestStore } from '@ragdb/testkit'
import { PART, createJobQueue, retryDelayMs, type SqliteJobQueue } from './index.ts'
import { QUEUE_INTERNALS } from './queue.ts'

let temp: TempHome
let t: TestStore
let queue: SqliteJobQueue
let scope: Scope
const extraStores: Store[] = []

const RETRY = { retryBaseMs: 1_000, retryMaxMs: 8_000 }

function worker(workerId: string, over: Partial<LeaseOptions> = {}): LeaseOptions {
  return { workerId, executor: 'node', capabilities: [], kinds: ['loan_checkout', 'late_fee_calc', 'reserve_notice', 'loan_form_read'], ...over }
}

function checkout(memberNo: number, over: Partial<NewJob> = {}): NewJob {
  return { kind: 'loan_checkout', payload: { memberNo, title: '대출 처리' }, ...over }
}

async function rowOf(id: JobId): Promise<JobTable> {
  return t.store.db.selectFrom('job').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
}

async function allRows(): Promise<JobTable[]> {
  return t.store.db.selectFrom('job').selectAll().orderBy('id').execute()
}

beforeEach(async () => {
  temp = await createTempHome('ragdb-jobs-queue-')
  t = await openTestStore({ home: temp.home })
  scope = t.scope
  queue = createJobQueue({ store: t.store, clock: t.clock, ids: t.ids, tuning: RETRY })
})

afterEach(async () => {
  for (const store of extraStores.splice(0)) await store.close()
  await t.cleanup()
  await temp.cleanup()
})

describe('부품 표지', () => {
  it('구현됨으로 알립니다', () => {
    expect(PART).toEqual({ name: 'jobs', label: '작업 대기열과 일꾼', implemented: true })
  })
})

describe('넣기', () => {
  it('주지 않은 칸은 기본값으로 채우고 넣은 순서대로 ID 를 돌려줍니다', async () => {
    const result = unwrap(await queue.enqueue(scope, [checkout(1), checkout(2, { priority: 5, maxAttempts: 2, timeoutMs: 500, capability: 'extractor:hwp', grade: 'local', executor: 'python' })]))
    expect(result.enqueued).toBe(2)
    expect(result.deduped).toBe(0)
    expect(result.ids).toHaveLength(2)
    const first = await rowOf(result.ids[0] as JobId)
    expect(first).toMatchObject({
      workspace_id: scope.workspaceId,
      kind: 'loan_checkout',
      status: 'queued',
      priority: 0,
      attempts: 0,
      max_attempts: 3,
      run_after: t.clock.now(),
      executor: 'node',
      capability: null,
      grade: 'none',
      timeout_ms: 60_000,
      batch_id: null,
      dedupe_key: null,
      lease_owner: null,
      finished_at: null,
    })
    expect(JSON.parse(first.payload_json)).toEqual({ memberNo: 1, title: '대출 처리' })
    expect(first.id.startsWith('job_')).toBe(true)
    const second = await rowOf(result.ids[1] as JobId)
    expect(second).toMatchObject({ priority: 5, max_attempts: 2, timeout_ms: 500, capability: 'extractor:hwp', grade: 'local', executor: 'python' })
  })

  it('같은 겹침 방지 키로 두 번 넣으면 한 줄입니다', async () => {
    const once = unwrap(await queue.enqueue(scope, [checkout(7, { dedupeKey: 'loan_checkout:회원7:도서31' })]))
    const twice = unwrap(await queue.enqueue(scope, [checkout(7, { dedupeKey: 'loan_checkout:회원7:도서31' })]))
    expect(once).toMatchObject({ enqueued: 1, deduped: 0 })
    expect(twice).toMatchObject({ enqueued: 0, deduped: 1 })
    expect(twice.ids).toEqual(once.ids)
    expect(await allRows()).toHaveLength(1)
  })

  it('한 번에 넣은 작업들 안에서 같은 키가 겹쳐도 한 줄입니다', async () => {
    const result = unwrap(await queue.enqueue(scope, [checkout(1, { dedupeKey: '연체료:회원1' }), checkout(1, { dedupeKey: '연체료:회원1' }), checkout(2, { dedupeKey: '연체료:회원2' })]))
    expect(result).toMatchObject({ enqueued: 2, deduped: 1 })
    expect(result.ids[0]).toBe(result.ids[1])
    expect(await allRows()).toHaveLength(2)
  })

  it('끝난(done) 줄과 같은 키로 다시 넣어도 다시 돌리지 않습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { dedupeKey: '반납:도서31' })]))
    const [job] = unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.complete(scope, job!.id, '일꾼-가', { status: 'done', result: { returned: true } }))
    const again = unwrap(await queue.enqueue(scope, [checkout(1, { dedupeKey: '반납:도서31' })]))
    expect(again).toMatchObject({ enqueued: 0, deduped: 1 })
    expect((await rowOf(ids[0] as JobId)).status).toBe('done')
  })

  it('실패·취소로 끝난 줄과 같은 키로 다시 넣으면 그 줄을 되살립니다(줄은 여전히 하나)', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { dedupeKey: '예약:도서9', maxAttempts: 1 })]))
    const [job] = unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.complete(scope, job!.id, '일꾼-가', { status: 'failed', error: { kind: 'external', message: '예약 대장을 읽지 못함' }, retryable: true }))
    expect((await rowOf(ids[0] as JobId)).status).toBe('failed')

    const again = unwrap(await queue.enqueue(scope, [checkout(2, { dedupeKey: '예약:도서9', maxAttempts: 2 })]))
    expect(again).toMatchObject({ enqueued: 1, deduped: 0, ids })
    const revived = await rowOf(ids[0] as JobId)
    expect(revived).toMatchObject({ status: 'queued', attempts: 0, max_attempts: 2, error_kind: null, error_message: null, finished_at: null })
    expect(JSON.parse(revived.payload_json)).toMatchObject({ memberNo: 2 })
    expect(await allRows()).toHaveLength(1)
  })

  it('틀린 작업이 하나라도 있으면 아무것도 넣지 않고 invalid_input 을 돌려줍니다', async () => {
    const bad: NewJob[] = [checkout(1), { kind: '', payload: {} }]
    const result = await queue.enqueue(scope, bad)
    expect(result).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await queue.enqueue(scope, [checkout(1, { maxAttempts: 0 })])).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await queue.enqueue(scope, [checkout(1, { timeoutMs: -5 })])).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await queue.enqueue(scope, [{ kind: 'loan_checkout', payload: [] as never }])).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await allRows()).toHaveLength(0)
  })
})

describe('집기(빌림)', () => {
  it('우선순위가 높은 것부터, 같은 우선순위에서는 넣은 순서대로 집습니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [checkout(1, { priority: 10 }), checkout(2, { priority: 30 }), checkout(3, { priority: 10 }), checkout(4, { priority: 40 }), checkout(5, { priority: 30 })]),
    )
    const order: JobId[] = []
    for (;;) {
      const leased = unwrap(await queue.lease(scope, worker('일꾼-가')))
      if (leased.length === 0) break
      order.push(leased[0]!.id)
    }
    expect(order).toEqual([ids[3], ids[1], ids[4], ids[0], ids[2]])
  })

  it('한 번에 여러 줄을 집을 때도 우선순위 층을 넘어 순서를 지킵니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { priority: 1 }), checkout(2, { priority: 2 }), checkout(3, { priority: 2 }), checkout(4, { priority: 3 })]))
    const leased = unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 3 })))
    expect(leased.map((job) => job.id)).toEqual([ids[3], ids[1], ids[2]])
  })

  it('빌린 줄에 일꾼 이름·만료 시각을 적고 시도 횟수를 올립니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { timeoutMs: 700, maxAttempts: 4 })]))
    const [job] = unwrap(await queue.lease(scope, worker('일꾼-가', { leaseMs: 5_000 })))
    expect(job).toEqual({
      id: ids[0],
      kind: 'loan_checkout',
      payload: { memberNo: 1, title: '대출 처리' },
      batchId: null,
      attempt: 1,
      maxAttempts: 4,
      timeoutMs: 700,
      leaseExpiresAt: t.clock.now() + 5_000,
    })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'leased', attempts: 1, lease_owner: '일꾼-가', lease_expires_at: t.clock.now() + 5_000, heartbeat_at: t.clock.now() })
  })

  it('이미 빌려 간 줄은 다른 일꾼이 집지 못합니다', async () => {
    unwrap(await queue.enqueue(scope, [checkout(1)]))
    expect(unwrap(await queue.lease(scope, worker('일꾼-가')))).toHaveLength(1)
    expect(unwrap(await queue.lease(scope, worker('일꾼-나')))).toHaveLength(0)
  })

  it('두 연결이 동시에 집어도 같은 줄을 둘이 빌리지 않습니다', async () => {
    const jobs = Array.from({ length: 60 }, (_, index) => checkout(index))
    unwrap(await queue.enqueue(scope, jobs))
    const other = await openStore(temp.home)
    extraStores.push(other)
    const otherQueue = createJobQueue({ store: other, clock: t.clock, ids: t.ids })
    const seen: JobId[] = []
    const drainWith = async (q: SqliteJobQueue, workerId: string): Promise<void> => {
      for (;;) {
        const leased = unwrap(await q.lease(scope, worker(workerId, { limit: 2 })))
        if (leased.length === 0) return
        for (const job of leased) seen.push(job.id)
      }
    }
    await Promise.all([drainWith(queue, '일꾼-가'), drainWith(otherQueue, '일꾼-나'), drainWith(queue, '일꾼-다')])
    expect(seen).toHaveLength(60)
    expect(new Set(seen).size).toBe(60)
  })

  it('run_after 가 지나지 않은 줄은 집지 않습니다', async () => {
    unwrap(await queue.enqueue(scope, [checkout(1, { runAfter: t.clock.now() + 1_000 })]))
    expect(unwrap(await queue.lease(scope, worker('일꾼-가')))).toHaveLength(0)
    t.clock.tick(1_000)
    expect(unwrap(await queue.lease(scope, worker('일꾼-가')))).toHaveLength(1)
  })

  it('처리기가 없는 종류, 다른 실행 주체, 능력이 없는 줄은 집지 않습니다', async () => {
    unwrap(
      await queue.enqueue(scope, [
        { kind: 'member_grade_sync', payload: {} },
        checkout(1, { executor: 'python' }),
        { kind: 'loan_form_read', payload: { file: '대출 신청서.hwp' }, capability: 'extractor:hwp' },
      ]),
    )
    expect(unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10 })))).toHaveLength(0)
    expect(unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10, kinds: [] })))).toHaveLength(0)
    const withCapability = unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10, capabilities: ['extractor:pdf', 'extractor:hwp'] })))
    expect(withCapability.map((job) => job.kind)).toEqual(['loan_form_read'])
    const python = unwrap(await queue.lease(scope, worker('파이썬-가', { limit: 10, executor: 'python' })))
    expect(python.map((job) => job.kind)).toEqual(['loan_checkout'])
  })

  it('묶음을 주면 그 묶음의 줄만 집습니다', async () => {
    const a = await t.seed.batch({ label: '대출 대장 1월' })
    const b = await t.seed.batch({ label: '대출 대장 2월' })
    unwrap(await queue.enqueue(scope, [checkout(1, { batchId: a.id }), checkout(2, { batchId: b.id }), checkout(3)]))
    const leased = unwrap(await queue.lease(scope, { ...worker('일꾼-가', { limit: 10 }), batchId: b.id }))
    expect(leased.map((job) => job.batchId)).toEqual([b.id])
  })

  it('다른 작업 공간의 줄은 집지도 세지도 않습니다', async () => {
    const otherWs = 'ws_다른도서관' as WorkspaceId
    await t.store.write(async (trx) => {
      await trx.insertInto('workspace').values({ id: otherWs, name: '다른 도서관', created_at: t.clock.now() }).execute()
    })
    const otherScope: Scope = { ...scope, workspaceId: otherWs }
    unwrap(await queue.enqueue(otherScope, [checkout(99, { dedupeKey: '같은 키' })]))
    unwrap(await queue.enqueue(scope, [checkout(1, { dedupeKey: '같은 키' })]))
    expect(await allRows()).toHaveLength(2)

    const mine = unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10 })))
    expect(mine).toHaveLength(1)
    expect(mine[0]!.payload.memberNo).toBe(1)
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 1, leased: 1 })
    expect(unwrap(await queue.progress(otherScope))).toMatchObject({ total: 1, queued: 1 })
    // 다른 작업 공간의 Scope 로는 이 작업을 끝낼 수 없습니다.
    expect(await queue.complete(otherScope, mine[0]!.id, '일꾼-가', { status: 'done' })).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    expect(await queue.heartbeat(otherScope, mine[0]!.id, '일꾼-가', 1_000)).toMatchObject({ status: 'failed', error: { kind: 'conflict' } })
  })
})

describe('살아 있음 알림', () => {
  it('빌림 만료를 늦춥니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    unwrap(await queue.lease(scope, worker('일꾼-가', { leaseMs: 1_000 })))
    t.clock.tick(800)
    unwrap(await queue.heartbeat(scope, ids[0] as JobId, '일꾼-가', 1_000))
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ lease_expires_at: t.clock.now() + 1_000, heartbeat_at: t.clock.now() })
    t.clock.tick(800)
    // 처음 빌림(1초)은 지났지만 늘렸으므로 만료되지 않았습니다.
    expect(unwrap(await queue.recoverExpired(scope))).toEqual({ requeued: 0, failed: 0 })
  })

  it('빌리지 않은 일꾼의 알림은 conflict 입니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(await queue.heartbeat(scope, ids[0] as JobId, '일꾼-나', 1_000)).toMatchObject({ status: 'failed', error: { kind: 'conflict' } })
  })
})

describe('결과 적기', () => {
  it('끝난 결과는 한 번만 적힙니다(두 번째 적기는 conflict 이고 아무것도 바꾸지 않습니다)', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    const id = ids[0] as JobId
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    t.clock.tick(50)
    expect(unwrap(await queue.complete(scope, id, '일꾼-가', { status: 'done', result: { receipt: '대출 영수증 1' } }))).toEqual({ status: 'done' })
    const first = await rowOf(id)
    expect(first).toMatchObject({ status: 'done', result_json: '{"receipt":"대출 영수증 1"}', finished_at: t.clock.now(), lease_owner: null, lease_expires_at: null })

    t.clock.tick(50)
    const second = await queue.complete(scope, id, '일꾼-가', { status: 'done', result: { receipt: '대출 영수증 2' } })
    expect(second).toMatchObject({ status: 'failed', error: { kind: 'conflict', detail: { status: 'done' } } })
    expect(await rowOf(id)).toEqual(first)
  })

  it('빌리지 않은 일꾼의 결과는 적지 않습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(await queue.complete(scope, ids[0] as JobId, '일꾼-나', { status: 'done' })).toMatchObject({ status: 'failed', error: { kind: 'conflict' } })
    expect((await rowOf(ids[0] as JobId)).status).toBe('leased')
    expect(await queue.complete(scope, 'job_없는작업' as JobId, '일꾼-가', { status: 'done' })).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
  })

  it('이어서 넣을 작업은 같은 트랜잭션에서 들어가고, 묶음을 적지 않았으면 앞 작업의 묶음을 물려받습니다', async () => {
    const batch = await t.seed.batch({ label: '예약 대장' })
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'reserve_notice', payload: { title: '예약 알림' }, batchId: batch.id }]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(
      await queue.complete(scope, ids[0] as JobId, '일꾼-가', {
        status: 'done',
        next: [checkout(1, { dedupeKey: '이음:1' }), checkout(2, { dedupeKey: '이음:1' }), checkout(3, { batchId: null })],
      }),
    )
    const rows = await allRows()
    expect(rows).toHaveLength(3)
    const followers = rows.filter((row) => row.kind === 'loan_checkout')
    expect(followers.map((row) => row.batch_id).sort()).toEqual([batch.id, null].sort())
    expect(followers.every((row) => row.status === 'queued')).toBe(true)
  })

  it('이어서 넣을 작업이 틀렸으면 끝남으로 적지 않고 실패로 적습니다(반쯤 적히지 않습니다)', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'reserve_notice', payload: {} }]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    const result = unwrap(await queue.complete(scope, ids[0] as JobId, '일꾼-가', { status: 'done', next: [checkout(1), { kind: '', payload: {} }] }))
    expect(result).toEqual({ status: 'failed' })
    const rows = await allRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'failed', error_kind: 'internal' })
  })

  it('실패하면 간격을 늘려 가며 대기로 돌리고, 정한 횟수를 채우면 failed 가 됩니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'late_fee_calc', payload: { overdueDays: 3 }, maxAttempts: 3 }]))
    const id = ids[0] as JobId
    const failure = { status: 'failed', error: { kind: 'external', message: '연체료 규칙을 읽지 못함' }, retryable: true } as const
    const delays: number[] = []
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const [job] = unwrap(await queue.lease(scope, worker('일꾼-가')))
      expect(job?.attempt).toBe(attempt)
      const result = unwrap(await queue.complete(scope, id, '일꾼-가', failure))
      const row = await rowOf(id)
      if (attempt < 3) {
        expect(result).toEqual({ status: 'queued' })
        expect(row).toMatchObject({ status: 'queued', attempts: attempt, error_kind: 'external', error_message: '연체료 규칙을 읽지 못함', lease_owner: null, finished_at: null })
        delays.push(row.run_after - t.clock.now())
        // 간격이 지나기 전에는 집히지 않습니다.
        expect(unwrap(await queue.lease(scope, worker('일꾼-가')))).toHaveLength(0)
        t.clock.set(row.run_after)
      } else {
        expect(result).toEqual({ status: 'failed' })
        expect(row).toMatchObject({ status: 'failed', attempts: 3, error_kind: 'external', finished_at: t.clock.now() })
      }
    }
    expect(delays).toEqual([1_000, 2_000])
    expect(unwrap(await queue.lease(scope, worker('일꾼-가')))).toHaveLength(0)
  })

  it('다시 시도 간격은 두 배씩 늘고 상한에서 멈춥니다', () => {
    expect([1, 2, 3, 4, 5, 6].map((attempts) => retryDelayMs(attempts, RETRY))).toEqual([1_000, 2_000, 4_000, 8_000, 8_000, 8_000])
  })

  it('다시 시도할 수 없는 실패는 바로 failed 가 됩니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'late_fee_calc', payload: {}, maxAttempts: 5 }]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(unwrap(await queue.complete(scope, ids[0] as JobId, '일꾼-가', { status: 'failed', error: { kind: 'corrupt', message: '대출 대장이 손상됨' }, retryable: false }))).toEqual({ status: 'failed' })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', attempts: 1, error_kind: 'corrupt' })
  })

  it('JobOutcome 이 아닌 값은 failed(internal)로 적습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(unwrap(await queue.complete(scope, ids[0] as JobId, '일꾼-가', '끝' as never))).toEqual({ status: 'failed' })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', error_kind: 'internal' })
  })
})

describe('막힘과 풀림', () => {
  it('처리기가 돌려준 막힘은 시도로 세지 않고, 같은 needs 로 풀면 대기로 돌아옵니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'loan_form_read', payload: { file: '대출 신청서.hwp' } }, { kind: 'loan_form_read', payload: { file: '회원 가입서.hwp' } }]))
    for (const id of ids) {
      unwrap(await queue.lease(scope, worker('일꾼-가')))
      const needs = id === ids[0] ? 'extractor:hwp' : 'extractor:ocr'
      expect(unwrap(await queue.complete(scope, id, '일꾼-가', { status: 'blocked', reason: '읽기 처리기가 없습니다', needs }))).toEqual({ status: 'blocked' })
    }
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'blocked', attempts: 0, blocked_reason: '읽기 처리기가 없습니다', blocked_needs: 'extractor:hwp', lease_owner: null })
    expect(unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10 })))).toHaveLength(0)

    expect(unwrap(await queue.unblock(scope, 'extractor:hwp'))).toEqual({ requeued: 1 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'queued', blocked_reason: null, blocked_needs: null })
    expect((await rowOf(ids[1] as JobId)).status).toBe('blocked')
    expect(unwrap(await queue.unblock(scope, 'extractor:hwp'))).toEqual({ requeued: 0 })
  })

  it('능력이 없는 작업은 blocked 로 남고, 능력을 등록하면(unblock) 풀려 집힙니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [
        { kind: 'loan_form_read', payload: { file: '대출 신청서.hwp' }, capability: 'extractor:hwp' },
        checkout(1),
        { kind: 'member_grade_sync', payload: { memberGrade: 'gold' } },
      ]),
    )
    const mine = { executor: 'node' as const, kinds: ['loan_checkout', 'loan_form_read'], capabilities: [] }
    const blocked = unwrap(await queue[QUEUE_INTERNALS].blockUnrunnable(scope, mine))
    expect(blocked.more).toBe(false)
    expect(blocked.blocked).toEqual([
      { id: ids[0], kind: 'loan_form_read', needs: 'extractor:hwp' },
      { id: ids[2], kind: 'member_grade_sync', needs: 'handler:member_grade_sync' },
    ])
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'blocked', blocked_needs: 'extractor:hwp', attempts: 0 })
    expect(await rowOf(ids[2] as JobId)).toMatchObject({ status: 'blocked', blocked_needs: 'handler:member_grade_sync', blocked_reason: '처리기가 없는 작업 종류입니다: member_grade_sync' })
    // 돌릴 수 있는 줄은 그대로 대기입니다.
    expect((await rowOf(ids[1] as JobId)).status).toBe('queued')

    expect(unwrap(await queue.unblock(scope, 'extractor:hwp'))).toEqual({ requeued: 1 })
    const leased = unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10, capabilities: ['extractor:hwp'] })))
    expect(leased.map((job) => job.id).sort()).toEqual([ids[0], ids[1]].sort())
  })

  it('멈춘 묶음의 줄은 막힘으로 옮기지 않습니다', async () => {
    const batch = await t.seed.batch({ label: '회원 등급 대장' })
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'member_grade_sync', payload: {}, batchId: batch.id }]))
    unwrap(await queue.pauseBatch(scope, batch.id))
    expect(unwrap(await queue[QUEUE_INTERNALS].blockUnrunnable(scope, { executor: 'node', kinds: ['loan_checkout'], capabilities: [] })).blocked).toEqual([])
    expect((await rowOf(ids[0] as JobId)).status).toBe('queued')
  })
})

describe('만료된 빌림 되돌리기', () => {
  it('만료된 빌림만 대기로 돌리고, 뒤늦게 온 옛 일꾼의 결과는 적지 않습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1), checkout(2)]))
    unwrap(await queue.lease(scope, worker('사라진-일꾼', { leaseMs: 1_000 })))
    t.clock.tick(600)
    unwrap(await queue.lease(scope, worker('산-일꾼', { leaseMs: 1_000 })))
    t.clock.tick(400)
    expect(unwrap(await queue.recoverExpired(scope))).toEqual({ requeued: 1, failed: 0 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'queued', attempts: 1, lease_owner: null, lease_expires_at: null })
    expect(await rowOf(ids[1] as JobId)).toMatchObject({ status: 'leased', lease_owner: '산-일꾼' })

    const [again] = unwrap(await queue.lease(scope, worker('새-일꾼')))
    expect(again).toMatchObject({ id: ids[0], attempt: 2 })
    // 사라진 줄 알았던 일꾼이 뒤늦게 결과를 적으려 합니다.
    expect(await queue.complete(scope, ids[0] as JobId, '사라진-일꾼', { status: 'done', result: { by: '옛 일꾼' } })).toMatchObject({ status: 'failed', error: { kind: 'conflict' } })
    unwrap(await queue.complete(scope, ids[0] as JobId, '새-일꾼', { status: 'done', result: { by: '새 일꾼' } }))
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'done', result_json: '{"by":"새 일꾼"}', attempts: 2 })
  })

  it('시도 한도에 닿은 줄은 대기로 돌리지 않고 failed(timeout)로 적습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { maxAttempts: 1 })]))
    unwrap(await queue.lease(scope, worker('사라진-일꾼', { leaseMs: 1_000 })))
    t.clock.tick(1_000)
    expect(unwrap(await queue.recoverExpired(scope))).toEqual({ requeued: 0, failed: 1 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', error_kind: 'timeout', attempts: 1, finished_at: t.clock.now() })
  })

  it('우리가 멈춘 일꾼의 줄은 시도 횟수를 세지 않고 대기로 돌립니다(release)', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1)]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(unwrap(await queue[QUEUE_INTERNALS].release(scope, ids[0] as JobId, '일꾼-나'))).toEqual({ released: false })
    expect(unwrap(await queue[QUEUE_INTERNALS].release(scope, ids[0] as JobId, '일꾼-가'))).toEqual({ released: true })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'queued', attempts: 0, lease_owner: null })
  })
})

describe('묶음 멈춤 · 이어 하기 · 취소', () => {
  let batch: BatchId
  let other: BatchId

  beforeEach(async () => {
    batch = (await t.seed.batch({ label: '대출 대장' })).id
    other = (await t.seed.batch({ label: '반납 대장' })).id
  })

  it('멈춘 묶음의 작업은 집히지 않다가 이어 하기 뒤에 집힙니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { batchId: batch }), checkout(2, { batchId: other }), checkout(3)]))
    unwrap(await queue.pauseBatch(scope, batch))
    expect((await t.store.db.selectFrom('batch').select('paused_at').where('id', '=', batch).executeTakeFirstOrThrow()).paused_at).toBe(t.clock.now())
    const leased = unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10 })))
    expect(leased.map((job) => job.id).sort()).toEqual([ids[1], ids[2]].sort())
    expect((await rowOf(ids[0] as JobId)).status).toBe('queued')
    expect(unwrap(await queue[QUEUE_INTERNALS].pendingWork(scope, { executor: 'node' }))).toMatchObject({ ready: 0, waiting: 0, leased: 2 })

    unwrap(await queue.resumeBatch(scope, batch))
    expect((await t.store.db.selectFrom('batch').select('paused_at').where('id', '=', batch).executeTakeFirstOrThrow()).paused_at).toBeNull()
    expect(unwrap(await queue.lease(scope, worker('일꾼-가', { limit: 10 }))).map((job) => job.id)).toEqual([ids[0]])
  })

  it('멈춤과 이어 하기는 거듭 불러도 같고, 없는 묶음은 not_found 입니다', async () => {
    unwrap(await queue.pauseBatch(scope, batch))
    const pausedAt = t.clock.now()
    t.clock.tick(500)
    unwrap(await queue.pauseBatch(scope, batch))
    expect((await t.store.db.selectFrom('batch').select('paused_at').where('id', '=', batch).executeTakeFirstOrThrow()).paused_at).toBe(pausedAt)
    unwrap(await queue.resumeBatch(scope, batch))
    unwrap(await queue.resumeBatch(scope, batch))
    const missing = 'bat_없는묶음' as BatchId
    expect(await queue.pauseBatch(scope, missing)).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    expect(await queue.resumeBatch(scope, missing)).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    expect(await queue.cancelBatch(scope, missing)).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
  })

  it('취소하면 그 묶음의 끝나지 않은 줄만 cancelled 가 되고, 돌던 일꾼의 결과는 적히지 않습니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [checkout(1, { batchId: batch, priority: 9 }), checkout(2, { batchId: batch, priority: 8 }), checkout(3, { batchId: batch }), checkout(4, { batchId: batch }), checkout(5, { batchId: other })]),
    )
    // 1번은 끝남, 2번은 도는 중, 3번은 막힘, 4번은 대기.
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.complete(scope, ids[0] as JobId, '일꾼-가', { status: 'done' }))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.lease(scope, { ...worker('일꾼-나'), batchId: batch }))
    unwrap(await queue.complete(scope, ids[2] as JobId, '일꾼-나', { status: 'blocked', reason: '막힘', needs: 'x' }))

    expect(unwrap(await queue.cancelBatch(scope, batch))).toEqual({ cancelled: 3 })
    const statuses = Object.fromEntries((await allRows()).map((row) => [row.id, row.status]))
    expect(statuses).toEqual({ [ids[0] as string]: 'done', [ids[1] as string]: 'cancelled', [ids[2] as string]: 'cancelled', [ids[3] as string]: 'cancelled', [ids[4] as string]: 'queued' })
    expect(await queue.complete(scope, ids[1] as JobId, '일꾼-가', { status: 'done', result: { late: true } })).toMatchObject({ status: 'failed', error: { kind: 'conflict', detail: { status: 'cancelled' } } })
    expect(await rowOf(ids[1] as JobId)).toMatchObject({ status: 'cancelled', result_json: null })
    expect(await queue.heartbeat(scope, ids[1] as JobId, '일꾼-가', 1_000)).toMatchObject({ status: 'failed', error: { kind: 'conflict' } })
  })
})

describe('진행 세기', () => {
  async function countedFromTable(batchId?: BatchId): Promise<JobProgress> {
    const rows = await sql<{ status: string; n: number }>`
      select status, count(*) as n from job
      where workspace_id = ${scope.workspaceId} ${batchId === undefined ? sql`` : sql`and batch_id = ${batchId}`}
      group by status
    `.execute(t.store.db)
    const of = (status: string): number => Number(rows.rows.find((row) => row.status === status)?.n ?? 0)
    return {
      total: rows.rows.reduce((sum, row) => sum + Number(row.n), 0),
      queued: of('queued'),
      leased: of('leased'),
      done: of('done'),
      failed: of('failed'),
      blocked: of('blocked'),
      awaitingApproval: of('awaiting_approval'),
      cancelled: of('cancelled'),
    }
  }

  it('진행 값(done/total)이 표를 센 값과 같습니다(작업 공간 전체와 묶음별)', async () => {
    const a = (await t.seed.batch({ label: '대출 대장' })).id
    const b = (await t.seed.batch({ label: '반납 대장' })).id
    unwrap(await queue.enqueue(scope, [...Array.from({ length: 12 }, (_, index) => checkout(index, { batchId: a })), ...Array.from({ length: 5 }, (_, index) => checkout(100 + index, { batchId: b })), checkout(999)]))
    // 여러 상태가 섞이게 만듭니다.
    for (let index = 0; index < 6; index += 1) {
      const [job] = unwrap(await queue.lease(scope, { ...worker('일꾼-가'), batchId: a }))
      if (index < 3) unwrap(await queue.complete(scope, job!.id, '일꾼-가', { status: 'done' }))
      else if (index === 3) unwrap(await queue.complete(scope, job!.id, '일꾼-가', { status: 'failed', error: { kind: 'io', message: '실패' }, retryable: false }))
      else if (index === 4) unwrap(await queue.complete(scope, job!.id, '일꾼-가', { status: 'blocked', reason: '막힘', needs: 'x' }))
    }
    await t.seed.job({ status: 'awaiting_approval', kind: 'loan_checkout', batch_id: a })
    unwrap(await queue.cancelBatch(scope, b))

    const whole = unwrap(await queue.progress(scope))
    expect(whole).toEqual(await countedFromTable())
    expect(whole).toEqual({ total: 19, queued: 7, leased: 1, done: 3, failed: 1, blocked: 1, awaitingApproval: 1, cancelled: 5 })
    const ofA = unwrap(await queue.progress(scope, a))
    expect(ofA).toEqual(await countedFromTable(a))
    expect(ofA).toMatchObject({ total: 13, done: 3 })
    expect(unwrap(await queue.progress(scope, b))).toEqual(await countedFromTable(b))
    expect(whole.done + whole.failed + whole.blocked + whole.cancelled + whole.queued + whole.leased + whole.awaitingApproval).toBe(whole.total)
  })

  it('작업이 없으면 모두 0 입니다', async () => {
    expect(unwrap(await queue.progress(scope))).toEqual({ total: 0, queued: 0, leased: 0, done: 0, failed: 0, blocked: 0, awaitingApproval: 0, cancelled: 0 })
  })

  it('돌 것이 남았는지(pendingWork)는 지금 집을 수 있는 줄, 다시 시도를 기다리는 줄, 빌려 간 줄을 나눠 셉니다', async () => {
    unwrap(await queue.enqueue(scope, [checkout(1), checkout(2), checkout(3, { runAfter: t.clock.now() + 700 }), checkout(4, { runAfter: t.clock.now() + 300 }), checkout(5, { executor: 'python' })]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    expect(unwrap(await queue[QUEUE_INTERNALS].pendingWork(scope, { executor: 'node' }))).toEqual({ ready: 1, waiting: 2, nextRunAfter: t.clock.now() + 300, leased: 1 })
    expect(unwrap(await queue[QUEUE_INTERNALS].pendingWork(scope, { executor: 'python' }))).toEqual({ ready: 1, waiting: 0, nextRunAfter: null, leased: 0 })
  })
})

describe('끝난 작업 줄 정리', () => {
  async function finish(count: number, batchId: BatchId | null): Promise<JobId[]> {
    const { ids } = unwrap(await queue.enqueue(scope, Array.from({ length: count }, (_, index) => checkout(index, { batchId }))))
    for (const id of ids) {
      t.clock.tick(10)
      unwrap(await queue.lease(scope, batchId === null ? worker('일꾼-가') : { ...worker('일꾼-가'), batchId }))
      unwrap(await queue.complete(scope, id, '일꾼-가', { status: 'done' }))
    }
    return ids
  }

  it('묶음이 끝났고 keep 줄을 넘으면 오래된 끝난 줄부터 지웁니다', async () => {
    const batch = (await t.seed.batch({ label: '대출 대장' })).id
    const ids = await finish(8, batch)
    expect(unwrap(await queue.prune(scope, { keep: 3 }))).toEqual({ removed: 5 })
    const left = (await allRows()).map((row) => row.id)
    expect(left).toEqual(ids.slice(5))
    // 정리한 뒤의 진행 값도 표를 센 값입니다.
    expect(unwrap(await queue.progress(scope, batch))).toMatchObject({ total: 3, done: 3 })
    expect(unwrap(await queue.prune(scope, { keep: 3 }))).toEqual({ removed: 0 })
  })

  it('아직 돌 줄이 남은 묶음의 끝난 줄은 지우지 않습니다', async () => {
    const running = (await t.seed.batch({ label: '도는 묶음' })).id
    const finished = (await t.seed.batch({ label: '끝난 묶음' })).id
    await finish(4, running)
    unwrap(await queue.enqueue(scope, [checkout(77, { batchId: running })]))
    await finish(4, finished)
    expect(unwrap(await queue.prune(scope, { keep: 0 }))).toEqual({ removed: 4 })
    expect(unwrap(await queue.progress(scope, running))).toMatchObject({ total: 5, done: 4, queued: 1 })
    expect(unwrap(await queue.progress(scope, finished))).toMatchObject({ total: 0 })
  })

  it('실패·막힘 줄은 남기고, 묶음이 없는 끝난 줄과 취소된 줄은 지웁니다', async () => {
    const batch = (await t.seed.batch({ label: '취소한 묶음' })).id
    await finish(2, null)
    const { ids } = unwrap(await queue.enqueue(scope, [checkout(1, { maxAttempts: 1 }), checkout(2), checkout(3, { batchId: batch })]))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.complete(scope, ids[0] as JobId, '일꾼-가', { status: 'failed', error: { kind: 'io', message: '실패' }, retryable: true }))
    unwrap(await queue.lease(scope, worker('일꾼-가')))
    unwrap(await queue.complete(scope, ids[1] as JobId, '일꾼-가', { status: 'blocked', reason: '막힘', needs: 'x' }))
    unwrap(await queue.cancelBatch(scope, batch))
    expect(unwrap(await queue.prune(scope, { keep: 0 }))).toEqual({ removed: 3 })
    expect((await allRows()).map((row) => row.status).sort()).toEqual(['blocked', 'failed'])
  })

  it('keep 을 주지 않으면 기본 1,000줄을 남깁니다', async () => {
    await finish(5, null)
    expect(unwrap(await queue.prune(scope))).toEqual({ removed: 0 })
    expect(await queue.prune(scope, { keep: -1 })).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
  })
})

describe('쓰기 규칙', () => {
  it('이 꾸러미의 제품 코드는 표를 바꾸는 질의를 쓰기 트랜잭션(trx) 안에서만 부릅니다', () => {
    const dir = fileURLToPath(new URL('.', import.meta.url))
    const offenders: string[] = []
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      const text = readFileSync(join(dir, name), 'utf8')
      for (const match of text.matchAll(/(\b[\w.]+)\s*\.\s*(insertInto|updateTable|deleteFrom|replaceInto)\(/g)) {
        if (match[1] !== 'trx') offenders.push(`${name}: ${match[0]}`)
      }
      // raw SQL 로 쓰는 곳(끝난 줄 정리)도 trx 로 실행합니다.
      for (const match of text.matchAll(/\.execute\(\s*(?:store|deps\.store)\.db\s*\)/g)) offenders.push(`${name}: ${match[0]}`)
    }
    expect(offenders).toEqual([])
    const queueSource = readFileSync(join(dir, 'queue.ts'), 'utf8')
    expect(queueSource).toContain('store.write(')
    expect(queueSource).not.toMatch(/\.transaction\(\)/)
  })
})
