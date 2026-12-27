/**
 * 이주 0009 — 저장소 이름 색인 · 문서 어긋남 · 메일.
 *
 *   code_name      받은 코드에서 뽑은 이름(함수·클래스·표·API 주소·설정 키·환경 변수) 한 줄. 파일에서 사라진 이름은 지우지 않고
 *                  gone_at 을 적어 둡니다('코드에서 마지막으로 보인 곳'을 말하기 위해).
 *   doc_mention    문서의 글에 적힌 이름 한 줄과 판정(present · gone · absent · unlinked).
 *   drift_scan     어느 자료의 어느 판까지 이름을 뽑았는지(같은 판을 두 번 읽지 않게).
 *   drift_ignore   사용자가 '무시'한 이름(문서 하나에서, 또는 doc_item_id '*' 로 모든 문서에서).
 *   doc_stale      문서의 날짜와, 그 문서가 가리키는 코드의 마지막 변경 날짜.
 *   mail_message   메일 한 통의 머리(보낸이·받는이·날짜·제목). 본문은 다른 자료처럼 읽어 낸 글에 있습니다.
 *
 * 모두 원본에서 다시 만들 수 있는 파생물입니다(drift_ignore 만 사용자의 결정). 형과 유일 조건의 규칙은 0001 과 같습니다.
 * 표의 뜻은 ../schema-drift.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0009-drift-mail'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('code_name')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('name_key', 'text', (col) => col.notNull())
    .addColumn('line', 'integer', (col) => col.notNull())
    .addColumn('seen_at', 'bigint', (col) => col.notNull())
    .addColumn('gone_at', 'bigint')
    .execute()
  await db.schema.createIndex('code_name_uq').on('code_name').columns(['workspace_id', 'item_id', 'kind', 'name_key']).unique().execute()
  await db.schema.createIndex('code_name_key').on('code_name').columns(['workspace_id', 'name_key']).execute()

  await db.schema
    .createTable('doc_mention')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text', (col) => col.notNull())
    .addColumn('seq', 'integer', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('name_key', 'text', (col) => col.notNull())
    .addColumn('line', 'integer', (col) => col.notNull())
    .addColumn('in_code', 'integer', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('confidence', 'text')
    .addColumn('evidence', 'text')
    .addColumn('ref_item_id', 'text')
    .addColumn('ref_line', 'integer')
    .addColumn('ref_gone_at', 'bigint')
    .addColumn('suggestion', 'text')
    .addColumn('decided_by', 'text', (col) => col.notNull())
    .addColumn('resolved_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('doc_mention_uq').on('doc_mention').columns(['workspace_id', 'item_id', 'seq']).unique().execute()
  await db.schema.createIndex('doc_mention_status').on('doc_mention').columns(['workspace_id', 'status']).execute()

  await db.schema
    .createTable('drift_scan')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text', (col) => col.notNull())
    .addColumn('role', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('scanned_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('drift_scan_uq').on('drift_scan').columns(['workspace_id', 'item_id', 'role']).unique().execute()

  await db.schema
    .createTable('drift_ignore')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('doc_item_id', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('name_key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('drift_ignore_uq').on('drift_ignore').columns(['workspace_id', 'doc_item_id', 'kind', 'name_key']).unique().execute()

  await db.schema
    .createTable('doc_stale')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('doc_at', 'bigint')
    .addColumn('doc_basis', 'text')
    .addColumn('code_at', 'bigint')
    .addColumn('code_basis', 'text')
    .addColumn('code_item_id', 'text')
    .addColumn('gap_days', 'integer')
    .addColumn('input_key', 'text')
    .addColumn('computed_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('doc_stale_uq').on('doc_stale').columns(['workspace_id', 'item_id']).unique().execute()

  await db.schema
    .createTable('mail_message')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text', (col) => col.notNull())
    .addColumn('message_id', 'text')
    .addColumn('in_reply_to', 'text')
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('from_text', 'text', (col) => col.notNull())
    .addColumn('to_text', 'text', (col) => col.notNull())
    .addColumn('cc_text', 'text', (col) => col.notNull())
    .addColumn('sent_at', 'bigint')
    .addColumn('attachment_count', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('mail_message_uq').on('mail_message').columns(['workspace_id', 'item_id']).unique().execute()
  await db.schema.createIndex('mail_message_sent').on('mail_message').columns(['workspace_id', 'sent_at']).execute()
}
