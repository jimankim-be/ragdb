/**
 * 이주 0015 — 디스크 정리의 지우기: 켜기 값 · 비우기 한 번 · 줄마다의 기록.
 *
 *   disk_cleanup_setting   지우기를 켠 값(작업 공간마다 한 줄. 줄이 없으면 꺼짐)
 *   disk_cleanup_run       비우기 한 번
 *   disk_cleanup_item      줄마다의 기록(무엇을 · 언제 · 어느 길로 · 건너뛴 것과 까닭). 찾은 줄은 다음 찾기 때 지워지므로 필요한 것을 베껴 둡니다
 *
 * 정리 기록은 지우지 않습니다(찾기를 다시 해도, 지우기를 꺼도 남습니다). 기록에는 경로가 남습니다 — 이 PC 의 장부입니다.
 * 0013 · 0014 는 고치지 않습니다. disk_finding.state 에 새 값(removed · changed · partial · unverified)이 들어가지만 열은 그대로 text 입니다.
 * 표의 뜻은 ../schema-disk.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0015-disk-cleanup'
export async function up(db: Kysely<unknown>): Promise<void> {
  // 지우기를 켠 값(작업 공간마다 한 줄). 줄이 없으면 꺼짐입니다.
  await db.schema
    .createTable('disk_cleanup_setting')
    .addColumn('workspace_id', 'text', (col) => col.primaryKey())
    .addColumn('enabled', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('changed_at', 'bigint', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .execute()
  // 비우기 한 번
  await db.schema
    .createTable('disk_cleanup_run')
    .addColumn('id', 'text', (col) => col.primaryKey())               // dcl_…
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('scan_id', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())              // 'running' | 'done' | 'stopped' | 'halted' | 'failed'
    .addColumn('error', 'text')
    .addColumn('planned_json', 'text', (col) => col.notNull())        // { purge: Sum, trash: Sum }
    .addColumn('totals_json', 'text')                                 // DiskCleanupTotals — 끝날 때 한 번(없으면 줄에서 센다)
    .addColumn('drives_json', 'text')                                 // DiskCleanupState.drives — 끝날 때 한 번
    .addColumn('started_at', 'bigint', (col) => col.notNull())
    .addColumn('finished_at', 'bigint')
    .addColumn('member_id', 'text')
    .execute()
  // 정리 기록은 작업 공간을 가리지 않고 새것부터 읽습니다.
  await db.schema.createIndex('disk_cleanup_run_started').on('disk_cleanup_run').columns(['started_at']).execute()
  await db.schema.createIndex('disk_cleanup_run_ws').on('disk_cleanup_run').columns(['workspace_id', 'started_at']).execute()
  // 줄마다의 기록. 찾은 줄(disk_finding)은 다음 찾기 때 지워지므로 여기에 필요한 것을 베껴 둡니다.
  await db.schema
    .createTable('disk_cleanup_item')
    .addColumn('run_id', 'text', (col) => col.notNull())
    .addColumn('no', 'integer', (col) => col.notNull())               // 이 비우기 안의 차례
    .addColumn('workspace_id', 'text', (col) => col.notNull())
    .addColumn('seq', 'integer', (col) => col.notNull())              // 그 찾기의 줄 번호
    .addColumn('root_key', 'text', (col) => col.notNull())
    .addColumn('root_path', 'text', (col) => col.notNull())
    .addColumn('rel_path', 'text', (col) => col.notNull())
    .addColumn('path_key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('entry_kind', 'text', (col) => col.notNull())          // 'file' | 'dir'
    .addColumn('rule', 'text', (col) => col.notNull())
    .addColumn('way', 'text', (col) => col.notNull())                 // 'purge' | 'trash'
    .addColumn('size_bytes', 'bigint')
    .addColumn('shared_bytes', 'bigint')                              // 폴더: 하드 링크 파일의 크기(찾을 때의 값)
    .addColumn('file_count', 'integer')
    .addColumn('mtime_ms', 'bigint')                                  // 파일: 찾을 때의 고친 날
    .addColumn('remake', 'text')
    .addColumn('repo_name', 'text')
    .addColumn('outcome', 'text', (col) => col.notNull())             // DISK_CLEANUP_OUTCOMES
    .addColumn('reason', 'text')                                      // DISK_CLEANUP_REASONS
    .addColumn('detail', 'text')                                      // 까닭 글에 끼울 짧은 값(오류 코드 · 남은 파일 수 · 지운 파일 수)
    .addColumn('started_at', 'bigint')
    .addColumn('finished_at', 'bigint')
    .addPrimaryKeyConstraint('disk_cleanup_item_pk', ['run_id', 'no'])
    .execute()
  await db.schema.createIndex('disk_cleanup_item_outcome').on('disk_cleanup_item').columns(['run_id', 'outcome', 'no']).execute()
}
