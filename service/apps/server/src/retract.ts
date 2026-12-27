/**
 * 물리기 — 묶음 되돌리기와 수집 경로 떼기.
 *
 *   planBatchRevert / revertBatch     묶음 하나가 새로 들여온 자료 판을 장부에서 물립니다.
 *   planSourceDetach / detachSource   수집 경로를 목록에서 뗍니다. 받은 자료는 남기거나(keep) 함께 뺍니다(remove).
 *
 * 건드리는 것은 장부와 이 프로그램의 데이터 폴더(보관소의 복사본, 읽어 낸 글, 낱말 색인)뿐입니다.
 * 넣은 자리의 원본 파일은 읽지도 고치지도 않습니다.
 *
 * 묶음을 되돌리면
 *   - 그 묶음이 만든 자료 판(item_revision.batch_id)을 지웁니다.
 *   - 판이 하나도 남지 않은 자료는 '지움' 표시(item.deleted_at)를 합니다. 줄은 남겨 둡니다 — 같은 경로를 다시 받으면
 *     같은 자료로 되살아납니다(ingest 의 받기가 표시를 풉니다).
 *   - 앞선 판이 남은 자료는 지금 판을 그 판으로 되돌리고 낱말 색인에 다시 넣습니다.
 *   - 더는 어떤 판도 가리키지 않는 내용은 blob 줄, 보관소의 복사본, 읽어 낸 글, 그 내용의 읽기 작업 줄을 지웁니다.
 *     다른 자료가 같은 내용을 쓰고 있으면 남깁니다.
 *   - 물린 자료에서 읽어 둔 문서의 사실(doc_look)을 지웁니다. 사람이 정한 갈래는 남깁니다 — 다시 받으면 그대로 돌아옵니다.
 *   - 낱말 색인에서 그 판을 뺍니다(색인을 먼저 빼고 장부를 고칩니다 — 도중에 끊겨도 색인에 없는 쪽으로 남고, 켤 때의 대조가 채웁니다).
 *
 * 되돌리기 전의 숫자(plan)와 실제로 한 일의 숫자는 같은 계산(planRemoval)에서 나옵니다.
 * 움직이는 묶음이 있는 동안에는 하지 않습니다(부르는 쪽 routes/v1/retract.ts 가 409 로 막습니다).
 */
import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { BatchId, IdFactory, ItemId, RevisionId, SourceId, StorageMode } from '@ragdb/contract'
import { blobPath, RagdbError, type Clock, type Scope, type SearchIndex } from '@ragdb/core'
import type { BatchTable, SourceTable, Store } from '@ragdb/store'

export interface RetractDeps {
  store: Store
  search: SearchIndex
  clock: Clock
  ids: IdFactory
}

type Db = Store['db']
type Trx = Parameters<Parameters<Store['write']>[0]>[0]

const CHUNK = 400

function chunksOf<T>(values: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

interface RevisionRef {
  id: RevisionId
  item_id: ItemId
  sha256: string
}

/** 물릴 판을 고르는 조건 */
type Target = { kind: 'batch'; batchId: BatchId } | { kind: 'source'; sourceId: SourceId }

async function targetRevisions(db: Db, scope: Scope, target: Target): Promise<RevisionRef[]> {
  const base = db.selectFrom('item_revision as r').select(['r.id', 'r.item_id', 'r.sha256']).where('r.workspace_id', '=', scope.workspaceId)
  if (target.kind === 'batch') return base.where('r.batch_id', '=', target.batchId).execute()
  return base
    .where('r.item_id', 'in', (eb) => eb.selectFrom('item as si').select('si.id').where('si.workspace_id', '=', scope.workspaceId).where('si.source_id', '=', target.sourceId))
    .execute()
}

interface OrphanBlob {
  sha256: string
  sizeBytes: number
  storage: StorageMode
}

/** 물리면 무엇이 달라지는지 */
interface Removal {
  revisionIds: RevisionId[]
  /** 판이 하나도 남지 않아 목록에서 사라지는 자료 */
  goneItemIds: ItemId[]
  /** 앞선 판으로 돌아가는 자료 */
  rollbacks: Array<{ itemId: ItemId; toRevisionId: RevisionId; suspect: boolean }>
  /** 지금 판은 그대로이고 지난 판만 지워지는 자료 수 */
  historyOnly: number
  /** 더는 어떤 판도 가리키지 않게 되는 내용 */
  orphanBlobs: OrphanBlob[]
  /** 다른 자료가 같은 내용을 쓰고 있어 남는 내용 수 */
  sharedContents: number
  /** 낱말 색인에서 빠지는 판 수 */
  indexed: number
}

async function planRemoval(db: Db, scope: Scope, revisions: readonly RevisionRef[]): Promise<Removal> {
  const ws = scope.workspaceId
  const removing = new Set<string>(revisions.map((row) => row.id))
  const itemIds = [...new Set(revisions.map((row) => row.item_id))]

  const goneItemIds: ItemId[] = []
  const rollbacks: Removal['rollbacks'] = []
  let historyOnly = 0
  for (const part of chunksOf(itemIds)) {
    const items = await db.selectFrom('item').select(['id', 'current_revision_id', 'deleted_at']).where('workspace_id', '=', ws).where('id', 'in', part).execute()
    const all = await db.selectFrom('item_revision').select(['id', 'item_id', 'seq', 'secret_findings_json']).where('workspace_id', '=', ws).where('item_id', 'in', part).execute()
    const best = new Map<ItemId, (typeof all)[number]>()
    for (const row of all) {
      if (removing.has(row.id)) continue
      const have = best.get(row.item_id)
      if (have === undefined || row.seq > have.seq) best.set(row.item_id, row)
    }
    for (const item of items) {
      // 이미 지움 표시가 된 자료는 숫자에 넣지 않습니다(판만 지웁니다).
      if (item.deleted_at !== null) continue
      const left = best.get(item.id)
      if (left === undefined) goneItemIds.push(item.id)
      else if (item.current_revision_id === null || removing.has(item.current_revision_id)) {
        rollbacks.push({ itemId: item.id, toRevisionId: left.id, suspect: left.secret_findings_json !== null })
      } else historyOnly += 1
    }
  }

  // 내용(해시)마다: 물릴 판 말고도 그 내용을 가리키는 판이 남는가
  const removingBySha = new Map<string, number>()
  for (const row of revisions) removingBySha.set(row.sha256, (removingBySha.get(row.sha256) ?? 0) + 1)
  const orphanShas: string[] = []
  for (const part of chunksOf([...removingBySha.keys()])) {
    const totals = await db
      .selectFrom('item_revision')
      .select((eb) => ['sha256', eb.fn.countAll().as('n')])
      .where('workspace_id', '=', ws)
      .where('sha256', 'in', part)
      .groupBy('sha256')
      .execute()
    for (const row of totals) if (Number(row.n) <= (removingBySha.get(row.sha256) ?? 0)) orphanShas.push(row.sha256)
  }
  const orphanBlobs: OrphanBlob[] = []
  for (const part of chunksOf(orphanShas)) {
    const blobs = await db.selectFrom('blob').select(['sha256', 'size_bytes', 'storage']).where('workspace_id', '=', ws).where('sha256', 'in', part).execute()
    for (const blob of blobs) orphanBlobs.push({ sha256: blob.sha256, sizeBytes: Number(blob.size_bytes), storage: blob.storage })
  }

  const indexed = await countIndexed(db, scope, [...removing])

  return {
    revisionIds: revisions.map((row) => row.id),
    goneItemIds,
    rollbacks,
    historyOnly,
    orphanBlobs,
    sharedContents: removingBySha.size - orphanShas.length,
    indexed,
  }
}

/** 낱말 색인에 들어 있는 판의 수(색인 줄 기준) */
async function countIndexed(db: Db, scope: Scope, revisionIds: readonly string[]): Promise<number> {
  let indexed = 0
  for (const part of chunksOf(revisionIds)) {
    const row = await db
      .selectFrom('derivation')
      .select((eb) => eb.fn.countAll().as('n'))
      .where('workspace_id', '=', scope.workspaceId)
      .where('kind', '=', 'fts')
      .where('status', '=', 'done')
      .where('input_key', 'in', part)
      .executeTakeFirst()
    indexed += Number(row?.n ?? 0)
  }
  return indexed
}

/** 화면에 보일 숫자 */
export interface RemovalNumbers {
  /** 목록에서 사라지는 자료 */
  itemsRemoved: number
  /** 앞선 판으로 돌아가는 자료 */
  itemsRolledBack: number
  /** 지금 판은 그대로이고 지난 판만 지워지는 자료 */
  itemsHistoryOnly: number
  /** 지워지는 판 */
  revisions: number
  /** 찾기(낱말 색인)에서 빠지는 것 */
  indexed: number
  /** 보관소에서 지워지는 복사본 */
  blobsDeleted: number
  blobBytes: number
  /** 다른 자료가 같은 내용을 쓰고 있어 남는 내용 */
  contentsKept: number
}

function numbersOf(removal: Removal): RemovalNumbers {
  const copied = removal.orphanBlobs.filter((blob) => blob.storage === 'copied')
  return {
    itemsRemoved: removal.goneItemIds.length,
    itemsRolledBack: removal.rollbacks.length,
    itemsHistoryOnly: removal.historyOnly,
    revisions: removal.revisionIds.length,
    indexed: removal.indexed,
    blobsDeleted: copied.length,
    blobBytes: copied.reduce((sum, blob) => sum + blob.sizeBytes, 0),
    contentsKept: removal.sharedContents,
  }
}

export interface BatchRevertPlan {
  batch: Pick<BatchTable, 'id' | 'no' | 'label' | 'source_id' | 'status' | 'reverted_at'>
  numbers: RemovalNumbers
  /** 이 묶음이 들여온 판을 뒤의 다른 묶음이 '이미 있음'으로 다시 본 줄 수(되돌리면 그 자료도 함께 빠집니다) */
  seenByLaterBatches: number
}

export interface SourceDetachPlan {
  source: Pick<SourceTable, 'id' | 'name' | 'root_path' | 'last_received_at'>
  /** 이 경로로 받은 묶음 수(되돌린 것 포함) */
  batches: number
  /** 지금 목록에 보이는 이 경로의 자료 수 */
  items: number
  /** 자료도 함께 뺄 때의 숫자 */
  numbers: RemovalNumbers
}

export interface Retractor {
  /** 없는 묶음이면 null */
  planBatchRevert(scope: Scope, batchId: BatchId): Promise<BatchRevertPlan | null>
  revertBatch(scope: Scope, batchId: BatchId): Promise<BatchRevertPlan>
  /** 없거나 이미 뗀 경로면 null */
  planSourceDetach(scope: Scope, sourceId: SourceId): Promise<SourceDetachPlan | null>
  detachSource(scope: Scope, sourceId: SourceId, items: 'keep' | 'remove'): Promise<SourceDetachPlan & { removed: boolean }>
}

export function createRetractor(deps: RetractDeps): Retractor {
  const { store, search, clock, ids } = deps

  async function loadBatch(db: Db, scope: Scope, batchId: BatchId) {
    return db.selectFrom('batch').select(['id', 'no', 'label', 'source_id', 'status', 'reverted_at']).where('workspace_id', '=', scope.workspaceId).where('id', '=', batchId).executeTakeFirst()
  }

  async function loadSource(db: Db, scope: Scope, sourceId: SourceId) {
    return db
      .selectFrom('source')
      .select(['id', 'name', 'root_path', 'last_received_at'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('id', '=', sourceId)
      .where('removed_at', 'is', null)
      .executeTakeFirst()
  }

  /** 낱말 색인에서 뺍니다. 빼기 전에 색인에 들어 있던 수를 돌려줍니다(색인 줄은 빼면서 함께 지워집니다) */
  async function removeFromIndex(scope: Scope, revisionIds: readonly RevisionId[]): Promise<number> {
    const indexed = await countIndexed(store.db, scope, revisionIds)
    for (const part of chunksOf(revisionIds)) {
      const removed = await search.removeUnits(scope, { unitIds: part })
      if (removed.status === 'blocked') throw new RagdbError('conflict', `지금은 할 수 없습니다: ${removed.reason}`)
      if (removed.status === 'failed') throw new RagdbError(removed.error.kind, removed.error.message)
    }
    return indexed
  }

  /** 장부에서 물립니다(쓰기 트랜잭션 안). 지울 파일의 목록을 돌려줍니다 — 파일은 트랜잭션이 끝난 뒤에 지웁니다 */
  async function applyRemoval(trx: Trx, scope: Scope, removal: Removal, now: number): Promise<{ derivedPaths: string[] }> {
    const ws = scope.workspaceId
    for (const roll of removal.rollbacks) {
      const item = await trx.selectFrom('item').select(['quarantine_reason', 'sensitivity_decision']).where('workspace_id', '=', ws).where('id', '=', roll.itemId).executeTakeFirst()
      if (item === undefined) continue
      // '비밀 의심' 표시는 되돌아간 판을 따릅니다(ingest 의 받기와 같은 규칙).
      const flag =
        roll.suspect && item.quarantine_reason === null && item.sensitivity_decision === null
          ? { quarantine_reason: 'secret' as const, quarantined_at: now, sensitivity_decision: 'pending' as const }
          : !roll.suspect && item.quarantine_reason === 'secret'
            ? { quarantine_reason: null, quarantined_at: null, ...(item.sensitivity_decision === 'pending' ? { sensitivity_decision: null } : {}) }
            : {}
      await trx
        .updateTable('item')
        .set({ current_revision_id: roll.toRevisionId, secret_suspect: roll.suspect ? 1 : 0, ...flag, updated_at: now })
        .where('workspace_id', '=', ws)
        .where('id', '=', roll.itemId)
        .execute()
    }
    for (const part of chunksOf(removal.goneItemIds)) {
      await trx.updateTable('item').set({ deleted_at: now, current_revision_id: null, updated_at: now }).where('workspace_id', '=', ws).where('id', 'in', part).execute()
    }

    for (const part of chunksOf([...removal.goneItemIds, ...removal.rollbacks.map((roll) => roll.itemId)])) {
      await trx.deleteFrom('doc_look').where('workspace_id', '=', ws).where('item_id', 'in', part).execute()
    }

    const derivedPaths: string[] = []
    const dropDerivations = async (column: 'input_key' | 'revision_id', keys: readonly string[]): Promise<void> => {
      for (const part of chunksOf(keys)) {
        const rows = await trx.selectFrom('derivation').select('output_path').where('workspace_id', '=', ws).where(column, 'in', part as never).where('output_path', 'is not', null).execute()
        for (const row of rows) if (row.output_path !== null) derivedPaths.push(row.output_path)
        await trx.deleteFrom('derivation').where('workspace_id', '=', ws).where(column, 'in', part as never).execute()
      }
    }
    // 판에 딸린 파생물(색인 줄 등)
    await dropDerivations('input_key', removal.revisionIds)
    await dropDerivations('revision_id', removal.revisionIds)
    for (const part of chunksOf(removal.revisionIds)) {
      await trx.deleteFrom('item_revision').where('workspace_id', '=', ws).where('id', 'in', part).execute()
    }

    // 더는 쓰이지 않는 내용: 읽어 낸 글의 줄, blob 줄, 그 내용의 읽기 작업 줄
    const shas = removal.orphanBlobs.map((blob) => blob.sha256)
    await dropDerivations('input_key', shas)
    for (const part of chunksOf(shas)) await trx.deleteFrom('blob').where('workspace_id', '=', ws).where('sha256', 'in', part).execute()
    if (shas.length > 0) {
      // 읽기 작업의 겹침 방지 키(extract_blob:<해시>[:까닭])가 끝난 줄로 남아 있으면 같은 내용을 다시 받아도 읽지 않습니다.
      const jobs = await trx.selectFrom('job').select(['id', 'dedupe_key']).where('workspace_id', '=', ws).where('kind', '=', 'extract_blob').where('dedupe_key', 'is not', null).execute()
      const wanted = new Set(shas)
      const jobIds = jobs.filter((job) => job.dedupe_key !== null && wanted.has(job.dedupe_key.split(':')[1] ?? '')).map((job) => job.id)
      for (const idPart of chunksOf(jobIds)) await trx.deleteFrom('job').where('workspace_id', '=', ws).where('id', 'in', idPart).execute()
    }
    return { derivedPaths }
  }

  /** 트랜잭션이 끝난 뒤: 보관소의 복사본과 읽어 낸 글의 파일을 지우고, 되돌아간 판을 다시 색인합니다 */
  async function afterRemoval(scope: Scope, removal: Removal, derivedPaths: readonly string[]): Promise<void> {
    const home = store.home
    for (const blob of removal.orphanBlobs) {
      if (blob.storage !== 'copied') continue
      await rm(blobPath(home, scope.workspaceId, blob.sha256), { force: true }).catch(() => undefined)
    }
    const derivedRoot = resolve(home.derivedDir) + sep
    for (const relPath of derivedPaths) {
      // 장부에 적힌 경로가 데이터 폴더의 derived/ 안을 가리킬 때만 지웁니다.
      const abs = resolve(home.root, ...relPath.split('/'))
      if (abs.startsWith(derivedRoot)) await rm(abs, { force: true }).catch(() => undefined)
    }
    for (const roll of removal.rollbacks) await search.indexRevision(scope, roll.toRevisionId)
  }

  async function seenByLater(db: Db, scope: Scope, batchId: BatchId, revisionIds: readonly RevisionId[]): Promise<number> {
    let count = 0
    for (const part of chunksOf(revisionIds)) {
      const row = await db
        .selectFrom('batch_entry')
        .select((eb) => eb.fn.countAll().as('n'))
        .where('workspace_id', '=', scope.workspaceId)
        .where('batch_id', '!=', batchId)
        .where('outcome', '=', 'already_had')
        .where('revision_id', 'in', part)
        .executeTakeFirst()
      count += Number(row?.n ?? 0)
    }
    return count
  }

  async function planBatchRevert(scope: Scope, batchId: BatchId): Promise<BatchRevertPlan | null> {
    const batch = await loadBatch(store.db, scope, batchId)
    if (batch === undefined) return null
    const revisions = await targetRevisions(store.db, scope, { kind: 'batch', batchId })
    const removal = await planRemoval(store.db, scope, revisions)
    return { batch, numbers: numbersOf(removal), seenByLaterBatches: await seenByLater(store.db, scope, batchId, removal.revisionIds) }
  }

  async function revertBatch(scope: Scope, batchId: BatchId): Promise<BatchRevertPlan> {
    const before = await loadBatch(store.db, scope, batchId)
    if (before === undefined) throw new RagdbError('not_found', `묶음을 찾지 못했습니다: ${batchId}`)
    if (before.status === 'reverted') throw new RagdbError('conflict', `묶음 #${before.no} 은 이미 되돌렸습니다.`)
    const target: Target = { kind: 'batch', batchId }
    const indexed = await removeFromIndex(scope, (await targetRevisions(store.db, scope, target)).map((row) => row.id))

    const done = await store.write(async (trx) => {
      const batch = await loadBatch(trx, scope, batchId)
      if (batch === undefined) throw new RagdbError('not_found', `묶음을 찾지 못했습니다: ${batchId}`)
      if (batch.status === 'reverted') throw new RagdbError('conflict', `묶음 #${batch.no} 은 이미 되돌렸습니다.`)
      const removal = { ...(await planRemoval(trx, scope, await targetRevisions(trx, scope, target))), indexed }
      const seen = await seenByLater(trx, scope, batchId, removal.revisionIds)
      const now = clock.now()
      const { derivedPaths } = await applyRemoval(trx, scope, removal, now)
      const ws = scope.workspaceId
      // 이 묶음이 '원본에서 사라짐'으로 적은 표시도 물립니다.
      await trx.updateTable('item').set({ vanished_at: null, vanished_batch_id: null, updated_at: now }).where('workspace_id', '=', ws).where('vanished_batch_id', '=', batchId).execute()
      await trx.deleteFrom('job').where('workspace_id', '=', ws).where('batch_id', '=', batchId).execute()
      const row = await trx.selectFrom('batch').select('finished_at').where('workspace_id', '=', ws).where('id', '=', batchId).executeTakeFirst()
      await trx
        .updateTable('batch')
        .set({ status: 'reverted', reverted_at: now, finished_at: row?.finished_at ?? now })
        .where('workspace_id', '=', ws)
        .where('id', '=', batchId)
        .execute()
      await trx.updateTable('activity').set({ undone: 1 }).where('workspace_id', '=', ws).where('batch_id', '=', batchId).where('kind', '=', 'ingest').execute()
      const numbers = numbersOf(removal)
      await trx
        .insertInto('activity')
        .values({
          id: ids.newId('activity'),
          workspace_id: ws,
          project_id: scope.projectId,
          at: now,
          actor_type: 'member',
          actor_member_id: scope.memberId,
          actor_ref: null,
          kind: 'revert',
          text: `묶음 #${batch.no} ${batch.label} 되돌림: 자료 ${numbers.itemsRemoved}건을 물림${numbers.itemsRolledBack > 0 ? ` · ${numbers.itemsRolledBack}건은 앞선 내용으로 되돌림` : ''} · 보관소 복사본 ${numbers.blobsDeleted}개 지움`,
          item_count: numbers.itemsRemoved + numbers.itemsRolledBack,
          undoable: 0,
          undone: 0,
          detail_json: null,
          refs_json: JSON.stringify({ batchId }),
          outbound: 0,
          batch_id: batchId,
          item_id: null,
        })
        .execute()
      return { batch, removal, derivedPaths, seen }
    })
    // 처음 읽은 뒤에 생긴 판이 있었으면(드묾) 그것도 색인에서 뺍니다.
    await removeFromIndex(scope, done.removal.revisionIds)
    await afterRemoval(scope, done.removal, done.derivedPaths)
    return { batch: { ...done.batch, status: 'reverted' }, numbers: numbersOf(done.removal), seenByLaterBatches: done.seen }
  }

  async function sourceCounts(db: Db, scope: Scope, sourceId: SourceId): Promise<{ batches: number; items: number }> {
    const ws = scope.workspaceId
    const batches = await db.selectFrom('batch').select((eb) => eb.fn.countAll().as('n')).where('workspace_id', '=', ws).where('source_id', '=', sourceId).executeTakeFirst()
    const items = await db
      .selectFrom('item')
      .select((eb) => eb.fn.countAll().as('n'))
      .where('workspace_id', '=', ws)
      .where('source_id', '=', sourceId)
      .where('deleted_at', 'is', null)
      .where('current_revision_id', 'is not', null)
      .executeTakeFirst()
    return { batches: Number(batches?.n ?? 0), items: Number(items?.n ?? 0) }
  }

  async function planSourceDetach(scope: Scope, sourceId: SourceId): Promise<SourceDetachPlan | null> {
    const source = await loadSource(store.db, scope, sourceId)
    if (source === undefined) return null
    const removal = await planRemoval(store.db, scope, await targetRevisions(store.db, scope, { kind: 'source', sourceId }))
    return { source, ...(await sourceCounts(store.db, scope, sourceId)), numbers: numbersOf(removal) }
  }

  async function detachSource(scope: Scope, sourceId: SourceId, items: 'keep' | 'remove'): Promise<SourceDetachPlan & { removed: boolean }> {
    const before = await loadSource(store.db, scope, sourceId)
    if (before === undefined) throw new RagdbError('not_found', `수집 경로를 찾지 못했습니다: ${sourceId}`)
    const target: Target = { kind: 'source', sourceId }
    const remove = items === 'remove'
    const indexed = remove ? await removeFromIndex(scope, (await targetRevisions(store.db, scope, target)).map((row) => row.id)) : 0

    const done = await store.write(async (trx) => {
      const source = await loadSource(trx, scope, sourceId)
      if (source === undefined) throw new RagdbError('not_found', `수집 경로를 찾지 못했습니다: ${sourceId}`)
      const ws = scope.workspaceId
      const counts = await sourceCounts(trx, scope, sourceId)
      const removal = { ...(await planRemoval(trx, scope, remove ? await targetRevisions(trx, scope, target) : [])), indexed }
      const now = clock.now()
      const { derivedPaths } = await applyRemoval(trx, scope, removal, now)
      if (remove) {
        // 판이 없던 자료(받다가 멈춘 것)까지 이 경로의 자료는 모두 지움 표시를 합니다.
        await trx.updateTable('item').set({ deleted_at: now, current_revision_id: null, updated_at: now }).where('workspace_id', '=', ws).where('source_id', '=', sourceId).where('deleted_at', 'is', null).execute()
        // 이 경로의 묶음은 모두 물린 것이 됩니다.
        const batchIds = (await trx.selectFrom('batch').select(['id', 'finished_at']).where('workspace_id', '=', ws).where('source_id', '=', sourceId).where('status', '!=', 'reverted').execute())
        for (const batch of batchIds) {
          await trx.updateTable('batch').set({ status: 'reverted', reverted_at: now, finished_at: batch.finished_at ?? now }).where('workspace_id', '=', ws).where('id', '=', batch.id).execute()
          await trx.deleteFrom('job').where('workspace_id', '=', ws).where('batch_id', '=', batch.id).execute()
          await trx.updateTable('activity').set({ undone: 1 }).where('workspace_id', '=', ws).where('batch_id', '=', batch.id).where('kind', '=', 'ingest').execute()
        }
      }
      await trx.updateTable('source').set({ removed_at: now }).where('workspace_id', '=', ws).where('id', '=', sourceId).execute()
      const numbers = numbersOf(removal)
      await trx
        .insertInto('activity')
        .values({
          id: ids.newId('activity'),
          workspace_id: ws,
          project_id: scope.projectId,
          at: now,
          actor_type: 'member',
          actor_member_id: scope.memberId,
          actor_ref: null,
          kind: remove ? 'revert' : 'settings',
          text: remove
            ? `수집 경로 '${source.name}' 뗌: 자료 ${counts.items}건을 함께 뺌 · 보관소 복사본 ${numbers.blobsDeleted}개 지움`
            : counts.batches === 0
              ? `수집 경로 '${source.name}' 뗌(받은 자료 없음)`
              : `수집 경로 '${source.name}' 뗌: 받은 자료 ${counts.items}건은 남김`,
          item_count: remove ? counts.items : 0,
          undoable: 0,
          undone: 0,
          detail_json: null,
          refs_json: JSON.stringify({}),
          outbound: 0,
          batch_id: null,
          item_id: null,
        })
        .execute()
      return { source, counts, removal, derivedPaths }
    })
    if (remove) await removeFromIndex(scope, done.removal.revisionIds)
    await afterRemoval(scope, done.removal, done.derivedPaths)
    return { source: done.source, ...done.counts, numbers: numbersOf(done.removal), removed: remove }
  }

  return { planBatchRevert, revertBatch, planSourceDetach, detachSource }
}
