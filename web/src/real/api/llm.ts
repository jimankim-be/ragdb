import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { DocKindKey } from './project-docs'

/**
 * LLM 연결과 보강(/api/v1/llm).
 * 형식의 원본은 service/packages/contract/src/v1/llm.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export type LlmProvider = 'anthropic' | 'openai'
export type LlmKind = 'question-suggest' | 'category-polish' | 'item-summary' | 'drift-fix' | 'doc-kind'

export interface LlmProviderStatus {
  id: LlmProvider
  label: string
  hasKey: boolean
  /** 키를 넣은 때. 키 자체는 서버가 다시 내주지 않는다 */
  savedAt: string | null
  model: string
  defaultModel: string
  models: Array<{ id: string; label: string }>
  host: string
  note: string | null
}

export interface LlmStatus {
  connected: boolean
  active: LlmProvider | null
  providers: LlmProviderStatus[]
  keyFile: string
  kinds: Array<{ kind: LlmKind; label: string; sends: string; consentAt: string | null; results: number }>
  usage: { calls: number; inputTokens: number; outputTokens: number }
}

export interface LlmTestResult {
  ok: boolean
  message: string
  model: string
  inputTokens: number
  outputTokens: number
}

export interface LlmPlan {
  kind: LlmKind
  label: string
  sends: string
  provider: LlmProvider
  providerLabel: string
  host: string
  model: string
  count: number
  items: number
  chars: number
  estTokens: number
  /** '이 종류는 다시 묻지 않기'가 켜져 있는가 */
  standing: boolean
  lines: Array<{ subject: string; title: string; chars: number; estTokens: number; items: number; note: string | null; /** 보내는 것을 한 줄씩(doc-kind: 파일 이름과 첫 제목) */ parts?: string[] }>
  skipped: Array<{ subject: string; title: string; reason: string }>
}

export interface LlmSuggestion {
  action: 'create' | 'existing' | 'unplaced' | null
  name: string | null
  categoryId: string | null
  description: string | null
  summary: string | null
  sentence: string | null
  /** doc-kind: 문서마다 제안하는 갈래. 옛 서버는 싣지 않는다 */
  docKinds?: { itemId: string; kind: DocKindKey | null }[] | null
  reason: string
}

export interface LlmResult {
  id: string
  kind: LlmKind
  subject: string
  suggestion: LlmSuggestion
  confidence: 'high' | 'medium' | 'low'
  decidedBy: 'llm'
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  at: string
  /** 자료의 내용이 그 뒤에 바뀌었는가 */
  stale: boolean
}

export interface LlmRunResult {
  results: LlmResult[]
  failed: Array<{ subject: string; title: string; reason: string }>
  skipped: Array<{ subject: string; title: string; reason: string }>
  inputTokens: number
  outputTokens: number
}

export const llmKeys = {
  status: ['real', 'llm', 'status'] as const,
  results: (kind: LlmKind, subjects: readonly string[]) => ['real', 'llm', 'results', kind, ...subjects] as const,
  allResults: ['real', 'llm', 'results'] as const,
}

export function useLlmStatus() {
  return useQuery({ queryKey: llmKeys.status, queryFn: () => api.get<LlmStatus>('/v1/llm') })
}

/** 받아 둔 제안. LLM 연결이 없으면 묻지 않는다(enabled) */
export function useLlmResults(kind: LlmKind, subjects: readonly string[], enabled = true) {
  return useQuery({
    queryKey: llmKeys.results(kind, subjects),
    queryFn: () => api.post<{ results: LlmResult[] }>('/v1/llm/results', { kind, subjects }),
    enabled: enabled && subjects.length > 0,
  })
}

function useStatusMutation<V>(run: (value: V) => Promise<LlmStatus>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (status) => {
      client.setQueryData(llmKeys.status, status)
      // 기능 등급 화면의 'LLM 연결됨'도 따라가게
      void client.invalidateQueries({ queryKey: ['real', 'features'] })
    },
  })
}

export function useSaveLlmKey() {
  return useStatusMutation(({ provider, key }: { provider: LlmProvider; key: string }) => api.put<LlmStatus>(`/v1/llm/keys/${provider}`, { key }))
}

export function useRemoveLlmKey() {
  return useStatusMutation((provider: LlmProvider) => api.delete<LlmStatus>(`/v1/llm/keys/${provider}`))
}

export function useLlmSettings() {
  return useStatusMutation((body: { activeProvider?: LlmProvider; anthropicModel?: string | null; openaiModel?: string | null }) => api.patch<LlmStatus>('/v1/llm/settings', body))
}

export function useRevokeLlmConsent() {
  return useStatusMutation((kind: LlmKind) => api.delete<LlmStatus>(`/v1/llm/consents/${kind}`))
}

export function useTestLlmKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (provider: LlmProvider) => api.post<LlmTestResult>(`/v1/llm/keys/${provider}/test`, {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: llmKeys.status })
      void client.invalidateQueries({ queryKey: ['real', 'egress'] })
    },
  })
}

/** 보내기 전에: 무엇을 몇 건, 대략 몇 토큰 보내는가 */
export function useLlmPlan() {
  return useMutation({ mutationFn: (body: { kind: LlmKind; subjects: string[] }) => api.post<LlmPlan>('/v1/llm/plan', body) })
}

export function useLlmRun() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { kind: LlmKind; subjects: string[]; approved: boolean; remember: boolean }) => api.post<LlmRunResult>('/v1/llm/run', body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: llmKeys.allResults })
      void client.invalidateQueries({ queryKey: llmKeys.status })
      void client.invalidateQueries({ queryKey: ['real', 'egress'] })
    },
  })
}
