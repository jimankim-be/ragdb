/**
 * 저장소의 사실 — 장부에서 프로젝트 하나의 저장소마다 언어 · 꾸림 파일 · 폴더 · README 를 뽑습니다.
 * 저장소 탭(space.ts)과 안내문(guide.ts)이 함께 씁니다. git 을 부르지 않고 원본 폴더도 읽지 않습니다.
 *
 * 저장소마다 질의를 되풀이하지 않습니다. 자료를 한 번에 읽어 여기서 나눠 셉니다.
 *   order · files              visibleItems(순서는 사라진 것까지 센 수, files 는 원본에 있는 것)
 *   given 과 그 아래의 것      bodyVisibleItems 가운데 원본에 있는 것(비밀 의심 · 격리 자료의 이름이 새지 않게)
 */
import type { ItemId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { bodyVisibleItems, num, numOrNull, visibleItems, type Store } from '@ragdb/store'
import { repoLabels } from '../classify/contents.ts'
import { storedRoute } from '../drift/routes.ts'
import { withoutCredentials } from '../remote-url.ts'

type Db = Store['db']

export interface RepoFact {
  id: string
  name: string
  /** 같은 이름의 저장소가 이 범위에 또 있으면 길이 붙은 이름(contents.ts 의 repoLabels). 절대 경로는 들지 않습니다 */
  label: string
  sourceName: string
  location: string
  remoteUrl: string | null
  provider: string | null
  branch: string | null
  headCommit: string | null
  lastCommitAt: number | null
  /** 마지막으로 훑은 때 */
  seenAt: number
  /** 이 프로젝트에 이어졌고 원본에 있는 파일 수 */
  files: number
  /** 이어졌지만 원본에서 사라진 파일 수 */
  vanished: number
  /** 그 가운데 글을 내줄 수 있는 것 */
  given: number
  languages: Array<{ name: string; files: number }>
  manifests: string[]
  folders: Array<{ path: string; files: number }>
  readmeItemId: ItemId | null
}

const LANGUAGES_MAX = 3
const FOLDERS_MAX = 6

const LANGUAGE_BY_EXT: Record<string, string> = {}
for (const [name, extensions] of [
  ['TypeScript', 'ts tsx mts cts'],
  ['JavaScript', 'js jsx mjs cjs'],
  ['Python', 'py pyi'],
  ['Java', 'java'],
  ['Kotlin', 'kt kts'],
  ['Go', 'go'],
  ['Rust', 'rs'],
  ['C#', 'cs'],
  ['C', 'c h'],
  ['C++', 'cc cpp cxx hh hpp hxx'],
  ['PHP', 'php'],
  ['Ruby', 'rb'],
  ['Swift', 'swift'],
  ['Scala', 'scala'],
  ['Dart', 'dart'],
  ['Vue', 'vue'],
  ['Svelte', 'svelte'],
  ['HTML', 'html htm'],
  ['CSS', 'css scss sass less'],
  ['SQL', 'sql'],
  ['Shell', 'sh bash zsh'],
  ['PowerShell', 'ps1 psm1'],
  ['Groovy', 'groovy'],
  ['Lua', 'lua'],
  ['R', 'r'],
] as const) {
  for (const extension of extensions.split(' ')) LANGUAGE_BY_EXT[extension] = name
}

const MANIFESTS = [
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'Gemfile',
  'CMakeLists.txt',
  'Makefile',
  'Dockerfile',
  'docker-compose.yml',
  'compose.yaml',
] as const
const READMES = ['readme.md', 'readme.markdown', 'readme.mdx', 'readme.txt', 'readme.rst', 'readme']

/** 자료의 경로에서 저장소 뿌리를 뗀 길. rel_root 가 비면 그대로 */
export function pathInRepo(displayPath: string, relRoot: string): string {
  const path = displayPath.replace(/\\/g, '/')
  const root = relRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  if (root === '') return path
  return path.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? path.slice(root.length + 1) : path
}

/** 많은 차례(같으면 이름 차례)로 앞의 몇 개 */
function top(counts: ReadonlyMap<string, number>, max: number): Array<[string, number]> {
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, max)
}

/** 이 범위에 이어진 저장소 모두. 차례는 프로젝트 요약(classify 의 projectDetail)과 같습니다: 이어진 자료가 많은 것부터, 같으면 ID */
export async function repoFacts(db: Db, scope: Scope): Promise<RepoFact[]> {
  const linked = await visibleItems(db, scope)
    .select(['i.repo_id', (eb) => eb.fn.countAll<number>().as('n'), (eb) => eb.fn.sum<number>(eb.case().when('i.vanished_at', 'is', null).then(1).else(0).end()).as('live')])
    .where('i.repo_id', 'is not', null)
    .groupBy('i.repo_id')
    .orderBy('n', 'desc')
    .orderBy('i.repo_id')
    .execute()
  if (linked.length === 0) return []

  const repos = await db
    .selectFrom('git_repo as g')
    .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
    .select(['g.id', 'g.name', 's.name as source_name', 's.root_path', 'g.rel_root', 'g.remote_url', 'g.provider', 'g.branch', 'g.head_commit', 'g.last_commit_at', 'g.updated_at'])
    .where('g.workspace_id', '=', scope.workspaceId)
    .execute()
  const repoOf = new Map(repos.map((repo) => [repo.id as string, repo]))
  const labels = repoLabels(linked.flatMap((row) => {
    const repo = repoOf.get(row.repo_id as string)
    return repo === undefined ? [] : [{ id: repo.id, name: repo.name, sourceName: repo.source_name, relRoot: repo.rel_root }]
  }))

  interface Tally {
    given: number
    languages: Map<string, number>
    folders: Map<string, number>
    root: Map<string, ItemId>
  }
  const tallies = new Map<string, Tally>()
  const items = await bodyVisibleItems(db, scope).select(['i.id', 'i.repo_id', 'i.display_path', 'i.extension', 'i.kind']).where('i.repo_id', 'is not', null).where('i.vanished_at', 'is', null).orderBy('i.id').execute()
  for (const item of items) {
    const repo = repoOf.get(item.repo_id as string)
    if (repo === undefined) continue
    let tally = tallies.get(repo.id)
    if (tally === undefined) tallies.set(repo.id, (tally = { given: 0, languages: new Map(), folders: new Map(), root: new Map() }))
    tally.given += 1
    if (item.kind === 'code/code' || item.kind === 'code/test') {
      const language = LANGUAGE_BY_EXT[item.extension]
      if (language !== undefined) tally.languages.set(language, (tally.languages.get(language) ?? 0) + 1)
    }
    const path = pathInRepo(item.display_path, repo.rel_root)
    const slash = path.indexOf('/')
    if (slash > 0) tally.folders.set(path.slice(0, slash), (tally.folders.get(path.slice(0, slash)) ?? 0) + 1)
    else if (slash < 0 && !tally.root.has(path.toLowerCase())) tally.root.set(path.toLowerCase(), item.id)
  }

  const out: RepoFact[] = []
  for (const row of linked) {
    const repo = repoOf.get(row.repo_id as string)
    if (repo === undefined) continue
    const tally = tallies.get(repo.id)
    const readme = READMES.find((name) => tally?.root.has(name) === true)
    out.push({
      id: repo.id,
      name: repo.name,
      label: labels.get(repo.id) ?? repo.name,
      sourceName: repo.source_name,
      location: [repo.root_path ?? '', repo.rel_root].filter((part) => part !== '').join('/'),
      remoteUrl: withoutCredentials(repo.remote_url),
      provider: repo.provider,
      branch: repo.branch,
      headCommit: repo.head_commit,
      lastCommitAt: numOrNull(repo.last_commit_at),
      // 다시 훑을 때마다 가지 · 커밋과 함께 새로 적는 때(detected_at 은 처음 찾은 때)
      seenAt: num(repo.updated_at),
      files: num(row.live),
      vanished: num(row.n) - num(row.live),
      given: tally?.given ?? 0,
      languages: top(tally?.languages ?? new Map(), LANGUAGES_MAX).map(([name, files]) => ({ name, files })),
      manifests: MANIFESTS.filter((name) => tally?.root.has(name.toLowerCase()) === true),
      folders: top(tally?.folders ?? new Map(), FOLDERS_MAX).map(([path, files]) => ({ path, files })),
      readmeItemId: readme === undefined ? null : (tally?.root.get(readme) ?? null),
    })
  }
  return out
}

/**
 * 등록한 주소가 하나도 없는 저장소마다, 코드에 그냥 적힌 API 주소('/api/…' 글자열 — 부르는 쪽일 수 있음)의 수. 시험 코드의 것은 세지 않습니다.
 * 등록한 주소의 수는 missing.ts 의 projectNames 가 셉니다(저장소 표와 저장소 한 장이 같은 수를 보이게).
 */
export async function writtenApiCounts(db: Db, scope: Scope): Promise<Map<string, number>> {
  const rows = await bodyVisibleItems(db, scope)
    .innerJoin('code_name as c', (join) => join.onRef('c.item_id', '=', 'i.id').onRef('c.workspace_id', '=', 'i.workspace_id'))
    .select(['i.repo_id', 'c.name', 'c.name_key'])
    .where('i.repo_id', 'is not', null)
    .where('i.vanished_at', 'is', null)
    .where('i.kind', '!=', 'code/test')
    .where('c.kind', '=', 'api')
    .where('c.gone_at', 'is', null)
    .execute()
  const keys = new Map<string, { registered: Set<string>; written: Set<string> }>()
  for (const row of rows) {
    let entry = keys.get(row.repo_id as string)
    if (entry === undefined) keys.set(row.repo_id as string, (entry = { registered: new Set(), written: new Set() }))
    ;(storedRoute(row.name, row.name_key).methods === null ? entry.written : entry.registered).add(row.name_key)
  }
  return new Map([...keys].filter(([, entry]) => entry.registered.size === 0).map(([id, entry]) => [id, entry.written.size]))
}
