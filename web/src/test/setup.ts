import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { server } from './server'

// 화면이 바뀌기를 기다리는 한도(waitFor, findBy…). 시험 파일 여럿이 한꺼번에 돌 때는 화면 하나를 그리고
// 응답을 받는 데 기본값 1초가 빠듯해서 넉넉히 둔다(시험 하나의 한도는 vite.config.ts 의 testTimeout).
configure({ asyncUtilTimeout: 5000 })

// jsdom 에 없는 브라우저 기능 가운데 화면 부품(Radix)이 쓰는 것을 채운다.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.setPointerCapture ??= () => {}
Element.prototype.releasePointerCapture ??= () => {}

// 시험에서는 처리기가 없는 요청을 오류로 본다(응답을 주지 않은 요청을 잡아낸다).
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))

afterEach(() => {
  cleanup()
  server.resetHandlers()
})

afterAll(() => server.close())
