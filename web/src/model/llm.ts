import type { IsoDateTime } from './common'
import type {
  CategoryId,
  LlmConnectionId,
  MemberId,
  OutboxRequestId,
  RuleId,
  TransmissionId,
} from './ids'

/**
 * LLM 연동과 승인의 형식.
 * LLM 으로 나가는 모든 요청은 전송함에 먼저 놓이고, 사용자가 보고 승인한다.
 * LLM 이 꺼져 있으면 전송함·전송 기록은 비어 있다.
 */

/** 범위 등급. 숫자가 클수록 많이 나간다 */
export type ScopeGrade = 0 | 1 | 2 | 3 | 4

/**
 * 상시 규칙의 칸 상태 네 가지.
 *   always     묻지 않고 보낸다
 *   ask        그 등급이 처음 나갈 때 한 번 묻는다. 승인 카드에서 "앞으로 허용"을 권하고,
 *              사용자가 그것을 고르면 칸이 always 로 바뀐다. "이번만 승인"을 고르면 칸은 그대로다
 *   ask-every  나갈 때마다 묻는다. "앞으로 허용"을 권하지 않는다
 *   never      보내지 않는다
 */
export type SendPolicy = 'always' | 'ask' | 'ask-every' | 'never'

export const SEND_POLICY_LABEL: Record<SendPolicy, string> = {
  always: '항상 허용',
  ask: '처음 한 번 묻기',
  'ask-every': '매번 묻기',
  never: '절대 불가',
}

/** 칸 상태의 한 줄 설명(전송 규칙 격자의 말풍선·범례) */
export const SEND_POLICY_HELP: Record<SendPolicy, string> = {
  always: '묻지 않고 보냅니다. 보낸 것은 활동 기록에 남습니다.',
  ask: "처음 나갈 때 한 번 묻습니다. 승인하면서 '앞으로 허용'을 고르면 다시 묻지 않습니다.",
  'ask-every': '나갈 때마다 전송함에서 승인을 받습니다.',
  never: '어떤 요청에도 넣지 않습니다.',
}

/** 범위 등급 하나의 정의. 제품 정의다 */
export interface ScopeGradeDef {
  grade: ScopeGrade
  name: string
  what: string
  /** 전송 규칙 격자의 '전체 기본값' 줄의 처음 값 */
  defaultPolicy: SendPolicy
  /**
   * 이 등급의 요청을 승인할 때 "앞으로 허용"을 권하는가.
   * true 면 승인 카드의 추천 단추가 '승인하고 앞으로 허용'이다.
   */
  suggestAlways: boolean
}

/**
 * 등급별 처음 값: 통계(건수·분포)만 항상 허용, 나머지는 처음 한 번 묻고 그 자리에서 "앞으로 허용"을 권한다.
 *
 * 4등급(원본·그림)은 예외로 '매번 묻기'이고 "앞으로 허용"을 권하지 않는다.
 */
export const SCOPE_GRADES: readonly ScopeGradeDef[] = [
  {
    grade: 0,
    name: '통계',
    what: '건수·분포·카테고리 이름만',
    defaultPolicy: 'always',
    suggestAlways: false,
  },
  {
    grade: 1,
    name: '메타데이터',
    what: '파일명, 경로, 날짜, 보낸 사람 등 카드 내용',
    defaultPolicy: 'ask',
    suggestAlways: true,
  },
  { grade: 2, name: '앞부분', what: '제목과 본문 첫 500자', defaultPolicy: 'ask', suggestAlways: true },
  { grade: 3, name: '전문', what: '정리본 본문 전체', defaultPolicy: 'ask', suggestAlways: true },
  {
    grade: 4,
    name: '원본·그림',
    what: '원본 파일, 그림, 스캔 이미지',
    defaultPolicy: 'ask-every',
    suggestAlways: false,
  },
]

/**
 * 전송함의 승인 카드에서 고를 수 있는 것.
 *   approve-always  승인하고, 같은 등급은 앞으로 묻지 않는다(전체 기본값 줄의 그 등급 칸이 always 가 된다)
 *   approve-once    이번 요청만 승인한다(칸은 그대로)
 *   reject          거절한다(아무것도 나가지 않는다)
 *   later           전송함에 둔다
 */
export type OutboxApprovalChoice = 'approve-always' | 'approve-once' | 'reject' | 'later'

export const OUTBOX_APPROVAL_LABEL: Record<OutboxApprovalChoice, string> = {
  'approve-always': '승인하고 앞으로 허용',
  'approve-once': '이번만 승인',
  reject: '거절',
  later: '나중에',
}

export interface OutboxApprovalOption {
  choice: OutboxApprovalChoice
  label: string
  /** 추천 단추인가. 카드마다 많아야 하나 */
  recommended: boolean
}

/**
 * 어떤 등급의 요청이 지금 칸 상태(policy)에서 승인을 기다릴 때 카드에 내는 선택지.
 * "앞으로 허용"은 칸이 '처음 한 번 묻기'이고 그 등급이 권유 대상일 때만 나오며, 그때 추천 단추가 된다.
 * '매번 묻기' 칸에서는 '이번만 승인'이 추천이다.
 */
export function approvalOptionsFor(grade: ScopeGrade, policy: SendPolicy): OutboxApprovalOption[] {
  const def = SCOPE_GRADES.find((entry) => entry.grade === grade)
  const offerAlways = policy === 'ask' && def?.suggestAlways === true
  const choices: OutboxApprovalChoice[] = offerAlways
    ? ['approve-always', 'approve-once', 'reject', 'later']
    : ['approve-once', 'reject', 'later']
  return choices.map((choice, index) => ({
    choice,
    label: OUTBOX_APPROVAL_LABEL[choice],
    recommended: index === 0,
  }))
}

/** 전송 규칙 격자의 한 칸(카테고리 × 등급). categoryId 가 null 이면 '전체 기본값' 줄 */
export interface SendRuleCell {
  categoryId: CategoryId | null
  grade: ScopeGrade
  policy: SendPolicy
}

/** 보내지 않는 목록의 한 줄 */
export interface NeverSendEntry {
  kind: 'category' | 'folder' | 'sensitive' | 'quarantine'
  /** 화면에 보이는 말. 예: "폴더 'drive:/개인/'" */
  text: string
  categoryId: CategoryId | null
}

/** 연결 방식. push: 밀어 보내기 · pull: 가져가게 하기 */
export type LlmConnectionKind =
  | 'claude-pull' // Claude 구독 — 내 Claude 가 가져가게 하기(MCP)
  | 'chatgpt-signin' // ChatGPT 구독 — 플랜 사용량 로그인
  | 'chatgpt-pull' // ChatGPT·Codex 가 가져가게 하기(MCP)
  | 'api-key' // API 키
  | 'local-model' // 내 컴퓨터의 모델

export interface LlmConnection {
  id: LlmConnectionId
  kind: LlmConnectionKind
  direction: 'push' | 'pull'
  /** 요청 카드의 목적지 이름. 예: '내 Claude API' */
  label: string
  /** 누가 내나. 예: 'API 종량 요금', '구독 사용량' */
  paidBy: string
  /** 자료 취급 알림 */
  dataHandling: string
  ownerId: MemberId
}

/** 무엇을 하려는 요청인가 */
export type LlmPurpose =
  | 'classify' // 분류
  | 'summarize' // 요약
  | 'name-category' // 카테고리 이름 짓기
  | 'describe' // 설명서 문장
  | 'report' // 판정 보고의 서술 문장
  | 'answer-to-rule' // 자연어 답을 규칙으로
  | 'instruction' // 말로 시키는 정리
  | 'test-questions' // 시험 질문 만들기
  | 'read-image' // 그림·스캔 읽기

export const LLM_PURPOSE_LABEL: Record<LlmPurpose, string> = {
  classify: '분류',
  summarize: '요약',
  'name-category': '카테고리 이름 짓기',
  describe: '설명서 문장',
  report: '보고 문장',
  'answer-to-rule': '답을 규칙으로',
  instruction: '말로 시키는 정리',
  'test-questions': '시험 질문 만들기',
  'read-image': '그림·스캔 읽기',
}

/**
 * 전송함 요청의 상태. 화면의 세 탭과 짝을 이룬다.
 * 대기: pending, held-budget · 승인됨: approved, on-bench · 보낸 것: sent, done · 그 밖: rejected
 */
export type OutboxStatus =
  | 'pending' // 승인을 기다림
  | 'held-budget' // 예산을 넘어 멈춤
  | 'approved' // 승인됨(밀어 보내기: 곧 보냄)
  | 'on-bench' // 승인됨 · 작업대에서 내 Claude 를 기다림
  | 'sent' // 보냄, 결과를 기다림
  | 'done' // 결과가 제안으로 들어옴
  | 'rejected'

/** 단계적 정밀화 */
export interface OutboxStage {
  /** 1부터 */
  no: number
  grade: ScopeGrade
  /** 예: '파일명·경로·날짜만 보냄' */
  what: string
  itemCount: number
  tokens: number
  state: 'waiting' | 'current' | 'done'
  /** 끝난 단계의 결과. 예: '212건 중 171건 해결' */
  resultText: string | null
}

export interface OutboxRequest {
  id: OutboxRequestId
  purpose: LlmPurpose
  /** 카드 제목. 예: '분류 요청' */
  title: string
  /** 무엇이. 예: "'판단 보류' 212건의 파일명·경로·날짜(본문 없음)" */
  whatText: string
  itemCount: number
  grade: ScopeGrade
  /** 어디로 */
  connectionId: LlmConnectionId
  /** 얼마나 */
  tokensIn: number
  tokensOut: number
  /** 예상 비용(원) */
  costWon: number
  /** 받는 것. 예: '건별 카테고리 제안' */
  returnsText: string
  /**
   * 실제로 나가는 내용(지시문 포함, 글자 그대로). 가린 곳은 〔사람1〕〔전화1〕〔금액1〕처럼 적는다.
   * 대표 요청에만 길게 쓴다.
   */
  payload: string
  maskedCount: number
  /** 보내지 않는 목록이라 뺀 건수 */
  removedCount: number
  stages: OutboxStage[]
  status: OutboxStatus
  /** 승인 방식. 아직이면 null */
  approval: { how: 'direct' | 'once' | 'rule'; ruleId: RuleId | null } | null
  requestedBy: MemberId
  createdAt: IsoDateTime
}

/** 전송 기록 한 줄 */
export interface Transmission {
  id: TransmissionId
  at: IsoDateTime
  purpose: LlmPurpose
  itemCount: number
  grade: ScopeGrade
  connectionId: LlmConnectionId
  tokens: number
  costWon: number
  /** 예: '승인: 직접', "승인: 규칙 '사무실 임대 전문 허용'" */
  approvalText: string
  by: MemberId
  requestId: OutboxRequestId | null
  /** 펼치면 보이는 보낸 내용과 받은 내용 */
  sent: string
  received: string
}

/** 사용량과 예산 */
export interface LlmUsage {
  /** 이번 달 전송 횟수 */
  sends: number
  tokens: number
  costWon: number
  budgetWon: number
  /** 일부라도 LLM 으로 나간 자료 수 */
  itemsEverSent: number
  /** 한 번도 나가지 않은 자료 수 */
  itemsNeverSent: number
}
