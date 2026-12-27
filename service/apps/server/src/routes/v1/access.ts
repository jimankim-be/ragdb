/**
 * /api/v1 — 내 Claude 에 붙이기(MCP 설정 글)와 전송 기록. 모두 조회입니다.
 * 잠금의 요청(/api/v1/lock, /api/v1/unlock)은 ../../lock.ts 가 붙입니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createEgressGate } from '../../egress.ts'
import { claudeOnPath, mcpSetup } from '../../mcp/setup.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerAccessRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const gate = createEgressGate({ store: ctx.services.store, clock: ctx.services.clock })

  app.get('/api/v1/mcp/setup', async (request): Promise<v1.McpSetupResponse> => {
    await scopeOf(ctx, request)
    return checkOutput(v1.McpSetupResponse, { ...mcpSetup(ctx.services.home), claudeOnPath: await claudeOnPath() })
  })

  app.get('/api/v1/egress', async (request): Promise<v1.EgressListResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.EgressQuery, request.query, '조회 조건')
    const list = await gate.list(scope, query)
    return checkOutput(v1.EgressListResponse, {
      total: list.total,
      sent: list.sent,
      refused: list.refused,
      chars: list.chars,
      tokens: list.tokens,
      limit: query.limit,
      offset: query.offset,
      rows: list.rows.map((row) => ({ ...row, at: new Date(row.at).toISOString() })),
    })
  })
}
