# @ragdb/search — 낱말 색인과 검색

읽어 낸 글을 SQLite FTS5로 색인하고 찾습니다. `@ragdb/core`의 `SearchIndex` 포트를 구현합니다.

```ts
import { createSearchIndex } from '@ragdb/search'
const index = createSearchIndex({ store, home, extractor, clock, ids })
```

| 파일 | 하는 일 |
| --- | --- |
| `src/index.ts` | `indexUnit`, `indexRevision`, `removeUnits`, `search`, `status`, `repair`, `reindex`, `close` |
| `src/tokenizer.ts` | 글을 토큰으로 자릅니다 |
| `src/query.ts` | 찾는 말을 FTS5의 MATCH 문으로 바꿉니다 |
| `src/words.ts` | 문장으로 물어도 되는 찾기(`searchWords`). MCP의 `search_text`가 씁니다 |
| `src/snippet.ts` | 맞은 자리를 잘라 위치와 줄 번호를 붙입니다 |
| `src/search-db.ts` | `search.db`의 표와 열기 |

## 토큰화

- 글과 찾는 말을 모두 NFC로 바꾼 뒤 자르고, 토큰은 소문자입니다.
- 한글·한자·가나는 두 글자씩 겹쳐 자릅니다. `연체료정책` → `연체 체료 료정 정책 책`
- 식별자는 밑줄과 대소문자가 바뀌는 자리에서 풀고 원래 모양도 넣습니다. `LoanCancelService` → `loan cancel service loancancelservice`
- 점과 빗금은 가르는 글자입니다.

그래서 `반납`은 `반납을` 안에서, `cancel`은 `LoanCancelService` 안에서 맞습니다.

## 찾는 말

- 빈칸으로 나눈 낱말은 모두 있어야 합니다. 큰따옴표 안은 이어진 구, 끝의 `*`는 앞부분 일치입니다.
- `searchWords`는 조사와 흔한 어미를 뗀 모양도 찾고, 일부 낱말만 맞은 자료까지 순위를 매깁니다.
- 순위는 bm25이고 제목, 경로, 본문 순으로 무겁습니다.

## 규칙

- `search.db`는 장부와 다른 파일이고 언제든 다시 만들 수 있습니다. `search.db`를 먼저 쓰고 장부에 적습니다. 어긋나면 `status`가 알려 주고, `repair`가 빠진 것을 채우고, `reindex`가 전부 다시 만듭니다.
- 색인에는 작업 공간까지만 적습니다. 후보를 뽑은 뒤 `store`의 `bodyVisibleItems`로 걸러, 프로젝트나 비밀 표시가 바뀌어도 색인을 다시 만들 필요가 없습니다.
- 비밀 값이 의심되는 자료, 격리한 자료, 지운 자료, 옛 판은 색인에 넣지 않습니다.
- 발췌는 찾을 때 읽어 낸 글에서 계산합니다. 색인에는 글이 없습니다.
- `search`와 `status`는 `search.db`를 만들지 않습니다.

점검: `npm run check:pkg -- search`

색인 크기와 속도 재기: `npx vitest run packages/search/src/measure.test.ts --silent=false`. 글의 수는 환경 변수 `RAGDB_SEARCH_MEASURE_DOCS`로 바꿉니다.
