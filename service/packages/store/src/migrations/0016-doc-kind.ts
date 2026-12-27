/**
 * 이주 0016 — 문서 갈래와 프로젝트의 형식.
 *
 *   doc_look           문서에서 읽은 사실(첫 제목 · 절 수 · 안의 꼴 · 보낸 이의 도메인 · 마지막 커밋). 자료마다 한 줄. 지워도 다시 만듭니다
 *   project_doc_kind   (프로젝트, 자료, 갈래)마다 정한 것. 사용자의 답이라 다시 만들 수 없습니다
 *   project_space      프로젝트의 형식 · '확실한 것도 묻기' · 고친 갈래 이름. 줄이 없으면 처음 값
 *
 * 앞선 표는 고치지 않습니다. 형과 유일 조건의 규칙은 0001 과 같고, 표의 뜻은 ../schema-docs.ts 에 있습니다.
 *
 * doc_look.revision_id 에는 외래 열쇠를 걸지 않습니다. 묶음 되돌리기가 item_revision 의 줄을 지우므로(apps/server/src/retract.ts) 걸면 되돌리기가 막힙니다.
 * project_doc_kind 에 (workspace_id, project_id, state) 색인을 더하지 않습니다. SQLite 가 유일 색인 대신 그것을 고르면 문서마다 프로젝트의 줄을 모두 훑습니다.
 */
import { sql, type Kysely } from 'kysely'

export const name = '0016-doc-kind'

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('doc_look')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('revision_id', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('has_text', 'integer', (col) => col.notNull())
    .addColumn('title', 'text')
    .addColumn('sections', 'integer')
    .addColumn('spec', 'text')
    .addColumn('shape', 'text')
    .addColumn('mail_domain', 'text')
    .addColumn('committed_at', 'bigint')
    .addColumn('dated_head', 'text')
    .addColumn('looked_at', 'bigint', (col) => col.notNull())
    .execute()
  await db.schema.createIndex('doc_look_uq').on('doc_look').columns(['workspace_id', 'item_id']).unique().execute()

  await db.schema
    .createTable('project_doc_kind')
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('project_id', 'text', (col) => col.notNull().references('project.id'))
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('state', 'text', (col) => col.notNull())
    .addColumn('decided_by', 'text', (col) => col.notNull())
    .addColumn('clue', 'text', (col) => col.notNull())
    .addColumn('auto_at', 'bigint')
    .addColumn('change_id', 'text')
    .addColumn('decided_at', 'bigint', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .addColumn('prev_state', 'text')
    .addColumn('prev_by', 'text')
    .addColumn('prev_clue', 'text')
    .execute()
  await db.schema.createIndex('project_doc_kind_uq').on('project_doc_kind').columns(['project_id', 'item_id', 'kind']).unique().execute()
  // 한 프로젝트에서 문서 하나는 갈래 하나입니다.
  await db.schema.createIndex('project_doc_kind_yes_uq').on('project_doc_kind').columns(['project_id', 'item_id']).unique().where(sql.ref('state'), '=', sql.lit('yes')).execute()

  await db.schema
    .createTable('project_space')
    .addColumn('project_id', 'text', (col) => col.primaryKey().notNull().references('project.id'))
    .addColumn('workspace_id', 'text', (col) => col.notNull().references('workspace.id'))
    .addColumn('type', 'text', (col) => col.notNull())
    .addColumn('type_by', 'text', (col) => col.notNull())
    .addColumn('ask_all', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('kinds_json', 'text', (col) => col.notNull().defaultTo('{}'))
    .addColumn('updated_at', 'bigint', (col) => col.notNull())
    .addColumn('member_id', 'text')
    .execute()
}
