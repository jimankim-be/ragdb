import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useStartSurvey } from '../../api/survey'
import { surveyPath } from '../../screens'

/**
 * 살펴보기를 시작하고 그 화면으로 간다. 경로는 주소에 넣지 않는다 — 시작한 뒤에는 surveyId 로만 다닌다.
 * 같은 순간에 두 번 눌려도 요청은 한 번만 나간다.
 */
export function useSurveyStarter() {
  const navigate = useNavigate()
  const start = useStartSurvey()
  const [sentPath, setSentPath] = useState<string | null>(null)
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const go = (path: string) => {
    if (sending.current) return
    sending.current = true
    setSentPath(path)
    void start
      .mutateAsync(path)
      .then(
        (state) => {
          if (alive.current) void navigate(surveyPath(state.surveyId))
        },
        () => undefined, // 실패는 error 로 화면에 보인다
      )
      .finally(() => {
        sending.current = false
      })
  }

  return {
    go,
    /** 지금 보내는 중인 경로(없으면 null) */
    pendingPath: start.isPending ? sentPath : null,
    isPending: start.isPending,
    error: start.isError ? (start.error as unknown) : null,
    sentPath,
    reset: start.reset,
  }
}
