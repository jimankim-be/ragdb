# 명령줄

> 읽을 때: `ragdb` 명령의 선택과 끝 번호, 명령이 부르는 함수, 새 명령을 더하는 법을 알고 싶을 때

명령의 전체 설명은 `node bin/ragdb.mjs --help`가 냅니다(`service`에서). 글의 원본은 `service/apps/cli/src/cli.ts`의 `USAGE`입니다. 환경 변수는 `service/README.md`에 있습니다.

## 먼저 알아 둘 것

- **`RAGDB_HOME`을 주지 않으면 사용자의 홈에 있는 `.ragdb`가 열립니다.** 시험할 때는 늘 임시 폴더를 줍니다.
- 읽기만 하는 것처럼 보이는 `items`와 `search`도 장부를 열면서 밀린 이주를 돌립니다. 되돌리는 이주는 없습니다. 장부를 읽기 전용으로 여는 것은 `doctor`뿐입니다.
- 명령은 서버를 거치지 않습니다. 서버와 같은 조립(`assembleServices`)을 제 프로세스에서 합니다. 서버가 켜져 있어도 됩니다.
- 장부를 새로 만드는 명령은 `init`과 `serve`뿐입니다. 나머지는 장부가 없으면 실패합니다.

## 명령

| 명령 | 하는 일 | 선택 |
|---|---|---|
| `init` | 데이터 폴더와 장부를 만듦. 여러 번 돌려도 같음 | |
| `doctor` | Node, git, SQLite, 장부, 색인의 상태 | |
| `ingest <경로>` | 폴더나 파일 하나를 받고 끝까지 읽음 | `--kind`, `--storage`, `--name`, `--rehash` |
| `items` | 받은 자료 목록 | `--q`, `--limit` |
| `search <말>` | 본문에서 찾기 | `--limit`, `--mode`, `--project`, `--kind`, `--path` |
| `eval-search <질문.jsonl>` | 답을 아는 질문으로 찾기의 품질을 잼 | `--project`, `--yes` |
| `reindex` | 낱말 색인을 다시 만듦 | |
| `export-index` | LLM이 읽을 `.md` 색인을 씀 | `--out` |
| `dataset-export [이름]` | 데이터세트를 조각 jsonl로 씀. 이름이 없으면 목록 | `--out` |
| `serve` | HTTP 서버와 화면 | `--port`, `--allow-origin`, `--web-dir` |
| `mcp` | 표준 입출력 MCP 서버 | `--project` |

### 값의 뜻

- `ingest --kind`: `auto`, `folder`, `git`, `sync`. `auto`는 뿌리에 `.git`이 있으면 `git`입니다.
- `ingest --storage`: `copy`는 원본을 보관소에 복사하고, `reference`는 자리만 적습니다. 기본은 `folder`가 `copy`, 나머지가 `reference`입니다.
- `search --mode`: `words`는 낱말만, `mixed`는 뜻도 섞습니다. 기본은 뜻으로 찾기를 켰으면 `mixed`입니다.
- `search --project`: 이름이나 ID를 받습니다. `mcp --project`는 ID(`prj_…`)만 받습니다.
- `serve --allow-origin`: 화면 개발 서버의 출처. `localhost`와 `127.0.0.1`만 받고, 여러 번 줄 수 있습니다. 주소를 여는 선택이 아닙니다.

### 밖으로 나가는 명령

`search`와 `eval-search`는 바깥 임베딩 API를 쓰도록 켜 두었으면 질문을 밖으로 보냅니다.

- `search`는 '어디서나'로 승인한 때만 보냅니다. 아니면 낱말로만 찾습니다.
- `eval-search`는 질문이 여럿 나가므로 `--yes`를 줘야 합니다.

`mcp`가 내주는 글도 밖으로 나가는 것으로 다룹니다(`guide/api/mcp.md`).

## 끝 번호

`service/apps/cli/src/cli.ts`의 `EXIT`입니다.

| 번호 | 뜻 |
|---|---|
| 0 | 됨 |
| 1 | 실패. 일부를 읽지 못한 `reindex`도 여기 |
| 2 | 쓰는 법이 틀림. 모르는 명령이나 틀린 값 |
| 3 | 설정이나 승인을 기다려 하지 못함 |

## 도는 차례

1. `service/bin/ragdb.mjs`: Node의 판(22.17 이상)을 보고, 형식 걷기를 켠 채로 다시 띄웁니다.
2. `service/apps/cli/src/main.ts`: 끝 번호를 프로세스에 넘깁니다.
3. `service/apps/cli/src/cli.ts`의 `runCli`: 인자를 읽고 명령마다의 함수로 보냅니다.

| 자리 | 명령 |
|---|---|
| `service/apps/cli/src/cli.ts` | `init`, `doctor`, `ingest`, `items`, `reindex`, `serve` |
| `service/apps/cli/src/search.ts`의 `runSearch`, `runEval` | `search`, `eval-search` |
| `service/apps/cli/src/export.ts`의 `cmdExportIndex`, `cmdDatasetExport` | `export-index`, `dataset-export` |
| `service/apps/cli/src/access.ts`의 `cmdMcp`, `prepareServeAccess`, `announceServeAccess` | `mcp`, `serve`의 잠금과 처음 열 주소 |

`ingest`는 제 묶음을 끝까지 돌린 뒤 분류와 갈래 나누기 같은 뒤의 걸음을 마칩니다. 서버가 같은 장부에서 일하고 있으면 남의 묶음은 건드리지 않습니다. 걸음의 내용은 `guide/flow/ingest.md`에 있습니다.

`serve`는 처음 열 주소를 적습니다. 그 주소에는 열쇠가 들어 있으므로 기록, 문서, 화면 갈무리에 남기지 않습니다.

## 명령을 더할 때

1. `runCli`에 갈래를 더하고 `USAGE`에 설명을 적습니다. 선택은 명령마다 정한 것만 받고, 모르는 선택은 2로 끝냅니다.
2. 새 일을 명령줄에만 두지 않습니다. 일은 `service/apps/server/src`에 두고, 명령과 요청이 같은 함수를 부르게 합니다.
3. 조립한 것은 끝에서 닫습니다. 닫지 않으면 일꾼이 남아 명령이 끝나지 않습니다.
4. 장부가 없을 때 만들지 않습니다. 경로를 잘못 준 사용자가 빈 장부를 보게 됩니다.
5. 시험은 `service/apps/cli/src/cli.test.ts`에 더합니다. 데이터 폴더는 늘 임시 폴더입니다.
