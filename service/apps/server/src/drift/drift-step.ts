/**
 * 어긋남 살피기 걸음 — 묶음이 닫히면 이름 색인과 문서 견주기를 뒤에서 이어 돌립니다.
 *
 *   withDriftSync(handlers, deps)   finish_batch 가 묶음을 닫으면 drift_sync 작업 하나를 잇습니다(묶음에 묶지 않습니다 — 영수증을 기다리게 하지 않습니다).
 *   drift_sync                      drift.sync 를 정해진 시간만큼 돌리고, 남은 것이 있으면 다음 차례를 잇습니다.
 *
 *                                   작업 공간마다 한 줄기만 돕니다: 다른 줄기가 기다리고 있으면 거기에 맡기고, 돌고 있으면 조금 뒤에 다시 봅니다.
 *                                   견주다 오류가 나면 쉬었다가 다시 잇습니다(몇 번까지). 그래도 안 되면 '확인 필요'로 남습니다.
 *   resumeDrift(deps, scope)        남은 견주기가 있는데 맡은 작업이 없으면 하나 넣습니다(서버를 켤 때, 묶음을 되돌린 뒤, 프로젝트를 고친 뒤).
 *
 * 화면도 같은 sync 를 부릅니다(POST /api/v1/drift/sync). 둘이 겹쳐도 됩니다 — 자료마다 한 트랜잭션으로 덮어쓰는 일입니다.
 */
import type { Clock, JobHandler, JobOutcome, JobQueue, NewJob, Scope } from '@ragdb/core'
import { systemClock } from '@ragdb/core'
import type { Drift, DriftSyncResult } from './drift.ts'

export const DRIFT_SYNC_KIND = 'drift_sync'
const BUDGET_MS = 20_000
const MAX_ROUNDS = 500
/** 다른 줄기가 도는 동안 다시 볼 때까지 */
const WAIT_MS = 3_000
/** 오류 뒤에 쉬는 시간. 다 쓰면 그만둡니다 */
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000]

function driftJob(seed: string, round: number, later: { runAfter?: number; failures?: number } = {}): NewJob {
  return {
    kind: DRIFT_SYNC_KIND,
    payload: { seed, round, ...(later.failures === undefined ? {} : { failures: later.failures }) },
    ...(later.runAfter === undefined ? {} : { runAfter: later.runAfter }),
    batchId: null,
    dedupeKey: `${DRIFT_SYNC_KIND}:${seed}:${round}`,
    priority: 0,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 2,
    timeoutMs: 5 * 60_000,
  }
}

export function withDriftSync(handlers: Record<string, JobHandler>, deps: { drift: Pick<Drift, 'sync' | 'strand'>; clock?: Clock }): Record<string, JobHandler> {
  const clock = deps.clock ?? systemClock
  const finish = handlers.finish_batch

  const wrappedFinish: JobHandler = async (context, job): Promise<JobOutcome> => {
    if (finish === undefined) return { status: 'failed', error: { kind: 'internal', message: 'finish_batch 처리기가 없습니다' }, retryable: false }
    const outcome = await finish(context, job)
    const result = outcome.status === 'done' ? outcome.result : undefined
    const closed = typeof result === 'object' && result !== null && !Array.isArray(result) && result.closed === true
    if (outcome.status !== 'done' || !closed) return outcome
    const seed = typeof job.payload.batchId === 'string' ? job.payload.batchId : job.id
    return { ...outcome, next: [...(outcome.next ?? []), driftJob(seed, 0)] }
  }

  const driftSync: JobHandler = async (context, job): Promise<JobOutcome> => {
    const seed = typeof job.payload.seed === 'string' ? job.payload.seed : job.id
    const round = typeof job.payload.round === 'number' ? job.payload.round : 0
    const failures = typeof job.payload.failures === 'number' ? job.payload.failures : 0
    // 기다리는 다른 작업이 있으면 그것이 이 묶음까지 함께 봅니다. 돌고 있는 것은 이 묶음이 닫히기 전에 셌을 수 있어 조금 뒤에 다시 봅니다.
    const other = await deps.drift.strand(context.scope, job.id)
    if (other === 'queued') return { status: 'done', result: { joined: true } }
    if (other === 'running') return { status: 'done', result: { waited: true }, next: round < MAX_ROUNDS ? [driftJob(seed, round + 1, { runAfter: clock.now() + WAIT_MS, failures })] : [] }

    let result: DriftSyncResult
    try {
      result = await deps.drift.sync(context.scope, { budgetMs: BUDGET_MS })
    } catch (error) {
      const wait = RETRY_MS[failures]
      if (wait === undefined) throw error
      console.error(`문서와 코드를 견주다 멈췄습니다. ${Math.round(wait / 1000)}초 뒤에 다시 합니다(${failures + 1}번째): ${error instanceof Error ? error.message : String(error)}`)
      return { status: 'done', result: { retryLater: true }, next: [driftJob(seed, round + 1, { runAfter: clock.now() + wait, failures: failures + 1 })] }
    }
    const progressed = result.code + result.docs + result.resolved > 0
    // 나아가지 못했으면 잇지 않습니다(같은 자리에서 맴돌지 않게).
    const next = result.pending > 0 && progressed && round < MAX_ROUNDS ? [driftJob(seed, round + 1)] : []
    return { status: 'done', result: { ...result }, next }
  }

  return { ...handlers, finish_batch: wrappedFinish, [DRIFT_SYNC_KIND]: driftSync }
}

/** 남은 견주기가 있는데 맡은 작업이 없으면 하나 넣습니다. 넣었으면 true — 부른 쪽이 일꾼을 띄웁니다 */
export async function resumeDrift(deps: { drift: Pick<Drift, 'pending' | 'strand'>; queue: Pick<JobQueue, 'enqueue'>; clock: Clock }, scope: Scope): Promise<boolean> {
  if ((await deps.drift.strand(scope, null)) !== 'none' || (await deps.drift.pending(scope)) === 0) return false
  const added = await deps.queue.enqueue(scope, [driftJob(`resume-${deps.clock.now()}`, 0)])
  return added.status === 'ok' && added.value.enqueued > 0
}
