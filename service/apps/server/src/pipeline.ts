/**
 * 흐름의 실제 연결 — 훑기 → 받기 → 읽기 → 색인 → 묶음 닫기.
 *
 *   startBatch            (주 스레드) 훑기를 끝내고 받기 작업 한 줄을 대기열에 넣습니다. 서버와 명령줄 도구가 같이 씁니다.
 *   createPipelineHandlers (일꾼 스레드) 걸음마다의 처리기. worker-assembly.ts 가 일꾼 안에서 조립합니다.
 *
 * 걸음과 이음
 *   receive_files  '대기' 줄을 limit 개 받습니다. 이번에 판정한 줄의 자료 판마다:
 *                    읽어 낸 글이 아직 없는 원본 → extract_blob (겹침 방지 키는 원본 해시: 같은 내용은 한 번만 읽습니다)
 *                    읽어 낸 글은 있는데 색인 줄이 없는 판 → index_text
 *                  남은 줄이 있으면 다음 receive_files, 없으면 finish_batch 를 잇습니다.
 *                  다시 시도(attempt > 1)일 때는 묶음 전체의 줄을 다시 봅니다(앞 시도가 받기만 하고 죽었을 수 있습니다).
 *                  '읽어 낸 글이 있음'은 장부의 줄만이 아니라 그 글의 파일이 실제로 있는지로 봅니다. 파일이 없어졌거나,
 *                  원본이 사라져 읽지 못했던(unrecoverable) 내용이 다시 들어왔으면 extract_blob 을 '다시 읽기' 키로 새로 넣습니다.
 *   extract_blob   원본 하나를 읽고, 그 내용을 지금 판으로 가진 모든 자료 판을 곧바로 낱말 색인에 넣습니다.
 *                  색인이 안 되면(막힘·실패) 그 판의 index_text 를 이어 다시 시도합니다.
 *                  색인하기 전에 읽어 낸 글 전체에 '비밀 의심' 규칙을 한 번 더 댑니다(받을 때는 원본의 앞 4MB 만 보고,
 *                  docx·xlsx·pdf 처럼 싸인 형식은 원본 바이트에서 보이지 않습니다). 걸리면 자료에 표시하고 색인하지 않습니다.
 *   index_text     자료 판 하나를 낱말 색인에 넣습니다(읽어 낸 글이 이미 있던 판, 그리고 위의 다시 시도).
 *   finish_batch   묶음의 다른 작업이 다 끝났으면 묶음을 닫습니다(status done, finished_at). 아니면 잠시 뒤 다시 봅니다.
 *
 * 작업은 같은 입력에 같은 결과를 냅니다(읽기는 derivation 을, 색인은 단위 ID 를 열쇠로 덮어씁니다).
 * 그래서 도중에 꺼졌다 켜도 만료된 빌림이 대기로 돌아가 이어서 끝납니다.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { BatchId, ItemId, RevisionId, SourceId } from '@ragdb/contract'
import {
  dedupeKeys,
  pipelineJob,
  RECEIVE_CHUNK,
  type Clock,
  type Extractor,
  type Ingest,
  type IngestOptions,
  type JobHandler,
  type JobOutcome,
  type JobQueue,
  type NewJob,
  type PortResult,
  type ScanResult,
  type Scope,
  type SearchIndex,
} from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { createQuarantine } from './quarantine.ts'

/** 묶음을 닫는 걸음. 흐름의 네 걸음(core 의 PIPELINE_STEPS) 뒤에 서버가 붙입니다 */
export const FINISH_BATCH_KIND = 'finish_batch'
/** 묶음에 아직 도는 작업이 있을 때 다시 보는 간격 */
const FINISH_RETRY_MS = 500
const KEY_CHUNK = 400

function finishJob(batchId: BatchId, round: number, runAfter?: number): NewJob {
  return {
    kind: FINISH_BATCH_KIND,
    payload: { batchId, round },
    batchId,
    dedupeKey: `${FINISH_BATCH_KIND}:${batchId}:${round}`,
    // 가장 낮은 우선순위: 집을 다른 작업이 없을 때만 집힙니다.
    priority: 0,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 3,
    timeoutMs: 60_000,
    ...(runAfter === undefined ? {} : { runAfter }),
  }
}

/** 훑기를 끝내고 받기 작업을 대기열에 넣습니다. 일꾼은 부르는 쪽이 돌립니다(서버: start, 명령줄 도구: drain) */
export async function startBatch(
  deps: { ingest: Ingest; queue: JobQueue },
  scope: Scope,
  sourceId: SourceId,
  options: IngestOptions = {},
): Promise<PortResult<ScanResult>> {
  const scanned = await deps.ingest.scan(scope, sourceId, options)
  if (scanned.status !== 'ok') return scanned
  const batchId = scanned.value.batchId
  const enqueued = await deps.queue.enqueue(scope, [
    pipelineJob('receive_files', { batchId, limit: RECEIVE_CHUNK }, { batchId, dedupeKey: dedupeKeys.receiveFiles(batchId, 0) }),
  ])
  if (enqueued.status !== 'ok') return enqueued
  return scanned
}

export interface PipelineHandlerDeps {
  store: Store
  ingest: Ingest
  extractor: Extractor
  search: SearchIndex
  clock: Clock
}

function chunksOf<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** 읽어 낸 글의 파일이 실제로 있는지(output_path 는 데이터 폴더 기준 상대 경로) */
export function derivedFileExists(store: Store, outputPath: string): boolean {
  return existsSync(join(store.home.root, ...outputPath.split('/')))
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function fromPort(result: { status: 'blocked'; reason: string; needs: string } | { status: 'failed'; error: { kind: string; message: string } }): JobOutcome {
  if (result.status === 'blocked') return { status: 'blocked', reason: result.reason, needs: result.needs }
  const error = result.error as Extract<JobOutcome, { status: 'failed' }>['error']
  // 가리킨 것이 없거나 받은 값이 틀린 실패는 다시 해도 같습니다.
  const retryable = error.kind !== 'not_found' && error.kind !== 'invalid_input'
  return { status: 'failed', error, retryable }
}

export function createPipelineHandlers(deps: PipelineHandlerDeps): Record<string, JobHandler> {
  const { store, ingest, extractor, search, clock } = deps

  /** 이 묶음에서 받은(또는 이미 있던) 줄의 자료 판 가운데 읽기·색인이 필요한 것의 작업을 만듭니다 */
  async function followUps(scope: Scope, batchId: BatchId, entryIds: readonly string[] | null): Promise<NewJob[]> {
    interface Row {
      revisionId: RevisionId
      itemId: ItemId
      sha256: string
      sizeBytes: number
      fileName: string
    }
    const rows: Row[] = []
    const base = () =>
      store.db
        .selectFrom('batch_entry as be')
        .innerJoin('item as i', (join) => join.onRef('i.id', '=', 'be.item_id').onRef('i.workspace_id', '=', 'be.workspace_id'))
        .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'be.workspace_id'))
        .select(['r.id as revisionId', 'i.id as itemId', 'r.sha256 as sha256', 'r.size_bytes as sizeBytes', 'i.file_name as fileName'])
        .where('be.workspace_id', '=', scope.workspaceId)
        .where('be.batch_id', '=', batchId)
        .where('be.outcome', 'in', ['received', 'already_had'])
        // 줄이 가리키는 판이 그 자료의 지금 판일 때만 읽습니다(옛 판은 색인하지 않습니다).
        .whereRef('be.revision_id', '=', 'i.current_revision_id')
    if (entryIds === null) {
      rows.push(...((await base().execute()) as Row[]))
    } else {
      for (const part of chunksOf(entryIds, KEY_CHUNK)) rows.push(...((await base().where('be.id', 'in', part as never).execute()) as Row[]))
    }
    if (rows.length === 0) return []

    // 읽어 낸 글의 줄: 원본 해시마다 '읽음(글 있음)' · '읽어 봤음(글 없음)' · '없음'
    const readable = new Set<string>()
    const attempted = new Set<string>()
    /** 다시 읽어야 하는 내용: 글의 파일이 없어졌거나, 원본이 없어 읽지 못했던 것 */
    const again = new Set<string>()
    const shas = [...new Set(rows.map((row) => row.sha256))]
    for (const part of chunksOf(shas, KEY_CHUNK)) {
      const found = await store.db
        .selectFrom('derivation')
        .select(['input_key', 'status', 'method', 'output_path'])
        .where('workspace_id', '=', scope.workspaceId)
        .where('kind', '=', 'text')
        .where('input_key', 'in', part)
        .execute()
      for (const line of found) {
        // unrecoverable 줄은 '읽어 봤음'으로 치지 않습니다. 이 묶음이 그 내용을 다시 받았다면 원본이 제자리에 있으므로 다시 읽습니다.
        if (line.status === 'unrecoverable') {
          again.add(line.input_key)
          continue
        }
        // 글이 있다고 적힌 줄은 그 파일이 실제로 있을 때만 '읽음'으로 칩니다(derived 를 잃었으면 원본에서 다시 만듭니다).
        if (line.status === 'done' && line.output_path !== null && line.method !== 'metadata-only') {
          if (derivedFileExists(store, line.output_path)) {
            attempted.add(line.input_key)
            readable.add(line.input_key)
          } else {
            again.add(line.input_key)
          }
          continue
        }
        attempted.add(line.input_key)
      }
    }

    // 색인 줄이 이미 있는 판
    const indexed = new Set<string>()
    const readableRevisions = rows.filter((row) => readable.has(row.sha256)).map((row) => row.revisionId)
    for (const part of chunksOf(readableRevisions, KEY_CHUNK)) {
      const found = await store.db
        .selectFrom('derivation')
        .select('input_key')
        .where('workspace_id', '=', scope.workspaceId)
        .where('kind', '=', 'fts')
        .where('status', '=', 'done')
        .where('input_key', 'in', part)
        .execute()
      for (const line of found) indexed.add(line.input_key)
    }

    const jobs: NewJob[] = []
    const extracting = new Set<string>()
    for (const row of rows) {
      if (!attempted.has(row.sha256)) {
        if (extracting.has(row.sha256)) continue
        extracting.add(row.sha256)
        jobs.push(
          pipelineJob(
            'extract_blob',
            { sha256: row.sha256, fileName: row.fileName, sizeBytes: row.sizeBytes, itemId: row.itemId, revisionId: row.revisionId },
            // 다시 읽기는 묶음 ID 를 붙인 키로 넣습니다(처음 읽기의 키는 끝난 줄로 남아 있어 같은 키로는 들어가지 않습니다).
            { batchId, dedupeKey: again.has(row.sha256) ? dedupeKeys.extractBlobAgain(row.sha256, batchId) : dedupeKeys.extractBlob(row.sha256) },
          ),
        )
      } else if (readable.has(row.sha256) && !indexed.has(row.revisionId)) {
        jobs.push(pipelineJob('index_text', { revisionId: row.revisionId }, { batchId, dedupeKey: dedupeKeys.indexText(row.revisionId) }))
      }
    }
    return jobs
  }

  /**
   * 읽어 낸 글 전체에 격리 검사 규칙(비밀 값 + 민감정보, core/sensitive-rules.ts)을 대고, 그 내용을 지금 판으로 가진 자료의
   * 격리 상태를 다시 정합니다(quarantine.ts). 걸린 자료는 낱말 색인에서 빠지고, 사용자가 이미 내린 결정은 그대로 따릅니다.
   * 돌려주는 값: 그 자료들 가운데 가려져 있는 수.
   */
  const quarantine = createQuarantine({ store, extractor, search, clock })
  async function flagSecretsInText(scope: Scope, sha256: string): Promise<number> {
    return (await quarantine.screenContent(scope, sha256)).held
  }

  const receiveFiles: JobHandler = async (context, job): Promise<JobOutcome> => {
    const batchId = textOf(job.payload.batchId) as BatchId | null
    if (batchId === null) return { status: 'failed', error: { kind: 'invalid_input', message: 'receive_files 에 batchId 가 없습니다' }, retryable: false }
    const limit = typeof job.payload.limit === 'number' ? job.payload.limit : RECEIVE_CHUNK
    const seq = typeof job.payload.seq === 'number' ? job.payload.seq : 0

    // 이번에 받을 줄(받기와 같은 순서). 받고 난 뒤 이 줄들의 결과를 읽어 다음 걸음을 잇습니다.
    const pending = await store.db
      .selectFrom('batch_entry')
      .select('id')
      .where('workspace_id', '=', context.scope.workspaceId)
      .where('batch_id', '=', batchId)
      .where('outcome', '=', 'pending')
      .orderBy('seq')
      .limit(limit)
      .execute()

    const received = await ingest.receive(context.scope, batchId, { limit })
    if (received.status !== 'ok') return fromPort(received)

    const next = await followUps(context.scope, batchId, job.attempt > 1 ? null : pending.map((row) => row.id))
    if (received.value.remaining > 0) {
      next.push({
        ...pipelineJob('receive_files', { batchId, limit }, { batchId, dedupeKey: dedupeKeys.receiveFiles(batchId, seq + 1) }),
        payload: { batchId, limit, seq: seq + 1 },
      })
    } else {
      next.push(finishJob(batchId, 0))
    }
    return { status: 'done', result: { processed: received.value.processed, remaining: received.value.remaining }, next }
  }

  const extractBlob: JobHandler = async (context, job): Promise<JobOutcome> => {
    const sha256 = textOf(job.payload.sha256)
    const fileName = textOf(job.payload.fileName)
    const revisionId = textOf(job.payload.revisionId) as RevisionId | null
    const sizeBytes = job.payload.sizeBytes
    if (sha256 === null || fileName === null || typeof sizeBytes !== 'number') {
      return { status: 'failed', error: { kind: 'invalid_input', message: 'extract_blob 의 내용이 올바르지 않습니다' }, retryable: false }
    }
    const ws = context.scope.workspaceId

    // 원본의 자리: 보관소에 복사본이 있으면 그것, 위치만 기억했으면 그 판에 적힌 원래 자리.
    let absPath: string | undefined
    const blob = await store.db.selectFrom('blob').select('storage').where('workspace_id', '=', ws).where('sha256', '=', sha256).executeTakeFirst()
    if (blob?.storage !== 'copied') {
      const origin =
        revisionId === null
          ? undefined
          : await store.db.selectFrom('item_revision').select('origin_abs_path').where('workspace_id', '=', ws).where('id', '=', revisionId).executeTakeFirst()
      const fallback =
        origin?.origin_abs_path ??
        (
          await store.db
            .selectFrom('item_revision')
            .select('origin_abs_path')
            .where('workspace_id', '=', ws)
            .where('sha256', '=', sha256)
            .where('origin_abs_path', 'is not', null)
            .orderBy('seen_at', 'desc')
            .executeTakeFirst()
        )?.origin_abs_path
      if (fallback !== null && fallback !== undefined) absPath = fallback
    }

    const extracted = await extractor.extractBlob(context.scope, { sha256, fileName, sizeBytes, ...(absPath === undefined ? {} : { absPath }) })
    if (extracted.status === 'blocked') return fromPort(extracted)
    if (extracted.status === 'failed') {
      // 원본이 사라졌거나 바뀐 것은 읽기 부품이 derivation 에 '다시 만들 수 없음'으로 적어 두었습니다. 다시 해도 같으므로 끝난 것으로 둡니다.
      // 원본이 제자리로 돌아와 다시 받으면, 받기 걸음(followUps)이 '다시 읽기' 키로 새 작업을 넣습니다.
      if (extracted.error.kind === 'not_found' || extracted.error.kind === 'conflict') {
        return { status: 'done', result: { read: false, unrecoverable: true, reason: extracted.error.kind } }
      }
      return fromPort(extracted)
    }

    const value = extracted.value
    const hasText = value.status === 'done' && value.outputPath !== null && value.method !== 'metadata-only'
    const next: NewJob[] = []
    let indexedNow = 0
    // 색인하기 전에 읽어 낸 글 전체를 한 번 더 봅니다. 걸린 자료는 아래의 색인이 스스로 건너뜁니다(조회 범위 조각).
    // 글이 없어도 부릅니다: 내용이 바뀐 자료에 옛 내용의 격리 표시가 남지 않게 상태를 다시 정합니다.
    const secretSuspects = await flagSecretsInText(context.scope, sha256)
    if (hasText) {
      // 같은 내용을 지금 판으로 가진 자료가 여럿일 수 있습니다(완전 동일 중복). 모두 색인합니다.
      // 두 번에 나눠 묻습니다: 해시로 판을 찾고(색인 item_revision_sha), 그 판이 지금 판인 자료만 남깁니다(색인 item_current_revision).
      // 한 문장으로 이으면 자료 표를 통째로 훑는 계획이 골라져 자료 수의 제곱으로 느려집니다.
      const candidates = await store.db.selectFrom('item_revision').select('id').where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
      const revisions: Array<{ revisionId: RevisionId }> = []
      for (const part of chunksOf(candidates.map((row) => row.id), KEY_CHUNK)) {
        const current = await store.db
          .selectFrom('item')
          .select('current_revision_id')
          .where('workspace_id', '=', ws)
          .where('current_revision_id', 'in', part)
          .where('deleted_at', 'is', null)
          .execute()
        for (const row of current) if (row.current_revision_id !== null) revisions.push({ revisionId: row.current_revision_id })
      }
      // 색인은 같은 작업 안에서 곧바로 합니다(파일마다 작업 한 줄을 더 만들지 않습니다). 안 되면 같은 묶음의 index_text 작업으로 넘겨 다시 시도합니다(묶음을 적지 않으면 명령줄 받기가 그 작업을 남긴 채 끝납니다).
      for (const row of revisions) {
        const indexed = await search.indexRevision(context.scope, row.revisionId)
        if (indexed.status === 'ok') indexedNow += indexed.value.indexed ? 1 : 0
        else next.push(pipelineJob('index_text', { revisionId: row.revisionId }, { batchId: job.batchId, dedupeKey: dedupeKeys.indexText(row.revisionId) }))
      }
    }
    return {
      status: 'done',
      result: { read: value.status === 'done', method: value.method, failure: value.failure?.reason ?? null, reused: value.reused, chars: value.chars, indexed: indexedNow, secretSuspects },
      next,
    }
  }

  const indexText: JobHandler = async (context, job): Promise<JobOutcome> => {
    const revisionId = textOf(job.payload.revisionId) as RevisionId | null
    if (revisionId === null) return { status: 'failed', error: { kind: 'invalid_input', message: 'index_text 에 revisionId 가 없습니다' }, retryable: false }
    // 이 길로 오는 판(읽어 낸 글이 이미 있던 내용)도 색인 전에 글 전체의 '비밀 의심'을 봅니다.
    const revision = await store.db.selectFrom('item_revision').select('sha256').where('workspace_id', '=', context.scope.workspaceId).where('id', '=', revisionId).executeTakeFirst()
    if (revision !== undefined) await flagSecretsInText(context.scope, revision.sha256)
    const indexed = await search.indexRevision(context.scope, revisionId)
    if (indexed.status !== 'ok') return fromPort(indexed)
    return { status: 'done', result: { indexed: indexed.value.indexed, skipped: indexed.value.skipped } }
  }

  const finishBatch: JobHandler = async (context, job): Promise<JobOutcome> => {
    const batchId = textOf(job.payload.batchId) as BatchId | null
    if (batchId === null) return { status: 'failed', error: { kind: 'invalid_input', message: 'finish_batch 에 batchId 가 없습니다' }, retryable: false }
    const round = typeof job.payload.round === 'number' ? job.payload.round : 0
    const ws = context.scope.workspaceId

    const counts = await store.db
      .selectFrom('job')
      .select(['status', (eb) => eb.fn.countAll<number>().as('n')])
      .where('workspace_id', '=', ws)
      .where('batch_id', '=', batchId)
      .where('id', '!=', job.id)
      .where('status', 'in', ['queued', 'leased', 'blocked'])
      .groupBy('status')
      .execute()
    const count = (status: string): number => Number(counts.find((row) => row.status === status)?.n ?? 0)
    if (count('queued') + count('leased') > 0) {
      return { status: 'done', result: { closed: false, waiting: count('queued') + count('leased') }, next: [finishJob(batchId, round + 1, clock.now() + FINISH_RETRY_MS)] }
    }
    // 막힌 작업이 남았으면 묶음을 닫지 않습니다(능력이 생겨 풀리면 그 뒤에 닫아야 합니다).
    if (count('blocked') > 0) return { status: 'done', result: { closed: false, blocked: count('blocked') } }

    const closed = await store.write(async (trx) => {
      const batch = await trx.selectFrom('batch').select(['status']).where('workspace_id', '=', ws).where('id', '=', batchId).executeTakeFirst()
      // 받기가 끝난 묶음(reading)만 닫습니다. 아직 받는 중이거나 이미 닫힌 묶음은 그대로 둡니다.
      if (batch === undefined || (batch.status !== 'reading' && batch.status !== 'classifying')) return false
      await trx.updateTable('batch').set({ status: 'done', finished_at: clock.now() }).where('workspace_id', '=', ws).where('id', '=', batchId).execute()
      return true
    })
    return { status: 'done', result: { closed } }
  }

  return {
    receive_files: receiveFiles,
    extract_blob: extractBlob,
    index_text: indexText,
    [FINISH_BATCH_KIND]: finishBatch,
  }
}

export interface BatchReadSummary {
  /** 이 묶음에서 받았거나 이미 있던 자료 판 수 */
  revisions: number
  /** 글을 읽어 낸 판 */
  read: number
  /** 글로 읽을 수 없는 형식이라 파일 정보만 둔 판 */
  metadataOnly: number
  /** 읽기 실패(사유별) */
  failed: Record<string, number>
  /** 위치만 기억한 원본이 사라졌거나 바뀌어 읽지 못한 판 */
  unrecoverable: number
  /** 아직 읽지 않은 판(읽어 낸 글의 파일이 없어진 판 포함) */
  notRead: number
  /** 낱말 색인에 든 판 */
  indexed: number
}

/** 묶음의 읽기·색인 결과를 장부에서 셉니다(저장한 값이 아닙니다) */
export async function batchReadSummary(store: Store, scope: Scope, batchId: BatchId): Promise<BatchReadSummary> {
  const ws = scope.workspaceId
  const revisions = await store.db
    .selectFrom('batch_entry as be')
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'be.revision_id').onRef('r.workspace_id', '=', 'be.workspace_id'))
    .select(['r.id as id', 'r.sha256 as sha256'])
    .where('be.workspace_id', '=', ws)
    .where('be.batch_id', '=', batchId)
    .where('be.outcome', 'in', ['received', 'already_had'])
    .execute()
  // 원본 해시마다 가장 최근의 읽기 줄 하나
  const latest = new Map<string, { status: string; method: string | null; reason: string | null; at: number; outputPath: string | null }>()
  for (const part of chunksOf([...new Set(revisions.map((row) => row.sha256))], KEY_CHUNK)) {
    const lines = await store.db
      .selectFrom('derivation')
      .select(['input_key', 'status', 'method', 'failure_reason', 'updated_at', 'output_path'])
      .where('workspace_id', '=', ws)
      .where('kind', '=', 'text')
      .where('input_key', 'in', part)
      .execute()
    for (const line of lines) {
      const have = latest.get(line.input_key)
      if (have === undefined || line.updated_at >= have.at) latest.set(line.input_key, { status: line.status, method: line.method, reason: line.failure_reason, at: line.updated_at, outputPath: line.output_path })
    }
  }
  let indexed = 0
  for (const part of chunksOf(revisions.map((row) => row.id), KEY_CHUNK)) {
    const found = await store.db
      .selectFrom('derivation')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('workspace_id', '=', ws)
      .where('kind', '=', 'fts')
      .where('status', '=', 'done')
      .where('input_key', 'in', part)
      .executeTakeFirst()
    indexed += Number(found?.n ?? 0)
  }
  const summary: BatchReadSummary = { revisions: revisions.length, read: 0, metadataOnly: 0, failed: {}, unrecoverable: 0, notRead: 0, indexed }
  for (const row of revisions) {
    const line = latest.get(row.sha256)
    if (line === undefined) summary.notRead += 1
    else if (line.status === 'unrecoverable') summary.unrecoverable += 1
    else if (line.status === 'failed') summary.failed[line.reason ?? 'unknown'] = (summary.failed[line.reason ?? 'unknown'] ?? 0) + 1
    else if (line.method === 'metadata-only') summary.metadataOnly += 1
    // 글이 있다고 적혀 있어도 그 파일이 없으면 '읽음'으로 세지 않습니다(사실과 다른 영수증을 내지 않기 위해서입니다).
    else if (line.outputPath !== null && !derivedFileExists(store, line.outputPath)) summary.notRead += 1
    else summary.read += 1
  }
  return summary
}
