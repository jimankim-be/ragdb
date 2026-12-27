# 전체 구조

> 읽을 때: 어떤 꾸러미가 무엇을 맡는지, 어디서 조립되는지, 무엇을 고치려면 어느 파일을 열어야 하는지 알고 싶을 때

명령, 환경 변수, 데이터 폴더의 모양은 `service/README.md`에 있습니다. 여기에는 구조와 그 까닭만 적습니다.

## 꾸러미와 의존 방향

`service`는 npm 작업 공간입니다. TypeScript를 빌드하지 않고 Node의 `--experimental-strip-types`로 바로 돌립니다.

```
contract ← core ← store ← blobstore · ingest · jobs · extract · search · queries ← apps/server ← apps/cli
```

| 꾸러미 | 맡는 일 |
|---|---|
| `service/packages/contract` | 요청과 응답의 형식(zod). `/api/v1/*`의 원본은 `service/packages/contract/src/v1` |
| `service/packages/core` | 범위 `Scope`, 결과 `PortResult`, 오류 `RagdbError`, 포트, 비밀 값 규칙 |
| `service/packages/store` | 장부. 표, 이주, 쓰기 트랜잭션, 볼 수 있는 자료를 거르는 질의 |
| `service/packages/blobstore` | 원본의 복사본 보관 |
| `service/packages/ingest` | 훑기, 받기, git 읽기, 살펴보기, 디스크 정리의 부품 |
| `service/packages/jobs` | 대기열과 일꾼 스레드 |
| `service/packages/extract` | 파일에서 글 읽어 내기 |
| `service/packages/search` | 낱말 색인 |
| `service/packages/queries` | 화면이 읽는 조회 |
| `service/packages/testkit` | 시험 도우미. 제품 코드는 가져오지 않음 |

지켜야 하는 것이며, `service/scripts/rules.test.ts`가 검사합니다.

- 가운데 꾸러미(blobstore부터 queries까지)는 서로를 가져오지 않습니다. 형식은 `service/packages/core/src/ports`에서, 자료는 store의 표에서 만납니다. 둘을 잇는 코드는 `apps/server`에 둡니다.
- `better-sqlite3`를 가져오는 파일은 `service/packages/store/src/sqlite.ts` 하나입니다.
- 상대 가져오기에는 확장자를 적습니다. 빌드가 없어서 확장자가 빠지면 실행할 때 깨집니다.
- `web`의 파일을 가져오지 않습니다. 옛 화면 형식은 `service/packages/contract/web-snapshot`의 사본을 봅니다.

## 조립하는 곳

조립하는 곳은 둘이고, 서로 따로입니다.

| 자리 | 도는 곳 | 만드는 것 |
|---|---|---|
| `service/apps/server/src/main.ts`의 `assembleServices` | 주 스레드(서버, 명령줄, MCP) | `Services`: 장부, 받기, 대기열, 색인, 뜻으로 찾기, 조회 |
| `service/apps/server/src/worker-assembly.ts`의 `assembleWorker` | 일꾼 스레드마다 | 장부 연결 하나와 작업 처리기 |

주 스레드에 부품을 더해도 일꾼에는 생기지 않습니다. 작업에서 쓸 부품은 `assembleWorker`에도 넣습니다.

일꾼의 처리기는 `createPipelineHandlers`를 `with…` 함수로 겹겹이 감싼 것입니다. 안에서 밖으로 묶음 파일, 분류, 메일, 코드와의 어긋남, 문서 갈래, 벡터, 글 표지, 기본 프로젝트 순서입니다. 감싸는 함수를 더할 때는 안쪽이 돌려준 `next`(다음 작업들)를 버리지 않습니다. 버리면 그 뒤의 걸음이 소리 없이 끊깁니다.

장부는 `init: true`일 때만 새로 만듭니다. 이 값을 주는 명령은 `init`과 `serve`뿐입니다.

## 요청이 지나는 길

`service/apps/server/src/app.ts`의 `buildApp`이 정한 차례입니다.

1. `service/apps/server/src/security.ts`의 `registerSecurity`: Host와 Origin, 본문 형식을 봅니다.
2. `service/apps/server/src/lock.ts`의 `registerLock`: 쿠키나 `Authorization: Bearer`의 열쇠를 봅니다.
3. `service/apps/server/src/routes/index.ts`의 `registerRoutes`: 옛 화면용 `/api/*`와 `/api/v1/*`를 답니다.
4. `service/apps/server/src/static.ts`: 화면 파일을 내보냅니다.

잠금이 있어도 Origin 검사는 필요합니다. 쿠키는 포트를 가리지 않아, 같은 PC의 다른 포트에서 도는 화면의 요청에도 실릴 수 있기 때문입니다.

경로 함수는 `service/apps/server/src/routes/context.ts`의 `scopeOf`, `parseInput`, `unwrap`, `checkOutput`으로 범위를 정하고 입력과 응답을 검사합니다. 요청의 약속은 `guide/api/overview.md`에 있습니다.

## 프로세스와 스레드

| 무엇 | 언제 뜨나 | 특징 |
|---|---|---|
| `ragdb serve` | 사용자가 켤 때 | `127.0.0.1`에만 묶임. 주 스레드가 요청을, 일꾼 스레드가 작업을 맡음 |
| 일꾼 스레드 | 서버가 뜰 때. 명령줄은 작업을 돌릴 때 | 기본 수는 `defaultWorkerCount`(코어 수에서 하나 뺀 값, 최대 4) |
| 찾기 스레드 | 뜻으로 찾기의 첫 요청 | `service/apps/server/src/embedding/finder-entry.ts`. 읽기 전용이고, 쉬면 꺼짐 |
| 명령줄 | 명령마다 | 서버 없이 같은 조립을 하고 일꾼도 제 프로세스에서 돌림 |
| `ragdb mcp` | 내 Claude가 띄울 때 | 표준 입출력만 씀. 포트를 열지 않음 |

서버와 명령줄이 같은 장부를 동시에 쓸 수 있습니다. 그래서 쓰기는 모두 `service/packages/store/src/write-tx.ts`의 `withWriteTx`(`store.write`)를 거칩니다.

- 잠겨 있으면 기다렸다가 다시 합니다. 넘긴 함수가 두 번 불릴 수 있으므로 그 안에서 파일을 쓰거나 요청을 보내지 않습니다.
- 안에서는 받은 `trx`만 씁니다. `store.db`를 쓰면 자기 자신을 기다리며 멈춥니다.

## 저장되는 자리

데이터 폴더의 자리는 `service/packages/core/src/data-home.ts`가 정합니다.

| 파일 | 다시 만들 수 있나 |
|---|---|
| `workspace.db` | **아니요.** 받은 기록, 분류, 사용자의 답이 모두 여기 있음 |
| `blobs/` | **아니요.** 원본의 복사본 |
| `derived/` | 예. 원본에서 다시 읽음 |
| `search.db` | 예. `ragdb reindex` |
| `vectors.db` | 예. 다시 계산해야 하고, 바깥 API를 쓰면 돈이 듦 |
| `access-key`, `embedding-key`, `llm-keys.json` | 열쇠. 장부, 응답, 기록에 싣지 않음 |

표의 이름과 칸은 `guide/design/tables.md`에 있습니다.

## 범위와 볼 수 있는 자료

모든 질의는 `Scope`(작업 공간, 프로젝트, 사람)를 받습니다. `projectId`가 `null`이면 작업 공간 전체입니다.

자료를 읽는 질의는 `service/packages/store/src/visible-items.ts`의 둘 가운데 하나에서 시작합니다.

- `visibleItems`: 목록과 수. 비밀 의심이나 격리된 자료도 이름은 보입니다.
- `bodyVisibleItems`: 본문이나 이름을 LLM, 색인, 파일로 내보낼 때. 비밀 의심, 격리, 정리에서 뺀 자료가 빠집니다.

잘못 골라도 시험이 자동으로 잡아 주지 않습니다. 글이나 이름이 밖으로 나가는 길이면 `bodyVisibleItems`를 씁니다.

## 이런 걸 고치려면 여기

| 고칠 것 | 자리 | 함께 읽을 문서 |
|---|---|---|
| 받기의 규칙, 같은 자료 판정 | `service/packages/ingest/src/receive.ts` | `guide/flow/ingest.md` |
| 새 파일 형식 읽기 | `service/packages/extract`. 종류를 정하는 자리도 함께 | 그 꾸러미의 `README.md`, `guide/flow/ingest.md`의 「새 파일 형식을 더할 때」 |
| 받은 뒤의 걸음 | `service/apps/server/src/pipeline.ts`, `service/apps/server/src/worker-assembly.ts` | `guide/flow/ingest.md` |
| 비밀 값 규칙, 격리 | `service/packages/core/src/secret-rules.ts`, `service/apps/server/src/quarantine.ts` | `guide/domain/rules.md` |
| 카테고리 분류 | `service/apps/server/src/classify` | `guide/domain/rules.md` |
| 낱말 검색의 순위 | `service/packages/search/src` | `guide/flow/search.md` |
| 뜻으로 찾기 | `service/apps/server/src/embedding` | `guide/flow/search.md` |
| LLM에 보내는 글 | `service/apps/server/src/llm/service.ts` | `guide/flow/llm-and-egress.md` |
| 문서와 코드의 어긋남 | `service/apps/server/src/drift` | `guide/flow/project-space.md` |
| 문서 갈래의 규칙 | `service/apps/server/src/projects/docs/clues.ts` | `guide/flow/project-space.md` |
| MCP 도구 | `service/apps/server/src/mcp/tools.ts` | `guide/api/mcp.md` |
| 명령줄 | `service/apps/cli/src/cli.ts` | `guide/api/cli.md` |
| 표와 칸 | `service/packages/store/src/migrations` | `guide/design/tables.md` |
| 원본을 지우는 규칙 | `service/packages/ingest/src/disk` | `guide/flow/disk-cleanup.md` |
| 기능마다의 LLM 필요 여부 표시 | `service/packages/queries/src/library/features.ts` | `guide/flow/llm-and-egress.md` |
| 화면 | `web/src/real` | `guide/design/web.md` |
