import type { SceneId } from '@/demo/state'
import type { Capability, LlmText } from './common'
import type { RuleCondition, StateEffect } from './coordinator'
import type {
  BatchId,
  DialogueId,
  OutboxRequestId,
  QuestionId,
  RuleId,
  SuggestionId,
} from './ids'

/**
 * 코디네이터 대화 대본의 형식.
 *
 * 코디네이터 대화는 미리 써 둔 대본을 단계별로 보여 준다.
 * 대본 하나 = 단계 여러 개. 단계 하나 = 메시지 여러 개 + (있으면) 고를 것.
 * 사용자가 고르면 그 선택지의 effects 가 반영되고 next 단계로 넘어간다.
 *
 * LLM·임베딩 스위치에 따라 글이 달라지는 곳은 LlmText({ off, on })로 쓴다.
 * 스위치에 따라 메시지 자체가 있고 없는 곳은 when 으로 쓴다.
 */

/** 이 메시지·선택지가 보이는 조건. 적지 않은 스위치는 상관없다는 뜻 */
export interface ShowWhen {
  llm?: 'off' | 'on'
  embedding?: 'off' | 'on'
  users?: 'solo' | 'team'
}

interface MessageBase {
  /** 대본 안에서 겹치지 않는 이름. 예: 'm1' */
  id: string
  when?: ShowWhen
}

/** 말풍선. from 이 user 면 사용자가 한 말 */
export interface TextMessage extends MessageBase {
  kind: 'text'
  from: 'coordinator' | 'user'
  text: LlmText
  /** 이 말을 만드는 데 필요한 것(기능 배지) */
  capability?: Capability
}

/** 대화 위쪽의 띠. 예: "지금은 LLM 없이 동작 중 — …" */
export interface NoticeMessage extends MessageBase {
  kind: 'notice'
  tone: 'info' | 'warn'
  text: string
  /** 띠에 붙는 단추. 예: '연결하기' */
  action?: { label: string; goto: string }
}

/** 판정 보고 카드. 숫자와 문장은 그 투입 묶음의 verdict 에서 읽는다 */
export interface VerdictReportMessage extends MessageBase {
  kind: 'verdict-report'
  batchId: BatchId
}

/** 대화 안의 질문 카드. 질문함의 카드와 같은 것 */
export interface QuestionMessage extends MessageBase {
  kind: 'question'
  questionId: QuestionId
}

/** 대화 안의 제안 카드 */
export interface SuggestionMessage extends MessageBase {
  kind: 'suggestion'
  suggestionId: SuggestionId
}

/** 실행 계획 카드 — 말로 시킨 일을 실행하기 전에 보여 주는 것 */
export interface PlanMessage extends MessageBase {
  kind: 'plan'
  /** 조건. 예: "2025년, '세무' 카테고리 + 본문에 '부가세·원천징수·연말정산' 포함" */
  conditions: RuleCondition[]
  /** 결과. 예: "새 카테고리 '2025 세무'에 148건" */
  resultText: string
  resultCount: number
  /** 영향. 예: "데이터세트 '회사 운영'에서 빠지지 않음(복사 아님, 추가 소속)" */
  impactText: string
  capability: Capability
}

/** 필터 조립기(LLM 없는 모드) — 같은 조건을 손으로 고르는 폼 */
export interface FilterBuilderMessage extends MessageBase {
  kind: 'filter-builder'
  conditions: RuleCondition[]
  resultCount: number
}

/** 전송함 요청 카드. 전송함의 카드와 같은 것 */
export interface OutboxMessage extends MessageBase {
  kind: 'outbox-request'
  requestId: OutboxRequestId
}

/** 진행 표시. 예: 단계 진행 보고, 받는 중 */
export interface ProgressMessage extends MessageBase {
  kind: 'progress'
  label: string
  done: number
  total: number
}

/** 답이 규칙이 됐다는 한 줄 */
export interface RuleCreatedMessage extends MessageBase {
  kind: 'rule-created'
  ruleId: RuleId
  /** 예: "앞으로 '도담상사'가 보낸 견적 첨부는 '고객사/도담상사'로 보냅니다." */
  text: string
}

/** 결과 요약과 바로가기 */
export interface ResultMessage extends MessageBase {
  kind: 'result'
  text: LlmText
  links: Array<{ label: string; goto: string }>
}

export type DialogueMessage =
  | TextMessage
  | NoticeMessage
  | VerdictReportMessage
  | QuestionMessage
  | SuggestionMessage
  | PlanMessage
  | FilterBuilderMessage
  | OutboxMessage
  | ProgressMessage
  | RuleCreatedMessage
  | ResultMessage

/** 단계에서 사용자가 고를 것 */
export interface DialogueChoice {
  id: string
  /** 단추 글. 예: '적용', '조건 고치기', '취소', '승인', '나중에' */
  label: string
  style: 'primary' | 'secondary' | 'quiet'
  /** 고르면 생기는 상태 변화 */
  effects: StateEffect[]
  /** 다음 단계. null 이면 대본이 끝난다 */
  next: string | null
  when?: ShowWhen
}

export interface DialogueStep {
  /** 대본 안에서 겹치지 않는 이름. 예: 's1' */
  id: string
  /** 단계 이름. 예: '판정 보고', '질문 1 — 민감정보' */
  title: string
  /**
   * 이 단계가 시작될 때 입력창에 미리 채워 두는 말(사용자가 보내면 단계가 진행된다).
   * 사용자가 말로 시키는 단계에만 쓴다.
   */
  userInput?: string
  messages: DialogueMessage[]
  /** 고를 것. 비어 있으면 '다음' 한 번으로 next 로 넘어간다 */
  choices: DialogueChoice[]
  /** choices 가 비어 있을 때의 다음 단계. null 이면 끝 */
  next: string | null
}

export interface DialogueScript {
  id: DialogueId
  /** 1~7 */
  no: number
  title: string
  /** 무엇을 보여 주려는 대본인가 */
  summary: string
  /** 눌러 볼 흐름의 번호. 해당 없으면 null */
  flow: 1 | 2 | 3 | 4 | 5 | null
  /** 대본에 붙이는 이름표 */
  ideas: string[]
  /** 이 대본이 뜻이 있는 장면 */
  scenes: SceneId[]
  /** LLM 이 연결돼 있어야만 뜻이 있는 대본인지. false 면 꺼진 상태로도 끝까지 간다 */
  needsLlm: boolean
  startStepId: string
  steps: DialogueStep[]
  /** 대본이 끝났을 때 달라져 있는 것(한 줄) */
  endState: string
}

/** 대본 목록의 한 줄(단계의 내용은 없다) */
export interface DialoguePlan {
  id: DialogueId
  no: number
  title: string
  summary: string
  flow: DialogueScript['flow']
  ideas: string[]
  scenes: SceneId[]
  needsLlm: boolean
  /** 이 대본이 다뤄야 하는 것(질문, 제안, 전송함 요청, 규칙의 ID) */
  uses: string[]
  /** 대본을 담는 파일 이름 */
  file: string
}
