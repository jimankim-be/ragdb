/**
 * 코드 20,000건 · 문서 1,000건에서 절과 코드를 잇는 데 걸리는 때. 새로 받은 직후처럼 통계(ANALYZE)를 지운 장부로 봅니다.
 * 목표는 90%가 0.1초, 최대 0.3초이고, 다른 일이 함께 도는 PC 에서 흔들리므로 시험은 1초로 겁니다. 잰 값은 LINKS_SCALE_LOG 를 주면 적습니다.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { sql } from 'kysely'
import type { ItemId } from '@ragdb/contract'
import { ok, withProject, type Extractor, type Scope } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { createFinder, docsNaming, filesDefining, projectRepos } from './find.ts'
import { linksOfDoc, sectionsOfCode } from './links.ts'
import type { DocRef, SectionDeps } from './types.ts'

const CODE = 20_000
const DOCS = 1000
const codePath = (n: number): string => `src/d${n % 200}/loan${n}.ts`
const codeText = (n: number): string => `import express from 'express'\nconst router = express.Router()\nexport function handleLoan${n}(id: string): void {}\nexport interface LoanBox${n} {\n  loanId: string\n}\n${n % 10 === 0 ? `router.get('/api/loans/show${n}', handleLoan${n})` : ''}\n${'// 채우는 줄\nstep()\n'.repeat(100)}`
/** 절 40개, 절마다 파일 하나 · 이름 셋 · 주소 하나. 주소는 파일 열에 하나가 등록합니다 */
const docText = (n: number): string => `# 문서 ${n}\n\n${Array.from({ length: 40 }, (_, at) => (n * 40 + at) % CODE).map((m) => `## 절 ${m}\n\n\`${codePath(m)}\` 의 \`handleLoan${m}\` 와 \`LoanBox${m}\`, \`handleLoan${(m + 7) % CODE}\` 입니다. GET /api/loans/show${m - (m % 10)}\n`).join('\n')}`
const sha = (n: number): string => String(n).padStart(8, '0').padEnd(64, 'a')
const extractor = { readText: async (_scope: Scope, sha256: string) => { const n = Number(sha256.slice(0, 8)); return ok({ text: n < CODE ? codeText(n) : docText(n - CODE) }) } } as unknown as Extractor

let t: TestStore
let scope: Scope
let deps: SectionDeps
const id = (kind: string, n: number): never => `${kind}_big${String(n).padStart(8, '0')}` as never
let doc: (n: number) => DocRef

beforeAll(async () => {
  t = await openTestStore()
  const project = await t.seed.project({ name: '대출 관리' })
  scope = withProject(t.scope, project.id)
  deps = { store: t.store, extractor, clock: t.clock }
  await t.seed.source()
  const repo = await t.seed.repo({ name: 'loan-api' })
  const model = await t.seed.item({ path: 'model.ts', content: 'x', projectId: project.id, repoId: repo.id, kind: 'code/code' })
  const link = await t.store.db.selectFrom('project_item').selectAll().where('item_id', '=', model.item.id).executeTakeFirstOrThrow()
  const blob = await t.store.db.selectFrom('blob').selectAll().executeTakeFirstOrThrow()
  const ws = t.scope.workspaceId
  const pathOf = (n: number): string => (n < CODE ? codePath(n) : `docs/d${n % 40}/g${n}.md`)
  doc = (n) => ({ itemId: id('itm', CODE + n), revisionId: id('rev', CODE + n), path: pathOf(CODE + n), extension: 'md', sourceId: model.item.source_id, repoId: repo.id, text: docText(n) })
  await t.store.write(async (trx) => {
    for (let at = 0; at < CODE + DOCS; at += 200) {
      const ns = Array.from({ length: 200 }, (_, index) => at + index)
      await trx.insertInto('blob').values(ns.map((n) => ({ ...blob, sha256: sha(n) }))).execute()
      await trx.insertInto('item').values(ns.map((n) => ({ ...model.item, id: id('itm', n), item_key: pathOf(n), display_path: pathOf(n), file_name: pathOf(n).split('/').pop() as string, extension: n < CODE ? 'ts' : 'md', kind: (n < CODE ? 'code/code' : 'code/doc') as never, current_revision_id: null }))).execute()
      await trx.insertInto('item_revision').values(ns.map((n) => ({ ...model.revision, id: id('rev', n), item_id: id('itm', n), sha256: sha(n) }))).execute()
      for (const n of ns) await trx.updateTable('item').set({ current_revision_id: id('rev', n) }).where('id', '=', id('itm', n)).execute()
      await trx.insertInto('project_item').values(ns.map((n) => ({ ...link, item_id: id('itm', n) }))).execute()
      const row = (n: number, kind: string, name: string, line: number) => ({ workspace_id: ws, item_id: id('itm', n), revision_id: id('rev', n), kind: kind as never, name, name_key: name.replace(/^[A-Z]+ /, '').toLowerCase(), line, seen_at: 1, gone_at: null })
      const code = ns.filter((n) => n < CODE)
      if (code.length > 0) await trx.insertInto('code_name').values(code.flatMap((n) => [row(n, 'function', `handleLoan${n}`, 3), row(n, 'class', `LoanBox${n}`, 4), row(n, 'const', 'loanId', 5), ...(n % 10 === 0 ? [row(n, 'api', `GET /api/loans/show${n}`, 7)] : [])])).execute()
      for (const n of ns.filter((one) => one >= CODE)) {
        const mentions = Array.from({ length: 40 }, (_, seq) => ({ workspace_id: ws, item_id: id('itm', n), revision_id: id('rev', n), seq, kind: 'file' as const, name: codePath(((n - CODE) * 40 + seq) % CODE), name_key: codePath(((n - CODE) * 40 + seq) % CODE), line: 1, in_code: 1 as const, status: 'present' as const, confidence: null, evidence: null, ref_item_id: id('itm', ((n - CODE) * 40 + seq) % CODE), ref_line: null, ref_gone_at: null, suggestion: null, decided_by: 'rule', resolved_at: 1 }))
        await trx.insertInto('doc_mention').values(mentions).execute()
      }
    }
  })
  await sql`drop table if exists sqlite_stat1`.execute(t.store.db).catch(() => undefined)
  await sql`delete from sqlite_stat1`.execute(t.store.db).catch(() => undefined)
}, 300_000)

afterAll(async () => {
  await t.cleanup()
})

it('문서 하나와 코드 하나 모두 1초 안에 잇습니다', async () => {
  const run = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const begun = performance.now()
    const value = await work()
    const took = performance.now() - begun
    if (process.env.LINKS_SCALE_LOG !== undefined) console.log(name, Math.round(took * 10) / 10)
    expect([name, took < 1000 ? '1초 안' : `${Math.round(took)}ms`]).toEqual([name, '1초 안'])
    return value
  }
  const db = t.store.db
  await run('저장소', () => projectRepos(db, scope))
  await run('파일 이름 40', () => createFinder(db, scope).files(new Set(Array.from({ length: 40 }, (_, n) => `loan${n}.ts`))))
  await run('이름 40', () => filesDefining(db, scope, Array.from({ length: 40 }, (_, n) => `handleLoan${n}`)))
  // 모든 파일에 있는 이름은 끝까지 훑지 않습니다.
  const names = await run('흔한 이름', () => filesDefining(db, scope, ['loanId', 'handleLoan9']))
  expect([names.get('loanId'), names.get('handleLoan9')?.length]).toEqual([null, 1])
  await run('주소 40', () => createFinder(db, scope).routes(Array.from({ length: 40 }, (_, n) => `/api/loans/show${n * 10}`)))
  await run('코드를 말하는 문서', () => docsNaming(deps, scope, id('itm', 125), 8))
  for (const n of [3, 4]) {
    const sections = await run('문서 하나', () => linksOfDoc(deps, scope, doc(n), { from: 1, to: 400 }))
    expect(sections[1]?.links.map((one) => one.why)).toEqual(['path', 'name-in-file', 'name-in-file', 'name-only', 'api'])
  }
  await run('같은 문서', () => linksOfDoc(deps, scope, doc(4), { from: 1, to: 400 }))
  expect(await run('코드 하나', () => sectionsOfCode(deps, scope, id('itm', 125) as ItemId, 5))).toHaveLength(2)
}, 120_000)
