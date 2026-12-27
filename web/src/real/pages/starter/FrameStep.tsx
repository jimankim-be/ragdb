import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { PrimaryLink } from '../../guide/links'
import { useSurveyRepos, type SurveyRepoRow } from '../../api/starter'
import { copiesOf, hasNewerCopy } from '../../lib/repo-copies'
import { placeText } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { shortPlace } from '../../project/repos-text'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS } from '../../screens'
import { STEP_FOCUS } from '../../starter/focus'
import { FRAME, commitDay, dotted } from '../../starter/frame-text'
import { STARTER_MAX_REPOS, STARTER_MAX_SOURCES, STARTER_MAX_TAKE, sameTake, saveDraft, type StarterDraft } from '../../starter/memory'
import { pickedRows, totalOf, type useFrame } from '../../starter/queries'
import { reachOf, reachWords, seedOf, type Reach } from '../../starter/reach'
import { STARTER, STARTER_MANY } from '../../starter/text'
import { SurveyPicker } from './SurveyPicker'

/** 보이는 줄이 이보다 많으면 찾기 칸을 보인다 */
const FIND_FROM = 8
/** 받아 둔 것이 이 수 이하이면 닿지 않는 것도 처음부터 모두 보인다 */
const SHOW_ALL_UPTO = 5
/** '있는 곳' 칸에 한 줄로 들어가는 글자 수 */
const PLACE_MAX = 30

function toggled(list: readonly string[], id: string, on: boolean): string[] {
  return on ? [...list.filter((one) => one !== id), id] : list.filter((one) => one !== id)
}

/** 줄이면서도 보일 것인가: 닿았거나, 골랐거나, 여기서 체크를 풀었거나(잘못 푼 것을 바로 되돌리게) */
interface Near {
  reach: Reach | null
  picked: boolean
  eased: boolean
}
const near = (row: Near) => row.reach !== null || row.picked || row.eased

/** 보일 것을 위로. 그 안의 차례는 그대로 둔다 */
function reachedFirst<T extends Near>(rows: readonly T[]): T[] {
  const up = near
  return [...rows.filter(up), ...rows.filter((row) => !up(row))]
}

function whyOf(row: { reach: Reach | null; picked: boolean }, extra: string | null = null): string {
  const words = row.reach === null || row.reach.words.length === 0 ? null : FRAME.whyWords(...row.reach.words)
  const group = row.reach === null || row.reach.group === null ? null : FRAME.whyGroup(row.reach.group)
  return dotted([words, group, words === null && group === null && row.picked ? FRAME.whyMine : null, extra])
}

/**
 * 걸음 2 · 뼈대 — 통째로 이 프로젝트의 것인 저장소와 폴더(수집 경로의 저장소 밖 자료)를 체크한다.
 * 이름이 닿는 받아 둔 저장소와 폴더만 미리 체크하고, 사용자가 손댄 뒤에는 저절로 바꾸지 않는다.
 * 아직 받지 않은 저장소는 고르기만 한다. 받기는 묶기를 누른 뒤에 시작한다.
 */
export function FrameStep({
  draft,
  name,
  frame,
  multi = false,
  takeLost = 0,
}: {
  draft: StarterDraft
  /** 프로젝트 이름(만든 뒤에는 목록에서 읽은 것). 모르면 null */
  name: string | null
  frame: ReturnType<typeof useFrame>
  /** 기본 말고 다른 프로젝트가 있는가(있을 때만 범위의 주의를 보인다) */
  multi?: boolean
  /** 다시 살펴봐서 고른 것에서 빠진 받을 저장소의 수 */
  takeLost?: number
}) {
  const [find, setFind] = useState('')
  const [all, setAll] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const [surveyId, setSurveyId] = useState<string | null>(null)
  /** 이 걸음에 있는 동안 체크를 푼 줄 */
  const [eased, setEased] = useState<readonly string[]>([])
  const survey = useSurveyRepos()
  const made = draft.projectId !== null
  const { repos, repoCounts, sourceCounts, repoRows, sourceRows } = frame
  const surveyRepos = survey.data?.repos ?? []

  const words = reachWords(name ?? '')
  // 이름의 말과 저장소 이름의 말이 다를 수 있어(대출 · loan), 손댄 뒤에는 처음 고른 저장소에서도 단서를 뽑는다.
  const first = draft.touched ? repoRows?.find((row) => row.repo.id === draft.repoIds[0])?.repo : undefined
  const seed = first === undefined ? null : seedOf(first)

  const repoLines = reachedFirst(
    (repoRows ?? []).map((row) => {
      const linked = draft.done.repoIds.includes(row.repo.id)
      const name = row.repo.label ?? row.repo.name
      const reach = reachOf(words, row.repo.id === first?.id ? null : seed, { name, remoteUrl: row.repo.remoteUrl })
      // 같은 저장소의 더 새것을 받아 두었으면 이름이 닿아도 프로그램이 고르지 않는다. 문서와 코드가 두 벌 들어간다.
      const older = hasNewerCopy(row.repo, copiesOf(row.repo, (repoRows ?? []).filter((one) => one.count !== 0).map((one) => one.repo)))
      return { ...row, name, linked, older, picked: linked || draft.repoIds.includes(row.repo.id), eased: eased.includes(row.repo.id), reach }
    }),
  )
  const sourceLines = reachedFirst(
    (sourceRows ?? []).map((row) => {
      const linked = draft.done.sourceIds.includes(row.id)
      return { ...row, linked, picked: linked || draft.sourceIds.includes(row.id), eased: eased.includes(row.id), reach: reachOf(words, seed, { name: row.name }) }
    }),
  )
  const surveyLines = reachedFirst(
    surveyRepos.map((row) => ({ ...row, picked: draft.take.some((one) => sameTake(one, row)), eased: eased.includes(`${row.surveyId}-${row.seq}`), reach: reachOf(words, seed, { name: row.name }) })),
  )

  // 미리 체크: 손대기 전까지만, 받아 둔 것만. 이름을 고치고 돌아오면 다시 셈한다.
  const ready = repoRows !== null && sourceRows !== null && !repoCounts.isPending
  useEffect(() => {
    if (made || draft.touched || !ready) return
    const repoIds = repoLines.filter((row) => row.reach !== null && row.count !== 0 && !row.older).map((row) => row.repo.id).slice(0, STARTER_MAX_REPOS)
    const sourceIds = sourceLines.filter((row) => row.reach !== null).map((row) => row.id).slice(0, STARTER_MAX_SOURCES)
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id))
    if (!same(repoIds, draft.repoIds) || !same(sourceIds, draft.sourceIds)) saveDraft({ repoIds, sourceIds })
  })

  // 체크하면 닿는 줄이 위로 올라오며 누른 줄의 자리가 바뀔 수 있다. 초점을 그 상자에 둔다.
  const pickedLine = useRef<HTMLParagraphElement>(null)
  const pressed = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    const box = pressed.current
    pressed.current = null
    if (box !== null && box.isConnected && document.activeElement === document.body) box.focus()
  })
  const change = (box: HTMLInputElement, patch: Partial<StarterDraft>) => {
    pressed.current = box
    const id = box.closest('tr')?.dataset.id
    if (!box.checked && id !== undefined) setEased((now) => (now.includes(id) ? now : [...now, id]))
    saveDraft({ ...patch, touched: true })
  }

  // 앞서 묶으면서 받기로 넘긴 것(되돌린 뒤 다시 들어온 초안). 목록에는 없지만 다시 묶으면 함께 이어진다.
  const retake = draft.run === null || !survey.isSuccess || survey.isFetching ? [] : draft.take.filter((one) => !surveyRepos.some((row) => sameTake(row, one)))
  const picked = pickedRows(draft, repoRows ?? [], sourceRows ?? [])
  const pickedCount = draft.repoIds.length + draft.sourceIds.length + draft.take.length
  const total = totalOf(picked)
  // 기억이 담는 수에 닿으면 더 고르지 못하게 하고 까닭을 적는다(말없이 잘려 체크가 켜지지 않는 일이 없게).
  const repoFull = draft.repoIds.length >= STARTER_MAX_REPOS
  const sourceFull = draft.sourceIds.length >= STARTER_MAX_SOURCES
  const takeFull = draft.take.length >= STARTER_MAX_TAKE
  const receivedAll = repoLines.length + sourceLines.length

  // 닿는 저장소가 없으면 안내 글 곁의 단추 하나만 둔다.
  const noneReached = !all && repoLines.length > 0 && receivedAll > SHOW_ALL_UPTO && !repoLines.some(near)

  const head = (
    <>
      <h2 {...STEP_FOCUS} className="sr-only">
        {STARTER.frame2.title}
      </h2>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-sm">
        <p className="min-w-0 flex-1 basis-80">
          {FRAME.effect} {!made && !draft.touched && <span className="text-muted-foreground">{FRAME.prechecked}</span>}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {survey.data !== null && !survey.isError && (
            <LinkButton
              testId="starter-survey-open"
              onClick={() => {
                setSurveyId(null)
                setBrowsing(true)
              }}
            >
              {FRAME.survey.open}
            </LinkButton>
          )}
          {(all || (hiddenAny() && !noneReached)) && (
            <LinkButton testId="starter-show-all" onClick={() => showAll(!all)}>
              {all ? FRAME.showReached : FRAME.showAll}
            </LinkButton>
          )}
        </div>
      </div>
      {multi && <Note>{FRAME.scopeNote}</Note>}
      {browsing && <SurveyPicker surveyId={surveyId} onStart={setSurveyId} onClose={() => setBrowsing(false)} />}
      {takeLost > 0 && (
        <p role="status" className="text-sm" data-testid="starter-take-lost">
          {FRAME.takeLost(formatCount(takeLost))}
        </p>
      )}
    </>
  )

  function showAll(on: boolean) {
    setAll(on)
    if (!on) setFind('')
  }
  function hiddenAny(): boolean {
    const far = (row: Near) => !near(row)
    return (receivedAll > SHOW_ALL_UPTO && (repoLines.some(far) || sourceLines.some(far))) || surveyLines.some(far)
  }

  const nothingReceived = repoRows !== null && sourceRows !== null && receivedAll === 0
  if (nothingReceived && surveyRepos.length === 0 && draft.take.length === 0) {
    return (
      <section className="space-y-3" data-testid="starter-frame">
        {head}
        {survey.isError && <ErrorNote error={survey.error} />}
        <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="starter-frame-empty">
          <p>{STARTER.frame2.empty}</p>
          <PrimaryLink to={REAL_PATHS.drop} testId="starter-to-add">
            {STARTER.card.toAdd}
          </PrimaryLink>
        </div>
        {!made && <BackToName />}
      </section>
    )
  }

  const needle = find.trim().toLowerCase()
  const found = (name: string, where: string) => needle === '' || name.toLowerCase().includes(needle) || placeText(where).toLowerCase().includes(placeText(needle))
  const receivedOpen = all || receivedAll <= SHOW_ALL_UPTO
  const shownRepos = repoLines.filter((row) => (receivedOpen || near(row)) && (found(row.name, row.repo.location) || found(row.name, row.repo.remoteUrl ?? '')))
  const shownSources = sourceLines.filter((row) => (receivedOpen || near(row)) && found(row.name, ''))
  const shownSurvey = surveyLines.filter((row) => (all || near(row)) && found(row.name, row.location))
  const allCount = receivedAll + surveyLines.length

  const canPick = <T extends { reach: Reach | null; picked: boolean }>(rows: readonly T[]) => rows.filter((row) => row.reach !== null && !row.picked)
  const moreRepos = canPick(repoLines).filter((row) => row.count !== 0 && !row.older)
  const moreSources = canPick(sourceLines)
  const more = moreRepos.length + moreSources.length
  const countLine = (rows: readonly { reach: Reach | null }[]) =>
    FRAME.groupCount(formatCount(rows.filter((row) => row.reach !== null).length), formatCount(rows.length), rows.every((row) => row.reach === null || row.reach.words.length > 0))

  return (
    <section className="space-y-3" data-testid="starter-frame">
      {head}

      {(all || (draft.touched && more > 0)) && (
        <div className="flex flex-wrap items-center gap-3">
          {all && allCount > FIND_FROM && (
            <>
              <input
                type="search"
                aria-label={STARTER.frame2.findRepo}
                placeholder={STARTER.frame2.findRepo}
                value={find}
                onChange={(event) => setFind(event.target.value)}
                className="h-8 w-56 rounded-md border bg-background px-2 text-sm"
              />
              <Note>{STARTER.frame2.shown(formatCount(allCount), formatCount(shownRepos.length + shownSources.length + shownSurvey.length))}</Note>
            </>
          )}
          {draft.touched && more > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="starter-pick-reached"
              onClick={() => {
                // 누른 단추가 사라진다. 바뀐 수가 적힌 줄로 초점을 옮긴다.
                pickedLine.current?.focus()
                saveDraft({
                  repoIds: [...draft.repoIds, ...moreRepos.map((row) => row.repo.id)],
                  sourceIds: [...draft.sourceIds, ...moreSources.map((row) => row.id)],
                  touched: true,
                })
              }}
            >
              {FRAME.pickReached(formatCount(more))}
            </Button>
          )}
        </div>
      )}

      {repos.isError && repoRows === null && <ErrorNote error={repos.error} />}
      {repoCounts.isError && <ErrorNote error={repoCounts.error} />}
      {sourceCounts.isError && sourceRows === null && <ErrorNote error={sourceCounts.error} />}
      {survey.isError && <ErrorNote error={survey.error} />}
      {(repos.isPending || sourceCounts.isPending) && <Loading />}
      {repoRows !== null && repoRows.length === 0 && (
        <p className="text-sm" data-testid="starter-no-repos">
          {STARTER.frame2.noRepos} <TextLink to={REAL_PATHS.drop} className={LINK_TONE}>{STARTER.frame2.moreLink}</TextLink>
        </p>
      )}
      {noneReached && (
        <p className="flex flex-wrap items-center gap-3 text-sm" data-testid="starter-none-reached">
          {FRAME.noneReached}
          <Button type="button" variant="outline" size="sm" onClick={() => showAll(true)}>
            {FRAME.showAll}
          </Button>
        </p>
      )}

      <table className="w-full table-fixed text-sm" data-testid="starter-frame-table">
        <colgroup>
          <col className="w-8" />
          <col />
          <col className="hidden w-60 lg:table-column" />
          <col className="hidden w-24 lg:table-column" />
          <col className="w-16" />
          <col className="w-32 lg:w-60" />
        </colgroup>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1.5" />
            <th className="px-2 py-1.5 font-medium">{FRAME.colName}</th>
            <th className="hidden px-2 py-1.5 font-medium lg:table-cell">{FRAME.colWhere}</th>
            <th className="hidden px-2 py-1.5 font-medium lg:table-cell">{FRAME.colCommit}</th>
            <th className="px-2 py-1.5 text-right font-medium">{FRAME.colFiles}</th>
            <th className="px-2 py-1.5 font-medium">{FRAME.colWhy}</th>
          </tr>
        </thead>

        {repoLines.length > 0 && (
          <tbody data-testid="starter-repos">
            <GroupRow title={FRAME.reposGroup} count={countLine(repoLines)} />
            {shownRepos.map((row) => {
              const empty = row.count === 0
              const copies = copiesOf(row.repo, repos.data?.repos ?? [])
              return (
                <Line
                  key={row.repo.id}
                  id={row.repo.id}
                  testId="starter-repo"
                  boxLabel={STARTER.frame2.checkRepo(row.name)}
                  name={row.name}
                  mono
                  where={row.repo.location}
                  commit={commitDay(row.repo.lastCommitAt)}
                  files={row.count === null ? FRAME.filesUnknown : formatCount(row.count)}
                  why={row.linked ? STARTER.frame2.alreadyLinked : empty ? FRAME.whyEmpty : whyOf(row)}
                  checked={row.picked}
                  disabled={row.linked || ((empty || repoFull) && !row.picked)}
                  onChange={(box) => change(box, { repoIds: toggled(draft.repoIds, row.repo.id, box.checked) })}
                >
                  {copies.length > 0 && (
                    <span className="block text-xs break-words text-muted-foreground" data-testid="starter-repo-copies">
                      {PROJECTS.copies.same(copies.map((one) => one.label ?? one.name).join(', '))}
                      {hasNewerCopy(row.repo, copies) && ` · ${PROJECTS.copies.older}`}
                    </span>
                  )}
                </Line>
              )
            })}
          </tbody>
        )}

        {surveyLines.length > 0 && (
          <tbody data-testid="starter-survey-repos">
            <GroupRow title={FRAME.surveyGroup} count={countLine(surveyLines)} />
            {shownSurvey.map((row) => (
              <Line
                key={`${row.surveyId}:${row.seq}`}
                id={`${row.surveyId}-${row.seq}`}
                testId="starter-survey-repo"
                boxLabel={FRAME.checkSurvey(row.name)}
                name={row.name}
                mono
                where={row.location}
                commit="—"
                files="—"
                why={whyOf(row, FRAME.whyReceive)}
                checked={row.picked}
                disabled={takeFull && !row.picked}
                onChange={(box) => change(box, { take: takeWith(draft, row, box.checked) })}
              />
            ))}
          </tbody>
        )}

        {sourceLines.length > 0 && (
          <tbody data-testid="starter-sources">
            <GroupRow title={FRAME.sourcesGroup} count={countLine(sourceLines)} note={FRAME.folderNote} />
            {shownSources.map((row) => (
              <Line
                key={row.id}
                id={row.id}
                testId="starter-source"
                boxLabel={STARTER.frame2.checkSource(row.name)}
                name={row.name}
                where={FRAME.received}
                commit=""
                files={formatCount(row.count)}
                why={row.linked ? STARTER.frame2.alreadyLinked : whyOf(row)}
                checked={row.picked}
                disabled={row.linked || (sourceFull && !row.picked)}
                onChange={(box) => change(box, { sourceIds: toggled(draft.sourceIds, row.id, box.checked) })}
              />
            ))}
          </tbody>
        )}
      </table>
      {retake.length > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-sm" data-testid="starter-retake">
          {FRAME.bindRetake(formatCount(retake.length))}
          <Button type="button" variant="outline" size="sm" onClick={() => saveDraft({ take: draft.take.filter((one) => !retake.includes(one)) })}>
            {FRAME.dropRetake}
          </Button>
        </p>
      )}
      {survey.data?.truncated === true && <Note>{FRAME.surveyTruncated}</Note>}

      {total !== null && total >= STARTER_MANY && <Note>{STARTER.frame2.many}</Note>}
      {(repoFull || sourceFull) && (
        <p className="text-sm" data-testid="starter-max">
          {STARTER.frame2.maxPicks(formatCount(STARTER_MAX_REPOS), formatCount(STARTER_MAX_SOURCES))}
        </p>
      )}
      {takeFull && <p className="text-sm">{FRAME.takeMax(formatCount(STARTER_MAX_TAKE))}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <p ref={pickedLine} tabIndex={-1} role="status" className="text-sm text-muted-foreground outline-none" data-testid="starter-picked">
            {FRAME.picked(
              formatCount(draft.repoIds.length),
              draft.take.length === 0 ? null : formatCount(draft.take.length),
              formatCount(draft.sourceIds.length),
              total === null ? null : formatCount(total),
            )}
          </p>
          {pickedCount === 0 && (
            <p className="text-xs text-muted-foreground" data-testid="starter-none">
              {STARTER.frame2.none}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {!made && <BackToName />}
          <Button type="button" disabled={pickedCount === 0} onClick={() => saveDraft({ step: 'scatter' })} data-testid="starter-frame-next">
            {FRAME.next}
          </Button>
        </div>
      </div>
    </section>
  )
}

function takeWith(draft: StarterDraft, row: SurveyRepoRow, on: boolean): StarterDraft['take'] {
  const rest = draft.take.filter((one) => !sameTake(one, row))
  return on ? [...rest, { surveyId: row.surveyId, seq: row.seq }] : rest
}

function BackToName() {
  return (
    <Button type="button" variant="outline" onClick={() => saveDraft({ step: 'name' })}>
      {FRAME.back}
    </Button>
  )
}

function LinkButton({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} className={cn('font-medium underline-offset-4 hover:underline', LINK_TONE)}>
      {children}
    </button>
  )
}

function GroupRow({ title, count, note }: { title: string; count: string; note?: string }) {
  return (
    <tr className="border-y bg-muted/40">
      <th colSpan={4} scope="rowgroup" className="px-2 py-1.5 text-left font-normal" data-testid="starter-group">
        <span className="font-semibold">{title}</span> · {count}
        {note !== undefined && <span className="text-xs text-muted-foreground"> — {note}</span>}
      </th>
      {/* 넓을 때만 보이는 두 칸의 몫. 늘 6칸으로 묶으면 좁을 때 없는 칸이 생겨 이름 칸이 눌린다. */}
      <td colSpan={2} className="hidden lg:table-cell" />
    </tr>
  )
}

function Line({
  id,
  testId,
  boxLabel,
  name,
  mono = false,
  where,
  commit,
  files,
  why,
  checked,
  disabled,
  onChange,
  children,
}: {
  id: string
  testId: string
  boxLabel: string
  name: string
  mono?: boolean
  where: string
  commit: string
  files: string
  why: string
  checked: boolean
  disabled: boolean
  onChange: (box: HTMLInputElement) => void
  children?: ReactNode
}) {
  // 상자의 이름은 짧게 두고, 있는 곳(같은 이름을 가리는 것) · 파일 수 · 까닭은 설명으로 잇는다.
  const at = `starter-line-${id}`
  return (
    <tr className="border-b align-top" data-testid={testId} data-id={id}>
      <td className="py-2 pl-2">
        <input
          id={at}
          type="checkbox"
          className="mt-0.5 block size-4"
          aria-label={boxLabel}
          aria-describedby={`${at}-where ${at}-files ${at}-why`}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target)}
        />
      </td>
      <td className="px-2 py-2">
        <label htmlFor={at} className={mono ? 'font-mono text-xs break-all' : 'break-words'}>
          {name}
        </label>
        <span className="block text-xs break-all text-muted-foreground lg:hidden">{placeText(where)}</span>
        {children}
      </td>
      <td id={`${at}-where`} title={mono ? placeText(where) : undefined} className={cn('hidden px-2 py-2 lg:table-cell', mono && 'font-mono text-xs leading-5 whitespace-nowrap')}>
        {mono ? shortPlace(where, PLACE_MAX) : where}
      </td>
      <td className="hidden px-2 py-2 lg:table-cell">{commit}</td>
      <td id={`${at}-files`} className="px-2 py-2 text-right tabular-nums">
        {files}
      </td>
      <td id={`${at}-why`} className="px-2 py-2 break-words">
        {why}
      </td>
    </tr>
  )
}
