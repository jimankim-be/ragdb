/**
 * 남은 벡터 계산을 서버가 저절로 이어 합니다: 뜰 때 한 번, 그 뒤 30초마다 봅니다.
 *
 *   - 할 일이 있고(embedding.work) 기다리거나 도는 작업이 없으면 embed_sync 를 하나 넣습니다.
 *     나중에 다시 해 볼 때는 벡터 파일에 적혀 있습니다. 작업을 앞날의 시각으로 넣지 않습니다.
 *   - 할 일이 없었으면 장부가 바뀐 때만 다시 셉니다. 1시간 뒤에 다시 볼 글(읽어 둔 글이 없던 것)이 있어 가끔은 그냥도 셉니다.
 *   - 장부가 바뀌었으면 없어지거나 가려진 글을 벡터 파일에서 지웁니다(5분에 한 번까지). 멈췄거나 꺼져 있어도 합니다 —
 *     나중에 비밀 의심이 된 글의 앞부분이 파일에 남지 않게.
 *
 * 포트를 연 서버에서만 씁니다(serve.ts). 명령줄만 쓰는 사람은 다음 'ragdb ingest' 때 이어집니다.
 */
import type { Clock, Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { sql } from 'kysely'
import { startWorkers, type Services } from '../main.ts'
import { embeddingOf } from './port.ts'
import type { Embedding } from './service.ts'
import { EMBED_SYNC_KIND, embedSyncJob } from './step.ts'
import { workspaceScope } from './targets.ts'

export const RESUME_EVERY_MS = 30_000
const SWEEP_EVERY_MS = 5 * 60_000
const RECOUNT_MS = 10 * 60_000

export interface EmbedResumer {
  start(): void
  /** 도는 것이 끝나기를 기다립니다 */
  stop(): Promise<void>
  /** 한 번 봅니다. 작업을 넣었으면 true */
  tick(): Promise<boolean>
}

/** 장부에 무엇이든 적히면 달라지는 표시. data_version 은 이 연결이 스스로 쓴 것을 알리지 않아 total_changes() 도 봅니다 */
async function ledgerStamp(db: Store['db']): Promise<string> {
  const mine = await sql<{ n: number }>`select total_changes() as n`.execute(db)
  const others = await sql<{ data_version: number }>`pragma data_version`.execute(db)
  return `${mine.rows[0]?.n ?? ''}/${others.rows[0]?.data_version ?? ''}`
}

export interface ResumeDeps {
  store: Store
  clock: Clock
  embedding: Pick<Embedding, 'work' | 'sweep'>
  scope(): Promise<Scope>
  enqueue(scope: Scope): Promise<boolean>
}

export function createResumer(deps: ResumeDeps): EmbedResumer {
  const { store, clock, embedding } = deps
  let timer: NodeJS.Timeout | null = null
  let running: Promise<boolean> | null = null
  let stopped = false
  /** 할 일이 없었을 때의 장부 */
  let done: { stamp: string; at: number } | null = null
  let swept: { stamp: string; at: number } | null = null

  async function look(): Promise<boolean> {
    const scope = workspaceScope(await deps.scope())
    const now = clock.now()
    const stamp = await ledgerStamp(store.db)
    if (swept === null || (swept.stamp !== stamp && now - swept.at >= SWEEP_EVERY_MS)) {
      // 보지 못했으면 한 것으로 치지 않고 다음에 다시 합니다.
      if ((await embedding.sweep(scope)) !== null) swept = { stamp, at: now }
    }
    if (stopped || (done !== null && done.stamp === stamp && now - done.at < RECOUNT_MS)) return false
    done = null
    const moving = await store.db.selectFrom('job').select('id').where('workspace_id', '=', scope.workspaceId).where('kind', '=', EMBED_SYNC_KIND).where('status', 'in', ['queued', 'leased']).limit(1).executeTakeFirst()
    if (moving !== undefined) return false
    const work = await embedding.work(scope)
    if (work === 'done') done = { stamp, at: now }
    return work === 'now' && !stopped ? deps.enqueue(scope) : false
  }

  const tick = async (): Promise<boolean> => {
    if (running !== null) return running
    running = look()
      .catch((error: unknown) => {
        console.error(`남은 벡터 계산을 잇지 못했습니다(${error instanceof Error ? error.name : typeof error})`)
        return false
      })
      .finally(() => {
        running = null
      })
    return running
  }

  return {
    tick,
    start() {
      if (timer !== null || stopped) return
      timer = setInterval(() => void tick(), RESUME_EVERY_MS)
      timer.unref()
      void tick()
    },
    async stop() {
      stopped = true
      if (timer !== null) clearInterval(timer)
      timer = null
      await running
    },
  }
}

/** 서버의 조립에 잇습니다. 임베딩이 없는 조립이면 아무 일도 하지 않습니다 */
export function createEmbedResumer(services: Pick<Services, 'store' | 'clock' | 'auth' | 'jobs' | 'embedder'>): EmbedResumer {
  const embedding = embeddingOf(services.embedder)
  if (embedding === null) return { start: () => undefined, stop: async () => undefined, tick: async () => false }
  return createResumer({
    store: services.store,
    clock: services.clock,
    embedding,
    async scope() {
      const found = await services.auth.resolve()
      if (found.status !== 'ok') throw new Error('작업 공간을 찾지 못했습니다')
      return found.value
    },
    async enqueue(scope) {
      const added = await services.jobs.queue.enqueue(scope, [embedSyncJob(`resume-${services.clock.now()}`, 0)])
      if (added.status !== 'ok' || added.value.enqueued === 0) return false
      await startWorkers(services, scope)
      return true
    },
  })
}
