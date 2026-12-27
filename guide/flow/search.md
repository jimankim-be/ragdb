# 낱말 색인과 뜻으로 찾기

> 읽을 때: 있어야 할 자료가 검색에 안 나오거나, 순위를 고치거나, 임베딩(글의 뜻을 숫자로 바꾸는 계산)을 만질 때

찾기는 둘입니다. 낱말 색인은 늘 돌고, 뜻으로 찾기는 사용자가 켰을 때만 돕니다. 토큰 나누기와 질의의 자세한 규칙은 `service/packages/search/README.md`에 있습니다.

## 시작되는 곳

| 어디서 | 무엇을 쓰나 |
|---|---|
| `GET /api/v1/search` | 낱말만 |
| `GET /api/v1/search/semantic` | 낱말과 뜻을 섞음 |
| `ragdb search` | 뜻으로 찾기가 켜져 있으면 섞고, 아니면 낱말만. `--mode`로 고름 |
| MCP `search_text` | 낱말. 문장이면 많이 맞은 것부터 |
| MCP `search_meaning` | 낱말과 뜻을 섞음 |

## 낱말 색인

### 넣기

`service/packages/search/src/index.ts`의 `createSearchIndex`가 `search.db`를 맡습니다. 받기의 `extract_blob`이 `indexRevision`을 부릅니다.

`indexRevision`은 넣지 않은 까닭을 돌려줍니다. 검색에 안 나오는 자료는 이것부터 봅니다.

| 까닭 | 뜻 |
|---|---|
| `not-visible`, `not-current` | 볼 수 없는 자료, 지금 판이 아님 |
| `secret-suspect`, `quarantined`, `sensitivity-excluded` | 본문을 내보이지 않는 자료 |
| `no-text`, `metadata-only` | 읽어 낸 글이 없음 |

색인을 먼저 쓰고 장부의 `derivation`에 `fts`를 적습니다. 도중에 끊기면 장부에 기록이 없으므로 `repair`가 다시 넣습니다.

### 찾기

- `search`: 모든 낱말이 든 자료만 냅니다. 순위는 제목, 경로, 본문의 무게(`RANK_WEIGHTS`)로 정합니다.
- `searchWords`: 문장으로 물을 때 씁니다. 조사를 떼고(`stripEnding`) 일부만 맞은 것도 냅니다.

색인에는 프로젝트를 적지 않습니다. 찾을 때마다 장부의 `bodyVisibleItems`로 거릅니다. 그래서 격리하거나 프로젝트에서 빼면 색인을 고치지 않아도 바로 빠집니다. 이 거르기를 건너뛰는 길을 만들면 격리된 글이 새어 나갑니다.

토큰 나누기나 색인의 설정을 바꾸면 `FTS_CONFIG`에서 나온 값이 달라져 전의 줄이 낡은 것이 됩니다. 낡은 줄을 모두 다시 넣는 것은 `ragdb reindex`뿐입니다. 시작 때의 대조(`repairIndex`)는 색인에 없는 것만 채우고 낡은 것은 고치지 않습니다. 낡은 수는 `ragdb doctor`가 보여 줍니다.

## 뜻으로 찾기

### 켜기

`service/apps/server/src/embedding/service.ts`의 `createEmbedding`이 맡습니다. 설정은 `embedding_config`에, 열쇠는 `embedding-key` 파일에 둡니다.

| 계산하는 곳 | 승인 |
|---|---|
| `ollama`(이 PC) | 필요 없음. 단, Ollama의 클라우드 모델은 막음 |
| `openai`(OpenAI 꼴의 API), 이 PC의 주소 | 필요 없음. 클라우드 모델은 여기서도 막음 |
| `openai`, 바깥 주소 | 자료를 보내는 승인과, 찾는 말을 보내는 범위의 승인 |

두 승인은 `POST /api/v1/embedding/approve` 하나로 받습니다. 찾는 말의 범위(`queries`)는 둘입니다.

- `screen`: 화면에서 찾는 말만. 정하지 않으면 이것입니다.
- `everywhere`: 내 Claude(MCP)와 명령줄에서 찾는 말까지.

그래서 화면에서는 뜻으로 찾기가 되는데 MCP나 명령줄에서는 낱말로만 찾을 수 있습니다. 승인이 없을 때 하는 일은 아래 「실패하면」에 있습니다.

승인은 주소와 모델에 묶입니다. 둘 가운데 하나를 바꾸면 다시 받습니다. 밖으로 나가는 요청의 규칙은 `guide/flow/llm-and-egress.md`에 있습니다.

### 벡터 만들기

1. 묶음이 닫히면 `embed_sync`가 이어집니다. 서버가 켜져 있는 동안 `createEmbedResumer`도 남은 것을 봅니다.
2. `service/apps/server/src/embedding/targets.ts`가 대상을 정합니다. 화면의 수도 같은 조건에서 나옵니다. 조건을 다른 곳에 또 적으면 '남은 수'가 끝나지 않습니다.
3. `service/apps/server/src/embedding/compute.ts`가 글을 조각(`chunkText`)으로 나눠 한 차례씩 계산합니다.
4. `vectors.db`의 `vec_doc`과 `vec_chunk`에 적습니다. 자료가 아니라 내용 해시마다 한 번입니다.

모델을 바꾸면 새 세트를 따로 만들고, 다 될 때까지 옛 세트로 찾습니다. 이름은 같은데 모델이 바뀐 것은 고정 문장(`CHECK_SENTENCE`)의 벡터를 견줘 알아냅니다. 서로 다른 모델의 벡터를 섞으면 결과가 틀려도 오류가 나지 않습니다.

### 찾기

`service/apps/server/src/embedding/blend.ts`의 `findBlended`입니다.

1. 낱말로 찾은 앞 50개와 뜻으로 찾은 앞 50개를 순위로 섞습니다(순위의 역수를 더하는 방식). 점수의 눈금이 달라 점수를 바로 더하지 않습니다.
2. 내용이 같은 자료는 한 줄로 묶습니다.
3. 벡터 견주기는 따로 된 찾기 스레드가 합니다(`service/apps/server/src/embedding/finder.ts`). 큰 자료에서도 서버가 멈추지 않게 하려는 것입니다.
4. 찾기 스레드가 준 해시를 `bodyVisibleItems`로 다시 걸러 자료로 바꿉니다.

## 실패하면

- 뜻으로 찾기가 안 되면 낱말로 찾은 결과를 내고 까닭을 `fallback`에 적습니다. 까닭의 글은 `service/apps/server/src/embedding/fallback-text.ts`와 `web/src/real/api/embedding.ts` 두 곳에 있으므로 함께 고칩니다.
- 승인이 없으면 찾는 말을 보내지 않고 낱말로 찾습니다. `fallback`은 바깥으로 보내는 승인이 없으면 `needs-approval`, 화면 밖에서 찾는 말의 승인이 없으면 `needs-query-approval`입니다. 판정은 `service/apps/server/src/embedding/service.ts`의 `askVector`가 합니다. 견줄 벡터가 없으면 `no-vectors`가 먼저 나올 수 있습니다.
- 바깥 API의 오류 글은 남기지 않습니다. 보낸 글이 되돌아와 있을 수 있어 `service/apps/server/src/embedding/errors.ts`의 코드로만 적습니다.
- 계산이 안 되는 조각은 반으로 나눠 보고, 그 글만 안 되면 빼고 다음으로 갑니다. 빠진 것은 `GET /api/v1/embedding/failures`에서 봅니다.
- 찾기 스레드가 잇달아 죽으면 잠깐 쉬고, 그동안은 낱말로 찾습니다.
- `search.db`가 없거나 판이 다르면 새로 만듭니다. 지워도 잃는 자료가 없습니다.

## 모델 없이 하는 것

- 거의 같은 글: `service/apps/server/src/embedding/sign.ts`가 글의 표지(MinHash)를 `text_sig`에 두고 견줍니다. 임베딩을 켜지 않아도 됩니다. `GET /api/v1/near-text`

벡터를 쓰는 제안도 있습니다. `service/apps/server/src/embedding/suggest.ts`가 가까운 자료의 분류를 보고 짐작을 냅니다. 짐작은 저장하지 않습니다.

## 고칠 때 함께 볼 곳

- 순위를 바꾸면 품질을 잽니다. `ragdb eval-search <질문.jsonl>`이 답을 아는 질문으로 잽니다. 지어낸 질문과 자료는 `service/eval`에 있고, 셈은 `service/apps/server/src/embedding/evaluate.ts`에 있습니다.
- 조각의 크기를 바꾸면 벡터를 모두 다시 만들어야 합니다. 바깥 API를 쓰는 사람에게는 비용입니다.
- 실제 모델 없이 시험할 때는 `RAGDB_EMBEDDER=fake`를 줍니다.
- `vectors.db`의 표는 이주를 쓰지 않고 `service/apps/server/src/embedding/vector-schema.ts`가 맡습니다.
