/**
 * 문서를 읽고 갈래로 나누는 걸음과 사람이 바꾸는 일 — 씨앗으로 만든 장부에서 봅니다. 자료는 모두 지어낸 것입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DocKindChangeId, ItemId, ProductProjectId, RepoId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { sql } from 'kysely'
import { DOC_LOOK_VERSION } from './clues.ts'
import { createProjectDocs, type ProjectDocsService } from './service.ts'
import { syncDocKinds, withDocKindSync, type DocKindDeps, type DocKindRound } from './step.ts'

const HEAD = 'a'.repeat(40)
let t: TestStore
let scope: Scope
let repoId: RepoId
let deps: DocKindDeps
let docs: ProjectDocsService
let texts: Map<string, string>
let dateCalls: Array<{ paths: string[]; since: string | null }>
let dates: Map<string, number> | null

beforeEach(async () => {
  t = await openTestStore()
  scope = withProject(t.scope, (await t.seed.project({ name: '대출 관리' })).id)
  await t.seed.source({ name: '대출 폴더' })
  repoId = (await t.seed.repo({ name: 'loan-api', rel_root: 'loan-api', head_commit: HEAD })).id
  texts = new Map()
  dateCalls = []
  dates = new Map()
  deps = {
    store: t.store,
    clock: t.clock,
    extractor: {
      readText: async (_scope, sha) => {
        const text = texts.get(sha)
        return text === undefined ? { status: 'failed', error: { kind: 'not_found', message: '글이 없습니다' }, retryable: false } : { status: 'ok', value: { text } as never }
      },
    },
    repoReader: {
      commitDates: async (_scope, _repo, paths, since) => {
        dateCalls.push({ paths: [...paths].sort(), since })
        return dates === null ? null : { head: HEAD, dates, whole: since === null }
      },
    },
  }
  docs = createProjectDocs({ store: t.store, clock: t.clock, ids: t.ids, drift: { digest: async () => ({ rows: [] }) as never } })
})

afterEach(async () => {
  await t.cleanup()
})

async function add(path: string, text: string | null, over: Omit<Partial<SeedItemInput>, 'path'> = {}): Promise<ItemId> {
  const { item, revision } = await t.seed.item({ path: `loan-api/${path}`, content: `${path}\n${text ?? ''}`, kind: 'code/doc', repoId, projectId: scope.projectId, ...over })
  if (text !== null) texts.set(revision.sha256, text)
  return item.id
}
const sync = (options: { budgetMs?: number; after?: string | null } = {}): Promise<DocKindRound> => syncDocKinds(deps, t.scope, { budgetMs: 60_000, ...options })
const lines = async (projectId = scope.projectId as ProductProjectId) => (await t.store.db.selectFrom('project_doc_kind').selectAll().where('project_id', '=', projectId).orderBy('item_id').orderBy('kind').execute()).map((row) => ({ id: row.item_id, kind: row.kind, state: row.state, by: row.decided_by, clue: row.clue, auto: row.auto_at !== null }))
const row = async (id: ItemId) => (await docs.list(scope, { kind: 'all', limit: 100, offset: 0 })).rows.find((one) => one.itemId === id)
const kindOf = async (id: ItemId) => [(await row(id))?.kind, (await row(id))?.by]
const change = (itemIds: string[], kind: 'api' | 'design' | 'domain' | 'other' | null) => docs.setKind(scope, { itemIds, kind, clue: 'pick' })
const undo = (id: string | null) => docs.undo(scope, id as DocKindChangeId)
const putMail = async (n: number, from: string, to = 'me@library.example'): Promise<void> => {
  const { item, revision } = await t.seed.item({ path: `메일/${n}.eml`, kind: 'mail/message' as never, projectId: scope.projectId })
  await t.store.write((trx) => trx.insertInto('mail_message').values({ workspace_id: scope.workspaceId, item_id: item.id, revision_id: revision.id, message_id: null, in_reply_to: null, subject: '대출', from_text: from, to_text: to, cc_text: '', sent_at: null, attachment_count: 0, created_at: 1, updated_at: 1 }).execute())
}
/** 확실한 명세 */
const SPEC = 'openapi: 3.0.0\ninfo:\n  title: 대출\npaths:\n  /loans:\n    get: {}\n'
const spec = (path = 'openapi.yaml') => add(path, SPEC, { kind: 'code/config' })

describe('읽고 나누기', () => {
  it('확실한 것만 나누고, 형식을 고정하고, 고친 날을 저장소마다 한 번 묻습니다. 두 번 돌려도 같습니다', async () => {
    const api = await spec()
    const memo = await add('메모.md', '# 대출 이야기\n\n## 하나\n')
    dates = new Map([['openapi.yaml', 5_000_000]])
    expect((await docs.overview(scope)).reading).toBeGreaterThan(0)
    expect(await sync()).toMatchObject({ looked: 2, sorted: 1, dated: 1, next: null })
    expect(await lines()).toEqual([{ id: api, kind: 'api', state: 'yes', by: 'rule', clue: 'spec-openapi', auto: true }])
    expect(await row(memo)).toMatchObject({ title: '대출 이야기', sections: 1, kind: null, changedAt: null })
    expect((await row(api))?.changedAt).toBe(new Date(5_000_000).toISOString())
    expect(dateCalls).toEqual([{ paths: ['openapi.yaml', '메모.md'].sort(), since: null }])
    expect(await t.store.db.selectFrom('project_space').select(['type', 'type_by']).execute()).toEqual([{ type: 'dev', type_by: 'rule' }])
    expect(await sync()).toEqual({ looked: 0, sorted: 0, dated: 0, next: null })
    const seen = await docs.overview(scope)
    expect(seen).toMatchObject({ reading: 0, stalled: false, total: 2, none: 1, auto: { count: 1, undone: 0 } })
  })

  it('HEAD 가 바뀌면 그 뒤의 것만 다시 묻고, 새 커밋에 없는 문서의 날은 그대로입니다. 읽지 못해도 되풀이하지 않습니다', async () => {
    const api = await spec()
    dates = new Map([['openapi.yaml', 5_000_000]])
    await sync()
    await t.store.write((trx) => trx.updateTable('git_repo').set({ head_commit: 'b'.repeat(40) }).execute())
    dates = new Map()
    expect((await sync()).dated).toBe(1)
    expect(dateCalls[1]).toEqual({ paths: ['openapi.yaml'], since: HEAD })
    expect((await row(api))?.changedAt).toBe(new Date(5_000_000).toISOString())
    await t.store.write((trx) => trx.updateTable('git_repo').set({ head_commit: null }).execute())
    await t.store.write((trx) => trx.updateTable('doc_look').set({ dated_head: null }).execute())
    dates = null
    expect((await sync()).dated).toBe(1)
    expect((await sync()).dated).toBe(0)
  })

  it('글을 못 읽은 문서도 줄을 남겨 읽는 중이 끝나고, 그 뒤에 글이 생기면 다시 읽습니다', async () => {
    const { item, revision } = await t.seed.item({ path: 'loan-api/안내.md', content: '안내', kind: 'code/doc', repoId, projectId: scope.projectId })
    await sync()
    expect((await docs.overview(scope)).reading).toBe(0)
    expect((await sync()).looked).toBe(0)
    texts.set(revision.sha256, '# 대출 안내\n')
    t.clock.tick(10)
    await t.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'done', output_path: 'x', updated_at: t.clock.now() })
    expect((await sync()).looked).toBe(1)
    expect((await row(item.id))?.title).toBe('대출 안내')
  })

  it('격리된 문서와 기본 프로젝트에만 있는 문서는 읽지 않습니다', async () => {
    const hidden = await spec('openapi.json')
    const secret = await add('열쇠.md', '# 열쇠\n')
    await t.store.write((trx) => trx.updateTable('item').set({ quarantine_reason: 'encrypted' as never }).where('id', '=', hidden).execute())
    await t.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', secret).execute())
    await add('다른.md', '# 다른\n', { projectId: t.scope.projectId })
    expect((await sync()).looked).toBe(0)
    expect(await t.store.db.selectFrom('doc_look').select('item_id').execute()).toEqual([])
    expect((await docs.overview(scope)).reading).toBe(0)
  })

  it('메일의 첨부는 압축을 거슬러 올라가 보낸이의 도메인을 적습니다', async () => {
    const seed = async (path: string, kind: string): Promise<ItemId> => (await t.seed.item({ path, kind: kind as never, projectId: scope.projectId })).item.id
    const mail = await seed('메일/1.eml', 'mail/message')
    const zip = await seed('메일/1.eml!/자료.zip', 'document/archive')
    const inner = await seed('메일/1.eml!/자료.zip!/견적.docx', 'document/docx')
    const lost = await seed('메일/2.eml', 'mail/message')
    const orphan = await seed('메일/2.eml!/견적.docx', 'document/docx')
    const plain = await seed('받은 것/견적.docx', 'document/docx')
    const revision = (await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', mail).executeTakeFirstOrThrow()).current_revision_id as never
    await t.store.write(async (trx) => {
      await trx.insertInto('mail_message').values({ workspace_id: scope.workspaceId, item_id: mail, revision_id: revision, message_id: null, in_reply_to: null, subject: '대출', from_text: '김가람 <garam@partner.example>', to_text: '', cc_text: '', sent_at: null, attachment_count: 1, created_at: 1, updated_at: 1 }).execute()
      for (const [item_id, parent_item_id] of [[zip, mail], [inner, zip], [orphan, lost]] as const) await trx.insertInto('archive_member').values({ workspace_id: scope.workspaceId, item_id, parent_item_id, inner_path: '자료', depth: 1, created_at: 1 }).execute()
    })
    await sync()
    const looks = await t.store.db.selectFrom('doc_look').select(['item_id', 'mail_domain']).execute()
    const domain = (id: ItemId) => looks.find((look) => look.item_id === id)?.mail_domain
    expect([domain(inner), domain(orphan), domain(plain)]).toEqual(['partner.example', '', null])
  })

  it('시간이 모자라면 하던 데서 잇고, 새로 읽은 것이 있으면 처음부터 다시 봅니다', async () => {
    const second = withProject(t.scope, (await t.seed.project({ name: '열람실' })).id)
    const a = await spec()
    const b = await add('loan.proto', 'syntax = "proto3";\nservice Loan { rpc Renew (A) returns (B); }\n', { kind: 'code/code', projectId: second.projectId })
    let after: string | null | undefined
    const rounds: DocKindRound[] = []
    for (let n = 0; n < 10; n += 1) {
      const round = await sync({ budgetMs: 0, after: after ?? null })
      rounds.push(round)
      if (round.next === null) break
      after = round.next.after
    }
    expect(rounds[0]).toMatchObject({ looked: 2, sorted: 0, next: { after: null } })
    expect(rounds.at(-1)?.next).toBeNull()
    expect((await lines()).map((line) => line.id)).toEqual([a])
    expect((await lines(second.projectId as ProductProjectId)).map((line) => line.id)).toEqual([b])
  })

  it('확실한 것도 묻기면 줄이 늘지 않고, 끄면 나눕니다', async () => {
    await spec()
    await docs.updateSpace(scope, { askAll: true })
    expect((await sync()).sorted).toBe(0)
    expect(await lines()).toEqual([])
    expect((await docs.overview(scope)).reading).toBe(0)
    expect((await docs.updateSpace(scope, { askAll: false })).sorts).toBe(true)
    expect((await sync()).sorted).toBe(1)
  })
})

describe('받는 중', () => {
  /** 바깥에서 받은 첨부 하나와, 주인을 알 만큼의 메일 */
  const received = async (): Promise<ItemId> => {
    for (let n = 0; n < 10; n += 1) await putMail(n, `a@p${n}.example`)
    const { item } = await t.seed.item({ path: '메일/1.eml!/대출 안내 v2.docx', kind: 'document/docx' as never, projectId: scope.projectId })
    await t.seed.docLook({ item_id: item.id, mail_domain: 'partner.example' })
    return item.id
  }
  const open = async (status: 'queued' | 'failed' = 'queued') => {
    const batch = await t.seed.batch({ status: 'receiving', finished_at: null })
    await t.seed.job({ kind: 'finish_batch', status, batch_id: batch.id })
    return () =>
      t.store.write(async (trx) => {
        await trx.updateTable('batch').set({ status: 'done', finished_at: 1 }).where('id', '=', batch.id).execute()
        await trx.updateTable('job').set({ status: 'done' }).where('batch_id', '=', batch.id).execute()
      })
  }

  it('저장소가 뒤에 들어와도 되돌아온 우리 문서를 나누지 않고, 기다리는 동안 멈춤이라 하지 않습니다', async () => {
    const id = await received()
    const api = await spec()
    const close = await open()
    await sync()
    expect((await lines()).map((line) => line.id)).toEqual([api])
    expect(await docs.overview(scope)).toMatchObject({ reading: 1, stalled: false })
    await add('docs/대출-안내.docx', '# 안내\n', { kind: 'document/docx' as never })
    await close()
    await sync()
    expect(await row(id)).toMatchObject({ kind: null, suggestion: { clue: 'mail-outside' } })
    expect((await docs.overview(scope)).reading).toBe(0)
  })

  it('묶음이 닫힌 뒤에는 나눕니다. 작업이 모두 실패한 묶음은 기다리지 않습니다', async () => {
    const id = await received()
    const close = await open()
    expect((await sync()).sorted).toBe(0)
    await close()
    await open('failed')
    expect((await sync()).sorted).toBe(1)
    expect(await kindOf(id)).toEqual(['received', 'rule'])
  })
})

describe('고친 날', () => {
  it('읽기가 끝나도 고친 날을 묻는 중이면 dating 이고, 맡은 일이 없으면 아닙니다', async () => {
    const id = await add('메모.md', '# 메모\n')
    await t.seed.docLook({ item_id: id })
    expect(await docs.overview(scope)).toMatchObject({ reading: 0, dating: false })
    const job = await t.seed.job({ kind: 'doc_kind_sync', status: 'leased' })
    expect(await docs.overview(scope)).toMatchObject({ reading: 0, dating: true })
    await sync()
    expect(await docs.overview(scope)).toMatchObject({ dating: false })
    await t.store.write((trx) => trx.updateTable('git_repo').set({ head_commit: 'b'.repeat(40) }).execute())
    expect(await docs.overview(scope)).toMatchObject({ dating: true })
    await t.store.write((trx) => trx.updateTable('job').set({ status: 'done' }).where('id', '=', job.id).execute())
    expect(await docs.overview(scope)).toMatchObject({ dating: false })
  })

  it('처음부터 다 읽었는데 나오지 않은 문서의 옛 날은 지웁니다', async () => {
    const api = await spec()
    dates = new Map([['openapi.yaml', 5_000_000]])
    await sync()
    await t.store.write((trx) => trx.updateTable('git_repo').set({ head_commit: 'b'.repeat(40) }).execute())
    deps = { ...deps, repoReader: { commitDates: async () => ({ head: 'b'.repeat(40), dates: new Map(), whole: true }) } }
    await sync()
    expect((await row(api))?.changedAt).toBeNull()
  })
})

describe('되돌린 것은 저절로 돌아오지 않습니다', () => {
  it('새 판, 다시 이음, 규칙 판 올리기 뒤에도 그대로입니다', async () => {
    const id = await spec()
    await sync()
    const undone = await docs.changeAuto(scope, { action: 'undo', itemIds: [id] })
    expect(undone.changed).toBe(1)
    const after = [{ id, kind: 'api', state: 'no', by: 'member', clue: 'spec-openapi', auto: true }]
    expect(await lines()).toEqual(after)
    expect((await docs.autoList(scope, { limit: 50, offset: 0 })).rows).toMatchObject([{ itemId: id, state: 'undone', now: null }])

    await t.store.write((trx) => trx.updateTable('doc_look').set({ version: DOC_LOOK_VERSION - 1 }).execute())
    expect(await sync()).toMatchObject({ looked: 1, sorted: 0 })
    await t.store.write((trx) => trx.updateTable('doc_look').set({ revision_id: 'rev_old' as never }).execute())
    expect(await sync()).toMatchObject({ looked: 1, sorted: 0 })
    await t.store.write((trx) => trx.updateTable('project_item').set({ status: 'excluded' }).where('item_id', '=', id).execute())
    await sync()
    await t.store.write((trx) => trx.updateTable('project_item').set({ status: 'included' }).where('item_id', '=', id).execute())
    expect((await sync()).sorted).toBe(0)
    expect(await lines()).toEqual(after)

    expect((await docs.changeAuto(scope, { action: 'redo', itemIds: [id] })).changed).toBe(1)
    expect(await kindOf(id)).toEqual(['api', 'rule'])
  })

  it('모두 되돌리며 앞으로 묻게 하면, 되돌리지 않은 새 문서도 나누지 않습니다', async () => {
    await spec()
    await sync()
    expect((await docs.changeAuto(scope, { action: 'undo', askAll: true })).changed).toBe(1)
    await spec('api/openapi.yaml')
    expect((await sync()).sorted).toBe(0)
    expect((await docs.overview(scope)).space.askAll).toBe(true)
  })

  it('아니라고 한 갈래로도, 사람이 정한 문서도 알아서 나누지 않습니다', async () => {
    const no = await spec()
    const mine = await spec('api/openapi.yaml')
    await docs.updateSpace(scope, { askAll: true })
    await sync()
    await docs.refuse(scope, { itemIds: [no], kind: 'api', clue: 'spec-openapi' })
    await change([mine], 'design')
    await docs.updateSpace(scope, { askAll: false })
    expect((await sync()).sorted).toBe(0)
    expect(await kindOf(no)).toEqual([null, null])
    expect(await kindOf(mine)).toEqual(['design', 'member'])
  })
})

describe('방금 한 일 되돌리기', () => {
  it('갈래를 옮긴 것을 되돌리면 앞의 갈래 하나로 돌아갑니다. 두 번 되돌리면 0 입니다', async () => {
    const id = await spec()
    await sync()
    const before = await lines()
    const moved = await change([id], 'design')
    expect(moved.changed).toBe(1)
    expect(await kindOf(id)).toEqual(['design', 'member'])
    expect(await undo(moved.changeId)).toEqual({ changed: 1 })
    expect(await lines()).toEqual(before)
    expect(await undo(moved.changeId)).toEqual({ changed: 0 })
    expect(await undo('kch_none')).toEqual({ changed: 0 })
  })

  it('그 뒤에 다시 바뀐 문서는 통째로 건너뛰고 나머지만 되돌립니다', async () => {
    const a = await add('가.md', '# 가\n')
    const b = await add('나.md', '# 나\n')
    const first = await change([a, b], 'design')
    const second = await change([a], 'domain')
    expect(await undo(first.changeId)).toEqual({ changed: 1 })
    expect(await kindOf(a)).toEqual(['domain', 'member'])
    expect(await kindOf(b)).toEqual([null, null])
    expect(await undo(second.changeId)).toEqual({ changed: 1 })
    expect(await kindOf(a)).toEqual(['design', 'member'])
    const yes = await t.store.db.selectFrom('project_doc_kind').select(sql<number>`count(*)`.as('n')).where('state', '=', 'yes').where('item_id', '=', a).executeTakeFirstOrThrow()
    expect(Number(yes.n)).toBe(1)
  })

  it('이미 그런 것은 세지 않고, 바뀐 것이 없으면 번호가 없습니다', async () => {
    const id = await add('가.md', '# 가\n')
    await change([id], 'domain')
    expect(await change([id], 'domain')).toEqual({ changeId: null, changed: 0 })
    expect(await change(['itm_none'], 'domain')).toEqual({ changeId: null, changed: 0 })
    expect((await change([id], null)).changed).toBe(1)
    expect(await kindOf(id)).toEqual([null, null])
  })
})

describe('형식과 이름', () => {
  it('이름을 바꾸고 비워 되돌립니다. 다른 갈래의 이름과 겹치면 받지 않습니다', async () => {
    const { space } = await docs.updateSpace(scope, { type: 'dev', names: { design: ' 설계  모음 ' } })
    expect(space.kinds.find((kind) => kind.key === 'design')?.label).toBe('설계 모음')
    const other = space.kinds.find((kind) => kind.key === 'api')?.label as string
    await expect(docs.updateSpace(scope, { names: { design: other } })).rejects.toMatchObject({ kind: 'invalid_input' })
    await expect(docs.updateSpace(scope, { names: { domain: '설계모음' } })).rejects.toMatchObject({ kind: 'invalid_input' })
    const back = await docs.updateSpace(scope, { names: { design: null } })
    expect(back.space.kinds.find((kind) => kind.key === 'design')?.label).not.toBe('설계 모음')
  })

  it('지금 형식에 없는 갈래로는 나누지 않고, 기본 프로젝트면 모두 받지 않습니다', async () => {
    const id = await add('가.md', '# 가\n')
    await docs.updateSpace(scope, { type: 'basic' })
    await expect(change([id], 'api')).rejects.toMatchObject({ kind: 'invalid_input' })
    for (const run of [docs.overview(t.scope), docs.setKind(t.scope, { itemIds: [id], kind: null, clue: 'pick' }), docs.undo(t.scope, 'kch_x' as DocKindChangeId), docs.updateSpace(t.scope, { type: 'dev' })]) await expect(run).rejects.toMatchObject({ kind: 'conflict' })
  })
})

describe('작업', () => {
  const run = async (work: () => Promise<DocKindRound>, payload: Record<string, unknown> = {}) => {
    const handlers = withDocKindSync({ finish_batch: async () => ({ status: 'done', result: { closed: true } }) }, { ...deps, sync: work })
    const job = { id: 'job_me', payload } as never
    const context = { scope: t.scope } as never
    return { sync: await handlers.doc_kind_sync?.(context, job), finish: await handlers.finish_batch?.(context, { id: 'job_f', payload: { batchId: 'bat_a' } } as never) }
  }
  const none: DocKindRound = { looked: 0, sorted: 0, dated: 0, next: null }

  it('묶음이 닫히면 잇고, 남으면 다음 차례를, 틀리면 쉬었다 다시, 끝내 틀리면 실패로 둡니다', async () => {
    const done = await run(async () => none)
    expect(done.finish).toMatchObject({ status: 'done', next: [{ kind: 'doc_kind_sync', priority: 1, batchId: null, payload: { seed: 'bat_a', round: 0 } }] })
    expect(done.sync).toMatchObject({ status: 'done', next: [] })
    expect((await run(async () => ({ ...none, next: { after: 'prj_a' } }), { seed: 's', round: 3 })).sync).toMatchObject({ next: [{ payload: { seed: 's', round: 4, after: 'prj_a' } }] })
    const broken = async (): Promise<DocKindRound> => Promise.reject(new Error('틀림'))
    expect((await run(broken, { seed: 's', round: 1, after: 'prj_a' })).sync).toMatchObject({ status: 'done', next: [{ payload: { round: 2, after: 'prj_a', failures: 1 }, runAfter: t.clock.now() + 30_000 }] })
    await expect(run(broken, { failures: 4 })).rejects.toThrow('틀림')
  })

  it('한 줄기만 돕니다: 처음부터 볼 작업이 기다리면 맡기고, 돌고 있으면 조금 뒤에 다시 봅니다', async () => {
    const other = await t.seed.job({ kind: 'doc_kind_sync', status: 'leased', payload_json: '{}', run_after: 0 })
    const never = async (): Promise<DocKindRound> => Promise.reject(new Error('돌면 안 됩니다'))
    expect((await run(never, { after: 'prj_a' })).sync).toMatchObject({ result: { waited: true }, next: [{ payload: { after: 'prj_a' }, runAfter: t.clock.now() + 3000 }] })
    await t.store.write((trx) => trx.updateTable('job').set({ status: 'queued' }).where('id', '=', other.id).execute())
    expect((await run(never)).sync).toMatchObject({ result: { joined: true } })
    await t.store.write((trx) => trx.updateTable('job').set({ payload_json: '{"after":"prj_a"}' }).where('id', '=', other.id).execute())
    expect((await run(async () => none)).sync).toMatchObject({ result: { looked: 0 } })
  })
})
