/** 통계(PRAGMA optimize): 표가 커지면 만들고, 다른 연결이 쓰는 중이면 기다리지 않고 그만둡니다. */
import { sql } from 'kysely'
import { expect, it } from 'vitest'
import { openDatabase } from './sqlite.ts'
import { openTestStore } from './testing.ts'

it('자료가 쌓인 장부에 통계를 만들고, 다른 연결이 쓰는 동안에는 바로 돌아옵니다', async () => {
  const t = await openTestStore()
  try {
    for (let n = 0; n < 200; n += 1) await t.seed.item({ path: `loan/${n}.md`, content: `대출 ${n}` })
    const stats = async (): Promise<number> => (await sql<{ n: number }>`select count(*) as n from sqlite_stat1 where tbl = 'item'`.execute(t.store.db).catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n ?? 0
    expect(await stats()).toBe(0)

    const other = openDatabase(t.store.home.workspaceDb, { mustExist: true })
    try {
      await sql`begin immediate`.execute(other.db)
      const begun = performance.now()
      t.store.optimize()
      expect(performance.now() - begun).toBeLessThan(500)
      expect(await stats()).toBe(0)
      await sql`rollback`.execute(other.db)
    } finally {
      await other.close()
    }

    t.store.optimize()
    expect(await stats()).toBeGreaterThan(0)
    // 기다리는 시간은 원래대로 돌아와 있습니다.
    expect((await sql<{ timeout: number }>`pragma busy_timeout`.execute(t.store.db)).rows[0]?.timeout).toBeGreaterThan(0)
  } finally {
    await t.cleanup()
  }
})
