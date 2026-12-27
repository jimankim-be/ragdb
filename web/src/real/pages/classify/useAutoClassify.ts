import { useEffect, useRef, useState } from 'react'
import { useClassifyRun, type ClassifyChange, type ClassifyOverview } from '../../api/classify'

export interface AutoClassify {
  /** 나눌 것이 남아 있고 아직 끝나지 않았다(이 동안에는 옛 질문·옛 카테고리를 보이지 않는다) */
  busy: boolean
  /** 이 화면에서 분류를 한 번이라도 돌렸다 */
  ran: boolean
  /** 돌리기 시작할 때의 '아직 보지 않은 자료' 수 */
  count: number
  /** 새 자료가 아니라 이미 나눈 자료를 다시 나누는 것인가(나누는 방법이 바뀜) */
  redo: boolean
  /** 끝난 뒤의 요약. 다시 나눈 것일 때만 보인다 */
  result: ClassifyChange | null
  error: unknown
  /** 분류가 끝난 시각(Date.now). 그 전에 받아 둔 조회는 옛 모습이다 */
  settledAt: number | null
}

/** 이미 나눈 자료가 '아직 보지 않음'에 섞여 있는가 — 상태가 없는 자료(새로 들어온 것)보다 많으면 그렇다 */
export function hasStale(totals: ClassifyOverview['totals']): boolean {
  const fresh = totals.items - (totals.placed + totals.unplaced + totals.asked + totals.aside)
  return totals.pending > Math.max(0, fresh)
}

/**
 * 분류기가 아직 보지 않은 자료가 있으면 한 번 돌린다(같은 수에 대해 되풀이하지 않는다).
 * 카테고리 화면과 질문함이 함께 쓴다 — 어느 쪽을 먼저 열어도 옛 판의 질문을 보지 않게.
 * 사용자가 고를 것이 없는 일이라 단추는 없다.
 */
export function useAutoClassify(overview: { data?: ClassifyOverview | undefined; isFetching: boolean }): AutoClassify {
  const totals = overview.data?.totals
  const run = useClassifyRun()
  const ranFor = useRef<number | null>(null)
  const [started, setStarted] = useState<{ count: number; redo: boolean } | null>(null)
  const [settled, setSettled] = useState<{ pending: number; at: number } | null>(null)
  const pending = totals?.pending ?? 0
  const redo = totals === undefined ? false : hasStale(totals)
  const runNow = run.mutate

  useEffect(() => {
    if (pending > 0 && ranFor.current !== pending) {
      ranFor.current = pending
      setStarted({ count: pending, redo })
      runNow(undefined, { onSettled: () => setSettled({ pending, at: Date.now() }) })
    }
  }, [pending, redo, runNow])

  return {
    // 끝난 뒤에도 개요를 다시 받기 전까지는 옛 숫자가 남아 있다. 다시 받고도 같은 수가 남으면 더 기다리지 않는다.
    busy: pending > 0 && (settled?.pending !== pending || overview.isFetching),
    ran: started !== null,
    count: started?.count ?? pending,
    redo: started?.redo ?? redo,
    result: run.isSuccess && started?.redo === true ? run.data : null,
    error: run.isError ? run.error : null,
    settledAt: settled?.at ?? null,
  }
}

/** 나누는 동안의 한 줄 */
export function classifyingText(auto: AutoClassify): string {
  return auto.redo
    ? `나누는 방법이 바뀌어 자료 ${auto.count.toLocaleString('ko-KR')}개를 다시 나누고 있습니다. 직접 답했거나 옮긴 것은 그대로 둡니다.`
    : `새로 들어온 자료 ${auto.count.toLocaleString('ko-KR')}개를 나누는 중…`
}

/** 다시 나눈 뒤의 한 줄 */
export function reclassifiedText(result: ClassifyChange): string {
  return `다시 나눴습니다 — 자리 잡음 ${result.placed.toLocaleString('ko-KR')} · 아직 자리 없음 ${result.unplaced.toLocaleString('ko-KR')} · 물어볼 것 ${result.asked.toLocaleString('ko-KR')}. 직접 답했거나 옮긴 것은 그대로입니다.`
}
