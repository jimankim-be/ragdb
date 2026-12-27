import type { ByEmbedding, Capability, IsoDate, LlmText, YearMonth } from './common'
import type {
  BuildId,
  CategoryId,
  ChunkId,
  DatasetId,
  ItemId,
  MemberId,
  SourceId,
  TestQuestionId,
} from './ids'

/**
 * 데이터세트의 형식.
 *
 * 데이터세트는 자료 목록이 아니라 조합법이다. 조합법을 실행해 고정한 결과가 판이다.
 * "RAG로 완성할 수 있는 상태"는 준비도 점검 12항목으로 판정한다.
 *
 * 건수의 단위가 둘이다.
 *   itemCount  자료 단위 — 메일 스레드 하나가 1건. 데이터세트 화면의 "1,284건"이 이것이다
 *   rawCount   원본 단위 — 메일 한 통이 1건. 홈 깔때기의 "데이터세트 포함"이 이것이다
 */

// ───────────────────────────── 조합법 ─────────────────────────────

/** 조건 줄 하나. 포함 조건과 제외 조건이 같은 모양이다 */
export type RecipeCondition =
  | { type: 'category'; categoryIds: CategoryId[]; text: string }
  | { type: 'period'; from: YearMonth | null; to: YearMonth | null; text: string }
  /** 자료 유형. 예: 문서, 메일 스레드, 표 */
  | { type: 'kind'; kinds: string[]; text: string }
  | { type: 'sensitive'; text: string } // 민감 표시 있음
  | { type: 'non-canonical'; text: string } // 정본 아닌 버전
  | { type: 'unverified-assumption'; text: string } // 미확인 가정
  | { type: 'expired'; text: string } // 기간이 지난 자료

export interface Recipe {
  include: RecipeCondition[]
  exclude: RecipeCondition[]
  /** 조건과 무관하게 넣거나 뺀 자료 */
  forceInclude: ItemId[]
  forceExclude: ItemId[]
}

// ───────────────────────────── 판 ─────────────────────────────

/** 구성(유형별 건수). 설명서의 "메일 스레드 612, 문서 540, 표 132" */
export interface Composition {
  threads: number
  documents: number
  tables: number
  code: number
}

export interface Build {
  id: BuildId
  version: number
  builtAt: IsoDate
  itemCount: number
  /** 준비도 통과 수(12개 중) */
  readinessPassed: number
  exportCount: number
  /** 바로 앞 판과의 차이. 첫 판은 null */
  diff: { added: number; removed: number; changed: number; removedReason: string } | null
}

// ───────────────────────────── 준비도 점검 ─────────────────────────────

/** 점검 항목의 정의. 12개가 고정이다 */
export interface ReadinessCheckDef {
  /** 1~12 */
  no: number
  /** 항목 문장 */
  title: string
  /** 짧은 이름(목록·남은 일에 쓴다) */
  shortTitle: string
  required: boolean
  /** 판정에 필요한 것. 필수 9개는 모두 none 으로 판정된다 */
  capability: Capability
  /** 판정 방법 열의 글. 예: '없음(틀) / LLM(문장)' */
  methodText: string
}

/** pass 초록 · warn 노랑 · fail 빨강 · not-run 아직 점검하지 않음 */
export type ReadinessStatus = 'pass' | 'warn' | 'fail' | 'not-run'

/** 남은 일 한 줄. 점검에서 걸린 항목을 "몇 번 누르면 해결되는지"로 바꾼 것 */
export interface ReadinessFix {
  /** 예: '읽기 실패 14건: 문자 인식 돌리기' */
  label: string
  /** 예: '자동, 약 3분', '질문 6개' */
  effortText: string
  capability: Capability
  /** LLM 으로 푸는 다른 길이 있으면. 예: 'LLM 요약(약 4만 토큰)' */
  llmAlternative: string | null
  /** 고치러 갈 화면의 주소 */
  goto: string
}

export interface ReadinessResult {
  no: number
  status: ReadinessStatus
  /** 한 줄 설명과 수치. 임베딩이 꺼지면 달라지는 항목이 있다(11, 12번) */
  detail: ByEmbedding<string>
  fix: ReadinessFix | null
}

export type ReadinessVerdict = 'exportable' | 'not-exportable' | 'not-run'

export interface ReadinessReport {
  datasetId: DatasetId
  /** 어느 판을 점검했나. 판이 없으면(조합법의 지금 결과) null */
  buildId: BuildId | null
  checkedAt: IsoDate | null
  /** 12줄. 번호순 */
  results: ReadinessResult[]
  /** 통과 수(pass 만 센다) */
  passed: number
  requiredPassed: number
  verdict: ReadinessVerdict
  /** 전체 판정 띠의 글. 예: '12개 중 10개 통과 — 내보낼 수 있음(권장 항목 2개 남음)' */
  verdictText: string
}

// ───────────────────────────── 데이터세트 ─────────────────────────────

/** draft: 조합법만 있음(판 없음) · built: 판이 있음 */
export type DatasetStatus = 'draft' | 'built'

/** MCP 로 바로 붙이기 */
export interface DatasetConnection {
  /** 누구의 LLM 도구에 붙어 있나 */
  connectedMemberIds: MemberId[]
  /** 예: '내 Claude에 연결됨' */
  text: string
  tools: string[]
  scopeText: string
  /** 예: '어제 14회 검색, 자료 31건 열람' */
  usageText: string
}

export interface Dataset {
  id: DatasetId
  name: string
  /** 꾸러미 폴더 이름에 쓰는 영문. 예: 'company-ops' → company-ops-v3/ */
  slug: string
  status: DatasetStatus
  /** 한 줄 소개. 예: '세무·임대·고객사 자료' */
  oneLine: string
  recipe: Recipe
  /** 조합법의 지금 결과(자료 단위) */
  itemCount: number
  /** 원본 단위 건수 */
  rawCount: number
  composition: Composition
  /** 분량(글자 수) */
  chars: number
  /** 포함된 카테고리별 건수(자료 단위). 합이 itemCount */
  byCategory: Array<{ categoryId: CategoryId; count: number }>
  /** 출처별 건수(자료 단위). 합이 itemCount */
  bySource: Array<{ sourceId: SourceId; count: number }>
  /** 자료의 기간 */
  period: { from: YearMonth; to: YearMonth }
  /** 오래된 것부터. 판이 없으면 빈 배열 */
  builds: Build[]
  currentBuildId: BuildId | null
  /** 조각 수. 조각을 만들지 않았으면 null */
  chunkCount: number | null
  /** 자료 기준일 */
  asOf: IsoDate | null
  /** 새 판을 만들 수 있음. 없으면 null */
  updateAvailable: { newItems: number; changedItems: number } | null
  /** 쓸 곳(포털 진열대의 '쓸 곳: 사실 찾기, 경과 정리') */
  uses: string[]
  connection: DatasetConnection | null
  /** 다른 데이터세트와 겹치는 원본 건수 */
  overlaps: Array<{ datasetId: DatasetId; rawCount: number }>
  /** 사람이 확인한 분류의 비율(%) */
  verifiedPercent: number
  ownerId: MemberId
}

// ───────────────────────────── 설명서·포털 ─────────────────────────────

/** 데이터세트 설명서. 포털 페이지가 이것을 그대로 읽어 그린다 */
export interface DatasetDescription {
  datasetId: DatasetId
  /** 범위·기간·구성 문장. off 는 틀에 숫자를 채운 것 */
  scope: LlmText
  notIncluded: string[]
  knownLimits: string[]
  /** 답할 수 있는 물음의 예 — LLM 이 만든다. 근거 자료를 함께 든다 */
  answerable: Array<{ question: string; evidenceItemIds: ItemId[]; evidenceCount: number }>
  /** 답하기 어려운 물음의 예와 이유 */
  hardToAnswer: Array<{ question: string; reason: string; hint: string | null }>
}

/** 용도 카드 */
export interface UsageCard {
  /** 예: '사실 찾기', '경과 정리' */
  name: string
  fit: 'good' | 'fair' | 'poor'
  /** 근거 한 줄. 예: '날짜·금액·조건이 적힌 문서가 540건 있습니다.' */
  reason: string
  /** 예시 물음. off 는 고정 예문 틀 */
  example: LlmText
}

export const USAGE_FIT_LABEL: Record<UsageCard['fit'], string> = {
  good: '잘 맞음',
  fair: '보통',
  poor: '맞지 않음',
}

/** 포털의 최소한의 중요 질문. 다섯 개가 고정이다 */
export interface PortalQuestion {
  no: 1 | 2 | 3 | 4 | 5
  question: string
  options: Array<{ id: string; label: string }>
  /** 이 답이 정하는 것 */
  decides: string
  /** 모르겠으면 쓰는 추천값(선택지 id) */
  defaultOptionId: string
  /** 왜 묻나요 */
  why: string
}

/** 가능 목록의 한 줄 */
export interface CapabilityLine {
  bucket: 'now' | 'almost' | 'hard'
  label: string
  /** almost: 필요한 것 · hard: 어려운 이유 */
  note: string | null
  capability: Capability
  goto: string | null
}

/** 데이터세트 포털 페이지 */
export interface PortalPage {
  datasetId: DatasetId
  /** 믿을 만한 정도 띠 */
  trust: { asOf: IsoDate; sourceText: string; verifiedPercent: number; knownLimits: number }
  usageCards: UsageCard[]
  /** 다섯 질문의 지금 답(선택지 id). 답하지 않은 것은 null */
  answers: Record<1 | 2 | 3 | 4 | 5, string | null>
  capabilityLines: CapabilityLine[]
  /** 쓰는 법 안내. 5번 답에 따라 다르다 */
  howTo: Array<{ whenAnswer: string; steps: string[] }>
  /** 담당자 */
  ownerId: MemberId
}

// ───────────────────────────── 조각·시험 질문 ─────────────────────────────

/** 조각 */
export interface Chunk {
  id: ChunkId
  buildId: BuildId
  itemId: ItemId
  order: number
  /** 머리말(제목 경로). 예: '[사무실 임대 > 2024년 3월 임대료 인상 통지 > 2. 인상 내역]' */
  heading: string
  text: string
  /** 출처: 원본 위치와 쪽·줄 범위 */
  sourceText: string
  chars: number
  /** 자르는 방식. 예: '제목 단위', '메일 한 통씩', '함수·클래스 단위', '머리 행을 붙인 행 묶음' */
  method: string
}

/** 시험 질문 */
export interface TestQuestion {
  id: TestQuestionId
  datasetId: DatasetId
  text: string
  expectedItemIds: ItemId[]
  /** 방식별로 기대한 자료가 상위 5위 안에 있었나. semantic·hybrid 는 임베딩이 켜져 있을 때만 */
  hit: { keyword: boolean; semantic: boolean; hybrid: boolean }
  /** 누가 만들었나 */
  madeBy: 'user' | 'llm'
}
