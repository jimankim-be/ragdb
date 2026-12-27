/**
 * 이주 0010 — 임베딩(뜻으로 찾기) 설정.
 *
 *   embedding_config   작업 공간마다 한 줄: 임베딩을 어디서 계산하는지(끔 · 이 PC의 Ollama · API 키의 임베딩 API),
 *                      모델, 밖으로 글이 나가는 연결이면 사용자가 승인한 대상과 때, 마지막 오류.
 *
 * API 키는 여기에 두지 않습니다(데이터 폴더의 `embedding-key` 파일).
 * 벡터도 여기에 두지 않습니다(데이터 폴더의 `vectors.db` — 지우고 다시 만들 수 있는 파생물).
 * 형과 유일 조건의 규칙은 0001 과 같습니다. 표의 뜻은 ../schema-embedding.ts.
 */
import type { Kysely } from 'kysely'

export const name = '0010-embedding'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('embedding_config')
    .addColumn('workspace_id', 'text', (col) => col.primaryKey().notNull().references('workspace.id'))
    .addColumn('provider', 'text', (col) => col.notNull())
    .addColumn('base_url', 'text')
    .addColumn('model', 'text')
    .addColumn('dims', 'integer')
    .addColumn('approved_target', 'text')
    .addColumn('approved_at', 'bigint')
    .addColumn('approved_by', 'text')
    .addColumn('last_error', 'text')
    .addColumn('last_error_at', 'bigint')
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .execute()
}
