import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RealApp } from './RealApp'
import { applyStoredTheme } from './shell/theme'
import { clearServiceWorkers } from './sw'

const RELOADED_KEY = 'ragdb.real.sw-cleared'

function mount(): void {
  applyStoredTheme()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RealApp />
    </StrictMode>,
  )
}

/**
 * 앱을 띄운다. src/main.tsx 가 부른다.
 * 화면을 그리기 전에 이 출처에 남은 Service Worker 를 지우고,
 * 하나라도 지웠으면 한 번 새로 고친다(지금 페이지를 쥐고 있는 일꾼이 떨어지게).
 * 새로 고침과 그리기는 시험에서 바꿔 끼울 수 있게 받는다.
 */
export async function startReal(
  steps: { reload?: () => void; render?: () => void } = {},
): Promise<void> {
  const reload = steps.reload ?? (() => window.location.reload())
  const render = steps.render ?? mount

  document.title = '자료 정리 도우미 — 이 PC의 서버'
  const cleared = await clearServiceWorkers()
  if (cleared && window.sessionStorage.getItem(RELOADED_KEY) !== '1') {
    // 새로 고침은 한 번만 한다(지워지지 않는 일꾼이 있어도 되풀이하지 않게).
    window.sessionStorage.setItem(RELOADED_KEY, '1')
    reload()
    return
  }
  render()
}
