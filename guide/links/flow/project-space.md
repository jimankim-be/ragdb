# 이음: 프로젝트 공간

> 읽을 때: `guide/flow/project-space.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 11 | 시작되는 곳 | `POST /api/v1/projects` | `service/apps/server/src/routes/v1/classify.ts` | 확실 | 이 주소를 등록한 파일 |
| 11 | 시작되는 곳 | `POST /api/v1/projects/:id/items` | `service/apps/server/src/routes/v1/classify.ts` | 확실 | 이 주소를 등록한 파일 |
| 11 | 시작되는 곳 | `service/apps/server/src/classify/service.ts` | `service/apps/server/src/classify/service.ts` | 확실 | 경로가 있음 |
| 12 | 시작되는 곳 | `GET /api/v1/projects/:id/overview` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 이 주소를 등록한 파일 |
| 12 | 시작되는 곳 | `service/apps/server/src/projects/space.ts` | `service/apps/server/src/projects/space.ts` | 확실 | 경로가 있음 |
| 13 | 시작되는 곳 | `GET /api/v1/projects/:id/missing` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `service/apps/server/src/projects/missing.ts` | `service/apps/server/src/projects/missing.ts` | 확실 | 경로가 있음 |
| 14 | 시작되는 곳 | `GET /api/v1/projects/:id/docs` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 14 | 시작되는 곳 | `service/apps/server/src/projects/docs/service.ts` | `service/apps/server/src/projects/docs/service.ts` | 확실 | 경로가 있음 |
| 15 | 시작되는 곳 | `POST /api/v1/projects/:id/docs/kind` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 15 | 시작되는 곳 | `service/apps/server/src/projects/docs/service.ts` | `service/apps/server/src/projects/docs/service.ts` | 확실 | 경로가 있음 |
| 16 | 시작되는 곳 | `POST /api/v1/projects/:id/folder` | `service/apps/server/src/routes/v1/project-folder.ts` | 확실 | 이 주소를 등록한 파일 |
| 16 | 시작되는 곳 | `service/apps/server/src/projects/folder/service.ts` | `service/apps/server/src/projects/folder/service.ts` | 확실 | 경로가 있음 |
| 17 | 시작되는 곳 | `GET /api/v1/projects/:id/connect` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 이 주소를 등록한 파일 |
| 17 | 시작되는 곳 | `service/apps/server/src/projects/guide.ts` | `service/apps/server/src/projects/guide.ts` | 확실 | 경로가 있음 |
| 21 | 시작되는 곳 | `project_item` | `service/packages/store/src/schema.ts` | 확실 | 표의 형식이 있는 파일 |
| 25 | 문서 갈래 | `service/packages/contract/src/v1/project-docs.ts` | `service/packages/contract/src/v1/project-docs.ts` | 확실 | 경로가 있음 |
| 25 | 문서 갈래 | `PROJECT_TYPES` | `service/packages/contract/src/v1/project-docs.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 29 | 나누는 걸음 | `service/apps/server/src/projects/docs/step.ts` | `service/apps/server/src/projects/docs/step.ts` | 확실 | 경로가 있음 |
| 29 | 나누는 걸음 | `syncDocKinds` | `service/apps/server/src/projects/docs/step.ts` | 확실 | 정의가 한 곳 |
| 31 | 나누는 걸음 | `service/apps/server/src/projects/docs/look.ts` | `service/apps/server/src/projects/docs/look.ts` | 확실 | 경로가 있음 |
| 31 | 나누는 걸음 | `lookAt` | `service/apps/server/src/projects/docs/look.ts` | 확실 | 정의가 한 곳 |
| 31 | 나누는 걸음 | `doc_look` | `service/packages/store/src/schema-docs.ts` | 확실 | 표의 형식이 있는 파일 |
| 32 | 나누는 걸음 | `service/apps/server/src/projects/docs/clues.ts` | `service/apps/server/src/projects/docs/clues.ts` | 확실 | 경로가 있음 |
| 32 | 나누는 걸음 | `cluesOf` | `service/apps/server/src/projects/docs/clues.ts` | 확실 | 정의가 한 곳 |
| 33 | 나누는 걸음 | `sortProject` | `service/apps/server/src/projects/docs/step.ts` | 확실 | 정의가 한 곳 |
| 33 | 나누는 걸음 | `project_doc_kind` | `service/packages/store/src/schema-docs.ts` | 확실 | 표의 형식이 있는 파일 |
| 33 | 나누는 걸음 | `rule` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 38 | 나누는 걸음 | `project_doc_kind` | `service/packages/store/src/schema-docs.ts` | 확실 | 표의 형식이 있는 파일 |
| 40 | 나누는 걸음 | `service/apps/server/src/projects/docs/read.ts` | `service/apps/server/src/projects/docs/read.ts` | 확실 | 경로가 있음 |
| 44 | 사람이 바꾸기 | `service/apps/server/src/projects/docs/service.ts` | `service/apps/server/src/projects/docs/service.ts` | 확실 | 경로가 있음 |
| 44 | 사람이 바꾸기 | `createProjectDocs` | `service/apps/server/src/projects/docs/service.ts` | 확실 | 정의가 한 곳 |
| 48 | 사람이 바꾸기 | `POST /api/v1/projects/:id/docs/kind` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 49 | 사람이 바꾸기 | `POST /api/v1/projects/:id/docs/refuse` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 50 | 사람이 바꾸기 | `POST /api/v1/projects/:id/docs/auto` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 51 | 사람이 바꾸기 | `POST /api/v1/projects/:id/docs/undo` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 51 | 사람이 바꾸기 | `changeId` | `service/packages/contract/src/v1/project-docs.ts` | 확실 | 정의가 한 곳 |
| 53 | 사람이 바꾸기 | `project_doc_kind` | `service/packages/store/src/schema-docs.ts` | 확실 | 표의 형식이 있는 파일 |
| 53 | 사람이 바꾸기 | `member` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 55 | 사람이 바꾸기 | `putSpace` | `service/apps/server/src/projects/docs/service.ts` | 확실 | 정의가 한 곳 |
| 55 | 사람이 바꾸기 | `project_space` | `service/packages/store/src/schema-docs.ts` | 확실 | 표의 형식이 있는 파일 |
| 59 | 문서와 코드의 어긋남 | `service/apps/server/src/drift` | `service/apps/server/src/drift/` | 확실 | 폴더가 있음 |
| 59 | 문서와 코드의 어긋남 | `isPastOrPlan` | `service/apps/server/src/drift/mentions.ts` | 확실 | 정의가 한 곳 |
| 63 | 문서의 절과 코드의 이음 | `service/apps/server/src/projects/sections` | `service/apps/server/src/projects/sections/` | 확실 | 폴더가 있음 |
| 65 | 문서의 절과 코드의 이음 | `split.ts` | `service/apps/server/src/projects/sections/split.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 66 | 문서의 절과 코드의 이음 | `find.ts` | `service/apps/server/src/projects/sections/find.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 66 | 문서의 절과 코드의 이음 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 67 | 문서의 절과 코드의 이음 | `rules.ts` | `service/apps/server/src/projects/sections/rules.ts`, `service/packages/ingest/src/disk/rules.ts`, `service/packages/store/src/rules.ts` | 아마 | 이름이 같은 파일이 여러 곳 |
| 67 | 문서의 절과 코드의 이음 | `LinkWhy` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 68 | 문서의 절과 코드의 이음 | `direction.ts` | `service/apps/server/src/projects/sections/direction.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 68 | 문서의 절과 코드의 이음 | `addNotes` | `service/apps/server/src/projects/sections/direction.ts` | 확실 | 정의가 한 곳 |
| 69 | 문서의 절과 코드의 이음 | `notice.ts` | `service/apps/server/src/projects/sections/notice.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 73 | 문서의 절과 코드의 이음 | `SURE_WHY` | `service/apps/server/src/projects/sections/types.ts` | 확실 | 정의가 한 곳 |
| 76 | 문서의 절과 코드의 이음 | `PLACES_MAX` | `service/apps/server/src/projects/sections/rules.ts` | 확실 | 정의가 한 곳 |
| 78 | 문서의 절과 코드의 이음 | `read_item` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 78 | 문서의 절과 코드의 이음 | `for-read.ts` | `service/apps/server/src/projects/sections/for-read.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 78 | 문서의 절과 코드의 이음 | `sectionsForRead` | `service/apps/server/src/projects/sections/for-read.ts` | 확실 | 정의가 한 곳 |
| 82 | 폴더로 받기 | `CLAUDE.md` | `CLAUDE.md` | 확실 | 경로가 있음 |
| 82 | 폴더로 받기 | `guide/` | `guide/` | 확실 | 폴더가 있음 |
| 82 | 폴더로 받기 | `guide/links/` | `guide/links/` | 확실 | 폴더가 있음 |
| 86 | 요청 | `GET /api/v1/projects/:id/folder` | `service/apps/server/src/routes/v1/project-folder.ts` | 확실 | 이 주소를 등록한 파일 |
| 87 | 요청 | `POST /api/v1/projects/:id/folder/check` | `service/apps/server/src/routes/v1/project-folder.ts` | 확실 | 이 주소를 등록한 파일 |
| 88 | 요청 | `POST /api/v1/projects/:id/folder` | `service/apps/server/src/routes/v1/project-folder.ts` | 확실 | 이 주소를 등록한 파일 |
| 88 | 요청 | `exclusive` | `service/apps/server/src/export/exclusive.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 92 | 걸음 | `service/apps/server/src/projects/folder` | `service/apps/server/src/projects/folder/` | 확실 | 폴더가 있음 |
| 94 | 걸음 | `collect.ts` | `service/apps/server/src/projects/folder/collect.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 95 | 걸음 | `place.ts` | `service/apps/server/src/projects/folder/place.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 95 | 걸음 | `checkPlace` | `service/apps/server/src/projects/folder/place.ts` | 확실 | 정의가 한 곳 |
| 96 | 걸음 | `service.ts` | `service/apps/server/src/classify/service.ts`, `service/apps/server/src/disk/service.ts`, `service/apps/server/src/embedding/service.ts`, `service/apps/server/src/llm/service.ts`, `service/apps/server/src/projects/docs/service.ts` 외 2곳 | 아마 | 이름이 같은 파일이 여러 곳 |
| 98 | 걸음 | `files.ts` | `service/apps/server/src/projects/folder/files.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 98 | 걸음 | `writeFolder` | `service/apps/server/src/projects/folder/files.ts` | 확실 | 정의가 한 곳 |
| 98 | 걸음 | `export_run` | `service/packages/store/src/schema-datasets.ts` | 확실 | 표의 형식이 있는 파일 |
| 103 | 지켜야 하는 것 | `CLAUDE.md` | `CLAUDE.md` | 확실 | 경로가 있음 |
| 104 | 지켜야 하는 것 | `write-text.ts` | `service/apps/server/src/projects/folder/write-text.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 105 | 지켜야 하는 것 | `service/packages/ingest/src/own-export.ts` | `service/packages/ingest/src/own-export.ts` | 확실 | 경로가 있음 |
| 110 | 실패하면 | `POST /api/v1/projects/:id/docs/sync` | `service/apps/server/src/routes/v1/project-docs.ts` | 확실 | 이 주소를 등록한 파일 |
| 116 | 고칠 때 함께 볼 곳 | `service/apps/server/src/projects/docs/clues.test.ts` | `service/apps/server/src/projects/docs/clues.test.ts` | 확실 | 경로가 있음 |
| 116 | 고칠 때 함께 볼 곳 | `DOC_LOOK_VERSION` | `service/apps/server/src/projects/docs/clues.ts` | 확실 | 정의가 한 곳 |
| 117 | 고칠 때 함께 볼 곳 | `guide/flow/llm-and-egress.md` | `guide/flow/llm-and-egress.md` | 확실 | 경로가 있음 |
| 118 | 고칠 때 함께 볼 곳 | `PROJECT_TYPES` | `web/src/real/api/project-docs.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 118 | 고칠 때 함께 볼 곳 | `web/src/real/api/project-docs.ts` | `web/src/real/api/project-docs.ts` | 확실 | 경로가 있음 |
| 118 | 고칠 때 함께 볼 곳 | `write-text.ts` | `service/apps/server/src/projects/folder/write-text.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 119 | 고칠 때 함께 볼 곳 | `guide/api/mcp.md` | `guide/api/mcp.md` | 확실 | 경로가 있음 |
