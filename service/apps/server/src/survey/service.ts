/**
 * 넣을 곳 찾기 · 살펴보기 · 가려 받기 — 서버 쪽의 일(요청은 routes/v1/survey.ts).
 *
 *   places     이 PC에서 찾은 곳: 다운로드 · 바탕 화면 · 문서(OneDrive 로 옮겨진 것 포함)와 이미 넣은 곳. 이름과 맨 위 층의 개수만.
 *   dirs       화면 안의 폴더 탐색기: 폴더 이름만 한 층씩.
 *   start      살펴보기 시작. 서버 프로세스 안의 비동기 작업입니다(대기열·일꾼 스레드에 넣지 않음). 읽기만 합니다.
 *   state      진행과 결과(무더기 한 장). 서버가 꺼져 멈춘 살펴보기는 다음 조회 때 '실패'로 바꿉니다.
 *   select     무더기·낱개 선택. 무더기 선택은 '이 곳의 지난 선택'으로 남아 다음 살펴보기의 기본값이 됩니다.
 *   estimate   받기 전 용량 어림과 데이터 폴더가 있는 디스크의 남은 공간.
 *   receive    고른 것만 받기 — 새 흐름을 만들지 않고 registerSource → startBatch(pipeline.ts) 그대로, 대상만 onlyPaths 로 좁힙니다.
 *              저장소 무더기는 저장소마다 registerSource({ kind: 'git' }) → startBatch.
 *   list       둔 것 목록(받지 않은 줄이 남은 살펴보기).
 *
 * 지키는 것
 *   - 살펴보기는 원본을 옮기거나 고치거나 지우지 않고, 파일 내용을 보관소에 복사하지 않습니다. git 을 부르지 않습니다.
 *     내용을 읽는 것은 겹침 확인의 해시뿐이고(ingest 의 survey/dup.ts), 해시도 장부에 적지 않습니다.
 *   - 경로 검사: 절대 경로만, 네트워크 위치·쓸 수 없는 글자·`..` 조각·링크·데이터 폴더는 400. 드라이브 전체는 살펴보지 않습니다.
 *   - 시험용 울타리: 환경 변수 RAGDB_SURVEY_SANDBOX 가 있으면 알려진 곳·탐색·살펴보기를 그 폴더 안으로 좁힙니다(좁히기만 합니다).
 */
import { statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { sql } from 'kysely'
import { DEFAULT_COPY_LIMIT_BYTES, storageModeOf, v1, type BatchId, type SourceId, type StorageChoice, type SurveyId } from '@ragdb/contract'
import { RagdbError, toRootKey, type IngestOptions, type Scope } from '@ragdb/core'
import { kindByName, survey as sv } from '@ragdb/ingest'
import { typeGroupOf } from '@ragdb/queries'
import { loadExclusionRules, type SurveyEntryTable, type SurveyTable } from '@ragdb/store'
import { startWorkers, type Services } from '../main.ts'
import { startBatch } from '../pipeline.ts'

export const SANDBOX_ENV = 'RAGDB_SURVEY_SANDBOX'
export const MAX_RUNNING_SURVEYS = 2
/** 복사 방식으로 받을 때 남겨 둘 여유 */
export const FREE_SPACE_MARGIN_BYTES = 512 * 1024 * 1024
export const PLACES_NOTE = '폴더의 이름과 개수만 봤고 아무것도 받지 않았습니다.'
export const STALE_MESSAGE = '서버가 꺼져 멈췄습니다'

/** 받기 한 번에 시작하는 저장소 수의 한도(저장소마다 등록·훑기·묶음 시작이 차례로 돌기 때문에) */
export const MAX_REPOS_PER_RECEIVE = 20
/** 다음 살펴보기로 넘기지 않는 무더기 선택: 한 번 체크했다고 새로 생긴 개인 서류·모르는 파일이 저절로 받아지지 않게 */
export const NO_CARRY_BUNDLES: readonly v1.BundleKey[] = ['personal', 'unknown']
/** 살펴본 줄을 장부에 적을 때 한 번의 쓰기에 넣는 줄 수(사이사이 다른 요청이 돌 틈을 줍니다) */
const SAVE_SLICE = 4000

const INSERT_CHUNK = 400
const KEY_CHUNK = 400
/** 둔 것으로 세지 않는 줄: 이 곳에서 이미 받았고 그대로인 것 */
const ALREADY_RECEIVED = 'already-received'
const tick = (): Promise<void> => new Promise((done) => setImmediate(done))
const FILES_LABEL = /에서 고른 \d+개$/

/** 같은 수집 경로를 받고 있는지 보는 도우미(routes/v1/index.ts 의 것을 함께 씁니다) */
export interface ReceiveGuard {
  receiving: Set<SourceId>
  movingBatchNoOf(scope: Scope, sourceId: SourceId): Promise<number | null>
}

export interface SurveyDeps {
  services: Services
  guard: ReceiveGuard
  env?: Record<string, string | undefined>
  /** 네트워크 위치·쓸 수 없는 글자의 검사(routes/v1/index.ts 의 함수) */
  isNetworkPath(path: string): boolean
  badPathReason(path: string): string | null
  /** 폴더가 있는 디스크의 남은 공간(바이트). 못 재면 null. 기본은 statfs */
  freeBytes?(dir: string): Promise<number | null>
  /** 사용자 홈(알려진 곳을 찾는 데). 기본은 os.homedir() */
  homeDir?: string | null
}

interface RunningSurvey {
  surveyId: SurveyId
  workspaceId: string
  rootKey: string
  progress: v1.SurveyState['progress']
  canceled: boolean
  done: Promise<void>
}

const iso = (ms: number | string | null): string | null => (ms === null ? null : new Date(Number(ms)).toISOString())
const n = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value))
const bad = (message: string): RagdbError => new RagdbError('invalid_input', message)
const badBody = (message: string): RagdbError => bad(`요청 본문의 값이 올바르지 않습니다: ${message}`)

async function defaultFreeBytes(dir: string): Promise<number | null> {
  try {
    const stats = await statfs(dir)
    const free = Number(stats.bavail) * Number(stats.bsize)
    return Number.isFinite(free) && free >= 0 ? Math.trunc(free) : null
  } catch {
    return null
  }
}

function chunked<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

export type SurveyService = ReturnType<typeof createSurveyService>

export function createSurveyService(deps: SurveyDeps) {
  const { services, guard } = deps
  const { store, clock, ids } = services
  const db = store.db
  const env = deps.env ?? process.env
  const sandboxText = env[SANDBOX_ENV]?.trim()
  const sandbox = sandboxText === undefined || sandboxText === '' ? null : resolve(sandboxText)
  const freeBytesOf = deps.freeBytes ?? defaultFreeBytes
  const placesInput: sv.FindPlacesInput = { env, homeDir: deps.homeDir === undefined ? homedir() : deps.homeDir, sandbox }
  const browseGuard: sv.BrowseGuard = { dataRoot: services.home.root, sandbox }
  const running = new Map<string, RunningSurvey>()
  /** 끝난 살펴보기의 마지막 진행(다시 켜면 사라집니다 — 그때는 줄 수로 채웁니다) */
  const lastProgress = new Map<string, v1.SurveyState['progress']>()

  // 로그 파일(.log)은 글로 읽히기는 하지만 문서가 아닙니다 — 기본으로 받는 '문서' 무더기에 넣지 않고 '무엇인지 모르는 것'으로 둡니다.
  const surveyTypeGroup = (pathKey: string, extension: string): v1.TypeGroup => (extension === 'log' ? 'other' : typeGroupOf(kindByName(pathKey, extension, false) ?? 'document/other', extension))

  // ───────────────────────────── 경로 검사 ─────────────────────────────

  /** 받은 경로를 검사해 절대 경로로 돌려줍니다. 걸리면 400(없으면 404) */
  async function folderOf(path: string): Promise<string> {
    // 응답에 NUL 글자를 싣지 않으려고 값은 되적지 않습니다.
    if (path.includes('\0')) throw badBody('경로에 쓸 수 없는 글자(NUL)가 있습니다')
    if (!isAbsolute(path)) throw badBody('path 는 이 PC 의 절대 경로여야 합니다')
    // 디스크를 보기 전에 봅니다(stat 이 그 서버로 접속을 시도하기 전에).
    if (deps.isNetworkPath(path)) throw badBody('네트워크 위치는 살펴보지 않습니다')
    const reason = deps.badPathReason(path)
    if (reason !== null) throw badBody(reason)
    const checked = await sv.checkFolderPath(path, browseGuard)
    if (!checked.ok) throw checked.status === 'not_found' ? new RagdbError('not_found', `${checked.message}: ${path}`) : badBody(checked.message)
    return checked.abs
  }

  // ───────────────────────────── 장부 읽기 도우미 ─────────────────────────────

  async function folderSources(scope: Scope) {
    // 파일 하나짜리 수집 경로(source_scope 가 있는 것)와 뗀 수집 경로는 '넣은 곳'으로 보이지 않습니다.
    const rows = await db
      .selectFrom('source as s')
      .select(['s.id', 's.name', 's.root_path', 's.root_key', 's.last_received_at', 's.storage_default', 's.added_at'])
      .where('s.workspace_id', '=', scope.workspaceId)
      .where('s.removed_at', 'is', null)
      .where('s.root_path', 'is not', null)
      .where((eb) => eb.not(eb.exists(eb.selectFrom('source_scope as c').select('c.source_id').whereRef('c.source_id', '=', 's.id').where('c.workspace_id', '=', scope.workspaceId))))
      .orderBy('s.added_at', 'desc')
      .execute()
    return rows.flatMap((row) => (row.root_key === null || row.root_path === null ? [] : [{ ...row, root_key: row.root_key, root_path: row.root_path }]))
  }

  /** 서버가 꺼져 running 으로 남은 줄을 실패로 바꿉니다 */
  async function sweepStale(scope: Scope): Promise<void> {
    const rows = await db.selectFrom('survey').select('id').where('workspace_id', '=', scope.workspaceId).where('status', '=', 'running').execute()
    const stale = rows.map((row) => row.id).filter((id) => !running.has(id))
    if (stale.length === 0) return
    await store.write(async (trx) => {
      await trx.updateTable('survey').set({ status: 'failed', error: STALE_MESSAGE, finished_at: clock.now() }).where('workspace_id', '=', scope.workspaceId).where('status', '=', 'running').where('id', 'in', stale).execute()
      // 적다가 멈춘 줄은 남기지 않습니다.
      await trx.deleteFrom('survey_entry').where('workspace_id', '=', scope.workspaceId).where('survey_id', 'in', stale).execute()
    })
  }

  async function loadSurvey(scope: Scope, surveyId: string): Promise<SurveyTable> {
    await sweepStale(scope)
    const row = await db.selectFrom('survey').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', surveyId as SurveyId).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `살펴보기를 찾지 못했습니다: ${surveyId}`)
    return row
  }

  async function doneSurvey(scope: Scope, surveyId: string): Promise<SurveyTable> {
    const row = await loadSurvey(scope, surveyId)
    if (row.status !== 'done') throw new RagdbError('conflict', row.status === 'running' ? '아직 살펴보는 중입니다. 끝난 뒤에 할 수 있습니다.' : '끝나지 않은 살펴보기입니다. 다시 살펴봐 주세요.')
    return row
  }

  /** 무더기 체크의 지금 값: 종류의 기본 자리 위에 이 곳의 지난 선택을 얹습니다 */
  async function bundleChoices(scope: Scope, rootKey: string): Promise<Record<v1.BundleKey, boolean>> {
    const rows = await db.selectFrom('survey_choice').select(['bundle', 'picked']).where('workspace_id', '=', scope.workspaceId).where('root_key', '=', rootKey).execute()
    const saved = new Map(rows.map((row) => [row.bundle, Number(row.picked) === 1]))
    const out = {} as Record<v1.BundleKey, boolean>
    for (const key of v1.BUNDLE_KEYS) out[key] = v1.UNSELECTABLE_BUNDLES.includes(key) ? false : (saved.get(key) ?? v1.BUNDLE_SIDE[key] === 'receive')
    return out
  }

  async function labelOf(scope: Scope, row: SurveyTable): Promise<string> {
    if (row.place_kind === 'downloads' || row.place_kind === 'desktop' || row.place_kind === 'documents') return sv.PLACE_LABEL[row.place_kind]
    if (row.place_kind === 'source' && row.source_id !== null) {
      const source = await db.selectFrom('source').select('name').where('workspace_id', '=', scope.workspaceId).where('id', '=', row.source_id).executeTakeFirst()
      if (source !== undefined) return source.name
    }
    return basename(row.root_path) || row.root_path
  }

  // ───────────────────────────── 이 PC에서 찾은 곳 ─────────────────────────────

  async function lastSurveyOf(scope: Scope, rootKey: string): Promise<v1.PlaceRow['lastSurvey']> {
    const row = await db
      .selectFrom('survey')
      .select(['id', 'finished_at'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('root_key', '=', rootKey)
      .where('status', '=', 'done')
      .orderBy('started_at', 'desc')
      .executeTakeFirst()
    if (row === undefined || row.finished_at === null) return null
    const left = await db.selectFrom('survey_entry').select((eb) => eb.fn.countAll<number>().as('n')).where('survey_id', '=', row.id).where('batch_id', 'is', null).where('why', '!=', ALREADY_RECEIVED).executeTakeFirst()
    return { surveyId: row.id, finishedAt: iso(row.finished_at) as string, left: n(left?.n) }
  }

  const insideSandbox = (path: string): boolean => {
    if (sandbox === null) return true
    const key = toRootKey(path)
    const root = toRootKey(sandbox)
    return key === root || key.startsWith(`${root}/`)
  }

  async function places(scope: Scope): Promise<v1.PlacesResponse> {
    await sweepStale(scope)
    const known = await sv.findKnownPlaces(placesInput)
    const sources = await folderSources(scope)
    const byKey = new Map(sources.map((source) => [source.root_key, source]))
    const cloudKeys = sv.cloudRootKeys(placesInput)
    const rows: v1.PlaceRow[] = []
    const used = new Set<string>()
    for (const place of known) {
      const source = byKey.get(place.rootKey)
      used.add(place.rootKey)
      rows.push({
        key: place.key,
        kind: place.kind,
        label: place.label,
        path: place.path,
        cloud: place.cloud,
        top: await sv.countTop(place.path),
        sourceId: source?.id ?? null,
        lastReceivedAt: iso(source?.last_received_at ?? null),
        lastSurvey: await lastSurveyOf(scope, place.rootKey),
      })
    }
    for (const source of sources) {
      if (used.has(source.root_key)) continue
      const path = resolve(/^[a-zA-Z]:$/.test(source.root_path) ? `${source.root_path}/` : source.root_path)
      // 울타리가 있으면 그 밖의 곳은 디스크를 보지 않고 목록에서도 뺍니다.
      if (!insideSandbox(path)) continue
      const key = toRootKey(path)
      rows.push({
        key: source.id,
        kind: 'source',
        label: source.name,
        path,
        cloud: cloudKeys.some((cloudKey) => key === cloudKey || key.startsWith(`${cloudKey}/`)) ? 'onedrive' : null,
        top: await sv.countTop(path),
        sourceId: source.id,
        lastReceivedAt: iso(source.last_received_at),
        lastSurvey: await lastSurveyOf(scope, source.root_key),
      })
    }
    return { places: rows, note: PLACES_NOTE }
  }

  // ───────────────────────────── 폴더 탐색기 ─────────────────────────────

  async function quickOf(scope: Scope): Promise<v1.DirsResponse['quick']> {
    const quick: v1.DirsResponse['quick'] = []
    const seen = new Set<string>()
    const dataKey = toRootKey(services.home.root)
    const add = (label: string, path: string): void => {
      const key = toRootKey(path)
      if (seen.has(key) || !insideSandbox(path) || key === dataKey || key.startsWith(`${dataKey}/`)) return
      seen.add(key)
      quick.push({ label, path })
    }
    for (const place of await sv.findKnownPlaces(placesInput)) add(place.cloud === null ? place.label : `${place.label}(OneDrive)`, place.path)
    for (const source of (await folderSources(scope)).slice(0, 8)) {
      const parent = dirname(resolve(source.root_path))
      if (sv.isDriveRoot(parent)) continue
      add(basename(parent) || parent, parent)
    }
    return quick
  }

  async function dirs(scope: Scope, path: string | undefined): Promise<v1.DirsResponse> {
    const quick = await quickOf(scope)
    if (path === undefined) {
      return { path: null, parent: null, crumbs: [{ label: '이 PC', path: null }], dirs: await sv.listRoots({ sandbox }), truncated: false, quick, canSurvey: false }
    }
    const abs = await folderOf(path)
    const sources = await folderSources(scope)
    let listed
    try {
      listed = await sv.listDirs(abs, { ...browseGuard, addedKeys: new Set(sources.map((source) => source.root_key)), cloudKeys: sv.cloudRootKeys(placesInput) })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') throw new RagdbError('not_found', `없는 폴더입니다: ${path}`)
      throw badBody(code === 'EACCES' || code === 'EPERM' ? '이 폴더를 읽을 권한이 없습니다' : `폴더를 읽지 못했습니다(${code ?? 'UNKNOWN'})`)
    }
    return { path: abs, parent: sv.parentOf(abs, sandbox), crumbs: sv.crumbsOf(abs), dirs: listed.dirs, truncated: listed.truncated, quick, canSurvey: !sv.isDriveRoot(abs) }
  }

  // ───────────────────────────── 살펴보기 ─────────────────────────────

  function ledgerProbe(scope: Scope, sourceId: SourceId | null): sv.LedgerProbe {
    return {
      async receivedSame(candidates) {
        const same = new Set<string>()
        if (sourceId === null) return same
        const byKey = new Map(candidates.map((candidate) => [candidate.pathKey, candidate]))
        for (const part of chunked([...byKey.keys()], KEY_CHUNK)) {
          const rows = await db
            .selectFrom('item as i')
            .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
            .select(['i.item_key as itemKey', 'r.size_bytes as sizeBytes', 'r.mtime_ms as mtimeMs'])
            .where('i.workspace_id', '=', scope.workspaceId)
            .where('i.source_id', '=', sourceId)
            .where('i.key_kind', '=', 'path')
            .where('i.deleted_at', 'is', null)
            .where('i.item_key', 'in', part)
            .execute()
          for (const row of rows) {
            const candidate = byKey.get(row.itemKey)
            if (candidate !== undefined && Number(row.sizeBytes) === candidate.sizeBytes && row.mtimeMs !== null && Number(row.mtimeMs) === candidate.mtimeMs) same.add(row.itemKey)
          }
        }
        return same
      },
      async sameNameAndSize(candidates) {
        const out = new Map<string, string[]>()
        const wanted = new Set(candidates.map((candidate) => sv.ledgerKeyOf(candidate.name, candidate.sizeBytes)))
        const sizes = [...new Set(candidates.map((candidate) => candidate.sizeBytes))]
        for (const part of chunked(sizes, KEY_CHUNK)) {
          const rows = await db
            .selectFrom('item as i')
            .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
            .select(['i.file_name as fileName', 'r.size_bytes as sizeBytes', 'r.sha256 as sha256'])
            .where('i.workspace_id', '=', scope.workspaceId)
            .where('i.deleted_at', 'is', null)
            .where('r.size_bytes', 'in', part)
            .execute()
          for (const row of rows) {
            const key = sv.ledgerKeyOf(row.fileName, Number(row.sizeBytes))
            if (!wanted.has(key)) continue
            const have = out.get(key)
            if (have === undefined) out.set(key, [row.sha256])
            else have.push(row.sha256)
          }
        }
        return out
      },
    }
  }

  async function finish(scope: Scope, surveyId: SurveyId, status: 'failed' | 'canceled', error: string | null): Promise<void> {
    await store.write(async (trx) => {
      const changed = await trx.updateTable('survey').set({ status, error, finished_at: clock.now() }).where('workspace_id', '=', scope.workspaceId).where('id', '=', surveyId).where('status', '=', 'running').executeTakeFirst()
      // 적다가 멈춘 줄은 남기지 않습니다(끝난 살펴보기의 줄은 건드리지 않습니다).
      if (Number(changed.numUpdatedRows) > 0) await trx.deleteFrom('survey_entry').where('workspace_id', '=', scope.workspaceId).where('survey_id', '=', surveyId).execute()
    })
  }

  async function run(scope: Scope, row: SurveyTable, state: RunningSurvey): Promise<void> {
    const surveyId = row.id
    try {
      const rules = await loadExclusionRules(db, scope)
      const walked = await sv.walkSurvey({
        rootAbs: row.root_path,
        rules,
        dataRoot: services.home.root,
        typeGroupOf: surveyTypeGroup,
        isCanceled: () => state.canceled,
        onProgress: (progress) => {
          state.progress = { ...state.progress, files: progress.files, folders: progress.folders, current: progress.current }
        },
      })
      if (walked.canceled || state.canceled) return await finish(scope, surveyId, 'canceled', null)

      // 겹침 확인: 문서·표·발표 자료·메일 가운데 크기가 같은 후보만 해시합니다(개인 서류로 보이는 것은 후보가 아닙니다).
      state.progress = { ...state.progress, current: null, step: 'comparing' }
      const candidates: sv.DupCandidate[] = []
      for (const line of walked.lines) {
        if (line.kind !== 'file' || line.fixed !== null || line.sizeBytes === null || !sv.isDocCandidate(line)) continue
        candidates.push({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes, mtimeMs: line.mtimeMs })
      }
      state.progress = { ...state.progress, compared: 0, candidates: candidates.length }
      const dups = await sv.findDuplicates({
        rootAbs: row.root_path,
        candidates,
        cloud: row.cloud !== null,
        ledger: ledgerProbe(scope, row.source_id),
        isCanceled: () => state.canceled,
        onHashed: (done) => {
          state.progress = { ...state.progress, compared: done }
        },
      })
      if (state.canceled) return await finish(scope, surveyId, 'canceled', null)

      const nowMs = clock.now()
      const filesByGroup: Partial<Record<v1.TypeGroup, number>> = {}
      let repos = 0
      let personal = 0
      let totalBytes = 0
      let oldest: number | null = null
      const lines = walked.lines
      const total = lines.length
      const toEntry = (line: sv.WalkLine, seq: number): SurveyEntryTable => {
        const placed = line.fixed ?? sv.classifyFile(line, { nowMs, dup: dups.get(line.relPath) ?? null })
        if (line.kind === 'repo' && !walked.rootIsRepo) repos += 1
        if (line.kind === 'file' && placed.bundle !== 'system') filesByGroup[line.typeGroup] = (filesByGroup[line.typeGroup] ?? 0) + 1
        if (placed.bundle === 'personal') personal += 1
        totalBytes += line.sizeBytes ?? 0
        if (line.kind === 'file' && line.mtimeMs !== null && (oldest === null || line.mtimeMs < oldest)) oldest = line.mtimeMs
        return {
          survey_id: surveyId,
          seq,
          workspace_id: scope.workspaceId,
          rel_path: line.relPath,
          path_key: line.pathKey,
          name: line.name,
          extension: line.extension,
          entry_kind: line.kind,
          size_bytes: line.sizeBytes,
          mtime_ms: line.mtimeMs,
          type_group: line.typeGroup,
          bundle: placed.bundle,
          why: placed.why,
          why_detail: placed.whyDetail,
          picked: null,
          batch_id: null,
        }
      }

      // 줄은 조각으로 나눠 적습니다(조각마다 따로 쓰기, 사이에 다른 요청이 돌 틈). 살펴보기가 '끝남'이 되기 전의 줄은 어디에도 보이지 않습니다.
      // 한꺼번에 30만 줄을 한 번의 쓰기로 넣으면 그 동안 진행 조회와 다른 요청이 멈춥니다.
      state.progress = { ...state.progress, step: 'saving' }
      for (let at = 0; at < total; at += SAVE_SLICE) {
        if (state.canceled) return await finish(scope, surveyId, 'canceled', null)
        const slice: SurveyEntryTable[] = []
        for (let seq = at; seq < Math.min(total, at + SAVE_SLICE); seq += 1) slice.push(toEntry(lines[seq] as sv.WalkLine, seq))
        let alive = true
        await store.write(async (trx) => {
          const fresh = await trx.selectFrom('survey').select('status').where('id', '=', surveyId).executeTakeFirst()
          if (fresh === undefined || fresh.status !== 'running') {
            alive = false
            return
          }
          for (const part of chunked(slice, INSERT_CHUNK)) await trx.insertInto('survey_entry').values(part).execute()
        })
        if (!alive) return
        await tick()
      }
      // 걸은 줄은 다 적었으니 놓아 줍니다.
      lines.length = 0
      const knownPlace = row.place_kind === 'downloads' || row.place_kind === 'desktop' || row.place_kind === 'documents'
      const judged = sv.judgeVerdict({ rootIsRepo: walked.rootIsRepo, filesByGroup, repos, knownPlace, topFiles: walked.topFiles, personal })

      // 끝맺음: 같은 곳의 앞선 살펴보기(줄 포함)를 지우고 '끝남'으로 바꿉니다.
      await store.write(async (trx) => {
        const fresh = await trx.selectFrom('survey').select('status').where('id', '=', surveyId).executeTakeFirst()
        if (fresh === undefined || fresh.status !== 'running') return
        const older = await trx.selectFrom('survey').select('id').where('workspace_id', '=', scope.workspaceId).where('root_key', '=', row.root_key).where('id', '!=', surveyId).where('status', '!=', 'running').execute()
        for (const part of chunked(older.map((old) => old.id), KEY_CHUNK)) {
          await trx.deleteFrom('survey_entry').where('survey_id', 'in', part).execute()
          await trx.deleteFrom('survey').where('id', 'in', part).execute()
        }
        // 개인 서류·모르는 것 무더기의 체크는 그 살펴보기에서만 듣습니다. 새 살펴보기에서는 다시 두는 쪽에서 시작합니다.
        await trx.deleteFrom('survey_choice').where('workspace_id', '=', scope.workspaceId).where('root_key', '=', row.root_key).where('bundle', 'in', [...NO_CARRY_BUNDLES]).execute()
        await trx
          .updateTable('survey')
          .set({ status: 'done', verdict: judged.verdict, verdict_reason: judged.reason, total_files: total, total_bytes: totalBytes, oldest_mtime_ms: oldest, truncated: walked.truncated ? 1 : 0, error: null, finished_at: clock.now() })
          .where('id', '=', surveyId)
          .execute()
      })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      const message =
        code === 'EACCES' || code === 'EPERM'
          ? '이 폴더를 읽을 권한이 없습니다'
          : code === 'ENOENT' || code === 'ENOTDIR'
            ? '폴더를 찾을 수 없습니다(살펴보는 사이에 없어졌을 수 있습니다)'
            : code === 'RAGDB_DATA_DIR'
              ? '이 프로그램의 데이터 폴더는 살펴보지 않습니다'
              : `살펴보지 못했습니다(${typeof code === 'string' ? code : error instanceof Error ? error.message : String(error)})`
      await finish(scope, surveyId, 'failed', message).catch(() => undefined)
    } finally {
      lastProgress.set(surveyId, { ...state.progress, current: null, step: 'saving' })
      if (lastProgress.size > 50) lastProgress.delete(lastProgress.keys().next().value as string)
      running.delete(surveyId)
    }
  }

  async function start(scope: Scope, path: string): Promise<v1.SurveyState> {
    const abs = await folderOf(path)
    if (sv.isDriveRoot(abs)) throw badBody('드라이브 전체는 살펴보지 않습니다. 그 안의 폴더를 골라 주세요')
    await sweepStale(scope)
    const rootKey = toRootKey(abs)
    // 같은 곳이 도는 중이면 그 줄을 돌려줍니다. 검사와 넣기 사이에 await 를 두지 않습니다.
    for (const state of running.values()) if (state.workspaceId === scope.workspaceId && state.rootKey === rootKey) return stateOf(scope, state.surveyId)
    if (running.size >= MAX_RUNNING_SURVEYS) throw new RagdbError('conflict', `살펴보기는 한 번에 ${MAX_RUNNING_SURVEYS}곳까지 돕니다. 끝난 뒤에 다시 해 주세요.`)

    const surveyId = ids.newId('survey')
    const state: RunningSurvey = { surveyId, workspaceId: scope.workspaceId, rootKey, progress: { files: 0, folders: 0, current: null, step: 'walking' }, canceled: false, done: Promise.resolve() }
    running.set(surveyId, state)
    try {
      const known = (await sv.findKnownPlaces(placesInput)).find((place) => place.rootKey === rootKey)
      const source = (await folderSources(scope)).find((candidate) => candidate.root_key === rootKey)
      const underCloud = sv.cloudRootKeys(placesInput).some((cloudKey) => rootKey === cloudKey || rootKey.startsWith(`${cloudKey}/`))
      const row: SurveyTable = {
        id: surveyId,
        workspace_id: scope.workspaceId,
        root_path: abs,
        root_key: rootKey,
        place_kind: known?.kind ?? (source !== undefined ? 'source' : 'picked'),
        cloud: known?.cloud ?? (underCloud ? 'onedrive' : null),
        source_id: source?.id ?? null,
        status: 'running',
        verdict: null,
        verdict_reason: null,
        total_files: 0,
        total_bytes: 0,
        oldest_mtime_ms: null,
        truncated: 0,
        error: null,
        started_at: clock.now(),
        finished_at: null,
        member_id: scope.memberId,
      }
      await store.write(async (trx) => {
        await trx.insertInto('survey').values(row).execute()
      })
      // 요청은 바로 답하고, 걷기는 뒤에서 돕니다.
      state.done = run(scope, row, state)
    } catch (error) {
      running.delete(surveyId)
      throw error
    }
    return stateOf(scope, surveyId)
  }

  async function cancel(scope: Scope, surveyId: string): Promise<v1.SurveyState> {
    await loadSurvey(scope, surveyId)
    const state = running.get(surveyId)
    if (state !== undefined) {
      state.canceled = true
      await state.done
    }
    return stateOf(scope, surveyId)
  }

  // ───────────────────────────── 결과(무더기 한 장) ─────────────────────────────

  async function batchesOf(scope: Scope, surveyId: SurveyId): Promise<v1.StartedBatch[]> {
    const rows = await db
      .selectFrom('survey_entry as e')
      .innerJoin('batch as b', (on) => on.onRef('b.id', '=', 'e.batch_id').onRef('b.workspace_id', '=', 'e.workspace_id'))
      .select(['b.id', 'b.no', 'b.label', 'b.source_id'])
      .select((eb) => [eb.fn.countAll<number>().as('n'), sql<number>`sum(case when e.entry_kind = 'repo' then 1 else 0 end)`.as('repos')])
      .where('e.survey_id', '=', surveyId)
      .where('e.workspace_id', '=', scope.workspaceId)
      .where('e.batch_id', 'is not', null)
      .groupBy(['b.id', 'b.no', 'b.label', 'b.source_id'])
      .orderBy('b.no', 'desc')
      .execute()
    return rows.map((row) => {
      const kind: v1.StartedBatch['kind'] = n(row.n) === 1 && n(row.repos) === 1 ? 'repo' : FILES_LABEL.test(row.label ?? '') ? 'files' : 'whole'
      return { batchId: row.id, batchNo: n(row.no), sourceId: row.source_id, kind, label: row.label ?? '', count: kind === 'files' ? n(row.n) : null }
    })
  }

  async function resultOf(scope: Scope, row: SurveyTable): Promise<v1.SurveyResult> {
    const choices = await bundleChoices(scope, row.root_key)
    const entries = () => db.selectFrom('survey_entry').where('survey_id', '=', row.id)
    const grouped = await entries()
      .select('bundle')
      .select((eb) => [
        eb.fn.countAll<number>().as('n'),
        sql<number>`sum(coalesce(size_bytes, 0))`.as('bytes'),
        sql<number>`sum(case when size_bytes is null then 1 else 0 end)`.as('unknown'),
        sql<number>`sum(case when batch_id is not null then 1 else 0 end)`.as('handed'),
        sql<number>`sum(case when batch_id is null and picked = 1 then 1 else 0 end)`.as('on_n'),
        sql<number>`sum(case when batch_id is null and picked = 1 then coalesce(size_bytes, 0) else 0 end)`.as('on_bytes'),
        sql<number>`sum(case when batch_id is null and picked is null then 1 else 0 end)`.as('free_n'),
        sql<number>`sum(case when batch_id is null and picked is null then coalesce(size_bytes, 0) else 0 end)`.as('free_bytes'),
        sql<number>`sum(case when batch_id is null and why <> ${ALREADY_RECEIVED} then 1 else 0 end)`.as('left_n'),
        sql<number>`sum(case when batch_id is null and why <> ${ALREADY_RECEIVED} then coalesce(size_bytes, 0) else 0 end)`.as('left_bytes'),
        sql<number>`sum(case when batch_id is null and why = ${ALREADY_RECEIVED} then 1 else 0 end)`.as('already_n'),
        sql<number | null>`min(mtime_ms)`.as('oldest'),
        sql<number | null>`max(mtime_ms)`.as('newest'),
      ])
      .groupBy('bundle')
      .execute()
    const byBundle = new Map(grouped.map((line) => [line.bundle, line]))

    const bundles: v1.BundleLine[] = []
    const picked = { count: 0, bytes: 0, repos: 0 }
    const left = { count: 0, bytes: 0 }
    let already = 0
    for (const key of v1.BUNDLE_KEYS) {
      const line = byBundle.get(key)
      if (line === undefined || n(line.n) === 0) continue
      const selectable = !v1.UNSELECTABLE_BUNDLES.includes(key)
      const on = choices[key]
      const pickedCount = selectable ? n(line.on_n) + (on ? n(line.free_n) : 0) : 0
      const pickedBytes = selectable ? n(line.on_bytes) + (on ? n(line.free_bytes) : 0) : 0
      picked.count += pickedCount
      picked.bytes += pickedBytes
      if (key === 'repos') picked.repos += pickedCount
      left.count += n(line.left_n)
      left.bytes += n(line.left_bytes)
      already += n(line.already_n)
      const examples = await entries().select('name').where('bundle', '=', key).orderBy('seq').limit(3).execute()
      const extCounts =
        key === 'docs-recent' || key === 'mail-export'
          ? (await entries().select('extension').select((eb) => eb.fn.countAll<number>().as('n')).where('bundle', '=', key).groupBy('extension').execute()).map((ext) => ({ extension: ext.extension, count: n(ext.n) }))
          : []
      bundles.push({
        key,
        label: v1.BUNDLE_LABEL[key],
        side: v1.BUNDLE_SIDE[key],
        selectable,
        picked: on,
        count: n(line.n),
        bytes: n(line.unknown) > 0 ? null : n(line.bytes),
        handed: n(line.handed),
        pickedCount,
        note: sv.bundleNote(key, { extCounts, oldestMs: line.oldest === null ? null : n(line.oldest), newestMs: line.newest === null ? null : n(line.newest) }),
        nameOnly: key === 'personal',
        examples: examples.map((example) => example.name),
      })
    }
    return {
      total: { count: n(row.total_files), bytes: n(row.total_bytes), oldest: iso(row.oldest_mtime_ms) },
      truncated: n(row.truncated) === 1,
      verdict: (row.verdict ?? 'tidy') as v1.SurveyVerdict,
      verdictReason: row.verdict_reason ?? '',
      bundles,
      picked,
      left,
      already,
      batches: await batchesOf(scope, row.id),
    }
  }

  async function stateOf(scope: Scope, surveyId: string): Promise<v1.SurveyState> {
    const row = await loadSurvey(scope, surveyId)
    const live = running.get(row.id)
    const status = row.status as v1.SurveyStatus
    return {
      surveyId: row.id,
      status,
      place: { label: await labelOf(scope, row), path: row.root_path, kind: row.place_kind as v1.SurveyState['place']['kind'], cloud: row.cloud === 'onedrive' ? 'onedrive' : null },
      progress: live?.progress ?? lastProgress.get(row.id) ?? { files: n(row.total_files), folders: 0, current: null, step: 'saving' },
      error: row.error,
      startedAt: iso(row.started_at) as string,
      finishedAt: iso(row.finished_at),
      result: status === 'done' ? await resultOf(scope, row) : null,
    }
  }

  // ───────────────────────────── 무더기 안의 줄 ─────────────────────────────

  async function entriesOf(scope: Scope, surveyId: string, key: v1.BundleKey, query: v1.SurveyEntriesQuery): Promise<v1.EntriesResponse> {
    const row = await doneSurvey(scope, surveyId)
    const choices = await bundleChoices(scope, row.root_key)
    const selectable = !v1.UNSELECTABLE_BUNDLES.includes(key)
    const base = () => {
      const q = db.selectFrom('survey_entry').where('survey_id', '=', row.id).where('workspace_id', '=', scope.workspaceId).where('bundle', '=', key)
      return query.state === 'left' ? q.where('batch_id', 'is', null).where('why', '!=', ALREADY_RECEIVED) : q
    }
    const total = n((await base().select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    const rows = await base().selectAll().orderBy('seq').limit(query.pageSize).offset((query.page - 1) * query.pageSize).execute()
    return {
      key,
      total,
      page: query.page,
      pageSize: query.pageSize,
      rows: rows.map((entry) => ({
        seq: n(entry.seq),
        name: entry.name,
        relPath: entry.rel_path,
        kind: entry.entry_kind as v1.SurveyEntry['kind'],
        sizeBytes: entry.size_bytes === null ? null : n(entry.size_bytes),
        modifiedAt: iso(entry.mtime_ms),
        typeLabel: entry.entry_kind === 'repo' ? '저장소' : entry.entry_kind === 'chunk' ? '폴더' : (v1.TYPE_GROUP_LABEL[entry.type_group as v1.TypeGroup] ?? '기타'),
        why: sv.whyText(entry.why, entry.why_detail, entry.extension),
        picked: selectable && (entry.batch_id !== null || (entry.picked === null ? choices[key] : Number(entry.picked) === 1)),
        overridden: entry.picked !== null,
        handed: entry.batch_id !== null,
        batchId: entry.batch_id,
      })),
    }
  }

  // ───────────────────────────── 선택 ─────────────────────────────

  async function select(scope: Scope, surveyId: string, body: v1.SelectionBody): Promise<v1.SurveyState> {
    const row = await doneSurvey(scope, surveyId)
    const bundleKeys = Object.keys(body.bundles ?? {}) as v1.BundleKey[]
    for (const key of bundleKeys) if (v1.UNSELECTABLE_BUNDLES.includes(key)) throw badBody(`'${v1.BUNDLE_LABEL[key]}'은 받지 않는 것이라 고를 수 없습니다`)
    await store.write(async (trx) => {
      const now = clock.now()
      for (const key of bundleKeys) {
        const value = (body.bundles as Record<string, boolean>)[key] === true ? 1 : 0
        const have = await trx.selectFrom('survey_choice').select('bundle').where('workspace_id', '=', scope.workspaceId).where('root_key', '=', row.root_key).where('bundle', '=', key).executeTakeFirst()
        if (have === undefined) await trx.insertInto('survey_choice').values({ workspace_id: scope.workspaceId, root_key: row.root_key, bundle: key, picked: value, updated_at: now }).execute()
        else await trx.updateTable('survey_choice').set({ picked: value, updated_at: now }).where('workspace_id', '=', scope.workspaceId).where('root_key', '=', row.root_key).where('bundle', '=', key).execute()
      }
      // 낱개 선택: 아직 두고 있는 줄만, 고를 수 있는 무더기의 줄만 바꿉니다.
      const groups: Array<[number | null, number[]]> = [
        [1, []],
        [0, []],
        [null, []],
      ]
      for (const entry of body.entries ?? []) (groups[entry.picked === true ? 0 : entry.picked === false ? 1 : 2] as [number | null, number[]])[1].push(entry.seq)
      for (const [value, seqs] of groups) {
        for (const part of chunked(seqs, KEY_CHUNK)) {
          await trx
            .updateTable('survey_entry')
            .set({ picked: value })
            .where('survey_id', '=', row.id)
            .where('workspace_id', '=', scope.workspaceId)
            .where('batch_id', 'is', null)
            .where('bundle', 'not in', [...v1.UNSELECTABLE_BUNDLES])
            .where('seq', 'in', part)
            .execute()
        }
      }
    })
    return stateOf(scope, surveyId)
  }

  // ───────────────────────────── 고른 것 · 용량 어림 ─────────────────────────────

  /** 지금 받으려는 줄(아직 두고 있고, 낱개로 골랐거나 무더기가 체크된 것) */
  async function pickedEntries(scope: Scope, row: SurveyTable): Promise<SurveyEntryTable[]> {
    const choices = await bundleChoices(scope, row.root_key)
    const on = v1.BUNDLE_KEYS.filter((key) => choices[key])
    return db
      .selectFrom('survey_entry')
      .selectAll()
      .where('survey_id', '=', row.id)
      .where('workspace_id', '=', scope.workspaceId)
      .where('batch_id', 'is', null)
      .where('bundle', 'not in', [...v1.UNSELECTABLE_BUNDLES])
      .where((eb) => (on.length === 0 ? eb('picked', '=', 1) : eb.or([eb('picked', '=', 1), eb.and([eb('picked', 'is', null), eb('bundle', 'in', on)])])))
      .orderBy('seq')
      .execute()
  }

  async function sourceAt(scope: Scope, rootKey: string) {
    return (await folderSources(scope)).find((source) => source.root_key === rootKey)
  }

  /** 복사가 일어나는 방식인지: 고른 값, 없으면 이미 넣은 곳의 기본값, 그것도 없으면 폴더의 기본값(복사) */
  async function copies(scope: Scope, row: SurveyTable, storage: StorageChoice | 'default' | undefined): Promise<boolean> {
    if (storage === 'copy' || storage === 'reference') return storageModeOf(storage) === 'copied'
    const source = await sourceAt(scope, row.root_key)
    return source === undefined ? true : source.storage_default === 'copied'
  }

  async function estimateOf(scope: Scope, row: SurveyTable, storage: 'default' | StorageChoice, entries: readonly SurveyEntryTable[]): Promise<v1.EstimateResponse> {
    const files = entries.filter((entry) => entry.entry_kind === 'file')
    const repos = entries.length - files.length
    const bytes = files.reduce((sum, entry) => sum + n(entry.size_bytes), 0)
    const willCopy = await copies(scope, row, storage)
    // 복사 상한을 넘는 파일은 복사 방식에서도 위치만 기억합니다. 저장소 안의 파일 크기는 세지 않습니다.
    const copyBytes = willCopy ? files.reduce((sum, entry) => sum + (n(entry.size_bytes) <= DEFAULT_COPY_LIMIT_BYTES ? n(entry.size_bytes) : 0), 0) : 0
    const freeBytes = await freeBytesOf(services.home.root)
    return {
      storage,
      count: entries.length,
      bytes,
      repos,
      copyBytes,
      reposUnknown: storage === 'copy' && repos > 0,
      dataDir: services.home.root,
      freeBytes,
      // 복사할 것이 없으면(위치만 기억) 남은 공간을 따지지 않습니다.
      enough: copyBytes === 0 || freeBytes === null || copyBytes + FREE_SPACE_MARGIN_BYTES <= freeBytes,
    }
  }

  async function estimate(scope: Scope, surveyId: string, storage: 'default' | StorageChoice): Promise<v1.EstimateResponse> {
    const row = await doneSurvey(scope, surveyId)
    return estimateOf(scope, row, storage, await pickedEntries(scope, row))
  }

  // ───────────────────────────── 받기 ─────────────────────────────

  async function markHanded(scope: Scope, surveyId: SurveyId, seqs: readonly number[] | 'all', batchId: BatchId): Promise<void> {
    await store.write(async (trx) => {
      const base = () => trx.updateTable('survey_entry').set({ batch_id: batchId }).where('survey_id', '=', surveyId).where('workspace_id', '=', scope.workspaceId).where('batch_id', 'is', null)
      // 통째로 받기: 고를 수 없는 줄(임시·잠금·비밀 값 파일, 안을 보지 않은 폴더)은 받기로 넘긴 것이 아니므로 그대로 둡니다.
      if (seqs === 'all') await base().where('bundle', 'not in', [...v1.UNSELECTABLE_BUNDLES]).execute()
      else for (const part of chunked(seqs, KEY_CHUNK)) await base().where('seq', 'in', part).execute()
    })
  }

  const spaceShort = (copyBytes: number, freeBytes: number | null): RagdbError =>
    new RagdbError('conflict', `남은 공간이 모자랍니다: 복사하면 데이터 폴더에 약 ${copyBytes.toLocaleString('en-US')}바이트가 더 드는데 남은 공간은 ${(freeBytes ?? 0).toLocaleString('en-US')}바이트입니다. '위치만 기억' 방식으로 받거나 고른 것을 줄여 주세요.`)

  /** 통째로 받기에서 안으로 들어가지 않을 폴더: 살펴보기가 안을 보지 않은 폴더, 그리고 이미 따로 넣은 곳(저장소 등) */
  async function wholeSkipPaths(scope: Scope, row: SurveyTable): Promise<string[]> {
    const lines = await db
      .selectFrom('survey_entry')
      .select(['rel_path', 'entry_kind', 'batch_id'])
      .where('survey_id', '=', row.id)
      .where('workspace_id', '=', scope.workspaceId)
      .where((eb) => eb.or([eb('entry_kind', '=', 'chunk'), eb.and([eb('entry_kind', '=', 'repo'), eb('batch_id', 'is not', null)])]))
      .execute()
    const skip = new Set(lines.map((line) => line.rel_path).filter((rel) => rel !== ''))
    const prefix = `${row.root_key}/`
    for (const source of await folderSources(scope)) if (source.root_key.startsWith(prefix)) skip.add(source.root_key.slice(prefix.length))
    return [...skip]
  }

  /** 수집 경로 하나를 받기 시작합니다(지금의 받기 요청과 같은 검사: 훑는 중·받는 중이면 409) */
  async function startOne(scope: Scope, input: { path: string; kind?: 'git' }, options: IngestOptions, check: { space: boolean } = { space: false }, onStarted?: (batch: { batchId: BatchId }) => Promise<void>): Promise<{ batchId: BatchId; batchNo: number; sourceId: SourceId }> {
    const registered = await services.ingest.registerSource(scope, { path: input.path, ...(input.kind === undefined ? {} : { kind: input.kind }) })
    if (registered.status !== 'ok') throw registered.status === 'blocked' ? new RagdbError('conflict', `지금은 할 수 없습니다: ${registered.reason}`) : new RagdbError(registered.error.kind, registered.error.message)
    const sourceId = registered.value.sourceId
    if (guard.receiving.has(sourceId)) throw new RagdbError('conflict', '이 수집 경로는 지금 훑는 중입니다. 잠시 뒤에 다시 해 주세요.')
    guard.receiving.add(sourceId)
    try {
      const movingNo = await guard.movingBatchNoOf(scope, sourceId)
      if (movingNo !== null) throw new RagdbError('conflict', `이 수집 경로는 지금 받는 중입니다(묶음 #${movingNo}). 끝난 뒤에 다시 받을 수 있습니다.`)
      if (check.space) {
        // 살펴본 줄 수가 아니라 실제로 훑어서(읽기만) 보관소가 늘어날 양을 잽니다 — 안에 든 저장소, 살펴본 뒤에 커진 파일까지 셉니다.
        const previewed = await services.ingest.preview(scope, sourceId, options)
        if (previewed.status !== 'ok') throw previewed.status === 'blocked' ? new RagdbError('conflict', `지금은 할 수 없습니다: ${previewed.reason}`) : new RagdbError(previewed.error.kind, previewed.error.message)
        const extra = previewed.value.extraBytes
        const free = extra > 0 ? await freeBytesOf(services.home.root) : null
        if (extra > 0 && free !== null && extra + FREE_SPACE_MARGIN_BYTES > free) {
          // 이번에 새로 만든 수집 경로면 '넣은 곳'으로 남지 않게 뗍니다(받은 것이 없습니다).
          if (registered.value.created) {
            await store.write(async (trx) => {
              await trx.updateTable('source').set({ removed_at: clock.now() }).where('workspace_id', '=', scope.workspaceId).where('id', '=', sourceId).where('last_received_at', 'is', null).execute()
            })
          }
          throw spaceShort(extra, free)
        }
      }
      const scanned = await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, sourceId, options)
      if (scanned.status !== 'ok') throw scanned.status === 'blocked' ? new RagdbError('conflict', `지금은 할 수 없습니다: ${scanned.reason}`) : new RagdbError(scanned.error.kind, scanned.error.message)
      // 일꾼을 띄우기 전에 부릅니다: 띄우지 못해도 이 묶음의 표시(project-receive.ts)는 남습니다.
      await onStarted?.({ batchId: scanned.value.batchId })
      const started = await startWorkers(services, scope)
      if (started.status === 'failed') throw new RagdbError(started.error.kind, started.error.message)
      return { batchId: scanned.value.batchId, batchNo: scanned.value.batchNo, sourceId }
    } finally {
      guard.receiving.delete(sourceId)
    }
  }

  async function batchLabel(scope: Scope, batchId: BatchId): Promise<string> {
    return (await db.selectFrom('batch').select('label').where('workspace_id', '=', scope.workspaceId).where('id', '=', batchId).executeTakeFirst())?.label ?? ''
  }

  async function receive(scope: Scope, surveyId: string, body: v1.ReceiveSurveyBody): Promise<v1.ReceiveSurveyResponse> {
    const row = await doneSurvey(scope, surveyId)
    const mode = body.mode ?? 'picked'
    const options: IngestOptions = body.storage === undefined ? {} : { storage: body.storage }
    // 살펴본 뒤에 폴더가 링크로 바뀌었거나 없어졌으면 여기서 걸립니다.
    const rootAbs = await folderOf(row.root_path)
    const spaceError = (need: v1.EstimateResponse): RagdbError => spaceShort(need.copyBytes, need.freeBytes)

    if (mode === 'whole') {
      const left = await db
        .selectFrom('survey_entry')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('survey_id', '=', row.id)
        .where('workspace_id', '=', scope.workspaceId)
        .where('batch_id', 'is', null)
        .where('bundle', 'not in', [...v1.UNSELECTABLE_BUNDLES])
        .executeTakeFirst()
      if (n(left?.n) === 0) throw bad('받을 것이 남아 있지 않습니다.')
      // 한도에서 멈춘 살펴보기는 그 뒤에 무엇이 얼마나 있는지 모릅니다. 복사 방식으로는 통째로 받지 않습니다.
      if (n(row.truncated) === 1 && (await copies(scope, row, body.storage ?? 'default'))) {
        throw new RagdbError('conflict', "파일이 너무 많아 살펴보기가 도중에 멈춘 폴더입니다. 복사 방식으로는 통째로 받지 않습니다. '위치만 기억' 방식으로 받거나 더 안쪽 폴더를 살펴봐 주세요.")
      }
      // 통째로 받기도 살펴보기가 안을 보지 않은 폴더(캐시·휴지통·데이터 폴더 등)와 이미 따로 넣은 저장소 안으로는 들어가지 않습니다.
      const wholeOptions: IngestOptions = { ...options, skipPaths: await wholeSkipPaths(scope, row), skipDirNames: [...sv.SURVEY_PRUNED_DIRS] }
      // 용량은 살펴본 줄이 아니라 실제 훑기(읽기만)로 잽니다.
      const started = await startOne(scope, { path: rootAbs }, wholeOptions, { space: true })
      await markHanded(scope, row.id, 'all', started.batchId)
      const label = await batchLabel(scope, started.batchId)
      return { surveyId: row.id, batches: [{ ...started, kind: 'whole', label, count: null }], skipped: [] }
    }

    const entries = await pickedEntries(scope, row)
    if (entries.length === 0) throw bad('받을 것을 고르지 않았습니다. 무더기를 하나 이상 골라 주세요.')
    const need = await estimateOf(scope, row, body.storage ?? 'default', entries)
    if (need.copyBytes > 0 && !need.enough) throw spaceError(need)

    const batches: v1.StartedBatch[] = []
    const skipped: v1.ReceiveSurveyResponse['skipped'] = []
    const files = entries.filter((entry) => entry.entry_kind === 'file')
    const repos = entries.filter((entry) => entry.entry_kind === 'repo')

    if (files.length > 0) {
      // 대상만 고른 파일 목록으로 좁힙니다. 그 뒤는 지금의 받기 흐름(묶음·영수증·읽기·색인·분류) 그대로입니다.
      const started = await startOne(scope, { path: rootAbs }, { ...options, onlyPaths: files.map((entry) => entry.rel_path) })
      await markHanded(scope, row.id, files.map((entry) => n(entry.seq)), started.batchId)
      batches.push({ ...started, kind: 'files', label: await batchLabel(scope, started.batchId), count: files.length })
    }
    // 저장소마다 등록·훑기·묶음 시작이 이 요청 안에서 차례로 돕니다. 한 번에 시작하는 수를 묶어 둡니다(남은 것은 둔 것에 그대로 있습니다).
    const reposNow = repos.slice(0, MAX_REPOS_PER_RECEIVE)
    for (const repo of reposNow) {
      // 저장소는 파일 낱개가 아니라 저장소로 받습니다(저장소 넣기 흐름). 하나가 실패해도 나머지는 시작합니다.
      const label = `${repo.name} 저장소`
      try {
        const repoAbs = await folderOf(repo.rel_path === '' ? rootAbs : join(rootAbs, ...repo.rel_path.split('/')))
        // '모두 복사'를 골랐으면 저장소 안의 파일도 복사됩니다. 살펴보기는 저장소의 크기를 모르므로 여기서 실제로 재어 봅니다.
        const started = await startOne(scope, { path: repoAbs, kind: 'git' }, options, { space: body.storage === 'copy' })
        await markHanded(scope, row.id, [n(repo.seq)], started.batchId)
        batches.push({ ...started, kind: 'repo', label: (await batchLabel(scope, started.batchId)) || label, count: null })
      } catch (error) {
        skipped.push({ label, message: error instanceof Error ? error.message : String(error) })
      }
    }
    if (repos.length > reposNow.length) {
      skipped.push({ label: `저장소 ${repos.length - reposNow.length}개`, message: `한 번에 저장소 ${MAX_REPOS_PER_RECEIVE}개까지 시작합니다. 남은 저장소는 둔 것에 그대로 있습니다. 받기를 다시 눌러 주세요.` })
    }
    if (batches.length === 0 && skipped.length > 0) throw new RagdbError('conflict', `받기를 시작하지 못했습니다: ${skipped[0]?.message ?? ''}`)
    return { surveyId: row.id, batches, skipped }
  }

  // ───────────────────────────── 둔 것 목록 ─────────────────────────────

  async function list(scope: Scope, batchId: string | undefined): Promise<v1.SurveyListResponse> {
    await sweepStale(scope)
    let rows = await db.selectFrom('survey').selectAll().where('workspace_id', '=', scope.workspaceId).where('status', '=', 'done').orderBy('finished_at', 'desc').orderBy('id', 'desc').execute()
    if (batchId !== undefined) {
      const linked = await db.selectFrom('survey_entry').select('survey_id').distinct().where('workspace_id', '=', scope.workspaceId).where('batch_id', '=', batchId as BatchId).execute()
      const wanted = new Set<string>(linked.map((line) => line.survey_id))
      rows = rows.filter((row) => wanted.has(row.id))
    }
    const surveys: v1.SurveyListRow[] = []
    for (const row of rows) {
      const counted = await db
        .selectFrom('survey_entry')
        .select((eb) => [
          sql<number>`sum(case when batch_id is not null then 1 else 0 end)`.as('handed'),
          sql<number>`sum(case when batch_id is null and why <> ${ALREADY_RECEIVED} then 1 else 0 end)`.as('left_n'),
          sql<number>`sum(case when batch_id is null and why <> ${ALREADY_RECEIVED} then coalesce(size_bytes, 0) else 0 end)`.as('left_bytes'),
          eb.fn.countAll<number>().as('n'),
        ])
        .where('survey_id', '=', row.id)
        .executeTakeFirst()
      const left = { count: n(counted?.left_n), bytes: n(counted?.left_bytes) }
      // 둔 것이 없는 살펴보기는 목록에 내지 않습니다(묶음으로 찾을 때는 냅니다).
      if (left.count === 0 && batchId === undefined) continue
      surveys.push({ surveyId: row.id, label: await labelOf(scope, row), path: row.root_path, finishedAt: iso(row.finished_at ?? row.started_at) as string, total: n(counted?.n), handed: n(counted?.handed), left, verdict: (row.verdict ?? 'tidy') as v1.SurveyVerdict })
    }
    return { surveys }
  }

  return {
    sandbox,
    places,
    dirs,
    start,
    cancel,
    state: stateOf,
    entries: entriesOf,
    select,
    estimate,
    receive,
    list,
    // project-receive.ts 가 같은 검사와 같은 받기 흐름을 쓰려고 가져갑니다.
    folderOf,
    folderSources,
    insideSandbox,
    startOne,
    /** 도는 살펴보기가 끝날 때까지 기다립니다(서버를 닫을 때와 시험에서 씁니다) */
    async idle(): Promise<void> {
      for (const state of running.values()) {
        await state.done
      }
    },
    /** 도는 살펴보기를 모두 멈춥니다(서버를 닫을 때) */
    async stop(): Promise<void> {
      for (const state of running.values()) state.canceled = true
      for (const state of running.values()) await state.done
    },
  }
}
