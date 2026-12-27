import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatCount } from '@/lib/format'
import { diskKeys, isCleaning, postCleanupPlan, useCleanupSetting, useCleanupStart, type DiskCleanupPlan, type DiskOverview, type DiskRuleLine } from '../../api/disk'
import { isServerDown, realErrorText, statusOf } from '../../api/errors'
import { collectSeqs, planSums, runBody } from '../../disk/cleanup'
import { sayDisk, ScanChangedError } from '../../disk/export'
import type { PickState } from '../../disk/selection'
import { DISK, agoText } from '../../disk/text'
import { limitsOf, oldResultDays } from './helpers'

/**
 * [N개 비우기]의 차례(처음 켜기 묻기 → 줄 번호 모으기 → 계획 받기 → 확인 한 장 → 실행 요청)의 상태.
 * 그리는 것은 DiskClean.tsx 가 한다.
 * - 단추는 숨기지 않는다. 눌리지 않을 때는 글을 그대로 두고 까닭을 곁에 적는다.
 * - 지우기가 꺼져 있으면 처음 한 번 묻고, 켠 뒤 곧바로 확인으로 잇는다.
 * - 줄 번호 모으기 · 계획 요청이 실패하면 대화 상자를 열지 않고 판 안에 까닭을 그린다.
 * - 보내는 것은 찾기 번호와 줄 번호(계획), 계획 번호와 확인한 숫자(실행)뿐이다. 경로는 보내지 않는다.
 */

const T = DISK.cleanup

export type CleanPhase = 'idle' | 'ask-enable' | 'collecting' | 'planning' | 'confirm'

export interface Planned {
  plan: DiskCleanupPlan
  /** 줄 수 윗선에 밀려 담지 못한 줄 */
  over: number
  keptGroups: number
  /** 계획을 받은 때 찾기가 끝난 지 얼마나 됐는지(「3시간 전」) */
  ago: string
}

export type CleanFlow = ReturnType<typeof useCleanFlow>

function planned(plan: DiskCleanupPlan, over: number, keptGroups: number): Planned {
  return { plan, over, keptGroups, ago: agoText(Date.now() - new Date(plan.scannedAt).getTime()) }
}

export function useCleanFlow({
  overview,
  pick,
  lines,
  ruleCount,
  entryCount,
}: {
  overview: DiskOverview | undefined
  pick: PickState
  lines: readonly DiskRuleLine[]
  /** 고른 것 가운데 찾은 줄(규칙의 줄)의 수 — 단추의 숫자 */
  ruleCount: number
  /** 「크기와 나이로 보기」에서 낱개로 고른, 찾은 줄이 아닌 파일의 수 */
  entryCount: number
}) {
  const client = useQueryClient()
  const setting = useCleanupSetting()
  const start = useCleanupStart()
  const [phase, setPhase] = useState<CleanPhase>('idle')
  const [progress, setProgress] = useState(0)
  const [plan, setPlan] = useState<Planned | null>(null)
  const [includeAsk, setIncludeAsk] = useState(false)
  /** 체크를 바꾼 적이 있는가 — 바꾼 뒤에만 「이제 N개를 비웁니다」를 알린다 */
  const [touched, setTouched] = useState(false)
  /** 확인 장 안의 알림(계획이 바뀜 · 오래됨 · 실행 요청 실패) */
  const [notice, setNotice] = useState<string | null>(null)
  /** 판 안에 그리는 실패 — 글이면 그 글, 아니면 서버의 오류 */
  const [error, setError] = useState<unknown>(null)
  /** 판의 [비우기] 단추 — 두 대화 상자가 닫히면 초점이 여기로 돌아온다 */
  const buttonRef = useRef<HTMLButtonElement>(null)

  const result = overview?.result ?? null
  const limits = limitsOf(overview)
  const scanning = overview?.scan?.status === 'running'
  const cleaning = isCleaning(overview)
  const stale = oldResultDays(overview)
  const none = ruleCount === 0
  const off = scanning ? T.offScanning : cleaning ? T.offCleaning : stale !== null ? T.offStale(formatCount(stale)) : null
  const busy = phase === 'collecting' || phase === 'planning'
  const disabled = none || off !== null || busy

  const show = (next: Planned) => {
    setPlan(next)
    setIncludeAsk(false)
    setTouched(false)
  }

  const gather = async () => {
    if (result === null) return
    setPhase('collecting')
    setProgress(0)
    setError(null)
    sayDisk('')
    try {
      const collected = await collectSeqs(pick, lines, { max: limits.cleanupMaxLines, onProgress: setProgress })
      if (collected.seqs.length === 0) {
        setPhase('idle')
        setError(T.nothing)
        return
      }
      setPhase('planning')
      const answer = await postCleanupPlan({ scanId: result.scanId, seqs: collected.seqs })
      show(planned(answer, collected.over, collected.keptGroups))
      setNotice(null)
      setPhase('confirm')
    } catch (caught) {
      setPhase('idle')
      if (caught instanceof ScanChangedError) {
        // 모으는 사이 새로 찾았다 — 첫 화면의 값과 줄 목록을 다시 받는다.
        sayDisk(DISK.tray.scanChanged)
        void client.invalidateQueries({ queryKey: diskKeys.overview })
        void client.invalidateQueries({ queryKey: diskKeys.lists })
        return
      }
      setError(caught)
      // 그 사이 결과 · 찾기 · 비우기의 상태가 바뀌었을 수 있다 — 첫 화면의 값을 다시 받는다.
      if (statusOf(caught) === 409) void client.invalidateQueries({ queryKey: diskKeys.overview })
    }
  }

  const press = () => {
    if (disabled || overview === undefined) return
    setError(null)
    if (!overview.cleanup.enabled) {
      setPhase('ask-enable')
      return
    }
    void gather()
  }

  const enable = () => {
    if (setting.isPending) return
    setting.mutate(true, {
      // 켠 뒤 다시 누르게 하지 않는다 — 곧바로 확인으로 잇는다.
      onSuccess: () => void gather(),
      onError: (caught) => {
        setPhase('idle')
        setError(caught)
      },
    })
  }

  const go = () => {
    if (plan === null || start.isPending || planSums(plan.plan, includeAsk).all.count === 0) return
    setNotice(null)
    start.mutate(runBody(plan.plan, includeAsk), {
      onSuccess: (answer) => {
        if (answer.started) {
          setPhase('idle')
          setPlan(null)
          return
        }
        const text = answer.why === 'plan-changed' ? T.planChanged : T.planExpired
        if (answer.plan === null) {
          // 새 계획을 만들 수 없다 — 대화 상자를 닫고 판에 알린다.
          setPhase('idle')
          setPlan(null)
          setError(text)
          void client.invalidateQueries({ queryKey: diskKeys.overview })
          return
        }
        // 새 계획으로 다시 그린다 — 체크는 꺼진 처음 값으로 돌아간다.
        show(planned(answer.plan, plan.over, plan.keptGroups))
        setNotice(text)
      },
      onError: (caught) => setNotice(isServerDown(caught) ? T.unreachable : realErrorText(caught)),
    })
  }

  return {
    phase,
    progress,
    plan,
    includeAsk,
    touched,
    notice,
    error,
    ruleCount,
    entryCount,
    none,
    off,
    disabled,
    limits,
    enabling: setting.isPending,
    starting: start.isPending,
    buttonRef,
    press,
    enable,
    go,
    checkAsk: (on: boolean) => {
      setTouched(true)
      setIncludeAsk(on)
    },
    closeEnable: () => {
      if (!setting.isPending) setPhase('idle')
    },
    closeConfirm: () => {
      if (start.isPending) return
      setPhase('idle')
      setPlan(null)
    },
  }
}
