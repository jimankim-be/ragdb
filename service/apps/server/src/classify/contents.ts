/**
 * 프로젝트에 든 저장소 · 폴더와, 받아 두었지만 이어지지 않은 것 — 장부의 이음 줄만 보고 셉니다. 읽기만 합니다.
 *
 * 갈래 하나는 저장소 하나, 또는 수집 경로 하나의 **저장소 밖** 자료입니다(통째로 잇기 · 빼기와 같은 단위).
 * 원본에 있는 자료를 이 프로젝트의 이음 줄로 나눕니다:
 *   linked      이어짐
 *   removed     사람이 뺀 것(줄이 '뺌'으로 남아 있음). '정리 대상이 아닐 수 있는 것'의 규칙으로 뺀 줄은 어디에도 세지 않습니다(통째로 이어도 되살지 않음)
 *   unlinked    이음 줄이 없는 것. 이은 적도 뺀 적도 없습니다
 *   fresh       unlinked 가운데 '이은 뒤에 새로 받은 것'
 *
 * 통째로 이었다는 표시는 장부에 없습니다. 그래서 fresh 는 이렇게 가립니다: 가장 먼저 이은 때보다 앞서 받았는데 줄이 없는 자료가 하나라도 있으면
 * 골라서 이은 갈래이므로 새 파일을 세지 않습니다(unlinked 에는 셉니다). 흩어진 것 찾기로 이은 줄은 통째로 이은 것으로 보지 않습니다.
 */
import type { ItemId, ProductProjectId, RepoId, SourceId, v1 } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { num, numOrNull, visibleItems, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { withoutCredentials } from '../remote-url.ts'

type Db = Store['db']

/** 한 번에 내는 갈래 수(저장소 · 폴더 따로) */
const ROWS_MAX = 1000

export interface ContentCounts {
  linked: number
  /** 이어졌지만 원본에서 사라진 것(linked 에 들지 않음) */
  vanished: number
  removed: number
  unlinked: number
  fresh: number
  /** 가장 먼저 이은 때(흩어진 것 찾기로 이은 줄은 뺌) */
  since: number | null
}

export interface ContentGroup extends ContentCounts {
  repoId: RepoId | null
  sourceId: SourceId
}

/** 이 갈래들에서 고를 것 */
export type ContentPick = 'fresh' | 'unlinked' | 'removed'

async function baseProjectId(db: Db, scope: Scope): Promise<ProductProjectId | null> {
  const row = await db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('is_default', '=', 1).executeTakeFirst()
  return row?.id ?? null
}

/** 볼 수 있는 자료 + 기본 프로젝트의 줄(bp) + 이 프로젝트의 줄(tp) */
function withLinks(db: Db, scope: Scope, baseId: ProductProjectId, projectId: ProductProjectId) {
  return visibleItems(db, withProject(scope, null))
    .leftJoin('project_item as bp', (join) => join.onRef('bp.item_id', '=', 'i.id').on('bp.project_id', '=', baseId))
    .leftJoin('project_item as tp', (join) => join.onRef('tp.item_id', '=', 'i.id').on('tp.project_id', '=', projectId))
}

/** 갈래마다의 수. 열쇠는 저장소 ID, 저장소 밖이면 수집 경로 ID. 기본 프로젝트에 있거나 이 프로젝트에 이어진 것만 봅니다 */
export async function contentGroups(db: Db, scope: Scope, projectId: ProductProjectId): Promise<Map<string, ContentGroup>> {
  const out = new Map<string, ContentGroup>()
  const baseId = await baseProjectId(db, scope)
  if (baseId === null) return out
  const since = db
    .selectFrom('project_item as p')
    .innerJoin('item as pi', 'pi.id', 'p.item_id')
    .select([sql<string>`coalesce(pi.repo_id, pi.source_id)`.as('k'), (eb) => eb.fn.min<number>('p.linked_at').as('at')])
    .where('p.workspace_id', '=', scope.workspaceId)
    .where('p.project_id', '=', projectId)
    .where('p.status', '=', 'included')
    .where('p.link_kind', '!=', 'scattered')
    .where('pi.deleted_at', 'is', null)
    .groupBy('k')
  const rows = await withLinks(db, scope, baseId, projectId)
    .leftJoin(since.as('s'), (join) => join.on(sql<string>`coalesce(i.repo_id, i.source_id)`, '=', (eb) => eb.ref('s.k')))
    .where((eb) => eb.or([eb('bp.status', '=', 'included'), eb('tp.status', '=', 'included')]))
    .select([
      'i.repo_id',
      'i.source_id',
      's.at as since',
      sql<number>`sum(case when tp.status = 'included' and i.vanished_at is null then 1 else 0 end)`.as('linked'),
      sql<number>`sum(case when tp.status = 'included' and i.vanished_at is not null then 1 else 0 end)`.as('vanished'),
      sql<number>`sum(case when tp.status = 'excluded' and tp.excluded_rule_id is null and i.vanished_at is null then 1 else 0 end)`.as('removed'),
      sql<number>`sum(case when tp.item_id is null and i.vanished_at is null then 1 else 0 end)`.as('unlinked'),
      sql<number>`sum(case when tp.item_id is null and i.vanished_at is null and i.received_at > s.at then 1 else 0 end)`.as('later'),
    ])
    .groupBy(['i.repo_id', 'i.source_id', 's.at'])
    .execute()
  for (const row of rows) {
    const at = numOrNull(row.since)
    const [unlinked, later] = [num(row.unlinked), num(row.later)]
    out.set(row.repo_id ?? row.source_id, {
      repoId: row.repo_id,
      sourceId: row.source_id,
      linked: num(row.linked),
      vanished: num(row.vanished),
      removed: num(row.removed),
      unlinked,
      fresh: at !== null && later === unlinked ? later : 0,
      since: at,
    })
  }
  return out
}

/** 새 파일의 합과, 새 파일이 있는 저장소 · 폴더 수 */
export function freshTotal(groups: ReadonlyMap<string, ContentGroup>): { files: number; repos: number; folders: number } {
  const out = { files: 0, repos: 0, folders: 0 }
  for (const group of groups.values()) {
    if (group.fresh === 0) continue
    out.files += group.fresh
    if (group.repoId !== null) out.repos += 1
    else out.folders += 1
  }
  return out
}

/** 잇기가 고를 자료. contentGroups 가 센 것과 같은 것을 고릅니다. where 를 주지 않으면 모든 갈래 */
export async function pickContents(db: Db, scope: Scope, projectId: ProductProjectId, pick: ContentPick, where: { repoId?: RepoId; sourceId?: SourceId } = {}): Promise<ItemId[]> {
  const baseId = await baseProjectId(db, scope)
  if (baseId === null) return []
  const base = () => {
    const query = withLinks(db, scope, baseId, projectId).where('bp.status', '=', 'included').where('i.vanished_at', 'is', null).select('i.id').orderBy('i.id')
    return pick === 'removed' ? query.where('tp.status', '=', 'excluded').where('tp.excluded_rule_id', 'is', null) : query.where('tp.item_id', 'is', null)
  }
  const inGroup = (query: ReturnType<typeof base>, repoId: RepoId | null, sourceId: SourceId) => (repoId !== null ? query.where('i.repo_id', '=', repoId) : query.where('i.source_id', '=', sourceId).where('i.repo_id', 'is', null))
  if (pick !== 'fresh') {
    let query = base()
    if (where.repoId !== undefined) query = query.where('i.repo_id', '=', where.repoId)
    if (where.sourceId !== undefined) query = query.where('i.source_id', '=', where.sourceId).where('i.repo_id', 'is', null)
    return (await query.execute()).map((row) => row.id)
  }
  const wanted = where.repoId ?? where.sourceId
  const out: ItemId[] = []
  for (const [key, group] of await contentGroups(db, scope, projectId)) {
    if (group.fresh === 0 || group.since === null || (wanted !== undefined && wanted !== key)) continue
    for (const row of await inGroup(base(), group.repoId, group.sourceId).where('i.received_at', '>', group.since).execute()) out.push(row.id)
  }
  return out
}

export interface LabelInput {
  id: string
  name: string
  sourceName: string
  /** 수집 경로 안에서 저장소가 있는 길. 뿌리가 저장소면 빈 글 */
  relRoot: string
}

/**
 * 저장소를 가리는 이름. 이름이 하나뿐이면 이름 그대로, 같은 이름이 또 있으면 수집 경로 안의 길('teamA/loan-common'),
 * 그것도 같으면 수집 경로의 이름을 앞에 붙이고, 그래도 같으면 차례를 붙입니다. 이 PC 의 절대 경로는 쓰지 않습니다.
 */
export function repoLabels(rows: readonly LabelInput[]): Map<string, string> {
  const where = (row: LabelInput): string => (row.relRoot === '' ? row.name : row.relRoot.replace(/\\/g, '/'))
  const out = new Map<string, string>()
  let left = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  const taken = new Set<string>()
  for (const show of [(row: LabelInput) => row.name, where, (row: LabelInput) => `${row.sourceName}/${where(row)}`]) {
    const seen = new Map<string, number>()
    for (const row of left) seen.set(show(row), (seen.get(show(row)) ?? 0) + 1)
    const next: LabelInput[] = []
    for (const row of left) {
      const label = show(row)
      if (seen.get(label) === 1 && !taken.has(label)) {
        out.set(row.id, label)
        taken.add(label)
      } else next.push(row)
    }
    left = next
  }
  for (const row of left) {
    const label = `${row.sourceName}/${where(row)}`
    let no = 1
    while (taken.has(`${label} (${no})`)) no += 1
    out.set(row.id, `${label} (${no})`)
    taken.add(`${label} (${no})`)
  }
  return out
}

const locationOf = (rootPath: string | null, relRoot: string): string => [rootPath ?? '', relRoot].filter((part) => part !== '').join('/')

/** GET /api/v1/projects/:id/contents */
export async function projectContents(db: Db, scope: Scope, projectId: ProductProjectId): Promise<v1.ProjectContentsResponse> {
  const ws = scope.workspaceId
  const groups = await contentGroups(db, scope, projectId)
  const sources = new Map((await db.selectFrom('source').select(['id', 'name', 'root_path']).where('workspace_id', '=', ws).execute()).map((row) => [row.id as string, row]))
  const repoRows = (await db.selectFrom('git_repo').select(['id', 'name', 'source_id', 'rel_root', 'remote_url', 'branch', 'last_commit_at']).where('workspace_id', '=', ws).execute()).filter((row) => groups.has(row.id))
  const labels = repoLabels(repoRows.map((row) => ({ id: row.id, name: row.name, sourceName: sources.get(row.source_id)?.name ?? '', relRoot: row.rel_root })))

  const countsOf = (group: ContentGroup) => {
    const { linked, vanished, removed, unlinked, fresh } = group
    const state: v1.ProjectContentState = linked + vanished === 0 ? 'none' : removed + unlinked === 0 ? 'all' : 'part'
    return { state, total: linked + removed + unlinked, linked, vanished, removed, unlinked, fresh }
  }
  const empty = (group: ContentGroup): boolean => group.linked + group.vanished + group.removed + group.unlinked === 0
  const byLabel = (a: { label: string; id: string }, b: { label: string; id: string }): number => a.label.localeCompare(b.label, 'ko') || (a.id < b.id ? -1 : 1)

  const repos = repoRows
    .filter((row) => !empty(groups.get(row.id) as ContentGroup))
    .map((row) => {
      const source = sources.get(row.source_id)
      const lastCommitAt = numOrNull(row.last_commit_at)
      return {
        id: row.id as string,
        name: row.name,
        label: labels.get(row.id) ?? row.name,
        sourceName: source?.name ?? '',
        location: locationOf(source?.root_path ?? null, row.rel_root),
        remoteUrl: withoutCredentials(row.remote_url),
        branch: row.branch,
        lastCommitAt: lastCommitAt === null || lastCommitAt <= 0 ? null : new Date(lastCommitAt).toISOString(),
        ...countsOf(groups.get(row.id) as ContentGroup),
      }
    })
    .sort(byLabel)
  const folders = [...groups.values()]
    .filter((group) => group.repoId === null && !empty(group))
    .map((group) => {
      const source = sources.get(group.sourceId)
      return { id: group.sourceId as string, label: source?.name ?? '', location: source?.root_path ?? '', ...countsOf(group) }
    })
    .sort(byLabel)
  return { projectId, fresh: freshTotal(groups), repos: repos.slice(0, ROWS_MAX), folders: folders.slice(0, ROWS_MAX), truncated: repos.length > ROWS_MAX || folders.length > ROWS_MAX }
}
