/**
 * /api/v1/projects/:id/folder — 프로젝트를 폴더로 받기. 주소마다의 뜻과 형식의 원본은 @ragdb/contract 의 v1/project-folder.ts 입니다.
 *
 *   GET  …/folder         받을 것과 권하는 자리
 *   POST …/folder/check   그 폴더에 받으면 어떻게 되나
 *   POST …/folder         받기
 *
 * 범위는 X-Project 가 아니라 주소의 프로젝트입니다. 앞의 둘은 폴더도 장부도 바꾸지 않습니다. 받기는 다른 써 내기와 겹치지 않게 하나씩만 합니다.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { unwrap, type Scope } from '@ragdb/core'
import { createDrift } from '../../drift/drift.ts'
import { exclusive } from '../../export/exclusive.ts'
import { createProjectFolder } from '../../projects/folder/service.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerProjectFolderRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { store, extractor, search, home, clock, auth } = ctx.services
  const folder = createProjectFolder({ store, extractor, home, clock, drift: createDrift({ store, extractor, search, clock }) })

  /** 작업 공간은 요청에서, 프로젝트는 주소에서. 없거나 다른 작업 공간의 프로젝트면 404 */
  async function projectScope(request: FastifyRequest): Promise<Scope> {
    const { workspaceId } = await scopeOf(ctx, request)
    const projectId = parseInput(v1.ProjectIdParam, request.params, '프로젝트 ID').id as ProductProjectId
    return unwrap(await auth.resolve({ workspaceId, projectId }))
  }
  const bodyOf = (request: FastifyRequest): v1.ProjectFolderBody => parseInput(v1.ProjectFolderBody, request.body ?? {}, '요청 본문')

  app.get('/api/v1/projects/:id/folder', async (request): Promise<v1.ProjectFolderPlan> => checkOutput(v1.ProjectFolderPlan, await folder.plan(await projectScope(request))))

  app.post('/api/v1/projects/:id/folder/check', async (request): Promise<v1.ProjectFolderCheck> => {
    const scope = await projectScope(request)
    return checkOutput(v1.ProjectFolderCheck, await folder.check(scope, bodyOf(request)))
  })

  app.post('/api/v1/projects/:id/folder', async (request): Promise<v1.ProjectFolderResult> => {
    const scope = await projectScope(request)
    const body = bodyOf(request)
    return checkOutput(v1.ProjectFolderResult, await exclusive(() => folder.write(scope, body)))
  })
}
