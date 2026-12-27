/**
 * 일꾼은 작업 공간에만 묶이고, 받을 프로젝트는 작업이 가지고 다닙니다(실제 일꾼 스레드로 돌려 봅니다).
 */
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createIdFactory, type JobId, type ProductProjectId } from '@ragdb/contract'
import { systemClock, unwrap, withProject, type JsonObject } from '@ragdb/core'
import { createTempHome, openTestStore, type TempHome, type TestStore } from '@ragdb/testkit'
import { createJobQueue, createJobRunner, type SqliteJobQueue, type SupervisedJobRunner } from './index.ts'

const LOANS = 'prj_loans0001' as ProductProjectId
const RETURNS = 'prj_returns001' as ProductProjectId

let temp: TempHome
let t: TestStore
let queue: SqliteJobQueue
let runner: SupervisedJobRunner

beforeEach(async () => {
  temp = await createTempHome('ragdb-jobs-project-')
  t = await openTestStore({ home: temp.home })
  queue = createJobQueue({ store: t.store, clock: systemClock, ids: createIdFactory(), tuning: { retryBaseMs: 30, retryMaxMs: 120 } })
  runner = createJobRunner({
    queue,
    home: temp.home,
    assembly: { modulePath: fileURLToPath(new URL('./testing/library-assembly.ts', import.meta.url)), options: { logDir: join(temp.root, 'ran') } },
    clock: systemClock,
    workers: 2,
    tuning: { leaseMs: 1_500, heartbeatMs: 150, pollMs: 40, stopGraceMs: 1_500, retryBaseMs: 30, retryMaxMs: 120, pruneKeep: null },
  })
})

afterEach(async () => {
  await runner.stop()
  await t.cleanup()
  await temp.cleanup()
})

async function projectSeenBy(id: JobId): Promise<unknown> {
  for (let at = 0; at < 600; at += 1) {
    const row = await t.store.db.selectFrom('job').select(['status', 'result_json']).where('id', '=', id).executeTakeFirstOrThrow()
    if (row.status === 'done') return (JSON.parse(row.result_json as string) as JsonObject).projectId
    if (row.status === 'failed' || row.status === 'blocked') throw new Error(row.status)
    await sleep(20)
  }
  throw new Error('작업이 끝나지 않았습니다')
}
const idOfKey = async (key: string): Promise<JobId> => (await t.store.db.selectFrom('job').select('id').where('dedupe_key', '=', key).executeTakeFirstOrThrow()).id

it('기본 프로젝트로 계속 도는 중에 다른 프로젝트로 start 해도 같은 일꾼이 이어서 돕니다', async () => {
  unwrap(await runner.start(t.scope))
  const before = runner.snapshot().workers.map((worker) => worker.workerId)
  unwrap(await runner.start(withProject(t.scope, LOANS)))
  unwrap(await runner.drain(withProject(t.scope, RETURNS)))
  expect(runner.snapshot().workers.map((worker) => worker.workerId)).toEqual(before)
})

it('작업마다 넣은 쪽의 프로젝트로 돌고, 다시 시도와 이음 작업도 그 프로젝트를 물려받습니다', async () => {
  unwrap(await runner.start(t.scope))
  const next = [
    { kind: 'expand_archive', payload: {}, dedupeKey: 'loan-zip' },
    { kind: 'drift_sync', payload: {}, dedupeKey: 'loan-drift' },
  ] as unknown as JsonObject[]
  const loans = unwrap(await queue.enqueue(withProject(t.scope, LOANS), [{ kind: 'receive_files', payload: { failUntilAttempt: 1, next } }])).ids[0] as JobId
  const returns = unwrap(await queue.enqueue(withProject(t.scope, RETURNS), [{ kind: 'receive_files', payload: {} }])).ids[0] as JobId
  expect(await projectSeenBy(loans)).toBe(LOANS)
  expect(await projectSeenBy(returns)).toBe(RETURNS)
  expect(await projectSeenBy(await idOfKey('loan-zip'))).toBe(LOANS)
  // 자료를 들이지 않는 작업은 고른 프로젝트로 좁히지 않습니다.
  expect(await projectSeenBy(await idOfKey('loan-drift'))).toBeNull()
})

it('일꾼을 처음 띄운 요청의 프로젝트가, 프로젝트가 적히지 않은 작업(앞 판이 넣은 것)에 새지 않습니다', async () => {
  const old = unwrap(await queue.enqueue(withProject(t.scope, null), [{ kind: 'receive_files', payload: {} }])).ids[0] as JobId
  unwrap(await runner.start(withProject(t.scope, LOANS)))
  expect(await projectSeenBy(old)).toBeNull()
})
