/**
 * /api/v1/projects/:id — 프로젝트 공간의 조회. 응답의 원본은 @ragdb/contract 의 v1/projects.ts 입니다.
 *
 *   GET /api/v1/projects/:id/overview   한눈에
 *   GET /api/v1/projects/:id/repos      저장소
 *   GET /api/v1/projects/:id/contents   더하고 뺄 것(저장소 · 폴더마다 이어진 수와 새 파일 수)
 *   GET /api/v1/projects/:id/missing    한눈에의 '빠진 것' 한 줄이 센 것의 목록(?kind=apis|envs|repos)
 *   GET /api/v1/projects/:id/repos/:repoId/names  저장소 한 장의 API 주소 · 환경 변수와, 문서에 적혔는지
 *   GET /api/v1/projects/todo           홈: 할 일이 있는 프로젝트(많은 다섯)
 *   GET /api/v1/projects/:id/connect    내 Claude 에 붙이기(설정 글 · 범위의 수 · 안내문)
 *
 * 범위는 X-Project 가 아니라 주소의 프로젝트로 정합니다. 모두 읽기만 하고, git 을 부르거나 원본 폴더를 읽지 않습니다.
 * 만들기 · 이름 · 잇기 · 지우기와 요약(/projects/:id)은 classify.ts 에 있습니다.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { projectContents } from '../../classify/contents.ts'
import { createDrift } from '../../drift/drift.ts'
import { claudeOnPath, mcpSetup } from '../../mcp/setup.ts'
import { projectGuide } from '../../projects/guide.ts'
import { createNamesMemo } from '../../projects/missing.ts'
import { projectGivenCounts, projectMissing, projectOverview, projectRepoNames, projectRepos, projectTodo } from '../../projects/space.ts'
import { checkOutput, notFound, parseInput, scopeOf, unwrap, type RouteContext } from '../context.ts'

export async function registerProjectRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const { store, extractor } = services
  const drift = createDrift({ store, extractor, search: services.search, clock: services.clock })
  const deps = { store, extractor, drift, memo: createNamesMemo(extractor) }

  /** 작업 공간은 요청에서, 프로젝트는 주소에서. 없거나 다른 작업 공간의 프로젝트면 404 */
  async function projectScope(request: FastifyRequest): Promise<{ id: ProductProjectId; scope: Scope }> {
    const { workspaceId } = await scopeOf(ctx, request)
    const id = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id as ProductProjectId
    return { id, scope: unwrap(await services.auth.resolve({ workspaceId, projectId: id })) }
  }

  app.get('/api/v1/projects/:id/overview', async (request): Promise<v1.ProjectOverviewResponse> => {
    const { id, scope } = await projectScope(request)
    return checkOutput(v1.ProjectOverviewResponse, await projectOverview(deps, scope, id))
  })

  app.get('/api/v1/projects/:id/repos', async (request): Promise<v1.ProjectReposResponse> => {
    const { id, scope } = await projectScope(request)
    return checkOutput(v1.ProjectReposResponse, await projectRepos(deps, scope, id))
  })

  app.get('/api/v1/projects/:id/missing', async (request): Promise<v1.ProjectMissingResponse> => {
    const query = parseInput(v1.ProjectMissingQuery, request.query ?? {}, '조회 조건')
    const { id, scope } = await projectScope(request)
    return checkOutput(v1.ProjectMissingResponse, await projectMissing(deps, scope, id, query.kind))
  })

  app.get('/api/v1/projects/:id/repos/:repoId/names', async (request): Promise<v1.ProjectRepoNamesResponse> => {
    const { workspaceId } = await scopeOf(ctx, request)
    const params = parseInput(v1.ProjectRepoParam, request.params, '프로젝트와 저장소의 ID')
    const scope = unwrap(await services.auth.resolve({ workspaceId, projectId: params.id as ProductProjectId }))
    const found = await projectRepoNames(deps, scope, params.id, params.repoId)
    if (found === null) throw notFound(`이 프로젝트에서 저장소를 찾지 못했습니다: ${params.repoId}`)
    return checkOutput(v1.ProjectRepoNamesResponse, found)
  })

  // 고정 주소라서 '/projects/:id' 보다 먼저 잡힙니다(시험이 봅니다).
  app.get('/api/v1/projects/todo', async (request): Promise<v1.ProjectTodoResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.ProjectTodoResponse, await projectTodo(deps, scope, (projectId) => withProject(scope, projectId)))
  })

  app.get('/api/v1/projects/:id/contents', async (request): Promise<v1.ProjectContentsResponse> => {
    const { id, scope } = await projectScope(request)
    return checkOutput(v1.ProjectContentsResponse, await projectContents(store.db, scope, id))
  })

  app.get('/api/v1/projects/:id/connect', async (request): Promise<v1.ProjectConnectResponse> => {
    const { id, scope } = await projectScope(request)
    const project = await store.db.selectFrom('project').select('name').where('workspace_id', '=', scope.workspaceId).where('id', '=', id).executeTakeFirst()
    if (project === undefined) throw notFound(`프로젝트를 찾지 못했습니다: ${id}`)
    return checkOutput(v1.ProjectConnectResponse, {
      projectId: id,
      mcp: { ...mcpSetup(services.home, { project: { id, name: project.name } }), claudeOnPath: await claudeOnPath() },
      scope: await projectGivenCounts(store.db, scope),
      guide: await projectGuide({ db: store.db, drift }, scope, project.name),
    })
  })
}
