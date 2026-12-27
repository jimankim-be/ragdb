/**
 * 프로젝트를 받을 폴더 — 쓸 수 있는 자리인지, 어디를 권할지, 그 둘레에 무엇이 있는지. 디스크를 보기만 하고 쓰지 않습니다.
 *
 *   checkPlace     고른 폴더에 써도 되는가. 안 되면 까닭을 RagdbError 로
 *   suggestPlaces  지난번 폴더 · 저장소들의 윗 폴더 · 윗 폴더에 다른 guide 나 다른 프로젝트의 것이 있을 때 그 옆의 새 폴더
 *   surroundings   지도가 닿는 저장소와, 지도 때문에 AGENTS.md 가 읽히지 않게 되는 자리
 *   placesOf       수집 경로가 고른 폴더의 어디에 있나
 *
 * 수집 경로와 겹쳐도 됩니다. 우리가 쓴 파일은 받기가 표지를 보고 뺍니다(packages/ingest 의 own-export.ts).
 * 겹치는지는 적힌 자리와 실제 자리(링크를 푼 자리)를 모두 견줍니다. 하나라도 겹치면 겹친 것입니다.
 * 저장소 안은 정해진 이름의 파일이 있는지만 보고 내용을 읽지 않습니다.
 */
import { readFileSync } from 'node:fs'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { v1 } from '@ragdb/contract'
import { RagdbError, toDisplayRoot, toRootKey, type DataHome, type Scope } from '@ragdb/core'
import { disk } from '@ragdb/ingest'
import type { Store } from '@ragdb/store'
import { badPathReason, isNetworkPath } from '../../routes/v1/index.ts'
import type { FolderRepo } from './collect.ts'
import { hashOf, isEmptyFolder, readFolderMarker, type FolderMarker } from './files.ts'

export interface PlaceDeps {
  db: Store['db']
  home: Pick<DataHome, 'root'>
}

export interface Place {
  /** 실제 자리로 푼 절대 경로(구분자 /) */
  dir: string
  exists: boolean
  /** 이 프로젝트를 받은 적이 있는 폴더면 그 표지 */
  marker: FolderMarker | null
}

const DIR_MAX = 140
const CHILDREN_MAX = 500
const SILENCED_MAX = 100
const OUTSIDE_MAX = 20
/** 우리가 쓰는 하위 폴더 */
const OUR_FOLDERS = ['guide', 'guide/links', ...[...v1.DOC_KIND_KEYS, 'etc'].flatMap((kind) => [`guide/${kind}`, `guide/links/${kind}`])]

const FAR = '저장소 밖의 폴더에 받으면 저장소에서 Claude를 켤 때 지도가 저절로 읽히지 않습니다.'
const refuse = (message: string): never => {
  throw new RagdbError('invalid_input', message)
}
const clash = (message: string, detail?: Record<string, string>): never => {
  throw new RagdbError('conflict', message, detail === undefined ? {} : { detail })
}

// ───────────────────────────── 디스크 보기 ─────────────────────────────

const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')

/** 없으면 null. 링크는 따라가지 않습니다 */
async function look(path: string): Promise<'dir' | 'file' | 'other' | null> {
  try {
    const info = await lstat(path)
    return info.isSymbolicLink() ? 'other' : info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other'
  } catch (error) {
    // 볼 수 없는 것은 있는 것으로 칩니다.
    return isMissing(error) ? null : 'other'
  }
}
const has = async (path: string): Promise<boolean> => (await look(path)) !== null

function isEmpty(dir: string): boolean {
  try {
    return isEmptyFolder(dir)
  } catch {
    return refuse(`폴더를 열지 못했습니다: ${dir}`)
  }
}

/** 바로 아래의 git 저장소 이름. 링크는 보지 않습니다 */
async function childRepos(dir: string): Promise<string[]> {
  let names: string[]
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((one) => one.isDirectory()).map((one) => one.name)
  } catch {
    return []
  }
  const out: string[] = []
  for (const name of names.sort().slice(0, CHILDREN_MAX)) if (await has(join(dir, name, '.git'))) out.push(name)
  return out
}

/** 있는 부모까지 링크를 풀고 나머지를 붙인 자리 */
async function realOf(path: string): Promise<{ dir: string; exists: boolean }> {
  const rest: string[] = []
  for (let at = path; ; at = dirname(at)) {
    try {
      const real = await realpath(at)
      // 연결 드라이브와 네트워크로 가는 링크는 풀어야 보입니다.
      if (isNetworkPath(real)) return { dir: real, exists: false }
      if ((await look(real)) !== 'dir') refuse(`폴더가 아니라 파일입니다: ${toDisplayRoot(at)}`)
      return { dir: join(real, ...rest), exists: rest.length === 0 }
    } catch (error) {
      if (error instanceof RagdbError) throw error
      // 이름은 있는데 풀리지 않으면 끊어진 링크이거나 볼 수 없는 폴더입니다.
      if (!isMissing(error) || (await has(at))) refuse(`폴더를 열지 못했습니다: ${toDisplayRoot(at)}`)
      if (dirname(at) === at) refuse(`드라이브를 찾지 못했습니다: ${at}`)
      rest.unshift(parse(at).base)
    }
  }
}

// ───────────────────────────── 견주기 ─────────────────────────────

/** child 가 parent 와 같거나 그 안인가(둘 다 toRootKey 의 열쇠) */
const isUnder = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`)
const isAnyUnder = (children: readonly string[], parents: readonly string[]): boolean => children.some((child) => parents.some((parent) => isUnder(child, parent)))

/** 적힌 자리와 실제 자리의 열쇠. 풀리지 않으면(빠진 드라이브, 네트워크) 적힌 자리만 */
async function keysOf(path: string): Promise<string[]> {
  return [...new Set([toRootKey(path), ...(isNetworkPath(path) ? [] : await disk.realKeysOf([path]))])]
}

/** 고른 폴더에서의 상대 자리(구분자 /). 폴더 자신이거나 밖이면 null */
async function insideOf(dir: string, path: string): Promise<string | null> {
  if (path === '') return null
  const key = toRootKey(dir)
  const from = toDisplayRoot(dir).split('/').length
  const at = (one: string): string | null => (toRootKey(one) !== key && isUnder(toRootKey(one), key) ? toDisplayRoot(one).split('/').slice(from).join('/') : null)
  const written = at(path)
  if (written !== null || isNetworkPath(path)) return written
  try {
    return at(await realpath(path))
  } catch {
    return null
  }
}

// ───────────────────────────── 쓸 수 있나 ─────────────────────────────

/** 1: 글자만 보고 아는 것 */
function checkText(input: string): string {
  if (isNetworkPath(input)) refuse('네트워크 위치에는 받지 않습니다. 이 PC의 폴더를 골라 주세요.')
  // 윈도우의 '/work' 는 드라이브가 정해지지 않은 길입니다.
  if (!isAbsolute(input) || (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(input))) refuse('폴더는 이 PC의 절대 경로여야 합니다(예: D:/work).')
  const bad = badPathReason(input)
  if (bad !== null) refuse(`폴더를 쓸 수 없습니다: ${bad}`)
  const parts = input.slice(parse(input).root.length).split(process.platform === 'win32' ? /[\\/]/ : '/').filter((part) => part !== '')
  const wrong = parts.find((part) => part === '.' || part === '..' || disk.badNamePart(part))
  if (wrong !== undefined) refuse(`폴더 이름으로 쓸 수 없는 것이 있습니다: ${wrong}`)
  return resolve(input)
}

/** 고른 폴더에 이 프로젝트를 받아도 되는가. 못 쓰면 400 이나 409 가 되는 RagdbError */
export async function checkPlace(deps: PlaceDeps, scope: Scope, input: string, projectId: string, repoRoots: readonly string[]): Promise<Place> {
  const written = checkText(input)
  const { dir: real, exists } = await realOf(written)
  if (isNetworkPath(real)) refuse('네트워크 위치로 이어지는 폴더에는 받지 않습니다. 이 PC의 폴더를 골라 주세요.')
  const dir = toDisplayRoot(real)
  if (dir.length > DIR_MAX) refuse(`폴더의 경로가 깁니다(${dir.length}자). ${DIR_MAX}자 안의 폴더를 골라 주세요.`)
  const keys = [...new Set([toRootKey(written), toRootKey(real)])]

  if (parse(real).root === real || parse(written).root === written) refuse('드라이브의 맨 위에는 받지 않습니다. 그 안의 폴더를 골라 주세요.')
  if (isAnyUnder(await keysOf(homedir()), keys)) refuse('사용자 폴더 자신이나 그것을 품은 폴더에는 받지 않습니다. 그 안의 폴더를 골라 주세요.')
  const home = await keysOf(deps.home.root)
  if (isAnyUnder(keys, home) || isAnyUnder(home, keys)) refuse('이 프로그램의 데이터 폴더와 겹치는 폴더에는 받지 않습니다. 다른 폴더를 골라 주세요.')

  const rows = await deps.db.selectFrom('source').select('root_path').where('workspace_id', '=', scope.workspaceId).where('removed_at', 'is', null).execute()
  const sources = await Promise.all(rows.flatMap((row) => (row.root_path === null || row.root_path === '' ? [] : [row.root_path])).map(async (root) => ({ root, keys: await keysOf(root) })))
  const guide = keys.map((key) => `${key}/guide`)
  const inGuide = sources.find((source) => isAnyUnder(source.keys, guide))
  if (inGuide !== undefined) refuse(`이 폴더의 guide 폴더에서 자료를 받고 있습니다(${inGuide.root}). 쓴 파일이 다시 자료로 들어오므로 다른 폴더를 골라 주세요.`)

  for (const start of new Set([written, real])) {
    for (let at = dirname(start); ; at = dirname(at)) {
      if (await has(join(at, '.git'))) refuse(`git 저장소 안에는 받지 않습니다: ${toDisplayRoot(at)}`)
      if (dirname(at) === at) break
    }
  }
  if (!exists) return { dir, exists, marker: null }

  let marker: FolderMarker | null = null
  let broken: unknown = null
  try {
    marker = readFolderMarker(dir)
  } catch (error) {
    broken = error
  }
  const isOurs = marker !== null && marker.kind === 'project' && marker.owner === projectId
  // 받은 폴더를 나중에 git 저장소로 만든 것은 다시 받을 수 있습니다.
  if (!isOurs && (await has(join(dir, '.git')))) refuse(`git 저장소 안에는 받지 않습니다: ${dir}`)
  if (broken !== null) throw broken
  if (marker !== null && !isOurs) clash(`이 폴더에는 다른 것을 받아 두었습니다. 다른 폴더를 골라 주세요. ${FAR}`, { beside: `${dir}-guide` })

  if (marker === null) {
    const repos = await Promise.all(repoRoots.map((root) => insideOf(dir, root)))
    if (repos.every((at) => at === null) && !isEmpty(dir)) clash('비어 있지 않은 폴더입니다. 빈 폴더나 새 폴더, 또는 이 프로젝트의 저장소가 든 폴더를 골라 주세요.')
    if ((await look(join(dir, 'guide'))) === 'dir' && !isEmpty(join(dir, 'guide'))) clash(`이 폴더에는 이미 guide 폴더가 있습니다. 섞이지 않게 새 폴더에 받아 주세요. ${FAR}`, { beside: `${dir}-guide` })
  }
  for (const folder of OUR_FOLDERS) {
    const kind = await look(join(dir, folder))
    if (kind === null) continue
    if (kind !== 'dir') clash(`${folder} 자리에 폴더가 아닌 것이나 링크가 있습니다. 새 폴더에 받아 주세요.`)
    if (await has(join(dir, folder, '.git'))) clash(`${folder} 폴더가 git 저장소입니다. 새 폴더에 받아 주세요.`)
  }
  return { dir, exists, marker }
}

// ───────────────────────────── 권하는 자리 ─────────────────────────────

/** 저장소가 가장 많이 든 윗 폴더. 같으면 짧은 것 */
function commonParent(repoRoots: readonly string[]): string | null {
  const counts = new Map<string, { dir: string; count: number }>()
  for (const root of repoRoots) {
    if (root === '') continue
    const dir = dirname(resolve(root))
    const have = counts.get(toRootKey(dir))
    if (have === undefined) counts.set(toRootKey(dir), { dir, count: 1 })
    else have.count += 1
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.dir.length - b.dir.length || (a.dir < b.dir ? -1 : 1))[0]?.dir ?? null
}

/** 검사를 지난 자리만 권합니다. 고르는 것은 사용자입니다 */
export async function suggestPlaces(deps: PlaceDeps, scope: Scope, projectId: string, repoRoots: readonly string[], lastDir: string | null): Promise<Pick<v1.ProjectFolderPlan, 'places' | 'blocked'>> {
  const places: v1.ProjectFolderPlan['places'] = []
  const tried = async (dir: string): Promise<Place | RagdbError> => {
    try {
      return await checkPlace(deps, scope, dir, projectId, repoRoots)
    } catch (error) {
      if (error instanceof RagdbError) return error
      throw error
    }
  }
  const put = async (dir: string, why: (typeof places)[number]['why']): Promise<void> => {
    if (places.some((one) => toRootKey(one.dir) === toRootKey(dir))) return
    const inside = await Promise.all(repoRoots.map((root) => insideOf(dir, root)))
    places.push({ dir, why, repos: inside.filter((at) => at !== null).length })
  }

  if (lastDir !== null) {
    const last = await tried(lastDir)
    if (!(last instanceof RagdbError)) await put(last.dir, 'last')
  }
  const parent = commonParent(repoRoots)
  if (parent === null) return { places, blocked: null }
  const shown = toDisplayRoot(parent)
  const found = await tried(parent)
  if (found instanceof RagdbError) {
    const next = found.detail?.beside
    if (typeof next === 'string') {
      const beside = await tried(next)
      if (!(beside instanceof RagdbError)) await put(beside.dir, 'beside')
    }
    return { places, blocked: { dir: shown, message: found.message } }
  }
  if (places.some((one) => toRootKey(one.dir) === toRootKey(found.dir))) return { places, blocked: null }
  if (!found.exists) return { places, blocked: { dir: shown, message: `${shown} 폴더를 찾지 못했습니다. 다른 폴더를 골라 주세요.` } }
  const near = await childRepos(found.dir)
  const mine = new Set((await Promise.all(repoRoots.map((root) => insideOf(found.dir, root)))).flatMap((at) => (at === null ? [] : [toRootKey(join(found.dir, at))])))
  const others = near.filter((name) => !mine.has(toRootKey(join(found.dir, name)))).length
  if (others * 2 > near.length) {
    return { places, blocked: { dir: shown, message: `${shown}에는 이 프로젝트와 관계없는 저장소가 더 많습니다. 지도가 그 저장소에서도 읽히므로 권하지 않습니다. 그래도 쓰려면 [다른 폴더 고르기]에서 고릅니다.` } }
  }
  await put(found.dir, 'parent')
  return { places, blocked: null }
}

// ───────────────────────────── 둘레 ─────────────────────────────

const hasClaude = async (dir: string): Promise<boolean> => (await has(join(dir, 'CLAUDE.md'))) || (await has(join(dir, '.claude', 'CLAUDE.md')))
const readOrNull = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** 고른 폴더 자신의 AGENTS.md 가 우리 지도 때문에 읽히지 않게 되는가 */
async function isSelfSilenced(dir: string, map: v1.FolderMapState): Promise<boolean> {
  if ((await look(join(dir, 'AGENTS.md'))) === null) return false
  // 지도가 새로 생기는 것이면, 다른 지침 파일이 있을 때는 이미 읽히지 않던 것입니다.
  if (map === 'new' && (await hasClaude(dir))) return false
  let ours: readonly string[] | undefined
  try {
    ours = readFolderMarker(dir)?.files['AGENTS.md']?.hash
  } catch {
    ours = undefined
  }
  const text = readOrNull(join(dir, 'AGENTS.md'))
  if (text !== null && ours?.includes(hashOf(text)) === true) return false
  // 우리가 쓰는 구역에는 '@' 가 없으므로 파일 전체에서 찾습니다.
  return !/(^|\s)@(\.\/)?AGENTS\.md(\s|$)/i.test(readOrNull(join(dir, 'CLAUDE.md')) ?? '')
}

/** 고른 폴더와 저장소의 사이. outside 는 화면에만 보이는 절대 경로입니다 */
export async function surroundings(dir: string, repos: readonly FolderRepo[], map: v1.FolderMapState): Promise<Pick<v1.ProjectFolderCheck, 'repos' | 'silenced' | 'otherRepos'> & { outside: string[] }> {
  const reach = await Promise.all(repos.map(async (repo) => ({ label: repo.label, at: await insideOf(dir, repo.root) })))
  const outside = repos.flatMap((repo, index) => (reach[index]?.at === null && repo.root !== '' ? [toDisplayRoot(repo.root)] : [])).slice(0, OUTSIDE_MAX)
  const mine = new Map(reach.flatMap(({ at }) => (at === null ? [] : [[toRootKey(join(dir, at)), at] as const])))
  const near = await childRepos(dir)
  const isMine = (name: string): boolean => mine.has(toRootKey(join(dir, name)))

  const silenced: v1.FolderSilenced[] = []
  // 우리 구역이 없는 CLAUDE.md 가 전부터 있으면 우리 때문에 달라지는 것이 없습니다.
  if (map !== 'foreign') {
    if (await isSelfSilenced(dir, map)) silenced.push({ at: '', mine: false })
    const all = new Map<string, v1.FolderSilenced>([...mine.values()].map((at) => [toRootKey(join(dir, at)), { at, mine: true }]))
    for (const name of near) if (!isMine(name)) all.set(toRootKey(join(dir, name)), { at: name, mine: false })
    for (const one of [...all.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || (a.at < b.at ? -1 : 1))) {
      if ((await has(join(dir, one.at, 'AGENTS.md'))) && !(await hasClaude(join(dir, one.at)))) silenced.push(one)
    }
  }
  return { repos: reach, silenced: silenced.slice(0, SILENCED_MAX), otherRepos: near.filter((name) => !isMine(name)).length, outside }
}

/** 수집 경로 ID → 이 폴더에서의 상대 자리. 밖이면 null */
export async function placesOf(dir: string, sourceRoots: ReadonlyMap<string, string>): Promise<Map<string, string | null>> {
  return new Map(await Promise.all([...sourceRoots].map(async ([id, root]) => [id, await insideOf(dir, root)] as const)))
}
