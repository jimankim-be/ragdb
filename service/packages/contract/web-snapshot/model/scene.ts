import type { SceneId } from '@/demo/state'
import type { ByEmbedding, ByLlm, IsoDateTime } from './common'
import type {
  BatchId,
  CategoryId,
  DatasetId,
  MemberId,
  OutboxRequestId,
  QuestionId,
  SourceId,
  SuggestionId,
} from './ids'
import type { SourceStatus } from './source'

/**
 * 장면의 형식 — 장면 하나가 어떤 숫자와 상태를 뜻하는지.
 *
 * 장면은 시간순 기록이 아니라 단면이다. 자료가 "얼마나 들어와 어디까지 정리됐나"를 나타낸다.
 *
 * 스위치 셋(LLM, 임베딩, 혼자/팀)은 장면과 따로 돈다. 스위치에 따라 달라지는 값은
 * ByLlm / ByEmbedding 으로 적혀 있다.
 */

/** 처리 깔때기. 홈 화면 위쪽의 다섯 칸. 모두 원본 단위 건수 */
export interface Funnel {
  /** 수집됨 = read + readFailed + excluded + pendingRead */
  raw: number
  /** 읽음 */
  read: number
  readFailed: number
  /** 받았지만 정리에서 뺌 */
  excluded: number
  /** 아직 읽어 내지 않은 것. 읽어 내기가 끝난 장면에서는 0 */
  pendingRead: number
  /** 카드 완성 = classified + unclassified + pendingClassify. 읽은 것 모두에 카드가 있다 */
  cardDone: number
  /** 분류됨 */
  classified: number
  /** 미분류(분류를 해 봤지만 넣을 곳을 못 찾은 것) */
  unclassified: number
  /** 아직 분류 차례가 오지 않은 것. 분류가 끝난 장면에서는 0 */
  pendingClassify: number
  /** 데이터세트 포함(겹침은 한 번만 센다) */
  inDatasets: number
}

/** 위쪽 띠의 작업 진행 */
export interface SceneJob {
  label: string
  done: number
  total: number
}

/** 장면에서 수집 경로 하나의 모습 */
export interface SceneSource {
  sourceId: SourceId
  status: SourceStatus
  /** 이 장면에서 받은 건수 */
  raw: number
  /** 받는 중이면 진행 */
  progress: { done: number; total: number; etaMinutes: number } | null
}

/** 장면에서 데이터세트 하나의 모습 */
export interface SceneDataset {
  datasetId: DatasetId
  status: 'draft' | 'built'
  /** 지금 판 번호. 판이 없으면 null */
  version: number | null
  /** 준비도 통과 수(12개 중). 점검 전이면 null */
  readinessPassed: number | null
  exportable: boolean
  /** 누구의 LLM 도구에 연결돼 있나 */
  connectedMemberIds: MemberId[]
  updateAvailable: boolean
}

/** 홈의 "주의가 필요한 것" 한 줄 */
export interface AttentionLine {
  key: string
  text: string
  /** 누르면 갈 화면 주소 */
  goto: string
  /** LLM 이 켜져 있을 때만 보이는 줄인지 */
  onlyWhenLlmOn: boolean
}

/** 홈의 "지금 하면 좋은 일" */
export interface NextAction {
  /** 예: '정본이 정해지지 않은 버전 6묶음 고르기' */
  text: string
  /** 하면 무엇이 좋아지나 */
  effectText: string
  /** 예: '약 3분' */
  effortText: string
  goto: string
}

/**
 * 장면이 목록용 자료를 어떻게 보여 주나.
 * 목록용 자료는 '데이터세트 완성' 장면의 상태로 한 벌만 만들고, 다른 장면은 이 규칙으로 걸러 보인다.
 */
export interface SceneItemScope {
  /** 보이는 수집 경로. 여기에 없는 경로의 자료는 감춘다 */
  sourceIds: SourceId[]
  /**
   * 분류가 끝난 비율(0~1). 1 보다 작으면 일부 자료를 "아직 분류 전"으로 보인다
   * (카테고리 없음, 분류 상태 미분류). 어느 자료를 분류 전으로 볼지는 자료 ID 의 순번으로 정한다.
   */
  classifiedRatio: number
  /** 읽어 내기가 끝난 비율(0~1) */
  readRatio: number
  /** 다른 구성원의 개인 자료를 더하는지 */
  includeMemberItems: boolean
}

/** 요약 숫자의 이름. SummaryCounts(src/api/summary.ts)와 같은 이름을 쓴다 */
export type SceneCountKey =
  | 'sources'
  | 'rawItems'
  | 'curatedItems'
  | 'questions'
  | 'outbox'
  | 'categoriesConfirmed'
  | 'categoryCandidates'
  | 'datasets'
  | 'portalConnected'
  | 'members'

export interface SceneFacts {
  id: SceneId
  /** 어떤 순간인가(한 줄) */
  moment: string
  /** 눌러 보는 순서 12걸음 가운데 이 장면이 보여 주는 걸음 */
  walkthroughSteps: number[]
  /** 이 장면의 "지금" */
  now: IsoDateTime
  sources: SceneSource[]
  funnel: Funnel
  /** 가장 최근의 투입 묶음(판정 보고가 가리키는 것). 없으면 null */
  latestBatchId: BatchId | null
  /** 지금 돌고 있는 작업. 첫 번째가 위쪽 띠에 보인다 */
  jobs: SceneJob[]
  /** 열려 있는 질문. 길이가 "질문 N" 배지의 숫자다 */
  openQuestionIds: QuestionId[]
  /** 열려 있는 제안. 임베딩이 꺼지면 내용 기준 후보가 빠진다 */
  openSuggestionIds: ByEmbedding<SuggestionId[]>
  /** 확정된 주제 카테고리 */
  confirmedCategoryIds: CategoryId[]
  /** 카테고리 후보. 임베딩이 꺼지면 구조 기준 후보만 남는다 */
  candidateCategoryIds: ByEmbedding<CategoryId[]>
  /** 저장소 카테고리 */
  repoCategoryIds: CategoryId[]
  datasets: SceneDataset[]
  /** 전송함에서 승인을 기다리는 요청. LLM 이 꺼져 있으면 비어 있다 */
  pendingOutboxIds: ByLlm<OutboxRequestId[]>
  attention: AttentionLine[]
  nextAction: NextAction | null
  /** 그다음에 할 일(작게) */
  thenAction: string | null
  itemScope: SceneItemScope
}
