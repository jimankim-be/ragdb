import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { ErrorNote } from '../../parts'
import { FRAME } from '../../starter/frame-text'
import { runUndo, type BindRow } from '../../starter/bind'
import { STARTER } from '../../starter/text'

type Phase = 'closed' | 'asking' | 'running' | 'failed'

/**
 * 되돌리기 — 이 틀이 이은 자료를 그 프로젝트에서 뺀다. 프로젝트는 남는다(빈 프로젝트 지우기는 「프로젝트」 화면에서 따로 한다).
 * 실행 표시(run)가 있으면 그 실행이 이은 것만, 없으면(옛 끝낸 줄) 고른 저장소 · 폴더의 자료를 통째로 뺀다.
 * 누르면 먼저 무엇이 빠지고 무엇이 남는지 적어 보이고, 「빼기」를 눌러야 요청이 나간다.
 */
export function UndoBox({
  projectId,
  name,
  run: runId,
  rows,
  openLabel,
  taken = 0,
  onDone,
  onPartial,
}: {
  projectId: string
  name: string
  /** 틀의 실행 표시. 없으면 null */
  run: string | null
  rows: ReadonlyArray<Pick<BindRow, 'kind' | 'id'>>
  openLabel: string
  /** 이번에 받기를 시작한 저장소 수. 있으면 받은 자료는 지우지 않는다고 적는다 */
  taken?: number
  onDone: (unlinked: number) => void
  /** 끝까지 빼지 못했지만 빠진 것이 있을 때(실패했거나 화면을 떠나 멈췄을 때). 기억의 '이은 줄'을 맞추는 데 쓴다 */
  onPartial?: (unlinked: number) => void
}) {
  const client = useQueryClient()
  const [phase, setPhase] = useState<Phase>('closed')
  const [count, setCount] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const lock = useRef(false)
  const left = useRef(false)
  // 누른 단추가 사라질 때 초점을 다음 것으로 옮긴다. 화면을 처음 그릴 때는 옮기지 않는다.
  const touched = useRef(false)
  const focusIt = useCallback((element: HTMLElement | null) => {
    if (element !== null && touched.current) element.focus()
  }, [])
  useEffect(() => {
    left.current = false
    return () => {
      // 화면을 떠나면 지금 요청이 끝난 뒤 멈춘다.
      left.current = true
    }
  }, [])

  const repos = rows.filter((row) => row.kind === 'repo').length
  const sources = rows.length - repos

  const run = async () => {
    if (lock.current) return
    lock.current = true
    setPhase('running')
    setError(null)
    const result = await runUndo({ projectId, run: runId, rows }, setCount, () => left.current)
    lock.current = false
    // 뺀 것이 있으면 모든 화면의 수가 달라진다.
    void client.invalidateQueries()
    if (result.ok) {
      setPhase('closed')
      onDone(result.unlinked)
      return
    }
    if (result.unlinked > 0) onPartial?.(result.unlinked)
    setCount(result.unlinked)
    setError(result.error)
    setPhase('failed')
  }

  if (phase === 'closed') {
    return (
      <Button
        ref={focusIt}
        type="button"
        variant="outline"
        onClick={() => {
          touched.current = true
          setPhase('asking')
        }}
        data-testid="starter-undo-open"
      >
        {openLabel}
      </Button>
    )
  }
  if (phase === 'running') {
    return (
      <p ref={focusIt} tabIndex={-1} role="status" className="text-sm outline-none" data-testid="starter-undo-running">
        {STARTER.undo.running(formatCount(count))}
      </p>
    )
  }
  return (
    <div
      ref={focusIt}
      tabIndex={-1}
      role="group"
      aria-label={STARTER.undo.title}
      className="w-full space-y-3 rounded-lg border bg-card p-3 text-sm outline-none"
      data-testid="starter-undo-ask"
    >
      {phase === 'failed' && (
        <>
          <p role="status">{STARTER.undo.failed}</p>
          {error !== null && <ErrorNote error={error} />}
        </>
      )}
      <ul className="list-disc space-y-1 pl-5">
        {(runId !== null ? STARTER.undo.askRun(name) : STARTER.undo.ask(name, formatCount(repos), formatCount(sources))).map((line) => (
          <li key={line}>{line}</li>
        ))}
        {taken > 0 && <li>{FRAME.undoTaken(formatCount(taken))}</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        {/* 주된 단추로 그리지 않는다 — 곁에 「이어서 묶기」나 「찾아보기」가 주된 단추로 있다. */}
        <Button type="button" variant="outline" onClick={() => void run()}>
          {phase === 'failed' ? STARTER.undo.again : STARTER.undo.yes}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setPhase('closed')}>
          {STARTER.undo.no}
        </Button>
      </div>
    </div>
  )
}
