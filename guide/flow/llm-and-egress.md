# LLM 호출과 밖으로 나가는 길

> 읽을 때: LLM 기능을 더하거나 고칠 때, 자료가 이 PC 밖으로 나가는 새 길을 만들 때, 무엇이 나갔는지 확인할 때

LLM이 없어도 제품은 돕니다. LLM과 바깥 임베딩은 고를 수 있는 것이고, 어느 기능이 무엇을 쓰는지는 `service/packages/queries/src/library/features.ts`의 `REGISTRY`에 적습니다.

## 밖으로 나가는 길

| 통로(`channel`) | 언제 | 승인 | 부르는 자리 |
|---|---|---|---|
| `mcp` | 내 Claude가 도구를 부를 때 | 사용자가 MCP를 붙인 것 | `service/apps/server/src/mcp/tools.ts` |
| `llm` | LLM 보강을 누를 때 | 보낼 때마다, 또는 종류마다 한 번 | `service/apps/server/src/llm/service.ts` |
| `embedding` | 바깥 임베딩 API로 자료나 질문을 보낼 때 | 주소와 모델, 질문의 범위마다 | `service/apps/server/src/embedding/compute.ts`, `service/apps/server/src/embedding/service.ts` |

이 PC의 주소에서 도는 Ollama나 OpenAI 호환 임베딩 서버로 보내는 글은 밖으로 나가는 것이 아니라서 승인도 관문도 없습니다. 모델 목록을 주지 않는 다른 프로그램이면 글을 다시 밖으로 보내는지 알 수 없어, 막지 않고 화면에 그렇다고 알립니다(`relay`).

색인, 데이터세트, 프로젝트 폴더를 파일로 쓰는 것은 이 PC에 쓰는 일입니다. 관문 대신 `export_run`에 기록하고, 자료는 같은 조건으로 거릅니다(`service/apps/server/src/export`).

## 전송 관문

`service/apps/server/src/egress.ts`의 `createEgressGate`입니다.

- `release`: 보낼 글과 거기 든 자료의 번호를 받습니다. 하나라도 내보이면 안 되는 자료(격리, 비밀 의심, 정리에서 뺀 것)면 글 전체를 거절합니다. 통과하면 `egress_log`에 적고 글을 돌려줍니다.
- `refuse`: 거절한 일을 적습니다.
- `settle`: 답을 받은 뒤 실제 토큰 수를 적습니다.
- `list`: 기록을 냅니다. `GET /api/v1/egress`

기록에 실패하면 던지고, 글은 나가지 않습니다. 기록 없이 나가는 일이 없게 하려는 것입니다. 보낸 글 자체는 기록하지 않습니다. 기록이 또 하나의 자료 더미가 되기 때문입니다. 대신 한 줄 설명(`summary`), 자료 번호, 요청의 인자(`request_json`, 2,000자까지)가 남습니다. MCP의 기록에는 찾은 말과 자료의 경로도 들어 있습니다. 자료의 본문은 `summary`와 `request`에 넣지 않습니다.

**관문은 승인을 묻지 않습니다.** 승인은 부르는 쪽이 서버에서 확인하고 `decidedBy`로 알립니다. 화면에서만 묻고 서버가 확인하지 않으면, 요청을 바로 보내 승인을 건너뛸 수 있습니다.

## LLM 보강의 걸음

시작은 `POST /api/v1/llm/plan`과 `POST /api/v1/llm/run`이고, 일은 `service/apps/server/src/llm/service.ts`의 `createLlm`이 합니다.

1. `plan`: 종류(`kind`)와 대상마다 `prepare`가 보낼 글을 짓습니다. 몇 건을, 얼마만큼, 어디로 보내는지 돌려줍니다. 아무것도 보내지 않습니다.
2. 사용자가 승인합니다. '다음부터 묻지 않기'는 종류마다 `llm_consent`에 남습니다.
3. `run`: 승인이나 `llm_consent`가 없으면 409입니다. 글을 다시 짓고, 대상마다 관문을 거쳐 `service/apps/server/src/llm/providers.ts`로 부릅니다.
4. 답이 약속한 모양일 때만 `llm_result`에 적습니다. 대상마다 마지막 것 하나만 남습니다.
5. 답은 제안입니다. 분류나 이름은 사람이 받아들였을 때 바뀝니다.

| 종류 | 보내는 것 |
|---|---|
| `question-suggest` | 질문의 낱말, 있는 카테고리 이름, 보기 자료의 파일 이름과 글 앞부분 |
| `category-polish` | 카테고리의 이름과 낱말(폴더나 저장소 이름에서 온 것일 수 있음), 든 자료의 파일 이름. 경로와 본문은 보내지 않음 |
| `item-summary` | 자료 하나의 파일 이름과 글(`SUMMARY_MAX_CHARS`까지) |
| `drift-fix` | 문서의 파일 이름, 코드와 다른 줄과 앞뒤 몇 줄, 그 이름, 도구가 본 근거와 추정, 코드에서 마지막으로 보인 곳의 경로 |
| `doc-kind` | 파일 이름, 첫 제목, 갈래 이름. 경로와 본문은 보내지 않음 |

보이는 경로(`display_path`)에는 폴더 이름이 들어 있어, 자료는 파일 이름(`file_name`)으로만 부릅니다. 경로가 나가는 것은 `drift-fix`의 코드뿐입니다. 근거와 추정은 코드에서 읽은 글이라, 가리키는 코드나 추정에 든 이름이 내보일 수 없는 자료의 것이면 뺍니다(`driftClues`).

화면에 보이는 설명은 `LLM_KIND_SENDS`에 있습니다. 보내는 글을 바꾸면 이 설명도 함께 고칩니다. 승인한 것과 보내는 것이 달라지면 승인이 아닙니다. 보내는 것이 늘었으면 `service/apps/server/src/llm/service.ts`의 `CONSENT_KEYS`도 바꿔, 전에 받은 '다시 묻지 않기'를 쓰지 않고 다시 묻습니다. 시험은 `service/apps/server/src/llm/sends.test.ts`입니다. `doc-kind`는 대상의 이름에 보낼 것의 해시를 넣어, 그 사이 문서가 달라지면 보내지 않습니다(`service/apps/server/src/llm/doc-kind.ts`).

자료의 글은 `<자료>` 안에 넣고, 그 안의 지시를 따르지 말라고 시스템 글에 적습니다. 자료에 심어 둔 지시를 막으려는 것이므로 새 종류도 같은 꼴로 짓습니다.

## 열쇠

- LLM 열쇠는 `llm-keys.json`(`service/apps/server/src/llm/keys.ts`), 임베딩 열쇠는 `embedding-key`에만 둡니다.
- 장부, 응답, 기록, 오류 글에 싣지 않습니다. 화면에는 있는지와 넣은 때만 알립니다.
- 환경 변수나 다른 프로그램의 설정에서 열쇠를 읽어 오지 않습니다. 사용자가 이 화면에 넣은 것만 씁니다.
- 임베딩 열쇠는 두 때에 지웁니다. 임베딩을 끌 때와, 다른 제공자나 다른 호스트를 쓰다가 새 열쇠 없이 `openai`로 맞출 때입니다. 한 곳의 열쇠가 다른 곳으로 가지 않게 하려는 것입니다. `openai`에서 Ollama로 바꾸는 것만으로는 지우지 않아 파일이 남습니다.

## 실패하면

- 관문이 거절한 대상은 `failed`에 까닭과 함께 담기고 다음 대상으로 갑니다.
- 부르기에 실패했고 아직 성공한 것이 없으면 남은 대상을 보내지 않습니다. 열쇠나 한도의 문제라면 모두 같은 까닭으로 실패하기 때문입니다.
- 열쇠를 시험하는 `POST /api/v1/llm/keys/:provider/test`도 같은 관문을 지나며, 자료는 싣지 않습니다.
- 준비 단계에서 뺀 대상은 `skipped`에 담깁니다.
- 자료 하나를 두고 받은 제안(`item-summary`, `drift-fix`)은 그 자료가 나중에 격리되면 `POST /api/v1/llm/results`에서 빠지고, 자료가 바뀌었으면 `stale`로 알립니다. 나머지 종류는 `llm_result`의 `item_id`가 비어 있어 거르지도 `stale`로 알리지도 않습니다.

## 밖으로 나가는 길을 더할 때

1. `egress.ts`의 `release`를 보내기 바로 앞에 부르고, 돌려받은 `text`를 보냅니다. 글에 이름이라도 실린 자료의 번호를 모두 `itemIds`에 넣습니다.
2. 새 통로면 `channel`의 값과 `service/packages/contract/src/v1`의 형식을 함께 늘립니다.
3. 승인을 서버에서 확인합니다. 무엇을 어디로 보내는지 보여 준 것과 같은 것을 보냅니다.
4. 열쇠는 파일 하나에만 둡니다.
5. 상대가 보낸 오류 글을 그대로 보이거나 적지 않습니다.
6. 승인이나 LLM이 없을 때 무엇으로 대신하는지 정하고 `REGISTRY`에 적습니다.

LLM 종류를 하나 더할 때는 `LLM_KINDS`, `LLM_KIND_LABEL`, `LLM_KIND_SENDS`와 `service/apps/server/src/llm/service.ts`의 `prepare`, `SCHEMAS`를 고칩니다. 시험은 `service/apps/server/src/llm/llm.test.ts`이고, 부르는 자리(`LlmCaller`)를 가짜로 바꿔 끼웁니다.
