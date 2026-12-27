import { createContext, useContext } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchHome, homeKeys } from '@/api/home'
import { classifyKeys } from './classify'
import { projectKeys, refreshProjectFacts } from './projects'
import { repoKeys } from './repos'
import { fetchItem, fetchItems, itemKeys, type ItemListQuery } from '@/api/items'
import { fetchBatch, fetchBatches, fetchSource, fetchSources, sourceKeys } from '@/api/sources'
import { DEFAULT_POLLING, SEARCH_PAGE_SIZE, STALL_ANSWERS, type Polling } from '../constants'
import {
  fetchStatus,
  previewSource,
  receiveSource,
  registerSource,
  searchText,
  type CreateSourceBody,
  type ReceiveSourceBody,
  type StatusBatch,
  type StatusResponse,
  type StorageChoice,
} from './v1'

/** 다시 묻는 간격. RealProviders 가 넣어 준다(시험은 줄인 값을 넣는다) */
export const PollingContext = createContext<Polling>(DEFAULT_POLLING)

export const realKeys = {
  status: ['real', 'status'] as const,
  preview: (sourceId: string, scope: string | undefined, storage: StorageChoice | undefined) =>
    ['real', 'preview', sourceId, scope ?? '', storage ?? ''] as const,
  search: (q: string, page: number) => ['real', 'search', q, page] as const,
}

/** 상태 응답에 화면이 셈한 두 가지를 붙인 것 */
export interface LiveStatus extends StatusResponse {
  /** 이 응답을 받는 데 걸린 시간(밀리초) — 다음에 물을 간격을 정한다 */
  tookMs: number
  /** 묶음마다 jobs.active 가 0 인 답이 몇 번 이어졌나 */
  zeroStreak: Record<string, number>
}

/** 움직이는 묶음인가. jobs.active 칸이 없는 서버의 응답이면 멈춤을 판정하지 않고 움직이는 것으로 본다 */
export function isMoving(batch: StatusBatch): boolean {
  return batch.jobs.active === undefined || batch.jobs.active > 0
}

/** 끝나지 않고 멈춘 묶음인가(jobs.active 가 0 인 답이 이어짐) */
export function isStalled(status: LiveStatus | undefined, batchId: string): boolean {
  return (status?.zeroStreak[batchId] ?? 0) >= STALL_ANSWERS
}

/** 직전 답 뒤에 끝난 묶음이 있는가. 물어보는 사이에 시작해서 끝난 짧은 받기는 이것으로만 알 수 있다 */
function finishedSince(before: LiveStatus | undefined, now: StatusResponse): boolean {
  const last = now.lastFinished
  if (before === undefined || before.lastFinished === undefined || last === undefined || last === null) return false
  return before.lastFinished === null || before.lastFinished.batchId !== last.batchId || before.lastFinished.finishedAt !== last.finishedAt
}

async function loadStatus(client: QueryClient): Promise<LiveStatus> {
  const before = client.getQueryData<LiveStatus>(realKeys.status)
  const startedAt = performance.now()
  const status = await fetchStatus()
  const tookMs = performance.now() - startedAt

  const zeroStreak: Record<string, number> = {}
  for (const batch of status.batches) {
    zeroStreak[batch.batchId] = batch.jobs.active === 0 ? (before?.zeroStreak[batch.batchId] ?? 0) + 1 : 0
  }
  // 돌던 묶음이 사라졌으면(끝남) 그 묶음에 딸린 조회를 다시 받게 한다.
  const gone = (before?.batches ?? []).some((old) => !status.batches.some((now) => now.batchId === old.batchId))
  if (gone || finishedSince(before, status)) {
    void client.invalidateQueries({ queryKey: homeKeys.all })
    void client.invalidateQueries({ queryKey: sourceKeys.all })
    void client.invalidateQueries({ queryKey: itemKeys.all })
    // 윗줄 프로젝트 고르기의 자료 수(프로젝트 목록만 — 카테고리까지 다시 받지는 않는다)
    void client.invalidateQueries({ queryKey: classifyKeys.projects })
    // 열어 둔 「프로젝트」 화면의 수 · 저장소 줄 · 탭의 내용이 서로 어긋나지 않게 함께 받는다.
    void refreshProjectFacts(client)
    void client.invalidateQueries({ queryKey: repoKeys.list })
    // '이 프로젝트 것으로 보이는 자료'는 느린 조회라, 묶음을 여럿 받을 때 묶음마다 묻지 않고 다 끝난 뒤에 한 번만 다시 묻는다.
    if (!status.batches.some(isMoving)) {
      void client.invalidateQueries({ queryKey: projectKeys.every, predicate: (query) => query.queryKey.at(-1) === 'scattered' })
    }
  }
  return { ...status, tookMs, zeroStreak }
}

/**
 * GET /api/v1/status. 움직이는 묶음이 있으면 직전 응답 시간의 3배(1~5초)마다, 없으면 10초마다 다시 묻는다.
 * 앞 요청의 답이 오기 전에는 겹쳐 보내지 않는다.
 */
export function useServerStatus() {
  const client = useQueryClient()
  const polling = useContext(PollingContext)
  return useQuery({
    queryKey: realKeys.status,
    queryFn: () => loadStatus(client),
    staleTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data
      if (query.state.status === 'error' || data === undefined) return polling.idleMs
      if (!data.batches.some(isMoving)) return polling.idleMs
      return Math.min(polling.statusMaxMs, Math.max(polling.statusMinMs, Math.round(data.tookMs * 3)))
    },
  })
}

/**
 * 묶음 하나(GET /api/batches/:batchId)와 상태 응답의 그 묶음 줄.
 * 묶음 조회는 물을 때마다 서버가 자료 전체를 다시 세므로 자주 묻지 않는다:
 * 열 때 한 번, 상태 응답에서 사라졌을 때 한 번(useServerStatus 가 낡은 것으로 표시), 그 사이 5초마다(멈췄으면 10초마다).
 */
export function useLiveBatch(batchId: string) {
  const polling = useContext(PollingContext)
  const status = useServerStatus()
  const line = status.data?.batches.find((batch) => batch.batchId === batchId) ?? null
  const stalled = isStalled(status.data, batchId)
  const batch = useQuery({
    queryKey: sourceKeys.batch(batchId),
    queryFn: () => fetchBatch(batchId),
    enabled: batchId !== '',
    staleTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data
      if (query.state.status === 'error') return false
      if (data !== undefined && (data.status === 'done' || data.status === 'reverted')) return false
      return stalled ? polling.idleMs : polling.batchMs
    },
  })
  return { batch, status, line, stalled }
}

/** 받기를 시작한 묶음 하나의 지금 모습. unknown 은 아직 답을 받지 못했거나 실패한 것 */
export type StartedState =
  | { state: 'unknown' }
  | { state: 'moving'; percent: number | null }
  | { state: 'stalled' }
  | { state: 'reverted' }
  | { state: 'done'; fresh: number }

/**
 * 받기를 시작한 묶음들이 끝났는지. 묶음마다 묻지 않고 상태 응답과 묶음 목록(GET /api/batches) 하나로 본다.
 * 끝난 것은 상태 응답이 알려 주어 목록을 다시 받고(loadStatus), 놓쳤을 때를 위해 다 끝날 때까지 느린 간격으로도 묻는다.
 */
export function useStartedBatches(batchIds: readonly string[]): (batchId: string) => StartedState {
  const polling = useContext(PollingContext)
  const status = useServerStatus()
  const list = useQuery({
    queryKey: sourceKeys.batches,
    queryFn: fetchBatches,
    enabled: batchIds.length > 0,
    refetchInterval: (query) => {
      const rows = query.state.data?.batches
      if (query.state.status === 'error' || rows === undefined) return false
      const over = batchIds.every((id) => rows.some((row) => row.id === id && (row.status === 'done' || row.status === 'reverted')))
      return over ? false : polling.idleMs
    },
  })
  return (batchId) => {
    const row = list.data?.batches.find((one) => one.id === batchId)
    if (row?.status === 'done') return { state: 'done', fresh: row.receipt.received - row.receipt.alreadyHad }
    if (row?.status === 'reverted') return { state: 'reverted' }
    const line = status.data?.batches.find((one) => one.batchId === batchId)
    if (line !== undefined) return isStalled(status.data, batchId) ? { state: 'stalled' } : { state: 'moving', percent: line.percent ?? null }
    return row === undefined ? { state: 'unknown' } : { state: 'moving', percent: null }
  }
}

/**
 * 미리 보기(훑기)를 조회처럼 쓴다. 스스로 다시 받지 않는다 — 다시 훑는 것은 사용자가 보관 방식을 바꾸거나
 * '다시 훑기'를 눌렀을 때뿐이다(고를 때마다 서버가 처음부터 훑고, 앞의 훑기를 멈추게 할 방법이 없다).
 */
export function usePreview(sourceId: string, options: { scope?: string; storage?: StorageChoice }) {
  return useQuery({
    queryKey: realKeys.preview(sourceId, options.scope, options.storage),
    queryFn: () =>
      previewSource(sourceId, {
        ...(options.storage === undefined ? {} : { storage: options.storage }),
        ...(options.scope === undefined ? {} : { scope: options.scope }),
      }),
    enabled: sourceId !== '',
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })
}

export function useRegisterSource() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateSourceBody) => registerSource(body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: sourceKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
    },
  })
}

export function useReceiveSource(sourceId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: ReceiveSourceBody) => receiveSource(sourceId, body),
    // 실패해도(409 등) 상태는 다시 받는다 — '받는 중' 링크를 붙일지를 상태 응답으로 정한다.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: sourceKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
    },
  })
}

/** 본문 낱말 검색. 낱말이 비었으면 부르지 않고, 쪽을 넘기는 동안 앞 결과를 그대로 둔다 */
export function useSearch(q: string, page: number) {
  const word = q.trim()
  return useQuery({
    queryKey: realKeys.search(word, page),
    queryFn: () => searchText({ q: word, limit: SEARCH_PAGE_SIZE, offset: (page - 1) * SEARCH_PAGE_SIZE }),
    enabled: word !== '',
    placeholderData: keepPreviousData,
  })
}

// ── 화면 형식의 조회(GET /api/*). fetch 함수와 조회 열쇠는 src/api 의 것을 그대로 쓴다 ──

export function useRealHome() {
  return useQuery({ queryKey: homeKeys.all, queryFn: fetchHome })
}

export function useRealSources() {
  return useQuery({ queryKey: sourceKeys.list, queryFn: fetchSources })
}

export function useRealSource(sourceId: string) {
  return useQuery({
    queryKey: sourceKeys.detail(sourceId),
    queryFn: () => fetchSource(sourceId),
    enabled: sourceId !== '',
  })
}

export function useRealBatches() {
  return useQuery({ queryKey: sourceKeys.batches, queryFn: fetchBatches })
}

export function useRealItems(query: ItemListQuery) {
  return useQuery({
    queryKey: itemKeys.list(query),
    queryFn: () => fetchItems(query),
    placeholderData: keepPreviousData,
  })
}

export function useRealItem(itemId: string) {
  return useQuery({
    queryKey: itemKeys.detail(itemId),
    queryFn: () => fetchItem(itemId),
    enabled: itemId !== '',
  })
}
