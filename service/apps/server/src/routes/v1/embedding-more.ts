/**
 * /api/v1 — 준비 n/m, 글이 거의 같은 문서, 가까운 자료로 짐작한 자리와 갈래. 입력과 응답의 원본은 @ragdb/contract 의 v1/embedding-more.ts 입니다.
 *
 *   GET  /api/v1/embedding/coverage         뜻으로 찾기 준비 n/m
 *   GET  /api/v1/near-text                  글이 거의 같은 문서
 *   POST /api/v1/near-text/start            견줄 준비 시작
 *   GET  /api/v1/classify/near              자리 없는 자료의 짐작
 *   GET  /api/v1/projects/:id/docs/near     갈래 없는 문서의 짐작
 *
 * GET 은 장부를 바꾸지 않습니다. 제안은 저장하지도 확정하지도 않습니다. 셈은 ../../embedding/more.ts 를 거쳐 찾기 일꾼이 합니다.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { RagdbError, type Scope } from '@ragdb/core'
import { createEmbeddingMore } from '../../embedding/more.ts'
import { embeddingOf } from '../../embedding/port.ts'
import { textSigJob } from '../../embedding/sign-step.ts'
import { datasetRecipe } from '../../export/datasets.ts'
import { startWorkers } from '../../main.ts'
import { readDocsSpace } from '../../projects/docs/read.ts'
import { DEFAULT_PROJECT_MESSAGE } from '../../projects/docs/service.ts'
import { checkOutput, parseInput, scopeOf, unwrap, type RouteContext } from '../context.ts'

export async function registerEmbeddingMoreRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const { store, clock } = services
  const more = createEmbeddingMore({ store, clock, embedding: embeddingOf(services.embedder) })

  /** 작업 공간은 요청에서, 프로젝트는 받은 값에서. 없거나 다른 작업 공간의 프로젝트면 404 */
  async function projectScope(request: FastifyRequest, projectId: string): Promise<Scope> {
    const { workspaceId } = await scopeOf(ctx, request)
    return unwrap(await services.auth.resolve({ workspaceId, projectId: projectId as ProductProjectId }))
  }

  app.get('/api/v1/embedding/coverage', async (request): Promise<v1.EmbeddingCoverageResponse> => {
    const query = parseInput(v1.EmbeddingCoverageQuery, request.query ?? {}, '조회 조건')
    const scope = query.project === undefined ? await scopeOf(ctx, request) : await projectScope(request, query.project)
    const recipe = query.dataset === undefined ? undefined : await datasetRecipe(store.db, scope, query.dataset)
    return checkOutput(v1.EmbeddingCoverageResponse, await more.coverage(scope, recipe))
  })

  app.get('/api/v1/near-text', async (request): Promise<v1.NearTextResponse> => checkOutput(v1.NearTextResponse, await more.nearText(await scopeOf(ctx, request))))

  app.post('/api/v1/near-text/start', async (request): Promise<v1.NearTextStartResponse> => {
    const scope = await scopeOf(ctx, request)
    parseInput(v1.NearTextStartBody, request.body ?? {}, '요청 본문')
    const { pendingDocs, running } = await more.nearText(scope)
    if (pendingDocs === 0) return checkOutput(v1.NearTextStartResponse, { started: false, pendingDocs })
    if (!running) unwrap(await services.jobs.queue.enqueue(scope, [textSigJob(`manual-${clock.now()}`, 0)]))
    // 기다리는 작업만 있고 일꾼이 없을 수 있어(서버를 다시 켠 뒤) 돌고 있어도 부릅니다. 이미 떠 있으면 그대로입니다.
    unwrap(await startWorkers(services, scope))
    return checkOutput(v1.NearTextStartResponse, { started: !running, pendingDocs })
  })

  app.get('/api/v1/classify/near', async (request): Promise<v1.NearCategoriesResponse> => {
    const scope = await scopeOf(ctx, request)
    const { limit } = parseInput(v1.NearCategoriesQuery, request.query ?? {}, '조회 조건')
    return checkOutput(v1.NearCategoriesResponse, await more.nearCategories(scope, limit))
  })

  app.get('/api/v1/projects/:id/docs/near', async (request): Promise<v1.NearDocsResponse> => {
    const scope = await projectScope(request, parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id)
    if ((await readDocsSpace(store.db, scope)) === null) throw new RagdbError('conflict', DEFAULT_PROJECT_MESSAGE)
    return checkOutput(v1.NearDocsResponse, await more.nearDocs(scope))
  })
}
