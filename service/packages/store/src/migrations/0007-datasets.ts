/**
 * 이주 0007 — 데이터세트(자료를 고르는 조건에 이름을 붙인 묶음)와 써 내기 기록.
 *
 *   dataset      이름 붙인 묶음. 자료 목록을 저장하지 않고 고르는 조건(recipe_json)을 저장합니다 — 자료가 늘면 묶음도 따라 늡니다.
 *   export_run   써 낸 기록(덧붙이기 전용). kind 'index' 는 .md 색인, 'dataset' 은 조각 jsonl.
 *
 * 형과 유일 조건의 규칙은 0001 과 같습니다. 표의 뜻은 ../schema-datasets.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0007-datasets'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('dataset')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('note', 'text', (col) => col.notNull())
    .addColumn('recipe_json', 'text', (col) => col.notNull())
    .addColumn('chunk_json', 'text', (col) => col.notNull())
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .addColumn('deleted_at', 'bigint')
    .execute()
  await db.schema.createIndex('dataset_ws').on('dataset').columns(['workspace_id', 'created_at']).execute()

  await db.schema
    .createTable('export_run')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('dataset_id', 'text')
    .addColumn('out_dir', 'text', (col) => col.notNull())
    .addColumn('at', 'bigint', (col) => col.notNull())
    .addColumn('summary_json', 'text', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('export_run_ws').on('export_run').columns(['workspace_id', 'kind', 'at']).execute()
}
