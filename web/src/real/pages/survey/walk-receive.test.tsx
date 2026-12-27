import { act, renderHook, waitFor } from '@testing-library/react'
import { HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import { RealProviders } from '../../providers'
import { createRealQueryClient } from '../../query-client'
import { FAST_POLLING, fail } from '../../test/render'
import { SMALL, WALK_ID, doneAt, fakeWalk, receivedOne, seedWalk } from '../../test/walk-fixtures'
import { clearWalk, openCountOf, readWalk } from './walk-memory'
import { totalOf, rowSumOf } from './walk-model'
import { useWalkReceive, type ReceiveTodo } from './walk-receive'

const A = WALK_ID.downloads
const B = WALK_ID['desktop-onedrive']
const C = WALK_ID.src_01example
const NONE = { picked: { count: 0, bytes: 0, repos: 0 } }

beforeEach(() => clearWalk())

describe('곳마다 받기를 보내는 것(useWalkReceive)', () => {
  it('같은 순간에 두 번 불려도(단추가 꺼지기 전의 두 번째 누름) 받기는 곳마다 한 번만 나간다', async () => {
    const states = { [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL) }
    const fake = fakeWalk(states)
    let release: (response: Response) => void = () => undefined
    const first = new Promise<Response>((resolve) => {
      release = resolve
    })
    fake.onReceive = (_id, nth) => (nth === 1 ? first : null)
    server.use(...fake.handlers)
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    const client = createRealQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RealProviders client={client} polling={FAST_POLLING}>
        <MemoryRouter>{children}</MemoryRouter>
      </RealProviders>
    )
    const { result } = renderHook(() => useWalkReceive(), { wrapper })
    const todos: ReceiveTodo[] = [
      { key: 'downloads', surveyId: A, pick: 9 },
      { key: 'desktop-onedrive', surveyId: B, pick: 4 },
    ]
    const total = totalOf([
      { on: true, sum: rowSumOf(states[A].result!) },
      { on: true, sum: rowSumOf(states[B].result!) },
    ])
    // 다시 그리기 전에 연달아 두 번 — 화면의 꺼진 단추가 막아 주지 못하는 틈이다.
    act(() => {
      result.current.start(todos, total)
      result.current.start(todos, total)
    })
    expect(result.current.isSending).toBe(true)
    await waitFor(() => expect(fake.receives).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fake.receives).toHaveLength(1)
    // 보내는 도중에 또 불려도 끼어들지 않는다.
    act(() => result.current.start(todos, total))
    release(HttpResponse.json(receivedOne(A, 1, 9)))
    await waitFor(() => expect(result.current.isSending).toBe(false))
    expect(fake.receives.map((one) => one.surveyId)).toEqual([A, B])
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([true, true])
  })

  it('받기를 보낸 곳이 생기는 바로 그때, 받을 것이 없던 곳(idle)을 마무리했다고 기억에 적는다. 모두 거절되면 적지 않는다', async () => {
    const states = { [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL), [C]: doneAt('src_01example', NONE) }
    const fake = fakeWalk(states)
    let refuse = true
    let release: (response: Response) => void = () => undefined
    const second = new Promise<Response>((resolve) => {
      release = resolve
    })
    fake.onReceive = (_id, nth) => (refuse ? fail(409, '이 수집 경로는 받는 중입니다') : nth === 4 ? second : null)
    server.use(...fake.handlers)
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
      ['src_01example', C],
    ])
    const client = createRealQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RealProviders client={client} polling={FAST_POLLING}>
        <MemoryRouter>{children}</MemoryRouter>
      </RealProviders>
    )
    const { result } = renderHook(() => useWalkReceive(), { wrapper })
    const todos: ReceiveTodo[] = [
      { key: 'downloads', surveyId: A, pick: 9 },
      { key: 'desktop-onedrive', surveyId: B, pick: 4 },
    ]
    const total = totalOf([
      { on: true, sum: rowSumOf(states[A].result!) },
      { on: true, sum: rowSumOf(states[B].result!) },
      { on: true, sum: rowSumOf(states[C].result!) },
    ])
    const closed = () => readWalk()!.rows.map((row) => row.closed === true)

    // 모든 곳이 거절됐다: 받기를 보낸 곳이 없으므로 마무리하지 않는다(그 묶음은 아직 이어 볼 것이다).
    act(() => result.current.start(todos, total, ['src_01example']))
    await waitFor(() => expect(result.current.isSending).toBe(false))
    expect(fake.receives).toHaveLength(2)
    expect(closed()).toEqual([false, false, false])
    expect(openCountOf(readWalk())).toBe(3)

    // 첫 곳이 받아들여진 바로 그때(둘째 답을 기다리는 동안) 이미 적혀 있다 — 이 화면의 다른 셈을 기다리지 않는다.
    refuse = false
    act(() => result.current.start(todos, total, ['src_01example']))
    await waitFor(() => expect(fake.receives).toHaveLength(4))
    expect(result.current.isSending).toBe(true)
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([true, false, false])
    expect(closed()).toEqual([false, false, true])
    release(HttpResponse.json(receivedOne(B, 4, 4)))
    await waitFor(() => expect(result.current.isSending).toBe(false))
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([true, true, false])
    expect(closed()).toEqual([false, false, true])
    expect(openCountOf(readWalk())).toBe(0)
  })
})
