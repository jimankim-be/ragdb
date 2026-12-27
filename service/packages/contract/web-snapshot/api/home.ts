import { useQuery } from '@tanstack/react-query'
import type { SceneId } from '@/demo/state'
import type { Activity } from '@/model/activity'
import type { IsoDateTime } from '@/model/common'
import type { DatasetId, QuestionId, SourceId } from '@/model/ids'
import type { ReadinessVerdict } from '@/model/dataset'
import type { AttentionLine, Funnel, NextAction } from '@/model/scene'
import type { SourceStatus } from '@/model/source'
import { api } from './client'

/**
 * GET /api/home — 홈 화면이 읽는 것. 모두 지금 있는 자료를 세어서 나온 값이다.
 * 위쪽 띠의 배지는 GET /api/summary(src/api/summary.ts)를 쓴다 — 같은 자료에서 나와 숫자가 같다.
 */
export interface HomeOverview {
  scene: SceneId
  /** 지금이 어떤 순간인지(한 줄) */
  moment: string
  /** "지금"의 시각 */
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
  /** 반드시 묻는 질문(민감정보 등)의 수 */
  mandatory: number
  /** 질문이 덮는 자료 건수의 합 */
  itemCount: number
  items: Array<{ id: QuestionId; title: string; itemCount: number; mandatory: boolean }>
}

export interface HomeDataset {
  datasetId: DatasetId
  name: string
  status: 'draft' | 'built'
  /** 지금 판 번호. 판이 없으면 null */
  version: number | null
  /** 준비도 통과 수. 점검 전이면 null */
  readinessPassed: number | null
  /** 준비도 점검 항목 수(12) */
  readinessTotal: number
  verdict: ReadinessVerdict
  verdictText: string
  exportable: boolean
  /** 원본 단위 건수(지금 있는 자료에서 센 값) */
  rawCount: number
  updateAvailable: boolean
  connected: boolean
}

export const homeKeys = {
  all: ['home'] as const,
}

export function fetchHome(): Promise<HomeOverview> {
  return api.get<HomeOverview>('/home')
}

export function useHome() {
  return useQuery({ queryKey: homeKeys.all, queryFn: fetchHome })
}
