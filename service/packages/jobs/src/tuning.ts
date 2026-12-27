/**
 * 대기열과 일꾼의 조절 값. 기본값은 여기 한 곳에 있고, 시험은 짧은 값으로 바꿔 씁니다.
 */
import { DEFAULT_LEASE_MS, HEARTBEAT_INTERVAL_MS } from '@ragdb/core'

/** 대기열(표를 다루는 쪽)의 조절 값 */
export interface QueueTuning {
  /** 다시 시도 간격의 바탕. n 번째 시도가 실패하면 바탕 × 2^(n-1) 만큼 쉽니다 */
  retryBaseMs: number
  /** 다시 시도 간격의 상한 */
  retryMaxMs: number
  /** lease 에 leaseMs 를 주지 않았을 때의 빌림 길이 */
  leaseMs: number
  /** NewJob 에 maxAttempts 를 주지 않았을 때 */
  maxAttempts: number
  /** NewJob 에 timeoutMs 를 주지 않았을 때 */
  timeoutMs: number
  /** prune 에 keep 을 주지 않았을 때 남기는 줄 수 */
  pruneKeep: number
}

export const DEFAULT_QUEUE_TUNING: QueueTuning = {
  retryBaseMs: 2_000,
  retryMaxMs: 60_000,
  leaseMs: DEFAULT_LEASE_MS,
  maxAttempts: 3,
  timeoutMs: 60_000,
  pruneKeep: 1_000,
}

/** 일꾼을 돌리는 쪽(주 스레드)의 조절 값 */
export interface RunnerTuning {
  /** 빌림 한 번의 길이 */
  leaseMs: number
  /** 살아 있음 알림 간격(일꾼의 알림, 주 스레드의 빌림 늘리기 모두) */
  heartbeatMs: number
  /** 집을 작업이 없을 때 다시 보는 간격 */
  pollMs: number
  /** 일꾼이 준비됐다고 알릴 때까지 기다리는 시간 */
  bootTimeoutMs: number
  /** stop 때 하던 작업이 끝나기를 기다리는 시간. 넘기면 일꾼을 끝내고 작업을 대기로 돌립니다 */
  stopGraceMs: number
  /** drain: 집을 수 있는 작업이 남았는데 아무 진행이 없을 때 포기하는 시간 */
  stallMs: number
  /** 작업을 하나도 끝내지 못한 채 일꾼이 잇달아 죽을 때 다시 띄우는 한도 */
  maxCrashRestarts: number
  /** 일꾼 쪽 대기열의 다시 시도 간격 */
  retryBaseMs: number
  retryMaxMs: number
  /** drain 이 끝난 뒤(또는 계속 도는 중 틈틈이) 끝난 작업 줄을 정리할 때 남기는 줄 수. null 이면 스스로 정리하지 않습니다 */
  pruneKeep: number | null
}

export const DEFAULT_RUNNER_TUNING: RunnerTuning = {
  leaseMs: DEFAULT_LEASE_MS,
  heartbeatMs: HEARTBEAT_INTERVAL_MS,
  pollMs: 250,
  bootTimeoutMs: 30_000,
  stopGraceMs: 5_000,
  stallMs: 120_000,
  maxCrashRestarts: 3,
  retryBaseMs: DEFAULT_QUEUE_TUNING.retryBaseMs,
  retryMaxMs: DEFAULT_QUEUE_TUNING.retryMaxMs,
  pruneKeep: DEFAULT_QUEUE_TUNING.pruneKeep,
}

/** 다시 시도 간격: attempts 번째 시도가 실패한 뒤 쉬는 시간 */
export function retryDelayMs(attempts: number, tuning: Pick<QueueTuning, 'retryBaseMs' | 'retryMaxMs'>): number {
  const exponent = Math.min(Math.max(attempts - 1, 0), 20)
  return Math.min(tuning.retryBaseMs * 2 ** exponent, tuning.retryMaxMs)
}

/** setTimeout 이 받는 범위로 맞춥니다 */
export function clampTimerMs(ms: number): number {
  if (!Number.isFinite(ms)) return 2_147_483_647
  return Math.min(Math.max(Math.trunc(ms), 1), 2_147_483_647)
}
