/**
 * 작업 대기열 — 장부의 job 표를 다루는 쪽(JobQueue 포트의 구현).
 *
 * 줄 하나의 한살이
 *
 *     queued ──lease──▶ leased ──complete(done)──────────────▶ done
 *        ▲                │  ├─complete(failed, 다시 시도 가능, 한도 안)──▶ queued (run_after 를 뒤로)
 *        │                │  ├─complete(failed, 한도 닿음 또는 다시 시도 불가)──▶ failed
 *        │                │  └─complete(blocked)──▶ blocked ──unblock(needs)──▶ queued
 *        │                └─빌림 만료 + recoverExpired──▶ queued (한도에 닿았으면 failed)
 *        └─ 처리기나 능력이 없는 줄은 blockUnrunnable 이 blocked 로 옮깁니다(일꾼이 부릅니다)
 *     cancelBatch 는 그 묶음의 끝나지 않은 줄을 cancelled 로 옮깁니다.
 *
 * 약속
 *   - 쓰기는 전부 store.write(쓰기 트랜잭션 도우미) 안에서 trx 로만 합니다.
 *   - 모든 질의에 workspace_id 조건을 겁니다.
 *   - 시도 횟수(attempts)는 집을 때 올립니다. 그래야 일꾼이 죽거나 제한 시간을 넘긴 시도도 셉니다.
 *     막힘(blocked)으로 끝난 시도는 세지 않습니다(되돌립니다).
 *   - 결과는 '이 일꾼이 지금 빌린 줄'에만 적습니다. 빌림을 잃은 일꾼의 결과는 conflict 로 돌려보내고 적지 않습니다.
 *   - 예상할 수 있는 실패는 예외가 아니라 failed 결과로 돌려줍니다.
 */
import type { BatchId, IdFactory, JobId, ProductProjectId, WorkspaceId } from '@ragdb/contract'
import {
  ERROR_KINDS,
  JOB_EXECUTORS,
  failed,
  failedFrom,
  noHandlerOutcome,
  ok,
  type Clock,
  type ErrorInfo,
  type ErrorKind,
  type JobExecutor,
  type JobOutcome,
  type JobProgress,
  type JobQueue,
  type JobStatus,
  type JsonObject,
  type LeaseOptions,
  type LeasedJob,
  type NewJob,
  type PortResult,
  type Scope,
} from '@ragdb/core'
import type { Database, JobTable, Store } from '@ragdb/store'
import { sql, type ExpressionBuilder, type Transaction } from 'kysely'
import { DEFAULT_QUEUE_TUNING, retryDelayMs, type QueueTuning } from './tuning.ts'

type Trx = Transaction<Database>

/** 아직 돌 수 있는 줄(묶음이 '끝났다'고 보지 않는 상태) */
const ACTIVE_STATUSES: readonly JobStatus[] = ['queued', 'leased']
/** cancelBatch 가 취소로 옮기는 상태 */
const CANCELLABLE_STATUSES: readonly JobStatus[] = ['queued', 'leased', 'blocked', 'awaiting_approval']
/** prune 이 지우는 상태. failed 와 blocked 는 사람이 봐야 하므로 남깁니다 */
const PRUNABLE_STATUSES: readonly JobStatus[] = ['done', 'cancelled']
/** 같은 겹침 방지 키로 다시 넣으면 되살리는 상태 */
const REVIVABLE_STATUSES: readonly JobStatus[] = ['failed', 'cancelled']

const MAX_KIND_LENGTH = 200
const MAX_MESSAGE_LENGTH = 2_000

/**
 * 받을 프로젝트를 작업 내용에 적어 두는 종류. 자료를 새로 들이고 프로젝트에 잇는 걸음들입니다.
 * 일꾼은 작업 공간에만 묶이므로(runner.ts), 어느 프로젝트로 받는지는 작업이 스스로 가지고 다녀야 합니다.
 *   넣을 때(enqueue)        부른 쪽 Scope 의 프로젝트를 payload.projectId 에 적습니다.
 *   이어 넣을 때(complete)  앞 작업의 payload.projectId 를 물려받습니다(앞 작업에 없으면 적지 않습니다).
 */
export const PROJECT_JOB_KINDS: readonly string[] = ['receive_files', 'expand_archive', 'expand_mail']

/** 작업에 적힌 받을 프로젝트. 적히지 않은 작업(앞 판이 넣은 것, 다른 종류)이면 null */
export function projectOfJob(job: { kind: string; payload: JsonObject }): ProductProjectId | null {
  const value = PROJECT_JOB_KINDS.includes(job.kind) ? job.payload.projectId : undefined
  return typeof value === 'string' && value !== '' ? (value as ProductProjectId) : null
}

function carryProject(job: NewJob, projectId: ProductProjectId | null): NewJob {
  if (projectId === null || !PROJECT_JOB_KINDS.includes(job?.kind) || !isPlainObject(job.payload) || job.payload.projectId !== undefined) return job
  return { ...job, payload: { ...job.payload, projectId } }
}

export interface JobQueueDeps {
  store: Store
  clock: Clock
  ids: IdFactory
  /** 다시 시도 간격·기본 빌림 길이 등. 주지 않은 값은 DEFAULT_QUEUE_TUNING */
  tuning?: Partial<QueueTuning>
}

/** lease 에 더 줄 수 있는 것(포트의 LeaseOptions 에 없는 것) */
export interface LeaseExtras {
  /** 이 묶음의 작업만 집습니다 */
  batchId?: BatchId | null
}

export interface UnrunnableFilter {
  executor: JobExecutor
  /** 일꾼이 처리기를 가진 작업 종류 */
  kinds: string[]
  /** 일꾼이 가진 능력 */
  capabilities: string[]
  batchId?: BatchId | null
  /** 한 번에 옮기는 줄 수. 기본 500 */
  limit?: number
}

export interface PendingWork {
  /** 지금 집을 수 있는 줄(대기, 멈춘 묶음 아님, run_after 지남) */
  ready: number
  /** 다시 시도를 기다리는 줄(대기, run_after 가 아직) */
  waiting: number
  /** waiting 가운데 가장 이른 run_after */
  nextRunAfter: number | null
  /** 빌려 간 줄(누가 빌렸든) */
  leased: number
}

/**
 * 포트에 없지만 일꾼과 주 스레드가 쓰는 것. `queue[QUEUE_INTERNALS]` 로 꺼냅니다.
 * 이 꾸러미 안에서만 씁니다.
 */
export interface QueueInternals {
  /** 처리기나 능력이 없어 이 일꾼들이 돌릴 수 없는 대기 줄을 blocked 로 옮깁니다(멈춘 묶음의 줄은 건드리지 않습니다) */
  blockUnrunnable(scope: Scope, filter: UnrunnableFilter): Promise<PortResult<{ blocked: Array<{ id: JobId; kind: string; needs: string }>; more: boolean }>>
  /** 아직 돌 것이 남았는지(drain 이 끝났는지 정하는 데 씁니다) */
  pendingWork(scope: Scope, filter: { executor: JobExecutor; batchId?: BatchId | null }): Promise<PortResult<PendingWork>>
  /** 빌린 줄을 시도 횟수를 세지 않고 대기로 돌립니다(멈춤 요청으로 일꾼을 끝냈을 때) */
  release(scope: Scope, jobId: JobId, workerId: string): Promise<PortResult<{ released: boolean }>>
  /** 여러 needs 를 한 번에 풉니다 */
  unblockMany(scope: Scope, needs: string[]): Promise<PortResult<{ requeued: number }>>
}

export const QUEUE_INTERNALS: unique symbol = Symbol.for('ragdb.jobs.queue-internals')

export interface SqliteJobQueue extends JobQueue {
  lease(scope: Scope, options: LeaseOptions & LeaseExtras): Promise<PortResult<LeasedJob[]>>
  /** 만료된 빌림을 되돌립니다. 시도 한도에 닿은 줄은 failed 로 적고 그 수를 failed 로 알립니다 */
  recoverExpired(scope: Scope): Promise<PortResult<{ requeued: number; failed: number }>>
  [QUEUE_INTERNALS]: QueueInternals
}

interface NormalizedJob {
  kind: string
  payloadJson: string
  batchId: BatchId | null
  dedupeKey: string | null
  priority: number
  runAfter: number
  executor: JobExecutor
  capability: string | null
  grade: JobTable['grade']
  maxAttempts: number
  timeoutMs: number
}

type Normalized = { ok: true; job: NormalizedJob } | { ok: false; message: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clip(text: string, max = MAX_MESSAGE_LENGTH): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function normalizeJob(job: NewJob, now: number, tuning: QueueTuning, inheritBatchId: BatchId | null): Normalized {
  if (!isPlainObject(job)) return { ok: false, message: '작업이 객체가 아닙니다' }
  if (typeof job.kind !== 'string' || job.kind.trim() === '' || job.kind.length > MAX_KIND_LENGTH) return { ok: false, message: '작업 종류(kind)가 비었거나 너무 깁니다' }
  if (!isPlainObject(job.payload)) return { ok: false, message: `작업 내용(payload)이 객체가 아닙니다: ${job.kind}` }
  let payloadJson: string
  try {
    payloadJson = JSON.stringify(job.payload)
  } catch {
    return { ok: false, message: `작업 내용(payload)을 JSON 으로 적을 수 없습니다: ${job.kind}` }
  }
  const priority = job.priority ?? 0
  if (!Number.isSafeInteger(priority)) return { ok: false, message: `우선순위(priority)가 정수가 아닙니다: ${job.kind}` }
  const maxAttempts = job.maxAttempts ?? tuning.maxAttempts
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) return { ok: false, message: `시도 한도(maxAttempts)는 1 이상의 정수여야 합니다: ${job.kind}` }
  const timeoutMs = job.timeoutMs ?? tuning.timeoutMs
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) return { ok: false, message: `제한 시간(timeoutMs)은 1 이상의 정수여야 합니다: ${job.kind}` }
  const runAfter = job.runAfter ?? now
  if (!Number.isSafeInteger(runAfter)) return { ok: false, message: `실행 시각(runAfter)이 정수가 아닙니다: ${job.kind}` }
  const executor = job.executor ?? 'node'
  if (!JOB_EXECUTORS.includes(executor)) return { ok: false, message: `모르는 실행 주체(executor)입니다: ${String(executor)}` }
  const dedupeKey = job.dedupeKey ?? null
  if (dedupeKey !== null && (typeof dedupeKey !== 'string' || dedupeKey === '')) return { ok: false, message: `겹침 방지 키(dedupeKey)가 빈 글자입니다: ${job.kind}` }
  const capability = job.capability ?? null
  if (capability !== null && (typeof capability !== 'string' || capability === '')) return { ok: false, message: `필요한 능력(capability)이 빈 글자입니다: ${job.kind}` }
  return {
    ok: true,
    job: {
      kind: job.kind,
      payloadJson,
      // batchId 를 적지 않은(undefined) 이음 작업은 앞 작업의 묶음을 물려받습니다. null 은 '묶음 없음'을 뜻합니다.
      batchId: job.batchId === undefined ? inheritBatchId : job.batchId,
      dedupeKey,
      priority,
      runAfter,
      executor,
      capability,
      grade: job.grade ?? 'none',
      maxAttempts,
      timeoutMs,
    },
  }
}

function freshColumns(job: NormalizedJob, now: number): Omit<JobTable, 'id' | 'workspace_id' | 'created_at'> {
  return {
    kind: job.kind,
    payload_json: job.payloadJson,
    status: 'queued',
    priority: job.priority,
    attempts: 0,
    max_attempts: job.maxAttempts,
    run_after: job.runAfter,
    lease_owner: null,
    lease_expires_at: null,
    heartbeat_at: null,
    batch_id: job.batchId,
    dedupe_key: job.dedupeKey,
    executor: job.executor,
    capability: job.capability,
    grade: job.grade,
    timeout_ms: job.timeoutMs,
    error_kind: null,
    error_message: null,
    blocked_reason: null,
    blocked_needs: null,
    result_json: null,
    updated_at: now,
    finished_at: null,
  }
}

type InsertResult = { id: JobId; how: 'inserted' | 'revived' | 'deduped' }

/** 줄 하나를 넣습니다. 같은 겹침 방지 키의 줄이 있으면 넣지 않습니다(실패·취소로 끝난 줄이면 되살립니다) */
async function insertJob(trx: Trx, ws: WorkspaceId, ids: IdFactory, job: NormalizedJob, now: number): Promise<InsertResult> {
  if (job.dedupeKey !== null) {
    const existing = await trx.selectFrom('job').select(['id', 'status']).where('workspace_id', '=', ws).where('dedupe_key', '=', job.dedupeKey).executeTakeFirst()
    if (existing !== undefined) {
      if (!REVIVABLE_STATUSES.includes(existing.status)) return { id: existing.id, how: 'deduped' }
      await trx.updateTable('job').set(freshColumns(job, now)).where('workspace_id', '=', ws).where('id', '=', existing.id).execute()
      return { id: existing.id, how: 'revived' }
    }
  }
  const id = ids.newId('job')
  await trx
    .insertInto('job')
    .values({ id, workspace_id: ws, created_at: now, ...freshColumns(job, now) })
    .execute()
  return { id, how: 'inserted' }
}

/** 멈춘 묶음의 줄이 아니다 */
function notPaused(eb: ExpressionBuilder<Database, 'job'>) {
  return eb.or([
    eb('job.batch_id', 'is', null),
    eb.not(
      eb.exists(
        eb
          .selectFrom('batch')
          .select(sql<number>`1`.as('one'))
          .whereRef('batch.id', '=', 'job.batch_id')
          .whereRef('batch.workspace_id', '=', 'job.workspace_id')
          .where('batch.paused_at', 'is not', null),
      ),
    ),
  ])
}

/** 이 일꾼의 능력으로 돌릴 수 있다 */
function capabilityMatches(eb: ExpressionBuilder<Database, 'job'>, capabilities: string[]) {
  return capabilities.length === 0 ? eb('job.capability', 'is', null) : eb.or([eb('job.capability', 'is', null), eb('job.capability', 'in', capabilities)])
}

function parsePayload(json: string): JsonObject | null {
  try {
    const parsed: unknown = JSON.parse(json)
    return isPlainObject(parsed) ? (parsed as JsonObject) : null
  } catch {
    return null
  }
}

function sanitizeError(error: ErrorInfo): { kind: ErrorKind; message: string } {
  const kind = ERROR_KINDS.includes(error?.kind) ? error.kind : 'internal'
  const message = typeof error?.message === 'string' && error.message !== '' ? error.message : '까닭을 적지 않은 실패'
  return { kind, message: clip(message) }
}

const CLEAR_LEASE = { lease_owner: null, lease_expires_at: null, heartbeat_at: null } as const

export function createSqliteJobQueue(deps: JobQueueDeps): SqliteJobQueue {
  const { store, clock, ids } = deps
  const tuning: QueueTuning = { ...DEFAULT_QUEUE_TUNING, ...deps.tuning }

  /** 예외를 failed 결과로 바꿉니다(장부가 끝내 잠겨 있으면 busy) */
  async function guarded<T>(fn: () => Promise<PortResult<T>>): Promise<PortResult<T>> {
    try {
      return await fn()
    } catch (error) {
      return failedFrom(error)
    }
  }

  async function enqueue(scope: Scope, jobs: NewJob[]): Promise<PortResult<{ ids: JobId[]; enqueued: number; deduped: number }>> {
    return guarded(async () => {
      const now = clock.now()
      const normalized: NormalizedJob[] = []
      for (const job of jobs) {
        const result = normalizeJob(carryProject(job, scope.projectId), now, tuning, null)
        if (!result.ok) return failed('invalid_input', result.message)
        normalized.push(result.job)
      }
      if (normalized.length === 0) return ok({ ids: [], enqueued: 0, deduped: 0 })
      return store.write(async (trx) => {
        const out: JobId[] = []
        let enqueued = 0
        let deduped = 0
        for (const job of normalized) {
          const inserted = await insertJob(trx, scope.workspaceId, ids, job, now)
          out.push(inserted.id)
          if (inserted.how === 'deduped') deduped += 1
          else enqueued += 1
        }
        return ok({ ids: out, enqueued, deduped })
      })
    })
  }

  async function lease(scope: Scope, options: LeaseOptions & LeaseExtras): Promise<PortResult<LeasedJob[]>> {
    return guarded(async () => {
      const limit = Math.max(1, Math.trunc(options.limit ?? 1))
      const leaseMs = Math.max(1, Math.trunc(options.leaseMs ?? tuning.leaseMs))
      if (typeof options.workerId !== 'string' || options.workerId === '') return failed('invalid_input', '일꾼 이름(workerId)이 비었습니다')
      if (options.kinds.length === 0) return ok([])
      const ws = scope.workspaceId
      const batchId = options.batchId ?? null
      return store.write(async (trx) => {
        const now = clock.now()
        const picked: JobTable[] = []
        // 우선순위가 높은 층부터 내려갑니다. 한 층 안에서는 색인(workspace_id, status, priority, run_after, id) 순서대로
        // 읽으므로 대기 줄이 많아도 전체를 정렬하지 않습니다.
        let ceiling: number | null = null
        while (picked.length < limit) {
          let top = trx
            .selectFrom('job')
            .select((eb) => eb.fn.max('priority').as('priority'))
            .where('workspace_id', '=', ws)
            .where('status', '=', 'queued')
          if (ceiling !== null) top = top.where('priority', '<', ceiling)
          const layer = (await top.executeTakeFirst())?.priority
          if (layer === undefined || layer === null) break
          let candidates = trx
            .selectFrom('job')
            .selectAll('job')
            .where('job.workspace_id', '=', ws)
            .where('job.status', '=', 'queued')
            .where('job.priority', '=', layer)
            .where('job.run_after', '<=', now)
            .where('job.executor', '=', options.executor)
            .where('job.kind', 'in', options.kinds)
            .where((eb) => capabilityMatches(eb, options.capabilities))
            .where(notPaused)
          if (batchId !== null) candidates = candidates.where('job.batch_id', '=', batchId)
          const rows = await candidates
            .orderBy('job.run_after', 'asc')
            .orderBy('job.id', 'asc')
            .limit(limit - picked.length)
            .execute()
          picked.push(...rows)
          ceiling = layer
        }

        const leased: LeasedJob[] = []
        for (const row of picked) {
          const payload = parsePayload(row.payload_json)
          if (payload === null) {
            // 장부의 작업 내용이 깨졌습니다. 다시 해도 같으므로 바로 failed 로 적습니다.
            await trx
              .updateTable('job')
              .set({ status: 'failed', error_kind: 'corrupt', error_message: '작업 내용(payload_json)을 읽지 못했습니다', finished_at: now, updated_at: now, ...CLEAR_LEASE })
              .where('workspace_id', '=', ws)
              .where('id', '=', row.id)
              .execute()
            continue
          }
          const attempt = row.attempts + 1
          const leaseExpiresAt = now + leaseMs
          await trx
            .updateTable('job')
            .set({ status: 'leased', attempts: attempt, lease_owner: options.workerId, lease_expires_at: leaseExpiresAt, heartbeat_at: now, updated_at: now })
            .where('workspace_id', '=', ws)
            .where('id', '=', row.id)
            .execute()
          leased.push({ id: row.id, kind: row.kind, payload, batchId: row.batch_id, attempt, maxAttempts: row.max_attempts, timeoutMs: row.timeout_ms, leaseExpiresAt })
        }
        return ok(leased)
      })
    })
  }

  async function heartbeat(scope: Scope, jobId: JobId, workerId: string, extendMs: number): Promise<PortResult<void>> {
    return guarded(async () => {
      if (!Number.isFinite(extendMs) || extendMs < 1) return failed('invalid_input', '늘릴 시간(extendMs)은 1 이상이어야 합니다')
      return store.write(async (trx) => {
        const now = clock.now()
        const result = await trx
          .updateTable('job')
          .set({ lease_expires_at: now + Math.trunc(extendMs), heartbeat_at: now, updated_at: now })
          .where('workspace_id', '=', scope.workspaceId)
          .where('id', '=', jobId)
          .where('status', '=', 'leased')
          .where('lease_owner', '=', workerId)
          .executeTakeFirst()
        if (Number(result.numUpdatedRows) === 0) return failed('conflict', '이 일꾼이 빌린 작업이 아닙니다(끝났거나 다른 일꾼이 집었습니다)', { jobId })
        return ok(undefined)
      })
    })
  }

  async function complete(scope: Scope, jobId: JobId, workerId: string, outcome: JobOutcome): Promise<PortResult<{ status: JobStatus }>> {
    return guarded(async () => {
      const ws = scope.workspaceId
      const now = clock.now()

      // 트랜잭션에 들어가기 전에 받은 값을 살핍니다.
      let effective: JobOutcome = outcome
      let resultJson: string | null = null
      let next: NormalizedJob[] = []
      let nextSource: NewJob[] = []
      if (!isPlainObject(outcome) || !['done', 'failed', 'blocked'].includes(outcome.status)) {
        effective = { status: 'failed', error: { kind: 'internal', message: '처리기가 JobOutcome 이 아닌 값을 돌려줬습니다' }, retryable: false }
      } else if (outcome.status === 'done') {
        try {
          resultJson = outcome.result === undefined ? null : JSON.stringify(outcome.result)
          nextSource = outcome.next ?? []
          if (!Array.isArray(nextSource)) throw new Error('next 가 배열이 아닙니다')
        } catch (error) {
          effective = { status: 'failed', error: { kind: 'internal', message: `처리기의 결과를 적을 수 없습니다: ${(error as Error).message}` }, retryable: false }
          nextSource = []
        }
      }

      return store.write(async (trx) => {
        const row = await trx.selectFrom('job').selectAll().where('workspace_id', '=', ws).where('id', '=', jobId).executeTakeFirst()
        if (row === undefined) return failed('not_found', `작업이 없습니다: ${jobId}`)
        if (row.status !== 'leased' || row.lease_owner !== workerId) {
          return failed('conflict', '이 일꾼이 빌린 작업이 아니어서 결과를 적지 않았습니다', { jobId, status: row.status })
        }

        if (effective.status === 'done') {
          next = []
          const projectId = projectOfJob({ kind: row.kind, payload: parsePayload(row.payload_json) ?? {} })
          for (const job of nextSource) {
            const normalized = normalizeJob(carryProject(job, projectId), now, tuning, row.batch_id)
            if (!normalized.ok) {
              effective = { status: 'failed', error: { kind: 'internal', message: `이어서 넣을 작업이 틀렸습니다: ${normalized.message}` }, retryable: false }
              break
            }
            next.push(normalized.job)
          }
        }

        if (effective.status === 'done') {
          await trx
            .updateTable('job')
            .set({ status: 'done', result_json: resultJson, error_kind: null, error_message: null, blocked_reason: null, blocked_needs: null, finished_at: now, updated_at: now, ...CLEAR_LEASE })
            .where('workspace_id', '=', ws)
            .where('id', '=', jobId)
            .execute()
          // 이어서 넣을 작업은 같은 트랜잭션에서 넣습니다(끝남과 다음 걸음 사이에 틈이 없게).
          for (const job of next) await insertJob(trx, ws, ids, job, now)
          return ok({ status: 'done' as JobStatus })
        }

        if (effective.status === 'blocked') {
          // 막힘은 시도로 세지 않습니다.
          await trx
            .updateTable('job')
            .set({
              status: 'blocked',
              attempts: Math.max(row.attempts - 1, 0),
              blocked_reason: clip(String(effective.reason ?? '')),
              blocked_needs: clip(String(effective.needs ?? ''), 500),
              updated_at: now,
              ...CLEAR_LEASE,
            })
            .where('workspace_id', '=', ws)
            .where('id', '=', jobId)
            .execute()
          return ok({ status: 'blocked' as JobStatus })
        }

        const error = sanitizeError(effective.error)
        const retry = effective.retryable === true && row.attempts < row.max_attempts
        if (retry) {
          await trx
            .updateTable('job')
            .set({ status: 'queued', run_after: now + retryDelayMs(row.attempts, tuning), error_kind: error.kind, error_message: error.message, updated_at: now, ...CLEAR_LEASE })
            .where('workspace_id', '=', ws)
            .where('id', '=', jobId)
            .execute()
          return ok({ status: 'queued' as JobStatus })
        }
        await trx
          .updateTable('job')
          .set({ status: 'failed', error_kind: error.kind, error_message: error.message, finished_at: now, updated_at: now, ...CLEAR_LEASE })
          .where('workspace_id', '=', ws)
          .where('id', '=', jobId)
          .execute()
        return ok({ status: 'failed' as JobStatus })
      })
    })
  }

  async function recoverExpired(scope: Scope): Promise<PortResult<{ requeued: number; failed: number }>> {
    return guarded(async () => {
      const ws = scope.workspaceId
      return store.write(async (trx) => {
        const now = clock.now()
        const expired = await trx
          .selectFrom('job')
          .select(['id', 'attempts', 'max_attempts'])
          .where('workspace_id', '=', ws)
          .where('status', '=', 'leased')
          .where('lease_expires_at', '<=', now)
          .execute()
        let requeued = 0
        let failedCount = 0
        for (const row of expired) {
          if (row.attempts >= row.max_attempts) {
            await trx
              .updateTable('job')
              .set({ status: 'failed', error_kind: 'timeout', error_message: '빌림이 만료됐고 시도 한도에 닿았습니다(일꾼이 끝내지 못하고 사라졌습니다)', finished_at: now, updated_at: now, ...CLEAR_LEASE })
              .where('workspace_id', '=', ws)
              .where('id', '=', row.id)
              .execute()
            failedCount += 1
          } else {
            await trx
              .updateTable('job')
              .set({ status: 'queued', run_after: now, error_kind: 'timeout', error_message: '빌림이 만료돼 대기로 돌렸습니다', updated_at: now, ...CLEAR_LEASE })
              .where('workspace_id', '=', ws)
              .where('id', '=', row.id)
              .execute()
            requeued += 1
          }
        }
        return ok({ requeued, failed: failedCount })
      })
    })
  }

  async function unblockMany(scope: Scope, needs: string[]): Promise<PortResult<{ requeued: number }>> {
    return guarded(async () => {
      const wanted = [...new Set(needs.filter((value) => typeof value === 'string' && value !== ''))]
      if (wanted.length === 0) return ok({ requeued: 0 })
      return store.write(async (trx) => {
        const now = clock.now()
        const result = await trx
          .updateTable('job')
          .set({ status: 'queued', run_after: now, blocked_reason: null, blocked_needs: null, updated_at: now })
          .where('workspace_id', '=', scope.workspaceId)
          .where('status', '=', 'blocked')
          .where('blocked_needs', 'in', wanted)
          .executeTakeFirst()
        return ok({ requeued: Number(result.numUpdatedRows) })
      })
    })
  }

  async function setPaused(scope: Scope, batchId: BatchId, paused: boolean): Promise<PortResult<void>> {
    return guarded(async () =>
      store.write(async (trx) => {
        const batch = await trx.selectFrom('batch').select(['id', 'paused_at']).where('workspace_id', '=', scope.workspaceId).where('id', '=', batchId).executeTakeFirst()
        if (batch === undefined) return failed('not_found', `묶음이 없습니다: ${batchId}`)
        if (paused && batch.paused_at !== null) return ok(undefined)
        if (!paused && batch.paused_at === null) return ok(undefined)
        await trx
          .updateTable('batch')
          .set({ paused_at: paused ? clock.now() : null })
          .where('workspace_id', '=', scope.workspaceId)
          .where('id', '=', batchId)
          .execute()
        return ok(undefined)
      }),
    )
  }

  async function cancelBatch(scope: Scope, batchId: BatchId): Promise<PortResult<{ cancelled: number }>> {
    return guarded(async () =>
      store.write(async (trx) => {
        const batch = await trx.selectFrom('batch').select('id').where('workspace_id', '=', scope.workspaceId).where('id', '=', batchId).executeTakeFirst()
        if (batch === undefined) return failed('not_found', `묶음이 없습니다: ${batchId}`)
        const now = clock.now()
        const result = await trx
          .updateTable('job')
          .set({ status: 'cancelled', finished_at: now, updated_at: now, ...CLEAR_LEASE })
          .where('workspace_id', '=', scope.workspaceId)
          .where('batch_id', '=', batchId)
          .where('status', 'in', CANCELLABLE_STATUSES)
          .executeTakeFirst()
        return ok({ cancelled: Number(result.numUpdatedRows) })
      }),
    )
  }

  async function progress(scope: Scope, batchId?: BatchId): Promise<PortResult<JobProgress>> {
    return guarded(async () => {
      let query = store.db
        .selectFrom('job')
        .select(['status', (eb) => eb.fn.countAll<number>().as('n')])
        .where('workspace_id', '=', scope.workspaceId)
      if (batchId !== undefined) query = query.where('batch_id', '=', batchId)
      const rows = await query.groupBy('status').execute()
      const out: JobProgress = { total: 0, queued: 0, leased: 0, done: 0, failed: 0, blocked: 0, awaitingApproval: 0, cancelled: 0 }
      for (const row of rows) {
        const n = Number(row.n)
        out.total += n
        if (row.status === 'awaiting_approval') out.awaitingApproval += n
        else out[row.status] += n
      }
      return ok(out)
    })
  }

  async function prune(scope: Scope, options: { keep?: number } = {}): Promise<PortResult<{ removed: number }>> {
    return guarded(async () => {
      const keep = options.keep ?? tuning.pruneKeep
      if (!Number.isSafeInteger(keep) || keep < 0) return failed('invalid_input', '남길 줄 수(keep)는 0 이상의 정수여야 합니다')
      const ws = scope.workspaceId
      return store.write(async (trx) => {
        // 지울 수 있는 줄: 끝났고(done·cancelled), 그 묶음에 아직 돌 줄(queued·leased)이 없는 것.
        // 그 가운데 최근에 끝난 keep 줄은 남깁니다. `limit -1 offset n` 은 SQLite 의 문법입니다.
        const result = await sql`
          delete from job
          where workspace_id = ${ws}
            and id in (
              select j.id from job as j
              where j.workspace_id = ${ws}
                and j.status in (${sql.join(PRUNABLE_STATUSES)})
                and (
                  j.batch_id is null
                  or not exists (
                    select 1 from job as a
                    where a.workspace_id = j.workspace_id
                      and a.batch_id = j.batch_id
                      and a.status in (${sql.join(ACTIVE_STATUSES)})
                  )
                )
              order by j.finished_at desc, j.id desc
              limit -1 offset ${keep}
            )
        `.execute(trx)
        return ok({ removed: Number(result.numAffectedRows ?? 0) })
      })
    })
  }

  async function blockUnrunnable(scope: Scope, filter: UnrunnableFilter): Promise<PortResult<{ blocked: Array<{ id: JobId; kind: string; needs: string }>; more: boolean }>> {
    return guarded(async () => {
      const ws = scope.workspaceId
      const limit = Math.max(1, Math.trunc(filter.limit ?? 500))
      const batchId = filter.batchId ?? null
      return store.write(async (trx) => {
        const now = clock.now()
        let query = trx
          .selectFrom('job')
          .select(['job.id', 'job.kind', 'job.capability'])
          .where('job.workspace_id', '=', ws)
          .where('job.status', '=', 'queued')
          .where('job.executor', '=', filter.executor)
          .where(notPaused)
        // 처리기가 하나도 없으면 대기 줄 전부가 '돌릴 수 없는 줄'입니다.
        if (filter.kinds.length > 0) {
          query = query.where((eb) => {
            const lacksCapability = eb.and([eb('job.capability', 'is not', null), ...(filter.capabilities.length === 0 ? [] : [eb('job.capability', 'not in', filter.capabilities)])])
            return eb.or([eb('job.kind', 'not in', filter.kinds), lacksCapability])
          })
        }
        if (batchId !== null) query = query.where('job.batch_id', '=', batchId)
        const rows = await query
          .orderBy('job.id', 'asc')
          .limit(limit + 1)
          .execute()
        const more = rows.length > limit
        const blocked: Array<{ id: JobId; kind: string; needs: string }> = []
        for (const row of rows.slice(0, limit)) {
          let reason: string
          let needs: string
          if (!filter.kinds.includes(row.kind)) {
            const outcome = noHandlerOutcome(row.kind)
            reason = outcome.status === 'blocked' ? outcome.reason : `처리기가 없는 작업 종류입니다: ${row.kind}`
            needs = outcome.status === 'blocked' ? outcome.needs : `handler:${row.kind}`
          } else {
            reason = `필요한 능력이 없습니다: ${row.capability ?? ''}`
            needs = row.capability ?? ''
          }
          await trx
            .updateTable('job')
            .set({ status: 'blocked', blocked_reason: reason, blocked_needs: needs, updated_at: now })
            .where('workspace_id', '=', ws)
            .where('id', '=', row.id)
            .where('status', '=', 'queued')
            .execute()
          blocked.push({ id: row.id, kind: row.kind, needs })
        }
        return ok({ blocked, more })
      })
    })
  }

  async function pendingWork(scope: Scope, filter: { executor: JobExecutor; batchId?: BatchId | null }): Promise<PortResult<PendingWork>> {
    return guarded(async () => {
      const ws = scope.workspaceId
      const now = clock.now()
      const batchId = filter.batchId ?? null
      // 대기 줄과 빌린 줄을 **한 문장**으로 셉니다. 두 번에 나눠 읽으면 그 사이에 일꾼이 작업을 끝내고 이음 작업을 넣어
      // '대기 0 · 빌림 0'으로 잘못 보일 수 있습니다(drain 이 일이 남았는데 끝나 버립니다).
      let query = store.db
        .selectFrom('job')
        .select([
          (eb) => eb.fn.sum<number>(eb.case().when(eb.and([eb('job.status', '=', 'queued'), eb('job.run_after', '<=', now), notPaused(eb)])).then(1).else(0).end()).as('ready'),
          (eb) => eb.fn.sum<number>(eb.case().when(eb.and([eb('job.status', '=', 'queued'), eb('job.run_after', '>', now), notPaused(eb)])).then(1).else(0).end()).as('waiting'),
          (eb) => eb.fn.min(eb.case().when(eb.and([eb('job.status', '=', 'queued'), eb('job.run_after', '>', now), notPaused(eb)])).then(eb.ref('job.run_after')).end()).as('next'),
          (eb) => eb.fn.sum<number>(eb.case().when('job.status', '=', 'leased').then(1).else(0).end()).as('leased'),
        ])
        .where('job.workspace_id', '=', ws)
        .where('job.status', 'in', ['queued', 'leased'])
        .where('job.executor', '=', filter.executor)
      if (batchId !== null) query = query.where('job.batch_id', '=', batchId)
      const q = await query.executeTakeFirst()
      const next = q?.next
      return ok({ ready: Number(q?.ready ?? 0), waiting: Number(q?.waiting ?? 0), nextRunAfter: next === null || next === undefined ? null : Number(next), leased: Number(q?.leased ?? 0) })
    })
  }

  async function release(scope: Scope, jobId: JobId, workerId: string): Promise<PortResult<{ released: boolean }>> {
    return guarded(async () =>
      store.write(async (trx) => {
        const now = clock.now()
        const row = await trx.selectFrom('job').select(['attempts', 'status', 'lease_owner']).where('workspace_id', '=', scope.workspaceId).where('id', '=', jobId).executeTakeFirst()
        if (row === undefined || row.status !== 'leased' || row.lease_owner !== workerId) return ok<{ released: boolean }>({ released: false })
        await trx
          .updateTable('job')
          .set({ status: 'queued', attempts: Math.max(row.attempts - 1, 0), run_after: now, updated_at: now, ...CLEAR_LEASE })
          .where('workspace_id', '=', scope.workspaceId)
          .where('id', '=', jobId)
          .execute()
        return ok<{ released: boolean }>({ released: true })
      }),
    )
  }

  return {
    enqueue,
    lease,
    heartbeat,
    complete,
    recoverExpired,
    unblock: (scope, needs) => unblockMany(scope, [needs]),
    pauseBatch: (scope, batchId) => setPaused(scope, batchId, true),
    resumeBatch: (scope, batchId) => setPaused(scope, batchId, false),
    cancelBatch,
    progress,
    prune,
    [QUEUE_INTERNALS]: { blockUnrunnable, pendingWork, release, unblockMany },
  }
}

/** 포트로 받은 대기열에서 안쪽 기능을 꺼냅니다. 이 꾸러미의 구현이 아니면 포트만으로 흉내 냅니다 */
export function queueInternalsOf(queue: JobQueue): QueueInternals {
  const own = (queue as Partial<SqliteJobQueue>)[QUEUE_INTERNALS]
  if (own !== undefined) return own
  return {
    blockUnrunnable: async () => ok({ blocked: [], more: false }),
    async pendingWork(scope, filter) {
      const result = await queue.progress(scope, filter.batchId ?? undefined)
      if (result.status !== 'ok') return result
      return ok({ ready: result.value.queued, waiting: 0, nextRunAfter: null, leased: result.value.leased })
    },
    release: async () => ok({ released: false }),
    async unblockMany(scope, needs) {
      let requeued = 0
      for (const one of needs) {
        const result = await queue.unblock(scope, one)
        if (result.status !== 'ok') return result
        requeued += result.value.requeued
      }
      return ok({ requeued })
    },
  }
}
