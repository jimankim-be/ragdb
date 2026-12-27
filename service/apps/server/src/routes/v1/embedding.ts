/**
 * /api/v1 — 임베딩(뜻으로 찾기). 입력과 응답의 원본은 @ragdb/contract 의 v1/embedding.ts 입니다.
 *
 *   GET  /api/v1/embedding                    지금 상태와 계산 진행
 *   POST /api/v1/embedding/config             어디서 계산할지 정하기. 바로 쓸 수 있으면 계산을 시작합니다
 *   GET  /api/v1/embedding/approval           밖으로 나가는 연결: 무엇이 어디로 나가는지
 *   POST /api/v1/embedding/approve            승인하고 계산 시작. 본문의 queries 로 찾는 말의 범위를 함께 승인합니다
 *   POST /api/v1/embedding/sync               계산 시작(작업 대기열). 멈춘 동안에는 시작하지 않습니다
 *   POST /api/v1/embedding/pause · resume     잠시 멈추기 · 이어 하기
 *   GET  /api/v1/embedding/failures           뜻으로 찾기에서 빠진 글과 까닭
 *   POST /api/v1/embedding/retry              못 만든 글과 일부가 빠진 글을 다시 해 보기
 *   POST /api/v1/embedding/refresh            옛 방식으로 만든 글을 다시 계산하기
 *   POST /api/v1/embedding/clear              벡터 지우기
 *   GET  /api/v1/search/semantic              뜻으로 찾기 · 낱말+뜻 섞어 찾기. 뜻이 안 되면 낱말로 찾고 까닭을 냅니다
 *   GET  /api/v1/items/:id/similar            비슷한 자료
 *   GET  /api/v1/embedding/near-duplicates    거의 같은 문서 묶음
 *
 * 계산과 벡터 파일, 섞어 찾기(blend.ts)는 ../../embedding/ 이 다룹니다. 고치는 것은 설정(장부)과 벡터 파일뿐이고 원본·보관소는 건드리지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { createEgressGate } from '../../egress.ts'
import { findBlended } from '../../embedding/blend.ts'
import { embeddingOf } from '../../embedding/port.ts'
import { createEmbedding } from '../../embedding/service.ts'
import { EMBED_SYNC_KIND, embedSyncJob } from '../../embedding/step.ts'
import { startWorkers } from '../../main.ts'
import { checkOutput, parseInput, scopeOf, unwrap, type RouteContext } from '../context.ts'

export async function registerEmbeddingRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const owned = embeddingOf(services.embedder)
  const embedding = owned ?? createEmbedding({ store: services.store, home: services.home, extractor: services.extractor, clock: services.clock, gate: createEgressGate({ store: services.store, clock: services.clock }) })
  if (owned === null) app.addHook('onClose', async () => embedding.close())

  /** 계산 작업을 넣습니다. 이미 기다리거나 도는 작업이 있으면 넣지 않습니다 */
  async function startSync(scope: Scope): Promise<boolean> {
    const moving = await services.store.db
      .selectFrom('job')
      .select('id')
      .where('workspace_id', '=', scope.workspaceId)
      .where('kind', '=', EMBED_SYNC_KIND)
      .where('status', 'in', ['queued', 'leased'])
      .limit(1)
      .executeTakeFirst()
    if (moving !== undefined) return false
    unwrap(await services.jobs.queue.enqueue(scope, [embedSyncJob(`manual-${services.clock.now()}`, 0)]))
    unwrap(await startWorkers(services, scope))
    return true
  }

  /** 쓸 수 있게 됐고 할 일(남은 글, 다시 만들 글)이 있으면 바로 시작합니다(단추를 한 번 덜 누르게) */
  async function startIfReady(scope: Scope): Promise<v1.EmbeddingStateResponse> {
    const state = await embedding.state(scope)
    if (!state.ready || state.progress === null || state.progress.running || (await embedding.work(scope)) !== 'now') return state
    await startSync(scope)
    return { ...state, progress: { ...state.progress, running: true } }
  }

  /** 사용자가 이어 하라고 한 것. 다시 만들라는 표시만 있고 남은 글은 0 일 수 있어, 셈을 보지 않고 넣습니다(할 일이 없으면 작업이 바로 끝납니다) */
  async function startNow(scope: Scope): Promise<v1.EmbeddingStateResponse> {
    const state = await embedding.state(scope)
    if (!state.ready || state.paused || state.progress?.running === true) return state
    await startSync(scope)
    return state.progress === null ? state : { ...state, progress: { ...state.progress, running: true } }
  }

  app.get('/api/v1/embedding', async (request): Promise<v1.EmbeddingStateResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.EmbeddingStateResponse, await embedding.state(scope))
  })

  app.post('/api/v1/embedding/config', async (request): Promise<v1.EmbeddingStateResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.EmbeddingConfigBody, request.body ?? {}, '요청 본문')
    await embedding.configure(scope, body)
    return checkOutput(v1.EmbeddingStateResponse, await startIfReady(scope))
  })

  app.get('/api/v1/embedding/approval', async (request): Promise<v1.EmbeddingApprovalResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.EmbeddingApprovalResponse, await embedding.approval(scope))
  })

  app.post('/api/v1/embedding/approve', async (request): Promise<v1.EmbeddingStateResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.EmbeddingApproveBody, request.body ?? {}, '요청 본문')
    await embedding.approve(scope, body.queries)
    return checkOutput(v1.EmbeddingStateResponse, await startIfReady(scope))
  })

  app.post('/api/v1/embedding/sync', async (request): Promise<v1.EmbeddingSyncResponse> => {
    const scope = await scopeOf(ctx, request)
    const [{ paused }, pendingDocs] = await Promise.all([embedding.state(scope), embedding.pendingDocs(scope)])
    // 다시 만들라는 표시만 남았으면 남은 글은 0 입니다.
    const started = !paused && (pendingDocs > 0 || (await embedding.work(scope)) === 'now') ? await startSync(scope) : false
    return checkOutput(v1.EmbeddingSyncResponse, { started, pendingDocs })
  })

  app.post('/api/v1/embedding/pause', async (request): Promise<v1.EmbeddingStateResponse> => {
    const scope = await scopeOf(ctx, request)
    parseInput(v1.EmbeddingActionBody, request.body ?? {}, '요청 본문')
    await embedding.pause(scope)
    return checkOutput(v1.EmbeddingStateResponse, await embedding.state(scope))
  })

  for (const action of ['resume', 'retry', 'refresh'] as const) {
    app.post(`/api/v1/embedding/${action}`, async (request): Promise<v1.EmbeddingStateResponse> => {
      const scope = await scopeOf(ctx, request)
      parseInput(v1.EmbeddingActionBody, request.body ?? {}, '요청 본문')
      await embedding[action](scope)
      return checkOutput(v1.EmbeddingStateResponse, await startNow(scope))
    })
  }

  app.get('/api/v1/embedding/failures', async (request): Promise<v1.EmbeddingFailuresResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.EmbeddingFailuresQuery, request.query ?? {}, '조회 조건')
    return checkOutput(v1.EmbeddingFailuresResponse, await embedding.failures(scope, query))
  })

  app.post('/api/v1/embedding/clear', async (request): Promise<v1.EmbeddingClearResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.EmbeddingClearResponse, await embedding.clear(scope))
  })

  app.get('/api/v1/search/semantic', async (request): Promise<v1.SemanticSearchResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.SemanticSearchQuery, request.query, '검색 조건')
    const found = await findBlended({ store: services.store, index: services.search, embedding }, scope, { ...query, from: 'screen' })
    return checkOutput(v1.SemanticSearchResponse, {
      q: query.q,
      mode: query.mode,
      model: found.model,
      used: found.used,
      fallback: found.fallback,
      coverage: found.coverage,
      total: found.total,
      limit: query.limit,
      offset: query.offset,
      rows: found.rows,
      pendingDocs: found.coverage === null ? 0 : Math.max(0, found.coverage.total - found.coverage.ready - found.coverage.failed),
    })
  })

  app.get('/api/v1/items/:id/similar', async (request): Promise<v1.SimilarItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = request.params as { id: string }
    return checkOutput(v1.SimilarItemsResponse, await embedding.similar(scope, id))
  })

  app.get('/api/v1/embedding/near-duplicates', async (request): Promise<v1.NearDuplicatesResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.NearDuplicatesQuery, request.query ?? {}, '조회 조건')
    return checkOutput(v1.NearDuplicatesResponse, await embedding.nearDuplicates(scope, query.threshold))
  })
}
