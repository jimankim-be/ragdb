import { useQuery } from '@tanstack/react-query'
import type { LlmConnectionId, MemberId } from '@/model/ids'
import type {
  LlmConnection,
  LlmUsage,
  NeverSendEntry,
  OutboxApprovalOption,
  OutboxRequest,
  ScopeGradeDef,
  SendPolicy,
  SendRuleCell,
} from '@/model/llm'
import { api } from './client'
import { useMembers } from './members'

/**
 * 전송함과 LLM 연결.
 * LLM 이 꺼져 있으면 요청도 연결도 없고 사용량은 모두 0 이다 — 자료는 한 건도 나가지 않았다.
 */

/**
 * 전송함의 요청 한 건 + 지금 전송 규칙에서 이 요청의 승인 카드에 내는 선택지.
 * 등급의 칸이 '처음 한 번 묻기'면 '승인하고 앞으로 허용'이 추천 단추로 맨 앞에 온다.
 */
export interface OutboxRequestView extends OutboxRequest {
  /** 이 요청의 등급에 지금 걸려 있는 칸 상태('전체 기본값' 줄) */
  policy: SendPolicy
  /** 승인 카드의 선택지. 추천(recommended)은 많아야 하나이고 맨 앞이다 */
  approvalOptions: OutboxApprovalOption[]
}

/** GET /api/outbox — 전송함 */
export interface Outbox {
  llm: 'off' | 'on'
  /** 승인을 기다리는 요청 */
  requests: OutboxRequestView[]
  total: number
  /** 승인하면 나갈 토큰과 비용의 합(추정) */
  pendingTokens: number
  pendingCostWon: number
}

/** GET /api/llm — LLM 연결 상태, 사용량, 전송 규칙 */
export interface LlmStatus {
  llm: 'off' | 'on'
  /** 연결돼 있는 것. 꺼져 있으면 비어 있다 */
  connections: LlmConnection[]
  /** 요청이 기본으로 가는 곳 */
  defaultConnectionId: LlmConnectionId | null
  usage: LlmUsage
  /**
   * 범위 등급 다섯 개의 정의(이름, 무엇이 나가나, 처음 값, "앞으로 허용"을 권하는가).
   * 제품 정의라 늘 같다
   */
  scopeGrades: ScopeGradeDef[]
  /** 칸 상태의 화면 표기와 한 줄 설명. 예: ask → '처음 한 번 묻기' */
  policyLabels: Record<SendPolicy, { label: string; help: string }>
  /**
   * 전송 규칙 격자. categoryId 가 null 인 줄이 '전체 기본값'(등급마다 하나)이고,
   * 나머지는 카테고리별로 기본값과 다르게 둔 칸이다. "앞으로 허용"을 고르면 칸이 바뀐다
   */
  sendRules: SendRuleCell[]
  /** 보내지 않는 목록 */
  neverSend: NeverSendEntry[]
}

export const llmKeys = {
  all: ['llm'] as const,
  outbox: ['llm', 'outbox'] as const,
  status: ['llm', 'status'] as const,
}

export function fetchOutbox(): Promise<Outbox> {
  return api.get<Outbox>('/outbox')
}

export function fetchLlmStatus(): Promise<LlmStatus> {
  return api.get<LlmStatus>('/llm')
}

export function useOutbox() {
  return useQuery({ queryKey: llmKeys.outbox, queryFn: fetchOutbox })
}

export function useLlmStatus() {
  return useQuery({ queryKey: llmKeys.status, queryFn: fetchLlmStatus })
}

/**
 * 응답의 연결 가운데 한 구성원의 것만 고른다.
 * GET /api/llm 의 connections 에는 다른 구성원의 연결도 들어 있다(구성원·권한 화면이 표로 보인다).
 * "LLM은 각자 자기 것"이므로, 내가 쓸 수 있는 연결을 말하는 자리에서는 반드시 이 함수로 거른다.
 */
export function connectionsOf(status: Pick<LlmStatus, 'connections'>, memberId: MemberId): LlmConnection[] {
  return status.connections.filter((connection) => connection.ownerId === memberId)
}

/**
 * 지금 들어와 있는 사람의 LLM 연결. 연결 상태와 구성원(GET /api/llm, /api/members)을 모두 받기 전에는 undefined 다.
 * 다른 구성원의 연결은 들어 있지 않다.
 */
export function useMyLlmConnections(): LlmConnection[] | undefined {
  const status = useLlmStatus()
  const members = useMembers()
  if (!status.data || !members.data) return undefined
  return connectionsOf(status.data, members.data.currentMemberId)
}
