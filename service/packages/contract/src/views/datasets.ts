/** GET /api/datasets — 원본: web/src/api/datasets.ts (지금은 빈 목록만 냅니다) */
import type { CategoryId, Dataset, DatasetId, LlmText, ReadinessReport, SuggestionId } from '../web-model.ts'

export interface DatasetView extends Dataset {
  version: number | null
  readiness: Pick<ReadinessReport, 'passed' | 'requiredPassed' | 'verdict' | 'verdictText'> & {
    total: number
    requiredTotal: number
  }
  exportable: boolean
  rawCounted: number
  /** 가짜 서버 전용 칸(mockListRows) */
  listRows: number
}

export interface DatasetSuggestionCard {
  suggestionId: SuggestionId
  datasetId: DatasetId
  name: LlmText
  categoryIds: CategoryId[]
  itemCount: number
  answersText: string
}

export interface DatasetList {
  datasets: DatasetView[]
  suggested: DatasetSuggestionCard | null
  ripeCategoryIds: CategoryId[]
  inDatasets: number
}

export const EMPTY_DATASET_LIST: DatasetList = { datasets: [], suggested: null, ripeCategoryIds: [], inDatasets: 0 }
