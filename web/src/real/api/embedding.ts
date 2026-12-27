import { useContext } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { toQueryString } from '@/api/query'
import { SEARCH_PAGE_SIZE } from '../constants'
import { PollingContext, realKeys } from './hooks'
import type { SearchSnippet } from './v1'

/**
 * 임베딩(뜻으로 찾기) — /api/v1/embedding, /api/v1/search/semantic, /api/v1/items/:id/similar.
 * 형식의 원본은 service/packages/contract/src/v1/embedding.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export type EmbeddingProvider = 'off' | 'ollama' | 'openai' | 'fake'
export type EmbeddingBlock = 'off' | 'ollama-down' | 'no-model' | 'model-missing' | 'no-key' | 'needs-approval' | 'cloud-model'
/** 계산이 안 된 까닭. unknown 은 까닭을 나눠 적지 않던 때의 기록이다 */
export type EmbedErrorCode =
  | 'unreachable'
  | 'slow'
  | 'quota'
  | 'busy'
  | 'unauthorized'
  | 'forbidden'
  | 'model-missing'
  | 'cloud-model'
  | 'input'
  | 'bad-response'
  | 'model-unfit'
  | 'unknown'
/** 뜻으로 찾지 못해 낱말로 찾은 까닭 */
export type FallbackReason =
  | 'off'
  | 'no-model'
  | 'no-key'
  | 'needs-approval'
  | 'needs-query-approval'
  | 'no-vectors'
  | 'unreachable'
  | 'slow'
  | 'busy'
  | 'quota'
  | 'unauthorized'
  | 'forbidden'
  | 'model-missing'
  | 'cloud-model'
  | 'model-unfit'
  | 'model-changed'
  | 'finder'
/** 밖으로 나가는 연결에서 승인한 찾는 말의 범위. screen: 화면에서 찾는 말까지 · everywhere: 화면 · 내 Claude · 명령줄에서 찾는 말 */
export type QueryApproval = 'screen' | 'everywhere'
/** 글 하나를 못 만든 까닭 */
export type EmbeddingFailReason = 'unreadable' | 'empty' | 'rejected' | 'stuck'

export interface OllamaModel {
  name: string
  looksEmbedding: boolean
  /** 글이 밖으로 나가는 모델이라 고를 수 없음 */
  cloud: boolean
  bytes: number | null
  help: { korean: 'good' | 'fair' | 'unknown' } | null
}

/** 늘 작업 공간 전체의 셈. targetDocs = embeddedDocs + pendingDocs + failedDocs */
export interface EmbeddingProgress {
  targetDocs: number
  embeddedDocs: number
  pendingDocs: number
  /** 못 만든 글 */
  failedDocs: number
  /** 아주 길어 앞부분만 만든 글 */
  truncatedDocs: number
  /** 몇 대목이 빠진 글 */
  skippedDocs: number
  /** 다시 계산하면 더 잘 찾을 글 */
  improvableDocs: number
  chunks: number
  /** 지금 돌고 있는가. 다시 해 볼 때를 기다리는 중이면 false 이고 retryAt 이 있다 */
  running: boolean
  percent: number
  retryAt: string | null
  /** 남은 시간의 어림. 어림할 수 없으면 null */
  etaSeconds: number | null
}

export interface EmbeddingState {
  provider: EmbeddingProvider
  model: string | null
  baseUrl: string | null
  /** API 키가 이 PC에 저장돼 있는가(값은 오지 않는다) */
  hasKey: boolean
  /** 글이 이 PC 밖으로 나가는 연결인가 */
  external: boolean
  approved: boolean
  /** 그 승인에 든 찾는 말의 범위. 승인하지 않았거나 밖으로 나가는 연결이 아니면 null. screen 이면 다시 승인하는 단추를 둔다 */
  queryApproval: QueryApproval | null
  destination: string | null
  /** 지금 고른 곳에서 계산할 수 있는가 */
  ready: boolean
  /** 켜 두었는가. 찾기 화면은 ready 가 아니라 이것을 본다 */
  canSearch: boolean
  /** 이 PC의 프로그램인데 다시 밖으로 보내는지 알 수 없음 */
  relay: boolean
  paused: boolean
  blockedBy: EmbeddingBlock | null
  hint: string | null
  ollama: { url: string; running: boolean; models: OllamaModel[] }
  fakeAvailable: boolean
  /** 세지 못했으면 null(0 이 아니다) */
  progress: EmbeddingProgress | null
  /** 모두 만들었을 때의 어림. 세지 못했으면 null */
  estimate: { docs: number; chunks: number; bytes: number } | null
  /** 모델을 바꾸는 중. 아니면 null */
  switching: { fromModel: string; searchingWith: 'old' | 'new'; canGoBack: boolean } | null
  lastError: { code: EmbedErrorCode; message: string; at: string } | null
  vectorBytes: number
}

export interface EmbeddingConfigBody {
  provider: EmbeddingProvider
  model?: string
  baseUrl?: string
  apiKey?: string
}

export interface EmbeddingApproval {
  needed: boolean
  approved: boolean
  queryApproval: QueryApproval | null
  destination: string | null
  model: string | null
  docs: number
  chars: number
  chunksEstimate: number
  leftOut: { label: string; count: number }[]
  sample: { title: string; text: string } | null
}

export interface EmbeddingFailures {
  total: number
  limit: number
  offset: number
  rows: {
    itemId: string
    sourceId: string
    title: string
    path: string
    kind: string
    copies: number
    reason: EmbeddingFailReason
    code: EmbedErrorCode | null
    at: string
    retryAt: string | null
  }[]
}

export type SearchMode = 'words' | 'meaning' | 'hybrid'

export interface SemanticRow {
  itemId: string
  revisionId: string
  sourceId: string
  title: string
  path: string
  kind: string
  score: number
  snippets: SearchSnippet[]
  /** 무엇으로 맞았나 */
  matched: ('words' | 'meaning')[]
  /** 뜻이 가까운 정도(0~1). 뜻으로 맞지 않았으면 null */
  similarity: number | null
  wordRank: number | null
  meaningRank: number | null
  /** 같은 내용의 다른 자료 수(이 줄에 합쳐졌다) */
  copies: number
}

export interface SemanticSearchResponse {
  q: string
  mode: 'meaning' | 'hybrid'
  /** 뜻을 쓰지 못했으면 null */
  model: string | null
  used: ('words' | 'meaning')[]
  /** 뜻으로 찾지 못한 까닭. 이때 rows 는 낱말로 찾은 것이다 */
  fallback: FallbackReason | null
  /** 부른 범위의 글 total 개 가운데 ready 개를 뜻으로 견줬다. 모르면 null */
  coverage: { ready: number; total: number; failed: number } | null
  total: number
  limit: number
  offset: number
  rows: SemanticRow[]
  /** 아직 벡터를 만들지 않은 글의 수 */
  pendingDocs: number
}

export interface SimilarItems {
  state: 'ready' | 'off' | 'not-embedded' | 'no-text'
  model: string | null
  rows: { itemId: string; sourceId: string; title: string; path: string; kind: string; similarity: number; decidedBy: 'embedding' }[]
  identical: number
}

export interface NearDuplicateGroup {
  id: string
  similarity: { min: number; max: number }
  confidence: 'high' | 'medium' | 'low'
  /** text 는 글의 겹침(embedding-more.ts 의 NearText) */
  decidedBy: 'embedding' | 'text' | 'llm' | 'person'
  evidence: string
  members: { itemId: string; sourceId: string; title: string; path: string; kind: string; chars: number }[]
}

export interface NearDuplicates {
  state: 'ready' | 'off'
  model: string | null
  threshold: number
  docs: number
  /** 가까운 쌍의 후보가 너무 많아 멈췄다(기준을 올리면 줄어든다) */
  capped: boolean
  pendingDocs: number
  groups: NearDuplicateGroup[]
}

export const embeddingKeys = {
  all: ['real', 'embedding'] as const,
  state: ['real', 'embedding', 'state'] as const,
  approval: ['real', 'embedding', 'approval'] as const,
  failures: (known: number, limit: number, offset: number) => ['real', 'embedding', 'failures', known, limit, offset] as const,
  search: (q: string, mode: string, page: number) => ['real', 'embedding', 'search', q, mode, page] as const,
  similar: (itemId: string) => ['real', 'embedding', 'similar', itemId] as const,
  near: (threshold: number | null) => ['real', 'embedding', 'near', threshold] as const,
}

/** 옛 판의 서버가 답할 수 있는 꼴: 나중에 생긴 칸이 없다 */
type SentState = Partial<Omit<EmbeddingState, 'progress' | 'ollama' | 'lastError'>> &
  Pick<EmbeddingState, 'provider' | 'ready'> & {
    ollama: { url: string; running: boolean; models: (Pick<OllamaModel, 'name' | 'looksEmbedding'> & Partial<OllamaModel>)[] }
    progress: Partial<EmbeddingProgress> | null
    lastError?: { code?: EmbedErrorCode; message: string; at: string } | null
  }

const NO_PROGRESS: EmbeddingProgress = {
  targetDocs: 0,
  embeddedDocs: 0,
  pendingDocs: 0,
  failedDocs: 0,
  truncatedDocs: 0,
  skippedDocs: 0,
  improvableDocs: 0,
  chunks: 0,
  running: false,
  percent: 0,
  retryAt: null,
  etaSeconds: null,
}

/** 서버가 cloud 칸을 주지 않을 때 이름으로 가린다: 꼬리가 ':cloud' 이거나 '-cloud' */
const isCloudName = (name: string): boolean => /[:-]cloud$/i.test(name.replace(/:latest$/i, ''))

/**
 * 상태의 빠진 칸을 채운다. 화면만 새것으로 바뀌고 서버는 아직 다시 켜지 않은 사이에 화면이 통째로 죽지 않게 한다.
 * 상태를 받는 곳은 모두 이것을 거친다.
 */
export function fullState(sent: SentState): EmbeddingState {
  return {
    model: null,
    baseUrl: null,
    hasKey: false,
    external: false,
    approved: false,
    queryApproval: null,
    destination: null,
    canSearch: sent.ready,
    relay: false,
    paused: false,
    blockedBy: null,
    hint: null,
    fakeAvailable: false,
    estimate: null,
    switching: null,
    vectorBytes: 0,
    ...sent,
    ollama: { ...sent.ollama, models: sent.ollama.models.map((model) => ({ cloud: isCloudName(model.name), bytes: null, help: null, ...model })) },
    progress: sent.progress === null ? null : { ...NO_PROGRESS, ...sent.progress },
    lastError: sent.lastError == null ? null : { ...sent.lastError, code: sent.lastError.code ?? 'unknown' },
  }
}

/** 저절로 풀리지 않아 사용자가 고쳐야 하는 까닭 */
const FIX_CODES: ReadonlySet<EmbedErrorCode> = new Set(['quota', 'unauthorized', 'forbidden', 'model-missing', 'cloud-model', 'model-unfit'])

/** 계산이 멈췄고 사용자가 고쳐야 이어지면 그 까닭. 저절로 다시 해 볼 것이면 null */
export function fixCodeOf(state: EmbeddingState): EmbedErrorCode | null {
  const code = state.lastError?.code
  if (code === undefined || !FIX_CODES.has(code)) return null
  return state.progress?.running === true || (state.progress?.retryAt ?? null) !== null ? null : code
}

/** 계산하는 곳을 글 안에서 부르는 이름 */
export function placeOf(state: EmbeddingState | undefined): string {
  return state?.provider === 'ollama' ? 'Ollama' : (state?.destination ?? '계산하는 곳')
}

/** 뜻으로 찾지 못해 낱말로 찾았을 때의 한 줄. 꺼져 있는 것은 물러난 것이 아니므로 null */
export function fallbackText(reason: FallbackReason, place: string): string | null {
  const why: Record<Exclude<FallbackReason, 'off'>, string> = {
    'no-model': '고른 모델이 없어',
    'no-key': 'API 키가 없어',
    'needs-approval': '글을 보내도 되는지 승인하지 않아',
    'needs-query-approval': '내 Claude 와 명령줄에서 찾는 말을 보내도 되는지 승인하지 않아',
    'no-vectors': '뜻으로 찾을 준비가 된 글이 없어',
    unreachable: `${place} 에 연결되지 않아`,
    slow: `${place} 의 답이 늦어`,
    busy: `${place} 에 요청이 몰려`,
    quota: `${place} 의 사용 한도를 다 써`,
    unauthorized: 'API 키가 맞지 않아',
    forbidden: `${place} 에서 요청을 거절해`,
    'model-missing': '고른 모델을 찾지 못해',
    'cloud-model': '고른 모델이 글을 밖으로 내보내는 모델이라',
    'model-unfit': '고른 모델로는 계산되지 않아',
    'model-changed': '모델이 새것으로 바뀌어 다시 준비하는 동안',
    finder: '글의 뜻을 견주지 못해',
  }
  return reason === 'off' ? null : `${why[reason] ?? '지금은 뜻으로 찾을 수 없어'} 낱말로만 찾았습니다.`
}

/**
 * 지금 상태. 계산이 이어지는 동안에는 짧은 간격으로, 다시 해 볼 때를 기다리는 동안에는 느리게 다시 묻는다.
 * 실패해도(서버가 옛 판이거나 꺼짐) 다시 시도하지 않는다 — 부르는 화면은 '꺼져 있음'으로 본다.
 */
export function useEmbeddingState() {
  const polling = useContext(PollingContext)
  return useQuery({
    queryKey: embeddingKeys.state,
    queryFn: async () => fullState(await api.get<SentState>('/v1/embedding')),
    staleTime: 0,
    retry: false,
    refetchInterval: (query) => {
      const state = query.state.data
      if (state === undefined || state.provider === 'off') return false
      const { progress } = state
      if (progress?.running === true) return polling.statusMinMs * 2
      if (state.paused) return false
      if (state.blockedBy === 'ollama-down' || (progress?.retryAt ?? null) !== null) return polling.idleMs
      // 차례와 차례 사이에는 잠깐 도는 작업이 없다
      if (state.ready && progress !== null && progress.pendingDocs > 0 && fixCodeOf(state) === null) return polling.statusMinMs * 2
      return false
    },
  })
}

function useStateMutation<TBody>(send: (body: TBody) => Promise<SentState>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (body: TBody) => fullState(await send(body)),
    onSuccess: (state) => {
      client.setQueryData(embeddingKeys.state, state)
      void client.invalidateQueries({ queryKey: embeddingKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
    },
  })
}

export function useConfigureEmbedding() {
  return useStateMutation((body: EmbeddingConfigBody) => api.post<SentState>('/v1/embedding/config', body))
}

/** 승인하고 계산 시작. everywhere 는 '화면 · 내 Claude · 명령줄에서 찾는 말'이 나간다고 화면에 적은 뒤에만 보낸다 */
export function useApproveEmbedding() {
  return useStateMutation((queries: QueryApproval) => api.post<SentState>('/v1/embedding/approve', { queries }))
}

/** 잠시 멈추기 · 이어 하기 · 못 만든 글 다시 해 보기 · 옛 방식으로 만든 글 다시 계산하기 */
export type EmbeddingAction = 'pause' | 'resume' | 'retry' | 'refresh'

export function useEmbeddingAction() {
  return useStateMutation((action: EmbeddingAction) => api.post<SentState>(`/v1/embedding/${action}`, {}))
}

/** 뜻으로 찾기에서 빠진 글과 까닭. known 은 상태가 알려 준 수이고, 달라지면 다시 읽는다 */
export function useEmbeddingFailures(known: number, limit: number, offset: number) {
  return useQuery({
    queryKey: embeddingKeys.failures(known, limit, offset),
    queryFn: () => api.get<EmbeddingFailures>(`/v1/embedding/failures${toQueryString({ limit, offset })}`),
    placeholderData: keepPreviousData,
    retry: false,
  })
}

export function useEmbeddingApproval(enabled: boolean) {
  return useQuery({ queryKey: embeddingKeys.approval, queryFn: () => api.get<EmbeddingApproval>('/v1/embedding/approval'), enabled, staleTime: 0 })
}

/** 남은 글 계산 시작. rebuild 면 벡터를 지운 뒤 처음부터 */
export function useStartEmbedding() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (options: { rebuild: boolean }) => {
      if (options.rebuild) await api.post<{ removedDocs: number }>('/v1/embedding/clear', {})
      return api.post<{ started: boolean; pendingDocs: number }>('/v1/embedding/sync', {})
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: embeddingKeys.all })
    },
  })
}

/** 뜻으로 찾기 · 섞어 찾기. mode 가 words 면 부르지 않는다 */
export function useSemanticSearch(q: string, mode: SearchMode, page: number) {
  const word = q.trim()
  return useQuery({
    queryKey: embeddingKeys.search(word, mode, page),
    queryFn: async (): Promise<SemanticSearchResponse> => {
      const sent = await api.get<Omit<SemanticSearchResponse, 'used' | 'fallback' | 'coverage'> & Partial<SemanticSearchResponse>>(
        `/v1/search/semantic${toQueryString({ q: word, mode, limit: SEARCH_PAGE_SIZE, offset: (page - 1) * SEARCH_PAGE_SIZE })}`,
      )
      // 옛 판의 서버에는 이 칸이 없다(fullState 와 같은 까닭)
      return { ...sent, used: sent.used ?? (mode === 'meaning' ? ['meaning'] : ['words', 'meaning']), fallback: sent.fallback ?? null, coverage: sent.coverage ?? null }
    },
    enabled: word !== '' && mode !== 'words',
    placeholderData: keepPreviousData,
    retry: false,
  })
}

export function useSimilarItems(itemId: string) {
  return useQuery({
    queryKey: embeddingKeys.similar(itemId),
    queryFn: () => api.get<SimilarItems>(`/v1/items/${encodeURIComponent(itemId)}/similar`),
    enabled: itemId !== '',
    retry: false,
  })
}

/** threshold 가 null 이면 서버의 기준을 쓴다 */
export function useNearDuplicates(threshold: number | null) {
  return useQuery({
    queryKey: embeddingKeys.near(threshold),
    queryFn: () => api.get<NearDuplicates>(`/v1/embedding/near-duplicates${threshold === null ? '' : toQueryString({ threshold })}`),
    retry: false,
  })
}

/** 가까운 정도(0~1)를 '82%' 꼴로 */
export function percentText(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`
}
