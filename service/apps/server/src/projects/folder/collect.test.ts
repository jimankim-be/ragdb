/** 폴더로 받을 재료 — 씨앗으로 만든 장부에서 무엇을 넣고 무엇을 빼는지 봅니다. 자료는 모두 지어낸 도서관 대출의 것입니다 */
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId, ItemKind, RepoId } from '@ragdb/contract'
import { toDisplayRoot, toRootKey, withProject, type Scope } from '@ragdb/core'
import { LEDGER_TABLES } from '@ragdb/store'
import { openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { sql } from 'kysely'
import { collect, type Material } from './collect.ts'

let t: TestStore
let scope: Scope
let repoId: RepoId

beforeEach(async () => {
  t = await openTestStore()
  scope = withProject(t.scope, (await t.seed.project({ name: '대출 관리' })).id)
  await t.seed.source({ name: '대출 폴더', root_path: 'D:/library-example/work' })
  repoId = (await t.seed.repo({ name: 'loan-api', rel_root: 'team/loan-api', remote_url: 'https://git.library.example/circulation/loan-api.git', branch: 'main', head_commit: '5d21c0e'.padEnd(40, '0'), last_commit_at: 1_760_000_000_000 })).id
})
afterEach(async () => {
  await t.cleanup()
})

type Read = 'text' | 'empty' | 'info' | 'failed' | 'pending'
async function add(path: string, { read = 'text', title = null, ...over }: Omit<Partial<SeedItemInput>, 'path'> & { read?: Read; title?: string | null } = {}): Promise<ItemId> {
  const { item, revision } = await t.seed.item({ path, content: path, kind: 'document/markdown', projectId: scope.projectId, ...over })
  await t.seed.docLook({ item_id: item.id, title })
  if (read !== 'pending') {
    await t.seed.derivation({
      input_key: revision.sha256,
      kind: 'text',
      status: read === 'failed' ? 'failed' : 'done',
      ...(read === 'failed' ? { output_path: null } : { output_path: `text/${item.id}`, quality: read === 'info' ? null : 'good', method: read === 'info' ? 'metadata-only' : 'native', chars: read === 'text' ? 10 : 0 }),
    } as never)
  }
  return item.id
}
async function run(picked: string[] = []): Promise<Material> {
  const found = await collect({ db: t.store.db, home: t.home }, scope, new Set(picked))
  if (found === null) throw new Error('기본 프로젝트입니다')
  return found
}
const names = (docs: Material['docs']): string[] => docs.map((one) => one.doc.fileName)

/** 부모 자료 안에서 꺼낸 자료로 만듭니다 */
async function inside(parent: ItemId, child: ItemId, path: string): Promise<void> {
  await t.store.write(async (trx) => {
    const row = await trx.selectFrom('item').select('current_revision_id').where('id', '=', parent).executeTakeFirstOrThrow()
    const columns = (await sql<{ name: string; type: string; notnull: number; dflt_value: unknown }>`select name, type, "notnull", dflt_value from pragma_table_info('archive_member')`.execute(trx)).rows
    const known: Record<string, unknown> = { workspace_id: scope.workspaceId, parent_item_id: parent, parent_revision_id: row.current_revision_id, item_id: child, member_path: path }
    const values = Object.fromEntries(columns.filter((one) => one.name in known || (one.notnull === 1 && one.dflt_value === null)).map((one) => [one.name, known[one.name] ?? (/int/i.test(one.type) ? 1 : path)]))
    await trx.insertInto('archive_member').values(values as never).execute()
    await trx.updateTable('item').set({ key_kind: 'archive' }).where('id', '=', child).execute()
  })
}

describe('문서', () => {
  it('넣는 것과 빼는 것의 수가 맞고, 갈래가 정해진 것이 먼저이며, 장부를 바꾸지 않습니다', async () => {
    const fee = await add('team/loan-api/docs/연체료 안내.md', { repoId, kind: 'code/doc' })
    await t.seed.docKind({ item_id: fee, kind: 'design', project_id: scope.projectId as never })
    await add('가 메모.md')
    const other = await add('나 메모.md')
    await t.seed.docKind({ item_id: other, kind: 'other', project_id: scope.projectId as never })
    await add('team/loan-api/LICENSE', { repoId, kind: 'code/doc' })
    await add('빈 글.md', { read: 'empty' })
    await add('그림뿐.pdf', { read: 'info', kind: 'document/pdf' })
    const waiting = [await add('읽는 중.md', { read: 'pending' }), await add('못 읽음.md', { read: 'failed' })]
    await add('비밀.md', { secretSuspect: true })
    await add('격리.md', { quarantineReason: 'read-failed' as never })
    await add('뺀 것.md', { sensitivityDecision: 'exclude' })
    const gone = await add('사라짐.md')
    await t.store.write((trx) => trx.updateTable('item').set({ vanished_at: 1 }).where('id', '=', gone).execute())
    await add('다른 프로젝트.md', { projectId: null })

    const dump = async () => Object.fromEntries(await Promise.all(LEDGER_TABLES.map(async (table) => [table, (await sql`select * from ${sql.table(table)}`.execute(t.store.db)).rows] as const)))
    const before = await dump()
    const found = await run()
    expect(await dump()).toEqual(before)

    expect(names(found.docs)).toEqual(['연체료 안내.md', '가 메모.md', '나 메모.md'])
    expect(found.left).toEqual({ noText: 2, unread: 1, failed: 1, large: 0, secret: 0, over: 0, unpicked: 0, boilerplate: 1 })
    expect([...found.waiting].sort()).toEqual(waiting.sort())
    expect(found.held).toBe(3)
    expect(found.projectName).toBe('대출 관리')
    expect(found.docs[0]).toMatchObject({ label: 'team/loan-api/docs/연체료 안내.md', inArchive: false, hold: null, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), revisionId: expect.stringMatching(/^rev_/) })
  })

  it('메일 첨부(압축 속의 것까지)와 통화 · 회의는 고른 것만 들어갑니다. 문서를 아직 읽지 않았어도 가려집니다', async () => {
    const mail = await add('메일/문의.eml', { kind: 'mail/message' as ItemKind })
    const zip = await add('메일/묶음.zip', { kind: 'archive/zip' as ItemKind })
    const attached = await add('메일/문의.eml!/정리.docx', { kind: 'document/docx' })
    const deep = await add('메일/묶음.zip!/요구.docx', { kind: 'document/docx' })
    await inside(mail, zip, '묶음.zip')
    await inside(mail, attached, '정리.docx')
    await inside(zip, deep, '요구.docx')
    const named = await add('회의록.md')
    const titled = await add('정리.md', { title: '12월 통화 정리' })
    await add('회의실 예약.md')
    await t.store.write((trx) => trx.deleteFrom('doc_look').where('item_id', 'in', [attached, deep]).execute())

    const none = await run()
    expect(names(none.docs)).toEqual(['회의실 예약.md'])
    expect(Object.fromEntries(none.choose.map((one) => [one.doc.itemId, one.hold]))).toEqual({ [attached]: 'mail', [deep]: 'mail', [named]: 'talk', [titled]: 'talk' })
    expect(none.left.unpicked).toBe(4)
    const some = await run([deep, 'itm_ghost'])
    expect(names(some.docs)).toEqual(['요구.docx', '회의실 예약.md'])
    expect(some.docs[0]).toMatchObject({ hold: 'mail', inArchive: true })
    expect([some.choose.length, some.left.unpicked]).toEqual([4, 3])
  })

  it('수집 경로의 이름이 회의록이면 그 안의 문서도 가려내고, 고른 것이 잠깐 읽히지 않으면 기다리는 것으로 둡니다', async () => {
    const source = await t.seed.source({ name: '회의록', root_path: 'D:/library-example/회의록' })
    const id = await add('2026-01.md', { sourceId: source.id })
    const reading = await add('2026-02.md', { sourceId: source.id, read: 'pending' })
    expect((await run()).choose.map((one) => one.doc.itemId)).toEqual([id])
    expect((await run()).waiting.size).toBe(0)
    expect([...(await run([reading])).waiting]).toEqual([reading])
  })

  it('이름이 회의록인 저장소와, 윗 폴더의 이름이 면담인 수집 경로의 문서도 가려냅니다', async () => {
    const meetings = await t.seed.source({ name: '모음', root_path: 'D:/library-example/모음' })
    const repo = (await t.seed.repo({ name: '회의록', rel_root: '', source_id: meetings.id } as never)).id
    const inRepo = await add('2026-03.md', { sourceId: meetings.id, repoId: repo, title: '3월 첫째 주' })
    const months = await t.seed.source({ name: '3월', root_path: 'D:/library-example/면담/2026/3월' })
    const below = await add('김사서.md', { sourceId: months.id, title: '정리' })
    const found = await run()
    expect(found.choose.map((one) => one.doc.itemId).sort()).toEqual([inRepo, below].sort())
    expect([found.docs.length, found.left.unpicked]).toEqual([0, 2])
  })

  it('기본 프로젝트면 null 입니다', async () => {
    expect(await collect({ db: t.store.db, home: t.home }, t.scope, new Set())).toBeNull()
  })
})

describe('저장소와 가릴 자리', () => {
  it('내줄 자료가 있는 저장소만, 절대 경로는 root 에만 있습니다', async () => {
    await add('team/loan-api/src/fee.ts', { repoId, kind: 'code/code' })
    const hidden = (await t.seed.repo({ name: 'hidden', rel_root: 'hidden' })).id
    await add('hidden/a.ts', { repoId: hidden, kind: 'code/code', secretSuspect: true })
    const { repos, sourceRoots } = await run()
    expect(repos).toEqual([
      { id: repoId, label: 'loan-api', name: 'loan-api', root: expect.any(String), remote: 'https://git.library.example/circulation/loan-api.git', branch: 'main', head: '5d21c0e'.padEnd(40, '0'), committedAt: 1_760_000_000_000, language: 'TypeScript', older: false },
    ])
    expect(toDisplayRoot(repos[0]?.root as string)).toBe(toDisplayRoot('D:/library-example/work/team/loan-api'))
    expect([...sourceRoots.values()]).toEqual(['D:/library-example/work'])
  })

  it('가릴 자리는 수집 경로와 윗 폴더, 데이터 폴더, 사용자 폴더이고 긴 것부터입니다. 드라이브의 맨 위와 사용자 폴더의 윗자리는 없습니다', async () => {
    await t.seed.source({ name: '맨 위', root_path: 'D:/loan-example' })
    await t.seed.source({ name: '사용자', root_path: toDisplayRoot(homedir()) })
    const { roots } = await run()
    const keys = roots.map(toRootKey)
    for (const path of ['D:/library-example/work', 'D:/library-example', 'D:/loan-example', homedir(), t.home.root]) expect(keys).toContain(toRootKey(path))
    expect(keys).not.toContain(toRootKey('D:/'))
    expect(keys).not.toContain(toRootKey(dirname(homedir())))
    expect(roots.map((root) => root.length)).toEqual(roots.map((root) => root.length).sort((a, b) => b - a))
  })
})
