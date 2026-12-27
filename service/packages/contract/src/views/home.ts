/** GET /api/home — 원본: web/src/api/home.ts */
import type {
  Activity,
  AttentionLine,
  DatasetId,
  Funnel,
  IsoDateTime,
  NextAction,
  QuestionId,
  ReadinessVerdict,
  SceneId,
  SourceId,
  SourceStatus,
} from '../web-model.ts'

export interface HomeOverview {
  /** 가짜 서버 전용 칸(mockScene) */
  scene: SceneId
  /** 가짜 서버 전용 칸(MOCK_MOMENT) */
  moment: string
  /** 응답을 만든 때 */
  now: IsoDateTime
  /** 처리 깔때기 */
  funnel: Funnel
  raw: HomeRaw
  waiting: HomeWaiting
  questions: HomeQuestions
  datasets: HomeDataset[]
  /** 데이터세트에 든 자료(겹침은 한 번만) */
  inDatasets: number
  /** 지금 돌고 있는 작업. 없으면 null */
  job: { label: string; done: number; total: number; percent: number } | null
  /** 최근 활동(새것이 위, 다섯 줄까지) */
  activity: Activity[]
  /** 활동 기록의 전체 줄 수 */
  activityTotal: number
  attention: AttentionLine[]
  nextAction: NextAction | null
  thenAction: string | null
}

/** 원본 보관소: 받은 건수와 수집 경로 */
export interface HomeRaw {
  total: number
  sourceCount: number
  sources: Array<{ sourceId: SourceId; name: string; status: SourceStatus; raw: number }>
}

/** 분류 대기: 아직 카테고리에 자리 잡지 못한 자료 */
export interface HomeWaiting {
  /** 아래 셋의 합 */
  total: number
  /** 받았지만 아직 읽어 내지 않음 */
  pendingRead: number
  /** 읽었지만 아직 분류 차례가 오지 않음 */
  pendingClassify: number
  /** 분류를 해 봤지만 넣을 곳을 못 찾음(미분류) */
  unclassified: number
}

export interface HomeQuestions {
  total: number
  mandatory: number
  itemCount: number
  items: Array<{ id: QuestionId; title: string; itemCount: number; mandatory: boolean }>
}

export interface HomeDataset {
  datasetId: DatasetId
  name: string
  status: 'draft' | 'built'
  version: number | null
  readinessPassed: number | null
  readinessTotal: number
  verdict: ReadinessVerdict
  verdictText: string
  exportable: boolean
  rawCount: number
  updateAvailable: boolean
  connected: boolean
}
