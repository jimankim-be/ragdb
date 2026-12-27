/**
 * 저장소 이름 색인 · 문서 어긋남 · 메일의 표 형식(이주 0009-drift-mail). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { ItemId, RevisionId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 코드에서 뽑는 이름의 종류. file 은 표에 적지 않고 자료 표(item)의 경로로 봅니다 */
export type CodeNameKind = 'function' | 'class' | 'table' | 'api' | 'config' | 'env' | 'const'
/** 문서에 적힌 이름의 종류 */
export type MentionKind = 'file' | 'function' | 'class' | 'api' | 'config' | 'env'
/** present: 지금 코드에 있음 · gone: 전에는 있었는데 없어짐 · absent: 본 적이 없음 · unlinked: 받은 코드와 이어지지 않는 문서라 판정하지 않음 */
export type MentionStatus = 'present' | 'gone' | 'absent' | 'unlinked'

/** 코드 파일 하나에서 뽑은 이름 하나 */
export interface CodeNameTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 이 이름을 마지막으로 본 판 */
  revision_id: RevisionId
  kind: CodeNameKind
  /** 코드에 적힌 모양 */
  name: string
  /** 견줄 때 쓰는 모양(소문자, API 주소는 변수 자리를 하나로) */
  name_key: string
  /** 마지막으로 본 판에서의 줄 번호(1부터) */
  line: number
  /** 마지막으로 본 때 */
  seen_at: Millis
  /** 파일의 새 판에서 보이지 않게 된 때. 지금도 있으면 null */
  gone_at: Millis | null
}

/** 문서의 글에 적힌 이름 하나와 판정 */
export interface DocMentionTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  revision_id: RevisionId
  /** 문서 안에서의 차례(0부터) */
  seq: number
  kind: MentionKind
  name: string
  name_key: string
  /** 읽어 낸 글의 줄 번호(1부터) */
  line: number
  /** 코드 표시(백틱 · 코드 블록) 안에 적혀 있었나 */
  in_code: 0 | 1
  status: MentionStatus
  /** 어긋남 후보의 확신 정도: high | medium | low. 후보가 아니면 null */
  confidence: string | null
  /** 판정의 근거(사람이 읽는 한 줄) */
  evidence: string | null
  /** 코드에서 (마지막으로) 보인 파일 */
  ref_item_id: ItemId | null
  ref_line: number | null
  /** 그 파일에서 보이지 않게 된 때 */
  ref_gone_at: Millis | null
  /** 바뀐 이름일 수 있는 후보(예: 같은 파일 이름의 다른 경로) */
  suggestion: string | null
  /** 누가 판정했나: rule(규칙). 나중에 LLM 이 다시 보면 값이 달라집니다 */
  decided_by: string
  resolved_at: Millis
}

export interface DriftScanTable {
  workspace_id: WorkspaceId
  /** 자료 ID. role 이 epoch 이면 '*' */
  item_id: string
  revision_id: string
  /** code: 이름을 뽑음 · doc: 적힌 이름을 뽑음 · resolve: 문서의 이름을 코드와 견줌 · epoch: 코드의 이름이 마지막으로 바뀐 때(item_id '*') */
  role: 'code' | 'doc' | 'resolve' | 'epoch'
  /** 뽑는 규칙의 판. 규칙을 바꾸면 올려서 다시 뽑습니다 */
  version: number
  scanned_at: Millis
}

export interface DriftIgnoreTable {
  workspace_id: WorkspaceId
  /** 문서 자료 ID. 모든 문서에서 무시하면 '*' */
  doc_item_id: string
  /** 이름의 종류(MentionKind). '오래됐을 수 있음'을 무시한 줄은 'stale' */
  kind: string
  name_key: string
  name: string
  created_at: Millis
}

export interface DocStaleTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 문서의 날짜 */
  doc_at: Millis | null
  /** commit: 그 파일의 마지막 커밋 · mtime: 파일을 고친 시각 */
  doc_basis: string | null
  /** 문서가 가리키는 코드 가운데 가장 늦게 바뀐 것의 날짜 */
  code_at: Millis | null
  code_basis: string | null
  code_item_id: ItemId | null
  /** 코드가 문서보다 며칠 뒤인가(문서가 더 새것이면 0) */
  gap_days: number | null
  /** 이 값을 낸 재료(문서 판과 견준 코드 판들)의 표지. 달라지면 다시 계산합니다 */
  input_key: string | null
  computed_at: Millis
}

/** 메일 한 통의 머리. 주소는 적힌 그대로 둡니다 */
export interface MailMessageTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  revision_id: RevisionId
  message_id: string | null
  in_reply_to: string | null
  subject: string
  from_text: string
  to_text: string
  cc_text: string
  /** 보낸 때. 날짜를 읽지 못했으면 null */
  sent_at: Millis | null
  attachment_count: number
  created_at: Millis
  updated_at: Millis
}
