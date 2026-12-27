/**
 * 문서 갈래와 프로젝트 형식의 표 형식(이주 0016-doc-kind). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { DocKindChangeId, ItemId, MemberId, ProductProjectId, RevisionId, v1, WorkspaceId } from '@ragdb/contract'

type Bool = 0 | 1
type Millis = number

/**
 * 문서에서 읽은 사실. 자료마다 한 줄이고 프로젝트와 상관없습니다. 단서와 갈래는 적지 않습니다(읽을 때 셈합니다).
 * title · shape 는 본문에서 나온 것이라, 본문을 내보여도 되는 자료(bodyVisibleItems)일 때만 내보입니다.
 */
export interface DocLookTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 읽은 판. 지금 판과 다르면 다시 읽습니다 */
  revision_id: RevisionId
  /** 읽는 규칙의 판 */
  version: number
  /** 읽어 낸 글이 있었나. 0 인데 글이 생기면 다시 읽습니다 */
  has_text: Bool
  /** 첫 제목 한 줄(그림 · 링크 주소 · HTML 을 뗀 글자, 120자). 제목이 없으면 null */
  title: string | null
  /** 절 수. 셀 수 없는 꼴이면 null */
  sections: number | null
  /** 명세 파일이면 그 꼴. 부품으로 딸려 온 자리(vendor · tests …)의 것은 null 로 적습니다 */
  spec: v1.DocSpec | null
  shape: v1.DocShape | null
  /** 메일 첨부면 보낸이의 도메인(소문자), 읽지 못했으면 빈 글. 첨부가 아니면 null. 안팎은 적지 않고 그때그때 셈합니다 */
  mail_domain: string | null
  /** 이 파일의 마지막 커밋. 저장소 밖이거나 커밋에 없으면 null */
  committed_at: Millis | null
  /** committed_at 을 물었을 때의 HEAD. 저장소의 지금 HEAD 와 다르면 다시 묻습니다. 묻지 않았으면 null */
  dated_head: string | null
  looked_at: Millis
}

/** (프로젝트, 자료, 갈래)마다 정한 것 */
export interface ProjectDocKindTable {
  workspace_id: WorkspaceId
  project_id: ProductProjectId
  item_id: ItemId
  /** 갈래의 열쇠, 또는 other(갈래 두지 않음) */
  kind: v1.DocKindValue
  /** yes: 이 갈래 · no: 이 갈래가 아님. yes 는 문서마다 하나뿐입니다(유일 색인) */
  state: 'yes' | 'no'
  /** rule: 확실해서 알아서 나눔 · member: 사람이 정함 */
  decided_by: 'rule' | 'member'
  clue: v1.DocClue
  /** 알아서 나눈 때. 사람이 뒤집어도 지우지 않습니다('한 일 보기'의 줄) */
  auto_at: Millis | null
  /** 마지막으로 바꾼 일. 알아서 나눴거나 되돌린 뒤면 null */
  change_id: DocKindChangeId | null
  decided_at: Millis
  member_id: MemberId | null
  /** 그 일 바로 앞의 값. 없던 줄이면 셋 다 null 이고, 되돌리면 줄을 지웁니다 */
  prev_state: 'yes' | 'no' | null
  prev_by: 'rule' | 'member' | null
  prev_clue: v1.DocClue | null
}

/** 프로젝트의 형식. 줄이 없으면 처음 값이고, 줄이 생긴 뒤에는 형식이 저절로 바뀌지 않습니다 */
export interface ProjectSpaceTable {
  project_id: ProductProjectId
  workspace_id: WorkspaceId
  type: v1.ProjectTypeKey
  /** rule: 저장소가 있는지로 정함 · member: 사용자가 고름 */
  type_by: 'rule' | 'member'
  /** 확실한 것도 묻기 */
  ask_all: Bool
  /** { "flow": { "name": "업무 흐름" }, "terms": { "notNeeded": true } } */
  kinds_json: string
  updated_at: Millis
  member_id: MemberId | null
}
