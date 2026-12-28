import { cn } from 'cn'
import { PILL, PILL_NOW } from '../lib/tone'
import { BAND, DONE_MARK, NUMBER_MARKS, STEPS, effectLine, type StepNumber } from './text'

/**
 * 넣기의 네 걸음 띠와 '이걸 하면' 한 줄. 넣기 · 살펴보기 · 묶음 화면이 같은 것을 쓴다.
 * 늘 네 칸이다. 칸은 링크도 단추도 아니고, 숫자나 퍼센트를 적지 않는다.
 * - done: 한 걸음(✓) · now: 지금 걸음(한 화면에 하나) · plain: 아직 안 왔거나, 했는지 모르는 걸음
 */
export function StepBand({
  now,
  done = [],
  effect = null,
  note,
}: {
  now: StepNumber | null
  done?: readonly StepNumber[]
  /** '이걸 하면' 줄에 적을 걸음. null 이면 줄을 그리지 않는다 */
  effect?: StepNumber | null
  /** 있으면 '이걸 하면' 줄 대신 이 문장을 그린다 */
  note?: string
}) {
  const line = note ?? (effect === null ? null : effectLine(effect))
  return (
    <div className="space-y-1">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="ingest-steps" aria-label={BAND.label}>
        {STEPS.map((step, index) => {
          const number = (index + 1) as StepNumber
          const state = number === now ? 'now' : done.includes(number) ? 'done' : 'plain'
          return (
            <li
              key={step.name}
              data-state={state}
              aria-current={state === 'now' ? 'step' : undefined}
              className="flex items-center gap-1.5"
            >
              {index > 0 && (
                <span aria-hidden="true" className="text-muted-foreground">
                  →
                </span>
              )}
              <span className={cn(PILL, state === 'now' && PILL_NOW)}>
                <span>
                  {NUMBER_MARKS[index]} {step.name}
                </span>
                {state === 'done' && (
                  <>
                    <span aria-hidden="true" className="text-ok">{DONE_MARK}</span>
                    <span className="sr-only">{BAND.doneSpoken}</span>
                  </>
                )}
              </span>
            </li>
          )
        })}
      </ol>
      {line !== null && (
        <p className="text-xs text-muted-foreground" data-testid="ingest-effect">
          {line}
        </p>
      )}
    </div>
  )
}
