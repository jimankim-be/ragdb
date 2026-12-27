import { expect, it } from 'vitest'
import { createSlowMemo } from './slow-memo.ts'

it('느리게 센 답만 잠깐 다시 쓰고, 열쇠가 다르거나 때가 지나거나 실패했으면 다시 셉니다', async () => {
  let now = 0
  let made = 0
  const memo = createSlowMemo<number>({ now: () => now })
  const count = (took: number) => async (): Promise<number> => {
    made += 1
    now += took
    return made
  }
  expect([await memo('a', count(10)), await memo('a', count(10))]).toEqual([1, 2])
  expect([await memo('a', count(500)), await memo('a', count(500))]).toEqual([3, 3])
  expect(await memo('b', count(500))).toBe(4)
  now += 1600
  expect(await memo('b', count(10))).toBe(5)
  await expect(memo('c', async () => Promise.reject(new Error('장부가 잠겨 있습니다')))).rejects.toThrow()
  expect(await memo('c', count(10))).toBe(6)

  // 세는 중에 온 것은 함께 기다립니다.
  let finish: (value: number) => void = () => {}
  const first = memo('d', () => new Promise<number>((resolve) => (finish = resolve)))
  const second = memo('d', count(10))
  finish(9)
  expect([await first, await second]).toEqual([9, 9])
})
