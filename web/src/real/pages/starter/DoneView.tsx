import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { classifyKeys, useProjects } from '../../api/classify'
import { PROJECT_TYPES, type OverviewDocs } from '../../api/project-docs'
import { useProjectOverview } from '../../api/projects'
import { useProjectReceives, useSurveyRepos, type ProjectReceiveRow } from '../../api/starter'
import { PlainLink, PrimaryLink } from '../../guide/links'
import { formatWhen } from '../../lib/text'
import { LINK_TONE, SHEET } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { REAL_PATHS, batchPath, projectPath } from '../../screens'
import { StarterBand } from '../../starter/StarterBand'
import type { TakeSkipped } from '../../starter/bind'
import { DONE } from '../../starter/done-text'
import { FRAME } from '../../starter/frame-text'
import { markUndone, reviveDone, sameTake, useStarter, type StarterDone } from '../../starter/memory'
import { starterKeys, takeSkippedKey, useForgetGoneProjects, useProjectCounts, useProjectNames } from '../../starter/queries'
import { STARTER } from '../../starter/text'
import { docsLink } from '../project/docs-link'
import { FIND_STATE, OPEN_ADD } from '../project/go'
import { StarterFrame } from './StarterFrame'
import { UndoBox } from './UndoBox'

/**
 * 틀 '프로젝트 만들기'의 끝 화면. 수는 모두 서버가 센 값이다(프로젝트 목록의 items, 그 프로젝트 범위의 면).
 * 묶으면서 시작한 받기는 창을 닫아도 이어지므로, 여기서는 그 실행의 지금을 물어 보인다.
 */
export function DoneView({ projectId }: { projectId: string }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const memory = useStarter()
  const gone = useForgetGoneProjects()
  const projects = useProjects()
  const names = useProjectNames(projectId)
  const entry = memory.done.find((row) => row.projectId === projectId)
  const counts = useProjectCounts(projectId, entry !== undefined)
  const [justUndone, setJustUndone] = useState(false)
  const undone = entry !== undefined && entry.undoneAt !== null
  const receives = useProjectReceives(projectId, entry !== undefined && entry.take.length > 0 && !undone ? entry.run : null)
  // 되돌린 뒤 다시 묶었으면 앞의 받기는 이 프로젝트의 것이 아니다.
  const received = (receives.data?.rows ?? []).filter((row) => !row.undone)
  const receiving = received.some((row) => row.state === 'receiving')
  const finished = received.filter((row) => row.state !== 'receiving').length

  // 받기가 하나 끝날 때마다 이 화면의 수를 다시 센다.
  const seen = useRef(finished)
  useEffect(() => {
    if (seen.current === finished) return
    seen.current = finished
    void client.invalidateQueries({ queryKey: classifyKeys.projects })
    void client.invalidateQueries({ queryKey: [...classifyKeys.all, 'project', projectId] })
    void client.invalidateQueries({ queryKey: starterKeys.project(projectId) })
  }, [client, finished, projectId])

  // 묶기를 막 끝내고 넘어왔으면(주소로 연 것이 아니면) 초점을 '만들고 묶었습니다' 줄로 옮긴다 — 누른 단추가 사라졌기 때문이다.
  const arrived = (useLocation().state as { arrived?: boolean } | null)?.arrived === true
  const ready = entry !== undefined && !projects.isPending
  useEffect(() => {
    if (arrived && ready) document.querySelector<HTMLElement>('[data-testid="starter-head-line"]')?.focus()
  }, [arrived, ready])
  // 되돌리기를 막 끝냈으면 그 결과 줄로 초점을 옮긴다(「빼기」 단추가 사라졌다).
  useEffect(() => {
    if (justUndone) document.querySelector<HTMLElement>('[data-testid="starter-undone"]')?.focus()
  }, [justUndone])

  if (entry === undefined) {
    return (
      <StarterFrame>
        <div className="space-y-3 text-sm" data-testid="starter-done-unknown">
          {gone && <Note>{STARTER.frame.projectGone}</Note>}
          <p>{STARTER.done.unknown}</p>
          <TextLink to={REAL_PATHS.starters}>{STARTER.done.toShelf}</TextLink>
        </div>
      </StarterFrame>
    )
  }
  if (projects.isPending) {
    return (
      <StarterFrame>
        <Loading />
      </StarterFrame>
    )
  }

  const name = names.project?.name ?? STARTER.frame.nameUnknown
  const items = names.project?.items
  const taken = entry.take.length - Math.min(entry.takeSkipped, entry.take.length)
  const rows = [
    ...entry.repoIds.map((id) => ({ kind: 'repo' as const, id })),
    ...entry.sourceIds.map((id) => ({ kind: 'source' as const, id })),
  ]

  return (
    <StarterFrame
      line={undone ? STARTER.done.titleUndone(name) : DONE.line(name, formatWhen(new Date(entry.at).toISOString()))}
      action={
        undone ? undefined : (
          <UndoBox
            projectId={projectId}
            name={name}
            run={entry.run}
            rows={rows}
            taken={taken}
            openLabel={taken > 0 ? DONE.undoTaken : DONE.undoAll}
            onDone={(unlinked) => {
              markUndone(projectId, unlinked)
              setJustUndone(true)
            }}
          />
        )
      }
    >
      <div className="space-y-5" data-testid="starter-done">
        {/* 되돌린 뒤에는 '묶기'를 마친 것으로 그리지 않는다. */}
        <StarterBand
          now={null}
          done={undone ? [1, 2, 3] : [1, 2, 3, 4]}
        />

        <div className="space-y-1 text-sm">
          {counts.isError ? (
            <ErrorNote error={counts.error} />
          ) : counts.data === undefined ? (
            <Loading />
          ) : (
            <dl className="flex flex-wrap gap-x-12 gap-y-1" data-testid="starter-counts">
              <Count label={DONE.repos} value={counts.data.repos} />
              <Count label={DONE.docs} value={counts.data.documents} />
              {!undone && <Count label={DONE.scattered} value={entry.scattered} />}
            </dl>
          )}
          {!undone && (
            <p className="text-muted-foreground" data-testid="starter-linked">
              {taken > 0 ? DONE.linkedTaken(formatCount(entry.linked)) : DONE.linked(formatCount(entry.linked))}
              {receiving && ` ${DONE.growing}`}
            </p>
          )}
          {!undone && entry.scattered !== entry.scatterLinked && (
            <p className="text-muted-foreground" data-testid="starter-did-scatter">
              {DONE.scatterLinked(formatCount(entry.scattered), formatCount(entry.scatterLinked))}
            </p>
          )}
          {!undone && taken === 0 && items !== undefined && entry.expected > 0 && entry.expected !== items && (
            <p className="text-muted-foreground" data-testid="starter-differs">
              {STARTER.done.differs(formatCount(entry.expected), formatCount(items))}
            </p>
          )}
        </div>

        {undone ? (
          <Undone entry={entry} name={name} justUndone={justUndone} blocked={memory.draft !== null} onRelink={() => reviveDone(projectId) && void navigate(REAL_PATHS.starterProject)} />
        ) : (
          <>
            <Did projectId={projectId} entry={entry} rows={received} error={receives.isError ? receives.error : null} pending={receives.isPending} receiving={receiving} />
            <Next projectId={projectId} />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <Note>{DONE.record}</Note>
              <PrimaryLink to={projectPath(projectId)} testId="starter-to-project">
                {DONE.open}
              </PrimaryLink>
            </div>
          </>
        )}

        <p className="text-sm">
          <TextLink to={REAL_PATHS.starters}>{STARTER.done.toShelf}</TextLink>
        </p>
      </div>
    </StarterFrame>
  )
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{formatCount(value)}</dd>
    </div>
  )
}

function Undone({ entry, name, justUndone, blocked, onRelink }: { entry: StarterDone; name: string; justUndone: boolean; blocked: boolean; onRelink: () => void }) {
  return (
    <div className="space-y-2 text-sm" data-testid="starter-undo">
      <p tabIndex={justUndone ? -1 : undefined} role={justUndone ? 'status' : undefined} className="outline-none" data-testid="starter-undone">
        {STARTER.undo.done(formatCount(entry.unlinked), name)}
      </p>
      {entry.take.length > 0 && <p>{FRAME.undoTaken(null)}</p>}
      {/* 되돌린 뒤의 빈 프로젝트를 지우러 갈 길 */}
      <p>
        <PlainLink to={projectPath(entry.projectId)} testId="starter-undone-to-project">
          {STARTER.undo.toProject}
        </PlainLink>
      </p>
      {blocked ? (
        <Note>{STARTER.undo.relinkBlocked}</Note>
      ) : (
        // 이 끝낸 줄을 초안으로 되살린다. 프로젝트는 이미 있으므로 묶기는 잇기만 한다.
        <Button type="button" variant="outline" onClick={onRelink}>
          {STARTER.undo.relink}
        </Button>
      )}
    </div>
  )
}

/** 묶으면서 해 둔 것. 있는 줄만 그리고, 줄이 없으면 표도 그리지 않는다 */
function Did({
  projectId,
  entry,
  rows,
  error,
  pending,
  receiving,
}: {
  projectId: string
  entry: StarterDone
  rows: readonly ProjectReceiveRow[]
  error: unknown
  pending: boolean
  receiving: boolean
}) {
  const client = useQueryClient()
  const overview = useProjectOverview(projectId)
  const listed = useSurveyRepos()
  const [skipped] = useState(() => client.getQueryData<TakeSkipped[]>(takeSkippedKey(projectId)) ?? [])
  const counts = overview.data?.counts
  const drift = overview.data?.drift
  const comparable = counts !== undefined && counts.code > 0 && counts.docs > 0
  const took = entry.take.length > 0
  // 문서가 없거나 옛 서버면 갈래의 줄이 없다.
  const docs = overview.data?.docs != null && overview.data.docs.total > 0 ? overview.data.docs : null
  if (!took && !comparable && docs === null && !overview.isError) return null

  const done = rows.filter((row) => row.state === 'done').length
  const failed = rows.filter((row) => row.state === 'failed')
  const unread = rows.filter((row) => row.state === 'done' && row.unread > 0)
  // 갈 묶음 하나: 실패한 것이 먼저, 그다음 받는 중인 것.
  const target = failed[0] ?? unread[0] ?? rows.find((row) => row.state === 'receiving') ?? rows[0]
  // 시작하지 못한 까닭은 묶은 그 화면만 안다. 다시 열었으면 고른 것 가운데 받기에 없는 것을 목록에서 찾아 이름을 적는다.
  const lost = entry.takeSkipped === 0 || pending ? [] : entry.take.filter((one) => !rows.some((row) => sameTake(row, one)))
  const lostNames = lost.flatMap((one) => listed.data?.repos.find((row) => sameTake(row, one))?.name ?? [])
  const skipWhy =
    skipped.length > 0
      ? skipped.map((one) => `${one.label === null ? '' : `${one.label}: `}${one.message}`).join(' · ')
      : listed.isPending
        ? null
        : [lostNames.length > 0 ? `${lostNames.join(', ')} — ${DONE.skipAgain}` : null, lostNames.length < entry.takeSkipped ? DONE.skipGone : null].filter((part) => part !== null).join(' · ')
  const failWhy = failed[0] === undefined ? null : `${failed[0].label}${failed[0].message === null ? '' : `: ${failed[0].message}`}`

  return (
    <div className={SHEET}>
      <table className="w-full table-fixed text-sm" data-testid="starter-did">
        <colgroup>
          <col className="w-36 lg:w-60" />
          <col />
          <col className="w-28 lg:w-56" />
        </colgroup>
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-3 py-2 font-semibold">{DONE.didHead}</th>
            <th className="px-3 py-2 font-semibold">{DONE.resultHead}</th>
            <th className="px-3 py-2 font-semibold">{DONE.todoHead}</th>
          </tr>
        </thead>
        <tbody>
          {took && (
            <Row
              testId="starter-did-receive"
              name={DONE.receive}
              todo={
                <span className="flex flex-wrap gap-x-3">
                  {target !== undefined && (
                    <PlainLink to={batchPath(target.batchId)} className={LINK_TONE}>
                      {DONE.toBatch}
                    </PlainLink>
                  )}
                  {entry.takeSkipped > 0 && (
                    <PlainLink to={REAL_PATHS.drop} className={LINK_TONE}>
                      {DONE.toDrop}
                    </PlainLink>
                  )}
                </span>
              }
            >
              {error !== null && rows.length === 0 ? (
                <ErrorNote error={error} />
              ) : pending ? (
                <Loading />
              ) : (
                <>
                  {receiving && (
                    <p role="status">
                      {DONE.receiving(formatCount(rows.length), formatCount(done), formatCount(rows.reduce((sum, row) => sum + row.received, 0)))} · {DONE.closeNote}
                    </p>
                  )}
                  {!receiving && done > 0 && <p role="status">{DONE.received(formatCount(done))}</p>}
                  {unread.length > 0 && (
                    <p className="text-amber-700 dark:text-amber-400" data-testid="starter-did-unread">
                      {DONE.receiveUnread(formatCount(unread.reduce((sum, row) => sum + row.unread, 0)), unread.map((row) => row.label).join(', '))}
                    </p>
                  )}
                  {failed.length > 0 && <p>{DONE.receiveFailed(formatCount(failed.length), failWhy)}</p>}
                  {entry.takeSkipped > 0 && <p>{DONE.receiveSkipped(formatCount(entry.takeSkipped), skipWhy)}</p>}
                </>
              )}
            </Row>
          )}
          {overview.isError && overview.data === undefined ? (
            <Row testId="starter-did-drift" name={DONE.drift}>
              <ErrorNote error={overview.error} />
            </Row>
          ) : (
            comparable &&
            drift !== undefined && (
              <Row testId="starter-did-drift" name={DONE.drift} todo={<PlainLink to={projectPath(projectId)} className={LINK_TONE}>{DONE.toOverview}</PlainLink>}>
                {drift.pending > 0 ? (
                  <p>
                    {DONE.driftPending(formatCount(drift.pending))}
                    {drift.docs > 0 && ` · ${DONE.driftSoFar(formatCount(drift.docs))}`}
                  </p>
                ) : (
                  <p>
                    {drift.docs > 0 ? DONE.driftFound(formatCount(drift.docs)) : DONE.driftNone}
                    {receiving && ` · ${DONE.driftMore}`}
                  </p>
                )}
              </Row>
            )
          )}
          {docs !== null && (
            <Row testId="starter-did-docs" name={DONE.docKinds} todo={<PlainLink to={docsLink(projectId)} className={LINK_TONE}>{DONE.toDocs}</PlainLink>}>
              <p>{docsText(docs)}</p>
            </Row>
          )}
        </tbody>
      </table>
    </div>
  )
}

function docsText({ type, reading, stalled, auto, groups, none }: OverviewDocs): string {
  if (reading > 0) return stalled ? DONE.docStalled(formatCount(reading)) : DONE.docReading(formatCount(reading))
  return DONE.docSorted(
    PROJECT_TYPES[type].label,
    auto.count > 0 ? formatCount(auto.count) : null,
    groups.count > 0 ? formatCount(groups.count) : null,
    // 나눈 것도 고를 묶음도 없으면 남은 것만이라도 적는다.
    auto.count === 0 && groups.count === 0 && none > 0 ? formatCount(none) : null,
  )
}

function Row({ testId, name, strong = false, todo, children }: { testId?: string; name: string; /** 먼저 할 만한 것 하나 */ strong?: boolean; todo?: ReactNode; children: ReactNode }) {
  return (
    <tr className="border-b align-top last:border-0" data-testid={testId}>
      <th scope="row" className={cn('px-3 py-2 text-left', strong ? 'font-semibold' : 'font-normal')}>
        {name}
      </th>
      <td className="px-3 py-2 break-words">{children}</td>
      <td className="px-3 py-2">{todo}</td>
    </tr>
  )
}

function Next({ projectId }: { projectId: string }) {
  return (
    <div className={SHEET}>
      <table className="w-full table-fixed text-sm" data-testid="starter-next">
        <colgroup>
          <col className="w-44 lg:w-72" />
          <col />
          <col className="w-28 lg:w-56" />
        </colgroup>
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th colSpan={3} className="px-3 py-2 font-semibold">
              {DONE.nextHead}
            </th>
          </tr>
        </thead>
        <tbody>
          <Row strong name={DONE.connect} todo={<PlainLink to={projectPath(projectId, 'connect')} className={LINK_TONE}>{DONE.connectGo}</PlainLink>}>
            {DONE.connectWhat}
          </Row>
          <Row
            name={DONE.add}
            todo={
              <span className="flex flex-wrap gap-x-3">
                <PlainLink to={`${projectPath(projectId, 'repos')}${OPEN_ADD.repo}`} className={LINK_TONE}>{DONE.addRepo}</PlainLink>
                <PlainLink to={`${projectPath(projectId, 'items')}${OPEN_ADD.folder}`} className={LINK_TONE}>{DONE.addFolder}</PlainLink>
              </span>
            }
          >
            {DONE.addWhat}
          </Row>
          <Row
            name={DONE.find}
            todo={
              <TextLink to={projectPath(projectId, 'items')} state={FIND_STATE} className={LINK_TONE}>
                {DONE.findGo}
              </TextLink>
            }
          >
            {DONE.findWhat}
          </Row>
        </tbody>
      </table>
    </div>
  )
}
