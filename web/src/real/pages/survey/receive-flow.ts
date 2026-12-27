import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  useReceiveSurvey,
  type ReceiveSurveyBody,
  type ReceiveSurveyResponse,
  type StoragePick,
} from '../../api/survey'
import { batchPath } from '../../screens'

/**
 * 받기를 시작하는 일(보관 방식 · 요청 · 답). 시작한 묶음이 하나면 그 묶음 화면으로 가고,
 * 여럿이거나 건너뛴 것이 있으면 그 자리에 목록을 보인다.
 */
export function useReceiveFlow(surveyId: string) {
  const navigate = useNavigate()
  const receive = useReceiveSurvey(surveyId)
  const [pick, setPick] = useState<StoragePick>('default')
  const [answer, setAnswer] = useState<ReceiveSurveyResponse | null>(null)
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const start = (mode: 'picked' | 'whole') => {
    if (sending.current) return
    sending.current = true
    const body: ReceiveSurveyBody = {}
    if (pick !== 'default') body.storage = pick
    if (mode === 'whole') body.mode = 'whole'
    void receive
      .mutateAsync(body)
      .then(
        (made) => {
          if (!alive.current) return
          const only = made.batches.length === 1 && made.skipped.length === 0 ? made.batches[0] : undefined
          if (only !== undefined) void navigate(batchPath(only.batchId))
          else setAnswer(made)
        },
        () => undefined, // 실패는 receive.error 로 화면에 보인다
      )
      .finally(() => {
        sending.current = false
      })
  }

  return { pick, setPick, start, answer, isPending: receive.isPending, error: receive.isError ? (receive.error as unknown) : null }
}

export type ReceiveFlow = ReturnType<typeof useReceiveFlow>
