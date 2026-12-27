/**
 * 오류 갈래.
 * 포트 함수는 예상할 수 있는 실패를 예외로 던지지 않고 결과(PortResult)로 돌려줍니다.
 * 예외는 고쳐야 할 버그나 환경 문제에만 씁니다.
 */

export const ERROR_KINDS = [
  'invalid_input', // 받은 값이 틀림(HTTP 400)
  'not_found', // 가리킨 것이 없음(404)
  'conflict', // 지금 상태와 맞지 않음(409)
  'io', // 파일 시스템 오류
  'busy', // 데이터베이스가 잠겨 끝내 쓰지 못함
  'timeout', // 제한 시간을 넘김
  'unsupported', // 지원하지 않는 형식(읽기 실패 이유 unsupported)
  'corrupt', // 손상된 파일(corrupt)
  'password', // 암호가 걸린 파일(password)
  'too_large', // 상한을 넘는 파일(too-large)
  'external', // 밖의 프로그램(git 등)이 실패
  'internal', // 그 밖의 예상하지 못한 오류
] as const
export type ErrorKind = (typeof ERROR_KINDS)[number]

/** 결과에 실어 보내는 오류 정보(직렬화할 수 있는 값만) */
export interface ErrorInfo {
  kind: ErrorKind
  message: string
  /** 덧붙이는 사실(경로, 끝 번호 등). 자료의 본문은 넣지 않습니다 */
  detail?: Record<string, string | number | boolean | null>
}

/** 예외로 던질 때 쓰는 오류 */
export class RagdbError extends Error {
  readonly kind: ErrorKind
  readonly detail: ErrorInfo['detail']

  constructor(kind: ErrorKind, message: string, options: { detail?: ErrorInfo['detail']; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'RagdbError'
    this.kind = kind
    this.detail = options.detail
  }

  toInfo(): ErrorInfo {
    return this.detail === undefined
      ? { kind: this.kind, message: this.message }
      : { kind: this.kind, message: this.message, detail: this.detail }
  }
}

/** 무엇이든 ErrorInfo 로 바꿉니다 */
export function toErrorInfo(error: unknown, fallbackKind: ErrorKind = 'internal'): ErrorInfo {
  if (error instanceof RagdbError) return error.toInfo()
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === undefined
      ? { kind: fallbackKind, message: error.message }
      : { kind: fallbackKind, message: error.message, detail: { code } }
  }
  return { kind: fallbackKind, message: String(error) }
}

/** 오류 갈래 → HTTP 상태 번호(화면 계약: 404·400·409, 그 밖은 500) */
export function httpStatusOf(kind: ErrorKind): number {
  if (kind === 'invalid_input') return 400
  if (kind === 'not_found') return 404
  if (kind === 'conflict') return 409
  return 500
}
