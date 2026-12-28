import { formatCount } from '@/lib/format'
import { getActiveProject, useProjects } from '../../api/classify'
import type { StartedState } from '../../api/hooks'
import { PlainLink, PrimaryLink } from '../../guide/links'
import { REAL_PATHS, projectPath } from '../../screens'
import { FINISH, allFinished } from './text'

/** 묶음 줄에 붙는 지금 모습(받는 중 · 끝남). 모르는 동안에는 누르면 무엇이 보이는지(unknown)를 적는다 */
export function StartedNow({ now, unknown }: { now: StartedState; unknown: string }) {
  const text =
    now.state === 'done'
      ? FINISH.done(formatCount(now.fresh))
      : now.state === 'moving'
        ? FINISH.moving(now.percent)
        : now.state === 'stalled'
          ? FINISH.stalled
          : now.state === 'reverted'
            ? FINISH.reverted
            : unknown
  return (
    <span className="ml-2 text-xs text-muted-foreground" data-testid="started-now" data-state={now.state}>
      {text}
    </span>
  )
}

/** 다 끝나면 끝났다고 알리고 프로젝트로 잇는다(만든 프로젝트를 보고 있으면 그 프로젝트가 먼저다). 알림 자리는 늘 있어야 화면 읽개가 읽는다 */
export function Finished({ states }: { states: readonly StartedState[] }) {
  const over = allFinished(states)
  const picked = useProjects().data?.projects.find((row) => row.id === getActiveProject() && !row.isDefault)
  const fresh = states.reduce((sum, one) => sum + (one.state === 'done' ? one.fresh : 0), 0)
  return (
    <div className={over ? 'space-y-2 rounded-lg border bg-card p-4' : undefined} data-testid="receive-finished" data-over={over}>
      <p role="status" className="text-sm font-medium">
        {over && (fresh > 0 ? FINISH.allDone(formatCount(fresh)) : FINISH.allDoneNone)}
      </p>
      {over && picked !== undefined && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <PrimaryLink to={projectPath(picked.id)} testId="finished-open">
            {FINISH.openProject(picked.name)}
          </PrimaryLink>
          <PlainLink to={REAL_PATHS.starterProject} testId="finished-project">
            {FINISH.makeProject}
          </PlainLink>
        </p>
      )}
      {over && picked === undefined && (
        <>
          <p className="text-sm">{FINISH.next}</p>
          <PrimaryLink to={REAL_PATHS.starterProject} testId="finished-project">
            {FINISH.makeProject}
          </PrimaryLink>
        </>
      )}
    </div>
  )
}
