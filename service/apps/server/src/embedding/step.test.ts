/**
 * 벡터 계산 걸음 — 작업이 겹쳐도 한 번에 하나만 셈하고, 미룬 것은 잃지 않습니다. 임베딩은 가짜이고 네트워크에 나가지 않습니다.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { JobHandler, LeasedJob, PortResult } from '@ragdb/core'
import { createJobQueue } from '@ragdb/jobs'
import { createIdFactory } from '@ragdb/contract'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { embedSyncJob, EMBED_SYNC_KIND, withEmbeddingSync } from './step.ts'

const WORKER = 'worker-test'
let t: TestStore
let now: number
const clock = { now: () => now }

beforeEach(async () => {
  t = await openTestStore()
  now = 1_798_000_000_000
})
afterEach(async () => t.cleanup())

const okOf = <T>(result: PortResult<T>): T => {
  if (result.status !== 'ok') throw new Error(JSON.stringify(result))
  return result.value
}

/** 남은 글의 목록을 먼저 만들고 하나씩 보내는, 진짜 sync 와 같은 차례의 가짜 */
function fakeEmbedding(docs: Set<string>) {
  const have = new Set<string>()
  const sent: string[] = []
  return {
    docs,
    sent,
    isOn: async () => true,
    sync: async () => {
      const todo = [...docs].filter((doc) => !have.has(doc))
      for (const doc of todo) {
        sent.push(doc)
        await sleep(5)
        have.add(doc)
      }
      return { embedded: todo.length, pending: 0, stopped: null, next: 'none' as const }
    },
  }
}

describe('embed_sync 가 겹칠 때', () => {
  it('함께 잡혀도, 도는 중에 잡혀도 같은 글을 두 번 보내지 않고 미룬 것이 새 글을 마저 셈합니다', async () => {
    const queue = createJobQueue({ store: t.store, clock, ids: createIdFactory({ now: clock.now }) })
    const embedding = fakeEmbedding(new Set(['가', '나', '다']))
    const handler = withEmbeddingSync({}, { embedding, store: t.store, clock })[EMBED_SYNC_KIND] as JobHandler
    const lease = async (limit: number): Promise<LeasedJob[]> => okOf(await queue.lease(t.scope, { workerId: WORKER, executor: 'node', capabilities: [], kinds: [EMBED_SYNC_KIND], limit }))
    const run = async (job: LeasedJob) => {
      const outcome = await handler({ scope: t.scope, workerId: WORKER, signal: new AbortController().signal, heartbeat: () => undefined }, job)
      okOf(await queue.complete(t.scope, job.id, WORKER, outcome))
      return outcome
    }

    // 둘이 함께 잡힘: 서로를 보고 둘 다 미루되, 하나가 먼저 돌아옵니다.
    okOf(await queue.enqueue(t.scope, [embedSyncJob('a', 0), embedSyncJob('b', 0)]))
    const both = await lease(2)
    expect(both).toHaveLength(2)
    await Promise.all(both.map(run))
    expect(new Set(embedding.sent).size).toBe(embedding.sent.length)

    // 하나가 도는 중에 다른 것이 잡힘: 그사이 들어온 새 글은 미룬 것이 셈합니다.
    now += 1_000
    const [first] = await lease(2)
    const running = run(first as LeasedJob)
    await sleep(2)
    embedding.docs.add('라')
    now += 4_000
    const [second] = await lease(2)
    expect(second).toBeDefined()
    expect(await run(second as LeasedJob)).toMatchObject({ status: 'done', result: { waited: 2 } })
    await running
    for (let round = 0; round < 5; round += 1) {
      now += 5_000
      for (const job of await lease(2)) await run(job)
    }
    expect([...embedding.sent].sort()).toEqual(['가', '나', '다', '라'])
    expect(await t.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).execute()).toEqual([])
  })
})

describe('이어 하기', () => {
  it("이어 하라고 하면 다음 차례를 바로 넣고, 아니면 앞날의 작업도 남기지 않습니다('ragdb ingest' 가 바로 돌아오게)", async () => {
    let next: 'now' | 'none' = 'now'
    const embedding = { isOn: async () => true, sync: async () => ({ embedded: 0, pending: 3, stopped: '까닭', next }) }
    const handler = withEmbeddingSync({}, { embedding, store: t.store, clock })[EMBED_SYNC_KIND] as JobHandler
    const context = { scope: t.scope, workerId: WORKER, signal: new AbortController().signal, heartbeat: () => undefined }
    const job = { id: 'job_x', ...embedSyncJob('a', 2) } as unknown as LeasedJob
    const more = await handler(context, job)
    expect(more.status === 'done' && more.next?.map((one) => [one.payload.round, one.runAfter])).toEqual([[3, undefined]])
    next = 'none'
    expect(await handler(context, job)).toMatchObject({ status: 'done', next: [] })
  })
})
