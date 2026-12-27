import { useQuery } from '@tanstack/react-query'
import type { BatchId, SourceId } from '@/model/ids'
import type { Batch, Source } from '@/model/source'
import { api } from './client'

/**
 * 수집 경로와 투입 묶음(수집 기록).
 *
 * 수집 경로(Source)에 지금의 모습을 덮어쓴 것이다:
 *   status·statusText  지금의 상태(받는 중, 마침 등)
 *   funnel             지금 있는 자료에서 센 건수
 */
export interface SourceView extends Source {
  /** 받는 중이면 진행 */
  progress: { done: number; total: number; etaMinutes: number } | null
  /** 아직 읽지 않은 것과 아직 분류 전인 것(다 끝났으면 0) */
  pending: { read: number; classify: number }
  /** 목록에 실제로 있는 줄 수 */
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
  /** 판정 보고가 가리키는 가장 최근의 묶음 */
  latestBatchId: BatchId | null
}

export const sourceKeys = {
  all: ['sources'] as const,
  list: ['sources', 'list'] as const,
  detail: (sourceId: SourceId | string) => ['sources', 'detail', sourceId] as const,
  batches: ['sources', 'batches'] as const,
  batch: (batchId: BatchId | string) => ['sources', 'batches', batchId] as const,
}

export function fetchSources(): Promise<SourceList> {
  return api.get<SourceList>('/sources')
}

export function fetchSource(sourceId: SourceId | string): Promise<SourceDetail> {
  return api.get<SourceDetail>(`/sources/${encodeURIComponent(sourceId)}`)
}

export function fetchBatches(): Promise<BatchList> {
  return api.get<BatchList>('/batches')
}

export function fetchBatch(batchId: BatchId | string): Promise<Batch> {
  return api.get<Batch>(`/batches/${encodeURIComponent(batchId)}`)
}

export function useSources() {
  return useQuery({ queryKey: sourceKeys.list, queryFn: fetchSources })
}

export function useSource(sourceId: SourceId | string | undefined) {
  return useQuery({
    queryKey: sourceKeys.detail(sourceId ?? ''),
    queryFn: () => fetchSource(sourceId ?? ''),
    enabled: sourceId !== undefined && sourceId !== '',
  })
}

export function useBatches() {
  return useQuery({ queryKey: sourceKeys.batches, queryFn: fetchBatches })
}

export function useBatch(batchId: BatchId | string | undefined) {
  return useQuery({
    queryKey: sourceKeys.batch(batchId ?? ''),
    queryFn: () => fetchBatch(batchId ?? ''),
    enabled: batchId !== undefined && batchId !== '',
  })
}
