# 이음: 화면의 구조

> 읽을 때: `guide/design/web.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | 화면의 구조 | `guide/api/overview.md` | `guide/api/overview.md` | 확실 | 경로가 있음 |
| 5 | 화면의 구조 | `guide/decided/ui.md` | `guide/decided/ui.md` | 확실 | 경로가 있음 |
| 9 | 뜨는 차례 | `web/src/main.tsx` | `web/src/main.tsx` | 확실 | 경로가 있음 |
| 9 | 뜨는 차례 | `web/src/real/main.tsx` | `web/src/real/main.tsx` | 확실 | 경로가 있음 |
| 9 | 뜨는 차례 | `startReal` | `web/src/real/main.tsx` | 확실 | 정의가 한 곳 |
| 10 | 뜨는 차례 | `web/src/real/RealApp.tsx` | `web/src/real/RealApp.tsx` | 확실 | 경로가 있음 |
| 11 | 뜨는 차례 | `web/src/real/providers.tsx` | `web/src/real/providers.tsx` | 확실 | 경로가 있음 |
| 11 | 뜨는 차례 | `RealProviders` | `web/src/real/providers.tsx` | 확실 | 정의가 한 곳 |
| 11 | 뜨는 차례 | `installProjectHeader` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 12 | 뜨는 차례 | `web/src/real/shell/RealShell.tsx` | `web/src/real/shell/RealShell.tsx` | 확실 | 경로가 있음 |
| 18 | 폴더 | `web/src/real/pages/` | `web/src/real/pages/` | 확실 | 폴더가 있음 |
| 19 | 폴더 | `web/src/real/api/` | `web/src/real/api/` | 확실 | 폴더가 있음 |
| 19 | 폴더 | `/api/v1` | `service/apps/server/src/` | 아마 | 등록한 파일이 19곳(guide/api/routes.md) |
| 20 | 폴더 | `web/src/real/shell/` | `web/src/real/shell/` | 확실 | 폴더가 있음 |
| 21 | 폴더 | `web/src/real/screens.ts` | `web/src/real/screens.ts` | 확실 | 경로가 있음 |
| 22 | 폴더 | `web/src/real/parts.tsx` | `web/src/real/parts.tsx` | 확실 | 경로가 있음 |
| 23 | 폴더 | `web/src/real/guide/` | `web/src/real/guide/` | 확실 | 폴더가 있음 |
| 23 | 폴더 | `web/src/real/starter/` | `web/src/real/starter/` | 확실 | 폴더가 있음 |
| 23 | 폴더 | `web/src/real/project/` | `web/src/real/project/` | 확실 | 폴더가 있음 |
| 23 | 폴더 | `web/src/real/disk/` | `web/src/real/disk/` | 확실 | 폴더가 있음 |
| 23 | 폴더 | `text.ts` | `service/packages/extract/src/processors/text.ts`, `web/src/real/disk/text.ts`, `web/src/real/guide/text.ts`, `web/src/real/lib/text.ts`, `web/src/real/pages/survey/text.ts` 외 2곳 | 아마 | 이름이 같은 파일이 여러 곳 |
| 24 | 폴더 | `web/src/real/lib/` | `web/src/real/lib/` | 확실 | 폴더가 있음 |
| 25 | 폴더 | `web/src/real/test/` | `web/src/real/test/` | 확실 | 폴더가 있음 |
| 26 | 폴더 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 26 | 폴더 | `web/src/model/` | `web/src/model/` | 확실 | 폴더가 있음 |
| 26 | 폴더 | `web/src/demo/state.ts` | `web/src/demo/state.ts` | 확실 | 경로가 있음 |
| 27 | 폴더 | `web/src/screens/registry.ts` | `web/src/screens/registry.ts` | 확실 | 경로가 있음 |
| 28 | 폴더 | `web/src/components/ui/` | `web/src/components/ui/` | 확실 | 폴더가 있음 |
| 30 | 폴더 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 30 | 폴더 | `web/src/real/api/` | `web/src/real/api/` | 확실 | 폴더가 있음 |
| 32 | 폴더 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 32 | 폴더 | `web/src/app/query-client.ts` | `web/src/app/query-client.ts` | 확실 | 경로가 있음 |
| 32 | 폴더 | `web/src/real` | `web/src/real/` | 확실 | 폴더가 있음 |
| 32 | 폴더 | `fetchItems` | `web/src/api/items.ts` | 확실 | 정의가 한 곳 |
| 32 | 폴더 | `itemKeys` | `web/src/api/items.ts` | 확실 | 정의가 한 곳 |
| 36 | 주소와 메뉴 | `web/src/real/screens.ts` | `web/src/real/screens.ts` | 확실 | 경로가 있음 |
| 40 | 주소와 메뉴 | `REAL_SCREENS` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 41 | 주소와 메뉴 | `REAL_REDIRECTS` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 42 | 주소와 메뉴 | `REAL_PATHS` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 43 | 주소와 메뉴 | `REAL_EXTRA_SCREENS` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 44 | 주소와 메뉴 | `REAL_MENU` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 45 | 주소와 메뉴 | `realGoto` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 47 | 주소와 메뉴 | `REAL_MENU` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 49 | 주소와 메뉴 | `web/src/real/shell/routes.test.tsx` | `web/src/real/shell/routes.test.tsx` | 확실 | 경로가 있음 |
| 50 | 주소와 메뉴 | `web/src/real/guide/text.ts` | `web/src/real/guide/text.ts` | 확실 | 경로가 있음 |
| 50 | 주소와 메뉴 | `PLACES` | `web/src/real/guide/text.ts` | 확실 | 정의가 한 곳 |
| 51 | 주소와 메뉴 | `web/src/real/shell/RealMenu.tsx` | `web/src/real/shell/RealMenu.tsx` | 확실 | 경로가 있음 |
| 51 | 주소와 메뉴 | `OPEN_STEPS` | `web/src/real/shell/RealMenu.tsx` | 확실 | 정의가 한 곳 |
| 54 | 주소와 메뉴 | `web/src/real/routes.tsx` | `web/src/real/routes.tsx` | 확실 | 경로가 있음 |
| 54 | 주소와 메뉴 | `NotYet` | `web/src/real/pages/NotYet.tsx` | 확실 | 정의가 한 곳 |
| 56 | 주소와 메뉴 | `itemPath` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 56 | 주소와 메뉴 | `projectPath` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 56 | 주소와 메뉴 | `batchPath` | `web/src/real/screens.ts` | 확실 | 정의가 한 곳 |
| 62 | 조회와 다시 받기 | `web/src/real/query-client.ts` | `web/src/real/query-client.ts` | 확실 | 경로가 있음 |
| 63 | 조회와 다시 받기 | `driftKeys` | `web/src/real/api/drift.ts` | 확실 | 정의가 한 곳 |
| 63 | 조회와 다시 받기 | `mailKeys` | `web/src/real/api/mail.ts` | 확실 | 정의가 한 곳 |
| 63 | 조회와 다시 받기 | `projectKeys` | `web/src/real/api/projects.ts` | 확실 | 정의가 한 곳 |
| 63 | 조회와 다시 받기 | `web/src/api/` | `web/src/api/` | 확실 | 폴더가 있음 |
| 64 | 조회와 다시 받기 | `web/src/real/api/classify.ts` | `web/src/real/api/classify.ts` | 확실 | 경로가 있음 |
| 64 | 조회와 다시 받기 | `useRefresh` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 65 | 조회와 다시 받기 | `useServerStatus` | `web/src/real/api/hooks.ts` | 확실 | 정의가 한 곳 |
| 65 | 조회와 다시 받기 | `GET /api/v1/status` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 66 | 조회와 다시 받기 | `useDriftAutoSync` | `web/src/real/api/drift.ts` | 확실 | 정의가 한 곳 |
| 67 | 조회와 다시 받기 | `STALL_ANSWERS` | `web/src/real/constants.ts` | 확실 | 정의가 한 곳 |
| 69 | 조회와 다시 받기 | `web/src/real/constants.ts` | `web/src/real/constants.ts` | 확실 | 경로가 있음 |
| 73 | 고른 프로젝트 | `web/src/real/api/classify.ts` | `web/src/real/api/classify.ts` | 확실 | 경로가 있음 |
| 75 | 고른 프로젝트 | `installProjectHeader` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 77 | 고른 프로젝트 | `useSwitchProject` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 78 | 고른 프로젝트 | `inProject` | `service/apps/server/src/projects/repo-links.ts`, `web/src/real/api/classify.ts` | 아마 | 정의가 여러 곳 |
| 80 | 고른 프로젝트 | `setActiveProject` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 80 | 고른 프로젝트 | `setActiveProject(null)` | `web/src/real/api/classify.ts` | 확실 | 정의가 한 곳 |
| 88 | 브라우저에 적어 두는 것 | `web/src/real/starter/memory.ts` | `web/src/real/starter/memory.ts` | 확실 | 경로가 있음 |
| 89 | 브라우저에 적어 두는 것 | `web/src/real/pages/survey/walk-memory.ts` | `web/src/real/pages/survey/walk-memory.ts` | 확실 | 경로가 있음 |
| 90 | 브라우저에 적어 두는 것 | `web/src/real/guide/memory.ts` | `web/src/real/guide/memory.ts` | 확실 | 경로가 있음 |
| 91 | 브라우저에 적어 두는 것 | `web/src/real/disk/selection.ts` | `web/src/real/disk/selection.ts` | 확실 | 경로가 있음 |
| 92 | 브라우저에 적어 두는 것 | `web/src/real/shell/theme.ts` | `web/src/real/shell/theme.ts` | 확실 | 경로가 있음 |
| 99 | 빌드와 개발 서버 | `web/vite.real-server.ts` | `web/vite.real-server.ts` | 확실 | 경로가 있음 |
| 99 | 빌드와 개발 서버 | `web/src/test/real-dev-server.test.ts` | `web/src/test/real-dev-server.test.ts` | 확실 | 경로가 있음 |
