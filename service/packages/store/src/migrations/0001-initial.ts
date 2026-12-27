/**
 * 이주 0001 — 0층(소유), 1층(사실), project_item.
 *
 * 양쪽 방언에 있는 형만 씁니다(text, integer, bigint, real). 유일 조건은 표 밖의 유일 색인으로 만듭니다.
 *
 * 밀리초 시각(…_at, at, run_after, mtime_ms)과 바이트 크기(size_bytes)는 bigint 입니다. PostgreSQL 의 integer 는
 * 32비트라 밀리초 시각(약 1.8조)과 2GB 를 넘는 크기가 들어가지 않기 때문입니다. SQLite 에서는 bigint 도 INTEGER 친화형이라
 * 동작이 같습니다. PostgreSQL 은 bigint 와 count·sum 의 결과를 글자열로 돌려주므로, 읽은 값은 store 의 num() 으로
 * 숫자로 바꿔 씁니다(../sqlite.ts 의 설명). 깃발(0·1)·순번·횟수는 integer 그대로입니다.
 * 표와 열의 뜻은 ../schema.ts 에 적혀 있습니다. 이 파일과 schema.ts 는 함께 고칩니다
 * (시험 `schema.test.ts` 가 실제 장부의 열 이름과 씨앗 도우미가 넣는 줄을 대조합니다).
 *
 * item_location 표는 만들지 않습니다. 완전 동일 중복은 '지금 판이 같은 blob 을 가리키는 자료들'로 계산합니다.
 */
import { sql, type Kysely } from 'kysely'

type ColType = 'text' | 'integer' | 'bigint' | 'real'
/** [열 이름, 형, 'pk' | 'nn' | 'null', 참조('표.열') 선택] */
type Col = [name: string, type: ColType, flag: 'pk' | 'nn' | 'null', references?: string]

async function createTable(db: Kysely<unknown>, table: string, cols: Col[]): Promise<void> {
  let builder = db.schema.createTable(table)
  for (const [name, type, flag, references] of cols) {
    builder = builder.addColumn(name, type, (col) => {
      let c = col
      if (flag === 'pk') c = c.primaryKey().notNull()
      if (flag === 'nn') c = c.notNull()
      // 참조 조건은 지움을 막기만 합니다(연쇄 삭제 없음).
      if (references !== undefined) c = c.references(references)
      return c
    })
  }
  await builder.execute()
}

async function index(db: Kysely<unknown>, name: string, table: string, columns: string[], options: { unique?: boolean; whereNotNull?: string } = {}): Promise<void> {
  let builder = db.schema.createIndex(name).on(table).columns(columns)
  if (options.unique === true) builder = builder.unique()
  if (options.whereNotNull !== undefined) builder = builder.where(sql.ref(options.whereNotNull), 'is not', null)
  await builder.execute()
}

export const name = '0001-initial'

export async function up(db: Kysely<unknown>): Promise<void> {
  // ───────────── 0층 소유 ─────────────
  await createTable(db, 'workspace', [
    ['id', 'text', 'pk'],
    ['name', 'text', 'nn'],
    ['created_at', 'bigint', 'nn'],
  ])

  await createTable(db, 'member', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['name', 'text', 'nn'],
    ['email', 'text', 'nn'],
    ['created_at', 'bigint', 'nn'],
  ])
  await index(db, 'member_workspace', 'member', ['workspace_id'])

  await createTable(db, 'membership', [
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['member_id', 'text', 'nn', 'member.id'],
    ['role', 'text', 'nn'],
    ['joined_at', 'bigint', 'nn'],
  ])
  await index(db, 'membership_uq', 'membership', ['workspace_id', 'member_id'], { unique: true })

  await createTable(db, 'project', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['name', 'text', 'nn'],
    ['is_default', 'integer', 'nn'],
    ['created_by', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
  ])
  await index(db, 'project_workspace', 'project', ['workspace_id', 'created_at'])
  // 기본 프로젝트는 작업 공간에 하나뿐입니다.
  await db.schema
    .createIndex('project_default_uq')
    .on('project')
    .columns(['workspace_id'])
    .unique()
    .where(sql.ref('is_default'), '=', 1)
    .execute()

  await createTable(db, 'setting', [
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['scope_kind', 'text', 'nn'],
    ['scope_id', 'text', 'nn'],
    ['key', 'text', 'nn'],
    ['value_json', 'text', 'nn'],
    ['updated_by', 'text', 'null'],
    ['updated_at', 'bigint', 'nn'],
  ])
  await index(db, 'setting_uq', 'setting', ['workspace_id', 'scope_kind', 'scope_id', 'key'], { unique: true })

  // ───────────── 1층 사실 ─────────────
  await createTable(db, 'blob', [
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['sha256', 'text', 'nn'],
    ['size_bytes', 'bigint', 'nn'],
    ['storage', 'text', 'nn'],
    ['created_at', 'bigint', 'nn'],
  ])
  await index(db, 'blob_uq', 'blob', ['workspace_id', 'sha256'], { unique: true })

  await createTable(db, 'source', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['name', 'text', 'nn'],
    ['kind', 'text', 'nn'],
    ['method', 'text', 'nn'],
    ['provider', 'text', 'null'],
    ['root_path', 'text', 'null'],
    ['root_key', 'text', 'null'],
    ['storage_default', 'text', 'nn'],
    ['status', 'text', 'nn'],
    ['owner_member_id', 'text', 'nn'],
    ['added_at', 'bigint', 'nn'],
    ['last_received_at', 'bigint', 'null'],
    ['removed_at', 'bigint', 'null'],
  ])
  await index(db, 'source_workspace', 'source', ['workspace_id', 'added_at'])
  await index(db, 'source_root_key_uq', 'source', ['workspace_id', 'root_key'], { unique: true, whereNotNull: 'root_key' })

  await createTable(db, 'git_repo', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['source_id', 'text', 'nn', 'source.id'],
    ['rel_root', 'text', 'nn'],
    ['rel_root_key', 'text', 'nn'],
    ['name', 'text', 'nn'],
    ['provider', 'text', 'null'],
    ['remote_url', 'text', 'null'],
    ['base_branch', 'text', 'null'],
    ['branch', 'text', 'null'],
    ['head_commit', 'text', 'null'],
    ['last_commit_at', 'bigint', 'null'],
    ['depth', 'text', 'null'],
    ['detected_at', 'bigint', 'nn'],
    ['updated_at', 'bigint', 'nn'],
  ])
  await index(db, 'git_repo_uq', 'git_repo', ['source_id', 'rel_root_key'], { unique: true })
  await index(db, 'git_repo_workspace', 'git_repo', ['workspace_id'])

  await createTable(db, 'batch', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['source_id', 'text', 'nn', 'source.id'],
    ['no', 'integer', 'nn'],
    ['method', 'text', 'nn'],
    ['label', 'text', 'nn'],
    ['scope_path', 'text', 'null'],
    ['scope_key', 'text', 'null'],
    ['storage', 'text', 'nn'],
    ['scan_mode', 'text', 'null'],
    ['status', 'text', 'nn'],
    ['actor_type', 'text', 'nn'],
    ['actor_member_id', 'text', 'null'],
    ['git_branch', 'text', 'null'],
    ['git_head', 'text', 'null'],
    ['options_json', 'text', 'null'],
    ['started_at', 'bigint', 'nn'],
    ['finished_at', 'bigint', 'null'],
    ['paused_at', 'bigint', 'null'],
    ['reverted_at', 'bigint', 'null'],
  ])
  await index(db, 'batch_no_uq', 'batch', ['workspace_id', 'no'], { unique: true })
  await index(db, 'batch_source', 'batch', ['source_id', 'started_at'])
  await index(db, 'batch_status', 'batch', ['workspace_id', 'status'])

  await createTable(db, 'batch_entry', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['batch_id', 'text', 'nn', 'batch.id'],
    ['source_id', 'text', 'nn', 'source.id'],
    ['seq', 'integer', 'nn'],
    ['rel_path', 'text', 'nn'],
    ['path_key', 'text', 'nn'],
    ['is_dir', 'integer', 'nn'],
    ['size_bytes', 'bigint', 'null'],
    ['mtime_ms', 'bigint', 'null'],
    ['outcome', 'text', 'nn'],
    ['reason', 'text', 'null'],
    ['rule_id', 'text', 'null'],
    ['detail', 'text', 'null'],
    ['sha256', 'text', 'null'],
    ['blob_reused', 'integer', 'null'],
    ['storage', 'text', 'null'],
    ['repo_id', 'text', 'null'],
    ['git_tracked', 'integer', 'null'],
    ['git_blob_id', 'text', 'null'],
    ['item_id', 'text', 'null'],
    ['revision_id', 'text', 'null'],
    ['prev_revision_id', 'text', 'null'],
    ['decided_at', 'bigint', 'null'],
  ])
  await index(db, 'batch_entry_path_uq', 'batch_entry', ['batch_id', 'path_key'], { unique: true })
  // 집계용: 영수증(결과별·사유별 건수)과 '대기' 줄 집기.
  await index(db, 'batch_entry_outcome', 'batch_entry', ['batch_id', 'outcome', 'reason'])
  await index(db, 'batch_entry_seq', 'batch_entry', ['batch_id', 'outcome', 'seq'])
  await index(db, 'batch_entry_item', 'batch_entry', ['item_id'], { whereNotNull: 'item_id' })

  await createTable(db, 'item', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['source_id', 'text', 'nn', 'source.id'],
    ['key_kind', 'text', 'nn'],
    ['item_key', 'text', 'nn'],
    ['display_path', 'text', 'nn'],
    ['file_name', 'text', 'nn'],
    ['extension', 'text', 'nn'],
    ['kind', 'text', 'nn'],
    ['repo_id', 'text', 'null'],
    ['current_revision_id', 'text', 'null'],
    ['owner_member_id', 'text', 'nn'],
    ['visibility', 'text', 'nn'],
    ['secret_suspect', 'integer', 'nn'],
    ['sensitivity_decision', 'text', 'null'],
    ['quarantine_reason', 'text', 'null'],
    ['quarantined_at', 'bigint', 'null'],
    ['first_batch_id', 'text', 'nn'],
    ['received_at', 'bigint', 'nn'],
    ['vanished_at', 'bigint', 'null'],
    ['vanished_batch_id', 'text', 'null'],
    ['deleted_at', 'bigint', 'null'],
    ['updated_at', 'bigint', 'nn'],
  ])
  await index(db, 'item_key_uq', 'item', ['workspace_id', 'source_id', 'key_kind', 'item_key'], { unique: true })
  await index(db, 'item_received', 'item', ['workspace_id', 'received_at', 'id'])
  await index(db, 'item_source', 'item', ['source_id', 'item_key'])
  await index(db, 'item_repo', 'item', ['repo_id'], { whereNotNull: 'repo_id' })
  await index(db, 'item_current_revision', 'item', ['current_revision_id'], { whereNotNull: 'current_revision_id' })
  await index(db, 'item_quarantine', 'item', ['workspace_id', 'quarantine_reason'], { whereNotNull: 'quarantine_reason' })

  await createTable(db, 'item_revision', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['item_id', 'text', 'nn', 'item.id'],
    ['seq', 'integer', 'nn'],
    ['sha256', 'text', 'nn'],
    ['size_bytes', 'bigint', 'nn'],
    ['mtime_ms', 'bigint', 'null'],
    ['storage', 'text', 'nn'],
    ['batch_id', 'text', 'nn'],
    ['seen_at', 'bigint', 'nn'],
    ['git_tracked', 'integer', 'null'],
    ['git_blob_id', 'text', 'null'],
    ['git_commit', 'text', 'null'],
    ['git_path', 'text', 'null'],
    ['origin_abs_path', 'text', 'null'],
    ['recoverable', 'integer', 'nn'],
    ['secret_findings_json', 'text', 'null'],
  ])
  await index(db, 'item_revision_seq_uq', 'item_revision', ['item_id', 'seq'], { unique: true })
  // 완전 동일 중복 묶음(같은 blob 을 가리키는 판)과 읽기 결과 잇기.
  await index(db, 'item_revision_sha', 'item_revision', ['workspace_id', 'sha256'])
  await index(db, 'item_revision_batch', 'item_revision', ['batch_id'])

  await createTable(db, 'derivation', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['kind', 'text', 'nn'],
    ['input_key', 'text', 'nn'],
    ['unit_kind', 'text', 'null'],
    ['revision_id', 'text', 'null'],
    ['processor', 'text', 'nn'],
    ['processor_version', 'text', 'nn'],
    ['config_hash', 'text', 'nn'],
    ['grade', 'text', 'nn'],
    ['status', 'text', 'nn'],
    ['failure_reason', 'text', 'null'],
    ['failure_detail', 'text', 'null'],
    ['quality', 'text', 'null'],
    ['method', 'text', 'null'],
    ['chars', 'integer', 'null'],
    ['pages', 'integer', 'null'],
    ['output_path', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
    ['updated_at', 'bigint', 'nn'],
  ])
  await index(db, 'derivation_key_uq', 'derivation', ['workspace_id', 'kind', 'input_key', 'processor', 'processor_version', 'config_hash'], { unique: true })
  // 집계용: 읽기 진행·실패 이유별 건수, 색인 상태 대조.
  await index(db, 'derivation_status', 'derivation', ['workspace_id', 'kind', 'status', 'failure_reason'])
  await index(db, 'derivation_revision', 'derivation', ['revision_id'], { whereNotNull: 'revision_id' })

  await createTable(db, 'item_fact', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['item_id', 'text', 'nn', 'item.id'],
    ['revision_id', 'text', 'null'],
    ['field', 'text', 'nn'],
    ['value_json', 'text', 'nn'],
    ['origin', 'text', 'nn'],
    ['confidence', 'real', 'null'],
    ['note', 'text', 'null'],
    ['processor', 'text', 'null'],
    ['processor_version', 'text', 'null'],
    ['created_by', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
  ])
  await index(db, 'item_fact_item', 'item_fact', ['item_id', 'field'])

  await createTable(db, 'link', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['from_item_id', 'text', 'nn', 'item.id'],
    ['to_item_id', 'text', 'nn', 'item.id'],
    ['kind', 'text', 'nn'],
    ['basis', 'text', 'null'],
    ['found_by', 'text', 'nn'],
    ['to_revision_id', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
  ])
  await index(db, 'link_from', 'link', ['from_item_id', 'kind'])
  await index(db, 'link_to', 'link', ['to_item_id', 'kind'])

  await createTable(db, 'rule', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['scope_kind', 'text', 'nn'],
    ['scope_id', 'text', 'null'],
    ['key', 'text', 'null'],
    ['name', 'text', 'nn'],
    ['kind', 'text', 'nn'],
    ['spec_json', 'text', 'nn'],
    ['origin', 'text', 'nn'],
    ['enabled', 'integer', 'nn'],
    ['default_exclusion', 'integer', 'nn'],
    ['created_by', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
    ['updated_at', 'bigint', 'nn'],
  ])
  await index(db, 'rule_key_uq', 'rule', ['workspace_id', 'key'], { unique: true, whereNotNull: 'key' })
  await index(db, 'rule_workspace', 'rule', ['workspace_id', 'kind', 'enabled'])

  // 활동 기록: 참조 조건이 없습니다(자료를 지워도 남습니다).
  await createTable(db, 'activity', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn'],
    ['project_id', 'text', 'null'],
    ['at', 'bigint', 'nn'],
    ['actor_type', 'text', 'nn'],
    ['actor_member_id', 'text', 'null'],
    ['actor_ref', 'text', 'null'],
    ['kind', 'text', 'nn'],
    ['text', 'text', 'nn'],
    ['item_count', 'integer', 'nn'],
    ['undoable', 'integer', 'nn'],
    ['undone', 'integer', 'nn'],
    ['detail_json', 'text', 'null'],
    ['refs_json', 'text', 'nn'],
    ['outbound', 'integer', 'nn'],
    ['batch_id', 'text', 'null'],
    ['item_id', 'text', 'null'],
  ])
  await index(db, 'activity_at', 'activity', ['workspace_id', 'at', 'id'])
  await index(db, 'activity_kind', 'activity', ['workspace_id', 'kind', 'at'])

  await createTable(db, 'job', [
    ['id', 'text', 'pk'],
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['kind', 'text', 'nn'],
    ['payload_json', 'text', 'nn'],
    ['status', 'text', 'nn'],
    ['priority', 'integer', 'nn'],
    ['attempts', 'integer', 'nn'],
    ['max_attempts', 'integer', 'nn'],
    ['run_after', 'bigint', 'nn'],
    ['lease_owner', 'text', 'null'],
    ['lease_expires_at', 'bigint', 'null'],
    ['heartbeat_at', 'bigint', 'null'],
    ['batch_id', 'text', 'null'],
    ['dedupe_key', 'text', 'null'],
    ['executor', 'text', 'nn'],
    ['capability', 'text', 'null'],
    ['grade', 'text', 'nn'],
    ['timeout_ms', 'integer', 'nn'],
    ['error_kind', 'text', 'null'],
    ['error_message', 'text', 'null'],
    ['blocked_reason', 'text', 'null'],
    ['blocked_needs', 'text', 'null'],
    ['result_json', 'text', 'null'],
    ['created_at', 'bigint', 'nn'],
    ['updated_at', 'bigint', 'nn'],
    ['finished_at', 'bigint', 'null'],
  ])
  // 집기: 상태가 queued 인 것을 우선순위·실행 시각·만든 순서로.
  await index(db, 'job_lease', 'job', ['workspace_id', 'status', 'priority', 'run_after', 'id'])
  // 집계용: 묶음별 진행 세기, 만료된 빌림 찾기.
  await index(db, 'job_batch', 'job', ['batch_id', 'status'])
  await index(db, 'job_lease_expiry', 'job', ['status', 'lease_expires_at'])
  await index(db, 'job_dedupe_uq', 'job', ['workspace_id', 'dedupe_key'], { unique: true, whereNotNull: 'dedupe_key' })

  // ───────────── 2층 정리 ─────────────
  await createTable(db, 'project_item', [
    ['workspace_id', 'text', 'nn', 'workspace.id'],
    ['project_id', 'text', 'nn', 'project.id'],
    ['item_id', 'text', 'nn', 'item.id'],
    ['status', 'text', 'nn'],
    ['link_kind', 'text', 'nn'],
    ['link_ref_id', 'text', 'null'],
    ['linked_by_member_id', 'text', 'null'],
    ['linked_at', 'bigint', 'nn'],
    ['excluded_rule_id', 'text', 'null'],
    ['excluded_at', 'bigint', 'null'],
  ])
  await index(db, 'project_item_uq', 'project_item', ['project_id', 'item_id'], { unique: true })
  await index(db, 'project_item_item', 'project_item', ['item_id', 'status'])
  await index(db, 'project_item_status', 'project_item', ['workspace_id', 'project_id', 'status'])
}
