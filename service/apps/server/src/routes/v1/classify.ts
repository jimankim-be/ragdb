/**
 * /api/v1 — 분류: 카테고리, 프로젝트, 질문함, 흩어진 것 찾기. 입력의 원본은 @ragdb/contract 의 v1/classify.ts 입니다.
 * 계산과 장부 쓰기는 ../../classify/service.ts 가 합니다. 고치는 것은 장부의 줄뿐이고 원본은 건드리지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createScatter } from '../../classify/scatter-service.ts'
import { createClassification } from '../../classify/service.ts'
import { createDrift } from '../../drift/drift.ts'
import { createDriftResumer } from '../../drift/resume.ts'
import { createDocKindResumer } from '../../projects/docs/resume.ts'
import { parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerClassifyRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const classify = createClassification({ store: services.store, extractor: services.extractor, clock: services.clock, ids: services.ids })
  // 프로젝트에 든 저장소가 달라지면 견줄 문서도 달라집니다.
  const resumeDrift = createDriftResumer(app, services, createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock }))
  // 새로 이은 문서를 읽고 나눕니다.
  const resumeDocs = createDocKindResumer(app, services)
  // 흩어진 것 찾기에는 장부의 읽기 연결만 줍니다(쓰기 · 분류기 · 본문 읽기를 쥐지 않습니다).
  const scatter = createScatter({ store: { db: services.store.db } })

  // ── 카테고리 ──
  app.get('/api/v1/categories', async (request): Promise<v1.ClassifyOverview> => classify.overview(await scopeOf(ctx, request)))

  app.post('/api/v1/categories', async (request): Promise<v1.ClassifyCategory> => {
    const scope = await scopeOf(ctx, request)
    return classify.createCategory(scope, parseInput(v1.CreateCategoryBody, request.body ?? {}, '요청 본문'))
  })

  app.patch('/api/v1/categories/:id', async (request): Promise<v1.ClassifyCategory> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.CategoryIdParam, request.params, '카테고리 ID')
    return classify.updateCategory(scope, id, parseInput(v1.UpdateCategoryBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/categories/:id/merge', async (request): Promise<v1.ClassifyCategory> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.CategoryIdParam, request.params, '카테고리 ID')
    return classify.mergeCategory(scope, id, parseInput(v1.MergeCategoryBody, request.body ?? {}, '요청 본문').into)
  })

  app.delete('/api/v1/categories/:id', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.removeCategory(scope, parseInput(v1.CategoryIdParam, request.params, '카테고리 ID').id)
  })

  app.get('/api/v1/categories/:id/items', async (request): Promise<v1.ClassifyItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.CategoryItemsParam, request.params, '카테고리 ID')
    return classify.categoryItems(scope, id, parseInput(v1.CategoryItemsQuery, request.query ?? {}, '조회 조건'))
  })

  app.get('/api/v1/items/:id/classification', async (request): Promise<v1.ItemClassification> => {
    const scope = await scopeOf(ctx, request)
    return classify.itemClassification(scope, parseInput(v1.ClassifyItemParam, request.params, '자료 ID').id)
  })

  // ── 붙이기·떼기·확인·다시 분류 ──
  app.post('/api/v1/classify/assign', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.assign(scope, parseInput(v1.AssignBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/classify/confirm', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.confirm(scope, parseInput(v1.ConfirmBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/classify/run', async (request): Promise<v1.ClassifyRunResponse> => classify.run(await scopeOf(ctx, request)))

  // ── 질문함 ──
  app.get('/api/v1/classify/questions', async (request): Promise<v1.ClassifyQuestionsResponse> => classify.questions(await scopeOf(ctx, request)))

  app.post('/api/v1/classify/questions/:id/answer', async (request): Promise<v1.AnswerQuestionResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.QuestionIdParam, request.params, '질문 ID')
    return classify.answer(scope, id, parseInput(v1.AnswerQuestionBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/classify/questions/:id/undo', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.undoAnswer(scope, parseInput(v1.QuestionIdParam, request.params, '질문 ID').id)
  })

  // ── 정리 대상이 아닐 수 있는 것 ──
  app.get('/api/v1/classify/aside', async (request): Promise<v1.AsideResponse> => classify.aside(await scopeOf(ctx, request)))

  app.post('/api/v1/classify/aside', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.asideDecide(scope, parseInput(v1.AsideDecideBody, request.body ?? {}, '요청 본문'))
  })

  // ── 규칙 ──
  app.get('/api/v1/classify/rules', async (request): Promise<v1.ClassifyRulesResponse> => classify.listRules(await scopeOf(ctx, request)))

  app.post('/api/v1/classify/rules', async (request): Promise<v1.WordRuleResponse> => {
    const scope = await scopeOf(ctx, request)
    return classify.wordRule(scope, parseInput(v1.WordRuleBody, request.body ?? {}, '요청 본문'))
  })

  app.delete('/api/v1/classify/rules/:id', async (request): Promise<v1.ClassifyChange> => {
    const scope = await scopeOf(ctx, request)
    return classify.deleteRule(scope, parseInput(v1.ClassifyRuleIdParam, request.params, '규칙 ID').id)
  })

  // ── 프로젝트 ──
  app.get('/api/v1/projects', async (request): Promise<v1.ProjectsResponse> => classify.projects(await scopeOf(ctx, request)))

  app.post('/api/v1/projects', async (request): Promise<v1.ProjectRow> => {
    const scope = await scopeOf(ctx, request)
    return classify.createProject(scope, parseInput(v1.CreateProjectBody, request.body ?? {}, '요청 본문'))
  })

  app.patch('/api/v1/projects/:id', async (request): Promise<v1.ProjectRow> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID')
    return classify.renameProject(scope, id, parseInput(v1.UpdateProjectBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/projects/:id/items', async (request): Promise<v1.ProjectItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID')
    const done = await classify.projectItems(scope, id, parseInput(v1.ProjectItemsBody, request.body ?? {}, '요청 본문'))
    if (done.changed > 0) {
      resumeDrift(scope)
      resumeDocs(scope)
    }
    return done
  })

  app.get('/api/v1/projects/:id', async (request): Promise<v1.ProjectDetail> => {
    const scope = await scopeOf(ctx, request)
    return classify.projectDetail(scope, parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id)
  })

  app.get('/api/v1/projects/:id/items', async (request): Promise<v1.ProjectItemsListResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID')
    return classify.projectItemsList(scope, id, parseInput(v1.ProjectListItemsQuery, request.query ?? {}, '조회 조건'))
  })

  // 빈 프로젝트만 지웁니다(기본 프로젝트 · 자료가 이어진 프로젝트는 409). 본문은 받지 않습니다.
  app.delete('/api/v1/projects/:id', async (request): Promise<v1.ProjectDeleteResponse> => {
    const scope = await scopeOf(ctx, request)
    return classify.deleteProject(scope, parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id)
  })

  // ── 흩어진 것 찾기(읽기만) ──
  // GET 입니다: 장부 · 색인 · 보관소의 어느 것도 바꾸지 않고, 결과를 서버에 남기지 않습니다.
  app.get('/api/v1/scattered', async (request): Promise<v1.ScatteredResponse> => {
    const scope = await scopeOf(ctx, request)
    return scatter.scattered(scope, parseInput(v1.ScatteredQuery, request.query ?? {}, '조회 조건'))
  })

  app.get('/api/v1/scattered/items', async (request): Promise<v1.ScatteredItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    return scatter.scatteredItems(scope, parseInput(v1.ScatteredItemsQuery, request.query ?? {}, '조회 조건'))
  })
}
