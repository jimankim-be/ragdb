import { useState } from 'react'

/** 밝은 화면 · 어두운 화면. 이 브라우저에만 적어 둔다. 고른 적이 없으면 밝은 화면이다 */
export const THEME_STORAGE_KEY = 'ragdb.real.theme'

function stored(): boolean {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark'
  } catch {
    return false
  }
}

function paint(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

/** 화면을 그리기 전에 부른다 — 어두운 화면을 고른 사람에게 흰 화면이 번쩍이지 않게 */
export function applyStoredTheme(): void {
  paint(stored())
}

export function useTheme() {
  const [dark, setDark] = useState(stored)
  const toggle = () => {
    const next = !dark
    paint(next)
    setDark(next)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light')
    } catch {
      // 저장이 안 되면 이 화면에서만 바뀐다.
    }
  }
  return { dark, toggle }
}
