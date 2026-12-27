/** GET /api/items, /api/items/:itemId, /api/duplicates — 원본: web/src/api/items.ts */
import type {
  ClassificationState,
  CountLine,
  CuratedDoc,
  DuplicateGroup,
  ItemCard,
  ItemListRow,
  Paged,
  QuarantineReason,
  RawItem,
  RawKind,
  VersionChain,
} from '../web-model.ts'

/** 자료의 처리 상태(면 필터) */
export type ItemStateFilter =
  | 'classified' // 분류됨(확정·가정·질문함)
  | 'unclassified' // 미분류
  | 'failed' // 읽기 실패
  | 'excluded' // 정리에서 뺌
  | 'waiting' // 아직 읽지 않았거나 분류 전

export type ItemSort = 'date-desc' | 'date-asc' | 'received-desc' | 'title'

/** GET /api/items 의 조건. 모두 선택 사항이고, 여러 개를 주면 모두 맞는 줄만 나옵니다 */
export interface ItemListQuery {
  /** 1부터 */
  page?: number
  /** 기본 50, 최대 200 */
  pageSize?: number
  /** 제목·파일 이름·경로에 든 낱말(대소문자 구분 없음). 본문 검색이 아닙니다(본문은 /api/v1/search) */
  q?: string
  kind?: RawKind
  sourceId?: string
  /** 카테고리 ID. 'none' 이면 카테고리가 없는 것 */
  categoryId?: string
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
  /** 가짜 서버 전용 조건. 실제 서버는 받아도 무시합니다 */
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
  /** 조건에 맞는 자료 전체를 면마다 센 것 */
  facets: ItemFacets
}

/** GET /api/items/:itemId */
export interface ItemDetail {
  row: ItemListRow
  /** 가짜 서버 전용 칸(MOCK_HAS_BODY) */
  hasBody: boolean
  /** 원본 */
  raws: RawItem[]
  /** 자료 카드. 아직 읽지 않은 자료는 null */
  card: ItemCard | null
  /** 정리본. 읽지 못했거나 아직 읽지 않았으면 null */
  curated: CuratedDoc | null
  /** 가짜 서버 전용 칸(MOCK_WHY) */
  why: string | null
  /** 비슷한 자료(임베딩이 없으면 빈 배열) */
  similar: ItemListRow[]
  parent: ItemListRow | null
  children: ItemListRow[]
  duplicateGroup: DuplicateGroup | null
  versionChain: VersionChain | null
  versions: ItemListRow[]
}

/** GET /api/duplicates — 중복 묶음과 버전 사슬 */
export interface DuplicatesResponse {
  groups: DuplicateGroup[]
  chains: VersionChain[]
  /** 집계가 아직 없으면 null */
  totals: {
    identicalGroups: number
    identicalItems: number
    nearGroups: number
    /** 임베딩이 없으면 0 */
    semanticGroups: number
    versionChains: number
    chainsWithoutCanonical: number
  } | null
}
