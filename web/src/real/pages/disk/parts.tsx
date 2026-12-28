import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { nextPage, useCleaning, useDismiss, useFindings, type DiskConfidence, type DiskFinding, type DiskOverview, type DiskScannedDrive, type FindingsOf, type FindingsState } from '../../api/disk'
import { statusOf } from '../../api/errors'
import { copyText, sayDisk } from '../../disk/export'
import { dropRow, isRowOn, setRow, updatePick, type PickState } from '../../disk/selection'
import { CONFIDENCE_LABEL, DISK } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { formatCount } from '@/lib/format'
import { ErrorNote, Loading, Note, TextLink, Warning } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { StateNote } from './DiskClean'
import { CELL_GAP, HEAD_ROW, OFF_LOOK, SIZE_CELL, TIGHT, WIDE_NOWRAP, diskWhenParts, oldResultDays, sizeOrDash, stepDetail, stepHead, usedBytes, type ScanControl } from './helpers'

/** 「디스크 정리」 화면들이 함께 쓰는 부품 */

const C = DISK.common

/** 제목 바로 아래 첫 줄: 부스러기 「디스크 정리 › …」와, 같은 줄 끝의 [기준 보기] */
export function Crumb({ here, rulesLink = true }: { here: string; rulesLink?: boolean }) {
  return (
    <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm" data-testid="disk-crumb">
      <span>
        <TextLink to={REAL_PATHS.disk}>{C.crumbHome}</TextLink>
        <span className="text-muted-foreground"> › {here}</span>
      </span>
      {rulesLink && <TextLink to={REAL_PATHS.diskRules}>{C.rulesLink}</TextLink>}
    </p>
  )
}

/**
 * 첫 화면의 값(GET /v1/disk)을 받지 못했을 때만 쓴다. 서버가 아직 이 길을 모르면(404) 한 문장만 보인다.
 * 줄 · 저장소 · 묶음 · 크기 목록의 실패에는 쓰지 않는다 — 그 길들의 404 는 서버가 까닭을 적어 보내므로 ErrorNote 로 그대로 보인다.
 */
export function DiskError({ error }: { error: unknown }) {
  if (statusOf(error) === 404) {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
        <p>{C.serverOld}</p>
      </div>
    )
  }
  return <ErrorNote error={error} />
}

/** 끝난 찾기가 없을 때(아래 화면들) */
export function NotScanned() {
  return (
    <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-not-scanned">
      {C.notScanned} <TextLink to={REAL_PATHS.disk}>{C.toHome}</TextLink>
    </p>
  )
}

/**
 * 아래 화면(똑같은 파일 · 크기와 나이로 보기)에서 찾기가 도는 동안의 한 줄 — 수십 분 걸리는 [다시 찾기] 동안
 * 앞선 결과를 보고 있다는 것을 알린다. 끝나면 화면이 줄 목록을 저절로 다시 받는다.
 */
export function Rescanning() {
  return (
    <p role="status" className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-rescanning">
      {C.rescanning} <TextLink to={REAL_PATHS.disk}>{C.rescanningLink}</TextLink>
    </p>
  )
}

/** 끝난 찾기가 아직 없는데 첫 찾기가 도는 중일 때(아래 화면들) */
export function FirstScanRunning() {
  return (
    <p role="status" className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-first-running">
      <TextLink to={REAL_PATHS.disk}>{DISK.notice.running}</TextLink>
    </p>
  )
}

const CONFIDENCE_CLASS: Record<DiskConfidence, string> = {
  sure: 'border-emerald-500/50 bg-emerald-500/10',
  likely: 'border-slate-400/50 bg-slate-500/10',
  ask: 'border-amber-500/50 bg-amber-500/10',
}

/** 확실함 — 글 딱지 하나. 확실 = 됨, 아마 = 기본 딱지, 물어봐야 함 = 주의 */
export function ConfidenceMark({ confidence }: { confidence: DiskConfidence }) {
  return (
    <span
      className={cn('inline-block rounded border px-1.5 py-0.5 text-xs whitespace-nowrap', CONFIDENCE_CLASS[confidence])}
      data-testid="disk-confidence"
      data-value={confidence}
    >
      {CONFIDENCE_LABEL[confidence]}
    </span>
  )
}

/** 디스크 정리의 날짜 — 올해가 아니면 해를 적는다(helpers 의 diskWhenParts) */
export function When({ value }: { value: string | null }) {
  return (
    <span data-testid="disk-when">
      {diskWhenParts(value).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && ' '}
          <span className="whitespace-nowrap">{part}</span>
        </Fragment>
      ))}
    </span>
  )
}

/**
 * [다시 찾기] — 찾는 중에는 그리지 않는다. 늘 지금 체크된 드라이브 번호를 보낸다(펼치지 않았어도).
 * 체크된 드라이브가 없거나 비우는 중이면 눌리지 않고 흐려진다. 까닭은 곁에 적는다:
 * 결과의 머리 줄에서는 그 줄의 곁글이 말하므로(why 를 끈다), 알림 띠 안에서는 단추 바로 곁에 적는다(why).
 */
export function AgainButton({ control, why = false }: { control: ScanControl; why?: boolean }) {
  if (control.running) return null
  const none = control.chosen.length === 0 || control.cleaning
  const button = (
    <Button
      type="button"
      variant="outline"
      size="xs"
      className={OFF_LOOK}
      aria-disabled={control.starting || none}
      onClick={control.start}
      data-testid="disk-again"
    >
      {C.again}
    </Button>
  )
  if (!why || !none) return button
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {button}
      <span className="text-xs text-muted-foreground" data-testid="disk-again-why">
        {control.cleaning ? DISK.cleanup.busy : control.canPick ? DISK.home.pickDrive : DISK.home.noDrives}
      </span>
    </span>
  )
}

/**
 * 훑을 드라이브 고르기. 고를 수 있는 것은 이 PC에 붙은 드라이브(local)뿐이다 — 네트워크 드라이브와 다른 폴더의 별명인 글자는
 * 체크 상자 없이 까닭만 적는다. 보내는 것은 서버가 지은 번호뿐이고, 경로를 적는 칸은 없다.
 */
export function DrivePicker({ control, id }: { control: ScanControl; id?: string }) {
  const H = DISK.home
  return (
    <fieldset id={id} className="space-y-1" data-testid="disk-drives">
      <legend className="text-sm font-medium">{H.drivesLegend}</legend>
      <ul className="space-y-1">
        {control.drives.map((drive) => {
          const used = usedBytes(drive)
          return (
            <li key={drive.id} className="flex flex-wrap items-baseline gap-x-2 text-sm" data-testid="disk-drive" data-drive-id={drive.id} data-kind={drive.kind}>
              {drive.kind === 'local' ? (
                <>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={control.chosen.includes(drive.id)}
                      onChange={(event) => control.toggleDrive(drive.id, event.target.checked)}
                      data-testid="disk-drive-check"
                    />
                    <span>{drive.label}</span>
                  </label>
                  {used !== null && drive.freeBytes !== null && (
                    <span className="text-xs text-muted-foreground">{H.driveUse(sizeText(used), sizeText(drive.freeBytes))}</span>
                  )}
                </>
              ) : (
                <>
                  {/* 체크 상자 자리만큼 들여 이름표를 위아래로 맞춘다 */}
                  <span className="pl-[1.3125rem]">{drive.label}</span>
                  <span className="text-xs break-all text-muted-foreground">
                    {drive.kind === 'network' ? H.driveNetwork : H.driveAlias(drive.target ?? C.unknown)}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-muted-foreground">{H.drivesHint}</p>
    </fieldset>
  )
}

/**
 * 드라이브 고르개 — 끝난 찾기가 훑은 드라이브 가운데 하나로 줄 목록을 거른다. 「모든 드라이브」가 처음 값이다.
 * 드라이브가 하나면 그리지 않는다(거를 것이 없다). value 는 드라이브 번호, 모든 드라이브는 빈 글자.
 */
export function DriveSelect({
  drives,
  value,
  onChange,
  testId = 'disk-drive-select',
}: {
  drives: readonly DiskScannedDrive[]
  value: string
  onChange: (id: string) => void
  testId?: string
}) {
  if (drives.length <= 1) return null
  return (
    <label className="flex items-center gap-2 text-sm">
      <span>{C.drive}</span>
      <select
        className="rounded-md border bg-background px-2 py-1 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        data-testid={testId}
      >
        <option value="">{C.allDrives}</option>
        {drives.map((drive) => (
          <option key={drive.id} value={drive.id}>
            {drive.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * 찾은 지 오래된 결과(윗선은 limits.staleResultDays)라는 한 줄. 그동안 파일이 바뀌었을 수 있어 확실한 줄도 처음에 체크하지 않는다.
 * control 이 있으면 [다시 찾기]를, 없으면(찾기를 시작하지 않는 화면) 첫 화면으로 가는 링크를 곁에 둔다.
 */
export function OldResult({ overview, control }: { overview: DiskOverview; control?: ScanControl }) {
  const days = oldResultDays(overview)
  if (days === null) return null
  return (
    <Warning testId="disk-old-result">
      <span data-testid="disk-old-result-days" data-value={days}>
        {C.oldResult(formatCount(days))}
      </span>{' '}
      {control !== undefined ? <AgainButton control={control} why /> : <TextLink to={REAL_PATHS.disk}>{C.toHome}</TextLink>}
    </Warning>
  )
}

/** 누른 단추가 「복사했습니다」로 바뀌어 있는 시간(밀리초) */
const COPIED_MS = 2_000

/**
 * 줄의 [위치 복사] — 그 줄의 folderPath 하나를 복사한다(화면이 경로를 자르지 않는다).
 * 결과는 누른 자리에서 알린다: 되면 단추 글이 잠깐 「복사했습니다」가 되고, 안 되면 단추 곁에 role="alert" 로 적는다.
 * 읽개용 문장(고른 것 판의 role="status")에는 이름을 넣어, 줄을 이어 눌러도 글이 달라지게 한다.
 */
export function CopyButton({ name, kind, folderPath }: { name: string; kind: 'file' | 'dir'; folderPath: string }) {
  const [done, setDone] = useState<'ok' | 'fail' | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )
  const copy = () => {
    void copyText(folderPath).then((ok) => {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      setDone(ok ? 'ok' : 'fail')
      // 실패는 곁의 role="alert" 가 읽는다. 앞서 남은 「복사했습니다」는 지운다.
      sayDisk(ok ? (kind === 'dir' ? C.copiedDir(name) : C.copiedFile(name)) : '')
      if (ok) timer.current = setTimeout(() => setDone(null), COPIED_MS)
    })
  }
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <Button
        type="button"
        variant="outline"
        size="xs"
        aria-label={kind === 'dir' ? C.copyDirLabel(name) : C.copyFileLabel(name)}
        onClick={copy}
        data-testid="disk-copy"
        data-done={done ?? undefined}
      >
        {done === 'ok' ? C.copiedShort : C.copy}
      </Button>
      {done === 'fail' && (
        <span role="alert" className="text-xs text-destructive" data-testid="disk-copy-failed">
          <span aria-hidden="true">{C.copyFailedShort}</span>
          <span className="sr-only">{C.copyFailedOne(name)}</span>
        </span>
      )}
    </span>
  )
}

export function MoreButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" className={OFF_LOOK} aria-disabled={busy} onClick={() => !busy && onClick()} data-testid="disk-more">
      {C.more}
    </Button>
  )
}

/**
 * 찾는 중 상자. 드라이브를 통째로 훑으면 수십 분이 걸리므로, 지금 어디를 보는지와 끝난 드라이브를 글로 보인다(막대는 없다 —
 * 들어가지 않는 곳 때문에 끝까지 차지 않는다). 끝에 멈추는 단추 둘과 그 둘의 다른 점 한 문장. note 는 다시 찾는 중의 한 문장.
 * 찾기는 서버에서 돌므로 다른 화면에 갔다 와도 이 상자가 이어서 보인다.
 * role="status" 는 걸음의 이름(걸음이 바뀔 때만 달라지는 짧은 글)에만 둔다 — 늘 있는 자리다(도는 동안만 글이 있다).
 * 1초마다 바뀌는 숫자와 단추는 그 밖에 둬, 읽개가 수십 분 동안 문장 전체를 되풀이해 읽지 않게 한다.
 */
export function RunningBox({ control, note }: { control: ScanControl; note?: string | null }) {
  const H = DISK.home
  const scan = control.scan
  const running = control.running && scan !== null
  const detail = running ? stepDetail(scan, control.drives) : ''
  // 「여기까지만 보고 끝내기」는 훑는 중 · 견주는 중에만 뜻이 있다(준비 중에는 훑은 것이 없고, 적는 중에는 이미 끝나 간다).
  // 훑는 중에 누르면 훑기만 끝나고 견주기는 그대로 돈다 — 걸음이 견주는 중으로 바뀌면 단추가 다시 살아나고,
  // 그때 누르면 남은 견주기를 건너뛴다(글도 그렇게 바뀐다).
  const canKeep = running && (scan.step === 'walking' || scan.step === 'comparing')
  const comparing = running && scan.step === 'comparing'
  const busy = control.canceling || control.keeping
  return (
    <div data-testid="disk-status-box">
      <div
        ref={running ? control.focusIt : undefined}
        tabIndex={running ? -1 : undefined}
        className={running ? 'space-y-2 rounded-lg border bg-card px-3 py-2 text-sm outline-none' : undefined}
        data-testid={running ? 'disk-running' : undefined}
        data-step={running ? scan.step : undefined}
      >
        <p data-testid={running ? 'disk-running-text' : undefined}>
          <span role="status" className={running ? 'font-medium' : undefined} data-testid="disk-running-step">
            {running ? stepHead(scan) : ''}
          </span>
          {detail !== '' && <span data-testid="disk-running-detail"> {detail}</span>}
        </p>
        {running && (
          <>
            {scan.step === 'walking' && scan.progress.current !== null && (
              <p className="text-xs break-all text-muted-foreground" data-testid="disk-running-current">
                {H.current(scan.progress.current)}
              </p>
            )}
            {scan.progress.doneDrives.length > 0 && (
              <ul className="space-y-0.5 text-xs text-muted-foreground" data-testid="disk-running-done">
                {scan.progress.doneDrives.map((drive, index) => (
                  <li key={`${drive.label}-${index}`}>{H.driveDone(drive.label, formatCount(drive.entries), sizeText(drive.foundBytes))}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {canKeep && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={OFF_LOOK}
                  aria-disabled={busy}
                  onClick={() => control.cancel(true)}
                  data-testid="disk-keep"
                >
                  {control.keeping ? H.keeping : comparing ? H.keepCompare : H.keep}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={OFF_LOOK}
                aria-disabled={control.canceling}
                onClick={() => control.cancel(false)}
                data-testid="disk-stop"
              >
                {control.canceling ? H.stopping : H.discard}
              </Button>
            </div>
            {comparing && control.keptOnce && !control.keeping && (
              <p className="text-xs" data-testid="disk-running-kept">
                {H.keptWalk}
              </p>
            )}
            <p className="text-xs text-muted-foreground" data-testid="disk-running-note">
              {H.stopNote}
            </p>
            {note !== undefined && note !== null && (
              <p className="text-xs text-muted-foreground" data-testid="disk-running-again">
                {note}
              </p>
            )}
          </>
        )}
      </div>
      {control.progressError !== null && (
        <ErrorNote error={control.progressError}>
          <p className="text-xs text-muted-foreground">{H.progressLost}</p>
          <Button type="button" variant="outline" size="xs" onClick={control.retryProgress} data-testid="disk-progress-retry">
            {C.retry}
          </Button>
        </ErrorNote>
      )}
    </div>
  )
}

// ── 낱개 줄의 표 ──

/**
 * 규칙 하나(mode rule) 또는 저장소 하나(mode repo)의 낱개 줄. 쪽마다 50줄, [더 보기].
 * pick 이 null 이면 체크 상자와 [비울 것이 아님]이 없는 표(올리지 않은 것을 보여 주기만 할 때).
 *
 * 뺀 줄은 목록을 다시 받지 않고 그 자리에서 흐리게 둔다(되돌릴 수 있게). 그 상태는 조회 캐시에 적혀 있다(useDismiss).
 * 서버는 상태가 같은 줄 위에서 쪽을 나누므로, 줄을 빼거나 되돌린 뒤에는 쪽의 자리가 밀린다 —
 * [더 보기]는 그런 줄이 있으면 받은 쪽을 처음부터 다시 받은 뒤에 다음 쪽을 받는다(줄이 빠지거나 두 번 오지 않게).
 */
export function FindingRows({
  of,
  state,
  mode,
  pick,
  label,
  quiet = false,
  withDismissed = false,
  drives,
}: {
  of: FindingsOf
  state: FindingsState
  mode: 'rule' | 'repo'
  pick: PickState | null
  /** 표의 이름(낭독기용) */
  label: string
  /** 여러 표를 이어 그릴 때: 이름을 표 위에 적고, 불러오는 중이거나 줄이 없으면 아무것도 그리지 않는다 */
  quiet?: boolean
  /** 올린 줄 아래에 "비울 것이 아님"으로 뺀 줄도 함께 보인다(흐린 줄 + [되돌리기]). 저장소 하나를 펼쳤을 때 쓴다 */
  withDismissed?: boolean
  /** 주면 표 위에 드라이브 고르개를 둔다(드라이브가 둘 이상일 때만 보인다) — 줄이 많을 때 한 드라이브의 것만 보게 */
  drives?: readonly DiskScannedDrive[]
}) {
  const [drive, setDrive] = useState('')
  const main = useFindings(of, state, true, drive)
  const extra = useFindings(of, 'dismissed', withDismissed, drive)
  const dismiss = useDismiss()
  // 비우는 중에는 줄을 빼거나 되돌리지 못한다(서버도 거절한다).
  const cleaning = useCleaning()
  const [refreshing, setRefreshing] = useState(false)
  // 고르개는 줄이 없을 때도 남긴다 — 다른 드라이브로 되돌릴 수 있어야 한다.
  const picker = drives !== undefined && drives.length > 1 ? <DriveSelect drives={drives} value={drive} onChange={setDrive} testId="disk-findings-drive" /> : null
  // 고르개가 있으면 불러오는 중 · 줄 없음 · 줄 있음이 모두 같은 틀(이름 · 고르개 · 몸)에 그려진다 —
  // 드라이브를 바꾸는 동안 고르개가 다시 만들어져 초점을 잃지 않게.
  const frame = (body: ReactNode, full: boolean) => (
    <div className="space-y-2" data-testid={full ? 'disk-findings' : undefined}>
      {quiet && full && <p className="text-xs font-medium">{label}</p>}
      {picker}
      {body}
    </div>
  )
  const alone = (body: ReactNode) => (picker === null ? body : frame(body, false))

  if (main.isPending || (withDismissed && extra.isPending)) return quiet ? null : alone(<Loading />)
  if (main.isError) return alone(<ErrorNote error={main.error} />)
  const scanId = main.data.pages[0]?.scanId ?? ''
  // 같은 줄이 두 목록(올린 것 · 뺀 것)에, 또는 쪽이 밀려 두 쪽에 올 수 있다 — 줄 번호로 한 번만 그린다.
  const seen = new Set<number>()
  const rows: Array<{ row: DiskFinding; from: FindingsState }> = []
  const take = (pages: readonly { rows: DiskFinding[] }[], from: FindingsState) => {
    for (const page of pages) {
      for (const row of page.rows) {
        if (seen.has(row.seq)) continue
        seen.add(row.seq)
        rows.push({ row, from })
      }
    }
  }
  take(main.data.pages, state)
  if (withDismissed && extra.data !== undefined) take(extra.data.pages, 'dismissed')
  if (rows.length === 0) {
    if (withDismissed && extra.isError) return alone(<ErrorNote error={extra.error} />)
    return quiet ? null : alone(<Note>{C.noRows}</Note>)
  }

  const toggleDismiss = (row: DiskFinding, from: FindingsState) => {
    if (dismiss.isPending || cleaning) return
    dismiss.mutate(
      { scanId, seq: row.seq, dismissed: row.state !== 'dismissed', from },
      { onSuccess: () => updatePick((before) => dropRow(before, row.seq)) },
    )
  }
  const hasMore = main.hasNextPage || (withDismissed && extra.hasNextPage)
  const more = async () => {
    if (refreshing) return
    const [target, from] = main.hasNextPage ? [main, state] : [extra, 'dismissed' as const]
    const moved = target.data?.pages.some((page) => page.rows.some((row) => row.state !== from)) ?? false
    if (moved) {
      setRefreshing(true)
      try {
        const last = (await target.refetch()).data?.pages.at(-1)
        if (last === undefined || nextPage(last) === undefined) return
      } finally {
        setRefreshing(false)
      }
    }
    await target.fetchNextPage()
  }
  // 칸: 고르기 · 이름 · 크기 · (다시 만드는 법 · 확실함 | 고친 날) · 단추들. 경로와 까닭은 그 아랫줄에 표 너비를 다 써서 적는다 —
  // 이름 칸에 함께 두면 좁은 화면에서 경로가 여남은 줄로 접힌다.
  const cols = mode === 'repo' ? 6 : 5

  return frame(
    <>
      {mode === 'repo' && <Note>{DISK.code.remakeNote}</Note>}
      {cleaning && pick !== null && (
        <Note>
          <span data-testid="disk-findings-busy">{DISK.cleanup.busy}</span>
        </Note>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" aria-label={label}>
          <thead>
            <tr className={HEAD_ROW}>
              <th scope="col" className="w-6 py-1 font-normal">
                <span className="sr-only">{C.colCheck}</span>
              </th>
              <th scope="col" className="py-1 font-normal">
                {mode === 'repo' ? DISK.code.dirCols.dir : DISK.home.colNamePath}
              </th>
              <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
                {C.colSize}
              </th>
              {mode === 'repo' ? (
                <>
                  <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                    {DISK.code.dirCols.remake}
                  </th>
                  <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                    {DISK.code.dirCols.confidence}
                  </th>
                </>
              ) : (
                <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                  {C.colModified}
                </th>
              )}
              <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                <span className="sr-only">{pick !== null ? `${C.copy} · ${C.dismiss}` : C.copy}</span>
              </th>
            </tr>
          </thead>
          {rows.map(({ row, from }) => {
            const now = row.state
            const gone = now === 'dismissed'
            const checkable = pick !== null && now === 'listed'
            // 다른 폴더에 있는 똑같은 파일은 묶음 화면에서만 고른다(한 묶음의 벌을 모두 고르지 못하게).
            const byGroup = row.rule === 'dup-elsewhere'
            // 방금 이 자리에서 뺀 줄에만 한 문장을 붙인다(뺀 것 목록에서는 목록 머리에 한 번 적는다).
            const note = gone && pick !== null && from !== 'dismissed' ? C.dismissNote : null
            // 올린 줄이 아닌 까닭 — 목록의 머리가 이미 말하는 것(뺀 것 · 올리지 않은 것 목록)은 줄마다 되풀이하지 않는다.
            // 「바뀌었거나 비우다 만 줄」 목록은 줄마다 까닭이 달라 늘 적는다.
            const stateNote = now !== 'listed' && now !== 'dismissed' && (now !== from || from === 'changed')
            return (
              // 낱개 하나 = tbody 하나(줄 둘: 값들, 그 아래 경로와 까닭). 줄 사이 금은 tbody 아래에만 긋는다.
              <tbody key={row.seq} className="border-b" data-testid="disk-finding" data-seq={row.seq} data-state={now}>
                <tr className={cn(gone && 'opacity-60')}>
                  <td className="pt-1 align-top">
                    {checkable && !byGroup && (
                      <input
                        type="checkbox"
                        aria-label={C.pickLabel(row.name)}
                        checked={isRowOn(pick, row.seq, row.rule)}
                        onChange={(event) => {
                          const on = event.target.checked
                          updatePick((before) => setRow(before, { seq: row.seq, rule: row.rule, bytes: row.sizeBytes }, on))
                        }}
                        data-testid="disk-finding-check"
                      />
                    )}
                  </td>
                  <td className="pt-1 align-top">
                    <span className="break-all" data-testid="disk-finding-name">
                      {row.name}
                    </span>
                  </td>
                  <td className={cn(CELL_GAP, SIZE_CELL, 'pt-1 text-right align-top tabular-nums')}>
                    <span className="whitespace-nowrap" data-testid="disk-finding-size" data-value={row.sizeBytes ?? undefined}>
                      {sizeOrDash(row.sizeBytes)}
                    </span>
                    {row.sizeIsFloor && <span className="block text-xs text-muted-foreground @2xl:whitespace-nowrap">{C.sizeFloor}</span>}
                  </td>
                  {mode === 'repo' ? (
                    <>
                      <td className={cn(CELL_GAP, 'pt-1 align-top')}>
                        {row.remake !== null ? (
                          <code className="font-mono text-xs break-all">{row.remake}</code>
                        ) : (
                          <span className="text-xs text-muted-foreground">{row.why}</span>
                        )}
                      </td>
                      <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
                        <ConfidenceMark confidence={row.confidence} />
                      </td>
                    </>
                  ) : (
                    <td className={cn(CELL_GAP, WIDE_NOWRAP, 'pt-1 align-top text-muted-foreground')}>
                      <When value={row.modifiedAt} />
                    </td>
                  )}
                  <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
                    {/* 단추 둘은 한 칸에 둔다 — 넓으면 나란히, 좁으면 위아래로 쌓인다(표가 옆으로 넘치지 않는다) */}
                    <div className="flex flex-wrap items-start justify-end gap-1 @2xl:flex-nowrap">
                      <CopyButton name={row.name} kind={row.kind} folderPath={row.folderPath} />
                      {pick !== null && (now === 'listed' || now === 'dismissed') && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className={OFF_LOOK}
                          aria-disabled={dismiss.isPending || cleaning}
                          onClick={() => toggleDismiss(row, from)}
                          data-testid="disk-dismiss"
                        >
                          {gone ? C.restore : C.dismiss}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                <tr className={cn(gone && 'opacity-60')}>
                  <td />
                  <td colSpan={cols - 1} className="pb-1 text-xs text-muted-foreground" data-testid="disk-finding-where">
                    <span className="block break-all">{row.path}</span>
                    {mode === 'rule' && <span className="block">{row.why}</span>}
                    {stateNote && (
                      <span className="block">
                        <StateNote state={now} />
                      </span>
                    )}
                    {checkable && byGroup && (
                      <span className="block text-foreground">
                        <TextLink to={REAL_PATHS.diskDups}>{DISK.home.byGroup}</TextLink>
                      </span>
                    )}
                  </td>
                </tr>
                {row.sharedBytes !== null && row.sharedBytes > 0 && (
                  <tr>
                    <td />
                    <td colSpan={cols - 1} className="pb-1 text-xs text-muted-foreground" data-testid="disk-finding-shared">
                      {C.shared(sizeText(row.sharedBytes))}
                    </td>
                  </tr>
                )}
                {note !== null && (
                  <tr>
                    <td />
                    <td colSpan={cols - 1} className="pb-1">
                      <Note>{note}</Note>
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>
      </div>
      {dismiss.isError && <ErrorNote error={dismiss.error} />}
      {withDismissed && extra.isError && <ErrorNote error={extra.error} />}
      {hasMore && <MoreButton onClick={() => void more()} busy={refreshing || main.isFetchingNextPage || extra.isFetchingNextPage} />}
    </>,
    true,
  )
}
