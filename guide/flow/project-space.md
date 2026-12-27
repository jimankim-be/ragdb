# 프로젝트 공간

> 읽을 때: 프로젝트에 자료를 잇는 일, 문서 갈래, 문서의 절과 코드의 이음, 프로젝트를 폴더로 받는 일을 고치거나 까닭을 찾을 때

프로젝트는 자료를 담는 상자가 아니라 자료에 붙이는 이음입니다. 자료 하나가 여러 프로젝트에 이어질 수 있습니다. 프로젝트는 이어진 자료를 모두 뺀 뒤에만 지울 수 있고, 지워도 자료는 남습니다. 모든 자료는 기본 프로젝트에 이어지며, 기본 프로젝트에는 갈래도 이음도 폴더로 받기도 없습니다.

## 시작되는 곳

| 요청 | 하는 일 | 자리 |
|---|---|---|
| `POST /api/v1/projects`, `POST /api/v1/projects/:id/items` | 만들기, 잇고 빼기 | `service/apps/server/src/classify/service.ts` |
| `GET /api/v1/projects/:id/overview` | 한눈에 | `service/apps/server/src/projects/space.ts` |
| `GET /api/v1/projects/:id/missing` | 코드에는 있고 문서에는 없는 것 | `service/apps/server/src/projects/missing.ts` |
| `GET /api/v1/projects/:id/docs` | 문서와 갈래 | `service/apps/server/src/projects/docs/service.ts` |
| `POST /api/v1/projects/:id/docs/kind` | 사람이 갈래 바꾸기. 딸린 요청은 아래 「사람이 바꾸기」에 | `service/apps/server/src/projects/docs/service.ts` |
| `POST /api/v1/projects/:id/folder` | 폴더로 받기 | `service/apps/server/src/projects/folder/service.ts` |
| `GET /api/v1/projects/:id/connect` | 내 Claude에 붙이는 글 | `service/apps/server/src/projects/guide.ts` |

범위는 `X-Project` 머리글이 아니라 **주소의 프로젝트**로 정합니다. 다른 요청과 다르므로 새 요청을 더할 때 주의합니다.

이음은 `project_item`에 적힙니다. 사람이 뺀 것도 줄로 남아, 같은 저장소를 다시 받아도 되돌아오지 않습니다.

## 문서 갈래

형식은 '개발'과 '기본' 둘이고, 형식마다 갈래가 다릅니다. 갈래의 원본은 `service/packages/contract/src/v1/project-docs.ts`의 `PROJECT_TYPES`입니다. 문서 하나는 한 프로젝트에서 갈래 하나입니다.

### 나누는 걸음

묶음이 닫히거나, 프로젝트에 잇거나, 형식을 바꾸면 `doc_kind_sync` 작업이 돕니다(`service/apps/server/src/projects/docs/step.ts`의 `syncDocKinds`).

1. `service/apps/server/src/projects/docs/look.ts`의 `lookAt`이 첫 제목, 절의 수, 안의 꼴, 메일을 보낸 쪽을 읽어 `doc_look`에 적습니다. 사실만 적고 갈래는 적지 않습니다.
2. `service/apps/server/src/projects/docs/clues.ts`의 `cluesOf`가 이름, 폴더, 제목, 꼴에서 단서를 냅니다. 파일도 장부도 읽지 않는 순수 함수입니다.
3. `sortProject`가 **확실한 것만** `project_doc_kind`에 적습니다. `decided_by`는 `rule`입니다.
4. 저장소마다 문서를 마지막으로 고친 날을 git에 묻습니다.

확실한 단서는 명세 파일의 꼴, 설계 폴더, 바깥에서 온 메일의 첨부뿐입니다. 서로 다른 단서가 부딪치면 확실이 아닙니다. 잘못 나누는 것보다 묻는 편이 낫기 때문입니다. 나머지는 '아마'로 보이고, 장부에 적지 않고 읽을 때마다 셈합니다. 규칙을 고치면 바로 바뀝니다.

알아서 하는 일은 줄을 **더하기만** 합니다. 있는 줄을 고치거나 지우면 사람의 답을 덮게 됩니다. `project_doc_kind`는 사람의 답이라 다시 만들 수 없습니다.

갈래를 읽는 곳은 `service/apps/server/src/projects/docs/read.ts` 하나입니다. 화면, 안내문, MCP, 폴더로 받기의 수가 같아야 하므로 다른 곳에서 새로 세지 않습니다.

### 사람이 바꾸기

`service/apps/server/src/projects/docs/service.ts`의 `createProjectDocs`가 맡습니다.

| 요청 | 하는 일 |
|---|---|
| `POST /api/v1/projects/:id/docs/kind` | 이 갈래로. `kind`가 `null`이면 갈래 없음으로 |
| `POST /api/v1/projects/:id/docs/refuse` | 이 갈래가 아님 |
| `POST /api/v1/projects/:id/docs/auto` | 알아서 나눈 것을 '아님'으로 바꾸거나 다시 나눔 |
| `POST /api/v1/projects/:id/docs/undo` | 방금 한 일(`changeId`)을 되돌림 |

- 갈래를 바꾸면 `project_doc_kind`에서 전의 줄은 지우지 않고 `state`를 `no`로 내리고, 새 갈래의 줄을 `yes`로 적습니다. 둘 다 `decided_by`는 `member`입니다. 문서 하나에 `yes`는 하나뿐입니다.
- 앞의 값은 `prev_state`, `prev_by`, `prev_clue`에 남고 `undo`가 그것으로 돌립니다. 그 뒤에 다시 바뀐 문서는 건너뜁니다.
- 하나라도 바뀌면 같은 트랜잭션의 `putSpace`가 `project_space`에 줄이 없을 때 그때의 형식으로 줄을 만듭니다. 그 뒤로는 저장소를 이어도 형식이 저절로 바뀌지 않고, `undo`로도 이 줄은 돌아가지 않습니다.

## 문서와 코드의 어긋남

`service/apps/server/src/drift`가 문서에 적힌 파일, 함수, 주소의 이름을 코드에서 찾아 `drift_sync`에서 견줍니다. 이름만 견주며 뜻은 보지 않습니다. 계획이나 지난 기록으로 보이는 문서는 보지 않습니다(`isPastOrPlan`).

## 문서의 절과 코드의 이음

자리는 `service/apps/server/src/projects/sections`입니다. 이음은 장부에 적지 않고 읽을 때 셈합니다. 그래서 격리하거나 프로젝트에서 빼면 바로 반영됩니다.

1. `split.ts`: 문서를 제목마다 절로 나누고 절에 적힌 이름을 뽑습니다.
2. `find.ts`: 이 프로젝트의 코드에서 후보를 찾습니다. `bodyVisibleItems`에서 시작합니다.
3. `rules.ts`: 후보마다 까닭(`LinkWhy`)을 정합니다.
4. `direction.ts`: 절은 그대로인데 코드가 뒤에 바뀐 것을 찾습니다(`addNotes`).
5. `notice.ts`: LLM이 읽는 글로 짓습니다.

| 확실함 | 까닭 |
|---|---|
| 확실(`SURE_WHY`) | `path`, `file-name`, `api`, `name-in-file` |
| 아마 | `path-end`, `name-only`, `many`, `other-repo` |

확실은 가리키는 자리가 하나로 정해질 때만 붙입니다. 자리가 다섯(`PLACES_MAX`)을 넘으면 적지 않습니다. LLM이 틀린 자리를 읽는 것이 아무것도 없는 것보다 나쁩니다. 점수를 매기지 않고 까닭을 글로 적습니다.

쓰는 곳은 MCP의 `read_item`(`for-read.ts`의 `sectionsForRead`)과 폴더로 받기입니다. `read_item`은 시간이 정해져 있어 다 못 보면 못 봤다고 적고, 셈하다 실패하면 이음만 빠지고 글은 그대로 나갑니다. `contract`에 형식이 없는 것은 화면에 내지 않기 때문입니다.

## 폴더로 받기

프로젝트를 지도(`CLAUDE.md`), 문서 사본(`guide/`), 이음(`guide/links/`)이 든 폴더로 씁니다. Claude나 다른 코딩 도구가 MCP 없이도 읽게 하려는 것입니다.

### 요청

- `GET /api/v1/projects/:id/folder`: 받을 것과 권하는 자리. 보기만 함
- `POST /api/v1/projects/:id/folder/check`: 고른 폴더에 받으면 어떻게 되나. 보기만 함
- `POST /api/v1/projects/:id/folder`: 받기. 다른 써 내기와 겹치지 않게 `exclusive`로 하나씩만 함

### 걸음

자리는 `service/apps/server/src/projects/folder`입니다.

1. `collect.ts`: 넣을 문서와 저장소를 모읍니다. 메일, 통화, 회의에서 나온 것은 사람이 고른 것만 넣습니다.
2. `place.ts`의 `checkPlace`: 네트워크, 드라이브의 맨 위, 사용자 폴더, 데이터 폴더, git 저장소 안을 거절합니다.
3. `service.ts`의 `write`: 글을 읽고, 비밀 값을 보고, 이음을 셈한 뒤, **내보내도 되는 자료만 다시 거르고** 글을 짓습니다. 이음을 셈하는 사이에 격리될 수 있으므로 이 차례를 바꾸지 않습니다.
4. `refuseLeaks`: 지은 글에 비밀 값이나 이 PC의 경로가 남았으면 아무것도 쓰지 않습니다.
5. `files.ts`의 `writeFolder`: 바뀐 파일만 쓰고 표지 `.ragdb-export.json`에 지문을 적습니다. `export_run`에 기록합니다.

### 지켜야 하는 것

- 사람이 고친 파일과 전부터 있던 파일은 덮지도 지우지도 않습니다. 디스크의 글이 표지의 지문과 같을 때만 바꿉니다. 판정은 바꾸기 바로 앞에 다시 합니다.
- `CLAUDE.md`는 표시 두 줄 사이만 우리 것입니다.
- 글을 짓는 `write-text.ts`는 받은 시각을 적지 않습니다. 같은 장부에서 같은 글이 나와야 바뀐 것만 다시 쓸 수 있습니다.
- 받은 폴더를 자료로 다시 넣어도 사본이 자료가 되지 않게, 받기가 `service/packages/ingest/src/own-export.ts`에서 표지를 보고 뺍니다. 파일의 자리나 머리글을 바꾸면 이 파일도 고칩니다.

## 실패하면

- 기본 프로젝트로 부르면 409, 없는 프로젝트면 404입니다.
- 갈래 나누기가 멈추면 화면에 남은 수가 보이고 `POST /api/v1/projects/:id/docs/sync`가 잇습니다.
- 폴더에 쓰다가 죽으면 표지에 전의 지문과 새 지문이 함께 남아, 다시 받을 때 이어집니다.
- 이음을 시간 안에 다 못 보면 그 문서는 '아직'으로 적힙니다. 다시 받으면 못 본 문서부터 봅니다.

## 고칠 때 함께 볼 곳

- 갈래의 낱말이나 단서: `service/apps/server/src/projects/docs/clues.test.ts`에 보기를 더합니다. 읽는 사실을 바꾸면 `DOC_LOOK_VERSION`을 올려야 이미 읽은 문서를 다시 읽습니다.
- 갈래를 LLM에 묻는 것: `guide/flow/llm-and-egress.md`의 `doc-kind`
- 갈래를 더하거나 이름을 바꿀 때: `PROJECT_TYPES`, `web/src/real/api/project-docs.ts`, `write-text.ts`의 갈래 설명
- 내 Claude가 받는 글: `guide/api/mcp.md`
