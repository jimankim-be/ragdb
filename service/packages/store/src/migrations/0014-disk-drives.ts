/**
 * 이주 0014 — 디스크 정리가 넣기의 살펴보기와 끊기고 드라이브를 직접 훑게 되면서 바뀌는 표.
 *
 *   disk_finding.place_kind   그 줄이 다운로드 · 바탕 화면 · 문서 가운데 어디에 있는지('downloads' | 'desktop' | 'documents' | null)
 *   disk_size_row             「크기와 나이로 보기」의 줄(큰 파일 · 오래된 큰 파일 · 화면 갈무리 · 큰 폴더). 찾기와 함께 태어나고 함께 지워집니다.
 *
 * 옛 방식(살펴본 곳 바탕)의 결과 줄은 지웁니다 — 다시 찾으면 되는 값입니다. "비울 것이 아님"으로 뺀 자리(disk_dismiss)는 남깁니다.
 * 0013 은 고치지 않습니다. 표의 뜻은 ../schema-disk.ts.
 */
import { sql, type Kysely } from 'kysely'

export const name = '0014-disk-drives'

export async function up(db: Kysely<unknown>): Promise<void> {
  // 옛 방식(살펴본 곳 바탕)의 결과는 새 화면이 읽지 못합니다. 다시 찾으면 되는 값이라 지웁니다. 뺀 자리(disk_dismiss)는 남깁니다.
  await sql`delete from disk_finding`.execute(db)
  await sql`delete from disk_scan`.execute(db)
  await db.schema.alterTable('disk_finding').addColumn('place_kind', 'text').execute()
  await db.schema
    .createTable('disk_size_row')
    .addColumn('scan_id', 'text', (col) => col.notNull())
    .addColumn('tab', 'text', (col) => col.notNull())            // 'big' | 'old' | 'shots' | 'folders'
    .addColumn('no', 'integer', (col) => col.notNull())           // 갈래 안의 번호(모든 드라이브의 담은 줄을 합쳐 큰 것부터, 0 부터)
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('drive_id', 'text', (col) => col.notNull())
    .addColumn('drive_label', 'text', (col) => col.notNull())
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('root_path', 'text', (col) => col.notNull())
    .addColumn('rel_path', 'text', (col) => col.notNull())
    .addColumn('path_key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('entry_kind', 'text', (col) => col.notNull())      // 'file' | 'dir'
    .addColumn('size_bytes', 'bigint')
    .addColumn('size_floor', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('file_count', 'integer')                           // 폴더만
    .addColumn('mtime_ms', 'bigint')                              // 파일만
    .addColumn('area', 'text')                                    // 파일 · 폴더 모두: 'app-data' | 'tool-home' | 'cache' | 'program' | 'other-user' | null
    .addPrimaryKeyConstraint('disk_size_row_pk', ['scan_id', 'tab', 'no'])
    .execute()
  await db.schema.createIndex('disk_size_row_drive').on('disk_size_row').columns(['scan_id', 'tab', 'drive_id', 'no']).execute()
}
