/**
 * 이주 0006 — 분류(카테고리, 자료의 카테고리, 분류 상태, 질문).
 *
 *   category            카테고리. 작업 공간에 하나씩 있고 프로젝트는 보는 범위만 정합니다. kind: topic(주제) · repo(저장소 하나가 통째로).
 *                       stage: candidate(알아서 만든 후보) · confirmed(사람이 만들었거나 확인함). 합치면 merged_into_id 를 적고 지움 표시를 합니다.
 *   item_category       자료에 붙은 카테고리 한 줄과 그 근거(evidence_json). origin 은 붙인 주체(rule · auto · answer · manual),
 *                       confidence 는 confirmed(확정) · assumed(가정). 사람이 뗀 줄은 status 'removed' 로 남겨 규칙이 다시 붙이지 않게 합니다.
 *                       LLM 보강은 origin 'llm' 로 같은 표에 얹습니다.
 *   classify_state      자료마다 분류기가 마지막으로 본 결과: placed · unplaced(아직 자리 없음) · asked(질문함에 있음) · aside(정리 대상이 아닐 수 있음).
 *                       candidates_json 은 후보와 신호(찾은 주체 detector 포함), features_json 은 제목·자주 나오는 낱말(판이 같으면 다시 읽지 않음).
 *   classify_question   질문함의 물음 하나(같은 꼴의 자료 묶음). signature 가 꼴의 열쇠입니다.
 *
 * 분류 규칙은 0001 의 rule 표에 kind 'classify' 로 적습니다(새 표 없음).
 * 형과 유일 조건의 규칙은 0001 과 같습니다. 표의 뜻은 ../schema-classify.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0006-classify'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('category')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('stage', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('name_key', 'text', (col) => col.notNull())
    .addColumn('keywords_json', 'text', (col) => col.notNull())
    .addColumn('repo_id', 'text')
    .addColumn('origin', 'text', (col) => col.notNull())
    .addColumn('basis_json', 'text')
    .addColumn('merged_into_id', 'text')
    .addColumn('created_by', 'text')
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .addColumn('deleted_at', 'bigint')
    .execute()
  await db.schema.createIndex('category_workspace').on('category').columns(['workspace_id', 'deleted_at']).execute()
  await db.schema.createIndex('category_name').on('category').columns(['workspace_id', 'name_key']).execute()

  await db.schema
    .createTable('item_category')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull().references('item.id'))
    .addColumn('category_id', 'text', (col) => col.notNull().references('category.id'))
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('origin', 'text', (col) => col.notNull())
    .addColumn('confidence', 'text', (col) => col.notNull())
    .addColumn('evidence_json', 'text', (col) => col.notNull())
    .addColumn('ref_id', 'text')
    .addColumn('decided_by_member_id', 'text')
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('item_category_uq').on('item_category').columns(['item_id', 'category_id']).unique().execute()
  await db.schema.createIndex('item_category_category').on('item_category').columns(['workspace_id', 'category_id', 'status']).execute()
  await db.schema.createIndex('item_category_ref').on('item_category').columns(['workspace_id', 'ref_id']).execute()

  await db.schema
    .createTable('classify_state')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull().references('item.id'))
    .addColumn('revision_id', 'text')
    .addColumn('engine_version', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('aside_kind', 'text')
    .addColumn('aside_decision', 'text')
    .addColumn('signature', 'text')
    .addColumn('candidates_json', 'text', (col) => col.notNull())
    .addColumn('features_json', 'text')
    .addColumn('classified_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('classify_state_uq').on('classify_state').columns(['item_id']).unique().execute()
  await db.schema.createIndex('classify_state_status').on('classify_state').columns(['workspace_id', 'status']).execute()
  await db.schema.createIndex('classify_state_signature').on('classify_state').columns(['workspace_id', 'signature']).execute()

  await db.schema
    .createTable('classify_question')
    .addColumn('id', 'text', (col) => col.primaryKey().notNull())
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('signature', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) => col.notNull())
    .addColumn('suggestion_json', 'text', (col) => col.notNull())
    .addColumn('item_count', 'integer', (col) => col.notNull())
    .addColumn('answer_json', 'text')
    .addColumn('created_at', 'bigint', (col) => col.notNull())
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .addColumn('answered_at', 'bigint')
    .addColumn('answered_by_member_id', 'text')
    .execute()
  await db.schema.createIndex('classify_question_uq').on('classify_question').columns(['workspace_id', 'kind', 'signature']).unique().execute()
  await db.schema.createIndex('classify_question_status').on('classify_question').columns(['workspace_id', 'status']).execute()
}
