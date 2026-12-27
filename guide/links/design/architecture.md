# 이음: 전체 구조

> 읽을 때: `guide/design/architecture.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | 전체 구조 | `service/README.md` | `service/README.md` | 확실 | 경로가 있음 |
| 17 | 꾸러미와 의존 방향 | `service/packages/contract` | `service/packages/contract/` | 확실 | 폴더가 있음 |
| 17 | 꾸러미와 의존 방향 | `/api/v1/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 17 | 꾸러미와 의존 방향 | `service/packages/contract/src/v1` | `service/packages/contract/src/v1/` | 확실 | 폴더가 있음 |
| 18 | 꾸러미와 의존 방향 | `service/packages/core` | `service/packages/core/` | 확실 | 폴더가 있음 |
| 18 | 꾸러미와 의존 방향 | `Scope` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 18 | 꾸러미와 의존 방향 | `PortResult` | `service/packages/core/src/result.ts` | 확실 | 정의가 한 곳 |
| 18 | 꾸러미와 의존 방향 | `RagdbError` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 19 | 꾸러미와 의존 방향 | `service/packages/store` | `service/packages/store/` | 확실 | 폴더가 있음 |
| 20 | 꾸러미와 의존 방향 | `service/packages/blobstore` | `service/packages/blobstore/` | 확실 | 폴더가 있음 |
| 21 | 꾸러미와 의존 방향 | `service/packages/ingest` | `service/packages/ingest/` | 확실 | 폴더가 있음 |
| 22 | 꾸러미와 의존 방향 | `service/packages/jobs` | `service/packages/jobs/` | 확실 | 폴더가 있음 |
| 23 | 꾸러미와 의존 방향 | `service/packages/extract` | `service/packages/extract/` | 확실 | 폴더가 있음 |
| 24 | 꾸러미와 의존 방향 | `service/packages/search` | `service/packages/search/` | 확실 | 폴더가 있음 |
| 25 | 꾸러미와 의존 방향 | `service/packages/queries` | `service/packages/queries/` | 확실 | 폴더가 있음 |
| 26 | 꾸러미와 의존 방향 | `service/packages/testkit` | `service/packages/testkit/` | 확실 | 폴더가 있음 |
| 28 | 꾸러미와 의존 방향 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 30 | 꾸러미와 의존 방향 | `service/packages/core/src/ports` | `service/packages/core/src/ports/` | 확실 | 폴더가 있음 |
| 30 | 꾸러미와 의존 방향 | `apps/server` | `service/apps/server/` | 확실 | 폴더가 있음 |
| 31 | 꾸러미와 의존 방향 | `service/packages/store/src/sqlite.ts` | `service/packages/store/src/sqlite.ts` | 확실 | 경로가 있음 |
| 33 | 꾸러미와 의존 방향 | `service/packages/contract/web-snapshot` | `service/packages/contract/web-snapshot/` | 확실 | 폴더가 있음 |
| 41 | 조립하는 곳 | `service/apps/server/src/main.ts` | `service/apps/server/src/main.ts` | 확실 | 경로가 있음 |
| 41 | 조립하는 곳 | `assembleServices` | `service/apps/server/src/main.ts` | 확실 | 정의가 한 곳 |
| 41 | 조립하는 곳 | `Services` | `service/apps/server/src/main.ts` | 확실 | 정의가 한 곳 |
| 42 | 조립하는 곳 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
| 42 | 조립하는 곳 | `assembleWorker` | `service/apps/server/src/worker-assembly.ts` | 확실 | 정의가 한 곳 |
| 44 | 조립하는 곳 | `assembleWorker` | `service/apps/server/src/worker-assembly.ts` | 확실 | 정의가 한 곳 |
| 46 | 조립하는 곳 | `createPipelineHandlers` | `service/apps/server/src/pipeline.ts` | 확실 | 정의가 한 곳 |
| 48 | 조립하는 곳 | `serve` | `service/apps/server/src/serve.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 52 | 요청이 지나는 길 | `service/apps/server/src/app.ts` | `service/apps/server/src/app.ts` | 확실 | 경로가 있음 |
| 52 | 요청이 지나는 길 | `buildApp` | `service/apps/server/src/app.ts` | 확실 | 정의가 한 곳 |
| 54 | 요청이 지나는 길 | `service/apps/server/src/security.ts` | `service/apps/server/src/security.ts` | 확실 | 경로가 있음 |
| 54 | 요청이 지나는 길 | `registerSecurity` | `service/apps/server/src/security.ts` | 확실 | 정의가 한 곳 |
| 55 | 요청이 지나는 길 | `service/apps/server/src/lock.ts` | `service/apps/server/src/lock.ts` | 확실 | 경로가 있음 |
| 55 | 요청이 지나는 길 | `registerLock` | `service/apps/server/src/lock.ts` | 확실 | 정의가 한 곳 |
| 56 | 요청이 지나는 길 | `service/apps/server/src/routes/index.ts` | `service/apps/server/src/routes/index.ts` | 확실 | 경로가 있음 |
| 56 | 요청이 지나는 길 | `registerRoutes` | `service/apps/server/src/routes/index.ts` | 확실 | 정의가 한 곳 |
| 56 | 요청이 지나는 길 | `/api/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 20곳(guide/api/routes.md) |
| 56 | 요청이 지나는 길 | `/api/v1/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 57 | 요청이 지나는 길 | `service/apps/server/src/static.ts` | `service/apps/server/src/static.ts` | 확실 | 경로가 있음 |
| 61 | 요청이 지나는 길 | `service/apps/server/src/routes/context.ts` | `service/apps/server/src/routes/context.ts` | 확실 | 경로가 있음 |
| 61 | 요청이 지나는 길 | `scopeOf` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 61 | 요청이 지나는 길 | `parseInput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 61 | 요청이 지나는 길 | `unwrap` | `service/apps/server/src/routes/context.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 61 | 요청이 지나는 길 | `checkOutput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 61 | 요청이 지나는 길 | `guide/api/overview.md` | `guide/api/overview.md` | 확실 | 경로가 있음 |
| 68 | 프로세스와 스레드 | `defaultWorkerCount` | `service/apps/server/src/main.ts` | 확실 | 정의가 한 곳 |
| 69 | 프로세스와 스레드 | `service/apps/server/src/embedding/finder-entry.ts` | `service/apps/server/src/embedding/finder-entry.ts` | 확실 | 경로가 있음 |
| 73 | 프로세스와 스레드 | `service/packages/store/src/write-tx.ts` | `service/packages/store/src/write-tx.ts` | 확실 | 경로가 있음 |
| 73 | 프로세스와 스레드 | `withWriteTx` | `service/packages/store/src/write-tx.ts` | 확실 | 정의가 한 곳 |
| 80 | 저장되는 자리 | `service/packages/core/src/data-home.ts` | `service/packages/core/src/data-home.ts` | 확실 | 경로가 있음 |
| 91 | 저장되는 자리 | `guide/design/tables.md` | `guide/design/tables.md` | 확실 | 경로가 있음 |
| 95 | 범위와 볼 수 있는 자료 | `Scope` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 95 | 범위와 볼 수 있는 자료 | `projectId` | `service/packages/contract/src/v1/classify.ts` | 확실 | 정의가 한 곳 |
| 97 | 범위와 볼 수 있는 자료 | `service/packages/store/src/visible-items.ts` | `service/packages/store/src/visible-items.ts` | 확실 | 경로가 있음 |
| 99 | 범위와 볼 수 있는 자료 | `visibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 100 | 범위와 볼 수 있는 자료 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 102 | 범위와 볼 수 있는 자료 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 108 | 이런 걸 고치려면 여기 | `service/packages/ingest/src/receive.ts` | `service/packages/ingest/src/receive.ts` | 확실 | 경로가 있음 |
| 108 | 이런 걸 고치려면 여기 | `guide/flow/ingest.md` | `guide/flow/ingest.md` | 확실 | 경로가 있음 |
| 109 | 이런 걸 고치려면 여기 | `service/packages/extract` | `service/packages/extract/` | 확실 | 폴더가 있음 |
| 109 | 이런 걸 고치려면 여기 | `README.md` | `README.md` | 확실 | 경로가 있음 |
| 109 | 이런 걸 고치려면 여기 | `guide/flow/ingest.md` | `guide/flow/ingest.md` | 확실 | 경로가 있음 |
| 110 | 이런 걸 고치려면 여기 | `service/apps/server/src/pipeline.ts` | `service/apps/server/src/pipeline.ts` | 확실 | 경로가 있음 |
| 110 | 이런 걸 고치려면 여기 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
| 110 | 이런 걸 고치려면 여기 | `guide/flow/ingest.md` | `guide/flow/ingest.md` | 확실 | 경로가 있음 |
| 111 | 이런 걸 고치려면 여기 | `service/packages/core/src/secret-rules.ts` | `service/packages/core/src/secret-rules.ts` | 확실 | 경로가 있음 |
| 111 | 이런 걸 고치려면 여기 | `service/apps/server/src/quarantine.ts` | `service/apps/server/src/quarantine.ts` | 확실 | 경로가 있음 |
| 111 | 이런 걸 고치려면 여기 | `guide/domain/rules.md` | `guide/domain/rules.md` | 확실 | 경로가 있음 |
| 112 | 이런 걸 고치려면 여기 | `service/apps/server/src/classify` | `service/apps/server/src/classify/` | 확실 | 폴더가 있음 |
| 112 | 이런 걸 고치려면 여기 | `guide/domain/rules.md` | `guide/domain/rules.md` | 확실 | 경로가 있음 |
| 113 | 이런 걸 고치려면 여기 | `service/packages/search/src` | `service/packages/search/src/` | 확실 | 폴더가 있음 |
| 113 | 이런 걸 고치려면 여기 | `guide/flow/search.md` | `guide/flow/search.md` | 확실 | 경로가 있음 |
| 114 | 이런 걸 고치려면 여기 | `service/apps/server/src/embedding` | `service/apps/server/src/embedding/` | 확실 | 폴더가 있음 |
| 114 | 이런 걸 고치려면 여기 | `guide/flow/search.md` | `guide/flow/search.md` | 확실 | 경로가 있음 |
| 115 | 이런 걸 고치려면 여기 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 115 | 이런 걸 고치려면 여기 | `guide/flow/llm-and-egress.md` | `guide/flow/llm-and-egress.md` | 확실 | 경로가 있음 |
| 116 | 이런 걸 고치려면 여기 | `service/apps/server/src/drift` | `service/apps/server/src/drift/` | 확실 | 폴더가 있음 |
| 116 | 이런 걸 고치려면 여기 | `guide/flow/project-space.md` | `guide/flow/project-space.md` | 확실 | 경로가 있음 |
| 117 | 이런 걸 고치려면 여기 | `service/apps/server/src/projects/docs/clues.ts` | `service/apps/server/src/projects/docs/clues.ts` | 확실 | 경로가 있음 |
| 117 | 이런 걸 고치려면 여기 | `guide/flow/project-space.md` | `guide/flow/project-space.md` | 확실 | 경로가 있음 |
| 118 | 이런 걸 고치려면 여기 | `service/apps/server/src/mcp/tools.ts` | `service/apps/server/src/mcp/tools.ts` | 확실 | 경로가 있음 |
| 118 | 이런 걸 고치려면 여기 | `guide/api/mcp.md` | `guide/api/mcp.md` | 확실 | 경로가 있음 |
| 119 | 이런 걸 고치려면 여기 | `service/apps/cli/src/cli.ts` | `service/apps/cli/src/cli.ts` | 확실 | 경로가 있음 |
| 119 | 이런 걸 고치려면 여기 | `guide/api/cli.md` | `guide/api/cli.md` | 확실 | 경로가 있음 |
| 120 | 이런 걸 고치려면 여기 | `service/packages/store/src/migrations` | `service/packages/store/src/migrations/` | 확실 | 폴더가 있음 |
| 120 | 이런 걸 고치려면 여기 | `guide/design/tables.md` | `guide/design/tables.md` | 확실 | 경로가 있음 |
| 121 | 이런 걸 고치려면 여기 | `service/packages/ingest/src/disk` | `service/packages/ingest/src/disk/` | 확실 | 폴더가 있음 |
| 121 | 이런 걸 고치려면 여기 | `guide/flow/disk-cleanup.md` | `guide/flow/disk-cleanup.md` | 확실 | 경로가 있음 |
| 122 | 이런 걸 고치려면 여기 | `service/packages/queries/src/library/features.ts` | `service/packages/queries/src/library/features.ts` | 확실 | 경로가 있음 |
| 122 | 이런 걸 고치려면 여기 | `guide/flow/llm-and-egress.md` | `guide/flow/llm-and-egress.md` | 확실 | 경로가 있음 |
| 123 | 이런 걸 고치려면 여기 | `web/src/real` | `web/src/real/` | 확실 | 폴더가 있음 |
| 123 | 이런 걸 고치려면 여기 | `guide/design/web.md` | `guide/design/web.md` | 확실 | 경로가 있음 |
