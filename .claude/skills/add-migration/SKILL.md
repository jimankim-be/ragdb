---
name: add-migration
description: 장부(SQLite)의 표나 칸, 색인을 더하거나 바꿀 때 씁니다. 되돌리는 이주가 없으므로 시작하기 전에 읽습니다.
---

# 이주 더하기

**등록하는 것만으로 쓰고 있는 장부에 적용될 수 있습니다.** 이 저장소의 소스로 도는 서버가 일꾼을 새로 띄우거나 `ragdb mcp`가 뜨면 장부를 열면서 이주를 돌립니다. 되돌리는 길이 없습니다. 사람에게 알리고 답을 받은 뒤에 등록합니다.

1. **꼭 필요한지 봅니다.** 있는 표에서 셈할 수 있거나 `setting` 표에 한 줄로 될 일이면 만들지 않습니다. 지금 표는 `guide/design/tables.md`에 있습니다.
2. **새 파일**: `service/packages/store/src/migrations/<다음 번호>-<이름>.ts`에 `name`과 `up`을 내보냅니다. 있는 파일은 한 글자도 고치지 않습니다. 비어 있는 `0003`, `0005`는 채우지 않습니다. 본보기는 `service/packages/store/src/migrations/0016-doc-kind.ts`입니다.
   - 표마다 `workspace_id`를 넣습니다.
   - 머리 주석에 표의 뜻과, 다시 만들 수 있는 것인지 사용자의 답이라 다시 만들 수 없는 것인지 적습니다.
   - 있는 줄이 많은 장부에서도 짧게 끝나야 합니다. 쓰기 트랜잭션 안에서 돕니다.
3. **등록**: `service/packages/store/src/migrate.ts`의 `MIGRATIONS` 맨 뒤에 더합니다.
4. **형식**: `service/packages/store/src/schema.ts`의 `Database`와 `LEDGER_TABLES`를 맞춥니다. 영역이 크면 `schema-<이름>.ts`로 나눕니다. 표 형식은 `export interface …Table`로 내보내고 `Database`에는 그 이름만 적습니다. `Database`에 칸을 바로 적으면 `npm run guide`가 '표 형식을 찾지 못했습니다'로 멈춥니다. 형식과 칸 위의 `/** … */` 주석이 `guide/design/tables.md`의 뜻이 됩니다.
5. **물리기**: 자료나 판을 가리키는 표면 `service/apps/server/src/retract.ts`에서 함께 지울지 정합니다. `item_revision`에 외래 열쇠를 걸면 묶음 되돌리기가 막힐 수 있습니다.
6. **못 박은 시험**: 이주의 수나 마지막 이름이 적힌 곳을 고칩니다.
   - `service/apps/cli/src/cli.test.ts`
   - `service/apps/server/src/classify/project-links.test.ts`
   - 바로 앞 이주의 시험(`service/packages/store/src/migrations/`)
7. **새 시험**: 앞 이주까지 적용한 장부에 줄을 넣고 새 이주를 올려, 있던 줄이 그대로인지 봅니다. 두 번 돌려도 같은지도 봅니다.
8. **점검**: 임시 `RAGDB_HOME`으로 `npm run guide`, `npm run check`, `npm run e2e`를 차례로 돌립니다. 여럿이 나눠 맡은 일이면 `guide/decided/agents.md`의 「나누는 법」대로 `npm run check:pkg -- <이름>`까지만 돌립니다.

## 확인 목록

- [ ] 등록하기 전에 사람에게 알리고 답을 받았다
- [ ] 있는 이주 파일이 바뀌지 않았다(`git diff --stat`으로 확인)
- [ ] 빈 장부와 앞 이주까지의 장부에서 모두 돌려 봤다
- [ ] 쓰고 있는 장부에 적용할 때 사본을 둘지 물었다
