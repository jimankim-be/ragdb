# HTTP 요청 목록

> 읽을 때: 어떤 요청이 있는지, 그 요청을 어느 파일이 받고 화면의 어디서 부르는지 찾을 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

서버를 조립해 얻은 요청 171개입니다. 요청의 약속과 추적하는 법은 `guide/api/overview.md`에 있습니다.

- 하는 일: 코드의 주석에서 옮긴 것입니다. `(구역)`은 그 요청만의 주석이 없어 코드의 구역 제목을 적은 것이고, 빈 칸은 주석이 없는 것입니다.
- 받는 값, 내는 값: `v1.`은 `service/packages/contract/src/v1/`, `views.`는 `service/packages/contract/src/views/`의 이름입니다. 처리 함수가 바로 검사하는 것만 적었습니다. 함께 쓰는 도우미가 검사하는 것(주소의 `:id` 등)은 빠질 수 있습니다.
- 화면: `api.get` 같은 부름에서 찾은 파일입니다. 비어 있어도 다른 방법으로 부를 수 있습니다.

## 로컬 서버 잠금

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/lock` | 잠금이 켜져 있는지, 이 요청이 열려 있는지(쿠키 없이도 답합니다) | `service/apps/server/src/lock.ts` |  |  |  |
| `GET /api/v1/unlock` | 열쇠가 든 주소로 열기(쿠키를 심고 / 로 넘김) | `service/apps/server/src/lock.ts` |  |  |  |
| `POST /api/v1/unlock` | 화면에서 열쇠를 붙여 넣기 { key } | `service/apps/server/src/lock.ts` |  |  | `web/src/real/api/access.ts` |

## 화면의 훅(web/src/api/*.ts)이 부르는 조회 요청 그대로

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/activity` | (구역) 활동 기록 · 규칙 · 구성원 · 설정 · LLM | `service/apps/server/src/routes/compat/index.ts` |  | `views.ActivityList` | `web/src/api/activity.ts` |
| `GET /api/assumptions` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.AssumptionList` | `web/src/api/coordinator.ts` |
| `GET /api/batches` | 수집 기록 | `service/apps/server/src/routes/compat/index.ts` |  | `views.BatchList` | `web/src/api/sources.ts` |
| `GET /api/batches/:batchId` | (구역) 수집 경로 · 투입 묶음 | `service/apps/server/src/routes/compat/index.ts` |  | `views.BatchDetail` | `web/src/api/sources.ts` |
| `GET /api/categories` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.CategoryTree` | `web/src/api/categories.ts` |
| `GET /api/categories/:categoryId` | (구역) 아직 없는 것: 404 | `service/apps/server/src/routes/compat/index.ts` |  |  | `web/src/api/categories.ts` |
| `GET /api/datasets` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.DatasetList` | `web/src/api/datasets.ts` |
| `GET /api/datasets/:datasetId` | (구역) 아직 없는 것: 404 | `service/apps/server/src/routes/compat/index.ts` |  |  | `web/src/api/datasets.ts` |
| `GET /api/datasets/:datasetId/readiness` | (구역) 아직 없는 것: 404 | `service/apps/server/src/routes/compat/index.ts` |  |  | `web/src/api/datasets.ts` |
| `GET /api/dialogues` | (구역) 아직 없는 것: 404 | `service/apps/server/src/routes/compat/index.ts` |  |  | `web/src/api/coordinator.ts` |
| `GET /api/dialogues/:dialogueId` | (구역) 아직 없는 것: 404 | `service/apps/server/src/routes/compat/index.ts` |  |  | `web/src/api/coordinator.ts` |
| `GET /api/directory` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.Directory` | `web/src/api/directory.ts` |
| `GET /api/duplicates` | 중복 묶음과 버전 사슬 | `service/apps/server/src/routes/compat/index.ts` |  | `views.DuplicatesResponse` | `web/src/api/items.ts` |
| `GET /api/home` | (구역) 요약 · 홈 | `service/apps/server/src/routes/compat/index.ts` |  | `views.HomeOverview` | `web/src/api/home.ts` |
| `GET /api/items` | (구역) 자료 | `service/apps/server/src/routes/compat/index.ts` |  | `views.ItemListResponse` | `web/src/api/items.ts` |
| `GET /api/items/:itemId` | (구역) 자료 | `service/apps/server/src/routes/compat/index.ts` |  | `views.ItemDetail` | `web/src/api/items.ts` |
| `GET /api/llm` | (구역) 활동 기록 · 규칙 · 구성원 · 설정 · LLM | `service/apps/server/src/routes/compat/index.ts` |  | `views.LlmStatus` | `web/src/api/llm.ts` |
| `GET /api/members` | (구역) 활동 기록 · 규칙 · 구성원 · 설정 · LLM | `service/apps/server/src/routes/compat/index.ts` |  | `views.MemberList` | `web/src/api/members.ts` |
| `GET /api/outbox` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.Outbox` | `web/src/api/llm.ts` |
| `GET /api/questions` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.QuestionInbox` | `web/src/api/coordinator.ts` |
| `GET /api/rules` | (구역) 활동 기록 · 규칙 · 구성원 · 설정 · LLM | `service/apps/server/src/routes/compat/index.ts` |  | `views.Rulebook` | `web/src/api/coordinator.ts` |
| `GET /api/settings` | (구역) 활동 기록 · 규칙 · 구성원 · 설정 · LLM | `service/apps/server/src/routes/compat/index.ts` |  | `views.Settings` | `web/src/api/settings.ts` |
| `GET /api/sources` | (구역) 수집 경로 · 투입 묶음 | `service/apps/server/src/routes/compat/index.ts` |  | `views.SourceList` | `web/src/api/sources.ts` |
| `GET /api/sources/:sourceId` | (구역) 수집 경로 · 투입 묶음 | `service/apps/server/src/routes/compat/index.ts` |  | `views.SourceDetail` | `web/src/api/sources.ts` |
| `GET /api/suggestions` | (구역) 형식에 맞는 빈 응답 | `service/apps/server/src/routes/compat/index.ts` |  | `views.SuggestionList` | `web/src/api/coordinator.ts` |
| `GET /api/summary` | (구역) 요약 · 홈 | `service/apps/server/src/routes/compat/index.ts` |  | `views.Summary` | `web/src/api/summary.ts` |

## 내 Claude 에 붙이기(MCP 설정 글)와 전송 기록

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/egress` | 전송 기록 — 밖으로 나간 것과 막은 것(새것이 위) | `service/apps/server/src/routes/v1/access.ts` | `v1.EgressQuery` | `v1.EgressListResponse` | `web/src/real/api/access.ts`, `web/src/real/guide/checks.ts` |
| `GET /api/v1/mcp/setup` | 내 Claude 에 붙여 넣을 설정 글(이 PC의 실제 경로)과 도구 목록 | `service/apps/server/src/routes/v1/access.ts` |  | `v1.McpSetupResponse` | `web/src/real/api/access.ts` |

## 분류: 카테고리, 프로젝트, 질문함, 흩어진 것 찾기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/categories` | 카테고리별 자료 수, 아직 자리 없는 것·물어볼 것·정리 대상이 아닐 수 있는 것의 수 | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.ClassifyOverview` | `web/src/real/api/classify.ts`, `web/src/real/guide/NextSteps.tsx` |
| `POST /api/v1/categories` | 만들기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.CreateCategoryBody` | `v1.ClassifyCategory` | `web/src/real/api/classify.ts` |
| `PATCH /api/v1/categories/:id` | 이름 바꾸기 · 후보를 확정으로 | `service/apps/server/src/routes/v1/classify.ts` | `v1.CategoryIdParam`, `v1.UpdateCategoryBody` | `v1.ClassifyCategory` | `web/src/real/api/classify.ts` |
| `DELETE /api/v1/categories/:id` | 없애기(자료는 지워지지 않고 자리만 잃습니다) | `service/apps/server/src/routes/v1/classify.ts` | `v1.CategoryIdParam` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `GET /api/v1/categories/:id/items` | 그 카테고리의 자료와 붙인 까닭. :id 가 'unplaced' 면 아직 자리 없는 자료 | `service/apps/server/src/routes/v1/classify.ts` | `v1.CategoryItemsParam`, `v1.CategoryItemsQuery` | `v1.ClassifyItemsResponse` | `web/src/real/api/classify.ts` |
| `POST /api/v1/categories/:id/merge` | 다른 카테고리에 합치기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.CategoryIdParam`, `v1.MergeCategoryBody` | `v1.ClassifyCategory` | `web/src/real/api/classify.ts` |
| `GET /api/v1/classify/aside` | 정리 대상이 아닐 수 있는 것(설치 파일·임시 파일·압축·화면 캡처 등)의 묶음 | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.AsideResponse` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/aside` | 묶음을 빼거나(exclude) 자료로 두거나(keep) 결정을 되돌림(reset) | `service/apps/server/src/routes/v1/classify.ts` | `v1.AsideDecideBody` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/assign` | 고른 자료에 카테고리를 붙이거나 뗌(사람이 직접) | `service/apps/server/src/routes/v1/classify.ts` | `v1.AssignBody` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/confirm` | 가정으로 붙은 것에 맞음/아님 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ConfirmBody` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `GET /api/v1/classify/questions` | 질문함(같은 꼴의 묶음마다 한 건) | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.ClassifyQuestionsResponse` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/questions/:id/answer` | 답하기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.QuestionIdParam`, `v1.AnswerQuestionBody` | `v1.AnswerQuestionResponse` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/questions/:id/undo` | 답 되돌리기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.QuestionIdParam` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `GET /api/v1/classify/rules` | 분류 규칙 | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.ClassifyRulesResponse` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/rules` | 낱말 규칙 만들기(dryRun 이면 걸리는 자료만 봄) | `service/apps/server/src/routes/v1/classify.ts` | `v1.WordRuleBody` | `v1.WordRuleResponse` | `web/src/real/api/classify.ts` |
| `DELETE /api/v1/classify/rules/:id` | (구역) 규칙 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ClassifyRuleIdParam` | `v1.ClassifyChange` | `web/src/real/api/classify.ts` |
| `POST /api/v1/classify/run` | 작업 공간 전체를 다시 분류 | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.ClassifyRunResponse` | `web/src/real/api/classify.ts` |
| `GET /api/v1/items/:id/classification` | 자료 하나의 카테고리·까닭·후보·든 프로젝트 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ClassifyItemParam` | `v1.ItemClassification` | `web/src/real/api/classify.ts` |
| `GET /api/v1/projects` | 프로젝트 목록(자료 수 · 저장소 수) | `service/apps/server/src/routes/v1/classify.ts` |  | `v1.ProjectsResponse` | `web/src/real/api/classify.ts`, `web/src/real/starter/bind.ts` |
| `POST /api/v1/projects` | 만들기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.CreateProjectBody` | `v1.ProjectRow` | `web/src/real/api/classify.ts`, `web/src/real/starter/bind.ts` |
| `GET /api/v1/projects/:id` | 프로젝트 하나: 들어온 길별 수 · 저장소 · 뺀 수 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ProjectIdParam` | `v1.ProjectDetail` | `web/src/real/api/projects.ts` |
| `PATCH /api/v1/projects/:id` | 이름 바꾸기 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ProjectIdParam`, `v1.UpdateProjectBody` | `v1.ProjectRow` | `web/src/real/api/projects.ts` |
| `DELETE /api/v1/projects/:id` | 빈 프로젝트 지우기(기본 프로젝트와 자료가 이어진 프로젝트는 거절) | `service/apps/server/src/routes/v1/classify.ts` | `v1.ProjectIdParam` | `v1.ProjectDeleteResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/items` | 그 프로젝트에 이어진 자료(들어온 길 · 저장소 안팎으로 거름) | `service/apps/server/src/routes/v1/classify.ts` | `v1.ProjectIdParam`, `v1.ProjectListItemsQuery` | `v1.ProjectItemsListResponse` | `web/src/real/api/projects.ts` |
| `POST /api/v1/projects/:id/items` | 자료(고른 것 · 카테고리 · 저장소 · 수집 경로의 저장소 밖 자료 전부)를 프로젝트에 잇거나 뺌 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ProjectIdParam`, `v1.ProjectItemsBody` | `v1.ProjectItemsResponse` | `web/src/real/api/classify.ts`, `web/src/real/api/projects.ts` |
| `GET /api/v1/scattered` | 흩어진 것 찾기(읽기만): 뼈대에서 단서를 뽑아 기본 프로젝트의 저장소 밖 자료를 묶음으로 | `service/apps/server/src/routes/v1/classify.ts` | `v1.ScatteredQuery` | `v1.ScatteredResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/scattered/items` | 그 묶음 하나의 자료 줄(읽기만) | `service/apps/server/src/routes/v1/classify.ts` | `v1.ScatteredItemsQuery` | `v1.ScatteredItemsResponse` | `web/src/real/api/projects.ts` |

## .md 색인 써 내기와 데이터세트

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/datasets` | 데이터세트 목록 | `service/apps/server/src/routes/v1/datasets.ts` |  | `v1.DatasetListResponse` | `web/src/real/api/datasets.ts`, `web/src/real/guide/checks.ts` |
| `POST /api/v1/datasets` | 만들기 | `service/apps/server/src/routes/v1/datasets.ts` | `v1.CreateDatasetBody` | `v1.DatasetDetail` | `web/src/real/api/datasets.ts` |
| `GET /api/v1/datasets/:id` | 하나(준비 상태 점검표, 든 자료의 앞부분, 써 낸 기록) | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetIdParam` | `v1.DatasetDetail` | `web/src/real/api/datasets.ts` |
| `POST /api/v1/datasets/:id` | 고치기(이름 · 소개 · 조건 · 조각 설정) | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetIdParam`, `v1.UpdateDatasetBody` | `v1.DatasetDetail` | `web/src/real/api/datasets.ts` |
| `GET /api/v1/datasets/:id/chunks` | 자료 하나를 조각으로 나눈 모습 | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetIdParam`, `v1.DatasetChunksQuery` | `v1.DatasetChunksResponse` | `web/src/real/api/datasets.ts` |
| `POST /api/v1/datasets/:id/delete` | 지우기(묶음의 정의만. 자료와 써 낸 파일은 그대로) | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetIdParam` | `v1.DatasetDeleteResponse` | `web/src/real/api/datasets.ts` |
| `POST /api/v1/datasets/:id/export` | 조각 jsonl 로 내보내기(chunks.jsonl · dataset.json · README.md) | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetIdParam`, `v1.DatasetExportBody` | `v1.DatasetExportResult` | `web/src/real/api/datasets.ts` |
| `GET /api/v1/datasets/options` | 고를 수 있는 조건(수집 경로 · 종류 · 확장자 · 카테고리)과 건수 | `service/apps/server/src/routes/v1/datasets.ts` |  | `v1.DatasetOptions` | `web/src/real/api/datasets.ts` |
| `POST /api/v1/datasets/preview` | 저장하지 않은 조건으로 몇 건이 잡히는지와 준비 상태 | `service/apps/server/src/routes/v1/datasets.ts` | `v1.DatasetPreviewBody` | `v1.DatasetPreviewResponse` | `web/src/real/api/datasets.ts` |
| `GET /api/v1/index-export` | 써 낼 것의 미리 보기(몇 건, 무엇이 빠지는지, 기본 자리, 지난번 기록) | `service/apps/server/src/routes/v1/datasets.ts` |  | `v1.IndexExportPlan` | `web/src/real/api/datasets.ts` |
| `POST /api/v1/index-export` | .md 색인 쓰기(AGENTS.md · index.md · items/<자료 ID>.md). 다시 쓰면 바뀐 것만 | `service/apps/server/src/routes/v1/datasets.ts` | `v1.IndexExportBody` | `v1.IndexExportResult` | `web/src/real/api/datasets.ts` |

## 「디스크 정리」

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/disk` | 첫 화면의 값(drives=0 이면 드라이브를 확인하지 않고 장부만 읽음) | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskOverviewQuery` | `v1.DiskOverview` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/cleanup/plans` | 비우기 계획(디스크의 아무것도 바꾸지 않는다). 본문은 찾기 번호 + 줄 번호 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupPlanBody` | `v1.DiskCleanupPlan` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/cleanup/runs` | 정리 기록(모든 작업 공간) | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupLogQuery` | `v1.DiskCleanupLogResponse` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/cleanup/runs` | 계획을 실행한다(바로 답하고 뒤에서 돈다). 본문은 계획 번호 + 확인 장의 숫자 넷 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupRunBody` | `v1.DiskCleanupStart` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/cleanup/runs/:id` | 비우기의 진행 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupIdParam` | `v1.DiskCleanupState` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/cleanup/runs/:id/items` | 그 비우기의 줄들 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupIdParam`, `v1.DiskCleanupItemsQuery` | `v1.DiskCleanupItemsResponse` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/cleanup/runs/:id/stop` | 다음 줄부터 멈춘다 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupIdParam`, `v1.DiskCleanupStopBody` | `v1.DiskCleanupState` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/cleanup/setting` | 지우기를 켜고 끈다(장부만 쓴다) | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCleanupSettingBody` | `v1.DiskCleanupInfo` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/code` | 저장소 줄 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskCodeQuery` | `v1.DiskCodeResponse` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/dismissals` | "비울 것이 아님" 표시 · 되돌리기 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskDismissBody` | `v1.DiskDismissResponse` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/dups` | 똑같은 파일 묶음 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskDupsQuery` | `v1.DiskDupsResponse` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/findings` | 규칙 하나, 또는 저장소 하나의 줄 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskFindingsQuery` | `v1.DiskFindingsResponse` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/scans` | 비울 것 찾기 시작(바로 답함). 본문 { drives } 는 서버가 지은 드라이브 번호뿐 | `service/apps/server/src/routes/v1/disk.ts` | `v1.StartDiskScanBody` | `v1.DiskScanState` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/scans/:id` | 진행 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskScanIdParam` | `v1.DiskScanState` | `web/src/real/api/disk.ts` |
| `POST /api/v1/disk/scans/:id/cancel` | 멈추기({ keep: true } 면 찾은 데까지로 결과를 냄) | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskScanIdParam`, `v1.CancelDiskScanBody` | `v1.DiskScanState` | `web/src/real/api/disk.ts` |
| `GET /api/v1/disk/sizes` | 크기와 나이로 보기 | `service/apps/server/src/routes/v1/disk.ts` | `v1.DiskSizesQuery` | `v1.DiskSizesResponse` | `web/src/real/api/disk.ts` |

## 오래된 문서와 어긋남 찾기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/drift` | 문서별 어긋남 후보와 '오래됐을 수 있음' | `service/apps/server/src/routes/v1/drift.ts` | `v1.DriftQuery` | `v1.DriftResponse` | `web/src/real/api/drift.ts`, `web/src/real/api/item-drift.ts`, `web/src/real/api/projects.ts` |
| `POST /api/v1/drift/ignore` | 후보 무시 · 되돌리기 | `service/apps/server/src/routes/v1/drift.ts` | `v1.DriftIgnoreBody` | `v1.DriftIgnoreResponse` | `web/src/real/api/drift.ts` |
| `POST /api/v1/drift/sync` | 새로 받은 코드·문서 살피기(한 번에 3초쯤만 하고 남은 수를 답함. 화면이 남은 것이 없을 때까지 부릅니다) | `service/apps/server/src/routes/v1/drift.ts` |  | `v1.DriftSyncResponse` | `web/src/real/api/drift.ts`, `web/src/real/api/projects.ts` |

## 준비 n/m, 글이 거의 같은 문서, 가까운 자료로 짐작한 자리와 갈래

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/classify/near` | 자리 없는 자료의 짐작 | `service/apps/server/src/routes/v1/embedding-more.ts` | `v1.NearCategoriesQuery` | `v1.NearCategoriesResponse` | `web/src/real/api/embedding-more.ts` |
| `GET /api/v1/embedding/coverage` | 뜻으로 찾기 준비 n/m | `service/apps/server/src/routes/v1/embedding-more.ts` | `v1.EmbeddingCoverageQuery` | `v1.EmbeddingCoverageResponse` | `web/src/real/api/embedding-more.ts` |
| `GET /api/v1/near-text` | 글이 거의 같은 문서 | `service/apps/server/src/routes/v1/embedding-more.ts` |  | `v1.NearTextResponse` | `web/src/real/api/embedding-more.ts` |
| `POST /api/v1/near-text/start` | 견줄 준비 시작 | `service/apps/server/src/routes/v1/embedding-more.ts` | `v1.NearTextStartBody` | `v1.NearTextStartResponse` | `web/src/real/api/embedding-more.ts` |
| `GET /api/v1/projects/:id/docs/near` | 갈래 없는 문서의 짐작 | `service/apps/server/src/routes/v1/embedding-more.ts` | `v1.ProjectIdParam` | `v1.NearDocsResponse` | `web/src/real/api/embedding-more.ts` |

## 임베딩(뜻으로 찾기)

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/embedding` | 지금 상태와 계산 진행 | `service/apps/server/src/routes/v1/embedding.ts` |  | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `GET /api/v1/embedding/approval` | 밖으로 나가는 연결: 무엇이 어디로 나가는지 | `service/apps/server/src/routes/v1/embedding.ts` |  | `v1.EmbeddingApprovalResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/approve` | 승인하고 계산 시작. 본문의 queries 로 찾는 말의 범위를 함께 승인합니다 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingApproveBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/clear` | 벡터 지우기 | `service/apps/server/src/routes/v1/embedding.ts` |  | `v1.EmbeddingClearResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/config` | 어디서 계산할지 정하기. 바로 쓸 수 있으면 계산을 시작합니다 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingConfigBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `GET /api/v1/embedding/failures` | 뜻으로 찾기에서 빠진 글과 까닭 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingFailuresQuery` | `v1.EmbeddingFailuresResponse` | `web/src/real/api/embedding.ts` |
| `GET /api/v1/embedding/near-duplicates` | 거의 같은 문서 묶음 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.NearDuplicatesQuery` | `v1.NearDuplicatesResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/pause` | 잠시 멈추기 · 이어 하기 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingActionBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/refresh` | 옛 방식으로 만든 글을 다시 계산하기 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingActionBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/resume` | 잠시 멈추기 · 이어 하기 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingActionBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/retry` | 못 만든 글과 일부가 빠진 글을 다시 해 보기 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.EmbeddingActionBody` | `v1.EmbeddingStateResponse` | `web/src/real/api/embedding.ts` |
| `POST /api/v1/embedding/sync` | 계산 시작(작업 대기열). 멈춘 동안에는 시작하지 않습니다 | `service/apps/server/src/routes/v1/embedding.ts` |  | `v1.EmbeddingSyncResponse` | `web/src/real/api/embedding.ts` |
| `GET /api/v1/items/:id/similar` | 비슷한 자료 | `service/apps/server/src/routes/v1/embedding.ts` |  | `v1.SimilarItemsResponse` | `web/src/real/api/embedding.ts` |
| `GET /api/v1/search/semantic` | 뜻으로 찾기 · 낱말+뜻 섞어 찾기. 뜻이 안 되면 낱말로 찾고 까닭을 냅니다 | `service/apps/server/src/routes/v1/embedding.ts` | `v1.SemanticSearchQuery` | `v1.SemanticSearchResponse` | `web/src/real/api/embedding.ts` |

## 서버가 먼저 정하는 요청

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/search` | 본문 낱말 검색 | `service/apps/server/src/routes/v1/index.ts` | `v1.SearchQuery` | `v1.SearchResponse` | `web/src/real/api/v1.ts` |
| `POST /api/v1/sources` | 수집 경로 추가(폴더 경로, 또는 파일 하나의 경로) | `service/apps/server/src/routes/v1/index.ts` | `v1.CreateSourceBody` | `v1.CreateSourceResponse` | `web/src/real/api/v1.ts` |
| `POST /api/v1/sources/:id/preview` | 범위 미리보기(훑기만, 장부에 적지 않음) | `service/apps/server/src/routes/v1/index.ts` | `v1.PreviewSourceBody` | `v1.PreviewSourceResponse` | `web/src/real/api/v1.ts` |
| `POST /api/v1/sources/:id/receive` | 받기 시작(훑은 뒤 받기 작업을 대기열에 넣고 일꾼을 띄움) | `service/apps/server/src/routes/v1/index.ts` | `v1.ReceiveSourceBody` | `v1.ReceiveSourceResponse` | `web/src/real/api/v1.ts` |
| `GET /api/v1/status` | 돌고 있는 작업, 읽기 처리기, 임베딩·LLM 상태 | `service/apps/server/src/routes/v1/index.ts` |  | `v1.StatusResponse` | `web/src/real/api/v1.ts` |

## 자료 카드와 면 거르기, 중복과 버전 묶음, 계보, 기능 등급 등록부

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/features` | 기능 등급 등록부 | `service/apps/server/src/routes/v1/library.ts` |  | `v1.FeaturesResponse` | `web/src/real/api/library.ts` |
| `GET /api/v1/library/duplicates` | 같은 내용의 자료 묶음 + 버전 묶음 추정 | `service/apps/server/src/routes/v1/library.ts` | `v1.LibraryDuplicatesQuery` | `v1.LibraryDuplicatesResponse` | `web/src/real/api/library.ts` |
| `GET /api/v1/library/items` | 자료 목록(면마다 건수, 정렬, 이름·경로 거르기) | `service/apps/server/src/routes/v1/library.ts` | `v1.LibraryItemsQuery` | `v1.LibraryItemsResponse` | `web/src/real/api/library.ts` |
| `GET /api/v1/library/items/:id/lineage` | 자료 하나의 계보 | `service/apps/server/src/routes/v1/library.ts` | `v1.ItemIdParam` | `v1.ItemLineage` | `web/src/real/api/library.ts` |

## LLM 연결과 보강

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/llm` | 연결 상태(키가 있는 곳 · 모델 · '다시 묻지 않기' · 쓴 토큰) | `service/apps/server/src/routes/v1/llm.ts` |  | `v1.LlmStatus` | `web/src/real/api/llm.ts` |
| `DELETE /api/v1/llm/consents/:kind` | '다시 묻지 않기' 풀기 | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmKindParam` | `v1.LlmStatus` | `web/src/real/api/llm.ts` |
| `PUT /api/v1/llm/keys/:provider` | 키 넣기 · 바꾸기 { key }  (키는 데이터 폴더의 파일에만 두고, 응답에 싣지 않습니다) | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmProviderParam`, `v1.LlmKeyBody` | `v1.LlmStatus` | `web/src/real/api/llm.ts` |
| `DELETE /api/v1/llm/keys/:provider` | 키 지우기 | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmProviderParam` | `v1.LlmStatus` | `web/src/real/api/llm.ts` |
| `POST /api/v1/llm/keys/:provider/test` | 연결 확인(자료 없이 짧은 글 하나만 보냅니다) | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmProviderParam` | `v1.LlmTestResponse` | `web/src/real/api/llm.ts` |
| `POST /api/v1/llm/plan` | 보내기 전에: 무엇을 몇 건, 대략 몇 토큰, 어디로 | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmPlanBody` | `v1.LlmPlan` | `web/src/real/api/llm.ts` |
| `POST /api/v1/llm/results` | 받아 둔 제안 읽기 { kind, subjects } (조회입니다. 대상 이름에 쉼표 등이 들 수 있어 본문으로 받습니다) | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmResultsBody` | `v1.LlmResultsResponse` | `web/src/real/api/llm.ts` |
| `POST /api/v1/llm/run` | 보내기(승인이 있어야 합니다). 결과를 장부에 두고 돌려줍니다 | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmRunBody` | `v1.LlmRunResponse` | `web/src/real/api/llm.ts` |
| `PATCH /api/v1/llm/settings` | 쓸 곳 · 모델 바꾸기 | `service/apps/server/src/routes/v1/llm.ts` | `v1.LlmSettingsBody` | `v1.LlmStatus` | `web/src/real/api/llm.ts` |

## 받은 메일

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/mail` | 메일 목록(장부의 mail_message — 메일 걸음이 적은 머리) | `service/apps/server/src/routes/v1/mail.ts` | `v1.MailQuery` | `v1.MailListResponse` | `web/src/real/api/mail.ts` |
| `GET /api/v1/mail/:id` | 메일 하나: 머리, 첨부로 받은 자료, 답장으로 이어진 메일 | `service/apps/server/src/routes/v1/mail.ts` | `v1.MailParam` | `v1.MailDetailResponse` | `web/src/real/api/mail.ts` |

## 프로젝트의 형식과 문서 갈래

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/projects/:id/docs` | 형식, 갈래마다의 수, 고를 묶음, 알아서 해 둔 것의 수 | `service/apps/server/src/routes/v1/project-docs.ts` |  | `v1.DocsResponse` | `web/src/real/api/project-docs.ts` |
| `GET /api/v1/projects/:id/docs/auto` | 한 일 보기: 알아서 나눈 문서 | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsAutoQuery` | `v1.DocsAutoResponse` | `web/src/real/api/project-docs.ts` |
| `POST /api/v1/projects/:id/docs/auto` | 알아서 나눈 것을 되돌리기 · 다시 나누기 | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsAutoBody` | `v1.DocsChangeResponse` | `web/src/real/api/project-docs.ts` |
| `POST /api/v1/projects/:id/docs/kind` | 이 갈래로(맞음 · 하나씩 · 고른 것 모두). kind 가 null 이면 갈래 없음으로 | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsKindBody` | `v1.DocsChangeResponse` | `web/src/real/api/project-docs.ts` |
| `GET /api/v1/projects/:id/docs/list` | 문서 줄(?kind= · ?group= · ?q=) | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsListQuery` | `v1.DocsListResponse` | `web/src/real/api/project-docs.ts` |
| `POST /api/v1/projects/:id/docs/refuse` | 이 갈래가 아님 | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsRefuseBody` | `v1.DocsChangeResponse` | `web/src/real/api/project-docs.ts` |
| `POST /api/v1/projects/:id/docs/sync` | 멈춘 읽기 이어서 하기 | `service/apps/server/src/routes/v1/project-docs.ts` |  | `v1.DocsSyncResponse` | `web/src/real/api/project-docs.ts` |
| `POST /api/v1/projects/:id/docs/undo` | 방금 한 일 되돌리기(changeId) | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.DocsUndoBody` | `v1.DocsUndoResponse` | `web/src/real/api/project-docs.ts` |
| `PATCH /api/v1/projects/:id/space` | 형식 · '확실한 것도 묻기' · 갈래 이름 · '필요 없음' | `service/apps/server/src/routes/v1/project-docs.ts` | `v1.UpdateSpaceBody` | `v1.DocsSpace` | `web/src/real/api/project-docs.ts` |

## 프로젝트를 폴더로 받기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/projects/:id/folder` | 받을 것과 권하는 자리. 폴더를 보지만 쓰지 않음. | `service/apps/server/src/routes/v1/project-folder.ts` |  | `v1.ProjectFolderPlan` | `web/src/real/api/project-folder.ts` |
| `POST /api/v1/projects/:id/folder` | 쓴다. | `service/apps/server/src/routes/v1/project-folder.ts` |  | `v1.ProjectFolderResult` | `web/src/real/api/project-folder.ts` |
| `POST /api/v1/projects/:id/folder/check` | 그 폴더에 받으면 어떻게 되나. 쓰지 않음. | `service/apps/server/src/routes/v1/project-folder.ts` |  | `v1.ProjectFolderCheck` | `web/src/real/api/project-folder.ts` |

## 프로젝트 공간의 조회

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/projects/:id/connect` | 내 Claude 에 붙이기(설정 글 · 범위의 수 · 안내문) | `service/apps/server/src/routes/v1/projects.ts` |  | `v1.ProjectConnectResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/contents` | 더하고 뺄 것(저장소 · 폴더마다 이어진 수와 새 파일 수) | `service/apps/server/src/routes/v1/projects.ts` |  | `v1.ProjectContentsResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/missing` | 한눈에의 '빠진 것' 한 줄이 센 것의 목록(?kind=apis\|envs\|repos) | `service/apps/server/src/routes/v1/projects.ts` | `v1.ProjectMissingQuery` | `v1.ProjectMissingResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/overview` | 한눈에 | `service/apps/server/src/routes/v1/projects.ts` |  | `v1.ProjectOverviewResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/repos` | 저장소 | `service/apps/server/src/routes/v1/projects.ts` |  | `v1.ProjectReposResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/:id/repos/:repoId/names` | 저장소 한 장의 API 주소 · 환경 변수와, 문서에 적혔는지 | `service/apps/server/src/routes/v1/projects.ts` | `v1.ProjectRepoParam` | `v1.ProjectRepoNamesResponse` | `web/src/real/api/projects.ts` |
| `GET /api/v1/projects/todo` | 홈: 할 일이 있는 프로젝트(많은 다섯) | `service/apps/server/src/routes/v1/projects.ts` |  | `v1.ProjectTodoResponse` | `web/src/real/api/projects.ts` |

## 격리 구역

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/quarantine` | 걸린 자료 목록 | `service/apps/server/src/routes/v1/quarantine.ts` | `v1.QuarantineQuery` | `v1.QuarantineResponse` | `web/src/real/api/quarantine.ts` |
| `POST /api/v1/quarantine/decide` | 자료 여럿에 결정(keep · mask · pending) | `service/apps/server/src/routes/v1/quarantine.ts` | `v1.QuarantineDecideBody` | `v1.QuarantineDecideResponse` | `web/src/real/api/quarantine.ts` |
| `POST /api/v1/quarantine/rescan` | 아직 검사하지 않은 자료 검사 | `service/apps/server/src/routes/v1/quarantine.ts` |  | `v1.QuarantineRescanResponse` | `web/src/real/api/quarantine.ts` |
| `POST /api/v1/quarantine/rules` | 수집 경로에서 규칙 끄기·다시 켜기 | `service/apps/server/src/routes/v1/quarantine.ts` | `v1.QuarantineRuleBody` | `v1.QuarantineRuleResponse` | `web/src/real/api/quarantine.ts` |

## 저장소 목록과 자료에 딸린 것

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /api/v1/items/:id/extras` | 최근 커밋(수집 꾸러미의 createRepoReader — 지키는 인자가 붙은 git log 읽기 명령 하나), 바로가기의 주소(읽어 낸 글에서), 압축 파일의 안팎(archive_member). | `service/apps/server/src/routes/v1/repos.ts` | `v1.ItemExtrasParam` | `v1.ItemExtrasResponse` | `web/src/real/api/repos.ts` |
| `GET /api/v1/repos` | 장부의 git_repo 줄(마지막으로 훑었을 때의 사실)과 파일 수. git 을 부르지 않습니다. | `service/apps/server/src/routes/v1/repos.ts` |  | `v1.RepoListResponse` | `web/src/real/api/repos.ts` |

## 묶음 되돌리기와 수집 경로 떼기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `POST /api/v1/batches/:id/revert` | 되돌리기 | `service/apps/server/src/routes/v1/retract.ts` | `v1.BatchIdParam` | `v1.BatchRevertResponse` | `web/src/real/api/retract.ts` |
| `GET /api/v1/batches/:id/revert-plan` | 되돌리면 무엇이 사라지는지(숫자만) | `service/apps/server/src/routes/v1/retract.ts` | `v1.BatchIdParam` | `v1.BatchRevertPlan` | `web/src/real/api/retract.ts` |
| `POST /api/v1/sources/:id/detach` | 떼기 | `service/apps/server/src/routes/v1/retract.ts` | `v1.SourceIdParam`, `v1.SourceDetachBody` | `v1.SourceDetachResponse` | `web/src/real/api/retract.ts` |
| `GET /api/v1/sources/:id/detach-plan` | 떼면 무엇이 달라지는지(숫자만) | `service/apps/server/src/routes/v1/retract.ts` | `v1.SourceIdParam` | `v1.SourceDetachPlan` | `web/src/real/api/retract.ts` |

## 넣을 곳 찾기 · 살펴보기 · 가려 받기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `POST /api/v1/fs/dirs` | 화면 안의 폴더 탐색기(폴더 이름만). path 를 비우면 뿌리 목록 | `service/apps/server/src/routes/v1/survey.ts` | `v1.DirsBody` | `v1.DirsResponse` | `web/src/real/api/survey.ts` |
| `GET /api/v1/places` | 이 PC에서 찾은 곳(이름과 맨 위 층의 개수만) | `service/apps/server/src/routes/v1/survey.ts` |  | `v1.PlacesResponse` | `web/src/real/api/survey.ts` |
| `POST /api/v1/projects/:id/receive` | 고른 저장소를 그 프로젝트로 받기 시작(일은 ../../survey/project-receive.ts) | `service/apps/server/src/routes/v1/survey.ts` | `v1.ProjectIdParam`, `v1.ProjectReceiveBody` | `v1.ProjectReceiveResponse` | `web/src/real/api/starter.ts` |
| `GET /api/v1/projects/:id/receives` | 그 실행이 시작한 받기의 지금 | `service/apps/server/src/routes/v1/survey.ts` | `v1.ProjectIdParam`, `v1.ProjectReceivesQuery` | `v1.ProjectReceivesResponse` | `web/src/real/api/starter.ts` |
| `GET /api/v1/surveys` | 둔 것 목록 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyListQuery` | `v1.SurveyListResponse` | `web/src/real/api/survey.ts` |
| `POST /api/v1/surveys` | 살펴보기 시작(바로 답함) | `service/apps/server/src/routes/v1/survey.ts` | `v1.StartSurveyBody` | `v1.SurveyState` | `web/src/real/api/survey.ts` |
| `GET /api/v1/surveys/:id` | 진행과 결과 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyIdParam` | `v1.SurveyState` | `web/src/real/api/survey.ts` |
| `GET /api/v1/surveys/:id/bundles/:key/entries` | 무더기 안의 줄 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyBundleParam`, `v1.SurveyEntriesQuery` | `v1.EntriesResponse` | `web/src/real/api/survey.ts` |
| `POST /api/v1/surveys/:id/cancel` | 멈추기 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyIdParam`, `v1.CancelSurveyBody` | `v1.SurveyState` | `web/src/real/api/survey.ts` |
| `GET /api/v1/surveys/:id/estimate` | 용량 어림 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyIdParam`, `v1.EstimateQuery` | `v1.EstimateResponse` | `web/src/real/api/survey.ts` |
| `POST /api/v1/surveys/:id/receive` | 받기 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyIdParam`, `v1.ReceiveSurveyBody` | `v1.ReceiveSurveyResponse` | `web/src/real/api/survey.ts` |
| `PUT /api/v1/surveys/:id/selection` | 선택 | `service/apps/server/src/routes/v1/survey.ts` | `v1.SurveyIdParam`, `v1.SelectionBody` | `v1.SurveyState` | `web/src/real/api/survey.ts` |
| `GET /api/v1/surveys/repos` | 찾았고 아직 받지 않은 저장소(시작하기의 걸음 2) | `service/apps/server/src/routes/v1/survey.ts` |  | `v1.SurveyReposResponse` | `web/src/real/api/starter.ts` |

## 화면 내기

| 요청 | 하는 일 | 등록한 파일 | 받는 값 | 내는 값 | 화면 |
|---|---|---|---|---|---|
| `GET /` |  | `service/apps/server/src/static.ts` |  |  |  |
| `GET /*` |  | `service/apps/server/src/static.ts` |  |  |  |
