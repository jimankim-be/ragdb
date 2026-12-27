/** 건수를 한국어 자릿수 표기로 바꾼다. 예: 41230 → "41,230" */
export function formatCount(value: number): string {
  return value.toLocaleString('ko-KR')
}

/**
 * 날짜와 시각을 짧게 적는다. 예: '2026-12-23T09:20:00+09:00' → "12월 23일 09:20"
 * 시각을 옮기지 않고 적힌 글자를 그대로 잘라 쓴다(보는 곳의 시간대와 무관하게 같다).
 */
export function formatDateTime(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value)
  if (!match) return value
  const [, , month, day, hour, minute] = match
  const date = `${Number(month)}월 ${Number(day)}일`
  return hour === undefined ? date : `${date} ${hour}:${minute}`
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * 용량을 짧게 적는다(1,000 단위, 숫자와 단위를 붙여 쓴다).
 * 예: 2_200_000_000 → "2.2GB", 18_000_000 → "18MB", 1_500 → "1.5KB", 0 → "0"
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0'
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: digits })}${BYTE_UNITS[unit]}`
}

/** 걸리는 시간을 어림으로 적는다. 예: 40 → "약 40분", 95 → "약 1시간 35분", 120 → "약 2시간" */
export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0분'
  if (minutes < 60) return `약 ${minutes}분`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `약 ${hours}시간` : `약 ${hours}시간 ${rest}분`
}

/**
 * 이름 뒤에 목적격 조사를 받침에 맞춰 붙인다: "수집 범위" → "수집 범위를", "받는 중 목록" → "받는 중 목록을".
 * 한글로 끝나지 않는 말은 "을(를)"로 둔다.
 */
export function withObjectParticle(word: string): string {
  const text = word.trim()
  const code = text.codePointAt(text.length - 1) ?? 0
  if (code < 0xac00 || code > 0xd7a3) return `${text}을(를)`
  return (code - 0xac00) % 28 === 0 ? `${text}를` : `${text}을`
}
