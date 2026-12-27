/**
 * 견줄 근거 — 문서 하나를 어느 코드와 견줄지 정하고, 그 코드의 파일 · 주소 · 이름을 찾기 쉬운 꼴로 들고 있습니다.
 *
 * 근거의 범위(고른 프로젝트와 상관없이 늘 같습니다):
 *   저장소 안의 문서            자기 저장소 + 같은 (사람이 만든) 프로젝트의 저장소. 원격 주소가 자기와 같은 옛 사본은 뺍니다.
 *   저장소 밖, 프로젝트의 문서   그 프로젝트의 자료
 *   저장소 밖, 프로젝트 없음     작업 공간 전체(코드가 하나도 없는 문서 저장소의 문서도 이렇게 봅니다). 원격 주소가 같은 저장소는 가장 새것 하나만 봅니다.
 *
 * 한 번의 견주기(sync) 동안만 쓰고 버립니다. 많은 줄은 나눠 읽고 사이마다 다른 요청에 차례를 넘깁니다.
 */
import type { ItemId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { num, numOrNull, visibleItems, type Store } from '@ragdb/store'
import { baseOf, extensionOf } from './code-text.ts'
import { ignoreRules } from './known.ts'
import { OPENAPI_KEY, PAGE_KEY, partsOf, PREFIX_KEY, storedRoute, type StoredRoute } from './routes.ts'

const PAGE = 5000
const CODE_KIND = /^code\/(?:code|config|test)$/

/** 긴 셈 사이에 다른 요청이 끼어들게 합니다(SQLite 는 같은 스레드에서 돌아, 기다리는 것만으로는 차례가 넘어가지 않습니다) */
export const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export interface FileRow {
  id: ItemId
  path: string
  lower: string
  base: string
  kind: string
  sourceId: string
  sha256: string | null
  vanishedAt: number | null
}

/** 저장소 하나(또는 저장소 밖의 자료 한 무더기) */
export interface Group {
  key: string
  repoId: string | null
  /** 저장소 뿌리의 경로(소문자, 끝에 '/'). 수집 경로 자체가 저장소면 '' */
  root: string
  files: Map<ItemId, FileRow>
  byBase: Map<string, FileRow[]>
  /** 지금 있는 폴더(소문자, 끝 빗금 없음) → 바로 아래 파일의 확장자 */
  dirs: Map<string, Set<string>>
  hasCode: boolean
}

export interface ApiRow extends StoredRoute {
  name: string
  key: string
  itemId: ItemId
  line: number
  goneAt: number | null
}
export interface ApiIndex {
  /** 마지막 마디 → 주소들 */
  byLast: Map<string, ApiRow[]>
  prefixes: string[][]
  pages: Map<string, ApiRow>
  openapi: Map<string, ApiRow>
}

export interface Evidence {
  key: string
  own: Group | null
  groups: Group[]
  has(itemId: string): FileRow | undefined
}

interface RepoRow {
  id: string
  remote: string | null
  root: string
  last: number
}

const remoteKey = (url: string | null): string | null => (url === null || url.trim() === '' ? null : url.trim().toLowerCase().replace(/^[a-z+]+:\/\//, '').replace(/^[^@/]*@/, '').replace(':', '/').replace(/\.git\/?$/, '').replace(/\/+$/, ''))

function makeGroup(key: string, repoId: string | null, root: string): Group {
  return { key, repoId, root, files: new Map(), byBase: new Map(), dirs: new Map(), hasCode: false }
}

function addFile(group: Group, file: FileRow): void {
  group.files.set(file.id, file)
  const same = group.byBase.get(file.base)
  if (same === undefined) group.byBase.set(file.base, [file])
  else same.push(file)
  if (file.vanishedAt !== null) return
  if (CODE_KIND.test(file.kind)) group.hasCode = true
  let dir = file.lower.slice(0, Math.max(0, file.lower.lastIndexOf('/')))
  const exts = group.dirs.get(dir) ?? new Set<string>()
  exts.add(extensionOf(file.path))
  group.dirs.set(dir, exts)
  while (dir.includes('/')) {
    dir = dir.slice(0, dir.lastIndexOf('/'))
    if (group.dirs.has(dir)) break
    group.dirs.set(dir, new Set())
  }
}

export interface World {
  evidenceOf(doc: { id: ItemId; repoId: string | null }): Evidence
  api(group: Group): ApiIndex
  /** .gitignore 에 걸리는 길인가(뿌리부터의 소문자 길) */
  ignored(group: Group, path: string): Promise<boolean>
}

export async function loadWorld(db: Store['db'], workspace: Scope, textOf: (sha256: string) => Promise<string | null>): Promise<World> {
  const ws = workspace.workspaceId
  const repos = new Map<string, RepoRow>()
  for (const row of await db.selectFrom('git_repo').select(['id', 'remote_url', 'rel_root_key', 'last_commit_at']).where('workspace_id', '=', ws).execute()) {
    const root = row.rel_root_key.replace(/\\/g, '/').replace(/^\.?\/*|\/+$/g, '').toLowerCase()
    repos.set(row.id, { id: row.id, remote: remoteKey(row.remote_url), root: root === '' ? '' : `${root}/`, last: numOrNull(row.last_commit_at) ?? 0 })
  }

  // 사람이 만든 프로젝트에 든 것(기본 프로젝트는 모두가 들어 있어 묶음의 뜻이 없습니다)
  const projectsOf = new Map<string, Set<string>>()
  const members = await db
    .selectFrom('project_item as pi')
    .innerJoin('project as p', (join) => join.onRef('p.id', '=', 'pi.project_id').onRef('p.workspace_id', '=', 'pi.workspace_id'))
    .select(['pi.project_id', 'pi.item_id'])
    .where('pi.workspace_id', '=', ws)
    .where('p.is_default', '=', 0)
    .where('pi.status', '=', 'included')
    .execute()
  for (const row of members) {
    const have = projectsOf.get(row.item_id)
    if (have === undefined) projectsOf.set(row.item_id, new Set([row.project_id]))
    else have.add(row.project_id)
  }

  const groups = new Map<string, Group>()
  for (const repo of repos.values()) groups.set(repo.id, makeGroup(repo.id, repo.id, repo.root))
  const loose = makeGroup('-', null, '')
  groups.set('-', loose)
  const reposOfProject = new Map<string, Set<string>>()
  const looseOfProject = new Map<string, Group>()
  for (let after = ''; ; ) {
    const rows = await visibleItems(db, workspace)
      .leftJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'i.repo_id', 'i.display_path', 'i.kind', 'i.source_id', 'i.vanished_at', 'i.key_kind', 'r.sha256'])
      .where('i.id', '>', after as ItemId)
      .orderBy('i.id')
      .limit(PAGE)
      .execute()
    for (const row of rows) {
      if (row.key_kind !== 'path') continue
      const path = row.display_path.replace(/\\/g, '/')
      const file: FileRow = { id: row.id, path, lower: path.toLowerCase(), base: baseOf(path), kind: row.kind, sourceId: row.source_id, sha256: row.sha256, vanishedAt: numOrNull(row.vanished_at) }
      const group = (row.repo_id === null ? undefined : groups.get(row.repo_id)) ?? loose
      addFile(group, file)
      for (const project of projectsOf.get(row.id) ?? []) {
        if (group !== loose) reposOfProject.set(project, (reposOfProject.get(project) ?? new Set()).add(group.key))
        else {
          const part = looseOfProject.get(project) ?? makeGroup(`-${project}`, null, '')
          addFile(part, file)
          looseOfProject.set(project, part)
        }
      }
    }
    if (rows.length < PAGE) break
    after = (rows[rows.length - 1] as { id: string }).id
    await breathe()
  }

  // 주소 · 앞머리 · openapi · 화면의 길
  const apiOf = new Map<string, ApiIndex>()
  const repoOfItem = new Map<ItemId, Group>()
  for (const group of groups.values()) for (const id of group.files.keys()) repoOfItem.set(id, group)
  const indexOf = (key: string): ApiIndex => {
    const have = apiOf.get(key)
    if (have !== undefined) return have
    const fresh: ApiIndex = { byLast: new Map(), prefixes: [], pages: new Map(), openapi: new Map() }
    apiOf.set(key, fresh)
    return fresh
  }
  const ranges = [
    ['/', '0'],
    [OPENAPI_KEY, `${OPENAPI_KEY.slice(0, -1)};`],
    [PAGE_KEY, `${PAGE_KEY.slice(0, -1)};`],
    [PREFIX_KEY, `${PREFIX_KEY.slice(0, -1)};`],
  ] as const
  for (const [from, to] of ranges) {
    const rows = await db
      .selectFrom('code_name')
      .select(['kind', 'name', 'name_key', 'item_id', 'line', 'gone_at'])
      .where('workspace_id', '=', ws)
      .where('name_key', '>=', from)
      .where('name_key', '<', to)
      .where('kind', 'in', ['api', 'config'])
      .execute()
    for (const row of rows) {
      const group = repoOfItem.get(row.item_id)
      if (group === undefined) continue // 물린 자료의 것은 근거가 아닙니다
      const index = indexOf(group.key)
      const goneAt = numOrNull(row.gone_at)
      const at = row.name_key.indexOf('/')
      const key = row.name_key.slice(at)
      const one: ApiRow = { ...storedRoute(row.name, key), name: row.name.replace(/^(?:prefix|openapi|page):/, ''), key, itemId: row.item_id, line: num(row.line), goneAt }
      if (row.kind === 'api') {
        const last = one.parts[one.parts.length - 1] ?? ''
        const same = index.byLast.get(last)
        if (same === undefined) index.byLast.set(last, [one])
        else same.push(one)
      } else if (goneAt !== null) continue
      else if (from === PREFIX_KEY) index.prefixes.push(partsOf(key))
      else if (from === PAGE_KEY) index.pages.set(key, one)
      else index.openapi.set(key, one)
    }
    await breathe()
  }

  const newestOf = (keys: Iterable<string>): string[] => {
    const best = new Map<string, RepoRow>()
    const out: string[] = []
    for (const key of keys) {
      const repo = repos.get(key)
      if (repo === undefined || repo.remote === null) {
        out.push(key)
        continue
      }
      const have = best.get(repo.remote)
      if (have === undefined || repo.last > have.last || (repo.last === have.last && repo.id < have.id)) best.set(repo.remote, repo)
    }
    return [...out, ...[...best.values()].map((repo) => repo.id)]
  }

  const evidences = new Map<string, Evidence>()
  const evidenceOf = (doc: { id: ItemId; repoId: string | null }): Evidence => {
    const projects = [...(projectsOf.get(doc.id) ?? [])].sort()
    const cacheKey = `${doc.repoId ?? '-'}|${projects.join(',')}`
    const have = evidences.get(cacheKey)
    if (have !== undefined) return have
    const together = new Set(projects.flatMap((project) => [...(reposOfProject.get(project) ?? [])]))
    const looseParts = projects.map((project) => looseOfProject.get(project)).filter((group) => group !== undefined)
    let own: Group | null = null
    let picked: Group[]
    const mineGroup = doc.repoId === null ? undefined : groups.get(doc.repoId)
    const codeNearby = mineGroup?.hasCode === true || [...together].some((key) => groups.get(key)?.hasCode === true) || looseParts.some((group) => group.hasCode)
    if (doc.repoId !== null && mineGroup !== undefined && codeNearby) {
      const mine = repos.get(doc.repoId)
      own = mineGroup
      together.delete(doc.repoId)
      const others = newestOf(together).filter((key) => mine?.remote == null || repos.get(key)?.remote !== mine.remote)
      picked = [own, ...others.map((key) => groups.get(key) as Group), ...looseParts]
    } else if (projects.length > 0 && codeNearby) picked = [...looseParts, ...newestOf(together).map((key) => groups.get(key) as Group)]
    else picked = [loose, ...newestOf(repos.keys()).map((key) => groups.get(key) as Group)]
    const evidence: Evidence = {
      key: cacheKey,
      own,
      groups: picked,
      has: (itemId) => {
        for (const group of picked) {
          const file = group.files.get(itemId as ItemId)
          if (file !== undefined) return file
        }
        return undefined
      },
    }
    evidences.set(cacheKey, evidence)
    return evidence
  }

  const ignores = new Map<string, Promise<Array<{ dir: string; test: (path: string) => boolean }>>>()
  return {
    evidenceOf,
    api: (group) => indexOf(group.key.startsWith('-') ? '-' : group.key),
    async ignored(group, path) {
      let rules = ignores.get(group.key)
      if (rules === undefined) {
        rules = (async () => {
          const out: Array<{ dir: string; test: (path: string) => boolean }> = []
          for (const file of (group.byBase.get('.gitignore') ?? []).slice(0, 50)) {
            const text = file.vanishedAt !== null || file.sha256 === null ? null : await textOf(file.sha256)
            if (text !== null) out.push({ dir: file.lower.slice(0, -'.gitignore'.length), test: ignoreRules(text) })
          }
          return out
        })()
        ignores.set(group.key, rules)
      }
      return (await rules).some((one) => path.startsWith(one.dir) && one.test(path.slice(one.dir.length)))
    },
  }
}
