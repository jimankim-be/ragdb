import { useQuery } from '@tanstack/react-query'
import type { LlmText } from '@/model/common'
import type { Dataset, ReadinessCheckDef, ReadinessReport } from '@/model/dataset'
import type { CategoryId, DatasetId, SuggestionId } from '@/model/ids'
import { api } from './client'

/**
 * 데이터세트와 준비도 점검.
 *
 * 데이터세트(Dataset)에 지금의 모습(판, 준비도, 연결)을 덮어쓴 것이다.
 */
export interface DatasetView extends Dataset {
  /** 지금 판 번호. 판이 없으면 null */
  version: number | null
  /** 준비도 요약(목록의 카드에 쓴다). 전체는 준비도 점검 응답에 있다 */
  readiness: Pick<ReadinessReport, 'passed' | 'requiredPassed' | 'verdict' | 'verdictText'> & {
    /** 점검 항목 수(12) */
    total: number
    /** 필수 항목 수(9) */
    requiredTotal: number
  }
  exportable: boolean
  /** 지금 있는 자료에서 센 원본 단위 건수 */
  rawCounted: number
  /** 목록에 실제로 있는 줄 수 */
  listRows: number
}

/** 코디네이터가 낸 데이터세트 제안. 아직 데이터세트가 아니다 */
export interface DatasetSuggestionCard {
  suggestionId: SuggestionId
  datasetId: DatasetId
  name: LlmText
  categoryIds: CategoryId[]
  itemCount: number
  /** LLM 이 있을 때 덧붙는 문장 */
  answersText: string
}

/** GET /api/datasets */
export interface DatasetList {
  datasets: DatasetView[]
  /** 떠 있는 제안. 없으면 null */
  suggested: DatasetSuggestionCard | null
  /** 아직 데이터세트가 되지 않은 익은 카테고리 */
  ripeCategoryIds: CategoryId[]
  /** 데이터세트에 든 자료(원본 단위, 겹침은 한 번만) */
  inDatasets: number
}

/** GET /api/datasets/:datasetId */
export interface DatasetDetail {
  dataset: DatasetView
  readiness: ReadinessReport
}

/** GET /api/datasets/:datasetId/readiness */
export interface ReadinessResponse {
  datasetId: DatasetId
  datasetName: string
  report: ReadinessReport
  /** 점검 12항목의 정의(제목, 필수 여부, 기능 등급, 판정 방법) */
  checks: ReadinessCheckDef[]
}

export const datasetKeys = {
  all: ['datasets'] as const,
  list: ['datasets', 'list'] as const,
  detail: (datasetId: DatasetId | string) => ['datasets', 'detail', datasetId] as const,
  readiness: (datasetId: DatasetId | string) => ['datasets', 'readiness', datasetId] as const,
}

export function fetchDatasets(): Promise<DatasetList> {
  return api.get<DatasetList>('/datasets')
}

export function fetchDataset(datasetId: DatasetId | string): Promise<DatasetDetail> {
  return api.get<DatasetDetail>(`/datasets/${encodeURIComponent(datasetId)}`)
}

export function fetchReadiness(datasetId: DatasetId | string): Promise<ReadinessResponse> {
  return api.get<ReadinessResponse>(`/datasets/${encodeURIComponent(datasetId)}/readiness`)
}

export function useDatasets() {
  return useQuery({ queryKey: datasetKeys.list, queryFn: fetchDatasets })
}

export function useDataset(datasetId: DatasetId | string | undefined) {
  return useQuery({
    queryKey: datasetKeys.detail(datasetId ?? ''),
    queryFn: () => fetchDataset(datasetId ?? ''),
    enabled: datasetId !== undefined && datasetId !== '',
  })
}

export function useReadiness(datasetId: DatasetId | string | undefined) {
  return useQuery({
    queryKey: datasetKeys.readiness(datasetId ?? ''),
    queryFn: () => fetchReadiness(datasetId ?? ''),
    enabled: datasetId !== undefined && datasetId !== '',
  })
}
