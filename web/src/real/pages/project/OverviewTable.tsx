import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { COUNT_TAG, LINK_TONE } from '../../lib/tone'
import { OVERVIEW } from '../../project/overview-text'

const T = OVERVIEW.table

/** 펼치기 전에 묶음마다 보이는 줄 수 */
export const FIRST = 3
/** 표 안의 누를 것. 줄의 높이를 키우지 않게 글처럼 보인다 */
export const CELL_LINK = `h-auto min-h-6 p-0 text-left text-sm whitespace-normal ${LINK_TONE}`

/** 할 일 표 — 무엇 / 까닭 / 할 일. 묶음은 TodoGroup 으로 넣는다 */
export function TodoTable({ children }: { children: ReactNode }) {
  return (
    <table className="w-full table-fixed text-sm" data-testid="project-todo">
      <colgroup>
        <col className="w-[41%]" />
        <col />
        <col className="w-30" />
      </colgroup>
      <thead>
        <tr className="border-b text-left">
          <th scope="col" className="py-2 pr-3 pl-4 text-[0.8125rem]">
            {T.what}
          </th>
          <th scope="col" className="py-2 pr-3 text-[0.8125rem]">
            {T.why}
          </th>
          <th scope="col" className="py-2 pr-4 text-[0.8125rem]">
            {T.act}
          </th>
        </tr>
      </thead>
      {children}
    </table>
  )
}

/** 묶음 하나. n 이 null 이면 수를 적지 않는다(아직 모른다) */
export function TodoGroup({ name, n, testId, children }: { name: string; n: number | null; testId: string; children: ReactNode }) {
  return (
    <tbody data-testid={testId}>
      <tr className="border-b bg-muted/50">
        <th scope="rowgroup" colSpan={3} className="px-4 py-1.5 text-left font-normal">
          <span className={COUNT_TAG}>
            {name}
            {n !== null && ` · ${formatCount(n)}`}
          </span>
        </th>
      </tr>
      {children}
    </tbody>
  )
}

export function TodoRow({ what, why, act, testId, id }: { what: ReactNode; why: ReactNode; act: ReactNode; testId?: string; id?: string }) {
  return (
    <tr className="border-b" data-testid={testId} data-id={id}>
      <td className="py-2 pr-3 pl-4 break-words">{what}</td>
      <td className="py-2 pr-3 break-words">{why}</td>
      <td className="py-2 pr-4">{act}</td>
    </tr>
  )
}

/** 세 칸을 다 쓰는 줄 */
export function TodoWide({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <tr className="border-b" data-testid={testId}>
      <td colSpan={3} className="px-4 py-2">
        {children}
      </td>
    </tr>
  )
}

/** '그 밖에 N — 모두 보기'. 셋을 넘을 때만 그린다 */
export function TodoRest({ group, total, open, onToggle }: { group: string; total: number; open: boolean; onToggle: () => void }) {
  if (total <= FIRST) return null
  const text = open ? T.fold : T.all
  return (
    <TodoRow
      what={open ? null : <span className="text-muted-foreground">{T.rest(formatCount(total - FIRST))}</span>}
      why={null}
      act={
        <Button type="button" variant="link" size="sm" className={CELL_LINK} aria-expanded={open} aria-label={T.foldLabel(group, text)} onClick={onToggle}>
          {text}
        </Button>
      }
    />
  )
}
