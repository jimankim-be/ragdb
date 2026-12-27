/**
 * 실행 값을 JSON 으로 옮기는 약속. 제품 정의 값에는 정규식(ITEM_ID_RULE)과 Map 이 섞여 있어 표기를 정해 둡니다.
 *   RegExp → { $regexp: 원문, flags }   Map → { $map: [[열쇠, 값] …] }   Set → { $set: [값 …] }
 *   Date → { $date: ISO 글 }            함수 → { $function: 이름 }        undefined(배열 안) → { $undefined: true }
 * 객체의 칸 순서는 원래 순서 그대로 둡니다(화면이 그 순서로 그리는 값이 있습니다).
 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export function toJsonValue(value: unknown): JsonValue {
  if (value === null) return null
  if (typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $number: String(value) }
  if (typeof value === 'bigint') return { $bigint: value.toString() }
  if (typeof value === 'undefined') return { $undefined: true }
  if (typeof value === 'function') return { $function: value.name }
  if (typeof value === 'symbol') return { $symbol: value.description ?? '' }
  if (value instanceof RegExp) return { $regexp: value.source, flags: value.flags }
  if (value instanceof Date) return { $date: value.toISOString() }
  if (value instanceof Map) return { $map: [...value.entries()].map(([key, item]) => [toJsonValue(key), toJsonValue(item)]) }
  if (value instanceof Set) return { $set: [...value.values()].map(toJsonValue) }
  if (Array.isArray(value)) return value.map(toJsonValue)
  const out: { [key: string]: JsonValue } = {}
  for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = toJsonValue(item)
  return out
}

/** 두 JSON 값이 같은가(칸 순서까지). 순서가 뜻을 갖는 값이 있어 순서도 봅니다 */
export function sameJson(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** 다른 자리를 길(a.b[2].c)로 돌려줍니다. 같으면 빈 배열 */
export function diffJson(a: JsonValue | undefined, b: JsonValue | undefined, at = '', limit = 20, out: string[] = []): string[] {
  if (out.length >= limit) return out
  if (a === undefined || b === undefined) {
    if (a !== b) out.push(`${at || '(뿌리)'}: ${a === undefined ? '새로 생김' : '사라짐'}`)
    return out
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${at || '(뿌리)'}: 개수 ${a.length} → ${b.length}`)
    for (let index = 0; index < Math.min(a.length, b.length); index += 1) diffJson(a[index], b[index], `${at}[${index}]`, limit, out)
    return out
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    for (const key of new Set([...keysA, ...keysB])) diffJson(a[key], b[key], at === '' ? key : `${at}.${key}`, limit, out)
    if (out.length < limit && keysA.join('\u0000') !== keysB.join('\u0000') && [...keysA].sort().join('\u0000') === [...keysB].sort().join('\u0000')) {
      out.push(`${at || '(뿌리)'}: 칸의 순서가 바뀜`)
    }
    return out
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${at || '(뿌리)'}: ${short(a)} → ${short(b)}`)
  return out
}

function short(value: JsonValue): string {
  const text = JSON.stringify(value)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}
