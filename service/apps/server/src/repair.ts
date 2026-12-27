/**
 * 파생물 대조 — 읽어 낸 글(derived)과 낱말 색인(search.db)이 장부와 맞는지 보고, 어긋난 것을 원본에서 다시 만듭니다
 * (파생물은 원본에서 다시 만들 수 있어야 합니다. 색인 상태는 켤 때와 reindex 때 장부와 대조합니다).
 *
 *   findMissingTexts   장부에는 '글 있음'으로 적혀 있는데 그 파일이 없는 원본 해시
 *   enqueueRereads     그 원본을 다시 읽는 작업(extract_blob, '다시 읽기' 키)을 대기열에 넣습니다. 읽고 나면 그 걸음이 색인까지 합니다
 *   repairIndex        색인을 장부와 대조하고(status), 빠진 단위가 있으면 채웁니다(repair — 지우지 않습니다)
 *   reconcileDerived   위 셋을 차례로(서버를 켤 때)
 *   readIndexStatus    장부를 읽기 전용으로 열어 색인 상태만 봅니다(doctor — 아무것도 만들거나 고치지 않습니다)
 *
 * 부르는 곳
 *   ragdb serve     켤 때 reconcileDerived
 *   ragdb ingest    일꾼을 돌리기 전에 repairIndex (그 묶음이 다시 본 자료의 글 파일은 받기 걸음이 스스로 살핍니다)
 *   ragdb reindex   findMissingTexts → enqueueRereads → 일꾼 돌리기 → SearchIndex.reindex
 * 서버가 떠 있는 동안 밖에서 파일이 지워진 것은 다음에 켤 때(또는 ingest · reindex 때) 알아챕니다.
 */
import { createBlobStore } from '@ragdb/blobstore'
import { createIdFactory, type ItemId, type RevisionId } from '@ragdb/contract'
import { dedupeKeys, failedFrom, ok, pipelineJob, systemClock, type Clock, type DataHome, type IndexStatus, type JobQueue, type NewJob, type PortResult, type Scope, type SearchIndex } from '@ragdb/core'
import { createExtractor } from '@ragdb/extract'
import { createSearchIndex } from '@ragdb/search'
import { createLocalAuth, openStore, type Store } from '@ragdb/store'
import { derivedFileExists } from './pipeline.ts'

const KEY_CHUNK = 400

function chunksOf<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** 장부에는 읽어 낸 글이 있다고 적혀 있는데 그 파일이 없는 원본 해시들 */
export async function findMissingTexts(store: Store, scope: Scope): Promise<string[]> {
  const lines = await store.db
    .selectFrom('derivation')
    .select(['input_key', 'output_path'])
    .where('workspace_id', '=', scope.workspaceId)
    .where('kind', '=', 'text')
    .where('status', '=', 'done')
    .where('output_path', 'is not', null)
    .execute()
  const present = new Set<string>()
  const absent = new Set<string>()
  for (const line of lines) {
    if (line.output_path !== null && derivedFileExists(store, line.output_path)) present.add(line.input_key)
    else absent.add(line.input_key)
  }
  // 같은 원본에 줄이 여럿이면(처리기 판이 바뀐 뒤) 하나라도 파일이 있으면 됩니다.
  return [...absent].filter((sha256) => !present.has(sha256)).sort()
}

/**
 * 원본을 다시 읽는 작업을 넣습니다. 그 내용을 지금 판으로 가진 자료가 없는 해시(옛 판의 글)는 건너뜁니다.
 * why 는 겹침 방지 키에 붙는 까닭입니다(같은 까닭으로 두 번 넣으면 한 줄만 남습니다).
 */
export async function enqueueRereads(deps: { store: Store; queue: JobQueue }, scope: Scope, hashes: readonly string[], why: string): Promise<PortResult<{ enqueued: number; skipped: number }>> {
  try {
    const ws = scope.workspaceId
    const jobs: NewJob[] = []
    const covered = new Set<string>()
    for (const part of chunksOf(hashes, KEY_CHUNK)) {
      // 두 번에 나눠 묻습니다(해시로 판을 찾고, 그 판이 지금 판인 자료만 남깁니다 — pipeline.ts 의 읽기 걸음과 같은 까닭).
      const revisions = await revisionsByHash(deps.store, ws, part)
      const byId = new Map(revisions.map((row) => [row.id, row]))
      for (const ids of chunksOf([...byId.keys()], KEY_CHUNK)) {
        const items = await deps.store.db
          .selectFrom('item')
          .select(['id', 'file_name', 'current_revision_id'])
          .where('workspace_id', '=', ws)
          .where('current_revision_id', 'in', ids)
          .where('deleted_at', 'is', null)
          .execute()
        for (const item of items) {
          const revision = item.current_revision_id === null ? undefined : byId.get(item.current_revision_id)
          if (revision === undefined || covered.has(revision.sha256)) continue
          covered.add(revision.sha256)
          jobs.push(
            pipelineJob(
              'extract_blob',
              { sha256: revision.sha256, fileName: item.file_name, sizeBytes: revision.size_bytes, itemId: item.id as ItemId, revisionId: revision.id as RevisionId },
              { batchId: null, dedupeKey: dedupeKeys.extractBlobAgain(revision.sha256, why) },
            ),
          )
        }
      }
    }
    if (jobs.length > 0) {
      const enqueued = await deps.queue.enqueue(scope, jobs)
      if (enqueued.status !== 'ok') return enqueued
    }
    return ok({ enqueued: jobs.length, skipped: hashes.length - covered.size })
  } catch (error) {
    return failedFrom(error)
  }
}

function revisionsByHash(store: Store, ws: Scope['workspaceId'], hashes: readonly string[]) {
  return store.db.selectFrom('item_revision').select(['id', 'sha256', 'size_bytes']).where('workspace_id', '=', ws).where('sha256', 'in', hashes).execute()
}

export interface IndexRepair {
  /** 고치기 전의 색인 상태 */
  status: IndexStatus
  /** 이번에 채운 단위 수 */
  indexed: number
  /** 읽어 낸 글의 파일이 없어 채우지 못한 단위 수 */
  unreadable: number
}

/** 색인을 장부와 대조하고, 빠진 단위가 있으면 채웁니다 */
export async function repairIndex(search: SearchIndex, scope: Scope): Promise<PortResult<IndexRepair>> {
  const status = await search.status(scope)
  if (status.status !== 'ok') return status
  if (status.value.missing === 0) return ok({ status: status.value, indexed: 0, unreadable: 0 })
  const repaired = await search.repair(scope)
  if (repaired.status !== 'ok') return repaired
  return ok({ status: status.value, ...repaired.value })
}

export interface DerivedReconcile extends IndexRepair {
  /** 글의 파일이 없는 원본 수 */
  missingTexts: number
  /** 다시 읽기 작업을 넣은 원본 수 */
  rereads: number
}

/** 켤 때의 대조: 글 파일이 없는 원본은 다시 읽기 작업을 넣고, 색인에 빠진 단위는 채웁니다 */
export async function reconcileDerived(deps: { store: Store; queue: JobQueue; search: SearchIndex; clock: Clock }, scope: Scope): Promise<PortResult<DerivedReconcile>> {
  try {
    const missing = await findMissingTexts(deps.store, scope)
    let rereads = 0
    if (missing.length > 0) {
      const enqueued = await enqueueRereads(deps, scope, missing, `repair-${deps.clock.now()}`)
      if (enqueued.status !== 'ok') return enqueued
      rereads = enqueued.value.enqueued
    }
    const repaired = await repairIndex(deps.search, scope)
    if (repaired.status !== 'ok') return repaired
    return ok({ missingTexts: missing.length, rereads, ...repaired.value })
  } catch (error) {
    return failedFrom(error)
  }
}

/**
 * 색인 상태만 봅니다. 장부를 읽기 전용으로 열고, search.db 가 없으면 만들지 않습니다.
 * 장부가 없거나 이주가 덜 됐으면 부르지 않습니다(doctor 가 먼저 살핍니다).
 */
export async function readIndexStatus(home: DataHome): Promise<PortResult<IndexStatus & { missingTexts: number }>> {
  let store: Store | null = null
  let search: ReturnType<typeof createSearchIndex> | null = null
  try {
    store = await openStore(home, { readonly: true })
    const scope = await createLocalAuth(store).resolve()
    if (scope.status !== 'ok') return scope
    const clock = systemClock
    const ids = createIdFactory({ now: () => clock.now() })
    const extractor = createExtractor({ store, blobStore: createBlobStore({ home }), home, clock, ids })
    search = createSearchIndex({ store, home, extractor, clock, ids })
    const status = await search.status(scope.value)
    if (status.status !== 'ok') return status
    return ok({ ...status.value, missingTexts: (await findMissingTexts(store, scope.value)).length })
  } catch (error) {
    return failedFrom(error)
  } finally {
    await search?.close()
    await store?.close()
  }
}
