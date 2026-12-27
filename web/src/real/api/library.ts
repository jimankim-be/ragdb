import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import { toQueryString } from '@/api/query'

/**
 * 자료 카드·면 거르기, 중복과 버전 묶음, 계보, 기능 등급 등록부(/api/v1/library, /api/v1/features).
 *
 * 형식의 원본은 service/packages/contract/src/v1/library.ts 이고, 여기 것은 손으로 옮긴 사본이다(v1.ts 와 같은 방식).
 */

export type TypeGroup =
  | 'document'
  | 'sheet'
  | 'slides'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'installer'
  | 'code'
  | 'config'
  | 'mail'
  | 'design'
  | 'shortcut'
  | 'font'
  | 'other'

export type ReadState = 'read' | 'info-only' | 'failed' | 'pending' | 'excluded'
export type LibrarySort = 'received-desc' | 'modified-desc' | 'modified-asc' | 'size-desc' | 'size-asc' | 'name'

/** GET /api/v1/library/items 의 조건. 면의 값은 쉼표로 여럿을 잇는다. 모르는 칸이 있으면 400 */
export interface LibraryItemsQuery {
  q?: string
  group?: string
  kind?: string
  ext?: string
  sourceId?: string
  repoId?: string
  read?: string
  size?: string
  /** d7 · d30 · d365 · none · y2025 */
  date?: string
  dup?: '1'
  /** '1' 이면 버전 묶음에 든 것 전부, 묶음 ID 면 그 묶음만 */
  chain?: string
  secret?: '1'
  batchId?: string
  sort?: LibrarySort
  page?: number
  pageSize?: number
}

export interface FacetLine {
  key: string
  label: string
  count: number
}

export interface LibraryFacets {
  group: FacetLine[]
  kind: FacetLine[]
  ext: FacetLine[]
  source: FacetLine[]
  repo: FacetLine[]
  read: FacetLine[]
  size: FacetLine[]
  date: FacetLine[]
  flags: { dup: number; chain: number; secret: number }
}

export interface LibraryRow {
  id: string
  name: string
  path: string
  sourceId: string
  sourceName: string
  repoId: string | null
  kind: string
  group: TypeGroup
  groupLabel: string
  extension: string
  sizeBytes: number
  modifiedAt: string | null
  receivedAt: string
  read: ReadState
  readFailure: string | null
  storage: string
  secretSuspect: boolean
  vanished: boolean
  /** 같은 내용의 자료 수(자기 포함) */
  sameContentCount: number
  chainId: string | null
  batchId: string
}

export interface LibraryItemsResponse {
  rows: LibraryRow[]
  total: number
  /** 조건 없이 볼 수 있는 자료 전체 수 */
  all: number
  totalBytes: number
  page: number
  pageSize: number
  sort: LibrarySort
  facets: LibraryFacets
}

export interface LibraryPlace {
  itemId: string
  name: string
  path: string
  sourceId: string
  sourceName: string
  sizeBytes: number
  modifiedAt: string | null
  receivedAt: string
  storage: string
}

export interface IdenticalGroup {
  id: string
  hash: string
  sizeBytes: number
  count: number
  extraBytes: number
  places: LibraryPlace[]
}

export type Confidence = 'high' | 'medium' | 'low'

export interface ChainMember extends LibraryPlace {
  marks: string[]
  sameAsPrevious: boolean
  latestCandidate: boolean
}

export interface VersionChainGuess {
  id: string
  title: string
  extension: string
  decidedBy: 'rule' | 'llm' | 'person'
  confidence: Confidence
  basis: string[]
  cautions: string[]
  /** 고친 날짜 순서(옛것 → 새것) */
  members: ChainMember[]
}

export interface LibraryDuplicatesResponse {
  identical: { groups: IdenticalGroup[]; totalGroups: number; totalItems: number; extraBytes: number }
  chains: { groups: VersionChainGuess[]; totalGroups: number; totalItems: number }
  limit: number
}

export interface LineageDerivation {
  kind: string
  kindLabel: string
  processor: string
  processorVersion: string
  grade: FeatureGrade
  status: string
  statusLabel: string
  failureReason: string | null
  failureDetail: string | null
  quality: string | null
  method: string | null
  chars: number | null
  pages: number | null
  outputPath: string | null
  createdAt: string
  updatedAt: string
}

export interface LineageRevision {
  revisionId: string
  seq: number
  current: boolean
  hash: string
  sizeBytes: number
  modifiedAt: string | null
  seenAt: string
  batchId: string
  batchNo: number | null
  storage: string
  recoverable: boolean
  gitCommit: string | null
  sizeDelta: number | null
  derivations: LineageDerivation[]
}

export interface LineageBatchLine {
  batchId: string
  batchNo: number
  label: string
  startedAt: string
  outcome: string
  outcomeLabel: string
  reason: string | null
  reasonLabel: string | null
}

export interface ItemLineage {
  itemId: string
  name: string
  origin: {
    sourceId: string
    sourceName: string
    sourceKind: string
    rootPath: string | null
    path: string
    originPath: string | null
    repo: { id: string; name: string; branch: string | null } | null
    firstBatchId: string
    firstBatchNo: number | null
    receivedAt: string
    vanishedAt: string | null
  }
  /** 새것 → 옛것 */
  revisions: LineageRevision[]
  batches: LineageBatchLine[]
  sameContent: LibraryPlace[]
  chain: VersionChainGuess | null
}

export type FeatureGrade = 'none' | 'local' | 'llm'
export type FeatureState = 'on' | 'off' | 'not-built'

export const GRADE_LABEL: Record<FeatureGrade, string> = {
  none: 'LLM 없이 됨',
  local: '이 PC에서 계산',
  llm: 'LLM 필요',
}

export interface FeatureLine {
  key: string
  area: string
  label: string
  grade: FeatureGrade
  state: FeatureState
  how: string
  facts: string[]
}

export interface FeaturesResponse {
  grades: { key: FeatureGrade; label: string; note: string; count: number; on: number }[]
  features: FeatureLine[]
  embedding: { ready: boolean; model: string | null }
  llm: { connected: boolean }
  usage: {
    derivations: { kind: string; kindLabel: string; processor: string; grade: FeatureGrade; done: number; failed: number }[]
    jobs: { kind: string; grade: FeatureGrade; done: number; waiting: number; failed: number }[]
  }
}

export function fetchLibraryItems(query: LibraryItemsQuery): Promise<LibraryItemsResponse> {
  return api.get<LibraryItemsResponse>(`/v1/library/items${toQueryString(query)}`)
}

export function fetchLibraryDuplicates(): Promise<LibraryDuplicatesResponse> {
  return api.get<LibraryDuplicatesResponse>('/v1/library/duplicates')
}

export function fetchLineage(itemId: string): Promise<ItemLineage> {
  return api.get<ItemLineage>(`/v1/library/items/${encodeURIComponent(itemId)}/lineage`)
}

export function fetchFeatures(): Promise<FeaturesResponse> {
  return api.get<FeaturesResponse>('/v1/features')
}

/**
 * 조회 열쇠. 자료가 바뀌면(묶음이 끝남 등) 함께 낡게 하려고 자료 조회의 열쇠('items')로 시작한다 —
 * api/hooks.ts 의 상태 조회가 itemKeys.all 을 낡은 것으로 표시할 때 같이 다시 받는다.
 */
export const libraryKeys = {
  items: (query: LibraryItemsQuery) => ['items', 'library', toQueryString(query)] as const,
  duplicates: ['items', 'library-duplicates'] as const,
  lineage: (itemId: string) => ['items', 'library-lineage', itemId] as const,
  features: ['real', 'features'] as const,
}

/** 면 거르기 목록. 조건을 바꾸는 동안 앞 결과를 그대로 둔다(면이 깜빡이지 않게) */
export function useLibraryItems(query: LibraryItemsQuery) {
  return useQuery({
    queryKey: libraryKeys.items(query),
    queryFn: () => fetchLibraryItems(query),
    placeholderData: keepPreviousData,
  })
}

export function useLibraryDuplicates() {
  return useQuery({ queryKey: libraryKeys.duplicates, queryFn: fetchLibraryDuplicates })
}

export function useLineage(itemId: string) {
  return useQuery({ queryKey: libraryKeys.lineage(itemId), queryFn: () => fetchLineage(itemId), enabled: itemId !== '', retry: false })
}

export function useFeatures() {
  return useQuery({ queryKey: libraryKeys.features, queryFn: fetchFeatures })
}
