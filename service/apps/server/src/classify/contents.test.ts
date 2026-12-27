/**
 * 프로젝트에 더하고 뺄 것 — 새 파일 세기, 마저 잇기, 통째로 빼기, 되돌리기, 저장소를 가리는 이름, API 주소의 수.
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId, ItemKind, ProductProjectId, RepoId, SourceId } from '@ragdb/contract'
import { v1 } from '@ragdb/contract'
import { failed, withProject, type Extractor, type SearchIndex } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createDrift } from '../drift/drift.ts'
import { extractCodeNames } from '../drift/names.ts'
import { projectOverview, projectRepos } from '../projects/space.ts'
import { projectContents, repoLabels } from './contents.ts'
import { createClassification, type Classification } from './service.ts'

let t: TestStore
let classify: Classification
const extractor = { readText: async () => failed('not_found', '이 시험은 글을 읽지 않습니다') } as unknown as Extractor

beforeEach(async () => {
  t = await openTestStore()
  classify = createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids })
})

afterEach(async () => {
  await t.cleanup()
})

interface World {
  project: ProductProjectId
  code: SourceId
  inbox: SourceId
  server: RepoId
  other: RepoId
  put(path: string, over?: Parameters<TestStore['seed']['item']>[0] extends infer T ? Partial<T> : never): Promise<ItemId>
}

/** loan-server(3개) · loan-batch(2개)와 「받은 파일」(2개). 프로젝트는 비어 있습니다 */
async function world(): Promise<World> {
  const code = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
  const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
  const server = (await t.seed.repo({ source_id: code, rel_root: 'loan-server', name: 'loan-server' })).id
  const other = (await t.seed.repo({ source_id: code, rel_root: 'loan-batch', name: 'loan-batch' })).id
  const put: World['put'] = async (path, over = {}) => {
    const repoId = path.startsWith('loan-server/') ? server : path.startsWith('loan-batch/') ? other : null
    return (await t.seed.item({ path, sourceId: repoId === null ? inbox : code, repoId, ...over })).item.id
  }
  for (const path of ['loan-server/a.ts', 'loan-server/b.ts', 'loan-server/README.md', 'loan-batch/a.ts', 'loan-batch/b.ts', '연장 규칙.md', '견적.md']) await put(path)
  const project = (await classify.createProject(t.scope, { name: '대출 관리' })).id as ProductProjectId
  t.clock.tick(1000)
  return { project, code, inbox, server, other, put }
}

const contents = async (w: World): Promise<v1.ProjectContentsResponse> => v1.ProjectContentsResponse.parse(await projectContents(t.store.db, t.scope, w.project))
const rowOf = async (w: World, id: string) => {
  const all = await contents(w)
  const row = [...all.repos, ...all.folders].find((one) => one.id === id)
  if (row === undefined) return undefined
  const { state, total, linked, vanished, removed, unlinked, fresh } = row
  return { state, total, linked, vanished, removed, unlinked, fresh }
}
const RUN = 'run000000001'

describe('더하고 뺄 것', () => {
  it('빈 프로젝트에는 받아 둔 저장소와 폴더가 모두 이을 것으로 나온다', async () => {
    const w = await world()
    const all = await contents(w)
    expect(all.repos.map((row) => [row.label, row.location, row.state, row.total, row.fresh])).toEqual([
      ['loan-batch', 'X:/example/repos/loan-batch', 'none', 2, 0],
      ['loan-server', 'X:/example/repos/loan-server', 'none', 3, 0],
    ])
    await t.store.write((trx) => trx.updateTable('git_repo').set({ remote_url: 'https://loan:EXAMPLE@git.library.example/loan-server.git' }).where('id', '=', w.server).execute())
    expect((await contents(w)).repos.map((row) => row.remoteUrl)).toEqual([null, 'https://git.library.example/loan-server.git'])
    expect(all.folders.map((row) => [row.id, row.label, row.state, row.total])).toEqual([[w.inbox, '받은 파일', 'none', 2]])
    expect(all.fresh).toEqual({ files: 0, repos: 0, folders: 0 })
  })

  it('통째로 이은 뒤 새로 받은 파일을 세고, 요청 한 번으로 마저 잇고, 실행 표시로 되돌리면 다시 새 파일이다', async () => {
    const w = await world()
    await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server })
    await classify.projectItems(t.scope, w.project, { action: 'link', sourceId: w.inbox })
    t.clock.tick(1000)
    const fresh = [await w.put('loan-server/c.ts'), await w.put('loan-server/docs/반납.md')]
    // 비밀 의심 · 격리 자료도 통째로 이을 때처럼 이어집니다(글은 여전히 내주지 않습니다).
    const held = await w.put('loan-server/.env.sample', { secretSuspect: true })
    const memo = await w.put('메모.md')
    // 이어지지 않은 저장소의 새 파일은 알릴 것이 아닙니다.
    await w.put('loan-batch/c.ts')
    expect(await rowOf(w, w.server)).toEqual({ state: 'part', total: 6, linked: 3, vanished: 0, removed: 0, unlinked: 3, fresh: 3 })
    expect((await contents(w)).fresh).toEqual({ files: 4, repos: 1, folders: 1 })

    const drift = createDrift({ store: t.store, extractor, search: {} as SearchIndex, clock: t.clock })
    const scope = withProject(t.scope, w.project)
    expect((await projectOverview({ store: t.store, extractor, drift }, scope, w.project)).fresh).toEqual({ files: 4, repos: 1, folders: 1 })
    expect((await projectRepos({ store: t.store, extractor, drift }, scope, w.project)).repos.map((row) => [row.name, row.files, row.fresh])).toEqual([['loan-server', 3, 3]])

    expect(await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server, only: 'fresh', via: 'frame', runId: RUN })).toMatchObject({ matched: 3, changed: 3 })
    expect(await rowOf(w, w.server)).toMatchObject({ state: 'all', linked: 6, fresh: 0 })
    expect((await classify.projectItemsList(scope, w.project, v1.ProjectListItemsQuery.parse({ link: 'frame' }))).rows.map((row) => row.itemId).sort()).toEqual([...fresh, held].sort())
    expect(await classify.projectItems(t.scope, w.project, { action: 'unlink', runId: RUN })).toMatchObject({ changed: 3 })
    expect(await rowOf(w, w.server)).toMatchObject({ removed: 0, fresh: 3 })

    // 고르개 없이: 프로젝트의 새 파일 모두
    expect(await classify.projectItems(t.scope, w.project, { action: 'link', only: 'fresh' })).toMatchObject({ matched: 4, changed: 4 })
    expect((await contents(w)).fresh.files).toBe(0)
    expect((await classify.projectItemsList(t.scope, w.project, v1.ProjectListItemsQuery.parse({ where: 'outside' }))).rows.map((row) => row.itemId)).toContain(memo)
  })

  it('사용자가 뺀 파일은 새 파일로 세지 않고, 마저 잇기가 되살리지 않는다. 되살린 것을 되돌려도 뺀 것으로 남는다', async () => {
    const w = await world()
    await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server })
    t.clock.tick(1000)
    const late = await w.put('loan-server/late.ts')
    await classify.projectItems(t.scope, w.project, { action: 'link', only: 'fresh' })
    await classify.projectItems(t.scope, w.project, { action: 'unlink', itemIds: [late] })
    expect(await rowOf(w, w.server)).toEqual({ state: 'part', total: 4, linked: 3, vanished: 0, removed: 1, unlinked: 0, fresh: 0 })
    for (const only of ['fresh', 'unlinked'] as const) expect(await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server, only })).toMatchObject({ matched: 0, changed: 0 })

    expect(await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server, only: 'removed', via: 'frame', runId: RUN })).toMatchObject({ matched: 1, changed: 1 })
    expect(await rowOf(w, w.server)).toMatchObject({ state: 'all', linked: 4 })
    expect(await classify.projectItems(t.scope, w.project, { action: 'unlink', runId: RUN })).toMatchObject({ matched: 1, changed: 1 })
    expect(await rowOf(w, w.server)).toMatchObject({ removed: 1, unlinked: 0, fresh: 0 })
  })

  it('골라서 이은 저장소 · 폴더와 흩어진 데서 찾아 이은 폴더에서는 새 파일을 알리지 않는다', async () => {
    const w = await world()
    const [one] = (await t.store.db.selectFrom('item').select('id').where('display_path', '=', 'loan-server/a.ts').execute()).map((row) => row.id)
    const [memo] = (await t.store.db.selectFrom('item').select('id').where('display_path', '=', '견적.md').execute()).map((row) => row.id)
    await classify.projectItems(t.scope, w.project, { action: 'link', itemIds: [one as string] })
    await classify.projectItems(t.scope, w.project, { action: 'link', itemIds: [memo as string], via: 'scattered', runId: RUN })
    t.clock.tick(1000)
    await w.put('loan-server/c.ts')
    await w.put('새 메모.md')
    expect(await rowOf(w, w.server)).toEqual({ state: 'part', total: 4, linked: 1, vanished: 0, removed: 0, unlinked: 3, fresh: 0 })
    expect(await rowOf(w, w.inbox)).toMatchObject({ linked: 1, unlinked: 2, fresh: 0 })
    expect(await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server, only: 'unlinked' })).toMatchObject({ changed: 3 })
  })

  it('이을 프로젝트를 보는 채로(X-Project) 보내도 기본 프로젝트에서 골라 잇는다', async () => {
    const w = await world()
    expect(await classify.projectItems(withProject(t.scope, w.project), w.project, { action: 'link', repoId: w.server })).toMatchObject({ matched: 3, changed: 3 })
    expect(await classify.projectItems(withProject(t.scope, w.project), w.project, { action: 'link', sourceId: w.inbox })).toMatchObject({ changed: 2 })
  })

  it('폴더째 빼기와 모두 빼기는 요청 한 번이고, 모두 빼면 지울 수 있다. 기본 프로젝트에서는 막는다', async () => {
    const w = await world()
    for (const repoId of [w.server, w.other]) await classify.projectItems(t.scope, w.project, { action: 'link', repoId })
    await classify.projectItems(t.scope, w.project, { action: 'link', sourceId: w.inbox })
    expect(await classify.projectItems(t.scope, w.project, { action: 'unlink', sourceId: w.inbox })).toMatchObject({ matched: 2, changed: 2 })
    expect(await rowOf(w, w.inbox)).toMatchObject({ state: 'none', removed: 2, fresh: 0 })
    expect(await classify.projectItems(t.scope, w.project, { action: 'unlink', all: true })).toMatchObject({ matched: 5, changed: 5 })
    expect(await classify.deleteProject(t.scope, w.project)).toMatchObject({ deleted: true })
    await expect(classify.projectItems(t.scope, t.scope.projectId as string, { action: 'unlink', all: true })).rejects.toMatchObject({ kind: 'conflict' })
  })

  it('빼기를 되돌리면(removedAt) 그 빼기로 빠진 것만 이은 길 그대로 돌아오고, 전에 따로 뺀 것과 새 파일은 그대로 남는다', async () => {
    const w = await world()
    for (const [id, pick, file] of [[w.inbox, { sourceId: w.inbox }, '견적.md'], [w.server, { repoId: w.server }, 'loan-server/a.ts']] as const) {
      const [one] = await t.store.db.selectFrom('item').select('id').where('display_path', '=', file).execute()
      await classify.projectItems(t.scope, w.project, { action: 'link', ...pick })
      t.clock.tick(1000)
      await w.put(id === w.inbox ? '늦은 메모.md' : 'loan-server/late.ts')
      expect(await classify.projectItems(t.scope, w.project, { action: 'unlink', itemIds: [one?.id as string] })).toMatchObject({ changed: 1, removedAt: expect.any(String) })
      t.clock.tick(1000)
      const before = await rowOf(w, id)
      const links = () => t.store.db.selectFrom('project_item').selectAll().where('project_id', '=', w.project).orderBy('item_id').execute()
      const rows = await links()
      const taken = await classify.projectItems(t.scope, w.project, { action: 'unlink', ...pick })
      expect(await rowOf(w, id)).toMatchObject({ linked: 0 })
      const back = await classify.projectItems(t.scope, w.project, v1.ProjectItemsBody.parse({ action: 'link', removedAt: taken.removedAt }))
      expect(back.changed).toBe(taken.changed)
      expect(await rowOf(w, id)).toEqual(before)
      expect(before).toMatchObject({ removed: 1, fresh: 1 })
      expect(await links()).toEqual(rows)
      // 두 번 눌러도 더 되살리지 않습니다.
      expect(await classify.projectItems(t.scope, w.project, { action: 'link', removedAt: taken.removedAt as string })).toMatchObject({ changed: 0, removedAt: null })
    }
  })

  it('규칙으로 뺀 것은 세지 않고, 사라진 파일은 따로 센다', async () => {
    const w = await world()
    await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server })
    const ids = (await t.store.db.selectFrom('item').select('id').where('repo_id', '=', w.server).orderBy('display_path').execute()).map((row) => row.id)
    await t.store.write(async (trx) => {
      await trx.updateTable('project_item').set({ status: 'excluded', excluded_rule_id: 'rul_example' as never }).where('project_id', '=', w.project).where('item_id', '=', ids[0] as ItemId).execute()
      await trx.updateTable('item').set({ vanished_at: 5 }).where('id', '=', ids[1] as ItemId).execute()
    })
    expect(await rowOf(w, w.server)).toEqual({ state: 'all', total: 1, linked: 1, vanished: 1, removed: 0, unlinked: 0, fresh: 0 })
  })

  it('요청의 검사: only 는 통째로 잇기에만, all 은 빼기에만', () => {
    const accepts = (body: unknown): boolean => v1.ProjectItemsBody.safeParse(body).success
    expect(accepts({ action: 'link', only: 'fresh' })).toBe(true)
    expect(accepts({ action: 'link', repoId: 'repo_a', only: 'unlinked', via: 'frame', runId: RUN })).toBe(true)
    expect(accepts({ action: 'unlink', all: true })).toBe(true)
    expect(accepts({ action: 'link', only: 'unlinked' })).toBe(false)
    expect(accepts({ action: 'link', itemIds: ['itm_a'], only: 'fresh' })).toBe(false)
    expect(accepts({ action: 'unlink', repoId: 'repo_a', only: 'fresh' })).toBe(false)
    expect(accepts({ action: 'link', all: true })).toBe(false)
    expect(accepts({ action: 'unlink', all: true, repoId: 'repo_a' })).toBe(false)
    expect(accepts({ action: 'unlink', all: true, runId: RUN })).toBe(false)
    const removedAt = '2026-01-02T03:04:05.678Z'
    expect(accepts({ action: 'link', removedAt })).toBe(true)
    for (const bad of [{ action: 'unlink', removedAt }, { action: 'link', removedAt: '어제' }, { action: 'link', removedAt, repoId: 'repo_a' }, { action: 'link', removedAt, only: 'removed' }, { action: 'link', removedAt, runId: RUN }]) expect(accepts(bad)).toBe(false)
  })
})

describe('저장소를 가리는 이름', () => {
  it('이름이 하나면 그대로, 같으면 수집 경로 안의 길, 그래도 같으면 수집 경로 이름, 마지막에는 차례를 붙인다', () => {
    const labels = repoLabels([
      { id: 'repo_1', name: 'loan-server', sourceName: '저장소 모음', relRoot: 'loan-server' },
      { id: 'repo_2', name: 'loan-common', sourceName: '저장소 모음', relRoot: 'teamA/loan-common' },
      { id: 'repo_3', name: 'loan-common', sourceName: '저장소 모음', relRoot: 'teamB\\loan-common' },
      { id: 'repo_4', name: 'hold', sourceName: '왼쪽', relRoot: 'hold' },
      { id: 'repo_5', name: 'hold', sourceName: '오른쪽', relRoot: 'hold' },
      { id: 'repo_6', name: 'desk', sourceName: 'desk', relRoot: '' },
      { id: 'repo_7', name: 'desk', sourceName: 'desk', relRoot: '' },
    ])
    expect([...labels].sort().map(([, label]) => label)).toEqual(['loan-server', 'teamA/loan-common', 'teamB/loan-common', '왼쪽/hold', '오른쪽/hold', 'desk/desk (1)', 'desk/desk (2)'])
  })
})

describe('저장소의 API 수', () => {
  it('Spring: 메서드 여섯 · 서로 다른 주소 넷이면 넷이고, 메서드 없는 컨트롤러를 더해도 넷이다. 시험 코드의 주소는 세지 않는다', async () => {
    const w = await world()
    const controller = (name: string, prefix: string, body: string): string => `@RestController\n@RequestMapping("${prefix}")\npublic class ${name} {\n${body}\n}\n`
    const files: Array<[string, ItemKind, string]> = [
      ['src/LoanController.java', 'code/code', controller('LoanController', '/loans', '  @GetMapping\n  public void a() {}\n  @PostMapping\n  public void b() {}\n  @GetMapping("/{id}")\n  public void c() {}\n  @DeleteMapping("/{id}")\n  public void d() {}')],
      ['src/BookController.java', 'code/code', controller('BookController', '/books', '  @GetMapping("/{id}")\n  public void a() {}')],
      ['src/MemberController.java', 'code/code', controller('MemberController', '/members', '  @GetMapping("/{id}")\n  public void a() {}')],
      ['src/EmptyController.java', 'code/code', controller('EmptyController', '/empty', '')],
      ['src/HoldClient.java', 'code/code', 'class HoldClient { String at = "/api/holds"; }'],
      ['test/LoanTest.java', 'code/test', 'class LoanTest { void a() { mvc.perform(get("/api/loans/1")); } }'],
    ]
    const names: Array<{ item_id: ItemId; name: string; name_key: string }> = []
    for (const [name, kind, text] of files) {
      const id = await w.put(`loan-server/${name}`, { kind, content: text })
      for (const one of extractCodeNames(name, text)) if (one.kind === 'api') names.push({ item_id: id, name: one.name, name_key: one.key })
    }
    await t.store.write((trx) => trx.insertInto('code_name').values(names.map((one) => ({ ...one, workspace_id: t.scope.workspaceId, revision_id: 'rev_x' as never, kind: 'api' as const, line: 1, seen_at: 1, gone_at: null }))).execute())
    await classify.projectItems(t.scope, w.project, { action: 'link', repoId: w.server })
    const drift = createDrift({ store: t.store, extractor, search: {} as SearchIndex, clock: t.clock })
    const view = await projectRepos({ store: t.store, extractor, drift }, withProject(t.scope, w.project), w.project)
    expect(view.repos.map((row) => [row.name, row.apis])).toEqual([['loan-server', 4]])
  })
})
