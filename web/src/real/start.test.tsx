import { afterEach, describe, expect, it, vi } from 'vitest'
import { startReal } from './main'
import { clearServiceWorkers } from './sw'

function stubServiceWorker(value: unknown) {
  Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value })
}

afterEach(() => {
  Reflect.deleteProperty(window.navigator, 'serviceWorker')
  window.sessionStorage.clear()
})

describe('앱의 시작', () => {
  it('이 출처에 등록된 Service Worker 를 모두 지운다', async () => {
    const unregisterA = vi.fn(() => Promise.resolve(true))
    const unregisterB = vi.fn(() => Promise.resolve(true))
    stubServiceWorker({
      getRegistrations: () => Promise.resolve([{ unregister: unregisterA }, { unregister: unregisterB }]),
    })
    await expect(clearServiceWorkers()).resolves.toBe(true)
    expect(unregisterA).toHaveBeenCalledTimes(1)
    expect(unregisterB).toHaveBeenCalledTimes(1)
  })

  it('등록된 것이 없으면 지운 것이 없다고 답한다', async () => {
    stubServiceWorker({ getRegistrations: () => Promise.resolve([]) })
    await expect(clearServiceWorkers()).resolves.toBe(false)
  })

  it('serviceWorker 가 없는 환경에서는 건너뛴다', async () => {
    expect('serviceWorker' in window.navigator).toBe(false)
    await expect(clearServiceWorkers()).resolves.toBe(false)
  })

  it('지운 것이 있으면 화면을 그리기 전에 한 번만 새로 고친다', async () => {
    const unregister = vi.fn(() => Promise.resolve(true))
    stubServiceWorker({ getRegistrations: () => Promise.resolve([{ unregister }]) })
    const reload = vi.fn()
    const render = vi.fn()

    await startReal({ reload, render })
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(render).not.toHaveBeenCalled()

    // 새로 고친 뒤에도 일꾼이 남아 있으면(지워지지 않으면) 되풀이하지 않고 화면을 그린다.
    await startReal({ reload, render })
    expect(reload).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('Service Worker 가 없으면 새로 고치지 않고 바로 그리며, 문서 제목을 바꾼다', async () => {
    const reload = vi.fn()
    const render = vi.fn()
    await startReal({ reload, render })
    expect(reload).not.toHaveBeenCalled()
    expect(render).toHaveBeenCalledTimes(1)
    expect(document.title).toBe('자료 정리 도우미 — 이 PC의 서버')
  })
})
