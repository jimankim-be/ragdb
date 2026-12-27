/**
 * 전송 관문 — 이 PC 밖으로 나가는 것이 지나는 한 곳.
 *
 * 밖으로 나가는 것(MCP 로 내 Claude 가 읽어 가는 글, LLM 과 바깥 임베딩에 보내는 글)은 모두 `release` 를 거칩니다.
 * 관문이 하는 일은 셋입니다.
 *   1. 내보내도 되는지 봅니다. 지금 규칙: 건에 든 자료가 모두 '본문을 내보여도 되는 자료'(store 의 bodyVisibleItems —
 *      비밀 의심·격리 자료가 아님)여야 합니다. 하나라도 아니면 건 전체를 막습니다.
 *   2. 무엇이·언제·어디로·얼마나 나갔는지 장부(egress_log)에 적습니다. 막은 것도 적습니다. 나간 글 자체는 적지 않습니다.
 *   3. 기록하지 못하면 내보내지 않습니다(기록 없이 나가는 것이 없게).
 *
 * 사용자의 승인은 여기서 묻지 않습니다. LLM 과 임베딩의 호출부(llm/, embedding/)가 보내기 전에 확인합니다.
 */
import { randomBytes } from 'node:crypto'
import type { ItemId } from '@ragdb/contract'
import type { Clock, Scope } from '@ragdb/core'
import { filterBodyVisibleItemIds, type Store } from '@ragdb/store'

export type EgressChannel = 'mcp' | 'llm' | 'export' | 'embedding'

export interface EgressEnvelope {
  channel: EgressChannel
  /** 어디로(받는 쪽의 이름) */
  destination: string
  /** 무엇을 했나(도구 이름 등) */
  action: string
  /** 화면에 보일 한 줄 설명 */
  summary: string
  /** 이 건에 든 자료 */
  itemIds: readonly string[]
  /** 나가려는 글 */
  text: string
  /** 받은 요청의 인자(찾은 낱말 등) */
  request?: Record<string, unknown>
  /** 내보내도 된다고 정한 주체. 주지 않으면 'rule'. 사람이 승인했으면 'member', '다시 묻지 않기'로 정해 둔 것이면 'member-standing' */
  decidedBy?: string
  /** LLM 호출일 때: 보내기 전에 어림한 토큰 수 */
  estTokens?: number
}

export type EgressResult = { ok: true; text: string; id: string } | { ok: false; reason: string }

export interface EgressRow {
  id: string
  at: number
  channel: string
  destination: string
  action: string
  outcome: 'sent' | 'refused'
  reason: string | null
  summary: string
  itemCount: number
  itemIds: string[]
  chars: number
  /** LLM 호출일 때의 토큰 수(보내기 전 어림 · 실제 입력 · 실제 출력). 아니면 null */
  tokensEst: number | null
  tokensIn: number | null
  tokensOut: number | null
  decidedBy: string
}

export interface EgressList {
  total: number
  sent: number
  refused: number
  /** 내보낸 글자 수의 합 */
  chars: number
  /** LLM 호출에 쓴 토큰 수의 합(입력 + 출력, 응답을 받은 것만) */
  tokens: number
  rows: EgressRow[]
}

export interface EgressGate {
  /** 내보내도 되는지 보고, 기록하고, 되면 글을 돌려줍니다 */
  release(scope: Scope, envelope: EgressEnvelope): Promise<EgressResult>
  /** 관문에 오기 전에 막은 것(없는 자료, 볼 수 없는 자료)을 기록합니다 */
  refuse(scope: Scope, envelope: Omit<EgressEnvelope, 'text'>, reason: string): Promise<void>
  list(scope: Scope, options?: { limit?: number; offset?: number }): Promise<EgressList>
  /** LLM 호출이 끝난 뒤 실제 토큰 수를 그 기록에 적습니다 */
  settle(scope: Scope, id: string, usage: { inputTokens: number; outputTokens: number }): Promise<void>
}

export const EGRESS_REFUSED_HIDDEN = '비밀 값 의심이거나 격리 구역에 있는 자료(또는 볼 수 없는 자료)가 들어 있어 내보내지 않았습니다.'

const MAX_LOGGED_IDS = 50
const MAX_REQUEST_CHARS = 2_000

export function createEgressGate(deps: { store: Store; clock: Clock }): EgressGate {
  const { store, clock } = deps

  async function record(scope: Scope, envelope: Omit<EgressEnvelope, 'text'>, outcome: 'sent' | 'refused', reason: string | null, chars: number): Promise<string> {
    const id = `egr_${randomBytes(12).toString('hex')}`
    const request = envelope.request === undefined ? null : JSON.stringify(envelope.request).slice(0, MAX_REQUEST_CHARS)
    await store.write(async (trx) => {
      await trx
        .insertInto('egress_log')
        .values({
          id,
          workspace_id: scope.workspaceId,
          at: clock.now(),
          channel: envelope.channel,
          destination: envelope.destination.slice(0, 200),
          action: envelope.action.slice(0, 100),
          outcome,
          reason,
          summary: envelope.summary.slice(0, 500),
          item_count: envelope.itemIds.length,
          item_ids_json: JSON.stringify(envelope.itemIds.slice(0, MAX_LOGGED_IDS)),
          chars,
          request_json: request,
          decided_by: (envelope.decidedBy ?? 'rule').slice(0, 40),
          member_id: scope.memberId,
          tokens_est: envelope.estTokens === undefined ? null : Math.max(0, Math.trunc(envelope.estTokens)),
          tokens_in: null,
          tokens_out: null,
        })
        .execute()
    })
    return id
  }

  return {
    async release(scope, envelope) {
      const ids = [...new Set(envelope.itemIds)] as ItemId[]
      if (ids.length > 0) {
        const allowed = await filterBodyVisibleItemIds(store.db, scope, ids)
        if (allowed.size !== ids.length) {
          await record(scope, envelope, 'refused', EGRESS_REFUSED_HIDDEN, 0)
          return { ok: false, reason: EGRESS_REFUSED_HIDDEN }
        }
      }
      // 기록이 실패하면 예외가 그대로 올라가고, 글은 나가지 않습니다.
      const id = await record(scope, envelope, 'sent', null, envelope.text.length)
      return { ok: true, text: envelope.text, id }
    },

    async refuse(scope, envelope, reason) {
      await record(scope, envelope, 'refused', reason, 0)
    },

    async settle(scope, id, usage) {
      await store.write(async (trx) => {
        await trx
          .updateTable('egress_log')
          .set({ tokens_in: Math.max(0, Math.trunc(usage.inputTokens)), tokens_out: Math.max(0, Math.trunc(usage.outputTokens)) })
          .where('workspace_id', '=', scope.workspaceId)
          .where('id', '=', id)
          .execute()
      })
    },

    async list(scope, options = {}) {
      const limit = Math.min(200, Math.max(1, options.limit ?? 50))
      const offset = Math.max(0, options.offset ?? 0)
      const totals = await store.db
        .selectFrom('egress_log')
        .select(['outcome', (eb) => eb.fn.countAll<number>().as('n'), (eb) => eb.fn.sum<number>('chars').as('chars'), (eb) => eb.fn.sum<number>('tokens_in').as('tin'), (eb) => eb.fn.sum<number>('tokens_out').as('tout')])
        .where('workspace_id', '=', scope.workspaceId)
        .groupBy('outcome')
        .execute()
      const of = (outcome: string) => totals.find((row) => row.outcome === outcome)
      const rows = await store.db
        .selectFrom('egress_log')
        .selectAll()
        .where('workspace_id', '=', scope.workspaceId)
        .orderBy('at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit)
        .offset(offset)
        .execute()
      const sent = Number(of('sent')?.n ?? 0)
      const refused = Number(of('refused')?.n ?? 0)
      return {
        total: sent + refused,
        sent,
        refused,
        chars: Number(of('sent')?.chars ?? 0),
        tokens: Number(of('sent')?.tin ?? 0) + Number(of('sent')?.tout ?? 0),
        rows: rows.map((row) => ({
          id: row.id,
          at: Number(row.at),
          channel: row.channel,
          destination: row.destination,
          action: row.action,
          outcome: row.outcome,
          reason: row.reason,
          summary: row.summary,
          itemCount: Number(row.item_count),
          itemIds: safeIds(row.item_ids_json),
          chars: Number(row.chars),
          tokensEst: row.tokens_est === null ? null : Number(row.tokens_est),
          tokensIn: row.tokens_in === null ? null : Number(row.tokens_in),
          tokensOut: row.tokens_out === null ? null : Number(row.tokens_out),
          decidedBy: row.decided_by,
        })),
      }
    },
  }
}

function safeIds(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json)
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}
