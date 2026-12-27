/**
 * JobQueue 포트 — 작업 대기열(SQLite 표 job)과 그것을 돌리는 일꾼.
 *
 *   JobQueue   표를 다루는 쪽: 넣기, 집기(빌림), 끝·실패·막힘, 묶음 멈춤·이어 하기·취소, 진행 세기
 *   JobRunner  일꾼(worker_threads)을 띄워 대기열을 비우는 쪽
 *
 * 작업은 작고, 같은 입력이면 같은 결과가 되게 만듭니다(꺼졌다 켜면 만료된 빌림을 대기로 돌려 이어 갑니다).
 * 처리기가 없는 종류의 작업은 예외가 아니라 blocked 로 남고 나머지는 계속 돕니다.
 * 구현: packages/jobs.
 */
import type { BatchId, Capability, JobId } from '@ragdb/contract'
import type { ErrorInfo } from '../errors.ts'
import type { JsonObject, JsonValue } from '../json.ts'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export const JOB_STATUSES = ['queued', 'leased', 'done', 'failed', 'blocked', 'awaiting_approval', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

/** 누가 돌리는 작업인가. 실제로 쓰는 것은 node 뿐입니다 */
export const JOB_EXECUTORS = ['node', 'python', 'llm', 'my-claude'] as const
export type JobExecutor = (typeof JOB_EXECUTORS)[number]

export interface NewJob {
  /** 작업 종류. 흐름의 걸음은 pipeline.ts 의 JOB_KINDS */
  kind: string
  payload: JsonObject
  batchId?: BatchId | null
  /** 겹침 방지 키. 같은 키로 두 번 넣으면 한 줄만 남습니다 */
  dedupeKey?: string | null
  /** 큰 값이 먼저. 기본 0 */
  priority?: number
  /** 이 시각(UTC 밀리초) 전에는 집지 않습니다 */
  runAfter?: number
  executor?: JobExecutor
  /** 필요한 능력. 예: 'extractor:hwp'. 없으면 null */
  capability?: string | null
  /** 기능 등급(none: 모델 없이 · local: 내 컴퓨터의 모델 · llm) */
  grade?: Capability
  maxAttempts?: number
  /** 작업 하나의 제한 시간. 넘기면 주 스레드가 일꾼을 끝내고 시도 횟수를 올립니다 */
  timeoutMs?: number
}

export interface LeasedJob {
  id: JobId
  kind: string
  payload: JsonObject
  batchId: BatchId | null
  /** 이번이 몇 번째 시도인가(1부터) */
  attempt: number
  maxAttempts: number
  timeoutMs: number
  leaseExpiresAt: number
}

/** 처리기가 돌려주는 결과 */
export type JobOutcome =
  | { status: 'done'; result?: JsonValue; /** 이어서 넣을 작업(같은 트랜잭션에서 넣습니다) */ next?: NewJob[] }
  | { status: 'failed'; error: ErrorInfo; /** false 면 다시 시도하지 않고 바로 failed */ retryable: boolean }
  | { status: 'blocked'; reason: string; needs: string }

export interface JobProgress {
  total: number
  queued: number
  leased: number
  done: number
  failed: number
  blocked: number
  awaitingApproval: number
  cancelled: number
}

export interface LeaseOptions {
  workerId: string
  executor: JobExecutor
  /** 이 일꾼이 가진 능력 */
  capabilities: string[]
  /** 이 일꾼이 처리기를 가진 작업 종류 */
  kinds: string[]
  limit?: number
  leaseMs?: number
}

export interface JobQueue {
  enqueue(scope: Scope, jobs: NewJob[]): Promise<PortResult<{ ids: JobId[]; enqueued: number; deduped: number }>>
  /** 집기: BEGIN IMMEDIATE 안에서 대기 중인 작업을 빌립니다. 멈춘 묶음의 작업은 집지 않습니다 */
  lease(scope: Scope, options: LeaseOptions): Promise<PortResult<LeasedJob[]>>
  /** 살아 있음 알림: 빌림 만료를 늦춥니다 */
  heartbeat(scope: Scope, jobId: JobId, workerId: string, extendMs: number): Promise<PortResult<void>>
  /** 결과 적기. failed 이고 다시 시도할 수 있으면 간격을 늘려 대기로 돌립니다 */
  complete(scope: Scope, jobId: JobId, workerId: string, outcome: JobOutcome): Promise<PortResult<{ status: JobStatus }>>
  /** 켤 때: 만료된 빌림을 대기로 돌립니다 */
  recoverExpired(scope: Scope): Promise<PortResult<{ requeued: number }>>
  /** 능력이 생겼을 때: 그 능력을 기다리던 blocked 작업을 대기로 돌립니다 */
  unblock(scope: Scope, needs: string): Promise<PortResult<{ requeued: number }>>
  pauseBatch(scope: Scope, batchId: BatchId): Promise<PortResult<void>>
  resumeBatch(scope: Scope, batchId: BatchId): Promise<PortResult<void>>
  cancelBatch(scope: Scope, batchId: BatchId): Promise<PortResult<{ cancelled: number }>>
  /** 진행 세기. batchId 를 주지 않으면 작업 공간 전체. 저장한 값이 아니라 표를 센 값입니다 */
  progress(scope: Scope, batchId?: BatchId): Promise<PortResult<JobProgress>>
  /** 끝난 작업 줄 정리(묶음이 끝나고 keep 줄을 넘는 것) */
  prune(scope: Scope, options?: { keep?: number }): Promise<PortResult<{ removed: number }>>
}

export interface DrainSummary {
  /** 이번에 끝난 작업 수 */
  done: number
  failed: number
  blocked: number
  /** 제한 시간을 넘겨 일꾼을 새로 띄운 횟수 */
  restarts: number
  /** 걸린 시간(밀리초) */
  elapsedMs: number
}

export interface JobRunner {
  /** 일꾼을 띄웁니다(서버용: 계속 돕니다) */
  start(scope: Scope): Promise<PortResult<void>>
  /** 대기 중인 작업이 없어질 때까지 돌리고 돌아옵니다(CLI 용: 서버 없이 프로세스 안에서) */
  drain(scope: Scope, options?: { batchId?: BatchId }): Promise<PortResult<DrainSummary>>
  stop(): Promise<void>
}
