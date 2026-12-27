/**
 * 이주 0016 — 0015 까지 적용된 장부에 0016 을 올려 봅니다.
 * 표 셋이 생기고, 앞선 표와 그 안의 줄은 그대로입니다. 문서 하나에 갈래 둘은 들어가지 않습니다.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProductProjectId } from '@ragdb/contract'
import { MIGRATIONS } from '../migrate.ts'
import { LEDGER_TABLES } from '../schema.ts'
import { openDatabase, type SqliteHandle } from '../sqlite.ts'
import { openTestStore, type TestStore } from '../testing.ts'
import * as m0016 from './0016-doc-kind.ts'

const TABLES = ['doc_look', 'project_doc_kind', 'project_space'] as const

let handle: SqliteHandle<unknown> | undefined
let dir: string | undefined
let t: TestStore | undefined

afterEach(async () => {
  await handle?.close()
  handle = undefined
  await t?.cleanup()
  t = undefined
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

const columnsOf = async (db: Kysely<unknown>, table: string): Promise<string[]> => (await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(db)).rows.map((row) => row.name)
const objects = async (db: Kysely<unknown>): Promise<Record<string, string>> => Object.fromEntries((await sql<{ name: string; sql: string }>`select name, sql from sqlite_master where type in ('table', 'index') and sql is not null order by name`.execute(db)).rows.map((row) => [row.name, row.sql]))

describe('이주 0016-doc-kind', () => {
  it('이주 목록의 맨 뒤에 있고, 0015 바로 다음입니다', () => {
    const names = MIGRATIONS.map((migration) => migration.name)
    expect(names.at(-1)).toBe('0016-doc-kind')
    expect(names.at(-2)).toBe('0015-disk-cleanup')
    expect(m0016.name).toBe('0016-doc-kind')
  })

  it('표 셋이 생기고, 0015 까지의 표와 줄은 그대로입니다', async () => {
    dir = mkdtempSync(join(tmpdir(), 'ragdb-m0016-'))
    handle = openDatabase<unknown>(join(dir, 'ledger.sqlite'))
    const db = handle.db
    for (const migration of MIGRATIONS) {
      if (migration.name === m0016.name) break
      await migration.up(db)
    }
    for (const table of TABLES) expect(await columnsOf(db, table)).toEqual([])
    // 0015 까지의 줄: 지어낸 도서관의 작업 공간과 프로젝트.
    await sql`insert into workspace (id, name, created_at) values ('ws_loan', '도서관', 1000)`.execute(db)
    await sql`insert into project (id, workspace_id, name, is_default, created_at) values ('prj_loan', 'ws_loan', '대출 관리', 0, 1500)`.execute(db)
    const before = await objects(db)

    await m0016.up(db)

    const after = await objects(db)
    for (const [name, text] of Object.entries(before)) expect([name, after[name]]).toEqual([name, text])
    expect(Object.keys(after).filter((name) => !(name in before)).sort()).toEqual(['doc_look', 'doc_look_uq', 'project_doc_kind', 'project_doc_kind_uq', 'project_doc_kind_yes_uq', 'project_space'])
    expect((await sql<{ id: string; name: string }>`select id, name from project`.execute(db)).rows).toEqual([{ id: 'prj_loan', name: '대출 관리' }])
    expect(await columnsOf(db, 'doc_look')).toEqual(['workspace_id', 'item_id', 'revision_id', 'version', 'has_text', 'title', 'sections', 'spec', 'shape', 'mail_domain', 'committed_at', 'dated_head', 'looked_at'])
    expect(await columnsOf(db, 'project_doc_kind')).toEqual(['workspace_id', 'project_id', 'item_id', 'kind', 'state', 'decided_by', 'clue', 'auto_at', 'change_id', 'decided_at', 'member_id', 'prev_state', 'prev_by', 'prev_clue'])
    expect(await columnsOf(db, 'project_space')).toEqual(['project_id', 'workspace_id', 'type', 'type_by', 'ask_all', 'kinds_json', 'updated_at', 'member_id'])
    // 앞선 프로젝트에 줄을 넣지 않습니다. 줄이 없으면 처음 값입니다.
    for (const table of TABLES) expect((await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(db)).rows[0]?.n).toBe(0)
  })

  it('문서 하나는 한 프로젝트에서 갈래 하나입니다. 아님은 여럿이어도 되고, 다른 프로젝트의 답과 상관없습니다', async () => {
    t = await openTestStore()
    const { item } = await t.seed.item({ path: 'loan-docs/대출-흐름.md', content: '# 대출 흐름' })
    const other = (await t.seed.project({ name: '연체 안내' })).id
    await t.seed.docKind({ item_id: item.id, kind: 'flow' })
    await t.seed.docKind({ item_id: item.id, kind: 'design', state: 'no' })
    await t.seed.docKind({ item_id: item.id, kind: 'domain', state: 'no' })
    await t.seed.docKind({ item_id: item.id, kind: 'design', project_id: other })
    await expect(t.seed.docKind({ item_id: item.id, kind: 'terms' })).rejects.toThrow(/UNIQUE/)
    await expect(t.seed.docKind({ item_id: item.id, kind: 'other' })).rejects.toThrow(/UNIQUE/)
    await expect(t.seed.docKind({ item_id: item.id, kind: 'design', state: 'no' })).rejects.toThrow(/UNIQUE/)
    // 앞의 것을 먼저 아님으로 돌리면 옮겨집니다.
    await t.store.write(async (trx) => {
      await trx.updateTable('project_doc_kind').set({ state: 'no' }).where('item_id', '=', item.id).where('kind', '=', 'flow').execute()
      await trx.updateTable('project_doc_kind').set({ state: 'yes' }).where('project_id', '=', t?.scope.projectId as ProductProjectId).where('item_id', '=', item.id).where('kind', '=', 'design').execute()
    })
    expect((await t.store.db.selectFrom('project_doc_kind').select(['project_id', 'kind']).where('state', '=', 'yes').orderBy('project_id').execute()).map((row) => row.kind)).toEqual(['design', 'design'])
  })

  it('갈래나 형식의 줄이 남은 프로젝트의 줄은 지워지지 않습니다(지우기는 두 표를 먼저 비워야 합니다)', async () => {
    t = await openTestStore()
    const { item } = await t.seed.item({ path: 'loan-docs/용어집.md', content: '# 용어' })
    const project = (await t.seed.project({ name: '대출 관리' })).id
    await t.seed.docKind({ item_id: item.id, kind: 'terms', project_id: project })
    await t.seed.projectSpace({ project_id: project })
    const store = t.store
    await expect(store.write((trx) => trx.deleteFrom('project').where('id', '=', project).execute())).rejects.toThrow(/FOREIGN KEY/)
    await store.write(async (trx) => {
      await trx.deleteFrom('project_doc_kind').where('project_id', '=', project).execute()
      await trx.deleteFrom('project_space').where('project_id', '=', project).execute()
      await trx.deleteFrom('project').where('id', '=', project).execute()
    })
    expect(await store.db.selectFrom('project').select('id').where('id', '=', project).execute()).toEqual([])
  })

  it('읽은 판이 지워져도 됩니다(묶음 되돌리기가 판의 줄을 지웁니다)', async () => {
    t = await openTestStore()
    const { item, revision } = await t.seed.item({ path: 'loan-docs/연체-절차.md', content: '# 연체 절차' })
    await t.seed.docLook({ item_id: item.id, title: '연체 절차' })
    await t.store.write(async (trx) => {
      await trx.updateTable('item').set({ current_revision_id: null }).where('id', '=', item.id).execute()
      await trx.deleteFrom('item_revision').where('id', '=', revision.id).execute()
    })
    expect(await t.store.db.selectFrom('doc_look').select('title').execute()).toEqual([{ title: '연체 절차' }])
  })

  it('장부의 표 목록에 셋이 들어 있습니다', () => {
    for (const table of TABLES) expect(LEDGER_TABLES as readonly string[]).toContain(table)
  })
})
