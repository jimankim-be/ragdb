---
name: add-api
description: HTTP 요청(/api/v1)을 새로 더하거나 응답의 모양을 바꿀 때 씁니다. 계약, 조회, 라우트, 화면의 손 사본, 시험까지 차례로 갑니다.
---

# 요청 하나 더하기

먼저 `guide/api/overview.md`와 `guide/decided/conventions.md`를 읽습니다. 비슷한 요청이 이미 있는지 `guide/api/routes.md`에서 찾습니다. 있으면 새로 만들지 않고 넓힐 수 있는지 봅니다.

1. **계약**: `service/packages/contract/src/v1/<영역>.ts`에 요청과 응답의 zod 스키마를 적습니다. 새 파일이면 같은 폴더의 `index.ts`에서 내보냅니다. 요청 본문은 `.strict()`로 닫아 모르는 칸을 400으로 만듭니다. 파일 머리의 주석에 주소와 뜻을 한 줄 적습니다.
2. **표**: 새 표나 칸이 필요하면 `/add-migration`을 먼저 끝냅니다.
3. **조회와 쓰기**: 조회는 `service/packages/queries/src/`, 서비스는 `service/apps/server/src/<이름>/`에 둡니다.
   - 첫 인자는 `Scope`입니다.
   - 자료는 `visibleItems`에서, **본문을 내보이거나 밖으로 보내면 `bodyVisibleItems`에서** 시작합니다. 틀려도 잡아 주는 시험이 없습니다.
   - 쓰기는 `store.write`로 하고 안에서는 받은 `trx`만 씁니다.
4. **라우트**: `service/apps/server/src/routes/v1/<영역>.ts`에 만들고 `service/apps/server/src/routes/index.ts`에 등록합니다. 본보기는 `service/apps/server/src/routes/v1/repos.ts`입니다: `scopeOf` → `parseInput` → 서비스 → `checkOutput`. `unwrap`이 필요하면 `service/apps/server/src/routes/context.ts`에서 가져옵니다. `@ragdb/core`의 것을 요청 안에서 쓰면 409여야 할 막힘이 500이 됩니다. 주소가 `/api/` 아래가 아니면 잠금이 걸리지 않습니다.
5. **밖으로 보내는 요청이면**: 관문의 `release`에 더해 승인 확인을 서버에 넣습니다. 본보기는 `service/apps/server/src/llm/service.ts`의 `run`입니다. 시작하기 전에 사람에게 묻습니다.
6. **새 기능이면**: `service/packages/queries/src/library/features.ts`의 `REGISTRY`에 등급을 적습니다.
7. **화면의 손 사본**: `web/src/real/api/<영역>.ts`에 형식, 함수, 훅을 같은 작업에서 고칩니다. 서버와 어긋나도 잡아 주는 검사가 없으니 칸 이름과 `null` 여부를 하나씩 견줍니다.
8. **시험**: 라우트 옆이나 서비스 옆에 둡니다. 됨, 틀린 값(400), 없는 것(404), 지금 할 수 없음(409)과, 비밀 의심 자료가 새지 않는지를 봅니다.
9. **점검**: `service`에서 `npm run guide`, `npm run check`를 차례로 돌립니다. `/api/v1`이 아닌 `/api` 조회의 응답을 바꿨으면 `npm run contract:test`도 돌립니다. `web`을 고쳤으면 그쪽의 점검도 돌립니다. 여럿이 나눠 맡은 일이면 `guide/decided/agents.md`의 「나누는 법」대로 `npm run check:pkg -- <이름>`까지만 돌립니다.

## 확인 목록

- [ ] 요청이 파일 경로를 받지 않는다. 받아야 하면 `service/apps/server/src/routes/v1/index.ts`의 `isNetworkPath`, `badPathReason`을 거친다
- [ ] 모든 질의에 `workspace_id`가 걸린다
- [ ] 비밀 의심과 격리 자료의 본문이 나오지 않는다
- [ ] 응답을 `checkOutput`으로 검사한다
- [ ] 화면의 손 사본이 계약과 같다
- [ ] 바뀐 흐름을 적은 `guide/` 문서를 고쳤다
