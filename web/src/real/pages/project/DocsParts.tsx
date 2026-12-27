import { useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import type { DocKindValue, DocsSpace } from '../../api/project-docs'
import { ErrorNote } from '../../parts'
import { DOCS, kindName } from '../../project/docs-text'

/** 문서 탭이 함께 쓰는 작은 부품 */

export const SELECT = 'h-7 max-w-full rounded-md border bg-background px-1.5 text-sm'

/** 조회 실패와 [다시 시도]. 실패한 자리에는 수도 빈 목록도 보이지 않는다 */
export function DocsError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <ErrorNote error={error}>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {DOCS.retry}
      </Button>
    </ErrorNote>
  )
}

/** 고르기 상자의 값. 빈 글은 '갈래 없음' */
const NONE = 'none'

/**
 * 문서 하나의 갈래 고르기. 마우스나 펼친 목록에서 고르면 바로 바꾼다.
 * 닫힌 상자에서 화살표를 누르면 값이 하나씩 바뀌므로, 그때는 Enter 를 누르거나 상자를 떠날 때 바꾼다(지나가는 갈래마다 보내지 않게). Esc 는 그만두기다.
 */
export function KindSelect({
  value,
  space,
  label,
  fixed = false,
  onPick,
}: {
  value: DocKindValue | null
  space: DocsSpace
  label: string
  /** LICENSE 처럼 늘 '그 밖의 문서'인 것. 갈래 없음으로는 갈 수 없어 고르지 못하게 한다 */
  fixed?: boolean
  onPick: (kind: DocKindValue | null) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const typed = useRef(false)
  const now = value ?? NONE
  const commit = (next: string | null) => {
    typed.current = false
    setDraft(null)
    if (next !== null && next !== now) onPick(next === NONE ? null : (next as DocKindValue))
  }
  return (
    <select
      aria-label={label}
      className={SELECT}
      value={draft ?? now}
      onPointerDown={() => (typed.current = false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit(draft)
        else if (event.key === 'Escape') commit(null)
        else if (event.key !== 'Tab') typed.current = !event.altKey && event.key !== ' '
      }}
      onBlur={() => commit(draft)}
      onChange={(event) => (typed.current ? setDraft(event.target.value) : commit(event.target.value))}
    >
      {space.kinds.map((one) => (
        <option key={one.key} value={one.key}>
          {one.label}
        </option>
      ))}
      <option value="other">{DOCS.setOther}</option>
      {!fixed && <option value={NONE}>{DOCS.none}</option>}
    </select>
  )
}

/** 옮길 갈래를 고르기만 하는 상자. 보내는 것은 곁의 단추다 */
export function KindChoice({
  value,
  space,
  label,
  empty,
  withNone = false,
  tabIndex,
  className,
  onChange,
}: {
  value: DocKindValue | 'none' | ''
  space: DocsSpace
  label: string
  /** 아직 고르지 않았을 때의 글 */
  empty: string
  withNone?: boolean
  tabIndex?: number
  className?: string
  onChange: (kind: DocKindValue | 'none' | '') => void
}) {
  return (
    <select aria-label={label} className={cn(SELECT, className)} value={value} tabIndex={tabIndex} onChange={(event) => onChange(event.target.value as DocKindValue | 'none' | '')}>
      <option value="">{empty}</option>
      {space.kinds.map((one) => (
        <option key={one.key} value={one.key}>
          {one.label}
        </option>
      ))}
      <option value="other">{kindName('other', space)}</option>
      {withNone && <option value="none">{DOCS.none}</option>}
    </select>
  )
}
