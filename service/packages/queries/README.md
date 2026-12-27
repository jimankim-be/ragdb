# @ragdb/queries — 조회 계산

장부를 읽어 화면이 부르는 조회 응답을 만듭니다. 쓰기는 하지 않습니다. HTTP 쪽은 [routes](../../apps/server/src/routes/README.md)에 있습니다.

```ts
import { createQueries, createItemQueries } from '@ragdb/queries'
const queries = createQueries({ store, clock })
const itemQueries = createItemQueries({ store, clock })   // 명령줄의 items 가 쓰는 포트
```

| 함수 | 내는 것 | 파일 |
| --- | --- | --- |
| `summary`, `home` | 요약 숫자, 경로별 건수, 작업 진행, 주의, 다음 할 일 | `overview.ts` |
| `sources`, `source`, `batches`, `batch` | 수집 경로와 묶음의 영수증 | `sources.ts` |
| `items`, `duplicates` | 자료 목록(쪽 나눔, 조건, 정렬, 조건별 건수), 내용이 같은 자료 | `items.ts` |
| `item` | 자료 하나의 원본, 카드, 정리본 | `detail.ts` |
| `activity` | 활동 기록 | `activity.ts` |
| `rules`, `members`, `settings`, `llm`, `categories` | 작업 공간의 설정 | `workspace.ts` |

`src/library`에는 자료 화면의 목록과 기능 표가 있습니다.

## 규칙

- 자료를 읽는 조회는 모두 `base.ts`의 `itemBase(db, scope)`에서 시작합니다. 자료 표를 직접 읽지 않습니다. 본문을 내보이는 곳은 `bodyVisibleItems`를 씁니다.
- 숫자는 저장하지 않고 그때마다 셉니다.
- `q`는 제목, 파일 이름, 경로의 일치입니다. 본문은 `@ragdb/search`가 찾습니다.
- 내용이 같은 자료는 지금 판이 같은 원본을 가리키는 것이고, 먼저 받은 자료가 대표입니다. 볼 수 있는 자료 안에서만 묶습니다.
- 정렬의 마지막 기준은 자료 ID라 같은 요청에는 같은 순서가 나옵니다. 쪽 크기는 기본 50, 상한 200입니다.
- 비밀 값이 의심되는 자료의 글은 읽어 오지 않습니다.
- SQL은 표준 범위만 씁니다. 날짜는 한국 시각 기준입니다.

점검: `npm run check:pkg -- queries`
