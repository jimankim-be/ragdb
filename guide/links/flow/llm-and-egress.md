# 이음: LLM 호출과 밖으로 나가는 길

> 읽을 때: `guide/flow/llm-and-egress.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 5 | LLM 호출과 밖으로 나가는 길 | `service/packages/queries/src/library/features.ts` | `service/packages/queries/src/library/features.ts` | 확실 | 경로가 있음 |
| 5 | LLM 호출과 밖으로 나가는 길 | `REGISTRY` | `service/packages/queries/src/library/features.ts` | 확실 | 정의가 한 곳 |
| 11 | 밖으로 나가는 길 | `service/apps/server/src/mcp/tools.ts` | `service/apps/server/src/mcp/tools.ts` | 확실 | 경로가 있음 |
| 12 | 밖으로 나가는 길 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 13 | 밖으로 나가는 길 | `service/apps/server/src/embedding/compute.ts` | `service/apps/server/src/embedding/compute.ts` | 확실 | 경로가 있음 |
| 13 | 밖으로 나가는 길 | `service/apps/server/src/embedding/service.ts` | `service/apps/server/src/embedding/service.ts` | 확실 | 경로가 있음 |
| 17 | 밖으로 나가는 길 | `export_run` | `service/packages/store/src/schema-datasets.ts` | 확실 | 표의 형식이 있는 파일 |
| 17 | 밖으로 나가는 길 | `service/apps/server/src/export` | `service/apps/server/src/export/` | 확실 | 폴더가 있음 |
| 21 | 전송 관문 | `service/apps/server/src/egress.ts` | `service/apps/server/src/egress.ts` | 확실 | 경로가 있음 |
| 21 | 전송 관문 | `createEgressGate` | `service/apps/server/src/egress.ts` | 확실 | 정의가 한 곳 |
| 23 | 전송 관문 | `egress_log` | `service/packages/store/src/schema-egress.ts` | 확실 | 표의 형식이 있는 파일 |
| 26 | 전송 관문 | `GET /api/v1/egress` | `service/apps/server/src/routes/v1/access.ts` | 확실 | 이 주소를 등록한 파일 |
| 34 | LLM 보강의 걸음 | `POST /api/v1/llm/plan` | `service/apps/server/src/routes/v1/llm.ts` | 확실 | 이 주소를 등록한 파일 |
| 34 | LLM 보강의 걸음 | `POST /api/v1/llm/run` | `service/apps/server/src/routes/v1/llm.ts` | 확실 | 이 주소를 등록한 파일 |
| 34 | LLM 보강의 걸음 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 34 | LLM 보강의 걸음 | `createLlm` | `service/apps/server/src/llm/service.ts` | 확실 | 정의가 한 곳 |
| 37 | LLM 보강의 걸음 | `llm_consent` | `service/packages/store/src/schema-llm.ts` | 확실 | 표의 형식이 있는 파일 |
| 38 | LLM 보강의 걸음 | `llm_consent` | `service/packages/store/src/schema-llm.ts` | 확실 | 표의 형식이 있는 파일 |
| 38 | LLM 보강의 걸음 | `service/apps/server/src/llm/providers.ts` | `service/apps/server/src/llm/providers.ts` | 확실 | 경로가 있음 |
| 39 | LLM 보강의 걸음 | `llm_result` | `service/packages/store/src/schema-llm.ts` | 확실 | 표의 형식이 있는 파일 |
| 46 | LLM 보강의 걸음 | `SUMMARY_MAX_CHARS` | `service/apps/server/src/llm/service.ts` | 확실 | 정의가 한 곳 |
| 52 | LLM 보강의 걸음 | `LLM_KIND_SENDS` | `service/packages/contract/src/v1/llm.ts` | 확실 | 정의가 한 곳 |
| 52 | LLM 보강의 걸음 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 52 | LLM 보강의 걸음 | `CONSENT_KEYS` | `service/apps/server/src/llm/service.ts` | 확실 | 정의가 한 곳 |
| 52 | LLM 보강의 걸음 | `service/apps/server/src/llm/sends.test.ts` | `service/apps/server/src/llm/sends.test.ts` | 확실 | 경로가 있음 |
| 52 | LLM 보강의 걸음 | `service/apps/server/src/llm/doc-kind.ts` | `service/apps/server/src/llm/doc-kind.ts` | 확실 | 경로가 있음 |
| 58 | 열쇠 | `service/apps/server/src/llm/keys.ts` | `service/apps/server/src/llm/keys.ts` | 확실 | 경로가 있음 |
| 65 | 실패하면 | `failed` | `service/packages/core/src/result.ts` | 아마 | 함수의 이름과 같은 낱말 |
| 67 | 실패하면 | `POST /api/v1/llm/keys/:provider/test` | `service/apps/server/src/routes/v1/llm.ts` | 확실 | 이 주소를 등록한 파일 |
| 69 | 실패하면 | `POST /api/v1/llm/results` | `service/apps/server/src/routes/v1/llm.ts` | 확실 | 이 주소를 등록한 파일 |
| 69 | 실패하면 | `llm_result` | `service/packages/store/src/schema-llm.ts` | 확실 | 표의 형식이 있는 파일 |
| 73 | 밖으로 나가는 길을 더할 때 | `egress.ts` | `service/apps/server/src/egress.ts`, `service/packages/contract/src/v1/egress.ts` | 아마 | 이름이 같은 파일이 여러 곳 |
| 73 | 밖으로 나가는 길을 더할 때 | `itemIds` | `service/packages/contract/src/v1/classify.ts`, `service/packages/contract/src/v1/project-docs.ts` | 아마 | 정의가 여러 곳 |
| 74 | 밖으로 나가는 길을 더할 때 | `service/packages/contract/src/v1` | `service/packages/contract/src/v1/` | 확실 | 폴더가 있음 |
| 78 | 밖으로 나가는 길을 더할 때 | `REGISTRY` | `service/packages/queries/src/library/features.ts` | 확실 | 정의가 한 곳 |
| 80 | 밖으로 나가는 길을 더할 때 | `LLM_KINDS` | `service/packages/contract/src/v1/llm.ts` | 확실 | 정의가 한 곳 |
| 80 | 밖으로 나가는 길을 더할 때 | `LLM_KIND_LABEL` | `service/packages/contract/src/v1/llm.ts` | 확실 | 정의가 한 곳 |
| 80 | 밖으로 나가는 길을 더할 때 | `LLM_KIND_SENDS` | `service/packages/contract/src/v1/llm.ts` | 확실 | 정의가 한 곳 |
| 80 | 밖으로 나가는 길을 더할 때 | `service/apps/server/src/llm/service.ts` | `service/apps/server/src/llm/service.ts` | 확실 | 경로가 있음 |
| 80 | 밖으로 나가는 길을 더할 때 | `SCHEMAS` | `service/apps/server/src/llm/service.ts` | 확실 | 정의가 한 곳 |
| 80 | 밖으로 나가는 길을 더할 때 | `service/apps/server/src/llm/llm.test.ts` | `service/apps/server/src/llm/llm.test.ts` | 확실 | 경로가 있음 |
| 80 | 밖으로 나가는 길을 더할 때 | `LlmCaller` | `service/apps/server/src/llm/providers.ts` | 확실 | 정의가 한 곳 |
