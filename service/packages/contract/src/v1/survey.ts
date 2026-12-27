/**
 * /api/v1 — 넣을 곳 찾기 · 살펴보기 · 가려 받기. 여기의 zod 스키마가 원본입니다(화면 사본: web/src/real/api/survey.ts).
 *
 *   GET  /api/v1/places                              이 PC에서 찾은 곳(이름과 맨 위 층의 개수만)
 *   POST /api/v1/fs/dirs                             화면 안의 폴더 탐색기(폴더 이름만)
 *   POST /api/v1/surveys                             살펴보기 시작(읽기만 하는 작업)
 *   GET  /api/v1/surveys                             둔 것 목록(?batchId= 를 주면 그 묶음을 시작한 살펴보기만)
 *   GET  /api/v1/surveys/:id                         진행과 결과(무더기 한 장)
 *   POST /api/v1/surveys/:id/cancel                  멈추기
 *   GET  /api/v1/surveys/:id/bundles/:key/entries    무더기 안의 줄(쪽 넘기기)
 *   PUT  /api/v1/surveys/:id/selection               무더기·낱개 선택
 *   GET  /api/v1/surveys/:id/estimate                받기 전 용량 어림과 남은 공간
 *   POST /api/v1/surveys/:id/receive                 고른 것만 받기(또는 통째로)
 *
 * 경로는 주소(쿼리)에 싣지 않습니다. 시각은 ISO 글자열, 크기는 바이트입니다.
 * 살펴보기는 원본을 옮기거나 고치지 않고, 파일 내용을 보관소에 복사하지 않습니다.
 */
import { z } from 'zod'
import { STORAGE_CHOICES } from '../ingest-terms.ts'

const count = z.number().int().nonnegative()
const isoTime = z.string()
const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[0-9a-z_]+$`), `${prefix} 로 시작하는 ID 여야 합니다`)

export const PLACE_KINDS = ['downloads', 'desktop', 'documents', 'source'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

export const SURVEY_STATUSES = ['running', 'done', 'failed', 'canceled'] as const
export type SurveyStatus = (typeof SURVEY_STATUSES)[number]

/** 섞인 폴더 / 정돈된 문서 폴더 / 뿌리가 저장소 */
export const SURVEY_VERDICTS = ['mixed', 'tidy', 'repo'] as const
export type SurveyVerdict = (typeof SURVEY_VERDICTS)[number]

/** 무더기 — 화면에 보이는 차례 그대로 */
export const BUNDLE_KEYS = [
  'docs-recent',
  'repos',
  'mail-export',
  'installers',
  'media',
  'duplicates',
  'personal',
  'docs-old',
  'archives',
  'unreadable',
  'unknown',
  'system',
  'chunks',
] as const
export type BundleKey = (typeof BUNDLE_KEYS)[number]

export const BUNDLE_LABEL: Record<BundleKey, string> = {
  'docs-recent': '문서·표·발표 자료 (최근 1년)',
  repos: '안에 든 저장소',
  'mail-export': '메일 내보내기 파일',
  installers: '설치 파일·디스크 이미지',
  media: '그림·영상·소리',
  duplicates: '이미 가진 것과 같은 것, 복사본',
  personal: '개인 서류로 보이는 것',
  'docs-old': '1년 넘게 그대로인 문서',
  archives: '압축 파일',
  unreadable: '읽지 못하는 종류',
  unknown: '무엇인지 모르는 것',
  system: '임시·잠금·비밀 값 파일',
  chunks: '내려가지 않은 폴더',
}

/** 종류에 붙은 기본 자리. receive 인 무더기만 처음에 체크돼 있습니다('확실한 것만') */
export const BUNDLE_SIDE: Record<BundleKey, 'receive' | 'leave'> = {
  'docs-recent': 'receive',
  repos: 'receive',
  'mail-export': 'receive',
  installers: 'leave',
  media: 'leave',
  duplicates: 'leave',
  personal: 'leave',
  'docs-old': 'leave',
  archives: 'leave',
  unreadable: 'leave',
  unknown: 'leave',
  system: 'leave',
  chunks: 'leave',
}

/** 고를 수 없는 무더기(받지 않는 것) */
export const UNSELECTABLE_BUNDLES: readonly BundleKey[] = ['system', 'chunks']

const cloud = z.enum(['onedrive']).nullable()

// ───────────────────────────── GET /api/v1/places ─────────────────────────────

export const PlaceRow = z.object({
  /** 'downloads' | 'desktop' | 'documents' | 'desktop-onedrive' | 'documents-onedrive' | 'src_…' */
  key: z.string(),
  kind: z.enum(PLACE_KINDS),
  label: z.string(),
  /** 보여 줄 전체 위치 */
  path: z.string(),
  cloud,
  /** 맨 위 층의 개수. 읽지 못하면 null */
  top: z.object({ folders: count, files: count }).nullable(),
  sourceId: z.string().nullable(),
  lastReceivedAt: isoTime.nullable(),
  lastSurvey: z.object({ surveyId: z.string(), finishedAt: isoTime, left: count }).nullable(),
})
export type PlaceRow = z.infer<typeof PlaceRow>

export const PlacesResponse = z.object({ places: z.array(PlaceRow), note: z.string() })
export type PlacesResponse = z.infer<typeof PlacesResponse>

// ───────────────────────────── POST /api/v1/fs/dirs ─────────────────────────────

export const DirsBody = z.object({ path: z.string().min(1).max(4096).optional() }).strict()
export type DirsBody = z.infer<typeof DirsBody>

export const DIR_MARKS = ['repo', 'added', 'link', 'cloud'] as const
export const DirRow = z.object({
  name: z.string(),
  path: z.string(),
  marks: z.array(z.enum(DIR_MARKS)),
  enterable: z.boolean(),
})
export type DirRow = z.infer<typeof DirRow>

export const DirsResponse = z.object({
  /** null 이면 뿌리(드라이브) 목록 */
  path: z.string().nullable(),
  parent: z.string().nullable(),
  crumbs: z.array(z.object({ label: z.string(), path: z.string().nullable() })),
  /** 이름순, 폴더만, 많아야 2000 */
  dirs: z.array(DirRow),
  truncated: z.boolean(),
  quick: z.array(z.object({ label: z.string(), path: z.string() })),
  /** 뿌리 목록·드라이브 뿌리는 false */
  canSurvey: z.boolean(),
})
export type DirsResponse = z.infer<typeof DirsResponse>

// ───────────────────────────── 살펴보기 ─────────────────────────────

export const SurveyIdParam = z.object({ id: idOf('svy_') }).strict()
export const SurveyBundleParam = z.object({ id: idOf('svy_'), key: z.enum(BUNDLE_KEYS) }).strict()

export const StartSurveyBody = z.object({ path: z.string().min(1).max(4096) }).strict()
export type StartSurveyBody = z.infer<typeof StartSurveyBody>

export const CancelSurveyBody = z.object({}).strict()

export const StartedBatch = z.object({
  batchId: z.string(),
  batchNo: count,
  sourceId: z.string(),
  kind: z.enum(['files', 'repo', 'whole']),
  label: z.string(),
  count: count.nullable(),
})
export type StartedBatch = z.infer<typeof StartedBatch>

export const BundleLine = z.object({
  key: z.enum(BUNDLE_KEYS),
  label: z.string(),
  side: z.enum(['receive', 'leave']),
  selectable: z.boolean(),
  /** 무더기 체크 */
  picked: z.boolean(),
  count,
  /** 크기를 모르는 줄이 있으면 null */
  bytes: count.nullable(),
  /** 이미 받기로 넘긴 줄 수 */
  handed: count,
  /** 낱개 선택까지 친, 지금 받으려는 줄 수 */
  pickedCount: count,
  note: z.string(),
  /** personal 만 true → '이름만 보고 판단' 표시 */
  nameOnly: z.boolean(),
  /** 이름 3개까지 */
  examples: z.array(z.string()),
})
export type BundleLine = z.infer<typeof BundleLine>

export const SurveyResult = z.object({
  /** count = 무더기 count 의 합 */
  total: z.object({ count, bytes: count, oldest: isoTime.nullable() }),
  /** 한도에서 멈춤 */
  truncated: z.boolean(),
  verdict: z.enum(SURVEY_VERDICTS),
  verdictReason: z.string(),
  bundles: z.array(BundleLine),
  picked: z.object({ count, bytes: count, repos: count }),
  /** 둔 것(받기로 넘기지 않은 것). 이 곳에서 이미 받았고 그대로인 줄은 세지 않습니다 */
  left: z.object({ count, bytes: count }),
  /** 이 곳에서 이미 받았고 그대로인 줄 수(둔 것에 넣지 않음) */
  already: count.optional(),
  batches: z.array(StartedBatch),
})
export type SurveyResult = z.infer<typeof SurveyResult>

export const SurveyState = z.object({
  surveyId: z.string(),
  status: z.enum(SURVEY_STATUSES),
  place: z.object({ label: z.string(), path: z.string(), kind: z.enum([...PLACE_KINDS, 'picked']), cloud }),
  /** compared · candidates: 견주는 단계에서 지금까지 내용을 견준 파일 수와 견줄 후보 수 */
  progress: z.object({ files: count, folders: count, current: z.string().nullable(), step: z.enum(['walking', 'comparing', 'saving']), compared: count.optional(), candidates: count.optional() }),
  error: z.string().nullable(),
  startedAt: isoTime,
  finishedAt: isoTime.nullable(),
  /** done 일 때만 */
  result: SurveyResult.nullable(),
})
export type SurveyState = z.infer<typeof SurveyState>

// ───────────────────────────── 무더기 안의 줄 ─────────────────────────────

export const SurveyEntriesQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
    state: z.enum(['all', 'left']).default('all'),
  })
  .strict()
export type SurveyEntriesQuery = z.infer<typeof SurveyEntriesQuery>

export const SurveyEntry = z.object({
  seq: count,
  name: z.string(),
  relPath: z.string(),
  kind: z.enum(['file', 'repo', 'chunk']),
  sizeBytes: count.nullable(),
  modifiedAt: isoTime.nullable(),
  typeLabel: z.string(),
  /** 이 무더기에 든 까닭(쉬운 말) */
  why: z.string(),
  picked: z.boolean(),
  /** 낱개 선택이 있으면 true */
  overridden: z.boolean(),
  handed: z.boolean(),
  batchId: z.string().nullable(),
})
export type SurveyEntry = z.infer<typeof SurveyEntry>

export const EntriesResponse = z.object({ key: z.enum(BUNDLE_KEYS), total: count, page: count, pageSize: count, rows: z.array(SurveyEntry) })
export type EntriesResponse = z.infer<typeof EntriesResponse>

// ───────────────────────────── 선택 ─────────────────────────────

export const SelectionBody = z
  .object({
    /** 무더기 선택. '이 곳의 지난 선택'으로도 남습니다 */
    bundles: z.partialRecord(z.enum(BUNDLE_KEYS), z.boolean()).optional(),
    /** 낱개 선택. null = 무더기 값으로 */
    entries: z.array(z.object({ seq: count, picked: z.boolean().nullable() }).strict()).max(5000).optional(),
  })
  .strict()
export type SelectionBody = z.infer<typeof SelectionBody>

// ───────────────────────────── 용량 어림 ─────────────────────────────

export const EstimateQuery = z.object({ storage: z.enum(['default', ...STORAGE_CHOICES]).default('default') }).strict()
export type EstimateQuery = z.infer<typeof EstimateQuery>

export const EstimateResponse = z.object({
  storage: z.enum(['default', ...STORAGE_CHOICES]),
  count,
  bytes: count,
  repos: count,
  /** 복사하면 데이터 폴더에 더 드는 어림(윗값) */
  copyBytes: count,
  /** storage 'copy' 에 저장소가 있으면 true(저장소 크기는 세지 않음) */
  reposUnknown: z.boolean(),
  dataDir: z.string(),
  /** 데이터 폴더가 있는 디스크의 남은 공간. 못 재면 null */
  freeBytes: count.nullable(),
  enough: z.boolean(),
})
export type EstimateResponse = z.infer<typeof EstimateResponse>

// ───────────────────────────── 받기 ─────────────────────────────

export const ReceiveSurveyBody = z
  .object({
    storage: z.enum(STORAGE_CHOICES).optional(),
    /** whole = 가리지 않고 폴더 통째 */
    mode: z.enum(['picked', 'whole']).optional(),
  })
  .strict()
export type ReceiveSurveyBody = z.infer<typeof ReceiveSurveyBody>

export const ReceiveSurveyResponse = z.object({
  surveyId: z.string(),
  batches: z.array(StartedBatch),
  skipped: z.array(z.object({ label: z.string(), message: z.string() })),
})
export type ReceiveSurveyResponse = z.infer<typeof ReceiveSurveyResponse>

// ───────────────────────────── 둔 것 목록 ─────────────────────────────

export const SurveyListQuery = z.object({ batchId: idOf('bat_').optional() }).strict()
export type SurveyListQuery = z.infer<typeof SurveyListQuery>

export const SurveyListRow = z.object({
  surveyId: z.string(),
  label: z.string(),
  path: z.string(),
  finishedAt: isoTime,
  total: count,
  handed: count,
  left: z.object({ count, bytes: count }),
  verdict: z.enum(SURVEY_VERDICTS),
})
export type SurveyListRow = z.infer<typeof SurveyListRow>

export const SurveyListResponse = z.object({ surveys: z.array(SurveyListRow) })
export type SurveyListResponse = z.infer<typeof SurveyListResponse>
