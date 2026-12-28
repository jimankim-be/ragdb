import { useRef, useState, type ReactNode, type Ref } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { sourceKeys } from '@/api/sources'
import { inProject } from '../../api/classify'
import { isMoving, realKeys, useServerStatus, useStartedBatches } from '../../api/hooks'
import { useProjectRepoNames, type NameInDocs, type ProjectDetail, type ProjectRepoNames, type ProjectRepoRow } from '../../api/projects'
import { receiveSource } from '../../api/v1'
import { hasNewerCopy } from '../../lib/repo-copies'
import { formatWhen, placeText } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Note, TextLink } from '../../parts'
import { REPOS } from '../../project/repos-text'
import { PROJECTS } from '../../project/text'
import { batchPath, itemPath } from '../../screens'

const T = PROJECTS.repos
/** 펼치기 전에 보이는 이름 수 */
const FEW = 5
const WARN = 'text-amber-700 dark:text-amber-400'

/** 표 아래의 저장소 한 장. 저장소 조회의 답이 없으면 이어진 수와 단추(children)만 보인다 */
export function RepoSheet({
  box,
  detail,
  viewing,
  repo,
  name,
  fact,
  gone,
  children,
}: {
  box: Ref<HTMLElement>
  detail: ProjectDetail
  /** 위쪽 띠에서 이 프로젝트를 보고 있는가. 자료로 가는 링크는 그때만 단다 */
  viewing: boolean
  repo: ProjectDetail['repos'][number]
  name: string
  fact: ProjectRepoRow | undefined
  /** 이 프로젝트에서 빼는 중이거나 막 뺐는가. 없는 저장소의 이름을 묻지 않는다 */
  gone: boolean
  children: ReactNode
}) {
  const names = useProjectRepoNames(detail.project.id, fact === undefined || gone ? null : repo.id)
  const ready = names.data?.state === 'ready'
  return (
    <section ref={box} className="min-w-0 flex-1 space-y-3 rounded-xl border bg-card p-4" aria-label={name} data-testid="project-repo-sheet" data-id={repo.id}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold break-all">{name}</h2>
        {fact !== undefined && <span className="text-sm break-all text-muted-foreground">{fact.remoteUrl ?? `${T.remote} ${T.noRemote}`}</span>}
      </div>
      {fact?.readme != null && (
        <p className="border-l-2 pl-3 text-sm break-words">
          {fact.readme.excerpt}
          <span className="text-muted-foreground"> — {REPOS.readme}</span>
        </p>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        <Fact name={T.linked}>
          {T.line(formatCount(repo.items), formatCount(repo.total))}
          {repo.items === repo.total && (fact?.fresh ?? 0) === 0 && ` · ${T.whole}`}
          {(fact?.vanished ?? 0) > 0 && ` · ${T.vanished(formatCount(fact?.vanished ?? 0))}`}
        </Fact>
        {fact !== undefined && (
          <>
            <Fact name={REPOS.colPlace}>
              <span className="font-mono text-xs">{placeText(fact.location)}</span>
            </Fact>
            <Fact name={REPOS.colBranch}>
              {fact.branch ?? T.noBranch} · {fact.lastCommitAt === null ? T.noCommit : formatWhen(fact.lastCommitAt)}
              {fact.headCommit !== null && (
                <span className="ml-2 font-mono text-xs text-muted-foreground" title={fact.headCommit}>
                  {fact.headCommit.slice(0, 8)}
                </span>
              )}
            </Fact>
            {fact.languages.length > 0 && <Fact name={REPOS.languages}>{fact.languages.map((one) => `${one.name} ${formatCount(one.files)}`).join(' · ')}</Fact>}
            {fact.manifests.length > 0 && <Fact name={T.manifests}>{fact.manifests.join(' · ')}</Fact>}
            {fact.folders.length > 0 && <Fact name={T.folders}>{fact.folders.map((one) => `${one.path} ${formatCount(one.files)}`).join(' · ')}</Fact>}
            {names.data == null || names.data.apis.total === 0 ? (
              // 문서와 견준 답이 없으면(또는 견줄 주소가 없으면) 표의 수만 적는다.
              fact.apis > 0 && <Fact name={T.apis}>{T.count(formatCount(fact.apis))}</Fact>
            ) : (
              <Fact name={T.apis}>
                <Names key={repo.id} what={T.apis} names={names.data.apis} ready={ready} viewing={viewing} />
                {ready && <Note>{REPOS.pathsOnly}</Note>}
              </Fact>
            )}
            {names.data != null && names.data.envs.total > 0 && (
              <Fact name={REPOS.envs}>
                <Names key={repo.id} what={REPOS.envs} names={names.data.envs} ready={ready} viewing={viewing} />
              </Fact>
            )}
            {(fact.copies?.length ?? 0) > 0 && (
              <Fact name={REPOS.copies}>
                <Copies fact={fact} copies={fact.copies ?? []} />
              </Fact>
            )}
            <Fact name={REPOS.seen}>
              {formatWhen(fact.seenAt)}
              {fact.source !== undefined && <ReceiveAgain key={repo.id} detail={detail} name={name} source={fact.source} />}
            </Fact>
          </>
        )}
      </dl>
      {names.isError && names.data === undefined && (
        <div className="space-y-2" data-testid="project-repo-names-failed">
          <p className="text-sm">{REPOS.namesFailed}</p>
          <ErrorNote error={names.error} />
        </div>
      )}
      {children}
    </section>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </>
  )
}

/** 이름의 수와 목록. 다 견주기 전(ready 가 아님)에는 문서에 있는지를 말하지 않는다 */
function Names({ what, names, ready, viewing }: { what: string; names: ProjectRepoNames; ready: boolean; viewing: boolean }) {
  const [all, setAll] = useState(false)
  const unsure = names.total - names.inDocs - names.missing
  const shown = all ? names.rows : names.rows.slice(0, FEW)
  return (
    <div className="space-y-1" data-testid="project-repo-names">
      <p>
        {T.count(formatCount(names.total))}
        {ready && (
          <>
            {` — ${REPOS.inDocs(formatCount(names.inDocs))} · `}
            <span className={names.missing > 0 ? WARN : undefined}>{REPOS.missing(formatCount(names.missing))}</span>
            {unsure > 0 && ` · ${REPOS.unsure(formatCount(unsure))}`}
          </>
        )}
      </p>
      <ul className="space-y-0.5">
        {shown.map((row) => (
          <li key={`${row.name} ${row.itemId} ${row.line}`} className="flex flex-wrap items-baseline gap-x-3 text-xs">
            <span className="font-mono">{row.name}</span>
            <Where row={row} viewing={viewing} />
            {ready && <Mark inDocs={row.inDocs} />}
          </li>
        ))}
      </ul>
      {names.rows.length > FEW && (
        <button
          type="button"
          aria-expanded={all}
          aria-label={all ? REPOS.foldLabel(what) : REPOS.moreLabel(what, formatCount(names.rows.length - FEW))}
          className={cn('text-xs font-medium underline-offset-4 hover:underline', LINK_TONE)}
          onClick={() => setAll(!all)}
        >
          {all ? REPOS.fold : REPOS.more(formatCount(names.rows.length - FEW))}
        </button>
      )}
      {all && names.total > names.rows.length && <Note>{REPOS.cut(formatCount(names.rows.length))}</Note>}
    </div>
  )
}

function Where({ row, viewing }: { row: ProjectRepoNames['rows'][number]; viewing: boolean }) {
  const at = row.line === null ? row.path : `${row.path}:${row.line}`
  if (!viewing) return <span className="font-mono text-muted-foreground">{at}</span>
  return (
    <TextLink to={itemPath(row.itemId, row.line ?? undefined)} className="font-mono font-normal text-muted-foreground">
      {at}
    </TextLink>
  )
}

function Mark({ inDocs }: { inDocs: NameInDocs }) {
  // 문서에 있는 것은 평소의 상태라 따로 적지 않는다.
  if (inDocs === 'yes') return null
  return <span className={inDocs === 'no' ? WARN : 'text-muted-foreground'}>{REPOS.mark[inDocs]}</span>
}

function Copies({ fact, copies }: { fact: ProjectRepoRow; copies: NonNullable<ProjectRepoRow['copies']> }) {
  return (
    <div className="space-y-1" data-testid="project-repo-copies">
      <ul className="space-y-1">
        {copies.map((one) => (
          <li key={one.id}>
            {one.label} <span className="font-mono text-xs text-muted-foreground">{placeText(one.location)}</span>
            {` · ${one.lastCommitAt === null ? T.noCommit : REPOS.copyCommit(formatWhen(one.lastCommitAt))}`}
            {one.linked && ` · ${REPOS.copyLinked}`}
          </li>
        ))}
      </ul>
      {hasNewerCopy(fact, copies) && <p className={WARN}>{PROJECTS.copies.older}</p>}
    </div>
  )
}

/** 다시 받기. 이 저장소의 자리만, 보고 있는 프로젝트와 상관없이 이 프로젝트로 받는다 */
function ReceiveAgain({ detail, name, source }: { detail: ProjectDetail; name: string; source: NonNullable<ProjectRepoRow['source']> }) {
  const client = useQueryClient()
  const status = useServerStatus()
  /** 결과 글의 자리. 누른 단추가 사라져도 초점이 남도록 늘 그려 두고, 누를 때 초점을 옮긴다 */
  const said = useRef<HTMLSpanElement>(null)
  const send = useMutation({
    mutationFn: () => inProject(detail.project.isDefault ? null : detail.project.id, () => receiveSource(source.id, source.scope === null ? {} : { scope: source.scope })),
    // 실패해도(409 등) 상태는 다시 받는다 — 이미 받는 중이면 그 묶음의 링크를 보인다.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: sourceKeys.all })
      void client.invalidateQueries({ queryKey: realKeys.status })
    },
  })
  const batchId = send.data?.batchId
  const started = useStartedBatches(batchId === undefined ? [] : [batchId])
  const mine = batchId === undefined ? null : started(batchId)
  const other = status.data?.batches.find((batch) => batch.sourceId === source.id && isMoving(batch))
  const receiving = mine !== null && mine.state !== 'done' && mine.state !== 'reverted' ? batchId : other?.batchId
  const busy = send.isPending || receiving !== undefined
  const text = mine?.state === 'stalled' ? REPOS.stalled : busy ? REPOS.receiving : mine?.state === 'done' ? REPOS.received(formatCount(mine.fresh)) : ''

  return (
    <div className="mt-1 space-y-1.5" data-testid="project-repo-again">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {!busy && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={REPOS.againLabel(name)}
            onClick={() => {
              said.current?.focus()
              send.mutate()
            }}
          >
            {REPOS.again}
          </Button>
        )}
        <span ref={said} role="status" tabIndex={-1} className="outline-none">
          {text}
        </span>
        {receiving !== undefined && <TextLink to={batchPath(receiving)} className={LINK_TONE}>{REPOS.toBatch}</TextLink>}
      </div>
      {!busy && <Note>{REPOS.againNote}</Note>}
      {send.isError && <ErrorNote error={send.error} />}
    </div>
  )
}
