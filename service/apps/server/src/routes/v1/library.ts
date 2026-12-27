/**
 * /api/v1/library/*, /api/v1/features — 자료 카드와 면 거르기, 중복과 버전 묶음, 계보, 기능 등급 등록부.
 *
 *   GET /api/v1/library/items                  자료 목록(면마다 건수, 정렬, 이름·경로 거르기)
 *   GET /api/v1/library/duplicates             같은 내용의 자료 묶음 + 버전 묶음 추정
 *   GET /api/v1/library/items/:id/lineage      자료 하나의 계보
 *   GET /api/v1/features                       기능 등급 등록부
 *
 * 모두 조회입니다. 받은 조건은 @ragdb/contract 의 v1 스키마로 검사합니다(모르는 칸은 400).
 * 자료는 queries 의 itemBase(= 이 Scope 가 볼 수 있는 자료)에서만 읽습니다. 본문은 싣지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createLibraryQueries, getFeatures } from '@ragdb/queries'
import { hasLlmKey } from '../../llm/service.ts'
import { notFound, parseInput, scopeOf, type RouteContext } from '../context.ts'

/** LLM 연결이 있는지 — 데이터 폴더에 사용자가 넣은 API 키가 있는가(../../llm/keys.ts) */
function llmConnectedOf(ctx: RouteContext): boolean {
  return hasLlmKey(ctx.services.home)
}

export async function registerLibraryRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const library = createLibraryQueries({ store: services.store, clock: services.clock })

  app.get('/api/v1/library/items', async (request): Promise<v1.LibraryItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.LibraryItemsQuery, request.query, '거르기 조건')
    return library.items(scope, query)
  })

  app.get('/api/v1/library/duplicates', async (request): Promise<v1.LibraryDuplicatesResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.LibraryDuplicatesQuery, request.query, '조건')
    return library.duplicates(scope, query.limit)
  })

  app.get('/api/v1/library/items/:id/lineage', async (request): Promise<v1.ItemLineage> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ItemIdParam, request.params, '자료 ID')
    const lineage = await library.lineage(scope, id)
    if (lineage === null) throw notFound(`자료를 찾지 못했습니다: ${id}`)
    return lineage
  })

  app.get('/api/v1/features', async (request): Promise<v1.FeaturesResponse> => {
    const scope = await scopeOf(ctx, request)
    const embedder = services.embedder.info()
    return getFeatures(services.store.db, scope, {
      parts: services.parts,
      extractors: services.extractor.list(),
      embedding: embedder === null ? null : { model: embedder.model },
      llmConnected: llmConnectedOf(ctx),
    })
  })
}
