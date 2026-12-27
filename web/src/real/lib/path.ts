/** 경로 입력 화면이 보내기 전에 보는 것들. 나머지 판정은 서버가 한다 */

/** 앞뒤 공백과 양끝의 큰따옴표를 지운다(탐색기의 '경로로 복사'는 따옴표를 붙인다) */
export function cleanPath(value: string): string {
  return value.trim().replace(/^"+/, '').replace(/"+$/, '').trim()
}

/** 네트워크 위치(\\서버\공유)처럼 생겼는가 */
export function isNetworkPath(path: string): boolean {
  return path.startsWith('\\\\') || path.startsWith('//')
}

/** 드라이브 글자뿐인 값(C:\, D:) */
export function isDriveRoot(path: string): boolean {
  return /^[A-Za-z]:[\\/]?$/.test(path)
}
