/**
 * 이주 0011 — LLM 연결(사용자가 자기 키로 쓰는 길).
 *
 *   llm_setting   작업 공간의 LLM 설정(쓸 곳, 모델). 키는 여기에 두지 않습니다 — 데이터 폴더의 파일(llm-keys.json)에만 있습니다.
 *   llm_consent   '이 종류는 다시 묻지 않기' — 종류마다 한 줄.
 *   llm_result    LLM 이 낸 제안(답 제안 · 이름 다듬기 · 한 줄 요약 · 고칠 문장). 근거 · 확신 정도 · 어느 모델인지와 함께 둡니다.
 *                 제안일 뿐이고, 받아들이는 것은 사람이 합니다. 지워도 다시 만들 수 있습니다.
 *   egress_log    토큰 수 칸을 더합니다(보내기 전 어림 · 실제 입력 · 실제 출력). LLM 호출이 아니면 null.
 *
 * 표의 뜻은 ../schema-llm.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0011-llm'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('llm_setting')
    .addColumn('workspace_id', 'text', (col) => col.primaryKey().notNull().references('workspace.id'))
    .addColumn('active_provider', 'text')
    .addColumn('anthropic_model', 'text')
    .addColumn('openai_model', 'text')
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .execute()

  await db.schema
    .createTable('llm_consent')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('granted_at', 'bigint', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .addPrimaryKeyConstraint('llm_consent_pk', ['workspace_id', 'kind'])
    .execute()

  await db.schema
    .createTable('llm_result')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('item_id', 'text')
    .addColumn('revision_id', 'text')
    .addColumn('provider', 'text', (col) => col.notNull())
    .addColumn('model', 'text', (col) => col.notNull())
    .addColumn('result_json', 'text', (col) => col.notNull())
    .addColumn('confidence', 'text')
    .addColumn('input_tokens', 'integer', (col) => col.notNull())
    .addColumn('output_tokens', 'integer', (col) => col.notNull())
    .addColumn('egress_id', 'text')
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addUniqueConstraint('llm_result_subject_uq', ['workspace_id', 'kind', 'subject'])
    .execute()

  await db.schema.alterTable('egress_log').addColumn('tokens_est', 'integer').execute()
  await db.schema.alterTable('egress_log').addColumn('tokens_in', 'integer').execute()
  await db.schema.alterTable('egress_log').addColumn('tokens_out', 'integer').execute()
}
