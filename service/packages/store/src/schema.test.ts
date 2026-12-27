import { sql } from 'kysely'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appliedMigrations, migrate, MIGRATIONS } from './migrate.ts'
import type { ProductProjectId } from '@ragdb/contract'
import { LEDGER_TABLES } from './schema.ts'
import { openTestStore, type TestStore } from './testing.ts'

let t: TestStore

beforeEach(async () => {
  t = await openTestStore()
})

afterEach(async () => {
  await t.cleanup()
})

async function columnsOf(table: string): Promise<string[]> {
  const result = await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(t.store.db)
  return result.rows.map((row) => row.name).sort()
}

describe('이주 0001', () => {
  it('표 목록이 schema.ts 의 LEDGER_TABLES 와 같습니다(item_location 표는 없습니다)', async () => {
    const result = await sql<{ name: string }>`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name`.execute(t.store.db)
    const tables = result.rows.map((row) => row.name)
    expect(tables).toEqual([...LEDGER_TABLES, 'schema_migration'].sort())
    expect(tables).not.toContain('item_location')
  })

  it('모든 표에 workspace_id 가 있습니다(workspace 표는 id)', async () => {
    for (const table of LEDGER_TABLES) {
      const columns = await columnsOf(table)
      expect(columns, table).toContain(table === 'workspace' ? 'id' : 'workspace_id')
    }
  })

  it('씨앗 도우미가 넣는 줄(schema.ts 의 형식 전체)과 실제 열 이름이 같습니다', async () => {
    const source = await t.seed.source()
    const repo = await t.seed.repo()
    const batch = await t.seed.batch()
    const entry = await t.seed.entry()
    const seeded = await t.seed.item({ path: '규정/대출 규정.md', content: '대출 기간은 14일' })
    const rows: Record<string, object> = {
      member: await t.seed.member(),
      project: await t.seed.project(),
      setting: await t.seed.setting(),
      source,
      git_repo: repo,
      batch,
      batch_entry: entry,
      blob: seeded.blob,
      item: seeded.item,
      item_revision: seeded.revision,
      project_item: seeded.projectItem as object,
      derivation: await t.seed.derivation(),
      item_fact: await t.seed.fact(),
      link: await t.seed.link(),
      rule: await t.seed.rule(),
      activity: await t.seed.activity(),
      job: await t.seed.job(),
      doc_look: await t.seed.docLook({ item_id: seeded.item.id }),
      project_doc_kind: await t.seed.docKind({ item_id: seeded.item.id, kind: 'domain' }),
      project_space: await t.seed.projectSpace({ project_id: t.scope.projectId as ProductProjectId }),
    }
    for (const [table, row] of Object.entries(rows)) {
      expect(Object.keys(row).sort(), table).toEqual(await columnsOf(table))
    }
    expect(await columnsOf('workspace')).toEqual(['created_at', 'id', 'name'])
    expect(await columnsOf('membership')).toEqual(['joined_at', 'member_id', 'role', 'workspace_id'])
  })

  it('유일 조건은 표 정의 안이 아니라 별도의 유일 색인입니다(item · derivation · git_repo)', async () => {
    for (const [table, indexName] of [
      ['item', 'item_key_uq'],
      ['derivation', 'derivation_key_uq'],
      ['git_repo', 'git_repo_uq'],
    ] as const) {
      const indexes = await sql<{ name: string; unique: number; origin: string }>`select name, "unique", origin from pragma_index_list(${table})`.execute(t.store.db)
      const found = indexes.rows.find((row) => row.name === indexName)
      expect(found, indexName).toBeDefined()
      expect(found?.unique).toBe(1)
      // origin 'c' = create index 로 만든 것. 'u' 면 표 정의 안의 unique 조건입니다.
      expect(found?.origin).toBe('c')
      expect(indexes.rows.filter((row) => row.origin === 'u')).toEqual([])
    }
  })

  it('집계에 쓰는 색인이 있습니다(batch_entry · job · derivation)', async () => {
    const result = await sql<{ name: string }>`select name from sqlite_master where type = 'index'`.execute(t.store.db)
    const names = result.rows.map((row) => row.name)
    for (const name of ['batch_entry_outcome', 'batch_entry_seq', 'job_lease', 'job_batch', 'derivation_status', 'item_revision_sha']) {
      expect(names).toContain(name)
    }
  })

  it('같은 수집 경로 안에서 같은 열쇠의 자료를 두 번 넣지 못합니다', async () => {
    const source = await t.seed.source()
    await t.seed.item({ sourceId: source.id, path: 'docs/반납_절차.md' })
    await expect(t.seed.item({ sourceId: source.id, path: 'DOCS/반납_절차.md' })).rejects.toThrow(/UNIQUE/)
  })

  it('다시 돌려도 이주를 두 번 적용하지 않습니다', async () => {
    const again = await migrate(t.store)
    expect(again.applied).toEqual([])
    expect(await appliedMigrations(t.store)).toEqual(MIGRATIONS.map((migration) => migration.name))
  })

  it('WAL 로 열립니다', () => {
    expect(t.store.info().journalMode).toBe('wal')
    expect(t.store.info().fts5).toBe(true)
  })
})
