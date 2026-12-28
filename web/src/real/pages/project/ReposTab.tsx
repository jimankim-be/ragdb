import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useSearchParams } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { linkWhole, useProjectRepos, useUnlinkFromProject, type ProjectDetail, type ProjectRepoRow } from '../../api/projects'
import { formatWhen, placeText } from '../../lib/text'
import { ErrorNote, Note } from '../../parts'
import { REPOS, dayOf, shortPlace } from '../../project/repos-text'
import { PROJECTS } from '../../project/text'
import { itemsPath } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { forgetLinkedInDraft } from '../../starter/memory'
import { AddContents } from './AddContents'
import { DidLine, type Did } from './DidLine'
import { FreshFiles } from './FreshFiles'
import { GoLink } from './GoLink'
import { RepoSheet } from './RepoSheet'
import { RepoSiblings } from './RepoSiblings'
import { didUnlinkWhole } from './did'
import { ADD_REPO_BUTTON } from './go'
import { LatestContext, useLatest, useLatestValue } from './latest'
import { SHEET } from '../../lib/tone'

const T = PROJECTS.repos
type LinkedRepo = ProjectDetail['repos'][number]

/** 고른 저장소의 번호가 남는 자리(?repo=) */
const REPO_PARAM = 'repo'
/** 이보다 많으면 표 안에서 넘긴다 — 표 아래의 한 장이 고른 줄에서 멀어지지 않게 */
const LONG_FROM = 12
/** 좁아지면 있는 곳, 주로, API 주소 차례로 숨긴다. 숨긴 것은 아래의 한 장에 있다 */
const HIDE = { place: 'hidden @3xl:table-cell', language: 'hidden @xl:table-cell', apis: 'hidden @lg:table-cell' } as const

/**
 * 저장소 탭 — 표와, 그 아래의 저장소 한 장(오른쪽에 같은 그룹의 저장소). 줄은 프로젝트 요약(ProjectDetail)이 정하고 저장소 조회가 나머지 칸을 채운다.
 * 저장소 조회가 실패해도 이름 · 수 · 저장소째 빼기는 남는다.
 */
export function ReposTab(props: { detail: ProjectDetail; viewing: boolean }) {
  const latest = useLatestValue()
  return (
    <LatestContext value={latest}>
      <Repos {...props} />
    </LatestContext>
  )
}

function Repos({ detail, viewing }: { detail: ProjectDetail; viewing: boolean }) {
  const latest = useLatest()
  const facts = useProjectRepos(detail.project.id)
  const unlink = useUnlinkFromProject()
  const [params, setParams] = useSearchParams()
  const param = params.get(REPO_PARAM)
  const [chosen, setChosen] = useState<string | null>(param)
  // 주소가 바뀌어 들어오면(링크) 그것을 고른다. 번호가 주소에서 빠지기만 했으면 고른 것을 그대로 둔다.
  const [seenParam, setSeenParam] = useState(param)
  if (param !== seenParam) {
    setSeenParam(param)
    if (param !== null) setChosen(param)
  }
  // 고른 것을 주소에 남긴다. 뒤로 가기에 쌓지 않고, 저장소 더하기의 펼침(?add=)은 그대로 둔다.
  useEffect(() => {
    if (chosen === null || chosen === param) return
    const next = new URLSearchParams(params)
    next.set(REPO_PARAM, chosen)
    setParams(next, { replace: true })
  }, [chosen, param, params, setParams])
  const [asking, setAsking] = useState<string | null>(null)
  /** 뺀 결과와 그것을 적을 한 장(남은 저장소가 없으면 null — 표 아래에 적는다) */
  const [done, setDone] = useState<{ did: Did; at: string | null } | null>(null)
  /** 빼는 중이거나 막 뺀 저장소. 목록이 새로 올 때까지 그 이름을 묻지 않는다 */
  const [leaving, setLeaving] = useState<string | null>(null)
  if (leaving !== null && !unlink.isPending && !detail.repos.some((repo) => repo.id === leaving)) setLeaving(null)
  const { touch, focusIt, rest } = useTouchedFocus()
  const factOf = (id: string) => facts.data?.repos.find((one) => one.id === id)
  const failed = facts.data === undefined && facts.isError
  // 이름이 같은 저장소가 또 있으면 수집 경로 안의 길까지 붙은 이름이 온다.
  const nameOf = (repo: LinkedRepo) => factOf(repo.id)?.label ?? repo.name
  // 고르지 않았거나 고른 것이 빠졌으면 맨 앞의 것을 보인다.
  const picked = detail.repos.find((repo) => repo.id === chosen) ?? detail.repos[0]

  const nameRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  // 저장소를 가리키는 링크로 들어왔으면 처음에도 그 줄이 보이게 한다.
  const moved = useRef(param !== null)
  // 고른 뒤에 한 장이 창 밖이면 보이는 데까지만 민다. 이름을 나중에 불러, 한 장이 창보다 길어도 누른 이름은 창에 남는다.
  useLayoutEffect(() => {
    if (!moved.current) return
    moved.current = false
    sheetRef.current?.scrollIntoView({ block: 'nearest' })
    nameRef.current?.scrollIntoView({ block: 'nearest' })
  }, [chosen])

  // 이름에서 위아래 · Home · End 로 다른 이름에 간다(고르기는 Enter). 저장소가 많아도 표를 빨리 지나갈 수 있다.
  const walk = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const names = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-repo-name]')]
    const at = names.indexOf(event.target as HTMLElement)
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: names.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    names[to]?.focus()
  }
  // 줄의 빈 곳을 눌러도 고른다. 줄 안의 단추 · 결과 글을 누르거나 글자를 끌어 고른 것은 아니다.
  const pickRow = (event: MouseEvent<HTMLTableRowElement>, id: string) => {
    if (id === picked?.id || (event.target as HTMLElement).closest('button, a, input, [role=status], [role=alert]') !== null) return
    if ((window.getSelection()?.toString() ?? '') !== '') return
    choose(id)
  }

  // 다른 저장소를 고르면 열어 둔 물음과 앞의 결과 줄은 닫는다. 초점은 누른 이름에 그대로 둔다.
  const choose = (id: string) => {
    rest()
    setAsking(null)
    setDone(null)
    moved.current = id !== chosen
    setChosen(id)
  }

  // 기다리는 사이 다른 탭으로 옮겨도 하다 만 틀의 줄은 비운다(mutate 의 onSuccess 는 화면이 사라지면 불리지 않는다).
  const take = async (repo: LinkedRepo) => {
    setLeaving(repo.id)
    try {
      const answer = await unlink.mutateAsync({ projectId: detail.project.id, pick: { repoId: repo.id } })
      // 하다 만 틀이 이 프로젝트의 것이면 '이미 이었습니다'로 적어 둔 줄을 비운다(틀이 그 저장소를 건너뛰지 않게).
      forgetLinkedInDraft(detail.project.id)
      setAsking(null)
      // 뺀 줄은 곧 사라진다. 그 자리의 다음 저장소를 이어서 보인다(맨 앞으로 돌아가지 않게).
      const at = detail.repos.findIndex((one) => one.id === repo.id)
      const next = detail.repos[at + 1] ?? detail.repos[at - 1]
      setChosen((now) => (now === null || now === repo.id ? (next?.id ?? null) : now))
      setDone({ did: didUnlinkWhole(detail.project.id, answer, T.done(nameOf(repo), formatCount(answer.changed))), at: next?.id ?? null })
    } catch {
      setLeaving(null)
      // 까닭은 unlink.error 로 그린다.
    }
  }

  // 결과 줄은 단추 뒤에 둔다. 둘이 함께 나타날 때 초점을 결과 줄이 받는다.
  const doneLine = done !== null && latest.mine && <DidLine key={done.did.key} projectId={detail.project.id} did={done.did} focusIt={focusIt} testId="project-repo-done" />
  const sheet = picked !== undefined && (
    <RepoSheet box={sheetRef} detail={detail} viewing={viewing} repo={picked} name={nameOf(picked)} fact={factOf(picked.id)} gone={leaving === picked.id}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <GoLink detail={detail} viewing={viewing} to={itemsPath({ repoId: picked.id })} text={T.files} switchText={T.filesSwitch} />
        {!detail.project.isDefault && asking !== picked.id && (
          <Button
            ref={focusIt}
            type="button"
            variant="outline"
            size="sm"
            aria-label={T.unlinkLabel(nameOf(picked))}
            disabled={unlink.isPending}
            onClick={() => {
              touch()
              latest.claim()
              setDone(null)
              unlink.reset()
              setAsking(picked.id)
            }}
          >
            {T.unlink}
          </Button>
        )}
      </div>
      {asking === picked.id && (
        <div ref={focusIt} tabIndex={-1} role="group" aria-label={T.unlinkLabel(nameOf(picked))} className="space-y-2 rounded-md border bg-card p-2 text-sm outline-none" data-testid="project-repo-ask">
          <p>{T.ask(nameOf(picked), formatCount(picked.items))}</p>
          {unlink.isError && <ErrorNote error={unlink.error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={unlink.isPending} onClick={() => void take(picked)}>
              {PROJECTS.confirm.yes}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(null)}>
              {PROJECTS.confirm.no}
            </Button>
          </div>
        </div>
      )}
      {done?.at === picked.id && doneLine}
    </RepoSheet>
  )

  return (
    <div className="space-y-5" data-testid="project-repos">
      {!detail.project.isDefault && (
        // 여는 단추는 화면의 머리에 있다. 펼친 것도 결과도 없으면 자리를 차지하지 않는다.
        <div className="has-[>div:empty]:hidden">
          <AddContents projectId={detail.project.id} kind="repo" opener={ADD_REPO_BUTTON} />
        </div>
      )}
      {failed && (
        <div className="space-y-2" data-testid="project-repos-failed">
          <p className="text-sm">{T.failed}</p>
          <ErrorNote error={facts.error} />
        </div>
      )}
      {detail.repos.length === 0 ? (
        <p className="text-sm">{T.none}</p>
      ) : (
        <div className="space-y-2">
          <div className={cn('@container', SHEET, detail.repos.length > LONG_FROM && '[&>div]:max-h-[26rem] [&>div]:overflow-y-auto')}>
            <Table>
              <TableHeader className={detail.repos.length > LONG_FROM ? 'sticky top-0 z-10 bg-card' : undefined}>
                <TableRow>
                  <TableHead>{T.title}</TableHead>
                  {failed ? (
                    <TableHead className="text-right">{T.colItems}</TableHead>
                  ) : (
                    <>
                      <TableHead className={HIDE.place}>{REPOS.colPlace}</TableHead>
                      <TableHead className="break-keep whitespace-normal">{REPOS.colBranch}</TableHead>
                      <TableHead className={HIDE.language}>{REPOS.colLanguage}</TableHead>
                      <TableHead className="text-right">{T.colFiles}</TableHead>
                      <TableHead className={cn('text-right', HIDE.apis)}>{T.apis}</TableHead>
                      <TableHead className="text-right break-keep whitespace-normal">{REPOS.colDocs}</TableHead>
                      <TableHead className="text-right">{T.colDrift}</TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody aria-busy={facts.isPending} onKeyDown={walk}>
                {detail.repos.map((repo) => {
                  const on = repo.id === picked?.id
                  return (
                    <TableRow
                      key={repo.id}
                      data-state={on ? 'selected' : undefined}
                      data-testid="project-repo"
                      data-id={repo.id}
                      className={on ? 'data-[state=selected]:bg-accent' : 'cursor-pointer'}
                      onClick={(event) => pickRow(event, repo.id)}
                    >
                      <TableCell className={cn('min-w-24 whitespace-normal', on && 'shadow-[inset_3px_0_0_var(--primary)]')}>
                        <button
                          ref={on ? nameRef : undefined}
                          type="button"
                          data-repo-name=""
                          aria-current={on ? 'true' : undefined}
                          className={cn('text-left break-all hover:underline', on ? 'font-semibold' : 'font-medium')}
                          onClick={() => choose(repo.id)}
                        >
                          {nameOf(repo)}
                        </button>
                        {!detail.project.isDefault && (
                          <FreshFiles
                            projectId={detail.project.id}
                            files={factOf(repo.id)?.fresh ?? 0}
                            name={nameOf(repo)}
                            send={(runId) => linkWhole(detail.project.id, { repoId: repo.id }, { via: 'frame', runId, only: 'fresh' })}
                          />
                        )}
                      </TableCell>
                      {failed ? <TableCell className="text-right tabular-nums">{formatCount(repo.items)}</TableCell> : <FactCells fact={factOf(repo.id)} waiting={facts.isPending} />}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          {detail.repos.length > LONG_FROM && <Note>{REPOS.long(formatCount(detail.repos.length))}</Note>}
          {facts.data !== undefined && <Note>{facts.data.repos.some((one) => one.docs !== undefined) ? REPOS.note : T.driftNote}</Note>}
          {facts.data?.pending === true && <Note>{REPOS.pending}</Note>}
        </div>
      )}
      {detail.reposTruncated && <Note>{T.cut(formatCount(detail.repos.length))}</Note>}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {sheet}
        {!detail.project.isDefault && <RepoSiblings projectId={detail.project.id} siblings={facts.data?.siblings} />}
      </div>
      {/* 한 장의 단추보다 뒤에 둔다(초점을 이 줄이 받는다) */}
      {(picked === undefined || done?.at !== picked.id) && doneLine}
    </div>
  )
}

function FactCells({ fact, waiting }: { fact: ProjectRepoRow | undefined; waiting: boolean }) {
  if (fact === undefined) {
    return (
      <TableCell colSpan={7} className="text-muted-foreground">
        {waiting ? '…' : '—'}
      </TableCell>
    )
  }
  const when = formatWhen(fact.lastCommitAt)
  return (
    <>
      <TableCell className={cn('font-mono text-xs', HIDE.place)} title={placeText(fact.location)}>
        {shortPlace(fact.location)}
      </TableCell>
      <TableCell className="min-w-24 whitespace-normal" title={when === '' ? undefined : when}>
        {fact.branch ?? T.noBranch} · <span className="whitespace-nowrap">{when === '' ? T.noCommit : dayOf(when)}</span>
      </TableCell>
      <TableCell className={HIDE.language}>{fact.languages[0]?.name ?? '—'}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(fact.files)}</TableCell>
      <TableCell className={cn('text-right tabular-nums', HIDE.apis)}>{formatCount(fact.apis)}</TableCell>
      <TableCell className="text-right tabular-nums">{fact.docs === undefined ? '—' : formatCount(fact.docs)}</TableCell>
      <TableCell className="text-right tabular-nums">{formatCount(fact.driftDocs)}</TableCell>
    </>
  )
}
