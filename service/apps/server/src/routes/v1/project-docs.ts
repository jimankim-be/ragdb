/**
 * /api/v1/projects/:id/docs · /space — 프로젝트의 형식과 문서 갈래. 주소마다의 뜻과 형식의 원본은 @ragdb/contract 의 v1/project-docs.ts 입니다.
 *
 * 범위는 X-Project 가 아니라 주소의 프로젝트입니다. 기본 프로젝트면 모두 409, 없는 프로젝트면 404 입니다.
 * GET 은 장부를 바꾸지 않습니다. 화면을 여는 것으로는 나누기가 돌지 않습니다. 계산과 쓰기는 ../../projects/docs/ 가 합니다.
 * 서버가 포트를 열면 이미 받아 둔 문서를 뒤에서 읽고 나눕니다.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { v1, type DocKindChangeId, type ProductProjectId } from '@ragdb/contract'
import { unwrap, withProject, type Scope } from '@ragdb/core'
import { createDrift } from '../../drift/drift.ts'
import { createEmbeddingMore } from '../../embedding/more.ts'
import { embeddingOf } from '../../embedding/port.ts'
import { startWorkers } from '../../main.ts'
import { createDocKindResumer } from '../../projects/docs/resume.ts'
import { createProjectDocs } from '../../projects/docs/service.ts'
import { resumeDocKinds } from '../../projects/docs/step.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerProjectDocsRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const { store, clock, ids } = services
  const more = createEmbeddingMore({ store, clock, embedding: embeddingOf(services.embedder) })
  const docs = createProjectDocs({ store, clock, ids, drift: createDrift({ store, extractor: services.extractor, search: services.search, clock }), near: more.nearKinds })

  // 포트를 연 뒤에만 합니다. 서버가 뜨는 것을 기다리게 하지 않습니다.
  const resume = createDocKindResumer(app, services)
  app.addHook('onListen', (done) => {
    done()
    void (async () => resume(unwrap(await services.auth.resolve())))().catch((error: unknown) => console.error(`문서 갈래 나누기를 잇지 못했습니다: ${error instanceof Error ? error.message : String(error)}`))
  })

  /** 작업 공간은 요청에서, 프로젝트는 주소에서. 없거나 다른 작업 공간의 프로젝트면 404 */
  async function projectScope(request: FastifyRequest): Promise<Scope> {
    const { workspaceId } = await scopeOf(ctx, request)
    const projectId = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id as ProductProjectId
    return unwrap(await services.auth.resolve({ workspaceId, projectId }))
  }

  app.get('/api/v1/projects/:id/docs', async (request): Promise<v1.DocsResponse> => checkOutput(v1.DocsResponse, await docs.overview(await projectScope(request))))

  app.get('/api/v1/projects/:id/docs/list', async (request): Promise<v1.DocsListResponse> => {
    const query = parseInput(v1.DocsListQuery, request.query ?? {}, '조회 조건')
    return checkOutput(v1.DocsListResponse, await docs.list(await projectScope(request), query))
  })

  app.get('/api/v1/projects/:id/docs/auto', async (request): Promise<v1.DocsAutoResponse> => {
    const query = parseInput(v1.DocsAutoQuery, request.query ?? {}, '조회 조건')
    return checkOutput(v1.DocsAutoResponse, await docs.autoList(await projectScope(request), query))
  })

  app.post('/api/v1/projects/:id/docs/kind', async (request): Promise<v1.DocsChangeResponse> => {
    const scope = await projectScope(request)
    return checkOutput(v1.DocsChangeResponse, await docs.setKind(scope, parseInput(v1.DocsKindBody, request.body ?? {}, '요청 본문')))
  })

  app.post('/api/v1/projects/:id/docs/refuse', async (request): Promise<v1.DocsChangeResponse> => {
    const scope = await projectScope(request)
    return checkOutput(v1.DocsChangeResponse, await docs.refuse(scope, parseInput(v1.DocsRefuseBody, request.body ?? {}, '요청 본문')))
  })

  app.post('/api/v1/projects/:id/docs/undo', async (request): Promise<v1.DocsUndoResponse> => {
    const scope = await projectScope(request)
    const done = await docs.undo(scope, parseInput(v1.DocsUndoBody, request.body ?? {}, '요청 본문').changeId as DocKindChangeId)
    // 사람이 손댄 적 없는 문서로 돌아가면 다시 알아서 나눌 것일 수 있습니다.
    if (done.changed > 0) resume(scope)
    return checkOutput(v1.DocsUndoResponse, done)
  })

  app.post('/api/v1/projects/:id/docs/auto', async (request): Promise<v1.DocsChangeResponse> => {
    const scope = await projectScope(request)
    return checkOutput(v1.DocsChangeResponse, await docs.changeAuto(scope, parseInput(v1.DocsAutoBody, request.body ?? {}, '요청 본문')))
  })

  app.post('/api/v1/projects/:id/docs/sync', async (request): Promise<v1.DocsSyncResponse> => {
    const scope = await projectScope(request)
    const reading = await docs.reading(scope)
    const workspace = withProject(scope, null)
    const started = reading > 0 && (await resumeDocKinds({ db: store.db, queue: services.jobs.queue, clock }, workspace))
    // 사람이 누른 일이므로 일꾼이 뜨지 않으면 그 까닭을 답합니다.
    if (reading > 0) unwrap(await startWorkers(services, workspace))
    return checkOutput(v1.DocsSyncResponse, { started, reading })
  })

  app.patch('/api/v1/projects/:id/space', async (request): Promise<v1.DocsSpace> => {
    const scope = await projectScope(request)
    const done = await docs.updateSpace(scope, parseInput(v1.UpdateSpaceBody, request.body ?? {}, '요청 본문'))
    if (done.sorts) resume(scope)
    return checkOutput(v1.DocsSpace, done.space)
  })
}
