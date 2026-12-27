import { useContext } from 'react'
import { keepPreviousData, queryOptions, useIsMutating, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { sourceKeys } from '@/api/sources'
import { toQueryString } from '@/api/query'
import { PollingContext, realKeys } from './hooks'
import type { StorageChoice } from './v1'

/**
 * 넣을 곳 찾기 · 폴더 탐색 · 살펴보기 · 가려 받기(/api/v1/places, /fs/dirs, /surveys).
 * 형식의 원본은 service/packages/contract/src/v1/survey.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 * 경로는 주소(쿼리)에 싣지 않고 JSON 본문으로만 보낸다.
 */

export type PlaceKind = 'downloads' | 'desktop' | 'documents' | 'source'
export type SurveyStatus = 'running' | 'done' | 'failed' | 'canceled'
/** 섞인 폴더 / 정돈된 문서 폴더 / 뿌리가 저장소 */
export type Verdict = 'mixed' | 'tidy' | 'repo'
export type BundleKey =
  | 'docs-recent'
  | 'repos'
  | 'mail-export'
  | 'installers'
  | 'media'
  | 'duplicates'
  | 'personal'
  | 'docs-old'
  | 'archives'
  | 'unreadable'
  | 'unknown'
  | 'system'
  | 'chunks'
export type StoragePick = 'default' | StorageChoice

export interface PlaceRow {
  key: string
  kind: PlaceKind
  label: string
  /** 보여 줄 전체 위치 */
  path: string
  cloud: 'onedrive' | null
  /** 맨 위 층의 개수. 읽지 못하면 null */
  top: { folders: number; files: number } | null
  sourceId: string | null
  lastReceivedAt: string | null
  lastSurvey: { surveyId: string; finishedAt: string; left: number } | null
}

export interface PlacesResponse {
  places: PlaceRow[]
  note: string
}

export type DirMark = 'repo' | 'added' | 'link' | 'cloud'

export interface DirRow {
  name: string
  path: string
  marks: DirMark[]
  enterable: boolean
}

export interface DirsResponse {
  /** null 이면 뿌리(드라이브) 목록 */
  path: string | null
  parent: string | null
  crumbs: Array<{ label: string; path: string | null }>
  dirs: DirRow[]
  truncated: boolean
  quick: Array<{ label: string; path: string }>
  /** 뿌리 목록·드라이브 뿌리는 false */
  canSurvey: boolean
}

export interface StartedBatch {
  batchId: string
  batchNo: number
  sourceId: string
  kind: 'files' | 'repo' | 'whole'
  label: string
  count: number | null
}

export interface BundleLine {
  key: BundleKey
  label: string
  /** 종류에 붙은 기본 자리(바뀌지 않음) */
  side: 'receive' | 'leave'
  /** 빠져 있으면 true — system·chunks 만 false */
  selectable?: boolean
  picked: boolean
  count: number
  bytes: number | null
  /** 이미 받기로 넘긴 줄 수. 빠져 있으면 0 */
  handed?: number
  /** 낱개 선택까지 친, 지금 받으려는 줄 수 */
  pickedCount: number
  note: string
  /** personal 만 true → '이름만 보고 판단' 표시 */
  nameOnly?: boolean
  examples: string[]
}

export interface SurveyResult {
  total: { count: number; bytes: number; oldest: string | null }
  truncated: boolean
  verdict: Verdict
  verdictReason: string
  bundles: BundleLine[]
  /** 지금 받으려는 것 */
  picked: { count: number; bytes: number; repos: number }
  /** 아직 받기로 넘기지 않은 것(이 곳에서 이미 받았고 그대로인 것은 세지 않는다) */
  left: { count: number; bytes: number }
  /** 이 곳에서 이미 받았고 그대로인 줄 수. 빠져 있으면 0 */
  already?: number
  batches: StartedBatch[]
}

export interface SurveyState {
  surveyId: string
  status: SurveyStatus
  place: { label: string; path: string; kind: PlaceKind | 'picked'; cloud: 'onedrive' | null }
  progress: {
    files: number
    folders: number
    current: string | null
    step: 'walking' | 'comparing' | 'saving'
    /** 견주는 단계: 지금까지 내용을 견준 파일 수와 견줄 후보 수 */
    compared?: number
    candidates?: number
  }
  error: string | null
  startedAt: string
  finishedAt: string | null
  result: SurveyResult | null
}

export interface SurveyEntry {
  seq: number
  name: string
  relPath: string
  kind: 'file' | 'repo' | 'chunk'
  sizeBytes: number | null
  modifiedAt: string | null
  typeLabel: string
  /** 이 무더기에 든 까닭(쉬운 말) */
  why: string
  picked: boolean
  overridden: boolean
  handed: boolean
  batchId: string | null
}

export interface EntriesResponse {
  key: BundleKey
  total: number
  page: number
  pageSize: number
  rows: SurveyEntry[]
}

export interface SelectionBody {
  bundles?: Partial<Record<BundleKey, boolean>>
  /** picked 의 null = 무더기 값으로 */
  entries?: Array<{ seq: number; picked: boolean | null }>
}

export interface EstimateResponse {
  storage: StoragePick
  count: number
  bytes: number
  repos: number
  /** 복사하면 데이터 폴더에 더 드는 어림 */
  copyBytes: number
  reposUnknown: boolean
  dataDir: string
  /** 데이터 폴더가 있는 디스크의 남은 공간. 못 재면 null */
  freeBytes: number | null
  enough: boolean
}

export interface ReceiveSurveyBody {
  storage?: StorageChoice
  mode?: 'picked' | 'whole'
}

export interface ReceiveSurveyResponse {
  surveyId: string
  batches: StartedBatch[]
  skipped: Array<{ label: string; message: string }>
}

export interface SurveyListRow {
  surveyId: string
  label: string
  path: string
  finishedAt: string
  total: number
  handed: number
  left: { count: number; bytes: number }
  verdict: Verdict
}

export interface SurveyListResponse {
  surveys: SurveyListRow[]
}

/** 펼친 무더기의 한 쪽 줄 수 */
export const ENTRIES_PAGE_SIZE = 50
/** 살펴보는 동안 진행을 다시 묻는 간격(밀리초) */
export const SURVEY_POLL_MS = 1_000
/**
 * 서버가 한 번에 돌리는 살펴보기의 수, 한 번의 받기에서 시작하는 저장소의 수.
 * 원본은 service/apps/server/src/survey/service.ts 의 같은 이름이고, 여기 것은 손으로 옮긴 사본이다
 * (화면의 글과 줄 세우기에만 쓴다 — 막는 것은 서버가 한다).
 */
export const MAX_RUNNING_SURVEYS = 2
export const MAX_REPOS_PER_RECEIVE = 20

const at = (surveyId: string) => `/v1/surveys/${encodeURIComponent(surveyId)}`

export const fetchPlaces = () => api.get<PlacesResponse>('/v1/places')
export const fetchDirs = (path: string | null) =>
  api.post<DirsResponse>('/v1/fs/dirs', path === null ? {} : { path })
export const startSurvey = (path: string) => api.post<SurveyState>('/v1/surveys', { path })
export const fetchSurvey = (surveyId: string) => api.get<SurveyState>(at(surveyId))
export const cancelSurvey = (surveyId: string) => api.post<SurveyState>(`${at(surveyId)}/cancel`, {})
export const fetchEntries = (surveyId: string, key: BundleKey, page: number, state: 'all' | 'left') =>
  api.get<EntriesResponse>(
    `${at(surveyId)}/bundles/${encodeURIComponent(key)}/entries${toQueryString({ page, pageSize: ENTRIES_PAGE_SIZE, state })}`,
  )
export const putSelection = (surveyId: string, body: SelectionBody) =>
  api.put<SurveyState>(`${at(surveyId)}/selection`, body)
export const fetchEstimate = (surveyId: string, storage: StoragePick) =>
  api.get<EstimateResponse>(`${at(surveyId)}/estimate${toQueryString({ storage })}`)
export const receiveSurvey = (surveyId: string, body: ReceiveSurveyBody) =>
  api.post<ReceiveSurveyResponse>(`${at(surveyId)}/receive`, body)
export const fetchSurveyList = (batchId?: string) =>
  api.get<SurveyListResponse>(`/v1/surveys${toQueryString({ batchId })}`)

export const surveyKeys = {
  all: ['real', 'survey'] as const,
  places: ['real', 'survey', 'places'] as const,
  dirs: (path: string | null) => ['real', 'survey', 'dirs', path ?? ''] as const,
  one: (surveyId: string) => ['real', 'survey', 'one', surveyId] as const,
  entries: (surveyId: string, key: BundleKey, page: number, state: string) =>
    ['real', 'survey', 'entries', surveyId, key, page, state] as const,
  entriesOf: (surveyId: string) => ['real', 'survey', 'entries', surveyId] as const,
  estimate: (surveyId: string, storage: StoragePick, sign: string) =>
    ['real', 'survey', 'estimate', surveyId, storage, sign] as const,
  list: (batchId: string | undefined) => ['real', 'survey', 'list', batchId ?? ''] as const,
}

/** 이 PC에서 찾은 곳. 이름과 맨 위 층의 개수만 본 값이다 */
export function usePlaces() {
  return useQuery({ queryKey: surveyKeys.places, queryFn: fetchPlaces, staleTime: 0 })
}

/** 폴더 탐색기의 한 층. 폴더 이름만 온다 */
export function useDirs(path: string | null, enabled: boolean) {
  return useQuery({
    queryKey: surveyKeys.dirs(path),
    queryFn: () => fetchDirs(path),
    enabled,
    staleTime: 0,
    gcTime: 0,
    placeholderData: keepPreviousData,
  })
}

export function useStartSurvey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (path: string) => startSurvey(path),
    onSuccess: (state) => {
      client.setQueryData(surveyKeys.one(state.surveyId), state)
    },
  })
}

/** 살펴보기 하나의 조회 설정. 도는 동안에는 pollMs 마다 다시 묻는다 */
export function surveyQuery(surveyId: string, pollMs: number) {
  return queryOptions({
    queryKey: surveyKeys.one(surveyId),
    queryFn: () => fetchSurvey(surveyId),
    enabled: surveyId !== '',
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.status !== 'error' && query.state.data?.status === 'running' ? pollMs : false,
  })
}

/** 살펴보기 하나. 도는 동안에는 1초마다 다시 묻는다 */
export function useSurvey(surveyId: string) {
  const polling = useContext(PollingContext)
  return useQuery(surveyQuery(surveyId, Math.min(SURVEY_POLL_MS, polling.batchMs)))
}

/** 살펴보기 여럿(여러 곳 살펴보기 화면). 답의 차례는 ids 의 차례와 같다 */
export function useSurveys(surveyIds: readonly string[]) {
  const polling = useContext(PollingContext)
  const pollMs = Math.min(SURVEY_POLL_MS, polling.batchMs)
  return useQueries({ queries: surveyIds.map((surveyId) => surveyQuery(surveyId, pollMs)) })
}

export function useCancelSurvey(surveyId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => cancelSurvey(surveyId),
    onSuccess: (state) => client.setQueryData(surveyKeys.one(surveyId), state),
  })
}

export function useEntries(surveyId: string, key: BundleKey, page: number, state: 'all' | 'left') {
  return useQuery({
    queryKey: surveyKeys.entries(surveyId, key, page, state),
    queryFn: () => fetchEntries(surveyId, key, page, state),
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
}

const SELECTION_MUTATION = ['real', 'survey', 'selection'] as const

/** 무더기·낱개 선택을 보내는 중인 요청이 있는가(어느 살펴보기든) */
export function useSelectionBusy(): boolean {
  return useIsMutating({ mutationKey: SELECTION_MUTATION }) > 0
}

/** 무더기·낱개 선택을 바꾼다. 답으로 온 살펴보기 상태를 그대로 쓴다 */
export function useSelection(surveyId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationKey: SELECTION_MUTATION,
    mutationFn: (body: SelectionBody) => putSelection(surveyId, body),
    onSuccess: (state) => {
      client.setQueryData(surveyKeys.one(surveyId), state)
      void client.invalidateQueries({ queryKey: surveyKeys.entriesOf(surveyId) })
    },
  })
}

/** 받기 전 용량 어림. 고른 것이 바뀌면(sign) 다시 묻는다 */
export function useEstimate(surveyId: string, storage: StoragePick, sign: string, enabled: boolean) {
  return useQuery({
    queryKey: surveyKeys.estimate(surveyId, storage, sign),
    queryFn: () => fetchEstimate(surveyId, storage),
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
}

/** 여러 곳의 용량 어림(보관 방식은 기본값). 답의 차례는 items 의 차례와 같다 */
export function useEstimates(items: ReadonlyArray<{ surveyId: string; sign: string }>) {
  return useQueries({
    queries: items.map((item) =>
      queryOptions({
        queryKey: surveyKeys.estimate(item.surveyId, 'default', item.sign),
        queryFn: () => fetchEstimate(item.surveyId, 'default'),
        staleTime: 0,
      }),
    ),
  })
}

export function useReceiveSurvey(surveyId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: ReceiveSurveyBody) => receiveSurvey(surveyId, body),
    // 실패해도(409 등) 다시 받는다 — 일부만 시작됐을 수 있다.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: surveyKeys.all })
      void client.invalidateQueries({ queryKey: sourceKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
    },
  })
}

/** 둔 것 목록. batchId 를 주면 그 묶음을 시작한 살펴보기만 */
export function useSurveyList(batchId?: string, enabled = true) {
  return useQuery({
    queryKey: surveyKeys.list(batchId),
    queryFn: () => fetchSurveyList(batchId),
    enabled,
    staleTime: 0,
  })
}

// ── 화면이 함께 쓰는 셈 ──

export const handedOf = (bundle: BundleLine) => bundle.handed ?? 0
export const isSelectable = (bundle: BundleLine) => bundle.selectable !== false
