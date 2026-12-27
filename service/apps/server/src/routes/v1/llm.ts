/**
 * /api/v1/llm — LLM 연결과 보강. 입력과 응답의 원본은 @ragdb/contract 의 v1/llm.ts 입니다.
 * 계산 · 승인 검사 · 전송 관문 거치기는 ../../llm/service.ts 가 합니다. 키는 응답에 싣지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createRepoReader } from '@ragdb/ingest'
import { createClassification } from '../../classify/service.ts'
import { createDrift } from '../../drift/drift.ts'
import { createEgressGate } from '../../egress.ts'
import { createLlmCaller, type LlmCaller } from '../../llm/providers.ts'
import { createLlm, type LlmSources } from '../../llm/service.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerLlmRoutes(app: FastifyInstance, ctx: RouteContext, options: { caller?: LlmCaller } = {}): Promise<void> {
  const { services } = ctx
  const classify = createClassification({ store: services.store, extractor: services.extractor, clock: services.clock, ids: services.ids })
  const drift = createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock, repoReader: createRepoReader({ store: services.store }) })
  const sources: LlmSources = {
    questions: (scope) => classify.questions(scope),
    overview: (scope) => classify.overview(scope),
    categoryItems: (scope, id, page) => classify.categoryItems(scope, id, page),
    driftDocs: async (scope) => (await drift.list(scope, { show: 'open' })).docs,
  }
  const llm = createLlm({
    store: services.store,
    clock: services.clock,
    extractor: services.extractor,
    home: services.home,
    gate: createEgressGate({ store: services.store, clock: services.clock }),
    caller: options.caller ?? createLlmCaller(),
    sources,
  })

  app.get('/api/v1/llm', async (request): Promise<v1.LlmStatus> => checkOutput(v1.LlmStatus, await llm.status(await scopeOf(ctx, request))))

  app.put('/api/v1/llm/keys/:provider', async (request): Promise<v1.LlmStatus> => {
    const scope = await scopeOf(ctx, request)
    const { provider } = parseInput(v1.LlmProviderParam, request.params, '연결할 곳')
    const { key } = parseInput(v1.LlmKeyBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.LlmStatus, await llm.saveKey(scope, provider, key))
  })

  app.delete('/api/v1/llm/keys/:provider', async (request): Promise<v1.LlmStatus> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmStatus, await llm.removeKey(scope, parseInput(v1.LlmProviderParam, request.params, '연결할 곳').provider))
  })

  app.post('/api/v1/llm/keys/:provider/test', async (request): Promise<v1.LlmTestResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmTestResponse, await llm.test(scope, parseInput(v1.LlmProviderParam, request.params, '연결할 곳').provider))
  })

  app.patch('/api/v1/llm/settings', async (request): Promise<v1.LlmStatus> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmStatus, await llm.updateSettings(scope, parseInput(v1.LlmSettingsBody, request.body ?? {}, '요청 본문')))
  })

  app.delete('/api/v1/llm/consents/:kind', async (request): Promise<v1.LlmStatus> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmStatus, await llm.revokeConsent(scope, parseInput(v1.LlmKindParam, request.params, '종류').kind))
  })

  app.post('/api/v1/llm/plan', async (request): Promise<v1.LlmPlan> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmPlan, await llm.plan(scope, parseInput(v1.LlmPlanBody, request.body ?? {}, '요청 본문')))
  })

  app.post('/api/v1/llm/run', async (request): Promise<v1.LlmRunResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmRunResponse, await llm.run(scope, parseInput(v1.LlmRunBody, request.body ?? {}, '요청 본문')))
  })

  app.post('/api/v1/llm/results', async (request): Promise<v1.LlmResultsResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.LlmResultsResponse, await llm.results(scope, parseInput(v1.LlmResultsBody, request.body ?? {}, '요청 본문')))
  })
}
