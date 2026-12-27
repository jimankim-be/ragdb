/**
 * 요청 붙이기.
 *
 *   routes/compat/   /api/*     화면의 훅이 부르는 조회 요청 그대로(응답 겉모양은 @ragdb/contract 의 views)
 *   routes/v1/       /api/v1/*  서버가 먼저 정하는 요청(@ragdb/contract 의 v1 zod 스키마가 원본)
 *
 * 요청마다 Scope 는 services.auth.resolve({ workspaceId: X-Workspace, projectId: X-Project }) 로 정합니다(context.ts).
 * 조회 계산은 @ragdb/queries 의 createQueries 가, 수집·대기열·검색·읽기는 Services 의 포트가 합니다.
 * 오류는 RagdbError 로 던지고 app.ts 의 오류 처리기가 404·400·409 와 { message } 로 옮깁니다.
 */
import type { FastifyInstance } from 'fastify'
import { createQueries } from '@ragdb/queries'
import type { BuildAppOptions } from '../app.ts'
import type { Services } from '../main.ts'
import { registerCompatRoutes } from './compat/index.ts'
import type { RouteContext } from './context.ts'
import { registerV1Routes } from './v1/index.ts'
import { registerQuarantineRoutes } from './v1/quarantine.ts'
import { registerLibraryRoutes } from './v1/library.ts'
import { registerDatasetRoutes } from './v1/datasets.ts'
import { registerRetractRoutes } from './v1/retract.ts'
import { registerRepoRoutes } from './v1/repos.ts'
import { registerDriftRoutes } from './v1/drift.ts'
import { registerMailRoutes } from './v1/mail.ts'
import { registerClassifyRoutes } from './v1/classify.ts'
import { registerProjectRoutes } from './v1/projects.ts'
import { registerProjectDocsRoutes } from './v1/project-docs.ts'
import { registerProjectFolderRoutes } from './v1/project-folder.ts'
import { registerAccessRoutes } from './v1/access.ts'
import { registerEmbeddingRoutes } from './v1/embedding.ts'
import { registerEmbeddingMoreRoutes } from './v1/embedding-more.ts'
import { registerLlmRoutes } from './v1/llm.ts'
import { registerSurveyRoutes } from './v1/survey.ts'
import { registerDiskRoutes } from './v1/disk.ts'

export async function registerRoutes(app: FastifyInstance, services: Services, options: BuildAppOptions): Promise<void> {
  const ctx: RouteContext = { services, queries: createQueries({ store: services.store, clock: services.clock }) }
  await registerCompatRoutes(app, ctx)
  await registerV1Routes(app, ctx)
  await registerQuarantineRoutes(app, ctx)
  await registerLibraryRoutes(app, ctx)
  await registerDatasetRoutes(app, ctx)
  await registerRetractRoutes(app, ctx)
  await registerRepoRoutes(app, ctx)
  await registerDriftRoutes(app, ctx)
  await registerMailRoutes(app, ctx)
  await registerClassifyRoutes(app, ctx)
  await registerProjectRoutes(app, ctx)
  await registerProjectDocsRoutes(app, ctx)
  await registerProjectFolderRoutes(app, ctx)
  await registerAccessRoutes(app, ctx)
  await registerEmbeddingRoutes(app, ctx)
  await registerEmbeddingMoreRoutes(app, ctx)
  await registerLlmRoutes(app, ctx)
  await registerSurveyRoutes(app, ctx)
  await registerDiskRoutes(app, ctx, options.disk)
}
