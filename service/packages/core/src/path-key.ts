/**
 * 경로 열쇠.
 *
 * 자료 하나 = (작업 공간, 수집 경로, 그 안의 식별 열쇠). 열쇠 종류는 path 하나입니다.
 * 열쇠: NFC 정규화 + 구분자 `/` 통일 + 소문자로 접기(운영체제와 무관하게 같은 규칙).
 * 보여 줄 경로는 원래 모양대로 따로 저장합니다(구분자만 `/` 로).
 *
 * 소문자 접기 때문에 대소문자만 다른 두 파일(대소문자를 가리는 파일 시스템)은 같은 열쇠가 됩니다.
 * 수집은 그런 줄을 만나면 뒤의 것을 '받지 않음'으로 적어야 합니다(같은 묶음의 batch_entry 는 path_key 가 유일).
 */
import { resolve } from 'node:path'

function trimSlashes(value: string): string {
  return value.replace(/^\/+/, '').replace(/\/+$/, '')
}

/** 보여 줄 상대 경로: 구분자만 `/` 로 바꾸고 글자는 원래 모양 그대로 둡니다 */
export function toDisplayPath(relPath: string): string {
  return trimSlashes(relPath.replace(/\\/g, '/').replace(/\/{2,}/g, '/'))
}

/** 수집 경로 안의 상대 경로 → 경로 열쇠 */
export function toPathKey(relPath: string): string {
  return toDisplayPath(relPath).normalize('NFC').toLowerCase()
}

/**
 * 수집 경로의 뿌리(절대 경로) → 뿌리 열쇠. 같은 열쇠면 같은 수집 경로로 찾습니다.
 * 끝의 구분자는 뗍니다. 드라이브 글자까지 소문자가 됩니다.
 * 뿌리 열쇠는 수집 경로의 정체성이 아니라 고칠 수 있는 속성입니다(정체성은 수집 경로 ID).
 */
export function toRootKey(absRoot: string): string {
  const absolute = resolve(absRoot)
  const unified = absolute.replace(/\\/g, '/').replace(/(?<!^)\/{2,}/g, '/').normalize('NFC')
  const trimmed = unified.length > 1 ? unified.replace(/\/+$/, '') : unified
  return trimmed.toLowerCase()
}

/** 보여 줄 뿌리 경로: 절대 경로로 바꾸고 구분자를 `/` 로 통일합니다(글자는 원래 모양) */
export function toDisplayRoot(absRoot: string): string {
  const unified = resolve(absRoot).replace(/\\/g, '/')
  return unified.length > 1 ? unified.replace(/\/+$/, '') : unified
}

/** 경로의 마지막 마디(파일 이름). 원래 모양 그대로 */
export function fileNameOf(relPath: string): string {
  const display = toDisplayPath(relPath)
  const at = display.lastIndexOf('/')
  return at === -1 ? display : display.slice(at + 1)
}

/** 확장자(점 없이, 소문자). 없으면 빈 글자 */
export function extensionOf(relPath: string): string {
  const name = fileNameOf(relPath)
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

/** pathKey 가 scopeKey(폴더나 파일 하나의 경로 열쇠) 범위 안인지. scopeKey 가 null 이면 전체 */
export function isWithinScope(pathKey: string, scopeKey: string | null): boolean {
  if (scopeKey === null || scopeKey === '') return true
  return pathKey === scopeKey || pathKey.startsWith(`${scopeKey}/`)
}
