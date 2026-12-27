import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useLlmPlan, useLlmRun, type LlmPlan, type LlmStatus } from '../../api/llm'
import { projectDocsKeys, type DocsResponse } from '../../api/project-docs'
import { ErrorNote, Note } from '../../parts'
import { DOCS } from '../../project/docs-text'
import { useTouchedFocus } from '../../starter/focus'
import { LlmApproval } from '../LlmAssist'
import { SoftButton } from './SoftButton'

const T = DOCS.rest

interface Outcome {
  asked: number
  got: number
  problem: string | null
}

/**
 * 단서가 없는 문서를 연결된 LLM 에 묻기. 누르면 먼저 승인 상자가 뜨고, 승인해야 보낸다('다시 묻지 않기'를 켜 두었으면 바로).
 * 대상은 서버가 지은 것(rest.subjects)을 하나씩 차례로 보낸다. 답은 위의 묶음 표에 제안으로 올라올 뿐이고, [맞음]을 눌러야 갈래가 된다.
 */
export function DocsAsk({
  projectId,
  rest,
  offer,
  status,
  who,
  onGot,
}: {
  projectId: string
  rest: DocsResponse['rest']
  /** 단추를 보일 자리인가. 묻는 중의 줄과 결과는 이것과 상관없이 보인다 */
  offer: boolean
  status: LlmStatus | undefined
  who: string
  /** 제안이 하나라도 왔음. 제안 묶음은 표의 뒤쪽에 오므로 접힌 묶음을 펼치게 한다 */
  onGot: () => void
}) {
  const client = useQueryClient()
  const plan = useLlmPlan()
  const run = useLlmRun()
  const [pending, setPending] = useState<LlmPlan | null>(null)
  const [remember, setRemember] = useState(false)
  const [progress, setProgress] = useState<{ all: number; done: number; stopping: boolean } | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const { touch, focusIt } = useTouchedFocus()
  const line = useRef<HTMLDivElement>(null)
  // [그만]을 눌렀거나 이 화면을 떠났으면 다음 것을 보내지 않는다.
  const stop = useRef(false)
  useEffect(() => {
    stop.current = false
    return () => {
      stop.current = true
    }
  }, [])

  const send = async (made: LlmPlan, approved: boolean) => {
    if (progress !== null) return
    const all = made.lines.reduce((sum, line) => sum + line.items, 0)
    touch()
    stop.current = false
    setPending(null)
    setOutcome(null)
    let asked = 0
    let got = 0
    let problem: string | null = made.skipped[0]?.reason ?? null
    setProgress({ all, done: 0, stopping: false })
    for (const line of made.lines) {
      if (stop.current) break
      try {
        const answer = await run.mutateAsync({ kind: 'doc-kind', subjects: [line.subject], approved, remember: approved && remember })
        const kinds = answer.results.flatMap((result) => result.suggestion.docKinds ?? [])
        got += kinds.filter((one) => one.kind !== null).length
        if (answer.results.length > 0) asked += line.items
        problem = answer.skipped[0]?.reason ?? problem
        if (answer.failed[0] !== undefined) {
          // 하나가 안 되면(요금 · 열쇠 · 붐빔) 뒤의 것도 안 되기 쉽다. 거듭 보내지 않는다.
          problem = answer.failed[0].reason
          break
        }
      } catch {
        // 까닭은 run.error 로 그린다.
        break
      }
      setProgress((now) => (now === null ? null : { ...now, done: now.done + line.items }))
    }
    // 답이 온 문서를 묶음 표에 올린다.
    await client.invalidateQueries({ queryKey: projectDocsKeys.all(projectId) })
    if (got > 0) onGot()
    setProgress(null)
    setOutcome({ asked, got, problem })
  }

  const start = () => {
    setOutcome(null)
    run.reset()
    touch()
    plan.mutate(
      { kind: 'doc-kind', subjects: rest.subjects.map((one) => one.subject) },
      {
        onSuccess: (made) => {
          if (made.standing && made.count > 0) void send(made, false)
          else if (made.count === 0) setOutcome({ asked: 0, got: 0, problem: made.skipped[0]?.reason ?? null })
          else setPending(made)
        },
      },
    )
  }

  if (status?.connected !== true) return null
  const items = rest.subjects.reduce((sum, one) => sum + one.items, 0)
  const inPlan = pending?.lines.reduce((sum, line) => sum + line.items, 0) ?? 0

  const going = pending !== null || progress !== null
  if (!going && outcome === null && !plan.isError && !run.isError && (!offer || items === 0)) return null

  return (
    <div className="space-y-2 text-sm" data-testid="docs-ask">
      {pending !== null ? (
        <LlmApproval
          plan={pending}
          amount={pending.lines.length === 1 ? T.amountOne(formatCount(inPlan)) : T.amount(formatCount(inPlan), formatCount(pending.lines.length))}
          remember={remember}
          onRemember={setRemember}
          busy={false}
          focusIt={focusIt}
          onSend={() => void send(pending, true)}
          onCancel={() => setPending(null)}
        />
      ) : progress !== null ? (
        <div ref={line} className="flex flex-wrap items-center gap-3">
          <p ref={focusIt} tabIndex={-1} role="status" className="outline-none" data-testid="docs-ask-progress">
            {T.progress(formatCount(progress.all), formatCount(progress.done))}
          </p>
          {progress.stopping ? (
            <Note>{T.stopping}</Note>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                stop.current = true
                line.current?.querySelector('p')?.focus()
                setProgress({ ...progress, stopping: true })
              }}
            >
              {T.stop}
            </Button>
          )}
        </div>
      ) : (
        offer && items > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <SoftButton ref={focusIt} type="button" variant="outline" size="sm" className="h-auto min-h-7 text-left whitespace-normal" blocked={plan.isPending} onClick={start} data-testid="docs-ask-go">
              {plan.isPending ? T.counting : T.ask(who, formatCount(items))}
            </SoftButton>
            {rest.askable > items && <Note>{T.cut(formatCount(items))}</Note>}
          </div>
        )
      )}
      {outcome !== null && (
        <p ref={focusIt} tabIndex={-1} role="status" className="outline-none" data-testid="docs-ask-done">
          {outcome.asked > 0 && (outcome.got === 0 ? T.gotNone(formatCount(outcome.asked)) : T.got(formatCount(outcome.got), outcome.asked > outcome.got ? formatCount(outcome.asked - outcome.got) : null))}
          {outcome.asked === 0 && !run.isError && T.nothing} {outcome.problem !== null && (outcome.asked === 0 ? outcome.problem : T.problem(outcome.problem))}
        </p>
      )}
      {plan.isError && <ErrorNote error={plan.error} />}
      {run.isError && <ErrorNote error={run.error} />}
    </div>
  )
}
