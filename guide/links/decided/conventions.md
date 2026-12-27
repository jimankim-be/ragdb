# 이음: 코드 컨벤션

> 읽을 때: `guide/decided/conventions.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 11 | 한눈에 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 12 | 한눈에 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 13 | 한눈에 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 17 | 한눈에 | `service/packages/store/src/schema.test.ts` | `service/packages/store/src/schema.test.ts` | 확실 | 경로가 있음 |
| 18 | 한눈에 | `web/src/real` | `web/src/real/` | 확실 | 폴더가 있음 |
| 18 | 한눈에 | `web/src/real/mix-guard.test.ts` | `web/src/real/mix-guard.test.ts` | 확실 | 경로가 있음 |
| 20 | 한눈에 | `visibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 20 | 한눈에 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 22 | 한눈에 | `/api/v1` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 22 | 한눈에 | `guide/api/overview.md` | `guide/api/overview.md` | 확실 | 경로가 있음 |
| 25 | 한눈에 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 30 | 언어와 모양 | `ERROR_KINDS` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 30 | 언어와 모양 | `ErrorKind` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 40 | 이름 | `visible-items.ts` | `service/packages/store/src/visible-items.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 41 | 이름 | `DatasetDetail.tsx` | `web/src/real/pages/DatasetDetail.tsx` | 확실 | 이름이 같은 파일이 한 곳 |
| 42 | 이름 | `createDrift` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 43 | 이름 | `registerDriftRoutes` | `service/apps/server/src/routes/v1/drift.ts` | 확실 | 정의가 한 곳 |
| 44 | 이름 | `DriftIgnoreBody` | `service/packages/contract/src/v1/drift.ts`, `web/src/real/api/drift.ts` | 아마 | 정의가 여러 곳 |
| 45 | 이름 | `SearchQuery` | `service/packages/contract/src/v1/index.ts` | 확실 | 정의가 한 곳 |
| 48 | 이름 | `driftKeys` | `web/src/real/api/drift.ts` | 확실 | 정의가 한 곳 |
| 51 | 이름 | `service/packages/contract/src/ids.ts` | `service/packages/contract/src/ids.ts` | 확실 | 경로가 있음 |
| 51 | 이름 | `ID_PREFIX` | `service/packages/contract/src/ids.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 51 | 이름 | `service/apps/server/src/classify/engine.ts` | `service/apps/server/src/classify/engine.ts` | 확실 | 경로가 있음 |
| 51 | 이름 | `service/apps/server/src/egress.ts` | `service/apps/server/src/egress.ts` | 확실 | 경로가 있음 |
| 51 | 이름 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 51 | 이름 | `service/packages/ingest/src/disk/drives.ts` | `service/packages/ingest/src/disk/drives.ts` | 확실 | 경로가 있음 |
| 51 | 이름 | `derivation` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 58 | 주석과 글 | `guide/decided/ui.md` | `guide/decided/ui.md` | 확실 | 경로가 있음 |
| 58 | 주석과 글 | `guide/terms/terms.md` | `guide/terms/terms.md` | 확실 | 경로가 있음 |
| 63 | 조회 | `Scope` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 64 | 조회 | `visibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 64 | 조회 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 64 | 조회 | `service/packages/store/src/visible-items.ts` | `service/packages/store/src/visible-items.ts` | 확실 | 경로가 있음 |
| 66 | 조회 | `num()` | `service/packages/store/src/num.ts` | 확실 | 정의가 한 곳 |
| 66 | 조회 | `numOrNull()` | `service/packages/store/src/num.ts` | 확실 | 정의가 한 곳 |
| 67 | 조회 | `filterBodyVisibleItemIds` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 77 | 오류 | `ok` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 77 | 오류 | `blocked` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 77 | 오류 | `failed` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 78 | 오류 | `service/apps/server/src/routes/context.ts` | `service/apps/server/src/routes/context.ts` | 확실 | 경로가 있음 |
| 78 | 오류 | `unwrap` | `service/apps/server/src/routes/context.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 79 | 오류 | `RagdbError(갈래, 문장)` | `service/packages/core/src/errors.ts` | 확실 | 정의가 한 곳 |
| 79 | 오류 | `guide/api/overview.md` | `guide/api/overview.md` | 확실 | 경로가 있음 |
| 84 | 시각과 ID | `newId()` | `service/packages/contract/src/ids.ts` | 확실 | 정의가 한 곳 |
| 85 | 시각과 ID | `toIsoDateTimeKst` | `service/packages/core/src/clock.ts` | 확실 | 정의가 한 곳 |
| 85 | 시각과 ID | `/api/v1` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 85 | 시각과 ID | `formatWhen` | `web/src/real/lib/text.ts` | 확실 | 정의가 한 곳 |
| 85 | 시각과 ID | `formatDateTime` | `web/src/lib/format.ts` | 확실 | 정의가 한 곳 |
| 89 | 부품 잇기 | `service/apps/server/src/main.ts` | `service/apps/server/src/main.ts` | 확실 | 경로가 있음 |
| 89 | 부품 잇기 | `assembleServices` | `service/apps/server/src/main.ts` | 확실 | 정의가 한 곳 |
| 89 | 부품 잇기 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
| 91 | 부품 잇기 | `service/packages/queries/src/library/features.ts` | `service/packages/queries/src/library/features.ts` | 확실 | 경로가 있음 |
| 91 | 부품 잇기 | `REGISTRY` | `service/packages/queries/src/library/features.ts` | 확실 | 정의가 한 곳 |
| 95 | 화면의 코드 | `web/src/real` | `web/src/real/` | 확실 | 폴더가 있음 |
| 96 | 화면의 코드 | `ErrorNote` | `web/src/real/parts.tsx` | 확실 | 정의가 한 곳 |
| 96 | 화면의 코드 | `realErrorText` | `web/src/real/api/errors.ts` | 확실 | 정의가 한 곳 |
| 96 | 화면의 코드 | `web/src/api/client.ts` | `web/src/api/client.ts` | 확실 | 경로가 있음 |
| 96 | 화면의 코드 | `errorText` | `web/src/api/client.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 98 | 화면의 코드 | `text.ts` | `service/packages/extract/src/processors/text.ts`, `web/src/real/disk/text.ts`, `web/src/real/guide/text.ts`, `web/src/real/lib/text.ts`, `web/src/real/pages/survey/text.ts` 외 2곳 | 아마 | 이름이 같은 파일이 여러 곳 |
| 104 | 시험 | `buildApp` | `service/apps/server/src/app.ts` | 확실 | 정의가 한 곳 |
| 111 | 시험 | `service/fixtures/` | `service/fixtures/` | 확실 | 폴더가 있음 |
| 111 | 시험 | `service/packages/testkit/src/fixtures/spec.ts` | `service/packages/testkit/src/fixtures/spec.ts` | 확실 | 경로가 있음 |
| 116 | 이주 | `service/packages/store/src/migrate.ts` | `service/packages/store/src/migrate.ts` | 확실 | 경로가 있음 |
| 116 | 이주 | `MIGRATIONS` | `service/packages/store/src/migrate.ts` | 확실 | 정의가 한 곳 |
| 117 | 이주 | `service/packages/store/src/schema.ts` | `service/packages/store/src/schema.ts` | 확실 | 경로가 있음 |
| 117 | 이주 | `Database` | `service/packages/store/src/schema.ts` | 확실 | 정의가 한 곳 |
| 117 | 이주 | `LEDGER_TABLES` | `service/packages/store/src/schema.ts` | 확실 | 정의가 한 곳 |
| 120 | 이주 | `service/apps/server/src/retract.ts` | `service/apps/server/src/retract.ts` | 확실 | 경로가 있음 |
| 120 | 이주 | `item_revision` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 120 | 이주 | `blob` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 120 | 이주 | `job` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 121 | 이주 | `.claude/skills/add-migration/SKILL.md` | `.claude/skills/add-migration/SKILL.md` | 확실 | 경로가 있음 |
