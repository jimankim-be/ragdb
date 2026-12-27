# 이음: HTTP 요청의 약속

> 읽을 때: `guide/api/overview.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | HTTP 요청의 약속 | `guide/api/routes.md` | `guide/api/routes.md` | 확실 | 경로가 있음 |
| 11 | 두 갈래 | `/api/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 20곳(guide/api/routes.md) |
| 11 | 두 갈래 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 11 | 두 갈래 | `web/src/model/` | `web/src/model/` | 확실 | 폴더가 있음 |
| 12 | 두 갈래 | `/api/v1/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 12 | 두 갈래 | `service/packages/contract/src/v1/` | `service/packages/contract/src/v1/` | 확실 | 폴더가 있음 |
| 14 | 두 갈래 | `/api/v1` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 14 | 두 갈래 | `/api/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 20곳(guide/api/routes.md) |
| 14 | 두 갈래 | `service/apps/server/src/routes/compat/index.ts` | `service/apps/server/src/routes/compat/index.ts` | 확실 | 경로가 있음 |
| 16 | 두 갈래 | `GET /api/items` | `service/apps/server/src/routes/compat/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 16 | 두 갈래 | `GET /api/v1/search` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 25 | 성공과 실패 | `parseInput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 25 | 성공과 실패 | `service/apps/server/src/security.ts` | `service/apps/server/src/security.ts` | 확실 | 경로가 있음 |
| 26 | 성공과 실패 | `service/apps/server/src/lock.ts` | `service/apps/server/src/lock.ts` | 확실 | 경로가 있음 |
| 27 | 성공과 실패 | `service/apps/server/src/security.ts` | `service/apps/server/src/security.ts` | 확실 | 경로가 있음 |
| 28 | 성공과 실패 | `notFound` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 29 | 성공과 실패 | `RagdbError` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 29 | 성공과 실패 | `unwrap` | `service/apps/server/src/routes/context.ts`, `service/packages/core/src/result.ts` | 아마 | 정의가 여러 곳 |
| 30 | 성공과 실패 | `service/apps/server/src/app.ts` | `service/apps/server/src/app.ts` | 확실 | 경로가 있음 |
| 30 | 성공과 실패 | `checkOutput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 32 | 성공과 실패 | `RagdbError` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 32 | 성공과 실패 | `httpStatusOf` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 32 | 성공과 실패 | `service/apps/server/src/app.ts` | `service/apps/server/src/app.ts` | 확실 | 경로가 있음 |
| 38 | 요청이 지나는 차례 | `registerSecurity` | `service/apps/server/src/security.ts` | 확실 | 정의가 한 곳 |
| 40 | 요청이 지나는 차례 | `registerLock` | `service/apps/server/src/lock.ts` | 확실 | 정의가 한 곳 |
| 41 | 요청이 지나는 차례 | `scopeOf` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 41 | 요청이 지나는 차례 | `parseInput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 41 | 요청이 지나는 차례 | `checkOutput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 48 | 잠금 | `/api/v1/unlock?key=…` | `service/apps/server/src/lock.ts` | 확실 | 이 주소를 등록한 파일 |
| 48 | 잠금 | `POST /api/v1/unlock` | `service/apps/server/src/lock.ts` | 확실 | 이 주소를 등록한 파일 |
| 50 | 잠금 | `/api/v1/unlock` | `service/apps/server/src/lock.ts` | 확실 | 이 주소를 등록한 파일 |
| 50 | 잠금 | `GET /api/v1/lock` | `service/apps/server/src/lock.ts` | 확실 | 이 주소를 등록한 파일 |
| 52 | 잠금 | `buildApp` | `service/apps/server/src/app.ts` | 확실 | 정의가 한 곳 |
| 56 | 범위 | `Scope` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 63 | 범위 | `GET /api/v1/projects/:id/overview` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 이 주소를 등록한 파일 |
| 63 | 범위 | `service/apps/server/src/routes/v1/projects.ts` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 경로가 있음 |
| 64 | 범위 | `withProject(scope, null)` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 65 | 범위 | `guide/design/web.md` | `guide/design/web.md` | 확실 | 경로가 있음 |
| 69 | 받는 값과 내는 값 | `parseInput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 70 | 받는 값과 내는 값 | `checkOutput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 71 | 받는 값과 내는 값 | `service/apps/server/src/routes/v1/classify.ts` | `service/apps/server/src/routes/v1/classify.ts` | 확실 | 경로가 있음 |
| 71 | 받는 값과 내는 값 | `service/apps/server/src/routes/v1/library.ts` | `service/apps/server/src/routes/v1/library.ts` | 확실 | 경로가 있음 |
| 71 | 받는 값과 내는 값 | `service/apps/server/src/routes/v1/datasets.ts` | `service/apps/server/src/routes/v1/datasets.ts` | 확실 | 경로가 있음 |
| 71 | 받는 값과 내는 값 | `checkOutput` | `service/apps/server/src/routes/context.ts` | 확실 | 정의가 한 곳 |
| 71 | 받는 값과 내는 값 | `service/apps/server/src/routes/v1/repos.ts` | `service/apps/server/src/routes/v1/repos.ts` | 확실 | 경로가 있음 |
| 71 | 받는 값과 내는 값 | `unwrap` | `service/apps/server/src/routes/context.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 71 | 받는 값과 내는 값 | `service/apps/server/src/routes/context.ts` | `service/apps/server/src/routes/context.ts` | 확실 | 경로가 있음 |
| 72 | 받는 값과 내는 값 | `isNetworkPath` | `service/apps/server/src/routes/v1/index.ts`, `web/src/real/lib/path.ts` | 아마 | 정의가 여러 곳 |
| 73 | 받는 값과 내는 값 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 74 | 받는 값과 내는 값 | `GET /api/v1/status` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 80 | 형식의 원본과 사본 | `/api/v1/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 80 | 형식의 원본과 사본 | `service/packages/contract/src/v1/` | `service/packages/contract/src/v1/` | 확실 | 폴더가 있음 |
| 80 | 형식의 원본과 사본 | `web/src/real/api/` | `web/src/real/api/` | 확실 | 폴더가 있음 |
| 81 | 형식의 원본과 사본 | `/api/*` | `service/apps/server/src/` | 아마 | 등록한 파일이 20곳(guide/api/routes.md) |
| 81 | 형식의 원본과 사본 | `web/src/model/` | `web/src/model/` | 확실 | 폴더가 있음 |
| 81 | 형식의 원본과 사본 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 81 | 형식의 원본과 사본 | `web/src/demo/state.ts` | `web/src/demo/state.ts` | 확실 | 경로가 있음 |
| 81 | 형식의 원본과 사본 | `service/packages/contract/web-snapshot/` | `service/packages/contract/web-snapshot/` | 확실 | 폴더가 있음 |
| 81 | 형식의 원본과 사본 | `service/packages/contract/src/views/` | `service/packages/contract/src/views/` | 확실 | 폴더가 있음 |
| 83 | 형식의 원본과 사본 | `web/src/real/test/` | `web/src/real/test/` | 확실 | 폴더가 있음 |
| 85 | 형식의 원본과 사본 | `service/packages/contract/README.md` | `service/packages/contract/README.md` | 확실 | 경로가 있음 |
| 95 | 요청 하나를 따라가기 | `web/src/real/pages/Search.tsx` | `web/src/real/pages/Search.tsx` | 확실 | 경로가 있음 |
| 95 | 요청 하나를 따라가기 | `Search` | `web/src/real/pages/Search.tsx` | 확실 | 정의가 한 곳 |
| 96 | 요청 하나를 따라가기 | `web/src/real/api/hooks.ts` | `web/src/real/api/hooks.ts` | 확실 | 경로가 있음 |
| 96 | 요청 하나를 따라가기 | `useSearch` | `web/src/real/api/hooks.ts` | 확실 | 정의가 한 곳 |
| 97 | 요청 하나를 따라가기 | `web/src/real/api/v1.ts` | `web/src/real/api/v1.ts` | 확실 | 경로가 있음 |
| 97 | 요청 하나를 따라가기 | `searchText` | `web/src/real/api/v1.ts` | 확실 | 정의가 한 곳 |
| 98 | 요청 하나를 따라가기 | `service/apps/server/src/routes/v1/index.ts` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 경로가 있음 |
| 98 | 요청 하나를 따라가기 | `GET /api/v1/search` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 99 | 요청 하나를 따라가기 | `service/packages/search/src/index.ts` | `service/packages/search/src/index.ts` | 확실 | 경로가 있음 |
| 99 | 요청 하나를 따라가기 | `createSearchIndex` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 100 | 요청 하나를 따라가기 | `service/packages/search/src/search-db.ts` | `service/packages/search/src/search-db.ts` | 확실 | 경로가 있음 |
| 100 | 요청 하나를 따라가기 | `search_fts` | `service/packages/search/src/search-db.ts` | 확실 | 표의 형식이 있는 파일 |
| 100 | 요청 하나를 따라가기 | `search_unit` | `service/packages/search/src/search-db.ts` | 확실 | 표의 형식이 있는 파일 |
| 101 | 요청 하나를 따라가기 | `service/packages/store/src/visible-items.ts` | `service/packages/store/src/visible-items.ts` | 확실 | 경로가 있음 |
| 101 | 요청 하나를 따라가기 | `item` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 101 | 요청 하나를 따라가기 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 109 | 요청 하나를 따라가기 | `web/src/real/pages/Drift.tsx` | `web/src/real/pages/Drift.tsx` | 확실 | 경로가 있음 |
| 109 | 요청 하나를 따라가기 | `Drift` | `web/src/real/pages/Drift.tsx` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 110 | 요청 하나를 따라가기 | `web/src/real/api/drift.ts` | `web/src/real/api/drift.ts` | 확실 | 경로가 있음 |
| 110 | 요청 하나를 따라가기 | `useDriftIgnore` | `web/src/real/api/drift.ts` | 확실 | 정의가 한 곳 |
| 111 | 요청 하나를 따라가기 | `service/apps/server/src/routes/v1/drift.ts` | `service/apps/server/src/routes/v1/drift.ts` | 확실 | 경로가 있음 |
| 111 | 요청 하나를 따라가기 | `POST /api/v1/drift/ignore` | `service/apps/server/src/routes/v1/drift.ts` | 확실 | 이 주소를 등록한 파일 |
| 112 | 요청 하나를 따라가기 | `service/packages/contract/src/v1/drift.ts` | `service/packages/contract/src/v1/drift.ts` | 확실 | 경로가 있음 |
| 112 | 요청 하나를 따라가기 | `DriftIgnoreBody` | `service/packages/contract/src/v1/drift.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 112 | 요청 하나를 따라가기 | `DriftIgnoreResponse` | `service/packages/contract/src/v1/drift.ts` | 확실 | 정의가 한 곳 |
| 113 | 요청 하나를 따라가기 | `service/apps/server/src/drift/drift.ts` | `service/apps/server/src/drift/drift.ts` | 확실 | 경로가 있음 |
| 113 | 요청 하나를 따라가기 | `createDrift` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 114 | 요청 하나를 따라가기 | `service/packages/store/src/schema-drift.ts` | `service/packages/store/src/schema-drift.ts` | 확실 | 경로가 있음 |
| 114 | 요청 하나를 따라가기 | `drift_ignore` | `service/packages/store/src/schema-drift.ts` | 확실 | 표의 형식이 있는 파일 |
| 116 | 요청 하나를 따라가기 | `registerDriftRoutes` | `service/apps/server/src/routes/v1/drift.ts` | 확실 | 정의가 한 곳 |
| 116 | 요청 하나를 따라가기 | `service/apps/server/src/main.ts` | `service/apps/server/src/main.ts` | 확실 | 경로가 있음 |
| 116 | 요청 하나를 따라가기 | `assembleServices` | `service/apps/server/src/main.ts` | 확실 | 정의가 한 곳 |
| 118 | 요청 하나를 따라가기 | `service/apps/server/src/pipeline.ts` | `service/apps/server/src/pipeline.ts` | 확실 | 경로가 있음 |
| 118 | 요청 하나를 따라가기 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
