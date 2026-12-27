/**
 * 장부(workspace.db)의 표 형식 — kysely 가 읽는 형식입니다. 표와 열 이름의 원본은 이 파일과 migrations/0001-initial.ts 입니다.
 *
 * 약속
 *   - 모든 표에 workspace_id 가 있습니다(workspace 표는 id 가 그것입니다. schema_migration 은 장부의 관리용 표라 예외입니다).
 *   - ID 는 `<접두어>_<소문자 ULID>`, 시각은 UTC 밀리초 정수, 참·거짓은 0·1 정수, JSON 은 text 입니다.
 *   - 양쪽 방언(SQLite, PostgreSQL)에 있는 형만 씁니다: text, integer, real.
 *   - 유일 조건은 표 정의 안이 아니라 별도의 유일 색인입니다(나중에 표를 다시 만들지 않고 바꾸기 위해).
 *   - activity 는 다른 표를 참조 조건(FK) 없이 ID 로만 가리킵니다. 자료를 지워도 기록이 남습니다.
 *   - 값 이름은 화면 형식(@ragdb/contract 의 web-model)의 것을 씁니다.
 *
 * 층
 *   0층 소유    workspace · member · membership · project · setting
 *   1층 사실    blob · source · git_repo · batch · batch_entry · item · item_revision · derivation · item_fact · link · rule · activity · job
 *   2층 정리    project_item
 */
import type {
  ActivityId,
  ActivityKind,
  BatchEntryId,
  BatchId,
  Capability,
  DerivationId,
  DerivationKind,
  DerivationStatus,
  EntryOutcome,
  ExtractMethod,
  FactId,
  FieldOrigin,
  ItemId,
  ItemKeyKind,
  ItemKind,
  JobId,
  LedgerBatchStatus,
  LinkId,
  MemberId,
  MemberRole,
  ProductProjectId,
  ProjectItemStatus,
  ProjectLinkKind,
  QuarantineReason,
  ReadFailureReason,
  ReadQuality,
  RepoId,
  RevisionId,
  RuleId,
  RuleOrigin,
  ScanMode,
  SensitivityDecision,
  SourceId,
  SourceKind,
  SourceMethod,
  SourceStatus,
  StorageMode,
  Visibility,
  WorkspaceId,
} from '@ragdb/contract'
import type { ErrorKind, JobExecutor, JobStatus } from '@ragdb/core'
import type { ArchiveMemberTable, SourceScopeTable } from './schema-archive.ts'
import type { CodeNameTable, DocMentionTable, DocStaleTable, DriftIgnoreTable, DriftScanTable, MailMessageTable } from './schema-drift.ts'
import type { CategoryTable, ClassifyQuestionTable, ClassifyStateTable, ItemCategoryTable } from './schema-classify.ts'
import type { DatasetTable, ExportRunTable } from './schema-datasets.ts'
import type { DocLookTable, ProjectDocKindTable, ProjectSpaceTable } from './schema-docs.ts'
import type { EgressLogTable } from './schema-egress.ts'
import type { EmbeddingConfigTable } from './schema-embedding.ts'
import type { LlmConsentTable, LlmResultTable, LlmSettingTable } from './schema-llm.ts'
import type { SurveyChoiceTable, SurveyEntryTable, SurveyTable } from './schema-survey.ts'
import type { DiskCleanupItemTable, DiskCleanupRunTable, DiskCleanupSettingTable, DiskDismissTable, DiskFindingTable, DiskScanTable, DiskSizeRowTable } from './schema-disk.ts'
import type { ContentFindingTable, ContentScreeningTable, QuarantineDecisionTable, SourceRuleOffTable } from './schema-quarantine.ts'

/** 참·거짓. SQLite 에 불리언 형이 없어 0·1 정수로 둡니다 */
export type Bool = 0 | 1
/** UTC 밀리초 */
export type Millis = number

// ───────────────────────────── 0층 소유 ─────────────────────────────

export interface WorkspaceTable {
  id: WorkspaceId
  name: string
  created_at: Millis
}

export interface MemberTable {
  id: MemberId
  workspace_id: WorkspaceId
  name: string
  /** 로컬의 고정 소유자는 빈 글자 */
  email: string
  created_at: Millis
}

export interface MembershipTable {
  workspace_id: WorkspaceId
  member_id: MemberId
  role: MemberRole
  joined_at: Millis
}

export interface ProjectTable {
  id: ProductProjectId
  workspace_id: WorkspaceId
  name: string
  /** 첫 실행 때 만든 기본 프로젝트면 1. 작업 공간에 하나뿐입니다(유일 색인) */
  is_default: Bool
  created_by: MemberId | null
  created_at: Millis
}

export interface SettingTable {
  workspace_id: WorkspaceId
  /** 'workspace' | 'project' | 'member' */
  scope_kind: string
  /** 범위의 ID. 작업 공간 범위면 작업 공간 ID */
  scope_id: string
  key: string
  /** JSON. API 키 같은 비밀 값은 여기에 두지 않습니다 */
  value_json: string
  updated_by: MemberId | null
  updated_at: Millis
}

// ───────────────────────────── 1층 사실 ─────────────────────────────

/** 원본 덩어리. 열쇠는 (workspace_id, sha256). 완전 동일 중복의 범위는 작업 공간입니다 */
export interface BlobTable {
  workspace_id: WorkspaceId
  /** 소문자 16진수 64자 */
  sha256: string
  size_bytes: number
  /** copied: 보관소에 파일이 있음 · referenced: 위치만 기억. referenced → copied 로만 올립니다 */
  storage: StorageMode
  created_at: Millis
}

/** 수집 경로. 정체성은 id 이고 뿌리 경로는 고칠 수 있는 속성입니다 */
export interface SourceTable {
  id: SourceId
  workspace_id: WorkspaceId
  name: string
  kind: SourceKind
  method: SourceMethod
  /** 서비스 이름. 로컬 폴더면 null */
  provider: string | null
  /** 보여 줄 뿌리 경로(원래 모양, 구분자 /). 경로가 없는 수집 경로면 null */
  root_path: string | null
  /** 뿌리 열쇠(core 의 toRootKey). 비울 수 있고, 있으면 작업 공간 안에서 유일합니다 */
  root_key: string | null
  /** 보관 방식의 기본값(화면의 Source.storage) */
  storage_default: StorageMode
  status: SourceStatus
  owner_member_id: MemberId
  added_at: Millis
  last_received_at: Millis | null
  /** 수집 경로를 뗀 시각. 자료와 기록은 남습니다 */
  removed_at: Millis | null
}

/** 수집 경로 안에서 찾은 git 저장소. 열쇠는 (source_id, rel_root_key) */
export interface GitRepoTable {
  id: RepoId
  workspace_id: WorkspaceId
  source_id: SourceId
  /** 저장소 뿌리의 상대 경로(보여 줄 모양). 수집 경로의 뿌리가 저장소면 빈 글자 */
  rel_root: string
  /** rel_root 의 경로 열쇠 */
  rel_root_key: string
  /** 폴더 이름 */
  name: string
  /** 'github' | 'gitlab' | 'local' 등. 모르면 null */
  provider: string | null
  /** 원격 주소. `user:token@` 부분은 지우고 저장합니다 */
  remote_url: string | null
  /** 기준 가지(설정 값). 정하지 않았으면 null */
  base_branch: string | null
  /** 마지막으로 훑었을 때의 가지 */
  branch: string | null
  /** 마지막으로 훑었을 때의 HEAD 커밋 */
  head_commit: string | null
  last_commit_at: Millis | null
  /** 받는 깊이('card' | 'deep'). 정하지 않았으면 null */
  depth: string | null
  detected_at: Millis
  updated_at: Millis
}

/** 투입 묶음 */
export interface BatchTable {
  id: BatchId
  workspace_id: WorkspaceId
  source_id: SourceId
  /** 화면의 '묶음 #31'. 작업 공간 안에서 1부터 늘어납니다 */
  no: number
  method: SourceMethod
  /** 무엇을 넣었나. 예: 'library-docs/ 폴더' */
  label: string
  /** 범위의 상대 경로(보여 줄 모양). 비면(null) 수집 경로 전체 */
  scope_path: string | null
  /** 범위의 경로 열쇠. '사라짐' 판정은 이 범위 안에서만 합니다 */
  scope_key: string | null
  /** 이 묶음의 보관 방식 */
  storage: StorageMode
  scan_mode: ScanMode | null
  status: LedgerBatchStatus
  /** 누가 넣었나(화면의 Batch.by): 'member' | 'auto' | 'my-claude' */
  actor_type: 'member' | 'auto' | 'my-claude'
  actor_member_id: MemberId | null
  /** 수집 경로의 뿌리가 저장소일 때 그때의 가지와 HEAD. 저장소가 여럿이면 git_repo 에 저장소별로 적습니다 */
  git_branch: string | null
  git_head: string | null
  /** 받을 때의 선택(rehash, copyLimitBytes, mode 등). JSON */
  options_json: string | null
  started_at: Millis
  finished_at: Millis | null
  /** 잠시 멈춘 시각. 멈춘 묶음의 작업은 집지 않습니다 */
  paused_at: Millis | null
  /** 되돌린 시각(되돌리기 기능은 아직 없습니다. 자리만 둡니다) */
  reverted_at: Millis | null
}

/** 훑은 한 줄. 영수증과 깔때기 숫자는 저장하지 않고 이 표를 셉니다 */
export interface BatchEntryTable {
  id: BatchEntryId
  workspace_id: WorkspaceId
  batch_id: BatchId
  source_id: SourceId
  /** 묶음 안에서의 순서(0부터) */
  seq: number
  /** 상대 경로(보여 줄 모양) */
  rel_path: string
  /** 경로 열쇠. 묶음 안에서 유일합니다 */
  path_key: string
  /** 폴더 줄이면 1 (폴더 걷기에서 폴더 이름 규칙이나 .gitignore 에 걸린 폴더, 링크인 폴더) */
  is_dir: Bool
  size_bytes: number | null
  mtime_ms: number | null
  outcome: EntryOutcome
  /** 제외·받지 않음의 사유(ExcludeReason | NotReceivedReason) */
  reason: string | null
  /** 제외한 규칙 */
  rule_id: RuleId | null
  /** 사유에 덧붙이는 말(오류 글 등). 자료의 본문은 넣지 않습니다 */
  detail: string | null
  sha256: string | null
  /** 받았는데 blob 은 이미 있었으면 1 */
  blob_reused: Bool | null
  /** 이 줄을 어떻게 두었나 */
  storage: StorageMode | null
  repo_id: RepoId | null
  /** git 이 추적 중인 파일이면 1, 추적하지 않으면 0, git 목록이 아니면 null */
  git_tracked: Bool | null
  /** git 색인의 blob ID(ls-files -s) */
  git_blob_id: string | null
  /** 결과 자료 · 판 · 그 전의 판(되돌리기의 재료) */
  item_id: ItemId | null
  revision_id: RevisionId | null
  prev_revision_id: RevisionId | null
  decided_at: Millis | null
}

/** 자료. 정체성은 (workspace_id, source_id, key_kind, item_key) 이고 id 는 받을 때 정해 바꾸지 않습니다 */
export interface ItemTable {
  id: ItemId
  workspace_id: WorkspaceId
  source_id: SourceId
  /** 열쇠 종류. 첫 구현은 'path' */
  key_kind: ItemKeyKind
  /** 수집 경로 안의 식별 열쇠(path 면 경로 열쇠) */
  item_key: string
  /** 보여 줄 경로(원래 모양) */
  display_path: string
  file_name: string
  /** 확장자(점 없이, 소문자). 없으면 빈 글자 */
  extension: string
  /** 자료 종류(화면의 ItemKind). 예: 'document/pdf', 'code/code' */
  kind: ItemKind
  repo_id: RepoId | null
  /** 지금 판. 받기가 끝나기 전에는 null 일 수 있습니다 */
  current_revision_id: RevisionId | null
  owner_member_id: MemberId
  visibility: Visibility
  /** '비밀 의심' 표시(판정). 1 이면 낱말 색인에 넣지 않고 본문 발췌를 내지 않습니다 */
  secret_suspect: Bool
  /** 민감 자료에 내린 결정(화면의 ItemRow.sensitive). 판정이 없으면 null */
  sensitivity_decision: SensitivityDecision | null
  /** 격리 상태(화면의 ItemRow.quarantine). 격리 구역에 없으면 null */
  quarantine_reason: QuarantineReason | null
  quarantined_at: Millis | null
  first_batch_id: BatchId
  received_at: Millis
  /** '원본에서 사라짐'을 적은 시각과 그 묶음. 다시 나타나면 null 로 되돌립니다 */
  vanished_at: Millis | null
  vanished_batch_id: BatchId | null
  /** 지운 시각(두 단계 삭제의 자리) */
  deleted_at: Millis | null
  updated_at: Millis
}

/** 자료의 판. 내용이 바뀌면 같은 자료에 새 줄이 생깁니다 */
export interface ItemRevisionTable {
  id: RevisionId
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 자료 안에서의 순번(1부터) */
  seq: number
  sha256: string
  size_bytes: number
  /** 파일의 고친 시각 */
  mtime_ms: number | null
  /** 이 판을 어떻게 두었나 */
  storage: StorageMode
  batch_id: BatchId
  /** 이 판을 본 시각 */
  seen_at: Millis
  /** git 추적 여부와 색인의 blob ID(git 목록이 아니면 null) */
  git_tracked: Bool | null
  git_blob_id: string | null
  /** 추적 중이고 작업 트리의 내용이 색인과 같으면(깨끗하면) 그때의 커밋 */
  git_commit: string | null
  /** 저장소 안 경로(커밋 + 이 경로로 되살립니다) */
  git_path: string | null
  /** 위치만 기억한 판을 다시 얻는 길: 절대 경로 */
  origin_abs_path: string | null
  /** 0 이면 '되살릴 수 없음'(위치만 기억했고 커밋으로도 되살릴 수 없는 판). 복사한 판은 1 */
  recoverable: Bool
  /** '비밀 의심' 판정 결과(core 의 SecretFinding[]). 없으면 null */
  secret_findings_json: string | null
}

/**
 * 파생물 — 입력 + 처리기 + 판 + 설정 해시로 열쇠를 매긴 것.
 *   kind 'text'  읽어 낸 글. input_key = 원본의 sha256
 *   kind 'fts'   낱말 색인 단위. input_key = 단위 ID (종류가 revision 이면 자료 판 ID)
 */
export interface DerivationTable {
  id: DerivationId
  workspace_id: WorkspaceId
  kind: DerivationKind
  /** 입력의 열쇠(위 설명) */
  input_key: string
  /** fts 일 때 단위의 종류('revision'). text 면 null */
  unit_kind: string | null
  /** fts 일 때 부모 자료 판. text 면 null */
  revision_id: RevisionId | null
  processor: string
  processor_version: string
  /** 설정 해시(16진수) */
  config_hash: string
  /** 기능 등급 */
  grade: Capability
  status: DerivationStatus
  failure_reason: ReadFailureReason | null
  failure_detail: string | null
  quality: ReadQuality | null
  method: ExtractMethod | null
  chars: number | null
  pages: number | null
  /** 결과 파일의 상대 경로(데이터 폴더 기준, 구분자 /). 없으면 null */
  output_path: string | null
  created_at: Millis
  updated_at: Millis
}

/** 자료 카드의 필드 값 — 화면의 CardField 와 같은 모양 */
export interface ItemFactTable {
  id: FactId
  workspace_id: WorkspaceId
  item_id: ItemId
  revision_id: RevisionId | null
  field: string
  value_json: string
  origin: FieldOrigin
  confidence: number | null
  note: string | null
  processor: string | null
  processor_version: string | null
  created_by: MemberId | null
  created_at: Millis
}

/** 자료 사이의 연결 — 첨부·압축의 부모 자식, 버전, 문서가 가리키는 코드 */
export interface LinkTable {
  id: LinkId
  workspace_id: WorkspaceId
  from_item_id: ItemId
  to_item_id: ItemId
  kind: string
  basis: string | null
  found_by: string
  to_revision_id: RevisionId | null
  created_at: Millis
}

export interface RuleTable {
  id: RuleId
  workspace_id: WorkspaceId
  /** 'workspace' | 'project' */
  scope_kind: string
  scope_id: string | null
  /** 씨앗 규칙의 열쇠(예: 'default:vcs-dir'). 사용자가 만든 규칙은 null. 있으면 작업 공간 안에서 유일합니다 */
  key: string | null
  name: string
  /** 'exclusion' 등 */
  kind: string
  /** 규칙의 내용. kind 가 exclusion 이면 core 의 ExclusionRuleSpec */
  spec_json: string
  origin: RuleOrigin
  enabled: Bool
  /** 기본 제외 규칙 묶음에 속하면 1 */
  default_exclusion: Bool
  created_by: MemberId | null
  created_at: Millis
  updated_at: Millis
}

/** 활동 기록(덧붙이기 전용). 다른 표를 FK 없이 ID 로만 가리킵니다 */
export interface ActivityTable {
  id: ActivityId
  workspace_id: WorkspaceId
  project_id: ProductProjectId | null
  at: Millis
  /** 화면의 ActivityActor.type: 'member' | 'coordinator' | 'rule' | 'auto' | 'my-llm' */
  actor_type: 'member' | 'coordinator' | 'rule' | 'auto' | 'my-llm'
  actor_member_id: MemberId | null
  /** 주체가 가리키는 것(규칙이면 규칙 ID) */
  actor_ref: string | null
  kind: ActivityKind
  text: string
  item_count: number
  undoable: Bool
  undone: Bool
  /** { before, after } JSON. 없으면 null */
  detail_json: string | null
  /** 화면의 Activity.refs JSON */
  refs_json: string
  /** 자료가 밖으로 나간 일이면 1 */
  outbound: Bool
  batch_id: BatchId | null
  item_id: ItemId | null
}

/** 작업 대기열 */
export interface JobTable {
  id: JobId
  workspace_id: WorkspaceId
  kind: string
  payload_json: string
  status: JobStatus
  /** 큰 값이 먼저 */
  priority: number
  /** 지금까지 시도한 횟수 */
  attempts: number
  max_attempts: number
  /** 이 시각 전에는 집지 않습니다 */
  run_after: Millis
  lease_owner: string | null
  lease_expires_at: Millis | null
  heartbeat_at: Millis | null
  batch_id: BatchId | null
  /** 겹침 방지 키. 있으면 작업 공간 안에서 유일합니다 */
  dedupe_key: string | null
  executor: JobExecutor
  /** 필요한 능력 */
  capability: string | null
  grade: Capability
  timeout_ms: number
  error_kind: ErrorKind | null
  error_message: string | null
  blocked_reason: string | null
  blocked_needs: string | null
  result_json: string | null
  created_at: Millis
  updated_at: Millis
  finished_at: Millis | null
}

// ───────────────────────────── 2층 정리 ─────────────────────────────

/** 프로젝트와 자료의 연결. 자료 조회는 항상 이 표를 거칩니다(visibleItems) */
export interface ProjectItemTable {
  workspace_id: WorkspaceId
  project_id: ProductProjectId
  item_id: ItemId
  /** included: 포함 · excluded: 뺌 */
  status: ProjectItemStatus
  /** 연결 근거: batch(묶음이 넣음) · rule(규칙) · manual(사람) */
  link_kind: ProjectLinkKind
  /** 근거의 ID(묶음 ID, 규칙 ID). manual 이면 null */
  link_ref_id: string | null
  linked_by_member_id: MemberId | null
  linked_at: Millis
  /** 뺀 규칙과 시각 */
  excluded_rule_id: RuleId | null
  excluded_at: Millis | null
}

// ───────────────────────────── 관리용 ─────────────────────────────

export interface SchemaMigrationTable {
  name: string
  applied_at: Millis
}

export interface Database {
  workspace: WorkspaceTable
  member: MemberTable
  membership: MembershipTable
  project: ProjectTable
  setting: SettingTable
  blob: BlobTable
  source: SourceTable
  git_repo: GitRepoTable
  batch: BatchTable
  batch_entry: BatchEntryTable
  item: ItemTable
  item_revision: ItemRevisionTable
  derivation: DerivationTable
  item_fact: ItemFactTable
  link: LinkTable
  rule: RuleTable
  activity: ActivityTable
  job: JobTable
  project_item: ProjectItemTable
  content_screening: ContentScreeningTable
  content_finding: ContentFindingTable
  quarantine_decision: QuarantineDecisionTable
  source_rule_off: SourceRuleOffTable
  archive_member: ArchiveMemberTable
  source_scope: SourceScopeTable
  category: CategoryTable
  item_category: ItemCategoryTable
  classify_state: ClassifyStateTable
  classify_question: ClassifyQuestionTable
  dataset: DatasetTable
  export_run: ExportRunTable
  egress_log: EgressLogTable
  llm_setting: LlmSettingTable
  llm_consent: LlmConsentTable
  llm_result: LlmResultTable
  code_name: CodeNameTable
  doc_mention: DocMentionTable
  drift_scan: DriftScanTable
  drift_ignore: DriftIgnoreTable
  doc_stale: DocStaleTable
  mail_message: MailMessageTable
  embedding_config: EmbeddingConfigTable
  survey: SurveyTable
  survey_entry: SurveyEntryTable
  survey_choice: SurveyChoiceTable
  disk_scan: DiskScanTable
  disk_finding: DiskFindingTable
  disk_dismiss: DiskDismissTable
  disk_size_row: DiskSizeRowTable
  disk_cleanup_setting: DiskCleanupSettingTable
  disk_cleanup_run: DiskCleanupRunTable
  disk_cleanup_item: DiskCleanupItemTable
  doc_look: DocLookTable
  project_doc_kind: ProjectDocKindTable
  project_space: ProjectSpaceTable
  schema_migration: SchemaMigrationTable
}

/** 이주가 만드는 표 이름(관리용 표 제외). 시험이 실제 장부와 대조합니다 */
export const LEDGER_TABLES = [
  'workspace',
  'member',
  'membership',
  'project',
  'setting',
  'blob',
  'source',
  'git_repo',
  'batch',
  'batch_entry',
  'item',
  'item_revision',
  'derivation',
  'item_fact',
  'link',
  'rule',
  'activity',
  'job',
  'project_item',
  'content_screening',
  'content_finding',
  'quarantine_decision',
  'source_rule_off',
  'archive_member',
  'source_scope',
  'category',
  'item_category',
  'classify_state',
  'classify_question',
  'dataset',
  'export_run',
  'egress_log',
  'llm_setting',
  'llm_consent',
  'llm_result',
  'code_name',
  'doc_mention',
  'drift_scan',
  'drift_ignore',
  'doc_stale',
  'mail_message',
  'embedding_config',
  'survey',
  'survey_entry',
  'survey_choice',
  'disk_scan',
  'disk_finding',
  'disk_dismiss',
  'disk_size_row',
  'disk_cleanup_setting',
  'disk_cleanup_run',
  'disk_cleanup_item',
  'doc_look',
  'project_doc_kind',
  'project_space',
] as const satisfies ReadonlyArray<Exclude<keyof Database, 'schema_migration'>>
export type LedgerTableName = (typeof LEDGER_TABLES)[number]
