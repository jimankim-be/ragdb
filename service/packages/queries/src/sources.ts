/**
 * 수집 경로(GET /api/sources, /:id)와 투입 묶음(GET /api/batches, /:id), 그리고 깔때기 숫자.
 *
 * 숫자는 저장하지 않고 셉니다:
 *   깔때기·경로별 건수   itemBase(scope) 를 수집 경로 × 읽어 내기 상태로 센 값
 *   영수증               batch_entry 를 결과 × 사유로 센 값(contract 의 toBatchReceipt 가 화면 칸으로 바꿉니다)
 *   읽기 실패            그 묶음이 지금 판을 들여온 자료 가운데 읽기 실패인 것
 *
 * 수집 경로와 투입 묶음은 작업 공간의 것이라 프로젝트로 거르지 않습니다(표에 프로젝트 칸이 없습니다).
 * 그 안의 자료 건수는 Scope 가 볼 수 있는 자료만 셉니다.
 * 소유자·'누가' 칸은 표의 값을 그대로 읽습니다.
 */
import {
  definitions,
  mockListRows,
  toWebBatchStatus,
  views,
  type Batch,
  type BatchActor,
  type BatchId,
  type EntryCounts,
  type EntryOutcome,
  type Funnel,
  type LedgerBatchStatus,
  type Period,
  type ReadFailureCounts,
  type ReadFailureReason,
  type ReadStatus,
  type RepoId,
  type SourceFunnel,
  type SourceId,
  type SourceLayer,
  type SourceMethod,
} from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { toIsoDateKst } from '@ragdb/core'
import type { BatchTable, SourceTable } from '@ragdb/store'
import { dateTimeOf, itemBase, num, readStatusSql, type Db, type QueryContext } from './base.ts'

export const RUNNING_BATCH_STATUSES: readonly LedgerBatchStatus[] = ['scanning', 'receiving', 'reading', 'classifying']

const STAGE_LABEL: Record<LedgerBatchStatus, string> = {
  scanning: '훑는 중',
  receiving: definitions.BATCH_STATUS_LABEL.receiving,
  reading: definitions.BATCH_STATUS_LABEL.reading,
  classifying: definitions.BATCH_STATUS_LABEL.classifying,
  done: definitions.BATCH_STATUS_LABEL.done,
  reverted: definitions.BATCH_STATUS_LABEL.reverted,
}

// ───────────────────────────── 깔때기 ─────────────────────────────

export interface StatusCounts {
  raw: number
  read: number
  readFailed: number
  excluded: number
  pendingRead: number
  /** 자료의 날짜(파일의 고친 시각) 범위. 없으면 null */
  minMtime: number | null
  maxMtime: number | null
}

function emptyCounts(): StatusCounts {
  return { raw: 0, read: 0, readFailed: 0, excluded: 0, pendingRead: 0, minMtime: null, maxMtime: null }
}

function addCounts(into: StatusCounts, readStatus: ReadStatus, count: number, minMtime: number | null, maxMtime: number | null): void {
  into.raw += count
  if (readStatus === 'read') into.read += count
  else if (readStatus === 'failed') into.readFailed += count
  else if (readStatus === 'excluded') into.excluded += count
  else into.pendingRead += count
  if (minMtime !== null) into.minMtime = into.minMtime === null ? minMtime : Math.min(into.minMtime, minMtime)
  if (maxMtime !== null) into.maxMtime = into.maxMtime === null ? maxMtime : Math.max(into.maxMtime, maxMtime)
}

export interface ItemCounts {
  total: StatusCounts
  bySource: Map<SourceId, StatusCounts>
}

/** 이 Scope 가 볼 수 있는 자료를 수집 경로 × 읽어 내기 상태로 셉니다 */
export async function countItems(db: Db, scope: Scope): Promise<ItemCounts> {
  const rows = await itemBase(db, scope)
    .select((eb) => [
      'i.source_id',
      readStatusSql.as('read_status'),
      eb.fn.countAll().as('n'),
      eb.fn.min('r.mtime_ms').as('min_mtime'),
      eb.fn.max('r.mtime_ms').as('max_mtime'),
    ])
    .groupBy(['i.source_id', readStatusSql])
    .execute()
  const total = emptyCounts()
  const bySource = new Map<SourceId, StatusCounts>()
  for (const row of rows) {
    const count = num(row.n)
    const min = row.min_mtime === null ? null : num(row.min_mtime)
    const max = row.max_mtime === null ? null : num(row.max_mtime)
    addCounts(total, row.read_status, count, min, max)
    const own = bySource.get(row.source_id) ?? emptyCounts()
    addCounts(own, row.read_status, count, min, max)
    bySource.set(row.source_id, own)
  }
  return { total, bySource }
}

/**
 * 처리 깔때기(화면의 Funnel).
 *   raw = read + readFailed + excluded + pendingRead
 *   cardDone = classified + unclassified + pendingClassify
 * 이 조회는 분류 결과를 보지 않아 읽은 자료는 모두 '아직 분류 전'(pendingClassify)입니다.
 */
export function funnelOf(counts: StatusCounts): Funnel {
  return {
    raw: counts.raw,
    read: counts.read,
    readFailed: counts.readFailed,
    excluded: counts.excluded,
    pendingRead: counts.pendingRead,
    cardDone: counts.read,
    classified: 0,
    unclassified: 0,
    pendingClassify: counts.read,
    inDatasets: 0,
  }
}

function sourceFunnelOf(counts: StatusCounts): SourceFunnel {
  return { raw: counts.raw, readFailed: counts.readFailed, excluded: counts.excluded, read: counts.read, unclassified: 0, classified: 0 }
}

// ───────────────────────────── 투입 묶음 ─────────────────────────────

function emptyEntryCounts(): EntryCounts {
  return { scanned: 0, received: 0, alreadyHad: 0, excluded: 0, notReceived: 0, pending: 0, excludedByReason: {}, notReceivedByReason: {} }
}

/** batch_entry 를 묶음 × 결과 × 사유로 셉니다. batchIds 를 주지 않으면 작업 공간 전체 */
export async function countEntries(db: Db, scope: Scope, batchIds?: readonly BatchId[]): Promise<Map<BatchId, EntryCounts>> {
  const out = new Map<BatchId, EntryCounts>()
  if (batchIds !== undefined && batchIds.length === 0) return out
  let query = db
    .selectFrom('batch_entry as e')
    .select((eb) => ['e.batch_id', 'e.outcome', 'e.reason', eb.fn.countAll().as('n')])
    .where('e.workspace_id', '=', scope.workspaceId)
    .groupBy(['e.batch_id', 'e.outcome', 'e.reason'])
  if (batchIds !== undefined) query = query.where('e.batch_id', 'in', [...batchIds])
  for (const row of await query.execute()) {
    const counts = out.get(row.batch_id) ?? emptyEntryCounts()
    const count = num(row.n)
    const outcome: EntryOutcome = row.outcome
    counts.scanned += count
    if (outcome === 'received') counts.received += count
    else if (outcome === 'already_had') counts.alreadyHad += count
    else if (outcome === 'pending') counts.pending += count
    else {
      const reason = row.reason ?? 'unknown'
      if (outcome === 'excluded') {
        counts.excluded += count
        counts.excludedByReason[reason] = (counts.excludedByReason[reason] ?? 0) + count
      } else {
        counts.notReceived += count
        counts.notReceivedByReason[reason] = (counts.notReceivedByReason[reason] ?? 0) + count
      }
    }
    out.set(row.batch_id, counts)
  }
  return out
}

interface BatchReadCounts {
  /** 이 묶음이 지금 판을 들여온 자료 수 */
  items: number
  /** 그 가운데 읽기가 끝난 것(읽음·실패·뺌) */
  settled: number
  failures: ReadFailureCounts
}

/** 묶음이 지금 판을 들여온 자료의 읽기 상태(이 Scope 가 볼 수 있는 자료만) */
async function countBatchReads(db: Db, scope: Scope): Promise<Map<BatchId, BatchReadCounts>> {
  const rows = await itemBase(db, scope)
    .select((eb) => ['r.batch_id', readStatusSql.as('read_status'), 'd.failure_reason', eb.fn.countAll().as('n')])
    .groupBy(['r.batch_id', readStatusSql, 'd.failure_reason'])
    .execute()
  const out = new Map<BatchId, BatchReadCounts>()
  for (const row of rows) {
    const own = out.get(row.batch_id) ?? { items: 0, settled: 0, failures: {} }
    const count = num(row.n)
    own.items += count
    if (row.read_status !== 'pending') own.settled += count
    if (row.read_status === 'failed' && row.failure_reason !== null) {
      const reason: ReadFailureReason = row.failure_reason
      own.failures[reason] = (own.failures[reason] ?? 0) + count
    }
    out.set(row.batch_id, own)
  }
  return out
}

function actorOf(row: Pick<BatchTable, 'actor_type' | 'actor_member_id'>): BatchActor {
  if (row.actor_type === 'my-claude') return { type: 'my-claude' }
  if (row.actor_type === 'member' && row.actor_member_id !== null) return { type: 'member', memberId: row.actor_member_id }
  return { type: 'auto' }
}

function toBatch(row: BatchTable, entries: EntryCounts | undefined, reads: BatchReadCounts | undefined): Batch {
  return {
    id: row.id,
    no: row.no,
    sourceId: row.source_id,
    method: row.method,
    label: row.label,
    startedAt: dateTimeOf(row.started_at),
    finishedAt: row.finished_at === null ? null : dateTimeOf(row.finished_at),
    by: actorOf(row),
    status: toWebBatchStatus(row.status),
    receipt: views.toBatchReceipt(entries ?? emptyEntryCounts(), reads?.failures ?? {}),
    // 판정 보고는 분류가 끝나야 나옵니다. 분류 걸음이 아직 없습니다.
    verdict: null,
  }
}

interface LoadedBatches {
  rows: BatchTable[]
  entries: Map<BatchId, EntryCounts>
  reads: Map<BatchId, BatchReadCounts>
}

/** 묶음과 그 센 값. 새것이 위(시작 시각 → 번호 → ID) */
async function loadBatches(db: Db, scope: Scope, filter: { sourceId?: SourceId; batchId?: BatchId } = {}): Promise<LoadedBatches> {
  let query = db.selectFrom('batch').selectAll().where('workspace_id', '=', scope.workspaceId)
  if (filter.sourceId !== undefined) query = query.where('source_id', '=', filter.sourceId)
  if (filter.batchId !== undefined) query = query.where('id', '=', filter.batchId)
  const rows = await query.orderBy('started_at', 'desc').orderBy('no', 'desc').orderBy('id', 'desc').execute()
  const narrowed = filter.sourceId !== undefined || filter.batchId !== undefined
  const entries = await countEntries(db, scope, narrowed ? rows.map((row) => row.id) : undefined)
  const reads = rows.length === 0 ? new Map<BatchId, BatchReadCounts>() : await countBatchReads(db, scope)
  return { rows, entries, reads }
}

export async function listBatches(ctx: QueryContext, scope: Scope): Promise<views.BatchList> {
  const loaded = await loadBatches(ctx.db, scope)
  const batches = loaded.rows.map((row) => toBatch(row, loaded.entries.get(row.id), loaded.reads.get(row.id)))
  return { batches, latestBatchId: batches[0]?.id ?? null }
}

/** 묶음 하나(영수증). 없으면 null */
export async function getBatch(ctx: QueryContext, scope: Scope, batchId: string): Promise<views.BatchDetail | null> {
  const loaded = await loadBatches(ctx.db, scope, { batchId: batchId as BatchId })
  const row = loaded.rows[0]
  return row === undefined ? null : toBatch(row, loaded.entries.get(row.id), loaded.reads.get(row.id))
}

// ───────────────────────────── 돌고 있는 묶음 ─────────────────────────────

export interface RunningBatch {
  batchId: BatchId
  batchNo: number
  sourceId: SourceId
  label: string
  status: LedgerBatchStatus
  paused: boolean
  startedAt: number
  entries: EntryCounts
  /** 지금 단계에서 끝난 것과 전체. 훑는 중에는 전체를 아직 모릅니다(0) */
  done: number
  total: number
}

/** 아직 끝나지 않은 묶음(오래된 것이 앞). 진행은 batch_entry 와 derivation 을 세어 냅니다 */
export async function listRunningBatches(ctx: QueryContext, scope: Scope): Promise<RunningBatch[]> {
  const { db } = ctx
  const rows = await db
    .selectFrom('batch')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('status', 'in', [...RUNNING_BATCH_STATUSES])
    .where('finished_at', 'is', null)
    .orderBy('started_at')
    .orderBy('no')
    .orderBy('id')
    .execute()
  if (rows.length === 0) return []
  const entries = await countEntries(db, scope, rows.map((row) => row.id))
  const needReads = rows.some((row) => row.status === 'reading' || row.status === 'classifying')
  const reads = needReads ? await countBatchReads(db, scope) : new Map<BatchId, BatchReadCounts>()
  return rows.map((row) => {
    const counts = entries.get(row.id) ?? emptyEntryCounts()
    const read = reads.get(row.id)
    const reading = row.status === 'reading' || row.status === 'classifying'
    return {
      batchId: row.id,
      batchNo: row.no,
      sourceId: row.source_id,
      label: row.label,
      status: row.status,
      paused: row.paused_at !== null,
      startedAt: row.started_at,
      entries: counts,
      done: reading ? (read?.settled ?? 0) : row.status === 'receiving' ? counts.scanned - counts.pending : 0,
      total: reading ? (read?.items ?? 0) : row.status === 'receiving' ? counts.scanned : 0,
    }
  })
}

export interface JobView {
  label: string
  done: number
  total: number
  percent: number
}

/** 위쪽 띠의 작업 진행: 가장 오래된 돌고 있는 묶음. 없으면 null */
export function jobOf(running: readonly RunningBatch[]): JobView | null {
  const first = running[0]
  if (first === undefined) return null
  const more = running.length > 1 ? ` 외 ${running.length - 1}개` : ''
  const paused = first.paused ? ' (잠시 멈춤)' : ''
  return {
    label: `묶음 #${first.batchNo} ${STAGE_LABEL[first.status]}${paused}${more}`,
    done: first.done,
    total: first.total,
    percent: first.total === 0 ? 0 : Math.min(100, Math.floor((first.done / first.total) * 100)),
  }
}

/** 남은 시간(분)의 추정: 지금까지 걸린 시간을 끝난 건수로 나눠 남은 건수에 곱합니다. 끝난 것이 없으면 0 */
export function etaMinutesOf(running: Pick<RunningBatch, 'done' | 'total' | 'startedAt'>, now: number): number {
  if (running.done <= 0 || running.total <= running.done) return 0
  const elapsed = Math.max(0, now - running.startedAt)
  return Math.ceil(((elapsed / running.done) * (running.total - running.done)) / 60_000)
}

// ───────────────────────────── 수집 경로 ─────────────────────────────

const LAYER_OF: Record<SourceMethod, SourceLayer> = {
  drop: 'manual',
  'export-file': 'manual',
  'sync-folder': 'auto',
  'watch-folder': 'auto',
  account: 'auto',
  'git-url': 'auto',
  'mcp-server': 'mcp',
}

function periodOf(counts: StatusCounts): Period | null {
  if (counts.minMtime === null || counts.maxMtime === null) return null
  return { from: toIsoDateKst(counts.minMtime).slice(0, 7), to: toIsoDateKst(counts.maxMtime).slice(0, 7) }
}

function statusTextOf(row: SourceTable): string {
  const label = definitions.SOURCE_STATUS_LABEL[row.status]
  if (row.status === 'ok' && row.last_received_at !== null) return `${toIsoDateKst(row.last_received_at)}에 넣음`
  return label
}

interface SourceExtras {
  counts: ItemCounts
  repoIds: Map<SourceId, RepoId[]>
  batchCounts: Map<SourceId, number>
  running: RunningBatch[]
  /** 파일 하나짜리 수집 경로의 범위(뿌리 안의 상대 경로) */
  fileScopes: Map<SourceId, string>
}

async function loadSourceExtras(ctx: QueryContext, scope: Scope): Promise<SourceExtras> {
  const { db } = ctx
  const counts = await countItems(db, scope)
  const repoIds = new Map<SourceId, RepoId[]>()
  const repos = await db
    .selectFrom('git_repo')
    .select(['id', 'source_id'])
    .where('workspace_id', '=', scope.workspaceId)
    .orderBy('rel_root_key')
    .orderBy('id')
    .execute()
  for (const repo of repos) repoIds.set(repo.source_id, [...(repoIds.get(repo.source_id) ?? []), repo.id])
  const batchCounts = new Map<SourceId, number>()
  const perSource = await db
    .selectFrom('batch')
    .select((eb) => ['source_id', eb.fn.countAll().as('n')])
    .where('workspace_id', '=', scope.workspaceId)
    .groupBy('source_id')
    .execute()
  for (const row of perSource) batchCounts.set(row.source_id, num(row.n))
  const fileScopes = new Map<SourceId, string>()
  for (const row of await db.selectFrom('source_scope').select(['source_id', 'scope_path']).where('workspace_id', '=', scope.workspaceId).execute()) fileScopes.set(row.source_id, row.scope_path)
  return { counts, repoIds, batchCounts, running: await listRunningBatches(ctx, scope), fileScopes }
}

function toSourceView(ctx: QueryContext, row: SourceTable, extras: SourceExtras): views.SourceView {
  const counts = extras.counts.bySource.get(row.id) ?? emptyCounts()
  const repoIds = extras.repoIds.get(row.id) ?? []
  // 이 경로에서 돌고 있는 묶음 가운데 가장 최근 것의 진행
  const running = extras.running.filter((batch) => batch.sourceId === row.id).at(-1)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    layer: LAYER_OF[row.method],
    method: row.method,
    provider: row.provider,
    // 파일 하나짜리 수집 경로는 그 파일의 경로를 보여 줍니다.
    location: extras.fileScopes.has(row.id) ? `${(row.root_path ?? '').replace(/\/+$/, '')}/${extras.fileScopes.get(row.id)}` : (row.root_path ?? ''),
    status: row.status,
    statusText: statusTextOf(row),
    storage: row.storage_default,
    funnel: sourceFunnelOf(counts),
    period: periodOf(counts),
    addedAt: dateTimeOf(row.added_at),
    lastReceivedAt: row.last_received_at === null ? null : dateTimeOf(row.last_received_at),
    // 자동 반영은 아직 없습니다.
    autoSync: null,
    permissions: [],
    preview: null,
    facts: repoIds.length === 0 ? [] : [{ label: 'git 저장소', value: `${repoIds.length}개` }],
    warnings: [],
    repoIds,
    mcp: null,
    ownerId: row.owner_member_id,
    progress:
      running === undefined || running.total === 0
        ? null
        : { done: running.done, total: running.total, etaMinutes: etaMinutesOf(running, ctx.clock.now()) },
    pending: { read: counts.pendingRead, classify: counts.read },
    listRows: mockListRows(counts.raw),
    batchCount: extras.batchCounts.get(row.id) ?? 0,
  }
}

/** 떼지 않은 수집 경로(넣은 순서) */
async function loadSources(db: Db, scope: Scope): Promise<SourceTable[]> {
  return db
    .selectFrom('source')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('removed_at', 'is', null)
    .orderBy('added_at')
    .orderBy('id')
    .execute()
}

export async function listSources(ctx: QueryContext, scope: Scope): Promise<views.SourceList> {
  const rows = await loadSources(ctx.db, scope)
  const extras = await loadSourceExtras(ctx, scope)
  return {
    sources: rows.map((row) => toSourceView(ctx, row, extras)),
    total: { sources: rows.length, raw: extras.counts.total.raw },
  }
}

/** 수집 경로 하나와 그 경로의 투입 묶음. 없거나 뗀 경로면 null */
export async function getSource(ctx: QueryContext, scope: Scope, sourceId: string): Promise<views.SourceDetail | null> {
  const { db } = ctx
  const row = await db
    .selectFrom('source')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('removed_at', 'is', null)
    .where('id', '=', sourceId as SourceId)
    .executeTakeFirst()
  if (row === undefined) return null
  const extras = await loadSourceExtras(ctx, scope)
  const loaded = await loadBatches(db, scope, { sourceId: row.id })
  return {
    source: toSourceView(ctx, row, extras),
    batches: loaded.rows.map((batch) => toBatch(batch, loaded.entries.get(batch.id), loaded.reads.get(batch.id))),
  }
}

/** 홈의 '원본 보관소' 칸: 자료가 있는 수집 경로와 건수 */
export async function sourceLines(ctx: QueryContext, scope: Scope, counts: ItemCounts): Promise<views.HomeRaw['sources']> {
  const rows = await loadSources(ctx.db, scope)
  return rows
    .map((row) => ({ sourceId: row.id, name: row.name, status: row.status, raw: counts.bySource.get(row.id)?.raw ?? 0 }))
    .filter((line) => line.raw > 0)
}

export async function countSources(db: Db, scope: Scope): Promise<number> {
  const row = await db
    .selectFrom('source')
    .select((eb) => eb.fn.countAll().as('n'))
    .where('workspace_id', '=', scope.workspaceId)
    .where('removed_at', 'is', null)
    .executeTakeFirst()
  return num(row?.n)
}

/** 떼지 않은 수집 경로가 이 작업 공간에 있는지 */
export async function sourceExists(db: Db, scope: Scope, sourceId: string): Promise<boolean> {
  const row = await db
    .selectFrom('source')
    .select('id')
    .where('workspace_id', '=', scope.workspaceId)
    .where('removed_at', 'is', null)
    .where('id', '=', sourceId as SourceId)
    .executeTakeFirst()
  return row !== undefined
}
