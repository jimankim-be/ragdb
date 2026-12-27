/**
 * 시험용 — 조립 함수가 예외를 던지는 일꾼 조립 모듈입니다(설정 오류를 흉내 냅니다).
 * `exportName: 'noSuchExport'` 로 부르면 '조립 함수가 없는 모듈'의 경우가 됩니다(default 도 없습니다).
 */
import type { AssembleWorker } from '@ragdb/core'

export const assembleWorker: AssembleWorker = async () => {
  throw new Error('대출 처리기를 조립하지 못했습니다(시험용 오류)')
}
