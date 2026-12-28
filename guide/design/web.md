# 화면의 구조

> 읽을 때: 화면이 어떤 차례로 뜨는지, 주소와 메뉴와 조회가 어디서 정해지는지, 화면 코드를 어느 폴더에 둘지 알고 싶을 때.

화면은 서버의 `/api`만 부르는 React 앱입니다. 상태는 대부분 서버의 답(TanStack Query의 조회)이고, 전역 상태 저장소는 쓰지 않습니다. 요청의 약속은 `guide/api/overview.md`, 화면을 만들 때의 지침은 `guide/decided/ui.md`에 있습니다.

## 뜨는 차례

1. `web/src/main.tsx`가 `web/src/real/main.tsx`의 `startReal`을 부릅니다. 이 출처에 남은 Service Worker를 지우고, 지운 것이 있으면 한 번만 새로 고칩니다. 남은 일꾼이 `/api` 요청을 가로챌 수 있기 때문입니다.
2. `web/src/real/RealApp.tsx`가 해시 라우터를 만듭니다. 화면 주소는 `#/organize/items` 꼴이고, 서버는 화면 주소를 보지 못합니다.
3. `web/src/real/providers.tsx`의 `RealProviders`가 조회 설정, 다시 묻는 간격, 말풍선을 깔고 `installProjectHeader`로 `fetch`를 감쌉니다.
4. `web/src/real/shell/RealShell.tsx`가 왼쪽 메뉴와 위쪽 띠를 그리고, 서버가 꺼졌거나 잠겼으면 띠로 알립니다. 너비 768 아래에서는 메뉴를 위쪽 띠의 「메뉴」 단추로 엽니다.

## 폴더

| 자리 | 내용 |
|---|---|
| `web/src/real/pages/` | 화면. 큰 화면은 폴더 하나로 나눕니다 |
| `web/src/real/api/` | `/api/v1`의 형식 사본, 요청 함수, 조회 훅 |
| `web/src/real/shell/` | 모든 화면을 감싸는 틀 |
| `web/src/real/screens.ts` | 주소, 메뉴, 화면 부품의 연결, 주소를 만드는 함수 |
| `web/src/real/parts.tsx` | 여러 화면이 쓰는 작은 부품 |
| `web/src/real/guide/`, `web/src/real/starter/`, `web/src/real/project/`, `web/src/real/disk/` | 화면 부품이 아닌 것: 문장(`text.ts`), 계산, 브라우저에 기억하는 값 |
| `web/src/real/lib/` | 시각, 용량, 경로, 이름표 |
| `web/src/real/test/` | 시험용 응답과 `renderRealApp` |
| `web/src/api/`, `web/src/model/`, `web/src/demo/state.ts` | `/api` 조회의 형식과 요청 함수. 서버가 사본을 갖고 있습니다 |
| `web/src/screens/registry.ts` | 화면 번호, 이름, 주소의 등록부 |
| `web/src/components/ui/` | shadcn 부품. 한국어로 고친 글이 들어 있어 다시 내려받으면 사라집니다 |

`web/src/api/`와 `web/src/real/api/`가 나뉜 까닭은 원본의 방향이 반대라서입니다. 앞의 것은 화면이 원본이고 서버가 사본을 뜹니다. 뒤의 것은 서버의 zod 스키마가 원본이고 화면이 손으로 옮깁니다. `web/src/api/`에 파일을 더하면 사본 비교가 차이로 셉니다.

`web/src/api/`의 훅(`use…`)은 화면에서 쓰지 않습니다. 조회 설정이 다른 `web/src/app/query-client.ts`를 물고 있습니다. `web/src/real`은 요청 함수(`fetchItems` 등)와 조회 열쇠(`itemKeys` 등)만 가져와 자기 훅을 만듭니다.

## 주소와 메뉴

`web/src/real/screens.ts` 한 파일에서 정합니다.

| 이름 | 역할 |
|---|---|
| `REAL_SCREENS` | 등록부에 있는 화면 번호(`S10` 등)를 실제 화면에 잇습니다 |
| `REAL_REDIRECTS` | 등록부의 화면을 다른 주소로 넘깁니다 |
| `REAL_PATHS` | 앱이 쓰는 주소의 상수 |
| `REAL_EXTRA_SCREENS` | 등록부에 없는 주소의 화면 |
| `REAL_MENU` | 왼쪽 메뉴의 묶음과 차례 |
| `realGoto` | 서버가 홈 응답에 적어 보낸 화면 주소를 이 앱에서 갈 수 있는 주소로 바꿉니다. 갈 곳이 없으면 `null` |

`REAL_MENU`를 고칠 때:

- 묶음을 더하거나 이름과 차례를 바꾸면 `web/src/real/shell/routes.test.tsx`의 묶음 이름 목록도 고칩니다. 있는 묶음에 항목을 더할 때는 고치지 않아도 됩니다.
- 묶음의 번호(`step`)는 홈의 길 지도(`web/src/real/guide/text.ts`의 `PLACES`)와 같은 차례입니다. 길 지도에 없는 새 묶음에는 붙이지 않습니다.
- 처음에 펴 두는 묶음은 `web/src/real/shell/RealMenu.tsx`의 `OPEN_STEPS`가 정합니다. 접힌 묶음의 화면으로 옮겨 가면 그 묶음이 펴집니다.
- 메뉴는 딱 그 주소에서만 켜집니다. 아래 주소에서도 켜려면 항목에 `end: false`를 줍니다.

`web/src/real/routes.tsx`는 이 표에서 라우트를 만들기만 합니다. 등록부에는 있지만 이을 화면이 없는 주소는 `NotYet` 화면이 받습니다. 화면마다 따로 싣도록(`lazy`) 되어 있어, 등록할 때는 `() => import(...)` 꼴로 적습니다.

링크는 `itemPath`, `projectPath`, `batchPath` 같은 함수로 만듭니다. 주소에는 서버가 지은 번호만 싣고 파일 경로나 이름은 싣지 않습니다. 주소는 방문 기록에 남습니다. 미리 보기의 `scope`(파일 하나를 넣었을 때의 상대 경로)와 찾기의 `q`는 지금 있는 예외입니다.

「프로젝트」의 탭은 주소 하나(`/organize/projects/:projectId/:tab?`)로 받습니다. 탭마다 따로 등록하면 탭을 옮길 때 화면이 통째로 새로 그려집니다.

## 조회와 다시 받기

- 설정은 `web/src/real/query-client.ts`에 있습니다. 5초 동안 새것으로 보고, 실패한 요청을 저절로 다시 보내지 않습니다. 오류를 곧바로 보이기 위해서입니다.
- 조회 열쇠는 영역마다 `driftKeys`, `mailKeys`, `projectKeys` 같은 객체로 모아 둡니다. 첫 마디는 `'real'`입니다. 예외는 `web/src/api/`의 열쇠를 그대로 쓰는 조회입니다.
- 바꾸는 요청의 훅은 끝난 뒤 **영향을 받는 조회를 모두** `invalidateQueries`로 낡게 합니다. 분류를 바꾸면 카테고리뿐 아니라 자료 목록, 홈, 찾기도 달라집니다. 본보기는 `web/src/real/api/classify.ts`의 `useRefresh`입니다. 빠뜨리면 화면마다 수가 다르게 보입니다.
- 진행은 `useServerStatus` 하나가 `GET /api/v1/status`를 되풀이해 물어 압니다. 움직이는 묶음이 있으면 직전 응답 시간의 3배(1~5초), 없으면 10초마다입니다. 묶음이 끝난 것을 알아채면 딸린 조회를 낡게 합니다. 화면마다 따로 타이머를 돌리지 않습니다.
- 오래 걸리는 일은 서버가 조금씩 하고 남은 수를 답합니다. 화면은 남은 것이 없을 때까지 부르고, 나아가지 못하면 멈춥니다. 본보기는 `useDriftAutoSync`입니다.
- 묶음이 멈췄는지는 `jobs.active`가 0인 답이 `STALL_ANSWERS`번 이어졌는지로 봅니다. `jobs.total`과 `jobs.done`은 작업이 되풀이해 들어가 불어나므로 진행으로 쓰지 않습니다.

기준 수와 간격은 `web/src/real/constants.ts`에 모여 있습니다.

## 고른 프로젝트

`web/src/real/api/classify.ts`가 갖고 있습니다.

- `installProjectHeader`가 감싼 `fetch`가 이 앱의 `/api/` 요청마다 `X-Project`를 싣습니다. 요청 함수에서 따로 적지 않습니다.
- 고른 값은 브라우저의 `localStorage`에 남습니다. 다시 열었을 때는 서버의 프로젝트 목록에 있는지 본 뒤에만 싣습니다. 없는 프로젝트를 실으면 모든 요청이 404가 됩니다.
- 바꿀 때는 `useSwitchProject`를 씁니다. 모든 조회를 낡게 해야 하기 때문입니다.
- 요청 하나만 다른 프로젝트로 보낼 때는 `inProject`로 감쌉니다. 감싼 함수 안에서 곧바로 나가는 첫 요청에만 닿습니다. `await` 뒤의 요청에는 닿지 않으므로 요청마다 감쌉니다. 받은 답은 공용 조회 열쇠에 담지 않습니다.

모듈 변수라서 시험 사이에도 남습니다. 시험에서 `setActiveProject`를 불렀으면 `afterEach`에서 `setActiveProject(null)`로 되돌립니다.

## 브라우저에 적어 두는 것

하다 만 일을 이어 가려고 몇 가지를 브라우저에 적어 둡니다. 서버는 이 값을 모릅니다.

| 자리 | 무엇 |
|---|---|
| `web/src/real/starter/memory.ts` | 시작하기의 하다 만 것과 끝낸 것 |
| `web/src/real/pages/survey/walk-memory.ts` | 여러 곳을 한 번에 살펴보는 묶음 |
| `web/src/real/guide/memory.ts` | 홈의 길 지도에 켠 표시 |
| `web/src/real/disk/selection.ts` | 디스크 정리에서 고른 것. 탭을 닫으면 사라집니다 |
| `web/src/real/shell/theme.ts` | 밝은 화면과 어두운 화면 가운데 고른 것. 처음은 밝은 화면입니다 |

앞의 셋에는 번호와 수만 적고 경로, 파일 이름은 적지 않습니다. 프로젝트 이름은 만들기 전까지만 적습니다. 저장이 막힌 브라우저에서도 화면이 돌도록 읽기와 쓰기의 실패를 삼킵니다. 칸을 더할 때는 옛 값에 그 칸이 없는 경우를 기본값으로 읽습니다. 그러지 않으면 하다 만 일을 버리게 됩니다.

## 빌드와 개발 서버

- `npm run build:real`은 `web/dist-real`을 만듭니다. `ragdb serve`가 이 폴더를 그대로 내보내므로, 서버가 떠 있으면 빌드하는 순간 쓰고 있는 화면이 바뀝니다. `npm run build`와 `npm run check`도 같은 폴더에 씁니다.
- 개발 서버의 설정은 `web/vite.real-server.ts`의 `realServer`입니다. `127.0.0.1:5174`에만 뜨고 `/api`를 `RAGDB_API_PORT`(없으면 5273)로 넘깁니다. 바깥에 열기, CORS 켜기, Origin 지우기를 하지 않습니다. 서버의 Origin 검사를 무르게 만들기 때문이고, `web/src/test/real-dev-server.test.ts`가 값을 지킵니다.
