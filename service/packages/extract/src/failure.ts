/**
 * 읽기 실패 — 처리기 안에서만 던지고, 읽기 함수(extractBlob)가 잡아 derivation 의 상태 failed 와 이유로 적습니다.
 * 이유의 값 이름은 화면 형식(ReadFailureReason)의 네 가지입니다: password · corrupt · unsupported · too-large.
 * 포트 밖으로는 예외가 나가지 않습니다.
 */
import type { ReadFailureReason } from '@ragdb/contract'

export class ReadFailure extends Error {
  readonly reason: ReadFailureReason

  constructor(reason: ReadFailureReason, detail: string) {
    super(detail)
    this.name = 'ReadFailure'
    this.reason = reason
  }
}

/** 장부에 적는 덧말의 길이 상한. 자료의 본문이 오류 글에 섞여 길게 들어가는 것을 막습니다 */
const DETAIL_MAX = 300

export function clipDetail(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > DETAIL_MAX ? `${oneLine.slice(0, DETAIL_MAX)}…` : oneLine
}

/** 라이브러리가 던진 것을 덧말로 옮깁니다(오류 이름과 글만) */
export function describeError(error: unknown): string {
  if (error instanceof Error) return clipDetail(`${error.name}: ${error.message}`)
  return clipDetail(String(error))
}
