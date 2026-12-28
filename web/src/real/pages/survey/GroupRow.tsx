import { useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import type { StartedState } from '../../api/hooks'
import { MAX_REPOS_PER_RECEIVE, cancelSurvey, surveyKeys, useSelection, type StartedBatch, type SurveyResult } from '../../api/survey'
import { MULTI } from '../../guide/text'
import { ErrorNote, Note } from '../../parts'
import { batchPath, surveyPath } from '../../screens'
import { BundleList } from './BundleList'
import { StartedNow } from './Finished'
import { STEP_TEXT } from './text'
import { removeRow, setRowOn } from './walk-memory'
import type { RowView } from './walk-model'
import type { ReceiveOutcome } from './walk-receive'

const LINK = 'font-medium text-link underline underline-offset-3 hover:decoration-2'

/**
 * 여러 곳 살펴보기 화면의 곳 한 줄. 줄(li)은 걸음 ② · ③ · 받은 뒤에 걸쳐 같은 것이 그대로 남는다.
 * mode 'look' 은 살펴보는 동안의 모습, 'pick' 은 받을 것을 정하는(그리고 받은 뒤의) 모습이다.
 */
export function GroupRow({
  view,
  mode,
  locked,
  send,
  outcome,
  short,
  stateOf,
  onAgain,
  onReload,
}: {
  view: RowView
  mode: 'look' | 'pick'
  /** 받기를 보내는 동안: 체크 · 단추를 모두 잠근다 */
  locked: boolean
  /** 받기를 보내는 동안 이 곳의 차례 */
  send: 'waiting' | 'sending' | null
  /** 이번 방문에서 이 곳에 보낸 받기의 답 */
  outcome: ReceiveOutcome | undefined
  /** 이 곳만으로도 남은 공간이 모자란다 */
  short: boolean
  /** 시작한 묶음의 지금 모습 */
  stateOf: (batchId: string) => StartedState
  onAgain: () => void
  onReload: () => void
}) {
  const { row, state, survey } = view
  const label = view.label ?? MULTI.nameUnknown
  const [open, setOpen] = useState(false)
  const detailId = useId()
  /** 줄마다 같은 글자의 단추가 어느 곳의 것인지(화면 읽개용) */
  const named = (action: string) => MULTI.rowAction(label, action)
  const result = state === 'done' ? (survey?.result ?? null) : null
  const sum = view.sum
  const started = row.sent || (outcome?.ok === true && outcome.batches.length > 0)
  const picking = mode === 'pick' && result !== null && sum !== null && !started

  const again = (text: string) => (
    <Button type="button" variant="outline" size="sm" disabled={locked} onClick={onAgain} aria-label={named(text)} data-testid="group-row-again">
      {text}
    </Button>
  )
  const remove = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={locked}
      onClick={() => removeRow(row.key)}
      aria-label={named(MULTI.remove)}
      data-testid="group-row-remove"
    >
      {MULTI.remove}
    </Button>
  )

  return (
    <li
      className="space-y-1 py-2"
      data-testid="group-row"
      data-place-key={row.key}
      data-state={state}
      data-survey-id={row.surveyId ?? undefined}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {picking ? (
          // 곳 이름을 눌러도 체크된다(누를 자리가 상자보다 넓게).
          <label className="flex items-center gap-x-3">
            <input
              type="checkbox"
              aria-label={MULTI.rowCheckLabel(label)}
              checked={row.on && sum.pick > 0}
              disabled={locked || sum.pick === 0}
              onChange={(event) => setRowOn(row.key, event.target.checked)}
              data-testid="group-row-check"
            />
            <span className="text-sm font-semibold">{label}</span>
          </label>
        ) : (
          <span className="text-sm font-semibold">{label}</span>
        )}
        {/* 바닥 너비를 둔다 — 좁은 창에서 글이 단추 옆 틈에 끼이지 않고 통째로 다음 줄로 내려가게 */}
        <div className="min-w-[min(16rem,100%)] flex-1 text-sm" data-testid="group-row-text">
          {state === 'queued' && <span className="text-muted-foreground">{MULTI.rowQueued}</span>}
          {state === 'starting' && <span className="text-muted-foreground">{MULTI.rowStarting}</span>}
          {state === 'blocked' && <span className="text-muted-foreground">{MULTI.rowBlocked}</span>}
          {state === 'start-failed' && <span>{MULTI.rowStartFailed}</span>}
          {state === 'lost' && <span>{MULTI.rowLost}</span>}
          {state === 'loading' && <span className="text-muted-foreground">{MULTI.rowLoading}</span>}
          {state === 'gone' && <span>{MULTI.rowGone}</span>}
          {state === 'running' && survey !== null && (
            <span data-testid="group-row-count" data-value={survey.progress.files} data-folders={survey.progress.folders}>
              {survey.progress.files === 0 && survey.progress.folders === 0 ? (
                // 막 시작해 아직 센 것이 없다. '파일 0 · 폴더 0' 은 빈 곳처럼 읽히므로 수 대신 글로 적는다.
                MULTI.rowRunningStart(STEP_TEXT[survey.progress.step])
              ) : (
                <>
                  {MULTI.rowRunning.head(STEP_TEXT[survey.progress.step])}
                  <strong>{formatCount(survey.progress.files)}</strong>
                  {MULTI.rowRunning.tail(formatCount(survey.progress.folders))}
                </>
              )}
            </span>
          )}
          {state === 'failed' && <span>{MULTI.rowFailed}</span>}
          {state === 'canceled' && <span>{MULTI.rowCanceled}</span>}
          {sum !== null && result !== null && !started && <SumText sum={sum} picking={picking} />}
          {sum !== null && started && (
            <span data-testid="group-row-sent">{MULTI.rowSent}</span>
          )}
          {send !== null && (
            <span className="ml-2 text-xs text-muted-foreground" data-testid="group-row-send" data-send={send}>
              {send === 'sending' ? MULTI.rowSending : MULTI.rowSendWaiting}
            </span>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {state === 'running' && row.surveyId !== null && <CancelButton surveyId={row.surveyId} name={named(MULTI.cancel)} />}
          {(state === 'start-failed' || state === 'failed' || state === 'canceled') && again(MULTI.again)}
          {state === 'gone' && again(MULTI.againGone)}
          {state === 'load-failed' && (
            <Button type="button" variant="outline" size="sm" onClick={onReload} aria-label={named(MULTI.reload)} data-testid="group-row-reload">
              {MULTI.reload}
            </Button>
          )}
          {state !== 'starting' && state !== 'loading' && state !== 'running' && state !== 'done' && state !== 'load-failed' && remove}
          {picking && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? detailId : undefined}
              aria-label={named(open ? MULTI.fold : MULTI.expand)}
              disabled={locked}
              onClick={() => setOpen((value) => !value)}
              className={`text-sm ${LINK} disabled:opacity-50`}
              data-testid="group-row-expand"
            >
              {open ? MULTI.fold : MULTI.expand}
            </button>
          )}
          {mode === 'pick' && state === 'done' && row.surveyId !== null && (
            <Link to={surveyPath(row.surveyId)} className={`text-sm ${LINK}`} aria-label={named(MULTI.openAlone)} data-testid="group-row-open">
              {MULTI.openAlone}
            </Link>
          )}
        </div>
      </div>

      {state === 'start-failed' && <ErrorNote error={view.error} place="scan" />}
      {state === 'load-failed' && <ErrorNote error={view.error} />}
      {state === 'failed' && (
        <p className="text-sm break-all text-destructive" role="alert" data-testid="group-row-error">
          {survey?.error ?? MULTI.rowFailedUnknown}
        </p>
      )}

      {sum !== null && result !== null && started && (
        <BatchLines batches={outcome?.ok === true ? outcome.batches : result.batches} stateOf={stateOf} />
      )}
      {outcome?.ok === true && outcome.skipped.length > 0 && (
        <div
          role="alert"
          className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
          data-testid="group-row-skipped"
        >
          <p>{MULTI.rowSkipped}</p>
          <ul className="list-disc pl-5">
            {outcome.skipped.map((line) => (
              <li key={`${line.label}-${line.message}`} className="break-all">
                {line.label} — {line.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {outcome?.ok === false && state === 'done' && !started && (
        <div className="space-y-1 text-sm" data-testid="group-row-receive-error">
          <p>{MULTI.rowReceiveFailed}</p>
          <ErrorNote error={outcome.error} place="scan" />
        </div>
      )}

      {picking && result.truncated && <Note>{MULTI.rowTruncated}</Note>}
      {picking && sum.repos > MAX_REPOS_PER_RECEIVE && (
        <p className="text-xs text-muted-foreground" data-testid="group-row-repo-limit" data-value={sum.repos}>
          {MULTI.rowRepoLimit(formatCount(sum.repos), formatCount(MAX_REPOS_PER_RECEIVE))}
        </p>
      )}
      {picking && short && (
        <p className="text-xs text-destructive" data-testid="group-row-short">
          {MULTI.rowShort}
        </p>
      )}
      {picking && open && row.surveyId !== null && <Detail id={detailId} surveyId={row.surveyId} result={result} locked={locked} />}
    </li>
  )
}

/** 끝난 곳의 한 줄 셈. N = H + M + K — 글에 보이는 수도 더해서 맞아야 하므로 H 가 있으면 늘 적는다 */
function SumText({ sum, picking }: { sum: NonNullable<RowView['sum']>; picking: boolean }) {
  const total = formatCount(sum.total)
  const pick = formatCount(sum.pick)
  const handed = formatCount(sum.handed)
  const leave = formatCount(sum.leave)
  const parts = sum.handed > 0 ? MULTI.rowPickMore : MULTI.rowPick
  return (
    <span
      data-testid="group-row-sum"
      data-total={sum.total}
      data-pick={sum.pick}
      data-leave={sum.leave}
      data-handed={sum.handed}
      data-repos={sum.repos}
    >
      {!picking ? (
        sum.handed > 0 ? (
          MULTI.rowDoneHanded(total, handed, pick, leave)
        ) : (
          MULTI.rowDone(total, pick, leave)
        )
      ) : (
        <>
          {sum.pick === 0 ? (
            sum.handed > 0 ? (
              MULTI.rowPickNoneHanded(total, handed)
            ) : (
              MULTI.rowPickNone(total)
            )
          ) : (
            <>
              {sum.handed > 0 ? MULTI.rowPickMore.head(total, handed) : MULTI.rowPick.head(total)}
              <strong>{parts.pick(pick)}</strong>
              {parts.tail}
            </>
          )}
          {' · '}
          {MULTI.rowLeave(leave)}
          {sum.already > 0 && ` ${MULTI.rowAlready(formatCount(sum.already))}`}
          {sum.repos > 0 && <span data-testid="group-row-repos">{` · ${MULTI.rowRepos(formatCount(sum.repos))}`}</span>}
        </>
      )}
    </span>
  )
}

function CancelButton({ surveyId, name }: { surveyId: string; name: string }) {
  const client = useQueryClient()
  const cancel = useMutation({
    mutationFn: () => cancelSurvey(surveyId),
    onSuccess: (state) => client.setQueryData(surveyKeys.one(surveyId), state),
  })
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate()}
        aria-label={name}
        data-testid="group-row-cancel"
      >
        {cancel.isPending ? MULTI.canceling : MULTI.cancel}
      </Button>
      {cancel.isError && <ErrorNote error={cancel.error} />}
    </>
  )
}

/** 이 곳에서 시작한 묶음 — 누르면 그 묶음의 진행 · 영수증으로 간다 */
function BatchLines({ batches, stateOf }: { batches: readonly StartedBatch[]; stateOf: (batchId: string) => StartedState }) {
  if (batches.length === 0) return <Note>{MULTI.rowSentNoBatch}</Note>
  return (
    <ul className="space-y-1 text-sm">
      {batches.map((batch) => (
        <li key={batch.batchId}>
          <Link
            to={batchPath(batch.batchId)}
            className={LINK}
            data-testid="started-batch"
            data-batch-id={batch.batchId}
            data-kind={batch.kind}
          >
            {MULTI.rowBatchName(String(batch.batchNo), batch.label)}
            {batch.count !== null && MULTI.rowBatchCount(formatCount(batch.count))}
          </Link>
          <StartedNow now={stateOf(batch.batchId)} unknown={MULTI.rowBatch} />
        </li>
      ))}
    </ul>
  )
}

/** [직접 고르기 ▸]로 펼친 무더기 한 장 — 한 곳 살펴보기 화면의 것 그대로다 */
function Detail({ id, surveyId, result, locked }: { id: string; surveyId: string; result: SurveyResult; locked: boolean }) {
  const selection = useSelection(surveyId)
  return (
    <div id={id} className="space-y-2 pt-2" data-testid="group-row-detail">
      <BundleList
        surveyId={surveyId}
        result={result}
        leftOnly={false}
        busy={locked || selection.isPending}
        onSelect={(body) => selection.mutate(body)}
      />
      {selection.isError && <ErrorNote error={selection.error} />}
    </div>
  )
}
