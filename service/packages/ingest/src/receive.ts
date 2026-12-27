/**
 * 받기 — '대기' 줄을 받아 blob · item · item_revision · project_item 을 적습니다.
 *
 * 두 걸음으로 나눕니다.
 *   1. 준비(트랜잭션 밖)  파일을 읽어 해시·git blob ID·비밀 값 모양을 계산하고, 복사 방식이면 보관소로 복사합니다.
 *   2. 적기(쓰기 트랜잭션 하나)  장부의 지금 상태를 다시 읽어 칸(받음 · 이미 있음 · 받지 않음)을 정하고 줄을 적습니다.
 * 준비한 뒤 적기 전에 끊겨도 장부에는 아무것도 남지 않고, 보관소에 먼저 들어간 파일은 다음에 '이미 있음(created: false)'으로 이어집니다.
 * 적을 때마다 그 줄이 아직 '대기'인지 다시 보므로 같은 줄을 두 번 불러도 한 번만 적힙니다.
 *
 * 자료의 정체성: (작업 공간, 수집 경로, 경로 열쇠). 같은 열쇠의 자료가 있으면
 *   지금 판의 내용과 같음 → '이미 있음'
 *   다름                  → 같은 자료 ID 에 새 판 한 줄, '받음'
 * 없으면 새 자료, '받음'. blob 이 이미 있었는지는 칸과 따로 적습니다(blob_reused).
 *
 * 위치만 기억한 원본이 바뀌거나 사라지면: 옛 내용을 읽어 낸 글의 줄(derivation, 종류 text)에
 * '원본 없음' 덧말(core 의 DERIVATION_ORIGIN_LOST)을 적어, 그 글을 원본에서 다시 만들 수 없음을 드러냅니다.
 * 글은 남아 있으므로 줄의 상태는 done 그대로입니다. 같은 내용이 다시 들어오면 덧말을 지웁니다.
 * 보관소에 복사본이 있거나, 그 내용을 지금 판으로 가진 다른 자료가 있거나, 커밋으로 되살릴 수 있는 판이면 적지 않습니다.
 *
 * 프로젝트 이음: 받은 자료는 늘 기본 프로젝트에 잇고, scope 가 다른 프로젝트를 가리키면 **이번에 새로 들어온 자료만** 그 프로젝트에도 잇습니다.
 * 전부터 있던 자료와, 그 프로젝트에 통째로 잇지 않은 저장소에 생긴 새 파일은 잇지 않습니다 — 저장소 하나를 다시 받다가
 * 같은 수집 경로의 다른 저장소까지 그 프로젝트(와 그 프로젝트를 읽는 Claude)에 들어가지 않게 합니다. 그런 것은 사용자가 프로젝트에서 더합니다.
 * 그 사이 지워진 프로젝트는 건너뜁니다(받기는 실패하지 않습니다). 틀이 시작한 받기를 되돌렸으면 고른 프로젝트에는 잇지 않습니다(starter-mark.ts).
 */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { BatchId, ItemId, ItemKind, ProductProjectId, RepoId, RevisionId, StorageMode } from '@ragdb/contract'
import { DERIVATION_ORIGIN_LOST, extensionOf, failed, fileNameOf, ok, RECEIVE_CHUNK, type BlobStore, type Clock, type Failed, type PortResult, type ReceiveResult, type Scope, type SecretFinding } from '@ragdb/core'
import type { IdFactory } from '@ragdb/contract'
import type { BatchEntryTable, BatchTable, Bool, Database, GitRepoTable, ItemRevisionTable, ItemTable, SourceTable, Store } from '@ragdb/store'
import type { Transaction } from 'kysely'
import { ChangedWhileReading, digestFile, gitAlgoOf, NotARegularFile, secretFindingsOf, type FileFacts } from './digest.ts'
import { readHeadTree, type GitRunner } from './git.ts'
import { detectItemKind } from './item-kind.ts'
import { absRootOf, countEntries, loadBatch, loadSource, parseBatchOptions, activityLine, type BatchOptions } from './ledger.ts'
import { createLinkGuard, resolveInside, safeRelParts, type LinkGuard } from './safe-path.ts'
import { reasonOfFsError } from './scan.ts'
import { undoneProjectOf } from './starter-mark.ts'

export interface ReceiveContext {
  store: Store
  blobStore: BlobStore
  clock: Clock
  ids: IdFactory
  git: GitRunner
}

/** 한 번에 받는 줄 수의 상한(쓰기 트랜잭션 하나의 크기) */
export const RECEIVE_LIMIT_MAX = 2000

interface KnownItem {
  itemId: ItemId
  revisionId: RevisionId | null
  sha256: string | null
  sizeBytes: number | null
  mtimeMs: number | null
  recoverable: Bool | null
  blobStorage: StorageMode | null
}

type Prepared =
  | { kind: 'skip'; entry: BatchEntryTable; outcome: 'not_received' | 'excluded'; reason: string; detail: string | null }
  | { kind: 'same'; entry: BatchEntryTable; known: KnownItem; sizeBytes: number; mtimeMs: number }
  | {
      kind: 'content'
      entry: BatchEntryTable
      absPath: string
      facts: Pick<FileFacts, 'sha256' | 'sizeBytes' | 'mtimeMs'>
      /** 이 줄을 어떻게 두려 했나(이미 복사본이 있으면 적을 때 copied 가 됩니다) */
      desired: StorageMode
      findings: SecretFinding[]
      itemKind: ItemKind
      gitCommit: string | null
      gitPath: string | null
    }

interface LinkTargets {
  base: ProductProjectId | null
  /** 기본 프로젝트가 아닌, 고른 프로젝트 */
  other: ProductProjectId | null
  /** 활동 기록에 적을 프로젝트 */
  chosen: ProductProjectId | null
  /** 저장소마다 새 파일을 고른 프로젝트에 이을지(한 트랜잭션 동안 기억) */
  repos: Map<RepoId, boolean>
}

/** 보관소 쪽 실패 — 그 파일의 탓이 아니므로 받기 전체를 멈추고 결과로 돌려줍니다 */
class StoreSideFailure extends Error {
  readonly result: Failed | { status: 'blocked'; reason: string; needs: string }
  constructor(result: StoreSideFailure['result']) {
    super('보관소 쪽 실패')
    this.result = result
  }
}

const KEY_CHUNK = 400
/** 받기에서 함께 준비하는 파일 수(해시 계산, 보관소로 복사) */
const PREPARE_CONCURRENCY = 8
const TREE_CACHE_MAX = 4

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size))
  return out
}

export function createReceiver(ctx: ReceiveContext) {
  const { store, blobStore, clock, ids, git } = ctx
  // 저장소별 HEAD 의 blob ID 표. 저장소가 많아도 최근 것 몇 개만 둡니다.
  // 열쇠에 훑을 때 적은 커밋과 그 시각을 넣습니다: 그 사이 커밋이 생긴 뒤 다시 훑으면 옛 표를 쓰지 않습니다.
  // 약속을 넣어 둡니다: 여러 파일을 함께 준비할 때 같은 저장소의 목록을 한 번만 읽습니다.
  const treeCache = new Map<string, ReturnType<typeof readHeadTree>>()

  async function headTreeOf(repo: GitRepoTable, rootAbs: string): Promise<Awaited<ReturnType<typeof readHeadTree>>> {
    const cacheKey = `${repo.id}:${repo.head_commit ?? ''}:${repo.updated_at}`
    const cached = treeCache.get(cacheKey)
    if (cached !== undefined) return cached
    const repoAbs = repo.rel_root === '' ? rootAbs : join(rootAbs, ...repo.rel_root.split('/'))
    const tree = readHeadTree(git, repoAbs)
    if (treeCache.size >= TREE_CACHE_MAX) treeCache.delete(treeCache.keys().next().value as string)
    treeCache.set(cacheKey, tree)
    // 실패한 읽기는 기억하지 않습니다.
    tree.catch(() => treeCache.delete(cacheKey))
    return tree
  }

  async function knownItems(scope: Scope, source: SourceTable, keys: string[]): Promise<Map<string, KnownItem>> {
    const map = new Map<string, KnownItem>()
    for (const part of chunked(keys, KEY_CHUNK)) {
      const rows = await store.db
        .selectFrom('item as i')
        .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .leftJoin('blob as b', (on) => on.onRef('b.sha256', '=', 'r.sha256').onRef('b.workspace_id', '=', 'i.workspace_id'))
        .select(['i.id as itemId', 'i.item_key as itemKey', 'r.id as revisionId', 'r.sha256 as sha256', 'r.size_bytes as sizeBytes', 'r.mtime_ms as mtimeMs', 'r.recoverable as recoverable', 'b.storage as blobStorage'])
        .where('i.workspace_id', '=', scope.workspaceId)
        .where('i.source_id', '=', source.id)
        .where('i.key_kind', '=', 'path')
        .where('i.item_key', 'in', part)
        .execute()
      for (const row of rows) map.set(row.itemKey, row)
    }
    return map
  }

  /** 줄 하나를 준비합니다: 파일을 읽고(필요하면) 복사합니다. 장부에는 쓰지 않습니다 */
  async function prepare(scope: Scope, entry: BatchEntryTable, source: SourceTable, rootAbs: string, batch: BatchTable, options: BatchOptions, known: KnownItem | undefined, repo: GitRepoTable | null, links: LinkGuard): Promise<Prepared> {
    const skip = (reason: string, detail: string | null = null, outcome: 'not_received' | 'excluded' = 'not_received'): Prepared => ({ kind: 'skip', entry, outcome, reason, detail })
    // 장부의 줄에 적힌 경로를 그대로 믿지 않습니다: 뿌리 아래인지, 부모 폴더에 링크가 없는지 다시 봅니다(safe-path.ts).
    const absPath = resolveInside(rootAbs, entry.rel_path)
    const relParts = safeRelParts(entry.rel_path)
    if (absPath === null || relParts === null) return skip('unreadable', '수집 경로 밖을 가리킬 수 있는 경로입니다')
    if ((await links.firstLinkDepth(rootAbs, relParts, relParts.length - 1)) !== null) return skip('link', '부모 폴더가 링크입니다')

    let info
    try {
      info = await lstat(absPath)
    } catch (error) {
      return skip(reasonOfFsError(error), (error as NodeJS.ErrnoException).code ?? null)
    }
    if (info.isSymbolicLink()) return skip('link')
    if (!info.isFile()) return skip('unreadable', '보통 파일이 아닙니다')
    if (info.size === 0) return skip('empty-file', '훑은 뒤에 비워진 파일', 'excluded')
    const sizeBytes = info.size
    const mtimeMs = Math.trunc(info.mtimeMs)

    // 저장소 안의 파일은 부른 쪽이 복사를 직접 고르지 않았으면 위치만 기억합니다.
    // 걸어서 받은 저장소(git 목록 없음 — git_tracked 가 비어 있음)는 커밋으로 되살릴 길이 없으므로 묶음의 보관 방식을 그대로 씁니다.
    const gitListed = repo !== null && entry.git_tracked !== null
    const wanted: StorageMode = gitListed && !options.storageExplicit ? 'referenced' : batch.storage
    const desiredFor = (size: number): StorageMode => (wanted === 'copied' && size <= options.copyLimitBytes ? 'copied' : 'referenced')

    // 다시 넣을 때 크기와 고친 시각이 지금 판과 같으면 해시 계산을 건너뜁니다(--rehash 로 끔).
    if (
      known !== undefined &&
      known.revisionId !== null &&
      !options.rehash &&
      known.sizeBytes === sizeBytes &&
      known.mtimeMs === mtimeMs &&
      (desiredFor(sizeBytes) === 'referenced' || known.blobStorage === 'copied') &&
      (known.recoverable === 1 || !gitListed)
    ) {
      return { kind: 'same', entry, known, sizeBytes, mtimeMs }
    }

    // 읽는 중 바뀐 파일은 한 번 다시 시도하고 그래도 다르면 받지 않습니다.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let facts: FileFacts
      try {
        facts = await digestFile(absPath, { gitAlgo: entry.git_tracked === 1 ? gitAlgoOf(entry.git_blob_id) : null })
      } catch (error) {
        if (error instanceof ChangedWhileReading) continue
        if (error instanceof NotARegularFile) return skip('unreadable', '보통 파일이 아닙니다')
        return skip(reasonOfFsError(error), (error as NodeJS.ErrnoException).code ?? null)
      }
      if (facts.sizeBytes === 0) return skip('empty-file', '훑은 뒤에 비워진 파일', 'excluded')

      const desired = desiredFor(facts.sizeBytes)
      if (desired === 'copied') {
        const put = await blobStore.putFile(scope, absPath, { expectedSha256: facts.sha256 })
        if (put.status === 'blocked') throw new StoreSideFailure(put)
        if (put.status === 'failed') {
          if (put.error.kind === 'conflict') continue
          if (put.error.detail?.side !== 'source') throw new StoreSideFailure(put)
          return skip(put.error.kind === 'not_found' ? 'vanished' : 'unreadable', String(put.error.detail?.code ?? put.error.kind))
        }
      }

      let gitCommit: string | null = null
      let gitPath: string | null = null
      if (repo !== null && entry.git_tracked === 1 && facts.gitBlobId !== null) {
        const tree = await headTreeOf(repo, rootAbs)
        const inRepo = repo.rel_root === '' ? entry.rel_path : entry.rel_path.slice(repo.rel_root.length + 1)
        // 커밋에 든 내용과 같을 때만(깨끗할 때만) 커밋으로 되살릴 수 있다고 적습니다.
        if (tree !== null && tree.blobs.get(inRepo) === facts.gitBlobId) {
          gitCommit = tree.head
          gitPath = inRepo
        }
      }

      const findings = secretFindingsOf(facts.head)
      const itemKind = await detectItemKind({ pathKey: entry.path_key, extension: extensionOf(entry.rel_path), inRepo: repo !== null || source.kind === 'code', head: facts.head })
      return { kind: 'content', entry, absPath, facts: { sha256: facts.sha256, sizeBytes: facts.sizeBytes, mtimeMs: facts.mtimeMs }, desired, findings, itemKind, gitCommit, gitPath }
    }
    return skip('changed-while-reading')
  }

  /** 받은 자료를 이을 프로젝트. chosen 은 고른 프로젝트이고, 고르지 않았거나 지워졌으면 기본 프로젝트입니다 */
  async function linkTargets(trx: Transaction<Database>, scope: Scope, batchId: BatchId): Promise<LinkTargets> {
    const rows = await trx
      .selectFrom('project')
      .select(['id', 'is_default'])
      .where('workspace_id', '=', scope.workspaceId)
      .where((eb) => eb.or([eb('is_default', '=', 1), ...(scope.projectId === null ? [] : [eb('id', '=', scope.projectId)])]))
      .orderBy('is_default', 'desc')
      .execute()
    const base = rows.find((row) => row.is_default === 1)?.id ?? null
    const chosen = rows.find((row) => row.is_default !== 1)?.id ?? null
    const other = chosen !== null && (await undoneProjectOf(trx, scope, batchId)) === chosen ? null : chosen
    return { base, other, chosen: other ?? base, repos: new Map() }
  }

  /** entered: 이번에 새로 들어온 자료인가(새 자료이거나, 물린 것을 되살림). 고른 프로젝트에는 그런 것만 잇습니다 */
  async function ensureProjectLinks(trx: Transaction<Database>, scope: Scope, to: LinkTargets, item: { id: ItemId; repoId: RepoId | null; entered: boolean }, batchId: BatchId, now: number): Promise<void> {
    if (to.base !== null) await ensureProjectLink(trx, scope, to.base, item.id, batchId, now)
    if (to.other === null || !item.entered) return
    if (item.repoId !== null) {
      const takes = to.repos.get(item.repoId) ?? (await takesNewFiles(trx, scope, to.other, item.repoId, batchId))
      to.repos.set(item.repoId, takes)
      if (!takes) return
    }
    await ensureProjectLink(trx, scope, to.other, item.id, batchId, now)
  }

  /**
   * 이 저장소에 새로 생긴 파일을 그 프로젝트에 이을까: 이번 묶음에서 처음 받는 저장소이거나, 그 프로젝트에 통째로 이은 저장소일 때만.
   * 통째로 이었는지는 프로젝트의 '새 파일'(apps/server 의 classify/contents.ts)과 같은 뜻으로 봅니다: 처음 이은 때보다 앞서 받았는데 이음 줄이 없는 자료가 있으면 골라서 이은 것입니다.
   */
  async function takesNewFiles(trx: Transaction<Database>, scope: Scope, projectId: ProductProjectId, repoId: RepoId, batchId: BatchId): Promise<boolean> {
    const before = () => trx.selectFrom('item as i').where('i.workspace_id', '=', scope.workspaceId).where('i.repo_id', '=', repoId).where('i.deleted_at', 'is', null).where('i.first_batch_id', '!=', batchId)
    if ((await before().select('i.id').limit(1).executeTakeFirst()) === undefined) return true
    const first = await before()
      .innerJoin('project_item as p', 'p.item_id', 'i.id')
      .where('p.project_id', '=', projectId)
      .where('p.status', '=', 'included')
      .where('p.link_kind', '!=', 'scattered')
      .select((eb) => eb.fn.min('p.linked_at').as('at'))
      .executeTakeFirst()
    if (first === undefined || first.at === null) return false
    const left = await before()
      .where('i.vanished_at', 'is', null)
      .where('i.received_at', '<=', Number(first.at))
      .where((eb) => eb.not(eb.exists(eb.selectFrom('project_item as p').select('p.item_id').where('p.project_id', '=', projectId).whereRef('p.item_id', '=', 'i.id'))))
      .select('i.id')
      .limit(1)
      .executeTakeFirst()
    return left === undefined
  }

  async function ensureProjectLink(trx: Transaction<Database>, scope: Scope, projectId: ProductProjectId, itemId: ItemId, batchId: BatchId, now: number): Promise<void> {
    const have = await trx.selectFrom('project_item').select('status').where('workspace_id', '=', scope.workspaceId).where('project_id', '=', projectId).where('item_id', '=', itemId).executeTakeFirst()
    if (have !== undefined) return
    await trx
      .insertInto('project_item')
      .values({ workspace_id: scope.workspaceId, project_id: projectId, item_id: itemId, status: 'included', link_kind: 'batch', link_ref_id: batchId, linked_by_member_id: scope.memberId, linked_at: now, excluded_rule_id: null, excluded_at: null })
      .execute()
  }

  /** 이 내용의 원본을 더는 얻을 수 없게 됐으면 읽어 낸 글의 줄에 '원본 없음'을 적습니다 */
  async function markOriginLost(trx: Transaction<Database>, scope: Scope, sha256: string): Promise<void> {
    const ws = scope.workspaceId
    const blob = await trx.selectFrom('blob').select('storage').where('workspace_id', '=', ws).where('sha256', '=', sha256).executeTakeFirst()
    if (blob?.storage === 'copied') return
    // 그 내용을 지금 판으로 가진(사라지지 않은) 자료가 남아 있거나, 커밋으로 되살릴 수 있는 판이 있으면 원본을 얻을 길이 있습니다.
    const revisions = await trx.selectFrom('item_revision').select(['id', 'recoverable']).where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
    if (revisions.some((row) => row.recoverable === 1)) return
    for (const part of chunked(revisions.map((row) => row.id), KEY_CHUNK)) {
      const alive = await trx.selectFrom('item').select('id').where('workspace_id', '=', ws).where('current_revision_id', 'in', part).where('vanished_at', 'is', null).where('deleted_at', 'is', null).limit(1).executeTakeFirst()
      if (alive !== undefined) return
    }
    await trx
      .updateTable('derivation')
      .set({ failure_detail: DERIVATION_ORIGIN_LOST })
      .where('workspace_id', '=', ws)
      .where('kind', '=', 'text')
      .where('input_key', '=', sha256)
      .where('status', '=', 'done')
      .execute()
  }

  /** 같은 내용이 다시 들어왔습니다: '원본 없음' 덧말을 지웁니다 */
  async function clearOriginLost(trx: Transaction<Database>, scope: Scope, sha256: string): Promise<void> {
    await trx
      .updateTable('derivation')
      .set({ failure_detail: null })
      .where('workspace_id', '=', scope.workspaceId)
      .where('kind', '=', 'text')
      .where('input_key', '=', sha256)
      .where('status', '=', 'done')
      .where('failure_detail', '=', DERIVATION_ORIGIN_LOST)
      .execute()
  }

  async function decideEntry(trx: Transaction<Database>, entry: BatchEntryTable, now: number, set: Partial<BatchEntryTable>): Promise<void> {
    await trx.updateTable('batch_entry').set({ ...set, decided_at: now }).where('id', '=', entry.id).where('workspace_id', '=', entry.workspace_id).execute()
  }

  /** 준비한 줄 하나를 적습니다. 적었으면 true(이미 판정됐거나 상태가 달라져 미뤘으면 false) */
  async function commitOne(trx: Transaction<Database>, scope: Scope, projects: LinkTargets, batch: BatchTable, prepared: Prepared, now: number): Promise<boolean> {
    const { entry } = prepared
    const fresh = await trx.selectFrom('batch_entry').select('outcome').where('id', '=', entry.id).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
    if (fresh?.outcome !== 'pending') return false

    if (prepared.kind === 'skip') {
      await decideEntry(trx, entry, now, { outcome: prepared.outcome, reason: prepared.reason, detail: prepared.detail })
      return true
    }

    const item: ItemTable | undefined = await trx
      .selectFrom('item')
      .selectAll()
      .where('workspace_id', '=', scope.workspaceId)
      .where('source_id', '=', entry.source_id)
      .where('key_kind', '=', 'path')
      .where('item_key', '=', entry.path_key)
      .executeTakeFirst()
    const current: ItemRevisionTable | undefined =
      item === undefined || item.current_revision_id === null ? undefined : await trx.selectFrom('item_revision').selectAll().where('id', '=', item.current_revision_id).executeTakeFirst()

    /** 다시 본 자료에 공통으로 하는 일: 사라짐 표시를 풀고, 나중에 알게 된 저장소를 적고, 프로젝트 연결을 채웁니다 */
    const touchItem = async (found: ItemTable, extra: Partial<ItemTable> = {}): Promise<void> => {
      const patch: Partial<ItemTable> = { ...extra }
      if (found.vanished_at !== null) {
        patch.vanished_at = null
        patch.vanished_batch_id = null
      }
      // 되돌리기·수집 경로 떼기로 물린 자료(지움 표시)를 다시 받으면 같은 자료로 되살립니다(이 묶음이 새로 들여온 것으로 적습니다).
      if (found.deleted_at !== null) {
        patch.deleted_at = null
        patch.first_batch_id = batch.id
        patch.received_at = now
      }
      if (entry.repo_id !== null && found.repo_id !== entry.repo_id) patch.repo_id = entry.repo_id
      if (found.display_path !== entry.rel_path) {
        patch.display_path = entry.rel_path
        patch.file_name = fileNameOf(entry.rel_path)
      }
      if (Object.keys(patch).length > 0) await trx.updateTable('item').set({ ...patch, updated_at: now }).where('id', '=', found.id).execute()
      await ensureProjectLinks(trx, scope, projects, { id: found.id, repoId: entry.repo_id ?? found.repo_id, entered: found.deleted_at !== null }, batch.id, now)
    }

    if (prepared.kind === 'same') {
      // 준비한 뒤에 그 자료의 지금 판이 달라졌으면 이번에는 미루고 다음 부름에 다시 읽습니다.
      if (item === undefined || current === undefined || current.id !== prepared.known.revisionId) return false
      await trx.updateTable('item_revision').set({ seen_at: now }).where('id', '=', current.id).execute()
      if (item.vanished_at !== null) await clearOriginLost(trx, scope, current.sha256)
      await touchItem(item)
      await decideEntry(trx, entry, now, { outcome: 'already_had', sha256: current.sha256, blob_reused: 1, storage: current.storage, item_id: item.id, revision_id: current.id, size_bytes: prepared.sizeBytes, mtime_ms: prepared.mtimeMs })
      return true
    }

    const { facts, desired } = prepared
    const blob = await trx.selectFrom('blob').selectAll().where('workspace_id', '=', scope.workspaceId).where('sha256', '=', facts.sha256).executeTakeFirst()
    let storage: StorageMode
    let blobReused: Bool
    if (blob === undefined) {
      await trx.insertInto('blob').values({ workspace_id: scope.workspaceId, sha256: facts.sha256, size_bytes: facts.sizeBytes, storage: desired, created_at: now }).execute()
      storage = desired
      blobReused = 0
    } else {
      blobReused = 1
      // 전에 있던 내용이 다시 들어왔습니다. 그 글에 '원본 없음'이 적혀 있었다면 지웁니다.
      await clearOriginLost(trx, scope, facts.sha256)
      if (blob.storage === 'referenced' && desired === 'copied') {
        // 위치만 기억하던 내용이 복사로 들어왔습니다: copied 로 올리고, 같은 내용을 가리키던 판을 '되살릴 수 있음'으로 고칩니다.
        await trx.updateTable('blob').set({ storage: 'copied' }).where('workspace_id', '=', scope.workspaceId).where('sha256', '=', facts.sha256).execute()
        await trx.updateTable('item_revision').set({ recoverable: 1 }).where('workspace_id', '=', scope.workspaceId).where('sha256', '=', facts.sha256).execute()
        storage = 'copied'
      } else {
        storage = blob.storage
      }
    }
    const recoverable: Bool = storage === 'copied' || prepared.gitCommit !== null ? 1 : 0
    const suspect: Bool = prepared.findings.length > 0 ? 1 : 0
    const absDisplay = prepared.absPath.replace(/\\/g, '/')

    if (item !== undefined && current !== undefined && current.sha256 === facts.sha256) {
      // 내용이 지금 판과 같습니다: '이미 있음'. 판의 사실(고친 시각, 보관 방식, git)만 새로 봅니다.
      const patch: Partial<ItemRevisionTable> = { seen_at: now, mtime_ms: facts.mtimeMs, git_tracked: entry.git_tracked, git_blob_id: entry.git_blob_id }
      if (storage === 'copied' && current.storage !== 'copied') patch.storage = 'copied'
      if (prepared.gitCommit !== null) {
        patch.git_commit = prepared.gitCommit
        patch.git_path = prepared.gitPath
      }
      if (recoverable === 1 && current.recoverable !== 1) patch.recoverable = 1
      await trx.updateTable('item_revision').set(patch).where('id', '=', current.id).execute()
      await touchItem(item)
      await decideEntry(trx, entry, now, { outcome: 'already_had', sha256: facts.sha256, blob_reused: 1, storage, item_id: item.id, revision_id: current.id, size_bytes: facts.sizeBytes, mtime_ms: facts.mtimeMs })
      return true
    }

    const revisionId = ids.newId('revision')
    let itemId: ItemId
    let seq = 1
    if (item === undefined) {
      itemId = ids.newId('item')
      await trx
        .insertInto('item')
        .values({
          id: itemId,
          workspace_id: scope.workspaceId,
          source_id: entry.source_id,
          key_kind: 'path',
          item_key: entry.path_key,
          display_path: entry.rel_path,
          file_name: fileNameOf(entry.rel_path),
          extension: extensionOf(entry.rel_path),
          kind: prepared.itemKind,
          repo_id: entry.repo_id,
          current_revision_id: null,
          owner_member_id: scope.memberId,
          visibility: 'private',
          secret_suspect: suspect,
          sensitivity_decision: suspect === 1 ? 'pending' : null,
          quarantine_reason: suspect === 1 ? 'secret' : null,
          quarantined_at: suspect === 1 ? now : null,
          first_batch_id: batch.id,
          received_at: now,
          vanished_at: null,
          vanished_batch_id: null,
          deleted_at: null,
          updated_at: now,
        })
        .execute()
    } else {
      itemId = item.id
      const top = await trx.selectFrom('item_revision').select((eb) => eb.fn.max('seq').as('seq')).where('item_id', '=', item.id).executeTakeFirst()
      seq = Number(top?.seq ?? 0) + 1
    }

    await trx
      .insertInto('item_revision')
      .values({
        id: revisionId,
        workspace_id: scope.workspaceId,
        item_id: itemId,
        seq,
        sha256: facts.sha256,
        size_bytes: facts.sizeBytes,
        mtime_ms: facts.mtimeMs,
        storage,
        batch_id: batch.id,
        seen_at: now,
        git_tracked: entry.git_tracked,
        git_blob_id: entry.git_blob_id,
        git_commit: prepared.gitCommit,
        git_path: prepared.gitPath,
        origin_abs_path: storage === 'referenced' ? absDisplay : null,
        recoverable,
        secret_findings_json: prepared.findings.length > 0 ? JSON.stringify(prepared.findings) : null,
      })
      .execute()

    if (item === undefined) {
      await trx.updateTable('item').set({ current_revision_id: revisionId }).where('id', '=', itemId).execute()
      await ensureProjectLinks(trx, scope, projects, { id: itemId, repoId: entry.repo_id, entered: true }, batch.id, now)
    } else {
      // 내용이 바뀐 자료: 같은 자료 ID 에 새 판. '비밀 의심'은 새 내용으로 다시 판정합니다.
      const patch: Partial<ItemTable> = { current_revision_id: revisionId, secret_suspect: suspect }
      if (suspect === 1 && item.quarantine_reason === null && item.sensitivity_decision === null) {
        patch.quarantine_reason = 'secret'
        patch.quarantined_at = now
        patch.sensitivity_decision = 'pending'
      }
      if (suspect === 0 && item.quarantine_reason === 'secret') {
        patch.quarantine_reason = null
        patch.quarantined_at = null
        if (item.sensitivity_decision === 'pending') patch.sensitivity_decision = null
      }
      await touchItem(item, patch)
      // 옛 판의 내용: 위치만 기억했고 다른 데서 얻을 길이 없으면, 그 내용을 읽어 낸 글에 '원본 없음'을 적습니다.
      if (current !== undefined && current.storage === 'referenced') await markOriginLost(trx, scope, current.sha256)
    }

    await decideEntry(trx, entry, now, {
      outcome: 'received',
      sha256: facts.sha256,
      blob_reused: blobReused,
      storage,
      item_id: itemId,
      revision_id: revisionId,
      prev_revision_id: current?.id ?? null,
      size_bytes: facts.sizeBytes,
      mtime_ms: facts.mtimeMs,
    })
    return true
  }

  /**
   * 묶음을 마무리합니다(받을 줄이 0 이 됐을 때 한 번).
   *   - 이번 훑기(범위 안)에 나오지 않았고 디스크에도 없는 자료를 '원본에서 사라짐'으로 적습니다(자료는 지우지 않습니다).
   *   - 묶음의 상태를 '읽어 내는 중'으로 넘기고, 수집 경로의 마지막 받은 시각을 적고, 활동 기록 한 줄을 남깁니다.
   */
  async function finalize(scope: Scope, batchId: BatchId): Promise<void> {
    const batch = await loadBatch(store.db, scope, batchId)
    if (batch === undefined || (batch.status !== 'receiving' && batch.status !== 'scanning')) return
    const source = await loadSource(store.db, scope, batch.source_id)
    if (source === undefined) return

    const vanished: ItemId[] = []
    if (source.root_path !== null) {
      const rootAbs = absRootOf(source.root_path)
      const candidates = await store.db
        .selectFrom('item as i')
        .select(['i.id', 'i.item_key', 'i.display_path'])
        .where('i.workspace_id', '=', scope.workspaceId)
        .where('i.source_id', '=', source.id)
        .where('i.key_kind', '=', 'path')
        .where('i.vanished_at', 'is', null)
        .where('i.deleted_at', 'is', null)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('batch_entry as e').select('e.id').where('e.batch_id', '=', batchId).whereRef('e.item_id', '=', 'i.id'))))
        .execute()
      const scopeKey = batch.scope_key
      for (const candidate of candidates) {
        if (scopeKey !== null && scopeKey !== '' && candidate.item_key !== scopeKey && !candidate.item_key.startsWith(`${scopeKey}/`)) continue
        // 뿌리 밖을 가리키는 경로는 살피지 않습니다(있는지 모르는 것으로 둡니다).
        const candidateAbs = resolveInside(rootAbs, candidate.display_path)
        if (candidateAbs === null) continue
        try {
          await lstat(candidateAbs)
        } catch (error) {
          // 디스크에 없는 것만 사라짐입니다. 권한 문제처럼 '있는지 모르는' 경우는 건드리지 않습니다.
          if (reasonOfFsError(error) === 'vanished') vanished.push(candidate.id)
        }
      }
    }

    await store.write(async (trx) => {
      const fresh = await trx.selectFrom('batch').select(['status', 'no', 'label']).where('id', '=', batchId).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
      if (fresh === undefined || (fresh.status !== 'receiving' && fresh.status !== 'scanning')) return
      const now = clock.now()
      for (const part of chunked(vanished, KEY_CHUNK)) {
        await trx.updateTable('item').set({ vanished_at: now, vanished_batch_id: batchId, updated_at: now }).where('workspace_id', '=', scope.workspaceId).where('id', 'in', part).where('vanished_at', 'is', null).execute()
        // 사라진 자료의 내용: 위치만 기억했고 다른 데서 얻을 길이 없으면 읽어 낸 글에 '원본 없음'을 적습니다.
        const gone = await trx
          .selectFrom('item as i')
          .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
          .select(['r.sha256 as sha256', 'r.storage as storage'])
          .where('i.workspace_id', '=', scope.workspaceId)
          .where('i.id', 'in', part)
          .execute()
        for (const sha256 of new Set(gone.filter((row) => row.storage === 'referenced').map((row) => row.sha256))) await markOriginLost(trx, scope, sha256)
      }
      await trx.updateTable('batch').set({ status: 'reading' }).where('id', '=', batchId).where('workspace_id', '=', scope.workspaceId).execute()
      await trx.updateTable('source').set({ last_received_at: now, status: 'ok' }).where('id', '=', batch.source_id).where('workspace_id', '=', scope.workspaceId).execute()
      const counts = await countEntries(trx, scope, batchId)
      await trx
        .insertInto('activity')
        .values({
          id: ids.newId('activity'),
          workspace_id: scope.workspaceId,
          project_id: (await linkTargets(trx, scope, batchId)).chosen,
          at: now,
          actor_type: batch.actor_type === 'member' ? 'member' : batch.actor_type === 'my-claude' ? 'my-llm' : 'auto',
          actor_member_id: batch.actor_member_id,
          actor_ref: null,
          kind: 'ingest',
          text: `묶음 #${fresh.no} ${fresh.label}: ${activityLine(counts)}`,
          item_count: counts.received,
          undoable: 0,
          undone: 0,
          detail_json: null,
          refs_json: JSON.stringify({ batchId }),
          outbound: 0,
          batch_id: batchId,
          item_id: null,
        })
        .execute()
    })
  }

  async function pendingCount(scope: Scope, batchId: BatchId): Promise<number> {
    const row = await store.db
      .selectFrom('batch_entry')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('workspace_id', '=', scope.workspaceId)
      .where('batch_id', '=', batchId)
      .where('outcome', '=', 'pending')
      .executeTakeFirstOrThrow()
    return Number(row.n)
  }

  async function receive(scope: Scope, batchId: BatchId, options: { limit?: number } = {}): Promise<PortResult<ReceiveResult>> {
    const batch = await loadBatch(store.db, scope, batchId)
    if (batch === undefined) return failed('not_found', `없는 묶음입니다: ${batchId}`)
    const source = await loadSource(store.db, scope, batch.source_id)
    if (source === undefined || source.root_path === null) return failed('not_found', `묶음의 수집 경로를 찾을 수 없습니다: ${batch.source_id}`)
    const rootAbs = absRootOf(source.root_path)
    const batchOptions = parseBatchOptions(batch.options_json)
    const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? RECEIVE_CHUNK)), RECEIVE_LIMIT_MAX)

    const entries = await store.db
      .selectFrom('batch_entry')
      .selectAll()
      .where('workspace_id', '=', scope.workspaceId)
      .where('batch_id', '=', batchId)
      .where('outcome', '=', 'pending')
      .orderBy('seq')
      .limit(limit)
      .execute()

    let processed = 0
    if (entries.length > 0) {
      const known = await knownItems(scope, source, entries.map((entry) => entry.path_key))
      const repoRows = await store.db.selectFrom('git_repo').selectAll().where('workspace_id', '=', scope.workspaceId).where('source_id', '=', source.id).execute()
      const repos = new Map(repoRows.map((row) => [row.id, row]))

      // 준비(해시 계산과 보관소로 복사)는 PREPARE_CONCURRENCY 개까지 함께 합니다. 복사본을 디스크에 내려쓰는 시간이
      // 파일마다 몇 밀리초씩 들어, 하나씩 하면 작은 파일이 많을 때 받기가 가장 느린 걸음이 됩니다.
      // 크기가 같은 파일은 한 줄로 세워 차례로 합니다(내용이 같은 파일 둘을 동시에 보관소에 넣지 않기 위해서입니다).
      const links = createLinkGuard()
      const outcomes: Array<Prepared | StoreSideFailure> = Array.from({ length: entries.length })
      const lanes = new Map<number | null, Promise<void>>()
      const waiting: Array<() => void> = []
      let active = 0
      const acquire = async (): Promise<void> => {
        if (active < PREPARE_CONCURRENCY) {
          active += 1
          return
        }
        // 자리가 나면 release 가 자리를 그대로 넘겨줍니다(active 는 그대로).
        await new Promise<void>((resolve) => waiting.push(resolve))
      }
      const release = (): void => {
        const next = waiting.shift()
        if (next === undefined) active -= 1
        else next()
      }
      const tasks = entries.map((entry, index) => {
        const task = (lanes.get(entry.size_bytes) ?? Promise.resolve()).then(async () => {
          await acquire()
          try {
            outcomes[index] = await prepare(scope, entry, source, rootAbs, batch, batchOptions, known.get(entry.path_key), entry.repo_id === null ? null : (repos.get(entry.repo_id) ?? null), links)
          } catch (error) {
            if (!(error instanceof StoreSideFailure)) throw error
            outcomes[index] = error
          } finally {
            release()
          }
        })
        // 앞 줄이 예외로 끝나도 같은 줄의 뒤 파일은 이어서 합니다(예외는 아래 Promise.all 이 올립니다).
        lanes.set(entry.size_bytes, task.catch(() => undefined))
        return task
      })
      await Promise.all(tasks)

      const prepared: Prepared[] = []
      let stopped: StoreSideFailure | null = null
      for (const outcome of outcomes) {
        if (outcome instanceof StoreSideFailure) {
          stopped = outcome
          break
        }
        prepared.push(outcome)
      }

      // 준비가 끝난 줄까지는 적습니다(보관소가 도중에 막혀도 앞의 줄은 잃지 않습니다).
      if (prepared.length > 0) {
        processed = await store.write(async (trx) => {
          const now = clock.now()
          const projects = await linkTargets(trx, scope, batchId)
          let done = 0
          for (const one of prepared) if (await commitOne(trx, scope, projects, batch, one, now)) done += 1
          return done
        })
      }
      if (stopped !== null) return stopped.result
    }

    const remaining = await pendingCount(scope, batchId)
    if (remaining === 0) await finalize(scope, batchId)
    return ok({ batchId, processed, remaining })
  }

  return { receive, finalize }
}
