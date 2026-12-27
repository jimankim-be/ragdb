import { useQuery } from '@tanstack/react-query'
import type { Activity, ActivityTab } from '@/model/activity'
import { api } from './client'
import { toQueryString } from './query'

/** GET /api/activity 의 조건 */
export interface ActivityQuery {
  /** all(전체) · ingest(수집) · llm(LLM 전송) · outbound(밖으로 나간 것). 기본 all */
  tab?: ActivityTab
  /** 앞에서부터 몇 줄만 받을지. 주지 않으면 전부 */
  limit?: number
}

/** GET /api/activity — 활동 기록(새것이 위) */
export interface ActivityList {
  tab: ActivityTab
  rows: Activity[]
  /** 이 탭의 전체 줄 수(limit 과 무관) */
  total: number
  /** 탭마다의 줄 수 */
  counts: Record<ActivityTab, number>
}

export const activityKeys = {
  all: ['activity'] as const,
  list: (query: ActivityQuery) => ['activity', toQueryString(query)] as const,
}

export function fetchActivity(query: ActivityQuery = {}): Promise<ActivityList> {
  return api.get<ActivityList>(`/activity${toQueryString(query)}`)
}

export function useActivity(query: ActivityQuery = {}) {
  return useQuery({ queryKey: activityKeys.list(query), queryFn: () => fetchActivity(query) })
}
