/**
 * 압축 파일 풀기 걸음 — 받은 zip 안의 파일을 자료로 꺼냅니다.
 *
 *   withArchiveExpansion(handlers, deps)  흐름의 처리기 모음(pipeline.ts)에 이 걸음을 얹습니다. worker-assembly.ts 가 부릅니다.
 *     receive_files  원래 처리기가 끝난 뒤, 이 묶음에서 받은(또는 이미 있던) .zip 자료마다 expand_archive 를 잇습니다.
 *     expand_archive zip 하나를 메모리에서 풀어 안의 파일을 자료로 받습니다(수집 꾸러미의 createMemberReceiver).
 *                    받은 것마다 extract_blob(읽기) 또는 index_text(색인)를 잇고, 안에 또 zip 이 있으면 깊이 한도까지 expand_archive 를 잇습니다.
 *
 * 지키는 것
 *   - 디스크에 풀지 않습니다. 꺼낸 내용은 보관소(blob)에만 들어갑니다. 원본 zip 은 고치지 않습니다.
 *   - 한도(읽기 꾸러미의 상한): zip 파일 크기, 항목 수, 꺼내는 파일 수, 파일 하나의 크기, 풀린 크기의 합, 겹친 깊이.
 *     넘는 것은 꺼내지 않고 영수증에 '받지 않음(압축 파일 안의 한도를 넘음)'으로 적습니다.
 *   - 밖을 가리키는 경로(.. · 절대 경로 · 드라이브 글자)는 꺼내지 않고 몇 개였는지만 적습니다.
 *   - 암호가 걸린 zip 은 풀지 않습니다(읽기 걸음이 그 zip 자료에 '암호' 실패를 적습니다).
 *   - 위치만 기억한 zip 은 원래 자리의 파일을 읽되, 받을 때의 해시와 같을 때만 풉니다.
 *   - 같은 묶음에서 같은 zip 판은 한 번만 풉니다(겹침 방지 키). 묶음 닫기(finish_batch)는 이 걸음의 작업이 끝나기를 기다립니다(batchId).
 */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { BatchId, ItemId, RevisionId } from '@ragdb/contract'
import { dedupeKeys, pipelineJob, type BlobStore, type JobHandler, type JobOutcome, type NewJob, type Scope } from '@ragdb/core'
import { DEFAULT_LIMITS, openArchive, ReadFailure, type ArchiveMember, type ExtractLimits, type OpenedArchive } from '@ragdb/extract'
import type { MemberInput, MemberReceiver, MemberSkip, ReceivedMember } from '@ragdb/ingest'
import type { Store } from '@ragdb/store'
import { derivedFileExists } from './pipeline.ts'

export const EXPAND_ARCHIVE_KIND = 'expand_archive'
const MEMBER_CHUNK = 200
const KEY_CHUNK = 400

export interface ArchiveStepDeps {
  store: Store
  blobStore: BlobStore
  members: MemberReceiver
  limits?: Partial<ExtractLimits>
}

function expandJob(batchId: BatchId, itemId: ItemId, revisionId: RevisionId): NewJob {
  return {
    kind: EXPAND_ARCHIVE_KIND,
    payload: { batchId, itemId, revisionId },
    batchId,
    dedupeKey: `${EXPAND_ARCHIVE_KIND}:${batchId}:${revisionId}`,
    priority: 5,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 3,
    timeoutMs: 10 * 60_000,
  }
}

function skipOf(member: ArchiveMember): MemberSkip | undefined {
  if (member.skip === null) return undefined
  if (member.skip.reason === 'empty') return { outcome: 'excluded', reason: 'empty-file', detail: null }
  if (member.skip.reason === 'unsupported') return { outcome: 'not_received', reason: 'unreadable', detail: member.skip.detail }
  return { outcome: 'not_received', reason: 'archive-limit', detail: member.skip.detail }
}

export function withArchiveExpansion(handlers: Record<string, JobHandler>, deps: ArchiveStepDeps): Record<string, JobHandler> {
  const { store, blobStore, members } = deps
  const limits: ExtractLimits = { ...DEFAULT_LIMITS, ...deps.limits }
  const receiveFiles = handlers.receive_files

  /** 이 묶음에서 받았거나 이미 있던 .zip 자료(디스크의 파일)의 풀기 작업 */
  async function archiveJobs(scope: Scope, batchId: BatchId): Promise<NewJob[]> {
    const rows = await store.db
      .selectFrom('batch_entry as be')
      .innerJoin('item as i', (join) => join.onRef('i.id', '=', 'be.item_id').onRef('i.workspace_id', '=', 'be.workspace_id'))
      .select(['i.id as itemId', 'i.current_revision_id as revisionId'])
      .where('be.workspace_id', '=', scope.workspaceId)
      .where('be.batch_id', '=', batchId)
      .where('be.outcome', 'in', ['received', 'already_had'])
      .where('i.key_kind', '=', 'path')
      .where('i.extension', '=', 'zip')
      .whereRef('be.revision_id', '=', 'i.current_revision_id')
      .execute()
    return rows.flatMap((row) => (row.revisionId === null ? [] : [expandJob(batchId, row.itemId, row.revisionId)]))
  }

  const wrappedReceive: JobHandler = async (context, job): Promise<JobOutcome> => {
    if (receiveFiles === undefined) return { status: 'failed', error: { kind: 'internal', message: 'receive_files 처리기가 없습니다' }, retryable: false }
    const outcome = await receiveFiles(context, job)
    if (outcome.status !== 'done') return outcome
    const batchId = typeof job.payload.batchId === 'string' ? (job.payload.batchId as BatchId) : null
    if (batchId === null) return outcome
    const extra = await archiveJobs(context.scope, batchId)
    return extra.length === 0 ? outcome : { ...outcome, next: [...extra, ...(outcome.next ?? [])] }
  }

  /** zip 의 바이트. 읽을 수 없으면 까닭 */
  async function bytesOf(scope: Scope, revision: { sha256: string; size_bytes: number; origin_abs_path: string | null }): Promise<Uint8Array | string> {
    if (Number(revision.size_bytes) > limits.zipMaxFileBytes) return '압축 파일이 너무 큽니다'
    const blob = await store.db.selectFrom('blob').select('storage').where('workspace_id', '=', scope.workspaceId).where('sha256', '=', revision.sha256).executeTakeFirst()
    if (blob?.storage === 'copied') {
      const read = await blobStore.readBytes(scope, revision.sha256, { maxBytes: limits.zipMaxFileBytes })
      return read.status === 'ok' ? read.value : '보관소에서 압축 파일을 읽지 못했습니다'
    }
    if (revision.origin_abs_path === null) return '압축 파일의 원래 자리를 모릅니다'
    try {
      const info = await stat(revision.origin_abs_path)
      if (!info.isFile() || info.size !== Number(revision.size_bytes)) return '원래 자리의 압축 파일이 받을 때와 다릅니다'
      const bytes = await readFile(revision.origin_abs_path)
      if (createHash('sha256').update(bytes).digest('hex') !== revision.sha256) return '원래 자리의 압축 파일이 받을 때와 다릅니다'
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    } catch {
      return '원래 자리의 압축 파일을 읽지 못했습니다'
    }
  }

  /** 받은 파일의 다음 걸음: 읽은 적 없는 내용 → extract_blob, 글은 있는데 색인이 없는 판 → index_text, zip → expand_archive */
  async function followUps(scope: Scope, batchId: BatchId, received: readonly ReceivedMember[], depth: number): Promise<NewJob[]> {
    const ws = scope.workspaceId
    const attempted = new Set<string>()
    const readable = new Set<string>()
    const again = new Set<string>()
    const shas = [...new Set(received.map((member) => member.sha256))]
    for (let at = 0; at < shas.length; at += KEY_CHUNK) {
      const found = await store.db.selectFrom('derivation').select(['input_key', 'status', 'method', 'output_path']).where('workspace_id', '=', ws).where('kind', '=', 'text').where('input_key', 'in', shas.slice(at, at + KEY_CHUNK)).execute()
      for (const line of found) {
        if (line.status === 'unrecoverable') again.add(line.input_key)
        else if (line.status === 'done' && line.output_path !== null && line.method !== 'metadata-only') {
          if (derivedFileExists(store, line.output_path)) {
            attempted.add(line.input_key)
            readable.add(line.input_key)
          } else again.add(line.input_key)
        } else attempted.add(line.input_key)
      }
    }
    const indexed = new Set<string>()
    const revisions = received.filter((member) => readable.has(member.sha256)).map((member) => member.revisionId)
    for (let at = 0; at < revisions.length; at += KEY_CHUNK) {
      const found = await store.db.selectFrom('derivation').select('input_key').where('workspace_id', '=', ws).where('kind', '=', 'fts').where('status', '=', 'done').where('input_key', 'in', revisions.slice(at, at + KEY_CHUNK)).execute()
      for (const line of found) indexed.add(line.input_key)
    }

    const jobs: NewJob[] = []
    const extracting = new Set<string>()
    for (const member of received) {
      if (member.extension === 'zip' && depth < limits.archiveMaxDepth) jobs.push(expandJob(batchId, member.itemId, member.revisionId))
      if (!attempted.has(member.sha256)) {
        if (extracting.has(member.sha256)) continue
        extracting.add(member.sha256)
        jobs.push(
          pipelineJob(
            'extract_blob',
            { sha256: member.sha256, fileName: member.fileName, sizeBytes: member.sizeBytes, itemId: member.itemId, revisionId: member.revisionId },
            { batchId, dedupeKey: again.has(member.sha256) ? dedupeKeys.extractBlobAgain(member.sha256, batchId) : dedupeKeys.extractBlob(member.sha256) },
          ),
        )
      } else if (readable.has(member.sha256) && !indexed.has(member.revisionId)) {
        jobs.push(pipelineJob('index_text', { revisionId: member.revisionId }, { batchId, dedupeKey: dedupeKeys.indexText(member.revisionId) }))
      }
    }
    return jobs
  }

  const expandArchive: JobHandler = async (context, job): Promise<JobOutcome> => {
    const scope = context.scope
    const ws = scope.workspaceId
    const batchId = typeof job.payload.batchId === 'string' ? (job.payload.batchId as BatchId) : null
    const itemId = typeof job.payload.itemId === 'string' ? (job.payload.itemId as ItemId) : null
    const revisionId = typeof job.payload.revisionId === 'string' ? (job.payload.revisionId as RevisionId) : null
    if (batchId === null || itemId === null || revisionId === null) {
      return { status: 'failed', error: { kind: 'invalid_input', message: 'expand_archive 의 내용이 올바르지 않습니다' }, retryable: false }
    }
    const item = await store.db.selectFrom('item').select(['id', 'current_revision_id', 'deleted_at']).where('workspace_id', '=', ws).where('id', '=', itemId).executeTakeFirst()
    // 그 사이 내용이 바뀌었으면(다른 판) 이 작업은 할 일이 없습니다. 새 판은 그 판을 받은 묶음이 풉니다.
    if (item === undefined || item.deleted_at !== null || item.current_revision_id !== revisionId) return { status: 'done', result: { expanded: false, reason: 'stale' } }
    const revision = await store.db.selectFrom('item_revision').select(['sha256', 'size_bytes', 'origin_abs_path']).where('workspace_id', '=', ws).where('id', '=', revisionId).executeTakeFirst()
    if (revision === undefined) return { status: 'done', result: { expanded: false, reason: 'stale' } }
    const parent = await store.db.selectFrom('archive_member').select('depth').where('workspace_id', '=', ws).where('item_id', '=', itemId).executeTakeFirst()
    const depth = (parent?.depth ?? 0) + 1
    if (depth > limits.archiveMaxDepth) return { status: 'done', result: { expanded: false, reason: 'too-deep' } }

    const bytes = await bytesOf(scope, { sha256: revision.sha256, size_bytes: Number(revision.size_bytes), origin_abs_path: revision.origin_abs_path })
    if (typeof bytes === 'string') return { status: 'done', result: { expanded: false, reason: bytes } }

    let archive: OpenedArchive
    try {
      archive = openArchive(bytes, limits)
    } catch (error) {
      // 암호·손상·한도: 읽기 걸음이 이 zip 자료에 같은 까닭의 읽기 실패를 적습니다. 여기서는 풀지 않고 끝냅니다.
      if (error instanceof ReadFailure) return { status: 'done', result: { expanded: false, reason: error.reason } }
      throw error
    }

    const inputs: MemberInput[] = archive.members.map((member) => {
      const skip = skipOf(member)
      if (skip !== undefined) return { innerPath: member.path, sizeBytes: member.sizeBytes, skip }
      return {
        innerPath: member.path,
        sizeBytes: member.sizeBytes,
        read: () => {
          try {
            return archive.read(member)
          } catch (error) {
            if (error instanceof ReadFailure) {
              return { outcome: 'not_received', reason: error.reason === 'too-large' ? 'archive-limit' : 'unreadable', detail: error.message.slice(0, 300) } satisfies MemberSkip
            }
            throw error
          }
        },
      }
    })
    if (archive.unsafeCount > 0) {
      inputs.push({
        innerPath: `(밖을 가리키는 경로 ${archive.unsafeCount}개)`,
        sizeBytes: 0,
        skip: { outcome: 'not_received', reason: 'archive-unsafe-path', detail: `압축 파일 밖을 가리키는 경로(.. · 절대 경로 · 드라이브 글자)라 꺼내지 않았습니다: ${archive.unsafeCount}개` },
      })
    }

    const got: ReceivedMember[] = []
    let received = 0
    let alreadyHad = 0
    let skipped = 0
    for (let at = 0; at < inputs.length; at += MEMBER_CHUNK) {
      const result = await members.receiveMembers(scope, { batchId, archiveItemId: itemId, members: inputs.slice(at, at + MEMBER_CHUNK) })
      if (result.status === 'blocked') return { status: 'blocked', reason: result.reason, needs: result.needs }
      if (result.status === 'failed') return { status: 'failed', error: result.error, retryable: result.error.kind !== 'not_found' && result.error.kind !== 'invalid_input' }
      got.push(...result.value.members)
      received += result.value.received
      alreadyHad += result.value.alreadyHad
      skipped += result.value.skipped
    }
    const finished = await members.finishArchive(scope, { batchId, archiveItemId: itemId, complete: true })
    if (finished.status === 'failed') return { status: 'failed', error: finished.error, retryable: true }

    const next = await followUps(scope, batchId, got, depth)
    return {
      status: 'done',
      result: { expanded: true, members: archive.members.length, received, alreadyHad, skipped, unsafe: archive.unsafeCount, vanished: finished.status === 'ok' ? finished.value.vanished : 0 },
      next,
    }
  }

  return { ...handlers, receive_files: wrappedReceive, [EXPAND_ARCHIVE_KIND]: expandArchive }
}
