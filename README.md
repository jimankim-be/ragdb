<h1 align="center">자료 정리 도우미</h1>

<p align="center">
  흩어진 문서, 메일, 소스 코드를 모아 LLM이 읽을 수 있게 정리하는 로컬 프로그램
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-22.17%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.17 이상">
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white" alt="SQLite">
  <img src="https://img.shields.io/badge/MCP-read--only-555555" alt="읽기 전용 MCP">
</p>

<p align="center">
  <a href="#왜-만들었나">왜 만들었나</a> ·
  <a href="#주요-기능">주요 기능</a> ·
  <a href="#빠른-시작">빠른 시작</a> ·
  <a href="#claude에-연결하기">Claude 연결</a> ·
  <a href="#프로젝트-공간">프로젝트 공간</a> ·
  <a href="#로드맵">로드맵</a>
</p>

<p align="center">
  <img src="assets/screen-home.png" alt="다음 할 일, 프로젝트에서 손볼 것, 받은 자료의 수를 보여 주는 홈 화면" width="820">
</p>

폴더를 고르면 안에 든 파일을 읽고, 분류하고, 색인합니다. 정리한 자료는 쓰던 Claude에 연결하거나 파일로 내보내 다른 LLM과 RAG에 넣습니다. 분류와 검색에는 LLM이 필요 없습니다.

> 개발 중인 로컬 버전입니다.

## 왜 만들었나

새 프로젝트에 들어가면 업무를 잘 모르는 채로 소스 코드와 문서부터 읽게 됩니다. LLM에 맡기면 빨라지지만, 그 전에 자료를 찾아 모으는 일은 프로젝트가 바뀔 때마다 처음부터 다시 해야 했습니다. 이 준비 과정을 도구로 만들어 계속 쓰려고 시작했습니다.

- **자료가 여러 곳에 있습니다.** 저장소, 공유 드라이브, 메일, 다운로드 폴더에 나뉘어 있고 형식도 제각각입니다.
- **폴더째 넣으면 쓸모가 떨어집니다.** 다운로드 폴더에는 업무 문서와 설치 파일이 섞여 있습니다. 넣기 전에 걸러야 합니다.
- **문서는 코드보다 늦게 바뀝니다.** LLM이 옛 문서를 읽으면 틀린 답을 합니다.
- **같은 LLM을 써도 결과가 다릅니다.** 팀원마다 다른 자료를 주고 다르게 지시하기 때문입니다.

목표는 같은 프로젝트를 맡은 사람이 어떤 LLM으로 물어도 같은 자료를 근거로 답을 얻는 것입니다.

## 주요 기능

| 기능 | 설명 |
|---|---|
| **살펴보고 넣기** | 폴더를 먼저 훑어 받을 만한 파일을 골라 줍니다. 받은 뒤에도 묶음째 되돌릴 수 있습니다. |
| **여러 형식 읽기** | Word, PDF, 한글(HWP, HWPX), Excel, PowerPoint, HTML, 메일(EML, MBOX), 소스 코드, ZIP을 읽습니다. |
| **자동 분류** | 규칙으로 카테고리를 나누고 근거를 남깁니다. 애매한 자료는 질문함에 모아 물어봅니다. |
| **프로젝트** | 저장소와 문서를 프로젝트로 묶고, 다른 폴더에 흩어진 관련 자료를 찾아 줍니다. |
| **검색** | 파일 이름과 본문에서 낱말로 찾습니다. 임베딩 모델(Ollama 또는 외부 API)을 연결하면 뜻이 비슷한 글도 찾습니다. |
| **문서와 코드 비교** | 문서에 적힌 이름이 코드에 없으면 알려 줍니다. 프로젝트별로 연결한 Claude가 그 문서를 읽을 때는 절마다 관련 코드의 위치도 함께 알려 줍니다. |
| **데이터세트** | 조건에 맞는 자료만 골라 `chunks.jsonl`로 내보냅니다. |
| **Claude 연결** | 읽기 전용 MCP 서버로 Claude가 자료를 직접 찾아 읽습니다. |
| **프로젝트 폴더로 받기** | 안내 문서(`CLAUDE.md`), 갈래별 문서, 문서와 코드의 연결을 폴더 하나로 내보냅니다. |
| **LLM 연결 (선택)** | 자신의 API 키를 넣으면 요약, 분류 제안, 문서 수정안을 받을 수 있습니다. 보내기 전에 내용과 분량을 보여 주고 승인을 받습니다. |
| **디스크 정리** | 오래된 `node_modules`, 중복 파일, 받다 만 파일을 찾아 확인을 받고 비웁니다. |

프로젝트를 만들 때는 저장소 이름, 이슈 번호, 파일 내용 같은 단서로 관련 자료를 찾습니다. 확실한 것만 미리 선택하고 나머지는 직접 고릅니다.

<p align="center">
  <img src="assets/screen-project.png" alt="프로젝트의 다음 할 일, 문서에 빠진 API 주소와 환경 변수, 채워진 정도를 보여 주는 화면" width="820">
</p>

## 동작 방식

<p align="center">
  <img src="assets/core-features.png" alt="문서, 저장소, 메일을 넣으면 자동 분류를 거쳐 색인과 데이터세트가 되고, Claude와 다른 LLM이 이를 읽는 흐름" width="640">
</p>

자료는 목록에 한 번만 등록하고, 카테고리와 프로젝트는 그 자료를 가리킵니다. 그래서 파일을 복사하지 않고도 한 문서를 여러 프로젝트에 넣을 수 있습니다. 질문에 답하는 것은 사용자의 LLM이고, 이 프로그램은 LLM이 읽을 자료를 준비합니다.

넣기부터 디스크 정리까지 업무 단위로 나눈 그림은 [업무 흐름](docs/workflows/README.md)에 있습니다. 코드 구조는 [service](service/README.md)와 [web](web/README.md)의 README에 있습니다.

## 빠른 시작

Node.js 22.17 이상과 Git이 필요합니다. 아래 명령은 Windows PowerShell 기준입니다.

**1. 화면 빌드**

```powershell
cd web
npm ci
npm run build:real
```

**2. 서버 실행**

```powershell
cd ..\service
npm ci
$env:RAGDB_HOME = "D:\my-library-data"
node bin/ragdb.mjs serve
```

`RAGDB_HOME`은 자료를 보관할 폴더입니다. 정하지 않으면 사용자 홈의 `.ragdb`를 씁니다.

**3. 접속**

터미널에 나온 `unlock` 주소를 브라우저에서 한 번 엽니다. 다음부터는 `http://127.0.0.1:5273`으로 접속합니다. `unlock` 주소에는 접속 키가 들어 있으니 공유하지 마세요.

처음이라면 **넣기**에서 폴더를 고르거나 **시작하기**에서 프로젝트를 만들어 보세요.

### Claude에 연결하기

**내 Claude에 붙이기** 메뉴에서 PC 경로가 채워진 설정을 복사해 붙여 넣습니다. Claude Code용 명령과 Claude Desktop용 JSON이 있습니다. **프로젝트** 화면의 **내 Claude에 붙이기** 탭에서 복사하면 그 프로젝트의 자료만 보여 줍니다.

연결하면 Claude가 다음 도구를 쓸 수 있습니다. 모두 읽기 전용입니다.

| 도구 | 하는 일 |
|---|---|
| `search_text` | 본문 검색 |
| `search_meaning` | 낱말과 뜻으로 찾기. 뜻으로 찾기가 꺼져 있으면 낱말로 찾고 그렇다고 알림 |
| `read_item` | 자료 읽기 |
| `list_items` | 자료 목록 |
| `list_sources` | 자료를 가져온 폴더와 저장소 목록 |
| `list_categories` | 카테고리 목록 |
| `project_guide` | 저장소와 문서 상태를 정리한 안내문 (프로젝트별로 연결했을 때) |

### 명령줄에서 쓰기

`service` 폴더에서 실행합니다.

```powershell
node bin/ragdb.mjs init                          # 데이터 폴더 만들기 (처음 한 번)
node bin/ragdb.mjs ingest D:\docs                # 폴더 넣기
node bin/ragdb.mjs search 연체료                  # 본문 검색
node bin/ragdb.mjs export-index --out D:\index   # LLM용 Markdown 색인 내보내기
```

전체 명령은 `node bin/ragdb.mjs --help`로 볼 수 있습니다.

## 데이터와 보안

- **로컬 실행**: 서버는 `127.0.0.1`에서만 접속을 받습니다. 자료와 색인은 `RAGDB_HOME`에 저장합니다.
- **원본 보존**: 넣은 파일의 원본은 고치지 않습니다. 파일을 지우는 기능은 디스크 정리뿐이고, 지우기 전에 확인을 받습니다.
- **비밀 값 차단**: 비밀번호, API 키, 주민등록번호로 보이는 내용이 있으면 격리합니다. 직접 풀기 전에는 LLM에 전달하지 않습니다.
- **전송 승인**: 외부 API로 자료를 보낼 때는 먼저 승인을 받고 기록을 남깁니다.
- **Claude 연결**: MCP로 연결한 Claude가 읽은 내용은 그 대화에 들어갑니다. 건마다 승인을 묻지는 않지만 전송 기록은 남습니다.

## 프로젝트 공간

프로젝트 단위로 자료를 묶고, 문서와 코드를 이어 어떤 LLM에서든 같은 근거로 쓰는 것이 목표입니다. 지도와 폴더로 받기는 지금 쓸 수 있고, 팀 공유와 스킬은 로드맵에 있습니다.

<p align="center">
  <img src="assets/vision.png" alt="GitHub와 GitLab을 포함한 자료를 프로젝트로 묶고 문서와 코드를 연결해 여러 LLM에서 쓰는 모습" width="640">
</p>

### 데이터 지도

어떤 질문에 어떤 문서를 읽어야 하는지 적은 안내 문서입니다. LLM은 지도에서 필요한 문서를 고르고, 문서와 연결된 코드만 열어 확인합니다. 연결마다 확실한 정도를 표시해, 불확실한 것은 코드를 보고 판단하게 합니다.

<p align="center">
  <img src="assets/vision-map.png" alt="질문에서 지도, 문서, 연결된 코드 순서로 찾아 답하는 흐름" width="600">
</p>

### 팀과 공유

지도, 문서, 코드 연결 정보를 폴더 하나로 받아 나눕니다. 같은 폴더를 받은 사람은 다른 LLM을 써도 같은 자료를 같은 순서로 읽습니다.

<p align="center">
  <img src="assets/vision-share.png" alt="같은 프로젝트 공간을 받은 두 사람이 서로 다른 LLM으로 같은 근거를 찾는 모습" width="600">
</p>

### 스킬 공유

`/create-ticket`, `/review-ticket`처럼 팀이 쓰는 스킬도 프로젝트 공간에 넣습니다. 작업 순서와 결과 양식을 맞추기 위한 것이고, 실행은 각자의 LLM이 합니다.

<p align="center">
  <img src="assets/vision-skills.png" alt="두 사람이 같은 스킬로 서로 다른 요청을 분석해 같은 양식의 티켓을 만드는 모습" width="600">
</p>

## 로드맵

- [x] 문서, 메일, 로컬 저장소 넣기
- [x] 자동 분류, 검색, 데이터세트
- [x] 프로젝트 만들기와 흩어진 자료 찾기
- [x] Claude 연결 (MCP), 프로젝트별 연결
- [x] 디스크 정리
- [x] 임베딩 연동 (의미 검색)
- [x] LLM API 연동 (분류 제안, 요약)
- [x] 문서와 코드 연결, 데이터 지도, 프로젝트를 폴더로 받기
- [ ] GitHub, GitLab에서 저장소 가져오기
- [ ] 프로젝트 공간의 팀 공유와 스킬
- [ ] 여러 사람이 쓰는 SaaS

## 개발

| 폴더 | 내용 |
|---|---|
| [`service`](service/README.md) | 서버, 명령줄, MCP (Node.js, Fastify, SQLite) |
| [`web`](web/README.md) | 화면 (React, Vite, Tailwind CSS) |
| [`guide`](guide/index.md) | 구조, 흐름, API, 표, 용어, 코드 컨벤션 문서와 문서별 코드 위치 |
| [`docs/workflows`](docs/workflows/README.md) | 업무 단위로 나눈 흐름 그림 |
| [`docs/design`](docs/design/README.md) | 큰 기능을 만들기 전에 쓰는 설계 글 |
| [`.claude`](.claude) | 설계부터 마무리까지의 개발 과정 스킬, 자주 하는 일의 스킬, 에이전트 역할 |

LLM으로 코드를 읽거나 고칠 때는 [`CLAUDE.md`](CLAUDE.md)부터 읽게 합니다. 이 저장소도 프로젝트 공간과 같은 구조(지도, 문서, 코드 위치, 스킬)로 되어 있습니다. API 목록, 표 목록, 문서별 코드 위치는 코드에서 만들며, `service`에서 `npm run guide`로 다시 만듭니다.

변경한 뒤에는 `web`과 `service`에서 각각 검사를 돌립니다. `service`는 처음 한 번 `npm run fixtures`로 시험 자료를 만듭니다.

```powershell
npm run check
```

## 라이선스

[MIT](LICENSE)
