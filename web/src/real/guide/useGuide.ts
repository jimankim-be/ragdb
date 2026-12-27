import { useEffect, useMemo, useRef, useState } from 'react'
import { placeStates, useGuideFacts } from './checks'
import { markGuide, readGuide, setGuideView, syncGuide, trustedGuide, useGuideMemory } from './memory'

/** 길 지도가 읽는 홈의 값(GET /api/home) */
export interface GuideHome {
  raw: { total: number; sources: ReadonlyArray<{ sourceId: string }> }
}

/**
 * 홈의 길 지도가 어떤 모습이어야 하는지 정한다.
 * - open: 다섯 칸을 펼친 모습 · line: 한 줄 · hidden: 그리지 않음(치웠거나 다 지남)
 * - 서버 값(④ · ⑤)은 길 지도를 그릴 때에만 묻는다.
 */
export function useGuide(home: GuideHome) {
  const stored = useGuideMemory()
  const rawTotal = home.raw.total
  const idsKey = home.raw.sources.map((source) => source.sourceId).join('\n')
  const sourceIds = useMemo(() => (idsKey === '' ? [] : idsKey.split('\n')), [idsKey])
  // 지난 표시를 그대로 믿지 않는다: 받은 자료가 0건이거나, 표시를 적을 때의 수집 경로가 지금 홈에 없으면 끈다.
  // 그리는 값부터 걸러서(한 번도 거짓 체크가 그려지지 않게) 그다음에 이 브라우저에도 그렇게 적는다.
  const memory = useMemo(() => trustedGuide(stored, rawTotal, sourceIds), [stored, rawTotal, sourceIds])
  useEffect(() => {
    syncGuide(rawTotal, sourceIds)
  }, [rawTotal, sourceIds])
  // 이 화면을 열 때 이미 '다 지남'이었는가. 아니었는데 지금은 그렇다면 이번에 처음 본 것이다.
  const [completedAtOpen] = useState(() => trustedGuide(readGuide(), rawTotal, sourceIds).completed)
  const [said, setSaid] = useState<'dismissed' | 'allDone' | null>(null)
  /**
   * 길 지도의 단추를 누른 뒤 글쇠 초점을 둘 곳. 누른 단추는 화면에서 사라지므로(구역이 바뀌거나 없어진다)
   * 다음에 그릴 때 길 지도 구역이나 그 자리의 알림 한 줄로 초점을 옮긴다. 'scroll'은 거기까지 화면도 올린다(다시 보기).
   */
  const focusNextRef = useRef<'scroll' | 'focus' | null>(null)

  const wanted = memory.view !== 'off' && !(memory.completed && memory.view !== 'open')
  const facts = useGuideFacts(wanted && rawTotal >= 1)
  const states = placeStates({ rawTotal, memory, datasets: facts.datasets, egress: facts.egress })
  const allDone = wanted && !facts.loading && states.doneCount === states.places.length
  useEffect(() => {
    if (allDone) markGuide('completed')
  }, [allDone])

  const mode: 'open' | 'line' | 'hidden' =
    memory.view === 'off'
      ? 'hidden'
      : memory.view === 'open'
        ? 'open'
        : memory.completed || allDone
          ? 'hidden'
          : memory.view === 'line' || rawTotal >= 1
            ? 'line'
            : 'open'
  const firstSeenDone = memory.view !== 'off' && (allDone || (memory.completed && !completedAtOpen))

  return {
    mode,
    /** 길 지도 자리에 이번 화면 동안만 보이는 한 줄(치웠을 때 · 다 지났을 때) */
    notice: mode !== 'hidden' ? null : (said ?? (firstSeenDone ? ('allDone' as const) : null)),
    states,
    loading: facts.loading,
    rawTotal,
    focusNextRef,
    /** 치우기 · 길잡이 없이 쓰기 — 같은 일이고 되묻지 않는다 */
    dismiss: () => {
      focusNextRef.current = 'focus'
      setGuideView('off')
      setSaid('dismissed')
    },
    open: () => {
      focusNextRef.current = 'focus'
      setGuideView('open')
      setSaid(null)
    },
    fold: () => {
      focusNextRef.current = 'focus'
      setGuideView('line')
      setSaid(memory.completed || allDone ? 'allDone' : null)
    },
    bringBack: () => {
      focusNextRef.current = 'scroll'
      setGuideView('open')
      setSaid(null)
    },
  }
}

export type Guide = ReturnType<typeof useGuide>
