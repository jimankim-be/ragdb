# 코드 컨벤션

> 읽을 때: 코드를 쓰거나 고치거나 검토할 때. 이름, 오류, 조회와 쓰기, 시험, 이주의 규칙과 그것을 잡아 주는 검사를 알고 싶을 때.

규칙마다 어기면 생기는 일과 잡아 주는 검사를 적었습니다. '없음'이라고 적힌 것은 검토하는 사람이 봐야 합니다.

## 한눈에

| 규칙 | 잡아 주는 것 |
|---|---|
| 꾸러미의 의존 방향, `.ts` 확장자, 시험 도우미를 제품에 들이지 않기 | `service/scripts/rules.test.ts` |
| `better-sqlite3`와 `child_process`를 쓰는 파일의 목록 | `service/scripts/rules.test.ts` |
| 디스크 정리가 부르는 파일 시스템 함수의 목록 | `service/scripts/rules.test.ts` |
| `enum`, `namespace`, 생성자 매개변수 속성을 쓰지 않기 | 형식 검사(`erasableSyntaxOnly`) |
| 형식만 가져올 때 `import type` | 형식 검사(`verbatimModuleSyntax`) |
| 쓰지 않는 변수와 인자 | 형식 검사(`noUnusedLocals`, `noUnusedParameters`) |
| 표 목록과 실제 장부가 같음 | `service/packages/store/src/schema.test.ts` |
| `web/src/real`이 바깥을 `@/`로만 가져오기 | `web/src/real/mix-guard.test.ts` |
| 훅의 규칙 | 린트(`react/rules-of-hooks`) |
| 조회가 `visibleItems`, `bodyVisibleItems`에서 시작하기 | **없음** |
| 모든 질의에 `workspace_id` 걸기 | **없음** |
| `/api/v1`의 서버 스키마와 화면의 사본이 같음(`guide/api/overview.md`) | **없음** |
| 밖으로 보내기 전에 전송 관문 거치기 | **없음** |

`service/scripts/rules.test.ts`가 깨지면 허용 목록을 늘리기 전에 왜 그 목록이 있는지부터 봅니다. 목록 자체가 안전 규칙입니다. `npm run check:pkg`는 이 시험을 돌리지 않습니다.

## 언어와 모양

- 서버는 빌드 없이 Node가 `.ts`를 그대로 돌립니다. 형식을 지우기만 해도 도는 문법만 쓸 수 있고, 상대 가져오기에 `.ts`를 적습니다. 화면은 확장자를 적지 않습니다.
- 정해진 값의 모음은 `as const` 배열이나 객체로 두고 형식을 뽑습니다(`ERROR_KINDS`, `ErrorKind`).
- 세미콜론 없이 작은따옴표를 씁니다. 모양을 맞춰 주는 도구는 없으니 옆 코드를 따르고, 고치지 않는 줄의 모양은 바꾸지 않습니다.
- 내보내기에는 이름을 붙입니다. `export default`는 쓰지 않습니다.
- `any` 대신 `unknown`으로 받고 좁힙니다.
- 의존성을 더하지 않는 것이 기본입니다. 필요하면 무엇 때문에 필요한지 사람에게 먼저 묻습니다.

## 이름

| 무엇 | 꼴 | 예 |
|---|---|---|
| 서버의 파일, 화면의 계산과 글 | `kebab-case.ts` | `visible-items.ts` |
| 화면 부품의 파일 | `PascalCase.tsx` | `DatasetDetail.tsx` |
| 부품을 만드는 함수 | `create…` | `createDrift` |
| 라우트 등록 | `register…Routes` | `registerDriftRoutes` |
| zod 스키마와 그 형식 | 같은 이름 | `DriftIgnoreBody` |
| 요청 스키마 | `…Query`, `…Body`, `…Param`, `…Response` | `SearchQuery` |
| 표와 칸 | `snake_case` | `drift_ignore.name_key` |
| 응답의 칸 | `camelCase` | `nameKey` |
| 조회 열쇠 | `…Keys` | `driftKeys` |
| ID | `<접두어>_<소문자 ULID>` | `itm_…`, `prj_…` |

ID의 접두어는 `service/packages/contract/src/ids.ts`의 `ID_PREFIX`에 있고, 새 종류는 여기에 더합니다. 여기에 없이 쓰는 자리에서 짓는 것도 있습니다: 카테고리 `cat_`와 질문 `q_`(`service/apps/server/src/classify/engine.ts`), 전송 기록 `egr_`(`service/apps/server/src/egress.ts`), LLM 결과 `llm_`(`service/apps/server/src/llm/service.ts`), 드라이브 `drv_`(`service/packages/ingest/src/disk/drives.ts`). `drv_`는 `ID_PREFIX`의 `derivation`(읽어 낸 글)과 접두어가 같으니, 어느 쪽인지는 쓰인 자리로 가립니다.

## 주석과 글

- 주석, 시험 이름, 오류 문장은 한국어입니다. 서버의 주석은 '합니다', 화면의 주석은 '한다'로 맺습니다. 옆 줄을 따릅니다.
- 파일 머리의 주석에는 그 파일이 맡은 일과 맡지 않는 일을 적습니다. 라우트 파일은 다루는 주소의 목록을 적습니다. 주소를 바꾸면 이 목록도 고칩니다.
- 코드가 하는 일이 아니라 **그렇게 하는 까닭**과 지켜야 할 약속을 적습니다. 다짐("실제로 동작함")이나 작업의 사정("이번에 바꿈")은 적지 않습니다.
- 사용자가 볼 문장은 `guide/decided/ui.md`를 따릅니다. 낱말은 `guide/terms/terms.md`에 맞춥니다.
- 예시와 시험 자료는 지어낸 도서관 대출 관리와 `.example` 주소로 씁니다. 실제 이름, 경로, 열쇠를 적지 않습니다.

## 조회

- 쓰임새 함수의 첫 인자는 `Scope`이고, 모든 질의에 `workspace_id`를 겁니다.
- 자료를 내보이는 조회는 `visibleItems`에서, **본문을 내보이거나 밖으로 보내는 조회는 `bodyVisibleItems`에서** 시작합니다. 둘 다 `service/packages/store/src/visible-items.ts`에 있습니다. 비밀 의심, 격리, 뺀 자료는 뒤의 것만 거릅니다. 앞의 것으로 본문을 내보이면 비밀 값이 나갑니다.
- 색인이나 벡터에서 찾은 것도 내보이기 직전에 장부로 한 번 더 거릅니다. 색인은 만든 때의 상태입니다.
- 밀리초 시각, 바이트 크기, `count`와 `sum`의 결과는 `num()`이나 `numOrNull()`을 거칩니다.
- ID가 많은 `in (…)` 질의는 나눠서 보냅니다. `filterBodyVisibleItemIds`는 스스로 나눕니다.

## 쓰기

- 장부 쓰기는 `store.write(async (trx) => …)`로 합니다. 안에서는 `trx`만 씁니다. `store.db`를 부르면 연결 하나를 서로 기다려 멈춥니다.
- 넘긴 함수는 다시 불릴 수 있습니다. 파일 읽기, 해시 계산, 네트워크는 밖에서 하고, 트랜잭션은 짧게 씁니다.
- 안에서 `store.write`를 또 부르면 같은 `trx`를 이어 씁니다. 서비스 함수를 겹쳐 불러도 됩니다.

## 오류

- 포트는 예상할 수 있는 실패를 던지지 않고 `ok`, `blocked`, `failed`로 돌려줍니다. `blocked`는 부품이나 능력이 없어 지금은 할 수 없다는 뜻이고, 부른 쪽은 그 걸음만 막힘으로 적고 나머지를 계속합니다.
- 라우트에서는 `service/apps/server/src/routes/context.ts`의 `unwrap`을 씁니다. 막힘을 409로 냅니다. `@ragdb/core`의 `unwrap`은 막힘을 500으로 내므로, 반드시 되어야 하는 자리와 시험에서만 씁니다.
- 그 밖의 자리는 `RagdbError(갈래, 문장)`을 던집니다. 갈래와 번호의 관계는 `guide/api/overview.md`에 있습니다.
- 실패를 0이나 빈 목록으로 바꾸지 않습니다. 모르는 것은 `null`로 돌려주고 화면이 '모름'으로 보입니다.

## 시각과 ID

- `Date.now()`와 `newId()`를 직접 부르지 않고 넘겨받은 `clock`과 `ids`를 씁니다. 시험이 고정한 시계와 번호로 돌기 때문입니다. 걸린 시간을 재는 마감 계산은 예외입니다.
- 장부에는 UTC 밀리초 정수로 적습니다. `/api` 조회는 `toIsoDateTimeKst`의 `+09:00` 표기, `/api/v1`은 ISO 글자열로 내보냅니다. 화면은 `formatWhen`으로 읽습니다. `formatDateTime`은 글자를 잘라 쓰므로 `Z`로 끝나는 시각에 쓰면 틀린 시각이 됩니다.

## 부품 잇기

- 서버와 명령줄은 `service/apps/server/src/main.ts`의 `assembleServices`로, 일꾼 스레드는 `service/apps/server/src/worker-assembly.ts`로 따로 조립합니다. 앞의 것에 더한 부품은 일꾼에 저절로 들어가지 않습니다.
- 일꾼의 뒷걸음(읽기, 색인, 분류, 어긋남)은 고른 프로젝트가 아니라 기본 프로젝트의 범위로 돕니다. 고른 프로젝트로 좁히면 다른 프로젝트의 남은 일을 건너뜁니다.
- 새 기능은 `service/packages/queries/src/library/features.ts`의 `REGISTRY`에 등급(`none`, `local`, `llm`)을 적습니다. 화면의 「기능 등급」이 이 목록입니다.

## 화면의 코드

- `web/src/real` 밖의 것은 상대 경로가 아니라 `@/`로 가져옵니다. `@/app/`과 `@/test/`는 가져오지 못하고(시험 파일의 `@/test/server`는 예외), `@/demo/state`는 형식만 가져옵니다.
- 오류 문장은 `ErrorNote`나 `realErrorText`로 냅니다. `web/src/api/client.ts`의 `errorText`는 개발자용 문장을 낼 수 있어 쓰지 않습니다.
- 서버 응답에 새로 더한 칸은 화면 사본에서 없을 수 있는 값으로 두면, 다시 켜지 않은 서버와도 돕니다.
- 폴더에 `text.ts`가 있는 화면(시작하기, 프로젝트, 디스크 정리, 길 안내, 살펴보기)은 문장을 거기에 둡니다.

## 시험

- 시험 파일은 대상 옆에 `*.test.ts`로 둡니다. 이름은 확인하는 사실을 한 문장으로 적습니다.
- 서버의 장부 시험은 `@ragdb/store/testing`의 `openTestStore`와 `seed`로 합니다. 임시 폴더, 고정 시계, 고정 ID가 함께 옵니다. 끝나면 `cleanup()`을 부릅니다.
- 요청 시험은 포트를 열지 않고 `buildApp`과 `app.inject`로 합니다.
- 서버를 만드는 시험은 디스크 정리가 실제 드라이브를 읽지 않게 `createFencedServer`를 쓰거나 `listDrives`를 덮어씁니다.
- 지우기 시험은 `createDiskSandbox`와 `createFakeRecycleBin`으로만 합니다. 시험 러너 밖에서 울타리(`RAGDB_SURVEY_SANDBOX`) 없이 비우기를 부르면 진짜로 지웁니다.
- 본문을 내보이는 기능에는 비밀 의심과 격리 자료가 나오지 않는 시험을 넣습니다.
- 시간을 재는 시험은 `*-scale.test.ts`로 이름 짓습니다. 전체 점검이 따로 떼어 한 파일씩 돌립니다.
- 화면 시험은 `renderRealApp(주소, 처리기)`로 앱 전체를 그립니다. 응답을 주지 않은 요청은 500이 되고, 어느 요청인지가 화면의 오류에 나옵니다.
- 화면 시험은 배치, 좁은 창, 스크롤을 재지 못합니다. 배치를 바꿨으면 브라우저로 봅니다.
- `service/fixtures/`는 만들어지는 것입니다. `service/packages/testkit/src/fixtures/spec.ts`를 고치고 `npm run fixtures`를 돌립니다.

## 이주

- 이미 있는 이주 파일은 고치지 않습니다. 쓰고 있는 장부에는 이미 적용돼 있어, 고친 내용이 그 장부에만 빠집니다. 되돌리는 이주도 없습니다.
- 다음 번호로 새 파일을 만들어 `service/packages/store/src/migrate.ts`의 `MIGRATIONS` 맨 뒤에 더합니다. 0003과 0005가 빈 것은 정상입니다.
- `service/packages/store/src/schema.ts`의 `Database`와 `LEDGER_TABLES`를 함께 맞춥니다.
- 이주는 장부를 쓰기로 열 때마다 돕니다. `items`나 `search`처럼 읽기만 할 것 같은 명령도 장부를 새 꼴로 바꿉니다. 이주를 등록한 코드는 임시 `RAGDB_HOME`으로만 돌립니다.
- 밀리초 시각과 바이트 크기의 칸은 `bigint`로 만듭니다.
- 묶음 되돌리기(`service/apps/server/src/retract.ts`)는 자료의 판, 내용, 작업의 줄을 지웁니다. `item_revision`, `blob`, `job`을 가리키는 외래 열쇠를 걸면 되돌리기가 막히므로, 걸지 않거나 되돌리기에서 함께 지웁니다.
- 만드는 차례와 함께 고칠 시험은 `.claude/skills/add-migration/SKILL.md`에 있습니다.
