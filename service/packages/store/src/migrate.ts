/**
 * 이주 실행기. 이주는 순서대로 한 번씩만 돌고, 무엇을 돌렸는지 schema_migration 에 적습니다.
 * 쓰기 트랜잭션(BEGIN IMMEDIATE) 안에서 돌기 때문에 두 프로세스가 동시에 켜도 한 번만 적용됩니다.
 */
import { sql, type Kysely } from 'kysely'
import * as m0001 from './migrations/0001-initial.ts'
import * as m0002 from './migrations/0002-quarantine.ts'
import * as m0004 from './migrations/0004-archive-scope.ts'
import * as m0006 from './migrations/0006-classify.ts'
import * as m0007 from './migrations/0007-datasets.ts'
import * as m0008 from './migrations/0008-egress.ts'
import * as m0009 from './migrations/0009-drift-mail.ts'
import * as m0010 from './migrations/0010-embedding.ts'
import * as m0011 from './migrations/0011-llm.ts'
import * as m0012 from './migrations/0012-survey.ts'
import * as m0013 from './migrations/0013-disk.ts'
import * as m0014 from './migrations/0014-disk-drives.ts'
import * as m0015 from './migrations/0015-disk-cleanup.ts'
import * as m0016 from './migrations/0016-doc-kind.ts'
import type { Database } from './schema.ts'
import type { SqliteHandle } from './sqlite.ts'

export interface Migration {
  name: string
  up(db: Kysely<unknown>): Promise<void>
}

/** 이주 목록(이름 순서 = 적용 순서). 새 이주는 뒤에 붙입니다. 이미 내보낸 이주는 고치지 않습니다 */
export const MIGRATIONS: readonly Migration[] = [m0001, m0002, m0004, m0006, m0007, m0008, m0009, m0010, m0011, m0012, m0013, m0014, m0015, m0016]

export interface MigrateResult {
  /** 이번에 적용한 이주 이름 */
  applied: string[]
  /** 지금까지 적용된 이주 수 */
  total: number
}

export async function migrate(handle: SqliteHandle<Database>, options: { now?: () => number } = {}): Promise<MigrateResult> {
  const now = options.now ?? Date.now
  return handle.write(async (trx) => {
    await sql`create table if not exists schema_migration (name text primary key not null, applied_at bigint not null)`.execute(trx)
    const done = new Set((await trx.selectFrom('schema_migration').select('name').execute()).map((row) => row.name))
    const applied: string[] = []
    for (const migration of MIGRATIONS) {
      if (done.has(migration.name)) continue
      await migration.up(trx as unknown as Kysely<unknown>)
      await trx.insertInto('schema_migration').values({ name: migration.name, applied_at: now() }).execute()
      applied.push(migration.name)
    }
    return { applied, total: done.size + applied.length }
  })
}

/**
 * 적용된 이주 이름(장부가 비어 있으면 빈 배열).
 * 표가 있는지는 방언에 묶인 표(sqlite_master)가 아니라 kysely 의 표 살피기로 묻습니다.
 */
export async function appliedMigrations(handle: SqliteHandle<Database>): Promise<string[]> {
  const tables = await handle.db.introspection.getTables()
  if (!tables.some((table) => table.name === 'schema_migration')) return []
  return (await handle.db.selectFrom('schema_migration').select('name').orderBy('name').execute()).map((row) => row.name)
}
