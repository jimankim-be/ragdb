import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { activityKeys, fetchActivity } from '@/api/activity'
import { api } from '@/api/client'
import { homeKeys } from '@/api/home'
import { itemKeys } from '@/api/items'
import { fetchMembers, memberKeys } from '@/api/members'
import { sourceKeys } from '@/api/sources'
import { classifyKeys } from './classify'
import { realKeys } from './hooks'

/**
 * 활동 기록, 묶음 되돌리기, 수집 경로 떼기.
 * 형식의 원본은 service/packages/contract/src/v1/retract.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

/** 물리면 달라지는 것의 숫자 */
export interface RemovalNumbers {
  /** 목록에서 사라지는 자료 */
  itemsRemoved: number
  /** 앞선 판으로 돌아가는 자료 */
  itemsRolledBack: number
  /** 지금 판은 그대로이고 지난 판만 지워지는 자료 */
  itemsHistoryOnly: number
  revisions: number
  /** 찾기에서 빠지는 자료 */
  indexed: number
  /** 보관소에서 지워지는 복사본 */
  blobsDeleted: number
  blobBytes: number
  /** 다른 자료가 같은 내용을 쓰고 있어 남는 내용 */
  contentsKept: number
}

/** GET /api/v1/batches/:id/revert-plan */
export interface BatchRevertPlan {
  batchId: string
  batchNo: number
  label: string
  sourceId: string
  allowed: boolean
  reason: string | null
  reverted: boolean
  numbers: RemovalNumbers
  /** 뒤의 다른 묶음이 '이미 있음'으로 다시 본 줄 수 */
  seenByLaterBatches: number
}

/** POST /api/v1/batches/:id/revert */
export interface BatchRevertResponse {
  batchId: string
  batchNo: number
  numbers: RemovalNumbers
}

/** GET /api/v1/sources/:id/detach-plan */
export interface SourceDetachPlan {
  sourceId: string
  name: string
  location: string
  received: boolean
  batches: number
  items: number
  allowed: boolean
  reason: string | null
  numbers: RemovalNumbers
}

export type DetachItems = 'keep' | 'remove'

/** POST /api/v1/sources/:id/detach */
export interface SourceDetachResponse {
  sourceId: string
  removedItems: boolean
  items: number
  numbers: RemovalNumbers
}

export const retractKeys = {
  revertPlan: (batchId: string) => ['real', 'revert-plan', batchId] as const,
  detachPlan: (sourceId: string) => ['real', 'detach-plan', sourceId] as const,
}

/** 되돌리기 전의 숫자. 사용자가 '되돌리기'를 눌렀을 때만 묻는다 */
export function useRevertPlan(batchId: string, enabled: boolean) {
  return useQuery({
    queryKey: retractKeys.revertPlan(batchId),
    queryFn: () => api.get<BatchRevertPlan>(`/v1/batches/${encodeURIComponent(batchId)}/revert-plan`),
    enabled: enabled && batchId !== '',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

/** 자료 수가 달라지는 일을 한 뒤 낡은 조회를 모두 다시 받게 한다 */
function refreshAll(client: ReturnType<typeof useQueryClient>): void {
  for (const queryKey of [sourceKeys.all, itemKeys.all, homeKeys.all, activityKeys.all, realKeys.status, ['real', 'search'], classifyKeys.projects]) {
    void client.invalidateQueries({ queryKey })
  }
}

export function useRevertBatch(batchId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<BatchRevertResponse>(`/v1/batches/${encodeURIComponent(batchId)}/revert`, {}),
    onSettled: () => refreshAll(client),
  })
}

export function useDetachPlan(sourceId: string, enabled: boolean) {
  return useQuery({
    queryKey: retractKeys.detachPlan(sourceId),
    queryFn: () => api.get<SourceDetachPlan>(`/v1/sources/${encodeURIComponent(sourceId)}/detach-plan`),
    enabled: enabled && sourceId !== '',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useDetachSource(sourceId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (items?: DetachItems) =>
      api.post<SourceDetachResponse>(
        `/v1/sources/${encodeURIComponent(sourceId)}/detach`,
        items === undefined ? {} : { items },
      ),
    onSettled: () => refreshAll(client),
  })
}

// ── 활동 기록(GET /api/activity)과 '누가'의 이름(GET /api/members) ──

export function useRealActivity(tab: 'all' | 'ingest') {
  return useQuery({ queryKey: activityKeys.list({ tab }), queryFn: () => fetchActivity({ tab }) })
}

export function useRealMembers() {
  return useQuery({ queryKey: memberKeys.all, queryFn: fetchMembers, staleTime: 60_000 })
}
