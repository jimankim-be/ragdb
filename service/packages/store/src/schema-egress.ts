/**
 * 전송 기록의 표 형식(이주 0008-egress). schema.ts 의 Database 가 이 표를 싣습니다.
 */
import type { MemberId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 전송 관문을 지난 것 한 건. 나간 글 자체는 적지 않습니다 */
export interface EgressLogTable {
  /** egr_<ULID 꼴이 아닌 무작위 16진수> */
  id: string
  workspace_id: WorkspaceId
  at: Millis
  /** 나간 길: 'mcp'(내 Claude 가 읽어 감). 나중에 'llm'(LLM 호출) · 'export'(내보내기)가 같은 표에 얹힙니다 */
  channel: string
  /** 어디로: 받는 쪽이 밝힌 이름(예: 'claude-code 2.1.0'). 모르면 '알 수 없는 MCP 클라이언트' */
  destination: string
  /** 무엇을 했나: 도구 이름(예: 'read_item') */
  action: string
  /** 'sent' 내보냄 · 'refused' 막음 */
  outcome: 'sent' | 'refused'
  /** 막은 까닭(내보냈으면 null) */
  reason: string | null
  /** 한 줄 설명(화면에 그대로 보입니다) */
  summary: string
  /** 이 건에 든 자료 수 */
  item_count: number
  /** 자료 ID 목록(앞의 50개까지). JSON 배열 */
  item_ids_json: string
  /** 나간 글자 수(막았으면 0) */
  chars: number
  /** 받은 요청의 인자(찾은 낱말 등). JSON. 없으면 null */
  request_json: string | null
  /** 내보내도 된다고 정한 주체: 'rule'(규칙). 승인 절차가 생기면 'member' 등이 얹힙니다 */
  decided_by: string
  member_id: MemberId | null
  /** LLM 호출일 때: 보내기 전에 어림한 토큰 수 · 실제 입력 · 실제 출력(이주 0011). 아니면 null */
  tokens_est: number | null
  tokens_in: number | null
  tokens_out: number | null
}
