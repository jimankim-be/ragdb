# 이음: 업무의 규칙

> 읽을 때: `guide/domain/rules.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 9 | 받지 않는 것 | `service/packages/core/src/default-rules.ts` | `service/packages/core/src/default-rules.ts` | 확실 | 경로가 있음 |
| 9 | 받지 않는 것 | `DEFAULT_EXCLUSION_RULES` | `service/packages/core/src/default-rules.ts` | 확실 | 정의가 한 곳 |
| 9 | 받지 않는 것 | `rule` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 17 | 받지 않는 것 | `CREDENTIAL_FILE_PATTERNS` | `service/packages/core/src/default-rules.ts` | 확실 | 정의가 한 곳 |
| 17 | 받지 않는 것 | `compileExclusionRules` | `service/packages/core/src/default-rules.ts` | 확실 | 정의가 한 곳 |
| 21 | 살펴보기에서 미리 고르는 것 | `service/packages/contract/src/v1/survey.ts` | `service/packages/contract/src/v1/survey.ts` | 확실 | 경로가 있음 |
| 21 | 살펴보기에서 미리 고르는 것 | `BUNDLE_SIDE` | `service/packages/contract/src/v1/survey.ts` | 확실 | 정의가 한 곳 |
| 23 | 살펴보기에서 미리 고르는 것 | `service/packages/ingest/src/survey/bundles.ts` | `service/packages/ingest/src/survey/bundles.ts` | 확실 | 경로가 있음 |
| 23 | 살펴보기에서 미리 고르는 것 | `classifyFile` | `service/packages/ingest/src/survey/bundles.ts` | 확실 | 정의가 한 곳 |
| 27 | 분류 | `service/apps/server/src/classify/engine.ts` | `service/apps/server/src/classify/engine.ts` | 확실 | 경로가 있음 |
| 36 | 분류 | `MIN_FOLDER_BUNDLE` | `service/apps/server/src/classify/engine.ts` | 확실 | 정의가 한 곳 |
| 37 | 분류 | `MIN_ASK_BUNDLE` | `service/apps/server/src/classify/engine.ts` | 확실 | 정의가 한 곳 |
| 40 | 분류 | `SIGNAL_WEIGHT` | `service/apps/server/src/classify/signals.ts` | 확실 | 정의가 한 곳 |
| 43 | 분류 | `CLASSIFY_ENGINE_VERSION` | `service/apps/server/src/classify/signals.ts` | 확실 | 정의가 한 곳 |
| 47 | 비밀 값과 민감정보 | `findSecretsInBytes` | `service/packages/core/src/secret-rules.ts` | 확실 | 정의가 한 곳 |
| 47 | 비밀 값과 민감정보 | `screenText` | `service/packages/core/src/sensitive-rules.ts` | 확실 | 정의가 한 곳 |
| 59 | 비밀 값과 민감정보 | `service/apps/server/src/quarantine.ts` | `service/apps/server/src/quarantine.ts` | 확실 | 경로가 있음 |
| 60 | 비밀 값과 민감정보 | `guide/decided/conventions.md` | `guide/decided/conventions.md` | 확실 | 경로가 있음 |
| 61 | 비밀 값과 민감정보 | `SECRET_RULES_VERSION` | `service/packages/core/src/secret-rules.ts` | 확실 | 정의가 한 곳 |
| 61 | 비밀 값과 민감정보 | `SCREENING_RULES_VERSION` | `service/packages/core/src/sensitive-rules.ts` | 확실 | 정의가 한 곳 |
| 67 | 중복과 판 | `service/packages/queries/src/library/` | `service/packages/queries/src/library/` | 확실 | 폴더가 있음 |
| 68 | 중복과 판 | `NEAR_TEXT` | `service/packages/contract/src/v1/embedding-more.ts`, `web/src/real/api/embedding-more.ts` | 아마 | 정의가 여러 곳 |
| 68 | 중복과 판 | `service/apps/server/src/embedding/sign.ts` | `service/apps/server/src/embedding/sign.ts` | 확실 | 경로가 있음 |
| 69 | 중복과 판 | `service/apps/server/src/embedding/service.ts` | `service/apps/server/src/embedding/service.ts` | 확실 | 경로가 있음 |
| 70 | 중복과 판 | `service/packages/queries/src/library/versions.ts` | `service/packages/queries/src/library/versions.ts` | 확실 | 경로가 있음 |
| 78 | 문서와 코드의 어긋남 | `service/apps/server/src/drift/` | `service/apps/server/src/drift/` | 확실 | 폴더가 있음 |
| 81 | 문서와 코드의 어긋남 | `service/apps/server/src/drift/judge.ts` | `service/apps/server/src/drift/judge.ts` | 확실 | 경로가 있음 |
| 82 | 문서와 코드의 어긋남 | `isKnownName` | `service/apps/server/src/drift/known.ts` | 확실 | 정의가 한 곳 |
| 83 | 문서와 코드의 어긋남 | `STALE_GAP_DAYS` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 88 | 문서의 절과 코드의 이음 | `LinkWhy` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 97 | 문서의 절과 코드의 이음 | `PLACES_MAX` | `service/apps/server/src/projects/sections/rules.ts` | 확실 | 정의가 한 곳 |
| 103 | 프로젝트에 잇기 | `service/apps/server/src/classify/scatter.ts` | `service/apps/server/src/classify/scatter.ts` | 확실 | 경로가 있음 |
| 103 | 프로젝트에 잇기 | `confidenceOf` | `service/apps/server/src/classify/scatter.ts` | 확실 | 정의가 한 곳 |
| 107 | 프로젝트에 잇기 | `SCATTER` | `service/apps/server/src/classify/scatter.ts` | 확실 | 정의가 한 곳 |
| 112 | 문서 갈래 | `cluesOf` | `service/apps/server/src/projects/docs/clues.ts` | 확실 | 정의가 한 곳 |
| 118 | 디스크에서 비울 것 | `service/packages/contract/src/v1/disk.ts` | `service/packages/contract/src/v1/disk.ts` | 확실 | 경로가 있음 |
| 118 | 디스크에서 비울 것 | `DISK_RULE_INFO` | `service/packages/contract/src/v1/disk.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 120 | 디스크에서 비울 것 | `neverReason` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 122 | 디스크에서 비울 것 | `wayOf` | `service/apps/server/src/disk/cleanup.ts` | 확실 | 정의가 한 곳 |
| 125 | 디스크에서 비울 것 | `guide/flow/disk-cleanup.md` | `guide/flow/disk-cleanup.md` | 확실 | 경로가 있음 |
