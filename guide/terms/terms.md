# 낱말의 뜻

> 읽을 때: 코드 주석, 화면, 문서에 나오는 낱말이 무엇을 가리키는지, 코드에서는 어떤 이름인지 알고 싶을 때

화면과 문서에는 왼쪽 말을 씁니다. 코드에서 찾을 때는 오른쪽 이름을 씁니다.

## 자료

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 자료 | 받은 파일 하나, 메일 한 통, 압축 안의 파일 하나 | `item` 표, `ItemId`(`itm_`) |
| 판 | 자료의 내용이 바뀔 때마다 생기는 줄. 옛 판도 남는다 | `item_revision` 표, `RevisionId` |
| 장부 | 자료의 사실과 사용자의 결정이 적힌 SQLite 파일 `workspace.db` | `Store` |
| 보관소 | 복사한 원본을 내용 해시로 모아 둔 폴더 `blobs/`. 고치지 않는다 | `createBlobStore` |
| 읽어 낸 글 | 원본에서 뽑은 Markdown. `derived/`에 있고 원본에서 다시 만든다 | `readText`, `derivedTextPath` |
| 복사 / 위치만 기억 | 원본을 보관소에 베끼는 것 / 원래 자리만 적어 두는 것 | `copied` / `referenced` |
| 수집 경로 | 자료를 가져온 폴더, 저장소, 동기화 폴더 | `source` 표, `SourceId`(`src_`) |
| 묶음 | 한 번에 받은 자료 무리. 되돌리기의 단위 | `batch` 표, `BatchId` |
| 영수증 | 묶음 하나의 결과. 저장하지 않고 줄에서 센다 | `batch_entry` 표, `countEntries` |
| 물리기 | 묶음 되돌리기와 수집 경로 떼기. 원본에는 손대지 않는다 | `service/apps/server/src/retract.ts` |
| 작업 공간 | 자료의 주인이 되는 단위. 지금은 하나 | `workspace` 표, `workspace_id` |

## 넣기

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 살펴보기 | 받지 않고 이름, 크기, 날짜만 훑는 일 | `service/packages/ingest/src/survey/` |
| 무더기 | 살펴본 파일을 같은 결정을 내릴 것끼리 나눈 것 | `BundleKey`, `classifyFile` |
| 둔 것 | 살펴보고 받지 않은 것. 나중에 받을 수 있다 | `BUNDLE_SIDE`의 `leave` |
| 섞인 폴더 / 정돈된 폴더 | 온갖 일이 쌓인 곳 / 한 일의 것만 있는 곳 | `SURVEY_VERDICTS`의 `mixed` / `tidy` |
| 걸음 | 받기부터 묶음 닫기까지 이어지는 작업 하나하나 | `service/packages/core/src/pipeline.ts` |
| 일꾼 | 걸음을 돌리는 스레드 | `service/apps/server/src/worker-assembly.ts` |

## 정리

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 카테고리 | 주제. 자료에 붙는다 | `category`, `item_category` 표 |
| 확정 / 가정 | 단서가 충분한 분류 / 단서가 하나뿐인 분류 | `confirmed` / `assumed` |
| 아직 자리 없음 | 맞는 카테고리를 찾지 못한 상태 | `unplaced` |
| 정리 대상이 아닐 수 있는 것 | 설치 파일, 임시 파일, 화면 캡처처럼 따로 묶어 둔 것 | `aside`, `asideKindOf` |
| 질문함 | 애매한 묶음을 사용자에게 묻는 곳 | `ask`, 주소는 `/organize/coordinator` |
| 종류 묶음 | 확장자로 나눈 큰 갈래(문서, 표, 설치 파일 …) | `TypeGroup`, `typeGroupOf` |
| 버전 묶음 | 이름의 표지(v2, 최종, 복사본)를 떼면 같은 자료들. 추정이다 | `guessChains` |
| 격리 구역 | 비밀 값이나 민감정보가 걸려 본문을 내주지 않는 자료가 머무는 곳 | `quarantine_reason`, `bodyVisibleItems` |
| 비밀 의심 | API 키, 토큰, 개인 키의 모양이 든 자료 | `secret_suspect` |
| 면 | 목록을 거르는 축(종류, 크기, 읽기 상태 …) | `facets` |

## 찾기

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 색인 | 찾기 위해 만들어 둔 목차. "RAG화"라고 쓰지 않는다 | |
| 낱말 색인 | 그 낱말이 실제로 든 글을 찾는 목차 `search.db` | `createSearchIndex` |
| 뜻으로 찾기 | 낱말이 달라도 뜻이 가까운 글을 찾는 것 | `service/apps/server/src/embedding/` |
| 벡터 | 글을 숫자 줄로 바꾼 것. 뜻이 비슷하면 숫자도 비슷하다. `vectors.db`에 있다 | `service/apps/server/src/embedding/vector-store.ts` |
| 조각 | 긴 글을 찾기 좋게 자른 토막 | `chunkText`, `TextChunk` |
| 물러남 | 뜻으로 찾지 못해 낱말로 찾은 것. 까닭을 함께 낸다 | `FALLBACK_REASONS` |
| 데이터세트 | 조건에 맞는 자료를 골라 내보내는 꾸러미. 조건은 조합법이라 한다 | `DatasetRecipe`, `chunks.jsonl` |

## 프로젝트 공간

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 프로젝트 | 자료를 가리키는 이음의 모음. 자료를 담는 곳이 아니다 | `project_item` 표, `ProductProjectId`(`prj_`) |
| 기본 프로젝트 | 처음부터 있는 프로젝트. 받은 자료는 모두 여기에 이어진다 | `is_default` |
| 뼈대 | 통째로 그 프로젝트의 것인 저장소와 폴더 | `FrameRepo`, `FrameDoc` |
| 단서 | 뼈대에서 뽑은, 흩어진 자료를 알아보는 표시 | `extractClues` |
| 흩어진 것 | 뼈대 밖에 있지만 그 프로젝트의 것으로 보이는 자료 | `service/apps/server/src/classify/scatter.ts` |
| 문서 갈래 | 설계, 흐름, API, 용어, 업무, 정한 것, 받은 자료 | `DOC_KIND_KEYS` |
| 이음 | 문서의 절 하나와 코드의 자리를 잇는 줄 | `SectionLink`, `linksOfDoc` |
| 확실 / 아마 | 자리가 하나로 정해짐 / 코드를 열어 봐야 함 | `SURE_WHY`, `isSure` |
| 어긋남 | 문서에 적힌 이름이 지금 코드와 다름 | `drift`, `createJudge` |
| 오래됨 | 문서가 가리키는 코드가 문서보다 한참 뒤에 바뀜 | `STALE_GAP_DAYS` |
| 안내문 | 프로젝트에 붙은 LLM이 먼저 읽는 글. 장부에서 짓는다 | `project_guide`, `service/apps/server/src/projects/guide.ts` |
| 지도 | 받은 폴더 맨 위의 `CLAUDE.md`. 질문마다 읽을 문서를 가리킨다 | `mapText` |

"이음"은 두 가지로 쓰입니다. 자료와 프로젝트의 이음(`project_item`)과, 문서의 절과 코드의 이음(`SectionLink`)입니다. 글에 쓸 때는 어느 쪽인지 드러나게 적습니다.

"확실"도 셋입니다. 문서와 코드의 이음은 `SURE_WHY`, 흩어진 것은 `ScatterConfidence`, 디스크 정리는 `DISK_CONFIDENCES`가 정합니다. 기준은 `guide/domain/rules.md`에 있습니다.

## 밖으로 보내기

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 전송 관문 | 이 PC 밖으로 나가는 글이 지나는 한 곳 | `createEgressGate`, `release` |
| 전송 기록 | 언제, 어디로, 몇 건 나갔는지. 막은 것도 적고 보낸 글은 적지 않는다 | `egress_log` 표 |
| 승인 | LLM이나 바깥 임베딩에 보내기 전에 받는 사용자의 허락 | `approved`, `llm_consent` 표, `queryApproval` |
| 내 Claude | 사용자가 따로 쓰는 LLM. MCP로 붙어 자료를 읽어 간다 | `ragdb mcp` |
| 등급 | 기능마다 모델 없이 됨 / 이 PC의 모델 / LLM 필요 | `none` / `local` / `llm` |

## 디스크 정리

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 비우다 | 원래 파일을 휴지통으로 보내거나 지우는 것. 받은 자료를 물리는 것과 다르다 | `cleanup` |
| 부품 폴더 | `node_modules`처럼 명령으로 다시 만드는 폴더 | `parts-dir`, `PARTS_DIR_NAMES` |
| 바로 지움 / 휴지통으로 | 되돌릴 수 없는 길 / 되돌릴 수 있는 길 | `purge` / `trash` |
| 울타리 | 시험할 때 훑고 지우는 범위를 가두는 폴더 | `RAGDB_SURVEY_SANDBOX`, `fenceOf` |
| 정리 기록 | 원래 파일에 한 일의 기록 | `disk_cleanup_run`, `disk_cleanup_item` 표 |

## 코드의 낱말

| 말 | 뜻 | 코드의 이름 |
|---|---|---|
| 범위 | 누가, 어느 작업 공간의, 어느 프로젝트에서 보는가 | `Scope` |
| 포트 | 부품이 서로 만나는 약속. 예외 대신 `ok`, `blocked`, `failed`를 돌려준다 | `PortResult` |
| 막힘 | 필요한 것이 없어 지금은 할 수 없음. HTTP에서는 409 | `blocked` |
| 계약 | 요청과 응답의 zod 스키마 | `service/packages/contract/src/v1/` |
| 손 사본 | 계약을 화면에 손으로 옮겨 적은 형식 | `web/src/real/api/` |
| 이주 | 장부의 표를 바꾸는 파일. 되돌리는 것은 없다 | `MIGRATIONS` |
