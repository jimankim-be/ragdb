/**
 * 이주 0013 — 디스크 정리(보여 주기만 하는 판).
 *
 *   disk_scan      「비울 것 찾기」 한 번. 시작할 때 한 줄(running), 끝나면 통계와 한 번 셈한 값을 적습니다.
 *   disk_finding   찾은 줄(파일 하나 · 부품/빌드 폴더 하나). 살펴본 줄을 베껴 적습니다(살펴보기 번호에 기대지 않음).
 *                  파일 내용과 해시는 적지 않습니다. 똑같은 파일 묶음은 이 찾기 안에서만 뜻이 있는 번호로 적습니다.
 *   disk_dismiss   "비울 것이 아님"으로 뺀 자리. 다음 찾기에서 다시 올리지 않습니다.
 *
 * 있는 표는 고치지 않습니다(더하기만 합니다). 표의 뜻은 ../schema-disk.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0013-disk'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('disk_scan')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('error', 'text')
    .addColumn('stats_json', 'text')
    .addColumn('summary_json', 'text')
    .addColumn('started_at', 'bigint', (col) => col.notNull())
    .addColumn('finished_at', 'bigint')
    .addColumn('member_id', 'text')
    .execute()
  await db.schema.createIndex('disk_scan_ws').on('disk_scan').columns(['workspace_id', 'started_at']).execute()

  await db.schema
    .createTable('disk_finding')
    .addColumn('scan_id', 'text', (col) => col.notNull())
    .addColumn('seq', 'integer', (col) => col.notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('survey_id', 'text', (col) => col.notNull())
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('root_path', 'text', (col) => col.notNull())
    .addColumn('place_label', 'text', (col) => col.notNull())
    .addColumn('rel_path', 'text', (col) => col.notNull())
    .addColumn('path_key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('entry_kind', 'text', (col) => col.notNull())
    .addColumn('rule', 'text', (col) => col.notNull())
    .addColumn('state', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'bigint')
    .addColumn('shared_bytes', 'bigint')
    .addColumn('size_floor', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('file_count', 'integer')
    .addColumn('mtime_ms', 'bigint')
    .addColumn('detail', 'text')
    .addColumn('repo_no', 'integer')
    .addColumn('repo_name', 'text')
    .addColumn('repo_rel', 'text')
    .addColumn('repo_touched_ms', 'bigint')
    .addColumn('remake', 'text')
    .addColumn('dup_group', 'integer')
    .addColumn('keep_why', 'text')
    .addPrimaryKeyConstraint('disk_finding_pk', ['scan_id', 'seq'])
    .execute()
  await db.schema.createIndex('disk_finding_rule').on('disk_finding').columns(['scan_id', 'rule', 'state', 'size_bytes']).execute()
  await db.schema.createIndex('disk_finding_dup').on('disk_finding').columns(['scan_id', 'dup_group']).execute()
  await db.schema.createIndex('disk_finding_repo').on('disk_finding').columns(['scan_id', 'repo_no']).execute()
  await db.schema.createIndex('disk_finding_path').on('disk_finding').columns(['scan_id', 'root_key', 'path_key']).execute()

  await db.schema
    .createTable('disk_dismiss')
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('path_key', 'text', (col) => col.notNull())
    .addColumn('dismissed_at', 'bigint', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .addPrimaryKeyConstraint('disk_dismiss_pk', ['workspace_id', 'root_key', 'path_key'])
    .execute()
}
