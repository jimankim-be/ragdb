/**
 * 프로젝트의 문서와 갈래 읽기 — 씨앗으로 만든 장부 하나에서 수의 등식, 정한 것과 단서, 되돌린 것, 읽는 중, 빈 갈래를 봅니다.
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다. 파일은 만들지 않고 장부의 줄만 넣습니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { v1, type ItemId, type ItemKind, type RepoId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { bodyVisibleItems, LEDGER_TABLES, visibleItems, type DocLookTable } from '@ragdb/store'
import { openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { sql } from 'kysely'
import { docGroupsOf, isProjectDoc, parseSpaceKinds, readDocsSpace, readProjectDocs, tallyDocs, type ProjectDoc, type ProjectDocs } from './read.ts'

let t: TestStore
let scope: Scope
let repoId: RepoId

beforeEach(async () => {
  t = await openTestStore()
  scope = withProject(t.scope, (await t.seed.project({ name: '대출 관리' })).id)
  await t.seed.source({ name: '대출 폴더' })
  repoId = (await t.seed.repo({ name: 'loan-api', rel_root: 'loan-api' })).id
})

afterEach(async () => {
  await t.cleanup()
})

type Add = Omit<Partial<SeedItemInput>, 'path'> & { look?: Partial<DocLookTable> | null }
/** 저장소 안의 자료 하나. look 이 null 이면 아직 읽지 않은 것 */
async function add(path: string, over: Add = {}): Promise<ItemId> {
  const { look = {}, ...input } = over
  const { item } = await t.seed.item({ path: `loan-api/${path}`, content: path, kind: 'code/doc', repoId, projectId: scope.projectId, ...input })
  if (look !== null) await t.seed.docLook({ item_id: item.id, ...look })
  return item.id
}
async function read(body = false): Promise<ProjectDocs> {
  const db = t.store.db
  const found = await readProjectDocs(db, scope, body ? bodyVisibleItems(db, scope).where('i.vanished_at', 'is', null) : visibleItems(db, scope))
  if (found === null) throw new Error('기본 프로젝트입니다')
  return found
}
const one = async (id: ItemId): Promise<ProjectDoc> => {
  const doc = (await read()).docs.find((row) => row.itemId === id)
  if (doc === undefined) throw new Error(`문서가 아닙니다: ${id}`)
  return doc
}
const vanish = (id: ItemId) => t.store.write((trx) => trx.updateTable('item').set({ vanished_at: t.clock.now() }).where('id', '=', id).execute())
const mail = async (n: number, from: string, to: string, sourceId?: SeedItemInput['sourceId']): Promise<void> => {
  const { item, revision } = await t.seed.item({ path: `메일/${n}.eml`, kind: 'mail/message' as ItemKind, projectId: scope.projectId, ...(sourceId === undefined ? {} : { sourceId }) })
  await t.store.write((trx) =>
    trx
      .insertInto('mail_message')
      .values({ workspace_id: scope.workspaceId, item_id: item.id, revision_id: revision.id, message_id: null, in_reply_to: null, subject: '대출', from_text: from, to_text: to, cc_text: '', sent_at: null, attachment_count: 0, created_at: 1, updated_at: 1 })
      .execute(),
  )
}

describe('문서인가', () => {
  it.each<[string, string, v1.DocSpec | null, boolean]>([
    ['code/test', 'docs/loan-api-spec.md', null, true],
    ['code/test', 'docs/spec/대출.md', null, true],
    ['code/test', 'docs/api-spec.yaml', 'openapi', true],
    ['code/test', 'docs/api-spec.yaml', null, false],
    ['code/test', 'spec/openapi.yaml', 'openapi', true],
    ['code/test', 'tests/fixtures/loan.md', null, false],
    ['code/test', 'spec/대출.txt', null, false],
    ['code/test', 'spec/대출.csv', null, false],
    ['code/doc', 'requirements.txt', null, true],
    ['code/doc', 'tests-guide/README.md', null, true],
    ['code/config', 'openapi.yaml', 'openapi', true],
    ['code/config', 'vendor/openapi.yaml', 'openapi', false],
    ['code/config', 'tsconfig.json', null, false],
    ['code/code', 'loan.proto', 'proto', true],
    ['code/code', 'loan.proto', null, false],
    ['document/xlsx', '대출 목록.xlsx', null, true],
    ['document/image', '대출.png', null, false],
    ['mail/message', '대출.eml', null, false],
  ])('%s %s (%s) → %s', (kind, path, spec, doc) => {
    expect(isProjectDoc(kind, path.split('.').pop() as string, path, spec)).toBe(doc)
  })
})

describe('형식', () => {
  it('기본 프로젝트와 프로젝트가 없는 범위에는 갈래가 없습니다', async () => {
    expect(await readDocsSpace(t.store.db, t.scope)).toBeNull()
    expect(await readDocsSpace(t.store.db, withProject(t.scope, null))).toBeNull()
    expect(await readProjectDocs(t.store.db, t.scope, visibleItems(t.store.db, t.scope))).toBeNull()
  })

  it('줄이 없으면 저장소가 있을 때 개발이고, 사람이 이미 정했으면 기본에 머물며 개발을 권합니다', async () => {
    const space = () => readDocsSpace(t.store.db, scope)
    expect(await space()).toMatchObject({ type: 'basic', typeBy: 'rule', suggestDev: false, askAll: false })
    const id = await add('대출.md')
    expect(await space()).toMatchObject({ type: 'dev', suggestDev: false })
    await t.seed.docKind({ item_id: id, kind: 'decided', project_id: scope.projectId as never })
    expect(await space()).toMatchObject({ type: 'basic', suggestDev: true })
    await t.seed.projectSpace({ project_id: scope.projectId as never, type: 'basic', type_by: 'member', ask_all: 1, kinds_json: '{"flow":{"name":"업무 흐름"},"terms":{"notNeeded":true},"모름":1}' })
    const chosen = await space()
    expect(chosen).toMatchObject({ type: 'basic', typeBy: 'member', suggestDev: false, askAll: true })
    expect(v1.DocsSpace.parse(chosen).kinds.map((kind) => [kind.label, kind.original, kind.notNeeded])).toEqual([['정한 것', '정한 것', false], ['업무 흐름', '절차', false], ['용어', '용어', true], ['받은 자료', '받은 자료', false]])
    expect(parseSpaceKinds('깨진 글')).toEqual({})
  })
})

describe('갈래와 단서', () => {
  it('섞인 장부에서 수의 등식이 맞고, 장부를 바꾸지 않습니다', async () => {
    await t.seed.projectSpace({ project_id: scope.projectId as never })
    const flows = [await add('docs/대출-흐름.md'), await add('docs/연체-절차.md', { look: { title: '연체 절차', sections: 3 } })]
    await add('openapi.yaml', { kind: 'code/config', look: { spec: 'openapi' } })
    await add('tsconfig.json', { kind: 'code/config' })
    await add('LICENSE')
    await add('requirements.txt')
    for (const name of ['가', '나', '다']) await add(`notes/${name}.md`)
    await add('other/라.md')
    const refused = await add('docs/용어.md')
    await t.seed.docKind({ item_id: refused, kind: 'terms', state: 'no', project_id: scope.projectId as never })
    const received = await add('docs/규격.pdf')
    await t.seed.docKind({ item_id: received, kind: 'received', project_id: scope.projectId as never })
    const none = await add('docs/메모.md')
    await t.seed.docKind({ item_id: none, kind: 'other', project_id: scope.projectId as never })
    await vanish(flows[0] as ItemId)
    await add('docs/비밀-흐름.md', { secretSuspect: true, look: { title: '비밀 제목', shape: 'flow-chart' } })
    const elsewhere = await t.seed.item({ path: '다른 프로젝트.md' })
    await t.seed.docKind({ item_id: elsewhere.item.id, kind: 'flow' })

    const dump = async () => Object.fromEntries(await Promise.all(LEDGER_TABLES.map(async (table) => [table, (await sql`select * from ${sql.table(table)}`.execute(t.store.db)).rows] as const)))
    const before = await dump()
    const found = await read()
    const tally = tallyDocs(found)
    expect(await dump()).toEqual(before)

    expect(tally.total).toBe(13)
    expect(tally.total).toBe(tally.kinds.reduce((sum, kind) => sum + kind.count, 0) + tally.other + tally.none)
    expect(tally.kinds.filter((kind) => kind.count > 0)).toEqual([{ key: 'received', label: '받은 자료', count: 1 }])
    expect(tally.other).toBe(2)
    // openapi.yaml 은 확실하지만 아직 나누지 않았으므로 묶음이 아니라 reading 에 셉니다.
    expect(tally.reading).toBe(1)
    expect(tally.none).toBe(tally.groups.reduce((sum, group) => sum + group.docs.length, 0) + tally.rest.length + tally.reading)
    expect(docGroupsOf(tally).map((group) => v1.DocGroup.parse(group))).toMatchObject([
      { key: 'clue:likely:name:flow', source: 'clue', kind: 'flow', confidence: 'likely', count: 3, words: ['흐름', '절차'], samples: ['대출-흐름.md', '비밀-흐름.md', '연체-절차.md'] },
      { source: 'folder', kind: null, clue: null, confidence: 'ask', count: 3, place: { repo: 'loan-api', source: null, folder: 'notes' } },
    ])
    for (const group of docGroupsOf(tally)) expect(v1.DocsListQuery.safeParse({ group: group.key }).success).toBe(true)
    // 단서를 보지 않는 파일은 묻지 않습니다.
    expect(tally.rest.map((doc) => doc.fileName).sort()).toEqual(['requirements.txt', '가.md', '나.md', '다.md', '라.md', '용어.md'])
    expect(tally.askable.map((doc) => doc.fileName).sort()).toEqual(['가.md', '나.md', '다.md', '라.md', '용어.md'])

    expect((await one(flows[1] as ItemId))).toMatchObject({ title: '연체 절차', sections: 3, place: { repo: 'loan-api', source: null, folder: 'docs' }, vanished: false })
    // 글을 내보이지 않는 문서는 제목이 나가지 않고 이름의 단서만 봅니다. 안내문 쪽에는 아예 없습니다.
    expect(found.docs.find((doc) => doc.fileName === '비밀-흐름.md')).toMatchObject({ bodyVisible: false, unread: false, title: null, suggestion: { clue: 'name' } })
    const given = await read(true)
    expect(given.docs.map((doc) => doc.fileName)).not.toContain('비밀-흐름.md')
    expect(given.docs).toHaveLength(11)
    for (const doc of given.docs) expect(doc).toEqual(found.docs.find((row) => row.itemId === doc.itemId))
  })

  it('확실한 것은 알아서 나눌 차례를 기다리고, 묻기를 켜면 확실 묶음이, 사람이 손댄 뒤에는 아마 묶음이 됩니다', async () => {
    const id = await add('docs/adr/0001-대출.md')
    expect(await one(id)).toMatchObject({ kind: null, ready: true, suggestion: { kind: 'design', clue: 'folder-design', sure: true } })
    await t.seed.projectSpace({ project_id: scope.projectId as never, ask_all: 1 })
    expect(await one(id)).toMatchObject({ ready: false, suggestion: { sure: true } })
    expect(tallyDocs(await read())).toMatchObject({ reading: 0, groups: [{ key: 'clue:sure:folder-design:design', confidence: 'sure' }] })
    await t.seed.docKind({ item_id: id, kind: 'terms', state: 'no', project_id: scope.projectId as never })
    expect(await one(id)).toMatchObject({ ready: false, suggestion: { kind: 'design', sure: false } })
  })

  it("'아님'이라 한 갈래는 건너뛰고 다음 단서를 권합니다", async () => {
    await t.seed.projectSpace({ project_id: scope.projectId as never })
    const id = await add('docs/대출-흐름.md', { look: { title: '대출 설계' } })
    await t.seed.docKind({ item_id: id, kind: 'flow', state: 'no', project_id: scope.projectId as never })
    expect((await one(id)).suggestion).toEqual({ kind: 'design', clue: 'title', words: ['설계'], sure: false })
    await t.seed.docKind({ item_id: id, kind: 'design', state: 'no', project_id: scope.projectId as never })
    expect((await one(id)).suggestion).toBeNull()
  })

  it('다른 형식의 갈래로 정한 것은 보이지 않지만, 알아서 다시 나누지 않습니다', async () => {
    const id = await add('docs/adr/0001.md')
    await t.seed.docKind({ item_id: id, kind: 'decided', project_id: scope.projectId as never })
    await t.seed.projectSpace({ project_id: scope.projectId as never, type: 'dev' })
    expect(await one(id)).toMatchObject({ kind: null, by: null, ready: false, suggestion: { kind: 'design', sure: false } })
  })

  it('알아서 나눈 것은 그대로 · 되돌림 · 사람이 정함으로 갈립니다', async () => {
    const project = { project_id: scope.projectId as never }
    const [kept, undone, moved, hidden] = [await add('a.md'), await add('b.md'), await add('c.md'), await add('d.md')]
    await t.seed.projectSpace({ ...project })
    await t.seed.docKind({ ...project, item_id: kept, kind: 'design', decided_by: 'rule', clue: 'folder-design', auto_at: 1000 })
    await t.seed.docKind({ ...project, item_id: undone, kind: 'design', state: 'no', clue: 'folder-design', auto_at: 2000 })
    await t.seed.docKind({ ...project, item_id: moved, kind: 'design', state: 'no', clue: 'folder-design', auto_at: 3000 })
    await t.seed.docKind({ ...project, item_id: moved, kind: 'flow' })
    await t.seed.docKind({ ...project, item_id: hidden, kind: 'design', state: 'no', clue: 'folder-design', auto_at: 4000 })
    await t.seed.docKind({ ...project, item_id: hidden, kind: 'decided' })
    expect((await one(kept)).auto).toEqual({ kind: 'design', clue: 'folder-design', at: 1000, state: 'kept', now: null })
    expect((await one(undone)).auto).toMatchObject({ state: 'undone', now: null })
    expect((await one(moved)).auto).toMatchObject({ state: 'member', now: 'flow' })
    expect((await one(hidden)).auto).toMatchObject({ state: 'member', now: null })
    expect(tallyDocs(await read()).auto).toEqual({ count: 1, undone: 1, lastAt: new Date(1000).toISOString() })
  })
})

describe('읽는 중', () => {
  it('읽지 않은 문서와 명세 후보를 세고, 읽기 전에는 묶음에도 단서 없음에도 올리지 않습니다', async () => {
    const id = await add('docs/대출-흐름.md', { look: null })
    await add('메모.md', { look: { version: 0 } })
    await add('loan.yaml', { kind: 'code/config', look: null })
    await add('fixtures/loan.yaml', { kind: 'code/test', look: null })
    await add('비밀.md', { look: null, secretSuspect: true })
    const tally = tallyDocs(await read())
    expect(tally).toMatchObject({ total: 3, none: 3, reading: 3, groups: [], empty: [] })
    expect(tally.rest.map((doc) => doc.fileName)).toEqual(['비밀.md'])
    await t.seed.docLook({ item_id: id })
    expect(tallyDocs(await read())).toMatchObject({ reading: 2, groups: [{ kind: 'flow' }] })
    await t.seed.revision(id, { content: '새 판' })
    expect(await one(id)).toMatchObject({ unread: true })
  })
})

describe('메일의 첨부', () => {
  const attach = (name: string, from: string, over: Add = {}) => add(`../메일/1.eml!/첨부/${name}`, { repoId: null, kind: 'document/docx', look: { mail_domain: from }, ...over })
  it('바깥에서 온 것만 확실이고, 이름이나 내용이 같은 우리 문서가 있으면 아마입니다', async () => {
    const outside = await attach('견적.docx', 'partner.example')
    expect((await one(outside)).suggestion).toMatchObject({ clue: 'mail-unknown', sure: false })
    // 메일이 더 오면 주인을 알게 됩니다.
    for (let n = 0; n < 10; n += 1) await mail(n, `a${n}@p${n}.example`, 'me@library.example')
    expect(await one(outside)).toMatchObject({ ready: true, suggestion: { kind: 'received', clue: 'mail-outside', sure: true } })
    const ours = await attach('메모.docx', 'library.example')
    expect((await one(ours)).suggestion).toBeNull()
    const echo = await attach('대출 안내 v2.docx', 'partner.example')
    expect((await one(echo)).ready).toBe(true)
    await add('docs/대출-안내.docx', { secretSuspect: true })
    expect((await one(echo)).suggestion).toMatchObject({ clue: 'mail-outside', sure: false })
    const same = await attach('회신.docx', 'partner.example', { content: '같은 내용' })
    await attach('보냄.docx', 'library.example', { content: '같은 내용' })
    expect((await one(same)).suggestion).toMatchObject({ clue: 'mail-outside', sure: false })
    // 안내문 쪽으로 읽어도, 문서 하나만 읽어도 답이 같습니다.
    const db = t.store.db
    const alone = await readProjectDocs(db, scope, bodyVisibleItems(db, scope).where('i.id', '=', echo))
    expect(alone?.docs).toEqual([await one(echo)])
    // 전체를 한 번에 읽는 길('all' · 'given')도 질의를 준 길과 답이 같습니다.
    await vanish(ours)
    await add('사라진.yaml', { kind: 'code/config', look: null })
    expect(await readProjectDocs(db, scope, 'all')).toEqual(await read())
    expect(await readProjectDocs(db, scope, 'given')).toEqual(await read(true))
  })
})

describe('나눈 뒤에 자료가 더 들어옴', () => {
  it('저장소 밖의 문서는 수집 경로의 이름을 냅니다', async () => {
    const id = await add('../공유/규정.docx', { repoId: null, kind: 'document/docx' })
    expect((await one(id)).place).toEqual({ repo: null, source: '대출 폴더', folder: expect.stringContaining('공유') })
  })

  it('알아서 나눈 받은 자료가 우리 문서로 보이게 되면 줄은 두고 의심을 적습니다', async () => {
    for (let n = 0; n < 10; n += 1) await mail(n, `a${n}@p${n}.example`, 'me@library.example')
    const id = await add('../메일/1.eml!/첨부/대출 안내 v2.docx', { repoId: null, kind: 'document/docx', look: { mail_domain: 'partner.example' } })
    await t.seed.docKind({ item_id: id, kind: 'received', decided_by: 'rule', clue: 'mail-outside', auto_at: 1, project_id: scope.projectId as never })
    expect(await one(id)).toMatchObject({ kind: 'received', by: 'rule', doubt: null })
    await add('docs/대출-안내.docx')
    expect(await one(id)).toMatchObject({ kind: 'received', by: 'rule', doubt: 'echoed' })
  })

  it('메일의 수가 그대로여도 메일이 바뀌면 주인을 다시 찾습니다', async () => {
    for (let n = 0; n < 10; n += 1) await mail(n, `a${n}@p${n}.example`, 'me@library.example')
    const id = await add('../메일/1.eml!/첨부/견적.docx', { repoId: null, kind: 'document/docx', look: { mail_domain: 'partner.example' } })
    await t.seed.docKind({ item_id: id, kind: 'received', decided_by: 'rule', clue: 'mail-outside', auto_at: 1, project_id: scope.projectId as never })
    expect((await one(id)).doubt).toBeNull()
    // 하나가 빠지고 다른 하나가 들어옵니다. 이제 주인을 알 만큼 되지 않습니다.
    const gone = await t.store.db.selectFrom('mail_message').select('item_id').limit(5).execute()
    await t.store.write((trx) => trx.updateTable('item').set({ deleted_at: 1 }).where('id', 'in', gone.map((row) => row.item_id)).execute())
    for (let n = 20; n < 25; n += 1) await mail(n, `a${n}@p${n}.example`, 'you@reading.example')
    expect((await one(id)).doubt).toBe('sender')
  })
})

describe('LLM 의 제안', () => {
  it('단서 없는 문서에만 묶음이 되고, 답한 것은 다시 묻지 않습니다', async () => {
    await t.seed.projectSpace({ project_id: scope.projectId as never })
    const [a, b, c, d] = [await add('가.md'), await add('나.md'), await add('다.md'), await add('대출-흐름.md')]
    const answer = (id: string, subject: string, at: number, docKinds: v1.LlmSuggestion['docKinds']) =>
      t.store.write((trx) =>
        trx
          .insertInto('llm_result')
          .values({ id, workspace_id: scope.workspaceId, kind: 'doc-kind', subject, item_id: null, revision_id: null, provider: 'anthropic', model: 'x', result_json: JSON.stringify({ action: null, name: null, categoryId: null, description: null, summary: null, sentence: null, docKinds, reason: '' }), confidence: null, input_tokens: 0, output_tokens: 0, egress_id: null, created_at: at })
          .execute(),
      )
    await answer('llm_1', `${scope.projectId}/dev/x/1`, 1, [{ itemId: a, kind: 'design' }, { itemId: b, kind: null }, { itemId: d, kind: 'api' }])
    await answer('llm_2', `${scope.projectId}/basic/x/1`, 2, [{ itemId: c, kind: 'terms' }])
    await answer('llm_3', `${t.scope.projectId}/dev/x/1`, 3, [{ itemId: c, kind: 'terms' }])
    const tally = tallyDocs(await read())
    expect(tally.groups.map((group) => [group.key, group.confidence, group.docs.map((doc) => doc.itemId)])).toEqual([['clue:likely:name:flow', 'likely', [d]], ['llm:design', 'ask', [a]]])
    expect(tally.rest.map((doc) => doc.itemId).sort()).toEqual([b, c].sort())
    expect(tally.askable.map((doc) => doc.itemId)).toEqual([c])
    await t.seed.docKind({ item_id: a, kind: 'design', state: 'no', project_id: scope.projectId as never })
    expect(await one(a)).toMatchObject({ proposal: null, asked: true })
  })
})

describe('하나는 있어야 하는 갈래', () => {
  const empty = async (needsApi = false) => tallyDocs(await read(), { needsApi }).empty.map((row) => [row.kind, row.why, row.waiting, row.unsorted])
  it('묶음이 기다림 → 사라짐 → 갈래 없음에 있을 수 있음 → 없음 차례로 까닭을 댑니다', async () => {
    const project = { project_id: scope.projectId as never }
    await t.seed.projectSpace({ ...project })
    expect(await empty()).toEqual([])
    const flow = await add('가.md')
    await t.seed.docKind({ ...project, item_id: flow, kind: 'flow' })
    expect(await empty()).toEqual([['terms', 'none', 0, 0]])
    expect(await empty(true)).toEqual([['api', 'none', 0, 0], ['terms', 'none', 0, 0]])
    await add('나.md')
    expect(await empty()).toEqual([['terms', 'unsorted', 0, 1]])
    const gone = await add('다.md')
    await t.seed.docKind({ ...project, item_id: gone, kind: 'terms' })
    expect(await empty()).toEqual([])
    await vanish(gone)
    expect(await empty()).toEqual([['terms', 'gone', 0, 1]])
    const waiting = await add('용어집.md')
    expect(await empty()).toEqual([['terms', 'waiting', 1, 2]])
    await vanish(waiting)
    expect(await empty()).toEqual([['terms', 'gone', 0, 2]])
    await add('라.md', { look: null })
    expect(await empty()).toEqual([])
  })

  it("'필요 없음'이면 내지 않습니다", async () => {
    await add('가.md')
    await t.seed.projectSpace({ project_id: scope.projectId as never, kinds_json: '{"terms":{"notNeeded":true}}' })
    expect(await empty()).toEqual([])
  })
})
