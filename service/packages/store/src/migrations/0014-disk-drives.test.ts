/**
 * 이주 0014 — 0013 까지 적용된 장부(옛 방식의 디스크 정리 결과가 든 것)에 0014 를 올려 봅니다.
 * 옛 결과 줄(disk_scan · disk_finding)은 지워지고, "비울 것이 아님"으로 뺀 자리(disk_dismiss)는 남습니다.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../migrate.ts'
import { openDatabase, type SqliteHandle } from '../sqlite.ts'
import * as m0014 from './0014-disk-drives.ts'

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

const countOf = async (table: string): Promise<number> => Number((await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(db as Kysely<unknown>)).rows[0]?.n)
const columnsOf = async (table: string): Promise<string[]> => (await sql<{ name: string }>`select name from pragma_table_info(${table})`.execute(db as Kysely<unknown>)).rows.map((row) => row.name)

describe('이주 0014-disk-drives', () => {
  it('이주 목록에서 0013 바로 다음입니다', () => {
    const names = MIGRATIONS.map((migration) => migration.name)
    expect(names[names.indexOf('0014-disk-drives') - 1]).toBe('0013-disk')
    expect(m0014.name).toBe('0014-disk-drives')
  })

  it('옛 결과 줄은 지우고 뺀 자리는 남깁니다. place_kind 열과 disk_size_row 표가 생깁니다', async () => {
    dir = mkdtempSync(join(tmpdir(), 'ragdb-m0014-'))
    handle = openDatabase<unknown>(join(dir, 'ledger.sqlite'))
    db = handle.db
    for (const migration of MIGRATIONS) {
      if (migration.name === m0014.name) break
      await migration.up(db)
    }
    expect(await columnsOf('disk_finding')).not.toContain('place_kind')
    expect(await columnsOf('disk_size_row')).toEqual([])
    // 옛 방식(살펴본 곳 바탕)의 줄: 지어낸 도서관 자료.
    await sql`insert into disk_scan (id, workspace_id, status, error, stats_json, summary_json, started_at, finished_at, member_id) values ('dsk_old', 'ws_loan', 'done', null, '{}', '{}', 1000, 2000, null)`.execute(db)
    await sql`insert into disk_scan (id, workspace_id, status, started_at) values ('dsk_run', 'ws_loan', 'running', 3000)`.execute(db)
    const finding = Object.fromEntries((await columnsOf('disk_finding')).map((name) => [name, null as string | number | null]))
    Object.assign(finding, { scan_id: 'dsk_old', seq: 0, workspace_id: 'ws_loan', survey_id: 'svy_old', root_key: 'x:/loan-desk/downloads', root_path: 'X:\\loan-desk\\Downloads', place_label: 'Downloads', rel_path: 'loan-setup.exe', path_key: 'loan-setup.exe', name: 'loan-setup.exe', entry_kind: 'file', rule: 'installer', state: 'listed', size_floor: 0 })
    const info = (await sql<{ name: string; notnull: number; dflt_value: string | null }>`select name, "notnull", dflt_value from pragma_table_info('disk_finding')`.execute(db)).rows
    for (const column of info) if (column.notnull === 1 && column.dflt_value === null && finding[column.name] === null) finding[column.name] = 0
    const names = Object.keys(finding)
    await sql`insert into disk_finding (${sql.join(names.map((name) => sql.ref(name)))}) values (${sql.join(names.map((name) => finding[name]))})`.execute(db)
    await sql`insert into disk_dismiss (workspace_id, root_key, path_key, dismissed_at, member_id) values ('ws_loan', 'x:/loan-desk/downloads', 'loan-setup.exe', 1500, null)`.execute(db)
    expect([await countOf('disk_scan'), await countOf('disk_finding'), await countOf('disk_dismiss')]).toEqual([2, 1, 1])

    await m0014.up(db)

    expect([await countOf('disk_scan'), await countOf('disk_finding')]).toEqual([0, 0])
    // 뺀 자리는 그대로입니다.
    expect((await sql<{ root_key: string; path_key: string; dismissed_at: number }>`select root_key, path_key, dismissed_at from disk_dismiss`.execute(db)).rows).toEqual([{ root_key: 'x:/loan-desk/downloads', path_key: 'loan-setup.exe', dismissed_at: 1500 }])
    expect(await columnsOf('disk_finding')).toContain('place_kind')
    expect((await columnsOf('disk_size_row')).sort()).toEqual(['area', 'drive_id', 'drive_label', 'entry_kind', 'file_count', 'mtime_ms', 'name', 'no', 'path_key', 'rel_path', 'root_key', 'root_path', 'scan_id', 'size_bytes', 'size_floor', 'tab', 'workspace_id'])
    expect(await countOf('disk_size_row')).toBe(0)
    // 0013 의 다른 것은 건드리지 않습니다.
    expect(await columnsOf('disk_finding')).toContain('survey_id')
  })
})
