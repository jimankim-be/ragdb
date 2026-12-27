/**
 * 벡터 계산 걸음 — 작업 대기열에서 돕니다.
 *
 *   withEmbeddingSync(handlers, deps)   finish_batch 가 묶음을 닫으면 embed_sync 작업 하나를 잇습니다(묶음에 묶지 않습니다 —
 *                                       영수증을 기다리게 하지 않습니다). 임베딩이 꺼져 있으면 넣지 않습니다.
 *   embed_sync                          embedding.sync 를 정해진 시간만큼 돌리고, 이어 하라고 하면 다음 차례를 바로 잇습니다.
 *                                       나중에 다시 해 볼 것은 작업으로 넣지 않습니다 — runner.drain 은 앞날의 작업도 기다려서
 *                                       'ragdb ingest' 가 돌아오지 않게 됩니다. 때는 벡터 파일에 적히고 resume.ts 가 봅니다.
 *
 * 화면의 '계산 시작'도 같은 작업을 넣습니다(POST /api/v1/embedding/sync).
 *
 * 한 작업 공간에서 embed_sync 는 한 번에 하나만 셈합니다. 일꾼이 여럿이라 묶음 둘이 비슷하게 닫히면 작업도 둘이 되는데,
 * 함께 돌면 남은 글의 목록을 각자 만들어 같은 글을 두 번 보냅니다(바깥 API 면 사용자의 토큰을 두 번 씁니다).
 * 도는 것이 있으면 나중 것은 조금 뒤로 미룹니다. 버리지는 않습니다 — 먼저 돌던 것이 모르는 새 글이 있을 수 있습니다.
 * 계산이 실패하면(Ollama 가 꺼짐, 키가 틀림) 작업은 '끝남'으로 닫고 까닭을 설정의 마지막 오류에 적습니다(화면이 보입니다).
 */
import type { Clock, JobHandler, JobOutcome, NewJob, Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import type { Embedding } from './service.ts'

export const EMBED_SYNC_KIND = 'embed_sync'
const BUDGET_MS = 20_000
const MAX_ROUNDS = 5_000
/** 다른 embed_sync 가 돌고 있을 때 미루는 시간. 동시에 잡힌 것끼리는 id 가 가장 앞선 것이 먼저 돌아옵니다(함께 미루기만 되풀이하지 않게) */
const WAIT_MS = 5_000
const WAIT_FIRST_MS = 1_000

export function embedSyncJob(seed: string, round: number, waited?: { times: number; runAfter: number }): NewJob {
  return {
    kind: EMBED_SYNC_KIND,
    payload: { seed, round, ...(waited === undefined ? {} : { waited: waited.times }) },
    batchId: null,
    dedupeKey: `${EMBED_SYNC_KIND}:${seed}:${round}${waited === undefined ? '' : `:w${waited.times}`}`,
    ...(waited === undefined ? {} : { runAfter: waited.runAfter }),
    priority: 0,
    executor: 'node',
    capability: null,
    grade: 'local',
    maxAttempts: 2,
    timeoutMs: 10 * 60_000,
  }
}

/** finish_batch 가 이번에 묶음을 닫았는가 */
export function closedBatch(outcome: JobOutcome): boolean {
  const result = outcome.status === 'done' ? outcome.result : undefined
  return typeof result === 'object' && result !== null && !Array.isArray(result) && result.closed === true
}

export function withEmbeddingSync(handlers: Record<string, JobHandler>, deps: { embedding: Pick<Embedding, 'isOn' | 'sync'>; store: Store; clock: Clock }): Record<string, JobHandler> {
  const finish = handlers.finish_batch

  const wrappedFinish: JobHandler = async (context, job): Promise<JobOutcome> => {
    if (finish === undefined) return { status: 'failed', error: { kind: 'internal', message: 'finish_batch 처리기가 없습니다' }, retryable: false }
    const outcome = await finish(context, job)
    if (outcome.status !== 'done' || !closedBatch(outcome)) return outcome
    // 꺼져 있으면 작업을 넣지 않습니다(켤 때 화면이 계산을 시작합니다).
    if (!(await deps.embedding.isOn(context.scope))) return outcome
    const seed = typeof job.payload.batchId === 'string' ? job.payload.batchId : job.id
    return { ...outcome, next: [...(outcome.next ?? []), embedSyncJob(seed, 0)] }
  }

  /** 지금 돌고 있는 다른 embed_sync. 빌림은 처리기를 부르기 전에 장부에 적히므로, 둘 다 '없다'고 보는 일은 없습니다 */
  const othersRunning = async (scope: Scope, jobId: string): Promise<string[]> =>
    (await deps.store.db.selectFrom('job').select('id').where('workspace_id', '=', scope.workspaceId).where('kind', '=', EMBED_SYNC_KIND).where('status', '=', 'leased').execute())
      .map((row) => row.id as string)
      .filter((id) => id !== jobId)

  const embedSync: JobHandler = async (context, job): Promise<JobOutcome> => {
    const seed = typeof job.payload.seed === 'string' ? job.payload.seed : job.id
    const round = typeof job.payload.round === 'number' ? job.payload.round : 0
    const others = await othersRunning(context.scope, job.id)
    if (others.length > 0) {
      const times = (typeof job.payload.waited === 'number' ? job.payload.waited : 0) + 1
      const runAfter = deps.clock.now() + (others.every((id) => job.id < id) ? WAIT_FIRST_MS : WAIT_MS)
      return { status: 'done', result: { waited: times }, next: [embedSyncJob(seed, round, { times, runAfter })] }
    }
    const result = await deps.embedding.sync(context.scope, { budgetMs: BUDGET_MS, signal: context.signal, heartbeat: () => context.heartbeat() })
    const next = result.next === 'now' && round < MAX_ROUNDS ? [embedSyncJob(seed, round + 1)] : []
    return { status: 'done', result: { ...result }, next }
  }

  return { ...handlers, finish_batch: wrappedFinish, [EMBED_SYNC_KIND]: embedSync }
}
