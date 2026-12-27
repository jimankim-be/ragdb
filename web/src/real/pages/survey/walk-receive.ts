import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { sourceKeys } from '@/api/sources'
import { realKeys } from '../../api/hooks'
import { receiveSurvey, surveyKeys, type ReceiveSurveyResponse } from '../../api/survey'
import { batchPath } from '../../screens'
import { markRowSent, setRowClosed } from './walk-memory'
import type { Total } from './walk-model'

/** 받기를 보낼 곳 하나(단추를 누른 순간에 잡아 둔 것) */
export interface ReceiveTodo {
  key: string
  surveyId: string
  /** 잡아 둔 받을 수(M) */
  pick: number
}

export type ReceiveOutcome =
  | { ok: true; batches: ReceiveSurveyResponse['batches']; skipped: ReceiveSurveyResponse['skipped'] }
  | { ok: false; error: unknown }

export interface ReceiveRun {
  todos: readonly ReceiveTodo[]
  /** 누른 순간의 합계 */
  total: Total
  /** 답이 온 곳의 수 */
  settled: number
  /** 지금 보내고 있는 곳의 열쇠. 다 보냈으면 null */
  current: string | null
}

/**
 * 곳마다 받기(POST /v1/surveys/:id/receive, 본문 {})를 화면 차례대로 **하나씩** 보낸다. 거절돼도 다음 곳으로 간다.
 * - 같은 순간에 두 번 눌려도 한 번만 돈다(sending).
 * - 조회를 낡게 하는 것은 다 보낸 뒤에 한 번만 한다(보내는 동안 수가 흔들리지 않게).
 * - 화면이 사라지면 나가 있는 요청까지만 하고 멈춘다. 그 요청이 받아들여졌으면 기억에는 적는다.
 * - 끝났을 때 시작한 묶음이 모두 합쳐 하나이고 건너뛴 것 · 거절된 곳이 없으면 그 묶음 화면으로 간다.
 * - 받기를 보낸 곳이 하나라도 있으면, 받을 것이 없던 곳(idle)은 그 자리에서 마무리했다고 기억에 적는다
 *   (묶음 화면으로 가 버려도 넣기의 '살펴보던 곳이 N곳'에 남지 않게).
 */
export function useWalkReceive() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [run, setRun] = useState<ReceiveRun | null>(null)
  const [isSending, setIsSending] = useState(false)
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, ReceiveOutcome>>>({})
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const start = (todos: readonly ReceiveTodo[], total: Total, idle: readonly string[] = []) => {
    if (sending.current || todos.length === 0) return
    sending.current = true
    setIsSending(true)
    setRun({ todos, total, settled: 0, current: todos[0]!.key })

    void (async () => {
      const made: ReceiveOutcome[] = []
      for (const [index, todo] of todos.entries()) {
        if (!alive.current) break
        let outcome: ReceiveOutcome
        try {
          const answer = await receiveSurvey(todo.surveyId, {})
          // 묶음이 하나도 시작되지 않았으면(모두 건너뜀) 보냈다고 적지 않는다 — 그 곳은 다시 받을 수 있게 남는다.
          if (answer.batches.length > 0) {
            markRowSent(todo.key)
            for (const key of idle) setRowClosed(key, true)
          }
          outcome = { ok: true, batches: answer.batches, skipped: answer.skipped }
        } catch (error) {
          outcome = { ok: false, error }
        }
        made.push(outcome)
        if (alive.current) {
          setOutcomes((before) => ({ ...before, [todo.key]: outcome }))
          setRun((before) =>
            before === null ? before : { ...before, settled: index + 1, current: todos[index + 1]?.key ?? null },
          )
        }
      }
      sending.current = false
      // 일부만 시작됐을 수 있으므로 거절된 곳이 있어도 다시 받는다.
      void client.invalidateQueries({ queryKey: surveyKeys.all })
      void client.invalidateQueries({ queryKey: sourceKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
      if (!alive.current) return
      setIsSending(false)
      const batches = made.flatMap((one) => (one.ok ? one.batches : []))
      const clean = made.length === todos.length && made.every((one) => one.ok && one.skipped.length === 0)
      if (clean && batches.length === 1) void navigate(batchPath(batches[0]!.batchId))
    })()
  }

  /** 이번 방문에서 받기를 보내 묶음을 시작한 곳이 하나 이상 있는가 */
  const startedNow = Object.values(outcomes).some((one) => one.ok && one.batches.length > 0)

  return { start, isSending, run, outcomes, startedNow }
}

export type WalkReceive = ReturnType<typeof useWalkReceive>
