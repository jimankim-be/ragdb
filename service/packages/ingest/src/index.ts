/**
 * @ragdb/ingest — 훑기(폴더, git), 기본 제외 규칙, 받기, 영수증. Ingest 포트의 구현입니다.
 *
 *   registerSource  경로로 수집 경로를 찾거나 만듭니다(뿌리 열쇠가 같으면 같은 수집 경로)
 *   preview         받기 전 범위 미리보기(장부에 쓰지 않음)
 *   scan            훑은 줄을 batch_entry 에 적습니다(제외·받지 않음은 여기서 끝, 받을 후보는 '대기')
 *   receive         '대기' 줄을 받습니다(해시, 보관, item · item_revision). 다시 불러도 같은 결과가 됩니다
 *   receipt         batch_entry 를 세어 영수증을 냅니다(저장하지 않고 셉니다)
 *
 * 파일별 구실
 *   git.ts        git 호출 규칙 — 넣은 저장소의 설정이 명령을 실행하지 못하게 합니다
 *   scan.ts       폴더 걷기 · git 목록 · 제외 판정 → 훑은 줄
 *   digest.ts     파일을 한 번 읽어 해시 · git blob ID · 비밀 값 모양
 *   receive.ts    받기와 묶음 마무리(사라짐 표시, 활동 기록)
 *   item-kind.ts  자료 종류
 *   ledger.ts     장부 읽기 도우미, 영수증 세기
 *
 * 쓰기는 store 의 쓰기 트랜잭션 도우미(store.write)만 씁니다. 예상할 수 있는 실패는 예외가 아니라 결과로 돌려줍니다.
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { DEFAULT_COPY_LIMIT_BYTES, defaultStorageFor, sourceKindOf, storageModeOf, type BatchEntryId, type BatchId, type IdFactory, type RepoId, type SourceId, type StorageMode } from '@ragdb/contract'
import {
  failed,
  failedFrom,
  ok,
  toDisplayPath,
  toDisplayRoot,
  toPathKey,
  toRootKey,
  type BlobStore,
  type Clock,
  type Ingest,
  type IngestOptions,
  type IngestPreview,
  type IngestReceipt,
  type PartInfo,
  type PortResult,
  type ReasonCount,
  type RegisteredSource,
  type RegisterSourceInput,
  type ScanResult,
  type Scope,
} from '@ragdb/core'
import { loadExclusionRules, type BatchEntryTable, type SourceTable, type Store } from '@ragdb/store'
import { pathCheckFailure, rootCheckFailure, rootScanFailure } from './fs-errors.ts'
import { createGitRunner, type GitRunner } from './git.ts'
import { absRootOf, countEntries, loadBatch, loadSource, type BatchOptions } from './ledger.ts'
import { createReceiver } from './receive.ts'
import { DataDirScanRefused, GitScanUnavailable, scanSource, type ScanLine, type ScanOutput } from './scan.ts'
import { scanPicked } from './scan-picked.ts'

export { isPermissionError, pathCheckFailure, rootCheckFailure, rootScanFailure } from './fs-errors.ts'
export { createMemberReceiver, type MemberInput, type MemberReceiver, type MemberReceiveResult, type MemberSkip, type ReceivedMember } from './members.ts'
export { createRepoReader, type CommitDates, type FileHistory, type RepoReader } from './repos.ts'
export { adoptWalkedRepos, type AdoptedRepos } from './adopt-repos.ts'
export { FILE_LOG_COMMAND, FILE_LOG_LIMIT, type FileCommit } from './git.ts'
export { EXPORT_MARKER_FILE, exportHash, IGNORE_HEAD, IGNORE_REPOS, MAP_START, plainText } from './own-export.ts'
export { kindByName } from './item-kind.ts'
export { parseStarterMark, STARTER_MARK_KEY, STARTER_MARK_SCOPE, type StarterBatchMark } from './starter-mark.ts'
export * as survey from './survey/index.ts'
export * as disk from './disk/index.ts'

export const PART: PartInfo = { name: 'ingest', label: '수집(훑기·받기·영수증)', implemented: true }

export interface IngestDeps {
  store: Store
  blobStore: BlobStore
  clock: Clock
  ids: IdFactory
  /** git 실행 파일(기본 'git'). 시험에서 'git 이 없는 PC'를 흉내 낼 때 줍니다 */
  gitBinary?: string
  /** git 호출 하나의 제한 시간(밀리초). 기본 2분 */
  gitTimeoutMs?: number
}

/** Ingest 포트에 git 호출 기록을 더한 것(시험과 점검용) */
export interface IngestService extends Ingest {
  /** 지금까지 띄운 git 호출의 인자 배열 */
  gitCalls(): string[][]
}

const ENTRY_INSERT_CHUNK = 400
const KEY_CHUNK = 400

interface ScanPlan {
  source: SourceTable
  rootAbs: string
  scopePath: string | null
  scopeKey: string | null
  /** 범위가 파일 하나인지 */
  scopeIsFile: boolean
  storage: StorageMode
  options: BatchOptions
  output: ScanOutput
  /** 고른 파일만 훑었으면(onlyPaths) 그 줄 수. 아니면 null */
  picked: number | null
}

export function createIngest(deps: IngestDeps): IngestService {
  const { store, blobStore, clock, ids } = deps
  const git: GitRunner = createGitRunner({ tmpDir: store.home.tmpDir, gitBinary: deps.gitBinary, timeoutMs: deps.gitTimeoutMs })
  const receiver = createReceiver({ store, blobStore, clock, ids, git })

  async function registerSource(scope: Scope, input: RegisterSourceInput): Promise<PortResult<RegisteredSource>> {
    if (typeof input.path !== 'string' || input.path.trim() === '') return failed('invalid_input', '경로를 줍니다')
    const abs = resolve(input.path)
    let info
    try {
      info = await stat(abs)
    } catch (error) {
      // 없는 경로 → not_found, 읽을 권한 없음 → invalid_input, 그 밖 → io(오류 코드와 경로를 적습니다)
      return pathCheckFailure(error, abs)
    }
    let rootAbs: string
    let scopePath: string | null
    if (info.isDirectory()) {
      rootAbs = abs
      scopePath = null
    } else if (info.isFile()) {
      // 파일 하나를 넣으면: 부모 폴더가 이미 수집 경로면 '그 수집 경로 + 그 파일만의 범위',
      // 아니면 그 파일 하나만 가리키는 수집 경로를 만듭니다(아래 fileKey. 뿌리는 부모 폴더, 범위는 source_scope 에 고정).
      rootAbs = dirname(abs)
      scopePath = basename(abs)
    } else {
      return failed('invalid_input', `폴더나 파일이 아닙니다: ${abs}`)
    }

    const folderKey = toRootKey(rootAbs)
    const fileKey = scopePath === null ? null : toRootKey(abs)
    const rootPath = toDisplayRoot(rootAbs)
    const choice = input.kind ?? 'auto'
    const resolved = choice === 'auto' ? (existsSync(join(rootAbs, '.git')) ? 'git' : 'folder') : choice
    const { kind, method } = sourceKindOf(resolved)

    return store.write(async (trx) => {
      const byKey = (key: string) => trx.selectFrom('source').selectAll().where('workspace_id', '=', scope.workspaceId).where('root_key', '=', key).executeTakeFirst()
      const fileSource = fileKey === null ? undefined : await byKey(fileKey)
      const folderSource = await byKey(folderKey)
      // 파일이면: 그 파일의 수집 경로 → (지우지 않은) 부모 폴더 수집 경로 → 없으면 파일 수집 경로를 새로 만듭니다.
      const existing = fileSource ?? (fileKey !== null && folderSource?.removed_at != null ? undefined : folderSource)
      const asFile = fileKey !== null && (fileSource !== undefined || existing === undefined)
      const rootKey = asFile ? (fileKey as string) : folderKey
      if (existing !== undefined) {
        // 같은 뿌리 열쇠면 같은 수집 경로입니다. 직접 고른 값(종류, 보관 방식, 이름)만 고칩니다.
        const patch: Partial<SourceTable> = {}
        if (existing.removed_at !== null) patch.removed_at = null
        if (choice !== 'auto' && (existing.kind !== kind || existing.method !== method)) {
          patch.kind = kind
          patch.method = method
        }
        if (input.storage !== undefined && storageModeOf(input.storage) !== existing.storage_default) patch.storage_default = storageModeOf(input.storage)
        if (input.name !== undefined && input.name !== existing.name) patch.name = input.name
        if (Object.keys(patch).length > 0) await trx.updateTable('source').set(patch).where('id', '=', existing.id).where('workspace_id', '=', scope.workspaceId).execute()
        const now = { ...existing, ...patch }
        return ok({ sourceId: now.id, created: false, name: now.name, rootPath: now.root_path ?? rootPath, rootKey, kind: now.kind, method: now.method, storage: now.storage_default, scopePath })
      }
      const row: SourceTable = {
        id: ids.newId('source'),
        workspace_id: scope.workspaceId,
        name: input.name ?? (asFile ? basename(abs) : basename(rootAbs)),
        kind,
        method,
        provider: null,
        root_path: rootPath,
        root_key: rootKey,
        storage_default: input.storage === undefined ? defaultStorageFor({ kind, method }) : storageModeOf(input.storage),
        status: 'ok',
        owner_member_id: scope.memberId,
        added_at: clock.now(),
        last_received_at: null,
        removed_at: null,
      }
      await trx.insertInto('source').values(row).execute()
      if (asFile && scopePath !== null) {
        await trx.insertInto('source_scope').values({ workspace_id: scope.workspaceId, source_id: row.id, scope_path: scopePath, created_at: row.added_at }).execute()
      }
      return ok({ sourceId: row.id, created: true, name: row.name, rootPath, rootKey, kind, method, storage: row.storage_default, scopePath })
    })
  }

  /** 훑기와 미리보기가 함께 쓰는 앞부분: 수집 경로를 읽고 범위를 살핀 뒤 디스크를 훑습니다(장부에 쓰지 않음) */
  async function plan(scope: Scope, sourceId: SourceId, options: IngestOptions): Promise<PortResult<ScanPlan>> {
    const source = await loadSource(store.db, scope, sourceId)
    if (source === undefined) return failed('not_found', `없는 수집 경로입니다: ${sourceId}`)
    if (source.root_path === null) return failed('invalid_input', '뿌리 경로가 없는 수집 경로는 훑을 수 없습니다')
    const rootAbs = absRootOf(source.root_path)
    try {
      if (!(await stat(rootAbs)).isDirectory()) return failed('not_found', `수집 경로의 뿌리가 폴더가 아닙니다: ${source.root_path}`)
    } catch (error) {
      // 뿌리가 통째로 안 보일 때(드라이브가 빠짐 등)는 훑지 않습니다. 훑으면 자료 전부를 '사라짐'으로 적게 됩니다.
      // 읽을 권한이 없는 것은 '없는 경로'와 갈라 알립니다.
      return rootCheckFailure(error, source.root_path)
    }

    let scopePath: string | null = null
    let scopeIsFile = false
    // 파일 하나짜리 수집 경로는 언제나 그 파일만 훑습니다(범위를 주지 않아도, 다른 범위를 주어도).
    const fixed = await store.db.selectFrom('source_scope').select('scope_path').where('workspace_id', '=', scope.workspaceId).where('source_id', '=', sourceId).executeTakeFirst()
    const wanted = fixed?.scope_path ?? options.scopePath
    if (wanted != null && toDisplayPath(wanted) !== '') {
      scopePath = toDisplayPath(wanted)
      if (scopePath.split('/').some((part) => part === '..' || part === '.') || /^[a-zA-Z]:/.test(scopePath)) {
        return failed('invalid_input', `범위는 수집 경로 안의 상대 경로여야 합니다: ${wanted}`)
      }
      try {
        scopeIsFile = (await stat(join(rootAbs, ...scopePath.split('/')))).isFile()
      } catch {
        scopeIsFile = false
      }
    }
    const scopeKey = scopePath === null ? null : toPathKey(scopePath)
    const mode = options.mode ?? 'auto'
    const rules = await loadExclusionRules(store.db, scope)
    // 폴더로 받은 기록이 근거입니다. 첫 받기가 기록을 남기기 전에 멈췄을 수 있어 지금 있는 프로젝트도 봅니다.
    const received = await store.db.selectFrom('export_run').select('dataset_id as id').distinct().where('workspace_id', '=', scope.workspaceId).where('kind', '=', 'project').execute()
    const projects = await store.db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).execute()
    const exportOwners = new Set([...received, ...projects].flatMap(({ id }) => (id === null ? [] : [id as string])))

    let output: ScanOutput
    try {
      // 고른 파일만(onlyPaths): 폴더를 걷지 않고 그 경로만 살핍니다. 범위는 쓰지 않습니다.
      output =
        options.onlyPaths !== undefined
          ? await scanPicked({ rootAbs, rules, paths: options.onlyPaths, dataRoot: store.home.root, exportOwners })
          : await scanSource({ rootAbs, rules, mode, scopeKey, git, dataRoot: store.home.root, exportOwners, ...(options.skipPaths === undefined ? {} : { skipPaths: options.skipPaths }), ...(options.skipDirNames === undefined ? {} : { skipDirNames: options.skipDirNames }) })
    } catch (error) {
      if (error instanceof GitScanUnavailable) return failed('external', error.message)
      if (error instanceof DataDirScanRefused) return failed('invalid_input', error.message)
      return rootScanFailure(error, source.root_path)
    }
    return ok({
      source,
      rootAbs,
      scopePath,
      scopeKey,
      scopeIsFile,
      storage: options.storage === undefined ? source.storage_default : storageModeOf(options.storage),
      options: {
        rehash: options.rehash === true,
        copyLimitBytes: options.copyLimitBytes ?? DEFAULT_COPY_LIMIT_BYTES,
        mode,
        storageExplicit: options.storage !== undefined,
        fallbacks: output.fallbacks,
      },
      output,
      picked: options.onlyPaths !== undefined ? output.lines.length : null,
    })
  }

  function labelOf(planned: ScanPlan): string {
    const { source, scopePath, scopeIsFile } = planned
    if (planned.picked !== null) return `${source.name}/ 에서 고른 ${planned.picked}개`
    if (scopePath !== null) return scopeIsFile ? `${basename(scopePath)} 파일` : `${source.name}/${scopePath}/ 폴더`
    return source.kind === 'code' ? `${source.name} 저장소` : `${source.name}/ 폴더`
  }

  async function scan(scope: Scope, sourceId: SourceId, options: IngestOptions = {}): Promise<PortResult<ScanResult>> {
    const planned = await plan(scope, sourceId, options)
    if (planned.status !== 'ok') return planned
    const { source, output, scopePath, scopeKey, storage } = planned.value
    const rootRepo = output.repos.find((repo) => repo.relRootKey === '') ?? null

    const written = await store.write(async (trx) => {
      const now = clock.now()
      const top = await trx.selectFrom('batch').select((eb) => eb.fn.max('no').as('no')).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
      const batchNo = Number(top?.no ?? 0) + 1
      const batchId: BatchId = ids.newId('batch')

      // 저장소: (수집 경로, 뿌리의 상대 경로)로 찾아 없으면 만들고, 있으면 그때의 가지·커밋을 새로 적습니다.
      const repoIds = new Map<string, RepoId>()
      const walked = new Set(output.walkedRepos)
      for (const repo of [...output.repos, ...output.walkedRepos]) {
        const facts = { rel_root: repo.relRoot, name: repo.name, provider: repo.provider, remote_url: repo.remoteUrl, branch: repo.branch, head_commit: repo.head, last_commit_at: repo.lastCommitAt, updated_at: now }
        const have = await trx.selectFrom('git_repo').select('id').where('workspace_id', '=', scope.workspaceId).where('source_id', '=', source.id).where('rel_root_key', '=', repo.relRootKey).executeTakeFirst()
        if (have !== undefined) {
          // 걸어서 받은 저장소는 git 을 부르지 않아 사실 값이 없습니다. 전에 git 으로 읽어 둔 가지·커밋을 지우지 않습니다.
          if (!walked.has(repo)) await trx.updateTable('git_repo').set(facts).where('id', '=', have.id).execute()
          repoIds.set(repo.relRootKey, have.id)
        } else {
          const id = ids.newId('repo')
          await trx.insertInto('git_repo').values({ id, workspace_id: scope.workspaceId, source_id: source.id, rel_root_key: repo.relRootKey, base_branch: null, depth: null, detected_at: now, ...facts }).execute()
          repoIds.set(repo.relRootKey, id)
        }
      }

      await trx
        .insertInto('batch')
        .values({
          id: batchId,
          workspace_id: scope.workspaceId,
          source_id: source.id,
          no: batchNo,
          method: source.method,
          label: labelOf(planned.value),
          scope_path: scopePath,
          scope_key: scopeKey,
          storage,
          scan_mode: output.scanMode,
          status: 'receiving',
          actor_type: 'member',
          actor_member_id: scope.memberId,
          git_branch: rootRepo?.branch ?? null,
          git_head: rootRepo?.head ?? null,
          options_json: JSON.stringify(planned.value.options),
          started_at: now,
          finished_at: null,
          paused_at: null,
          reverted_at: null,
        })
        .execute()

      let pending = 0
      const rows: BatchEntryTable[] = output.lines.map((line, seq) => {
        if (line.outcome === 'pending') pending += 1
        const id: BatchEntryId = ids.newId('batchEntry')
        return {
          id,
          workspace_id: scope.workspaceId,
          batch_id: batchId,
          source_id: source.id,
          seq,
          rel_path: line.relPath,
          path_key: line.pathKey,
          is_dir: line.isDir ? 1 : 0,
          size_bytes: line.sizeBytes,
          mtime_ms: line.mtimeMs,
          outcome: line.outcome,
          reason: line.reason,
          rule_id: line.ruleId,
          detail: line.detail,
          sha256: null,
          blob_reused: null,
          storage: null,
          repo_id: line.repoRootKey === null ? null : (repoIds.get(line.repoRootKey) ?? null),
          git_tracked: line.gitTracked === null ? null : line.gitTracked ? 1 : 0,
          git_blob_id: line.gitBlobId,
          item_id: null,
          revision_id: null,
          prev_revision_id: null,
          decided_at: line.outcome === 'pending' ? null : now,
        }
      })
      for (let at = 0; at < rows.length; at += ENTRY_INSERT_CHUNK) await trx.insertInto('batch_entry').values(rows.slice(at, at + ENTRY_INSERT_CHUNK)).execute()
      await trx.updateTable('source').set({ status: 'receiving' }).where('id', '=', source.id).where('workspace_id', '=', scope.workspaceId).execute()
      return { batchId, batchNo, pending }
    })

    // 받을 줄이 없으면 여기서 묶음을 마무리합니다(사라짐 표시, 활동 기록).
    if (written.pending === 0) await receiver.finalize(scope, written.batchId)
    return ok({ sourceId: source.id, batchId: written.batchId, batchNo: written.batchNo, scanMode: output.scanMode, repos: output.repos.length, scanned: output.lines.length, pending: written.pending })
  }

  async function preview(scope: Scope, sourceId: SourceId, options: IngestOptions = {}): Promise<PortResult<IngestPreview>> {
    const planned = await plan(scope, sourceId, options)
    if (planned.status !== 'ok') return planned
    const { source, output, storage } = planned.value
    const batchOptions = planned.value.options

    const pending = output.lines.filter((line) => line.outcome === 'pending')
    const skipped = new Map<string, ReasonCount>()
    let totalBytes = 0
    for (const line of output.lines) {
      totalBytes += line.sizeBytes ?? 0
      if (line.outcome === 'pending') continue
      const key = line.reason ?? line.outcome
      const have = skipped.get(key) ?? { key, count: 0, bytes: 0 }
      have.count += 1
      // 크기를 모르는 줄(폴더 줄, 이름 규칙으로 걸러 디스크를 보지 않은 줄)이 하나라도 있으면 용량은 모름입니다.
      have.bytes = have.bytes === null || line.sizeBytes === null ? null : have.bytes + line.sizeBytes
      skipped.set(key, have)
    }

    // 늘어나는 용량: 복사할 줄 가운데, 지금 판과 크기·고친 시각이 같은 것(이미 있음이 될 것)을 뺀 합. 내용이 같은 파일끼리의 겹침은 읽어 봐야 알므로 빼지 않습니다(윗값).
    const sameAsNow = new Set<string>()
    const keys = pending.map((line) => line.pathKey)
    for (let at = 0; at < keys.length; at += KEY_CHUNK) {
      const rows = await store.db
        .selectFrom('item as i')
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .select(['i.item_key as itemKey', 'r.size_bytes as sizeBytes', 'r.mtime_ms as mtimeMs'])
        .where('i.workspace_id', '=', scope.workspaceId)
        .where('i.source_id', '=', source.id)
        .where('i.key_kind', '=', 'path')
        .where('i.item_key', 'in', keys.slice(at, at + KEY_CHUNK))
        .execute()
      const byKey = new Map(rows.map((row) => [row.itemKey, row]))
      for (const line of pending.slice(at, at + KEY_CHUNK)) {
        const now = byKey.get(line.pathKey)
        if (now !== undefined && now.sizeBytes === line.sizeBytes && now.mtimeMs === line.mtimeMs) sameAsNow.add(line.pathKey)
      }
    }
    const willCopy = (line: ScanLine): boolean => {
      const wanted: StorageMode = line.repoRootKey !== null && line.gitTracked !== null && !batchOptions.storageExplicit ? 'referenced' : storage
      return wanted === 'copied' && (line.sizeBytes ?? 0) <= batchOptions.copyLimitBytes
    }
    let extraBytes = 0
    let receiveBytes = 0
    for (const line of pending) {
      receiveBytes += line.sizeBytes ?? 0
      if (willCopy(line) && !(sameAsNow.has(line.pathKey) && !batchOptions.rehash)) extraBytes += line.sizeBytes ?? 0
    }

    return ok({
      sourceId: source.id,
      scanMode: output.scanMode,
      repos: output.repos.length,
      total: { count: output.lines.length, bytes: totalBytes },
      receive: { count: pending.length, bytes: receiveBytes },
      skipped: [...skipped.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      extraBytes,
    })
  }

  async function receipt(scope: Scope, batchId: BatchId): Promise<PortResult<IngestReceipt>> {
    const batch = await loadBatch(store.db, scope, batchId)
    if (batch === undefined) return failed('not_found', `없는 묶음입니다: ${batchId}`)
    const counts = await countEntries(store.db, scope, batchId)
    const entries = () => store.db.selectFrom('batch_entry as e').where('e.workspace_id', '=', scope.workspaceId).where('e.batch_id', '=', batchId)
    const n = async (query: { executeTakeFirstOrThrow(): Promise<{ n: number | string | bigint }> }): Promise<number> => Number((await query.executeTakeFirstOrThrow()).n)

    const received = () => entries().where('e.outcome', '=', 'received')
    const kept = () => entries().where('e.outcome', 'in', ['received', 'already_had'])
    const newItems = await n(received().where('e.prev_revision_id', 'is', null).select((eb) => eb.fn.countAll<number>().as('n')))
    const blobsCreated = await n(received().where('e.blob_reused', '=', 0).select((eb) => eb.fn.countAll<number>().as('n')))
    const blobsReused = await n(received().where('e.blob_reused', '=', 1).select((eb) => eb.fn.countAll<number>().as('n')))
    const referenced = await n(kept().where('e.storage', '=', 'referenced').select((eb) => eb.fn.countAll<number>().as('n')))
    const unrecoverable = await n(
      kept().innerJoin('item_revision as r', 'r.id', 'e.revision_id').where('r.recoverable', '=', 0).select((eb) => eb.fn.countAll<number>().as('n')),
    )
    const secretSuspects = await n(
      received().innerJoin('item_revision as r', 'r.id', 'e.revision_id').where('r.secret_findings_json', 'is not', null).select((eb) => eb.fn.countAll<number>().as('n')),
    )
    const vanished = await n(
      store.db.selectFrom('item').where('workspace_id', '=', scope.workspaceId).where('vanished_batch_id', '=', batchId).select((eb) => eb.fn.countAll<number>().as('n')),
    )

    return ok({
      sourceId: batch.source_id,
      batchId,
      batchNo: batch.no,
      scanMode: batch.scan_mode ?? 'walk',
      counts,
      newItems,
      newRevisions: counts.received,
      blobsCreated,
      blobsReused,
      referenced,
      unrecoverable,
      vanished,
      secretSuspects,
    })
  }

  /** 예상하지 못한 예외도 결과로 바꿔 돌려줍니다(포트는 예외를 던지지 않습니다) */
  function guarded<A extends unknown[], T>(fn: (...args: A) => Promise<PortResult<T>>): (...args: A) => Promise<PortResult<T>> {
    return async (...args) => {
      try {
        return await fn(...args)
      } catch (error) {
        return failedFrom(error)
      }
    }
  }

  return {
    registerSource: guarded(registerSource),
    preview: guarded(preview),
    scan: guarded(scan),
    receive: guarded((scope: Scope, batchId: BatchId, options?: { limit?: number }) => receiver.receive(scope, batchId, options)),
    receipt: guarded(receipt),
    gitCalls: () => git.calls.map((call) => [...call]),
  }
}
