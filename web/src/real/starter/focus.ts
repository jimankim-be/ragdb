import { useCallback, useEffect, useRef } from 'react'

/**
 * 걸음이 바뀌면 그 걸음의 머리글로 키보드 초점을 옮긴다(누른 단추가 화면에서 사라지면 초점이 문서 맨 위로 돌아가기 때문이다).
 * 머리글에는 STEP_FOCUS 를 펼쳐 붙인다. 화면을 처음 열 때는 옮기지 않는다 — key 가 바뀔 때만이다.
 */
export const STEP_FOCUS = { 'data-starter-focus': '', tabIndex: -1 } as const

/**
 * 누른 단추가 사라지는 자리에서, 그 자리에 새로 나타난 것(물음 상자 · 결과 줄 · 다시 나타난 단추)으로 초점을 옮긴다.
 * touch() 를 누를 때 부르고, 초점을 받을 것에 ref={focusIt} 를 단다. 화면을 처음 그릴 때는 옮기지 않는다(누른 적이 있을 때만).
 * 누른 단추가 그대로 남는 일(다른 줄 고르기)이 뒤따르면 rest() 를 불러 초점을 두고 온다.
 */
export function useTouchedFocus(): { touch: () => void; focusIt: (element: HTMLElement | null) => void; rest: () => void } {
  const touched = useRef(false)
  const touch = useCallback(() => {
    touched.current = true
  }, [])
  const focusIt = useCallback((element: HTMLElement | null) => {
    if (element !== null && touched.current) element.focus()
  }, [])
  const rest = useCallback(() => {
    touched.current = false
  }, [])
  return { touch, focusIt, rest }
}

export function useStepFocus(key: string): void {
  const before = useRef(key)
  useEffect(() => {
    if (before.current === key) return
    before.current = key
    document.querySelector<HTMLElement>('[data-starter-focus]')?.focus()
  }, [key])
}
