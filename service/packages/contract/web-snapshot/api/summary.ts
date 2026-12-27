import { useQuery } from '@tanstack/react-query'
import type { SceneId } from '@/demo/state'
import { api } from './client'

/** GET /api/summary 의 응답. 위쪽 띠의 배지와 홈 화면이 읽는다. */
export interface Summary {
  /** 응답을 만든 때의 장면(자료가 얼마나 정리됐는지를 나타내는 값) */
  scene: SceneId
  projects: SummaryProject[]
  counts: SummaryCounts
  /** 지금 돌고 있는 작업. 없으면 null */
  job: SummaryJob | null
}

export interface SummaryProject {
  id: string
  name: string
  itemCount: number
}

export interface SummaryCounts {
  /** 연결된 수집 경로 수 */
  sources: number
  /** 원본 보관소의 자료 건수 */
  rawItems: number
  /** 정리 공간의 자료 건수 */
  curatedItems: number
  /** 질문함에 쌓인 질문 수 */
  questions: number
  /** 전송함에서 승인을 기다리는 요청 수 */
  outbox: number
  /** 확정된 카테고리 수 */
  categoriesConfirmed: number
  /** 카테고리 후보 수 */
  categoryCandidates: number
  datasets: number
  /** 포털에서 연결된 데이터세트 수 */
  portalConnected: number
  /** 구성원 수 */
  members: number
}

export interface SummaryJob {
  label: string
  /** 0~100 */
  percent: number
}

export const summaryKeys = {
  all: ['summary'] as const,
}

export function fetchSummary(): Promise<Summary> {
  return api.get<Summary>('/summary')
}

export function useSummary() {
  return useQuery({ queryKey: summaryKeys.all, queryFn: fetchSummary })
}
