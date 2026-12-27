import { api } from '@/api/client'
import { toQueryString } from '@/api/query'

/**
 * 서버가 먼저 정한 요청(/api/v1)의 형식과 fetch 함수.
 *
 * 형식의 원본은 service/packages/contract/src/v1/index.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 * 둘이 어긋나는지 자동으로 잡는 검사는 없다.
 * 이 파일을 src/api 에 두지 않는 까닭: 거기에 파일을 더하면 service 의 화면 형식 사본 검사가 차이로 센다.
 */

export type SourceKindChoice = 'auto' | 'folder' | 'git' | 'sync'
export type StorageChoice = 'copy' | 'reference'
export type IngestStage = 'scanning' | 'receiving' | 'reading' | 'done'

/** POST /api/v1/sources — 모르는 칸이 있으면 400 */
export interface CreateSourceBody {
  /** 이 PC의 절대 경로. 폴더 또는 파일 하나 */
  path: string
  name?: string
  /** 주지 않으면 auto */
  kind?: SourceKindChoice
  /** 화면은 등록 때 보내지 않는다 */
  storage?: StorageChoice
}

export interface CreateSourceResponse {
  sourceId: string
  /** false 면 같은 위치의 수집 경로가 이미 있어 그것을 돌려준 것 */
  created: boolean
  name: string
  location: string
  kind: string
  method: string
  storage: 'copied' | 'referenced'
  scanMode: string
  /** 파일 하나를 넣었으면 그 파일의 상대 경로. 폴더면 null */
  scope: string | null
}

/** POST /api/v1/sources/:id/preview — 장부에 적지 않고 훑기만 */
export interface PreviewSourceBody {
  storage?: StorageChoice
  scope?: string
}

export interface ReasonCount {
  key: string
  label: string
  count: number
  bytes: number | null
}

export interface PreviewSourceResponse {
  sourceId: string
  scanMode: string
  /** 이 범위에서 찾은 git 저장소 수 */
  repos: number
  /** 그 자리에 있는 전체 */
  total: { count: number; bytes: number }
  /** 받을 것 */
  receive: { count: number; bytes: number }
  /** 빼는 것의 사유별 건수 */
  skipped: ReasonCount[]
  /** 받으면 보관소가 늘어나는 용량 */
  extraBytes: number
}

/** POST /api/v1/sources/:id/receive — 훑은 뒤 받기 작업을 맡기고 바로 답한다 */
export interface ReceiveSourceBody {
  storage?: StorageChoice
  scope?: string
  rehash?: boolean
}

export interface ReceiveSourceResponse {
  sourceId: string
  batchId: string
  batchNo: number
  stage: IngestStage
}

/** GET /api/v1/search */
export interface SearchSnippet {
  /** 읽어 낸 글의 발췌 */
  text: string
  /** text 안에서 맞은 자리 [시작, 끝) */
  matches: [number, number][]
  /** 읽어 낸 글 전체에서 발췌가 시작하는 글자 위치(0부터) */
  start: number
  /** 발췌가 시작하는 줄 번호(1부터) */
  line: number
}

export interface SearchRow {
  itemId: string
  revisionId: string
  sourceId: string
  title: string
  /** 수집 경로 안에서의 길 */
  path: string
  /** 'document/docx' 같은 값 */
  kind: string
  /** 화면에 보이지 않는다 */
  score: number
  /** 제목·경로만 맞았으면 빈 배열 */
  snippets: SearchSnippet[]
}

export interface SearchResponse {
  q: string
  total: number
  limit: number
  offset: number
  rows: SearchRow[]
}

/** GET /api/v1/status 의 묶음 한 줄. '돌고 있는' 묶음만 나오고, 끝나면 사라진다 */
export interface StatusBatch {
  batchId: string
  batchNo: number
  sourceId: string
  stage: IngestStage
  entries: { pending: number; received: number; already_had: number; excluded: number; not_received: number }
  /**
   * 대기열을 센 값. total·done 은 진행으로 쓰지 않는다(묶음 닫기 작업이 되풀이해 들어가 불어난다).
   * active = 기다리거나 돌고 있는 작업 수. 0 이면 이 묶음은 멈춰 있다.
   * active 는 이 칸이 없는 옛 서버의 응답도 읽을 수 있게 없을 수 있는 값으로 둔다.
   */
  jobs: { total: number; done: number; failed: number; blocked: number; active?: number }
  /** 지금 걸음의 진행. 옛 서버의 응답에는 없다 — 없으면 막대 없이 걸음만 보인다 */
  progress?: { done: number; total: number }
  /** 묶음의 이름표(넣은 위치의 이름). 아래 세 칸은 새로 더한 것이라 없는 서버의 응답도 읽을 수 있게 둔다 */
  label?: string
  /** 걸음별 진행: 받기 · 읽기 · 낱말 색인 */
  steps?: { receive: StepCount; read: StepCount; index: StepCount }
  /** 세 걸음을 합친 진행(0~99) */
  percent?: number
}

export interface StepCount {
  done: number
  total: number
}

export interface StatusResponse {
  batches: StatusBatch[]
  extractors: { name: string; version: string; formats: string[]; grade: 'none' | 'local' | 'llm' }[]
  embedding: { state: 'none' | 'ready'; model: string | null }
  llm: { state: 'off' | 'on' }
  blockedParts: string[]
  /** 가장 늦게 끝난 묶음(없으면 null). 새로 더한 칸이라 없는 서버의 응답도 읽을 수 있게 둔다 */
  lastFinished?: { batchId: string; finishedAt: string } | null
}

export function registerSource(body: CreateSourceBody): Promise<CreateSourceResponse> {
  return api.post<CreateSourceResponse>('/v1/sources', body)
}

export function previewSource(sourceId: string, body: PreviewSourceBody = {}): Promise<PreviewSourceResponse> {
  return api.post<PreviewSourceResponse>(`/v1/sources/${encodeURIComponent(sourceId)}/preview`, body)
}

export function receiveSource(sourceId: string, body: ReceiveSourceBody = {}): Promise<ReceiveSourceResponse> {
  return api.post<ReceiveSourceResponse>(`/v1/sources/${encodeURIComponent(sourceId)}/receive`, body)
}

export function searchText(query: { q: string; limit?: number; offset?: number }): Promise<SearchResponse> {
  return api.get<SearchResponse>(`/v1/search${toQueryString(query)}`)
}

export function fetchStatus(): Promise<StatusResponse> {
  return api.get<StatusResponse>('/v1/status')
}
