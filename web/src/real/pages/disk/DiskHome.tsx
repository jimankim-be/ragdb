import { Fragment, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { DISK_RULES, DISK_RULE_INFO, type DiskGroupLine, type DiskOverview, type DiskResult, type DiskRule, type DiskRuleLine, type DiskScannedDrive } from '../../api/disk'
import { setRule, updatePick, type PickState } from '../../disk/selection'
import { DISK, GROUP_HEAD, NOT_ENTERED_AREA, RULE_LABEL, driveNames, elapsedText, ruleWhy } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink, Warning } from '../../parts'
import { REAL_PATHS, diskSizesPath } from '../../screens'
import { CleanupBox } from './DiskClean'
import { DiskTray } from './DiskTray'
import { cn } from 'cn'
import { CELL_GAP, DISK_BOX, OFF_LOOK, diskWhen, oldResultDays, splitDrives, useDiskPick, useLastFailed, useScanControl, useTitleFocus, type ScanControl } from './helpers'
import { AgainButton, ConfidenceMark, DiskError, DrivePicker, FindingRows, OldResult, RunningBox } from './parts'
import { SHEET } from '../../lib/tone'

const T = DISK.home
/** 「왜 비워도 되나」 칸 — 넓을 때만 너비를 지킨다. 좁으면 글이 접혀 표가 옆으로 넘치지 않는다 */
const WHY_CELL = '@2xl:min-w-[14rem]'
/** 들어가지 않은 곳의 경로 — 처음에는 이만큼만 보이고 [더 보기]로 나머지를 편다 */
const NOT_ENTERED_FIRST = 10

/** 동기화 폴더에서 이름만으로 알아보는 파일 규칙(올리지 않고 따로 보여 주기만 한다) */
const HELD_CLOUD_RULES: readonly DiskRule[] = ['installer', 'archive-extracted', 'partial-download', 'temp-file', 'empty-file']

/**
 * 「디스크 정리」 첫 화면 — 고른 드라이브를 통째로 훑어 비워도 되는 것을 까닭으로 묶어 보여 준다.
 * 넣기에서 살펴본 것과는 상관없다. 찾기는 단추를 누를 때만 돌고, 찾는 동안에는 읽기만 한다.
 * 원래 파일을 바꾸는 것은 맨 아래 「고른 것」 판의 [비우기] 하나다.
 */
export function DiskHome() {
  useTitleFocus('real-disk')
  const control = useScanControl()
  const overview = control.overview
  return (
    <Page title={T.title} testId="real-disk">
      {overview.isPending ? <Loading /> : overview.isError ? <DiskError error={overview.error} /> : <Body data={overview.data} control={control} />}
    </Page>
  )
}

function Body({ data, control }: { data: DiskOverview; control: ScanControl }) {
  const { result } = data
  const scan = control.scan
  const last = useLastFailed(data, scan)

  return (
    <>
      <RunningBox control={control} note={result !== null ? T.againNote(elapsedText(result.stats.elapsedMs)) : null} />
      {/* 비우는 중 · 끝난 뒤 — 찾는 중 상자와 같은 자리 */}
      <CleanupBox overview={data} />
      {control.startError !== null && <ErrorNote error={control.startError} />}
      {control.cancelError !== null && <ErrorNote error={control.cancelError} />}
      {last.failed !== null && (
        <div ref={control.focusIt} tabIndex={-1} className="outline-none" data-testid="disk-last-failed" data-scan-id={last.failed.scanId}>
          <Warning>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{T.lastFailed(last.failed.error ?? DISK.common.unknown)}</span>
              <AgainButton control={control} why />
              <Button type="button" variant="ghost" size="xs" onClick={last.close} data-testid="disk-last-failed-close">
                {DISK.common.close}
              </Button>
            </span>
          </Warning>
        </div>
      )}
      {/* 「버리고 그만」으로 멈춘 그 찾기에만 — 다른 화면에 갔다 와서 멈췄어도 보인다 */}
      {scan !== null && scan.status === 'canceled' && scan.scanId === control.canceledId && (
        <p ref={control.focusIt} tabIndex={-1} role="status" className="text-sm outline-none" data-testid="disk-canceled">
          {T.canceled}
        </p>
      )}

      {result === null && !control.running && <Ready control={control} />}
      {result !== null && (
        <>
          {control.running && (
            <p className="text-sm text-muted-foreground" data-testid="disk-earlier">
              {T.earlier}
            </p>
          )}
          <Result data={data} result={result} control={control} />
        </>
      )}
      <DiskTray overview={data} box={false} />
    </>
  )
}

/** 찾기 전 상자 — 이끄는 글 한 줄 바로 아래에 드라이브 고르기와 단추. 살펴본 곳이 없어도 된다 */
function Ready({ control }: { control: ScanControl }) {
  const none = control.chosen.length === 0
  const off = control.starting || none || control.cleaning
  return (
    <div className="space-y-3" data-testid="disk-ready">
      <p className="text-sm">{T.lead}</p>
      {control.drives.length > 0 && <DrivePicker control={control} />}
      {control.canPick ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="button" className={OFF_LOOK} aria-disabled={off} aria-describedby="disk-start-note" onClick={control.start} data-testid="disk-start">
            {control.starting ? T.starting : T.start}
          </Button>
          <span id="disk-start-note" className="text-xs text-muted-foreground" data-testid="disk-start-note">
            {control.cleaning ? DISK.cleanup.busy : none ? T.pickDrive : T.startNote}
          </span>
        </div>
      ) : (
        <p className="text-sm" data-testid="disk-no-drives">
          {T.noDrives}
        </p>
      )}
    </div>
  )
}

/** 표 위의 알림 — 합계를 믿지 못하게 하는 것만. 읽지 못한 곳 · 덜 잰 저장소 따위는 아래 「훑지 않았거나 덜 본 곳」 안에 있다 */
function Notices({ data, result, control }: { data: DiskOverview; result: DiskResult; control: ScanControl }) {
  const stats = result.stats
  return (
    <>
      {stats.stoppedBy === 'limit' && (
        <Warning testId="disk-stopped-limit">{T.stoppedLimit(formatCount(data.limits.walkEntries), stats.stoppedAt ?? DISK.common.unknown)}</Warning>
      )}
      {stats.stoppedBy === 'user' && <Warning testId="disk-stopped-user">{T.stoppedUser(stats.stoppedAt ?? DISK.common.unknown)}</Warning>}
      {stats.overflow.count > 0 && (
        <Warning testId="disk-overflow">{T.overflow(formatCount(stats.overflow.count), sizeText(stats.overflow.bytes))}</Warning>
      )}
      {result.drives
        .filter((drive) => drive.walk === 'interrupted')
        .map((drive) => (
          <Warning key={drive.id}>
            <span data-testid="disk-interrupted" data-drive-id={drive.id}>
              <strong>{T.interruptedBold(drive.label)}</strong> {T.interruptedRest}
            </span>
          </Warning>
        ))}
      {result.drives
        .filter((drive) => drive.present === false && !drive.interrupted)
        .map((drive) => (
          <Note key={drive.id}>
            <span data-testid="disk-absent" data-drive-id={drive.id}>
              {T.absent(drive.label)}
            </span>
          </Note>
        ))}
      {result.receivedSince && (
        <Warning testId="disk-received-since">
          {T.receivedSince} <AgainButton control={control} why />
        </Warning>
      )}
    </>
  )
}

function Totals({ data, result }: { data: DiskOverview; result: DiskResult }) {
  const old = oldResultDays(data) !== null
  const cell = (key: 'sure' | 'likely' | 'ask', label: string, note: string | null) => (
    <div className="flex flex-wrap items-baseline gap-x-1">
      <dt className="font-semibold">{label}</dt>
      <dd data-testid={`disk-total-${key}`} data-value={result.totals[key].bytes} data-count={result.totals[key].count}>
        {sizeText(result.totals[key].bytes)} · {formatCount(result.totals[key].count)}개
        {note !== null && <span className="text-xs text-muted-foreground"> — {note}</span>}
      </dd>
    </div>
  )
  return (
    <>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="disk-totals">
        {cell('sure', '확실', old ? T.sureNoteOld : T.sureNote)}
        {cell('likely', '아마', T.likelyNote)}
        {cell('ask', '물어봐야 함', null)}
        {result.drives.map(
          (drive) =>
            drive.freeBytes !== null &&
            drive.totalBytes !== null && (
              <div key={drive.id} className="flex flex-wrap items-baseline gap-x-1" data-testid="disk-free" data-drive-id={drive.id}>
                <dt>{T.free(drive.label)}</dt>
                <dd data-value={drive.freeBytes}>
                  {sizeText(drive.freeBytes)} / {sizeText(drive.totalBytes)}
                  <span className="text-xs text-muted-foreground">{result.freeAsOf === 'cleanup' ? T.freeNoteCleaned : T.freeNote}</span>
                </dd>
              </div>
            ),
        )}
      </dl>
      {result.sharedBytes > 0 && (
        <Note>
          <span data-testid="disk-shared-note">{T.sharedNote(sizeText(result.sharedBytes))}</span>
        </Note>
      )}
    </>
  )
}

/** 드라이브마다 한 줄 — 훑은 파일의 합과, 훑지 못한 나머지(대략). 어디에 공간이 갔는지는 「큰 폴더」에서 본다 */
function Usage({ drives }: { drives: readonly DiskScannedDrive[] }) {
  if (drives.length === 0) return null
  return (
    <div className="space-y-1 text-sm">
      <ul className="space-y-0.5">
        {drives.map((drive) => (
          <li key={drive.id} className="flex flex-wrap items-baseline gap-x-2" data-testid="disk-usage" data-drive-id={drive.id}>
            <span>
              {T.usage(drive.label, sizeText(drive.bytes))}
              {drive.otherBytes !== null && T.usageOther(sizeText(drive.otherBytes))}
            </span>
            <TextLink to={diskSizesPath({ drive: drive.id, tab: 'folders' })}>{T.usageLink}</TextLink>
          </li>
        ))}
      </ul>
      {drives.some((drive) => drive.otherBytes !== null) && (
        <p className="text-xs text-muted-foreground" data-testid="disk-usage-note">
          {T.usageNote}
        </p>
      )}
    </div>
  )
}

/** 머리 줄의 「훑지 않은 곳 N군데」 — 들어가지 않은 곳 + 크기만 잰 곳 */
function untouchedCount(result: DiskResult): number {
  return result.untouched.notEntered + result.untouched.sizedOnly.count
}

/** 「훑지 않았거나 덜 본 곳 N군데」 — 위의 수에 읽지 못한 곳 · 크기만 센 폴더 · 다 재지 못한 저장소를 더한다 */
function lessSeenCount(result: DiskResult): number {
  return untouchedCount(result) + result.stats.unreadable + result.stats.hugeDirs + result.stats.partialRepos
}

/** 「훑지 않았거나 덜 본 곳」을 펼친 안 — 0 인 줄은 그리지 않는다 */
function UntouchedRows({ result }: { result: DiskResult }) {
  const [allPaths, setAllPaths] = useState(false)
  const u = result.untouched
  const stats = result.stats
  const gone = stats.changed + stats.vanished
  const paths = allPaths ? u.notEnteredTop : u.notEnteredTop.slice(0, NOT_ENTERED_FIRST)
  const morePaths = u.notEnteredTop.length - paths.length
  const beyond = u.notEntered - u.notEnteredTop.length
  const line = (key: string, value: number, text: string) =>
    value > 0 && (
      <li data-testid="disk-untouched-line" data-key={key} data-value={value}>
        {text}
      </li>
    )
  const any =
    u.notEntered + u.sizedOnly.count + u.programDirs + u.otherUsers + stats.unreadable + stats.hugeDirs + stats.partialRepos + stats.leftoverElsewhere.count + gone + u.links > 0
  if (!any) return <Note>{DISK.common.noRows}</Note>
  return (
    <ul className="list-disc space-y-1 pl-5">
      {u.notEntered > 0 && (
        <li data-testid="disk-untouched-line" data-key="notEntered" data-value={u.notEntered}>
          {T.notEntered(formatCount(u.notEntered))}
          {paths.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground" data-testid="disk-not-entered-paths">
              {paths.map((one) => (
                <li key={one.path} className="break-all" data-area={one.area}>
                  {one.path}
                  {' — '}
                  {NOT_ENTERED_AREA[one.area]}
                </li>
              ))}
              {morePaths === 0 && beyond > 0 && <li data-testid="disk-not-entered-beyond">{T.notEnteredMore(formatCount(beyond))}</li>}
            </ul>
          )}
          {morePaths > 0 && (
            <Button type="button" variant="outline" size="xs" className="mt-1" onClick={() => setAllPaths(true)} data-testid="disk-not-entered-more">
              {DISK.common.more}
            </Button>
          )}
        </li>
      )}
      {line('sizedOnly', u.sizedOnly.count, T.sizedOnly(formatCount(u.sizedOnly.count), sizeText(u.sizedOnly.bytes)))}
      {line('programDirs', u.programDirs, T.programDirs(formatCount(u.programDirs)))}
      {line('otherUsers', u.otherUsers, T.otherUsers(formatCount(u.otherUsers)))}
      {line('unreadable', stats.unreadable, T.unreadable(formatCount(stats.unreadable)))}
      {line('hugeDirs', stats.hugeDirs, T.hugeDirs(formatCount(stats.hugeDirs)))}
      {line('partialRepos', stats.partialRepos, T.partialRepos(formatCount(stats.partialRepos)))}
      {line('leftoverElsewhere', stats.leftoverElsewhere.count, T.leftoverElsewhere(formatCount(stats.leftoverElsewhere.count)))}
      {line('gone', gone, T.gone(formatCount(gone)))}
      {line('links', u.links, T.links(formatCount(u.links)))}
    </ul>
  )
}

function Result({ data, result, control }: { data: DiskOverview; result: DiskResult; control: ScanControl }) {
  const pick = useDiskPick(data)
  const [open, setOpen] = useState<ReadonlySet<DiskRule>>(new Set())
  const [showCloud, setShowCloud] = useState(false)
  const [showDismissed, setShowDismissed] = useState(false)
  const [showUntouched, setShowUntouched] = useState(false)
  const [showDrives, setShowDrives] = useState(false)
  const untouchedToggle = useRef<HTMLButtonElement>(null)
  // 머리 줄의 「훑지 않은 곳 N군데 ›」를 누른 뒤: 아래 줄을 펼치고 그 단추로 초점을 옮긴다(화면도 거기로 내려간다).
  const [jump, setJump] = useState(0)
  useEffect(() => {
    if (jump === 0) return
    const button = untouchedToggle.current
    if (button === null) return
    button.focus()
    // jsdom 에는 scrollIntoView 가 없다.
    if (typeof button.scrollIntoView === 'function') button.scrollIntoView({ block: 'center' })
  }, [jump])
  const toggle = (rule: DiskRule) =>
    setOpen((before) => {
      const next = new Set(before)
      if (next.has(rule)) next.delete(rule)
      else next.add(rule)
      return next
    })
  const u = result.unjudged
  const part = (sum: { count: number; bytes: number }) => T.unjudgedPart(formatCount(sum.count), sizeText(sum.bytes))
  // 머리 줄에는 실제로 훑은 드라이브만 적는다. 고르기는 했지만 훑지 못한 것(도중에 끝냄 · 끊김)은 곁에 따로 적는다 —
  // 「C: · D: 를 훑어 찾았습니다」라고 적으면 D: 도 본 것으로 읽힌다.
  const { seen: drives, unseen } = splitDrives(result)
  // 도중까지만 훑은 드라이브는 훑은 것으로 치되(본 데까지의 줄이 있다) 머리 줄에 따로 적는다.
  const cut = drives.filter((drive) => drive.walk === 'cut')
  const partlySeen = [...cut, ...unseen]
  const cleaning = control.cleaning
  const entries = formatCount(result.stats.entries)
  const took = elapsedText(result.stats.elapsedMs)
  const when = diskWhen(result.finishedAt)

  return (
    <div className={cn(DISK_BOX, 'space-y-4')} data-testid="disk-result" data-scan-id={result.scanId}>
      <div className="space-y-2">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {/* 찾기가 끝나 새 결과가 나타나면(누른 단추가 사라졌으면) 초점이 여기로 온다 */}
          <span key={result.scanId} ref={control.focusDone} tabIndex={-1} className="outline-none" data-testid="disk-result-head">
            {drives.length > 0 ? T.sub(driveNames(drives.map((drive) => drive.label)), entries, took, when) : T.subNone(entries, took, when)}
          </span>
          {partlySeen.map(
            (drive) =>
              drive.walk !== 'full' && (
                <span key={drive.id} className="font-medium" data-testid={drive.walk === 'cut' ? 'disk-result-cut' : 'disk-result-unseen'} data-drive-id={drive.id} data-walk={drive.walk}>
                  {T.walk[drive.walk](drive.label)}
                </span>
              ),
          )}
          {/* "전부 본 것은 아님"을 한눈에 알게 — 늘 있다. 다만 0군데인데 도중까지만 훑은 드라이브가 있으면 위의 글이 대신한다 */}
          {(cut.length === 0 || untouchedCount(result) > 0) && (
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto px-0 text-sm"
            onClick={() => {
              setShowUntouched(true)
              setJump((n) => n + 1)
            }}
            data-testid="disk-untouched-link"
            data-value={untouchedCount(result)}
          >
            {T.untouchedLink(formatCount(untouchedCount(result)))}
          </Button>
          )}
        </p>
        {!control.running && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="flex flex-wrap items-center gap-x-2">
              <AgainButton control={control} />
              <span className="text-xs text-muted-foreground" data-testid="disk-last-took">
                {cleaning ? DISK.cleanup.busy : control.chosen.length === 0 ? (control.canPick ? T.pickDrive : T.noDrives) : T.lastTook(elapsedText(result.stats.elapsedMs))}
              </span>
            </span>
            {control.drives.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-expanded={showDrives}
                aria-controls="disk-drives-change"
                onClick={() => setShowDrives((value) => !value)}
                data-testid="disk-drives-toggle"
              >
                {T.drivesToggle}
              </Button>
            )}
            <TextLink to={REAL_PATHS.diskRules}>{DISK.common.rulesLink}</TextLink>
          </p>
        )}
        {control.running && (
          <p className="text-sm">
            <TextLink to={REAL_PATHS.diskRules}>{DISK.common.rulesLink}</TextLink>
          </p>
        )}
        {!control.running && showDrives && <DrivePicker control={control} id="disk-drives-change" />}
      </div>
      <OldResult overview={data} control={control} />
      <Notices data={data} result={result} control={control} />
      <Totals data={data} result={result} />
      <Usage drives={drives} />

      <div className={SHEET}>
        <table className="w-full text-left text-sm" data-testid="disk-table">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="w-8 py-1 font-normal">
                <span className="sr-only">{DISK.common.colCheck}</span>
              </th>
              <th scope="col" className="py-1 font-normal">
                {T.cols.what}
              </th>
              <th scope="col" className={cn(CELL_GAP, WHY_CELL, 'py-1 font-normal')}>
                {T.cols.why}
              </th>
              <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                {T.cols.confidence}
              </th>
              <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal whitespace-nowrap')}>
                {T.cols.count}
              </th>
              <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal whitespace-nowrap')}>
                {T.cols.size}
              </th>
            </tr>
          </thead>
          {result.groups.map((group) => (
            <GroupRows key={group.group} group={group} data={data} result={result} pick={pick} open={open} onToggle={toggle} drives={drives} />
          ))}
        </table>
      </div>

      <div className="space-y-1 text-sm">
        {/* 비우기가 이 결과를 바꾼 것 — 해당하는 줄만 */}
        {result.removed.count > 0 && (
          <p data-testid="disk-result-removed" data-value={result.removed.count}>
            {DISK.cleanup.resultRemoved(formatCount(result.removed.count), sizeText(result.removed.bytes))}
          </p>
        )}
        {result.changed > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="disk-result-changed" data-value={result.changed}>
            <span>{DISK.cleanup.resultChanged(formatCount(result.changed))}</span>
            <AgainButton control={control} why />
          </p>
        )}
        {result.broken > 0 && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2" data-testid="disk-result-broken" data-value={result.broken}>
            <span>{DISK.cleanup.resultBroken(formatCount(result.broken))}</span>
            <TextLink to={REAL_PATHS.diskLog} className="whitespace-nowrap">
              {DISK.tray.logLink}
            </TextLink>
          </p>
        )}
        {/* 글과 링크를 한 문단의 빈칸으로 잇지 않는다 — 좁아져도 링크의 글이 갈리지 않고 통째로 다음 줄로 간다 */}
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="disk-never">
          <span>{T.never}</span>
          <TextLink to={`${REAL_PATHS.diskRules}#never`} className="whitespace-nowrap">
            {T.neverLink}
          </TextLink>
        </p>
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="disk-unjudged">
          <span>{T.unjudged(part(u.big), part(u.old), part(u.shots))}</span>
          <TextLink to={REAL_PATHS.diskSizes} className="whitespace-nowrap">
            {T.unjudgedLink}
          </TextLink>
        </p>
        {/* 뺀 것은 다음 찾기에도 남는다 — 여기서 펼쳐 되돌릴 수 있다. 펼쳐 둔 동안에는 수가 0 이 돼도 자리를 지킨다 */}
        {(result.dismissed > 0 || showDismissed) && (
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="disk-dismissed" data-value={result.dismissed}>
              <span>{T.dismissed(formatCount(result.dismissed))}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-expanded={showDismissed}
                aria-controls="disk-dismissed-rows"
                onClick={() => setShowDismissed((value) => !value)}
                data-testid="disk-dismissed-show"
              >
                {showDismissed ? T.hide : T.show}
              </Button>
            </p>
            {showDismissed && (
              <div id="disk-dismissed-rows" className="space-y-3" data-testid="disk-dismissed-rows">
                {result.dismissed === 0 ? <Note>{T.dismissedNone}</Note> : <Note>{T.dismissedNote}</Note>}
                {DISK_RULES.map((rule) => (
                  <FindingRows key={rule} of={{ rule }} state="dismissed" mode="rule" pick={pick} label={RULE_LABEL[rule].what} quiet />
                ))}
              </div>
            )}
          </div>
        )}
        {result.heldCloud.count > 0 && (
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="disk-held-cloud" data-value={result.heldCloud.count}>
              <span>{T.heldCloud(formatCount(result.heldCloud.count), sizeText(result.heldCloud.bytes))}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-expanded={showCloud}
                aria-controls="disk-held-cloud-rows"
                onClick={() => setShowCloud((value) => !value)}
                data-testid="disk-held-cloud-show"
              >
                {showCloud ? T.hide : T.show}
              </Button>
            </p>
            {showCloud && (
              <div id="disk-held-cloud-rows" className="space-y-3" data-testid="disk-held-cloud-rows">
                {HELD_CLOUD_RULES.map((rule) => (
                  <FindingRows key={rule} of={{ rule }} state="held-cloud" mode="rule" pick={null} label={RULE_LABEL[rule].what} quiet />
                ))}
              </div>
            )}
          </div>
        )}
        {/* 훑지 않았거나 덜 본 곳 — 드라이브 전체에서는 거의 늘 있으므로 알림 띠가 아니라 접힌 한 줄로 둔다 */}
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="disk-untouched" data-value={lessSeenCount(result)}>
            <span>{T.untouched(formatCount(lessSeenCount(result)))}</span>
            <Button
              ref={untouchedToggle}
              type="button"
              variant="outline"
              size="xs"
              aria-expanded={showUntouched}
              aria-controls="disk-untouched-rows"
              onClick={() => setShowUntouched((value) => !value)}
              data-testid="disk-untouched-show"
            >
              {showUntouched ? T.hide : T.show}
            </Button>
          </p>
          {showUntouched && (
            <div id="disk-untouched-rows" data-testid="disk-untouched-rows">
              <UntouchedRows result={result} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * 규칙을 펼친 줄 목록 아래 — 이 프로그램이 비운 줄과, 바뀌었거나 비우다 만 줄. 접혀 있고, 펼칠 때 묻는다.
 * 체크 상자도 [비울 것이 아님]도 없는 표다(고를 수 없는 줄이다).
 */
function GoneRows({ line }: { line: DiskRuleLine }) {
  const [showRemoved, setShowRemoved] = useState(false)
  const [showChanged, setShowChanged] = useState(false)
  if (line.removed === 0 && line.changed === 0) return null
  const label = RULE_LABEL[line.rule].what
  const one = (key: 'removed' | 'changed', count: number, text: string, shown: boolean, toggle: () => void) => {
    const rowsId = `disk-gone-${key}-${line.rule}`
    return (
      count > 0 && (
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid={`disk-rule-${key}`} data-value={count}>
            <span>{text}</span>
            <Button type="button" variant="outline" size="xs" aria-expanded={shown} aria-controls={rowsId} onClick={toggle} data-testid={`disk-rule-${key}-show`}>
              {shown ? T.hide : T.show}
            </Button>
          </p>
          {shown && (
            <div id={rowsId} data-testid={`disk-rule-${key}-rows`}>
              <FindingRows of={{ rule: line.rule }} state={key} mode="rule" pick={null} label={`${label} — ${text}`} />
            </div>
          )}
        </div>
      )
    )
  }
  return (
    <div className="mt-3 space-y-2">
      {one('removed', line.removed, DISK.cleanup.removedRows(formatCount(line.removed)), showRemoved, () => setShowRemoved((value) => !value))}
      {one('changed', line.changed, DISK.cleanup.changedRows(formatCount(line.changed)), showChanged, () => setShowChanged((value) => !value))}
    </div>
  )
}

/** 규칙의 "모두 고르기" 상자. 낱개로 바꾼 줄이 있으면 반쯤 고른 모습(indeterminate)이 된다 */
function RuleCheck({ label, checked, mixed, onChange }: { label: string; checked: boolean; mixed: boolean; onChange: (on: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (box.current !== null) box.current.indeterminate = mixed
  }, [mixed])
  return (
    <input
      ref={box}
      type="checkbox"
      aria-label={label}
      checked={checked}
      // 반쯤 고른 상자를 누르면 모두 고른다(낱개로 뺀 것이 다시 골라진다 — 곁의 「N개 가운데 M개 고름」이 사라져 드러난다).
      onChange={(event) => onChange(mixed ? true : event.target.checked)}
      data-testid="disk-rule-check"
      data-mixed={mixed}
    />
  )
}

/** 이 규칙에서 낱개로 바꾼 줄의 수(규칙의 체크와 다른 것만) */
function changedRows(pick: PickState, rule: DiskRule): number {
  return Object.values(pick.rows).filter((row) => row.rule === rule && row.on !== pick.rules[rule]).length
}

function GroupRows({
  group,
  data,
  result,
  pick,
  open,
  onToggle,
  drives,
}: {
  group: DiskGroupLine
  data: DiskOverview
  result: DiskResult
  pick: PickState
  open: ReadonlySet<DiskRule>
  onToggle: (rule: DiskRule) => void
  drives: readonly DiskScannedDrive[]
}) {
  // 0개인 규칙은 그리지 않는다. 다만 펼쳐 둔 규칙은 마지막 줄을 빼서 0개가 돼도(서버가 그 규칙을 내지 않아도) 줄을 지킨다 —
  // 그래야 방금 뺀 줄과 [되돌리기]가 그 자리에 남는다.
  // 줄을 모두 비운 규칙도 남긴다 — 펼쳐서 무엇을 비웠는지 볼 수 있어야 한다.
  const lines: DiskRuleLine[] = group.rules.filter((line) => line.count > 0 || line.removed > 0 || line.changed > 0 || open.has(line.rule))
  for (const rule of DISK_RULES) {
    if (DISK_RULE_INFO[rule].group !== group.group || !open.has(rule) || lines.some((line) => line.rule === rule)) continue
    lines.push({ rule, confidence: DISK_RULE_INFO[rule].confidence, count: 0, bytes: 0, removed: 0, changed: 0 })
  }
  return (
    <tbody data-testid="disk-group" data-group={group.group}>
      <tr className="border-b bg-muted/40">
        <th scope="colgroup" colSpan={6} className="px-1 py-1.5 text-left text-sm font-semibold">
          {GROUP_HEAD[group.group]}
          {group.group === 'remake' && result.held.dirs > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground" data-testid="disk-held" data-value={result.held.bytes}>
              {T.held(sizeText(result.held.bytes))}
            </span>
          )}
        </th>
      </tr>
      {lines.length === 0 && (
        <tr className="border-b">
          <td />
          <td colSpan={5} className="py-1 text-sm text-muted-foreground">
            {T.groupEmpty}
          </td>
        </tr>
      )}
      {lines.map((line) => {
        const label = RULE_LABEL[line.rule]
        const sure = DISK_RULE_INFO[line.rule].confidence === 'sure'
        const isOpen = open.has(line.rule)
        const changed = changedRows(pick, line.rule)
        const on = pick.rules[line.rule] ? line.count - changed : changed
        const rowsId = `disk-rule-rows-${line.rule}`
        const more =
          DISK_RULE_INFO[line.rule].group === 'remake'
            ? { to: REAL_PATHS.diskCode, text: T.byRepo }
            : line.rule === 'dup-elsewhere'
              ? { to: REAL_PATHS.diskDups, text: T.byGroup }
              : null
        return (
          <Fragment key={line.rule}>
            <tr className="border-b" data-testid="disk-rule" data-rule={line.rule}>
              <td className="py-1 align-top">
                {sure && (
                  <RuleCheck
                    label={T.pickAll(label.what)}
                    checked={pick.rules[line.rule]}
                    mixed={changed > 0}
                    onChange={(next) => updatePick((before) => setRule(before, line.rule, next))}
                  />
                )}
              </td>
              <td className="py-1 align-top">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-auto min-h-7 justify-start px-1 text-left whitespace-normal"
                  aria-expanded={isOpen}
                  aria-controls={rowsId}
                  onClick={() => onToggle(line.rule)}
                  data-testid="disk-rule-open"
                >
                  {label.what}
                </Button>
                {label.hint !== '' && <span className="block px-1 text-xs text-muted-foreground">{label.hint}</span>}
                {!sure && <span className="block px-1 text-xs text-muted-foreground">{T.lookAndPick}</span>}
                {changed > 0 && (
                  <span className="block px-1 text-xs" data-testid="disk-rule-picked" data-value={Math.max(0, on)}>
                    {T.pickedSome(formatCount(line.count), formatCount(Math.max(0, on)))}
                  </span>
                )}
                {more !== null && (
                  <span className="block px-1 text-xs">
                    <TextLink to={more.to}>{more.text}</TextLink>
                  </span>
                )}
              </td>
              <td className={cn(CELL_GAP, WHY_CELL, 'py-1 align-top text-muted-foreground')}>{ruleWhy(line.rule, data.limits)}</td>
              <td className={cn(CELL_GAP, 'py-1 align-top')}>
                <ConfidenceMark confidence={line.confidence} />
              </td>
              <td
                className={cn(CELL_GAP, 'py-1 text-right align-top whitespace-nowrap tabular-nums')}
                data-testid="disk-rule-count"
                data-value={line.count}
              >
                {DISK.common.count(formatCount(line.count))}
              </td>
              <td
                className={cn(CELL_GAP, 'py-1 text-right align-top whitespace-nowrap tabular-nums')}
                data-testid="disk-rule-bytes"
                data-value={line.bytes}
              >
                {sizeText(line.bytes)}
              </td>
            </tr>
            {isOpen && (
              <tr className="border-b">
                <td />
                <td colSpan={5} id={rowsId} className="py-2" data-testid="disk-rule-rows">
                  <FindingRows of={{ rule: line.rule }} state="listed" mode="rule" pick={pick} label={label.what} drives={drives} />
                  <GoneRows line={line} />
                </td>
              </tr>
            )}
          </Fragment>
        )
      })}
    </tbody>
  )
}
