/**
 * 큰 셈의 차례 — 글을 서로 견주는 요청이 겹칠 때(finder-entry.ts).
 *
 * 종류마다 한 번에 하나만 셈합니다. 셈하는 사이에 자료가 바뀌어 온 요청은, 같은 것을 물었으면 모두 다음 셈 하나를 함께 기다립니다.
 * 그래서 자료가 자주 바뀌어도 헛셈이 쌓이지 않고, 어느 요청도 자기가 오기 전의 자료로 셈한 답을 받지 않습니다.
 */
export interface Work<T> {
  /** 이 셈이 쓰는 자료의 열쇠. 지난번과 같으면 그때 셈한 것을 씁니다 */
  key: string
  run(): Promise<T>
}

export interface Turns<K extends string> {
  /** name 은 무엇을 물었는가(범위 · 문턱). prepare 는 차례가 왔을 때 부릅니다. 실패한 것은 두지 않습니다 */
  once<T>(kind: K, name: string, prepare: () => Promise<Work<T>>): Promise<T>
}

export function createTurns<K extends string>(): Turns<K> {
  /** 종류마다 마지막에 셈한 것 하나 */
  const last = new Map<K, { key: string; value: unknown }>()
  const tails = new Map<K, Promise<unknown>>()
  /** 차례를 기다리는(아직 자료를 읽지 않은) 셈 */
  const waiting = new Map<string, Promise<unknown>>()

  return {
    once<T>(kind: K, name: string, prepare: () => Promise<Work<T>>): Promise<T> {
      const place = `${kind}|${name}`
      const have = waiting.get(place)
      if (have !== undefined) return have as Promise<T>
      const before = tails.get(kind)
      const turn = (async () => {
        await before
        waiting.delete(place)
        const { key, run } = await prepare()
        const kept = last.get(kind)
        if (kept?.key === key) return kept.value as T
        const value = await run()
        last.set(kind, { key, value })
        return value
      })()
      waiting.set(place, turn)
      tails.set(kind, turn.catch(() => undefined))
      return turn
    },
  }
}
