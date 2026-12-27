import type { IsoDate, IsoDateTime } from './common'
import type {
  ActivityId,
  BatchId,
  CategoryId,
  DatasetId,
  ItemId,
  MemberId,
  OutboxRequestId,
  RuleId,
} from './ids'

/**
 * 활동 기록과 구성원의 형식.
 */

// ───────────────────────────── 활동 기록 ─────────────────────────────

/** 누가 했나. 활동 기록의 주체 필터(코디네이터/사용자/규칙)와 짝을 이룬다 */
export type ActivityActor =
  | { type: 'member'; memberId: MemberId }
  | { type: 'coordinator' }
  /** 규칙이 한 일. 규칙을 만든 사람을 함께 적는다 */
  | { type: 'rule'; ruleId: RuleId; madeBy: MemberId | null }
  | { type: 'auto' } // 자동 수집
  | { type: 'my-llm'; memberId: MemberId } // 사용자의 LLM 이 MCP 로 와서 한 일

export type ActivityKind =
  | 'ingest' // 수집(묶음 영수증)
  | 'classify' // 분류
  | 'rule-apply' // 규칙 적용
  | 'category' // 카테고리 만들기·나누기·합치기·확정
  | 'answer' // 질문에 답함
  | 'edit' // 자료 카드를 손으로 고침
  | 'dataset-build' // 판 만들기
  | 'export' // 내보냄
  | 'llm-send' // LLM 전송
  | 'connect' // 데이터세트를 LLM 도구에 연결, 열람
  | 'view' // 열람(팀)
  | 'share' // 공유 구역에 내놓음(팀)
  | 'settings' // 설정 변경
  | 'revert' // 되돌리기

/**
 * 활동 기록 화면의 탭.
 * all 전체(되돌리기) · ingest 수집 · llm LLM 전송 · outbound 밖으로 나간 것
 */
export type ActivityTab = 'all' | 'ingest' | 'llm' | 'outbound'

export interface Activity {
  id: ActivityId
  at: IsoDateTime
  actor: ActivityActor
  kind: ActivityKind
  /** 한 줄. 예: "규칙 '견적→고객사별' 적용, 37건 이동" */
  text: string
  itemCount: number
  /** 되돌릴 수 있는지와 이미 되돌렸는지 */
  undoable: boolean
  undone: boolean
  /** 펼치면 보이는 이동 전후 */
  detail: { before: string; after: string } | null
  /** 이 줄이 가리키는 것(있는 것만) */
  refs: {
    batchId?: BatchId
    ruleId?: RuleId
    categoryId?: CategoryId
    datasetId?: DatasetId
    itemId?: ItemId
    requestId?: OutboxRequestId
  }
  /** 자료가 밖으로 나간 일인지("밖으로 나간 것" 탭) */
  outbound: boolean
}

// ───────────────────────────── 구성원 ─────────────────────────────

/** 네 가지 역할 */
export type MemberRole = 'owner' | 'admin' | 'uploader' | 'viewer'

export const MEMBER_ROLE_LABEL: Record<MemberRole, string> = {
  owner: '소유자',
  admin: '관리자',
  uploader: '올리는 사람',
  viewer: '조회하는 사람',
}

/** 역할 설명 표의 줄. 역할별 ○/× */
export interface RolePermission {
  key: 'upload' | 'manage-own' | 'reclassify-shared' | 'answer-questions' | 'datasets' | 'members'
  label: string
  allowed: Record<MemberRole, boolean>
}

export interface Member {
  id: MemberId
  name: string
  email: string
  role: MemberRole
  /** 혼자 쓸 때도 있는 사람인지. 소유자만 true */
  solo: boolean
  /** LLM 연결(LLM 은 각자 자기 것). 예: 'Claude 연결됨', '연결 안 함(LLM 없는 기능만 사용)' */
  llmText: string
  llmConnected: boolean
  /** 자기 자료 건수(개인 구역) */
  ownItems: number
  /** 열람할 수 있는 데이터세트 */
  datasetIds: DatasetId[]
  joinedAt: IsoDate
  /** 표에 덧붙는 말. 예: '자기 자료 2,140건' */
  note: string
}
