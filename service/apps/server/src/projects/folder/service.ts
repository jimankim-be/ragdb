/**
 * 프로젝트를 폴더로 받기 — 재료(collect) · 자리(place) · 글(write-text) · 쓰기(files)를 잇습니다.
 *
 *   plan    받을 것과 권하는 자리. 보기만 합니다
 *   check   고른 폴더에 받으면 어떻게 되나. 보기만 하고, 문서의 글도 읽지 않습니다
 *   write   받기. 모두 지어 본 뒤에 쓰고, 쓴 기록(export_run)을 한 줄 남깁니다
 *
 * write 의 차례는 바꾸지 않습니다: 글 읽기 → 첫 제목과 비밀 값 보기 → 이음 셈 → 내보내도 되는 자료만 다시 거르기 → 이름 · 글 짓기 → 마지막 그물 → 쓰기.
 * 이음을 셈하는 동안 격리될 수 있어, 이름과 목록은 거른 뒤에 짓습니다. 이 PC 의 절대 경로는 응답(dir · outside)에만 있고 파일에는 없습니다.
 */
import { v1, type ItemId } from '@ragdb/contract'
import { findSecrets, RagdbError, toIsoDateTimeKst, toPathKey, withProject, type Clock, type DataHome, type Extractor, type Scope } from '@ragdb/core'
import { bodyVisibleItems, filterBodyVisibleItemIds, visibleItems, type Store } from '@ragdb/store'
import { DOC_EXTENSIONS, DOC_KINDS, type Drift } from '../../drift/drift.ts'
import { isPastOrPlan } from '../../drift/mentions.ts'
import { lastRunOf, recordRun } from '../../export/runs.ts'
import { titleOf } from '../docs/look.ts'
import { isUnsettled } from '../sections/find.ts'
import { linksOfDoc } from '../sections/links.ts'
import { pathOf } from '../sections/notice.ts'
import { isTalk, maskText } from './clean.ts'
import { collect, type FolderDoc, type Material } from './collect.ts'
import { keptInOrder, leftoversOf, mapStateOf, readFolderMarker, stateOf, whyKept, writeFolder, type FolderMarker, type NextFile } from './files.ts'
import { assignPaths, linkPathOf } from './names.ts'
import { checkPlace, placesOf, suggestPlaces, surroundings, type Place } from './place.ts'
import { agentsText, docText, firstDocs, folderOf, ignoredRepos, ignoreText, indexText, isSure, linksText, mapText, placeOf, reposText, writesLinks, type ItemPlace, type LinkState, type TextDoc, type TextLink, type TextRepo } from './write-text.ts'

const TEXT_MAX = 1_000_000
const LINK_MAX_MS = 60_000
const CHOOSE_MAX = 200
const KEPT_MAX = 200
const ID_CHUNK = 500
const MAP_FILE = 'CLAUDE.md'
const TOP_FILES = [MAP_FILE, 'AGENTS.md', 'repos.md', '.gitignore', 'guide/index.md']
const ITEM_ID = /^itm_[0-9a-z_]+$/

export interface ProjectFolderDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  home: DataHome
  clock: Clock
  drift: Pick<Drift, 'digest' | 'pending'>
}

export interface ProjectFolder {
  plan(scope: Scope): Promise<v1.ProjectFolderPlan>
  check(scope: Scope, body: v1.ProjectFolderBody): Promise<v1.ProjectFolderCheck>
  write(scope: Scope, body: v1.ProjectFolderBody): Promise<v1.ProjectFolderResult>
}

/** 글을 읽은 문서와 그 이음 */
interface ReadDoc {
  one: FolderDoc
  text: string
  title: string | null
  state: LinkState
  links: TextLink[]
  unsettled: boolean
}

type Rows = FolderMarker['files']

/** 셈이 길어도 다른 요청이 멈추지 않게 */
const breathe = (): Promise<void> => new Promise((done) => setImmediate(done))
const inOrder = (a: FolderDoc, b: FolderDoc): number => (a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : a.doc.itemId < b.doc.itemId ? -1 : 1)
const nothingToWrite = (): RagdbError => new RagdbError('conflict', '넣을 문서나 저장소가 없습니다.')
const repoRootsOf = (material: Material): string[] => material.repos.map((repo) => repo.root)
/** 고를 수 있는 문서와 지금 읽지 못하는 문서 가운데 사람이 고른 것. 나머지 번호는 버립니다 */
const pickedIn = (material: Material, picked: Iterable<string>): string[] => {
  const known = new Set<string>([...material.choose.map((one) => one.doc.itemId), ...material.waiting])
  return [...new Set(picked)].filter((id) => known.has(id))
}

export function createProjectFolder(deps: ProjectFolderDeps): ProjectFolder {
  const { store, extractor, home, clock, drift } = deps
  const { db } = store

  async function materialOf(scope: Scope, picked: ReadonlySet<string>): Promise<{ material: Material; projectId: string }> {
    const material = scope.projectId === null ? null : await collect({ db, home }, scope, picked)
    if (material === null) throw new RagdbError('conflict', '기본 프로젝트는 폴더로 받지 않습니다.')
    return { material, projectId: scope.projectId as string }
  }

  /** 자료 가운데 지금은 내보내지 않는 것(격리 · 비밀 의심 · 정리에서 뺀 것). 프로젝트에서 빠진 자료도 봅니다 */
  async function heldAmong(scope: Scope, itemIds: Iterable<string>): Promise<Set<string>> {
    const all = withProject(scope, null)
    const ids = [...new Set(itemIds)] as ItemId[]
    const seen: ItemId[] = []
    for (let at = 0; at < ids.length; at += ID_CHUNK) {
      for (const row of await visibleItems(db, all).select('i.id').where('i.id', 'in', ids.slice(at, at + ID_CHUNK)).execute()) seen.push(row.id)
    }
    const given = await filterBodyVisibleItemIds(db, all, seen)
    return new Set(seen.filter((id) => !given.has(id)))
  }
  const idsIn = (rows: Rows): string[] => Object.values(rows).flatMap((row) => [...(row.item === undefined ? [] : [row.item]), ...(row.code ?? [])])

  /** 지금 내보내도 되는 자료와 그 자리 */
  async function placesOfItems(scope: Scope, itemIds: Iterable<string>): Promise<Map<string, { sourceId: string; path: string; inArchive: boolean }>> {
    const ids = [...new Set(itemIds)] as ItemId[]
    const out = new Map<string, { sourceId: string; path: string; inArchive: boolean }>()
    for (let at = 0; at < ids.length; at += ID_CHUNK) {
      const rows = await bodyVisibleItems(db, scope).select(['i.id', 'i.source_id', 'i.display_path', 'i.key_kind']).where('i.id', 'in', ids.slice(at, at + ID_CHUNK)).execute()
      for (const row of rows) out.set(row.id, { sourceId: row.source_id, path: row.display_path, inArchive: row.key_kind === 'archive' })
    }
    return out
  }

  /** 문서 번호 → 파일의 자리. docs 는 inOrder 차례 */
  function pathsFor(docs: readonly FolderDoc[], rows: Rows): Map<string, string> {
    const paths = assignPaths(docs.map(({ doc }) => ({ itemId: doc.itemId, fileName: doc.fileName, extension: doc.extension, folder: folderOf(doc) })), rows)
    if (paths.size !== docs.length) throw new RagdbError('conflict', '문서의 파일 이름을 정하지 못했습니다. 새 폴더에 받아 주세요.')
    return paths
  }
  /** 글을 잠깐 읽지 못하는 문서의 파일. 지우지도 다시 쓰지도 않습니다 */
  const stayOf = (rows: Rows, waiting: ReadonlySet<string>): Set<string> => new Set(Object.entries(rows).flatMap(([rel, row]) => (row.item !== undefined && waiting.has(row.item) ? [rel] : [])))

  // ───────────────────────────── 보기 ─────────────────────────────

  async function lastOf(scope: Scope, projectId: string): Promise<{ dir: string; at: string; rows: Rows; picked: string[] } | null> {
    const run = await lastRunOf(db, scope.workspaceId, 'project', projectId)
    if (run === null) return null
    let marker: FolderMarker | null = null
    try {
      marker = readFolderMarker(run.dir)
    } catch {
      // 표지를 읽지 못해도 조회는 됩니다. 까닭은 그 폴더를 살펴볼 때 나옵니다.
    }
    const isOurs = marker?.owner === projectId
    return { dir: run.dir, at: run.at, rows: isOurs ? (marker?.files ?? {}) : {}, picked: isOurs ? (marker?.picked ?? []).filter((id) => ITEM_ID.test(id)) : [] }
  }

  async function plan(scope: Scope): Promise<v1.ProjectFolderPlan> {
    const last = scope.projectId === null ? null : await lastOf(scope, scope.projectId)
    const { material, projectId } = await materialOf(scope, new Set(last?.picked))
    const known = new Set<string>([...material.choose, ...material.docs].map((one) => one.doc.itemId))
    const picked = (last?.picked ?? []).filter((id) => known.has(id) || material.waiting.has(id)).slice(0, CHOOSE_MAX)
    const { places, blocked } = await suggestPlaces({ db, home }, scope, projectId, repoRootsOf(material), last?.dir ?? null)

    let heldThere = 0
    if (last !== null) {
      const held = await heldAmong(scope, idsIn(last.rows))
      const there = Object.entries(last.rows).flatMap(([rel, row]) => {
        const ids = idsIn({ [rel]: row }).filter((id) => held.has(id))
        if (ids.length === 0) return []
        const { kind } = stateOf(last.dir, rel, row.hash, null)
        // 문서의 수로 셉니다: 이음 파일은 그 문서로, 목록과 지도는 이름이 실린 문서로. 우리 글을 붙이지 않은 CLAUDE.md 는 뺍니다.
        if (kind === 'new' || (row.item === undefined && kind === 'foreign')) return []
        return row.item === undefined ? ids : [row.item]
      })
      heldThere = new Set(there).size
    }
    // 수가 많아 잘릴 때도 이미 고른 것은 보여야 풀 수 있습니다.
    const isPicked = new Set(picked)
    const choose = [...material.choose].sort((a, b) => Number(isPicked.has(b.doc.itemId)) - Number(isPicked.has(a.doc.itemId)) || inOrder(a, b))
    return {
      projectId,
      docs: material.docs.filter((one) => one.hold === null).length,
      repos: material.repos.length,
      held: material.held,
      choose: choose.slice(0, CHOOSE_MAX).map((one) => ({ itemId: one.doc.itemId, name: one.doc.fileName, path: one.label, why: one.hold ?? 'talk' })),
      chooseTotal: choose.length,
      places,
      blocked,
      last: last === null ? null : { dir: last.dir, at: last.at, picked, heldThere },
    }
  }

  async function check(scope: Scope, body: v1.ProjectFolderBody): Promise<v1.ProjectFolderCheck> {
    const { material, projectId } = await materialOf(scope, new Set(body.picked))
    const place = await checkPlace({ db, home }, scope, body.dir, projectId, repoRootsOf(material))
    const { dir, marker } = place
    const rows = marker?.files ?? {}
    const paths = [...pathsFor([...material.docs].sort(inOrder), rows).values()]
    const linkPaths = paths.map(linkPathOf)
    const held = await heldAmong(scope, idsIn(rows))
    const left = await leftoversOf(dir, marker, { paths: [...TOP_FILES, ...paths, ...linkPaths], stay: stayOf(rows, material.waiting), held })
    if (material.docs.length + material.repos.length + left.removes.length === 0) throw nothingToWrite()

    const byKey = new Map(Object.entries(rows).map(([rel, row]) => [toPathKey(rel), row]))
    const kept = [...left.kept]
    let looked = 0
    // 이음 파일은 글을 지어 봐야 쓸지 알므로, 전에 쓴 것만 봅니다.
    for (const path of [...TOP_FILES, ...paths, ...linkPaths.filter((rel) => byKey.has(toPathKey(rel)))]) {
      const row = byKey.get(toPathKey(path))
      const { kind } = stateOf(dir, path, row?.hash, null)
      if (kind === 'edited' || kind === 'foreign' || kind === 'locked') kept.push({ path, why: whyKept(kind, row, held), behind: false })
      if ((looked += 1) % 50 === 0) await breathe()
    }
    const map = mapStateOf(dir, marker)
    const { repos, silenced, otherRepos } = await surroundings(dir, material.repos, map)
    return {
      dir,
      exists: place.exists,
      again: marker !== null,
      map,
      docs: material.docs.length,
      left: material.left,
      kept: keptInOrder(kept).slice(0, KEPT_MAX),
      keptTotal: kept.length,
      removes: left.removes.length,
      repos,
      silenced,
      otherRepos,
    }
  }

  // ───────────────────────────── 짓기 ─────────────────────────────

  interface Reading {
    docs: ReadDoc[]
    left: v1.FolderLeft
    /** 지금 글을 읽지 못하는 문서 */
    waiting: Set<string>
    /** 글 속에 비밀 값이 있는 문서 */
    secrets: Set<string>
    newlyHeld: number
  }

  /** 문서의 글을 읽고, 글을 봐야 아는 까닭으로 뺄 것을 뺍니다 */
  async function readDocs(scope: Scope, material: Material, picked: ReadonlySet<string>): Promise<Reading> {
    const out: Reading = { docs: [], left: { ...material.left }, waiting: new Set(material.waiting), secrets: new Set(), newlyHeld: 0 }
    for (const one of [...material.docs].sort(inOrder)) {
      await breathe()
      const { itemId, extension } = one.doc
      const read = await extractor.readText(scope, one.sha256)
      if (read.status !== 'ok') {
        out.left.failed += 1
        out.waiting.add(itemId)
        continue
      }
      const { text } = read.value
      if (text.length > TEXT_MAX) {
        out.left.large += 1
        continue
      }
      if (findSecrets(text).length > 0) {
        out.left.secret += 1
        out.secrets.add(itemId)
        continue
      }
      const title = titleOf(extension, text)
      // 목록의 제목은 문서 읽기가 적은 것이라, 아직 읽지 않았으면 비었거나 앞 판의 것입니다.
      if (one.hold === null && title !== null && isTalk(title) && !picked.has(itemId)) {
        out.left.unpicked += 1
        out.newlyHeld += 1
        continue
      }
      out.docs.push({ one, text, title, state: 'done', links: [], unsettled: false })
    }
    return out
  }

  /** 문서마다 이음을 셈합니다. 시간이 모자라면 남은 문서는 unfinished. 이음 파일이 없는 문서부터 하므로 다시 받으면 나아갑니다 */
  async function linkDocs(scope: Scope, docs: readonly ReadDoc[], rows: Rows, driftPending: boolean): Promise<void> {
    const have = new Set(Object.entries(rows).flatMap(([rel, row]) => (rel.startsWith('guide/links/') && row.item !== undefined ? [row.item] : [])))
    const deadline = clock.now() + LINK_MAX_MS
    const isLate = (): boolean => clock.now() > deadline
    for (const doc of [...docs].sort((a, b) => Number(have.has(a.one.doc.itemId)) - Number(have.has(b.one.doc.itemId)))) {
      const { itemId, path, extension, sourceId, repoId, itemKind } = doc.one.doc
      if (!(DOC_KINDS as readonly string[]).includes(itemKind) || !DOC_EXTENSIONS.includes(extension)) continue
      if (isPastOrPlan(path, doc.text)) {
        doc.state = 'past'
        continue
      }
      if (isLate()) {
        doc.state = 'unfinished'
        continue
      }
      await breathe()
      // 먼저 봅니다. 뒤에서 도는 견주기가 셈한 뒤에 끝나면, 덜 나온 이음이 다 나온 것처럼 보입니다.
      doc.unsettled = driftPending || (await isUnsettled(db, scope, itemId))
      const sections = await linksOfDoc({ store, extractor, clock }, scope, { itemId, revisionId: doc.one.revisionId, path, extension, sourceId, repoId, text: doc.text }, { from: 1, to: Number.MAX_SAFE_INTEGER }, deadline)
      if (sections.some((section) => section.skipped === true)) doc.state = 'unfinished'
      else doc.links = sections.flatMap(({ title: section, links }) => links.map((link) => ({ section, link })))
    }
  }

  /** 다 보지 못한 문서의 지난번 이음 파일을 그대로 두어도 되나: 같은 판에서 셈했고, 실은 코드가 모두 지금도 내보내는 것일 때만 */
  function isGoodStill(dir: string, rows: Rows, rel: string, doc: ReadDoc, allowed: { has(id: string): boolean }): boolean {
    const row = rows[rel]
    if (row === undefined || row.item !== doc.one.doc.itemId || row.rev !== doc.one.revisionId || row.code === undefined) return false
    return row.code.every((id) => allowed.has(id)) && stateOf(dir, rel, row.hash, null).kind !== 'new'
  }

  /** 마지막 그물: 가릴 것이 남았으면 우리 잘못이므로 아무것도 쓰지 않습니다 */
  async function refuseLeaks(files: ReadonlyMap<string, NextFile>, roots: readonly string[]): Promise<void> {
    for (const [rel, { text }] of files) {
      await breathe()
      if (findSecrets(text).length > 0) throw new RagdbError('conflict', `쓸 글에 비밀 값으로 보이는 것이 있어 아무것도 쓰지 않았습니다: ${rel}`)
      const masked = maskText(text, roots)
      if (masked.paths + masked.logins > 0) throw new RagdbError('internal', `쓸 글에 가려야 할 것이 남아 아무것도 쓰지 않았습니다: ${rel}`)
    }
  }

  async function write(scope: Scope, body: v1.ProjectFolderBody): Promise<v1.ProjectFolderResult> {
    const wanted = new Set(body.picked)
    const { material, projectId } = await materialOf(scope, wanted)
    const place: Place = await checkPlace({ db, home }, scope, body.dir, projectId, repoRootsOf(material))
    const { dir, marker } = place
    const { roots, space } = material
    const rows = marker?.files ?? {}

    // 견주기가 남았는지를 먼저 봅니다(linkDocs 의 까닭과 같음).
    const driftPending = (await drift.pending(scope)) > 0
    const drifted = new Map((await drift.digest(scope)).rows.map((row) => [row.itemId, row]))
    const reading = await readDocs(scope, material, wanted)
    await linkDocs(scope, reading.docs, rows, driftPending)

    // 읽고 셈하는 사이에 격리됐을 수 있어, 쓰기 앞에 문서와 코드를 함께 다시 거릅니다.
    const codeIds = reading.docs.flatMap((doc) => doc.links.flatMap(({ link }) => link.at.map((at) => at.itemId)))
    const items = await placesOfItems(scope, [...reading.docs.map((doc) => doc.one.doc.itemId), ...codeIds, ...idsIn(rows)])
    const docs = reading.docs.filter((doc) => items.has(doc.one.doc.itemId))
    const held = new Set([...(await heldAmong(scope, idsIn(rows))), ...reading.secrets])

    const paths = pathsFor(docs.map((doc) => doc.one), rows)
    const stay = stayOf(rows, reading.waiting)
    const places = await placesOf(dir, material.sourceRoots)
    const before = await surroundings(dir, material.repos, mapStateOf(dir, marker))
    const repos: TextRepo[] = material.repos.map((repo, index) => ({ repo, at: before.repos[index]?.at ?? null }))

    const files = new Map<string, NextFile>()
    const written: Array<{ doc: ReadDoc; made: TextDoc }> = []
    for (const doc of docs) {
      const { one } = doc
      const path = paths.get(one.doc.itemId) as string
      const linkPath = linkPathOf(path)
      if (doc.state === 'unfinished' && isGoodStill(dir, rows, linkPath, doc, items)) {
        doc.state = 'kept'
        stay.add(linkPath)
      }
      let made: TextDoc = {
        doc: one.doc,
        sha256: one.sha256,
        path,
        title: doc.title,
        origin: placeOf({ sourceId: one.doc.sourceId, path: one.doc.path, label: one.label, inArchive: one.inArchive }, places),
        state: doc.state,
        links: doc.links.filter(({ link }) => link.at.every((at) => items.has(at.itemId))),
        drift: drifted.get(one.doc.itemId) ?? null,
      }
      if (writesLinks(made)) {
        const codePlaces = new Map<string, ItemPlace>()
        for (const at of made.links.flatMap(({ link }) => link.at)) {
          const item = items.get(at.itemId)
          if (item !== undefined) codePlaces.set(at.itemId, placeOf({ ...item, label: pathOf(at) }, places))
        }
        const text = linksText({ doc: made, codePlaces, repos, unsettled: doc.unsettled }, roots)
        // 이름이 비밀 값의 꼴이면 이음 파일만 뺍니다.
        if (findSecrets(text).length > 0) made = { ...made, links: [], drift: null }
        else files.set(linkPath, { text, item: one.doc.itemId, rev: one.revisionId, code: [...codePlaces.keys()] })
      }
      written.push({ doc, made })
    }
    for (const { doc, made } of written) {
      await breathe()
      files.set(made.path, { text: docText(space, made, doc.text, roots), item: made.doc.itemId })
    }
    const textDocs = written.map(({ made }) => made)
    // 이름을 실은 문서를 적어 두어, 사람이 고친 목록이나 지도에 격리된 이름이 남으면 알립니다.
    const idsOf = (some: readonly TextDoc[]): string[] => some.map((one) => one.doc.itemId)
    files.set(MAP_FILE, { text: mapText({ projectName: material.projectName, space, repos, docs: textDocs, reading: material.reading }, roots), code: idsOf(firstDocs(space, textDocs)) })
    files.set('AGENTS.md', { text: agentsText() })
    files.set('repos.md', { text: reposText(repos, roots) })
    files.set('.gitignore', { text: ignoreText(repos) })
    files.set('guide/index.md', { text: indexText({ space, docs: textDocs, left: reading.left }, roots), code: idsOf(textDocs) })

    if (docs.length + repos.length + (await leftoversOf(dir, marker, { paths: files.keys(), stay, held })).removes.length === 0) throw nothingToWrite()
    await refuseLeaks(files, roots)

    // 제목을 보고 뺄 문서였는데 사람이 고른 것은, 문서 읽기가 끝나 고를 목록에 들 때까지 기억합니다.
    const picked = [...new Set([...pickedIn(material, wanted), ...docs.flatMap(({ one, title }) => (wanted.has(one.doc.itemId) && isTalk(title ?? '') ? [one.doc.itemId] : []))])].sort()
    const done = await writeFolder(dir, marker, { owner: projectId, files, picked, ignored: ignoredRepos(repos), stay, held }, clock)
    const after = await surroundings(dir, material.repos, done.map)

    const links = { sure: 0, maybe: 0, unfinished: 0 }
    for (const { state, links: found } of textDocs) {
      if (state === 'unfinished' || state === 'kept') links.unfinished += 1
      for (const { link } of found) links[isSure(link) ? 'sure' : 'maybe'] += 1
    }
    const at = clock.now()
    const counts = { written: done.written, same: done.same, removed: done.removed, docs: docs.length }
    await recordRun(store, { workspaceId: scope.workspaceId, kind: 'project', datasetId: projectId, dir, at, numbers: { ...counts, kept: done.kept.length } })
    return {
      dir,
      at: toIsoDateTimeKst(at),
      map: done.map,
      ...counts,
      links,
      left: reading.left,
      newlyHeld: reading.newlyHeld,
      kept: done.kept.slice(0, KEPT_MAX),
      keptTotal: done.kept.length,
      repos: after.repos,
      silenced: after.silenced,
      outside: after.outside,
      snippet: done.map === 'foreign' ? (files.get(MAP_FILE)?.text ?? null) : null,
    }
  }

  return { plan, check, write }
}
