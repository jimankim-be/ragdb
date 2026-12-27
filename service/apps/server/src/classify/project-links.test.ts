/**
 * 프로젝트에 통째로 잇기 · 빼기, 이음의 표시, 프로젝트 하나 보기, 빈 프로젝트 지우기 — 실제 장부(임시 폴더)로 봅니다.
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다.
 */
import { sql } from 'kysely'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, RepoId, SourceId } from '@ragdb/contract'
import { v1 } from '@ragdb/contract'
import { failed, withProject, type Extractor } from '@ragdb/core'
import { LEDGER_TABLES, MIGRATIONS, visibleItems } from '@ragdb/store'
import { createTempHome, openTestStore, seedScatterWorld, type TempHome, type TestStore } from '@ragdb/testkit'
import { createScatter } from './scatter-service.ts'
import { createClassification, type Classification } from './service.ts'

let t: TestStore
let classify: Classification

function classificationOf(store: TestStore): Classification {
  const extractor = { readText: async () => failed('not_found', '이 시험은 글을 읽지 않습니다') } as unknown as Extractor
  return createClassification({ store: store.store, extractor, clock: store.clock, ids: store.ids })
}

beforeEach(async () => {
  t = await openTestStore()
  classify = classificationOf(t)
})

afterEach(async () => {
  await t.cleanup()
})

interface Shelf {
  repos: SourceId
  inbox: SourceId
  loanApi: RepoId
  overdue: RepoId
  inRepo: ItemId[]
  inOtherRepo: ItemId[]
  outside: ItemId[]
}

/** 저장소 둘(loan-api 4개 · overdue-batch 2개)과 「받은 파일」의 저장소 밖 자료 3개. loan-api 에는 사라진 자료와 격리된 자료가 하나씩 있습니다 */
async function shelf(store: TestStore = t): Promise<Shelf> {
  const repos = (await store.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
  const inbox = (await store.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
  const loanApi = (await store.seed.repo({ source_id: repos, rel_root: 'loan-api', name: 'loan-api' })).id
  const overdue = (await store.seed.repo({ source_id: repos, rel_root: 'overdue-batch', name: 'overdue-batch' })).id
  const put = async (sourceId: SourceId, path: string, over: { repoId?: RepoId; quarantineReason?: 'sensitive' } = {}): Promise<ItemId> => (await store.seed.item({ sourceId, path, ...over })).item.id
  const inRepo = [await put(repos, 'loan-api/README.md', { repoId: loanApi }), await put(repos, 'loan-api/src/limit.ts', { repoId: loanApi }), await put(repos, 'loan-api/docs/옛 규칙.md', { repoId: loanApi }), await put(repos, 'loan-api/docs/명단.md', { repoId: loanApi, quarantineReason: 'sensitive' })]
  // 원본에서 사라진 자료도 자료 목록에 남아 있고, 통째로 이을 때 함께 이어집니다.
  await store.store.write((trx) => trx.updateTable('item').set({ vanished_at: store.clock.now() }).where('id', '=', inRepo[2] as ItemId).execute())
  const inOtherRepo = [await put(repos, 'overdue-batch/README.md', { repoId: overdue }), await put(repos, 'overdue-batch/notice.ts', { repoId: overdue })]
  const outside = [await put(inbox, '대출개편_견적.md'), await put(inbox, '메모_0401.md'), await put(inbox, '연장 규칙 (1).md')]
  return { repos, inbox, loanApi, overdue, inRepo, inOtherRepo, outside }
}

async function linkRows(projectId: string, store: TestStore = t) {
  return store.store.db.selectFrom('project_item').select(['item_id', 'status', 'link_kind', 'link_ref_id', 'linked_by_member_id', 'linked_at']).where('project_id', '=', projectId as ProductProjectId).orderBy('item_id').execute()
}

async function includedIds(projectId: string): Promise<string[]> {
  return (await linkRows(projectId)).filter((row) => row.status === 'included').map((row) => row.item_id)
}

/** 장부의 모든 표의 줄 수 */
async function tableCounts(store: TestStore = t): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const table of LEDGER_TABLES) out[table] = Number((await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(store.store.db)).rows[0]?.n)
  return out
}

const RUN = 'run000000001'
const OTHER_RUN = 'run000000002'

describe('통째로 잇기', () => {
  it('저장소를 주면 그 저장소의 자료 전부(사라진 것 · 격리된 것 포함)를 요청 한 번으로 잇는다. 다시 보내면 바뀌는 것이 없다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    expect(project).toMatchObject({ items: 0, repos: 0, isDefault: false })
    const linked = await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })
    expect(linked).toEqual({ projectId: project.id, action: 'link', matched: 4, changed: 4, removedAt: null })
    expect(await includedIds(project.id)).toEqual([...s.inRepo].sort())
    // 화면이 모으던 조회(자료 목록의 repoId 거르기)와 같은 수
    const listed = await visibleItems(t.store.db, t.scope).select('i.id').where('i.repo_id', '=', s.loanApi).execute()
    expect(listed).toHaveLength(linked.matched)
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })).toMatchObject({ matched: 4, changed: 0 })
    // 자료는 한 번만 있고, 기본 프로젝트에도 그대로 남는다
    expect(await t.store.db.selectFrom('item').select('id').execute()).toHaveLength(9)
    expect((await classify.projects(t.scope)).projects.map((row) => [row.name, row.items, row.repos])).toEqual([
      [expect.any(String), 9, 2],
      ['대출 API 개편', 4, 1],
    ])
  })

  it('수집 경로를 주면 그 경로의 저장소 밖 자료만 잇는다', async () => {
    const s = await shelf()
    // 저장소가 든 수집 경로에 저장소 밖 자료를 하나 둡니다.
    const loose = (await t.seed.item({ sourceId: s.repos, path: '읽어 두기.md' })).item.id
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', sourceId: s.repos, via: 'frame', runId: RUN })).toMatchObject({ matched: 1, changed: 1 })
    expect(await includedIds(project.id)).toEqual([loose])
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', sourceId: s.inbox })).toMatchObject({ matched: 3, changed: 3 })
    expect((await linkRows(project.id)).map((row) => [row.item_id, row.link_kind, row.link_ref_id])).toEqual(
      [[loose, 'frame', `run:${RUN}`], ...s.outside.map((id) => [id, 'manual', null])].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    )
  })

  it('뗀 수집 경로도 자료가 남아 있으면 고를 수 있고, 없는 저장소 · 수집 경로 · 프로젝트는 404 다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await t.store.write((trx) => trx.updateTable('source').set({ removed_at: t.clock.now() }).where('id', '=', s.inbox).execute())
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', sourceId: s.inbox })).toMatchObject({ matched: 3, changed: 3 })
    await expect(classify.projectItems(t.scope, project.id, { action: 'link', repoId: 'repo_ghost' })).rejects.toMatchObject({ kind: 'not_found', message: '저장소를 찾지 못했습니다: repo_ghost' })
    await expect(classify.projectItems(t.scope, project.id, { action: 'link', sourceId: 'src_ghost' })).rejects.toMatchObject({ kind: 'not_found', message: '수집 경로를 찾지 못했습니다: src_ghost' })
    await expect(classify.projectItems(t.scope, 'prj_ghost', { action: 'link', repoId: s.loanApi })).rejects.toMatchObject({ kind: 'not_found' })
  })

  it('잇기는 요청의 프로젝트 범위에서 고른다: 다른 프로젝트를 보는 채로 보내면 거기 이어진 것만 든다', async () => {
    const s = await shelf()
    const first = await classify.createProject(t.scope, { name: '대출 API 개편' })
    const second = await classify.createProject(t.scope, { name: '연체 알림' })
    await classify.projectItems(t.scope, first.id, { action: 'link', itemIds: [s.inRepo[0] as string] })
    const inFirst = withProject(t.scope, first.id as ProductProjectId)
    expect(await classify.projectItems(inFirst, second.id, { action: 'link', repoId: s.loanApi })).toMatchObject({ matched: 1, changed: 1 })
    expect(await includedIds(second.id)).toEqual([s.inRepo[0]])
  })

  it('자료가 많아도 요청 한 번으로 잇는다(묶음을 넘는 수)', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const repo = (await t.seed.repo({ source_id: source, rel_root: 'loan-api', name: 'loan-api' })).id
    for (let at = 0; at < 905; at += 1) await t.seed.item({ sourceId: source, path: `loan-api/src/file-${at}.ts`, repoId: repo })
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', repoId: repo, via: 'frame', runId: RUN })).toMatchObject({ matched: 905, changed: 905 })
    expect(await includedIds(project.id)).toHaveLength(905)
    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', repoId: repo })).toMatchObject({ matched: 905, changed: 905 })
    expect(await includedIds(project.id)).toHaveLength(0)
  })
})

describe('이음의 표시', () => {
  it('틀이 이으면 무엇으로 이어졌는지와 실행 표시가 남는다. 이미 사람이 이은 줄은 덮어쓰지 않는다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.inRepo[0] as string] })
    t.clock.tick(1000)
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })).toMatchObject({ matched: 4, changed: 3 })
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[0] as string], via: 'scattered', runId: RUN })).toMatchObject({ matched: 1, changed: 1 })
    const rows = new Map((await linkRows(project.id)).map((row) => [row.item_id as string, row]))
    expect(rows.get(s.inRepo[0] as string)).toMatchObject({ link_kind: 'manual', link_ref_id: null })
    expect(rows.get(s.inRepo[1] as string)).toMatchObject({ status: 'included', link_kind: 'frame', link_ref_id: `run:${RUN}`, linked_by_member_id: t.scope.memberId })
    expect(rows.get(s.outside[0] as string)).toMatchObject({ link_kind: 'scattered', link_ref_id: `run:${RUN}` })
    expect(Number(rows.get(s.inRepo[1] as string)?.linked_at) - Number(rows.get(s.inRepo[0] as string)?.linked_at)).toBe(1000)
  })

  it('뺀 줄을 다시 이으면 이번에 이은 길 · 실행 표시 · 이은 사람 · 이은 때를 새로 적는다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    const id = s.outside[0] as string
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [id], via: 'scattered', runId: RUN })
    const before = (await linkRows(project.id))[0]
    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [id] })).toMatchObject({ matched: 1, changed: 1 })
    // 빼기는 줄을 지우지 않고, 이은 길도 그대로 둔다
    expect((await linkRows(project.id))[0]).toMatchObject({ status: 'excluded', link_kind: 'scattered', link_ref_id: `run:${RUN}` })
    t.clock.tick(5000)
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [id] })).toMatchObject({ matched: 1, changed: 1 })
    const after = (await linkRows(project.id))[0]
    expect(after).toMatchObject({ status: 'included', link_kind: 'manual', link_ref_id: null, linked_by_member_id: t.scope.memberId })
    expect(Number(after?.linked_at) - Number(before?.linked_at)).toBe(5000)
    const excluded = await t.store.db.selectFrom('project_item').select(['excluded_at', 'excluded_rule_id']).where('project_id', '=', project.id as ProductProjectId).executeTakeFirstOrThrow()
    expect(excluded).toEqual({ excluded_at: null, excluded_rule_id: null })
  })

  it('실행 표시로 빼면 그 실행이 이은 것만 빠진다. 사람이 이은 줄과 다른 실행의 줄은 남는다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.inRepo[0] as string] })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[0] as string], via: 'scattered', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.overdue, via: 'frame', runId: OTHER_RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[1] as string], via: 'scattered', runId: OTHER_RUN })

    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', runId: RUN })).toEqual({ projectId: project.id, action: 'unlink', matched: 4, changed: 4, removedAt: null })
    expect(await includedIds(project.id)).toEqual([s.inRepo[0], ...s.inOtherRepo, s.outside[1]].sort())
    // 되돌리기는 '뺌'으로 남기지 않는다: 그 실행의 이음 줄이 없어진다(사용자가 아니라고 한 것이 아니다)
    expect((await linkRows(project.id)).filter((row) => row.status === 'excluded')).toEqual([])
    expect((await linkRows(project.id)).some((row) => row.link_ref_id === `run:${RUN}`)).toBe(false)
    expect((await classify.projectDetail(t.scope, project.id)).excluded).toBe(0)
    // 다시 보내면 바뀌는 것이 없다
    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', runId: RUN })).toMatchObject({ matched: 0, changed: 0 })
    // 다른 프로젝트의 같은 실행 표시는 건드리지 않는다
    const other = await classify.createProject(t.scope, { name: '연체 알림' })
    await classify.projectItems(t.scope, other.id, { action: 'link', repoId: s.overdue, via: 'frame', runId: OTHER_RUN })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', runId: OTHER_RUN })
    expect(await includedIds(other.id)).toEqual([...s.inOtherRepo].sort())
    expect(await includedIds(project.id)).toEqual([s.inRepo[0]])
  })

  it("저장소째 다시 이을 때 낱개로 뺀 줄은 되살리고, 규칙으로 뺀 줄('정리 대상이 아닐 수 있는 것')은 되살리지 않는다. 낱개로 고르면 되살린다", async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi })
    const [byHand, byRule] = [s.inRepo[0] as ItemId, s.inRepo[1] as ItemId]
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [byHand, byRule] })
    await t.store.write((trx) => trx.updateTable('project_item').set({ excluded_rule_id: 'rul_example' as never }).where('project_id', '=', project.id as ProductProjectId).where('item_id', '=', byRule).execute())
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi })).toMatchObject({ matched: 4, changed: 1 })
    const rows = new Map((await linkRows(project.id)).map((row) => [row.item_id as string, row.status]))
    expect(rows.get(byHand)).toBe('included')
    expect(rows.get(byRule)).toBe('excluded')
    expect(await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [byRule] })).toMatchObject({ matched: 1, changed: 1 })
    expect(await includedIds(project.id)).toContain(byRule)
  })

  it('저장소째 · 수집 경로째 빼기는 그 프로젝트에 이어진 것 가운데서 고른다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.overdue })
    await classify.projectItems(t.scope, project.id, { action: 'link', sourceId: s.inbox })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [s.inRepo[0] as string] })
    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', repoId: s.loanApi })).toMatchObject({ matched: 3, changed: 3 })
    expect(await classify.projectItems(t.scope, project.id, { action: 'unlink', sourceId: s.inbox })).toMatchObject({ matched: 3, changed: 3 })
    expect(await includedIds(project.id)).toEqual([...s.inOtherRepo].sort())
    // 기본 프로젝트의 이음은 그대로다
    expect((await classify.projects(t.scope)).projects[0]).toMatchObject({ isDefault: true, items: 9 })
  })

  it('기본 프로젝트에서는 통째로 뺄 수 없다(409). 장부가 그대로다', async () => {
    const s = await shelf()
    const base = t.scope.projectId as string
    await classify.projectItems(t.scope, base, { action: 'link', itemIds: [s.outside[0] as string], via: 'scattered', runId: RUN })
    const before = await linkRows(base)
    // 카테고리째 빼기도 통째로다(카테고리를 찾기 전에 막는다)
    for (const body of [{ repoId: s.loanApi }, { sourceId: s.inbox }, { runId: RUN }, { categoryId: 'cat_example' }]) {
      await expect(classify.projectItems(t.scope, base, { action: 'unlink', ...body })).rejects.toMatchObject({ kind: 'conflict', message: '기본 프로젝트에서는 통째로 뺄 수 없습니다' })
    }
    expect(await linkRows(base)).toEqual(before)
    // 낱개로 빼는 지금 길은 그대로다
    expect(await classify.projectItems(t.scope, base, { action: 'unlink', itemIds: [s.outside[0] as string] })).toMatchObject({ changed: 1 })
  })
})

describe('잇기 · 빼기 요청의 검사', () => {
  const ok = (body: unknown): boolean => v1.ProjectItemsBody.safeParse(body).success
  const item = ['itm_a']

  it('지금 보내는 본문은 그대로 받는다', () => {
    expect(ok({ action: 'link', itemIds: item })).toBe(true)
    expect(ok({ action: 'unlink', itemIds: item })).toBe(true)
    expect(ok({ action: 'link', categoryId: 'cat_a' })).toBe(true)
    expect(ok({ action: 'link', repoId: 'repo_a', via: 'frame', runId: RUN })).toBe(true)
    expect(ok({ action: 'link', sourceId: 'src_a', via: 'frame', runId: RUN })).toBe(true)
    expect(ok({ action: 'link', itemIds: item, via: 'scattered' })).toBe(true)
    expect(ok({ action: 'unlink', runId: RUN })).toBe(true)
    expect(ok({ action: 'unlink', repoId: 'repo_a' })).toBe(true)
  })

  it('고르개 둘, 고르개 없는 잇기, 표시가 붙은 빼기, 표시 없는 실행 표시, 고르개와 함께 준 빼기의 실행 표시는 거절한다', () => {
    expect(ok({ action: 'link', itemIds: item, repoId: 'repo_a' })).toBe(false)
    expect(ok({ action: 'link', repoId: 'repo_a', sourceId: 'src_a' })).toBe(false)
    expect(ok({ action: 'link' })).toBe(false)
    expect(ok({ action: 'link', runId: RUN, via: 'frame' })).toBe(false)
    expect(ok({ action: 'unlink', itemIds: item, via: 'manual' })).toBe(false)
    expect(ok({ action: 'link', itemIds: item, runId: RUN })).toBe(false)
    expect(ok({ action: 'link', itemIds: item, via: 'manual', runId: RUN })).toBe(false)
    expect(ok({ action: 'unlink', itemIds: item, runId: RUN })).toBe(false)
    expect(ok({ action: 'unlink', repoId: 'repo_a', runId: RUN })).toBe(false)
    expect(ok({ action: 'unlink' })).toBe(false)
    expect(ok({ action: 'link', repoId: 'loan-api' })).toBe(false)
    expect(ok({ action: 'link', repoId: 'repo_a', via: 'frame', runId: 'RUN-1' })).toBe(false)
    expect(ok({ action: 'link', repoId: 'repo_a', via: 'batch' })).toBe(false)
    expect(ok({ action: 'link', itemIds: item, force: true })).toBe(false)
  })

  it('찾기의 조회: 뼈대가 하나는 있어야 하고, id 는 쉼표로 이어 받는다. 모르는 칸은 거절한다', () => {
    expect(v1.ScatteredQuery.parse({ repoIds: 'repo_a,repo_b', sourceIds: 'src_a', name: ' 대출 API 개편 ' })).toEqual({ repoIds: ['repo_a', 'repo_b'], sourceIds: ['src_a'], name: '대출 API 개편' })
    expect(v1.ScatteredQuery.safeParse({ projectId: 'prj_a' }).success).toBe(true)
    expect(v1.ScatteredQuery.safeParse({ name: '대출' }).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({}).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({ repoIds: 'repo_a,loan-api' }).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({ repoIds: '' }).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({ repoIds: 'repo_a', skip: 'loan' }).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({ repoIds: Array.from({ length: v1.SCATTER_LIMITS.repoIds + 1 }, (_, at) => `repo_${at}`).join(',') }).success).toBe(false)
    expect(v1.ScatteredQuery.safeParse({ sourceIds: Array.from({ length: v1.SCATTER_LIMITS.sourceIds + 1 }, (_, at) => `src_${at}`).join(',') }).success).toBe(false)
    expect(v1.ScatteredItemsQuery.safeParse({ repoIds: 'repo_a', bundle: 'b_0123456789abcdef' }).success).toBe(true)
    expect(v1.ScatteredItemsQuery.safeParse({ repoIds: 'repo_a' }).success).toBe(false)
    expect(v1.ScatteredItemsQuery.safeParse({ repoIds: 'repo_a', bundle: 'loan' }).success).toBe(false)
  })
})

describe('프로젝트 하나 보기', () => {
  it('들어온 길별 수의 합이 자료 수와 같고, 저장소마다 이어진 수와 전체 수를 준다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.inOtherRepo[0] as string] })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[0] as string, s.outside[1] as string], via: 'scattered', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[2] as string] })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [s.outside[1] as string] })

    const detail = await classify.projectDetail(t.scope, project.id)
    expect(detail).toEqual({
      project: { id: project.id, name: '대출 API 개편', isDefault: false, items: 7, repos: 2, createdAt: expect.any(String) },
      byLink: { frame: 4, scattered: 1, manual: 2, batch: 0, rule: 0, other: 0 },
      outside: 2,
      excluded: 1,
      repos: [
        { id: s.loanApi, name: 'loan-api', items: 4, total: 4 },
        { id: s.overdue, name: 'overdue-batch', items: 1, total: 2 },
      ],
      reposTruncated: false,
    })
    expect(Object.values(detail.byLink).reduce((sum, n) => sum + n, 0)).toBe(detail.project.items)
    // 위쪽 띠에서 무엇을 보든(X-Project) 주소의 프로젝트를 답한다
    expect(await classify.projectDetail(withProject(t.scope, project.id as ProductProjectId), t.scope.projectId as string)).toMatchObject({ project: { isDefault: true, items: 9 }, byLink: { batch: 9 } })
    await expect(classify.projectDetail(t.scope, 'prj_ghost')).rejects.toMatchObject({ kind: 'not_found' })
  })

  it('이어진 자료를 들어온 길과 저장소 안팎으로 걸러 준다(파일 이름 순)', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[0] as string, s.outside[1] as string], via: 'scattered', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[2] as string] })
    const list = (query: Partial<Parameters<Classification['projectItemsList']>[2]>) => classify.projectItemsList(t.scope, project.id, v1.ProjectListItemsQuery.parse(query))

    const all = await list({})
    expect([all.total, all.limit, all.offset, all.rows.length]).toEqual([7, 50, 0, 7])
    expect(all.rows.map((row) => row.fileName)).toEqual(all.rows.map((row) => row.fileName).sort())
    const outside = await list({ where: 'outside' })
    expect(outside.rows.map((row) => [row.fileName, row.link, row.sourceName, row.repoId, row.repoName])).toEqual([
      ['대출개편_견적.md', 'scattered', '받은 파일', null, null],
      ['메모_0401.md', 'scattered', '받은 파일', null, null],
      ['연장 규칙 (1).md', 'manual', '받은 파일', null, null],
    ])
    expect((await list({ where: 'outside', link: 'scattered' })).total).toBe(2)
    expect((await list({ where: 'outside', link: 'manual' })).rows.map((row) => row.itemId)).toEqual([s.outside[2]])
    expect((await list({ link: 'frame' })).total).toBe(4)
    expect((await list({ where: 'repo' })).rows[0]).toMatchObject({ repoId: s.loanApi, repoName: 'loan-api', link: 'frame', path: expect.stringContaining('loan-api/'), linkedAt: expect.stringMatching(/^\d{4}-/) })
    expect((await list({ repoId: s.overdue })).total).toBe(0)
    expect((await list({ link: 'other' })).total).toBe(0)
    const page = await list({ limit: 2, offset: 6 })
    expect([page.total, page.rows.length]).toEqual([7, 1])
    expect(v1.ProjectListItemsQuery.safeParse({ limit: 201 }).success).toBe(false)
    expect(v1.ProjectListItemsQuery.safeParse({ link: 'legacy' }).success).toBe(false)
  })
})

describe('빈 프로젝트 지우기', () => {
  it('이어진 자료가 없는 프로젝트는 지워지고, 같은 이름으로 다시 만들 수 있다', async () => {
    await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    const before = await tableCounts()
    expect(await classify.deleteProject(t.scope, project.id)).toEqual({ projectId: project.id, deleted: true, clearedLinks: 0 })
    expect((await classify.projects(t.scope)).projects.map((row) => row.name)).not.toContain('대출 API 개편')
    expect(await tableCounts()).toEqual({ ...before, project: Number(before.project) - 1 })
    await expect(classify.deleteProject(t.scope, project.id)).rejects.toMatchObject({ kind: 'not_found' })
    expect((await classify.createProject(t.scope, { name: '대출 API 개편' })).name).toBe('대출 API 개편')
  })

  it("'뺌' 줄만 남은 프로젝트도 빈 프로젝트다: 그 줄을 먼저 지우고 프로젝트를 지운다. 자료 · 판 · 기본 프로젝트의 이음은 그대로다", async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', repoId: s.loanApi })
    const before = await tableCounts()
    const baseLinks = await linkRows(t.scope.projectId as string)
    expect(await classify.deleteProject(t.scope, project.id)).toEqual({ projectId: project.id, deleted: true, clearedLinks: 4 })
    expect(await tableCounts()).toEqual({ ...before, project: Number(before.project) - 1, project_item: Number(before.project_item) - 4 })
    expect(await linkRows(t.scope.projectId as string)).toEqual(baseLinks)
    expect(await linkRows(project.id)).toEqual([])
    expect((await classify.projects(t.scope)).projects).toMatchObject([{ isDefault: true, items: 9 }])
  })

  it('자료가 하나라도 이어진 프로젝트는 거절한다(409). 아무것도 지워지지 않는다', async () => {
    const s = await shelf()
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [s.outside[0] as string, s.outside[1] as string] })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [s.outside[1] as string] })
    const before = await tableCounts()
    await expect(classify.deleteProject(t.scope, project.id)).rejects.toMatchObject({ kind: 'conflict', message: expect.stringContaining('자료가 이어진 프로젝트는 지울 수 없습니다') })
    await expect(classify.deleteProject(t.scope, project.id)).rejects.toMatchObject({ message: expect.stringContaining('이어진 자료 1개') })
    expect(await tableCounts()).toEqual(before)
    expect(await includedIds(project.id)).toEqual([s.outside[0]])
  })

  it('내가 못 보는 자료가 이어져 있어도 빈 것이 아니다. 지워진 자료의 이음만 남았으면 빈 것이다', async () => {
    const s = await shelf()
    const member = await t.seed.member({ name: '다른 사서' })
    const hidden = (await t.seed.item({ sourceId: s.inbox, path: '남의 메모.md', ownerMemberId: member.id, visibility: 'private', projectId: null })).item.id
    const project = await classify.createProject(t.scope, { name: '대출 API 개편' })
    const link = { workspace_id: t.scope.workspaceId, project_id: project.id as ProductProjectId, status: 'included' as const, link_kind: 'manual' as const, link_ref_id: null, linked_by_member_id: member.id, linked_at: t.clock.now(), excluded_rule_id: null, excluded_at: null }
    await t.store.write((trx) => trx.insertInto('project_item').values({ ...link, item_id: hidden }).execute())
    expect((await classify.projectDetail(t.scope, project.id)).project.items).toBe(0)
    await expect(classify.deleteProject(t.scope, project.id)).rejects.toMatchObject({ kind: 'conflict' })
    await t.store.write((trx) => trx.updateTable('item').set({ deleted_at: t.clock.now() }).where('id', '=', hidden).execute())
    expect(await classify.deleteProject(t.scope, project.id)).toMatchObject({ deleted: true, clearedLinks: 1 })
  })

  it('기본 프로젝트는 지울 수 없고, 프로젝트에 묶인 규칙이나 설정이 있으면 거절한다', async () => {
    await shelf()
    const before = await tableCounts()
    await expect(classify.deleteProject(t.scope, t.scope.projectId as string)).rejects.toMatchObject({ kind: 'conflict', message: '기본 프로젝트는 지울 수 없습니다' })
    expect(await tableCounts()).toEqual(before)

    const withRule = await classify.createProject(t.scope, { name: '규칙이 묶인 곳' })
    await t.seed.rule({ scope_kind: 'project', scope_id: withRule.id })
    await expect(classify.deleteProject(t.scope, withRule.id)).rejects.toMatchObject({ kind: 'conflict', message: '이 프로젝트에 묶인 규칙이나 설정이 있어 지울 수 없습니다' })
    const withSetting = await classify.createProject(t.scope, { name: '설정이 묶인 곳' })
    await t.seed.setting({ scope_kind: 'project', scope_id: withSetting.id })
    await expect(classify.deleteProject(t.scope, withSetting.id)).rejects.toMatchObject({ kind: 'conflict' })
    expect((await classify.projects(t.scope)).projects.map((row) => row.name)).toEqual(expect.arrayContaining(['규칙이 묶인 곳', '설정이 묶인 곳']))
  })
})

describe('옛 자료 집', () => {
  let temp: TempHome

  beforeEach(async () => {
    temp = await createTempHome('ragdb-old-home-')
  })

  afterEach(async () => {
    await temp.cleanup()
  })

  it('이 일 전에 만든 장부(이음이 batch · manual 뿐, 모르는 값도 섞임)를 다시 열어도 옮김 없이 새 길이 모두 돈다', async () => {
    // 옛 판이 적어 둔 것처럼: 받을 때 이어진 줄(batch), 사람이 이은 줄(manual), 이 판이 모르는 값(legacy).
    const old = await openTestStore({ home: temp.home })
    const s = await shelf(old)
    const oldProject = (await old.seed.project({ name: '옛 프로젝트' })).id
    const row = { workspace_id: old.scope.workspaceId, project_id: oldProject, status: 'included' as const, link_ref_id: null, linked_by_member_id: old.scope.memberId, linked_at: old.clock.now(), excluded_rule_id: null, excluded_at: null }
    await old.store.write(async (trx) => {
      await trx.insertInto('project_item').values({ ...row, item_id: s.inRepo[0] as ItemId, link_kind: 'manual' }).execute()
      await trx.insertInto('project_item').values({ ...row, item_id: s.outside[0] as ItemId, link_kind: 'batch', link_ref_id: 'bat_old' }).execute()
      await trx.insertInto('project_item').values({ ...row, item_id: s.outside[1] as ItemId, link_kind: 'legacy' as never }).execute()
    })
    const migrationsBefore = (await old.store.db.selectFrom('schema_migration').select('name').orderBy('name').execute()).map((entry) => entry.name)
    await old.cleanup()

    // 같은 데이터 폴더를 다시 엽니다(서버를 새 판으로 다시 띄운 것과 같습니다).
    const again = await openTestStore({ home: temp.home, seed: 7 })
    try {
      const migrationsAfter = (await again.store.db.selectFrom('schema_migration').select('name').orderBy('name').execute()).map((entry) => entry.name)
      // 이번 일은 DB 꼴을 바꾸지 않습니다: 옮김이 늘지 않았고, 목록도 그대로입니다.
      expect(migrationsAfter).toEqual(migrationsBefore)
      expect(migrationsAfter).toEqual(['0001-initial', '0002-quarantine', '0004-archive-scope', '0006-classify', '0007-datasets', '0008-egress', '0009-drift-mail', '0010-embedding', '0011-llm', '0012-survey', '0013-disk', '0014-disk-drives', '0015-disk-cleanup', '0016-doc-kind'])
      expect(MIGRATIONS.map((migration) => migration.name)).toEqual(migrationsAfter)

      const service = classificationOf(again)
      const scope = again.scope
      expect((await service.projects(scope)).projects.map((entry) => [entry.name, entry.items, entry.repos])).toEqual([
        [expect.any(String), 9, 2],
        ['옛 프로젝트', 3, 1],
      ])
      // 모르는 값은 '그 밖'으로 센다
      expect((await service.projectDetail(scope, oldProject)).byLink).toEqual({ frame: 0, scattered: 0, manual: 1, batch: 1, rule: 0, other: 1 })
      const list = await service.projectItemsList(scope, oldProject, v1.ProjectListItemsQuery.parse({ link: 'other' }))
      expect(list.rows.map((entry) => [entry.itemId, entry.link])).toEqual([[s.outside[1], 'other']])

      // 찾기: 옛 프로젝트에 묶인 것이 뼈대다(읽기만)
      const found = await createScatter({ store: { db: again.store.db } }).scattered(scope, { projectId: oldProject })
      expect(found.frame).toEqual({ repos: 1, sources: 0, docs: 2 })

      // 잇기 · 빼기: 옛 줄은 덮어쓰지 않고, 새 표시가 옛 줄 옆에 함께 산다
      expect(await service.projectItems(scope, oldProject, { action: 'link', repoId: s.loanApi, via: 'frame', runId: RUN })).toMatchObject({ matched: 4, changed: 3 })
      expect((await linkRows(oldProject, again)).map((entry) => entry.link_kind).sort()).toEqual(['batch', 'frame', 'frame', 'frame', 'legacy', 'manual'])
      expect(await service.projectItems(scope, oldProject, { action: 'unlink', runId: RUN })).toMatchObject({ changed: 3 })
      expect(await service.projectItems(scope, oldProject, { action: 'unlink', itemIds: [s.outside[1] as string] })).toMatchObject({ changed: 1 })
      expect(await service.projectItems(scope, oldProject, { action: 'link', itemIds: [s.outside[1] as string] })).toMatchObject({ changed: 1 })
      expect((await service.projectDetail(scope, oldProject)).byLink).toEqual({ frame: 0, scattered: 0, manual: 2, batch: 1, rule: 0, other: 0 })

      // 지우기: 자료가 있으면 거절, 모두 빼면 지워진다
      await expect(service.deleteProject(scope, oldProject)).rejects.toMatchObject({ kind: 'conflict' })
      await service.projectItems(scope, oldProject, { action: 'unlink', itemIds: [s.inRepo[0] as string, s.outside[0] as string, s.outside[1] as string] })
      expect(await service.deleteProject(scope, oldProject)).toMatchObject({ deleted: true, clearedLinks: 3 })
      expect((await again.store.db.selectFrom('schema_migration').select('name').execute()).length).toBe(migrationsBefore.length)
      expect(await again.store.db.selectFrom('item').select('id').execute()).toHaveLength(9)
    } finally {
      await again.cleanup()
    }
  })

  it('옛 장부에서도 본보기 표의 찾기가 같은 답을 낸다', async () => {
    const old = await openTestStore({ home: temp.home })
    const world = await seedScatterWorld(old, { fillers: 25 })
    await old.cleanup()
    const again = await openTestStore({ home: temp.home, seed: 7 })
    try {
      const response = await createScatter({ store: { db: again.store.db } }).scattered(again.scope, world.ask)
      expect(response.total).toEqual({ items: 10, sure: 4, likely: 3, ask: 3 })
      expect(response.bundles).toHaveLength(8)
    } finally {
      await again.cleanup()
    }
  })
})
