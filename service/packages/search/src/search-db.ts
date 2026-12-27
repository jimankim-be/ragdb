/**
 * search.db — 낱말 색인 파일의 표와 열기.
 *
 *   search_unit   색인 단위 한 줄: (단위 ID, 종류, 부모 자료 판)과 결과에 보여 줄 제목·경로. id 가 search_fts 의 rowid 입니다.
 *   search_fts    FTS5 표(제목 · 경로 · 본문의 토큰 열). 글을 보관하지 않는 표(contentless)라서 토큰 색인만 남습니다.
 *
 * 두 표의 모든 줄에 workspace_id 가 있습니다(search_fts 는 색인하지 않는 열로 값을 보관합니다 — contentless_unindexed).
 * 표의 판은 줄이 아니라 `pragma user_version` 에 적습니다(작업 공간에 속하지 않는 줄을 만들지 않기 위해서입니다).
 * 판이 다르면 표를 지우고 다시 만듭니다. 색인은 장부와 읽어 낸 글에서 다시 만들 수 있는 파생물입니다.
 *
 * FTS5 와 pragma 는 SQLite 에 묶인 SQL 입니다(방언에 묶인 SQL 은 search 와 jobs 에만 둡니다).
 * 파일은 store 의 openDatabase 로 엽니다(better-sqlite3 를 직접 가져오지 않습니다). 쓰기는 handle.write 만 씁니다.
 */
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import type { ItemId, RevisionId, SourceId, WorkspaceId } from '@ragdb/contract'
import { RagdbError, type IndexUnitKind } from '@ragdb/core'
import { openSharedDatabase, type SqliteHandle } from '@ragdb/store'
import { sql, type Generated, type Kysely, type Transaction } from 'kysely'

export interface SearchUnitTable {
  /** search_fts 의 rowid */
  id: Generated<number>
  workspace_id: WorkspaceId
  /** 단위 ID. 종류가 revision 이면 자료 판 ID */
  unit_id: string
  unit_kind: IndexUnitKind
  /** 부모 자료 판 */
  revision_id: RevisionId
  item_id: ItemId
  source_id: SourceId
  /** 결과에 보여 줄 제목과 경로(원래 모양). 색인에는 NFC 로 정규화한 토큰이 들어갑니다 */
  title: string
  path: string
  /** 색인한 본문의 글자 수(NFC 기준)와 토큰 수 */
  chars: number
  tokens: number
  /** 본문이 상한(MAX_INDEX_CHARS)을 넘어 앞부분만 색인했으면 1 */
  truncated: 0 | 1
  /** 색인할 때의 설정 해시. 지금 설정과 다르면 다시 색인해야 합니다 */
  config_hash: string
  indexed_at: number
}

export interface SearchDatabase {
  search_unit: SearchUnitTable
}

export type SearchDb = Kysely<SearchDatabase> | Transaction<SearchDatabase>
export type SearchHandle = SqliteHandle<SearchDatabase>

export const SEARCH_SCHEMA_VERSION = 1
/** FTS5 의 토큰화기. 우리가 만든 토큰 열을 빈칸에서만 다시 가릅니다(ASCII 가 아닌 글자는 모두 토큰 글자) */
export const FTS_TOKENIZE = "ascii tokenchars '_'"

const SQLITE_HEADER = 'SQLite format 3\u0000'

/** SQLite 가 '손상됐다 · 데이터베이스가 아니다'라고 알린 오류인지 */
export function isCorruptError(error: unknown): boolean {
  if (error instanceof RagdbError) return error.kind === 'corrupt'
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' && (code.startsWith('SQLITE_CORRUPT') || code === 'SQLITE_NOTADB')
}

/**
 * 파일의 머리글을 먼저 봅니다. SQLite 파일이 아니면 열지 않고 corrupt 오류를 던집니다
 * (열다가 실패하면 연결이 파일을 쥔 채 남아 Windows 에서 지울 수 없게 되기 때문입니다).
 */
function assertSqliteFile(filePath: string): void {
  const size = statSync(filePath).size
  if (size === 0) return
  const head = Buffer.alloc(16)
  const fd = openSync(filePath, 'r')
  try {
    readSync(fd, head, 0, 16, 0)
  } finally {
    closeSync(fd)
  }
  if (size < 16 || head.toString('latin1') !== SQLITE_HEADER) {
    throw new RagdbError('corrupt', `낱말 색인 파일이 SQLite 파일이 아닙니다: ${filePath}`)
  }
}

async function readSchemaVersion(db: SearchDb): Promise<number> {
  const result = await sql<{ user_version: number }>`pragma user_version`.execute(db)
  return result.rows[0]?.user_version ?? 0
}

async function ensureSchema(handle: SearchHandle): Promise<void> {
  if ((await readSchemaVersion(handle.db)) === SEARCH_SCHEMA_VERSION) return
  await handle.write(async (trx) => {
    // 다른 연결이 먼저 만들었을 수 있으므로 쓰기 잠금을 잡은 뒤 다시 봅니다.
    const version = await readSchemaVersion(trx)
    if (version === SEARCH_SCHEMA_VERSION) return
    await sql`drop table if exists search_fts`.execute(trx)
    await sql`drop table if exists search_unit`.execute(trx)
    await sql`
      create table search_unit (
        id integer primary key,
        workspace_id text not null,
        unit_id text not null,
        unit_kind text not null,
        revision_id text not null,
        item_id text not null,
        source_id text not null,
        title text not null,
        path text not null,
        chars integer not null,
        tokens integer not null,
        truncated integer not null,
        config_hash text not null,
        indexed_at integer not null
      )
    `.execute(trx)
    await sql`create unique index search_unit_key_uq on search_unit (workspace_id, unit_id)`.execute(trx)
    await sql`create index search_unit_item on search_unit (workspace_id, item_id)`.execute(trx)
    await sql`create index search_unit_revision on search_unit (workspace_id, revision_id)`.execute(trx)
    await sql`
      create virtual table search_fts using fts5(
        title, path, body, workspace_id unindexed,
        content = '', contentless_delete = 1, contentless_unindexed = 1,
        tokenize = ${sql.lit(FTS_TOKENIZE)}
      )
    `.execute(trx)
    await sql`pragma user_version = ${sql.raw(String(SEARCH_SCHEMA_VERSION))}`.execute(trx)
  })
}

/**
 * search.db 를 엽니다. create 가 false 이고 파일이 없으면 만들지 않고 null 을 돌려줍니다(읽기만 하는 부름은 파일을 만들지 않습니다).
 */
export async function openSearchDb(filePath: string, options: { create: boolean }): Promise<SearchHandle | null> {
  if (existsSync(filePath)) assertSqliteFile(filePath)
  else if (!options.create) return null
  const handle = await openSharedDatabase<SearchDatabase>(filePath)
  try {
    await ensureSchema(handle)
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}

/** 색인 단위 한 줄과 그 토큰을 지웁니다 */
export async function deleteUnitRows(trx: Transaction<SearchDatabase>, rowIds: readonly number[]): Promise<void> {
  for (const rowId of rowIds) {
    await sql`delete from search_fts where rowid = ${rowId}`.execute(trx)
    await trx.deleteFrom('search_unit').where('id', '=', rowId).execute()
  }
}

/**
 * FTS5 의 조각들을 하나로 합치고 빈 쪽을 파일에서 덜어 냅니다(다시 색인한 뒤에 부릅니다). 크기가 줄고 검색이 빨라집니다.
 * vacuum 은 트랜잭션 밖에서만 돌므로 쓰기 도우미를 거치지 않습니다. 다른 연결이 쓰는 중이라 못 하면 건너뜁니다
 * (크기만 덜 줄 뿐 색인의 내용은 같습니다).
 */
export async function optimizeFts(handle: SearchHandle): Promise<void> {
  await handle.write(async (trx) => {
    await sql`insert into search_fts(search_fts) values ('optimize')`.execute(trx)
  })
  try {
    await sql`vacuum`.execute(handle.db)
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    if (typeof code !== 'string' || !(code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'))) throw error
  }
}
