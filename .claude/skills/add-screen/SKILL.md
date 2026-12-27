---
name: add-screen
description: 화면을 새로 만들거나 메뉴와 주소를 더할 때 씁니다. 요청 함수, 화면 부품, 등록, 시험, 브라우저 확인까지 차례로 갑니다.
---

# 화면 하나 더하기

먼저 `web/CLAUDE.md`, `guide/design/web.md`, `guide/decided/ui.md`를 읽습니다. 있는 화면에 넣을 수 있으면 새 화면을 만들지 않습니다.

1. **무엇에 답하는 화면인지** 한 줄로 적습니다. 지금 어디인지, 상태가 바뀌었는지, 다음에 무엇을 할지에 답하지 않는 요소는 넣지 않습니다.
2. **요청**: `web/src/real/api/<영역>.ts`에 형식, 부르는 함수, 훅을 둡니다. 원본은 `service/packages/contract/src/v1/`입니다. 요청이 없으면 `/add-api`를 먼저 합니다.
3. **화면**: `web/src/real/pages/`에 이름 붙인 내보내기로 둡니다. 작은 본보기는 `web/src/real/pages/Mail.tsx`입니다. 틀은 `web/src/real/parts.tsx`의 `Page`, `Section`, `Note`, `ErrorNote`, `Loading`으로 짭니다.
4. **글**: 오류는 `ErrorNote`나 `realErrorText`, 용량과 시각은 `web/src/real/lib/text.ts`의 `sizeText`, `formatWhen`을 씁니다. 쓰는 말은 `guide/terms/terms.md`를 따릅니다.
5. **등록**: `web/src/real/screens.ts`의 `REAL_PATHS`와 `REAL_EXTRA_SCREENS`에 더합니다. `web/src/screens/registry.ts`에 이미 번호가 있는 화면이면 `REAL_SCREENS`에 잇습니다. 메뉴에 보일 것이면 `REAL_MENU`에 더합니다.
6. **시험**: 화면 옆에 `*.test.tsx`를 두고 `web/src/real/test/render.tsx`의 `renderRealApp`으로 앱 전체를 그립니다. 됨, 비었음, 실패를 봅니다.
7. **눈으로 보기**: 시험은 배치와 좁은 창을 보지 못합니다. `guide/flow/development.md`대로 시험용 서버를 띄워 브라우저로 봅니다.
8. **점검**: `web`에서 형식, 린트, 시험, 빌드를 돌리고 `service`에서 `npm run guide`를 돌립니다. 여럿이 나눠 맡은 일이면 `guide/decided/agents.md`의 「나누는 법」대로 `npm run guide`는 지휘에게 맡깁니다.

## 확인 목록

- [ ] 비었을 때, 받는 중, 실패를 모두 그린다. 실패를 0이나 빈 목록으로 보이지 않는다
- [ ] 주소에 파일 경로나 이름을 싣지 않고 서버가 지은 번호만 싣는다
- [ ] 화면 글에 만드는 쪽의 사정(칸 이름, 상태 값)이 없다
- [ ] 되돌릴 수 없는 단추 앞에서 무엇이 바뀌는지 보인다
- [ ] 자판만으로 쓸 수 있고 좁은 창에서 깨지지 않는다
- [ ] 새 패키지를 더하지 않았다
