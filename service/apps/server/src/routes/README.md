# routes — HTTP 요청

요청을 받아 값을 검사하고, 계산하는 쪽을 부르고, 응답을 돌려줍니다. 계산은 여기에 두지 않습니다.

| 자리 | 내용 |
| --- | --- |
| `compat/index.ts` | 화면의 조회 요청(`/api/*`, 모두 GET). 계산은 `@ragdb/queries` |
| `v1/` | 그 밖의 요청(`/api/v1/*`). 입력과 응답을 `@ragdb/contract`의 v1 스키마로 검사 |
| `context.ts` | 조회 범위 정하기, 포트의 결과를 오류로 옮기기, 받은 값 검사 |
| `../security.ts` | Host, Origin, 본문 형식 검사 |
| `../lock.ts` | 접속 열쇠와 쿠키 |

## v1의 파일

| 파일 | 요청 | 계산하는 곳 |
| --- | --- | --- |
| `index.ts` | 수집 경로 등록, 미리 보기, 받기, 본문 검색, 상태 | `../pipeline.ts`, 포트 |
| `survey.ts` | 넣을 곳 찾기, 살펴보기, 가려 받기 | `../survey/` |
| `retract.ts` | 묶음 되돌리기, 수집 경로 떼기 | `../retract.ts` |
| `library.ts` | 자료 목록, 중복, 자료의 내력, 쓸 수 있는 기능 | `@ragdb/queries` |
| `classify.ts` | 카테고리, 질문함, 분류 규칙, 프로젝트, 흩어진 자료 찾기 | `../classify/` |
| `projects.ts` | 프로젝트의 개요, 저장소, 빠진 것, Claude 연결 설정 | `../projects/` |
| `project-docs.ts` | 프로젝트의 문서 갈래 | `../projects/` |
| `project-folder.ts` | 프로젝트를 폴더로 받기 | `../projects/folder/` |
| `repos.ts`, `mail.ts` | 저장소 목록, 메일 | |
| `drift.ts` | 문서와 코드 비교 | `../drift/` |
| `datasets.ts` | Markdown 색인과 데이터세트 내보내기 | `../export/` |
| `embedding.ts`, `embedding-more.ts` | 임베딩 설정과 승인, 뜻으로 찾기, 비슷한 자료 | `../embedding/` |
| `llm.ts` | LLM 키와 설정, 보내기 전 확인, 실행, 결과 | `../llm/` |
| `quarantine.ts` | 격리한 자료와 결정 | `../quarantine.ts` |
| `disk.ts` | 디스크 정리 | `../disk/` |
| `access.ts` | MCP 설정 글, 전송 기록 | `../mcp/`, `../egress.ts` |

## 요청의 약속

- 성공은 항상 JSON 본문입니다. 실패도 JSON이고 `{ message }`가 들어 있습니다.
- 값이 틀리면 400, 잠겨 있으면 401, Host나 Origin이 틀리면 403, 가리킨 것이 없거나 볼 수 없으면 404, 지금 할 수 없으면 409입니다.
- 조회 범위는 머리글 `X-Workspace`, `X-Project`로 정하고, 없으면 기본 작업 공간과 기본 프로젝트입니다. 주소에 프로젝트가 있으면 그 프로젝트를 씁니다.
- `/api`의 조회는 모르는 조건을 버리고, `/api/v1`은 모르는 칸에 400을 냅니다.
- `GET /api/items?q=`는 제목, 파일 이름, 경로를 보고, 본문은 `GET /api/v1/search`가 찾습니다.
- 받기는 훑기까지만 요청 안에서 하고 나머지는 작업 대기열에 맡깁니다. 진행은 `GET /api/v1/status`로 봅니다. 같은 수집 경로를 받는 중이면 409입니다.
- 폴더 경로는 절대 경로만 받고, `\\`나 `//`로 시작하는 네트워크 위치는 거절합니다.

## 안전 장치

- Host의 이름은 `127.0.0.1`이나 `localhost`이고 포트는 서버가 묶인 포트여야 합니다.
- Origin이 있으면 서버 자신이거나 `--allow-origin`으로 허용한 출처여야 합니다. 읽기 요청도 같습니다.
- 쓰기 요청의 본문은 `application/json`이어야 합니다.
- `/api/` 아래의 요청에는 열쇠로 받은 쿠키나 `Authorization: Bearer <열쇠>`가 필요합니다.

## 요청을 더할 때

v1 스키마를 `packages/contract/src/v1`에 적고, 이 폴더의 `v1/`에 등록 함수를 만들어 `index.ts`에 잇습니다. 시험은 포트를 열지 않고 `buildApp(services)`와 `app.inject(...)`로 합니다.

점검: `npm run check:pkg -- server`
