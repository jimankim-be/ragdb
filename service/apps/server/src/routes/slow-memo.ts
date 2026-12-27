/**
 * 느린 조회의 답을 잠깐 기억합니다. 화면 여럿이 같은 것을 자주 물을 때(큰 묶음을 받는 동안의 상태 조회) 장부를 되풀이해 세지 않게 합니다.
 *   같은 열쇠로 이미 세는 중이면 그 답을 함께 기다립니다.
 *   센 시간이 slowMs 를 넘었을 때만, 센 시간의 세 배(maxMs 까지) 동안 그 답을 다시 씁니다. 빨리 센 답은 기억하지 않습니다.
 */
export function createSlowMemo<T>(options: { now: () => number; slowMs?: number; maxMs?: number }): (key: string, make: () => Promise<T>) => Promise<T> {
  const { now, slowMs = 200, maxMs = 3000 } = options
  let have: { key: string; until: number; value: Promise<T> } | null = null
  return (key, make) => {
    if (have !== null && have.key === key && now() < have.until) return have.value
    const from = now()
    const value = make()
    const mine = { key, until: Number.POSITIVE_INFINITY, value }
    have = mine
    value.then(
      () => {
        const took = now() - from
        mine.until = took < slowMs ? 0 : now() + Math.min(maxMs, took * 3)
      },
      () => {
        mine.until = 0
      },
    )
    return value
  }
}
