/** GET /api/sources, /api/sources/:sourceId, /api/batches, /api/batches/:batchId — 원본: web/src/api/sources.ts */
import type { Batch, BatchId, Source } from '../web-model.ts'

export interface SourceView extends Source {
  /** 받는 중이면 진행 */
  progress: { done: number; total: number; etaMinutes: number } | null
  /** 아직 읽지 않은 것과 아직 분류 전인 것 */
  pending: { read: number; classify: number }
  /** 가짜 서버 전용 칸(mockListRows) */
  listRows: number
  /** 이 경로로 들어온 투입 묶음의 수 */
  batchCount: number
}

/** GET /api/sources */
export interface SourceList {
  sources: SourceView[]
  total: { sources: number; raw: number }
}

/** GET /api/sources/:sourceId */
export interface SourceDetail {
  source: SourceView
  /** 이 경로의 투입 묶음(새것이 위) */
  batches: Batch[]
}

/** GET /api/batches — 수집 기록 */
export interface BatchList {
  /** 새것이 위 */
  batches: Batch[]
  /** 가장 최근의 묶음 */
  latestBatchId: BatchId | null
}

/** GET /api/batches/:batchId 의 응답은 Batch 그대로입니다 */
export type BatchDetail = Batch
