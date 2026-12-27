/** Clock 포트 — 지금 시각. 저장하는 시각은 모두 UTC 밀리초 정수입니다 */
export interface Clock {
  /** UTC 밀리초 */
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }

/** 시험용 시계. tick 으로만 움직입니다 */
export function createFixedClock(startMs: number): Clock & { tick(ms: number): void; set(ms: number): void } {
  let current = startMs
  return {
    now: () => current,
    tick: (ms: number) => {
      current += ms
    },
    set: (ms: number) => {
      current = ms
    },
  }
}

/**
 * UTC 밀리초 → 화면의 IsoDateTime('YYYY-MM-DDTHH:mm:ss+09:00', 한국 시각으로 적는다).
 * 저장은 UTC, 화면 계약은 +09:00 표기입니다.
 */
export function toIsoDateTimeKst(ms: number): string {
  const shifted = new Date(ms + 9 * 60 * 60 * 1000)
  return `${shifted.toISOString().slice(0, 19)}+09:00`
}

/** UTC 밀리초 → 한국 날짜 'YYYY-MM-DD' */
export function toIsoDateKst(ms: number): string {
  return toIsoDateTimeKst(ms).slice(0, 10)
}
