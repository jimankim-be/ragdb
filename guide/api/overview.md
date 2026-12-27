# HTTP 요청의 약속

> 읽을 때: 요청을 부르거나 더하거나 고칠 때, 오류 번호의 뜻을 알고 싶을 때, 화면에서 표까지 요청 하나를 따라가고 싶을 때.

요청의 전체 목록은 `guide/api/routes.md`에 있습니다. 여기에는 모든 요청에 걸리는 약속만 적습니다.

## 두 갈래

| 갈래 | 하는 일 | 형식의 원본 | 모르는 조건 |
|---|---|---|---|
| `/api/*` | 화면의 조회. 모두 GET | 화면의 `web/src/api/`, `web/src/model/` | 버립니다 |
| `/api/v1/*` | 그 밖의 모든 요청 | 서버의 zod 스키마 `service/packages/contract/src/v1/` | 받는 스키마가 `.strict()`라 400입니다 |

새 요청은 `/api/v1` 아래에 둡니다. `/api/*`는 `service/apps/server/src/routes/compat/index.ts` 하나에 모여 있고 늘리지 않습니다. 이 안에는 형식만 맞춘 빈 답을 내는 요청도 있습니다(`questions`, `categories`, `datasets` 등). 값이 필요하면 같은 일을 하는 `/api/v1` 요청을 씁니다.

`GET /api/items`의 `q`는 제목, 파일 이름, 경로만 봅니다. 본문은 `GET /api/v1/search`가 찾습니다.

## 성공과 실패

- 성공은 늘 JSON 본문입니다. 204를 쓰지 않습니다. 화면의 요청 함수가 JSON이 아닌 답을 오류로 보기 때문입니다.
- 실패도 JSON이고 `{ message }` 하나입니다. 화면은 이 문장을 그대로 보이므로 사용자가 읽을 한국어로 적습니다. 갈래를 나누는 코드 값은 없습니다. 화면은 상태 번호만 보고, 문장을 풀어 읽지 않습니다.

| 번호 | 뜻 | 내는 곳 |
|---|---|---|
| 400 | 받은 값이 틀림, 모르는 칸, 본문이 JSON이 아님 | `parseInput`, `service/apps/server/src/security.ts` |
| 401 | 잠겨 있음 | `service/apps/server/src/lock.ts` |
| 403 | Host나 Origin이 틀림 | `service/apps/server/src/security.ts` |
| 404 | 없는 주소, 가리킨 것이 없거나 이 범위에서 볼 수 없음 | `notFound`, 범위 정하기 |
| 409 | 지금 상태에서는 할 수 없음, 포트가 막힘을 냄 | `RagdbError`의 `conflict`, `unwrap` |
| 500 | 그 밖의 오류, 응답이 스키마와 다름 | `service/apps/server/src/app.ts`, `checkOutput` |

라우트는 `RagdbError`를 던지기만 합니다. 번호로 옮기는 것은 `httpStatusOf`와 `service/apps/server/src/app.ts`의 오류 처리기입니다. `invalid_input`, `not_found`, `conflict`가 아닌 갈래는 모두 500입니다. `RagdbError`의 문장은 500이어도 그대로 나가므로 비밀 값이나 자료의 본문을 넣지 않습니다. 다른 예외는 '서버 안에서 오류가 났습니다.'로 바뀝니다.

볼 수 없는 자료는 403이 아니라 404입니다. 404를 받았다고 자료가 없는 것은 아니니, 고른 프로젝트에 이어진 자료인지부터 봅니다.

## 요청이 지나는 차례

1. **Host와 Origin 검사** `registerSecurity`. Host는 `127.0.0.1`이나 `localhost`이고 포트가 서버의 포트와 같아야 합니다. Origin이 있으면 서버 자신이거나 `--allow-origin`으로 허용한 출처여야 합니다. 읽기 요청도 같습니다.
2. **본문 형식**. 쓰기 요청의 본문은 `application/json`만 받습니다. 다른 사이트의 양식이 사전 확인 없이 보낼 수 있는 형식을 막습니다.
3. **잠금** `registerLock`. `/api/` 아래의 요청에 쿠키나 `Authorization: Bearer <열쇠>`가 있어야 합니다.
4. **라우트**. 범위 정하기(`scopeOf`) → 받은 값 검사(`parseInput`) → 서비스나 조회 부르기 → 내보낼 값 검사(`checkOutput`).

잠금은 주소가 `/api/`로 시작하는지로 걸립니다. 다른 자리에 라우트를 만들면 잠기지 않습니다.

### 잠금

- 열쇠는 데이터 폴더의 `access-key` 파일에 있습니다. 장부, 응답, 기록에는 싣지 않습니다.
- `ragdb serve`가 창에 적는 주소 `/api/v1/unlock?key=…`를 열면 쿠키가 심깁니다. 화면에서 붙여 넣으면 `POST /api/v1/unlock`을 부릅니다. 쿠키에는 열쇠가 아니라 열쇠로 만든 값이 들어갑니다.
- 쿠키 이름에 포트가 들어 있습니다(`ragdb_access_<포트>`). 서버를 둘 띄워도 서로 덮지 않습니다.
- 잠금 없이 답하는 것은 `/api/v1/unlock`과 `GET /api/v1/lock`뿐입니다.
- 쿠키는 포트를 가리지 않아 이 PC의 다른 포트에 뜬 화면도 실어 보낼 수 있습니다. 그것을 막는 것이 Origin 검사이므로 두 검사는 함께 있어야 합니다.
- `buildApp`에 `lock`을 주지 않은 시험용 앱은 잠기지 않습니다. 잠금을 보려는 시험이면 직접 줍니다.

## 범위

요청마다 `Scope`(작업 공간, 프로젝트, 사람)를 정합니다.

| 머리글 | 없으면 | 없는 것을 가리키면 |
|---|---|---|
| `X-Workspace` | 처음 만든 작업 공간 | 404 |
| `X-Project` | 기본 프로젝트 | 404 |

- 주소에 프로젝트가 있는 요청(`GET /api/v1/projects/:id/overview` 등)은 머리글이 아니라 **주소의 프로젝트**로 범위를 정합니다. 본보기는 `service/apps/server/src/routes/v1/projects.ts`의 `projectScope`입니다. 머리글을 쓰면 위쪽 띠에서 고른 프로젝트의 자료가 섞입니다.
- 작업 공간 전체가 필요하면 `withProject(scope, null)`로 명시합니다. 이때도 다른 사람의 비공개 자료는 나오지 않습니다.
- 화면은 고른 프로젝트를 모든 `/api/` 요청에 저절로 싣습니다. 자세한 것은 `guide/design/web.md`에 있습니다.

## 받는 값과 내는 값

- `parseInput`은 zod의 문제를 한국어 문장으로 옮깁니다. 스키마에 한국어 메시지를 달아 두면 그 말을 그대로 씁니다.
- `checkOutput`은 스키마에 없는 칸을 **조용히 뺍니다**. 서비스에서 값을 더했는데 화면에 오지 않으면 응답 스키마부터 봅니다.
- `service/apps/server/src/routes/v1/classify.ts`, `service/apps/server/src/routes/v1/library.ts`, `service/apps/server/src/routes/v1/datasets.ts`에는 `checkOutput`이 없습니다. 새 라우트의 본보기로 쓰지 않습니다. 본보기는 `service/apps/server/src/routes/v1/repos.ts`입니다. `unwrap`은 이 파일처럼 `service/apps/server/src/routes/context.ts`에서 가져옵니다. `@ragdb/core`의 것은 막힘을 409가 아니라 500으로 냅니다.
- 폴더 경로는 이 PC의 절대 경로만 받습니다. `\\서버\공유` 꼴은 확인하려고 만지는 것만으로 다른 컴퓨터에 접속하게 되므로, 파일 시스템에 닿기 전에 400으로 거절합니다(`isNetworkPath`).
- 디스크 비우기 요청은 경로를 받지 않고 서버가 지은 번호만 받습니다. 받는 스키마에 `path`가 생기면 `service/scripts/rules.test.ts`가 실패합니다.
- 오래 걸리는 일은 요청 안에서 끝내지 않습니다. 받기는 훑기까지만 하고 나머지를 작업 대기열에 맡기며, 진행은 `GET /api/v1/status`로 봅니다.

## 형식의 원본과 사본

| 형식 | 원본 | 사본 | 어긋남을 잡는 것 |
|---|---|---|---|
| `/api/v1/*` | `service/packages/contract/src/v1/` | `web/src/real/api/` (손으로 옮김) | **없음** |
| `/api/*`와 제품 형식 | `web/src/model/`, `web/src/api/`, `web/src/demo/state.ts` | `service/packages/contract/web-snapshot/`, `service/packages/contract/src/views/` | `npm run contract:check`, `npm run contract:test` |

첫째 줄은 형식 검사도 시험도 잡지 못합니다. 화면의 시험은 응답을 손으로 지어 주기 때문입니다. 한쪽을 바꾸면 같은 작업에서 다른 쪽과 `web/src/real/test/`의 시험용 응답을 함께 고칩니다.

둘째 줄의 두 명령은 `service`에서 돌리고, `npm run check`에는 들어 있지 않습니다. 형식을 바꿨을 때 사본을 맞추는 차례는 `service/packages/contract/README.md`에 있습니다.

## 요청 하나를 따라가기

아는 이름으로 찾아 들어갑니다. 주소를 알면 저장소에서 주소를 그대로 찾습니다. 화면 쪽 요청 함수는 `/api`를 뺀 꼴(`/v1/search`)로 적으므로 두 꼴로 찾습니다.

**읽기: 찾기 화면에서 낱말로 찾기**

| 걸음 | 자리 | 이름 |
|---|---|---|
| 화면 | `web/src/real/pages/Search.tsx` | `Search` |
| 훅 | `web/src/real/api/hooks.ts` | `useSearch` |
| 요청 함수 | `web/src/real/api/v1.ts` | `searchText` |
| 라우트 | `service/apps/server/src/routes/v1/index.ts` | `GET /api/v1/search` |
| 서비스 | `service/packages/search/src/index.ts` | `createSearchIndex`가 돌려주는 `search` |
| 표 | `service/packages/search/src/search-db.ts` | `search.db`의 `search_fts`, `search_unit` |
| 한 번 더 거르기 | `service/packages/store/src/visible-items.ts` | 장부의 `item`을 보는 `bodyVisibleItems` |

색인은 후보를 낼 뿐이고, 보여도 되는지는 장부에 다시 묻습니다. 색인을 만든 뒤에 자료가 격리되거나 프로젝트에서 빠질 수 있기 때문입니다.

**쓰기: 문서 어긋남에서 이름 하나 무시하기**

| 걸음 | 자리 | 이름 |
|---|---|---|
| 화면 | `web/src/real/pages/Drift.tsx` | `Drift` |
| 훅 | `web/src/real/api/drift.ts` | `useDriftIgnore`. 끝나면 `driftKeys.all`을 낡게 합니다 |
| 라우트 | `service/apps/server/src/routes/v1/drift.ts` | `POST /api/v1/drift/ignore` |
| 스키마 | `service/packages/contract/src/v1/drift.ts` | `DriftIgnoreBody`, `DriftIgnoreResponse` |
| 서비스 | `service/apps/server/src/drift/drift.ts` | `createDrift`가 돌려주는 `ignore` |
| 표 | `service/packages/store/src/schema-drift.ts` | `drift_ignore` |

라우트에서 서비스가 보이지 않으면 등록 함수(`registerDriftRoutes` 등)의 첫머리를 봅니다. 서비스는 거기서 `create…`로 만들거나 `ctx.services`에서 꺼냅니다. `ctx.services`의 부품은 `service/apps/server/src/main.ts`의 `assembleServices`가 채웁니다.

요청이 끝난 뒤 이어지는 일은 라우트에 보이지 않습니다. 작업 대기열의 일꾼이 하고, 그 걸음은 `service/apps/server/src/pipeline.ts`와 `service/apps/server/src/worker-assembly.ts`에 있습니다.
