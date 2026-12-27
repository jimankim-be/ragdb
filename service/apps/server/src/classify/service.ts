/**
 * 분류의 쓰임새 — 카테고리, 프로젝트, 질문함, 정리 대상이 아닐 수 있는 것, 분류 규칙.
 *
 * 자료에 붙는 카테고리를 정하는 계산은 engine.ts 가 합니다. 여기는 사람의 결정(만들기·이름 바꾸기·합치기·붙이기·떼기·답하기)을
 * 장부에 적고, 그 뒤 분류기를 다시 돌려 같은 꼴의 자료에 결정이 퍼지게 합니다.
 * 자료 조회는 store 의 visibleItems 를 거칩니다. 원본과 보관소의 파일은 건드리지 않습니다.
 */
import type { CategoryId, IdFactory, ItemId, ProductProjectId, QuestionId, RepoId, RuleId, SourceId } from '@ragdb/contract'
import { v1 } from '@ragdb/contract'
import { RagdbError, withProject, type Clock, type Extractor, type Scope } from '@ragdb/core'
import { num, visibleItems, type CategoryTable, type Database, type Store } from '@ragdb/store'
import type { Transaction } from 'kysely'
import { chunksOf, CLASSIFY_RULE_KIND, createClassifier, newCategoryId, parseJson, wordRuleMatches, type Candidate, type ClassifyRuleSpec, type Evidence, type RunSummary } from './engine.ts'
import { undoStarterBatches } from '../survey/starter-links.ts'
import { pickContents } from './contents.ts'
import { ASIDE_INFO, ASIDE_KINDS, CLASSIFY_ENGINE_VERSION, keyOf, type AsideKind } from './signals.ts'

type Trx = Transaction<Database>

/** 질문함이 한 번에 내보이는 수(하루 몫) */
export const QUESTIONS_PER_DAY = 3
const SAMPLE_COUNT = 5
const DAY_MS = 24 * 60 * 60 * 1000
/** 통째로 잇기 · 빼기가 쓰기 트랜잭션 하나에 넣는 자료 수 */
const LINK_CHUNK = 400
/** 프로젝트 화면이 보이는 저장소 수의 윗선 */
const PROJECT_REPO_LIMIT = 200
/** 이 판이 아는 '들어온 길'(project_item.link_kind). 그 밖의 값은 other 로 셉니다 */
const KNOWN_LINKS = ['frame', 'scattered', 'manual', 'batch', 'rule'] as const

export interface ClassificationDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
  ids: IdFactory
}

function basisText(row: CategoryTable): string | null {
  const basis = parseJson<{ type: string; value: string } | null>(row.basis_json, null)
  if (basis === null || row.origin === 'user') return null
  if (basis.type === 'folder') return `폴더 '${basis.value}'에서 알아서 만듦`
  if (basis.type === 'repo') return `저장소 '${basis.value}'`
  if (basis.type === 'question') return '질문의 답으로 만듦'
  return null
}

function ruleText(spec: ClassifyRuleSpec, categoryName: string | null): string {
  const what = spec.match.type === 'signature' ? (spec.match.value.startsWith('word:') ? `본문에 '${spec.match.value.slice(5)}'가 자주 나오면` : `파일 이름이 '${spec.match.value.slice(5)}'(으)로 시작하면`) : spec.match.type === 'word' ? `이름이나 폴더에 '${spec.match.show}'가 있으면` : `'${ASIDE_INFO[spec.match.value].label}'(으)로 보이면`
  if (spec.action.type === 'category') return `${what} '${categoryName ?? '?'}'`
  if (spec.action.type === 'unplaced') return `${what} 묻지 않고 그대로 둠`
  return `${what} ${spec.action.decision === 'excluded' ? '뺌' : '자료로 둠'}`
}

export function createClassification(deps: ClassificationDeps) {
  const { store, clock, ids } = deps
  const classifier = createClassifier(deps)
  const db = store.db

  const all = (scope: Scope): Scope => withProject(scope, null)

  async function liveCategory(scope: Scope, id: string): Promise<CategoryTable> {
    const row = await db.selectFrom('category').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', id as CategoryId).where('deleted_at', 'is', null).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `카테고리를 찾지 못했습니다: ${id}`)
    return row
  }

  async function projectOf(scope: Scope): Promise<{ id: ProductProjectId; name: string; isDefault: boolean }> {
    if (scope.projectId === null) throw new RagdbError('invalid_input', '프로젝트를 골라야 합니다')
    const row = await db.selectFrom('project').select(['id', 'name', 'is_default']).where('workspace_id', '=', scope.workspaceId).where('id', '=', scope.projectId).executeTakeFirstOrThrow()
    return { id: row.id, name: row.name, isDefault: row.is_default === 1 }
  }

  /** 이 Scope 가 볼 수 있는 자료만 남깁니다(작업 공간 전체 기준) */
  async function visibleIds(scope: Scope, itemIds: readonly string[]): Promise<ItemId[]> {
    const out: ItemId[] = []
    for (const part of chunksOf([...new Set(itemIds)] as ItemId[])) {
      const rows = await visibleItems(db, all(scope)).select('i.id').where('i.id', 'in', part).execute()
      for (const row of rows) out.push(row.id)
    }
    return out
  }

  async function countsByCategory(scope: Scope): Promise<Map<CategoryId, { count: number; assumed: number }>> {
    const rows = await visibleItems(db, scope)
      .innerJoin('item_category as ic', 'ic.item_id', 'i.id')
      .where('ic.status', '=', 'active')
      .select(['ic.category_id', 'ic.confidence', (eb) => eb.fn.countAll<number>().as('n')])
      .groupBy(['ic.category_id', 'ic.confidence'])
      .execute()
    const out = new Map<CategoryId, { count: number; assumed: number }>()
    for (const row of rows) {
      const entry = out.get(row.category_id) ?? { count: 0, assumed: 0 }
      entry.count += num(row.n)
      if (row.confidence === 'assumed') entry.assumed += num(row.n)
      out.set(row.category_id, entry)
    }
    return out
  }

  function categoryView(row: CategoryTable, counts: Map<CategoryId, { count: number; assumed: number }>): v1.ClassifyCategory {
    const count = counts.get(row.id) ?? { count: 0, assumed: 0 }
    return { id: row.id, name: row.name, kind: row.kind, stage: row.stage, count: count.count, assumed: count.assumed, basis: basisText(row), keywords: parseJson<string[]>(row.keywords_json, []) }
  }

  async function overview(scope: Scope): Promise<v1.ClassifyOverview> {
    const ws = scope.workspaceId
    const categories = await db.selectFrom('category').selectAll().where('workspace_id', '=', ws).where('deleted_at', 'is', null).orderBy('created_at').orderBy('id').execute()
    const counts = await countsByCategory(scope)
    const states = await visibleItems(db, scope)
      .leftJoin('classify_state as cs', 'cs.item_id', 'i.id')
      .select(['cs.status', 'cs.aside_decision', (eb) => eb.fn.countAll<number>().as('n')])
      .groupBy(['cs.status', 'cs.aside_decision'])
      .execute()
    const totals = { items: 0, placed: 0, unplaced: 0, asked: 0, aside: 0, pending: 0 }
    for (const row of states) {
      const n = num(row.n)
      totals.items += n
      if (row.status === null) totals.pending += n
      else if (row.status === 'aside') totals.aside += row.aside_decision === null ? n : 0
      else totals[row.status] += n
    }
    // 판이 바뀌었거나 분류기의 판이 달라진 자료도 '아직 보지 않음'으로 셉니다.
    const stale = await visibleItems(db, scope)
      .innerJoin('classify_state as cs', 'cs.item_id', 'i.id')
      .where((eb) => eb.or([eb('cs.engine_version', '!=', CLASSIFY_ENGINE_VERSION), eb('cs.revision_id', 'is', null), eb('cs.revision_id', '!=', eb.ref('i.current_revision_id'))]))
      .where('i.current_revision_id', 'is not', null)
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirst()
    totals.pending += num(stale?.n)
    const views = categories.map((row) => categoryView(row, counts))
    // 저장소 줄의 까닭에는 이름 대신 저장소가 있는 길을 적습니다 — 이름이 같은 저장소(client-a/web · client-b/web)를 가릴 수 있게.
    // 그래도 같으면(수집 경로가 다름) 수집 경로 이름을 앞에 붙입니다.
    const repoRows = await db.selectFrom('git_repo as g').innerJoin('source as s', 's.id', 'g.source_id').select(['g.id', 'g.rel_root', 'g.name', 's.name as source_name']).where('g.workspace_id', '=', ws).execute()
    const repoById = new Map(repoRows.map((row) => [row.id, row]))
    const repoOfView = new Map<string, (typeof repoRows)[number]>()
    for (const row of categories) {
      const repo = row.kind === 'repo' && row.repo_id !== null ? repoById.get(row.repo_id) : undefined
      if (repo !== undefined) repoOfView.set(row.id, repo)
    }
    const whereOf = (repo: (typeof repoRows)[number]): string => (repo.rel_root === '' ? repo.name : repo.rel_root)
    const sameWhere = new Map<string, number>()
    for (const repo of repoOfView.values()) sameWhere.set(whereOf(repo), (sameWhere.get(whereOf(repo)) ?? 0) + 1)
    for (const view of views) {
      const repo = repoOfView.get(view.id)
      if (repo === undefined) continue
      const where = whereOf(repo)
      view.basis = `저장소 '${(sameWhere.get(where) ?? 0) > 1 ? `${repo.source_name}/${where}` : where}'`
    }
    // 자료가 많은 순. 이 프로젝트에 자료가 없는 저장소 카테고리는 줄입니다.
    const shown = views.filter((row) => row.kind === 'topic' || row.count > 0).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
    return { project: await projectOf(scope), categories: shown, totals, openQuestions: (await questions(scope)).questions.length }
  }

  async function categoryItems(scope: Scope, id: string, page: { limit: number; offset: number }): Promise<v1.ClassifyItemsResponse> {
    if (id === 'unplaced') {
      const base = visibleItems(db, scope).innerJoin('classify_state as cs', 'cs.item_id', 'i.id').innerJoin('source as s', 's.id', 'i.source_id').where('cs.status', '=', 'unplaced')
      const total = num((await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
      const rows = await base.select(['i.id', 'i.file_name', 'i.display_path', 's.name as source_name', 'cs.candidates_json']).orderBy('i.display_path').orderBy('i.id').limit(page.limit).offset(page.offset).execute()
      return {
        category: null,
        total,
        limit: page.limit,
        offset: page.offset,
        rows: rows.map((row) => ({ itemId: row.id, fileName: row.file_name, path: row.display_path, sourceName: row.source_name, confidence: null, origin: null, byMe: false, evidence: [], candidates: parseJson<Candidate[]>(row.candidates_json, []).filter((candidate) => candidate.categoryId !== null).map((candidate) => ({ categoryId: candidate.categoryId, name: candidate.name, signals: candidate.signals })) })),
      }
    }
    const category = await liveCategory(scope, id)
    const base = visibleItems(db, scope).innerJoin('item_category as ic', 'ic.item_id', 'i.id').innerJoin('source as s', 's.id', 'i.source_id').where('ic.category_id', '=', category.id).where('ic.status', '=', 'active')
    const total = num((await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    // 가정으로 붙은 것을 먼저 보입니다(맞음/아님을 고를 것).
    const rows = await base.select(['i.id', 'i.file_name', 'i.display_path', 's.name as source_name', 'ic.confidence', 'ic.origin', 'ic.evidence_json', 'ic.decided_by_member_id']).orderBy('ic.confidence').orderBy('i.display_path').orderBy('i.id').limit(page.limit).offset(page.offset).execute()
    return {
      category: categoryView(category, await countsByCategory(scope)),
      total,
      limit: page.limit,
      offset: page.offset,
      rows: rows.map((row) => ({ itemId: row.id, fileName: row.file_name, path: row.display_path, sourceName: row.source_name, confidence: row.confidence, origin: row.origin, byMe: row.origin === 'manual' || row.origin === 'answer' || row.decided_by_member_id !== null, evidence: parseJson<Evidence[]>(row.evidence_json, []), candidates: [] })),
    }
  }

  async function itemClassification(scope: Scope, itemId: string): Promise<v1.ItemClassification> {
    const ws = scope.workspaceId
    const [id] = await visibleIds(scope, [itemId])
    if (id === undefined) throw new RagdbError('not_found', `자료를 찾지 못했습니다: ${itemId}`)
    const state = await db.selectFrom('classify_state').selectAll().where('workspace_id', '=', ws).where('item_id', '=', id).executeTakeFirst()
    const links = await db
      .selectFrom('item_category as ic')
      .innerJoin('category as c', 'c.id', 'ic.category_id')
      .select(['c.id', 'c.name', 'c.kind', 'ic.confidence', 'ic.origin', 'ic.evidence_json', 'ic.decided_by_member_id', 'ic.ref_id'])
      .where('ic.workspace_id', '=', ws)
      .where('ic.item_id', '=', id)
      .where('ic.status', '=', 'active')
      .where('c.deleted_at', 'is', null)
      .orderBy('ic.created_at')
      .execute()
    const projectRows = await db
      .selectFrom('project as p')
      .leftJoin('project_item as pi', (join) => join.onRef('pi.project_id', '=', 'p.id').on('pi.item_id', '=', id))
      .select(['p.id', 'p.name', 'pi.status'])
      .where('p.workspace_id', '=', ws)
      .orderBy('p.created_at')
      .execute()
    const asideKind = (state?.aside_kind ?? null) as AsideKind | null
    return {
      itemId: id,
      status: state?.status ?? 'pending',
      asideKind,
      asideLabel: asideKind === null ? null : (ASIDE_INFO[asideKind]?.label ?? null),
      categories: links.map((row) => ({ id: row.id, name: row.name, kind: row.kind, confidence: row.confidence, origin: row.origin, byMe: row.origin === 'manual' || row.origin === 'answer' || row.decided_by_member_id !== null, evidence: parseJson<Evidence[]>(row.evidence_json, []), ruleId: row.origin === 'rule' ? row.ref_id : null })),
      candidates: parseJson<Candidate[]>(state?.candidates_json ?? null, []).map((candidate) => ({ categoryId: candidate.categoryId, name: candidate.name, signals: candidate.signals })),
      projects: projectRows.map((row) => ({ id: row.id, name: row.name, included: row.status === 'included' })),
    }
  }

  const changeOf = (changed: number, summary: RunSummary): v1.ClassifyChange => ({ changed, placed: summary.placed, unplaced: summary.unplaced, asked: summary.asked })

  // ───────────────────────────── 카테고리 ─────────────────────────────

  async function findTopicByName(trx: Trx | Store['db'], scope: Scope, name: string): Promise<CategoryTable | undefined> {
    return trx.selectFrom('category').selectAll().where('workspace_id', '=', scope.workspaceId).where('kind', '=', 'topic').where('name_key', '=', keyOf(name)).where('deleted_at', 'is', null).executeTakeFirst()
  }

  function newCategoryRow(scope: Scope, name: string, origin: CategoryTable['origin'], basis: { type: string; value: string } | null): CategoryTable {
    const now = clock.now()
    return { id: newCategoryId(ids), workspace_id: scope.workspaceId, kind: 'topic', stage: 'confirmed', name, name_key: keyOf(name), keywords_json: '[]', repo_id: null, origin, basis_json: basis === null ? null : JSON.stringify(basis), merged_into_id: null, created_by: scope.memberId, created_at: now, updated_at: now, deleted_at: null }
  }

  async function createCategory(scope: Scope, body: { name: string }): Promise<v1.ClassifyCategory> {
    if (keyOf(body.name) === '') throw new RagdbError('invalid_input', '이름에 글자나 숫자가 있어야 합니다')
    const row = await store.write(async (trx) => {
      if ((await findTopicByName(trx, scope, body.name)) !== undefined) throw new RagdbError('conflict', `같은 이름의 카테고리가 이미 있습니다: ${body.name}`)
      const created = newCategoryRow(scope, body.name, 'user', null)
      await trx.insertInto('category').values(created).execute()
      return created
    })
    // 새 카테고리의 이름에 닿는 자료가 알아서 붙습니다.
    await classifier.run(scope)
    return categoryView(row, await countsByCategory(scope))
  }

  async function updateCategory(scope: Scope, id: string, body: { name?: string | undefined; confirm?: boolean | undefined }): Promise<v1.ClassifyCategory> {
    const category = await liveCategory(scope, id)
    const now = clock.now()
    await store.write(async (trx) => {
      const set: Partial<CategoryTable> = { updated_at: now }
      if (body.name !== undefined && body.name !== category.name) {
        if (keyOf(body.name) === '') throw new RagdbError('invalid_input', '이름에 글자나 숫자가 있어야 합니다')
        const clash = category.kind === 'topic' ? await findTopicByName(trx, scope, body.name) : undefined
        if (clash !== undefined && clash.id !== category.id) throw new RagdbError('conflict', `같은 이름의 카테고리가 이미 있습니다: ${body.name}. 합치려면 '합치기'를 씁니다.`)
        // 옛 이름은 이 카테고리를 가리키는 낱말로 남깁니다(그 이름의 폴더에서 온 자료가 계속 여기로 옵니다).
        const keywords = new Set(parseJson<string[]>(category.keywords_json, []))
        keywords.add(category.name)
        set.name = body.name
        set.name_key = keyOf(body.name)
        set.keywords_json = JSON.stringify([...keywords])
        set.stage = 'confirmed'
      }
      if (body.confirm === true) set.stage = 'confirmed'
      await trx.updateTable('category').set(set).where('id', '=', category.id).execute()
    })
    if (body.name !== undefined) await classifier.run(scope)
    return categoryView(await liveCategory(scope, id), await countsByCategory(scope))
  }

  async function repointRules(trx: Trx, scope: Scope, from: CategoryId, to: CategoryId | null): Promise<void> {
    const rules = await trx.selectFrom('rule').select(['id', 'spec_json']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', CLASSIFY_RULE_KIND).execute()
    for (const rule of rules) {
      const spec = parseJson<ClassifyRuleSpec | null>(rule.spec_json, null)
      if (spec === null || spec.action.type !== 'category' || spec.action.categoryId !== from) continue
      if (to === null) await trx.deleteFrom('rule').where('id', '=', rule.id).execute()
      else await trx.updateTable('rule').set({ spec_json: JSON.stringify({ ...spec, action: { type: 'category', categoryId: to } }), updated_at: clock.now() }).where('id', '=', rule.id).execute()
    }
  }

  async function mergeCategory(scope: Scope, id: string, intoId: string): Promise<v1.ClassifyCategory> {
    if (id === intoId) throw new RagdbError('invalid_input', '같은 카테고리에는 합칠 수 없습니다')
    const from = await liveCategory(scope, id)
    const into = await liveCategory(scope, intoId)
    const now = clock.now()
    await store.write(async (trx) => {
      const have = new Set((await trx.selectFrom('item_category').select('item_id').where('workspace_id', '=', scope.workspaceId).where('category_id', '=', into.id).execute()).map((row) => row.item_id))
      const rows = await trx.selectFrom('item_category').select('item_id').where('workspace_id', '=', scope.workspaceId).where('category_id', '=', from.id).execute()
      const clash = rows.filter((row) => have.has(row.item_id)).map((row) => row.item_id)
      for (const part of chunksOf(clash)) await trx.deleteFrom('item_category').where('category_id', '=', from.id).where('item_id', 'in', part).execute()
      await trx.updateTable('item_category').set({ category_id: into.id, updated_at: now }).where('workspace_id', '=', scope.workspaceId).where('category_id', '=', from.id).execute()
      const keywords = new Set([...parseJson<string[]>(into.keywords_json, []), from.name, ...parseJson<string[]>(from.keywords_json, [])])
      await trx.updateTable('category').set({ keywords_json: JSON.stringify([...keywords]), updated_at: now, ...(into.stage === 'candidate' && from.stage === 'confirmed' ? { stage: 'confirmed' as const } : {}) }).where('id', '=', into.id).execute()
      await trx.updateTable('category').set({ merged_into_id: into.id, deleted_at: now, updated_at: now }).where('id', '=', from.id).execute()
      await repointRules(trx, scope, from.id, into.id)
    })
    await classifier.run(scope)
    return categoryView(await liveCategory(scope, intoId), await countsByCategory(scope))
  }

  async function removeCategory(scope: Scope, id: string): Promise<v1.ClassifyChange> {
    const category = await liveCategory(scope, id)
    const now = clock.now()
    const removed = await store.write(async (trx) => {
      const count = await trx.selectFrom('item_category').select((eb) => eb.fn.countAll<number>().as('n')).where('category_id', '=', category.id).where('status', '=', 'active').executeTakeFirst()
      await trx.deleteFrom('item_category').where('workspace_id', '=', scope.workspaceId).where('category_id', '=', category.id).execute()
      await trx.updateTable('category').set({ deleted_at: now, updated_at: now }).where('id', '=', category.id).execute()
      await repointRules(trx, scope, category.id, null)
      return num(count?.n)
    })
    return changeOf(removed, await classifier.run(scope))
  }

  // ───────────────────────────── 붙이기·떼기·확인 ─────────────────────────────

  async function assign(scope: Scope, body: { itemIds: string[]; add: string[]; remove: string[] }): Promise<v1.ClassifyChange> {
    const itemIds = await visibleIds(scope, body.itemIds)
    const add = await Promise.all(body.add.map((id) => liveCategory(scope, id)))
    const remove = await Promise.all(body.remove.map((id) => liveCategory(scope, id)))
    const now = clock.now()
    const evidence = JSON.stringify([{ type: 'manual', text: '내가 붙임' }] satisfies Evidence[])
    for (const part of chunksOf(itemIds, 200)) {
      await store.write(async (trx) => {
        for (const itemId of part) {
          for (const category of add) {
            await trx
              .insertInto('item_category')
              .values({ workspace_id: scope.workspaceId, item_id: itemId, category_id: category.id, status: 'active', origin: 'manual', confidence: 'confirmed', evidence_json: evidence, ref_id: null, decided_by_member_id: scope.memberId, created_at: now, updated_at: now })
              .onConflict((oc) => oc.columns(['item_id', 'category_id']).doUpdateSet({ status: 'active', origin: 'manual', confidence: 'confirmed', evidence_json: evidence, ref_id: null, decided_by_member_id: scope.memberId, updated_at: now }))
              .execute()
          }
          for (const category of remove) {
            // 뗀 줄은 남겨 둡니다 — 규칙이 같은 카테고리를 다시 붙이지 않게.
            await trx
              .insertInto('item_category')
              .values({ workspace_id: scope.workspaceId, item_id: itemId, category_id: category.id, status: 'removed', origin: 'manual', confidence: 'confirmed', evidence_json: '[]', ref_id: null, decided_by_member_id: scope.memberId, created_at: now, updated_at: now })
              .onConflict((oc) => oc.columns(['item_id', 'category_id']).doUpdateSet({ status: 'removed', decided_by_member_id: scope.memberId, updated_at: now }))
              .execute()
          }
        }
      })
    }
    return changeOf(itemIds.length, await classifier.run(scope))
  }

  async function confirm(scope: Scope, body: { itemIds: string[]; categoryId: string; verdict: 'yes' | 'no' }): Promise<v1.ClassifyChange> {
    const category = await liveCategory(scope, body.categoryId)
    const itemIds = await visibleIds(scope, body.itemIds)
    const now = clock.now()
    let changed = 0
    for (const part of chunksOf(itemIds)) {
      await store.write(async (trx) => {
        const result = await trx
          .updateTable('item_category')
          .set(body.verdict === 'yes' ? { confidence: 'confirmed', decided_by_member_id: scope.memberId, updated_at: now } : { status: 'removed', decided_by_member_id: scope.memberId, updated_at: now })
          .where('workspace_id', '=', scope.workspaceId)
          .where('category_id', '=', category.id)
          .where('status', '=', 'active')
          .where('item_id', 'in', part)
          .executeTakeFirst()
        changed += Number(result.numUpdatedRows)
      })
    }
    return changeOf(changed, await classifier.run(scope))
  }

  // ───────────────────────────── 규칙 ─────────────────────────────

  async function upsertRule(trx: Trx, scope: Scope, key: string | null, name: string, spec: ClassifyRuleSpec, origin: 'answer' | 'user'): Promise<RuleId> {
    const now = clock.now()
    if (key !== null) {
      const have = await trx.selectFrom('rule').select('id').where('workspace_id', '=', scope.workspaceId).where('key', '=', key).executeTakeFirst()
      if (have !== undefined) {
        await trx.updateTable('rule').set({ name, spec_json: JSON.stringify(spec), enabled: 1, updated_at: now }).where('id', '=', have.id).execute()
        return have.id
      }
    }
    const id = ids.newId('rule')
    await trx.insertInto('rule').values({ id, workspace_id: scope.workspaceId, scope_kind: 'workspace', scope_id: null, key, name, kind: CLASSIFY_RULE_KIND, spec_json: JSON.stringify(spec), origin, enabled: 1, default_exclusion: 0, created_by: scope.memberId, created_at: now, updated_at: now }).execute()
    return id
  }

  async function listRules(scope: Scope): Promise<v1.ClassifyRulesResponse> {
    const rows = await db.selectFrom('rule').select(['id', 'name', 'origin', 'created_at']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', CLASSIFY_RULE_KIND).where('enabled', '=', 1).orderBy('created_at', 'desc').orderBy('id').execute()
    return { rules: rows.map((row) => ({ id: row.id, name: row.name, origin: row.origin, createdAt: new Date(num(row.created_at)).toISOString() })) }
  }

  async function wordRule(scope: Scope, body: { categoryId: string; word: string; dryRun: boolean }): Promise<v1.WordRuleResponse> {
    const category = await liveCategory(scope, body.categoryId)
    const value = keyOf(body.word)
    if (value.length < 2) throw new RagdbError('invalid_input', '낱말은 두 글자 이상이어야 합니다')
    // 규칙을 만들기 전에 그 규칙에 걸리는 자료를 먼저 보입니다.
    const rows = await visibleItems(db, all(scope)).select(['i.id', 'i.file_name', 'i.display_path']).orderBy('i.display_path').execute()
    const hits = rows.filter((row) => wordRuleMatches(value, row.display_path))
    let ruleId: string | null = null
    if (!body.dryRun) {
      const spec: ClassifyRuleSpec = { v: 1, match: { type: 'word', value, show: body.word }, action: { type: 'category', categoryId: category.id } }
      ruleId = await store.write((trx) => upsertRule(trx, scope, `classify:word:${value}`, ruleText(spec, category.name), spec, 'user'))
      await classifier.run(scope)
    }
    return { matched: hits.length, samples: hits.slice(0, SAMPLE_COUNT).map((row) => ({ itemId: row.id, fileName: row.file_name, path: row.display_path })), ruleId }
  }

  async function deleteRule(scope: Scope, id: string): Promise<v1.ClassifyChange> {
    const deleted = await store.write(async (trx) => Number((await trx.deleteFrom('rule').where('workspace_id', '=', scope.workspaceId).where('kind', '=', CLASSIFY_RULE_KIND).where('id', '=', id as RuleId).executeTakeFirst()).numDeletedRows))
    if (deleted === 0) throw new RagdbError('not_found', `규칙을 찾지 못했습니다: ${id}`)
    return changeOf(deleted, await classifier.run(scope))
  }

  // ───────────────────────────── 질문함 ─────────────────────────────

  async function questions(scope: Scope): Promise<v1.ClassifyQuestionsResponse> {
    const ws = scope.workspaceId
    const rows = await db.selectFrom('classify_question').selectAll().where('workspace_id', '=', ws).where('status', 'in', ['open', 'later']).execute()
    const out: v1.ClassifyQuestion[] = []
    for (const row of rows) {
      const base = visibleItems(db, scope).innerJoin('classify_state as cs', 'cs.item_id', 'i.id').where('cs.status', '=', 'asked').where('cs.signature', '=', row.signature)
      const count = num((await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
      // 지금 보는 프로젝트에 그 꼴의 자료가 없으면 여기서는 묻지 않습니다.
      if (count === 0) continue
      const samples = await base.select(['i.id', 'i.file_name', 'i.display_path']).orderBy('i.display_path').limit(SAMPLE_COUNT).execute()
      const suggestion = parseJson<{ name: string; basis: 'name' | 'word'; word: string }>(row.suggestion_json, { name: '', basis: 'name', word: '' })
      out.push({ id: row.id, status: row.status, basis: suggestion.basis, word: suggestion.word, suggestedName: suggestion.name, count, samples: samples.map((sample) => ({ itemId: sample.id, fileName: sample.file_name, path: sample.display_path })) })
    }
    // 답할 것을 먼저, 큰 묶음부터. '나중에'로 미룬 것은 뒤에.
    out.sort((a, b) => (a.status === b.status ? b.count - a.count || (a.word < b.word ? -1 : 1) : a.status === 'open' ? -1 : 1))
    const dayStart = clock.now() - (clock.now() % DAY_MS)
    const answered = await db.selectFrom('classify_question').select((eb) => eb.fn.countAll<number>().as('n')).where('workspace_id', '=', ws).where('status', '=', 'answered').where('answered_at', '>=', dayStart).executeTakeFirst()
    return { todayLimit: QUESTIONS_PER_DAY, answeredToday: num(answered?.n), questions: out }
  }

  interface AnswerRecord {
    action: 'create' | 'existing' | 'unplaced'
    categoryId: CategoryId | null
    ruleId: RuleId | null
    createdCategoryId: CategoryId | null
    remember: boolean
  }

  async function answer(scope: Scope, id: string, body: { action: 'create' | 'existing' | 'unplaced' | 'later'; name?: string | undefined; categoryId?: string | undefined; remember: boolean }): Promise<v1.AnswerQuestionResponse> {
    const ws = scope.workspaceId
    const question = await db.selectFrom('classify_question').selectAll().where('workspace_id', '=', ws).where('id', '=', id as QuestionId).executeTakeFirst()
    if (question === undefined) throw new RagdbError('not_found', `질문을 찾지 못했습니다: ${id}`)
    if (question.status === 'answered') throw new RagdbError('conflict', '이미 답한 질문입니다. 바꾸려면 먼저 답을 되돌립니다.')
    const now = clock.now()
    const remainingOf = async (): Promise<number> => (await questions(scope)).questions.filter((row) => row.status === 'open').length

    if (body.action === 'later') {
      await store.write((trx) => trx.updateTable('classify_question').set({ status: 'later', updated_at: now }).where('id', '=', question.id).execute())
      return { questionId: question.id, action: 'later', categoryId: null, categoryName: null, applied: 0, remembered: false, remaining: await remainingOf() }
    }

    const suggestion = parseJson<{ name: string; basis: 'name' | 'word'; word: string }>(question.suggestion_json, { name: '', basis: 'name', word: '' })
    const existing = body.action === 'existing' ? await liveCategory(scope, body.categoryId ?? '') : null
    const wantName = body.action === 'create' ? (body.name ?? suggestion.name) : null
    if (wantName !== null && keyOf(wantName) === '') throw new RagdbError('invalid_input', '이름에 글자나 숫자가 있어야 합니다')
    // 이 꼴의 자료(작업 공간 전체 — 답은 꼴에 대한 것이라 프로젝트를 가리지 않습니다)
    const asked = await visibleItems(db, all(scope)).innerJoin('classify_state as cs', 'cs.item_id', 'i.id').where('cs.status', '=', 'asked').where('cs.signature', '=', question.signature).select('i.id').execute()

    const record = await store.write(async (trx): Promise<AnswerRecord & { categoryName: string | null }> => {
      let category: CategoryTable | null = existing
      let createdCategoryId: CategoryId | null = null
      if (wantName !== null) {
        category = (await findTopicByName(trx, scope, wantName)) ?? null
        if (category === null) {
          category = newCategoryRow(scope, wantName, 'answer', { type: 'question', value: question.signature })
          await trx.insertInto('category').values(category).execute()
          createdCategoryId = category.id
        }
      }
      let ruleId: RuleId | null = null
      if (body.remember) {
        const spec: ClassifyRuleSpec = { v: 1, match: { type: 'signature', value: question.signature }, action: category === null ? { type: 'unplaced' } : { type: 'category', categoryId: category.id } }
        ruleId = await upsertRule(trx, scope, `classify:sig:${question.signature}`, ruleText(spec, category?.name ?? null), spec, 'answer')
      } else if (category !== null) {
        const evidence = JSON.stringify([{ type: 'answer', text: `질문에 답함: '${category.name}'` }] satisfies Evidence[])
        for (const row of asked) {
          await trx
            .insertInto('item_category')
            .values({ workspace_id: ws, item_id: row.id, category_id: category.id, status: 'active', origin: 'answer', confidence: 'confirmed', evidence_json: evidence, ref_id: question.id, decided_by_member_id: scope.memberId, created_at: now, updated_at: now })
            .onConflict((oc) => oc.columns(['item_id', 'category_id']).doUpdateSet({ status: 'active', origin: 'answer', confidence: 'confirmed', evidence_json: evidence, ref_id: question.id, decided_by_member_id: scope.memberId, updated_at: now }))
            .execute()
        }
      }
      const saved: AnswerRecord = { action: body.action as AnswerRecord['action'], categoryId: category?.id ?? null, ruleId, createdCategoryId, remember: body.remember }
      await trx.updateTable('classify_question').set({ status: 'answered', answer_json: JSON.stringify(saved), answered_at: now, answered_by_member_id: scope.memberId, updated_at: now }).where('id', '=', question.id).execute()
      return { ...saved, categoryName: category?.name ?? null }
    })
    await classifier.run(scope)
    return { questionId: question.id, action: record.action, categoryId: record.categoryId, categoryName: record.categoryName, applied: record.categoryId === null ? 0 : asked.length, remembered: record.remember, remaining: await remainingOf() }
  }

  async function undoAnswer(scope: Scope, id: string): Promise<v1.ClassifyChange> {
    const ws = scope.workspaceId
    const question = await db.selectFrom('classify_question').selectAll().where('workspace_id', '=', ws).where('id', '=', id as QuestionId).executeTakeFirst()
    if (question === undefined) throw new RagdbError('not_found', `질문을 찾지 못했습니다: ${id}`)
    if (question.status === 'open') return changeOf(0, await classifier.run(scope))
    const record = parseJson<AnswerRecord | null>(question.answer_json, null)
    const now = clock.now()
    await store.write(async (trx) => {
      if (record !== null) {
        if (record.ruleId !== null) {
          await trx.deleteFrom('rule').where('workspace_id', '=', ws).where('id', '=', record.ruleId).where('kind', '=', CLASSIFY_RULE_KIND).execute()
          await trx.deleteFrom('item_category').where('workspace_id', '=', ws).where('ref_id', '=', record.ruleId).where('decided_by_member_id', 'is', null).execute()
        }
        await trx.deleteFrom('item_category').where('workspace_id', '=', ws).where('ref_id', '=', question.id).where('origin', '=', 'answer').execute()
        if (record.createdCategoryId !== null) {
          const left = await trx.selectFrom('item_category').select('item_id').where('category_id', '=', record.createdCategoryId).limit(1).executeTakeFirst()
          // 이 답이 만든 카테고리에 남은 자료가 없으면 카테고리도 없던 것으로 합니다.
          if (left === undefined) await trx.deleteFrom('category').where('id', '=', record.createdCategoryId).execute()
        }
      }
      await trx.updateTable('classify_question').set({ status: 'open', answer_json: null, answered_at: null, answered_by_member_id: null, updated_at: now }).where('id', '=', question.id).execute()
    })
    return changeOf(1, await classifier.run(scope))
  }

  // ───────────────────────────── 정리 대상이 아닐 수 있는 것 ─────────────────────────────

  function asideBase(scope: Scope) {
    const projectId = scope.projectId
    if (projectId === null) throw new RagdbError('invalid_input', '프로젝트를 골라야 합니다')
    // 뺀 것도 보여야 하므로 작업 공간 전체에서 읽고, 이 프로젝트에 이어진 것(포함이든 뺌이든)으로 좁힙니다.
    return visibleItems(db, all(scope))
      .innerJoin('classify_state as cs', 'cs.item_id', 'i.id')
      .innerJoin('project_item as pi', (join) => join.onRef('pi.item_id', '=', 'i.id').on('pi.project_id', '=', projectId))
      .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
      .where('cs.aside_kind', 'is not', null)
  }

  async function aside(scope: Scope): Promise<v1.AsideResponse> {
    const rows = await asideBase(scope).select(['i.id', 'i.file_name', 'i.display_path', 'cs.aside_kind', 'cs.aside_decision', 'pi.status as project_status', 'r.size_bytes']).orderBy('r.size_bytes', 'desc').orderBy('i.id').execute()
    const rules = await db.selectFrom('rule').select('key').where('workspace_id', '=', scope.workspaceId).where('kind', '=', CLASSIFY_RULE_KIND).where('enabled', '=', 1).where('key', 'like', 'classify:aside:%').execute()
    const remembered = new Set(rules.map((row) => row.key))
    const groups: v1.AsideGroup[] = []
    for (const kind of ASIDE_KINDS) {
      const mine = rows.filter((row) => row.aside_kind === kind)
      if (mine.length === 0) continue
      // 한 갈래 안에서 결정이 갈리면(새로 들어온 것) 결정 전인 것만 따로 보입니다.
      const undecided = mine.filter((row) => row.aside_decision === null)
      const shown = undecided.length > 0 ? undecided : mine
      const decision: v1.AsideGroup['decision'] = undecided.length > 0 ? 'undecided' : mine.every((row) => row.aside_decision === 'kept') ? 'kept' : 'excluded'
      groups.push({
        kind,
        label: ASIDE_INFO[kind].label,
        why: ASIDE_INFO[kind].why,
        count: shown.length,
        bytes: shown.reduce((sum, row) => sum + num(row.size_bytes), 0),
        decision,
        remembered: remembered.has(`classify:aside:${kind}`),
        samples: shown.slice(0, SAMPLE_COUNT).map((row) => ({ itemId: row.id, fileName: row.file_name, path: row.display_path, bytes: num(row.size_bytes) })),
      })
    }
    return { groups }
  }

  async function asideDecide(scope: Scope, body: { kind: AsideKind; decision: 'exclude' | 'keep' | 'reset'; remember: boolean }): Promise<v1.ClassifyChange> {
    const ws = scope.workspaceId
    const projectId = scope.projectId
    if (projectId === null) throw new RagdbError('invalid_input', '프로젝트를 골라야 합니다')
    let query = asideBase(scope).where('cs.aside_kind', '=', body.kind)
    // 빼기·두기는 결정 전인 것에만, 되돌리기는 결정한 것 전부에.
    if (body.decision !== 'reset') query = query.where('cs.aside_decision', 'is', null)
    const itemIds = (await query.select('i.id').execute()).map((row) => row.id)
    const now = clock.now()
    const key = `classify:aside:${body.kind}`
    await store.write(async (trx) => {
      let ruleId: RuleId | null = null
      if (body.decision === 'reset') await trx.deleteFrom('rule').where('workspace_id', '=', ws).where('key', '=', key).execute()
      else if (body.remember) {
        const spec: ClassifyRuleSpec = { v: 1, match: { type: 'aside-kind', value: body.kind }, action: { type: 'aside', decision: body.decision === 'exclude' ? 'excluded' : 'kept' } }
        ruleId = await upsertRule(trx, scope, key, ruleText(spec, null), spec, 'answer')
      }
      for (const part of chunksOf(itemIds)) {
        await trx.updateTable('classify_state').set({ aside_decision: body.decision === 'exclude' ? 'excluded' : body.decision === 'keep' ? 'kept' : null }).where('workspace_id', '=', ws).where('item_id', 'in', part).execute()
        if (body.decision === 'exclude') {
          await trx.updateTable('project_item').set({ status: 'excluded', excluded_rule_id: ruleId, excluded_at: now }).where('workspace_id', '=', ws).where('project_id', '=', projectId).where('item_id', 'in', part).where('status', '=', 'included').execute()
        } else {
          await trx.updateTable('project_item').set({ status: 'included', excluded_rule_id: null, excluded_at: null }).where('workspace_id', '=', ws).where('project_id', '=', projectId).where('item_id', 'in', part).where('status', '=', 'excluded').execute()
        }
      }
    })
    return changeOf(itemIds.length, await classifier.run(scope))
  }

  // ───────────────────────────── 프로젝트 ─────────────────────────────

  /** 프로젝트 하나의 자료 수와, 이어진 자료가 하나라도 있는 저장소 수 */
  async function projectCounts(scope: Scope, projectId: ProductProjectId): Promise<{ items: number; repos: number }> {
    const count = await visibleItems(db, withProject(scope, projectId))
      .select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.count<number>('i.repo_id').distinct().as('repos')])
      .executeTakeFirst()
    return { items: num(count?.n), repos: num(count?.repos) }
  }

  async function projects(scope: Scope): Promise<v1.ProjectsResponse> {
    const ws = scope.workspaceId
    const rows = await db.selectFrom('project').selectAll().where('workspace_id', '=', ws).orderBy('is_default', 'desc').orderBy('created_at').orderBy('id').execute()
    const out: v1.ProjectRow[] = []
    for (const row of rows) {
      out.push({ id: row.id, name: row.name, isDefault: row.is_default === 1, ...(await projectCounts(scope, row.id)), createdAt: new Date(num(row.created_at)).toISOString() })
    }
    return { currentId: (await projectOf(scope)).id, projects: out }
  }

  /** type 을 주면 사용자가 고른 형식으로 고정합니다. 주지 않으면 저장소가 있는지로 정해집니다(projects/docs/read.ts) */
  async function createProject(scope: Scope, body: { name: string; type?: v1.ProjectTypeKey | undefined }): Promise<v1.ProjectRow> {
    const now = clock.now()
    const id = ids.newId('project')
    await store.write(async (trx) => {
      const clash = await trx.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('name', '=', body.name).executeTakeFirst()
      if (clash !== undefined) throw new RagdbError('conflict', `같은 이름의 프로젝트가 이미 있습니다: ${body.name}`)
      await trx.insertInto('project').values({ id, workspace_id: scope.workspaceId, name: body.name, is_default: 0, created_by: scope.memberId, created_at: now }).execute()
      if (body.type !== undefined) await trx.insertInto('project_space').values({ project_id: id, workspace_id: scope.workspaceId, type: body.type, type_by: 'member', ask_all: 0, kinds_json: '{}', updated_at: now, member_id: scope.memberId }).execute()
    })
    return { id, name: body.name, isDefault: false, items: 0, repos: 0, createdAt: new Date(now).toISOString() }
  }

  async function renameProject(scope: Scope, id: string, body: { name: string }): Promise<v1.ProjectRow> {
    const ws = scope.workspaceId
    await store.write(async (trx) => {
      const row = await trx.selectFrom('project').select('id').where('workspace_id', '=', ws).where('id', '=', id as ProductProjectId).executeTakeFirst()
      if (row === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${id}`)
      const clash = await trx.selectFrom('project').select('id').where('workspace_id', '=', ws).where('name', '=', body.name).where('id', '!=', row.id).executeTakeFirst()
      if (clash !== undefined) throw new RagdbError('conflict', `같은 이름의 프로젝트가 이미 있습니다: ${body.name}`)
      await trx.updateTable('project').set({ name: body.name }).where('id', '=', row.id).execute()
    })
    const found = (await projects(scope)).projects.find((row) => row.id === id)
    if (found === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${id}`)
    return found
  }

  async function projectRowOf(scope: Scope, id: string): Promise<{ id: ProductProjectId; name: string; is_default: number; created_at: number }> {
    const row = await db.selectFrom('project').select(['id', 'name', 'is_default', 'created_at']).where('workspace_id', '=', scope.workspaceId).where('id', '=', id as ProductProjectId).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${id}`)
    return row
  }

  /**
   * 자료를 프로젝트에 잇거나 뺍니다. 자료는 작업 공간에 한 번만 있고, 프로젝트는 그것을 가리키기만 합니다.
   *
   * 고르개는 하나만: itemIds(고른 것) · categoryId(지금 보는 프로젝트에서 그 카테고리의 자료) · repoId(그 저장소의 자료 전부) ·
   * sourceId(그 수집 경로의 저장소 밖 자료 전부). 빼기는 runId 하나만 줄 수도 있습니다(그 실행이 이은 것만).
   *   잇기의 repoId · sourceId   요청의 프로젝트 범위(X-Project, 없으면 기본)에서 고릅니다. 사라진 자료 · 격리된 자료도 듭니다(자료 목록의 수와 같게).
   *                             이을 프로젝트를 보는 채로 보내면 기본 프로젝트에서 고릅니다(그 안에서는 이을 것이 없습니다).
   *   잇기의 only                기본 프로젝트에서 이 프로젝트에 이어지지 않은 것만 고릅니다(contents.ts 가 센 것과 같음).
   *   빼기의 all                 이 프로젝트에 이어진 것 모두.
   *   빼기의 repoId · sourceId   이 프로젝트에 이어진 것 가운데서 고릅니다. 기본 프로젝트에서는 통째로(repoId · sourceId · categoryId · runId) 뺄 수 없습니다(409).
   *   빼기의 runId 하나         틀의 되돌리기입니다. 사용자가 '아니다'라고 한 것이 아니므로 '뺌'으로 남기지 않고 그 이음 줄을 지웁니다(자료는 그대로) —
   *                             되돌린 자료는 흩어진 것 찾기에 다시 나옵니다. 그 실행이 되살린 '뺌' 줄('run:<표시>:back')은 지우지 않고 다시 '뺌'으로 돌립니다.
   *                             그 실행이 묶으면서 받은 저장소의 이음(link_kind 'batch')도 함께 뺍니다(survey/starter-links.ts). 받기는 멈추지 않고 받은 자료는 남습니다.
   *   잇기의 repoId · sourceId 는 '정리 대상이 아닐 수 있는 것'에서 규칙으로 뺀 줄(excluded_rule_id)을 되살리지 않습니다. 낱개(itemIds)로 고른 것은 되살립니다.
   *   잇기의 removedAt 하나     빼기 하나의 되돌리기입니다. 그 빼기로 빠진 줄만 되살립니다.
   * 이음에는 무엇으로 이어졌는지(link_kind: manual · frame · scattered)와 실행 표시(link_ref_id: 'run:<표시>')를 남깁니다.
   * 이미 이어진 줄은 덮어쓰지 않습니다(먼저 이은 길이 남습니다). 다시 보내도 안전합니다(changed 0).
   */
  async function projectItems(
    scope: Scope,
    id: string,
    body: { action: 'link' | 'unlink'; itemIds?: string[] | undefined; categoryId?: string | undefined; repoId?: string | undefined; sourceId?: string | undefined; only?: (typeof v1.PROJECT_LINK_ONLY)[number] | undefined; all?: true | undefined; via?: 'manual' | 'frame' | 'scattered' | undefined; runId?: string | undefined; removedAt?: string | undefined },
  ): Promise<v1.ProjectItemsResponse> {
    const ws = scope.workspaceId
    const project = await projectRowOf(scope, id)
    // 통째로: 저장소 · 수집 경로 · 카테고리 · 실행 하나. 기본 프로젝트에서 빠진 자료는 어느 프로젝트에도 없게 되므로 통째로는 막습니다.
    const whole = body.repoId !== undefined || body.sourceId !== undefined || body.all === true || (body.action === 'unlink' && (body.categoryId !== undefined || (body.runId !== undefined && body.itemIds === undefined)))
    if (body.action === 'unlink' && whole && project.is_default === 1) throw new RagdbError('conflict', '기본 프로젝트에서는 통째로 뺄 수 없습니다')
    const now = clock.now()

    // 실행 하나가 이은 것만 빼기: 자료를 고르지 않고 이음 줄의 표시로 뺍니다.
    if (body.action === 'unlink' && body.runId !== undefined && body.repoId === undefined && body.sourceId === undefined && body.itemIds === undefined && body.categoryId === undefined && body.all === undefined) {
      const ref = `run:${body.runId}`
      const changed = await store.write(async (trx) => {
        const deleted = await trx
          .deleteFrom('project_item')
          .where('workspace_id', '=', ws)
          .where('project_id', '=', project.id)
          .where('link_kind', 'in', ['frame', 'scattered'])
          .where('link_ref_id', '=', ref)
          .where('status', '=', 'included')
          .executeTakeFirst()
        // 이 실행이 되살린 줄은 전에 사용자가 뺀 것입니다. 지우면 '새 파일'로 보이게 되므로 다시 뺌으로 둡니다.
        const back = await trx
          .updateTable('project_item')
          .set({ status: 'excluded', excluded_rule_id: null, excluded_at: now })
          .where('workspace_id', '=', ws)
          .where('project_id', '=', project.id)
          .where('link_kind', 'in', ['frame', 'scattered'])
          .where('link_ref_id', '=', `${ref}:back`)
          .where('status', '=', 'included')
          .executeTakeFirst()
        // 이 실행이 묶으면서 받은 묶음의 이음도 빼고, 아직 받는 중이면 뒤에 들어오는 것도 이어지지 않게 합니다.
        const received = await undoStarterBatches(trx, scope, project.id, body.runId as string, now)
        return Number(deleted.numDeletedRows) + Number(back.numUpdatedRows) + received
      })
      return { projectId: project.id, action: 'unlink', matched: changed, changed, removedAt: null }
    }

    // 앞의 빼기 하나를 되돌리기: 그 빼기로 빠진 줄만 되살립니다. 이은 길과 때는 그대로 둡니다(빼기가 지우지 않습니다). 전에 따로 뺀 것은 뺀 채로 남습니다.
    if (body.action === 'link' && body.removedAt !== undefined) {
      const at = Date.parse(body.removedAt)
      const changed = await store.write(async (trx) => {
        const back = await trx
          .updateTable('project_item')
          .set({ status: 'included', excluded_at: null })
          .where('workspace_id', '=', ws)
          .where('project_id', '=', project.id)
          .where('status', '=', 'excluded')
          .where('excluded_rule_id', 'is', null)
          .where('excluded_at', '=', at)
          .executeTakeFirst()
        return Number(back.numUpdatedRows)
      })
      return { projectId: project.id, action: 'link', matched: changed, changed, removedAt: null }
    }

    let itemIds: ItemId[]
    if (body.categoryId !== undefined) {
      const category = await liveCategory(scope, body.categoryId)
      // 지금 보는 프로젝트에서 그 카테고리에 든 자료
      itemIds = (await visibleItems(db, scope).innerJoin('item_category as ic', 'ic.item_id', 'i.id').where('ic.category_id', '=', category.id).where('ic.status', '=', 'active').select('i.id').execute()).map((row) => row.id)
    } else if (body.all === true) {
      itemIds = (await visibleItems(db, withProject(scope, project.id)).select('i.id').orderBy('i.id').execute()).map((row) => row.id)
    } else if (body.repoId !== undefined || body.sourceId !== undefined || body.only !== undefined) {
      // 잇기는 요청의 프로젝트 범위에서, 빼기는 이 프로젝트에 이어진 것에서 고릅니다.
      let linkFrom = scope
      if (body.action === 'link' && scope.projectId === project.id) {
        const base = await db.selectFrom('project').select('id').where('workspace_id', '=', ws).where('is_default', '=', 1).executeTakeFirst()
        if (base !== undefined) linkFrom = withProject(scope, base.id)
      }
      const from = visibleItems(db, body.action === 'link' ? linkFrom : withProject(scope, project.id))
      if (body.repoId !== undefined) {
        const repo = await db.selectFrom('git_repo').select('id').where('workspace_id', '=', ws).where('id', '=', body.repoId as RepoId).executeTakeFirst()
        if (repo === undefined) throw new RagdbError('not_found', `저장소를 찾지 못했습니다: ${body.repoId}`)
        itemIds = body.only !== undefined ? await pickContents(db, scope, project.id, body.only, { repoId: repo.id }) : (await from.select('i.id').where('i.repo_id', '=', repo.id).orderBy('i.id').execute()).map((row) => row.id)
      } else if (body.sourceId === undefined) {
        itemIds = body.only === undefined ? [] : await pickContents(db, scope, project.id, body.only)
      } else {
        // 뗀 수집 경로(removed_at)도 자료가 남아 있으면 고를 수 있습니다.
        const source = await db.selectFrom('source').select('id').where('workspace_id', '=', ws).where('id', '=', body.sourceId as SourceId).executeTakeFirst()
        if (source === undefined) throw new RagdbError('not_found', `수집 경로를 찾지 못했습니다: ${body.sourceId}`)
        itemIds = body.only !== undefined ? await pickContents(db, scope, project.id, body.only, { sourceId: source.id }) : (await from.select('i.id').where('i.source_id', '=', source.id).where('i.repo_id', 'is', null).orderBy('i.id').execute()).map((row) => row.id)
      }
    } else itemIds = await visibleIds(scope, body.itemIds ?? [])

    const linkKind = body.via ?? 'manual'
    const linkRef = body.runId === undefined ? null : `run:${body.runId}`
    let changed = 0
    const wholeLink = body.action === 'link' && (body.repoId !== undefined || body.sourceId !== undefined)
    // 뺀 것을 되살리지 않는 고르기: 고른 뒤 쓰기 전에 사용자가 뺀 줄도 그대로 둡니다.
    const onlyNew = body.only === 'fresh' || body.only === 'unlinked'
    // 도중에 서버가 멈춰도 끝난 묶음까지는 남고, 다시 보내면 이어집니다.
    for (const part of chunksOf(itemIds, LINK_CHUNK)) {
      await store.write(async (trx) => {
        if (body.action === 'unlink') {
          const result = await trx.updateTable('project_item').set({ status: 'excluded', excluded_rule_id: null, excluded_at: now }).where('project_id', '=', project.id).where('item_id', 'in', part).where('status', '=', 'included').executeTakeFirst()
          changed += Number(result.numUpdatedRows)
          return
        }
        const have = new Map((await trx.selectFrom('project_item').select(['item_id', 'status', 'excluded_rule_id']).where('project_id', '=', project.id).where('item_id', 'in', part).execute()).map((row) => [row.item_id, row]))
        const fresh = part.filter((itemId) => !have.has(itemId))
        // 통째로 이을 때는 규칙으로 뺀 줄('정리 대상이 아닐 수 있는 것'의 결정)을 되살리지 않습니다.
        const back = part.filter((itemId) => {
          const row = have.get(itemId)
          return row !== undefined && row.status === 'excluded' && !onlyNew && !(wholeLink && row.excluded_rule_id !== null)
        })
        if (fresh.length > 0) {
          await trx
            .insertInto('project_item')
            .values(fresh.map((itemId) => ({ workspace_id: ws, project_id: project.id, item_id: itemId, status: 'included' as const, link_kind: linkKind, link_ref_id: linkRef, linked_by_member_id: scope.memberId, linked_at: now, excluded_rule_id: null, excluded_at: null })))
            .execute()
        }
        if (back.length > 0) {
          // 뺀 줄을 되살릴 때는 이번에 이은 길을 새로 적습니다. 실행 표시에는 되살린 줄이라고 덧붙입니다(되돌리면 다시 '뺌').
          await trx
            .updateTable('project_item')
            .set({ status: 'included', link_kind: linkKind, link_ref_id: linkRef === null ? null : `${linkRef}:back`, linked_by_member_id: scope.memberId, linked_at: now, excluded_rule_id: null, excluded_at: null })
            .where('project_id', '=', project.id)
            .where('item_id', 'in', back)
            .where('status', '=', 'excluded')
            .execute()
        }
        changed += fresh.length + back.length
      })
    }
    return { projectId: project.id, action: body.action, matched: itemIds.length, changed, removedAt: body.action === 'unlink' && changed > 0 ? new Date(now).toISOString() : null }
  }

  const linkGroupOf = (kind: string): keyof v1.ProjectDetail['byLink'] => ((KNOWN_LINKS as readonly string[]).includes(kind) ? (kind as keyof v1.ProjectDetail['byLink']) : 'other')

  /** 프로젝트 하나: 들어온 길별 수, 저장소, 뺀 수. 범위는 요청의 X-Project 가 아니라 주소의 프로젝트입니다 */
  async function projectDetail(scope: Scope, id: string): Promise<v1.ProjectDetail> {
    const ws = scope.workspaceId
    const project = await projectRowOf(scope, id)
    const inProject = withProject(scope, project.id)
    const linked = () => visibleItems(db, inProject).innerJoin('project_item as pl', (join) => join.onRef('pl.item_id', '=', 'i.id').on('pl.project_id', '=', project.id))
    const byLink = { frame: 0, scattered: 0, manual: 0, batch: 0, rule: 0, other: 0 }
    for (const row of await linked().select(['pl.link_kind', (eb) => eb.fn.countAll<number>().as('n')]).groupBy('pl.link_kind').execute()) byLink[linkGroupOf(row.link_kind)] += num(row.n)
    const outside = await visibleItems(db, inProject).select((eb) => eb.fn.countAll<number>().as('n')).where('i.repo_id', 'is', null).executeTakeFirst()
    const excluded = await visibleItems(db, all(scope))
      .innerJoin('project_item as pl', (join) => join.onRef('pl.item_id', '=', 'i.id').on('pl.project_id', '=', project.id))
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('pl.status', '=', 'excluded')
      .executeTakeFirst()
    const repoCounts = await visibleItems(db, inProject)
      .select(['i.repo_id', (eb) => eb.fn.countAll<number>().as('n')])
      .where('i.repo_id', 'is not', null)
      .groupBy('i.repo_id')
      .orderBy('n', 'desc')
      .orderBy('i.repo_id')
      .limit(PROJECT_REPO_LIMIT + 1)
      .execute()
    const shown = repoCounts.slice(0, PROJECT_REPO_LIMIT)
    const repoIds = shown.map((row) => row.repo_id as RepoId)
    const names = new Map<string, string>()
    const totals = new Map<string, number>()
    if (repoIds.length > 0) {
      for (const row of await db.selectFrom('git_repo').select(['id', 'name']).where('workspace_id', '=', ws).where('id', 'in', repoIds).execute()) names.set(row.id, row.name)
      // 기본 프로젝트에서 그 저장소의 자료 수(사라진 자료도 셉니다 — 통째로 잇기와 같은 뜻).
      const base = await db.selectFrom('project').select('id').where('workspace_id', '=', ws).where('is_default', '=', 1).executeTakeFirst()
      if (base !== undefined) {
        for (const row of await visibleItems(db, withProject(scope, base.id)).select(['i.repo_id', (eb) => eb.fn.countAll<number>().as('n')]).where('i.repo_id', 'in', repoIds).groupBy('i.repo_id').execute()) totals.set(row.repo_id as string, num(row.n))
      }
    }
    return {
      project: { id: project.id, name: project.name, isDefault: project.is_default === 1, ...(await projectCounts(scope, project.id)), createdAt: new Date(num(project.created_at)).toISOString() },
      byLink,
      outside: num(outside?.n),
      excluded: num(excluded?.n),
      repos: shown.map((row) => ({ id: row.repo_id as string, name: names.get(row.repo_id as string) ?? '', items: num(row.n), total: totals.get(row.repo_id as string) ?? num(row.n) })),
      reposTruncated: repoCounts.length > PROJECT_REPO_LIMIT,
    }
  }

  /** 프로젝트에 이어진 자료의 줄. 들어온 길과 저장소 안팎으로 거릅니다 */
  async function projectItemsList(scope: Scope, id: string, query: { link: (typeof v1.PROJECT_LINK_FILTERS)[number]; where: 'all' | 'outside' | 'repo'; repoId?: string | undefined; limit: number; offset: number }): Promise<v1.ProjectItemsListResponse> {
    const project = await projectRowOf(scope, id)
    let base = visibleItems(db, withProject(scope, project.id))
      .innerJoin('project_item as pl', (join) => join.onRef('pl.item_id', '=', 'i.id').on('pl.project_id', '=', project.id))
      .innerJoin('source as s', 's.id', 'i.source_id')
      .leftJoin('git_repo as g', 'g.id', 'i.repo_id')
    if (query.link === 'other') base = base.where('pl.link_kind', 'not in', [...KNOWN_LINKS])
    else if (query.link !== 'all') base = base.where('pl.link_kind', '=', query.link)
    if (query.where === 'outside') base = base.where('i.repo_id', 'is', null)
    else if (query.where === 'repo') base = base.where('i.repo_id', 'is not', null)
    if (query.repoId !== undefined) base = base.where('i.repo_id', '=', query.repoId as RepoId)
    const total = num((await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    const rows = await base.select(['i.id', 'i.file_name', 'i.display_path', 'i.repo_id', 's.name as source_name', 'g.name as repo_name', 'pl.link_kind', 'pl.linked_at']).orderBy('i.file_name').orderBy('i.id').limit(query.limit).offset(query.offset).execute()
    return {
      projectId: project.id,
      total,
      limit: query.limit,
      offset: query.offset,
      rows: rows.map((row) => ({ itemId: row.id, fileName: row.file_name, path: row.display_path, sourceName: row.source_name, repoId: row.repo_id, repoName: row.repo_name, link: linkGroupOf(row.link_kind), linkedAt: new Date(num(row.linked_at)).toISOString() })),
    }
  }

  /**
   * 빈 프로젝트를 지웁니다. 좁은 길입니다: 기본 프로젝트는 지울 수 없고, 자료가 하나라도 이어져 있으면 거절하고, 여럿을 한 번에 지우거나 자료와 함께 지우는 길은 없습니다.
   * 자료 · 판 · 보관 파일 · 색인 · 활동 기록은 건드리지 않습니다. 지우는 것은 프로젝트 줄 하나와, 그 프로젝트의 '뺌' 이음 줄, 형식과 문서 갈래의 줄뿐입니다.
   */
  async function deleteProject(scope: Scope, id: string): Promise<v1.ProjectDeleteResponse> {
    const ws = scope.workspaceId
    return store.write(async (trx) => {
      // 쓰기 트랜잭션 안에서 다시 확인하고 지웁니다(확인과 지우기 사이에 자료가 이어지지 않게).
      const project = await trx.selectFrom('project').select(['id', 'is_default']).where('workspace_id', '=', ws).where('id', '=', id as ProductProjectId).executeTakeFirst()
      if (project === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${id}`)
      if (project.is_default === 1) throw new RagdbError('conflict', '기본 프로젝트는 지울 수 없습니다')
      // 공개 범위는 보지 않습니다 — 내가 못 보는 자료가 이어져 있어도 빈 것이 아닙니다.
      const linked = await trx
        .selectFrom('project_item as pi')
        .innerJoin('item as i', 'i.id', 'pi.item_id')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('pi.project_id', '=', project.id)
        .where('pi.status', '=', 'included')
        .where('i.deleted_at', 'is', null)
        .executeTakeFirst()
      if (num(linked?.n) > 0) throw new RagdbError('conflict', `자료가 이어진 프로젝트는 지울 수 없습니다. 먼저 자료를 모두 빼 주세요(이어진 자료 ${num(linked?.n)}개)`)
      const rule = await trx.selectFrom('rule').select('id').where('workspace_id', '=', ws).where('scope_kind', '=', 'project').where('scope_id', '=', project.id).limit(1).executeTakeFirst()
      const setting = await trx.selectFrom('setting').select('key').where('workspace_id', '=', ws).where('scope_kind', '=', 'project').where('scope_id', '=', project.id).limit(1).executeTakeFirst()
      if (rule !== undefined || setting !== undefined) throw new RagdbError('conflict', '이 프로젝트에 묶인 규칙이나 설정이 있어 지울 수 없습니다')
      // 남은 이음 줄은 '뺌' 줄과 지워진 자료의 줄뿐입니다. 프로젝트 줄보다 먼저 지웁니다(외래 열쇠).
      const cleared = await trx.deleteFrom('project_item').where('workspace_id', '=', ws).where('project_id', '=', project.id).executeTakeFirst()
      await trx.deleteFrom('project_doc_kind').where('workspace_id', '=', ws).where('project_id', '=', project.id).execute()
      await trx.deleteFrom('project_space').where('workspace_id', '=', ws).where('project_id', '=', project.id).execute()
      await trx.deleteFrom('project').where('workspace_id', '=', ws).where('id', '=', project.id).where('is_default', '=', 0).execute()
      return { projectId: project.id, deleted: true as const, clearedLinks: Number(cleared.numDeletedRows) }
    })
  }

  return {
    run: (scope: Scope): Promise<RunSummary> => classifier.run(scope),
    overview,
    categoryItems,
    itemClassification,
    createCategory,
    updateCategory,
    mergeCategory,
    removeCategory,
    assign,
    confirm,
    listRules,
    wordRule,
    deleteRule,
    questions,
    answer,
    undoAnswer,
    aside,
    asideDecide,
    projects,
    createProject,
    renameProject,
    projectItems,
    projectDetail,
    projectItemsList,
    deleteProject,
  }
}

export type Classification = ReturnType<typeof createClassification>
