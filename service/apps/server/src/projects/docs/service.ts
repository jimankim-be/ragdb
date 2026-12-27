/**
 * 문서 갈래의 쓰임새 — 문서 탭의 조회와, 사람이 하는 일(나누기 · 아님 · 되돌리기 · 형식 고치기). 응답의 원본은 v1/project-docs.ts 입니다.
 * scope 는 주소의 프로젝트로 정한 범위입니다. 기본 프로젝트면 모두 conflict 입니다. 조회는 장부를 바꾸지 않습니다.
 *
 * 되돌리기는 둘이고 뜻이 다릅니다.
 *   undo        방금 한 일(change_id)의 앞 값으로 돌립니다. 그 뒤에 다시 바뀐 문서는 통째로 건너뜁니다
 *   changeAuto  알아서 나눈 것을 '아님'으로 바꾸거나(다시 저절로 나뉘지 않음) 다시 나눕니다. 이것도 undo 로 되돌릴 수 있습니다
 */
import { v1, type DocKindChangeId, type IdFactory, type ItemId, type ProductProjectId } from '@ragdb/contract'
import { RagdbError, type Clock, type Scope } from '@ragdb/core'
import { num, visibleItems, type Database, type ProjectDocKindTable, type Store } from '@ragdb/store'
import type { Transaction } from 'kysely'
import type { Drift } from '../../drift/drift.ts'
import { docKindSubjects } from '../../llm/doc-kind.ts'
import { plainLine } from '../../plain-line.ts'
import { docsStalled } from '../space.ts'
import { areDocsBusy } from './busy.ts'
import { docGroupsOf, parseSpaceKinds, readDocsSpace, readProjectDocs, tallyDocs, type ProjectDoc, type ProjectDocs, type SpaceKinds } from './read.ts'

type Trx = Transaction<Database>
type Row = ProjectDocKindTable

const CHUNK = 400

export const DEFAULT_PROJECT_MESSAGE = '기본 프로젝트에는 문서 갈래가 없습니다'

export interface ProjectDocsDeps {
  store: Store
  clock: Clock
  ids: Pick<IdFactory, 'newId'>
  drift: Pick<Drift, 'digest'>
  /** 가까운 문서로 짐작한 갈래마다의 문서 번호(embedding/more.ts). 없으면 near 묶음은 비어 있습니다 */
  near?: (scope: Scope) => Promise<Array<{ kind: v1.DocKindKey; docs: Array<{ itemId: string }> }> | null>
}

const iso = (millis: number | null): string | null => (millis === null || millis <= 0 ? null : new Date(millis).toISOString())
const sameText = (text: string): string => text.normalize('NFC').toLowerCase().replace(/\s+/g, '')

function chunksOf<T>(values: readonly T[]): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += CHUNK) out.push(values.slice(at, at + CHUNK))
  return out
}

/** 형식의 줄을 적습니다. 있으면 고치고 없으면 지금 셈한 형식으로 고정합니다 */
async function putSpace(trx: Trx, scope: Scope, space: v1.DocsSpace, now: number, patch: { type?: v1.ProjectTypeKey; askAll?: boolean; kinds?: SpaceKinds } = {}): Promise<void> {
  const set = {
    ...(patch.type === undefined ? {} : { type: patch.type, type_by: 'member' as const }),
    ...(patch.askAll === undefined ? {} : { ask_all: patch.askAll ? (1 as const) : (0 as const) }),
    ...(patch.kinds === undefined ? {} : { kinds_json: JSON.stringify(patch.kinds) }),
  }
  const changed = Object.keys(set).length > 0
  await trx
    .insertInto('project_space')
    .values({ project_id: scope.projectId as ProductProjectId, workspace_id: scope.workspaceId, type: space.type, type_by: 'rule', ask_all: 0, kinds_json: '{}', updated_at: now, member_id: scope.memberId, ...set })
    .onConflict((oc) => (changed ? oc.column('project_id').doUpdateSet({ ...set, updated_at: now, member_id: scope.memberId }) : oc.column('project_id').doNothing()))
    .execute()
}

/** 갈래 이름을 다듬고 겹치는지 봅니다. '받은 자료'를 '설계'로 바꿔 읽히지 않게 합니다 */
function namesWith(kinds: SpaceKinds, names: NonNullable<v1.UpdateSpaceBody['names']>, type: v1.ProjectTypeKey): SpaceKinds {
  // 화면이 이 글을 그대로 보입니다.
  const bad = (message: string): RagdbError => new RagdbError('invalid_input', message)
  const out: SpaceKinds = { ...kinds }
  for (const key of v1.DOC_KIND_KEYS) {
    const given = names[key]
    if (given === undefined) continue
    const name = given === null ? '' : plainLine(given, v1.DOC_KIND_NAME_MAX)
    if (given !== null && name === '') throw bad('갈래의 이름이 비어 있습니다')
    const { name: _old, ...rest } = out[key] ?? {}
    const original = v1.PROJECT_TYPES[type].kinds.find((def) => def.key === key)?.label
    out[key] = name === '' || name === original ? rest : { ...rest, name }
  }
  const originals = Object.values(v1.PROJECT_TYPES).flatMap((one) => one.kinds)
  for (const key of v1.DOC_KIND_KEYS) {
    const name = out[key]?.name
    if (name === undefined || names[key] === undefined) continue
    const mine = sameText(name)
    const clash =
      v1.DOC_KIND_VALUES.some((one) => one === mine) ||
      originals.some((def) => def.key !== key && sameText(def.label) === mine) ||
      v1.DOC_KIND_KEYS.some((other) => other !== key && sameText(out[other]?.name ?? '') === mine)
    if (clash) throw bad(`다른 갈래가 쓰는 이름입니다: ${name}`)
  }
  return out
}

export function createProjectDocs(deps: ProjectDocsDeps) {
  const { store, clock, ids, drift } = deps
  const db = store.db

  async function readAll(scope: Scope, itemIds?: readonly ItemId[]): Promise<ProjectDocs> {
    const items = visibleItems(db, scope)
    const read = await readProjectDocs(db, scope, itemIds === undefined ? 'all' : items.where('i.id', 'in', itemIds))
    if (read === null) throw new RagdbError('conflict', DEFAULT_PROJECT_MESSAGE)
    return read
  }

  async function spaceIn(trx: Trx, scope: Scope): Promise<v1.DocsSpace> {
    const space = await readDocsSpace(trx, scope)
    if (space === null) throw new RagdbError('conflict', DEFAULT_PROJECT_MESSAGE)
    return space
  }

  // ───────────────────────────── 조회 ─────────────────────────────

  async function overview(scope: Scope): Promise<v1.DocsResponse> {
    const read = await readAll(scope)
    const tally = tallyDocs(read)
    return {
      projectId: scope.projectId as string,
      space: read.space,
      total: tally.total,
      none: tally.none,
      other: tally.other,
      reading: tally.reading,
      stalled: await docsStalled(db, scope, tally.reading),
      dating: read.docs.some((doc) => doc.undated) && (await areDocsBusy(db, scope)),
      kinds: tally.kinds.map(({ key, count }) => ({ key, count })),
      groups: docGroupsOf(tally),
      rest: {
        count: tally.rest.length,
        askable: tally.askable.length,
        subjects: docKindSubjects(scope.projectId as string, read, tally),
      },
      auto: tally.auto,
    }
  }

  async function list(scope: Scope, query: v1.DocsListQuery): Promise<v1.DocsListResponse> {
    const read = await readAll(scope)
    let docs = read.docs
    if (query.group?.startsWith('near:') === true) {
      const kind = query.group.slice('near:'.length)
      const guessed = new Set((await deps.near?.(scope))?.find((one) => one.kind === kind)?.docs.map((doc) => doc.itemId))
      docs = docs.filter((doc) => doc.kind === null && guessed.has(doc.itemId))
    } else if (query.group !== undefined) {
      const tally = tallyDocs(read)
      docs = [...tally.groups, ...tally.folders].find((bundle) => bundle.key === query.group)?.docs ?? []
    }
    if (query.kind === 'none') docs = docs.filter((doc) => doc.kind === null)
    else if (query.kind !== 'all') docs = docs.filter((doc) => doc.kind === query.kind)
    const wanted = sameText(query.q ?? '')
    if (wanted !== '') docs = docs.filter((doc) => sameText(doc.fileName).includes(wanted) || (doc.title !== null && sameText(doc.title).includes(wanted)))
    const page = docs.slice(query.offset, query.offset + query.limit)
    const stale = page.length === 0 ? new Map() : new Map((await drift.digest(scope)).rows.map((row) => [row.itemId, { open: row.open, days: row.staleDays }]))
    return {
      total: docs.length,
      rows: page.map((doc) => ({
        itemId: doc.itemId,
        fileName: doc.fileName,
        place: doc.place,
        title: doc.title,
        kind: doc.kind,
        by: doc.by,
        clue: doc.clue,
        suggestion: doc.suggestion === null ? null : { kind: doc.suggestion.kind, clue: doc.suggestion.clue, words: doc.suggestion.words },
        sections: doc.sections,
        changedAt: iso(doc.changedAt),
        vanished: doc.vanished,
        stale: stale.get(doc.itemId) ?? null,
      })),
    }
  }

  async function autoList(scope: Scope, query: v1.DocsAutoQuery): Promise<v1.DocsAutoResponse> {
    const { docs } = await readAll(scope)
    const rows = docs.flatMap((doc) => (doc.auto === null ? [] : [{ doc, auto: doc.auto }]))
    // 나중에 나눈 것부터. 같은 때면 문서의 차례 그대로입니다.
    rows.sort((a, b) => b.auto.at - a.auto.at)
    return {
      total: rows.length,
      count: rows.filter((row) => row.auto.state === 'kept').length,
      undone: rows.filter((row) => row.auto.state === 'undone').length,
      rows: rows.slice(query.offset, query.offset + query.limit).map(({ doc, auto }) => ({ itemId: doc.itemId, fileName: doc.fileName, place: doc.place, kind: auto.kind, clue: auto.clue, at: new Date(auto.at).toISOString(), state: auto.state, now: auto.now })),
    }
  }

  // ───────────────────────────── 바꾸기 ─────────────────────────────

  /** 이 문서들에 정한 줄 모두(문서마다) */
  async function rowsOf(trx: Trx, scope: Scope, itemIds: readonly ItemId[]): Promise<Map<ItemId, Row[]>> {
    const out = new Map<ItemId, Row[]>()
    for (const part of chunksOf(itemIds)) {
      for (const row of await trx.selectFrom('project_doc_kind').selectAll().where('workspace_id', '=', scope.workspaceId).where('project_id', '=', scope.projectId as ProductProjectId).where('item_id', 'in', part).execute()) out.set(row.item_id, [...(out.get(row.item_id) ?? []), row])
    }
    return out
  }

  const only = (trx: Trx, row: Pick<Row, 'project_id' | 'item_id' | 'kind'>) => trx.updateTable('project_doc_kind').where('project_id', '=', row.project_id).where('item_id', '=', row.item_id).where('kind', '=', row.kind)

  interface Change {
    id: DocKindChangeId
    now: number
  }

  /** 줄 하나를 바꾸고 앞의 값을 남깁니다. 알아서 나눈 적이 있는 줄은 까닭을 바꾸지 않습니다(한 일 보기가 그 까닭을 보입니다) */
  async function put(trx: Trx, scope: Scope, change: Change, itemId: ItemId, kind: v1.DocKindValue, have: Row | undefined, next: { state: 'yes' | 'no'; by: 'rule' | 'member'; clue: v1.DocClue }): Promise<void> {
    const values = { state: next.state, decided_by: next.by, clue: have !== undefined && have.auto_at !== null ? have.clue : next.clue, change_id: change.id, decided_at: change.now, member_id: scope.memberId, prev_state: have?.state ?? null, prev_by: have?.decided_by ?? null, prev_clue: have?.clue ?? null }
    if (have !== undefined) await only(trx, have).set(values).execute()
    else await trx.insertInto('project_doc_kind').values({ workspace_id: scope.workspaceId, project_id: scope.projectId as ProductProjectId, item_id: itemId, kind, auto_at: null, ...values }).execute()
  }

  /** 이 프로젝트에 보이는 문서마다 one 을 부르고, 바뀐 문서 수를 셉니다. 하나라도 바뀌면 그때의 형식을 함께 고정합니다 */
  async function changeEach(
    scope: Scope,
    pick: { itemIds?: readonly string[] | undefined; keep?: (doc: ProjectDoc) => boolean },
    check: (space: v1.DocsSpace) => void,
    one: (trx: Trx, change: Change, doc: ProjectDoc, rows: readonly Row[], space: v1.DocsSpace) => Promise<boolean>,
    more: { askAll?: true } = {},
  ): Promise<v1.DocsChangeResponse> {
    const read = await readAll(scope, pick.itemIds as ItemId[] | undefined)
    const docs = read.docs.filter(pick.keep ?? (() => true))
    return store.write(async (trx) => {
      const space = await spaceIn(trx, scope)
      check(space)
      const change: Change = { id: ids.newId('docKindChange'), now: clock.now() }
      const rows = await rowsOf(trx, scope, docs.map((doc) => doc.itemId))
      let changed = 0
      for (const doc of docs) if (await one(trx, change, doc, rows.get(doc.itemId) ?? [], space)) changed += 1
      if (changed > 0 || more.askAll === true) await putSpace(trx, scope, space, change.now, more)
      return { changeId: changed > 0 ? change.id : null, changed }
    })
  }

  const mustHave = (kind: v1.DocKindValue | null) => (space: v1.DocsSpace): void => {
    if (kind === null || kind === v1.DOC_KIND_OTHER || space.kinds.some((one) => one.key === kind)) return
    throw new RagdbError('invalid_input', `요청 본문의 값이 올바르지 않습니다: kind: 지금 형식에 없는 갈래입니다: ${kind}`)
  }

  /** 이 갈래로(null 이면 갈래 없음으로) */
  async function setKind(scope: Scope, body: v1.DocsKindBody): Promise<v1.DocsChangeResponse> {
    const { kind, clue } = body
    return changeEach(scope, { itemIds: body.itemIds }, mustHave(kind), async (trx, change, doc, rows) => {
      const yes = rows.find((row) => row.state === 'yes')
      // 상투 문서는 줄이 없어도 '그 밖의 문서'입니다.
      if (kind === (yes?.kind ?? null) || (kind === v1.DOC_KIND_OTHER && yes === undefined && doc.kind === v1.DOC_KIND_OTHER)) return false
      // 문서 하나에 yes 는 하나뿐이므로(유일 색인) 앞의 것을 먼저 내립니다.
      if (yes !== undefined) await put(trx, scope, change, doc.itemId, yes.kind, yes, { state: 'no', by: 'member', clue: yes.clue })
      if (kind !== null) await put(trx, scope, change, doc.itemId, kind, rows.find((row) => row.kind === kind), { state: 'yes', by: 'member', clue })
      return true
    })
  }

  /** 이 갈래가 아님 */
  async function refuse(scope: Scope, body: v1.DocsRefuseBody): Promise<v1.DocsChangeResponse> {
    return changeEach(scope, { itemIds: body.itemIds }, mustHave(body.kind), async (trx, change, doc, rows) => {
      const have = rows.find((row) => row.kind === body.kind)
      if (have?.state === 'no') return false
      await put(trx, scope, change, doc.itemId, body.kind, have, { state: 'no', by: 'member', clue: body.clue })
      return true
    })
  }

  async function changeAuto(scope: Scope, body: v1.DocsAutoBody): Promise<v1.DocsChangeResponse> {
    const from: v1.DocAutoState = body.action === 'undo' ? 'kept' : 'undone'
    return changeEach(
      scope,
      { itemIds: body.itemIds, keep: (doc) => doc.auto?.state === from },
      () => undefined,
      async (trx, change, doc, rows, space) => {
        const kind = doc.auto?.kind
        const have = rows.find((row) => row.kind === kind && row.auto_at !== null)
        if (have === undefined || !space.kinds.some((one) => one.key === kind)) return false
        const yes = rows.find((row) => row.state === 'yes')
        // 읽은 뒤에 사람이 다시 정했으면 건드리지 않습니다.
        if (body.action === 'undo' ? yes !== have || have.decided_by !== 'rule' : yes !== undefined) return false
        await put(trx, scope, change, doc.itemId, have.kind, have, body.action === 'undo' ? { state: 'no', by: 'member', clue: have.clue } : { state: 'yes', by: 'rule', clue: have.clue })
        return true
      },
      body.askAll === undefined ? {} : { askAll: true },
    )
  }

  /** 방금 한 일을 되돌립니다. 모르는 번호나 이미 되돌린 번호면 0 입니다 */
  async function undo(scope: Scope, changeId: DocKindChangeId): Promise<v1.DocsUndoResponse> {
    return store.write(async (trx) => {
      await spaceIn(trx, scope)
      const mine = await trx.selectFrom('project_doc_kind').selectAll().where('project_id', '=', scope.projectId as ProductProjectId).where('workspace_id', '=', scope.workspaceId).where('change_id', '=', changeId).execute()
      const all = await rowsOf(trx, scope, [...new Set(mine.map((row) => row.item_id))])
      const now = clock.now()
      let changed = 0
      for (const rows of all.values()) {
        const changedRows = rows.filter((row) => row.change_id === changeId)
        const at = Math.max(...changedRows.map((row) => num(row.decided_at)))
        // 번호는 만든 차례대로 커집니다. 번호가 비어 있는 줄(되돌린 뒤)은 때로 견줍니다.
        if (rows.some((row) => row.change_id !== changeId && (row.change_id === null ? num(row.decided_at) > at : row.change_id > changeId))) continue
        // 유일 색인에 걸리지 않게, yes 로 돌아가는 줄을 마지막에 고칩니다.
        for (const row of changedRows.sort((a, b) => Number(a.prev_state === 'yes') - Number(b.prev_state === 'yes'))) {
          if (row.prev_state === null || row.prev_by === null || row.prev_clue === null) await trx.deleteFrom('project_doc_kind').where('project_id', '=', row.project_id).where('item_id', '=', row.item_id).where('kind', '=', row.kind).execute()
          else await only(trx, row).set({ state: row.prev_state, decided_by: row.prev_by, clue: row.prev_clue, change_id: null, prev_state: null, prev_by: null, prev_clue: null, decided_at: Math.max(now, num(row.decided_at) + 1), member_id: scope.memberId }).execute()
        }
        changed += 1
      }
      return { changed }
    })
  }

  // ───────────────────────────── 형식 ─────────────────────────────

  /** sorts 는 이 일로 알아서 나눌 문서가 생길 수 있는가(부른 쪽이 걸음을 잇습니다) */
  async function updateSpace(scope: Scope, body: v1.UpdateSpaceBody): Promise<{ space: v1.DocsSpace; sorts: boolean }> {
    const before = await store.write(async (trx) => {
      const space = await spaceIn(trx, scope)
      const row = await trx.selectFrom('project_space').select('kinds_json').where('project_id', '=', scope.projectId as ProductProjectId).executeTakeFirst()
      let kinds = parseSpaceKinds(row?.kinds_json ?? '{}')
      if (body.names !== undefined) kinds = namesWith(kinds, body.names, body.type ?? space.type)
      for (const key of v1.DOC_KIND_KEYS) {
        const notNeeded = body.notNeeded?.[key]
        if (notNeeded === undefined) continue
        const { notNeeded: _old, ...rest } = kinds[key] ?? {}
        kinds = { ...kinds, [key]: notNeeded ? { ...rest, notNeeded: true } : rest }
      }
      const patch = { ...(body.type === undefined ? {} : { type: body.type }), ...(body.askAll === undefined ? {} : { askAll: body.askAll }), ...(body.names === undefined && body.notNeeded === undefined ? {} : { kinds }) }
      await putSpace(trx, scope, space, clock.now(), patch)
      return space
    })
    const space = await readDocsSpace(db, scope)
    if (space === null) throw new RagdbError('conflict', DEFAULT_PROJECT_MESSAGE)
    return { space, sorts: space.type !== before.type || (before.askAll && !space.askAll) }
  }

  async function reading(scope: Scope): Promise<number> {
    return tallyDocs(await readAll(scope)).reading
  }

  return { overview, list, autoList, setKind, refuse, changeAuto, undo, updateSpace, reading }
}

export type ProjectDocsService = ReturnType<typeof createProjectDocs>
