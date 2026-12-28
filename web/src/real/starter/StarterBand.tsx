import { cn } from 'cn'
import { PILL, PILL_NOW } from '../lib/tone'
import { DONE_MARK } from '../guide/text'
import { FRAME } from './frame-text'
import { STARTER } from './text'

/** 띠의 칸 번호 */
export type StarterStepNumber = 1 | 2 | 3 | 4

/**
 * 틀 '프로젝트 만들기'의 걸음 띠. 늘 네 칸이고 끝 숫자(4)는 바뀌지 않는다.
 * 넣기의 네 걸음 띠(guide/StepBand)와 달리 보통 숫자를 쓴다 — 동그라미 숫자는 메뉴와 길 지도만 쓴다.
 * 칸은 링크도 단추도 아니다.
 */
export function StarterBand({
  now,
  done = [],
  answers = {},
}: {
  now: StarterStepNumber | null
  done?: readonly StarterStepNumber[]
  /** 지난 걸음의 답(이름, 고른 것, 흩어진 데서 고른 것). 칸에 붙여 적는다 */
  answers?: { 1?: string; 2?: string; 3?: string }
}) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="starter-steps" aria-label={STARTER.frame.bandLabel}>
      {STARTER.frame.steps.map((name, index) => {
        const number = index + 1
        const state = number === now ? 'now' : done.includes(number as StarterStepNumber) ? 'done' : 'plain'
        const answer = number === 1 ? answers[1] : number === 2 ? answers[2] : number === 3 ? answers[3] : undefined
        return (
          <li
            key={name}
            data-state={state}
            aria-current={state === 'now' ? 'step' : undefined}
            className="flex max-w-full min-w-0 items-center gap-1.5"
          >
            {index > 0 && (
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
            )}
            <span className={cn(PILL, 'min-w-0', state === 'now' && PILL_NOW)}>
            <span className="max-w-72 truncate" title={state === 'done' ? answer : undefined}>
              {number} · {name}
              {state === 'now' && number === 2 && ` — ${FRAME.bandNow}`}
              {state === 'done' && answer !== undefined && ` — ${answer}`}
            </span>
            {state === 'done' && (
              <>
                <span aria-hidden="true" className="text-ok">{DONE_MARK}</span>
                <span className="sr-only">{STARTER.frame.doneSpoken}</span>
              </>
            )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
