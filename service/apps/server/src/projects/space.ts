/**
 * 프로젝트 공간의 조회 — 한눈에 · 저장소 · 빠진 것의 목록 · 홈의 할 일. 모두 읽기만 하고 장부에 쓰지 않습니다.
 * scope 는 주소의 프로젝트로 정한 범위입니다. 응답의 원본은 @ragdb/contract 의 v1/projects.ts 입니다.
 */
import type { ItemId, ProductProjectId, v1 } from '@ragdb/contract'
import { withProject, type Extractor, type Scope } from '@ragdb/core'
import { bodyVisibleItems, num, numOrNull, visibleItems, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { contentGroups, freshTotal } from '../classify/contents.ts'
import type { Drift } from '../drift/drift.ts'
import { areDocsBusy } from './docs/busy.ts'
import { readProjectDocs, tallyDocs, type ProjectDocs } from './docs/read.ts'
import { kindCounts } from './guide.ts'
import { loadWorkspaceNames, missingList, missingSummary, needsApiDoc, projectNames, repoNames, type NamesMemo } from './missing.ts'
import { firstParagraph } from './readme.ts'
import { repoFacts, writtenApiCounts } from './repo-facts.ts'
import { copiesOf, inProject, siblingsOf } from './repo-links.ts'
import { hasSections, sectionOf } from './section.ts'

const DRIFT_ROWS_MAX = 50
/** 프로젝트 요약(classify/service.ts 의 PROJECT_REPO_LIMIT)과 같은 수여야 화면에서 뺄 수 없는 저장소가 생기지 않습니다 */
const REPOS_MAX = 200
/** 이 프로젝트만 붙인 Claude 의 자취를 찾으려고 뒤져 보는 전송 기록의 수(최근 것부터) */
const EGRESS_LOOK_MAX = 5000
const TODO_ROWS_MAX = 5

export interface ProjectSpaceDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  drift: Pick<Drift, 'digest' | 'digestRepos' | 'pending'>
  /** 문서와 코드의 글에서 뽑아 둔 것(missing.ts). 주지 않으면 부를 때마다 다시 읽습니다 */
  memo?: NamesMemo
}

const iso = (millis: number | null): string | null => (millis === null || millis <= 0 ? null : new Date(millis).toISOString())

async function isDefaultProject(db: Store['db'], scope: Scope, projectId: string): Promise<boolean> {
  return (await db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('id', '=', projectId as ProductProjectId).where('is_default', '=', 1).executeTakeFirst()) !== undefined
}

/** 이 범위의 자료를 마지막으로 견준 때. 살피지 않은 자료만 있으면 null */
async function lastChecked(db: Store['db'], scope: Scope): Promise<number | null> {
  const row = await visibleItems(db, scope)
    .innerJoin('drift_scan as ds', (join) => join.onRef('ds.item_id', '=', 'i.id').onRef('ds.workspace_id', '=', 'i.workspace_id').on('ds.role', 'in', ['code', 'doc', 'resolve']))
    .where('i.id', 'in', inProject(db, scope))
    .select((eb) => eb.fn.max('ds.scanned_at').as('at'))
    .executeTakeFirst()
  return numOrNull(row?.at ?? null)
}

/** 이어진 자료의 저장소(훑은 때)와 폴더(받은 때) 가운데 가장 늦은 것 */
async function lastReceived(db: Store['db'], scope: Scope): Promise<number | null> {
  const rows = await visibleItems(db, scope)
    .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'i.source_id').onRef('s.workspace_id', '=', 'i.workspace_id'))
    .leftJoin('git_repo as g', (join) => join.onRef('g.id', '=', 'i.repo_id').onRef('g.workspace_id', '=', 'i.workspace_id'))
    .select(['i.repo_id', 'g.updated_at', 's.last_received_at'])
    .where('i.id', 'in', inProject(db, scope))
    .distinct()
    .execute()
  const times = rows.map((row) => numOrNull(row.repo_id === null ? row.last_received_at : row.updated_at) ?? 0)
  const at = times.reduce((most, one) => Math.max(most, one), 0)
  return at === 0 ? null : at
}

/** 이 프로젝트만 붙인 Claude 가 마지막으로 읽어 간 때. 요청의 맨 앞에 프로젝트 번호가 적힙니다(mcp/tools.ts 의 requestOf). 찾은 낱말에 번호를 적은 것과 헷갈리지 않습니다 */
async function lastReadAt(db: Store['db'], scope: Scope, projectId: string): Promise<number | null> {
  const mark = `{"projectId":${JSON.stringify(projectId)}`
  const recent = db.selectFrom('egress_log').select(['at', 'channel', 'outcome', 'request_json']).where('workspace_id', '=', scope.workspaceId).orderBy('at', 'desc').limit(EGRESS_LOOK_MAX)
  const row = await db
    .selectFrom(recent.as('e'))
    .select((eb) => eb.fn.max('e.at').as('at'))
    .where('e.channel', '=', 'mcp')
    .where('e.outcome', '=', 'sent')
    .where(sql<string>`substr(e.request_json, 1, ${mark.length})`, '=', mark)
    .executeTakeFirst()
  return numOrNull(row?.at ?? null)
}

export async function projectOverview(deps: ProjectSpaceDeps, scope: Scope, projectId: string): Promise<v1.ProjectOverviewResponse> {
  const db = deps.store.db
  const repos = await visibleItems(db, scope).select((eb) => eb.fn.count<number>('i.repo_id').distinct().as('n')).executeTakeFirst()
  const found = await readProjectDocs(db, scope, 'all')
  const counts = await kindCounts(visibleItems(db, scope), found?.docs ?? null)
  // 안내문(guide.ts)이 적는 수와 같은 조건입니다.
  const given = await kindCounts(bodyVisibleItems(db, scope).where('i.vanished_at', 'is', null), found?.docs.filter((doc) => doc.bodyVisible && !doc.vanished) ?? null)
  const vanished = num((await visibleItems(db, scope).select((eb) => eb.fn.countAll<number>().as('n')).where('i.vanished_at', 'is not', null).executeTakeFirst())?.n)
  const sum = (one: { docs: number; code: number; other: number }): number => one.docs + one.code + one.other
  const fresh = freshTotal(await contentGroups(db, scope, projectId as ProductProjectId))
  // 남은 수를 먼저 셉니다. 뒤에서 도는 견주기가 두 조회 사이에 끝나면, 덜 센 어긋남에 '남은 것 0'이 붙어 다 본 것처럼 보입니다.
  const pending = await deps.drift.pending(scope)
  const digest = await deps.drift.digest(scope)
  const shown = digest.rows.slice(0, DRIFT_ROWS_MAX)
  const about = new Map<string, { file_name: string; display_path: string; repo_name: string | null; section: string | null }>()
  if (shown.length > 0) {
    const rows = await bodyVisibleItems(db, scope)
      .leftJoin('git_repo as g', (join) => join.onRef('g.id', '=', 'i.repo_id').onRef('g.workspace_id', '=', 'i.workspace_id'))
      .leftJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'i.file_name', 'i.display_path', 'i.extension', 'r.sha256', 'g.name as repo_name'])
      .where('i.id', 'in', shown.map((row) => row.itemId as ItemId))
      .execute()
    // 절 제목은 내보일 줄에 대해서만 읽어 낸 글에서 뽑습니다.
    const lineOf = new Map(shown.map((row) => [row.itemId, row.findings[0]?.line]))
    await Promise.all(
      rows.map(async (row) => {
        const line = lineOf.get(row.id)
        const read = line === undefined || row.sha256 === null || !hasSections(row.extension) ? null : await deps.extractor.readText(scope, row.sha256)
        about.set(row.id, { ...row, section: line !== undefined && read?.status === 'ok' ? sectionOf(read.value.text, line) : null })
      }),
    )
  }
  const names = (await isDefaultProject(db, scope, projectId)) ? null : await projectNames(deps, scope, pending)
  const missing = names === null ? null : missingSummary(names)
  const docs = found === null ? null : await overviewDocs(db, scope, found, names !== null && needsApiDoc(names))
  const [checkedAt, receivedAt, readAt] = [await lastChecked(db, scope), await lastReceived(db, scope), iso(await lastReadAt(db, scope, projectId))]
  return {
    projectId,
    counts: { repos: num(repos?.n), ...counts },
    vanished,
    held: Math.max(0, sum(counts) - vanished - sum(given)),
    given,
    fresh,
    drift: {
      pending,
      docs: digest.docs,
      findings: digest.findings,
      high: digest.high,
      stale: digest.stale,
      unsure: digest.unsure,
      unsureDocs: digest.unsureDocs,
      rows: shown.flatMap((row) => {
        const item = about.get(row.itemId)
        // 두 조회 사이에 격리되거나 빠진 자료는 내지 않습니다.
        if (item === undefined) return []
        const first = row.findings[0]
        return [
          {
            itemId: row.itemId,
            fileName: item.file_name,
            path: item.display_path,
            repoName: item.repo_name,
            open: row.open,
            high: row.high,
            first: first === undefined ? null : { name: first.name, line: first.line, status: first.status, confidence: first.confidence, section: item.section },
            staleDays: row.staleDays,
          },
        ]
      }),
      truncated: digest.docs > DRIFT_ROWS_MAX,
    },
    checkedAt: iso(checkedAt),
    receivedAt: iso(receivedAt),
    missing,
    lastRead: readAt === null ? null : { at: readAt },
    docs,
  }
}

/** 읽을 것이 남았는데 맡은 일이 없는가. 받는 중인 묶음이 있으면 닫힐 때 작업이 이어지므로 멈춘 것이 아닙니다 */
export async function docsStalled(db: Store['db'], scope: Scope, reading: number): Promise<boolean> {
  return reading > 0 && !(await areDocsBusy(db, scope))
}

/** 한눈에의 문서 칸. 문서 탭과 같은 readProjectDocs · tallyDocs 에서 셉니다 */
async function overviewDocs(db: Store['db'], scope: Scope, read: ProjectDocs, needsApi: boolean): Promise<v1.OverviewDocs> {
  const tally = tallyDocs(read, { needsApi })
  return {
    total: tally.total,
    type: read.space.type,
    kinds: tally.kinds,
    none: tally.none,
    other: tally.other,
    reading: tally.reading,
    stalled: await docsStalled(db, scope, tally.reading),
    groups: { count: tally.groups.length, docs: tally.groups.reduce((sum, group) => sum + group.docs.length, 0) },
    auto: { count: tally.auto.count, lastAt: tally.auto.lastAt },
    empty: tally.empty,
  }
}

export async function projectRepos(deps: ProjectSpaceDeps, scope: Scope, projectId: string): Promise<v1.ProjectReposResponse> {
  const db = deps.store.db
  const all = await repoFacts(db, scope)
  const repos = all.slice(0, REPOS_MAX)

  const pending = await deps.drift.pending(scope)
  const written = await writtenApiCounts(db, scope)
  const names = await projectNames(deps, scope, pending)
  const registered = new Map<string, number>()
  for (const one of names.apis) if (one.repoId !== null) registered.set(one.repoId, (registered.get(one.repoId) ?? 0) + 1)
  const sources = new Map(
    (
      await db
        .selectFrom('git_repo as g')
        .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
        .select(['g.id', 'g.source_id', 'g.rel_root'])
        .where('g.workspace_id', '=', scope.workspaceId)
        .where('s.removed_at', 'is', null)
        .execute()
    ).map((row) => [row.id as string, { id: row.source_id as string, scope: row.rel_root === '' || row.rel_root === '.' ? null : row.rel_root }]),
  )
  const contents = await contentGroups(db, scope, projectId as ProductProjectId)

  const driftDocs = await deps.drift.digestRepos(scope)

  const readmeIds = repos.flatMap((repo) => (repo.readmeItemId === null ? [] : [repo.readmeItemId]))
  const excerpts = new Map<string, string>()
  if (readmeIds.length > 0) {
    const rows = await bodyVisibleItems(db, scope)
      .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'r.sha256'])
      .where('i.id', 'in', readmeIds)
      .execute()
    for (const row of rows) {
      const read = await deps.extractor.readText(scope, row.sha256)
      const excerpt = read.status === 'ok' ? firstParagraph(read.value.text) : null
      if (excerpt !== null) excerpts.set(row.id, excerpt)
    }
  }

  return {
    projectId,
    repos: repos.map((repo) => {
      const excerpt = repo.readmeItemId === null ? undefined : excerpts.get(repo.readmeItemId)
      return {
        id: repo.id,
        name: repo.name,
        label: repo.label,
        sourceName: repo.sourceName,
        location: repo.location,
        remoteUrl: repo.remoteUrl,
        provider: repo.provider,
        branch: repo.branch,
        headCommit: repo.headCommit,
        lastCommitAt: iso(repo.lastCommitAt),
        seenAt: iso(repo.seenAt) ?? new Date(0).toISOString(),
        files: repo.files,
        vanished: repo.vanished,
        fresh: contents.get(repo.id)?.fresh ?? 0,
        languages: repo.languages,
        manifests: repo.manifests,
        folders: repo.folders,
        readme: repo.readmeItemId === null || excerpt === undefined ? null : { itemId: repo.readmeItemId, excerpt },
        apis: registered.get(repo.id) ?? written.get(repo.id) ?? 0,
        driftDocs: driftDocs.get(repo.id) ?? 0,
        docs: names.docsOf.get(repo.id) ?? 0,
        // 뗀 수집 경로는 다시 받을 수 없으므로 자리를 주지 않습니다.
        ...(sources.has(repo.id) ? { source: sources.get(repo.id) } : {}),
        copies: copiesOf(names.places, repo.id),
      }
    }),
    truncated: all.length > REPOS_MAX,
    pending: pending > 0,
    siblings: siblingsOf(names.places),
  }
}

/** 한눈에의 '빠진 것' 한 줄이 센 것의 목록. 기본 프로젝트는 세지 않으므로 늘 비어 있습니다 */
export async function projectMissing(deps: ProjectSpaceDeps, scope: Scope, projectId: string, kind: v1.ProjectMissingQuery['kind']): Promise<v1.ProjectMissingResponse> {
  if (await isDefaultProject(deps.store.db, scope, projectId)) return { projectId, kind, state: 'ready', total: 0, rows: [], truncated: false }
  return { projectId, ...missingList(await projectNames(deps, scope, await deps.drift.pending(scope)), kind) }
}

/** 저장소 한 장의 주소와 환경 변수. 이 프로젝트에 이어지지 않은 저장소면 null */
export async function projectRepoNames(deps: ProjectSpaceDeps, scope: Scope, projectId: string, repoId: string): Promise<v1.ProjectRepoNamesResponse | null> {
  const names = await projectNames(deps, scope, await deps.drift.pending(scope))
  if (!names.places.some((place) => place.id === repoId && place.linked)) return null
  return { projectId, repoId, ...repoNames(names, repoId) }
}

/** 장부에 무엇이든 적히면 달라지는 표시: 이 연결이 바꾼 줄의 수와, 다른 연결(명령줄)이 바꾼 때 */
async function ledgerStamp(db: Store['db']): Promise<string> {
  const mine = await sql<{ n: number }>`select total_changes() as n`.execute(db)
  const others = await sql<{ data_version: number }>`pragma data_version`.execute(db)
  return `${mine.rows[0]?.n ?? ''}/${others.rows[0]?.data_version ?? ''}`
}

/** 홈: 할 일이 있는 프로젝트. scopeOfProject 는 프로젝트마다의 범위를 줍니다 */
export async function projectTodo(deps: ProjectSpaceDeps, workspace: Scope, scopeOfProject: (projectId: ProductProjectId) => Scope): Promise<v1.ProjectTodoResponse> {
  const db = deps.store.db
  const key = `${workspace.workspaceId}\n${workspace.memberId}`
  const stamp = await ledgerStamp(db)
  const have = deps.memo?.todo.get(key)
  if (have !== undefined && have.stamp === stamp) return have.value
  const projects = await db.selectFrom('project').select(['id', 'name']).where('workspace_id', '=', workspace.workspaceId).where('is_default', '=', 0).orderBy('created_at').orderBy('id').execute()
  const rows: v1.ProjectTodoResponse['rows'] = []
  const everything = withProject(workspace, null)
  // 작업 공간에 남은 것이 없으면 프로젝트마다 물을 것이 없습니다.
  const settled = projects.length === 0 || (await deps.drift.pending(everything)) === 0
  const shared = projects.length === 0 ? undefined : await loadWorkspaceNames(db, everything)
  for (const project of projects) {
    const scope = scopeOfProject(project.id)
    const pending = settled ? 0 : await deps.drift.pending(scope)
    const drift = (await deps.drift.digest(scope)).docs
    const fresh = freshTotal(await contentGroups(db, scope, project.id)).files
    const read = await readProjectDocs(db, scope, 'all')
    // 견주기가 남았으면 API 명세가 빈 것 같을 때만 코드의 이름을 읽습니다(그 갈래는 등록한 주소가 있어야 말합니다).
    const empty = read === null ? [] : tallyDocs(read, { needsApi: true }).empty
    const names = pending > 0 && !empty.some((one) => one.kind === 'api') ? null : await projectNames(deps, scope, pending, shared)
    const found = names === null ? null : missingSummary(names)
    const missing = found === null || found.state !== 'ready' ? null : found.total
    const emptyKinds = empty.filter((one) => one.kind !== 'api' || (names !== null && needsApiDoc(names))).length
    if (drift + (missing ?? 0) + emptyKinds + fresh > 0) rows.push({ projectId: project.id, name: project.name, drift, missing, fresh, emptyKinds })
  }
  const sum = (row: (typeof rows)[number]): number => row.drift + (row.missing ?? 0) + row.emptyKinds + row.fresh
  // 같은 수면 먼저 만든 것부터(sort 는 차례를 지킵니다).
  rows.sort((a, b) => sum(b) - sum(a))
  const value = { rows: rows.slice(0, TODO_ROWS_MAX), total: rows.length }
  deps.memo?.todo.set(key, { stamp, value })
  return value
}

/** 이어진 자료 · 내주는 자료 · 내주지 않는 자료의 수. 원본에서 사라진 것도 셉니다(도구가 표시를 달아 내줍니다) */
export async function projectGivenCounts(db: Store['db'], scope: Scope): Promise<{ total: number; given: number; held: number }> {
  const countOf = async (query: ReturnType<typeof visibleItems>): Promise<number> => num((await query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
  const total = await countOf(visibleItems(db, scope))
  const given = await countOf(bodyVisibleItems(db, scope))
  return { total, given, held: Math.max(0, total - given) }
}
