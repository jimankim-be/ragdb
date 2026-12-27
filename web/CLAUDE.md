# web에서 일할 때

어기기 쉬운 것만 적습니다. 구조는 `guide/design/web.md`, 화면의 글과 모양은 `guide/decided/ui.md`, 요청의 약속은 `guide/api/overview.md`에 있습니다. 경로는 저장소 뿌리에서 셉니다.

## 화면을 더할 때

1. `web/src/real/api/<영역>.ts`에 형식, 요청 함수, 훅을 둡니다. 원본은 `service/packages/contract/src/v1/`입니다.
2. `web/src/real/pages/`에 이름 붙인 내보내기로 화면을 만듭니다. 작은 본보기는 `web/src/real/api/mail.ts`와 `web/src/real/pages/Mail.tsx`입니다.
3. `web/src/real/screens.ts`의 `REAL_PATHS`, `REAL_EXTRA_SCREENS`, `REAL_MENU`에 더합니다. 등록부에 있는 화면이면 `REAL_SCREENS`에 잇습니다. `web/src/real/routes.tsx`는 고치지 않습니다.
4. 옆에 `*.test.tsx`를 두고 `renderRealApp`으로 앱 전체를 그립니다.

## 어기기 쉬운 것

- **`web/src/real/api/`의 형식은 손으로 옮긴 사본입니다.** 서버와 어긋나도 잡아 주는 검사가 없습니다. 서버의 스키마, 이 사본, `web/src/real/test/`의 응답을 함께 고칩니다.
- **`web/src/api/`와 `web/src/model/`에는 새 요청을 더하지 않습니다.** 서버가 사본을 갖고 있습니다. 고쳤으면 `service`의 점검 `contract:check`를 돌리고, 차이가 나면 `service/packages/contract/README.md`의 차례대로 사본을 맞춥니다.
- **실패를 0이나 빈 목록으로 보이지 않습니다.** 받는 중, 실패, 비었음을 모두 그립니다.
- 오류는 `ErrorNote`나 `realErrorText`로 냅니다. `web/src/api/client.ts`의 `errorText`는 쓰지 않습니다.
- 바꾸는 요청이 끝나면 영향을 받는 조회를 모두 낡게 합니다. 빠뜨리면 화면마다 수가 다릅니다.
- 고른 프로젝트는 모든 `/api/` 요청에 저절로 실립니다. 시험에서 `setActiveProject`를 불렀으면 `afterEach`에서 `null`로 되돌립니다.
- 새 화면의 주소에는 서버가 지은 번호만 싣습니다. 파일 경로와 이름은 싣지 않습니다.
- `web/src/real` 밖은 `@/`로만 가져옵니다. `web/src/real/mix-guard.test.ts`가 봅니다.
- 시각은 `formatWhen`, 용량은 `sizeText`로 적습니다. 폴더에 `text.ts`가 있으면 문장을 거기에 둡니다.
- 새 패키지를 더하지 않습니다. `web/src/components/ui/`를 다시 내려받지 않습니다. 한국어로 고친 글이 사라집니다.

## 띄우기와 빌드

- `npm run dev`는 요청을 `127.0.0.1:5273`으로 넘깁니다. 쓰고 있는 서버가 거기에 떠 있으면 실제 자료를 바꾸게 됩니다. 시험용 서버를 띄우고 `RAGDB_API_PORT`에 그 포트를 줍니다. 차례는 `guide/flow/development.md`에 있습니다.
- `npm run build`와 `npm run check`는 `web/dist-real`에 씁니다. 그 폴더로 떠 있는 서버의 화면이 곧바로 바뀝니다. 그것을 피하려면 `npx vite build --mode real --outDir <임시 폴더>`로 확인합니다.

## 점검

`web`에서 `npm run check`를 돌립니다. 형식 검사, 린트, 시험, 빌드를 차례로 하고 실패하면 거기서 멈춥니다.

- 메모리가 모자라 시험 작업자가 죽으면 `npx vitest run --maxWorkers=1`로 다시 돌립니다. 죽은 것을 통과로 적지 않습니다.
- 화면 시험은 배치, 좁은 창, 스크롤을 재지 못합니다. 배치를 바꿨으면 브라우저로 보고, 보지 않았으면 그렇게 적습니다.
