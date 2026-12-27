/**
 * 「시작하기 › 프로젝트 만들기」의 받지 않은 저장소 — 목록, 묶으면서 받기, 받는 중 · 실패(형식은 contract 의 v1/starter.ts).
 *
 *   repos      끝난 살펴보기가 찾았고 아직 받지 않은 저장소. 장부만 읽습니다(디스크를 다시 보지 않음).
 *   receive    고른 저장소를 새 프로젝트를 범위로 받기 시작합니다. 새 흐름이 아니라 가려 받기의 startOne 을 저장소마다 부릅니다.
 *              처음 들어온 자료가 그 프로젝트에 이어지는 것은 받기의 규칙입니다(ingest 의 receive.ts).
 *   receives   그 실행이 시작한 묶음의 지금.
 *
 * 경로는 요청에서 받지 않습니다. 살펴본 줄의 번호로 장부에서 찾고, 시작하기 전에 살펴보기와 같은 경로 검사(folderOf)를 다시 합니다.
 * 시작한 묶음은 setting 에 표시로 남으므로(starter-links.ts) 서버를 껐다 켜도 같은 runId 로 이어집니다.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { v1, type BatchId, type ProductProjectId, type SurveyId } from '@ragdb/contract'
import { RagdbError, toRootKey, withProject, type Scope } from '@ragdb/core'
import { startWorkers, type Services } from '../main.ts'
import type { SurveyService } from './service.ts'
import { beginStarterRun, redoStarterBatch, starterMarksOf, writeStarterMark } from './starter-links.ts'

/** 이름으로 닿는 것은 화면이 고르므로, 잘려서 안 보이는 저장소가 없게 넉넉히 둡니다 */
export const SURVEY_REPOS_MAX = 1000
export const RECEIVE_TEXT = {
  already: '이미 받은 저장소입니다',
  nested: '다른 저장소의 안쪽에 있어 따로 받지 않습니다',
  goneRow: '그 사이 다시 살펴봐서 이 줄이 없어졌습니다. 다시 골라 주세요',
  goneFolder: '살펴본 뒤에 폴더가 없어졌거나 옮겨졌습니다',
  notRepo: '이제 git 저장소가 아닙니다. 다시 살펴봐 주세요',
  undone: '되돌려서 시작하지 않았습니다',
  reverted: '이 묶음은 되돌려졌습니다',
} as const

const BAD_BODY = '요청 본문의 값이 올바르지 않습니다: '

/** key 의 윗폴더 가운데 하나가 set 에 있는지 */
function insideAny(key: string, set: ReadonlySet<string>): boolean {
  for (let at = key.lastIndexOf('/'); at > 0; at = key.lastIndexOf('/', at - 1)) if (set.has(key.slice(0, at))) return true
  return false
}

function messageOf(error: unknown): string {
  if (error instanceof RagdbError && error.kind === 'not_found') return RECEIVE_TEXT.goneFolder
  const text = error instanceof Error ? error.message : String(error)
  return text.startsWith(BAD_BODY) ? text.slice(BAD_BODY.length) : text
}

export function createProjectReceive(deps: { services: Services; survey: Pick<SurveyService, 'folderOf' | 'folderSources' | 'insideSandbox' | 'startOne'>; /** 되돌렸던 묶음의 자료를 다시 이은 뒤. 맡을 묶음이 없어 문서 갈래 걸음을 따로 불러야 합니다 */ onRelinked?: (scope: Scope) => void }) {
  const { services, survey, onRelinked } = deps
  const { store, clock, jobs } = services
  const db = store.db

  /** 받기 요청은 한 번에 하나씩 합니다: 두 번 눌러 겹쳐 온 요청이 앞의 요청이 시작한 묶음을 보게 */
  let tail: Promise<unknown> = Promise.resolve()
  function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const next = tail.then(work)
    tail = next.catch(() => undefined)
    return next
  }

  async function projectOf(scope: Scope, id: string): Promise<{ id: ProductProjectId; isDefault: boolean }> {
    const row = await db.selectFrom('project').select(['id', 'is_default']).where('workspace_id', '=', scope.workspaceId).where('id', '=', id as ProductProjectId).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${id}`)
    return { id: row.id, isDefault: row.is_default === 1 }
  }

  /** 받은 자리의 열쇠: 받은 적이 있는(되돌리지 않은 묶음이 있는) 수집 경로의 뿌리와, 그 안에서 찾은 저장소의 뿌리 */
  async function receivedKeys(scope: Scope): Promise<{ all: Set<string>; repos: Set<string> }> {
    const batches = await db.selectFrom('batch').select('source_id').distinct().where('workspace_id', '=', scope.workspaceId).where('reverted_at', 'is', null).execute()
    const used = new Set<string>(batches.map((row) => row.source_id))
    const sources = new Map((await survey.folderSources(scope)).filter((source) => used.has(source.id)).map((source) => [source.id as string, source]))
    const roots = new Set<string>()
    for (const repo of await db.selectFrom('git_repo').select(['source_id', 'rel_root']).where('workspace_id', '=', scope.workspaceId).execute()) {
      const source = sources.get(repo.source_id)
      if (source !== undefined) roots.add(repo.rel_root === '' ? source.root_key : toRootKey(join(`${source.root_path}/`, repo.rel_root)))
    }
    return { all: new Set([...roots, ...[...sources.values()].map((source) => source.root_key)]), repos: roots }
  }

  const absOf = (rootPath: string, relPath: string): string => (relPath === '' ? rootPath : join(rootPath, ...relPath.split('/')))

  async function repos(scope: Scope): Promise<v1.SurveyReposResponse> {
    const surveys = await db.selectFrom('survey').select((eb) => eb.fn.countAll<number>().as('n')).where('workspace_id', '=', scope.workspaceId).where('status', '=', 'done').executeTakeFirst()
    const rows = await db
      .selectFrom('survey_entry as e')
      .innerJoin('survey as s', 's.id', 'e.survey_id')
      .select(['e.survey_id', 'e.seq', 'e.name', 'e.rel_path', 'e.batch_id', 's.root_path', 's.finished_at', 's.started_at'])
      .where('e.workspace_id', '=', scope.workspaceId)
      .where('s.status', '=', 'done')
      .where('e.entry_kind', '=', 'repo')
      .orderBy('s.finished_at', 'desc')
      .orderBy('s.id', 'desc')
      .orderBy('e.seq')
      .execute()
    const received = await receivedKeys(scope)
    const found = rows.map((row) => {
      const location = absOf(row.root_path, row.rel_path)
      return { row, location, key: toRootKey(location) }
    })
    const roots = new Set([...received.repos, ...found.map((one) => one.key)])
    const seen = new Set<string>()
    const out: v1.SurveyReposResponse['repos'] = []
    for (const { row, location, key } of found) {
      // 같은 자리를 여러 살펴보기가 찾았으면 가장 나중에 살펴본 줄 하나만 냅니다.
      if (row.batch_id !== null || seen.has(key) || received.all.has(key) || insideAny(key, roots) || !survey.insideSandbox(location)) continue
      seen.add(key)
      out.push({ surveyId: row.survey_id, seq: Number(row.seq), name: row.name, location, surveyedAt: new Date(Number(row.finished_at ?? row.started_at)).toISOString() })
    }
    out.sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.location.localeCompare(b.location, 'ko'))
    return { surveys: Number(surveys?.n ?? 0), repos: out.slice(0, SURVEY_REPOS_MAX), truncated: out.length > SURVEY_REPOS_MAX }
  }

  async function batchInfo(scope: Scope, batchId: BatchId) {
    return db
      .selectFrom('batch as b')
      .innerJoin('source as s', 's.id', 'b.source_id')
      .select(['b.id', 'b.no', 'b.label', 'b.source_id', 's.root_key'])
      .where('b.workspace_id', '=', scope.workspaceId)
      .where('b.id', '=', batchId)
      .executeTakeFirst()
  }

  async function receive(scope: Scope, id: string, body: v1.ProjectReceiveBody): Promise<v1.ProjectReceiveResponse> {
    const live = beginStarterRun(scope, id, body.runId)
    try {
      const project = await projectOf(scope, id)
      if (project.isDefault) throw new RagdbError('conflict', '기본 프로젝트로는 묶으면서 받지 않습니다. 넣기에서 받아 주세요.')
      return await oneAtATime(() => receiveNow(withProject(scope, project.id), project.id, body, live.run))
    } finally {
      live.end()
    }
  }

  async function receiveNow(scope: Scope, projectId: ProductProjectId, body: v1.ProjectReceiveBody, run: { undone: boolean }): Promise<v1.ProjectReceiveResponse> {
    const batches: v1.ProjectReceiveResponse['batches'] = []
    const skipped: v1.ProjectReceiveResponse['skipped'] = []
    const answer = async (ref: { surveyId: string; seq: number }, batchId: BatchId): Promise<void> => {
      const info = await batchInfo(scope, batchId)
      if (info !== undefined) batches.push({ ...ref, batchId: info.id, batchNo: Number(info.no), sourceId: info.source_id, label: info.label })
    }
    const refs = new Map(body.repos.map((ref) => [`${ref.surveyId} ${ref.seq}`, ref]))

    for (const ref of refs.values()) {
      const marks = await starterMarksOf(db, scope, projectId, body.runId)
      const own = marks.find((mark) => mark.surveyId === ref.surveyId && mark.seq === ref.seq)
      if (own !== undefined) {
        // 이미 시작한 것. 되돌린 뒤에 다시 보냈으면('같은 것을 다시 잇기') 받은 자료를 다시 잇습니다.
        if (own.undone) {
          await store.write(async (trx) => {
            if (!run.undone) await redoStarterBatch(trx, scope, own, clock.now())
          })
          onRelinked?.(scope)
        }
        await answer(ref, own.batchId)
        continue
      }

      const row = await db
        .selectFrom('survey_entry as e')
        .innerJoin('survey as s', 's.id', 'e.survey_id')
        .select(['e.name', 'e.rel_path', 'e.batch_id', 's.root_path'])
        .where('e.workspace_id', '=', scope.workspaceId)
        .where('e.survey_id', '=', ref.surveyId as SurveyId)
        .where('e.seq', '=', ref.seq)
        .where('e.entry_kind', '=', 'repo')
        .where('s.status', '=', 'done')
        .executeTakeFirst()
      const skip = (message: string): void => void skipped.push({ ...ref, label: row?.name ?? null, message })
      if (row === undefined) {
        skip(RECEIVE_TEXT.goneRow)
        continue
      }
      const key = toRootKey(absOf(row.root_path, row.rel_path))
      // 같은 폴더를 다른 살펴보기의 줄로 한 번 더 골랐으면 이 실행이 시작한 그 묶음입니다.
      let same: BatchId | null = null
      for (const mark of marks) if ((await batchInfo(scope, mark.batchId))?.root_key === key) same = mark.batchId
      if (same !== null) {
        await answer(ref, same)
        continue
      }
      const received = await receivedKeys(scope)
      if (row.batch_id !== null || received.all.has(key)) {
        skip(RECEIVE_TEXT.already)
        continue
      }
      if (insideAny(key, received.repos)) {
        skip(RECEIVE_TEXT.nested)
        continue
      }
      if (run.undone) {
        skip(RECEIVE_TEXT.undone)
        continue
      }

      let started: BatchId | null = null
      try {
        const abs = await survey.folderOf(absOf(await survey.folderOf(row.root_path), row.rel_path))
        if (!existsSync(join(abs, '.git'))) {
          skip(RECEIVE_TEXT.notRepo)
          continue
        }
        await survey.startOne(scope, { path: abs, kind: 'git' }, {}, { space: false }, async (batch) => {
          await store.write(async (trx) => {
            await writeStarterMark(trx, scope, { batchId: batch.batchId, projectId, runId: body.runId, surveyId: ref.surveyId, seq: ref.seq }, run, clock.now())
            await trx.updateTable('survey_entry').set({ batch_id: batch.batchId }).where('workspace_id', '=', scope.workspaceId).where('survey_id', '=', ref.surveyId as SurveyId).where('seq', '=', ref.seq).where('batch_id', 'is', null).execute()
          })
          started = batch.batchId
        })
      } catch (error) {
        // 묶음을 적은 뒤의 실패(일꾼을 띄우지 못함)는 시작한 것으로 치고 아래에서 한 번 더 띄워 봅니다.
        if (started === null) {
          skip(messageOf(error))
          continue
        }
      }
      if (started !== null) await answer(ref, started)
    }

    if (batches.length > 0) {
      const workers = await startWorkers(services, scope)
      if (workers.status === 'failed') throw new RagdbError(workers.error.kind, workers.error.message)
    }
    return { projectId, batches, skipped }
  }

  /** 끝나지 않았는데 기다리거나 도는 작업이 없으면 멈춘 것입니다(/status 의 jobs.active 와 같은 뜻) */
  async function stateOf(scope: Scope, batch: { id: BatchId; status: string; finished_at: number | null }, counts: { received: number; unread: number }): Promise<{ state: v1.ProjectReceiveState; message: string | null }> {
    if (batch.status === 'reverted') return { state: 'failed', message: RECEIVE_TEXT.reverted }
    if (batch.finished_at !== null) {
      if (counts.received === 0 && counts.unread > 0) return { state: 'failed', message: `파일을 하나도 읽지 못했습니다(${counts.unread}개). 폴더가 옮겨졌거나 권한이 없을 수 있습니다` }
      return { state: 'done', message: null }
    }
    const progress = await jobs.queue.progress(scope, batch.id)
    if (progress.status !== 'ok' || progress.value.queued + progress.value.leased > 0) return { state: 'receiving', message: null }
    // 앞의 두 조회 사이에 막 끝났을 수 있습니다.
    const again = await db.selectFrom('batch').select('finished_at').where('id', '=', batch.id).executeTakeFirst()
    if (again !== undefined && again.finished_at !== null) return { state: 'done', message: null }
    const job = await db
      .selectFrom('job')
      .select(['error_message', 'blocked_reason'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('batch_id', '=', batch.id)
      .where('status', 'in', ['failed', 'blocked'])
      .orderBy('updated_at', 'desc')
      .limit(1)
      .executeTakeFirst()
    const why = job?.blocked_reason ?? job?.error_message ?? null
    return { state: 'failed', message: why === null ? '받기가 도중에 멈췄습니다' : `받기가 도중에 멈췄습니다: ${why}` }
  }

  async function receives(scope: Scope, id: string, runId: string): Promise<v1.ProjectReceivesResponse> {
    const project = await projectOf(scope, id)
    const rows: v1.ProjectReceivesResponse['rows'] = []
    for (const mark of await starterMarksOf(db, scope, project.id, runId)) {
      const batch = await db.selectFrom('batch').select(['id', 'no', 'label', 'source_id', 'status', 'finished_at']).where('workspace_id', '=', scope.workspaceId).where('id', '=', mark.batchId).executeTakeFirst()
      if (batch === undefined) continue
      const counted = await db.selectFrom('batch_entry').select(['outcome', 'reason', (eb) => eb.fn.countAll<number>().as('n')]).where('workspace_id', '=', scope.workspaceId).where('batch_id', '=', batch.id).groupBy(['outcome', 'reason']).execute()
      const n = (outcome: string): number => counted.filter((line) => line.outcome === outcome).reduce((sum, line) => sum + Number(line.n), 0)
      const received = n('received') + n('already_had')
      rows.push({
        surveyId: mark.surveyId,
        seq: mark.seq,
        batchId: batch.id,
        batchNo: Number(batch.no),
        sourceId: batch.source_id,
        label: batch.label,
        ...(await stateOf(scope, batch, { received, unread: n('not_received') })),
        received,
        total: batch.status === 'scanning' ? null : received + n('pending'),
        // 링크는 일부러 따라가지 않은 것이라 못 읽은 파일로 세지 않습니다.
        unread: counted.filter((line) => line.outcome === 'not_received' && line.reason !== 'link').reduce((sum, line) => sum + Number(line.n), 0),
        undone: mark.undone,
      })
    }
    rows.sort((a, b) => a.batchNo - b.batchNo)
    return { projectId: project.id, rows }
  }

  return { repos, receive, receives }
}
