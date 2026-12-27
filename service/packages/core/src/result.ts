/**
 * 포트 함수의 결과.
 *
 *   ok       됐음
 *   blocked  지금은 할 수 없음 — 구현이나 능력(읽기 처리기, 모델 등)이 없음. 예외가 아닙니다.
 *            부른 쪽은 이 걸음을 '막힘'으로 적고 나머지를 계속합니다.
 *   failed   해 봤지만 실패
 */
import type { ErrorInfo, ErrorKind } from './errors.ts'
import { RagdbError, toErrorInfo } from './errors.ts'

export interface Ok<T> {
  status: 'ok'
  value: T
}

export interface Blocked {
  status: 'blocked'
  /** 사람이 읽는 한 줄. 예: 'ingest: 아직 구현되지 않음' */
  reason: string
  /** 무엇이 있어야 풀리나. 예: 'implementation:ingest', 'extractor:hwp' */
  needs: string
}

export interface Failed {
  status: 'failed'
  error: ErrorInfo
}

export type PortResult<T> = Ok<T> | Blocked | Failed

export function ok<T>(value: T): Ok<T> {
  return { status: 'ok', value }
}

export function blocked(reason: string, needs: string): Blocked {
  return { status: 'blocked', reason, needs }
}

export function failed(kind: ErrorKind, message: string, detail?: ErrorInfo['detail']): Failed {
  return { status: 'failed', error: detail === undefined ? { kind, message } : { kind, message, detail } }
}

export function failedFrom(error: unknown, fallbackKind: ErrorKind = 'internal'): Failed {
  return { status: 'failed', error: toErrorInfo(error, fallbackKind) }
}

export function isOk<T>(result: PortResult<T>): result is Ok<T> {
  return result.status === 'ok'
}

export function isBlocked<T>(result: PortResult<T>): result is Blocked {
  return result.status === 'blocked'
}

/** 빈 구현이 내는 '막힘'. 꾸러미 이름으로 무엇이 비어 있는지 알립니다 */
export const NOT_IMPLEMENTED_TEXT = '아직 구현되지 않음'

export function notImplemented(part: string): Blocked {
  return blocked(`${part}: ${NOT_IMPLEMENTED_TEXT}`, `implementation:${part.split('.')[0]}`)
}

/** ok 가 아니면 예외로 바꿉니다. 시험이나 "여기서는 반드시 돼야 한다"는 자리에서만 씁니다 */
export function unwrap<T>(result: PortResult<T>): T {
  if (result.status === 'ok') return result.value
  if (result.status === 'blocked') throw new RagdbError('internal', `막힘: ${result.reason}`, { detail: { needs: result.needs } })
  throw new RagdbError(result.error.kind, result.error.message, { detail: result.error.detail })
}
