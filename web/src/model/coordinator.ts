import type { Capability, IsoDate, IsoDateTime, LlmText } from './common'
import type {
  AssumptionId,
  BatchId,
  CategoryId,
  DatasetId,
  ItemId,
  MemberId,
  OutboxRequestId,
  QuestionId,
  RuleId,
  SuggestionId,
  WorkProjectId,
} from './ids'
import type { DecidedBy, SensitivityDecision } from './item'
import type { OutboxStatus, ScopeGrade, SendPolicy } from './llm'
import type { SceneCountKey } from './scene'

/**
 * 코디네이터가 사용자에게 건네는 것들의 형식.
 *   Rule        규칙 — 답이 규칙이 된다, 기본 제외 규칙
 *   Assumption  가정 — 묻지 않고 넘어간 판단
 *   QuestionCard 질문 카드 — 답이 필요한 것
 *   Suggestion  제안 — 답하지 않아도 되는 것
 */

// ───────────────────────────── 규칙 ─────────────────────────────

/** 조건이 보는 것 */
export type RuleField =
  | 'sender' // 보낸 사람
  | 'sender-domain'
  | 'path' // 경로
  | 'file-name'
  | 'extension'
  | 'keyword' // 본문·제목의 낱말
  | 'period' // 자료의 날짜
  | 'kind' // 자료 종류
  | 'source' // 수집 경로
  | 'category'
  | 'project'
  | 'sensitive-type'
  | 'size'

export type RuleOp = 'is' | 'is-not' | 'contains' | 'matches' | 'before' | 'after' | 'in'

/** 조건 한 줄. 규칙 하나의 조건들은 모두 맞아야 한다(그리고) */
export interface RuleCondition {
  field: RuleField
  op: RuleOp
  value: string | string[]
  /** 화면에 그대로 보이는 말. 예: "보낸 사람이 '도담상사'" */
  text: string
}

/** 규칙이 하는 일 */
export type RuleAction =
  | { type: 'set-category'; categoryId: CategoryId }
  | { type: 'set-project'; projectId: WorkProjectId }
  | { type: 'exclude' } // 정리에서 뺌
  | { type: 'mark-sensitive'; decision: SensitivityDecision }
  | { type: 'quarantine' }
  /** 자료를 옮기지 않고 이름표(묶음)를 하나 더한다. 예: '2025 세무'. 원래 카테고리는 그대로다 */
  | { type: 'add-label'; label: string }
  | { type: 'never-send' } // LLM 으로 보내지 않음

/** 규칙을 누가 만들었나 */
export type RuleOrigin = 'default' | 'answer' | 'user' | 'llm'

export const RULE_ORIGIN_LABEL: Record<RuleOrigin, string> = {
  default: '기본 규칙',
  answer: '질문의 답에서',
  user: '직접 만듦',
  llm: 'LLM 이 답을 규칙으로 바꿈',
}

export interface Rule {
  id: RuleId
  /**
   * 한 줄 이름. 예: '견적→고객사별'.
   * 후보에서 올라온 카테고리를 가리키는 규칙은 그 이름이 LLM 스위치에 따라 달라 on 이 따로 있다
   * (예: off '…→임대차·보증금', on '…→사무실 임대'). 화면은 pickByLlm 으로 고른다.
   */
  name: LlmText
  conditions: RuleCondition[]
  action: RuleAction
  /** 화면에 보이는 동작 문장. 예: "'고객사/도담상사'로 보냅니다". 이름처럼 LLM 스위치에 따라 다를 수 있다 */
  actionText: LlmText
  appliedCount: number
  origin: RuleOrigin
  /** 답에서 나온 규칙이면 그 질문 */
  originQuestionId: QuestionId | null
  createdAt: IsoDate
  createdBy: MemberId | null
  enabled: boolean
  /** 기본 제외 규칙 묶음에 속하는지 */
  defaultExclusion: boolean
  /**
   * Rule 은 동작이 하나뿐이고 조건은 모두 '그리고'다. "고객사 이름에 따라 그 고객사 카테고리로"처럼
   * 갈래가 있거나 "이 폴더이거나 이 보낸 곳"처럼 '또는'인 규칙은 갈래를 여기에 적는다.
   * 이때 action 에는 첫 갈래의 동작을 넣어 둔다.
   */
  branches?: RuleBranch[]
  /**
   * true 면 처음에는 규칙집에 없다. 질문에 답하거나 제안을 받아들여 enable-rule 효과가 반영되면 나타난다.
   * (enabled 가 false 인 것과 다르다 — enabled 는 사용자가 끈 규칙이다.)
   */
  createdByEffect: boolean
}

/** 조건에 따라 동작이 갈리는 규칙의 한 갈래 */
export interface RuleBranch {
  condition: RuleCondition
  action: RuleAction
  /** 화면에 보이는 동작 문장 */
  actionText: LlmText
}

// ───────────────────────────── 가정 ─────────────────────────────

export interface Assumption {
  id: AssumptionId
  /** 예: "2024-03 폴더의 스캔 PDF 12건을 '영수증'으로 가정" */
  text: string
  /** 예: '같은 폴더의 다른 9건이 영수증' */
  basis: string
  decidedBy: DecidedBy
  itemCount: number
  /** 대표 자료 몇 건 */
  sampleItemIds: ItemId[]
  categoryId: CategoryId | null
  /** 영향이 큰 가정인지("영향이 큰 것만 보기") */
  highImpact: boolean
  status: 'open' | 'accepted' | 'rejected'
  madeAt: IsoDate
}

// ───────────────────────────── 질문 카드 ─────────────────────────────

/**
 * 질문의 유형.
 * mandatory-* 는 "줄이지 않는 질문": 질문 강도(하루 한도)와 무관하게 반드시 묻고 '알아서 정해'가 없다.
 * 화면에 보일 묶음과 까닭은 아래 ALWAYS_ASKED_QUESTIONS.
 */
export type QuestionKind =
  | 'group-choice' // 묶음 질문: N건을 어디에 둘까
  | 'sample-confirm' // 대표 표본만 묻고 전파
  | 'which-project' // 어느 프로젝트의 자료인가
  | 'glossary' // 이 말이 무엇을 가리키나
  | 'version-canonical' // 어느 것이 정본인가
  | 'rule-conflict' // 규칙끼리 부딪힘
  | 'share-review' // 공유 구역에 내놓기 전 검토
  | 'mandatory-sensitive' // 민감정보 발견
  | 'mandatory-exclude' // 자료 제외·삭제
  | 'mandatory-llm-scope' // LLM 전송 범위 확대
  | 'mandatory-collect-scope' // 수집 범위 확대

export function isMandatoryQuestion(kind: QuestionKind): boolean {
  return kind.startsWith('mandatory-')
}

// ───────────────────────────── 질문 강도 ─────────────────────────────

/**
 * 질문 강도. 코디네이터가 하루에 묻는 질문의 한도다. 제품 정의다.
 *
 * 기본은 '조용히' — 하루 3개만 묻고 나머지는 추천안으로 가정한다(QuestionStatus 'assumed').
 * 조용히 시작하되, 사용자가 원하면 몰아서 처리할 수 있게 이끈다(가정으로 넘긴 것을 한꺼번에 살피는 길을 준다).
 * 반드시 묻는 질문(ALWAYS_ASKED_QUESTIONS)은 한도에 세지 않고 어느 단계에서나 묻는다.
 */
export type QuestionIntensity = 'quiet' | 'normal' | 'thorough'

export interface QuestionIntensityLevel {
  id: QuestionIntensity
  /** 화면에 보이는 이름 */
  label: string
  /** 하루에 묻는 질문 수의 한도. null 이면 제한 없음 */
  dailyLimit: number | null
  /** 한도를 한 줄로. 예: '하루 3개' */
  limitText: string
  /** 한도를 넘은 질문을 어떻게 하는가 */
  overflowText: string
}

export const QUESTION_INTENSITY_LEVELS: readonly QuestionIntensityLevel[] = [
  {
    id: 'quiet',
    label: '조용히',
    dailyLimit: 3,
    limitText: '하루 3개',
    overflowText: '나머지는 추천안으로 가정하고 가정 목록에 적어 둡니다. 원하실 때 몰아서 살필 수 있습니다.',
  },
  {
    id: 'normal',
    label: '보통',
    dailyLimit: 10,
    limitText: '하루 10개',
    overflowText: '나머지는 추천안으로 가정하고 가정 목록에 적어 둡니다.',
  },
  {
    id: 'thorough',
    label: '꼼꼼히',
    dailyLimit: null,
    limitText: '제한 없음',
    overflowText: '가정으로 넘기지 않고 모두 묻습니다.',
  },
]

/** 처음 값 */
export const DEFAULT_QUESTION_INTENSITY: QuestionIntensity = 'quiet'

export function questionIntensityLevel(id: QuestionIntensity): QuestionIntensityLevel {
  return QUESTION_INTENSITY_LEVELS.find((level) => level.id === id) ?? QUESTION_INTENSITY_LEVELS[0]
}

/**
 * 한도와 무관하게 반드시 묻는 질문. 질문 강도를 어떻게 두어도 줄지 않고, '알아서 정해'가 없다.
 * kinds 는 QuestionKind 의 mandatory-* 와 짝을 이룬다(isMandatoryQuestion).
 */
export const ALWAYS_ASKED_QUESTIONS: ReadonlyArray<{
  key: 'sensitive' | 'delete' | 'send' | 'collect'
  label: string
  kinds: QuestionKind[]
  why: string
}> = [
  {
    key: 'sensitive',
    label: '민감정보',
    kinds: ['mandatory-sensitive'],
    why: '민감정보로 보이는 자료를 어떻게 다룰지는 추천안으로 넘기지 않습니다.',
  },
  {
    key: 'delete',
    label: '삭제',
    kinds: ['mandatory-exclude'],
    why: '자료를 정리에서 빼거나 지우는 일은 묻고 나서 합니다.',
  },
  {
    key: 'send',
    label: '전송',
    kinds: ['mandatory-llm-scope'],
    why: 'LLM 으로 나가는 범위를 넓히는 일은 묻고 나서 합니다.',
  },
  {
    key: 'collect',
    label: '수집 범위',
    kinds: ['mandatory-collect-scope'],
    why: '수집 범위를 넓히는 일은 묻고 나서 합니다.',
  },
]

/** 답이 가져오는 상태 변화 한 줄. 대화 대본도 같은 것을 쓴다 */
export type StateEffect =
  /** 자료를 다른 카테고리로 옮긴다. null 은 미분류 */
  | { type: 'move-items'; count: number; from: CategoryId | null; to: CategoryId | null }
  /** 가정 N건을 확정으로 바꾼다 */
  | { type: 'confirm-assumed'; count: number; categoryId: CategoryId | null }
  /** 미리 정해 둔 규칙을 켠다(답이 규칙이 된다) */
  | { type: 'enable-rule'; ruleId: RuleId }
  /** 후보를 카테고리로 만든다 */
  | { type: 'accept-candidate'; categoryId: CategoryId }
  /** 후보를 물린다("아직 아님") */
  | { type: 'dismiss-candidate'; categoryId: CategoryId }
  /** 민감 자료의 결정을 적는다 */
  | { type: 'set-sensitivity'; count: number; decision: SensitivityDecision }
  /** 자료를 격리 구역으로 보낸다 */
  | { type: 'quarantine-items'; count: number }
  /** 질문을 닫는다 */
  | { type: 'close-question'; questionId: QuestionId; as: QuestionStatus }
  /** 제안을 닫는다 */
  | { type: 'close-suggestion'; suggestionId: SuggestionId; as: 'accepted' | 'dismissed' }
  /** 데이터세트를 만든다(제안 수락) */
  | { type: 'create-dataset'; datasetId: DatasetId }
  /** 준비도 항목의 상태를 바꾼다 */
  | { type: 'set-readiness'; datasetId: DatasetId; checkNo: number; status: 'pass' | 'warn' | 'fail' }
  /** 전송함 요청의 상태를 바꾼다 */
  | { type: 'set-outbox'; requestId: OutboxRequestId; status: OutboxStatus }
  /**
   * 전송 규칙 격자의 한 칸을 바꾼다. categoryId 가 null 이면 '전체 기본값' 줄.
   * 승인 카드에서 "앞으로 허용"을 고르면 그 등급의 칸이 'always' 가 된다
   */
  | { type: 'set-send-rule'; categoryId: CategoryId | null; grade: ScopeGrade; policy: SendPolicy }
  /** 활동 기록에 한 줄을 더한다 */
  | { type: 'log'; text: string; undoable: boolean }
  /** 요약 숫자를 더하거나 뺀다 */
  | { type: 'adjust-count'; key: SceneCountKey; delta: number }

/** 선택지 */
export interface QuestionOption {
  id: string
  label: string
  /** 추천안 표시 */
  recommended: boolean
  /** 고르면 생기는 일. 서버가 반영한다 */
  effects: StateEffect[]
  /** 고른 뒤 카드 아래에 뜨는 한 줄. 예: "앞으로 '도담상사'가 보낸 견적 첨부는 …" */
  afterText?: string
  /** 표본 확인형일 때만. 카드의 ○/× 표시를 이 선택지와 짝짓는 데 쓴다 */
  sampleMarks?: SampleMark[]
}

/** 표본 확인형 질문에서, 이 선택지가 표본마다 ○인지 ×인지 */
export interface SampleMark {
  itemId: ItemId
  ok: boolean
}

/** 건마다 따로 고르는 질문(어느 프로젝트의 자료인가)의 한 건 */
export interface PerItemQuestion {
  itemId: ItemId
  /** 이 건에 대한 물음 */
  prompt: LlmText
  /** 추천의 까닭. 추천이 없으면 왜 없는지 */
  basis: string
  /** 이 건의 선택지. effects 에는 이 건의 상태 변화만 있다(질문을 닫는 일은 카드의 선택지가 한다) */
  options: QuestionOption[]
}

/** 영향 범위("이 답이 바꾸는 것") */
export interface QuestionImpact {
  items: number
  categoryIds: CategoryId[]
  datasetIds: DatasetId[]
  /**
   * 화면에 보이는 한 줄. 예: '37건의 카테고리, 데이터세트 1개'.
   * 카테고리 후보의 이름이 들어가면 LLM 스위치에 따라 달라지므로 LlmText 다.
   */
  text: LlmText
}

export type QuestionStatus =
  | 'open'
  | 'answered'
  | 'deferred' // 나중에
  | 'delegated' // 알아서 정해 → 추천안 적용 + 규칙
  | 'assumed' // 하루 한도 밖이라 추천안으로 가정함(질문 강도)

export interface QuestionCard {
  id: QuestionId
  kind: QuestionKind
  /** 질문 문장. off 는 유형별 문장 틀, on 은 LLM 이 다듬은 문장 */
  text: LlmText
  /** 왜 묻나요 */
  why: string
  /** 대상 건수 */
  targetCount: number
  /** 미리보기로 보여 줄 대표 자료(보통 3건) */
  previewItemIds: ItemId[]
  /** 2~4개 */
  options: QuestionOption[]
  impact: QuestionImpact
  /** '나중에' 단추가 있는지 */
  allowLater: boolean
  /** '알아서 정해' 단추가 있는지. 반드시 묻는 질문은 false */
  allowDelegate: boolean
  /** 표본 확인형일 때: 맞다면 함께 넣을 건수 */
  propagateCount?: number
  status: QuestionStatus
  answeredOptionId: string | null
  /** 어느 투입 묶음에서 나왔나 */
  batchId: BatchId | null
  createdAt: IsoDateTime
  /** 우선순위(영향 건수 × 불확실성 × 되돌리기 비용). 큰 것이 위 */
  priority: number
  /** 팀일 때 답할 사람. 혼자면 null */
  assigneeId: MemberId | null
  /** 이 질문이 만들어지는 데 필요한 것 */
  capability: Capability
  /**
   * 건마다 고르는 질문일 때만. 카드의 options 는 "추천대로 넣기"처럼 한 번에 끝내는 선택지이고,
   * 건마다 고르려면 이 목록을 쓴다. 마지막 건까지 고르면 closeEffects 를 반영한다.
   */
  perItem?: PerItemQuestion[]
  /** 건마다 고른 뒤 질문을 닫을 때 반영할 것 */
  closeEffects?: StateEffect[]
}

// ───────────────────────────── 제안 ─────────────────────────────

export type SuggestionKind =
  | 'category-candidate' // 카테고리 후보
  | 'category-split' // 카테고리 나누기
  | 'category-confirm' // 확정으로 올리기
  | 'dataset' // 데이터세트 제안
  | 'dataset-update' // 새 판 만들기
  | 'description-update' // 설명서 고치기
  | 'llm-result' // LLM 이 낸 결과의 수락·거절

export interface SuggestionAction {
  id: string
  /** 예: '카테고리로 만들기', "기존 '계약'에 합치기", '아직 아님' */
  label: string
  primary: boolean
  effects: StateEffect[]
  /** 누르면 갈 화면의 주소(있을 때). 예: '/categories/reclassify' */
  goto?: string
}

export interface Suggestion {
  id: SuggestionId
  kind: SuggestionKind
  title: LlmText
  body: LlmText
  /** 무엇에 대한 제안인가 */
  categoryIds: CategoryId[]
  datasetId: DatasetId | null
  itemCount: number
  actions: SuggestionAction[]
  capability: Capability
  status: 'open' | 'accepted' | 'dismissed'
  createdAt: IsoDateTime
}
