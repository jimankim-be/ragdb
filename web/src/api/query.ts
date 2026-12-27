/**
 * 주소 뒤에 붙는 조건(?a=1&b=2)을 만든다. 값이 없거나 빈 글이면 뺀다.
 * 같은 조건이면 늘 같은 글이 나오게 이름순으로 늘어놓는다(조회 키로도 쓴다).
 */
export function toQueryString(params: object): string {
  const search = new URLSearchParams()
  const entries = Object.entries(params as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}
