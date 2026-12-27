import { formatCount } from '@/lib/format'
import type { StatusBatch, StepCount } from '../api/v1'
import { BAND } from '../guide/text'

/** 걸음 하나의 막대. 전체가 0 이면 막대 없이 '아직 없음'으로 적는다(퍼센트를 지어내지 않는다) */
function StepRow({ label, step, testId, waiting }: { label: string; step: StepCount; testId: string; waiting: string }) {
  const done = Math.min(step.done, step.total)
  const percent = step.total <= 0 ? 0 : Math.round((done / step.total) * 100)
  const finished = step.total > 0 && done >= step.total
  return (
    <li className="grid grid-cols-[9rem_1fr_7rem] items-center gap-3" data-testid={testId}>
      <span className={finished ? 'text-muted-foreground' : 'font-medium'}>{label}</span>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={step.total}
        aria-valuenow={done}
      >
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <span className="text-right text-xs text-muted-foreground">
        {step.total <= 0 ? waiting : `${formatCount(done)} / ${formatCount(step.total)}`}
      </span>
    </li>
  )
}

/**
 * 묶음의 남은 일: 받기 → 읽기 → 낱말 색인. 넣기의 네 걸음 가운데 '받기' 안에서 벌어지는 일이라 번호를 붙이지 않는다.
 * 읽기가 끝나도 색인이 남았으면 전체가 다 차지 않는다.
 * 뒤 걸음의 전체 수는 앞 걸음이 나아가면서 정해지므로 도중에 늘거나 줄 수 있다.
 */
export function BatchSteps({ line }: { line: StatusBatch }) {
  const steps = line.steps
  if (steps === undefined) return null
  const left =
    Math.max(0, steps.receive.total - steps.receive.done) +
    Math.max(0, steps.read.total - steps.read.done) +
    Math.max(0, steps.index.total - steps.index.done)
  return (
    <div className="space-y-3 text-sm" data-testid="batch-step-bars">
      <p data-testid="batch-percent">
        전체 <strong>{line.percent ?? 0}%</strong> · 남은 일 {formatCount(left)}
      </p>
      <ol className="space-y-2">
        <StepRow label={BAND.bars.receive} step={steps.receive} testId="step-receive" waiting="훑는 중" />
        <StepRow label={BAND.bars.read} step={steps.read} testId="step-read" waiting="받은 뒤에 시작" />
        <StepRow label={BAND.bars.index} step={steps.index} testId="step-index" waiting="읽은 뒤에 시작" />
      </ol>
    </div>
  )
}
