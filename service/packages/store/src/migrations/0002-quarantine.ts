/**
 * 이주 0002 — 격리 구역(비밀 값·민감정보 검사).
 *
 *   content_screening     내용(sha256) 하나를 어느 판의 규칙으로 검사했는지. 걸린 것이 없어도 한 줄 남습니다.
 *   content_finding       내용 하나에서 규칙 하나가 걸린 결과(건수, 가린 본보기와 줄 번호, 확신 정도). 내용이 같으면 한 번만 적습니다.
 *                         detector 는 찾은 주체입니다('rule'). 나중에 LLM 이 후보를 다시 본 결과는 다른 detector 로 같은 표에 얹습니다.
 *   quarantine_decision   자료에 내린 결정의 기록(덧붙이기만 합니다). 자료의 마지막 줄이 지금 결정입니다.
 *   source_rule_off       수집 경로에서 꺼 둔 규칙.
 *
 * 형과 유일 조건의 규칙은 0001 과 같습니다(양쪽 방언에 있는 형, 표 밖의 유일 색인). 표의 뜻은 ../schema-quarantine.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0002-quarantine'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('content_screening')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('sha256', 'text', (col) => col.notNull())
    .addColumn('rules_version', 'text', (col) => col.notNull())
    .addColumn('screened_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('content_screening_uq').on('content_screening').columns(['workspace_id', 'sha256']).unique().execute()

  await db.schema
    .createTable('content_finding')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('sha256', 'text', (col) => col.notNull())
    .addColumn('detector', 'text', (col) => col.notNull())
    .addColumn('rule_id', 'text', (col) => col.notNull())
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('hit_count', 'integer', (col) => col.notNull())
    .addColumn('distinct_count', 'integer', (col) => col.notNull())
    .addColumn('active', 'integer', (col) => col.notNull())
    .addColumn('confidence', 'text', (col) => col.notNull())
    .addColumn('samples_json', 'text', (col) => col.notNull())
    .addColumn('note', 'text')
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('content_finding_uq').on('content_finding').columns(['workspace_id', 'sha256', 'detector', 'rule_id']).unique().execute()

  await db.schema
    .createTable('quarantine_decision')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull().references('item.id'))
    .addColumn('seq', 'integer', (col) => col.notNull())
    .addColumn('decision', 'text', (col) => col.notNull())
    .addColumn('rule_ids_json', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text')
    .addColumn('decided_by_member_id', 'text', (col) => col.notNull())
    .addColumn('decided_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('quarantine_decision_uq').on('quarantine_decision').columns(['workspace_id', 'item_id', 'seq']).unique().execute()

  await db.schema
    .createTable('source_rule_off')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('source_id', 'text', (col) => col.notNull().references('source.id'))
    .addColumn('rule_id', 'text', (col) => col.notNull())
    .addColumn('off_by_member_id', 'text', (col) => col.notNull())
    .addColumn('off_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('source_rule_off_uq').on('source_rule_off').columns(['workspace_id', 'source_id', 'rule_id']).unique().execute()
}
