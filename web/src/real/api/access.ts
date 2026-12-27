import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '@/api/client'

/**
 * 잠금 · 내 Claude 에 붙이기 · 전송 기록(/api/v1/unlock, /api/v1/mcp/setup, /api/v1/egress).
 * 형식의 원본은 service/packages/contract/src/v1/egress.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export interface McpSetup {
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  /** 데이터 폴더(이 PC 의 경로) */
  dataHome: string
  /** Claude Code 의 터미널에 붙여 넣을 한 줄 */
  claudeCode: string
  /** 작업 폴더의 .mcp.json 이나 Claude Desktop 의 설정 파일에 넣을 글 */
  json: string
  tools: Array<{ name: string; title: string; description: string }>
  /** 이 PC의 PATH 에 명령줄용 claude 가 있는가. 모르면 null(이 칸이 없는 서버의 응답도 모르는 것으로 본다) */
  claudeOnPath?: boolean | null
}

export interface EgressRow {
  id: string
  at: string
  /** 'mcp' | 'llm' | 'export' */
  channel: string
  destination: string
  action: string
  outcome: 'sent' | 'refused'
  reason: string | null
  summary: string
  itemCount: number
  itemIds: string[]
  chars: number
  /** LLM 호출일 때의 토큰 수(보내기 전 어림 · 실제 보냄 · 실제 받음). 아니면 null */
  tokensEst?: number | null
  tokensIn?: number | null
  tokensOut?: number | null
  /** rule · member(이번에 승인) · member-standing('다시 묻지 않기') */
  decidedBy?: string
}

export interface EgressList {
  total: number
  sent: number
  refused: number
  chars: number
  /** LLM 호출에 쓴 토큰 수의 합 */
  tokens?: number
  limit: number
  offset: number
  rows: EgressRow[]
}

export const accessKeys = {
  setup: ['real', 'mcp-setup'] as const,
  egress: (limit: number) => ['real', 'egress', limit] as const,
}

export function useMcpSetup() {
  return useQuery({ queryKey: accessKeys.setup, queryFn: () => api.get<McpSetup>('/v1/mcp/setup') })
}

export function useEgress(limit: number) {
  return useQuery({ queryKey: accessKeys.egress(limit), queryFn: () => api.get<EgressList>(`/v1/egress?limit=${limit}`), staleTime: 0 })
}

/** 서버가 잠겨 있어 받지 않은 요청인가(401) */
export function isLocked(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

/** 붙여 넣은 글에서 열쇠를 꺼낸다. 열쇠만 넣어도, 열쇠가 든 주소를 통째로 넣어도 된다. 없으면 null */
export function keyFrom(pasted: string): string | null {
  const matched = /(?:^|[^0-9a-f])([0-9a-f]{64})(?:$|[^0-9a-f])/i.exec(pasted.trim())
  return matched === null ? null : (matched[1] as string).toLowerCase()
}

/** 열쇠로 열기(POST /api/v1/unlock). 되면 쿠키가 심기고, 화면의 조회를 모두 다시 받는다 */
export function useUnlock() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (key: string) => api.post<{ ok: boolean }>('/v1/unlock', { key }),
    onSuccess: () => {
      void client.invalidateQueries()
    },
  })
}
