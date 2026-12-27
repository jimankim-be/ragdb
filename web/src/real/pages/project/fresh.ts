import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ProjectItemsResponse } from '../../api/projects'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import type { Did } from './DidLine'
import { didLink } from './did'
import { useLatest } from './latest'

/** 새 파일을 마저 잇는 일 하나 — 누르기, 결과(되돌리기), 실패. 단추와 결과 줄을 어디에 그릴지는 부르는 쪽이 정한다 */
export function useFreshLink(projectId: string, send: (runId: string) => Promise<ProjectItemsResponse>) {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [last, setDid] = useState<Did | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { touch, focusIt } = useTouchedFocus()
  const latest = useLatest()
  const did = latest.mine ? last : null

  const go = async () => {
    if (busy) return
    touch()
    latest.claim()
    setBusy(true)
    setError(null)
    setDid(null)
    const runId = newRunId()
    try {
      setDid(didLink(projectId, runId, (await send(runId)).changed))
    } catch (failed) {
      setError(failed)
    }
    setBusy(false)
    void client.invalidateQueries()
  }

  return { busy, did, error, focusIt, go }
}
