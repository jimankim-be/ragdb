/**
 * /api/v1/index-export, /api/v1/datasets — .md 색인 써 내기와 데이터세트(자료 묶음 · 준비 상태 · 조각 · jsonl).
 *
 *   GET  /api/v1/index-export                 써 낼 것의 미리 보기(몇 건, 무엇이 빠지는지, 기본 자리, 지난번 기록)
 *   POST /api/v1/index-export                 .md 색인 쓰기(AGENTS.md · index.md · items/<자료 ID>.md). 다시 쓰면 바뀐 것만
 *   GET  /api/v1/datasets                     데이터세트 목록
 *   GET  /api/v1/datasets/options             고를 수 있는 조건(수집 경로 · 종류 · 확장자 · 카테고리)과 건수
 *   POST /api/v1/datasets/preview             저장하지 않은 조건으로 몇 건이 잡히는지와 준비 상태
 *   POST /api/v1/datasets                     만들기
 *   GET  /api/v1/datasets/:id                 하나(준비 상태 점검표, 든 자료의 앞부분, 써 낸 기록)
 *   POST /api/v1/datasets/:id                 고치기(이름 · 소개 · 조건 · 조각 설정)
 *   POST /api/v1/datasets/:id/delete          지우기(묶음의 정의만. 자료와 써 낸 파일은 그대로)
 *   GET  /api/v1/datasets/:id/chunks          자료 하나를 조각으로 나눈 모습
 *   POST /api/v1/datasets/:id/export          조각 jsonl 로 내보내기(chunks.jsonl · dataset.json · README.md)
 *
 * 벡터 계산은 하지 않습니다. 조각의 메타데이터에는 나중에 임베딩·LLM 보강이 얹힐 칸(summary_origin 등)을 남깁니다.
 * 받는 값은 zod 스키마가, 응답 모양은 아래 형이 원본입니다.
 */
import { z } from 'zod'
import { TYPE_GROUPS } from './library.ts'

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[0-9a-z_]+$`), `${prefix} 로 시작하는 ID 여야 합니다`)

export const DatasetIdParam = z.object({ id: idOf('dst_') }).strict()

/** 써 낼 폴더(이 PC 의 절대 경로). 주지 않으면 데이터 폴더 아래의 기본 자리 */
const OutDir = z.string().trim().min(1).max(4096)

// ───────────────────────────── 고르는 조건 · 조각 설정 ─────────────────────────────

/** 자료를 고르는 조건. 칸마다 비어 있으면 '가리지 않음'이고, 칸 사이는 '그리고'입니다 */
export const DatasetRecipe = z
  .object({
    sourceIds: z.array(idOf('src_')).max(500).default([]),
    /** 종류 묶음(문서 · 표 · 소스코드 …) */
    groups: z.array(z.enum(TYPE_GROUPS)).max(TYPE_GROUPS.length).default([]),
    /** 확장자(점 없이 소문자) */
    exts: z.array(z.string().trim().toLowerCase().min(1).max(20)).max(200).default([]),
    /** 카테고리 ID. 카테고리 기능이 없으면 쓰이지 않습니다 */
    categoryIds: z.array(z.string().min(1).max(100)).max(500).default([]),
    /** 파일 이름·경로에 든 글자(대소문자 구분 없음). 띄어 쓴 낱말은 모두 들어 있어야 합니다 */
    q: z.string().trim().max(200).default(''),
  })
  .strict()
export type DatasetRecipe = z.infer<typeof DatasetRecipe>

export const CHUNK_MAX_DEFAULT = 1200
export const ChunkOptions = z
  .object({
    /** 조각 하나의 글자 수 한도 */
    maxChars: z.coerce.number().int().min(200).max(8000).default(CHUNK_MAX_DEFAULT),
    /** 이웃한 조각이 겹치는 글자 수(같은 제목 아래에서만). 한도의 절반을 넘지 못합니다 */
    overlapChars: z.coerce.number().int().min(0).max(2000).default(0),
  })
  .strict()
  .refine((value) => value.overlapChars * 2 <= value.maxChars, { message: '겹치는 글자 수는 한도의 절반 이하여야 합니다', path: ['overlapChars'] })
export type ChunkOptions = z.infer<typeof ChunkOptions>

// ───────────────────────────── 받는 값 ─────────────────────────────

export const IndexExportBody = z.object({ dir: OutDir.optional() }).strict()
export type IndexExportBody = z.infer<typeof IndexExportBody>

export const DatasetPreviewBody = z.object({ recipe: DatasetRecipe, chunk: ChunkOptions.optional() }).strict()
export type DatasetPreviewBody = z.infer<typeof DatasetPreviewBody>

const DatasetName = z.string().trim().min(1).max(80)
const DatasetNote = z.string().trim().max(300)

export const CreateDatasetBody = z
  .object({ name: DatasetName, note: DatasetNote.default(''), recipe: DatasetRecipe, chunk: ChunkOptions.optional() })
  .strict()
export type CreateDatasetBody = z.infer<typeof CreateDatasetBody>

export const UpdateDatasetBody = z
  .object({ name: DatasetName.optional(), note: DatasetNote.optional(), recipe: DatasetRecipe.optional(), chunk: ChunkOptions.optional() })
  .strict()
export type UpdateDatasetBody = z.infer<typeof UpdateDatasetBody>

export const DatasetChunksQuery = z
  .object({
    /** 볼 자료. 주지 않으면 글이 있는 첫 자료 */
    itemId: idOf('itm_').optional(),
    /** 저장된 설정 대신 시험해 볼 값 */
    maxChars: z.coerce.number().int().min(200).max(8000).optional(),
    overlapChars: z.coerce.number().int().min(0).max(2000).optional(),
  })
  .strict()
export type DatasetChunksQuery = z.infer<typeof DatasetChunksQuery>

export const DatasetExportBody = z.object({ dir: OutDir.optional() }).strict()
export type DatasetExportBody = z.infer<typeof DatasetExportBody>

// ───────────────────────────── 응답 ─────────────────────────────

/** 자료가 써 내기에서 어떻게 되는지 */
export const EXPORT_STATES = ['text', 'info-only', 'empty', 'failed', 'pending', 'secret', 'quarantine', 'excluded'] as const
export type ExportState = (typeof EXPORT_STATES)[number]
export const EXPORT_STATE_LABEL: Record<ExportState, string> = {
  text: '글 있음',
  'info-only': '파일 정보만(글 없음)',
  empty: '빈 글',
  failed: '읽기 실패',
  pending: '아직 읽지 않음',
  secret: '비밀 값 의심',
  quarantine: '격리 구역',
  excluded: '정리에서 뺌',
}

/** 빠지거나 목록에만 실리는 자료의 한 줄(까닭마다) */
export interface ExportSkipLine {
  state: Exclude<ExportState, 'text'> | 'duplicate'
  label: string
  count: number
  /** 어떻게 되는지: left-out 은 아예 싣지 않음, listed 는 목록에 이름만 */
  effect: 'left-out' | 'listed'
  /** 경로 몇 개(앞에서부터) */
  examples: string[]
}

export interface ExportRunLine {
  at: string
  dir: string
  /** 그때의 숫자(써 낸 종류마다 칸이 다릅니다) */
  numbers: Record<string, number>
}

export interface IndexExportPlan {
  /** 주지 않으면 쓰는 자리 */
  defaultDir: string
  /** 볼 수 있는 자료 전체 */
  total: number
  /** 글과 함께 쓰는 자료 */
  withText: number
  /** 목록에 이름만 싣는 자료(글 없음 · 읽기 실패 · 아직 읽지 않음) */
  listedOnly: number
  /** 아예 싣지 않는 자료(비밀 값 의심 · 격리 · 뺌) */
  leftOut: number
  sources: number
  /** 카테고리 기능이 있고 분류된 자료가 있으면 true */
  categories: boolean
  skipped: ExportSkipLine[]
  lastRun: ExportRunLine | null
}

export interface IndexExportResult {
  dir: string
  at: string
  /** 처음 읽을 파일 */
  entryFiles: string[]
  /** 자료 글 파일(items/*.md): 새로 썼거나 바뀐 것 · 그대로 둔 것 · 지운 것(자료가 빠졌거나 사라짐) */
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
  /** 카테고리 기능이 없거나 분류된 자료가 없으면 빈 배열 */
  categories: DatasetOptionLine[]
}

export type ReadinessStatus = 'pass' | 'warn' | 'fail'

export interface ReadinessCheck {
  key: 'has-items' | 'read-failed' | 'not-read' | 'no-text' | 'duplicates' | 'secret' | 'lengths' | 'chunks'
  label: string
  status: ReadinessStatus
  /** 걸린 건수. 건수로 말하지 않는 줄은 null */
  count: number | null
  /** 한 줄 설명(무엇이고, 내보낼 때 어떻게 되는지) */
  detail: string
  /** 살펴보러 갈 화면 주소. 없으면 null */
  goto: string | null
}

export interface LengthBucket {
  key: 'tiny' | 'short' | 'medium' | 'long' | 'huge'
  label: string
  count: number
}

export interface DatasetReadiness {
  /** ready: 내보낼 수 있음 · not-ready: 내보낼 글이 없음 · empty: 잡힌 자료가 없음 */
  verdict: 'ready' | 'not-ready' | 'empty'
  verdictText: string
  /** 조건에 잡힌 자료 */
  items: number
  /** 내보내기에 들어가는 자료(글이 있고, 같은 내용은 한 벌) */
  usable: number
  checks: ReadinessCheck[]
  /** 글 길이 분포(내보내기에 들어가는 자료) */
  lengths: { buckets: LengthBucket[]; totalChars: number; median: number; max: number }
  /** 조각 수 어림(글자 수로 셈). 실제 수는 내보낼 때 나옵니다 */
  chunkEstimate: number
  chunk: ChunkOptions
  /** 판정을 누가 했는지 — 나중에 LLM 점검이 얹히면 'llm' 줄이 더해집니다 */
  decidedBy: 'rule'
}

export interface DatasetItemLine {
  id: string
  name: string
  path: string
  sourceName: string
  state: ExportState | 'duplicate'
  stateLabel: string
  chars: number
}

export interface DatasetSummary {
  id: string
  name: string
  note: string
  recipe: DatasetRecipe
  /** 조건을 글로 옮긴 것 */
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
  /** 볼 수 있는 자료 전체(묶음을 만들 재료가 있는지) */
  totalItems: number
}

export interface DatasetPreviewResponse {
  recipeText: string[]
  readiness: DatasetReadiness
  sample: DatasetItemLine[]
}

export interface DatasetDetail extends DatasetSummary {
  readiness: DatasetReadiness
  /** 잡힌 자료의 앞부분(내보내기에 들어가는 것부터) */
  sample: DatasetItemLine[]
  defaultExportDir: string
  exports: ExportRunLine[]
}

export interface ChunkLine {
  index: number
  text: string
  /** 이 조각이 놓인 제목의 길(바깥 제목 → 안쪽 제목) */
  headings: string[]
  /** 쪽 표지가 있는 글이면 조각이 시작하는 쪽 */
  page: number | null
  chars: number
}

export interface DatasetChunksResponse {
  itemId: string | null
  name: string | null
  chunk: ChunkOptions
  /** 이 자료의 글자 수와 조각 수 */
  chars: number
  total: number
  /** 앞의 조각들(많으면 잘라 보냅니다) */
  chunks: ChunkLine[]
  /** 골라 볼 수 있는 자료(글이 있는 것, 앞에서부터) */
  items: Array<{ id: string; name: string; chars: number }>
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

export interface DatasetDeleteResponse {
  id: string
  deleted: true
}
