/**
 * 시험 도우미 — `import { openTestStore } from '@ragdb/store/testing'`
 *
 *   createTempHome()   운영체제 임시 폴더에 빈 데이터 폴더를 만듭니다(시험은 실제 사용자 데이터 폴더를 쓰지 않습니다).
 *   openTestStore()    임시 데이터 폴더 + 이주 + 첫 실행 씨앗 + 고정 시계 + 고정 ID 열. 끝나면 cleanup() 을 부릅니다.
 *   seed.*             줄을 직접 넣는 씨앗 도우미. 주지 않은 칸은 기본값으로 채우고, 넣은 줄 전체를 돌려줍니다.
 *
 * 쓰는 법
 *
 *     const t = await openTestStore()
 *     try {
 *       const source = await t.seed.source({ name: '도서관 문서' })
 *       const { item, revision } = await t.seed.item({ sourceId: source.id, path: '규정/연체료 정책.md', content: '연체료는 하루 100원' })
 *       ...t.store.db / t.store.write / t.scope 로 시험...
 *     } finally {
 *       await t.cleanup()
 *     }
 *
 * 시각은 TEST_NOW 에서 시작하고 t.clock.tick(ms) 으로만 움직입니다. ID 는 씨앗이 고정돼 돌릴 때마다 같습니다.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdFactory, type IdFactory, type ItemId, type ItemKind, type MemberId, type MemberRole, type ProductProjectId } from '@ragdb/contract'
import { createFixedClock, dataHomeAt, extensionOf, fileNameOf, toDisplayPath, toPathKey, toRootKey, type DataHome, type Scope } from '@ragdb/core'
import { ownerScopeOf, type FirstRunResult } from './first-run.ts'
import type {
  ActivityTable,
  BatchEntryTable,
  BatchTable,
  BlobTable,
  DerivationTable,
  GitRepoTable,
  ItemFactTable,
  ItemRevisionTable,
  ItemTable,
  JobTable,
  LinkTable,
  MemberTable,
  ProjectItemTable,
  ProjectTable,
  RuleTable,
  SettingTable,
  SourceTable,
} from './schema.ts'
import type { DocLookTable, ProjectDocKindTable, ProjectSpaceTable } from './schema-docs.ts'
import { initStore, type Store } from './store.ts'

/** 시험 시계의 시작: 2026-01-05 00:00:00 UTC */
export const TEST_NOW = Date.UTC(2026, 0, 5, 0, 0, 0)

export interface TempHome {
  /** 임시 데이터 폴더의 절대 경로 */
  root: string
  home: DataHome
  /** 자식 프로세스에 넘길 환경 변수 */
  env: { RAGDB_HOME: string }
  /** 폴더를 지웁니다(Windows 의 잠금에 대비해 몇 번 다시 시도) */
  cleanup(): Promise<void>
}

export async function createTempHome(prefix = 'ragdb-test-'): Promise<TempHome> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  return {
    root,
    home: dataHomeAt(root),
    env: { RAGDB_HOME: root },
    cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  }
}

/** 씨앗을 고정한 난수(0 이상 1 미만). 시험과 fixtures 가 같은 것을 씁니다 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export interface SeedItemInput {
  /** 수집 경로 안의 상대 경로(보여 줄 모양) */
  path: string
  /** 내용. sha256 과 크기를 여기서 계산합니다(파일은 만들지 않습니다 — 장부의 줄만 넣습니다) */
  content?: string | Uint8Array
  /** content 대신 해시를 직접 줄 때 */
  sha256?: string
  sizeBytes?: number
  sourceId?: SourceTable['id']
  batchId?: BatchTable['id']
  kind?: ItemKind
  repoId?: ItemTable['repo_id']
  ownerMemberId?: MemberId
  visibility?: ItemTable['visibility']
  secretSuspect?: boolean
  sensitivityDecision?: ItemTable['sensitivity_decision']
  quarantineReason?: ItemTable['quarantine_reason']
  storage?: BlobTable['storage']
  /** 연결할 프로젝트. 기본은 시험 Scope 의 프로젝트. null 이면 어느 프로젝트에도 연결하지 않습니다 */
  projectId?: ProductProjectId | null
  projectStatus?: ProjectItemTable['status']
}

export interface SeededItem {
  item: ItemTable
  revision: ItemRevisionTable
  blob: BlobTable
  projectItem: ProjectItemTable | null
}

export interface Seeder {
  member(over?: Partial<MemberTable> & { role?: MemberRole }): Promise<MemberTable>
  project(over?: Partial<ProjectTable>): Promise<ProjectTable>
  setting(over?: Partial<SettingTable>): Promise<SettingTable>
  source(over?: Partial<SourceTable>): Promise<SourceTable>
  repo(over?: Partial<GitRepoTable>): Promise<GitRepoTable>
  batch(over?: Partial<BatchTable>): Promise<BatchTable>
  entry(over?: Partial<BatchEntryTable>): Promise<BatchEntryTable>
  blob(over?: Partial<BlobTable>): Promise<BlobTable>
  /** blob(없으면) + item + item_revision + project_item 을 한 번에 넣습니다 */
  item(input: SeedItemInput): Promise<SeededItem>
  /** 있는 자료에 새 판을 더하고 지금 판으로 삼습니다 */
  revision(itemId: ItemId, input: Pick<SeedItemInput, 'content' | 'sha256' | 'sizeBytes' | 'batchId' | 'storage'>): Promise<ItemRevisionTable>
  derivation(over?: Partial<DerivationTable>): Promise<DerivationTable>
  fact(over?: Partial<ItemFactTable>): Promise<ItemFactTable>
  link(over?: Partial<LinkTable>): Promise<LinkTable>
  rule(over?: Partial<RuleTable>): Promise<RuleTable>
  activity(over?: Partial<ActivityTable>): Promise<ActivityTable>
  job(over?: Partial<JobTable>): Promise<JobTable>
  /** 문서에서 읽은 사실. 판을 주지 않으면 그 자료의 지금 판으로 읽은 것이 됩니다 */
  docLook(over: Partial<DocLookTable> & Pick<DocLookTable, 'item_id'>): Promise<DocLookTable>
  /** 문서의 갈래 한 줄. 기본은 시험 Scope 의 프로젝트에서 사람이 고른 yes */
  docKind(over: Partial<ProjectDocKindTable> & Pick<ProjectDocKindTable, 'item_id' | 'kind'>): Promise<ProjectDocKindTable>
  /** 프로젝트의 형식 한 줄. 기본은 개발 형식 */
  projectSpace(over: Partial<ProjectSpaceTable> & Pick<ProjectSpaceTable, 'project_id'>): Promise<ProjectSpaceTable>
}

export interface TestStore {
  store: Store
  home: DataHome
  /** 소유자 · 기본 프로젝트 */
  scope: Scope
  firstRun: FirstRunResult
  clock: ReturnType<typeof createFixedClock>
  ids: IdFactory
  seed: Seeder
  /** 연결을 닫고 임시 폴더를 지웁니다 */
  cleanup(): Promise<void>
}

export interface OpenTestStoreOptions {
  /** 이미 만든 임시 데이터 폴더를 쓸 때(지우는 것은 부른 쪽이 합니다) */
  home?: DataHome
  /** ID 와 난수의 씨앗. 기본 1 */
  seed?: number
  startAt?: number
}

export async function openTestStore(options: OpenTestStoreOptions = {}): Promise<TestStore> {
  const temp = options.home === undefined ? await createTempHome() : null
  const home = options.home ?? (temp as TempHome).home
  const clock = createFixedClock(options.startAt ?? TEST_NOW)
  const ids = createIdFactory({ now: () => clock.now(), random: seededRandom(options.seed ?? 1) })
  const { store, firstRun } = await initStore(home, { clock, ids })
  const scope = ownerScopeOf(firstRun)
  return {
    store,
    home,
    scope,
    firstRun,
    clock,
    ids,
    seed: createSeeder(store, scope, ids, () => clock.now()),
    async cleanup(): Promise<void> {
      await store.close()
      if (temp !== null) await temp.cleanup()
    },
  }
}

/** 씨앗 도우미를 만듭니다. openTestStore 가 아닌 자리(예: 일꾼 스레드의 자기 연결)에서 직접 만들 수도 있습니다 */
export function createSeeder(store: Store, scope: Scope, ids: IdFactory, now: () => number): Seeder {
  const ws = scope.workspaceId
  let lastSource: SourceTable | null = null
  let lastBatch: BatchTable | null = null
  let entrySeq = 0

  async function source(over: Partial<SourceTable> = {}): Promise<SourceTable> {
    const id = over.id ?? ids.newId('source')
    const rootPath = over.root_path === undefined ? `D:/fixture/${id}` : over.root_path
    const row: SourceTable = {
      id,
      workspace_id: ws,
      name: '도서관 문서 폴더',
      kind: 'folder',
      method: 'drop',
      provider: null,
      root_path: rootPath,
      root_key: rootPath === null ? null : toRootKey(rootPath),
      storage_default: 'copied',
      status: 'ok',
      owner_member_id: scope.memberId,
      added_at: now(),
      last_received_at: null,
      removed_at: null,
      ...over,
    }
    await store.write((trx) => trx.insertInto('source').values(row).execute())
    lastSource = row
    return row
  }

  async function batch(over: Partial<BatchTable> = {}): Promise<BatchTable> {
    const sourceId = over.source_id ?? (lastSource ?? (await source())).id
    const row = await store.write(async (trx) => {
      const top = await trx.selectFrom('batch').select((eb) => eb.fn.max('no').as('no')).where('workspace_id', '=', ws).executeTakeFirst()
      const full: BatchTable = {
        id: ids.newId('batch'),
        workspace_id: ws,
        source_id: sourceId,
        no: (top?.no ?? 0) + 1,
        method: 'drop',
        label: '시험 묶음',
        scope_path: null,
        scope_key: null,
        storage: 'copied',
        scan_mode: 'walk',
        status: 'done',
        actor_type: 'member',
        actor_member_id: scope.memberId,
        git_branch: null,
        git_head: null,
        options_json: null,
        started_at: now(),
        finished_at: now(),
        paused_at: null,
        reverted_at: null,
        ...over,
      }
      await trx.insertInto('batch').values(full).execute()
      return full
    })
    lastBatch = row
    return row
  }

  async function blob(over: Partial<BlobTable> = {}): Promise<BlobTable> {
    const row: BlobTable = {
      workspace_id: ws,
      sha256: over.sha256 ?? sha256Hex(`blob:${ids.newId('revision')}`),
      size_bytes: 0,
      storage: 'copied',
      created_at: now(),
      ...over,
    }
    return store.write(async (trx) => {
      const existing = await trx.selectFrom('blob').selectAll().where('workspace_id', '=', row.workspace_id).where('sha256', '=', row.sha256).executeTakeFirst()
      if (existing !== undefined) return existing
      await trx.insertInto('blob').values(row).execute()
      return row
    })
  }

  function digestOf(input: Pick<SeedItemInput, 'content' | 'sha256' | 'sizeBytes'>, fallback: string): { sha256: string; sizeBytes: number } {
    if (input.content !== undefined) {
      const bytes = typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : input.content
      return { sha256: sha256Hex(bytes), sizeBytes: bytes.byteLength }
    }
    return { sha256: input.sha256 ?? sha256Hex(fallback), sizeBytes: input.sizeBytes ?? 0 }
  }

  async function item(input: SeedItemInput): Promise<SeededItem> {
    const sourceId = input.sourceId ?? (lastSource ?? (await source())).id
    const batchId = input.batchId ?? (lastBatch !== null && lastBatch.source_id === sourceId ? lastBatch : await batch({ source_id: sourceId })).id
    const displayPath = toDisplayPath(input.path)
    const digest = digestOf(input, `item:${sourceId}:${displayPath}`)
    const storage = input.storage ?? 'copied'
    const blobRow = await blob({ sha256: digest.sha256, size_bytes: digest.sizeBytes, storage })
    const itemId = ids.newId('item')
    const revisionId = ids.newId('revision')
    const at = now()
    const itemRow: ItemTable = {
      id: itemId,
      workspace_id: ws,
      source_id: sourceId,
      key_kind: 'path',
      item_key: toPathKey(displayPath),
      display_path: displayPath,
      file_name: fileNameOf(displayPath),
      extension: extensionOf(displayPath),
      kind: input.kind ?? 'document/text',
      repo_id: input.repoId ?? null,
      current_revision_id: revisionId,
      owner_member_id: input.ownerMemberId ?? scope.memberId,
      visibility: input.visibility ?? 'private',
      secret_suspect: input.secretSuspect === true ? 1 : 0,
      sensitivity_decision: input.sensitivityDecision ?? null,
      quarantine_reason: input.quarantineReason ?? null,
      quarantined_at: input.quarantineReason == null ? null : at,
      first_batch_id: batchId,
      received_at: at,
      vanished_at: null,
      vanished_batch_id: null,
      deleted_at: null,
      updated_at: at,
    }
    const revisionRow: ItemRevisionTable = {
      id: revisionId,
      workspace_id: ws,
      item_id: itemId,
      seq: 1,
      sha256: digest.sha256,
      size_bytes: digest.sizeBytes,
      mtime_ms: at,
      storage,
      batch_id: batchId,
      seen_at: at,
      git_tracked: null,
      git_blob_id: null,
      git_commit: null,
      git_path: null,
      origin_abs_path: null,
      recoverable: 1,
      secret_findings_json: null,
    }
    const projectId = input.projectId === undefined ? scope.projectId : input.projectId
    const projectItem: ProjectItemTable | null =
      projectId === null
        ? null
        : {
            workspace_id: ws,
            project_id: projectId,
            item_id: itemId,
            status: input.projectStatus ?? 'included',
            link_kind: 'batch',
            link_ref_id: batchId,
            linked_by_member_id: scope.memberId,
            linked_at: at,
            excluded_rule_id: null,
            excluded_at: input.projectStatus === 'excluded' ? at : null,
          }
    await store.write(async (trx) => {
      await trx.insertInto('item').values(itemRow).execute()
      await trx.insertInto('item_revision').values(revisionRow).execute()
      if (projectItem !== null) await trx.insertInto('project_item').values(projectItem).execute()
    })
    return { item: itemRow, revision: revisionRow, blob: blobRow, projectItem }
  }

  async function revision(itemId: ItemId, input: Pick<SeedItemInput, 'content' | 'sha256' | 'sizeBytes' | 'batchId' | 'storage'>): Promise<ItemRevisionTable> {
    const revisionId = ids.newId('revision')
    const digest = digestOf(input, `revision:${revisionId}`)
    const storage = input.storage ?? 'copied'
    await blob({ sha256: digest.sha256, size_bytes: digest.sizeBytes, storage })
    const at = now()
    return store.write(async (trx) => {
      const owner = await trx.selectFrom('item').select(['first_batch_id']).where('id', '=', itemId).executeTakeFirstOrThrow()
      const top = await trx.selectFrom('item_revision').select((eb) => eb.fn.max('seq').as('seq')).where('item_id', '=', itemId).executeTakeFirst()
      const row: ItemRevisionTable = {
        id: revisionId,
        workspace_id: ws,
        item_id: itemId,
        seq: (top?.seq ?? 0) + 1,
        sha256: digest.sha256,
        size_bytes: digest.sizeBytes,
        mtime_ms: at,
        storage,
        batch_id: input.batchId ?? owner.first_batch_id,
        seen_at: at,
        git_tracked: null,
        git_blob_id: null,
        git_commit: null,
        git_path: null,
        origin_abs_path: null,
        recoverable: 1,
        secret_findings_json: null,
      }
      await trx.insertInto('item_revision').values(row).execute()
      await trx.updateTable('item').set({ current_revision_id: revisionId, updated_at: at }).where('id', '=', itemId).execute()
      return row
    })
  }

  return {
    source,
    batch,
    blob,
    item,
    revision,

    async member(over = {}): Promise<MemberTable> {
      const { role, ...rest } = over
      const row: MemberTable = { id: ids.newId('member'), workspace_id: ws, name: '다른 구성원', email: 'member@library.example', created_at: now(), ...rest }
      await store.write(async (trx) => {
        await trx.insertInto('member').values(row).execute()
        await trx.insertInto('membership').values({ workspace_id: ws, member_id: row.id, role: role ?? 'uploader', joined_at: now() }).execute()
      })
      return row
    },

    async project(over = {}): Promise<ProjectTable> {
      const row: ProjectTable = { id: ids.newId('project'), workspace_id: ws, name: '다른 프로젝트', is_default: 0, created_by: scope.memberId, created_at: now(), ...over }
      await store.write((trx) => trx.insertInto('project').values(row).execute())
      return row
    },

    async setting(over = {}): Promise<SettingTable> {
      const row: SettingTable = { workspace_id: ws, scope_kind: 'workspace', scope_id: ws, key: 'test.key', value_json: 'null', updated_by: scope.memberId, updated_at: now(), ...over }
      await store.write((trx) => trx.insertInto('setting').values(row).execute())
      return row
    },

    async repo(over = {}): Promise<GitRepoTable> {
      const sourceId = over.source_id ?? (lastSource ?? (await source())).id
      const relRoot = over.rel_root ?? ''
      const row: GitRepoTable = {
        id: ids.newId('repo'),
        workspace_id: ws,
        source_id: sourceId,
        rel_root: relRoot,
        rel_root_key: toPathKey(relRoot),
        name: 'library-loans',
        provider: null,
        remote_url: null,
        base_branch: null,
        branch: 'main',
        head_commit: null,
        last_commit_at: null,
        depth: null,
        detected_at: now(),
        updated_at: now(),
        ...over,
      }
      await store.write((trx) => trx.insertInto('git_repo').values(row).execute())
      return row
    },

    async entry(over = {}): Promise<BatchEntryTable> {
      const owner = over.batch_id === undefined ? (lastBatch ?? (await batch())) : null
      const relPath = over.rel_path ?? `파일-${entrySeq}.txt`
      const row: BatchEntryTable = {
        id: ids.newId('batchEntry'),
        workspace_id: ws,
        batch_id: over.batch_id ?? (owner as BatchTable).id,
        source_id: over.source_id ?? (owner ?? lastBatch ?? (await batch())).source_id,
        seq: entrySeq,
        rel_path: relPath,
        path_key: toPathKey(relPath),
        is_dir: 0,
        size_bytes: 0,
        mtime_ms: now(),
        outcome: 'pending',
        reason: null,
        rule_id: null,
        detail: null,
        sha256: null,
        blob_reused: null,
        storage: null,
        repo_id: null,
        git_tracked: null,
        git_blob_id: null,
        item_id: null,
        revision_id: null,
        prev_revision_id: null,
        decided_at: null,
        ...over,
      }
      entrySeq = Math.max(entrySeq, row.seq) + 1
      await store.write((trx) => trx.insertInto('batch_entry').values(row).execute())
      return row
    },

    async derivation(over = {}): Promise<DerivationTable> {
      const row: DerivationTable = {
        id: ids.newId('derivation'),
        workspace_id: ws,
        kind: 'text',
        input_key: over.input_key ?? sha256Hex(`derivation:${ids.newId('revision')}`),
        unit_kind: null,
        revision_id: null,
        processor: 'text',
        processor_version: '1',
        config_hash: '00000000',
        grade: 'none',
        status: 'done',
        failure_reason: null,
        failure_detail: null,
        quality: 'good',
        method: 'text',
        chars: 0,
        pages: null,
        output_path: null,
        created_at: now(),
        updated_at: now(),
        ...over,
      }
      await store.write((trx) => trx.insertInto('derivation').values(row).execute())
      return row
    },

    async fact(over = {}): Promise<ItemFactTable> {
      const itemId = over.item_id ?? (await item({ path: `사실-${ids.newId('fact')}.txt` })).item.id
      const row: ItemFactTable = {
        id: ids.newId('fact'),
        workspace_id: ws,
        item_id: itemId,
        revision_id: null,
        field: 'title',
        value_json: '"제목"',
        origin: 'extracted',
        confidence: null,
        note: null,
        processor: null,
        processor_version: null,
        created_by: null,
        created_at: now(),
        ...over,
      }
      await store.write((trx) => trx.insertInto('item_fact').values(row).execute())
      return row
    },

    async link(over = {}): Promise<LinkTable> {
      const from = over.from_item_id ?? (await item({ path: `연결-${ids.newId('link')}-a.txt` })).item.id
      const to = over.to_item_id ?? (await item({ path: `연결-${ids.newId('link')}-b.txt` })).item.id
      const row: LinkTable = { id: ids.newId('link'), workspace_id: ws, from_item_id: from, to_item_id: to, kind: 'attachment', basis: null, found_by: 'test', to_revision_id: null, created_at: now(), ...over }
      await store.write((trx) => trx.insertInto('link').values(row).execute())
      return row
    },

    async rule(over = {}): Promise<RuleTable> {
      const row: RuleTable = {
        id: ids.newId('rule'),
        workspace_id: ws,
        scope_kind: 'workspace',
        scope_id: ws,
        key: null,
        name: '시험 규칙',
        kind: 'exclusion',
        spec_json: JSON.stringify({ key: 'test', name: '시험 규칙', reason: 'user-rule', target: 'file', patterns: ['*.tmp'], except: [] }),
        origin: 'user',
        enabled: 1,
        default_exclusion: 0,
        created_by: scope.memberId,
        created_at: now(),
        updated_at: now(),
        ...over,
      }
      await store.write((trx) => trx.insertInto('rule').values(row).execute())
      return row
    },

    async activity(over = {}): Promise<ActivityTable> {
      const row: ActivityTable = {
        id: ids.newId('activity'),
        workspace_id: ws,
        project_id: scope.projectId,
        at: now(),
        actor_type: 'member',
        actor_member_id: scope.memberId,
        actor_ref: null,
        kind: 'ingest',
        text: '시험 활동',
        item_count: 0,
        undoable: 0,
        undone: 0,
        detail_json: null,
        refs_json: '{}',
        outbound: 0,
        batch_id: null,
        item_id: null,
        ...over,
      }
      await store.write((trx) => trx.insertInto('activity').values(row).execute())
      return row
    },

    async job(over = {}): Promise<JobTable> {
      const row: JobTable = {
        id: ids.newId('job'),
        workspace_id: ws,
        kind: 'extract_blob',
        payload_json: '{}',
        status: 'queued',
        priority: 0,
        attempts: 0,
        max_attempts: 3,
        run_after: now(),
        lease_owner: null,
        lease_expires_at: null,
        heartbeat_at: null,
        batch_id: null,
        dedupe_key: null,
        executor: 'node',
        capability: null,
        grade: 'none',
        timeout_ms: 60_000,
        error_kind: null,
        error_message: null,
        blocked_reason: null,
        blocked_needs: null,
        result_json: null,
        created_at: now(),
        updated_at: now(),
        finished_at: null,
        ...over,
      }
      await store.write((trx) => trx.insertInto('job').values(row).execute())
      return row
    },

    async docLook(over): Promise<DocLookTable> {
      const revisionId = over.revision_id ?? (await store.db.selectFrom('item').select('current_revision_id').where('id', '=', over.item_id).executeTakeFirstOrThrow()).current_revision_id
      if (revisionId === null) throw new Error(`판이 없는 자료입니다: ${over.item_id}`)
      const row: DocLookTable = {
        workspace_id: ws,
        version: 1,
        has_text: 1,
        title: null,
        sections: null,
        spec: null,
        shape: null,
        mail_domain: null,
        committed_at: null,
        dated_head: null,
        looked_at: now(),
        ...over,
        revision_id: revisionId,
      }
      await store.write((trx) => trx.insertInto('doc_look').values(row).execute())
      return row
    },

    async docKind(over): Promise<ProjectDocKindTable> {
      const projectId = over.project_id ?? scope.projectId
      if (projectId === null) throw new Error('프로젝트가 없는 Scope 입니다. project_id 를 주세요')
      const row: ProjectDocKindTable = {
        workspace_id: ws,
        state: 'yes',
        decided_by: 'member',
        clue: 'pick',
        auto_at: null,
        change_id: null,
        decided_at: now(),
        member_id: scope.memberId,
        prev_state: null,
        prev_by: null,
        prev_clue: null,
        ...over,
        project_id: projectId,
      }
      await store.write((trx) => trx.insertInto('project_doc_kind').values(row).execute())
      return row
    },

    async projectSpace(over): Promise<ProjectSpaceTable> {
      const row: ProjectSpaceTable = { workspace_id: ws, type: 'dev', type_by: 'rule', ask_all: 0, kinds_json: '{}', updated_at: now(), member_id: null, ...over }
      await store.write((trx) => trx.insertInto('project_space').values(row).execute())
      return row
    },
  }
}
