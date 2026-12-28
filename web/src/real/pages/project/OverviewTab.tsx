import { useState } from 'react'
import { useSearchParams } from 'react-router'
import type { UseQueryResult } from '@tanstack/react-query'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useProjectSpaceChange, type DocKindKey, type OverviewDocs } from '../../api/project-docs'
import {
  linkFresh,
  useProjectDrift,
  useProjectOverview,
  type ProjectDetail,
  type ProjectDriftRow,
  type ProjectMissingList,
  type useProjectDriftSync,
  type ProjectOverviewResponse,
  type ScatteredResponse,
} from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, Section, TextLink } from '../../parts'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS, itemPath, projectPath } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId, readProjectNo } from '../../starter/memory'
import { CoverageLine } from '../embedding/CoverageLine'
import { PrimaryLink } from '../../guide/links'
import { DidLine, type Did } from './DidLine'
import { GoLink } from './GoLink'
import { OverviewAside } from './OverviewAside'
import { MissingGroup, MissingWhy } from './OverviewMissing'
import { OverviewNext } from './OverviewNext'
import { CELL_LINK, FIRST, TodoGroup, TodoRest, TodoRow, TodoTable, TodoWide } from './OverviewTable'
import { docsAutoLink, docsLink } from './docs-link'
import { useFreshLink } from './fresh'
import { emptyText, missingListOf, missingRepoPath, missingToggleId, missingWhat } from './missing'
import { DRIFT_UNSURE_PATH, FIND_STATE, OPEN_ADD, OPEN_ALL } from './go'

const T = PROJECTS
const O = OVERVIEW
type DriftSync = ReturnType<typeof useProjectDriftSync>

/** 이 브라우저에서 [아님]이라 한 묶음을 뺀 확실 · 아마 수. 단서를 뽑을 곳이 없으면 null */
function scatterCounts(projectId: string, data: ScatteredResponse): { sure: number; likely: number } | null {
  if (data.frame.repos === 0 && data.frame.docs === 0) return null
  const no = readProjectNo(projectId)
  const left = (confidence: 'sure' | 'likely') =>
    data.bundles.filter((one) => one.confidence === confidence && no.includes(one.key)).reduce((sum, one) => sum - one.count, data.total[confidence])
  return { sure: Math.max(0, left('sure')), likely: Math.max(0, left('likely')) }
}

/**
 * 한눈에 — 할 일 표(낡은 것 · 빠진 것 · 새로 들어온 것)와, 오른쪽의 센 수(채워진 정도 · 내 Claude 가 보는 범위 · 자료의 구성).
 * 이어진 자료가 없으면 더하러 가는 길만 보인다.
 * 두 조회는 따로 그린다. 하나가 느리거나 실패해도 다른 하나는 보인다.
 * '손볼 것이 없다'는 둘 다 답을 받았고 견주기와 문서 읽기도 남지 않았고 빠진 것과 고를 묶음도 없을 때만 말한다.
 */
export function OverviewTab({
  detail,
  viewing,
  scattered,
  sync,
}: {
  detail: ProjectDetail
  viewing: boolean
  scattered: UseQueryResult<ScatteredResponse>
  sync: DriftSync
}) {
  const { project } = detail
  const overview = useProjectOverview(project.id)
  const found = scattered.data === undefined ? null : scatterCounts(project.id, scattered.data)
  const more = found === null ? 0 : found.sure + found.likely
  const drift = overview.data?.drift
  const fresh = overview.data?.fresh?.files ?? 0
  const pending = overview.data === undefined ? 0 : pendingOf(overview.data)
  const settled = project.isDefault || scattered.data !== undefined
  const docs = overview.data?.docs ?? null
  const quiet = drift !== undefined && drift.docs === 0 && pending === 0 && !showsMissing(overview.data) && fresh === 0 && settled && more === 0 && (docs === null || docs.reading === 0)
  const groups = docs?.groups.count ?? 0
  const notNeeded = useNotNeeded(project.id)
  const link = useFreshLink(project.id, (runId) => linkFresh(project.id, runId))
  const { touch, focusIt } = useTouchedFocus()
  const [opened, setOpened] = useState<ReadonlySet<ProjectMissingList>>(new Set())
  const openList = (kind: ProjectMissingList, open: boolean) =>
    setOpened((before) => {
      const next = new Set(before)
      if (open) next.add(kind)
      else next.delete(kind)
      return next
    })

  if (project.items === 0) {
    return (
      <div className="space-y-2 text-sm" data-testid="project-tab-overview">
        <div className="space-y-2" data-testid="project-overview-empty">
          <p>{project.isDefault ? T.overview.emptyBase : T.overview.empty}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            {project.isDefault ? (
              <TextLink to={REAL_PATHS.drop} className={LINK_TONE}>{T.add.toDrop}</TextLink>
            ) : (
              <>
                <TextLink to={projectPath(project.id, 'repos') + OPEN_ADD.repo} className={LINK_TONE}>{T.add.repo}</TextLink>
                <TextLink to={projectPath(project.id, 'items') + OPEN_ADD.folder} className={LINK_TONE}>{T.add.folder}</TextLink>
              </>
            )}
          </p>
        </div>
      </div>
    )
  }

  const data = overview.data
  // 표에 줄이 하나도 없으면 머리 줄도 그리지 않는다.
  const finding = !project.isDefault && scattered.data === undefined
  const newcomers = !project.isDefault && ((data !== undefined && fresh > 0) || more > 0 || finding)
  const anyRow = (drift?.docs ?? 0) > 0 || showsMissing(data) || newcomers
  const syncAgain = () => {
    touch()
    sync.mutate()
  }

  return (
    <div className="space-y-4" data-testid="project-tab-overview">
      {data !== undefined && (
        <NextOne
          detail={detail}
          viewing={viewing}
          overview={data}
          newcomers={fresh + more}
          fresh={fresh}
          linking={link.busy}
          onLink={() => void link.go()}
          onOpen={(kind) => {
            openList(kind, true)
            // 펼친 줄의 단추로 초점을 옮긴다 — 화면도 그 줄로 따라간다.
            document.getElementById(missingToggleId(kind))?.focus()
          }}
        />
      )}
      <div className="grid items-start gap-4 min-[1120px]:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          {data === undefined &&
            (overview.isError && !overview.isFetching ? (
              <div className="space-y-2" data-testid="project-overview-failed">
                <ErrorNote error={overview.error} />
                <Button type="button" variant="outline" size="sm" onClick={() => void overview.refetch()}>
                  {O.retry}
                </Button>
              </div>
            ) : (
              <Loading />
            ))}
          {data !== undefined && <Compare pending={pending} sync={sync} onSync={syncAgain} focusIt={focusIt} />}
          {link.error !== null && <ErrorNote error={link.error} />}
          {link.did !== null && <DidLine key={link.did.key} projectId={project.id} did={link.did} focusIt={link.focusIt} testId="project-fresh-done" />}

          {notNeeded.error !== null && <ErrorNote error={notNeeded.error} />}
          {notNeeded.did !== null && <DidLine key={notNeeded.did.key} projectId={project.id} did={notNeeded.did} focusIt={notNeeded.focusIt} testId="project-not-needed-done" />}

          {anyRow && (
            <Section title={O.table.title} flush>
              <TodoTable>
                {data !== undefined && data.drift.docs > 0 && <DriftGroup detail={detail} viewing={viewing} overview={data} pending={pending} />}
                {showsMissing(data) && (
                  <MissingGroup projectId={project.id} missing={data?.missing ?? null} empty={docs?.empty ?? []} viewing={viewing} busy={notNeeded.busy} onNotNeeded={notNeeded.go} opened={opened} onOpen={openList} />
                )}
                {newcomers && (
                  <TodoGroup name={O.table.fresh} n={fresh + more === 0 ? null : fresh + more} testId="project-new">
                    {fresh > 0 && (
                      <TodoRow
                        testId="project-fresh"
                        what={T.overview.fresh(formatCount(fresh))}
                        why={T.overview.freshWhy}
                        act={
                          <Button type="button" variant="link" size="sm" className={CELL_LINK} disabled={link.busy} aria-label={T.fresh.go(formatCount(fresh))} onClick={() => void link.go()}>
                            {O.table.link}
                          </Button>
                        }
                      />
                    )}
                    {scattered.data !== undefined ? (
                      found !== null &&
                      more > 0 && (
                        <TodoRow
                          testId="project-found"
                          what={T.overview.scattered(formatCount(more))}
                          why={T.overview.scatteredWhy(found.sure === 0 ? null : formatCount(found.sure), found.likely === 0 ? null : formatCount(found.likely))}
                          act={
                            <TextLink to={projectPath(project.id, 'items')} state={FIND_STATE} className={LINK_TONE}>
                              {T.overview.bundles}
                            </TextLink>
                          }
                        />
                      )
                    ) : scattered.isError ? (
                      <TodoWide testId="project-found-failed">
                        <div className="space-y-2">
                          <p>{T.overview.findFailed}</p>
                          <ErrorNote error={scattered.error} />
                        </div>
                      </TodoWide>
                    ) : (
                      <TodoWide>
                        <Loading text={T.overview.finding} />
                      </TodoWide>
                    )}
                  </TodoGroup>
                )}
              </TodoTable>
            </Section>
          )}

          {quiet && groups === 0 && (
            <p className="text-sm" data-testid="project-overview-none">
              {T.overview.none}
            </p>
          )}
          {quiet && docs !== null && groups > 0 && (
            <p className="text-sm" data-testid="project-overview-groups">
              {O.docs.left(formatCount(docs.groups.docs))} <TextLink to={docsLink(project.id, 'none')} className={LINK_TONE}>{O.docs.groups(formatCount(groups))}</TextLink>
            </p>
          )}
          {docs !== null && <AutoDone projectId={project.id} docs={docs} />}
          {data !== undefined && <Foot detail={detail} viewing={viewing} overview={data} pending={pending} sync={sync} onSync={syncAgain} />}
          <CoverageLine of={{ project: project.id }} />
        </div>
        {data !== undefined && <OverviewAside detail={detail} overview={data} />}
      </div>
    </div>
  )
}

/** 할 일 표의 맨 앞 하나를 크게 꺼낸다. 표에 줄이 없으면 그리지 않는다. 가는 곳은 표의 그 줄과 같다 */
function NextOne({
  detail,
  viewing,
  overview,
  newcomers,
  fresh,
  linking,
  onLink,
  onOpen,
}: {
  detail: ProjectDetail
  viewing: boolean
  overview: ProjectOverviewResponse
  newcomers: number
  fresh: number
  linking: boolean
  onLink: () => void
  onOpen: (kind: ProjectMissingList) => void
}) {
  const { project } = detail
  const label = O.next.label
  const [doc] = overview.drift.rows
  if (doc !== undefined) {
    return (
      <OverviewNext
        group={O.table.drift}
        n={overview.drift.docs}
        what={`${doc.fileName}${doc.first?.section == null ? '' : ` › ${doc.first.section}`}`}
        why={<Why row={doc} evidence={undefined} />}
        act={<GoLink detail={detail} viewing={viewing} to={itemPath(doc.itemId, doc.first?.line)} text={O.table.see} switchText={O.table.seeSwitch} labelOf={label} primary />}
      />
    )
  }
  const ready = overview.missing?.state === 'ready' ? overview.missing : null
  const empty = overview.docs?.empty ?? []
  const missing = (ready?.total ?? 0) + empty.length
  const row = ready?.rows[0]
  if (row !== undefined) {
    return (
      <OverviewNext
        group={O.table.missing}
        n={missing}
        what={missingWhat(row)}
        why={<MissingWhy row={row} />}
        act={
          row.kind !== 'repo' ? (
            <Button type="button" aria-label={label(O.missing.list)} onClick={() => onOpen(missingListOf(row))}>
              {O.missing.list}
            </Button>
          ) : row.repoId === null ? null : (
            <PrimaryLink to={missingRepoPath(project.id, row.repoId)} label={label(O.missing.repo)}>
              {O.missing.repo}
            </PrimaryLink>
          )
        }
      />
    )
  }
  const [kind] = empty
  if (kind !== undefined) {
    const { what, reason, go, to } = emptyText(project.id, kind)
    return (
      <OverviewNext
        group={O.table.missing}
        n={missing}
        what={what}
        why={reason}
        act={
          <PrimaryLink to={to} label={label(go)}>
            {go}
          </PrimaryLink>
        }
      />
    )
  }
  if (project.isDefault || newcomers === 0) return null
  if (fresh > 0) {
    return (
      <OverviewNext
        group={O.table.fresh}
        n={newcomers}
        what={T.overview.fresh(formatCount(fresh))}
        why={T.overview.freshWhy}
        act={
          <Button type="button" disabled={linking} aria-label={label(O.table.link)} onClick={onLink}>
            {O.table.link}
          </Button>
        }
      />
    )
  }
  return (
    <OverviewNext
      group={O.table.fresh}
      n={1}
      what={T.overview.scattered(formatCount(newcomers))}
      why={null}
      act={
        <PrimaryLink to={projectPath(project.id, 'items')} state={FIND_STATE} label={label(T.overview.bundles)}>
          {T.overview.bundles}
        </PrimaryLink>
      }
    />
  )
}

/** 견줄 것이 남았는가. 이어진 코드가 없으면 견줄 수 없으므로 남은 것으로 치지 않는다 */
function pendingOf(overview: ProjectOverviewResponse): number {
  return overview.counts.code === 0 ? 0 : overview.drift.pending
}

/** 하나는 있어야 하는 갈래를 [필요 없음]으로 두는 일 — 누르기, 결과(되돌리기), 실패. 누른 줄이 사라지므로 결과는 표 위에 그리고 초점을 옮긴다 */
function useNotNeeded(projectId: string) {
  const change = useProjectSpaceChange(projectId)
  const [did, setDid] = useState<Did | null>(null)
  const { touch, focusIt } = useTouchedFocus()
  const go = (kind: DocKindKey, label: string) => {
    if (change.isPending) return
    touch()
    setDid(null)
    change.mutate(
      { notNeeded: { [kind]: true } },
      {
        onSuccess: () =>
          setDid({
            key: newRunId(),
            text: O.empty.did(label),
            undo: {
              send: async () => {
                await change.mutateAsync({ notNeeded: { [kind]: false } })
                return 1
              },
              done: () => O.empty.undone(label),
            },
          }),
      },
    )
  }
  // 되돌리기의 실패는 결과 줄이 알린다.
  return { go, did, focusIt, busy: change.isPending, error: did === null ? change.error : null }
}

/** 알아서 해 둔 것 한 줄. 한 것이 없으면 그리지 않는다 */
function AutoDone({ projectId, docs }: { projectId: string; docs: OverviewDocs }) {
  const { count, lastAt } = docs.auto
  if (count === 0) return null
  // 날까지만 적는다.
  const when = lastAt === null ? null : formatWhen(lastAt).replace(/ \d{2}:\d{2}$/, '')
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground" data-testid="project-docs-auto">
      <span>{O.docs.auto(formatCount(count), when)}</span>
      <TextLink to={docsAutoLink(projectId)} className={LINK_TONE}>{O.docs.toAuto}</TextLink>
    </p>
  )
}

/** '빠진 것' 묶음에 그릴 줄이 있는가. 기본 프로젝트와 옛 서버는 세지 않는다 */
function showsMissing(overview: ProjectOverviewResponse | undefined): boolean {
  if ((overview?.docs?.empty.length ?? 0) > 0) return true
  const missing = overview?.missing
  return missing != null && (missing.state === 'pending' || (missing.state === 'ready' && missing.total > 0))
}

/** 표 위의 줄 — 견줄 것이 남았거나, 견주는 중이거나, 방금 다 견줬을 때만 있다 */
function Compare({ pending, sync, onSync, focusIt }: { pending: number; sync: DriftSync; onSync: () => void; focusIt: (element: HTMLElement | null) => void }) {
  return (
    <>
      {pending > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="project-drift-pending">
          <p role="status">{sync.isPending ? T.overview.syncing(formatCount(sync.checked), formatCount(sync.left ?? pending)) : T.overview.pending(formatCount(pending))}</p>
          <Button type="button" variant="outline" size="sm" disabled={sync.isPending} onClick={onSync}>
            {T.overview.sync}
          </Button>
          {/* 다 견준 뒤에 새로 받은 자료가 남은 것이면 '더 견줄 수 없다'고 하지 않는다. */}
          {sync.isSuccess && sync.data.pending > 0 && <p role="status">{T.overview.stuck}</p>}
        </div>
      )}
      {sync.isError && <ErrorNote error={sync.error} />}
      {sync.isSuccess && pending === 0 && (
        <p ref={focusIt} tabIndex={-1} role="status" className="text-sm outline-none" data-testid="project-drift-synced">
          {T.overview.synced}
        </p>
      )}
    </>
  )
}

/** 표 아래의 작은 줄 — 확인하지 못한 이름, 마지막으로 견준 때와 다시 견주기, 견줄 수 없는 까닭 */
function Foot({ detail, viewing, overview, pending, sync, onSync }: { detail: ProjectDetail; viewing: boolean; overview: ProjectOverviewResponse; pending: number; sync: DriftSync; onSync: () => void }) {
  const { drift, counts, checkedAt } = overview
  const able = counts.code > 0 && counts.docs > 0 && pending === 0
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {drift.unsure > 0 && (
        <p className="flex flex-wrap items-center gap-x-2" data-testid="project-drift-unsure">
          <span>{T.overview.unsure(formatCount(drift.unsure))}</span>
          <span className="[&_a]:text-xs [&_button]:text-xs">
            <GoLink detail={detail} viewing={viewing} to={DRIFT_UNSURE_PATH} text={T.overview.toUnsure} switchText={T.overview.toUnsureSwitch} plain />
          </span>
        </p>
      )}
      {able && (
        <p className="flex flex-wrap items-center gap-x-2" data-testid="project-checked">
          {checkedAt != null && <span>{O.foot.checked(formatWhen(checkedAt))}</span>}
          <Button type="button" variant="link" size="sm" className={cn('h-auto min-h-6 p-0 text-xs', LINK_TONE)} disabled={sync.isPending} onClick={onSync}>
            {O.foot.again}
          </Button>
          {sync.isPending && <span role="status">{O.foot.running}</span>}
        </p>
      )}
      {counts.docs > 0 && counts.code === 0 && <p>{T.overview.noCode}</p>}
      {counts.docs === 0 && counts.code > 0 && <p>{O.foot.noDocs}</p>}
    </div>
  )
}

/** 낡은 것 — 코드와 다르다고 확인된 문서 */
function DriftGroup({ detail, viewing, overview, pending }: { detail: ProjectDetail; viewing: boolean; overview: ProjectOverviewResponse; pending: number }) {
  const { drift, counts } = overview
  // 펼친 것은 주소에 남긴다 — 문서를 보고 뒤로 와도 펼쳐져 있다.
  const [params, setParams] = useSearchParams()
  const open = params.get(OPEN_ALL) !== null
  // 까닭 한 줄을 더 자세히 적을 근거. 받지 못하면 한눈에의 답만으로 적는다.
  const found = useProjectDrift(detail.project.id, { enabled: counts.code > 0, pending: pending > 0 })
  const rows = open ? drift.rows : drift.rows.slice(0, FIRST)
  const sameName = (name: string) => drift.rows.filter((row) => row.fileName === name).length > 1

  return (
    <TodoGroup name={O.table.drift} n={drift.docs} testId="project-drift">
      {rows.map((row) => (
        <TodoRow
          key={row.itemId}
          testId="project-drift-doc"
          id={row.itemId}
          what={
            <span title={row.repoName === null ? row.path : `${row.repoName} · ${row.path}`}>
              <span className="break-all">{row.fileName}</span>
              {row.first?.section != null && ` › ${row.first.section}`}
              {/* README.md 처럼 이름이 같은 문서가 또 있으면 어느 것인지 적는다. */}
              {sameName(row.fileName) && (
                <span className="block text-xs break-all text-muted-foreground">
                  {row.repoName !== null && `${row.repoName} · `}
                  {row.path}
                </span>
              )}
            </span>
          }
          why={<Why row={row} evidence={found.data?.docs.find((doc) => doc.itemId === row.itemId)?.findings.find((one) => one.name === row.first?.name)?.evidence} />}
          act={
            <GoLink
              detail={detail}
              viewing={viewing}
              to={itemPath(row.itemId, row.first?.line)}
              text={O.table.see}
              switchText={O.table.seeSwitch}
              labelOf={(shown) => T.overview.seeLabel(row.fileName, shown)}
              plain
            />
          }
        />
      ))}
      {drift.truncated && open && (
        <TodoWide testId="project-drift-cut">
          <div className="space-y-1">
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span>{T.overview.cut(formatCount(drift.docs), formatCount(drift.rows.length))}</span>
              <GoLink detail={detail} viewing={viewing} to={REAL_PATHS.drift} text={T.overview.toDrift} switchText={T.overview.toDriftSwitch} plain />
            </p>
            <Note>{T.overview.toDriftNote}</Note>
          </div>
        </TodoWide>
      )}
      <TodoRest group={O.table.drift} total={drift.docs} open={open} onToggle={() => setParams(open ? {} : { [OPEN_ALL]: '1' }, { replace: true })} />
    </TodoGroup>
  )
}

/**
 * 까닭 한 줄. 이름이 어긋난 것이 있으면 그 첫째를, 없으면 오래됐을 수 있다는 것을 적는다. 절 제목이 없을 때만 줄 번호로 자리를 알린다.
 * 없어진 이름은 근거(언제 어느 파일에 있었나)가 길어 짧게 적고, 근거는 가리키면 보인다. 코드에서 찾지 못한 이름은 근거에 옮긴 자리 따위가 있어 그대로 적는다.
 */
function Why({ row, evidence }: { row: ProjectDriftRow; evidence: string | undefined }) {
  const { first } = row
  if (first === null) return row.staleDays === null ? null : <span>{T.overview.stale(formatCount(row.staleDays))}</span>
  const reason = first.status === 'gone' || evidence === undefined || evidence === '' ? T.overview[first.status] : evidence
  return (
    <span title={evidence}>
      {first.section == null && `${T.overview.line(formatCount(first.line))} `}
      <code className="font-mono text-xs break-all">{first.name}</code> — {reason}
      {row.open > 1 && <span className="text-muted-foreground"> · {T.overview.others(formatCount(row.open - 1))}</span>}
    </span>
  )
}
