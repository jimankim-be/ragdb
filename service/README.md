# service — 로컬 서버와 명령줄 도구

자료를 받아 읽고, 분류하고, 색인하고, 화면과 Claude에 내주는 쪽입니다. Node.js, TypeScript, SQLite로 만들었고 `web`과 따로 설치하는 npm 작업 공간입니다.

## 켜는 법

Node.js 22.17 이상과 Git이 필요합니다. TypeScript를 그대로 실행하므로(`--experimental-strip-types`) 빌드 단계가 없습니다.

```powershell
# 화면 빌드 (web 폴더에서 한 번)
npm ci
npm run build:real

# 서버 (service 폴더에서)
npm ci
$env:RAGDB_HOME = "D:\my-library-data"
npm run ragdb -- serve
```

서버를 띄운 창에 나온 `unlock` 주소를 브라우저에서 한 번 엽니다. 다음부터는 `http://127.0.0.1:5273`으로 들어갑니다.

화면을 고치면서 볼 때는 `npm run serve:web`으로 서버를 띄우고, `web`에서 `npm run dev`로 개발 서버(5174)를 띄웁니다.

## 주요 명령

`npm run ragdb -- <명령>` 또는 `node bin/ragdb.mjs <명령>`으로 부릅니다.

| 명령 | 하는 일 |
| --- | --- |
| `init` | 데이터 폴더와 장부를 만듭니다. 몇 번 돌려도 같습니다 |
| `doctor` | 실행 환경, 데이터 폴더, 색인의 상태를 살핍니다. 아무것도 바꾸지 않습니다 |
| `ingest <경로>` | 폴더나 파일을 넣고, 읽기와 색인이 끝나면 영수증을 냅니다 |
| `items` | 받은 자료 목록 |
| `search <말>` | 본문 검색 |
| `eval-search <질문.jsonl>` | 답을 아는 질문으로 검색 품질을 잽니다 |
| `reindex` | 낱말 색인을 다시 만듭니다 |
| `export-index` | LLM이 읽을 Markdown 색인을 씁니다 |
| `dataset-export [이름]` | 데이터세트를 `chunks.jsonl`로 내보냅니다 |
| `serve` | HTTP 서버를 띄웁니다. 기본 포트는 5273입니다 |
| `mcp` | 읽기 전용 MCP 서버를 표준 입출력으로 돌립니다 |

명령마다의 선택은 `node bin/ragdb.mjs --help`에 있습니다. 끝 번호는 `0` 됨, `1` 실패, `2` 쓰는 법이 틀림, `3` 필요한 것이 없어 막힘입니다.

## 환경 변수

| 이름 | 뜻 |
| --- | --- |
| `RAGDB_HOME` | 데이터 폴더. 없으면 `<사용자 홈>/.ragdb` |
| `RAGDB_WEB_DIR` | 화면 빌드 결과물의 자리. 없으면 `web/dist-real` |
| `RAGDB_WORKERS` | 일꾼 스레드 수. 없으면 코어 수에 맞춰 정합니다 |

데이터 폴더의 모양은 이렇습니다. 지워도 되는 것은 `search.db`이고 `reindex`로 다시 만듭니다.

```
<RAGDB_HOME>/
  workspace.db    장부
  search.db       낱말 색인
  blobs/          복사한 원본
  derived/        원본에서 읽어 낸 글
  access-key      접속 열쇠
```

## 구조

```
bin/              실행기
apps/cli/         명령줄 도구
apps/server/      HTTP 서버, 흐름 잇기, 분류, 프로젝트, LLM·임베딩 연결, MCP
packages/
  contract/       화면과 서버가 함께 쓰는 형식, v1 요청 스키마
  core/           포트, 조회 범위(Scope), 흐름의 걸음, 제외 규칙, 비밀 값 규칙
  store/          표, 이주, 쓰기 트랜잭션, '볼 수 있는 자료' 조회
  blobstore/      원본 보관소
  ingest/         훑기와 받기, 살펴보기, 디스크 정리의 파일 쪽
  jobs/           작업 대기열과 일꾼 스레드
  extract/        형식별 글 뽑기
  search/         낱말 색인과 검색
  queries/        화면이 부르는 조회
  testkit/        시험 도우미
fixtures/         시험 자료(생성물)
eval/             검색 품질을 재는 자료와 질문
e2e/              끝에서 끝까지 시험, 규모 측정
```

자료를 넣으면 작업이 이 차례로 이어집니다. 도중에 꺼져도 다시 켜면 남은 것부터 합니다.

```
훑기(scan) → 받기(receive_files) → 읽기(extract_blob) → 색인(index_text) → 묶음 닫기(finish_batch)
```

걸음을 잇는 코드는 `apps/server/src/pipeline.ts`, 부품을 조립하는 곳은 `apps/server/src/main.ts`입니다.

### 의존 규칙

```
contract ← core ← store ← blobstore · ingest · jobs · extract · search · queries ← apps/server ← apps/cli
```

`scripts/rules.test.ts`가 소스를 읽어 확인합니다.

- `contract`는 다른 꾸러미를 가져오지 않고, `core`는 `contract`만 가져옵니다.
- `blobstore`부터 `queries`까지는 서로 가져오지 않습니다. `core`의 포트와 `store`의 표로만 만나고, 구현은 `apps/server`가 넘겨 줍니다.
- `better-sqlite3`를 가져오는 파일은 `packages/store/src/sqlite.ts` 하나입니다.
- 제품 코드는 시험 도우미(`@ragdb/testkit`, `@ragdb/store/testing`)를 가져오지 않습니다.
- `web`의 파일을 가져오지 않습니다. 화면 형식은 `packages/contract/web-snapshot`의 사본으로 봅니다.
- 상대 가져오기에는 `.ts` 확장자를 적습니다. `enum`, `namespace`, 생성자 매개변수 속성은 쓰지 않습니다.

## 기능을 더할 때

1. `packages/contract/src/v1`에 요청과 응답의 스키마를 적습니다.
2. 표가 필요하면 `packages/store/src/migrations`에 새 이주 파일을 더합니다. 있는 이주 파일은 고치지 않습니다.
3. 맡을 꾸러미나 `apps/server/src`에 구현합니다. 함수의 첫 인자는 `Scope`이고, 자료를 읽는 조회는 `store`의 `visibleItems`나 `bodyVisibleItems`에서 시작합니다. 장부에 쓸 때는 `store.write`를 씁니다.
4. `apps/server/src/routes/v1`에 요청을 붙입니다. 명령줄에서도 쓸 기능이면 `apps/cli/src/cli.ts`에 더합니다.
5. 시험을 더하고 `npm run check`를 돌립니다.

화면이 쓰는 형식(`web/src/model`, `web/src/api`)을 바꿨으면 `npm run contract:snapshot`, `npm run contract:gen`, `npm run contract:defs -w @ragdb/contract` 차례로 사본을 맞춥니다.

## 안전 규칙

- 서버는 `127.0.0.1`에만 묶습니다. 모든 요청에서 Host와 Origin을 검사합니다(`apps/server/src/security.ts`).
- `/api/` 요청에는 접속 열쇠로 받은 쿠키가 필요합니다(`apps/server/src/lock.ts`).
- 자료가 이 PC 밖으로 나가는 길은 전송 관문 `apps/server/src/egress.ts` 하나입니다. 비밀 값이 의심되거나 격리된 자료는 막고, 나간 것은 기록합니다. LLM이나 바깥 임베딩에 보낼 때는 사용자의 승인도 받습니다.
- 원본 파일을 지우는 기능은 디스크 정리뿐입니다(`packages/ingest/src/disk`). 사용자가 켜고, 고르고, 확인한 것만 지웁니다.
- 넣은 저장소에서는 정해 둔 읽기용 git 명령만 부르고, 저장소의 설정이 다른 프로그램을 띄우지 못하게 합니다(`packages/ingest/src/git.ts`).
- 시험할 때는 `RAGDB_HOME`을 임시 폴더로 줍니다.

## 점검

저장소를 새로 받았으면 `npm run fixtures`를 한 번 돌립니다. Windows의 git이 받지 못하는 긴 경로의 시험 자료를 만듭니다.

```powershell
npm run fixtures              # 시험 자료 만들기 (처음 한 번)
npm run check                 # 형식 검사, 린트, 시험 자료 대조, 시험, 명령줄 실행
npm run check:pkg -- ingest   # 꾸러미 하나만
npm run e2e                   # 끝에서 끝까지
npm run contract:check        # 화면 형식의 사본과 지금의 web 비교
```

메모리가 모자라면 `npx vitest run --maxWorkers=2`로 나눠 돌립니다. 시험 자료는 지어낸 도서관 대출 관리 시스템이고, `fixtures/`가 정의와 다르다고 나오면 `npm run fixtures`로 다시 만듭니다.
