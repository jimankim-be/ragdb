/** 큰 셈의 차례 — 겹친 요청이 함께 기다리는지, 헛셈이 쌓이지 않는지 */
import { expect, it } from 'vitest'
import { createTurns } from './turns.ts'

/** 셈은 열어 줄 때까지 끝나지 않습니다. key 는 셈을 시작할 때의 version 입니다 */
function bench() {
  const { once } = createTurns<string>()
  const ran: string[] = []
  const open: Array<() => void> = []
  const state = { version: 1 }
  const ask = (name = 'a', op = 'near') =>
    once(op, name, async () => {
      const key = `${name}${state.version}`
      return {
        key,
        run: async () => {
          ran.push(key)
          await new Promise<void>((resolve) => open.push(resolve))
          return key
        },
      }
    })
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  return { state, ran, ask, settle, release: async () => (open.shift()?.(), await settle()) }
}

it('셈하는 사이에 자료가 여러 번 바뀌어도, 뒤에 온 요청은 모두 다음 셈 하나를 함께 기다립니다', async () => {
  const b = bench()
  const first = b.ask()
  await b.settle()
  const later: Array<Promise<string>> = []
  for (let i = 0; i < 5; i += 1) {
    b.state.version += 1
    later.push(b.ask())
    await b.settle()
  }
  expect(b.ran).toEqual(['a1'])
  await b.release()
  expect(await first).toBe('a1')
  expect(b.ran).toEqual(['a1', 'a6'])
  await b.release()
  expect(await Promise.all(later)).toEqual(Array(5).fill('a6'))
})

it('바뀐 것이 없으면 다시 셈하지 않고, 물은 것이 다르면 나눠 쓰지 않습니다. 종류가 다르면 서로 기다리지 않습니다', async () => {
  const b = bench()
  const [one, same, other, apart] = [b.ask(), b.ask(), b.ask('b'), b.ask('c', 'near-text')]
  await b.settle()
  expect(b.ran).toEqual(['a1', 'c1'])
  await b.release()
  expect(await Promise.all([one, same])).toEqual(['a1', 'a1'])
  expect(b.ran).toEqual(['a1', 'c1', 'b1'])
  await b.release()
  await b.release()
  expect(await Promise.all([other, apart])).toEqual(['b1', 'c1'])
  expect(await b.ask('b')).toBe('b1')
  expect(b.ran).toHaveLength(3)
})

it('실패한 셈은 그 요청에만 알리고, 다음 요청은 새로 셈합니다', async () => {
  const { once } = createTurns<string>()
  const fail = once('near', 'a', async () => ({ key: 'k', run: async () => Promise.reject(new Error('멈춤')) }))
  const next = once('near', 'b', async () => ({ key: 'k', run: async () => 'ok' }))
  await expect(fail).rejects.toThrow('멈춤')
  expect(await next).toBe('ok')
})
