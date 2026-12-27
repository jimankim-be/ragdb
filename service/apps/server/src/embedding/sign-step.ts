/**
 * 글의 서명 걸음 — 작업 대기열에서 돕니다.
 *
 *   text_sig_sync                   서명이 없는 글을 정해진 시간만큼 서명하고(sign.ts), 남았으면 다음 차례를 바로 잇습니다.
 *                                   앞날의 작업으로 넣지 않습니다(까닭은 step.ts).
 *   withTextSigning(handlers, deps)  묶음이 닫히면 새 글만 이어서 합니다. 서명이 하나라도 있을 때만 — '거의 같음'을 열어 본 적이
 *                                   없는 사람에게는 벡터 파일도 뒤에서 도는 셈도 생기지 않습니다.
 *
 * 처음은 화면이 시작합니다(POST /api/v1/near-text/start). 둘이 함께 돌아도 같은 서명을 한 번 더 적을 뿐입니다.
 */
import type { JobHandler, JobOutcome, NewJob } from '@ragdb/core'
import type { Signer } from './sign.ts'
import { closedBatch } from './step.ts'

export const TEXT_SIG_KIND = 'text_sig_sync'
/** 짧게 끊습니다. 그사이 받은 자료가 있으면 그것이 먼저 돕니다 */
const BUDGET_MS = 5_000
const MAX_ROUNDS = 5_000

export function textSigJob(seed: string, round: number): NewJob {
  return {
    kind: TEXT_SIG_KIND,
    payload: { seed, round },
    batchId: null,
    dedupeKey: `${TEXT_SIG_KIND}:${seed}:${round}`,
    // 받기와 읽기, 벡터 계산이 먼저입니다.
    priority: -10,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 2,
    timeoutMs: 10 * 60_000,
  }
}

export function withTextSigning(handlers: Record<string, JobHandler>, deps: { signer: Signer }): Record<string, JobHandler> {
  const finish = handlers.finish_batch

  const wrappedFinish: JobHandler = async (context, job): Promise<JobOutcome> => {
    if (finish === undefined) return { status: 'failed', error: { kind: 'internal', message: 'finish_batch 처리기가 없습니다' }, retryable: false }
    const outcome = await finish(context, job)
    if (outcome.status !== 'done' || !closedBatch(outcome)) return outcome
    // 벡터 파일을 열지 못해도(모르는 판 등) 묶음은 닫힙니다.
    if (!(await deps.signer.started(context.scope).catch(() => false))) return outcome
    const seed = typeof job.payload.batchId === 'string' ? job.payload.batchId : job.id
    return { ...outcome, next: [...(outcome.next ?? []), textSigJob(seed, 0)] }
  }

  const sign: JobHandler = async (context, job): Promise<JobOutcome> => {
    const seed = typeof job.payload.seed === 'string' ? job.payload.seed : job.id
    const round = typeof job.payload.round === 'number' ? job.payload.round : 0
    const result = await deps.signer.sign(context.scope, { budgetMs: BUDGET_MS, signal: context.signal, heartbeat: () => context.heartbeat() })
    // 하나도 적지 못한 차례는 잇지 않습니다. 같은 글에서 되풀이하게 됩니다.
    const more = result.left > 0 && result.signed > 0 && round < MAX_ROUNDS
    return { status: 'done', result: { ...result }, next: more ? [textSigJob(seed, round + 1)] : [] }
  }

  return { ...handlers, finish_batch: wrappedFinish, [TEXT_SIG_KIND]: sign }
}
