import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { DuplicateGroup, VersionChain } from '@/model/category'
import type { CountLine, Paged } from '@/model/common'
import type { ItemId } from '@/model/ids'
import type {
  ClassificationState,
  CuratedDoc,
  ItemCard,
  ItemListRow,
  QuarantineReason,
  RawItem,
  RawKind,
} from '@/model/item'
import { api } from './client'
import { toQueryString } from './query'

/**
 * 자료 목록과 자료 상세.
 *
 * 응답의 total 은 화면에 보일 건수이고 available 은 실제로 넘겨 볼 수 있는 줄 수다.
 * 둘이 다를 수 있으므로 화면은 available 까지만 넘겨 보인다.
 */

/** 자료의 처리 상태(면 필터). 줄의 여러 칸을 묶어 한 낱말로 본 것 */
export type ItemStateFilter =
  | 'classified' // 분류됨(확정·가정·질문함)
  | 'unclassified' // 미분류
  | 'failed' // 읽기 실패
  | 'excluded' // 정리에서 뺌
  | 'waiting' // 아직 읽지 않았거나 분류 전

export type ItemSort = 'date-desc' | 'date-asc' | 'received-desc' | 'title'

/** GET /api/items 의 조건. 모두 선택 사항이고, 여러 개를 주면 모두 맞는 줄만 나온다 */
export interface ItemListQuery {
  /** 1부터 */
  page?: number
  /** 기본 50, 최대 200 */
  pageSize?: number
  /** 제목·파일 이름·경로에 든 낱말(대소문자 구분 없음) */
  q?: string
  kind?: RawKind
  sourceId?: string
  /** 카테고리 ID. 'none' 이면 카테고리가 없는 것 */
  categoryId?: string
  /** 카테고리 후보에 묶인 자료 */
  candidateId?: string
  classification?: ClassificationState
  state?: ItemStateFilter
  /** 격리 구역의 칸. 'any' 면 격리 구역에 있는 것 전부 */
  quarantine?: QuarantineReason | 'any'
  datasetId?: string
  projectId?: string
  repoId?: string
  batchId?: string
  duplicateGroup?: string
  versionChain?: string
  /** 'true' 면 대표 자료(본문까지 있는 것)만 */
  featured?: boolean
  sort?: ItemSort
}

export interface ItemFacets {
  kind: CountLine<RawKind>[]
  state: CountLine<ItemStateFilter>[]
  classification: CountLine<ClassificationState>[]
  source: CountLine[]
}

export interface ItemListResponse extends Paged<ItemListRow> {
  /** 조건에 맞는 자료 전체를 면마다 센 것(건수는 대신하는 건수의 합) */
  facets: ItemFacets
}

/** GET /api/items/:itemId */
export interface ItemDetail {
  row: ItemListRow
  /**
   * 본문까지 있는 대표 자료인가. false 면 목록의 한 줄만 있고 raws·card·curated 가 없다
   * (화면은 줄의 정보만 보인다).
   */
  hasBody: boolean
  /** 원본. 메일 스레드면 메일 여러 통 */
  raws: RawItem[]
  /** 자료 카드. 아직 읽지 않은 자료는 null. LLM·임베딩을 쓰는지가 반영돼 있다 */
  card: ItemCard | null
  /** 정리본. 읽지 못했거나 아직 읽지 않았으면 null */
  curated: CuratedDoc | null
  /** 이 자료를 대표로 고른 까닭 */
  why: string | null
  /** "이것과 비슷한 자료"(임베딩이 켜져 있을 때만) */
  similar: ItemListRow[]
  parent: ItemListRow | null
  children: ItemListRow[]
  duplicateGroup: DuplicateGroup | null
  versionChain: VersionChain | null
  /** 사슬에 속한 다른 버전의 줄(사슬 순서) */
  versions: ItemListRow[]
}

/** GET /api/duplicates — 중복 묶음과 버전 사슬 */
export interface DuplicatesResponse {
  /** 열어 볼 수 있는 묶음 */
  groups: DuplicateGroup[]
  chains: VersionChain[]
  /** 화면에 보일 전체 수. 분류가 끝나기 전에는 null */
  totals: {
    identicalGroups: number
    identicalItems: number
    nearGroups: number
    /** 임베딩이 꺼져 있으면 0 */
    semanticGroups: number
    versionChains: number
    chainsWithoutCanonical: number
  } | null
}

export const itemKeys = {
  all: ['items'] as const,
  list: (query: ItemListQuery) => ['items', 'list', toQueryString(query)] as const,
  detail: (itemId: ItemId | string) => ['items', 'detail', itemId] as const,
  duplicates: ['items', 'duplicates'] as const,
}

export function fetchItems(query: ItemListQuery = {}): Promise<ItemListResponse> {
  return api.get<ItemListResponse>(`/items${toQueryString(query)}`)
}

export function fetchItem(itemId: ItemId | string): Promise<ItemDetail> {
  return api.get<ItemDetail>(`/items/${encodeURIComponent(itemId)}`)
}

export function fetchDuplicates(): Promise<DuplicatesResponse> {
  return api.get<DuplicatesResponse>('/duplicates')
}

/** 자료 목록. 조건이 바뀌는 동안 앞 쪽의 줄을 그대로 보여 준다 */
export function useItems(query: ItemListQuery = {}) {
  return useQuery({
    queryKey: itemKeys.list(query),
    queryFn: () => fetchItems(query),
    placeholderData: keepPreviousData,
  })
}

export function useItem(itemId: ItemId | string | undefined) {
  return useQuery({
    queryKey: itemKeys.detail(itemId ?? ''),
    queryFn: () => fetchItem(itemId ?? ''),
    enabled: itemId !== undefined && itemId !== '',
  })
}

export function useDuplicates() {
  return useQuery({ queryKey: itemKeys.duplicates, queryFn: fetchDuplicates })
}
