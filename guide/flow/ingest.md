# 자료를 넣으면 일어나는 일

> 읽을 때: 폴더를 넣은 뒤 파일이 어떤 걸음을 거쳐 읽히고 색인되는지, 멈추거나 빠진 자료의 까닭을 찾을 때

훑기의 제외 규칙과 저장소 읽기는 `service/packages/ingest/README.md`에, 대기열의 약속은 `service/packages/jobs/README.md`에 있습니다.

## 시작되는 곳

| 어디서 | 부르는 것 |
|---|---|
| `POST /api/v1/sources` 뒤에 `POST /api/v1/sources/:id/receive` | `registerSource`, `startBatch` |
| `POST /api/v1/surveys/:id/receive`(살펴보고 가려 받기) | `service/apps/server/src/survey/service.ts`. 같은 길을 쓰고 대상만 `onlyPaths`로 좁힘 |
| `POST /api/v1/projects/:id/receive`(프로젝트를 만들며 받기) | `service/apps/server/src/survey/project-receive.ts` |
| `ragdb ingest <경로>` | `service/apps/cli/src/cli.ts`의 `cmdIngest` |

받기 전에 보기만 하는 요청은 `POST /api/v1/sources/:id/preview`와 `POST /api/v1/surveys`입니다. 둘 다 원본을 바꾸지 않습니다. 살펴보기의 결과는 `survey`, `survey_entry`, `survey_choice`에 적힙니다.

경로는 절대 경로만 받습니다. 네트워크 위치는 `isNetworkPath`가, 쓸 수 없는 글자는 `badPathReason`이 디스크를 보기 전에 거절합니다. 그 서버로 접속을 시도하는 일을 막으려는 것입니다. 같은 수집 경로를 이미 훑거나 옮기는 중이면 409입니다.

## 걸음

### 1. 훑기

`service/apps/server/src/pipeline.ts`의 `startBatch`가 `scan`을 요청 안에서 끝냅니다. 응답에 묶음 번호가 있어야 하기 때문입니다. 그 뒤 `receive_files` 작업을 넣고 바로 답합니다.

- 적히는 표: `batch`, `batch_entry`, `git_repo`, `source`의 상태
- 뿌리 폴더가 없으면 훑기가 실패합니다. 빈 폴더로 보고 넘어가면 받아 둔 자료가 모두 '원본에서 사라짐'이 되기 때문입니다.

### 2. 받기

`receive_files`가 200개씩(`RECEIVE_CHUNK`) `service/packages/ingest/src/receive.ts`의 `createReceiver`에 넘깁니다. 파일마다 두 단계입니다.

1. 트랜잭션 밖: 경로와 링크 확인, 해시, 앞부분의 비밀 값 찾기, 보관소로 복사
2. 쓰기 트랜잭션 하나: `blob`, `item`, `item_revision`, `project_item`, `batch_entry`

같은 자료인지는 (작업 공간, 수집 경로, 경로)로 정합니다. 내용이 같으면 `already_had`, 다르면 새 판입니다. 크기와 고친 시각이 같으면 해시를 다시 셈하지 않습니다. `--rehash`가 이것을 끕니다.

보관 방식은 폴더면 복사, git과 동기화 폴더면 원본 가리키기입니다. 아주 큰 파일은 폴더라도 가리키기만 합니다. 가리키기만 한 자료는 원본이 없어지면 다시 읽을 수 없습니다.

프로젝트를 골라 받아도 기본 프로젝트에는 늘 이어집니다. 고른 프로젝트에는 새로 들어온 자료만 이어집니다. 사람이 뺀 자료가 다시 받을 때 돌아오지 않게 하려는 것입니다.

### 3. 읽기와 색인

받은 판마다 `extract_blob`이 하나씩 돕니다. 내용이 같은 파일은 해시로 묶어 한 번만 읽습니다.

1. `service/packages/extract`가 글을 읽어 `derived/`에 두고 `derivation`에 적습니다.
2. `service/apps/server/src/quarantine.ts`의 `screenContent`가 글 전체에서 비밀 값을 찾아 `content_finding`에 적습니다.
3. `indexRevision`이 낱말 색인에 넣습니다.

2가 3보다 먼저여야 합니다. 바꾸면 비밀 값이 든 글이 잠깐 검색에 나옵니다.

### 4. 펼치기

- 묶음 파일(zip): `service/apps/server/src/archive-step.ts`. 메모리에서 풀고 디스크에 풀지 않습니다. 암호가 걸린 것은 열지 않습니다.
- 메일: `service/apps/server/src/mail-step.ts`. 메일함(mbox)은 메일마다 자료 하나로 나누고, 첨부도 자료로 받습니다. `mail_message`에 머리를 적습니다.

안에서 나온 자료는 `service/packages/ingest/src/members.ts`의 `createMemberReceiver`로 받고, 다시 3부터 거칩니다.

### 5. 묶음 닫기

`finish_batch`가 남은 작업이 없어질 때까지 다시 보다가 묶음을 `done`으로 닫습니다. 같은 걸음에서 분류(`withClassification`)를 돌립니다. 분류가 실패해도 묶음은 닫힙니다.

### 6. 닫힌 뒤

영수증을 기다리게 하지 않으려고 묶음에 매지 않습니다. 정해진 시간만큼 하고, 남으면 다음 차례를 잇습니다.

| 작업 | 하는 일 | 자리 |
|---|---|---|
| `doc_kind_sync` | 문서의 갈래 나누기 | `service/apps/server/src/projects/docs/step.ts` |
| `drift_sync` | 문서에 적힌 이름과 코드 견주기 | `service/apps/server/src/drift/drift-step.ts` |
| `embed_sync` | 벡터 만들기(켰을 때만) | `service/apps/server/src/embedding/step.ts` |
| `text_sig_sync` | 거의 같은 글 찾기의 표지(한 번이라도 시작했을 때만) | `service/apps/server/src/embedding/sign-step.ts` |

## 실패하면

- 작업은 간격을 늘려 가며 다시 하고, 끝내 안 되면 `job`에 `failed`로 남습니다. 사람이나 설정을 기다리는 것은 `blocked`이고, 이것이 있으면 묶음을 닫지 않습니다.
- 읽는 사이에 바뀐 파일은 한 번 다시 읽습니다. 그래도 안 되면 `batch_entry`에 까닭이 남고 나머지는 계속합니다.
- 원본에서 사라진 자료는 `vanished_at`만 적습니다. 장부에서 지우지 않습니다.
- 서버를 끄거나 죽어도 됩니다. 다시 켜면 `service/apps/server/src/repair.ts`의 `reconcileDerived`가 없는 글과 색인을 찾아 채우고, 일꾼이 남은 작업을 잇습니다.
- `extract_blob`이 끝났는데 글이 없으면 결과의 `unrecoverable`을 봅니다. 원본이 없어졌거나 바뀐 것입니다.

## 되돌리기

`service/apps/server/src/retract.ts`가 묶음 되돌리기(`POST /api/v1/batches/:id/revert`)와 수집 경로 떼기(`POST /api/v1/sources/:id/detach`)를 맡습니다. 장부와 데이터 폴더만 고치고 원본 파일은 읽지도 않습니다.

- 색인에서 먼저 빼고 장부를 고칩니다. 도중에 끊기면 색인에 없는 쪽으로 남고, 다음에 켤 때 채워집니다.
- 판이 남지 않은 `item`은 줄을 지우지 않고 `deleted_at`을 적습니다. 같은 경로를 다시 받으면 되살아납니다.

## 고칠 때 함께 볼 곳

- 새 작업을 더할 때: 처리기를 `service/apps/server/src/worker-assembly.ts`에 끼우고, 겹쳐 넣지 않게 하는 `dedupeKey`와 묶음에 맬지(`batchId`)를 정합니다. 묶음에 매면 그 작업이 끝날 때까지 영수증이 닫히지 않습니다.
- 작업의 범위는 `withDefaultProject`가 정합니다. `PROJECT_JOB_KINDS`에 든 작업만 고른 프로젝트의 범위로 돌고, 나머지는 기본 프로젝트의 범위로 돕니다.
- 명령줄의 `ingest`는 제 묶음만 끝까지 돌린 뒤 뒤의 걸음을 마칩니다. 서버와 다르게 도는 곳이라 걸음을 더하면 둘 다 봅니다.
- 비밀 값의 규칙과 사람의 결정은 `guide/domain/rules.md`에 있습니다.
- 시험: `service/e2e/ingest-search.e2e.test.ts`, `service/e2e/resume.e2e.test.ts`, `service/e2e/repair.e2e.test.ts`

### 새 파일 형식을 더할 때

글을 읽는 처리기와 자료의 종류는 따로 정합니다. 처리기만 더하면 글은 검색에 나오지만, 문서로 보지 않아 어긋남과 이음에서 오류 없이 빠집니다.

| 정하는 것 | 자리 |
|---|---|
| 처리기의 등록 | `service/packages/extract/src/registry.ts`의 `DEFAULT_PROCESSORS` |
| 형식의 판별 | `service/packages/extract/src/detect.ts`의 `FormatId` |
| 자료의 종류 | `service/packages/ingest/src/item-kind.ts`. 저장소 밖은 `DOCUMENT_BY_EXT`, 저장소 안은 `DOC_EXT` |
| 어긋남과 이음에서 볼 문서 | `service/apps/server/src/drift/drift.ts`의 `DOC_KINDS`, `DOC_EXTENSIONS` |
| 이음의 코드 후보에서 뺄 문서 | `service/apps/server/src/projects/sections/find.ts`의 `DOC_FILE` |
| 시험 코드로 분류됐어도 문서로 셀 확장자 | `service/apps/server/src/projects/docs/read.ts`의 `RESCUED_EXTENSIONS` |
| 종류 묶음. 문서 갈래의 대상도 이것으로 정함 | `service/packages/queries/src/library/groups.ts` |
| 같은 문서의 버전으로 볼 확장자 | `service/packages/queries/src/library/versions.ts`의 `EXT_FAMILY` |
