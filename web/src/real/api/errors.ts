import { ApiError } from '@/api/client'

/**
 * 오류 문장 고르기.
 * @/api/client 의 errorText() 는 쓰지 않는다 — JSON 이 아닌 응답일 때의 기본 문장이 개발자용이다.
 * 화면은 서버가 보낸 message 를 그대로 보이고, 도움말은 상태 번호만 보고 고른다(메시지 글자를 풀어 읽지 않는다).
 */

/** 프록시 없이 떴을 때 개발 서버가 index.html 을 돌려준 경우(상태는 200 대인데 JSON 이 아님) */
export function isNotJsonAnswer(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 200 && error.status < 300
}

/**
 * 이 PC의 서버에 닿지 못했는가.
 * 1. fetch 자체가 실패(화면 개발 서버까지 꺼짐)
 * 2. 상태가 500 이상인데 본문에 까닭이 없음 — 서버가 꺼져 있을 때 프록시가 내는 본문 없는 502
 * 3. 상태가 200 대인데 JSON 이 아님
 */
export function isServerDown(error: unknown): boolean {
  if (error === null || error === undefined) return false
  if (error instanceof ApiError) {
    if (error.status >= 500 && error.detail === null) return true
    return isNotJsonAnswer(error)
  }
  return error instanceof TypeError
}

export const SERVER_DOWN_TEXT =
  '이 PC의 서버에 닿지 못했습니다. service 폴더에서 npm run serve:web 으로 서버를 띄운 뒤 다시 시도해 주세요.'
export const NOT_JSON_TEXT = '화면을 npm run dev:real 로 띄웠는지 확인해 주세요.'
export const FORBIDDEN_HINT =
  '서버가 이 화면의 요청을 받지 않았습니다. 서버를 npm run serve:web 으로 띄웠는지 확인해 주세요.'

/**
 * 400 에 붙이는 말. 서버의 400 은 권한 말고도 여러 까닭(폴더도 파일도 아님, 쓸 수 없는 글자, 범위 오류 …)에 나오고,
 * 화면은 그것을 가를 값을 받지 못한다(상태 번호와 문장뿐). 그래서 권한이라고 단정하지 않고, 위 문장이 권한 이야기일 때만
 * 읽으라고 적는다.
 */
export const PERMISSION_HINT =
  '까닭은 위 문장에 있습니다. 위 문장이 읽을 권한 이야기일 때만: 이 PC의 서버를 띄운 사용자가 그 폴더를 열 수 있어야 합니다.'

/** 실패한 요청을 화면에 한 줄로 적을 때 쓰는 말 */
export function realErrorText(error: unknown): string {
  if (isServerDown(error)) {
    return isNotJsonAnswer(error) ? `${SERVER_DOWN_TEXT} ${NOT_JSON_TEXT}` : SERVER_DOWN_TEXT
  }
  if (error instanceof ApiError) {
    return error.detail ?? `요청이 실패했습니다(상태 번호 ${error.status}).`
  }
  return '요청을 처리하지 못했습니다.'
}

export function statusOf(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null
}

/** 어느 요청의 오류인가 — 같은 상태 번호라도 도움말이 다르다 */
export type ErrorPlace = 'register' | 'scan' | 'other'

/** 이 PC의 전체 위치처럼 생겼는가(드라이브 글자나 / 로 시작). 화면이 넣은 값을 보는 것이고, 서버의 메시지는 보지 않는다 */
export function looksAbsolute(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('\\')
}

/**
 * 상태 번호에 따라 붙이는 도움말 한 줄. 없으면 null.
 * typedPath 는 등록 화면에서 사용자가 넣은 값(400 일 때 '전체 위치가 아님'과 그 밖을 가르는 데만 쓴다).
 */
export function errorHint(error: unknown, place: ErrorPlace, typedPath?: string): string | null {
  if (isServerDown(error)) return null
  const status = statusOf(error)
  if (status === 403) return FORBIDDEN_HINT
  if (place === 'register') {
    if (status === 404) return '글자가 틀리지 않았는지, 드라이브가 연결돼 있는지 확인해 주세요.'
    if (status === 400) {
      if (typedPath !== undefined && !looksAbsolute(typedPath)) {
        return '드라이브 글자부터 적은 전체 위치를 넣어 주세요. 예: D:\\자료\\운영문서'
      }
      return PERMISSION_HINT
    }
  }
  if (place === 'scan') {
    if (status === 404) return '폴더를 옮겼거나 드라이브가 빠졌는지 확인해 주세요.'
    if (status === 400) return PERMISSION_HINT
  }
  return null
}
