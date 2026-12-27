# 일하는 순서

> 읽을 때: 코드를 고치기 전, 시험용 서버를 띄우기 전, 점검이 떨어졌거나 일을 끝냈다고 말하기 전

## 차례

서버와 화면에 걸치거나, 표를 바꾸거나, 지우거나 밖으로 보내는 일은 `.claude/skills/develop-feature/SKILL.md`로 이끕니다. 설계와 검토가 더 들어가고, 일의 크기에 따라 무엇을 건너뛸지도 거기에 있습니다. 아래는 어떤 일이든 거치는 뼈대입니다.

1. **읽기**: 지도에서 문서를 고르고, `guide/decided/decisions.md`에 이미 정한 것이 있는지 봅니다.
2. **범위 정하기**: 무엇을 고치고 무엇을 고치지 않는지 적습니다. 사람에게 먼저 물을 것인지 `guide/decided/agents.md`에서 봅니다. 큰 일이면 설계 글로 씁니다(`.claude/skills/design-feature/SKILL.md`).
3. **계약 먼저**: 서버와 화면에 걸친 일이면 요청과 응답의 형식부터 정합니다. 나눠 만들고 잇는 차례는 `.claude/skills/build-feature/SKILL.md`에 있습니다.
4. **만들기**: 안쪽(표, 조회)에서 바깥쪽(라우트, 화면)으로 갑니다. 차례는 `.claude/skills/`에 있습니다.
5. **걸어 보기**: 지어낸 자료로 시험용 서버를 띄워 직접 눌러 봅니다. 시험이 통과해도 화면의 배치와 실제 흐름은 보지 못합니다. 무엇을 볼지는 `.claude/skills/walk-through/SKILL.md`에 있습니다.
6. **문서 맞추기**: 바뀐 동작이 적힌 `guide/`의 문서를 고치고 `service`에서 `npm run guide`를 돌립니다. 점검이 문서와 코드를 견주므로 점검보다 먼저 합니다. 여럿이 나눠 일할 때 누가 돌리는지는 `guide/decided/agents.md`에 있습니다.
7. **점검**: 아래의 명령을 돌립니다.
8. **적기**: 직접 확인한 것과 확인하지 못한 것을 갈라 적습니다. 6번부터의 끝맺는 차례는 `.claude/skills/finish-work/SKILL.md`에 있습니다.

작은 고침은 1, 4, 7, 8만 해도 됩니다. 바뀐 동작이 문서에 적혀 있으면 6번도 하고, 화면이면 그 자리를 한 번 봅니다. 표, 지우는 코드, 밖으로 보내는 코드는 작아 보여도 2번을 건너뛰지 않습니다.

## 처음 한 번

```powershell
cd service
npm ci
npm run fixtures     # 시험 자료 가운데 git이 받지 못하는 긴 경로를 만듭니다
cd ..\web
npm ci
```

서버는 빌드 없이 Node가 `.ts`를 그대로 돌립니다. 소스를 고치고 서버를 다시 켜면 바로 반영됩니다.

## 작업 사본

이 저장소의 소스로 서버를 쓰고 있으면 사본에서 고칩니다. 쓰고 있는지는 사람에게 묻습니다. 포트에 요청을 보내 알아보지 않습니다.

```powershell
git worktree add --detach <저장소 밖의 폴더>
cd <저장소 밖의 폴더>\service
npm ci
npm run fixtures
cd ..\web
npm ci
```

- 사본에는 커밋한 것만 들어갑니다. 저장하지 않은 설계 글은 손으로 **옮깁니다**. 원래 자리에도 남기면 되옮길 때 부딪칩니다. 다른 저장하지 않은 일이 있으면 사본에 넣을지 사람에게 묻습니다.
- 만들기부터 전체 점검까지 모두 사본에서 합니다.

원래 자리로 되옮기는 것이 곧 반영입니다. 사람이 반영하라고 한 뒤에 이 차례로 합니다.

1. 사본에서 바뀐 것을 한 파일에 담습니다. `>`로 담으면 PowerShell이 글자 형식을 바꿔 쓸 수 없게 됩니다.

   ```powershell
   git add -N .
   git diff --binary --output=<임시 폴더>\change.patch
   ```

2. 원래 자리에서 `git apply --check <임시 폴더>\change.patch`를 돌립니다. 떨어지면 그 사이 원래 자리가 바뀐 것입니다. 사본에서 합치고 전체 점검을 다시 돌린 뒤 1번부터 합니다. 통과해도 `git status`와 `git log`로 그 사이 바뀐 것이 없는지 봅니다. 있으면 똑같이 합니다.
3. 서버를 끕니다. 자기가 띄운 것이 아니면 사람에게 꺼 달라고 합니다. 켜 둔 채 옮기면 반쯤 바뀐 소스로 일꾼이 뜹니다.
4. 사본을 두기로 했으면 꺼진 상태에서 자료 폴더의 사본을 둡니다. 새 이주는 되돌릴 수 없습니다.
5. `git apply <임시 폴더>\change.patch`로 옮기고, `git apply --check --reverse <임시 폴더>\change.patch`가 통과하는지 봅니다. 통과하면 점검한 것과 같은 내용이 들어간 것입니다.
6. 화면이 바뀌었으면 `web`에서 `npm run build`를 돌립니다. 의존성이 바뀌었으면 `npm ci`를 먼저 합니다. 그다음 서버를 켜 달라고 합니다.
7. 서버가 새 소스로 뜬 것을 본 뒤에 `git worktree remove --force <저장소 밖의 폴더>`로 사본을 치웁니다. 저장하지 않은 것까지 지워지므로 5번이 통과한 뒤에만 합니다.

## 시험용 서버 띄우기

세 가지를 **같은 명령 줄에서** 줍니다. 하나라도 빠지면 쓰고 있는 자료나 진짜 디스크에 닿습니다.

| 줄 것 | 값 | 빠지면 |
|---|---|---|
| `RAGDB_HOME` | 새 임시 폴더 | `<사용자 홈>/.ragdb`의 장부가 열리고 새 이주까지 적용됩니다. 되돌릴 수 없습니다 |
| `RAGDB_SURVEY_SANDBOX` | 지어낸 자료를 둔 임시 폴더 | 살펴보기와 디스크 정리가 진짜 드라이브를 보고, 비우기도 진짜로 합니다 |
| `--port` | 쓰지 않는 포트. 예: 5291 | 기본값 5273을 쓰고 있는 서버와 부딪칩니다 |

```powershell
cd service
$env:RAGDB_HOME='<임시 폴더>\home'; $env:RAGDB_SURVEY_SANDBOX='<임시 폴더>\files'; node bin/ragdb.mjs serve --port 5291
```

- 뜰 때 `디스크 정리: 울타리 <경로>`가 나오는지 봅니다. `디스크 정리: 실제 드라이브`가 나오면 바로 끕니다.
- 울타리는 **이미 있는 폴더의 절대 경로**이고, 드라이브 뿌리에서 두 단계 이상 아래여야 합니다. 링크, 홈 폴더, 홈의 윗폴더는 안 됩니다. 어긋나면 비우기를 모두 거절합니다(`fenceOf`).
- 울타리는 살펴보기와 디스크 정리에만 듣습니다. `ragdb ingest`와 수집 경로 더하기는 울타리 밖도 받으니 지어낸 폴더만 줍니다.
- 울타리 안에서 비운 것도 진짜 휴지통에 들어갑니다. 눌러 봤으면 무엇이 들어갔는지 적습니다.
- `items`, `search`, `mcp`처럼 읽기만 할 것 같은 명령도 장부를 열 때 이주를 적용합니다(`openStore`). 명령줄을 돌릴 때마다 `RAGDB_HOME`을 줍니다.
- 창에 나온 `unlock` 주소에는 열쇠가 들어 있습니다. 브라우저로 한 번 열고, 문서나 기록에 옮기지 않습니다.
- 자기가 띄운 것만 PID로 끕니다. `bin/ragdb.mjs`는 서버를 자식 프로세스로 띄우므로 Windows에서는 `taskkill /PID <PID> /T /F`로 자식까지 끄고 포트가 비었는지 봅니다.

## 화면까지 보기

빌드해서 볼 때는 결과를 임시 폴더에 둡니다.

```powershell
cd web
npx vite build --mode real --outDir <임시 폴더>\web
cd ..\service
# 위의 명령 줄 끝에 --web-dir <임시 폴더>\web 을 더해 띄웁니다
```

고치면서 볼 때는 시험용 서버에 `--allow-origin http://127.0.0.1:5174`를 더하고, 화면 개발 서버에 포트를 알려 줍니다.

```powershell
cd web
$env:RAGDB_API_PORT='5291'; npm run dev
```

`RAGDB_API_PORT`를 빼면 요청이 5273으로 갑니다(`web/vite.real-server.ts`). 그 포트에 쓰고 있는 서버가 있으면 그 자료를 고치게 됩니다. `npm run serve:web`은 위의 세 가지를 주지 않으므로 시험에 쓰지 않습니다.

## 지어낸 자료

- 예시는 도서관 대출 관리입니다. 시험 자료는 `service/fixtures/`에 있고, 만드는 곳은 `service/packages/testkit/src/fixtures/spec.ts`입니다. `fixtures/`를 손으로 고치면 `npm run check`가 어긋남으로 잡습니다.
- 서버를 띄워 볼 때는 `service/fixtures/library-docs`나 `library-loans`를 임시 폴더에 복사해 씁니다. 원본 자리를 울타리로 주면 비우기를 눌렀을 때 시험 자료가 사라집니다.
- 비우기를 시험 코드로 볼 때는 `createDiskSandbox`와 `createFakeRecycleBin`만 씁니다(`service/packages/testkit/src/`).

## 점검

| 언제 | 자리 | 명령 | 보는 것 |
|---|---|---|---|
| 고치는 동안 | `service` | `npm run check:pkg -- <이름>` | 꾸러미 하나의 형식, 린트, 시험. **의존 규칙과 디스크 안전 규칙은 보지 않음** |
| 끝내기 전, `service`나 `guide/`를 고쳤으면 | `service` | `npm run check` | 형식, 린트, 시험 자료, 문서 대조, 시험, 시간 시험, 명령줄 실행 |
| 끝내기 전, `service`의 코드를 고쳤으면 | `service` | `npm run e2e` | 끝에서 끝까지. `check`에 들어 있지 않음. `check`가 끝난 뒤 따로 |
| `/api` 조회의 응답을 바꿨을 때 | `service` | `npm run contract:test` | 응답이 화면 형식과 맞는지. `/api/v1`은 라우트의 `checkOutput`이 봄 |
| `web/src/model`, `web/src/api`, `web/src/demo/state.ts`를 바꿨을 때 | `service` | `npm run contract:check` | 서버가 가진 사본과 맞는지 |
| 끝내기 전, `web`을 고쳤으면 | `web` | `npm run check` | 형식, 린트, 시험, 빌드 |

`문서 대조`(`npm run guide:check`)가 잡는 것은 역따옴표 안의 경로와 API 주소, `npm run` 이름이 없는 것, 문서끼리의 상대 링크가 끊긴 것, 생성물이 낡은 것입니다. `guide/`, `.claude/`, `docs/workflows/`와 뿌리, `service/`, `web/`의 `CLAUDE.md`, `AGENTS.md`를 봅니다. 없는 함수나 표의 이름, 폴더 없이 적은 파일 이름, 코드 블록 안의 경로는 조용히 넘어갑니다. 함수나 표의 이름을 바꿨으면 `guide/`, `.claude/`, `docs/workflows/`에서 옛 이름을 직접 찾아 고칩니다.

`web`의 `npm run check`는 빌드 결과를 `web/dist-real`에 씁니다. 서버가 그 폴더를 바로 내보내므로, 같은 저장소로 서버를 쓰고 있으면 화면이 그 자리에서 바뀝니다. 그때는 `npm run typecheck`, `npm run lint`, `npm run test`를 따로 돌리고 빌드는 임시 폴더로 합니다.

## 점검이 떨어졌을 때

- **시험 작업자가 메모리 부족으로 죽음**: `npx vitest run --maxWorkers=1`로 다시 돌립니다. 그래도 죽으면 폴더로 나눕니다. 예: `npx vitest run --maxWorkers=1 src/real/pages`.
- **시간 제한에 걸림**: 다른 점검과 함께 돌리지 않았는지 봅니다. `check`와 `e2e`는 따로 돌립니다. 그 파일만 다시 돌려 통과하면 "한 번 떨어졌고 따로 돌리면 통과"라고 두 결과를 모두 적습니다. 시간 기준을 늘려 통과시키지 않습니다. 두 번 넘게 떨어지거나 다른 점검과 겹치지 않았는데 떨어졌으면 `.claude/skills/fix-findings/SKILL.md`의 「가끔 떨어지는 시험」대로 까닭을 찾습니다.
- **`service`의 `check`는 실패한 걸음에서 멈춥니다.** 그 뒤의 걸음은 돌지 않은 것입니다. 나눠 돌렸으면 마지막의 명령줄 실행도 임시 `RAGDB_HOME`으로 `init`과 `doctor`를 따로 돌립니다.
- **의존 규칙 시험이 떨어짐**(`service/scripts/rules.test.ts`): 허용 목록을 늘리기 전에 왜 막아 둔 것인지 봅니다. 대개 코드를 둘 자리가 틀린 것입니다.
- **죽었거나 건너뛴 것을 통과로 적지 않습니다.**

## 끝냈다고 말하는 기준

이 일에 해당하는 것만 봅니다.

- [ ] 부탁받은 것이 모두 되고, 부탁받지 않은 것은 바뀌지 않았다
- [ ] 위 표에서 해당하는 점검을 직접 돌렸고 통과, 실패, 건너뜀 수를 적었다
- [ ] 화면을 바꿨으면 브라우저로 봤다. 보지 않았으면 그렇게 적었다
- [ ] 비었을 때, 받는 중, 실패했을 때를 확인했다
- [ ] 바뀐 동작이 적힌 `guide/` 문서를 고치고 `npm run guide`를 돌렸다
- [ ] 띄운 서버를 끄고 임시 폴더를 치웠다
- [ ] 열쇠, 실제 이름, 이 PC의 경로가 코드와 문서에 없다
