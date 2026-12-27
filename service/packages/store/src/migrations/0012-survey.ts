/**
 * 이주 0012 — 살펴보기(넣을 곳을 받기 전에 훑어 무더기로 나눈 결과).
 *
 *   survey         살펴보기 한 번. 시작할 때 한 줄(running), 끝나면 판단과 합계를 적습니다.
 *   survey_entry   살펴본 줄(파일 하나 · 안에 든 저장소 하나 · 내려가지 않은 폴더 하나). 이름·크기·고친 날·무더기만 적고,
 *                  파일 내용과 해시는 적지 않습니다. 받기로 넘긴 줄에는 그 묶음의 ID 가 붙습니다.
 *   survey_choice  이 곳의 지난 선택(무더기마다 받을지). 다음에 같은 곳을 살펴볼 때의 기본값입니다.
 *
 * 표의 뜻은 ../schema-survey.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0012-survey'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('survey')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('root_path', 'text', (col) => col.notNull())
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('place_kind', 'text', (col) => col.notNull())
    .addColumn('cloud', 'text')
    .addColumn('source_id', 'text')
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('verdict', 'text')
    .addColumn('verdict_reason', 'text')
    .addColumn('total_files', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('total_bytes', 'bigint', (col) => col.notNull().defaultTo(0))
    .addColumn('oldest_mtime_ms', 'bigint')
    .addColumn('truncated', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('error', 'text')
    .addColumn('started_at', 'bigint', (col) => col.notNull())
    .addColumn('finished_at', 'bigint')
    .addColumn('member_id', 'text')
    .execute()
  await db.schema.createIndex('survey_root').on('survey').columns(['workspace_id', 'root_key', 'started_at']).execute()

  await db.schema
    .createTable('survey_entry')
    .addColumn('survey_id', 'text', (col) => col.notNull().references('survey.id'))
    .addColumn('seq', 'integer', (col) => col.notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('rel_path', 'text', (col) => col.notNull())
    .addColumn('path_key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('extension', 'text', (col) => col.notNull())
    .addColumn('entry_kind', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'bigint')
    .addColumn('mtime_ms', 'bigint')
    .addColumn('type_group', 'text', (col) => col.notNull())
    .addColumn('bundle', 'text', (col) => col.notNull())
    .addColumn('why', 'text', (col) => col.notNull())
    .addColumn('why_detail', 'text')
    .addColumn('picked', 'integer')
    .addColumn('batch_id', 'text')
    .addPrimaryKeyConstraint('survey_entry_pk', ['survey_id', 'seq'])
    .execute()
  await db.schema.createIndex('survey_entry_bundle').on('survey_entry').columns(['survey_id', 'bundle', 'seq']).execute()
  await db.schema.createIndex('survey_entry_batch').on('survey_entry').columns(['workspace_id', 'batch_id']).execute()

  await db.schema
    .createTable('survey_choice')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('bundle', 'text', (col) => col.notNull())
    .addColumn('picked', 'integer', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .addPrimaryKeyConstraint('survey_choice_pk', ['workspace_id', 'root_key', 'bundle'])
    .execute()
}
