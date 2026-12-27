/**
 * 이주 0004 — 압축 파일에서 꺼낸 자료와, 파일 하나짜리 수집 경로.
 *
 *   archive_member   압축 파일에서 꺼낸 자료(item) 하나가 어느 압축 파일 자료에서, 안의 어떤 경로로 나왔는지.
 *                    꺼낸 자료의 item.key_kind 는 'archive', item_key 는 '<압축 파일의 경로 열쇠>!/<안의 경로 열쇠>' 입니다.
 *   source_scope     수집 경로가 뿌리 폴더 전체가 아니라 그 안의 파일 하나만 가리킬 때 그 범위.
 *                    줄이 있으면 그 수집 경로의 훑기는 언제나 이 범위 안에서만 합니다(부모 폴더 전체를 받지 않습니다).
 *
 * 형과 유일 조건의 규칙은 0001 과 같습니다(양쪽 방언에 있는 형, 표 밖의 유일 색인). 표의 뜻은 ../schema-archive.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0004-archive-scope'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('archive_member')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('parent_item_id', 'text', (col) => col.notNull())
    .addColumn('inner_path', 'text', (col) => col.notNull())
    .addColumn('depth', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('archive_member_uq').on('archive_member').columns(['workspace_id', 'item_id']).unique().execute()
  await db.schema.createIndex('archive_member_parent').on('archive_member').columns(['workspace_id', 'parent_item_id']).execute()

  await db.schema
    .createTable('source_scope')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('source_id', 'text', (col) => col.notNull())
    .addColumn('scope_path', 'text', (col) => col.notNull())
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('source_scope_uq').on('source_scope').columns(['workspace_id', 'source_id']).unique().execute()
}
