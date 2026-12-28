import type { ReactNode } from 'react'
import { STARTER } from '../../starter/text'

/** 틀의 바탕: 제목, 그 아래 지금의 한 줄, 오른쪽 위의 단추 하나. 표가 들어가게 다른 화면보다 넓다 */
export function StarterFrame({ line, action, children }: { line?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-6" data-testid="real-starter-project">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-bold tracking-tight break-words">{STARTER.frame.title}</h1>
          {line !== undefined && (
            <p tabIndex={-1} className="text-sm break-words text-muted-foreground outline-none" data-testid="starter-head-line">
              {line}
            </p>
          )}
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}
