# 이음: 자료를 넣으면 일어나는 일

> 읽을 때: `guide/flow/ingest.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | 자료를 넣으면 일어나는 일 | `service/packages/ingest/README.md` | `service/packages/ingest/README.md` | 확실 | 경로가 있음 |
| 5 | 자료를 넣으면 일어나는 일 | `service/packages/jobs/README.md` | `service/packages/jobs/README.md` | 확실 | 경로가 있음 |
| 11 | 시작되는 곳 | `POST /api/v1/sources` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 11 | 시작되는 곳 | `POST /api/v1/sources/:id/receive` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 11 | 시작되는 곳 | `registerSource` | `web/src/real/api/v1.ts` | 확실 | 정의가 한 곳 |
| 11 | 시작되는 곳 | `startBatch` | `service/apps/server/src/pipeline.ts` | 확실 | 정의가 한 곳 |
| 12 | 시작되는 곳 | `POST /api/v1/surveys/:id/receive` | `service/apps/server/src/routes/v1/survey.ts` | 확실 | 이 주소를 등록한 파일 |
| 12 | 시작되는 곳 | `service/apps/server/src/survey/service.ts` | `service/apps/server/src/survey/service.ts` | 확실 | 경로가 있음 |
| 13 | 시작되는 곳 | `POST /api/v1/projects/:id/receive` | `service/apps/server/src/routes/v1/survey.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `service/apps/server/src/survey/project-receive.ts` | `service/apps/server/src/survey/project-receive.ts` | 확실 | 경로가 있음 |
| 14 | 시작되는 곳 | `service/apps/cli/src/cli.ts` | `service/apps/cli/src/cli.ts` | 확실 | 경로가 있음 |
| 14 | 시작되는 곳 | `cmdIngest` | `service/apps/cli/src/cli.ts` | 확실 | 정의가 한 곳 |
| 16 | 시작되는 곳 | `POST /api/v1/sources/:id/preview` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 16 | 시작되는 곳 | `POST /api/v1/surveys` | `service/apps/server/src/routes/v1/survey.ts` | 확실 | 이 주소를 등록한 파일 |
| 16 | 시작되는 곳 | `survey` | `service/packages/store/src/schema-survey.ts` | 아마 | 표의 이름과 같은 낱말 |
| 16 | 시작되는 곳 | `survey_entry` | `service/packages/store/src/schema-survey.ts` | 확실 | 표의 형식이 있는 파일 |
| 16 | 시작되는 곳 | `survey_choice` | `service/packages/store/src/schema-survey.ts` | 확실 | 표의 형식이 있는 파일 |
| 18 | 시작되는 곳 | `isNetworkPath` | `service/apps/server/src/routes/v1/index.ts`, `web/src/real/lib/path.ts` | 아마 | 정의가 여러 곳 |
| 18 | 시작되는 곳 | `badPathReason` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 정의가 한 곳 |
| 24 | 1. 훑기 | `service/apps/server/src/pipeline.ts` | `service/apps/server/src/pipeline.ts` | 확실 | 경로가 있음 |
| 24 | 1. 훑기 | `startBatch` | `service/apps/server/src/pipeline.ts` | 확실 | 정의가 한 곳 |
| 26 | 1. 훑기 | `batch` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 26 | 1. 훑기 | `batch_entry` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 26 | 1. 훑기 | `git_repo` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 26 | 1. 훑기 | `source` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 31 | 2. 받기 | `RECEIVE_CHUNK` | `service/packages/core/src/pipeline.ts` | 확실 | 정의가 한 곳 |
| 31 | 2. 받기 | `service/packages/ingest/src/receive.ts` | `service/packages/ingest/src/receive.ts` | 확실 | 경로가 있음 |
| 31 | 2. 받기 | `createReceiver` | `service/packages/ingest/src/receive.ts` | 확실 | 정의가 한 곳 |
| 34 | 2. 받기 | `blob` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 34 | 2. 받기 | `item` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 34 | 2. 받기 | `item_revision` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 34 | 2. 받기 | `project_item` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 34 | 2. 받기 | `batch_entry` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 46 | 3. 읽기와 색인 | `service/packages/extract` | `service/packages/extract/` | 확실 | 폴더가 있음 |
| 46 | 3. 읽기와 색인 | `derivation` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 47 | 3. 읽기와 색인 | `service/apps/server/src/quarantine.ts` | `service/apps/server/src/quarantine.ts` | 확실 | 경로가 있음 |
| 47 | 3. 읽기와 색인 | `content_finding` | `service/packages/store/src/schema-quarantine.ts` | 확실 | 표의 형식이 있는 파일 |
| 54 | 4. 펼치기 | `service/apps/server/src/archive-step.ts` | `service/apps/server/src/archive-step.ts` | 확실 | 경로가 있음 |
| 55 | 4. 펼치기 | `service/apps/server/src/mail-step.ts` | `service/apps/server/src/mail-step.ts` | 확실 | 경로가 있음 |
| 55 | 4. 펼치기 | `mail_message` | `service/packages/store/src/schema-drift.ts` | 확실 | 표의 형식이 있는 파일 |
| 57 | 4. 펼치기 | `service/packages/ingest/src/members.ts` | `service/packages/ingest/src/members.ts` | 확실 | 경로가 있음 |
| 57 | 4. 펼치기 | `createMemberReceiver` | `service/packages/ingest/src/members.ts` | 확실 | 정의가 한 곳 |
| 61 | 5. 묶음 닫기 | `withClassification` | `service/apps/server/src/classify/step.ts` | 확실 | 정의가 한 곳 |
| 69 | 6. 닫힌 뒤 | `service/apps/server/src/projects/docs/step.ts` | `service/apps/server/src/projects/docs/step.ts` | 확실 | 경로가 있음 |
| 70 | 6. 닫힌 뒤 | `service/apps/server/src/drift/drift-step.ts` | `service/apps/server/src/drift/drift-step.ts` | 확실 | 경로가 있음 |
| 71 | 6. 닫힌 뒤 | `service/apps/server/src/embedding/step.ts` | `service/apps/server/src/embedding/step.ts` | 확실 | 경로가 있음 |
| 72 | 6. 닫힌 뒤 | `service/apps/server/src/embedding/sign-step.ts` | `service/apps/server/src/embedding/sign-step.ts` | 확실 | 경로가 있음 |
| 76 | 실패하면 | `job` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 76 | 실패하면 | `failed` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 76 | 실패하면 | `blocked` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 77 | 실패하면 | `batch_entry` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 79 | 실패하면 | `service/apps/server/src/repair.ts` | `service/apps/server/src/repair.ts` | 확실 | 경로가 있음 |
| 79 | 실패하면 | `reconcileDerived` | `service/apps/server/src/repair.ts` | 확실 | 정의가 한 곳 |
| 84 | 되돌리기 | `service/apps/server/src/retract.ts` | `service/apps/server/src/retract.ts` | 확실 | 경로가 있음 |
| 84 | 되돌리기 | `POST /api/v1/batches/:id/revert` | `service/apps/server/src/routes/v1/retract.ts` | 확실 | 이 주소를 등록한 파일 |
| 84 | 되돌리기 | `POST /api/v1/sources/:id/detach` | `service/apps/server/src/routes/v1/retract.ts` | 확실 | 이 주소를 등록한 파일 |
| 87 | 되돌리기 | `item` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 91 | 고칠 때 함께 볼 곳 | `service/apps/server/src/worker-assembly.ts` | `service/apps/server/src/worker-assembly.ts` | 확실 | 경로가 있음 |
| 91 | 고칠 때 함께 볼 곳 | `batchId` | `web/src/model/ids.ts` | 확실 | 정의가 한 곳 |
| 92 | 고칠 때 함께 볼 곳 | `withDefaultProject` | `service/apps/server/src/worker-assembly.ts` | 확실 | 정의가 한 곳 |
| 92 | 고칠 때 함께 볼 곳 | `PROJECT_JOB_KINDS` | `service/packages/jobs/src/queue.ts` | 확실 | 정의가 한 곳 |
| 94 | 고칠 때 함께 볼 곳 | `guide/domain/rules.md` | `guide/domain/rules.md` | 확실 | 경로가 있음 |
| 95 | 고칠 때 함께 볼 곳 | `service/e2e/ingest-search.e2e.test.ts` | `service/e2e/ingest-search.e2e.test.ts` | 확실 | 경로가 있음 |
| 95 | 고칠 때 함께 볼 곳 | `service/e2e/resume.e2e.test.ts` | `service/e2e/resume.e2e.test.ts` | 확실 | 경로가 있음 |
| 95 | 고칠 때 함께 볼 곳 | `service/e2e/repair.e2e.test.ts` | `service/e2e/repair.e2e.test.ts` | 확실 | 경로가 있음 |
| 103 | 새 파일 형식을 더할 때 | `service/packages/extract/src/registry.ts` | `service/packages/extract/src/registry.ts` | 확실 | 경로가 있음 |
| 103 | 새 파일 형식을 더할 때 | `DEFAULT_PROCESSORS` | `service/packages/extract/src/registry.ts` | 확실 | 정의가 한 곳 |
| 104 | 새 파일 형식을 더할 때 | `service/packages/extract/src/detect.ts` | `service/packages/extract/src/detect.ts` | 확실 | 경로가 있음 |
| 104 | 새 파일 형식을 더할 때 | `FormatId` | `service/packages/extract/src/detect.ts` | 확실 | 정의가 한 곳 |
| 105 | 새 파일 형식을 더할 때 | `service/packages/ingest/src/item-kind.ts` | `service/packages/ingest/src/item-kind.ts` | 확실 | 경로가 있음 |
| 105 | 새 파일 형식을 더할 때 | `DOCUMENT_BY_EXT` | `service/packages/ingest/src/item-kind.ts` | 확실 | 정의가 한 곳 |
| 105 | 새 파일 형식을 더할 때 | `DOC_EXT` | `service/packages/ingest/src/item-kind.ts` | 확실 | 정의가 한 곳 |
| 106 | 새 파일 형식을 더할 때 | `service/apps/server/src/drift/drift.ts` | `service/apps/server/src/drift/drift.ts` | 확실 | 경로가 있음 |
| 106 | 새 파일 형식을 더할 때 | `DOC_KINDS` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 106 | 새 파일 형식을 더할 때 | `DOC_EXTENSIONS` | `service/apps/server/src/drift/drift.ts` | 확실 | 정의가 한 곳 |
| 107 | 새 파일 형식을 더할 때 | `service/apps/server/src/projects/sections/find.ts` | `service/apps/server/src/projects/sections/find.ts` | 확실 | 경로가 있음 |
| 107 | 새 파일 형식을 더할 때 | `DOC_FILE` | `service/apps/server/src/projects/sections/find.ts` | 확실 | 정의가 한 곳 |
| 108 | 새 파일 형식을 더할 때 | `service/apps/server/src/projects/docs/read.ts` | `service/apps/server/src/projects/docs/read.ts` | 확실 | 경로가 있음 |
| 108 | 새 파일 형식을 더할 때 | `RESCUED_EXTENSIONS` | `service/apps/server/src/projects/docs/read.ts` | 확실 | 정의가 한 곳 |
| 109 | 새 파일 형식을 더할 때 | `service/packages/queries/src/library/groups.ts` | `service/packages/queries/src/library/groups.ts` | 확실 | 경로가 있음 |
| 110 | 새 파일 형식을 더할 때 | `service/packages/queries/src/library/versions.ts` | `service/packages/queries/src/library/versions.ts` | 확실 | 경로가 있음 |
| 110 | 새 파일 형식을 더할 때 | `EXT_FAMILY` | `service/packages/queries/src/library/versions.ts` | 확실 | 정의가 한 곳 |
