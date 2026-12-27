# service에서 일할 때

어기기 쉬운 것만 적습니다. 구조는 `guide/design/architecture.md`, 규칙과 까닭은 `guide/decided/conventions.md`, 요청의 약속은 `guide/api/overview.md`에 있습니다. 경로는 저장소 뿌리에서 셉니다.

## 어기기 쉬운 것

- **`RAGDB_HOME`을 임시 폴더로 줍니다.** 주지 않으면 사용자 홈의 자료를 엽니다. `items`나 `search`도 장부에 이주를 돌립니다. 서버를 띄우면 `RAGDB_SURVEY_SANDBOX`도 임시 폴더로 줍니다. 시험 러너 밖에서 이것 없이 디스크 비우기를 부르면 진짜로 지웁니다. 띄우는 법은 `guide/flow/development.md`에 있습니다.
- **본문을 내보이거나 밖으로 보내는 조회는 `bodyVisibleItems`에서 시작합니다.** `visibleItems`는 비밀 의심과 격리 자료도 냅니다. 이것을 잡아 주는 시험은 없습니다.
- **`store.write` 안에서는 `trx`만 씁니다.** `store.db`를 부르면 멈춥니다. 다시 불릴 수 있으니 파일과 네트워크는 밖에서 다룹니다.
- **라우트의 `unwrap`은 `service/apps/server/src/routes/context.ts`의 것입니다.** `@ragdb/core`의 것은 막힌 일을 500으로 냅니다. `service/apps/server/src/routes/v1/`의 `drift.ts`, `project-docs.ts`, `project-folder.ts`는 범위 정하기, 뒷일, 일꾼 띄우기에 `@ragdb/core`의 것을 씁니다. 새 코드는 따라 하지 않습니다.
- **`checkOutput`은 응답 스키마에 없는 칸을 조용히 뺍니다.** 값이 화면에 오지 않으면 스키마부터 봅니다.
- **`/api/v1`의 형식을 바꾸면 `web/src/real/api/`의 손 사본도 같은 작업에서 고칩니다.** 어긋나도 잡아 주는 검사가 없습니다.
- **`release`는 승인을 묻지 않습니다.** 비밀 의심과 격리를 막고 기록을 남길 뿐입니다. 밖으로 나가는 길을 더하면 승인 확인을 서버에 따로 넣습니다. `guide/flow/llm-and-egress.md`를 먼저 읽습니다.
- `service/apps/server/src/main.ts`에 더한 부품은 일꾼 스레드에 들어가지 않습니다. `service/apps/server/src/worker-assembly.ts`에도 잇습니다.
- `Date.now()`와 `newId()` 대신 넘겨받은 `clock`과 `ids`를 씁니다.
- 상대 가져오기에 `.ts`를 적습니다. `enum`, `namespace`, 생성자 매개변수 속성은 쓰지 않습니다.

## 하지 않는 것

- 이미 있는 이주를 고치기. 새 번호로 더합니다.
- 서버를 `127.0.0.1` 밖에 묶는 선택이나 잠금을 끄는 선택을 더하기. 새 라우트를 `/api/` 밖에 두기.
- 넣은 저장소의 git을 `service/packages/ingest/src/git.ts` 밖에서 부르기. 저장소 설정에 든 명령이 이 PC에서 실행될 수 있습니다.
- 원본을 지우는 코드를 `service/packages/ingest/src/disk/purge.ts`와 `service/packages/ingest/src/disk/recycle.ts` 밖에 두기.
- `service/scripts/rules.test.ts`가 깨졌을 때 허용 목록부터 늘리기.
- `service/fixtures/`와 `service/packages/contract/web-snapshot/`을 손으로 고치기.

## 점검

`service`에서 돌립니다. 저장소를 새로 받았으면 `npm run fixtures`를 먼저 한 번 돌립니다.

| 언제 | 명령 |
|---|---|
| 고치는 동안 | `npm run check:pkg -- <꾸러미>` (의존 규칙과 디스크 안전 규칙은 보지 않습니다) |
| 요청, 표, `guide/`의 문서를 고쳤으면 | `npm run guide` (목록과 이음을 다시 만듭니다. `npm run check`보다 먼저. 나눠 맡았으면 지휘가 합니다) |
| 끝내기 전에 | `npm run check`, 그다음 `npm run e2e`. 함께 돌리지 않습니다 |
| `/api` 조회의 응답을 바꿨으면 | `npm run contract:test` |
| `web/src/model`, `web/src/api`, `web/src/demo/state.ts`를 바꿨으면 | `npm run contract:check` |

- 메모리가 모자라 시험 작업자가 죽으면 `npx vitest run --maxWorkers=1`로 다시 돌립니다. 죽은 것을 통과로 적지 않습니다.
- `npm run check`는 실패한 걸음에서 멈춥니다. 그 뒤의 걸음은 돌지 않은 것입니다.
