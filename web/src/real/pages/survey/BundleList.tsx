import { useEffect, useRef, useState } from 'react'
import { formatCount } from '@/lib/format'
import {
  handedOf,
  isSelectable,
  type BundleKey,
  type BundleLine,
  type SelectionBody,
  type SurveyResult,
} from '../../api/survey'
import { sizeText } from '../../lib/text'
import { Note } from '../../parts'
import { BundleEntries } from './BundleEntries'
import { remainingOf, sumOf } from './text'

/** 일부만 고른 상태(—)를 보일 수 있는 체크 칸 */
function Check({
  checked,
  partial,
  disabled,
  label,
  onChange,
  testId,
}: {
  checked: boolean
  partial: boolean
  disabled: boolean
  label: string
  onChange: (next: boolean) => void
  testId: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = partial
  }, [partial])
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      data-testid={testId}
      data-partial={partial ? 'true' : undefined}
    />
  )
}

/**
 * 무더기 한 장 — '받을 만한 것'과 '두는 것' 두 묶음. 파일이 아니라 무더기로 고르고, 더 보고 싶을 때만 펼친다.
 * leftOnly 면 아직 받기로 넘기지 않은 것만 센다(둔 것 보기).
 */
export function BundleList({
  surveyId,
  result,
  leftOnly,
  busy,
  onSelect,
}: {
  surveyId: string
  result: SurveyResult
  leftOnly: boolean
  busy: boolean
  onSelect: (body: SelectionBody) => void
}) {
  const [open, setOpen] = useState<ReadonlySet<BundleKey>>(new Set())
  const shown = result.bundles.filter((bundle) => (leftOnly ? remainingOf(bundle) > 0 : bundle.count > 0))
  const sum = sumOf(result)

  const toggle = (key: BundleKey) =>
    setOpen((before) => {
      const next = new Set(before)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const group = (side: 'receive' | 'leave', title: string, hint: string) => {
    const lines = shown.filter((bundle) => bundle.side === side)
    if (lines.length === 0) return null
    const pickable = lines.filter((bundle) => isSelectable(bundle) && remainingOf(bundle) > 0)
    const allPicked = pickable.length > 0 && pickable.every((bundle) => bundle.picked)
    const somePicked = pickable.some((bundle) => bundle.picked || bundle.pickedCount > 0)
    const count = lines.reduce((total, bundle) => total + (leftOnly ? remainingOf(bundle) : bundle.count), 0)
    return (
      <section
        className={side === 'leave' ? 'rounded-xl border bg-muted/40 p-4' : 'rounded-xl border bg-card p-4'}
        data-testid={`bundle-group-${side}`}
      >
        <div className="flex items-center justify-between gap-3 pb-1">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <Check
              checked={allPicked}
              partial={!allPicked && somePicked}
              disabled={busy || pickable.length === 0}
              label={`${title} 모두 받기`}
              onChange={(next) =>
                onSelect({ bundles: Object.fromEntries(pickable.map((bundle) => [bundle.key, next])) })
              }
              testId="bundle-group-check"
            />
            {title}
            <span className="text-xs font-normal text-muted-foreground">{hint}</span>
          </label>
          <span className="text-base font-semibold" data-value={count}>
            {formatCount(count)}
          </span>
        </div>
        <ul className="divide-y">
          {lines.map((bundle) => (
            <BundleRow
              key={bundle.key}
              surveyId={surveyId}
              bundle={bundle}
              leftOnly={leftOnly}
              busy={busy}
              open={open.has(bundle.key)}
              onToggle={() => toggle(bundle.key)}
              onSelect={onSelect}
            />
          ))}
        </ul>
      </section>
    )
  }

  return (
    <div className="space-y-4" data-testid="survey-bundles">
      {shown.length === 0 && <Note>{leftOnly ? '둔 것이 없습니다.' : '이 폴더에는 살펴볼 것이 없습니다.'}</Note>}
      {group('receive', '받을 만한 것', '')}
      {group('leave', '두는 것', '— 사라지지 않고 둔 것 목록에 남습니다')}
      <p className="text-xs text-muted-foreground">
        받음 + 둠 = 전체:{' '}
        <span
          className="font-medium text-foreground"
          data-testid="survey-sum"
          data-value={sum.total}
          data-receive={sum.receive}
          data-leave={sum.leave}
          data-handed={sum.handed}
        >
          {formatCount(sum.receive)} + {formatCount(sum.leave)} = {formatCount(sum.total)}
        </span>
        {sum.handed > 0 && ` · 받음에는 이미 받기로 넘긴 ${formatCount(sum.handed)}개가 들어 있습니다`}
        {' · '}무더기에 정한 것은 다음에 이 폴더를 살펴볼 때의 기본값이 됩니다. 원본은 옮기거나 지우지 않습니다.
      </p>
    </div>
  )
}

function BundleRow({
  surveyId,
  bundle,
  leftOnly,
  busy,
  open,
  onToggle,
  onSelect,
}: {
  surveyId: string
  bundle: BundleLine
  leftOnly: boolean
  busy: boolean
  open: boolean
  onToggle: () => void
  onSelect: (body: SelectionBody) => void
}) {
  const selectable = isSelectable(bundle)
  const remaining = remainingOf(bundle)
  const handed = handedOf(bundle)
  const count = leftOnly ? remaining : bundle.count
  // 낱개로 따로 고른 것이 있어 무더기의 체크와 줄 수가 어긋나는가
  const partial = selectable && bundle.pickedCount !== (bundle.picked ? remaining : 0)

  return (
    <li className="py-2" data-testid="bundle-row" data-bundle={bundle.key} data-side={bundle.side}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex w-4 justify-center">
          {selectable ? (
            <Check
              checked={bundle.picked}
              partial={partial}
              disabled={busy || remaining === 0}
              label={`${bundle.label} 받기`}
              onChange={(next) => onSelect({ bundles: { [bundle.key]: next } })}
              testId="bundle-check"
            />
          ) : (
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <span className="font-medium">{bundle.label}</span>
            {bundle.nameOnly === true && (
              <span
                className="ml-2 rounded-full border border-amber-500/60 bg-amber-500/10 px-2 py-0.5 text-[0.7rem] whitespace-nowrap"
                data-testid="bundle-name-only"
              >
                이름만 보고 판단
              </span>
            )}
            {!selectable && (
              <span className="ml-2 rounded border px-1 text-[0.7rem] text-muted-foreground">고를 수 없음</span>
            )}
            <span className="ml-2 text-xs text-muted-foreground">{bundle.note}</span>
          </p>
          {bundle.examples.length > 0 && (
            <p className="text-xs break-all text-muted-foreground">예: {bundle.examples.join(' · ')}</p>
          )}
          {partial && (
            <p className="text-xs text-muted-foreground">
              이 가운데 {formatCount(bundle.pickedCount)}개를 받으려고 합니다(낱개로 따로 고름)
            </p>
          )}
          {!leftOnly && handed > 0 && (
            <p className="text-xs text-muted-foreground">이미 받기로 넘긴 것 {formatCount(handed)}개</p>
          )}
        </div>
        <span className="w-20 text-right text-xs text-muted-foreground" data-testid="bundle-bytes" data-value={bundle.bytes ?? undefined}>
          {bundle.bytes === null ? '' : sizeText(bundle.bytes)}
        </span>
        <span className="w-14 text-right text-sm font-semibold" data-testid="bundle-count" data-value={count}>
          {formatCount(count)}
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="w-16 text-right text-sm font-medium text-link underline underline-offset-3 hover:decoration-2"
          data-testid="bundle-expand"
        >
          {open ? '접기 ▾' : '펼치기 ▸'}
        </button>
      </div>
      {open && <BundleEntries surveyId={surveyId} bundle={bundle} leftOnly={leftOnly} busy={busy} onSelect={onSelect} />}
    </li>
  )
}
