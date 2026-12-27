/**
 * 원격 주소로 보는 저장소의 사이 — 같은 저장소의 다른 벌(copies)과 같은 그룹(siblings). git 도 원격도 부르지 않고 장부의 주소만 견줍니다.
 * 이 프로젝트 밖의 저장소는 이름과 자리, 마지막 커밋, 파일 수만 냅니다. 안의 자료 이름과 글은 내지 않습니다.
 */
import type { v1 } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { num, numOrNull, visibleItems, type Store } from '@ragdb/store'
import { repoLabels } from '../classify/contents.ts'
import { remoteGroupOf } from '../remote-url.ts'

const SIBLINGS_MAX = 50

/** 같은 저장소를 가리키면 같은 글: 'git@host:a/b.git' · 'ssh://git@host:22/a/b' · 'https://host/a/b' → 'host/a/b'. 이 PC 의 길이면 null */
export function remoteKeyOf(url: string | null): string | null {
  if (url === null || remoteGroupOf(url) === null) return null
  const key = url.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^@/]*@/, '').replace(/^([^/:]+):\d+\//, '$1/').replace(':', '/').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/, '')
  return key.replace(/\/{2,}/g, '/')
}
const groupKeyOf = (key: string): string => key.slice(0, key.lastIndexOf('/'))

export interface RepoPlace {
  id: string
  label: string
  name: string
  location: string
  remoteUrl: string | null
  remoteKey: string | null
  lastCommitAt: number | null
  files: number
  linked: boolean
}

/** 작은 프로젝트에서 작업 공간의 자료를 다 훑지 않게, 이 프로젝트의 줄에서 시작하게 합니다. 고르는 것은 visibleItems 가 이미 정한 그대로입니다 */
export const inProject = (db: Store['db'], scope: Scope) => {
  const picked = db.selectFrom('project_item as px').select('px.item_id').where('px.workspace_id', '=', scope.workspaceId).where('px.status', '=', 'included')
  return scope.projectId === null ? picked : picked.where('px.project_id', '=', scope.projectId)
}

/** 받아 둔 저장소 모두(볼 수 있는 자료가 있는 것). 이어졌는지는 아직 정하지 않습니다 */
export async function allPlaces(db: Store['db'], scope: Scope): Promise<RepoPlace[]> {
  const counted = await visibleItems(db, withProject(scope, null))
    .select(['i.repo_id', (eb) => eb.fn.sum<number>(eb.case().when('i.vanished_at', 'is', null).then(1).else(0).end()).as('live')])
    .where('i.repo_id', 'is not', null)
    .groupBy('i.repo_id')
    .execute()
  const all = new Map(counted.map((row) => [row.repo_id as string, num(row.live)]))
  const rows = (
    await db
      .selectFrom('git_repo as g')
      .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
      .select(['g.id', 'g.name', 'g.rel_root', 'g.remote_url', 'g.last_commit_at', 's.name as source_name', 's.root_path'])
      .where('g.workspace_id', '=', scope.workspaceId)
      .execute()
  ).filter((row) => all.has(row.id))
  const labels = repoLabels(rows.map((row) => ({ id: row.id, name: row.name, sourceName: row.source_name, relRoot: row.rel_root })))
  return rows.map((row) => ({
    id: row.id,
    label: labels.get(row.id) ?? row.name,
    name: row.name,
    location: [row.root_path ?? '', row.rel_root].filter((part) => part !== '').join('/'),
    remoteUrl: row.remote_url,
    remoteKey: remoteKeyOf(row.remote_url),
    lastCommitAt: numOrNull(row.last_commit_at),
    files: all.get(row.id) ?? 0,
    linked: false,
  }))
}

/** 받아 둔 저장소 모두에, scope 의 프로젝트에 이어졌는지를 적은 것 */
export async function repoPlaces(db: Store['db'], scope: Scope, all?: readonly RepoPlace[]): Promise<RepoPlace[]> {
  const rows = await visibleItems(db, scope).select('i.repo_id').distinct().where('i.repo_id', 'is not', null).where('i.id', 'in', inProject(db, scope)).execute()
  const linked = new Set(rows.map((row) => row.repo_id as string))
  return (all ?? (await allPlaces(db, scope))).map((place) => ({ ...place, linked: linked.has(place.id) }))
}

const iso = (millis: number | null): string | null => (millis === null || millis <= 0 ? null : new Date(millis).toISOString())
const newer = (a: RepoPlace, b: RepoPlace): number => (b.lastCommitAt ?? 0) - (a.lastCommitAt ?? 0) || (a.id < b.id ? -1 : 1)
const byLabel = (a: RepoPlace, b: RepoPlace): number => a.label.localeCompare(b.label, 'ko') || (a.id < b.id ? -1 : 1)

/** 원격이 같은 이어진 저장소 가운데 가장 새것이 아닌 것 */
export function olderCopies(places: readonly RepoPlace[]): Set<string> {
  const best = new Map<string, RepoPlace>()
  const linked = places.filter((one) => one.linked && one.remoteKey !== null)
  for (const one of linked) {
    const have = best.get(one.remoteKey as string)
    if (have === undefined || newer(one, have) < 0) best.set(one.remoteKey as string, one)
  }
  return new Set(linked.filter((one) => best.get(one.remoteKey as string) !== one).map((one) => one.id))
}

export function copiesOf(places: readonly RepoPlace[], repoId: string): NonNullable<v1.ProjectReposResponse['repos'][number]['copies']> {
  const mine = places.find((one) => one.id === repoId)
  if (mine === undefined || mine.remoteKey === null) return []
  return places
    .filter((one) => one.id !== repoId && one.remoteKey === mine.remoteKey)
    .sort(newer)
    .map((one) => ({ id: one.id, label: one.label, location: one.location, lastCommitAt: iso(one.lastCommitAt), linked: one.linked }))
}

/** 이어진 저장소와 원격의 호스트와 그룹이 같은데 이어지지 않은 저장소. 여러 벌이면 가장 새것 하나만 */
export function siblingsOf(places: readonly RepoPlace[]): NonNullable<v1.ProjectReposResponse['siblings']> {
  const linked = places.filter((one) => one.linked && one.remoteKey !== null)
  const groups = new Set(linked.map((one) => groupKeyOf(one.remoteKey as string)))
  const seen = new Set(linked.map((one) => one.remoteKey as string))
  const picked: RepoPlace[] = []
  for (const one of places.filter((place) => !place.linked && place.remoteKey !== null && place.files > 0).sort(newer)) {
    const key = one.remoteKey as string
    if (seen.has(key) || !groups.has(groupKeyOf(key))) continue
    seen.add(key)
    picked.push(one)
  }
  picked.sort(byLabel)
  return {
    total: picked.length,
    rows: picked.slice(0, SIBLINGS_MAX).map((one) => ({ id: one.id, label: one.label, location: one.location, group: remoteGroupOf(one.remoteUrl as string) ?? '', lastCommitAt: iso(one.lastCommitAt), files: one.files })),
  }
}
