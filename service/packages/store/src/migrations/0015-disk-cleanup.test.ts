/**
 * 이주 0015 — 0014 까지 적용된 장부에 0015 를 올려 봅니다.
 * 표 셋(켜기 값 · 비우기 한 번 · 줄마다의 기록)이 생기고, 0014 까지의 표와 그 안의 줄은 그대로입니다.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../migrate.ts'
import { LEDGER_TABLES } from '../schema.ts'
import { openDatabase, type SqliteHandle } from '../sqlite.ts'
import * as m0015 from './0015-disk-cleanup.ts'

let handle: SqliteHandle<unknown> | undefined
let dir: string | undefined
let db: Kysely<unknown> | undefined

afterEach(async () => {
  await handle?.close()
  handle = undefined
  db = undefined
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

const columnsOf = async (table: string): Promise<string[]> => (await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(db as Kysely<unknown>)).rows.map((row) => row.name)
const tableSql = async (): Promise<Record<string, string>> => Object.fromEntries((await sql<{ name: string; sql: string }>`select name, sql from sqlite_master where type in ('table', 'index') and sql is not null order by name`.execute(db as Kysely<unknown>)).rows.map((row) => [row.name, row.sql]))

describe('이주 0015-disk-cleanup', () => {
  it('0014 바로 다음입니다', () => {
    const names = MIGRATIONS.map((migration) => migration.name)
    expect(names.indexOf('0015-disk-cleanup')).toBe(names.indexOf('0014-disk-drives') + 1)
    expect(m0015.name).toBe('0015-disk-cleanup')
  })

  it('표 셋이 생기고, 0014 까지의 표와 줄은 그대로입니다', async () => {
    dir = mkdtempSync(join(tmpdir(), 'ragdb-m0015-'))
    handle = openDatabase<unknown>(join(dir, 'ledger.sqlite'))
    db = handle.db
    for (const migration of MIGRATIONS) {
      if (migration.name === m0015.name) break
      await migration.up(db)
    }
    for (const table of ['disk_cleanup_setting', 'disk_cleanup_run', 'disk_cleanup_item']) expect(await columnsOf(table)).toEqual([])
    // 0014 까지의 줄: 지어낸 도서 대출 자료의 뺀 자리 하나.
    await sql`insert into disk_dismiss (workspace_id, root_key, path_key, dismissed_at, member_id) values ('ws_loan', 'x:', 'loan-desk/downloads/loan-setup.exe', 1500, null)`.execute(db)
    const before = await tableSql()

    await m0015.up(db)

    const after = await tableSql()
    // 앞선 표 · 색인의 꼴은 한 글자도 바뀌지 않았습니다.
    for (const [name, text] of Object.entries(before)) expect([name, after[name]]).toEqual([name, text])
    expect(Object.keys(after).filter((name) => !(name in before)).sort()).toEqual(['disk_cleanup_item', 'disk_cleanup_item_outcome', 'disk_cleanup_run', 'disk_cleanup_run_started', 'disk_cleanup_run_ws', 'disk_cleanup_setting'])
    expect((await sql<{ path_key: string }>`select path_key from disk_dismiss`.execute(db)).rows).toEqual([{ path_key: 'loan-desk/downloads/loan-setup.exe' }])
    expect(await columnsOf('disk_cleanup_setting')).toEqual(['workspace_id', 'enabled', 'changed_at', 'member_id'])
    expect(await columnsOf('disk_cleanup_run')).toEqual(['id', 'workspace_id', 'scan_id', 'status', 'error', 'planned_json', 'totals_json', 'drives_json', 'started_at', 'finished_at', 'member_id'])
    expect(await columnsOf('disk_cleanup_item')).toEqual([
      'run_id', 'no', 'workspace_id', 'seq', 'root_key', 'root_path', 'rel_path', 'path_key', 'name', 'entry_kind', 'rule', 'way',
      'size_bytes', 'shared_bytes', 'file_count', 'mtime_ms', 'remake', 'repo_name', 'outcome', 'reason', 'detail', 'started_at', 'finished_at',
    ])
    // 줄이 없으면 꺼짐입니다(기본값을 넣지 않습니다).
    expect((await sql<{ n: number }>`select count(*) as n from disk_cleanup_setting`.execute(db)).rows[0]?.n).toBe(0)
    // 같은 비우기의 같은 차례는 한 줄뿐입니다.
    const item = sql`insert into disk_cleanup_item (run_id, no, workspace_id, seq, root_key, root_path, rel_path, path_key, name, entry_kind, rule, way, outcome) values ('dcl_a', 0, 'ws_loan', 3, 'x:', 'X:\\', 'work/loan-api/node_modules', 'work/loan-api/node_modules', 'node_modules', 'dir', 'parts-dir', 'purge', 'pending')`
    await item.execute(db)
    await expect(item.execute(db)).rejects.toThrow()
  })

  it('장부의 표 목록에 셋이 들어 있습니다', () => {
    for (const table of ['disk_cleanup_setting', 'disk_cleanup_run', 'disk_cleanup_item']) expect(LEDGER_TABLES as readonly string[]).toContain(table)
  })
})
