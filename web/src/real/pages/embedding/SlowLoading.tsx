import { useEffect, useState } from 'react'
import { Note } from '../../parts'

/** 이보다 빨리 온 답에는 받는 중을 보이지 않는다 */
const WAIT_MS = 600

/** 곁들이는 줄의 받는 중. 꺼져 있으면 그 줄 자체가 없으므로, 곧 사라질 글을 잠깐 보였다 지우지 않게 늦게 그린다 */
export function SlowLoading({ text }: { text: string }) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  return late ? <Note>{text}</Note> : null
}
