/** GET /api/summary — 원본: web/src/api/summary.ts */
import type { SceneId } from '../web-model.ts'

export interface Summary {
  /** 가짜 서버 전용 칸. mock-fields.ts 의 mockScene 으로 채웁니다 */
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
