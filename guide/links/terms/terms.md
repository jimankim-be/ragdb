# 이음: 낱말의 뜻

> 읽을 때: `guide/terms/terms.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 11 | 자료 | `item` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 11 | 자료 | `ItemId` | `web/src/model/ids.ts` | 확실 | 정의가 한 곳 |
| 12 | 자료 | `item_revision` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 12 | 자료 | `RevisionId` | `service/packages/contract/src/ids.ts` | 확실 | 정의가 한 곳 |
| 13 | 자료 | `Store` | `service/packages/store/src/store.ts` | 확실 | 정의가 한 곳 |
| 14 | 자료 | `createBlobStore` | `service/packages/blobstore/src/index.ts` | 확실 | 정의가 한 곳 |
| 15 | 자료 | `readText` | `service/scripts/lib/guide/repo.ts` | 확실 | 정의가 한 곳 |
| 15 | 자료 | `derivedTextPath` | `service/packages/core/src/data-home.ts` | 확실 | 정의가 한 곳 |
| 17 | 자료 | `source` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 17 | 자료 | `SourceId` | `web/src/model/ids.ts` | 확실 | 정의가 한 곳 |
| 18 | 자료 | `batch` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 18 | 자료 | `BatchId` | `web/src/model/ids.ts` | 확실 | 정의가 한 곳 |
| 19 | 자료 | `batch_entry` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 19 | 자료 | `countEntries` | `service/packages/ingest/src/ledger.ts`, `service/packages/queries/src/sources.ts` | 아마 | 정의가 여러 곳 |
| 20 | 자료 | `service/apps/server/src/retract.ts` | `service/apps/server/src/retract.ts` | 확실 | 경로가 있음 |
| 21 | 자료 | `workspace` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 27 | 넣기 | `service/packages/ingest/src/survey/` | `service/packages/ingest/src/survey/` | 확실 | 폴더가 있음 |
| 28 | 넣기 | `BundleKey` | `service/packages/contract/src/v1/survey.ts`, `service/packages/ingest/src/survey/bundles.ts`, `web/src/real/api/survey.ts` | 아마 | 정의가 여러 곳 |
| 28 | 넣기 | `classifyFile` | `service/packages/ingest/src/survey/bundles.ts` | 확실 | 정의가 한 곳 |
| 29 | 넣기 | `BUNDLE_SIDE` | `service/packages/contract/src/v1/survey.ts` | 확실 | 정의가 한 곳 |
| 30 | 넣기 | `SURVEY_VERDICTS` | `service/packages/contract/src/v1/survey.ts` | 확실 | 정의가 한 곳 |
| 31 | 넣기 | `service/packages/core/src/pipeline.ts` | `service/packages/core/src/pipeline.ts` | 확실 | 경로가 있음 |
| 32 | 넣기 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
| 38 | 정리 | `category` | `service/packages/store/src/schema-classify.ts` | 아마 | 표의 이름과 같은 낱말 |
| 38 | 정리 | `item_category` | `service/packages/store/src/schema-classify.ts` | 확실 | 표의 형식이 있는 파일 |
| 41 | 정리 | `asideKindOf` | `service/apps/server/src/classify/signals.ts` | 확실 | 정의가 한 곳 |
| 43 | 정리 | `TypeGroup` | `service/packages/contract/src/v1/library.ts`, `service/packages/ingest/src/survey/bundles.ts`, `web/src/real/api/library.ts` | 아마 | 정의가 여러 곳 |
| 43 | 정리 | `typeGroupOf` | `service/packages/queries/src/library/groups.ts` | 확실 | 정의가 한 곳 |
| 44 | 정리 | `guessChains` | `service/packages/queries/src/library/versions.ts` | 확실 | 정의가 한 곳 |
| 45 | 정리 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 54 | 찾기 | `createSearchIndex` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 55 | 찾기 | `service/apps/server/src/embedding/` | `service/apps/server/src/embedding/` | 확실 | 폴더가 있음 |
| 56 | 찾기 | `service/apps/server/src/embedding/vector-store.ts` | `service/apps/server/src/embedding/vector-store.ts` | 확실 | 경로가 있음 |
| 57 | 찾기 | `chunkText` | `service/apps/server/src/export/chunking.ts` | 확실 | 정의가 한 곳 |
| 57 | 찾기 | `TextChunk` | `service/apps/server/src/export/chunking.ts` | 확실 | 정의가 한 곳 |
| 58 | 찾기 | `FALLBACK_REASONS` | `service/packages/contract/src/v1/embedding.ts` | 확실 | 정의가 한 곳 |
| 59 | 찾기 | `DatasetRecipe` | `service/packages/contract/src/v1/datasets.ts`, `web/src/real/api/datasets.ts` | 아마 | 정의가 여러 곳 |
| 65 | 프로젝트 공간 | `project_item` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 65 | 프로젝트 공간 | `ProductProjectId` | `web/src/model/ids.ts` | 확실 | 정의가 한 곳 |
| 67 | 프로젝트 공간 | `FrameRepo` | `service/apps/server/src/classify/scatter.ts`, `web/src/real/starter/queries.ts` | 아마 | 정의가 여러 곳 |
| 67 | 프로젝트 공간 | `FrameDoc` | `service/apps/server/src/classify/scatter.ts` | 확실 | 정의가 한 곳 |
| 68 | 프로젝트 공간 | `extractClues` | `service/apps/server/src/classify/scatter.ts` | 확실 | 정의가 한 곳 |
| 69 | 프로젝트 공간 | `service/apps/server/src/classify/scatter.ts` | `service/apps/server/src/classify/scatter.ts` | 확실 | 경로가 있음 |
| 70 | 프로젝트 공간 | `DOC_KIND_KEYS` | `service/packages/contract/src/v1/project-docs.ts` | 확실 | 정의가 한 곳 |
| 71 | 프로젝트 공간 | `SectionLink` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 71 | 프로젝트 공간 | `linksOfDoc` | `service/apps/server/src/projects/sections/links.ts` | 확실 | 정의가 한 곳 |
| 72 | 프로젝트 공간 | `SURE_WHY` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 72 | 프로젝트 공간 | `isSure` | `service/apps/server/src/projects/folder/write-text.ts` | 확실 | 정의가 한 곳 |
| 73 | 프로젝트 공간 | `createJudge` | `service/apps/server/src/drift/judge.ts` | 확실 | 정의가 한 곳 |
| 74 | 프로젝트 공간 | `STALE_GAP_DAYS` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 75 | 프로젝트 공간 | `project_guide` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 75 | 프로젝트 공간 | `service/apps/server/src/projects/guide.ts` | `service/apps/server/src/projects/guide.ts` | 확실 | 경로가 있음 |
| 76 | 프로젝트 공간 | `CLAUDE.md` | `CLAUDE.md` | 확실 | 경로가 있음 |
| 76 | 프로젝트 공간 | `mapText` | `service/apps/server/src/projects/folder/write-text.ts` | 확실 | 정의가 한 곳 |
| 78 | 프로젝트 공간 | `project_item` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 78 | 프로젝트 공간 | `SectionLink` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 80 | 프로젝트 공간 | `SURE_WHY` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 80 | 프로젝트 공간 | `ScatterConfidence` | `service/packages/contract/src/v1/classify.ts`, `web/src/real/api/projects.ts` | 아마 | 정의가 여러 곳 |
| 80 | 프로젝트 공간 | `DISK_CONFIDENCES` | `service/packages/contract/src/v1/disk.ts`, `web/src/real/api/disk.ts` | 아마 | 정의가 여러 곳 |
| 80 | 프로젝트 공간 | `guide/domain/rules.md` | `guide/domain/rules.md` | 확실 | 경로가 있음 |
| 86 | 밖으로 보내기 | `createEgressGate` | `service/apps/server/src/egress.ts` | 확실 | 정의가 한 곳 |
| 87 | 밖으로 보내기 | `egress_log` | `service/packages/store/src/schema-egress.ts` | 확실 | 표의 형식이 있는 파일 |
| 88 | 밖으로 보내기 | `llm_consent` | `service/packages/store/src/schema-llm.ts` | 확실 | 표의 형식이 있는 파일 |
| 97 | 디스크 정리 | `PARTS_DIR_NAMES` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 99 | 디스크 정리 | `fenceOf` | `service/packages/ingest/src/disk/cleanup-check.ts` | 확실 | 정의가 한 곳 |
| 100 | 디스크 정리 | `disk_cleanup_run` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 100 | 디스크 정리 | `disk_cleanup_item` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 106 | 코드의 낱말 | `Scope` | `service/packages/core/src/scope.ts` | 확실 | 정의가 한 곳 |
| 107 | 코드의 낱말 | `ok` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 107 | 코드의 낱말 | `blocked` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 107 | 코드의 낱말 | `failed` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 107 | 코드의 낱말 | `PortResult` | `service/packages/core/src/result.ts` | 확실 | 정의가 한 곳 |
| 108 | 코드의 낱말 | `blocked` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 109 | 코드의 낱말 | `service/packages/contract/src/v1/` | `service/packages/contract/src/v1/` | 확실 | 폴더가 있음 |
| 110 | 코드의 낱말 | `web/src/real/api/` | `web/src/real/api/` | 확실 | 폴더가 있음 |
| 111 | 코드의 낱말 | `MIGRATIONS` | `service/packages/store/src/migrate.ts` | 확실 | 정의가 한 곳 |
