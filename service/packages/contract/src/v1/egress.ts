/**
 * /api/v1 — 잠금, 내 Claude 에 붙이기(MCP), 전송 기록.
 *
 *   GET  /api/v1/lock          잠금이 켜져 있는지, 이 요청이 열려 있는지(쿠키 없이도 답합니다)
 *   GET  /api/v1/unlock?key=   열쇠가 든 주소로 열기(쿠키를 심고 / 로 넘김)
 *   POST /api/v1/unlock        화면에서 열쇠를 붙여 넣기 { key }
 *   GET  /api/v1/mcp/setup     내 Claude 에 붙여 넣을 설정 글(이 PC의 실제 경로)과 도구 목록
 *   GET  /api/v1/egress        전송 기록 — 밖으로 나간 것과 막은 것(새것이 위)
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()

export const LockState = z.object({ enabled: z.boolean(), unlocked: z.boolean() })
export type LockState = z.infer<typeof LockState>

export const McpSetupResponse = z.object({
  name: z.string(),
  command: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  dataHome: z.string(),
  claudeCode: z.string(),
  json: z.string(),
  tools: z.array(z.object({ name: z.string(), title: z.string(), description: z.string() })),
  /** 이 서버가 물려받은 PATH 에 claude 가 있나. null: 모름 */
  claudeOnPath: z.boolean().nullable(),
})
export type McpSetupResponse = z.infer<typeof McpSetupResponse>

export const EgressQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()

export const EgressRow = z.object({
  id: z.string(),
  at: z.string(),
  /** 'mcp' | 'llm' | 'export' */
  channel: z.string(),
  destination: z.string(),
  action: z.string(),
  outcome: z.enum(['sent', 'refused']),
  reason: z.string().nullable(),
  summary: z.string(),
  itemCount: count,
  /** 앞의 50개까지 */
  itemIds: z.array(z.string()),
  chars: count,
  /** LLM 호출일 때의 토큰 수(보내기 전 어림 · 실제 입력 · 실제 출력). 아니면 null */
  tokensEst: count.nullable(),
  tokensIn: count.nullable(),
  tokensOut: count.nullable(),
  /** 내보내도 된다고 정한 주체: rule · member(이번에 승인) · member-standing('다시 묻지 않기') */
  decidedBy: z.string(),
})
export type EgressRow = z.infer<typeof EgressRow>

export const EgressListResponse = z.object({
  total: count,
  sent: count,
  refused: count,
  /** 내보낸 글자 수의 합 */
  chars: count,
  /** LLM 호출에 쓴 토큰 수의 합 */
  tokens: count,
  limit: count,
  offset: count,
  rows: z.array(EgressRow),
})
export type EgressListResponse = z.infer<typeof EgressListResponse>
