# 이음: 낱말 색인과 뜻으로 찾기

> 읽을 때: `guide/flow/search.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | 낱말 색인과 뜻으로 찾기 | `service/packages/search/README.md` | `service/packages/search/README.md` | 확실 | 경로가 있음 |
| 11 | 시작되는 곳 | `GET /api/v1/search` | `service/apps/server/src/routes/v1/index.ts` | 확실 | 이 주소를 등록한 파일 |
| 12 | 시작되는 곳 | `GET /api/v1/search/semantic` | `service/apps/server/src/routes/v1/embedding.ts` | 확실 | 이 주소를 등록한 파일 |
| 14 | 시작되는 곳 | `search_text` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 21 | 넣기 | `service/packages/search/src/index.ts` | `service/packages/search/src/index.ts` | 확실 | 경로가 있음 |
| 21 | 넣기 | `createSearchIndex` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 31 | 넣기 | `derivation` | `service/packages/store/src/schema.ts` | 아마 | 표의 이름과 같은 낱말 |
| 35 | 찾기 | `RANK_WEIGHTS` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 36 | 찾기 | `searchWords` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 36 | 찾기 | `stripEnding` | `service/packages/search/src/words.ts` | 확실 | 정의가 한 곳 |
| 38 | 찾기 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 40 | 찾기 | `FTS_CONFIG` | `service/packages/search/src/index.ts` | 확실 | 정의가 한 곳 |
| 40 | 찾기 | `repairIndex` | `service/apps/server/src/repair.ts` | 확실 | 정의가 한 곳 |
| 46 | 켜기 | `service/apps/server/src/embedding/service.ts` | `service/apps/server/src/embedding/service.ts` | 확실 | 경로가 있음 |
| 46 | 켜기 | `createEmbedding` | `service/apps/server/src/embedding/service.ts` | 확실 | 정의가 한 곳 |
| 46 | 켜기 | `embedding_config` | `service/packages/store/src/schema-embedding.ts` | 확실 | 표의 형식이 있는 파일 |
| 54 | 켜기 | `POST /api/v1/embedding/approve` | `service/apps/server/src/routes/v1/embedding.ts` | 확실 | 이 주소를 등록한 파일 |
| 61 | 켜기 | `guide/flow/llm-and-egress.md` | `guide/flow/llm-and-egress.md` | 확실 | 경로가 있음 |
| 65 | 벡터 만들기 | `createEmbedResumer` | `service/apps/server/src/embedding/resume.ts` | 확실 | 정의가 한 곳 |
| 66 | 벡터 만들기 | `service/apps/server/src/embedding/targets.ts` | `service/apps/server/src/embedding/targets.ts` | 확실 | 경로가 있음 |
| 67 | 벡터 만들기 | `service/apps/server/src/embedding/compute.ts` | `service/apps/server/src/embedding/compute.ts` | 확실 | 경로가 있음 |
| 67 | 벡터 만들기 | `chunkText` | `service/apps/server/src/export/chunking.ts` | 확실 | 정의가 한 곳 |
| 70 | 벡터 만들기 | `CHECK_SENTENCE` | `service/apps/server/src/embedding/compute.ts` | 확실 | 정의가 한 곳 |
| 74 | 찾기 | `service/apps/server/src/embedding/blend.ts` | `service/apps/server/src/embedding/blend.ts` | 확실 | 경로가 있음 |
| 74 | 찾기 | `findBlended` | `service/apps/server/src/embedding/blend.ts` | 확실 | 정의가 한 곳 |
| 78 | 찾기 | `service/apps/server/src/embedding/finder.ts` | `service/apps/server/src/embedding/finder.ts` | 확실 | 경로가 있음 |
| 79 | 찾기 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 83 | 실패하면 | `service/apps/server/src/embedding/fallback-text.ts` | `service/apps/server/src/embedding/fallback-text.ts` | 확실 | 경로가 있음 |
| 83 | 실패하면 | `web/src/real/api/embedding.ts` | `web/src/real/api/embedding.ts` | 확실 | 경로가 있음 |
| 84 | 실패하면 | `service/apps/server/src/embedding/service.ts` | `service/apps/server/src/embedding/service.ts` | 확실 | 경로가 있음 |
| 85 | 실패하면 | `service/apps/server/src/embedding/errors.ts` | `service/apps/server/src/embedding/errors.ts` | 확실 | 경로가 있음 |
| 86 | 실패하면 | `GET /api/v1/embedding/failures` | `service/apps/server/src/routes/v1/embedding.ts` | 확실 | 이 주소를 등록한 파일 |
| 92 | 모델 없이 하는 것 | `service/apps/server/src/embedding/sign.ts` | `service/apps/server/src/embedding/sign.ts` | 확실 | 경로가 있음 |
| 92 | 모델 없이 하는 것 | `GET /api/v1/near-text` | `service/apps/server/src/routes/v1/embedding-more.ts` | 확실 | 이 주소를 등록한 파일 |
| 94 | 모델 없이 하는 것 | `service/apps/server/src/embedding/suggest.ts` | `service/apps/server/src/embedding/suggest.ts` | 확실 | 경로가 있음 |
| 98 | 고칠 때 함께 볼 곳 | `service/eval` | `service/eval/` | 확실 | 폴더가 있음 |
| 98 | 고칠 때 함께 볼 곳 | `service/apps/server/src/embedding/evaluate.ts` | `service/apps/server/src/embedding/evaluate.ts` | 확실 | 경로가 있음 |
| 101 | 고칠 때 함께 볼 곳 | `service/apps/server/src/embedding/vector-schema.ts` | `service/apps/server/src/embedding/vector-schema.ts` | 확실 | 경로가 있음 |
