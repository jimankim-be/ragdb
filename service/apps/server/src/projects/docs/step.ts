/**
 * 문서 갈래 걸음 — 문서를 읽고(look.ts), 갈래가 확실한 문서를 알아서 나누고, 고친 날을 묻습니다. 일꾼에서 돕니다.
 *
 *   withDocKindSync(handlers, deps)  finish_batch 가 묶음을 닫으면 doc_kind_sync 작업 하나를 잇습니다.
 *   doc_kind_sync                    정해진 시간만큼 하고 남으면 다음 차례를 잇습니다. 작업 공간마다 한 줄기만 돕니다.
 *   resumeDocKinds(deps, scope)      맡은 작업이 없으면 하나 넣습니다(resume.ts 가 부릅니다).
 *
 * 차례: 읽기 → 프로젝트마다 나누기 → 고친 날. 모두 읽은 뒤에 나눕니다. 되돌아온 우리 문서인지는 다른 문서까지 읽어야 알기 때문입니다.
 * 알아서 하는 일은 줄을 더하는 것까지입니다. 있는 줄은 고치지도 지우지도 않습니다.
 */
import type { ProductProjectId } from '@ragdb/contract'
import { withProject, type Clock, type Extractor, type JobHandler, type JobOutcome, type JobQueue, type NewJob, type Scope } from '@ragdb/core'
import type { RepoReader } from '@ragdb/ingest'
import { num, visibleItems, type Store } from '@ragdb/store'
import { DOC_KIND_SYNC_KIND, isReceiving } from './busy.ts'
import { dateRepo, LOOK_ROUND, lookAt, undatedRepos, unreadDocs } from './look.ts'
import { readProjectDocs } from './read.ts'

type Db = Store['db']

const BUDGET_MS = 10_000
const MAX_ROUNDS = 2_000
const WAIT_MS = 3_000
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000]
const WRITE_CHUNK = 200
/** 프로젝트를 다 본 뒤의 자리. 고친 날만 남았습니다 */
const AFTER_PROJECTS = '~'

export interface DocKindDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
  repoReader: Pick<RepoReader, 'commitDates'>
}

export interface DocKindRound {
  looked: number
  sorted: number
  /** 고친 날을 물은 저장소 수 */
  dated: number
  /** 남은 것이 있으면 다음에 볼 자리(after), 다 했으면 null */
  next: { after: string | null } | null
}

/** 한 프로젝트의 확실한 문서를 나눕니다. 나눈 수를 돌려줍니다 */
export async function sortProject(deps: Pick<DocKindDeps, 'store' | 'clock'>, scope: Scope): Promise<number> {
  const { store, clock } = deps
  const projectId = scope.projectId
  const read = await readProjectDocs(store.db, scope, 'all')
  if (read === null || projectId === null) return 0
  const ws = scope.workspaceId
  const { type } = read.space

  if (type === 'dev' && (await store.db.selectFrom('project_space').select('type').where('project_id', '=', projectId).executeTakeFirst()) === undefined) {
    // 저장소가 있는 프로젝트의 형식을 고정합니다. 그 사이 사람이 정했거나 프로젝트가 지워졌으면 두고 갑니다.
    await store.write(async (trx) => {
      if ((await trx.selectFrom('project').select('id').where('workspace_id', '=', ws).where('id', '=', projectId).executeTakeFirst()) === undefined) return
      await trx.insertInto('project_space').values({ project_id: projectId, workspace_id: ws, type, type_by: 'rule', ask_all: 0, kinds_json: '{}', updated_at: clock.now(), member_id: null }).onConflict((oc) => oc.column('project_id').doNothing()).execute()
    })
  }

  // 메일이 저장소보다 먼저 들어오면 되돌아온 우리 문서를 알아볼 수 없습니다. 받는 중이면 묶음이 닫힌 뒤의 걸음에 맡깁니다.
  const isWaiting = read.docs.some((doc) => doc.ready && doc.suggestion?.clue === 'mail-outside') && (await isReceiving(store.db, scope))
  const ready = read.docs.filter((doc) => doc.ready && !(isWaiting && doc.suggestion?.clue === 'mail-outside'))
  let sorted = 0
  for (let at = 0; at < ready.length; at += WRITE_CHUNK) {
    const part = ready.slice(at, at + WRITE_CHUNK)
    const ids = part.map((doc) => doc.itemId)
    sorted += await store.write(async (trx) => {
      // 읽은 뒤에 바뀌었을 수 있는 것을 다시 봅니다: 스위치와 형식, 아직 이 프로젝트에 있는지, 그 사이 정했는지.
      const space = await trx.selectFrom('project_space').select(['type', 'ask_all']).where('project_id', '=', projectId).executeTakeFirst()
      if (space !== undefined && (space.ask_all === 1 || space.type !== type)) return 0
      const linked = new Set((await visibleItems(trx, scope).select('i.id').where('i.id', 'in', ids).execute()).map((row) => row.id))
      const taken = new Set((await trx.selectFrom('project_doc_kind').select(['item_id', 'state', 'decided_by']).where('project_id', '=', projectId).where('item_id', 'in', ids).execute()).filter((row) => row.state === 'yes' || row.decided_by === 'member').map((row) => row.item_id))
      const now = clock.now()
      let count = 0
      for (const doc of part) {
        if (doc.suggestion === null || !linked.has(doc.itemId) || taken.has(doc.itemId)) continue
        const added = await trx
          .insertInto('project_doc_kind')
          .values({ workspace_id: ws, project_id: projectId, item_id: doc.itemId, kind: doc.suggestion.kind, state: 'yes', decided_by: 'rule', clue: doc.suggestion.clue, auto_at: now, change_id: null, decided_at: now, member_id: null, prev_state: null, prev_by: null, prev_clue: null })
          .onConflict((oc) => oc.columns(['project_id', 'item_id', 'kind']).doNothing())
          .executeTakeFirst()
        count += num(added.numInsertedOrUpdatedRows ?? 0)
      }
      return count
    })
  }
  return sorted
}

/** 정해진 시간만큼 합니다. 적어도 한 덩이(문서 몇십 개, 프로젝트 하나, 저장소 하나)는 하므로 늘 나아갑니다 */
export async function syncDocKinds(deps: DocKindDeps, scope: Scope, options: { budgetMs: number; after?: string | null }): Promise<DocKindRound> {
  const { store, clock } = deps
  const db = store.db
  const all = withProject(scope, null)
  const until = clock.now() + options.budgetMs
  const round: DocKindRound = { looked: 0, sorted: 0, dated: 0, next: null }

  const unread = await unreadDocs(db, all)
  while (round.looked < unread.length) {
    const part = unread.slice(round.looked, round.looked + LOOK_ROUND)
    await lookAt(deps, all, part)
    round.looked += part.length
    if (round.looked < unread.length && clock.now() >= until) return { ...round, next: { after: null } }
  }

  // 새로 읽은 것이 있으면 이미 본 프로젝트의 것일 수 있으므로 처음부터 다시 봅니다.
  let after = round.looked > 0 ? null : (options.after ?? null)
  if (round.looked > 0 && clock.now() >= until) return { ...round, next: { after } }
  const projects = after === AFTER_PROJECTS ? [] : await db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('is_default', '=', 0).where('id', '>', (after ?? '') as ProductProjectId).orderBy('id').execute()
  for (const project of projects) {
    round.sorted += await sortProject(deps, withProject(scope, project.id))
    after = project.id
    if (clock.now() >= until) return { ...round, next: { after } }
  }

  const repos = await undatedRepos(db, all)
  for (const repo of repos) {
    await dateRepo(deps, all, repo)
    round.dated += 1
    if (round.dated < repos.length && clock.now() >= until) return { ...round, next: { after: AFTER_PROJECTS } }
  }
  return round
}

// ───────────────────────────── 작업 ─────────────────────────────

interface Strand {
  /** 지금 돌고 있음 */
  running: boolean
  /** 처음부터 볼 작업이 곧 돌 차례임. 하던 데서 이어 볼 작업은 치지 않습니다(이미 지나온 프로젝트를 다시 보지 않으므로) */
  fresh: boolean
}

async function strandOf(db: Db, scope: Scope, now: number, exceptJobId: string | null): Promise<Strand> {
  const rows = await db.selectFrom('job').select(['id', 'status', 'run_after', 'payload_json']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', DOC_KIND_SYNC_KIND).where('status', 'in', ['leased', 'queued']).execute()
  const others = rows.filter((row) => row.id !== exceptJobId && (row.status === 'leased' || num(row.run_after) <= now))
  return {
    running: others.some((row) => row.status === 'leased'),
    fresh: others.some((row) => row.status === 'queued' && typeof (JSON.parse(row.payload_json) as { after?: unknown }).after !== 'string'),
  }
}

function docKindJob(seed: string, round: number, more: { after?: string | null; runAfter?: number; failures?: number } = {}): NewJob {
  return {
    kind: DOC_KIND_SYNC_KIND,
    payload: { seed, round, ...(more.after == null ? {} : { after: more.after }), ...(more.failures === undefined ? {} : { failures: more.failures }) },
    ...(more.runAfter === undefined ? {} : { runAfter: more.runAfter }),
    batchId: null,
    dedupeKey: `${DOC_KIND_SYNC_KIND}:${seed}:${round}`,
    // 어긋남(0)보다 먼저 합니다. 첫 견주기는 오래 걸리고, 갈래는 그것에 기대지 않습니다.
    priority: 1,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 2,
    timeoutMs: 5 * 60_000,
  }
}

export function withDocKindSync(handlers: Record<string, JobHandler>, deps: DocKindDeps & { sync?: typeof syncDocKinds }): Record<string, JobHandler> {
  const { clock } = deps
  const sync = deps.sync ?? syncDocKinds
  const finish = handlers.finish_batch

  const wrappedFinish: JobHandler = async (context, job): Promise<JobOutcome> => {
    if (finish === undefined) return { status: 'failed', error: { kind: 'internal', message: 'finish_batch 처리기가 없습니다' }, retryable: false }
    const outcome = await finish(context, job)
    const result = outcome.status === 'done' ? outcome.result : undefined
    const closed = typeof result === 'object' && result !== null && !Array.isArray(result) && result.closed === true
    if (outcome.status !== 'done' || !closed) return outcome
    const seed = typeof job.payload.batchId === 'string' ? job.payload.batchId : job.id
    return { ...outcome, next: [...(outcome.next ?? []), docKindJob(seed, 0)] }
  }

  const docKindSync: JobHandler = async (context, job): Promise<JobOutcome> => {
    const seed = typeof job.payload.seed === 'string' ? job.payload.seed : job.id
    const round = typeof job.payload.round === 'number' ? job.payload.round : 0
    const failures = typeof job.payload.failures === 'number' ? job.payload.failures : 0
    const after = typeof job.payload.after === 'string' ? job.payload.after : null
    const other = await strandOf(deps.store.db, context.scope, clock.now(), job.id)
    // 처음부터 볼 작업이 기다리면 거기에 맡깁니다. 돌고 있는 것은 이 묶음이 닫히기 전에 셌을 수 있어 조금 뒤에 다시 봅니다.
    if (other.fresh) return { status: 'done', result: { joined: true } }
    if (other.running) return { status: 'done', result: { waited: true }, next: round < MAX_ROUNDS ? [docKindJob(seed, round + 1, { after, runAfter: clock.now() + WAIT_MS, failures })] : [] }

    let done: DocKindRound
    try {
      done = await sync(deps, context.scope, { budgetMs: BUDGET_MS, after })
    } catch (error) {
      const wait = RETRY_MS[failures]
      if (wait === undefined) throw error
      console.error(`문서를 갈래로 나누다 멈췄습니다. ${Math.round(wait / 1000)}초 뒤에 다시 합니다(${failures + 1}번째): ${error instanceof Error ? error.message : String(error)}`)
      return { status: 'done', result: { retryLater: true }, next: [docKindJob(seed, round + 1, { after, runAfter: clock.now() + wait, failures: failures + 1 })] }
    }
    const next = done.next !== null && round < MAX_ROUNDS ? [docKindJob(seed, round + 1, { after: done.next.after })] : []
    return { status: 'done', result: { looked: done.looked, sorted: done.sorted, dated: done.dated }, next }
  }

  return { ...handlers, finish_batch: wrappedFinish, [DOC_KIND_SYNC_KIND]: docKindSync }
}

/** 사용자가 만든 프로젝트가 있고, 처음부터 볼 작업이 기다리고 있지 않으면 하나 넣습니다. 넣었으면 true — 부른 쪽이 일꾼을 띄웁니다 */
export async function resumeDocKinds(deps: { db: Db; queue: Pick<JobQueue, 'enqueue'>; clock: Clock }, scope: Scope): Promise<boolean> {
  const project = await deps.db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('is_default', '=', 0).limit(1).executeTakeFirst()
  if (project === undefined || (await strandOf(deps.db, scope, deps.clock.now(), null)).fresh) return false
  const added = await deps.queue.enqueue(scope, [docKindJob(`resume-${deps.clock.now()}`, 0)])
  return added.status === 'ok' && added.value.enqueued > 0
}
