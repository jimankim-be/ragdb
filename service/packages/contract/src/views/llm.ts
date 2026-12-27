/** GET /api/outbox, /api/llm — 원본: web/src/api/llm.ts */
import type {
  LlmConnection,
  LlmConnectionId,
  LlmUsage,
  NeverSendEntry,
  OutboxApprovalOption,
  OutboxRequest,
  ScopeGradeDef,
  SendPolicy,
  SendRuleCell,
} from '../web-model.ts'

export interface OutboxRequestView extends OutboxRequest {
  policy: SendPolicy
  approvalOptions: OutboxApprovalOption[]
}

export interface Outbox {
  llm: 'off' | 'on'
  requests: OutboxRequestView[]
  total: number
  pendingTokens: number
  pendingCostWon: number
}

export interface LlmStatus {
  llm: 'off' | 'on'
  connections: LlmConnection[]
  defaultConnectionId: LlmConnectionId | null
  usage: LlmUsage
  scopeGrades: ScopeGradeDef[]
  policyLabels: Record<SendPolicy, { label: string; help: string }>
  sendRules: SendRuleCell[]
  neverSend: NeverSendEntry[]
}

/** LLM 연결을 붙이기 전의 전송함 */
export const EMPTY_OUTBOX: Outbox = { llm: 'off', requests: [], total: 0, pendingTokens: 0, pendingCostWon: 0 }
