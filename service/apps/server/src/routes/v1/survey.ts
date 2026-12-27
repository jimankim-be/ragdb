/**
 * /api/v1 — 넣을 곳 찾기 · 살펴보기 · 가려 받기. 형식의 원본은 @ragdb/contract 의 v1(survey.ts), 일은 ../../survey/service.ts.
 *
 *   GET  /api/v1/places                              이 PC에서 찾은 곳(이름과 맨 위 층의 개수만)
 *   POST /api/v1/fs/dirs                             화면 안의 폴더 탐색기(폴더 이름만). path 를 비우면 뿌리 목록
 *   POST /api/v1/surveys                             살펴보기 시작(바로 답함)
 *   GET  /api/v1/surveys                             둔 것 목록
 *   GET  /api/v1/surveys/:id                         진행과 결과
 *   POST /api/v1/surveys/:id/cancel                  멈추기
 *   GET  /api/v1/surveys/:id/bundles/:key/entries    무더기 안의 줄
 *   PUT  /api/v1/surveys/:id/selection               선택
 *   GET  /api/v1/surveys/:id/estimate                용량 어림
 *   POST /api/v1/surveys/:id/receive                 받기
 *   GET  /api/v1/surveys/repos                       찾았고 아직 받지 않은 저장소(시작하기의 걸음 2)
 *   POST /api/v1/projects/:id/receive                고른 저장소를 그 프로젝트로 받기 시작(일은 ../../survey/project-receive.ts)
 *   GET  /api/v1/projects/:id/receives?runId=        그 실행이 시작한 받기의 지금
 *
 * 모두 다른 요청과 같은 안전 장치(Host·Origin 검사, 잠금) 뒤에 있습니다. 폴더 이름을 내주는 조회도 POST·JSON 본문으로 받습니다
 * (경로를 주소·기록에 남기지 않고, 다른 출처의 단순 요청으로는 부를 수 없게).
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createDocKindResumer } from '../../projects/docs/resume.ts'
import { createProjectReceive } from '../../survey/project-receive.ts'
import { createSurveyService, type SurveyDeps } from '../../survey/service.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'
import { badPathReason, isNetworkPath, receiveGuardOf } from './index.ts'

export async function registerSurveyRoutes(app: FastifyInstance, ctx: RouteContext, overrides: Partial<Pick<SurveyDeps, 'env' | 'freeBytes' | 'homeDir'>> = {}): Promise<void> {
  const service = createSurveyService({
    services: ctx.services,
    guard: receiveGuardOf(ctx),
    isNetworkPath: (path) => isNetworkPath(path),
    badPathReason: (path) => badPathReason(path),
    ...overrides,
  })
  const intoProject = createProjectReceive({ services: ctx.services, survey: service, onRelinked: createDocKindResumer(app, ctx.services) })
  // 서버를 닫을 때 도는 살펴보기를 멈춥니다(닫힌 장부에 쓰지 않게).
  app.addHook('onClose', async () => {
    await service.stop()
  })

  app.get('/api/v1/places', async (request): Promise<v1.PlacesResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.PlacesResponse, await service.places(scope))
  })

  app.post('/api/v1/fs/dirs', async (request): Promise<v1.DirsResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DirsBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DirsResponse, await service.dirs(scope, body.path))
  })

  app.post('/api/v1/surveys', async (request): Promise<v1.SurveyState> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.StartSurveyBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.SurveyState, await service.start(scope, body.path))
  })

  app.get('/api/v1/surveys', async (request): Promise<v1.SurveyListResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.SurveyListQuery, request.query ?? {}, '조건')
    return checkOutput(v1.SurveyListResponse, await service.list(scope, query.batchId))
  })

  // ':id' 보다 먼저 잡히는 고정 주소입니다(시험: project-receive.test.ts).
  app.get('/api/v1/surveys/repos', async (request): Promise<v1.SurveyReposResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.SurveyReposResponse, await intoProject.repos(scope))
  })

  app.post('/api/v1/projects/:id/receive', async (request): Promise<v1.ProjectReceiveResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID')
    const body = parseInput(v1.ProjectReceiveBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.ProjectReceiveResponse, await intoProject.receive(scope, id, body))
  })

  app.get('/api/v1/projects/:id/receives', async (request): Promise<v1.ProjectReceivesResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID')
    const query = parseInput(v1.ProjectReceivesQuery, request.query ?? {}, '조건')
    return checkOutput(v1.ProjectReceivesResponse, await intoProject.receives(scope, id, query.runId))
  })

  app.get('/api/v1/surveys/:id', async (request): Promise<v1.SurveyState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SurveyIdParam, request.params, '살펴보기 ID')
    return checkOutput(v1.SurveyState, await service.state(scope, id))
  })

  app.post('/api/v1/surveys/:id/cancel', async (request): Promise<v1.SurveyState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SurveyIdParam, request.params, '살펴보기 ID')
    parseInput(v1.CancelSurveyBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.SurveyState, await service.cancel(scope, id))
  })

  app.get('/api/v1/surveys/:id/bundles/:key/entries', async (request): Promise<v1.EntriesResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id, key } = parseInput(v1.SurveyBundleParam, request.params, '주소')
    const query = parseInput(v1.SurveyEntriesQuery, request.query ?? {}, '조건')
    return checkOutput(v1.EntriesResponse, await service.entries(scope, id, key, query))
  })

  app.put('/api/v1/surveys/:id/selection', async (request): Promise<v1.SurveyState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SurveyIdParam, request.params, '살펴보기 ID')
    const body = parseInput(v1.SelectionBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.SurveyState, await service.select(scope, id, body))
  })

  app.get('/api/v1/surveys/:id/estimate', async (request): Promise<v1.EstimateResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SurveyIdParam, request.params, '살펴보기 ID')
    const query = parseInput(v1.EstimateQuery, request.query ?? {}, '조건')
    return checkOutput(v1.EstimateResponse, await service.estimate(scope, id, query.storage))
  })

  app.post('/api/v1/surveys/:id/receive', async (request): Promise<v1.ReceiveSurveyResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SurveyIdParam, request.params, '살펴보기 ID')
    const body = parseInput(v1.ReceiveSurveyBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.ReceiveSurveyResponse, await service.receive(scope, id, body))
  })
}
