# @ragdb/contract — 화면과 서버의 계약

화면이 기대하는 형식과 서버가 내는 응답이 어긋나지 않게 합니다. ID 규칙과 `/api/v1` 요청의 스키마도 여기에 있습니다.

| 자리 | 내용 |
| --- | --- |
| `src/v1/` | `/api/v1` 요청과 응답의 zod 스키마 |
| `src/views/` | `/api` 조회 응답의 형식 |
| `src/ids.ts`, `src/ingest-terms.ts` | ID의 모양, 수집에서 쓰는 값의 이름 |
| `src/product-definitions.ts` | 화면과 서버가 같이 쓰는 제품 정의 값 |
| `web-snapshot/` | `web/src`의 형식 파일 사본. 손으로 고치지 않습니다 |
| `schema/` | 사본에서 만든 JSON Schema |
| `definitions/` | 제품 정의 값의 JSON |
| `check/` | 형식 동등 검사, 응답을 스키마에 대어 보는 검사 |

## 명령

`service` 폴더에서 돌립니다.

| 명령 | 하는 일 |
| --- | --- |
| `npm run contract:snapshot` | `web/src`의 형식 파일을 `web-snapshot/`으로 다시 복사 |
| `npm run contract:snapshot:check` | 사본과 지금의 `web`이 같은지 비교 |
| `npm run contract:gen` | 사본에서 스키마를 다시 만듦 |
| `npm run contract:defs -w @ragdb/contract` | 제품 정의 값을 다시 뜸 |
| `npm run contract:check` | 파일, 스키마, 값, 형식의 차이를 한 번에 보고. 차이가 있으면 끝 번호 1 |
| `npm run contract:test` | 시험 자료를 넣은 서버의 응답을 스키마로 검사 |

화면의 형식을 바꿨을 때는 이 차례로 합니다.

1. `npm run contract:snapshot`
2. `npm run contract:gen`
3. `npm run contract:defs -w @ragdb/contract`
4. `npm run check:pkg -- contract`가 가리키는 `src/views`의 파일을 고칩니다.

## 규칙

- 스키마와 제품 정의 값은 사본에서만 만듭니다. 일반 점검은 `web` 폴더를 보지 않습니다.
- 형식에 없는 제품 정의 값(`ROLE_PERMISSIONS`, `READINESS_CHECKS`, `PORTAL_QUESTIONS`)의 원본은 `definitions/world-values.json`입니다. `ROLE_PERMISSIONS`는 `src/product-definitions.ts`와 같아야 하고 시험이 확인합니다.
- 형식 동등 검사(`check/type-equality.ts`)는 `src/views`와 화면의 형식이 같은지를 보고, 실제 응답에 남거나 빠진 칸은 `check/validate.ts`가 봅니다.

점검: `npm run check:pkg -- contract`
