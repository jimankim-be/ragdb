import { cn } from 'cn'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { DISK_RULE_INFO, DISK_SIZE_TABS, useDiskSizes, useDiskWatch, type DiskOverview, type DiskSizeRow, type DiskSizeTab } from '../../api/disk'
import { entryKey, findingOf, isRowOn, pickEntry, updatePick, type PickState } from '../../disk/selection'
import { DISK, SIZES_TAB_LABEL, SIZES_TAB_WHY } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { StateNote } from './DiskClean'
import { DiskTray } from './DiskTray'
import { CELL_GAP, DISK_BOX, HEAD_ROW, TIGHT, WIDE_NOWRAP, driveIn, filterDrives, limitsOf, sizeOrDash, useDiskPick, useSameScan, useTitleFocus } from './helpers'
import { ConfidenceMark, CopyButton, Crumb, DiskError, DriveSelect, FirstScanRunning, MoreButton, NotScanned, OldResult, Rescanning, When } from './parts'

const T = DISK.sizes
/** 내용을 알 수 없는 종류(그림 · 영상 · 소리) — 확장자로만 본다 */
const MEDIA = /\.(png|jpe?g|gif|bmp|webp|heic|tiff?|mp4|mov|avi|mkv|wmv|webm|m4v|mp3|wav|flac|m4a|aac|ogg)$/i

/**
 * 「디스크 정리 › 크기와 나이로 보기」 — 판정하지 않는다. 크다 · 오래됐다는 사실만 보여 주고 직접 고른다.
 * 끝난 찾기의 줄을 읽는다(드라이브를 다시 훑지 않는다). 「큰 폴더」는 어디에 공간이 갔는지 보여 주기만 하고 고르지 않는다.
 * 찾기가 도는 동안에는 한 줄로 알리고(아래는 앞선 결과다), 끝나면 첫 화면의 값과 줄 목록을 다시 받는다(useDiskWatch).
 */
export function DiskSizes() {
  useTitleFocus('real-disk-sizes')
  const watch = useDiskWatch()
  const overview = watch.overview
  return (
    <Page title={T.title} testId="real-disk-sizes">
      <Crumb here={T.here} />
      <p className="text-sm">{T.sub}</p>
      {overview.isPending ? (
        <Loading />
      ) : overview.isError ? (
        <DiskError error={overview.error} />
      ) : (
        <>
          {overview.data.result === null ? watch.running ? <FirstScanRunning /> : <NotScanned /> : <Files data={overview.data} running={watch.running} />}
          <DiskTray overview={overview.data} />
        </>
      )}
    </Page>
  )
}

function Files({ data, running }: { data: DiskOverview; running: boolean }) {
  const [params, setParams] = useSearchParams()
  const drives = filterDrives(data)
  // 주소에는 서버가 지은 드라이브 번호와 갈래 이름만 싣는다. 지금 결과에 없는 번호는 「모든 드라이브」로 본다.
  const drive = driveIn(drives, params.get('d'))
  const askedTab = params.get('tab')
  const tab: DiskSizeTab = DISK_SIZE_TABS.find((one) => one === askedTab) ?? 'big'
  const go = (next: { d?: string; tab?: DiskSizeTab }) => {
    const d = next.d ?? drive
    const to: Record<string, string> = { tab: next.tab ?? tab }
    if (d !== '') to.d = d
    setParams(to, { replace: true })
  }

  const pick = useDiskPick(data)
  const sizes = useDiskSizes(tab, drive, true)
  const pages = sizes.data?.pages ?? []
  const first = pages[0]
  // 목록을 연 채 새 찾기가 끝나면 [더 보기]가 새 찾기의 쪽을 옛 쪽 뒤에 이을 수 있다(번호가 겹친다) —
  // 쪽마다의 찾기 번호가 다르면 처음부터 다시 받고, 그동안에는 첫 쪽과 같은 찾기의 줄만 그린다.
  useSameScan(
    pages.map((page) => page.scanId),
    data.result?.scanId ?? null,
    sizes.isFetching,
    sizes.refetch,
  )
  const rows = pages.filter((page) => page.scanId === first?.scanId).flatMap((page) => page.rows.rows)
  const limits = limitsOf(data)
  const folders = tab === 'folders'
  const cols = folders ? T.colsFolders : T.cols
  // 합계 줄의 드라이브 이름: 고른 드라이브, 하나뿐이면 그 드라이브, 아니면 「모든 드라이브」
  const driveLabel = drives.find((one) => one.id === (first?.drive ?? drive))?.label ?? (drives.length === 1 ? drives[0]!.label : DISK.common.allDrives)

  return (
    <div className={cn(DISK_BOX, 'space-y-3')} data-testid="disk-sizes">
      {running && <Rescanning />}
      <OldResult overview={data} />
      {data.result !== null && data.result.removed.count > 0 && (
        <Note>
          <span data-testid="disk-sizes-after-clean">{T.afterClean}</span>
        </Note>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <DriveSelect drives={drives} value={drive} onChange={(id) => go({ d: id })} testId="disk-sizes-drive" />
        <div className="flex flex-wrap gap-2" role="group" aria-label={T.tabsLabel}>
          {DISK_SIZE_TABS.map((one) => (
            <Button
              key={one}
              type="button"
              variant={tab === one ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={tab === one}
              onClick={() => go({ tab: one })}
              data-testid="disk-sizes-tab"
              data-tab={one}
            >
              {SIZES_TAB_LABEL[one]}
            </Button>
          ))}
        </div>
      </div>
      {tab === 'old' && (
        <p className="text-xs text-muted-foreground" data-testid="disk-sizes-desc">
          {T.oldNote(sizeText(limits.oldMinBytes))}
        </p>
      )}
      {folders && (
        <p className="text-xs text-muted-foreground" data-testid="disk-sizes-desc">
          {T.foldersNote(sizeText(limits.folderMinBytes))}
        </p>
      )}

      {sizes.isPending ? (
        <Loading />
      ) : sizes.isError ? (
        <ErrorNote error={sizes.error} />
      ) : first === undefined ? null : (
        <>
          <p className="text-sm" data-testid="disk-sizes-sum" data-count={first.total.count} data-bytes={first.total.bytes}>
            {folders
              ? T.sumFolders(driveLabel, formatCount(first.rows.total))
              : T.sum(driveLabel, SIZES_TAB_LABEL[first.tab], formatCount(first.total.count), sizeText(first.total.bytes))}
            {/* 훑으며 센 것이 담아 둔 줄보다 많다 — 작은 것은 담지 않았다 */}
            {!folders && first.rows.total < first.total.count && (
              <span className="text-muted-foreground" data-testid="disk-sizes-stored" data-value={first.rows.total}>
                {' '}
                {T.stored(formatCount(first.rows.total))}
              </span>
            )}
          </p>
          {rows.length === 0 ? (
            <Note>{T.none}</Note>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm" data-testid="disk-sizes-table">
                <thead>
                  <tr className={HEAD_ROW}>
                    {/* 「큰 폴더」에는 고르기 칸이 없다 — 폴더는 고르지 않는다(표 위 설명이 말한다) */}
                    {!folders && (
                      <th scope="col" className="w-6 py-1 font-normal">
                        <span className="sr-only">{DISK.common.colCheck}</span>
                      </th>
                    )}
                    <th scope="col" className="py-1 font-normal">
                      {cols.file}
                    </th>
                    <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
                      {cols.size}
                    </th>
                    <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                      {cols.modified}
                    </th>
                    <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                      <span className="sr-only">{DISK.common.copy}</span>
                    </th>
                  </tr>
                </thead>
                {rows.map((row) => (
                  <FileRow key={`${tab}:${row.no}`} row={row} tab={tab} pick={pick} />
                ))}
              </table>
            </div>
          )}
          {sizes.hasNextPage && <MoreButton onClick={() => void sizes.fetchNextPage()} busy={sizes.isFetchingNextPage} />}
          {!folders && rows.some((row) => MEDIA.test(row.name)) && (
            <Note>
              <span data-testid="disk-sizes-media">{T.media}</span>
            </Note>
          )}
        </>
      )}
    </div>
  )
}

function FileRow({ row, tab, pick }: { row: DiskSizeRow; tab: DiskSizeTab; pick: PickState }) {
  const dir = row.kind === 'dir'
  const folders = tab === 'folders'
  // 올라 있는 줄(listed)만 findingSeq 가 온다. 찾은 줄이지만 올라 있지 않은 것(뺀 줄 · 비운 줄 · 바뀐 줄 따위)은
  // 서버가 고를 수 없는 줄로 주고(selectable false · findingSeq null) 그 상태를 findingState 로 알린다 —
  // 상자도 「올라 있음」도 그리지 않으므로 고른 것 판의 합계와 어긋나지 않는다.
  const listed = row.findingSeq !== null
  const heldState = row.findingState !== null && row.findingState !== 'listed' ? row.findingState : null
  // 올라 있는 줄: 그 줄의 규칙을 알고 낱개로 고를 수 있는 규칙일 때만 상자를 그린다(그 규칙 줄의 체크와 한 몸이다).
  const finding = findingOf(row)
  const checked = finding !== null ? isRowOn(pick, finding.seq, finding.rule) : !listed && pick.entries[entryKey(tab, row.no)] !== undefined
  // 폴더 줄과 고를 수 없는 줄(크기만 잰 곳의 파일 · 뺀 줄 따위)은 상자를 그리지 않는다.
  const canCheck = !dir && row.selectable && (!listed || finding !== null)
  // 고를 수 없는 까닭은 경로 아랫줄에 작은 글로 적는다(첫 칸에 두면 좁은 화면에서 이름 칸을 밀어낸다).
  // 「폴더는 여기서 고르지 않습니다」는 표 위 설명이 이미 말하므로 줄마다 되풀이하지 않는다 — 자리의 까닭(프로그램 폴더 따위)만 적는다.
  // 찾은 줄의 상태를 아는 줄은 서버의 글을 견주지 않고 그 상태의 곁글을 쓴다(줄 목록과 같은 글).
  const lockedWhy = heldState !== null || canCheck || row.lockedWhy === null || (dir && row.lockedWhy === T.folderLocked) ? null : row.lockedWhy
  return (
    // 줄 하나 = tbody 하나(줄 둘: 값들, 그 아래 경로). 경로를 이름 칸에 두면 좁은 화면에서 여러 줄로 접힌다
    <tbody className="border-b last:border-b-0" data-testid="disk-size-row" data-no={row.no} data-kind={row.kind}>
      <tr>
        {/* 첫 칸은 체크 상자 너비만 쓴다. 「큰 폴더」 갈래에는 이 칸이 없다 */}
        {!folders && (
          <td className="w-6 pt-1 pr-2 align-top" data-testid="disk-size-check-cell">
            {canCheck && (
              <input
                type="checkbox"
                aria-label={DISK.common.pickLabel(row.name)}
                checked={checked}
                onChange={(event) => {
                  const on = event.target.checked
                  updatePick((before) => pickEntry(before, tab, row, SIZES_TAB_WHY[tab], on))
                }}
                data-testid="disk-size-check"
              />
            )}
          </td>
        )}
        <td className="pt-1 align-top">
          {/* 이름과 드라이브 글자 사이에 진짜 빈칸과 구분 글자를 둔다 — 여백만 두면 읽개가 둘을 붙여 읽는다 */}
          <span className="break-all">{row.name}</span>
          {' · '}
          <span className="text-xs text-muted-foreground">{row.driveLabel}</span>
        </td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 text-right align-top tabular-nums')}>
          <span className="whitespace-nowrap">{sizeOrDash(row.sizeBytes)}</span>
          {row.sizeIsFloor && (
            <span className="block text-xs text-muted-foreground @2xl:whitespace-nowrap" data-testid="disk-size-floor">
              {DISK.common.sizeFloor}
            </span>
          )}
        </td>
        <td className={cn(CELL_GAP, WIDE_NOWRAP, 'pt-1 align-top text-muted-foreground')}>
          {dir ? (
            <span data-testid="disk-size-files">{row.fileCount === null ? DISK.common.unknown : T.fileCount(formatCount(row.fileCount))}</span>
          ) : (
            <When value={row.modifiedAt} />
          )}
        </td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
          <CopyButton name={row.name} kind={row.kind} folderPath={row.folderPath} />
        </td>
      </tr>
      <tr>
        {!folders && <td />}
        <td colSpan={4} className="pb-1">
          <span className="block text-xs break-all text-muted-foreground" data-testid="disk-size-path">
            {row.path}
          </span>
          {lockedWhy !== null && (
            <span className="block text-xs text-muted-foreground" data-testid="disk-size-locked">
              {lockedWhy}
            </span>
          )}
          {heldState !== null && (
            <span className="block" data-testid="disk-size-locked">
              <StateNote state={heldState} />
            </span>
          )}
          {/* 이 줄의 체크는 디스크 정리의 것이다 — 확실한 규칙의 줄이면 처음부터 체크돼 있으므로 까닭(확실함)과 가는 길을 곁에 둔다 */}
          {listed && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground" data-testid="disk-size-listed">
              <span>
                {T.listed}
                {/* 이 화면에서 켜고 끌 수 있는 줄만 — 켜면 [비우기]에 함께 든다 */}
                {finding !== null && T.listedClean}
              </span>
              {row.findingRule !== null && <ConfidenceMark confidence={DISK_RULE_INFO[row.findingRule].confidence} />}
              <TextLink to={REAL_PATHS.disk}>{T.listedLink}</TextLink>
            </span>
          )}
        </td>
      </tr>
    </tbody>
  )
}
