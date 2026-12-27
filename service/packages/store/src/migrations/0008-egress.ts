/**
 * 이주 0008 — 전송 기록(밖으로 나간 것의 기록).
 *
 *   egress_log   전송 관문(apps/server/src/egress.ts)을 지난 것 한 건에 한 줄. 내보낸 것과 막은 것을 모두 적습니다.
 *                나간 글 자체는 적지 않습니다(무엇이·언제·어디로·얼마나만).
 *
 * 형과 유일 조건의 규칙은 0001 과 같습니다. 표의 뜻은 ../schema-egress.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0008-egress'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('egress_log')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('at', 'bigint', (col) => col.notNull())
    .addColumn('channel', 'text', (col) => col.notNull())
    .addColumn('destination', 'text', (col) => col.notNull())
    .addColumn('action', 'text', (col) => col.notNull())
    .addColumn('outcome', 'text', (col) => col.notNull())
    .addColumn('reason', 'text')
    .addColumn('summary', 'text', (col) => col.notNull())
    .addColumn('item_count', 'integer', (col) => col.notNull())
    .addColumn('item_ids_json', 'text', (col) => col.notNull())
    .addColumn('chars', 'integer', (col) => col.notNull())
    .addColumn('request_json', 'text')
    .addColumn('decided_by', 'text', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .execute()
  await db.schema.createIndex('egress_log_at_ix').on('egress_log').columns(['workspace_id', 'at']).execute()
}
