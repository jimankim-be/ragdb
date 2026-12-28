import { Fragment, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useDiskCode, type DiskCodeRepo, type DiskOverview } from '../../api/disk'
import type { PickState } from '../../disk/selection'
import { DISK, elapsedText } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../../parts'
import { diskSizesPath } from '../../screens'
import { DiskTray } from './DiskTray'
import { CELL_GAP, DISK_BOX, HEAD_ROW, SIZE_CELL, TIGHT, WIDE_NOWRAP, filterDrives, useDiskPick, useScanControl, useTitleFocus, type ScanControl } from './helpers'
import { CopyButton, Crumb, DiskError, DriveSelect, FindingRows, MoreButton, NotScanned, OldResult, RunningBox, When } from './parts'
import { SHEET } from '../../lib/tone'

const T = DISK.code

/** 「디스크 정리 › 코드를 두는 폴더」 — 저장소마다 부품 · 빌드 폴더를 보인다. 명령은 적어 주기만 한다 */
export function DiskCode() {
  useTitleFocus('real-disk-code')
  const control = useScanControl()
  const overview = control.overview
  return (
    <Page title={T.title} testId="real-disk-code">
      <Crumb here={T.here} />
      {overview.isPending ? (
        <Loading />
      ) : overview.isError ? (
        <DiskError error={overview.error} />
      ) : (
        <>
          <RunningBox control={control} />
          {overview.data.result !== null ? <Repos data={overview.data} control={control} /> : !control.running && <NotScanned />}
          <Tools />
          <DiskTray overview={overview.data} />
        </>
      )}
    </Page>
  )
}

function NoRepos() {
  return (
    <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-code-no-repos">
      {T.noRepos}
    </p>
  )
}

function Repos({ data, control }: { data: DiskOverview; control: ScanControl }) {
  const pick = useDiskPick(data)
  const drives = filterDrives(data)
  const [drive, setDrive] = useState('')
  const idle = useDiskCode('idle', true, drive)
  const [showRecent, setShowRecent] = useState(false)
  const days = DISK.rules.days(data.limits.repoIdleDays)
  const picker = <DriveSelect drives={drives} value={drive} onChange={setDrive} testId="disk-code-drive" />

  // 고르개는 불러오는 동안에도 같은 자리에 둔다 — 드라이브를 바꿔도 초점이 남는다.
  if (idle.isPending || idle.isError) {
    return (
      <div className={cn(DISK_BOX, 'space-y-3')} data-testid="disk-code">
        <OldResult overview={data} control={control} />
        {picker}
        {idle.isPending ? <Loading /> : <ErrorNote error={idle.error} />}
      </div>
    )
  }
  const summary = idle.data.pages[0]!.summary
  const repos = idle.data.pages.flatMap((page) => page.repos)
  // 저장소를 하나도 찾지 못했고 올린 폴더도 없을 때 — 모든 드라이브를 볼 때만(한 드라이브로 거른 빈 표와 헷갈리지 않게)
  if (drive === '' && summary.repos === 0 && repos.length === 0) return <NoRepos />

  // 드라이브 하나로 거른 동안: 서버가 저장소 수(repos · idleRepos · recentRepos …)도 그 드라이브 것으로 준다(dirs · bytes 와 같은 드라이브).
  // 문장 앞에 드라이브 이름을 적어 어느 드라이브의 수인지 드러낸다. 걸린 시간은 찾기 전체의 값이라 거른 동안에는 적지 않는다.
  const one = drive === '' ? null : (drives.find((item) => item.id === drive) ?? null)

  return (
    <div className={cn(DISK_BOX, 'space-y-3')} data-testid="disk-code">
      <OldResult overview={data} control={control} />
      {picker}
      {!control.running && (
        <p className="text-sm" data-testid="disk-code-sub" data-repos={summary.repos} data-dirs={summary.dirs} data-bytes={summary.bytes}>
          {one === null
            ? T.sub(formatCount(summary.repos), formatCount(summary.dirs), sizeText(summary.bytes), elapsedText(summary.elapsedMs))
            : T.subDrive(one.label, formatCount(summary.repos), formatCount(summary.dirs), sizeText(summary.bytes))}
        </p>
      )}
      <h2 className="text-[0.9375rem] font-bold" data-testid="disk-code-idle-head">
        {T.idleHead(days, formatCount(summary.idleRepos), formatCount(summary.idleReposWithDirs))}
      </h2>
      {repos.length === 0 ? <Note>{one === null ? T.none : T.noneDrive}</Note> : <RepoTable repos={repos} pick={pick} held={false} />}
      {idle.hasNextPage && <MoreButton onClick={() => void idle.fetchNextPage()} busy={idle.isFetchingNextPage} />}

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="disk-code-recent" data-value={summary.recentRepos}>
        <span>{T.recent(days, formatCount(summary.recentRepos))}</span>
        {summary.recentRepos > 0 && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            aria-expanded={showRecent}
            aria-controls="disk-code-recent-rows"
            onClick={() => setShowRecent((value) => !value)}
            data-testid="disk-code-recent-show"
          >
            {showRecent ? T.hide : T.show}
          </Button>
        )}
      </p>
      {showRecent && (
        <div id="disk-code-recent-rows" data-testid="disk-code-recent-rows">
          <Recent drive={drive} />
        </div>
      )}
    </div>
  )
}

/** 최근에 손대 올리지 않은 저장소 — 같은 꼴의 표를 체크 상자 없이 */
function Recent({ drive }: { drive: string }) {
  const recent = useDiskCode('recent', true, drive)
  if (recent.isPending) return <Loading />
  if (recent.isError) return <ErrorNote error={recent.error} />
  const repos = recent.data.pages.flatMap((page) => page.repos)
  return (
    <div className="space-y-2">
      {repos.length === 0 ? <Note>{T.none}</Note> : <RepoTable repos={repos} pick={null} held />}
      {recent.hasNextPage && <MoreButton onClick={() => void recent.fetchNextPage()} busy={recent.isFetchingNextPage} />}
    </div>
  )
}

function RepoTable({ repos, pick, held }: { repos: DiskCodeRepo[]; pick: PickState | null; held: boolean }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const toggle = (no: number) =>
    setOpen((before) => {
      const next = new Set(before)
      if (next.has(no)) next.delete(no)
      else next.add(no)
      return next
    })
  return (
    <div className={SHEET}>
      <table className="w-full text-left text-sm" data-testid="disk-code-table">
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className="py-1 font-normal">
              {T.cols.repo}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
              {T.cols.dirs}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
              {T.cols.size}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.touched}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.sure}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              <span className="sr-only">{DISK.common.copy}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {/* 저장소 하나 = 줄 둘(값들, 그 아래 경로). 경로를 이름 칸에 두면 좁은 화면에서 여러 줄로 접힌다 */}
          {repos.map((repo) => {
            const isOpen = open.has(repo.no)
            const rowsId = `disk-repo-rows-${held ? 'recent' : 'idle'}-${repo.no}`
            return (
              <Fragment key={repo.no}>
                <tr data-testid="disk-repo" data-no={repo.no}>
                  <td className="pt-1 align-top">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-auto min-h-7 justify-start px-1 text-left whitespace-normal"
                      aria-expanded={isOpen}
                      aria-controls={rowsId}
                      onClick={() => toggle(repo.no)}
                      data-testid="disk-repo-open"
                    >
                      {repo.name}
                    </Button>
                  </td>
                  <td
                    className={cn(CELL_GAP, TIGHT, 'pt-1 text-right align-top whitespace-nowrap tabular-nums')}
                    data-testid="disk-repo-dirs"
                    data-value={repo.dirs}
                  >
                    {DISK.common.count(formatCount(repo.dirs))}
                  </td>
                  <td className={cn(CELL_GAP, SIZE_CELL, 'pt-1 text-right align-top tabular-nums')}>
                    <span className="whitespace-nowrap" data-testid="disk-repo-bytes" data-value={repo.bytes}>
                      {sizeText(repo.bytes)}
                    </span>
                    {repo.partial && (
                      <span className="block text-xs text-muted-foreground @2xl:whitespace-nowrap" data-testid="disk-repo-partial">
                        {T.partial}
                      </span>
                    )}
                  </td>
                  <td className={cn(CELL_GAP, WIDE_NOWRAP, 'pt-1 align-top text-muted-foreground')}>
                    <When value={repo.lastTouchedAt} />
                  </td>
                  <td className={cn(CELL_GAP, WIDE_NOWRAP, 'pt-1 align-top tabular-nums')} data-testid="disk-repo-sure">
                    {repo.sure.count > 0 ? (
                      <>
                        <span className="whitespace-nowrap">{DISK.common.count(formatCount(repo.sure.count))} ·</span>{' '}
                        <span className="whitespace-nowrap">{sizeText(repo.sure.bytes)}</span>
                      </>
                    ) : (
                      DISK.common.unknown
                    )}
                  </td>
                  <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
                    <CopyButton name={repo.name} kind="dir" folderPath={repo.path} />
                  </td>
                </tr>
                <tr className={cn(repo.sharedBytes <= 0 && 'border-b')}>
                  <td colSpan={6} className="px-1 pb-1 text-xs break-all text-muted-foreground" data-testid="disk-repo-path">
                    {repo.path}
                  </td>
                </tr>
                {repo.sharedBytes > 0 && (
                  <tr className="border-b">
                    <td colSpan={6} className="px-1 pb-1 text-xs text-muted-foreground" data-testid="disk-repo-shared">
                      {DISK.common.shared(sizeText(repo.sharedBytes))}
                    </td>
                  </tr>
                )}
                {isOpen && (
                  <tr className="border-b">
                    <td colSpan={6} id={rowsId} className="py-2 pl-4" data-testid="disk-repo-rows">
                      {/* 올린 저장소는 뺀 폴더도 함께 보인다(흐린 줄 + [되돌리기]) — 저장소 줄은 뺀 폴더만 남아도 나오기 때문이다 */}
                      <FindingRows
                        of={{ repo: repo.no }}
                        state={held ? 'held-recent' : 'listed'}
                        mode="repo"
                        pick={pick}
                        label={repo.name}
                        withDismissed={!held}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 이 프로그램이 비울 것으로 올리지 않는 것 — 도구의 정리 명령을 적어 주기만 한다.
 * 그 자리들(AppData · 도구 폴더 · 가상 디스크)의 크기는 이제 잰다 — 「큰 폴더」로 잇는다.
 */
function Tools() {
  const [open, setOpen] = useState(false)
  return (
    <Section title={T.toolsTitle} testId="disk-code-tools">
      <p className="text-sm">{T.tools}</p>
      <p className="text-sm" data-testid="disk-code-tools-sizes">
        {T.toolsSizes} <TextLink to={diskSizesPath({ tab: 'folders' })}>{T.toolsSizesLink}</TextLink>
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={open}
        aria-controls="disk-code-commands"
        onClick={() => setOpen((value) => !value)}
        data-testid="disk-code-tools-show"
      >
        {T.toolsShow}
      </Button>
      {open && (
        <div id="disk-code-commands" className="space-y-1 text-sm" data-testid="disk-code-commands">
          <ul className="space-y-0.5">
            {T.commands.map(([command, note]) => (
              <li key={command}>
                <code className="font-mono text-xs">{command}</code>
                {note !== '' && <span className="text-xs text-muted-foreground"> — {note}</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{T.windowsTemp}</p>
          <p className="text-xs text-muted-foreground" data-testid="disk-code-windows-old">
            {T.windowsOld}
          </p>
        </div>
      )}
    </Section>
  )
}
