import { useCallback, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatCount } from '@/lib/format'
import { ErrorNote } from '../../parts'
import { PROJECTS } from '../../project/text'
import { forgetLinkedInDraft } from '../../starter/memory'
import { SoftButton } from './SoftButton'

const T = PROJECTS.undo

/** 방금 한 일 하나와 그것을 되돌리는 요청. undo 는 바뀐 수를 돌려준다. 바뀐 것이 없으면 undo 가 null 이다 */
export interface Did {
  key: string
  text: string
  undo: { send: () => Promise<number>; done: (n: string) => string } | null
}

/** 결과 한 줄과 [되돌리기]. 새 결과마다 key 를 달리 주어 새로 그린다 */
export function DidLine({ projectId, did, focusIt, testId }: { projectId: string; did: Did; focusIt: (element: HTMLElement | null) => void; testId: string }) {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [undone, setUndone] = useState<number | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { undo } = did
  const line = useRef<HTMLParagraphElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const attach = useCallback(
    (element: HTMLParagraphElement | null) => {
      line.current = element
      focusIt(element)
    },
    [focusIt],
  )

  const back = async () => {
    if (undo === null || busy) return
    setBusy(true)
    setError(null)
    try {
      setUndone(await undo.send())
      forgetLinkedInDraft(projectId)
      // 누른 단추가 사라지므로 결과 글로 초점을 옮긴다. 그 사이 다른 데로 갔으면 두고 온다.
      if (document.activeElement === button.current) line.current?.focus()
    } catch (failed) {
      setError(failed)
    }
    setBusy(false)
    void client.invalidateQueries()
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <p ref={attach} tabIndex={-1} role="status" className="outline-none" data-testid={testId}>
          {undone === null || undo === null ? did.text : undo.done(formatCount(undone))}
        </p>
        {undo !== null && undone === null && (
          <SoftButton ref={button} type="button" variant="outline" size="sm" blocked={busy} onClick={() => void back()}>
            {T.go}
          </SoftButton>
        )}
      </div>
      {error !== null && <ErrorNote error={error} />}
    </div>
  )
}
