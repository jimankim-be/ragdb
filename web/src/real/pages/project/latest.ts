import { createContext, useContext, useId, useState } from 'react'

interface Latest {
  id: string | null
  claim: (id: string) => void
}

/**
 * 한 탭의 결과 줄 가운데 마지막 일의 것만 보이게 한다 — 새 일을 시작한 자리(claim)가 아니면 앞의 결과 줄을 그리지 않는다.
 * 앞의 [되돌리기]가 남으면, 그 뒤에 한 일과 섞여 무엇이 되돌려지는지 알 수 없다.
 */
export const LatestContext = createContext<Latest | null>(null)

/** 탭이 한 번 부른다 */
export function useLatestValue(): Latest {
  const [id, claim] = useState<string | null>(null)
  return { id, claim }
}

/** 결과 줄을 그리는 자리마다 부른다. LatestContext 밖에서는 늘 제 것을 보인다 */
export function useLatest(): { mine: boolean; claim: () => void } {
  const own = useId()
  const latest = useContext(LatestContext)
  return { mine: latest === null || latest.id === own, claim: () => latest?.claim(own) }
}
