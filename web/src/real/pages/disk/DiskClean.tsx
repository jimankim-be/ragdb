import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { cn } from 'cn'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useCleanupStop, useCleanupWatch, type DiskCleanupPlanLine, type DiskCleanupState, type DiskOverview, type DiskState } from '../../api/disk'
import { isServerDown } from '../../api/errors'
import { dropGone, goneSeqs, planSkipped, planSums, readCleanedSeen, writeCleanedSeen } from '../../disk/cleanup'
import { getPick, updatePick } from '../../disk/selection'
import { DISK, RULE_LABEL, STATE_NOTE, STATE_NOTE_TO_LOG, WAY_LABEL, asSentence } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import type { CleanFlow } from './cleanFlow'
import { OFF_LOOK } from './helpers'

/**
 * 비우기의 화면 부품 — 고른 것 판의 [N개 비우기]와 그 뒤의 차례(처음 켜기 묻기 → 확인 한 장 → 비우는 중 → 끝난 뒤).
 * 원래 파일을 바꾸는 요청은 확인 한 장의 [N개 비우기] 하나뿐이다. 보내는 것은 계획 번호와 확인한 숫자이고, 경로는 보내지 않는다.
 */

const T = DISK.cleanup
/** 주의 빛(amber) — 되돌릴 수 없는 것 · 살펴봐야 하는 것에만 */
const WARN_BOX = 'rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2'
const ALERT_BOX = 'rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm'

/** 고를 수 없는 줄의 곁글. 일부만 지운 줄 · 확인하지 못한 줄은 주의 빛으로, 정리 기록으로 잇는다 */
export function StateNote({ state, className }: { state: DiskState; className?: string }) {
  if (state === 'listed') return null
  const toLog = STATE_NOTE_TO_LOG.includes(state)
  return (
    <span
      className={cn('text-xs', toLog ? 'inline-block rounded border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5' : 'text-muted-foreground', className)}
      data-testid="disk-state-note"
      data-state={state}
    >
      {STATE_NOTE[state]}
      {toLog && (
        <>
          {' '}
          <TextLink to={REAL_PATHS.diskLog} className="whitespace-nowrap">
            {T.logLinkLong}
          </TextLink>
        </>
      )}
    </span>
  )
}

// ── 고른 것 판의 단추와 두 대화 상자 ──

/** 판 안에 그리는 실패 — 서버가 적은 글 그대로, 닿지 못했으면 한 문장 */
function CleanError({ error }: { error: unknown }) {
  if (typeof error === 'string' || isServerDown(error)) {
    return (
      <div role="alert" className={ALERT_BOX} data-testid="tray-clean-error">
        <p>{typeof error === 'string' ? error : T.unreachable}</p>
      </div>
    )
  }
  return (
    <div data-testid="tray-clean-error">
      <ErrorNote error={error} />
    </div>
  )
}

const WHY_ID = 'disk-tray-clean-why'

/** [N개 비우기] — 늘 보인다. 눌리지 않을 때는 흐려지고 까닭을 곁에 적는다(CleanNotes) */
export function CleanButton({ flow }: { flow: CleanFlow }) {
  return (
    <Button
      type="button"
      variant="destructive"
      className={OFF_LOOK}
      aria-disabled={flow.disabled}
      aria-describedby={WHY_ID}
      ref={flow.buttonRef}
      onClick={flow.press}
      data-testid="tray-clean"
      data-count={flow.ruleCount}
    >
      {flow.phase === 'collecting'
        ? T.collecting(formatCount(flow.progress))
        : flow.phase === 'planning'
          ? T.planning
          : flow.none
            ? T.buttonNone
            : T.button(formatCount(flow.ruleCount))}
    </Button>
  )
}

/** 단추 줄 아래의 글 — 눌리지 않는 까닭 · 낱개로 고른 파일은 비우지 않는다는 것 · 실패 */
export function CleanNotes({ flow }: { flow: CleanFlow }) {
  // 고른 것이 없을 때의 까닭은 판이 한 번만 적는다(tray.noneWhy).
  const why = !flow.none && flow.off !== null ? flow.off : ''
  return (
    <>
      <p id={WHY_ID} className={cn('text-xs text-muted-foreground', why === '' && 'hidden')} data-testid="tray-clean-why">
        {why}
      </p>
      {flow.entryCount > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="tray-clean-own">
          {T.ownOnly(formatCount(flow.entryCount))}
        </p>
      )}
      {flow.error !== null && <CleanError error={flow.error} />}
    </>
  )
}

/** 처음 켜기 묻기와 확인 한 장 */
export function CleanDialogs({ flow }: { flow: CleanFlow }) {
  return (
    <>
      <EnableDialog open={flow.phase === 'ask-enable'} pending={flow.enabling} onClose={flow.closeEnable} onEnable={flow.enable} back={flow.buttonRef} />
      <ConfirmDialog flow={flow} />
    </>
  )
}

/**
 * 대화 상자가 닫히면 초점을 판의 [비우기] 단추로 돌린다.
 * 여는 단추(Trigger)를 쓰지 않고 열림을 화면이 쥐므로, 그대로 두면 닫힌 뒤 초점이 갈 곳을 잃는다(Esc · [취소] 뒤 문서 맨 위로 간다).
 */
function focusBack(back: RefObject<HTMLButtonElement | null>) {
  return (event: Event) => {
    event.preventDefault()
    back.current?.focus()
  }
}

/** 처음 켜기 묻기 — 처음 초점은 [취소](AlertDialog 가 그렇게 한다) */
function EnableDialog({
  open,
  pending,
  onClose,
  onEnable,
  back,
}: {
  open: boolean
  pending: boolean
  onClose: () => void
  onEnable: () => void
  back: RefObject<HTMLButtonElement | null>
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent className="sm:max-w-md!" onCloseAutoFocus={focusBack(back)} data-testid="clean-enable">
        <AlertDialogHeader>
          <AlertDialogTitle>{T.enableTitle}</AlertDialogTitle>
          <AlertDialogDescription>{T.enableLead}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto text-sm">
          <ul className="list-disc space-y-1 pl-5">
            {T.enablePoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{T.enableNote}</p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="clean-enable-cancel">{T.cancel}</AlertDialogCancel>
          {/* AlertDialogAction 은 누르면 저절로 닫힌다 — 요청이 끝날 때까지 열어 두려고 보통 단추를 쓴다 */}
          <Button type="button" className={OFF_LOOK} aria-disabled={pending} onClick={() => !pending && onEnable()} data-testid="clean-enable-go">
            {pending ? T.enabling : T.enable}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const WHERE_HEAD = 16
const WHERE_TAIL = 12

/** 긴 이름의 가운데를 줄인다 — 앞머리와 끝(확장자)을 남긴다. 온 이름은 칸의 title 에 둔다 */
function midCut(name: string): string {
  const letters = Array.from(name)
  if (letters.length <= WHERE_HEAD + WHERE_TAIL + 1) return name
  return `${letters.slice(0, WHERE_HEAD).join('')}…${letters.slice(-WHERE_TAIL).join('')}`
}

/** 「있는 곳」 칸 — 폴더 규칙은 저장소 이름과 곳 수, 파일 규칙은 가장 큰 줄의 이름. short 면 긴 이름의 가운데를 줄인다 */
function whereText(line: DiskCleanupPlanLine, short: boolean): string {
  if (line.example === null) return DISK.common.unknown
  const example = short ? midCut(line.example) : line.example
  if (line.places !== null) return line.places > 1 ? T.wherePlaces(example, formatCount(line.places)) : example
  return line.count > 1 ? T.whereMore(example) : example
}

function WayMark({ way }: { way: DiskCleanupPlanLine['way'] }) {
  return (
    <span
      className={cn(
        'inline-block rounded border px-1.5 py-0.5 text-xs whitespace-nowrap',
        way === 'purge' ? 'border-destructive/50 bg-destructive/10 text-destructive' : 'border-slate-400/50 bg-slate-500/10',
      )}
      data-testid="clean-way"
      data-value={way}
    >
      {WAY_LABEL[way]}
    </span>
  )
}

/**
 * 확인 한 장. 숫자는 지금의 체크 값으로 셈한다 — 체크를 바꿔도 계획을 다시 받지 않는다(계획 하나에 두 값이 다 들어 있다).
 * 몸통만 스크롤되고 단추 줄은 늘 보인다.
 */
function ConfirmDialog({ flow }: { flow: CleanFlow }) {
  const { includeAsk, notice, touched } = flow
  const open = flow.phase === 'confirm' && flow.plan !== null
  const pending = flow.starting
  const maxLines = flow.limits.cleanupMaxLines
  const maxPurgeDirs = flow.limits.cleanupMaxPurgeDirs
  const onClose = flow.closeConfirm
  const askId = useId()
  const goWhyId = useId()
  if (flow.plan === null) return null
  const { plan, over, keptGroups, ago } = flow.plan
  const sums = planSums(plan, includeAsk)
  const n = sums.all.count
  const skipped = planSkipped(plan)
  const trashDirs = plan.trashDirs + (includeAsk ? plan.askDirs : 0)
  const cell = 'py-1 align-top max-sm:block max-sm:py-0'

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)]! sm:max-w-2xl!" onCloseAutoFocus={focusBack(flow.buttonRef)} data-testid="clean-confirm" data-plan-id={plan.planId}>
        <AlertDialogHeader>
          <AlertDialogTitle data-testid="clean-confirm-title" data-count={n} data-bytes={sums.all.bytes}>
            {T.confirmTitle(formatCount(n), sizeText(sums.all.bytes))}
          </AlertDialogTitle>
          <AlertDialogDescription>{T.confirmLead}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto text-sm" data-testid="clean-confirm-body">
          {notice !== null && (
            <div role="alert" className={ALERT_BOX} data-testid="clean-confirm-alert">
              <p>{notice}</p>
            </div>
          )}
          {plan.picked !== n && (
            <p data-testid="clean-confirm-picked">
              {T.pickedOf(formatCount(plan.picked), formatCount(n))}
              {!includeAsk && plan.ask.count > 0 && T.pickedAsk(formatCount(plan.ask.count))}
              {skipped > 0 && T.pickedSkipped(formatCount(skipped))}
              {plan.purgeLeft.count > 0 && T.pickedLeft(formatCount(plan.purgeLeft.count))}
            </p>
          )}

          {/* 좁으면 줄마다 접는다: 무엇 · 개수 · 크기 / 있는 곳 / 어떻게 · 되돌리려면 (표 머리는 읽개에만) */}
          <table className="w-full text-left text-sm" aria-label={T.tableLabel} data-testid="clean-confirm-table">
            <thead className="max-sm:sr-only">
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="py-1 font-normal">
                  {T.cols.what}
                </th>
                <th scope="col" className="py-1 pl-3 font-normal">
                  {T.cols.where}
                </th>
                <th scope="col" className="py-1 pl-3 text-right font-normal whitespace-nowrap">
                  {T.cols.count}
                </th>
                <th scope="col" className="py-1 pl-3 text-right font-normal whitespace-nowrap">
                  {T.cols.size}
                </th>
                <th scope="col" className="py-1 pl-3 font-normal whitespace-nowrap">
                  {T.cols.way}
                </th>
                <th scope="col" className="py-1 pl-3 font-normal">
                  {T.cols.undo}
                </th>
              </tr>
            </thead>
            <tbody>
              {plan.lines.map((line) => {
                const waiting = line.confidence === 'ask' && !includeAsk
                const whereFull = whereText(line, false)
                const where = whereText(line, true)
                return (
                  <tr
                    key={`${line.rule}:${line.way}`}
                    className={cn('border-b last:border-b-0 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-3 max-sm:py-1', waiting && 'opacity-60')}
                    data-testid="clean-confirm-line"
                    data-rule={line.rule}
                    data-way={line.way}
                    data-waiting={waiting}
                  >
                    <th scope="row" className={cn(cell, 'font-medium max-sm:flex-1')}>
                      {RULE_LABEL[line.rule].what}
                      {waiting && <span className="block text-xs font-normal text-muted-foreground">{T.askOff}</span>}
                    </th>
                    {/* 긴 파일 이름은 가운데를 줄여 칸 너비를 지킨다. 온 이름은 title 로 */}
                    <td
                      className={cn(cell, 'pl-3 break-all text-muted-foreground max-sm:order-1 max-sm:basis-full max-sm:pl-0 max-sm:text-xs')}
                      title={where === whereFull ? undefined : whereFull}
                      data-testid="clean-confirm-where"
                    >
                      {where}
                    </td>
                    <td className={cn(cell, 'pl-3 text-right whitespace-nowrap tabular-nums max-sm:pl-0')}>{DISK.common.count(formatCount(line.count))}</td>
                    <td className={cn(cell, 'pl-3 text-right whitespace-nowrap tabular-nums max-sm:pl-0')}>{sizeText(line.bytes)}</td>
                    <td className={cn(cell, 'pl-3 max-sm:order-2 max-sm:pl-0')}>
                      <WayMark way={line.way} />
                    </td>
                    <td className={cn(cell, 'pl-3 text-xs text-muted-foreground max-sm:order-2 max-sm:flex-1 max-sm:pl-0')}>{line.way === 'purge' ? T.undoPurge : T.undoTrash}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {plan.ask.count > 0 && (
            <div className="space-y-0.5">
              <label className="flex items-start gap-2" htmlFor={askId}>
                <input
                  id={askId}
                  type="checkbox"
                  className="mt-1"
                  checked={includeAsk}
                  onChange={(event) => flow.checkAsk(event.target.checked)}
                  data-testid="clean-confirm-ask"
                />
                <span>{T.askCheck(formatCount(plan.ask.count), sizeText(plan.ask.bytes))}</span>
              </label>
              {!includeAsk && <p className="pl-6 text-xs text-muted-foreground">{T.askOffNote}</p>}
            </div>
          )}
          {/* 체크를 바꾸면 숫자가 바뀐 것을 알린다 — 늘 있는 자리 */}
          <p role="status" className={cn('text-sm', !touched && 'sr-only')} data-testid="clean-confirm-now">
            {touched ? T.nowSum(formatCount(n), sizeText(sums.all.bytes)) : ''}
          </p>

          {plan.purge.count > 0 && (
            <div className={cn(WARN_BOX, 'space-y-2')} data-testid="clean-confirm-purge">
              <p>
                <strong>{T.purgeWarnBold(formatCount(plan.purge.count), sizeText(plan.purge.bytes))}</strong> {T.purgeWarnRest(plan.remakeSample)}
              </p>
              <details data-testid="clean-confirm-dirs">
                <summary className="cursor-pointer text-sm">{T.purgeDirsShow(formatCount(plan.purgeDirs.length))}</summary>
                <ul className="mt-1 space-y-1 text-xs">
                  {plan.purgeDirs.map((dir) => (
                    <li key={`${dir.folderPath}\\${dir.name}`} className="break-all">
                      {dir.repoName} — <span className="font-mono">{`${dir.folderPath}\\${dir.name}`}</span> · {sizeText(dir.bytes)} · <code className="font-mono">{dir.remake}</code>
                    </li>
                  ))}
                </ul>
              </details>
              {plan.purgeLeft.count > 0 && (
                <p data-testid="clean-confirm-purge-left">{T.purgeLeft(formatCount(maxPurgeDirs), formatCount(plan.purgeLeft.count), sizeText(plan.purgeLeft.bytes))}</p>
              )}
            </div>
          )}
          {plan.noRemake.count > 0 && <p data-testid="clean-confirm-no-remake">{T.noRemake(formatCount(plan.noRemake.count))}</p>}
          {sums.trash.count > 0 && <p data-testid="clean-confirm-trash">{T.trashNote(formatCount(sums.trash.count), sizeText(sums.trash.bytes))}</p>}
          {trashDirs > 0 && <p data-testid="clean-confirm-trash-dirs">{T.trashDirs(formatCount(trashDirs))}</p>}
          {skipped > 0 && (
            <p data-testid="clean-confirm-skipped">
              {T.skippedHead(formatCount(skipped))}
              {plan.skipped.map((one) => T.whyPart(one.text, formatCount(one.count))).join(' · ')}
            </p>
          )}
          {plan.trashOff.map((one) => (
            <p key={one.label} data-testid="clean-confirm-trash-off">
              {T.trashOff(one.label, one.text)}
            </p>
          ))}
          {over > 0 && <p data-testid="clean-confirm-over">{T.over(formatCount(maxLines), formatCount(over))}</p>}
          {keptGroups > 0 && <p data-testid="clean-confirm-kept">{T.keptOne(formatCount(keptGroups))}</p>}
          <p className="text-xs text-muted-foreground" data-testid="clean-confirm-foot">
            {T.foot(ago)}
          </p>
        </div>
        <AlertDialogFooter className="sm:items-center">
          {n === 0 && (
            <span id={goWhyId} className="text-xs text-muted-foreground sm:mr-auto" data-testid="clean-confirm-nothing">
              {T.nothing}
            </span>
          )}
          <AlertDialogCancel data-testid="clean-confirm-cancel">{T.cancel}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            className={OFF_LOOK}
            aria-disabled={pending || n === 0}
            aria-describedby={n === 0 ? goWhyId : undefined}
            onClick={flow.go}
            data-testid="clean-confirm-go"
          >
            {/* 서버가 답할 때까지는 들머리의 다시 확인이다 — 아직 비우기 시작 전이라 「비우는 중…」이라 하지 않는다 */}
            {pending ? T.goChecking : T.go(formatCount(n))}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// ── 비우는 중 · 끝난 뒤 ──

const SYNCED_KEY = 'ragdb.disk.pick-synced.v1'

function readSynced(): string | null {
  try {
    return window.sessionStorage.getItem(SYNCED_KEY)
  } catch {
    return null
  }
}

/**
 * 비우기가 끝난 뒤 한 번: 낱개로 켠 줄 가운데 더는 올린 줄이 아닌 것을 고른 것에서 뺀다.
 * 규칙으로 체크한 줄은 서버가 다시 센 합을 따르므로 손대지 않는다. 낱개로 켠 줄이 없으면 묻지 않는다.
 */
function usePickSync(ended: DiskCleanupState | null): void {
  const id = ended?.cleanupId ?? ''
  const scanId = ended?.scanId ?? ''
  useEffect(() => {
    if (id === '' || readSynced() === id) return
    const mark = () => {
      try {
        window.sessionStorage.setItem(SYNCED_KEY, id)
      } catch {
        // 적지 못하면 다음에 한 번 더 맞춘다.
      }
    }
    const pick = getPick()
    if (pick.scanId !== scanId || !Object.values(pick.rows).some((row) => row.on)) {
      mark()
      return
    }
    let alive = true
    goneSeqs(id).then(
      (gone) => {
        if (!alive) return
        updatePick((before) => (before.scanId === scanId ? dropGone(before, gone) : before))
        mark()
      },
      () => {
        // 받지 못했다 — 서버가 비우기 직전에 줄마다 다시 확인하므로 남은 체크가 잘못 지우게 하지는 않는다.
      },
    )
    return () => {
      alive = false
    }
  }, [id, scanId])
}

/**
 * 비우는 중 상자와 끝난 뒤 상자 — 화면마다 한 번 그린다(첫 화면은 찾는 중 상자와 같은 자리, 그 밖은 고른 것 판 위).
 * 비우기는 서버에서 돌므로 다른 화면에 갔다 와도 이어서 보인다.
 */
export function CleanupBox({ overview }: { overview: DiskOverview }) {
  const watch = useCleanupWatch(overview)
  const stop = useCleanupStop()
  const run = watch.run
  const [seen, setSeen] = useState<string | null>(readCleanedSeen)
  const [stopAsked, setStopAsked] = useState<string | null>(null)
  // 이 화면에서 도는 것을 직접 봤는가 — 그 비우기가 끝났을 때 한 번만 초점을 끝난 뒤 상자로 옮긴다.
  const sawRunning = useRef<string | null>(null)
  const runningId = watch.cleaning && run !== null ? run.cleanupId : null
  useEffect(() => {
    if (runningId !== null) sawRunning.current = runningId
  }, [runningId])
  const focusEnded = useCallback((element: HTMLElement | null) => {
    if (element === null) return
    if (sawRunning.current !== null && sawRunning.current === element.dataset.cleanupId) {
      sawRunning.current = null
      element.focus()
    }
  }, [])
  const ended = run !== null && run.status !== 'running' ? run : null
  usePickSync(ended)

  if (run === null) return null
  if (run.status === 'running') {
    const stopping = stop.isPending || stopAsked === run.cleanupId
    const askStop = () => {
      if (stopping) return
      stop.mutate(run.cleanupId, { onSuccess: () => setStopAsked(run.cleanupId) })
    }
    return (
      <div className="space-y-2">
        <div className="space-y-2 rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-cleaning" data-cleanup-id={run.cleanupId} data-step={run.step}>
          <p>
            <span role="status" className="font-medium" data-testid="disk-cleaning-step">
              {T.step[run.step]}
            </span>
          </p>
          <p data-testid="disk-cleaning-progress" data-done={run.progress.done} data-total={run.progress.total}>
            {T.progress(formatCount(run.progress.done), formatCount(run.progress.total))}
            {run.progress.current !== null && <span className="break-all">{T.progressNow(run.progress.current)}</span>}
          </p>
          <p className="text-xs text-muted-foreground">{T.slow}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="button" variant="outline" size="sm" className={OFF_LOOK} aria-disabled={stopping} onClick={askStop} data-testid="clean-stop">
              {stopping ? T.stopping : T.stop}
            </Button>
            {stop.isError && !stop.isPending && (
              <span role="alert" className="text-xs text-destructive" data-testid="clean-stop-failed">
                {T.stopFailed}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground" data-testid="disk-cleaning-note">
            {T.stopNote}
          </p>
        </div>
        {watch.progressError !== null && (
          <ErrorNote error={watch.progressError}>
            <p className="text-xs text-muted-foreground" data-testid="disk-cleaning-lost">
              {T.progressLost}
            </p>
          </ErrorNote>
        )}
      </div>
    )
  }
  if (run.cleanupId === seen) return null
  const close = () => {
    writeCleanedSeen(run.cleanupId)
    setSeen(run.cleanupId)
  }
  return <CleanedBox run={run} overview={overview} focusRef={focusEnded} onClose={close} />
}

function CleanedBox({ run, overview, focusRef, onClose }: { run: DiskCleanupState; overview: DiskOverview; focusRef: (element: HTMLElement | null) => void; onClose: () => void }) {
  const t = run.totals
  const emptied = t.purged.count + t.trashed.count
  const warn = run.status === 'halted' || run.status === 'failed'
  const result = overview.result !== null && overview.result.scanId === run.scanId ? overview.result : null
  const why = run.skippedWhy.slice(0, 3)
  return (
    <div className="space-y-2 rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-cleaned" data-cleanup-id={run.cleanupId} data-status={run.status}>
      <p
        ref={focusRef}
        tabIndex={-1}
        role="status"
        className={cn('outline-none', warn ? WARN_BOX : 'font-medium')}
        data-testid="disk-cleaned-head"
        data-cleanup-id={run.cleanupId}
      >
        {run.status === 'done' && (
          <>
            {T.done(formatCount(emptied))}
            {t.skipped.count > 0 && T.doneSkipped(formatCount(t.skipped.count))}
          </>
        )}
        {run.status === 'stopped' && T.stopped(formatCount(emptied), formatCount(t.notRun.count))}
        {run.status === 'halted' && (
          <>
            <strong>{run.error === null ? DISK.common.unknown : asSentence(run.error)}</strong> {T.haltedRest(formatCount(t.notRun.count))}
          </>
        )}
        {/* failed 는 두 가지다(꺼졌다 켜짐 · 도는 중 뜻밖의 오류). 서버가 적은 까닭을 앞세우고, 없을 때만 굳은 글을 쓴다 */}
        {run.status === 'failed' &&
          (run.error !== null && run.error.trim() !== '' ? (
            <>
              <strong>{asSentence(run.error)}</strong> {T.failedRest}
            </>
          ) : (
            T.failed
          ))}
      </p>
      {t.partial.count > 0 && (
        <p className={WARN_BOX} data-testid="disk-cleaned-partial">
          <strong>{T.partialBold(formatCount(t.partial.count))}</strong>
          {T.partialRest}{' '}
          <TextLink to={REAL_PATHS.diskLog} className="whitespace-nowrap">
            {T.logLinkLong}
          </TextLink>
        </p>
      )}
      {t.unverified.count > 0 && (
        <p className={WARN_BOX} data-testid="disk-cleaned-unverified">
          {T.unverified(formatCount(t.unverified.count))}
        </p>
      )}
      <ul className="space-y-0.5" data-testid="disk-cleaned-lines">
        {t.purged.count > 0 && <li data-key="freed">{T.freed(sizeText(t.purged.bytes), formatCount(t.purged.count))}</li>}
        {t.trashed.count > 0 && <li data-key="binned">{T.binned(sizeText(t.trashed.bytes), formatCount(t.trashed.count))}</li>}
        {run.drives.map(
          (drive) =>
            drive.freeAfter !== null &&
            drive.totalBytes !== null && (
              <li key={drive.label} data-key="drive">
                {T.driveFree(drive.label, sizeText(drive.freeAfter), sizeText(drive.totalBytes))}
                {drive.freeBefore !== null && T.driveBefore(sizeText(drive.freeBefore))}
              </li>
            ),
        )}
        {result !== null && <li data-key="still">{T.still(sizeText(result.all.bytes))}</li>}
        {t.failed.count > 0 && <li data-key="failed">{T.failedCount(formatCount(t.failed.count))}</li>}
        {t.skipped.count > 0 && (
          <li data-key="skipped">
            {T.skippedCount(formatCount(t.skipped.count))}
            {why.map((one) => T.whyPart(one.text, formatCount(one.count))).join(' · ')}
            {run.skippedWhy.length > why.length && T.andMore}
          </li>
        )}
      </ul>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TextLink to={REAL_PATHS.diskLog} className="whitespace-nowrap">
          {T.logLinkLong}
        </TextLink>
        <Button type="button" variant="ghost" size="xs" onClick={onClose} data-testid="disk-cleaned-close">
          {DISK.common.close}
        </Button>
      </p>
    </div>
  )
}
