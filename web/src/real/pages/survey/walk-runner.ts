import { useContext, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/api/client'
import { PollingContext } from '../../api/hooks'
import { MAX_RUNNING_SURVEYS, startSurvey, surveyKeys, type PlaceRow } from '../../api/survey'
import { readWalk, setRowSurvey, type WalkRow } from './walk-memory'
import type { StartMark } from './walk-model'

/** 다른 살펴보기가 끝나기를 기다렸다 다시 보내는 간격의 위쪽 끝(밀리초) */
const RETRY_MAX_MS = 3_000

/**
 * 차례를 기다리는 곳(surveyId 가 없는 줄)을 위에서부터 하나씩 시작한다.
 * 서버는 살펴보기를 한 번에 2곳까지만 돌리고 넘으면 줄을 세우지 않고 409 로 거절하므로, 줄은 이 화면이 세운다.
 * - 시작 요청은 한 번에 하나만 나간다.
 * - 이 묶음에서 도는 곳이 2곳이면 기다린다.
 * - 409 는 실패가 아니다(blocked) — 우리 줄 하나가 끝나거나 잠깐 뒤에 다시 보낸다.
 * - **surveyId 가 있는 줄에는 절대로 시작 요청을 보내지 않는다**(끝난 결과가 지워지지 않게).
 */
export function useWalkRunner(input: {
  rows: readonly WalkRow[]
  /** 곳 목록. 아직 안 왔으면 undefined(기다린다) */
  places: readonly PlaceRow[] | undefined
  /** 이 묶음에서 서버의 자리를 차지하고 있는 줄의 수(불러오는 중 · 도는 중) */
  active: number
  /** true 면 새로 시작하지 않는다(받기를 보내는 동안) */
  paused: boolean
}) {
  const { rows, places, active, paused } = input
  const client = useQueryClient()
  const polling = useContext(PollingContext)
  const [marks, setMarks] = useState<Readonly<Record<string, StartMark>>>({})
  const [errors, setErrors] = useState<Readonly<Record<string, unknown>>>({})
  /** 409 를 받은 뒤 다시 보내기를 미루는 중 */
  const [hold, setHold] = useState(false)
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 미루는 중이면: 잠깐 뒤에 풀거나, 우리 줄 하나가 끝나 자리가 나면 푼다.
  const retryMs = Math.min(RETRY_MAX_MS, polling.batchMs * 3)
  useEffect(() => {
    if (!hold) return
    const timer = window.setTimeout(() => setHold(false), retryMs)
    return () => window.clearTimeout(timer)
  }, [hold, retryMs])
  const lastActive = useRef(active)
  useEffect(() => {
    if (active < lastActive.current) setHold(false)
    lastActive.current = active
  }, [active])

  useEffect(() => {
    if (sending.current || paused || hold || places === undefined) return
    if (active >= MAX_RUNNING_SURVEYS) return
    const next = rows.find(
      (row) => row.surveyId === null && marks[row.key] !== 'failed' && places.some((place) => place.key === row.key),
    )
    if (next === undefined) return
    const place = places.find((one) => one.key === next.key)
    if (place === undefined) return
    const key = next.key
    const mark = (to: StartMark | undefined) =>
      setMarks((before) => {
        if (before[key] === to) return before
        const after = { ...before }
        if (to === undefined) delete after[key]
        else after[key] = to
        return after
      })

    sending.current = true
    mark('starting')
    // sending 은 답을 다루기 전에 먼저 푼다 — 답이 부른 다시 그리기에서 다음 줄을 바로 고를 수 있게.
    void startSurvey(place.path).then(
      (state) => {
        sending.current = false
        client.setQueryData(surveyKeys.one(state.surveyId), state)
        if (alive.current) {
          setRowSurvey(key, state.surveyId)
          mark(undefined)
          return
        }
        // 화면이 사라졌어도 번호는 적어 둔다(잃지 않게). 다만 그 줄이 아직 비어 있을 때만 —
        // 돌아온 화면(또는 다른 탭)이 그사이 적은 번호를 늦게 온 답이 덮어쓰지 않게. 다음 요청은 보내지 않는다.
        const now = readWalk()?.rows.find((row) => row.key === key)
        if (now !== undefined && now.surveyId === null) setRowSurvey(key, state.surveyId)
      },
      (error: unknown) => {
        sending.current = false
        if (!alive.current) return
        if (error instanceof ApiError && error.status === 409) {
          mark('blocked')
          setHold(true)
        } else {
          mark('failed')
          setErrors((before) => ({ ...before, [key]: error }))
        }
      },
    )
  }, [rows, places, active, paused, hold, marks, client])

  /** 시작하지 못한 줄을 다시 차례에 세운다 */
  const retry = (key: string) => {
    setMarks((before) => {
      if (before[key] === undefined) return before
      const after = { ...before }
      delete after[key]
      return after
    })
  }

  return { marks, errors, retry }
}
