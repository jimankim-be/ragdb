/**
 * 자료 2만 건 · 문서 5,000건에서 문서와 갈래를 읽는 데 걸리는 때. 새로 받은 직후처럼 통계(ANALYZE)를 지운 장부로 봅니다.
 * 목표는 0.2초이고, 다른 일이 함께 도는 PC 에서 흔들리므로 시험은 1초로 겁니다. 잰 값은 DOCS_SCALE_LOG 를 주면 적습니다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'kysely'
import { withProject, type Scope } from '@ragdb/core'
import { bodyVisibleItems, visibleItems } from '@ragdb/store'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { readProjectDocs, tallyDocs } from './read.ts'
import { syncDocKinds } from './step.ts'

const ITEMS = 20_000
const DOCS = 5000
const MAILS = 2000

let t: TestStore
let scope: Scope

beforeAll(async () => {
  t = await openTestStore()
  const project = await t.seed.project({ name: '대출 관리' })
  scope = withProject(t.scope, project.id)
  await t.seed.source()
  const repo = await t.seed.repo({ rel_root: '', name: 'loan-api' })
  const model = await t.seed.item({ path: 'model.ts', content: 'x', projectId: project.id, repoId: repo.id, kind: 'code/code' })
  const look = await t.seed.docLook({ item_id: model.item.id })
  const decided = await t.seed.docKind({ item_id: model.item.id, kind: 'flow', project_id: project.id })
  const link = await t.store.db.selectFrom('project_item').selectAll().where('item_id', '=', model.item.id).executeTakeFirstOrThrow()
  const blob = await t.store.db.selectFrom('blob').selectAll().executeTakeFirstOrThrow()
  const sha = (n: number): string => String(n).padStart(8, '0').padEnd(64, 'a')
  const id = (kind: string, n: number): never => `${kind}_big${String(n).padStart(8, '0')}` as never
  const ws = t.scope.workspaceId
  await t.store.write(async (trx) => {
    for (let at = 0; at < ITEMS; at += 200) {
      const ns = Array.from({ length: 200 }, (_, index) => at + index)
      // 앞의 5,000건이 문서(그 가운데 1,000건은 메일의 첨부), 다음 2,000건은 메일, 다음 1,000건은 설정, 나머지는 코드입니다.
      const what = (n: number) => (n < 1000 ? 'attached' : n < DOCS ? 'doc' : n < DOCS + MAILS ? 'mail' : n < DOCS + MAILS + 1000 ? 'config' : 'code')
      const rows = ns.map((n) => {
        const kind = what(n)
        const path = kind === 'attached' ? `m/${n}.eml!/첨부/견적 ${n}.docx` : kind === 'doc' ? `docs/d${n % 40}/${n % 3 === 0 ? '대출-흐름' : '메모'}-${n}.md` : kind === 'mail' ? `m/${n}.eml` : kind === 'config' ? `conf/c${n}.yaml` : `src/d${n % 100}/f${n}.ts`
        const itemKind = { attached: 'document/docx', doc: 'code/doc', mail: 'mail/message', config: 'code/config', code: 'code/code' }[kind]
        return { ...model.item, id: id('itm', n), item_key: path.toLowerCase(), display_path: path, file_name: path.split('/').pop() as string, extension: path.split('.').pop() as string, kind: itemKind as never, repo_id: kind === 'attached' || kind === 'mail' ? null : repo.id, current_revision_id: null }
      })
      await trx.insertInto('blob').values(ns.map((n) => ({ ...blob, sha256: sha(n) }))).execute()
      await trx.insertInto('item').values(rows).execute()
      await trx.insertInto('item_revision').values(ns.map((n) => ({ ...model.revision, id: id('rev', n), item_id: id('itm', n), sha256: sha(n) }))).execute()
      for (const n of ns) await trx.updateTable('item').set({ current_revision_id: id('rev', n) }).where('id', '=', id('itm', n)).execute()
      await trx.insertInto('project_item').values(ns.map((n) => ({ ...link, item_id: id('itm', n) }))).execute()
      const read = ns.filter((n) => n < DOCS || what(n) === 'config')
      if (read.length > 0) await trx.insertInto('doc_look').values(read.map((n) => ({ ...look, item_id: id('itm', n), revision_id: id('rev', n), title: `문서 ${n}`, mail_domain: n < 1000 ? 'partner.example' : null }))).execute()
      const answered = ns.filter((n) => n >= 1000 && n < DOCS && n % 2 === 0)
      if (answered.length > 0) await trx.insertInto('project_doc_kind').values(answered.map((n) => ({ ...decided, item_id: id('itm', n) }))).execute()
      const mails = ns.filter((n) => what(n) === 'mail')
      if (mails.length > 0)
        await trx
          .insertInto('mail_message')
          .values(mails.map((n) => ({ workspace_id: ws, item_id: id('itm', n), revision_id: id('rev', n), message_id: null, in_reply_to: null, subject: '대출', from_text: `이름 <a${n}@partner${n % 7}.example>`, to_text: '나 <me@library.example>', cc_text: '', sent_at: null, attachment_count: 0, created_at: 1, updated_at: 1 })))
          .execute()
    }
  })
  await sql`drop table if exists sqlite_stat1`.execute(t.store.db).catch(() => undefined)
  await sql`delete from sqlite_stat1`.execute(t.store.db).catch(() => undefined)
}, 180_000)

afterAll(async () => {
  await t.cleanup()
})

describe(`자료 ${ITEMS}건 · 문서 ${DOCS}건`, () => {
  it('화면 · 안내문 · 문서 하나 모두 1초 안에 읽습니다', async () => {
    const db = t.store.db
    const run = async (name: string, query: Parameters<typeof readProjectDocs>[2]) => {
      const begun = performance.now()
      const found = await readProjectDocs(db, scope, query)
      const readTook = performance.now() - begun
      const tally = found === null ? null : tallyDocs(found)
      const took = performance.now() - begun
      if (process.env.DOCS_SCALE_LOG !== undefined) console.log(name, '읽기', Math.round(readTook), '셈', Math.round(took - readTook))
      expect([name, took < 1000 ? '1초 안' : `${Math.round(took)}ms`]).toEqual([name, '1초 안'])
      return tally
    }
    for (let round = 0; round < 4; round += 1) {
      const tally = await run(round === 0 ? '화면(주인을 처음 찾음)' : '화면', visibleItems(db, scope))
      expect(tally).toMatchObject({ total: DOCS, reading: 1000 })
      expect(tally?.none).toBe(DOCS - 2000)
      await run('안내문', bodyVisibleItems(db, scope).where('i.vanished_at', 'is', null))
      expect((await run('문서 하나', bodyVisibleItems(db, scope).where('i.id', '=', 'itm_big00001001' as never)))?.total).toBe(1)
    }
  })

  // 장부를 바꾸므로 마지막에 둡니다. 글은 바로 답하는 가짜라, 여기서 재는 것은 장부의 일뿐입니다.
  it('읽고 나누는 걸음은 남은 것이 없으면 금방 끝나고, 처음에도 작업의 제한 시간(5분) 안에 넉넉히 끝납니다', async () => {
    const deps = { store: t.store, clock: { now: () => Date.now() }, extractor: { readText: async () => ({ status: 'ok' as const, value: { text: 'openapi: 3.0.0\ninfo:\n  title: 대출\npaths:\n  /loans:\n    get: {}\n' } as never }) }, repoReader: { commitDates: async () => null } }
    const run = async (): Promise<[Awaited<ReturnType<typeof syncDocKinds>>, number]> => {
      const begun = performance.now()
      const round = await syncDocKinds(deps, t.scope, { budgetMs: 120_000 })
      const took = performance.now() - begun
      if (process.env.DOCS_SCALE_LOG !== undefined) console.log('걸음', JSON.stringify(round), Math.round(took))
      return [round, took]
    }
    // 처음 받은 때처럼 하나도 읽지 않은 데서 시작합니다(문서 5,000건과 명세 후보인 설정 1,000건, 그 밖의 하나).
    await t.store.write((trx) => trx.deleteFrom('doc_look').execute())
    // 씨앗에 사람이 정한 줄이 있어 형식이 기본에 머뭅니다. 명세는 개발의 갈래이므로 개발로 고정합니다.
    await t.seed.projectSpace({ project_id: scope.projectId as never, type: 'dev' })
    const [first, took] = await run()
    expect(first.looked).toBeGreaterThanOrEqual(DOCS + 1000)
    expect(first.next).toBeNull()
    expect(first.sorted).toBeGreaterThanOrEqual(1000)
    expect(took).toBeLessThan(60_000)
    const [again, short] = await run()
    expect(again).toEqual({ looked: 0, sorted: 0, dated: 0, next: null })
    expect(short).toBeLessThan(2000)
  }, 150_000)
})
