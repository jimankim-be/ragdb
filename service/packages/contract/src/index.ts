/**
 * @ragdb/contract — 화면 계약.
 *
 *   web-model.ts            화면 형식(사본에서 형식만 다시 내보냄)
 *   ids.ts                  ID 접두어와 발급
 *   ingest-terms.ts         수집의 값 이름(결과, 사유)과 표기
 *   views/                  조회 요청의 응답 겉모양
 *   v1/                     서버가 먼저 정하는 요청의 zod 스키마
 *   mock-fields.ts          가짜 서버 전용 칸에 넣는 값
 *   product-definitions.ts  제품 정의 실행 값
 */
export type * from './web-model.ts'
export * from './ids.ts'
export * from './ingest-terms.ts'
export * from './mock-fields.ts'
export type { EntryCounts, ReadFailureCounts } from './views/receipt.ts'
export * as views from './views/index.ts'
export * as v1 from './v1/index.ts'
export * as definitions from './product-definitions.ts'
