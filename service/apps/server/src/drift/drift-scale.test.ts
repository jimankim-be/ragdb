/**
 * 자료가 1만 건을 넘을 때 — 화면이 부르는 셈이 1초 안에 끝나고, 견주기가 다른 요청을 몇 초씩 막지 않는지.
 * 씨앗으로 만든 줄 하나를 베껴 장부에 바로 넣습니다. 통계(ANALYZE)가 없는 장부에서도 같아야 합니다
 * (통계가 없으면 SQLite 가 엉뚱한 색인을 골라 '남은 것'을 세는 일이 아주 느려질 수 있습니다).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'kysely'
import type { ItemId } from '@ragdb/contract'
import { ok, withProject, type Extractor, type Scope, type SearchIndex } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { projectGuide } from '../projects/guide.ts'
import { projectOverview, projectRepos } from '../projects/space.ts'
import { createDrift, type Drift } from './drift.ts'

const CODE = 9000
const DOCS = 1200
const extractor = {
  readText: async (_scope: Scope, sha256: string) => {
    const n = Number(sha256.slice(0, 8))
    const text =
      n < CODE
        ? `import { x } from './x'\nexport function handleLoan${n}(id: string): void {}\nexport class LoanBox${n} {}\n// oldLoan${n}\nrouter.get('/loans/show${n}', handleLoan${n})\n`
        : `# 문서 ${n}\n\n\`handleLoan${n - CODE}()\` 와 \`LoanBox${n - CODE}\`, \`oldLoan${n}()\` 를 봅니다. \`src/d${n % 100}/f${n - CODE}.ts\`, \`GET /loans/show${n - CODE}\`\n`
    return ok({ text })
  },
} as unknown as Extractor
const search = { search: async () => ok({ total: 0, hits: [] }) } as unknown as SearchIndex

let t: TestStore
let scope: Scope
let drift: Drift

/** 부르는 동안 다른 일이 가장 오래 기다린 시간과 걸린 시간(밀리초) */
async function measure<T>(run: () => Promise<T>): Promise<{ value: T; took: number; blocked: number }> {
  let last = performance.now()
  let blocked = 0
  const timer = setInterval(() => {
    const now = performance.now()
    blocked = Math.max(blocked, now - last)
    last = now
  }, 5)
  await new Promise((resolve) => setTimeout(resolve, 15))
  const begun = performance.now()
  const value = await run()
  const took = performance.now() - begun
  await new Promise((resolve) => setTimeout(resolve, 15))
  clearInterval(timer)
  return { value, took, blocked }
}

beforeAll(async () => {
  t = await openTestStore()
  const project = await t.seed.project({ name: '대출 관리' })
  scope = withProject(t.scope, project.id)
  drift = createDrift({ store: t.store, extractor, search, clock: t.clock })
  await t.seed.source()
  const repo = await t.seed.repo({ rel_root: '.', rel_root_key: '.', name: 'loan-api' })
  const model = await t.seed.item({ path: 'model.ts', content: 'x', projectId: project.id, repoId: repo.id, kind: 'code/code' })
  const link = await t.store.db.selectFrom('project_item').selectAll().where('item_id', '=', model.item.id).executeTakeFirstOrThrow()
  const blob = await t.store.db.selectFrom('blob').selectAll().executeTakeFirstOrThrow()
  await t.store.write(async (trx) => {
    for (let at = 0; at < CODE + DOCS; at += 200) {
      const ns = Array.from({ length: 200 }, (_, index) => at + index)
      const sha = (n: number): string => String(n).padStart(8, '0').padEnd(64, 'a')
      const id = (kind: string, n: number): never => `${kind}_big${String(n).padStart(8, '0')}` as never
      const path = (n: number): string => (n < CODE ? `src/d${n % 100}/f${n}.ts` : `docs/d${n % 40}/g${n}.md`)
      await trx.insertInto('blob').values(ns.map((n) => ({ ...blob, sha256: sha(n) }))).execute()
      await trx
        .insertInto('item')
        .values(ns.map((n) => ({ ...model.item, id: id('itm', n), item_key: path(n), display_path: path(n), file_name: path(n).split('/').pop() as string, extension: n < CODE ? 'ts' : 'md', kind: (n < CODE ? 'code/code' : 'code/doc') as never, current_revision_id: null })))
        .execute()
      await trx.insertInto('item_revision').values(ns.map((n) => ({ ...model.revision, id: id('rev', n), item_id: id('itm', n), sha256: sha(n) }))).execute()
      for (const n of ns) await trx.updateTable('item').set({ current_revision_id: id('rev', n) }).where('id', '=', id('itm', n)).execute()
      await trx.insertInto('project_item').values(ns.map((n) => ({ ...link, item_id: id('itm', n) }))).execute()
      const derived = (n: number, kind: 'text' | 'fts') => ({ id: id(kind === 'text' ? 'dvt' : 'dvf', n), workspace_id: t.scope.workspaceId, kind, input_key: kind === 'text' ? sha(n) : id('rev', n), unit_kind: null, revision_id: null, processor: 'text', processor_version: '1', config_hash: 'x', grade: 'none', status: 'done', failure_reason: null, failure_detail: null, quality: null, method: null, chars: 10, pages: null, output_path: 'x', created_at: 1, updated_at: 1 }) as never
      await trx.insertInto('derivation').values(ns.map((n) => derived(n, 'text'))).execute()
      await trx.insertInto('derivation').values(ns.map((n) => derived(n, 'fts'))).execute()
    }
  })
  // 새로 받은 직후처럼 통계를 지웁니다.
  await sql`drop table if exists sqlite_stat1`.execute(t.store.db).catch(() => undefined)
  await sql`delete from sqlite_stat1`.execute(t.store.db).catch(() => undefined)
}, 180_000)

afterAll(async () => {
  await t.cleanup()
})

async function calls(): Promise<void> {
  const deps = { store: t.store, extractor, drift }
  const table: Array<[string, () => Promise<unknown>]> = [
    ['남은 것', () => drift.pending(scope)],
    ['간추림', () => drift.digest(scope)],
    ['목록', () => drift.list(scope)],
    ['한눈에', () => projectOverview(deps, scope, scope.projectId as never)],
    ['저장소', () => projectRepos(deps, scope, scope.projectId as never)],
    ['안내문', () => projectGuide({ db: t.store.db, drift }, scope, '대출 관리')],
  ]
  for (const [name, run] of table) {
    const { took } = await measure(run)
    if (process.env.DRIFT_SCALE_LOG !== undefined) console.log(name, Math.round(took))
    expect([name, took < 1000 ? '1초 안' : `${Math.round(took)}ms`]).toEqual([name, '1초 안'])
  }
}

describe(`자료 ${CODE + DOCS}건`, () => {
  it('아무것도 견주지 않은 때와 다 견준 뒤 모두, 화면이 부르는 셈이 1초 안에 끝납니다', async () => {
    expect(await drift.pending(scope)).toBe(CODE + DOCS)
    await calls()

    let longest = 0
    let slowest = 0
    for (let round = 0; ; round += 1) {
      const { value, took, blocked } = await measure(() => drift.sync(scope, { budgetMs: 3000 }))
      longest = Math.max(longest, took)
      slowest = Math.max(slowest, blocked)
      if (process.env.DRIFT_SCALE_LOG !== undefined) console.log(value, Math.round(took), Math.round(blocked))
      if (value.pending === 0) break
      if (round > 100) throw new Error('살피기가 끝나지 않았습니다')
    }
    // 정해 둔 3초를 크게 넘지 않고, 그 사이 다른 요청도 1초 넘게 기다리지 않습니다.
    expect(longest).toBeLessThan(6000)
    expect(slowest).toBeLessThan(1000)
    await calls()

    // 문서의 이름은 다 맞고, 주석에만 남은 이름(oldLoan)만 '확인 안 됨'입니다.
    const digest = await drift.digest(scope)
    expect(digest).toMatchObject({ docs: 0, findings: 0, unsure: DOCS, unsureDocs: DOCS })

    // 코드 하나를 고치면 그 이름을 적은 문서만 다시 견줍니다.
    await t.store.write((trx) => trx.updateTable('item').set({ current_revision_id: 'rev_big00000006' as never }).where('id', '=', 'itm_big00000005' as ItemId).execute())
    const again = await drift.sync(scope, { budgetMs: 5000 })
    expect(again.code).toBe(1)
    expect(again.resolved).toBeGreaterThan(0)
    expect(again.resolved).toBeLessThan(20)
  }, 300_000)
})
