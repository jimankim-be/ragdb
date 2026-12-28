import { cn } from 'cn'
import type { ClassifyEvidence, ClassifyItemRow } from '../../api/classify'
import type { NearCategory } from '../../api/embedding-more'

/** 분류 화면이 함께 쓰는 값과 함수(부품은 ui.tsx) */

export const buttonClass = (primary = false) =>
  cn(
    'rounded-md border bg-card px-2.5 py-1 text-sm disabled:opacity-50',
    primary ? 'border-primary bg-primary text-primary-foreground hover:opacity-90' : 'hover:bg-muted',
  )

/** 줄 안에 두는 작은 단추 */
export const smallButtonClass = 'rounded-md border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50'

export const linkButtonClass = 'text-xs text-link underline underline-offset-3 hover:decoration-2 disabled:opacity-50'

/** 붙인 까닭을 한 줄로 */
export function whyText(evidence: ClassifyEvidence[]): string {
  return evidence.map((line) => line.text).join(' · ')
}

/** 자리 없는 자료 하나의 '가까운 곳'. 가까운 자료로 짐작한 곳은 까닭을 붙이고, 이미 있는 곳이면 그 줄에 까닭만 더한다 */
export function placesOf(row: ClassifyItemRow, near: NearCategory | undefined): { categoryId: string | null; name: string; why: string | null }[] {
  const why = near === undefined ? null : `비슷한 자료 ${near.votes}개가 여기 있음${near.nearest.length === 0 ? '' : `: ${near.nearest.join(' · ')}`}`
  const places = row.candidates.map(({ categoryId, name }) => ({ categoryId, name, why: categoryId === near?.categoryId ? why : null }))
  return near === undefined || places.some((one) => one.categoryId === near.categoryId) ? places : [...places, { categoryId: near.categoryId, name: near.name, why }]
}

/** 한 번에 고를 만한 곳은 많은 차례로 이만큼만 */
const ALIKE_MAX = 3

/** 보이는 줄 가운데 같은 곳으로 짐작한 것이 둘 이상이면 묶는다. 보이지 않는 줄은 고르지 않는다 */
export function alikeOf(rows: readonly ClassifyItemRow[], near: ReadonlyMap<string, NearCategory>): { categoryId: string; name: string; itemIds: string[] }[] {
  const found = new Map<string, { categoryId: string; name: string; itemIds: string[] }>()
  for (const { itemId } of rows) {
    const one = near.get(itemId)
    if (one === undefined) continue
    const group = found.get(one.categoryId) ?? { categoryId: one.categoryId, name: one.name, itemIds: [] }
    group.itemIds.push(itemId)
    found.set(one.categoryId, group)
  }
  return [...found.values()].filter((one) => one.itemIds.length > 1).sort((a, b) => b.itemIds.length - a.itemIds.length).slice(0, ALIKE_MAX)
}
