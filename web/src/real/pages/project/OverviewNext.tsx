import type { ReactNode } from 'react'
import { formatCount } from '@/lib/format'
import { GOAL_TAG } from '../../lib/tone'
import { OVERVIEW } from '../../project/overview-text'

const T = OVERVIEW.next

/** 할 일 표의 첫 줄을 크게 꺼낸 것. 표와 같은 순서(낡은 것 → 빠진 것 → 새로 들어온 것)의 맨 앞 하나다 */
export function OverviewNext({ group, n, what, why, act }: { group: string; n: number; what: ReactNode; why: ReactNode; act: ReactNode }) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border bg-card p-4" data-testid="project-next">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className={GOAL_TAG}>
          {T.title}
          {n > 1 && ` · ${T.first(group, formatCount(n))}`}
        </h2>
        <p className="text-lg leading-snug font-bold break-words">{what}</p>
        {why !== null && <p className="text-sm break-words text-muted-foreground">{why}</p>}
      </div>
      {act}
    </section>
  )
}
