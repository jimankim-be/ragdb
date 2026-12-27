/**
 * /api/v1/library, /api/v1/features — 자료 카드와 면 거르기, 중복과 버전 묶음, 계보, 기능 등급 등록부.
 *
 *   GET /api/v1/library/items                  자료 목록(면마다 건수, 정렬, 이름·경로 거르기)
 *   GET /api/v1/library/duplicates             같은 내용의 자료 묶음 + 이름이 비슷한 판의 묶음(버전 사슬 추정)
 *   GET /api/v1/library/items/:id/lineage      자료 하나의 계보(원본 · 판의 이력 · 읽어 낸 결과 · 들어온 묶음)
 *   GET /api/v1/features                       기능 등급 등록부(LLM 없이 됨 / 이 PC에서 계산 / LLM 필요)
 *
 * 모두 조회입니다(장부를 고치지 않습니다). 받는 조건은 zod 스키마가, 응답 모양은 아래 형이 원본입니다.
 * 추정(버전 묶음)에는 근거·후보·확신 정도를 함께 싣습니다 — 나중에 LLM 이 판정을 보강할 때 같은 칸을 씁니다.
 */
import { z } from 'zod'

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[0-9a-z_]+$`), `${prefix} 로 시작하는 ID 여야 합니다`)

/** 쉼표로 이은 여러 값(면 하나에서 여럿을 고를 수 있습니다) */
const multi = z.string().max(2000).optional()

// ───────────────────────────── 값 이름 ─────────────────────────────

/** 종류 묶음 — 섞인 폴더를 한눈에 보는 큰 갈래. 확장자와 자료 종류에서 정합니다 */
export const TYPE_GROUPS = [
  'document',
  'sheet',
  'slides',
  'image',
  'video',
  'audio',
  'archive',
  'installer',
  'code',
  'config',
  'mail',
  'design',
  'shortcut',
  'font',
  'other',
] as const
export type TypeGroup = (typeof TYPE_GROUPS)[number]

export const TYPE_GROUP_LABEL: Record<TypeGroup, string> = {
  document: '문서',
  sheet: '표',
  slides: '발표 자료',
  image: '그림',
  video: '영상',
  audio: '소리',
  archive: '압축',
  installer: '설치 파일',
  code: '소스코드',
  config: '설정·데이터',
  mail: '메일',
  design: '디자인·도면',
  shortcut: '바로가기',
  font: '글꼴',
  other: '기타',
}

/** 읽기 상태(면). info-only 는 글을 읽어 낼 수 없는 형식이라 파일 정보만 남긴 것 */
export const READ_STATES = ['read', 'info-only', 'failed', 'pending', 'excluded'] as const
export type ReadState = (typeof READ_STATES)[number]
export const READ_STATE_LABEL: Record<ReadState, string> = {
  read: '읽음',
  'info-only': '파일 정보만',
  failed: '읽기 실패',
  pending: '아직 읽지 않음',
  excluded: '뺌',
}

/** 크기 구간 */
export const SIZE_BUCKETS = ['empty', 'tiny', 'small', 'medium', 'large', 'huge'] as const
export type SizeBucket = (typeof SIZE_BUCKETS)[number]
export const SIZE_BUCKET_LABEL: Record<SizeBucket, string> = {
  empty: '빈 파일(0B)',
  tiny: '100KB 미만',
  small: '100KB ~ 1MB',
  medium: '1MB ~ 10MB',
  large: '10MB ~ 100MB',
  huge: '100MB 이상',
}

export const LIBRARY_SORTS = ['received-desc', 'modified-desc', 'modified-asc', 'size-desc', 'size-asc', 'name'] as const
export type LibrarySort = (typeof LIBRARY_SORTS)[number]

// ───────────────────────────── GET /api/v1/library/items ─────────────────────────────

export const LibraryItemsQuery = z
  .object({
    /** 파일 이름·경로에 든 글자(대소문자 구분 없음). 띄어 쓴 낱말은 모두 들어 있어야 합니다. 본문 검색이 아닙니다 */
    q: z.string().trim().max(200).optional(),
    /** 종류 묶음(TypeGroup), 쉼표로 여럿 */
    group: multi,
    /** 형식(자료 종류 ItemKind. 예: document/pdf), 쉼표로 여럿 */
    kind: multi,
    /** 확장자(점 없이 소문자. 없는 것은 none), 쉼표로 여럿 */
    ext: multi,
    /** 수집 경로 ID, 쉼표로 여럿 */
    sourceId: multi,
    /** 저장소 ID(저장소 밖의 자료는 none), 쉼표로 여럿 */
    repoId: multi,
    /** 읽기 상태(ReadState), 쉼표로 여럿 */
    read: multi,
    /** 크기 구간(SizeBucket), 쉼표로 여럿 */
    size: multi,
    /** 파일을 고친 날짜: d7 · d30 · d365(최근 며칠), y2025(그 해), none(날짜 없음) */
    date: z
      .string()
      .regex(/^(d7|d30|d365|none|y\d{4})$/, 'd7 · d30 · d365 · none · y2025 가운데 하나여야 합니다')
      .optional(),
    /** 1 이면 같은 내용의 자료가 또 있는 것만 */
    dup: z.enum(['1']).optional(),
    /** 1 이면 버전 묶음(이름이 비슷한 판)에 든 것만. 묶음 ID 를 주면 그 묶음만 */
    chain: z.string().max(64).optional(),
    /** 1 이면 비밀 값으로 의심되는 것만 */
    secret: z.enum(['1']).optional(),
    /** 이 묶음이 지금 판을 들여온 자료만 */
    batchId: idOf('bat_').optional(),
    sort: z.enum(LIBRARY_SORTS).default('received-desc'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict()
export type LibraryItemsQuery = z.infer<typeof LibraryItemsQuery>

export interface FacetLine {
  key: string
  label: string
  count: number
}

/** 면 하나의 건수는 '그 면만 빼고 나머지 조건을 건' 자료에서 셉니다(고른 값을 바꿔 볼 수 있게) */
export interface LibraryFacets {
  group: FacetLine[]
  kind: FacetLine[]
  ext: FacetLine[]
  source: FacetLine[]
  repo: FacetLine[]
  read: FacetLine[]
  size: FacetLine[]
  date: FacetLine[]
  /** 같은 내용이 또 있는 자료 수, 버전 묶음에 든 자료 수, 비밀 값 의심 자료 수(지금 조건 안에서) */
  flags: { dup: number; chain: number; secret: number }
}

export interface LibraryRow {
  id: string
  name: string
  /** 수집 경로 안에서의 길(원래 모양) */
  path: string
  sourceId: string
  sourceName: string
  repoId: string | null
  /** 자료 종류(ItemKind) */
  kind: string
  group: TypeGroup
  groupLabel: string
  /** 점 없는 소문자 확장자. 없으면 빈 글자 */
  extension: string
  sizeBytes: number
  /** 파일을 고친 날(한국 날짜). 모르면 null */
  modifiedAt: string | null
  receivedAt: string
  read: ReadState
  /** 읽기 실패의 까닭(ReadFailureReason). 실패가 아니면 null */
  readFailure: string | null
  storage: string
  secretSuspect: boolean
  /** 원본 자리에서 사라진 자료 */
  vanished: boolean
  /** 같은 내용의 자료 수(자기 포함). 1 이면 혼자 */
  sameContentCount: number
  /** 든 버전 묶음의 ID. 없으면 null */
  chainId: string | null
  /** 지금 판을 들여온 묶음 */
  batchId: string
}

export interface LibraryItemsResponse {
  rows: LibraryRow[]
  /** 조건에 맞는 자료 수 */
  total: number
  /** 조건 없이 볼 수 있는 자료 전체 수 */
  all: number
  /** 조건에 맞는 자료의 용량 합 */
  totalBytes: number
  page: number
  pageSize: number
  sort: LibrarySort
  facets: LibraryFacets
}

// ───────────────────────────── GET /api/v1/library/duplicates ─────────────────────────────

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

/** 내용이 완전히 같은 자료의 묶음(내용 해시가 같음) */
export interface IdenticalGroup {
  id: string
  /** 내용 해시의 앞 12자 */
  hash: string
  sizeBytes: number
  count: number
  /** 한 벌만 남기면 줄어드는 원본 용량(크기 × (건수 − 1)). 보관소는 같은 내용을 한 번만 두므로 보관소 용량은 이미 한 벌입니다 */
  extraBytes: number
  /** 받은 순서. 첫째가 먼저 받은 것 */
  places: LibraryPlace[]
}

export type Confidence = 'high' | 'medium' | 'low'

export interface ChainMember extends LibraryPlace {
  /** 이름에서 찾은 표지(예: 'v2', '최종', '복사본 (1)'). 없으면 빈 배열 */
  marks: string[]
  /** 바로 앞 판과 내용이 같음 */
  sameAsPrevious: boolean
  /** 가장 나중 판으로 보이는 후보 */
  latestCandidate: boolean
}

/** 이름이 비슷한 판의 묶음 — 규칙으로 추정한 것이라 틀릴 수 있습니다 */
export interface VersionChainGuess {
  id: string
  /** 표지를 뗀 이름(묶음의 제목) */
  title: string
  extension: string
  /** 누가 판정했나. 지금은 규칙뿐이고, LLM 보강이 들어오면 'llm' 이 더해집니다 */
  decidedBy: 'rule' | 'llm' | 'person'
  confidence: Confidence
  /** 이렇게 묶은 근거(쉬운 문장) */
  basis: string[]
  /** 살펴볼 점(이름의 순서와 날짜의 순서가 다름 등). 없으면 빈 배열 */
  cautions: string[]
  /** 고친 날짜 순서(옛것 → 새것) */
  members: ChainMember[]
}

export interface LibraryDuplicatesResponse {
  identical: {
    groups: IdenticalGroup[]
    totalGroups: number
    totalItems: number
    extraBytes: number
  }
  chains: {
    groups: VersionChainGuess[]
    totalGroups: number
    totalItems: number
  }
  /** 응답에 싣는 묶음 수의 상한(넘는 묶음은 total* 에만 셉니다) */
  limit: number
}

export const LibraryDuplicatesQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(200) }).strict()

// ───────────────────────────── GET /api/v1/library/items/:id/lineage ─────────────────────────────

export const ItemIdParam = z.object({ id: idOf('itm_') }).strict()

export interface LineageDerivation {
  /** 결과물의 종류(text: 읽어 낸 글, fts: 낱말 색인 …) */
  kind: string
  kindLabel: string
  processor: string
  processorVersion: string
  /** 기능 등급 */
  grade: 'none' | 'local' | 'llm'
  status: string
  statusLabel: string
  failureReason: string | null
  failureDetail: string | null
  quality: string | null
  method: string | null
  chars: number | null
  pages: number | null
  /** 결과 파일(데이터 폴더 기준의 상대 경로). 없으면 null */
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
  /** 이 판을 본 때 */
  seenAt: string
  batchId: string
  batchNo: number | null
  storage: string
  /** 보관소나 원본 자리에서 다시 꺼낼 수 있는가 */
  recoverable: boolean
  gitCommit: string | null
  /** 바로 앞 판과 견준 크기 차이(바이트). 첫 판은 null */
  sizeDelta: number | null
  /** 이 판의 내용에서 만든 결과물 */
  derivations: LineageDerivation[]
}

export interface LineageBatchLine {
  batchId: string
  batchNo: number
  label: string
  startedAt: string
  /** 그 묶음에서 이 자료가 어떻게 됐나(batch_entry.outcome) */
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
    /** 수집 경로의 뿌리(이 PC의 위치). 모르면 null */
    rootPath: string | null
    /** 수집 경로 안에서의 길 */
    path: string
    /** 원본 파일의 전체 위치(지금 판을 볼 때 적은 것). 모르면 null */
    originPath: string | null
    repo: { id: string; name: string; branch: string | null } | null
    firstBatchId: string
    firstBatchNo: number | null
    receivedAt: string
    vanishedAt: string | null
  }
  /** 판의 이력(새것 → 옛것) */
  revisions: LineageRevision[]
  /** 이 자료가 나온 묶음(새것 → 옛것) */
  batches: LineageBatchLine[]
  /** 같은 내용이 있는 다른 자리 */
  sameContent: LibraryPlace[]
  /** 든 버전 묶음. 없으면 null */
  chain: VersionChainGuess | null
}

// ───────────────────────────── GET /api/v1/features ─────────────────────────────

export type FeatureGrade = 'none' | 'local' | 'llm'
export const FEATURE_GRADE_LABEL: Record<FeatureGrade, string> = {
  none: 'LLM 없이 됨',
  local: '이 PC에서 계산',
  llm: 'LLM 필요',
}

/** on: 지금 됨 · off: 만들어져 있지만 꺼져 있거나 연결이 없음 · not-built: 아직 만들지 않음 */
export type FeatureState = 'on' | 'off' | 'not-built'

export interface FeatureLine {
  key: string
  /** 묶음 이름(넣기, 읽기, 찾기, 정리 …) */
  area: string
  label: string
  grade: FeatureGrade
  state: FeatureState
  /** 한 줄 설명(무엇으로 하는가) */
  how: string
  /** 서버가 가진 사실(처리기 판, 만든 결과물 수 등). 없으면 빈 배열 */
  facts: string[]
}

export interface FeaturesResponse {
  grades: { key: FeatureGrade; label: string; note: string; count: number; on: number }[]
  features: FeatureLine[]
  /** 지금 연결 상태 */
  embedding: { ready: boolean; model: string | null }
  llm: { connected: boolean }
  /** 장부에 남은 실적: 결과물(derivation)과 작업(job)을 등급별로 센 것 */
  usage: {
    derivations: { kind: string; kindLabel: string; processor: string; grade: FeatureGrade; done: number; failed: number }[]
    jobs: { kind: string; grade: FeatureGrade; done: number; waiting: number; failed: number }[]
  }
}
