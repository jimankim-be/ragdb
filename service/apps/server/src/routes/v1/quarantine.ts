/**
 * /api/v1/quarantine — 격리 구역. 입력과 응답의 원본은 @ragdb/contract 의 v1/quarantine.ts 입니다.
 *
 *   GET  /api/v1/quarantine          걸린 자료 목록
 *   POST /api/v1/quarantine/decide   자료 여럿에 결정(keep · mask · pending)
 *   POST /api/v1/quarantine/rules    수집 경로에서 규칙 끄기·다시 켜기
 *   POST /api/v1/quarantine/rescan   아직 검사하지 않은 자료 검사
 *
 * 계산과 장부 쓰기는 ../../quarantine.ts 가 합니다. 고치는 것은 장부의 줄과 낱말 색인뿐이고 원본은 건드리지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createDocKindResumer } from '../../projects/docs/resume.ts'
import { createQuarantine } from '../../quarantine.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

export async function registerQuarantineRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const quarantine = createQuarantine({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock })
  // 풀린 문서는 읽어 보지 않은 것입니다. 맡을 묶음이 없으므로 여기서 문서 갈래 걸음을 부릅니다.
  const resumeDocs = createDocKindResumer(app, services)

  app.get('/api/v1/quarantine', async (request): Promise<v1.QuarantineResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.QuarantineQuery, request.query ?? {}, '조회 조건')
    const view = await quarantine.list(scope, {
      state: query.state,
      limit: query.limit,
      offset: query.offset,
      ...(query.source === undefined ? {} : { sourceId: query.source }),
      ...(query.rule === undefined ? {} : { ruleId: query.rule }),
    })
    return checkOutput(v1.QuarantineResponse, {
      counts: view.counts,
      rules: view.rules,
      sources: view.sources,
      ruleSources: view.ruleSources,
      rulesOff: view.rulesOff.map((row) => ({ sourceId: row.sourceId, sourceName: row.sourceName, ruleId: row.ruleId, label: row.label, offAt: new Date(row.offAt).toISOString() })),
      unscreened: view.unscreened,
      total: view.total,
      limit: query.limit,
      offset: query.offset,
      rows: view.rows.map((row) => ({ ...row, decidedAt: iso(row.decidedAt), quarantinedAt: iso(row.quarantinedAt) })),
    })
  })

  app.post('/api/v1/quarantine/decide', async (request): Promise<v1.QuarantineDecideResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.QuarantineDecideBody, request.body ?? {}, '요청 본문')
    const result = await quarantine.decide(scope, body.itemIds, body.decision)
    if (result.changed > 0) resumeDocs(scope)
    return checkOutput(v1.QuarantineDecideResponse, { decision: body.decision, ...result })
  })

  app.post('/api/v1/quarantine/rules', async (request): Promise<v1.QuarantineRuleResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.QuarantineRuleBody, request.body ?? {}, '요청 본문')
    const result = await quarantine.setRuleOff(scope, body.sourceId, body.ruleId, body.off)
    if (result.released > 0) resumeDocs(scope)
    return checkOutput(v1.QuarantineRuleResponse, result)
  })

  app.post('/api/v1/quarantine/rescan', async (request): Promise<v1.QuarantineRescanResponse> => {
    const scope = await scopeOf(ctx, request)
    const result = await quarantine.rescan(scope)
    if (result.checked > 0) resumeDocs(scope)
    return checkOutput(v1.QuarantineRescanResponse, result)
  })
}
