/**
 * 원격 주소 다루기 — 자격 정보 지우기와 그룹 이름 뽑기(순수 함수).
 * 저장소 목록(routes/v1/repos.ts)과 흩어진 것 찾기(classify/scatter.ts)가 함께 씁니다. 주소로 어디에도 닿지 않습니다.
 */

/** 저장할 때 이미 지웠지만, 내보내거나 쪼개기 전에 한 번 더 `user:token@` 을 지웁니다 */
export function withoutCredentials(url: string): string
export function withoutCredentials(url: string | null): string | null
export function withoutCredentials(url: string | null): string | null {
  return url === null ? null : url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
}

/**
 * 원격 주소의 그룹(저장소 이름 바로 앞 마디). 'https://git.library.example/circulation/loan-api.git' → 'circulation'.
 * 이 PC 의 폴더를 가리키는 주소(file://, 드라이브 글자, 그냥 길)와 그룹이 없는 주소는 null.
 */
export function remoteGroupOf(url: string): string | null {
  let rest = withoutCredentials(url).trim()
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest)
  if (scheme !== null) {
    if ((scheme[1] as string).toLowerCase() === 'file') return null
    rest = rest.slice(scheme[0].length)
    const slash = rest.indexOf('/')
    if (slash < 0) return null
    rest = rest.slice(slash + 1)
  } else {
    // git@host:group/name.git 꼴. 콜론 앞에 '/'가 있거나 한 글자(드라이브 글자)면 이 PC 의 길입니다.
    const colon = rest.indexOf(':')
    if (colon < 2 || rest.slice(0, colon).includes('/') || rest.slice(0, colon).includes('\\')) return null
    rest = rest.slice(colon + 1)
  }
  const parts = rest.split(/[?#]/)[0]?.split('/').filter((part) => part !== '') ?? []
  if (parts.length < 2) return null
  return parts[parts.length - 2] ?? null
}
