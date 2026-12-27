/**
 * 파일 시스템 오류 → 포트의 실패 결과. 경로를 살피다가 난 오류를 쉬운 말로 옮깁니다.
 *
 *   없는 경로(ENOENT·ENOTDIR)      not_found      (HTTP 404)
 *   읽을 권한 없음(EACCES·EPERM)   invalid_input  (HTTP 400)
 *   경로로 쓸 수 없는 값(ERR_INVALID_ARG_VALUE — NUL 글자 등)  invalid_input  (HTTP 400)
 *   그 밖                          io             (HTTP 500) — Node 의 원문 대신 오류 코드와 경로를 적습니다
 *
 * 권한 없는 폴더는 Windows 에서 시험용으로 만들기 어려워, 오류 코드 → 결과를 정하는 부분을 함수로 떼어 시험합니다.
 */
import { failed, failedFrom, type Failed } from '@ragdb/core'

function codeOf(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' ? code : undefined
}

/** 읽을 권한이 없어서 난 오류인지 */
export function isPermissionError(error: unknown): boolean {
  const code = codeOf(error)
  return code === 'EACCES' || code === 'EPERM'
}

/** 수집 경로로 등록하려는 경로를 살피다가(stat) 난 오류 */
export function pathCheckFailure(error: unknown, abs: string): Failed {
  const code = codeOf(error)
  if (code === 'ENOENT' || code === 'ENOTDIR') return failed('not_found', `경로를 찾을 수 없습니다: ${abs}`)
  if (isPermissionError(error)) return failed('invalid_input', `이 경로를 읽을 권한이 없습니다: ${abs}`)
  // Node 가 파일 시스템에 묻기도 전에 거절한 값(NUL 글자 등). 넣은 값의 문제이므로 500 이 아닙니다. 값은 되적지 않습니다.
  if (code === 'ERR_INVALID_ARG_VALUE') return failed('invalid_input', '경로에 쓸 수 없는 글자가 있습니다')
  return failed('io', `경로를 확인하지 못했습니다(${code ?? '코드 없음'}): ${abs}`, code === undefined ? undefined : { code })
}

/**
 * 수집 경로의 뿌리를 살피다가(stat) 난 오류.
 * 권한 오류가 아니면 '찾을 수 없음'입니다 — 뿌리가 통째로 안 보일 때(드라이브가 빠짐 등)는 훑지 않습니다.
 */
export function rootCheckFailure(error: unknown, rootPath: string): Failed {
  if (isPermissionError(error)) return failed('invalid_input', `이 폴더를 읽을 권한이 없습니다: ${rootPath}`)
  return failed('not_found', `수집 경로의 뿌리를 찾을 수 없습니다: ${rootPath}`)
}

/**
 * 수집 경로를 훑다가 난 오류. 폴더 걷기는 뿌리를 읽지 못할 때만 예외를 던집니다(안쪽 폴더는 '받지 않음' 줄로 남습니다).
 * 그래서 여기에 온 권한 오류는 뿌리의 것입니다.
 */
export function rootScanFailure(error: unknown, rootPath: string): Failed {
  if (isPermissionError(error)) return failed('invalid_input', `이 폴더를 읽을 권한이 없습니다: ${rootPath}`)
  return failedFrom(error, 'io')
}
