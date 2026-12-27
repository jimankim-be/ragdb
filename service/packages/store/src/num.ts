/**
 * 장부에서 읽은 수를 number 로 맞추는 한 곳.
 *
 * 규칙: 밀리초 시각·바이트 크기 열(이주에서 bigint 로 만든 열)과 count · sum · max 의 결과는 그대로 쓰지 말고 num() 을 거칩니다.
 *   - SQLite(better-sqlite3)는 이 값들을 number 로 줍니다.
 *   - PostgreSQL 은 bigint 와 count · sum 의 결과를 글자열로 줍니다(64비트를 잃지 않기 위해서입니다).
 * 밀리초 시각과 파일 크기는 2^53 보다 훨씬 작아 number 로 바꿔도 값을 잃지 않습니다.
 */
export function num(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string' && value !== '') return Number(value)
  return 0
}

/** null 을 그대로 두는 num (비울 수 있는 시각·크기 열) */
export function numOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : num(value)
}
