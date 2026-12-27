/**
 * 폴더로 받을 재료 — 문서와 갈래, 저장소, 넣지 않는 것의 수. 장부를 읽기만 합니다. 자료의 글은 읽지 않습니다.
 * 이음과 어긋남, 글 속의 비밀 값은 여기서 보지 않습니다(service.ts).
 */
import { homedir } from 'node:os'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, parse, resolve } from 'node:path'
import { v1, type ItemId, type ProductProjectId } from '@ragdb/contract'
import { toDisplayRoot, toRootKey, type DataHome, type Scope } from '@ragdb/core'
import { bodyVisibleItems, type Store } from '@ragdb/store'
import { loadExportRows } from '../../export/rows.ts'
import { isNetworkPath } from '../../routes/v1/index.ts'
import { mailDomains } from '../docs/look.ts'
import { readProjectDocs, tallyDocs, type ProjectDoc } from '../docs/read.ts'
import { repoFacts } from '../repo-facts.ts'
import { projectRepos } from '../sections/find.ts'
import { pathOf } from '../sections/notice.ts'
import { isTalk } from './clean.ts'

type Db = Store['db']

export const FOLDER_DOCS_MAX = 1_000
const ID_CHUNK = 500

export interface FolderRepo {
  id: string
  /** 같은 이름의 저장소가 또 있으면 길이 붙은 이름 */
  label: string
  name: string
  /** 절대 경로. 글에 쓰지 않습니다. 모르면 빈 글 */
  root: string
  /** 장부에 적힌 그대로. 글에는 publicRemote 를 거쳐 싣습니다 */
  remote: string | null
  branch: string | null
  head: string | null
  committedAt: number | null
  language: string | null
  /** 원격이 같은 더 새 벌이 프로젝트에 있음 */
  older: boolean
}

export interface FolderDoc {
  doc: ProjectDoc
  sha256: string
  revisionId: string
  /** 저장소 이름이 앞에 온 경로(이 폴더 밖일 때 보이는 자리) */
  label: string
  /** 압축이나 메일 안의 자료라 디스크에 따로 있지 않음 */
  inArchive: boolean
  /** 하나씩 골라야 들어가는 까닭 */
  hold: 'mail' | 'talk' | null
}

export interface Material {
  projectName: string
  space: v1.DocsSpace
  /** 넣을 문서(고른 메일 · 통화 · 회의까지). 갈래가 정해진 것 먼저, 그다음 경로 차례 */
  docs: FolderDoc[]
  /** 골라야 들어가는 문서 모두(고른 것도) */
  choose: FolderDoc[]
  /** 넣을 것인데 지금 글을 읽지 못하는 문서(읽는 중, 읽기 실패). 전에 쓴 파일을 지우지 않습니다 */
  waiting: Set<string>
  repos: FolderRepo[]
  /** large 와 secret 은 글을 읽은 뒤에 셉니다 */
  left: v1.FolderLeft
  /** 비밀 의심 · 격리 · 정리에서 뺀 문서의 수 */
  held: number
  /** 갈래를 보려고 아직 읽는 중인 문서의 수 */
  reading: number
  /** 수집 경로 ID → 뿌리의 절대 경로 */
  sourceRoots: Map<string, string>
  /** maskText 에 줄 이 PC 의 자리. 긴 것부터 */
  roots: string[]
}

export interface CollectDeps {
  db: Db
  home: Pick<DataHome, 'root'>
}

function chunksOf<T>(values: readonly T[]): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += ID_CHUNK) out.push(values.slice(at, at + ID_CHUNK))
  return out
}

/** 가릴 자리: 수집 경로와 그 윗 폴더, 데이터 폴더, 사용자 폴더. 적힌 자리와 실제 자리 모두 */
async function maskRoots(sourceRoots: Iterable<string>, home: string): Promise<string[]> {
  const user = homedir()
  const out = new Map<string, string>()
  const put = (path: string): void => {
    const abs = resolve(path)
    // 드라이브의 맨 위와 사용자 폴더들의 윗자리는 뺍니다. 앞만 가리면 뒤의 이름이 남습니다.
    if (parse(abs).root === abs || toRootKey(abs) === toRootKey(dirname(user))) return
    out.set(toRootKey(abs), toDisplayRoot(abs))
  }
  const both = async (path: string, withParent: boolean): Promise<void> => {
    const real = isNetworkPath(path) ? path : await realpath(path).catch(() => path)
    for (const one of [path, real]) {
      put(one)
      if (withParent) put(dirname(resolve(one)))
    }
  }
  for (const root of sourceRoots) await both(root, true)
  await both(home, false)
  await both(user, false)
  return [...out.values()].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
}

async function reposOf(db: Db, scope: Scope): Promise<FolderRepo[]> {
  const older = new Set((await projectRepos(db, scope)).filter((repo) => repo.older).map((repo) => repo.id))
  return (await repoFacts(db, scope))
    .filter((repo) => repo.given > 0)
    .map((repo) => ({
      id: repo.id,
      label: repo.label,
      name: repo.name,
      root: isAbsolute(repo.location) ? resolve(repo.location) : '',
      remote: repo.remoteUrl,
      branch: repo.branch,
      head: repo.headCommit,
      committedAt: repo.lastCommitAt,
      language: repo.languages[0]?.name ?? null,
      older: older.has(repo.id),
    }))
}

/** scope 는 프로젝트가 든 범위, picked 는 사람이 고른 메일 · 통화 · 회의 자료의 번호. 기본 프로젝트면 null */
export async function collect(deps: CollectDeps, scope: Scope, picked: ReadonlySet<string>): Promise<Material | null> {
  const { db } = deps
  const read = await readProjectDocs(db, scope, 'all')
  if (read === null) return null
  const project = await db.selectFrom('project').select('name').where('workspace_id', '=', scope.workspaceId).where('id', '=', scope.projectId as ProductProjectId).executeTakeFirst()
  const sources = await db.selectFrom('source').select(['id', 'name', 'root_path']).where('workspace_id', '=', scope.workspaceId).execute()
  const sourceRoots = new Map(sources.flatMap((source) => (source.root_path === null || source.root_path === '' ? [] : [[source.id as string, source.root_path] as const])))
  /** 수집 경로의 이름과 길 전체. '면담/3월' 처럼 까닭이 윗 폴더의 이름에 있기도 합니다 */
  const sourceNames = new Map(sources.map((source) => [source.id as string, [source.name, source.root_path ?? '']]))

  const seen = read.docs.filter((doc) => !doc.vanished)
  const given = seen.filter((doc) => doc.bodyVisible)
  const left: v1.FolderLeft = { noText: 0, unread: 0, failed: 0, large: 0, secret: 0, over: 0, unpicked: 0, boilerplate: 0 }
  let held = seen.length - given.length

  const states = new Map((await loadExportRows(db, scope)).rows.map((row) => [row.id, row.state]))
  const now = new Map<string, { revisionId: string; sha256: string; inArchive: boolean }>()
  const mailed = new Set<string>()
  for (const ids of chunksOf(given.map((doc) => doc.itemId))) {
    const rows = await bodyVisibleItems(db, scope)
      .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'i.key_kind', 'r.id as revision_id', 'r.sha256'])
      .where('i.id', 'in', ids)
      .execute()
    for (const row of rows) now.set(row.id, { revisionId: row.revision_id, sha256: row.sha256, inArchive: row.key_kind === 'archive' })
    for (const id of (await mailDomains(db, scope, ids as ItemId[])).keys()) mailed.add(id)
  }

  const docs: FolderDoc[] = []
  const choose: FolderDoc[] = []
  const waiting = new Set<string>()
  for (const doc of given) {
    if (doc.kind === v1.DOC_KIND_OTHER && doc.by === null) {
      left.boilerplate += 1
      continue
    }
    const hold = mailed.has(doc.itemId) ? 'mail' : isTalk(doc.path, doc.title ?? '', doc.place.repo ?? '', ...(sourceNames.get(doc.sourceId) ?? [])) ? 'talk' : null
    const isWanted = hold === null || picked.has(doc.itemId)
    const state = states.get(doc.itemId)
    const revision = now.get(doc.itemId)
    if (state === 'secret' || state === 'quarantine' || state === 'excluded') held += 1
    else if (state === 'info-only' || state === 'empty') left.noText += 1
    else if (state !== 'text' || revision === undefined) {
      left[state === 'failed' ? 'failed' : 'unread'] += 1
      if (isWanted) waiting.add(doc.itemId)
    } else {
      const one: FolderDoc = { doc, ...revision, label: pathOf({ repoLabel: doc.place.repo, path: doc.path }), hold }
      if (hold !== null) choose.push(one)
      if (isWanted) docs.push(one)
      else left.unpicked += 1
    }
  }
  // 문서는 이미 경로 차례입니다. sort 는 그 차례를 지킵니다.
  const isLoose = ({ doc }: FolderDoc): boolean => doc.kind === null || doc.kind === v1.DOC_KIND_OTHER
  docs.sort((a, b) => Number(isLoose(a)) - Number(isLoose(b)))
  left.over = docs.splice(FOLDER_DOCS_MAX).length

  return {
    projectName: project?.name ?? '',
    space: read.space,
    docs,
    choose,
    waiting,
    repos: await reposOf(db, scope),
    left,
    held,
    reading: tallyDocs({ ...read, docs: given }).reading,
    sourceRoots,
    roots: await maskRoots(sourceRoots.values(), deps.home.root),
  }
}
