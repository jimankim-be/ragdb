import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { toQueryString } from '@/api/query'

/**
 * .md 색인 써 내기와 데이터세트(/api/v1/index-export, /api/v1/datasets).
 *
 * 형식의 원본은 service/packages/contract/src/v1/datasets.ts 이고, 여기 것은 손으로 옮긴 사본이다(v1.ts 와 같은 방식).
 */

export interface DatasetRecipe {
  sourceIds: string[]
  groups: string[]
  exts: string[]
  categoryIds: string[]
  q: string
}

export const EMPTY_RECIPE: DatasetRecipe = { sourceIds: [], groups: [], exts: [], categoryIds: [], q: '' }

export interface ChunkOptions {
  maxChars: number
  overlapChars: number
}

export const DEFAULT_CHUNK: ChunkOptions = { maxChars: 1200, overlapChars: 0 }

export interface ExportSkipLine {
  state: string
  label: string
  count: number
  /** left-out: 아예 싣지 않음 · listed: 목록에 이름만 */
  effect: 'left-out' | 'listed'
  examples: string[]
}

export interface ExportRunLine {
  at: string
  dir: string
  numbers: Record<string, number>
}

export interface IndexExportPlan {
  defaultDir: string
  total: number
  withText: number
  listedOnly: number
  leftOut: number
  sources: number
  categories: boolean
  skipped: ExportSkipLine[]
  lastRun: ExportRunLine | null
}

export interface IndexExportResult {
  dir: string
  at: string
  entryFiles: string[]
  written: number
  unchanged: number
  removed: number
  withText: number
  listedOnly: number
  leftOut: number
  skipped: ExportSkipLine[]
}

export interface DatasetOptionLine {
  key: string
  label: string
  count: number
}

export interface DatasetOptions {
  total: number
  sources: DatasetOptionLine[]
  groups: DatasetOptionLine[]
  exts: DatasetOptionLine[]
  categories: DatasetOptionLine[]
}

export type ReadinessStatus = 'pass' | 'warn' | 'fail'

export interface ReadinessCheck {
  key: string
  label: string
  status: ReadinessStatus
  count: number | null
  detail: string
  goto: string | null
}

export interface DatasetReadiness {
  verdict: 'ready' | 'not-ready' | 'empty'
  verdictText: string
  items: number
  usable: number
  checks: ReadinessCheck[]
  lengths: { buckets: { key: string; label: string; count: number }[]; totalChars: number; median: number; max: number }
  chunkEstimate: number
  chunk: ChunkOptions
  decidedBy: string
}

export interface DatasetItemLine {
  id: string
  name: string
  path: string
  sourceName: string
  state: string
  stateLabel: string
  chars: number
}

export interface DatasetSummary {
  id: string
  name: string
  note: string
  recipe: DatasetRecipe
  recipeText: string[]
  chunk: ChunkOptions
  createdAt: string
  updatedAt: string
  items: number
  usable: number
  verdict: DatasetReadiness['verdict']
  lastExport: ExportRunLine | null
}

export interface DatasetListResponse {
  datasets: DatasetSummary[]
  totalItems: number
}

export interface DatasetPreviewResponse {
  recipeText: string[]
  readiness: DatasetReadiness
  sample: DatasetItemLine[]
}

export interface DatasetDetail extends DatasetSummary {
  readiness: DatasetReadiness
  sample: DatasetItemLine[]
  defaultExportDir: string
  exports: ExportRunLine[]
}

export interface ChunkLine {
  index: number
  text: string
  headings: string[]
  page: number | null
  chars: number
}

export interface DatasetChunksResponse {
  itemId: string | null
  name: string | null
  chunk: ChunkOptions
  chars: number
  total: number
  chunks: ChunkLine[]
  items: { id: string; name: string; chars: number }[]
}

export interface DatasetExportResult {
  dir: string
  at: string
  files: string[]
  items: number
  chunks: number
  chars: number
  skipped: ExportSkipLine[]
}

export interface DatasetBody {
  name?: string
  note?: string
  recipe?: DatasetRecipe
  chunk?: ChunkOptions
}

export const datasetKeys = {
  all: ['real', 'datasets'] as const,
  list: ['real', 'datasets', 'list'] as const,
  options: ['real', 'datasets', 'options'] as const,
  preview: (recipe: DatasetRecipe) => ['real', 'datasets', 'preview', JSON.stringify(recipe)] as const,
  one: (id: string) => ['real', 'datasets', 'one', id] as const,
  chunks: (id: string, query: Record<string, unknown>) => ['real', 'datasets', 'chunks', id, toQueryString(query)] as const,
  indexPlan: ['real', 'index-export'] as const,
}

// ── .md 색인 ──

export function useIndexPlan() {
  return useQuery({ queryKey: datasetKeys.indexPlan, queryFn: () => api.get<IndexExportPlan>('/v1/index-export') })
}

export function useWriteIndex() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (dir: string) => api.post<IndexExportResult>('/v1/index-export', dir === '' ? {} : { dir }),
    onSuccess: () => void client.invalidateQueries({ queryKey: datasetKeys.indexPlan }),
  })
}

// ── 데이터세트 ──

export function useDatasets() {
  return useQuery({ queryKey: datasetKeys.list, queryFn: () => api.get<DatasetListResponse>('/v1/datasets') })
}

export function useDatasetOptions() {
  return useQuery({ queryKey: datasetKeys.options, queryFn: () => api.get<DatasetOptions>('/v1/datasets/options') })
}

/** 저장하지 않은 조건으로 몇 건이 잡히는지. 조건을 바꾸는 동안 앞 결과를 그대로 둔다 */
export function useDatasetPreview(recipe: DatasetRecipe, enabled = true) {
  return useQuery({
    queryKey: datasetKeys.preview(recipe),
    queryFn: () => api.post<DatasetPreviewResponse>('/v1/datasets/preview', { recipe }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useDataset(id: string) {
  return useQuery({
    queryKey: datasetKeys.one(id),
    queryFn: () => api.get<DatasetDetail>(`/v1/datasets/${encodeURIComponent(id)}`),
    enabled: id !== '',
    retry: false,
  })
}

export function useDatasetChunks(id: string, query: { itemId?: string; maxChars?: number; overlapChars?: number }, enabled: boolean) {
  return useQuery({
    queryKey: datasetKeys.chunks(id, query),
    queryFn: () => api.get<DatasetChunksResponse>(`/v1/datasets/${encodeURIComponent(id)}/chunks${toQueryString(query)}`),
    placeholderData: keepPreviousData,
    enabled: enabled && id !== '',
    retry: false,
  })
}

/** 만들기(id 없음)와 고치기(id 있음) */
export function useSaveDataset(id?: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: DatasetBody) =>
      api.post<DatasetDetail>(id === undefined ? '/v1/datasets' : `/v1/datasets/${encodeURIComponent(id)}`, body),
    onSuccess: () => void client.invalidateQueries({ queryKey: datasetKeys.all }),
  })
}

export function useDeleteDataset(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<{ id: string; deleted: true }>(`/v1/datasets/${encodeURIComponent(id)}/delete`, {}),
    onSuccess: () => void client.invalidateQueries({ queryKey: datasetKeys.list }),
  })
}

export function useExportDataset(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (dir: string) =>
      api.post<DatasetExportResult>(`/v1/datasets/${encodeURIComponent(id)}/export`, dir === '' ? {} : { dir }),
    onSuccess: () => void client.invalidateQueries({ queryKey: datasetKeys.all }),
  })
}
