/**
 * 절마다의 방향: 절은 그대로인데 코드가 뒤에 바뀐 것과, 새로 적힌 주소를 찾지 못한 것. 읽기만 합니다.
 *
 * 앞뒤는 판이 처음 생긴 묶음으로 봅니다. seen_at 은 쓰지 않습니다 — 같은 내용을 다시 받으면 지금 판의 seen_at 이 덮여,
 * 그대로인 문서가 늘 코드보다 새것으로 보입니다.
 * 벗어난 것인지 맞춰 고친 것인지는 여기서 알 수 없습니다. 말하는 쪽(notice.ts)이 그렇게 적습니다.
 */
import type { ItemId } from '@ragdb/contract'
import type { Scope, SearchIndex } from '@ragdb/core'
import { searchWords } from '@ragdb/search'
import { bodyVisibleItems, num } from '@ragdb/store'
import { lineOfSegment, withoutComments } from '../../drift/code-text.ts'
import { extractMentions } from '../../drift/mentions.ts'
import { isGenericPart, partsOf } from '../../drift/routes.ts'
import { inProject } from '../repo-links.ts'
import { codeText, definitionOf, wantedOf, type CodeText, type Definition, type Wanted } from './definition.ts'
import { splitSections } from './split.ts'
import { SURE_WHY, type DocRef, type LinkedSection, type RevisionRef, type SectionDeps, type SectionLink, type SectionNote } from './types.ts'

const DAY = 86_400_000
/** 수집 경로가 다르면 묶음의 시작이 이만큼 넘게 늦어야 뒤로 봅니다. 따로 넣은 폴더는 함께 고쳐도 조금씩 어긋나게 받습니다 */
const APART = DAY
const ID_CHUNK = 300
const SEARCH_HITS = 50
const CODE_KIND = /^code\/(?:code|config|test)$/

export interface DirectionDeps extends SectionDeps {
  /** 주소의 마디가 코드에 있는지 볼 때 씁니다. 없으면 코드의 글을 하나씩 읽습니다 */
  search?: SearchIndex
}

class OutOfTime extends Error {}

/** 내용에서만 나오는 것(판의 글과 경로 → 정의, 판의 글 → 절의 표지)만 기억합니다. 격리와 프로젝트 이음은 부를 때마다 장부에서 봅니다 */
const definitions = new Map<string, Definition | null>()
const sectionKeys = new Map<string, ReadonlySet<string>>()
function remember<T>(memo: Map<string, T>, max: number, key: string, value: T): T {
  if (memo.size >= max) memo.delete(memo.keys().next().value as string)
  memo.set(key, value)
  return value
}

/**
 * 절에 notes 를 채워 돌려줍니다(받은 것은 고치지 않습니다). deps.clock 이 deadline(밀리초)을 넘기면 멈춥니다.
 * settled 가 거짓이면(아직 받거나 읽는 코드가 있음) 새로 적힌 주소를 찾지 못했다고 하지 않습니다.
 * cut 은 코드가 뒤에 바뀌었는지를 다 보지 못했을 때만 참입니다. 새로 적힌 주소를 다 보지 못한 것은 말하지 않을 뿐입니다.
 */
export async function addNotes(deps: DirectionDeps, scope: Scope, doc: DocRef, sections: LinkedSection[], deadline: number, settled = true): Promise<{ sections: LinkedSection[]; cut: boolean }> {
  const out = sections.map((section) => ({ ...section, notes: [...section.notes] }))
  const textOf = async (sha256: string): Promise<string | null> => {
    if (deps.clock.now() > deadline) throw new OutOfTime()
    const read = await deps.extractor.readText(scope, sha256)
    return read.status === 'ok' ? read.value.text : null
  }
  let cut = true
  try {
    await addCodeLater(deps, scope, doc, out, textOf)
    cut = false
    if (settled) await addNotFound(deps, scope, doc, out, textOf)
  } catch (error) {
    if (!(error instanceof OutOfTime)) throw error
  }
  return { sections: out, cut }
}

type TextOf = (sha256: string) => Promise<string | null>

interface History {
  path: string
  /** 새것이 뒤. 마지막이 지금 판 */
  revisions: RevisionRef[]
}

/** 자료마다의 판. 되돌린 묶음의 판과 지금 판 뒤의 것은 넣지 않습니다. 볼 수 없는 자료는 나오지 않습니다 */
async function historiesOf(deps: SectionDeps, scope: Scope, itemIds: readonly ItemId[]): Promise<Map<ItemId, History>> {
  const out = new Map<ItemId, History>()
  const closed = new Set<ItemId>()
  for (let at = 0; at < itemIds.length; at += ID_CHUNK) {
    const rows = await bodyVisibleItems(deps.store.db, scope)
      .innerJoin('item_revision as r', (join) => join.onRef('r.item_id', '=', 'i.id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .innerJoin('batch as b', (join) => join.onRef('b.id', '=', 'r.batch_id').onRef('b.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'i.display_path', 'i.source_id', 'i.current_revision_id', 'r.id as revision_id', 'r.sha256', 'b.no', 'b.started_at'])
      .where('i.id', 'in', itemIds.slice(at, at + ID_CHUNK))
      .where('b.reverted_at', 'is', null)
      .orderBy('i.id')
      .orderBy('r.seq')
      .execute()
    for (const row of rows) {
      if (closed.has(row.id)) continue
      const have = out.get(row.id) ?? { path: row.display_path, revisions: [] }
      have.revisions.push({ sha256: row.sha256, no: num(row.no), at: num(row.started_at), sourceId: row.source_id })
      out.set(row.id, have)
      if (row.revision_id === row.current_revision_id) closed.add(row.id)
    }
  }
  for (const id of out.keys()) if (!closed.has(id)) out.delete(id)
  return out
}

/** 코드의 판이 문서의 판보다 뒤에 왔나. 같은 묶음은 뒤가 아닙니다 */
const isAfter = (code: RevisionRef, doc: RevisionRef): boolean => (code.sourceId === doc.sourceId ? code.no > doc.no : code.at > doc.at + APART)

// ───────────────────────────── 코드가 뒤에 바뀜 ─────────────────────────────

/** 방향을 보는 이음: 자리가 확실하고 정의가 하나로 정해진 이름과 주소 */
const isTraced = (link: SectionLink): boolean => link.kind !== 'file' && link.traceable && SURE_WHY.has(link.why) && link.at.length === 1

async function addCodeLater(deps: SectionDeps, scope: Scope, doc: DocRef, sections: readonly LinkedSection[], textOf: TextOf): Promise<void> {
  const traced = sections.flatMap((section) => section.links.filter(isTraced).map((link) => ({ section, link, place: link.at[0] as SectionLink['at'][number] })))
  if (traced.length === 0) return
  const histories = await historiesOf(deps, scope, [...new Set([doc.itemId, ...traced.map((one) => one.place.itemId)])])
  const docs = histories.get(doc.itemId)?.revisions
  if (docs === undefined) return

  const codes = new Map<string, CodeText | null>()
  const definitionIn = async (path: string, sha256: string, wanted: Wanted): Promise<Definition | null> => {
    const file = `${sha256}\n${path}`
    const key = `${file}\n${JSON.stringify(wanted)}`
    const have = definitions.get(key)
    if (have !== undefined) return have
    let code = codes.get(file)
    if (code === undefined) {
      const text = await textOf(sha256)
      code = text === null ? null : codeText(path, text)
      codes.set(file, code)
    }
    // 읽지 못한 것은 기억하지 않습니다. 나중에 읽힐 수 있습니다.
    return code === null ? null : remember(definitions, 5000, key, definitionOf(code, wanted))
  }

  /** 문서의 이 판 때의 코드의 판 */
  const codeAt = (code: History, written: RevisionRef): number => Math.max(0, code.revisions.findLastIndex((one) => !isAfter(one, written)))

  /** from 째 판부터 보아, 지금의 정의가 처음 나온 코드의 판. 말할 것이 없으면 null */
  const changedAt = async (code: History, wanted: Wanted, from: number): Promise<RevisionRef | null> => {
    const { path, revisions } = code
    let hi = revisions.length - 1
    let lo = from
    if (lo === hi) return null
    const now = await definitionIn(path, (revisions[hi] as RevisionRef).sha256, wanted)
    if (now === null || now.dup) return null
    const at = (index: number): Promise<Definition | null> => definitionIn(path, (revisions[index] as RevisionRef).sha256, now.same)
    let before = await at(lo)
    if (before?.key === now.key) return null
    // lo 의 정의는 늘 지금과 다르고 hi 의 정의는 늘 지금과 같습니다.
    while (hi - lo > 1) {
      const middle = (lo + hi) >> 1
      const one = await at(middle)
      if (one?.key === now.key) hi = middle
      else [lo, before] = [middle, one]
    }
    // 앞 판에 없던 이름은 문서에 먼저 적혔다가 생긴 것입니다.
    return before === null || before.dup ? null : (revisions[hi] as RevisionRef)
  }

  const keysOf = async (sha256: string): Promise<ReadonlySet<string> | null> => {
    const key = `${sha256}\n${doc.extension}`
    const have = sectionKeys.get(key)
    if (have !== undefined) return have
    const text = await textOf(sha256)
    return text === null ? null : remember(sectionKeys, 500, key, new Set(splitSections(doc.extension, text).map((one) => one.bodyKey)))
  }

  const holds = async (old: RevisionRef, section: LinkedSection): Promise<boolean> => (await keysOf(old.sha256))?.has(section.bodyKey) === true
  /** 지금 절의 글이 적힌 문서의 판(반씩 좁혀 찾습니다). 첫 판부터 있었으면 0 */
  const starts = new Map<string, number>()
  const writtenAt = async (section: LinkedSection): Promise<number> => {
    const have = starts.get(section.bodyKey)
    if (have !== undefined) return have
    let hi = 0
    if (!(await holds(docs[0] as RevisionRef, section))) {
      let lo = 0
      hi = docs.length - 1
      while (hi - lo > 1) {
        const middle = (lo + hi) >> 1
        if (await holds(docs[middle] as RevisionRef, section)) hi = middle
        else lo = middle
      }
    }
    starts.set(section.bodyKey, hi)
    return hi
  }

  const changes = new Map<string, RevisionRef | null>()
  for (const { section, link, place } of traced) {
    const code = histories.get(place.itemId)
    if (code === undefined) continue
    const wanted = wantedOf(link.kind as 'function' | 'class' | 'api', link.name, link.nameKey, place.line)
    if (section.notes.some((note) => note.kind === 'code-later' && note.itemId === place.itemId && note.name === link.name)) continue
    const changedSince = async (from: number): Promise<RevisionRef | null> => {
      const mark = `${place.itemId}\n${from}\n${JSON.stringify(wanted)}`
      let change = changes.get(mark)
      if (change === undefined) changes.set(mark, (change = await changedAt(code, wanted, from)))
      if (change === null) return null
      const since = change
      // 코드가 바뀌기 전의 마지막 문서에 이 절이 그대로 있어야 합니다. 없으면 절을 함께, 또는 뒤에 고친 것입니다.
      const old = docs.findLast((one) => isAfter(since, one))
      return old !== undefined && (await holds(old, section)) ? since : null
    }
    const first = codeAt(code, docs[0] as RevisionRef)
    let since = await changedSince(first)
    // 코드가 되돌아갔다가 다시 바뀌었을 수 있습니다. 지금 절이 적힌 때부터 다시 봅니다.
    if (since === null && code.revisions.length - first > 2) {
      const again = codeAt(code, docs[await writtenAt(section)] as RevisionRef)
      if (again > first) since = await changedSince(again)
    }
    if (since !== null) section.notes.push({ kind: 'code-later', name: link.name, line: link.line, itemId: place.itemId, since: since.at })
  }
}

// ───────────────────────────── 새로 적힌 주소를 찾지 못함 ─────────────────────────────

const methodOf = (name: string): string | null => /^([A-Z]+) \//.exec(name)?.[1] ?? null

async function addNotFound(deps: DirectionDeps, scope: Scope, doc: DocRef, sections: readonly LinkedSection[], textOf: TextOf): Promise<void> {
  const { db } = deps.store
  const mentions = await bodyVisibleItems(db, scope)
    .innerJoin('doc_mention as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id'))
    .select(['m.name', 'm.name_key', 'm.line', 'm.status', 'm.confidence', 'm.suggestion', 'm.ref_item_id', 'm.ref_line'])
    .where('i.id', '=', doc.itemId)
    .where('m.revision_id', '=', doc.revisionId as never)
    .where('m.kind', '=', 'api')
    .orderBy('m.seq')
    .execute()
  const sectionAt = (line: number): LinkedSection | undefined => sections.find((one) => one.from <= line && line <= one.to)
  const missing = mentions.filter((one) => one.status === 'absent' && one.confidence === 'low' && one.suggestion === null && methodOf(one.name) !== null && sectionAt(one.line) !== undefined)
  if (missing.length === 0) return

  // 받은 첫 판부터 있던 주소는 새로 적힌 것이 아닙니다. 첫 판이 지금 판이면 견줄 것이 없습니다.
  const docs = (await historiesOf(deps, scope, [doc.itemId])).get(doc.itemId)?.revisions ?? []
  const first = docs.length < 2 ? null : await textOf((docs[0] as RevisionRef).sha256)
  if (first === null) return
  const early = extractMentions(first).filter((one) => one.kind === 'api')
  const fresh = missing.filter((one) => !first.includes(one.name) && !early.some((had) => had.key === one.name_key && [null, methodOf(one.name)].includes(methodOf(had.name))))
  if (fresh.length === 0) return

  // 이 문서의 다른 주소가 같은 저장소의 등록에 이어져야, 이 저장소의 등록을 읽을 줄 안다고 봅니다.
  const known = mentions.filter((one) => one.status === 'present' && one.ref_item_id !== null)
  if (known.length === 0) return
  const registered = await bodyVisibleItems(db, scope)
    .innerJoin('code_name as c', (join) => join.onRef('c.item_id', '=', 'i.id').onRef('c.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.repo_id', 'c.name', 'c.line'])
    .where('i.id', 'in', [...new Set(known.map((one) => one.ref_item_id as ItemId))])
    .where('c.kind', '=', 'api')
    .where('c.gone_at', 'is', null)
    .execute()
  const read = registered.filter((row) => /^[A-Z,]+ \//.test(row.name) && row.repo_id !== null && (doc.repoId === null || row.repo_id === doc.repoId))
  const anchors = new Set(known.filter((one) => read.some((row) => row.id === one.ref_item_id && num(row.line) === num(one.ref_line ?? 0))).map((one) => one.name_key))

  for (const one of fresh) {
    if (![...anchors].some((key) => key !== one.name_key)) continue
    const segment = partsOf(one.name_key).findLast((part) => part !== ':' && !isGenericPart(part))
    if (segment === undefined || (await segmentInCode(deps, scope, segment, textOf))) continue
    const note: SectionNote = { kind: 'not-found', name: one.name, line: num(one.line) }
    ;(sectionAt(note.line) as LinkedSection).notes.push(note)
  }
}

/** 주소의 마디가 이 프로젝트의 코드 글자열에 있나. 표로 등록한 주소처럼 규칙이 못 알아본 것일 수 있습니다. 다 보지 못하면 있다고 봅니다 */
async function segmentInCode(deps: DirectionDeps, scope: Scope, segment: string, textOf: TextOf): Promise<boolean> {
  const { db } = deps.store
  let query = bodyVisibleItems(db, scope)
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
    .select(['i.display_path', 'r.sha256'])
    .where('i.id', 'in', inProject(db, scope))
    .where('i.kind', 'in', ['code/code', 'code/config', 'code/test'])
    .where('i.vanished_at', 'is', null)
  if (deps.search !== undefined) {
    const found = await searchWords(deps.search, scope, { q: `"${segment.replace(/["*]/g, ' ').trim()}"`, limit: SEARCH_HITS, maxSnippets: 1, accept: (item) => CODE_KIND.test(item.kind) })
    if (found.status !== 'ok' || found.value.total > found.value.hits.length) return true
    if (found.value.hits.length === 0) return false
    query = query.where('i.id', 'in', found.value.hits.map((hit) => hit.itemId))
  }
  for (const row of await query.execute()) {
    const text = await textOf(row.sha256)
    if (text !== null && lineOfSegment(withoutComments(row.display_path, text), segment) !== null) return true
  }
  return false
}
