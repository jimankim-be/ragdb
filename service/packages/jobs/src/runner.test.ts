/**
 * 일꾼을 돌리는 쪽의 시험 — 실제 worker_threads 일꾼(.ts 파일)을 vitest 안에서 띄웁니다.
 * 처리기는 가짜입니다(testing/library-assembly.ts — 가상의 도서관 대출 관리 시스템).
 * 일꾼은 자기 시계(실제 시각)를 쓰므로 이 시험의 대기열도 실제 시각으로 만듭니다.
 */
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdFactory, type BatchId, type JobId } from '@ragdb/contract'
import { WORKER_EXEC_ARGV, dataHomeAt, systemClock, unwrap, type JsonObject, type NewJob, type Scope, type WorkerToMainMessage } from '@ragdb/core'
import type { JobTable } from '@ragdb/store'
import { createTempHome, openTestStore, type TempHome, type TestStore } from '@ragdb/testkit'
import { createJobQueue, createJobRunner, type JobRunnerDeps, type JobsWorkerBootData, type RunnerTuning, type SqliteJobQueue, type SupervisedJobRunner } from './index.ts'

const LIBRARY_ASSEMBLY = fileURLToPath(new URL('./testing/library-assembly.ts', import.meta.url))
const BROKEN_ASSEMBLY = fileURLToPath(new URL('./testing/broken-assembly.ts', import.meta.url))
const WORKER_ENTRY = new URL('./worker-entry.ts', import.meta.url)

/** 시험이 빨리 끝나게 줄인 조절 값 */
const FAST: Partial<RunnerTuning> = { leaseMs: 1_500, heartbeatMs: 150, pollMs: 40, stopGraceMs: 1_500, retryBaseMs: 30, retryMaxMs: 120, pruneKeep: null, stallMs: 20_000 }

let temp: TempHome
let t: TestStore
let scope: Scope
let queue: SqliteJobQueue
let logDir: string
const runners: SupervisedJobRunner[] = []
const strays: Worker[] = []

interface RunnerOptions {
  workers?: number
  tuning?: Partial<RunnerTuning>
  /** 조립 모듈에 넘기는 값(logDir 는 늘 채웁니다) */
  options?: JsonObject
  assembly?: JobRunnerDeps['assembly']
  home?: JobRunnerDeps['home']
}

function makeRunner(over: RunnerOptions = {}): SupervisedJobRunner {
  const runner = createJobRunner({
    queue,
    home: over.home ?? temp.home,
    assembly: over.assembly ?? { modulePath: LIBRARY_ASSEMBLY, options: { logDir, ...over.options } },
    clock: systemClock,
    workers: over.workers,
    tuning: { ...FAST, ...over.tuning },
  })
  runners.push(runner)
  return runner
}

interface Ran {
  jobId: string
  kind: string
  attempt: number
}

/** 가짜 처리기가 남긴 실행 기록(처리기가 실제로 불린 횟수) */
function readRanLog(): Ran[] {
  if (!existsSync(logDir)) return []
  const out: Ran[] = []
  for (const name of readdirSync(logDir)) {
    for (const line of readFileSync(join(logDir, name), 'utf8').split('\n')) {
      if (line === '') continue
      const [jobId, kind, attempt] = line.split('\t')
      out.push({ jobId: jobId as string, kind: kind as string, attempt: Number(attempt) })
    }
  }
  return out
}

function countBy<T>(values: T[]): Map<T, number> {
  const counts = new Map<T, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return counts
}

async function rows(): Promise<JobTable[]> {
  return t.store.db.selectFrom('job').selectAll().where('workspace_id', '=', scope.workspaceId).orderBy('id').execute()
}

async function rowOf(id: JobId): Promise<JobTable> {
  return t.store.db.selectFrom('job').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
}

async function until<T>(probe: () => Promise<T | false | null | undefined> | T | false | null | undefined, what: string, timeoutMs = 15_000): Promise<T> {
  const startedAt = performance.now()
  for (;;) {
    const value = await probe()
    if (value !== false && value !== null && value !== undefined) return value
    if (performance.now() - startedAt > timeoutMs) throw new Error(`기다리다 시간이 다 됐습니다: ${what}`)
    await sleep(15)
  }
}

function checkout(memberNo: number, over: Partial<NewJob> = {}): NewJob {
  return { kind: 'loan_checkout', payload: { memberNo, title: '대출 처리' }, ...over }
}

beforeEach(async () => {
  temp = await createTempHome('ragdb-jobs-runner-')
  t = await openTestStore({ home: temp.home })
  scope = t.scope
  logDir = join(temp.root, 'ran-logs')
  queue = createJobQueue({ store: t.store, clock: systemClock, ids: createIdFactory(), tuning: { retryBaseMs: 30, retryMaxMs: 120 } })
})

afterEach(async () => {
  for (const runner of runners.splice(0)) {
    await runner.stop()
    // 남은 일꾼 스레드가 없어야 합니다.
    expect(runner.snapshot().workers).toEqual([])
  }
  for (const worker of strays.splice(0)) await worker.terminate()
  await t.cleanup()
  await temp.cleanup()
})

describe('일꾼 띄우기', () => {
  it('vitest 안에서 실제 .ts 일꾼 파일이 뜨고, 실행 인자를 명시해 띄웁니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'env_probe', payload: {} }]))
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 1, failed: 0, blocked: 0, restarts: 0 })

    const row = await rowOf(ids[0] as JobId)
    expect(row.status).toBe('done')
    const result = JSON.parse(row.result_json as string) as { execArgv: string[]; isMainThread: boolean; threadId: number; assemblyFile: string; workerId: string }
    // 일꾼은 주 스레드가 아닌 스레드에서, 형식 지우기 인자를 받아, .ts 조립 모듈을 그대로 불러 돌았습니다.
    expect(result.isMainThread).toBe(false)
    expect(result.threadId).toBeGreaterThan(0)
    expect(result.execArgv).toEqual([...WORKER_EXEC_ARGV])
    expect(result.execArgv).toContain('--experimental-strip-types')
    expect(result.assemblyFile.endsWith('/testing/library-assembly.ts')).toBe(true)
    expect(WORKER_ENTRY.pathname.endsWith('/worker-entry.ts')).toBe(true)
    // 이 시험 프로세스(vitest)는 형식 지우기 인자 없이 떴습니다. 그래도 일꾼은 떴습니다.
    expect(process.execArgv).not.toContain('--experimental-strip-types')
  })

  it('일꾼 수만큼 동시에 돌립니다(node 실행 주체의 동시 실행 수)', async () => {
    unwrap(await queue.enqueue(scope, Array.from({ length: 3 }, (_, index) => ({ kind: 'return_slow', payload: { ms: 1_200, no: index } }))))
    const runner = makeRunner({ workers: 3 })
    const draining = runner.drain(scope)
    const busy = await until(() => {
      const snapshot = runner.snapshot()
      return snapshot.workers.filter((worker) => worker.state === 'busy').length === 3 ? snapshot : false
    }, '일꾼 셋이 동시에 작업 중')
    expect(new Set(busy.workers.map((worker) => worker.jobId)).size).toBe(3)
    expect(new Set(busy.workers.map((worker) => worker.threadId)).size).toBe(3)
    const leased = (await rows()).filter((row) => row.status === 'leased')
    expect(new Set(leased.map((row) => row.lease_owner)).size).toBe(3)
    expect(unwrap(await draining)).toMatchObject({ done: 3 })
  })

  it('조립 모듈이 틀리면 예외 없이 failed 를 돌려주고 일꾼을 남기지 않습니다', async () => {
    unwrap(await queue.enqueue(scope, [checkout(1)]))
    const throwing = makeRunner({ assembly: { modulePath: BROKEN_ASSEMBLY } })
    const first = await throwing.drain(scope)
    expect(first).toMatchObject({ status: 'failed' })
    expect(first.status === 'failed' && first.error.message).toContain('대출 처리기를 조립하지 못했습니다')
    expect(throwing.snapshot().workers).toEqual([])

    const noExport = await makeRunner({ assembly: { modulePath: BROKEN_ASSEMBLY, exportName: 'noSuchExport' } }).drain(scope)
    expect(noExport.status === 'failed' && noExport.error.message).toContain("'noSuchExport'")

    const noModule = await makeRunner({ assembly: { modulePath: join(temp.root, '없는-조립-모듈.ts') } }).start(scope)
    expect(noModule).toMatchObject({ status: 'failed' })

    const noLedger = await makeRunner({ home: dataHomeAt(join(temp.root, '없는-데이터-폴더')) }).drain(scope)
    expect(noLedger).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    // 작업은 건드리지 않았습니다.
    expect((await rows()).map((row) => row.status)).toEqual(['queued'])
  })
})

describe('대기열 비우기', () => {
  it('가짜 처리기로 작업 1,000개를 넣어 모두 한 번씩만 끝납니다', async () => {
    const { ids, enqueued } = unwrap(await queue.enqueue(scope, Array.from({ length: 1_000 }, (_, index) => checkout(index))))
    expect(enqueued).toBe(1_000)
    const summary = unwrap(await makeRunner({ workers: 3 }).drain(scope))
    expect(summary).toMatchObject({ done: 1_000, failed: 0, blocked: 0, restarts: 0 })

    const all = await rows()
    expect(all).toHaveLength(1_000)
    expect(all.every((row) => row.status === 'done' && row.attempts === 1 && row.finished_at !== null && row.lease_owner === null)).toBe(true)
    // 처리기는 작업마다 정확히 한 번 불렸습니다.
    const ran = readRanLog()
    expect(ran).toHaveLength(1_000)
    const perJob = countBy(ran.map((line) => line.jobId))
    expect(perJob.size).toBe(1_000)
    expect(ids.every((id) => perJob.get(id) === 1)).toBe(true)
    // 결과도 작업마다 하나이고, 일꾼 여럿이 나눠 돌렸습니다.
    const results = all.map((row) => JSON.parse(row.result_json as string) as { memberNo: number; workerId: string; attempt: number })
    expect(new Set(results.map((result) => result.memberNo)).size).toBe(1_000)
    expect(new Set(results.map((result) => result.workerId)).size).toBeGreaterThan(1)
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 1_000, done: 1_000 })
  }, 120_000)

  it('도중에 일꾼 스레드를 강제로 끝낸 뒤 다시 띄우면 남은 작업이 이어져 전부 끝나고 결과가 두 번 적히지 않습니다', async () => {
    const total = 200
    const { ids } = unwrap(await queue.enqueue(scope, Array.from({ length: total }, (_, index) => checkout(index, { payload: { memberNo: index, sleepMs: 30 } }))))

    // 일꾼 진입 파일을 직접 띄웁니다(밖에서 강제로 끝내기 위해).
    const doomedId = '사라질-일꾼'
    const boot: JobsWorkerBootData = {
      assembly: { modulePath: LIBRARY_ASSEMBLY, options: { logDir } },
      homeRoot: temp.root,
      scope,
      workerId: doomedId,
      tuning: { leaseMs: 1_200, heartbeatMs: 150, pollMs: 40, retryBaseMs: 30, retryMaxMs: 120 },
    }
    const doomed = new Worker(WORKER_ENTRY, { execArgv: [...WORKER_EXEC_ARGV], workerData: boot })
    strays.push(doomed)
    let ended = 0
    const killedDuring = new Promise<void>((resolve) => {
      doomed.on('message', (message: WorkerToMainMessage) => {
        if (message.type === 'job-end') ended += 1
        // 40개쯤 끝난 뒤, 다음 작업을 막 시작했을 때 끝냅니다.
        if (message.type === 'job-start' && ended >= 40) resolve()
      })
    })
    const [first] = (await once(doomed, 'message')) as [WorkerToMainMessage]
    expect(first.type).toBe('ready')
    doomed.postMessage({ type: 'run', drain: false, batchId: null })
    await killedDuring
    await doomed.terminate()

    // 끝낸 순간: 하던 작업은 빌린 채로 남았고 결과는 적히지 않았습니다.
    const atKill = await rows()
    const doneAtKill = atKill.filter((row) => row.status === 'done').length
    expect(doneAtKill).toBeGreaterThanOrEqual(40)
    expect(doneAtKill).toBeLessThan(total)
    const orphan = atKill.filter((row) => row.status === 'leased')
    expect(orphan).toHaveLength(1)
    expect(orphan[0]).toMatchObject({ lease_owner: doomedId, attempts: 1, result_json: null })
    const inFlight = (orphan[0] as JobTable).id

    // 다시 띄웁니다.
    const summary = unwrap(await makeRunner({ workers: 2, tuning: { leaseMs: 1_200 } }).drain(scope))
    expect(summary.done).toBe(total - doneAtKill)
    expect(summary.failed).toBe(0)

    const all = await rows()
    expect(all).toHaveLength(total)
    expect(all.every((row) => row.status === 'done' && row.result_json !== null)).toBe(true)
    // 끝낼 때 하던 작업만 두 번째 시도로 끝났고, 나머지는 한 번에 끝났습니다.
    expect(all.filter((row) => row.attempts !== 1).map((row) => row.id)).toEqual([inFlight])
    const redone = await rowOf(inFlight)
    const result = JSON.parse(redone.result_json as string) as { workerId: string; attempt: number }
    expect(redone.attempts).toBe(2)
    expect(result.attempt).toBe(2)
    expect(result.workerId).not.toBe(doomedId)
    // 처리기가 불린 횟수: 작업마다 한 번, 끊긴 작업만 두 번까지. 끝난 기록은 작업마다 하나뿐입니다.
    // job-start 는 처리기를 부르기 전에 옵니다. 그 사이에 끝냈으면 첫 시도의 처리기는 불리지 않아 한 번입니다.
    const perJob = countBy(readRanLog().map((line) => line.jobId))
    expect(perJob.size).toBe(total)
    expect(ids.filter((id) => id !== inFlight && perJob.get(id) !== 1)).toEqual([])
    expect([1, 2]).toContain(perJob.get(inFlight))
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total, done: total, leased: 0, queued: 0 })
  }, 60_000)

  it('처리기가 일꾼 스레드를 끝내 버려도 새 일꾼을 띄워 이어 갑니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [{ kind: 'member_grade_crash', payload: { crashUntilAttempt: 1 }, priority: 5 }, ...Array.from({ length: 10 }, (_, index) => checkout(index))]),
    )
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 11, failed: 0, restarts: 1 })
    const crashed = await rowOf(ids[0] as JobId)
    expect(crashed).toMatchObject({ status: 'done', attempts: 2 })
    expect(JSON.parse(crashed.result_json as string)).toEqual({ memberGrade: 'gold', attempt: 2 })
    expect((await rows()).every((row) => row.status === 'done')).toBe(true)
  })

  it('일꾼을 거듭 끝내 버리는 작업은 시도 한도에서 failed 가 되고 나머지는 끝납니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [{ kind: 'member_grade_crash', payload: { crashUntilAttempt: 99 }, priority: 5, maxAttempts: 2 }, ...Array.from({ length: 5 }, (_, index) => checkout(index))]),
    )
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 5, failed: 1, restarts: 2 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', attempts: 2, error_kind: 'internal' })
  })

  it('실패하는 처리기는 정한 횟수만큼 다시 시도한 뒤 failed 가 됩니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [
        { kind: 'late_fee_calc', payload: { failUntilAttempt: 99, overdueDays: 3 }, maxAttempts: 3 },
        { kind: 'late_fee_calc', payload: { failUntilAttempt: 2, overdueDays: 4 }, maxAttempts: 3 },
        { kind: 'late_fee_calc', payload: { failUntilAttempt: 1, throws: true, overdueDays: 5 }, maxAttempts: 3 },
        { kind: 'late_fee_calc', payload: { failUntilAttempt: 99, retryable: false }, maxAttempts: 3 },
        { kind: 'loan_bad_outcome', payload: {}, maxAttempts: 3 },
      ]),
    )
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 2, failed: 3, blocked: 0 })

    // 늘 실패: 세 번 시도하고 failed.
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', attempts: 3, error_kind: 'external', error_message: '연체료 규칙(late_fee_rule)을 읽지 못했습니다' })
    // 두 번 실패하고 세 번째에 끝남.
    const third = await rowOf(ids[1] as JobId)
    expect(third).toMatchObject({ status: 'done', attempts: 3, error_kind: null })
    expect(JSON.parse(third.result_json as string)).toEqual({ lateFee: 400, attempt: 3 })
    // 예외를 던진 처리기도 다시 시도합니다.
    expect(await rowOf(ids[2] as JobId)).toMatchObject({ status: 'done', attempts: 2 })
    // 다시 시도할 수 없다고 한 실패, JobOutcome 이 아닌 값은 한 번에 failed.
    expect(await rowOf(ids[3] as JobId)).toMatchObject({ status: 'failed', attempts: 1, error_kind: 'external' })
    expect(await rowOf(ids[4] as JobId)).toMatchObject({ status: 'failed', attempts: 1, error_kind: 'internal' })

    const attempts = countBy(readRanLog().map((line) => line.jobId))
    expect(ids.map((id) => attempts.get(id))).toEqual([3, 3, 2, 1, 1])
  })

  it('이어서 넣은 작업까지 한 번에 비웁니다', async () => {
    const batch = await t.seed.batch({ label: '예약 대장' })
    const next: NewJob[] = [checkout(1), checkout(2, { priority: 3 }), { kind: 'reserve_notice', payload: { next: [checkout(3)] as unknown as JsonObject[] } }]
    unwrap(await queue.enqueue(scope, [{ kind: 'reserve_notice', payload: { next: next as unknown as JsonObject[] }, batchId: batch.id }]))
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 5, failed: 0 })
    const all = await rows()
    expect(all).toHaveLength(5)
    expect(all.every((row) => row.status === 'done' && row.batch_id === batch.id)).toBe(true)
  })

  it('묶음을 주면 그 묶음의 작업만 비웁니다. 다른 실행 주체의 작업은 건드리지도 기다리지도 않습니다', async () => {
    const a = (await t.seed.batch({ label: '대출 대장' })).id
    const b = (await t.seed.batch({ label: '반납 대장' })).id
    unwrap(await queue.enqueue(scope, [...Array.from({ length: 5 }, (_, index) => checkout(index, { batchId: a })), ...Array.from({ length: 4 }, (_, index) => checkout(index, { batchId: b })), checkout(50, { batchId: a, executor: 'python' })]))
    const summary = unwrap(await makeRunner().drain(scope, { batchId: a }))
    expect(summary).toMatchObject({ done: 5 })
    expect(unwrap(await queue.progress(scope, a))).toMatchObject({ total: 6, done: 5, queued: 1 })
    expect(unwrap(await queue.progress(scope, b))).toMatchObject({ total: 4, queued: 4 })
  })

  it('비운 뒤 끝난 작업 줄을 정리합니다(남길 줄 수를 넘는 것)', async () => {
    unwrap(await queue.enqueue(scope, Array.from({ length: 30 }, (_, index) => checkout(index))))
    const summary = unwrap(await makeRunner({ tuning: { pruneKeep: 5 } }).drain(scope))
    expect(summary).toMatchObject({ done: 30 })
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 5, done: 5 })
    // 가짜 처리기가 남긴 기록(파생물 쪽)에서는 여전히 30건을 셀 수 있습니다.
    expect(readRanLog()).toHaveLength(30)
  })
})

describe('멈춘 묶음', () => {
  it('멈춘 묶음의 작업은 집히지 않다가 이어 하기 뒤에 끝납니다', async () => {
    const paused = (await t.seed.batch({ label: '멈춘 대출 대장' })).id
    const running = (await t.seed.batch({ label: '도는 반납 대장' })).id
    unwrap(await queue.enqueue(scope, [...Array.from({ length: 6 }, (_, index) => checkout(index, { batchId: paused })), ...Array.from({ length: 4 }, (_, index) => checkout(100 + index, { batchId: running }))]))
    unwrap(await queue.pauseBatch(scope, paused))

    const runner = makeRunner({ workers: 2 })
    const first = unwrap(await runner.drain(scope))
    expect(first).toMatchObject({ done: 4, blocked: 0 })
    expect(unwrap(await queue.progress(scope, paused))).toMatchObject({ total: 6, queued: 6, done: 0 })
    expect((await rows()).filter((row) => row.batch_id === paused).every((row) => row.attempts === 0)).toBe(true)
    expect(readRanLog()).toHaveLength(4)

    unwrap(await queue.resumeBatch(scope, paused))
    const second = unwrap(await runner.drain(scope))
    expect(second).toMatchObject({ done: 6 })
    expect(unwrap(await queue.progress(scope, paused))).toMatchObject({ total: 6, queued: 0, done: 6 })
    expect(readRanLog()).toHaveLength(10)
  })
})

describe('막힘', () => {
  it('처리기가 없는 종류의 작업은 blocked 로 남고 나머지는 계속 끝납니다. 처리기를 등록하면 풀립니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [{ kind: 'member_grade_sync', payload: { memberGrade: 'gold' }, priority: 9 }, { kind: 'reserve_notice', payload: {}, priority: 8 }, ...Array.from({ length: 6 }, (_, index) => checkout(index))]),
    )
    // 이 일꾼은 loan_checkout 처리기만 가졌습니다.
    const summary = unwrap(await makeRunner({ options: { kinds: ['loan_checkout'] } }).drain(scope))
    expect(summary).toMatchObject({ done: 6, failed: 0, blocked: 2 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'blocked', attempts: 0, blocked_needs: 'handler:member_grade_sync', blocked_reason: '처리기가 없는 작업 종류입니다: member_grade_sync' })
    expect(await rowOf(ids[1] as JobId)).toMatchObject({ status: 'blocked', blocked_needs: 'handler:reserve_notice' })
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 8, done: 6, blocked: 2 })

    // reserve_notice 처리기를 가진 일꾼이 뜨면 그 작업이 풀려 끝납니다. 여전히 처리기가 없는 것은 막힌 채입니다.
    const again = unwrap(await makeRunner({ options: { kinds: ['loan_checkout', 'reserve_notice'] } }).drain(scope))
    expect(again).toMatchObject({ done: 1, blocked: 0 })
    expect(await rowOf(ids[1] as JobId)).toMatchObject({ status: 'done', attempts: 1, blocked_needs: null })
    expect((await rowOf(ids[0] as JobId)).status).toBe('blocked')
  })

  it('처리기가 하나도 없는 조립이면 모든 작업이 blocked 로 남고 예외가 없습니다', async () => {
    unwrap(await queue.enqueue(scope, [{ kind: 'scan_source', payload: { sourceId: 'src_대출대장' } }, checkout(1)]))
    const summary = unwrap(await makeRunner({ options: { kinds: [] } }).drain(scope))
    expect(summary).toMatchObject({ done: 0, failed: 0, blocked: 2 })
    expect((await rows()).map((row) => [row.status, row.blocked_needs])).toEqual([
      ['blocked', 'handler:scan_source'],
      ['blocked', 'handler:loan_checkout'],
    ])
  })

  it('능력이 없는 작업은 blocked 로 남고, 능력을 등록하면 풀려 끝납니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'loan_form_read', payload: { file: '대출 신청서.hwp' }, capability: 'extractor:hwp' }, checkout(1)]))
    const without = unwrap(await makeRunner().drain(scope))
    expect(without).toMatchObject({ done: 1, blocked: 1 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'blocked', attempts: 0, blocked_needs: 'extractor:hwp', blocked_reason: '필요한 능력이 없습니다: extractor:hwp' })
    expect(readRanLog().filter((line) => line.kind === 'loan_form_read')).toHaveLength(0)

    // 능력이 없는 일꾼을 다시 돌려도 그대로 막힌 채입니다.
    expect(unwrap(await makeRunner().drain(scope))).toMatchObject({ done: 0, blocked: 0 })
    expect((await rowOf(ids[0] as JobId)).status).toBe('blocked')

    // extractor:hwp 능력을 가진 일꾼이 뜨면 풀립니다.
    const withCapability = unwrap(await makeRunner({ options: { capabilities: ['extractor:hwp'] } }).drain(scope))
    expect(withCapability).toMatchObject({ done: 1, blocked: 0 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'done', attempts: 1, blocked_needs: null, blocked_reason: null })
    expect(readRanLog().filter((line) => line.kind === 'loan_form_read')).toHaveLength(1)
  })

  it('처리기가 돌려준 막힘도 blocked 로 남고, unblock 으로 풀 수 있습니다', async () => {
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'reserve_blocked', payload: {} }, checkout(1)]))
    const runner = makeRunner()
    expect(unwrap(await runner.drain(scope))).toMatchObject({ done: 1, blocked: 1 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'blocked', attempts: 0, blocked_needs: 'notifier:reserve', blocked_reason: '예약 알림을 보낼 능력이 없습니다' })
    expect(unwrap(await queue.unblock(scope, 'notifier:reserve'))).toEqual({ requeued: 1 })
    expect((await rowOf(ids[0] as JobId)).status).toBe('queued')
  })
})

describe('제한 시간', () => {
  it('무한 루프 처리기 작업이 제한 시간 뒤 failed 가 되고 뒤 작업이 계속 끝납니다', async () => {
    const { ids } = unwrap(
      await queue.enqueue(scope, [{ kind: 'overdue_scan', payload: { title: '끝나지 않는 연체 훑기' }, priority: 10, timeoutMs: 400, maxAttempts: 2 }, ...Array.from({ length: 25 }, (_, index) => checkout(index))]),
    )
    // 일꾼은 하나뿐입니다. 그 하나가 무한 루프에 잡혀도 뒤 작업이 끝나야 합니다.
    const runner = makeRunner({ workers: 1 })
    const summary = unwrap(await runner.drain(scope))
    expect(summary).toMatchObject({ done: 25, failed: 1, blocked: 0, restarts: 2 })

    const stuck = await rowOf(ids[0] as JobId)
    expect(stuck).toMatchObject({ status: 'failed', attempts: 2, error_kind: 'timeout', lease_owner: null, result_json: null })
    expect(stuck.error_message).toContain('제한 시간 400밀리초')
    expect(stuck.finished_at).not.toBeNull()
    // 처리기는 시도 한도(2번)만큼만 불렸습니다.
    expect(readRanLog().filter((line) => line.jobId === ids[0]).map((line) => line.attempt)).toEqual([1, 2])
    const rest = (await rows()).filter((row) => row.kind === 'loan_checkout')
    expect(rest).toHaveLength(25)
    expect(rest.every((row) => row.status === 'done' && row.attempts === 1)).toBe(true)
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 26, done: 25, failed: 1, queued: 0, leased: 0 })
  }, 60_000)

  it('쓰기 트랜잭션을 쥔 채 멈춘 일꾼을 끝내도 장부가 잠긴 채로 남지 않습니다', async () => {
    const before = await t.store.db.selectFrom('workspace').select('name').where('id', '=', scope.workspaceId).executeTakeFirstOrThrow()
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'hold_ledger_forever', payload: {}, priority: 10, timeoutMs: 400, maxAttempts: 1 }, ...Array.from({ length: 5 }, (_, index) => checkout(index))]))
    const summary = unwrap(await makeRunner().drain(scope))
    expect(summary).toMatchObject({ done: 5, failed: 1, restarts: 1 })
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'failed', error_kind: 'timeout', attempts: 1 })
    // 끝낸 일꾼이 쓰던 것은 되돌려졌습니다.
    const after = await t.store.db.selectFrom('workspace').select('name').where('id', '=', scope.workspaceId).executeTakeFirstOrThrow()
    expect(after.name).toBe(before.name)
  }, 60_000)
})

describe('살아 있음 알림', () => {
  it('일꾼은 주기적으로 살아 있음을 알리고, 빌림보다 오래 걸리는 작업도 빌림이 늘어나 한 번만 돕니다', async () => {
    const runner = makeRunner({ workers: 2, tuning: { leaseMs: 400, heartbeatMs: 80 } })
    unwrap(await runner.start(scope))
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'return_slow', payload: { ms: 1_600 } }]))
    const id = ids[0] as JobId

    const leased = await until(async () => {
      const row = await rowOf(id)
      return row.status === 'leased' ? row : false
    }, '작업이 빌려짐')
    const beatsBefore = runner.snapshot().workers.reduce((sum, worker) => sum + worker.heartbeats, 0)
    // 처음 빌림(0.4초)보다 오래 기다립니다. 그 사이 만료된 빌림을 되돌리는 손질도 여러 번 돕니다.
    await sleep(900)
    const later = await rowOf(id)
    expect(later).toMatchObject({ status: 'leased', lease_owner: leased.lease_owner, attempts: 1 })
    expect(later.lease_expires_at as number).toBeGreaterThan(leased.lease_expires_at as number)
    expect(later.heartbeat_at as number).toBeGreaterThan(leased.heartbeat_at as number)
    const snapshot = runner.snapshot()
    expect(snapshot.continuous).toBe(true)
    expect(snapshot.workers.reduce((sum, worker) => sum + worker.heartbeats, 0)).toBeGreaterThan(beatsBefore + 5)
    expect(snapshot.workers.every((worker) => worker.lastHeartbeatAgoMs !== null && worker.lastHeartbeatAgoMs < 800)).toBe(true)

    const done = await until(async () => {
      const row = await rowOf(id)
      return row.status === 'done' ? row : false
    }, '작업이 끝남')
    expect(done.attempts).toBe(1)
    expect(readRanLog().filter((line) => line.jobId === id)).toHaveLength(1)
  })

  it('처리기가 스레드를 붙잡아 일꾼이 스스로 알리지 못해도 제한 시간 안이면 빌림을 잃지 않습니다', async () => {
    const runner = makeRunner({ workers: 2, tuning: { leaseMs: 400, heartbeatMs: 80 } })
    unwrap(await runner.start(scope))
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'return_slow', payload: { ms: 1_600, sync: true }, timeoutMs: 20_000 }]))
    const id = ids[0] as JobId
    const done = await until(async () => {
      const row = await rowOf(id)
      return row.status === 'done' ? row : false
    }, '스레드를 붙잡는 작업이 끝남')
    // 빌림(0.4초)의 네 배를 붙잡고 있었지만 다른 일꾼이 다시 집지 않았습니다.
    expect(done.attempts).toBe(1)
    expect(readRanLog().filter((line) => line.jobId === id)).toHaveLength(1)
    expect(runner.snapshot().restarts).toBe(0)
  })
})

describe('계속 돌기와 멈춤', () => {
  it('start 뒤에 넣은 작업을 알아서 돌리고, 그 사이의 drain 은 비워질 때까지 기다립니다', async () => {
    const runner = makeRunner({ workers: 2 })
    unwrap(await runner.start(scope))
    unwrap(await runner.start(scope)) // 거듭 불러도 같습니다
    expect(runner.snapshot().workers).toHaveLength(2)
    unwrap(await queue.enqueue(scope, Array.from({ length: 20 }, (_, index) => checkout(index, { payload: { memberNo: index, sleepMs: 5 } }))))
    const summary = unwrap(await runner.drain(scope))
    expect(summary.done).toBeGreaterThan(0)
    expect(unwrap(await queue.progress(scope))).toMatchObject({ total: 20, done: 20 })
    // drain 이 끝나도 계속 도는 일꾼은 그대로입니다.
    expect(runner.snapshot()).toMatchObject({ continuous: true })
    expect(runner.snapshot().workers).toHaveLength(2)
    unwrap(await queue.enqueue(scope, [checkout(777)]))
    await until(async () => unwrap(await queue.progress(scope)).done === 21, '뒤에 넣은 작업이 끝남')
    await runner.stop()
    expect(runner.snapshot()).toMatchObject({ continuous: false, workers: [] })
  })

  it('stop 은 멈춤 신호를 켜고 하던 작업이 끝나기를 기다립니다', async () => {
    const runner = makeRunner()
    unwrap(await runner.start(scope))
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'return_wait_signal', payload: { ms: 20_000 } }]))
    await until(async () => (await rowOf(ids[0] as JobId)).status === 'leased', '작업이 빌려짐')
    await runner.stop()
    const row = await rowOf(ids[0] as JobId)
    expect(row).toMatchObject({ status: 'done', attempts: 1 })
    expect(JSON.parse(row.result_json as string)).toEqual({ aborted: true })
  })

  it('stop 때 끝나지 않는 작업은 일꾼을 끝내고 시도 횟수를 세지 않은 채 대기로 돌립니다', async () => {
    const runner = makeRunner({ tuning: { stopGraceMs: 200 } })
    unwrap(await runner.start(scope))
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'return_slow', payload: { ms: 30_000 } }]))
    await until(async () => (await rowOf(ids[0] as JobId)).status === 'leased', '작업이 빌려짐')
    await runner.stop()
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'queued', attempts: 0, lease_owner: null, result_json: null })
    expect(runner.snapshot().workers).toEqual([])
  })

  it('도는 작업의 묶음을 취소하면 처리기에 멈춤을 알리고, 뒤늦은 결과는 적지 않습니다', async () => {
    const batch = (await t.seed.batch({ label: '취소할 반납 대장' })).id
    const runner = makeRunner({ tuning: { heartbeatMs: 60 } })
    unwrap(await runner.start(scope))
    const { ids } = unwrap(await queue.enqueue(scope, [{ kind: 'return_wait_signal', payload: { ms: 20_000 }, batchId: batch as BatchId }]))
    await until(async () => (await rowOf(ids[0] as JobId)).status === 'leased', '작업이 빌려짐')
    expect(unwrap(await queue.cancelBatch(scope, batch))).toEqual({ cancelled: 1 })
    // 일꾼이 다음 알림 때 빌림을 잃은 것을 알고 처리기를 멈춥니다.
    await until(() => runner.snapshot().workers.every((worker) => worker.state === 'idle'), '일꾼이 쉬는 상태로 돌아옴')
    expect(await rowOf(ids[0] as JobId)).toMatchObject({ status: 'cancelled', result_json: null })
  })

  it('stop 뒤에도 다시 drain 할 수 있습니다', async () => {
    const runner = makeRunner()
    unwrap(await queue.enqueue(scope, [checkout(1)]))
    expect(unwrap(await runner.drain(scope))).toMatchObject({ done: 1 })
    await runner.stop()
    unwrap(await queue.enqueue(scope, [checkout(2)]))
    expect(unwrap(await runner.drain(scope))).toMatchObject({ done: 1 })
    // 비울 것이 없어도 됩니다.
    expect(unwrap(await runner.drain(scope))).toMatchObject({ done: 0, failed: 0, blocked: 0, restarts: 0 })
  })
})

describe('진행 세기', () => {
  it('일꾼이 돌린 뒤의 진행 값(done/total)이 표를 센 값과 같습니다', async () => {
    const batch = (await t.seed.batch({ label: '대출 대장' })).id
    unwrap(
      await queue.enqueue(scope, [
        ...Array.from({ length: 12 }, (_, index) => checkout(index, { batchId: batch })),
        { kind: 'late_fee_calc', payload: { failUntilAttempt: 99 }, maxAttempts: 1, batchId: batch },
        { kind: 'member_grade_sync', payload: {}, batchId: batch },
        checkout(500),
      ]),
    )
    const summary = unwrap(await makeRunner({ workers: 2 }).drain(scope))
    const all = await rows()
    const inBatch = all.filter((row) => row.batch_id === batch)
    const progress = unwrap(await queue.progress(scope, batch))
    expect(progress.total).toBe(inBatch.length)
    expect(progress.done).toBe(inBatch.filter((row) => row.status === 'done').length)
    expect(progress.failed).toBe(inBatch.filter((row) => row.status === 'failed').length)
    expect(progress.blocked).toBe(inBatch.filter((row) => row.status === 'blocked').length)
    expect(progress).toEqual({ total: 14, queued: 0, leased: 0, done: 12, failed: 1, blocked: 1, awaitingApproval: 0, cancelled: 0 })
    const whole = unwrap(await queue.progress(scope))
    expect(whole.total).toBe(all.length)
    expect(whole.done).toBe(all.filter((row) => row.status === 'done').length)
    // drain 이 돌려준 숫자도 같은 이야기를 합니다.
    expect(summary).toMatchObject({ done: whole.done, failed: whole.failed, blocked: whole.blocked })
  })
})
