import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { homeKeys } from '@/api/home'
import { itemKeys } from '@/api/items'
import { toQueryString } from '@/api/query'

/**
 * 격리 구역 — 비밀 값·민감정보 검사에 걸린 자료와 결정.
 * 형식의 원본은 service/packages/contract/src/v1/quarantine.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

/** pending = 결정 전 · masked = 계속 가림 · kept = 괜찮음으로 푼 것 */
export type QuarantineState = 'pending' | 'masked' | 'kept'
/** keep = 괜찮음(검색에 넣음) · mask = 계속 가림 · pending = 결정 되돌리기 */
export type QuarantineDecision = 'keep' | 'mask' | 'pending'

export interface QuarantineFinding {
  ruleId: string
  label: string
  type: string | null
  kind: 'secret' | 'sensitive'
  /** 걸린 자리 수 */
  count: number
  /** 서로 다른 값의 수 */
  distinct: number
  /** high | medium | low */
  confidence: string
  /** 읽어 낸 글의 줄 번호와 가린 값. 원본 바이트에서만 찾은 것은 빈 배열 */
  samples: { line: number; masked: string }[]
}

export interface QuarantineRow {
  itemId: string
  fileName: string
  path: string
  sourceId: string
  sourceName: string
  state: QuarantineState
  decidedAt: string | null
  quarantinedAt: string | null
  findings: QuarantineFinding[]
}

export interface QuarantineResponse {
  counts: Record<QuarantineState, number>
  rules: { ruleId: string; label: string; kind: 'secret' | 'sensitive'; items: number }[]
  sources: { sourceId: string; name: string; items: number }[]
  /** onlyThis = 그 규칙만 끄면 풀리는 자료 수 */
  ruleSources: { sourceId: string; ruleId: string; items: number; onlyThis: number }[]
  rulesOff: { sourceId: string; sourceName: string; ruleId: string; label: string; offAt: string }[]
  unscreened: number
  total: number
  limit: number
  offset: number
  rows: QuarantineRow[]
}

export interface QuarantineListQuery {
  state: QuarantineState
  source?: string
  rule?: string
  limit: number
}

export interface QuarantineDecideResponse {
  decision: QuarantineDecision
  changed: number
  skipped: number
  indexed: number
  unindexed: number
}

export interface QuarantineRuleResponse {
  sourceId: string
  ruleId: string
  off: boolean
  released: number
  requarantined: number
}

export interface QuarantineRescanResponse {
  checked: number
  quarantined: number
  remaining: number
}

export const quarantineKeys = {
  all: ['real', 'quarantine'] as const,
  list: (query: QuarantineListQuery) => ['real', 'quarantine', query] as const,
}

export function fetchQuarantine(query: QuarantineListQuery): Promise<QuarantineResponse> {
  return api.get<QuarantineResponse>(`/v1/quarantine${toQueryString(query)}`)
}

export function useQuarantine(query: QuarantineListQuery) {
  return useQuery({
    queryKey: quarantineKeys.list(query),
    queryFn: () => fetchQuarantine(query),
    placeholderData: keepPreviousData,
  })
}

/** 결정이나 규칙이 바뀌면 격리 목록뿐 아니라 홈의 주의 줄, 자료 목록, 찾기 결과도 달라진다 */
function useRefreshAfterChange() {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: quarantineKeys.all })
    void client.invalidateQueries({ queryKey: homeKeys.all })
    void client.invalidateQueries({ queryKey: itemKeys.all })
    void client.invalidateQueries({ queryKey: ['real', 'search'] })
  }
}

export function useQuarantineDecide() {
  const refresh = useRefreshAfterChange()
  return useMutation({
    mutationFn: (body: { itemIds: string[]; decision: QuarantineDecision }) =>
      api.post<QuarantineDecideResponse>('/v1/quarantine/decide', body),
    onSettled: refresh,
  })
}

export function useQuarantineRule() {
  const refresh = useRefreshAfterChange()
  return useMutation({
    mutationFn: (body: { sourceId: string; ruleId: string; off: boolean }) =>
      api.post<QuarantineRuleResponse>('/v1/quarantine/rules', body),
    onSettled: refresh,
  })
}

/** 아직 검사하지 않은 자료를 남은 것이 없을 때까지 검사한다(서버는 한 번에 몇 초만 하고 남은 수를 답한다) */
export function useQuarantineRescan() {
  const refresh = useRefreshAfterChange()
  return useMutation({
    mutationFn: async (): Promise<QuarantineRescanResponse> => {
      const sum: QuarantineRescanResponse = { checked: 0, quarantined: 0, remaining: 0 }
      for (;;) {
        const part = await api.post<QuarantineRescanResponse>('/v1/quarantine/rescan', {})
        sum.checked += part.checked
        sum.quarantined += part.quarantined
        sum.remaining = part.remaining
        // 한 건도 나아가지 못했으면 되풀이하지 않는다.
        if (part.remaining === 0 || part.checked === 0) return sum
      }
    },
    onSettled: refresh,
  })
}
