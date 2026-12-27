# ragdb-web

자료 정리 도우미의 화면입니다. 이 PC에서 도는 서버([service](../service/README.md))의 `/api`를 불러 자료를 넣고, 찾고, 정리합니다. React, TypeScript, Vite, Tailwind CSS로 만들었습니다.

Node.js 22.17 이상이 필요합니다. 먼저 의존성을 설치합니다.

```powershell
npm ci
```

## 빌드해서 쓰기

```powershell
npm run build:real
```

`dist-real` 폴더에 화면이 만들어집니다. `ragdb serve`가 이 폴더를 그대로 내보내므로, 서버를 띄우고 `http://127.0.0.1:5273`을 열면 됩니다. 서버를 띄운 채 다시 빌드했으면 브라우저를 새로 고칩니다.

## 고치면서 보기

창을 두 개 엽니다.

```powershell
# 창 1: 서버. 화면 개발 서버의 주소를 허용합니다
cd service
npm run serve:web

# 창 2: 화면 개발 서버
cd web
npm run dev
```

`http://127.0.0.1:5174`를 엽니다. 화면 개발 서버는 `/api` 요청을 `127.0.0.1:5273`으로 넘깁니다. 서버를 다른 포트에 띄웠으면 `RAGDB_API_PORT`에 그 번호를 적습니다.

```powershell
$env:RAGDB_API_PORT = "5277"
npm run dev
```

개발 서버의 설정은 `vite.real-server.ts`에 있습니다. 이 PC에만 열고, CORS는 끕니다.

## 폴더 구조

| 자리 | 내용 |
|---|---|
| `src/main.tsx` | 시작점 |
| `src/real/pages` | 화면. 큰 화면은 폴더로 나눕니다(`survey`, `project`, `starter`, `classify`, `embedding`, `disk`) |
| `src/real/shell` | 왼쪽 메뉴, 위쪽 띠, 서버 연결 알림 |
| `src/real/screens.ts` | 화면 주소, 메뉴, 화면 부품의 연결 |
| `src/real/api` | `/api/v1` 요청 함수와 조회 훅 |
| `src/real/guide`, `starter`, `project`, `disk` | 여러 화면이 함께 쓰는 글과 계산 |
| `src/real/test` | 시험용 응답과 `renderRealApp` |
| `src/screens/registry.ts` | 화면 번호, 이름, 주소의 등록부 |
| `src/api`, `src/model`, `src/demo/state.ts` | 서버와 함께 쓰는 응답 형식과 조회 훅 |
| `src/components/ui` | shadcn 부품 |

`src/api`, `src/model`, `src/demo/state.ts`는 `service/packages/contract/web-snapshot`에 같은 사본이 있습니다. 고쳤으면 `service`에서 `npm run contract:snapshot`으로 사본을 새로 뜹니다. `/api/v1`의 형식은 `service/packages/contract/src/v1`이 원본이고, `src/real/api`에는 같은 모양을 손으로 옮겨 적습니다.

## 화면 하나 더하기

1. `src/real/api`에 요청 함수와 훅을 더합니다. 응답 형식은 서버의 zod 스키마와 맞춥니다.
2. `src/real/pages`에 화면 부품을 만듭니다. `src/real/parts.tsx`의 `Page`, `Section`, `Loading`, `ErrorNote`로 틀을 잡습니다.
3. `src/real/screens.ts`의 `REAL_PATHS`에 주소를, `REAL_EXTRA_SCREENS`에 화면 부품을 적습니다. `src/screens/registry.ts`에 이미 있는 화면이면 `REAL_SCREENS`에 번호로 잇습니다.
4. 메뉴에 보일 화면이면 같은 파일의 `REAL_MENU`에 한 줄 더합니다.
5. 화면 옆에 `*.test.tsx`를 만듭니다. `renderRealApp(주소, 처리기)`로 앱 전체를 그리고, 응답은 시험마다 직접 줍니다.

## 점검

```powershell
npm run typecheck   # 형식 검사
npm run lint        # oxlint
npm run test        # 시험(vitest)
npm run check       # 위의 셋과 빌드를 차례로
```

메모리가 모자라면 `npx vitest run --maxWorkers=1`로 하나씩 돌립니다. 시험 하나만 볼 때는 파일 이름을 줍니다: `npx vitest run src/real/pages/home.test.tsx`.
