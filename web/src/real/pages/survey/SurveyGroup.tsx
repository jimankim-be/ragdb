import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useStartedBatches } from '../../api/hooks'
import { usePlaces, useEstimates, useSelectionBusy, useSurveys } from '../../api/survey'
import { StepBand } from '../../guide/StepBand'
import { BAND, MULTI } from '../../guide/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Note, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { Finished } from './Finished'
import { GroupRow } from './GroupRow'
import { ReceiveInto } from './ReceiveInto'
import { allFinished } from './text'
import { clearWalk, setRowClosed, setRowSurvey, useWalk, type WalkMemory } from './walk-memory'
import {
  closedKeysOf,
  isActive,
  phaseOf,
  rowStateOf,
  rowSumOf,
  totalOf,
  type Phase,
  type RowView,
  type SurveyLook,
  type Total,
} from './walk-model'
import { useWalkReceive } from './walk-receive'
import { useWalkRunner } from './walk-runner'

function Frame({
  phase,
  band,
  count,
  children,
}: {
  phase: Phase
  band: React.ReactNode
  /** 묶음에 든 곳의 수. 하나뿐이면 제목이 '여러 곳'이라고 하지 않는다 */
  count: number
  children: React.ReactNode
}) {
  const title = count === 1 ? MULTI.titleOne : MULTI.title
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6" data-testid="real-survey-group" data-phase={phase}>
      <p className="text-xs text-muted-foreground">
        <TextLink to={REAL_PATHS.drop}>넣기</TextLink> › {title}
      </p>
      <h1 className="text-xl font-semibold" data-testid="group-title">
        {title}
      </h1>
      {band}
      {children}
    </div>
  )
}

/**
 * 여러 곳 살펴보기 — 넣기에서 체크한 곳들을 한 화면에서 살펴보고(걸음 ②), 다 끝나면 같은 화면이
 * 받을 곳을 정하는 모습(걸음 ③)이 된다. 주소에는 아무것도 싣지 않고, 묶음은 이 브라우저의 기억에서 읽는다.
 */
export function SurveyGroup() {
  const walk = useWalk()
  // 살펴보던 곳의 결과가 모두 지워져(404) 묶음을 버렸는가 — 이 화면에 머무는 동안만 기억한다.
  const [allGone, setAllGone] = useState(false)

  if (walk === null) {
    return (
      <Frame phase="empty" count={0} band={<StepBand now={1} effect={1} />}>
        <p className="text-sm" data-testid="group-empty">
          {MULTI.empty}
          {allGone && ` ${MULTI.allGone}`} <TextLink to={REAL_PATHS.drop}>{MULTI.emptyAction}</TextLink>
        </p>
      </Frame>
    )
  }
  // 묶음이 바뀌면(새로 시작했거나 다른 탭이 덮어썼으면) 시작 · 받기의 상태를 처음부터 다시 든다.
  return <Walk key={walk.at} walk={walk} onAllGone={() => setAllGone(true)} />
}

function Walk({ walk, onAllGone }: { walk: WalkMemory; onAllGone: () => void }) {
  const navigate = useNavigate()
  const places = usePlaces()
  const ids = walk.rows.flatMap((row) => (row.surveyId === null ? [] : [row.surveyId]))
  const looks = useSurveys(ids)
  const receive = useWalkReceive()
  const selectionBusy = useSelectionBusy()

  const lookOf = (surveyId: string | null) => {
    const found = surveyId === null ? undefined : looks[ids.indexOf(surveyId)]
    if (found === undefined) return null
    const look: SurveyLook = {
      pending: found.isPending,
      failed: found.isError,
      missing: found.isError && found.error instanceof ApiError && found.error.status === 404,
      data: found.data,
    }
    return { look, error: found.isError ? (found.error as unknown) : null, refetch: found.refetch }
  }
  const placeList = places.data?.places
  const placeOf = (key: string) => placeList?.find((place) => place.key === key)
  const known = (key: string) => (placeList === undefined ? null : placeOf(key) !== undefined)

  // 시작을 미룰지 정하는 수: 이 묶음에서 불러오는 중이거나 도는 줄(시작 표시와는 상관없이 센다)
  const active = walk.rows.filter((row) =>
    isActive(rowStateOf({ row, placeKnown: known(row.key), mark: undefined, look: lookOf(row.surveyId)?.look ?? null })),
  ).length
  const runner = useWalkRunner({ rows: walk.rows, places: placeList, active, paused: receive.isSending })

  const views: RowView[] = walk.rows.map((row) => {
    const found = lookOf(row.surveyId)
    const state = rowStateOf({ row, placeKnown: known(row.key), mark: runner.marks[row.key], look: found?.look ?? null })
    const survey = found?.look.data ?? null
    const result = state === 'done' ? (survey?.result ?? null) : null
    return {
      row,
      state,
      label: survey?.place.label ?? placeOf(row.key)?.label ?? null,
      survey,
      error: state === 'start-failed' ? runner.errors[row.key] : (found?.error ?? null),
      sum: result === null ? null : rowSumOf(result),
    }
  })

  // 번호가 있는 줄이 모두 없어졌고(404) 기다리는 줄도 없으면: 다른 데이터 폴더이거나 모두 다시 살펴봐 지워진 것이다.
  const everyGone = views.length > 0 && views.every((view) => view.row.surveyId !== null && view.state === 'gone')
  useEffect(() => {
    if (!everyGone) return
    onAllGone()
    clearWalk()
  }, [everyGone, onAllGone])

  const phase = phaseOf({
    rows: views.map((view) => ({ state: view.state, sent: view.row.sent, pick: view.sum?.pick ?? 0 })),
    sending: receive.isSending,
    startedNow: receive.startedNow,
  })
  const picking = phase === 'pick' || phase === 'sending' || phase === 'sent'
  const done = views.filter((view) => view.state === 'done' && view.sum !== null)
  const sentRows = done.filter((view) => view.row.sent)
  /** 아직 받기를 보내지 않은 끝난 곳 */
  const open = done.filter((view) => !view.row.sent)
  /** 그 가운데 받을 것이 남은 곳(M 이 1 이상). 받을 것이 없는 곳은 받기 상자를 다시 불러내지 않는다 */
  const more = open.filter((view) => view.sum!.pick > 0)
  const total = totalOf(open.map((view) => ({ on: view.row.on, sum: view.sum! })))

  // 받기를 보낸 곳이 있으면 받을 것이 없는 곳은 마무리했다고 기억에 적는다(넣기는 조회 없이 이 표시만 본다).
  // [직접 고르기]로 받을 것이 생기면 표시를 뗀다. 줄이 모두 멈춰 수를 아는 동안에만 맞춘다.
  const settled = phase === 'pick' || phase === 'sent'
  const closedKeys = closedKeysOf(views.map((view) => ({ key: view.row.key, state: view.state, sent: view.row.sent, pick: view.sum?.pick ?? 0 })))
  const closedSign = closedKeys.join('\n')
  const keySign = views.map((view) => view.row.key).join('\n')
  useEffect(() => {
    if (!settled) return
    const closed = new Set(closedSign === '' ? [] : closedSign.split('\n'))
    for (const key of keySign.split('\n')) setRowClosed(key, closed.has(key))
  }, [settled, closedSign, keySign])
  const refused = open.filter((view) => receive.outcomes[view.row.key]?.ok === false).length

  // 용량: 받으려는 곳마다 기본 보관 방식으로 어림을 물어 더한다.
  const asked = picking ? open.filter((view) => view.row.on && view.sum!.pick > 0 && view.row.surveyId !== null) : []
  const estimates = useEstimates(
    asked.map((view) => {
      const picked = view.survey!.result!.picked
      return { surveyId: view.row.surveyId!, sign: `${picked.count}:${picked.bytes}:${picked.repos}` }
    }),
  )
  const answers = estimates.flatMap((one) => (one.data === undefined ? [] : [one.data]))
  const estimating = estimates.some((one) => one.data === undefined && !one.isError)
  const copyBytes = answers.reduce((n, one) => n + one.copyBytes, 0)
  const frees = answers.flatMap((one) => (one.freeBytes === null ? [] : [one.freeBytes]))
  const freeBytes = frees.length === 0 ? null : Math.min(...frees)
  const shortKeys = new Set(asked.filter((_, index) => estimates[index]?.data?.enough === false).map((view) => view.row.key))
  const short = shortKeys.size > 0 || (freeBytes !== null && copyBytes > freeBytes)

  const sending = receive.isSending
  const run = receive.run
  const shownTotal: Total = sending && run !== null ? run.total : total

  const startReceive = () => {
    const todos = open
      .filter((view) => view.row.on && view.sum!.pick > 0 && view.row.surveyId !== null)
      .map((view) => ({ key: view.row.key, surveyId: view.row.surveyId!, pick: view.sum!.pick }))
    // 받을 것이 없는 끝난 곳: 받기를 보낸 곳이 생기면 그 자리에서 마무리 표시를 한다.
    const idle = open.filter((view) => view.sum!.pick === 0).map((view) => view.row.key)
    receive.start(todos, total, idle)
  }

  // 이 묶음의 곳에서 받기를 시작한 묶음들. 줄의 '받는 중 · 끝남'과 다 끝났다는 알림이 함께 쓴다.
  const startedIds = sentRows.flatMap((view) => {
    const outcome = receive.outcomes[view.row.key]
    return (outcome?.ok === true ? outcome.batches : (view.survey?.result?.batches ?? [])).map((batch) => batch.batchId)
  })
  const stateOf = useStartedBatches(startedIds)
  const states = startedIds.map(stateOf)

  const band =
    phase === 'pick' || phase === 'sending' ? (
      <StepBand done={[1, 2]} now={3} effect={3} />
    ) : phase === 'sent' && allFinished(states) ? (
      <StepBand done={[1, 2, 3, 4]} now={null} />
    ) : phase === 'sent' ? (
      <StepBand done={[1, 2, 3]} now={4} note={BAND.started} />
    ) : (
      // 모두 멈췄거나 실패해도 띠는 어디에 있는지만 말한다(한 곳 화면과 같다).
      <StepBand done={[1]} now={2} effect={2} />
    )

  const sendOf = (key: string): 'waiting' | 'sending' | null => {
    if (!sending || run === null) return null
    const index = run.todos.findIndex((todo) => todo.key === key)
    if (index < 0 || index < run.settled) return null
    return run.current === key ? 'sending' : 'waiting'
  }

  return (
    <Frame phase={phase} count={views.length} band={band}>
      {(phase === 'looking' || phase === 'none') && (
        <div className="space-y-1 text-sm">
          <p role="status" data-testid="group-progress" data-done={done.length} data-total={views.length}>
            {MULTI.progress(formatCount(views.length), formatCount(done.length))}
          </p>
          {phase === 'looking' && <Note>{MULTI.lookReadOnly}</Note>}
        </div>
      )}
      {phase === 'pick' && (
        <p className="text-sm" data-testid="group-lead">
          {MULTI.pickLead(formatCount(done.length))}
          {views.length > done.length && ` ${MULTI.pickFailed(formatCount(views.length - done.length))}`}
        </p>
      )}
      {phase === 'sending' && run !== null && (
        <p className="text-sm" role="status" data-testid="group-sending" data-done={run.settled} data-total={run.todos.length}>
          {MULTI.sending(formatCount(Math.min(run.todos.length, run.settled + 1)), formatCount(run.todos.length))}
        </p>
      )}
      {phase === 'sent' && (
        <p className="text-sm" data-testid="group-sent" data-started={sentRows.length} data-total={done.length}>
          {MULTI.sentLead(formatCount(done.length), formatCount(sentRows.length))}
          {refused > 0 && ` ${MULTI.sentFailed(formatCount(refused))}`}
        </p>
      )}
      {phase === 'sent' && <Finished states={states} />}
      {/* 살펴보기가 다 끝나 모습이 바뀌는 순간을 화면 읽개에 알린다(늘 있는 자리여야 읽힌다) */}
      <p role="status" className="sr-only" data-testid="group-announce">
        {phase === 'pick' ? MULTI.lookDone : ''}
      </p>

      {places.isError && views.some((view) => view.row.surveyId === null) && <ErrorNote error={places.error} />}

      <ul className="divide-y rounded-lg border px-4" data-testid="group-rows">
        {views.map((view) => (
          <GroupRow
            key={view.row.key}
            view={view}
            mode={picking ? 'pick' : 'look'}
            locked={sending}
            send={sendOf(view.row.key)}
            outcome={receive.outcomes[view.row.key]}
            short={shortKeys.has(view.row.key)}
            stateOf={stateOf}
            onAgain={() => {
              runner.retry(view.row.key)
              setRowSurvey(view.row.key, null)
            }}
            onReload={() => void lookOf(view.row.surveyId)?.refetch()}
          />
        ))}
      </ul>

      {phase === 'looking' && (
        <div className="space-y-1">
          <Note>{MULTI.lookNext}</Note>
          <Note>{MULTI.lookLeave}</Note>
          <p className="text-sm">
            <TextLink to={REAL_PATHS.drop}>{MULTI.backToAdd}</TextLink>
          </p>
        </div>
      )}
      {phase === 'none' && (
        <p className="text-sm" data-testid="group-none">
          {MULTI.noneDone} <TextLink to={REAL_PATHS.drop}>{MULTI.backToAdd}</TextLink>{' '}
          {/* 살펴본 곳이 없는 목록은 한 번에 치울 수 있다(줄마다 [빼기]를 누르지 않아도) */}
          <button
            type="button"
            className="ml-2 font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => {
              clearWalk()
              void navigate(REAL_PATHS.drop)
            }}
            data-testid="group-none-close"
          >
            {MULTI.closeToAdd}
          </button>
        </p>
      )}

      {/* 받은 뒤(sent)에는 받을 것이 남은 곳이 있을 때만 다시 나온다 — 받을 것이 없는 곳만 남았으면 나오지 않는다 */}
      {picking && (sending || phase === 'pick' || more.length > 0) && (
        <section className="space-y-2 rounded-lg border p-4" data-testid="group-receive-bar">
          <h2 className="text-sm font-semibold">{MULTI.receiveTitle}</h2>
          <p
            className="text-sm"
            data-testid="group-sum"
            data-places={shownTotal.places}
            data-pick={shownTotal.pick}
            data-leave={shownTotal.leave}
            data-total={shownTotal.total}
          >
            {MULTI.sum.head(formatCount(shownTotal.places))}
            <strong>{MULTI.sum.pick(formatCount(shownTotal.pick))}</strong>
            {MULTI.sum.tail}
            {' · '}
            {MULTI.sumLeave(formatCount(shownTotal.leave))}
            {shownTotal.unchecked > 0 && ` · ${MULTI.sumUnchecked(formatCount(shownTotal.unchecked))}`}
          </p>
          {shownTotal.repos > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="group-sum-repos" data-value={shownTotal.repos}>
              {MULTI.sumRepos(formatCount(shownTotal.repos))}
            </p>
          )}

          {!sending && asked.length > 0 && (
            <div className="rounded-lg border px-3 py-2 text-sm" data-testid="group-estimate" data-copy-bytes={estimating ? undefined : copyBytes} data-free-bytes={estimating ? undefined : (freeBytes ?? undefined)}>
              {estimating ? (
                <span className="text-muted-foreground">{MULTI.estimateWaiting}</span>
              ) : answers.length === 0 ? (
                // 어림을 하나도 받지 못했다. 막지 않는다 — 서버가 받을 때 다시 검사한다.
                <ErrorNote error={estimates.find((one) => one.isError)?.error} />
              ) : (
                <>
                  <p>
                    {MULTI.estimate.head}
                    <strong>{sizeText(copyBytes)}</strong>
                    {MULTI.estimate.mid}
                    <strong>{freeBytes === null ? MULTI.estimateNoFree : sizeText(freeBytes)}</strong>
                    {freeBytes === null ? '.' : MULTI.estimate.tail}
                    {answers.some((one) => one.reposUnknown) && ` · ${MULTI.estimateReposUnknown}`}
                  </p>
                  {short && (
                    <p className="mt-1 text-sm text-destructive" role="alert" data-testid="group-short">
                      {MULTI.short(sizeText(copyBytes), freeBytes === null ? MULTI.estimateNoFree : sizeText(freeBytes))}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          <ReceiveInto />
          <Note>{MULTI.storageNote}</Note>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={sending || shownTotal.places === 0 || estimating || short || selectionBusy}
              onClick={startReceive}
              data-testid="group-receive"
              data-count={shownTotal.pick}
            >
              {sending ? MULTI.receiveSending : MULTI.receive(formatCount(shownTotal.pick))}
            </Button>
            {phase === 'pick' && (
              <>
                <button
                  type="button"
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  onClick={() => {
                    clearWalk()
                    void navigate(REAL_PATHS.left)
                  }}
                  data-testid="group-finish"
                >
                  {MULTI.finish}
                </button>
                <span className="text-xs text-muted-foreground">{MULTI.finishNote}</span>
              </>
            )}
          </div>
          {!sending && shownTotal.places === 0 && (
            <p className="text-xs text-muted-foreground" data-testid="group-receive-why">
              {MULTI.receiveWhy}
            </p>
          )}

          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground" data-testid="group-assure">
            {MULTI.assure.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {phase === 'sent' && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <TextLink to={REAL_PATHS.drop}>{MULTI.sentAll}</TextLink>
          <TextLink to={REAL_PATHS.left}>{MULTI.sentLeft}</TextLink>
          <button
            type="button"
            className="font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => {
              clearWalk()
              void navigate(REAL_PATHS.drop)
            }}
            data-testid="group-close"
          >
            {/* 묶음을 그대로 두고 가는 '넣기로 돌아가기'와 하는 일이 다르므로 이름도 다르다 */}
            {MULTI.closeToAdd}
          </button>
        </p>
      )}
    </Frame>
  )
}
