/**
 * /api/* — 화면의 훅(web/src/api/*.ts)이 부르는 조회 요청 그대로. 모두 GET 이고 장부를 고치지 않습니다.
 *
 * 응답 겉모양은 @ragdb/contract 의 views 입니다. 처리기마다 돌려주는 값의 형식을 적어 두어
 * 형식이 어긋나면 컴파일에서 걸립니다.
 *
 *   계산해서 내는 것      summary, home, sources(+:id), batches(+:id), items(+:id), duplicates, activity,
 *                         rules, members, settings, llm
 *   형식에 맞는 빈 응답   questions, suggestions, assumptions, datasets, outbox, categories, directory
 *                         (이 조회가 다루지 않는 기능 — 화면이 깨지지 않게 빈 모양을 냅니다)
 *   404                   대화 대본(dialogues), 카테고리 하나, 데이터세트 하나와 준비도
 */
import type { FastifyInstance } from 'fastify'
import { views } from '@ragdb/contract'
import { ACTIVITY_TABS } from '@ragdb/queries'
import { notFound, oneOf, positiveIntOf, scopeOf, textOf, type RouteContext } from '../context.ts'

const RAW_KINDS = ['mail', 'document', 'code'] as const
const CLASSIFICATIONS = ['confirmed', 'assumed', 'asked', 'unclassified'] as const
const STATES = ['classified', 'unclassified', 'failed', 'excluded', 'waiting'] as const
const SORTS = ['date-desc', 'date-asc', 'received-desc', 'title'] as const
const QUARANTINES = ['any', 'sensitive', 'secret', 'read-failed', 'scan-no-text', 'macro', 'too-large', 'instruction-like'] as const

/** 주소의 조건(?a=1&b=2)을 읽습니다. 모르는 값은 버립니다(가짜 서버와 같은 규칙 — 400 을 내지 않습니다) */
export function parseItemListQuery(query: unknown): views.ItemListQuery {
  const out: views.ItemListQuery = {}
  const set = <K extends keyof views.ItemListQuery>(key: K, value: views.ItemListQuery[K] | undefined): void => {
    if (value !== undefined) out[key] = value
  }
  set('page', positiveIntOf(query, 'page'))
  set('pageSize', positiveIntOf(query, 'pageSize'))
  set('q', textOf(query, 'q'))
  set('kind', oneOf(query, 'kind', RAW_KINDS))
  set('sourceId', textOf(query, 'sourceId'))
  set('categoryId', textOf(query, 'categoryId'))
  set('candidateId', textOf(query, 'candidateId'))
  set('classification', oneOf(query, 'classification', CLASSIFICATIONS))
  set('state', oneOf(query, 'state', STATES))
  set('quarantine', oneOf(query, 'quarantine', QUARANTINES))
  set('datasetId', textOf(query, 'datasetId'))
  set('projectId', textOf(query, 'projectId'))
  set('repoId', textOf(query, 'repoId'))
  set('batchId', textOf(query, 'batchId'))
  set('duplicateGroup', textOf(query, 'duplicateGroup'))
  set('versionChain', textOf(query, 'versionChain'))
  if (textOf(query, 'featured') === 'true') out.featured = true
  set('sort', oneOf(query, 'sort', SORTS))
  return out
}

export function parseActivityQuery(query: unknown): views.ActivityQuery {
  const out: views.ActivityQuery = {}
  const tab = oneOf(query, 'tab', ACTIVITY_TABS)
  if (tab !== undefined) out.tab = tab
  const limit = positiveIntOf(query, 'limit')
  if (limit !== undefined) out.limit = limit
  return out
}

export async function registerCompatRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { queries, services } = ctx

  // ───────────────────────────── 요약 · 홈 ─────────────────────────────

  app.get('/api/summary', async (request): Promise<views.Summary> => queries.summary(await scopeOf(ctx, request)))

  app.get('/api/home', async (request): Promise<views.HomeOverview> => queries.home(await scopeOf(ctx, request)))

  // ───────────────────────────── 수집 경로 · 투입 묶음 ─────────────────────────────

  app.get('/api/sources', async (request): Promise<views.SourceList> => queries.sources(await scopeOf(ctx, request)))

  app.get<{ Params: { sourceId: string } }>('/api/sources/:sourceId', async (request): Promise<views.SourceDetail> => {
    const detail = await queries.source(await scopeOf(ctx, request), request.params.sourceId)
    if (detail === null) throw notFound(`수집 경로를 찾지 못했습니다: ${request.params.sourceId}`)
    return detail
  })

  app.get('/api/batches', async (request): Promise<views.BatchList> => queries.batches(await scopeOf(ctx, request)))

  app.get<{ Params: { batchId: string } }>('/api/batches/:batchId', async (request): Promise<views.BatchDetail> => {
    const batch = await queries.batch(await scopeOf(ctx, request), request.params.batchId)
    if (batch === null) throw notFound(`투입 묶음을 찾지 못했습니다: ${request.params.batchId}`)
    return batch
  })

  // ───────────────────────────── 자료 ─────────────────────────────

  app.get('/api/items', async (request): Promise<views.ItemListResponse> => {
    return queries.items(await scopeOf(ctx, request), parseItemListQuery(request.query))
  })

  app.get<{ Params: { itemId: string } }>('/api/items/:itemId', async (request): Promise<views.ItemDetail> => {
    const scope = await scopeOf(ctx, request)
    const detail = await queries.item(scope, request.params.itemId, {
      // 읽어 낸 글은 읽기 포트로 가져옵니다. 글이 없거나 읽기 부품이 막혀 있으면 정리본 없이 냅니다.
      readText: async (sha256) => {
        const result = await services.extractor.readText(scope, sha256)
        return result.status === 'ok' ? result.value.text : null
      },
    })
    if (detail === null) throw notFound(`자료를 찾지 못했습니다: ${request.params.itemId}`)
    return detail
  })

  app.get('/api/duplicates', async (request): Promise<views.DuplicatesResponse> => queries.duplicates(await scopeOf(ctx, request)))

  // ───────────────────────────── 활동 기록 · 규칙 · 구성원 · 설정 · LLM ─────────────────────────────

  app.get('/api/activity', async (request): Promise<views.ActivityList> => {
    return queries.activity(await scopeOf(ctx, request), parseActivityQuery(request.query))
  })

  app.get('/api/rules', async (request): Promise<views.Rulebook> => queries.rules(await scopeOf(ctx, request)))

  app.get('/api/members', async (request): Promise<views.MemberList> => queries.members(await scopeOf(ctx, request)))

  app.get('/api/settings', async (request): Promise<views.Settings> => queries.settings(await scopeOf(ctx, request)))

  app.get('/api/llm', async (request): Promise<views.LlmStatus> => queries.llm(await scopeOf(ctx, request)))

  // ───────────────────────────── 형식에 맞는 빈 응답 ─────────────────────────────
  // 없는 작업 공간·프로젝트를 가리키면 다른 요청과 똑같이 404 가 나게 Scope 는 정합니다.

  app.get('/api/categories', async (request): Promise<views.CategoryTree> => queries.categories(await scopeOf(ctx, request)))

  app.get('/api/questions', async (request): Promise<views.QuestionInbox> => {
    await scopeOf(ctx, request)
    return views.EMPTY_QUESTION_INBOX
  })

  app.get('/api/suggestions', async (request): Promise<views.SuggestionList> => {
    await scopeOf(ctx, request)
    return views.EMPTY_SUGGESTION_LIST
  })

  app.get('/api/assumptions', async (request): Promise<views.AssumptionList> => {
    await scopeOf(ctx, request)
    return views.EMPTY_ASSUMPTION_LIST
  })

  app.get('/api/datasets', async (request): Promise<views.DatasetList> => {
    await scopeOf(ctx, request)
    return views.EMPTY_DATASET_LIST
  })

  app.get('/api/outbox', async (request): Promise<views.Outbox> => {
    await scopeOf(ctx, request)
    return views.EMPTY_OUTBOX
  })

  app.get('/api/directory', async (request): Promise<views.Directory> => {
    await scopeOf(ctx, request)
    return views.EMPTY_DIRECTORY
  })

  // ───────────────────────────── 아직 없는 것: 404 ─────────────────────────────

  app.get('/api/dialogues', async () => {
    throw notFound('대화 대본은 예시 화면에만 있습니다.')
  })

  app.get<{ Params: { dialogueId: string } }>('/api/dialogues/:dialogueId', async (request) => {
    throw notFound(`대화 대본을 찾지 못했습니다: ${request.params.dialogueId}`)
  })

  app.get<{ Params: { categoryId: string } }>('/api/categories/:categoryId', async (request) => {
    throw notFound(`카테고리를 찾지 못했습니다: ${request.params.categoryId}`)
  })

  app.get<{ Params: { datasetId: string } }>('/api/datasets/:datasetId', async (request) => {
    throw notFound(`데이터세트를 찾지 못했습니다: ${request.params.datasetId}`)
  })

  app.get<{ Params: { datasetId: string } }>('/api/datasets/:datasetId/readiness', async (request) => {
    throw notFound(`데이터세트를 찾지 못했습니다: ${request.params.datasetId}`)
  })
}
