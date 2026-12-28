import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useDiskDups, useDiskWatch, type DiskDupGroup, type DiskDupMember, type DiskOverview, type DupFilter } from '../../api/disk'
import { isLastOfGroup, isRowOn, rememberGroup, setRow, updatePick, type PickState } from '../../disk/selection'
import { DISK } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page } from '../../parts'
import { StateNote } from './DiskClean'
import { DiskTray } from './DiskTray'
import { CELL_GAP, DISK_BOX, HEAD_ROW, TIGHT, WIDE_NOWRAP, filterDrives, limitsOf, useDiskPick, useSameScan, useTitleFocus } from './helpers'
import { CopyButton, Crumb, DiskError, DriveSelect, FirstScanRunning, MoreButton, NotScanned, OldResult, Rescanning, When } from './parts'
import { SHEET } from '../../lib/tone'

const T = DISK.dups
const FILTERS: readonly DupFilter[] = ['all', 'undecided', 'downloads']

/**
 * 「디스크 정리 › 다른 폴더에 있는 똑같은 파일」 — 내용이 같은 파일을 묶음으로. 묶음마다 한 벌은 남긴다.
 * 찾기가 도는 동안에는 한 줄로 알리고(아래는 앞선 결과다), 끝나면 첫 화면의 값과 묶음을 다시 받는다(useDiskWatch).
 */
export function DiskDups() {
  useTitleFocus('real-disk-dups')
  const watch = useDiskWatch()
  const overview = watch.overview
  return (
    <Page title={T.title} testId="real-disk-dups">
      <Crumb here={T.here} />
      {overview.isPending ? (
        <Loading />
      ) : overview.isError ? (
        <DiskError error={overview.error} />
      ) : (
        <>
          {overview.data.result === null ? watch.running ? <FirstScanRunning /> : <NotScanned /> : <Groups data={overview.data} running={watch.running} />}
          <DiskTray overview={overview.data} />
        </>
      )}
    </Page>
  )
}

function Groups({ data, running }: { data: DiskOverview; running: boolean }) {
  const pick = useDiskPick(data)
  const [filter, setFilter] = useState<DupFilter>('all')
  const drives = filterDrives(data)
  const [drive, setDrive] = useState('')
  const dups = useDiskDups(filter, true, drive)
  // 이보다 작은 파일은 견주지 않았다 — 후보가 넘치면 서버가 올린 값이다
  const floor = data.result?.stats.dupFloorBytes ?? limitsOf(data).dupMinBytes
  const pages = dups.data?.pages ?? []
  const first = pages[0]
  // 묶음을 연 채 새 찾기가 끝나면 [더 보기]가 새 찾기의 쪽을 옛 쪽 뒤에 이을 수 있다 — 그러면 처음부터 다시 받는다.
  useSameScan(
    pages.map((page) => page.scanId),
    data.result?.scanId ?? null,
    dups.isFetching,
    dups.refetch,
  )
  const summary = first?.summary
  const groups = pages.filter((page) => page.scanId === first?.scanId).flatMap((page) => page.groups)

  return (
    <div className={cn(DISK_BOX, 'space-y-3')} data-testid="disk-dups">
      {running && <Rescanning />}
      <OldResult overview={data} />
      {summary !== undefined && (
        <p className="text-sm" data-testid="disk-dups-sub" data-groups={summary.groups} data-bytes={summary.spareBytes}>
          {T.sub(formatCount(summary.groups), formatCount(summary.spareFiles), sizeText(summary.spareBytes))}
        </p>
      )}
      {summary !== undefined && summary.skippedGroups > 0 && (
        <Note>
          <span data-testid="disk-dups-skipped">{T.skipped(formatCount(summary.skippedGroups))}</span>
        </Note>
      )}
      <DriveSelect drives={drives} value={drive} onChange={setDrive} testId="disk-dups-drive" />
      <div className="flex flex-wrap gap-2" role="group" aria-label={T.filterLabel}>
        {FILTERS.map((key) => (
          <Button
            key={key}
            type="button"
            variant={filter === key ? 'secondary' : 'outline'}
            size="sm"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            data-testid="disk-dups-filter"
            data-filter={key}
          >
            {key === 'all'
              ? T.filter.all()
              : key === 'downloads'
                ? T.filter.downloads()
                : T.filter.undecided(summary === undefined ? '' : formatCount(summary.undecided)).trim()}
          </Button>
        ))}
      </div>

      {dups.isPending ? (
        <Loading />
      ) : dups.isError ? (
        <ErrorNote error={dups.error} />
      ) : groups.length === 0 ? (
        <Note>{T.none}</Note>
      ) : (
        <div className={SHEET}>
          <table className="w-full text-left text-sm" data-testid="disk-dups-table">
            <thead>
              <tr className={HEAD_ROW}>
                <th scope="col" className="w-12 py-1 font-normal">
                  <span className="sr-only">{DISK.common.colCheck}</span>
                </th>
                <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                  {T.cols.file}
                </th>
                <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal whitespace-nowrap')}>
                  {T.cols.where}
                </th>
                <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
                  {T.cols.size}
                </th>
                <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                  {T.cols.modified}
                </th>
                <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                  <span className="sr-only">{DISK.common.copy}</span>
                </th>
              </tr>
            </thead>
            {groups.map((group) => (
              <GroupRows key={group.no} group={group} pick={pick} />
            ))}
          </table>
        </div>
      )}
      {dups.hasNextPage && <MoreButton onClick={() => void dups.fetchNextPage()} busy={dups.isFetchingNextPage} />}

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>{T.order}</p>
        <p data-testid="disk-dups-not-compared">{T.notCompared(sizeText(floor))}</p>
      </div>
    </div>
  )
}

function GroupRows({ group, pick }: { group: DiskDupGroup; pick: PickState }) {
  return (
    <tbody data-testid="disk-dup-group" data-no={group.no}>
      <tr className="border-b bg-muted/40">
        <th scope="colgroup" colSpan={6} className="px-1 py-1.5 text-sm font-semibold">
          {T.groupHead(formatCount(group.no), formatCount(group.copies), formatCount(group.copies - 1), sizeText(group.spareBytes))}
          {group.undecidedWhy !== null && (
            <span className="block text-xs font-normal text-muted-foreground" data-testid="disk-dup-undecided">
              {T.undecided(group.undecidedWhy)}
            </span>
          )}
        </th>
      </tr>
      {group.members.map((member) => (
        <MemberRow key={member.seq} group={group} member={member} pick={pick} />
      ))}
    </tbody>
  )
}

function MemberRow({ group, member, pick }: { group: DiskDupGroup; member: DiskDupMember; pick: PickState }) {
  const kept = member.state === 'kept' || (member.role === 'keep' && member.state === 'listed')
  // 올린 벌(listed)만 고를 수 있다. 뺀 벌 · 비운 벌 · 바뀐 벌은 흐리게 두고 까닭을 곁에 적는다.
  const gone = !kept && member.state !== 'listed'
  const last = !kept && !gone && isLastOfGroup(pick, group, member.seq)
  return (
    // 벌 하나 = 줄 둘(값들, 그 아래 경로). 경로를 「있는 곳」 칸에 두면 좁은 화면에서 여러 줄로 접힌다
    <>
      <tr className={cn(gone && 'opacity-60')} data-testid="disk-dup-member" data-seq={member.seq} data-role={member.role}>
        <td className="pt-1 align-top">
          {kept ? (
            <span
              className="inline-block rounded border border-emerald-500/50 bg-emerald-500/10 px-1.5 py-0.5 text-xs whitespace-nowrap"
              data-testid="disk-dup-keep"
            >
              {T.keep}
            </span>
          ) : gone ? null : (
            <input
              type="checkbox"
              aria-label={DISK.common.pickLabel(`${member.name} · ${member.placeLabel}`)}
              checked={isRowOn(pick, member.seq, member.rule)}
              disabled={last}
              onChange={(event) => {
                const on = event.target.checked
                updatePick((before) =>
                  setRow(rememberGroup(before, group), { seq: member.seq, rule: member.rule, bytes: member.sizeBytes }, on),
                )
              }}
              data-testid="disk-dup-check"
            />
          )}
        </td>
        <td className={cn(CELL_GAP, 'pt-1 align-top')}>
          <span className="break-all">{member.name}</span>
          {kept && group.keepWhy !== null && <span className="block text-xs text-muted-foreground">{T.keepWhy[group.keepWhy]}</span>}
          {last && (
            <span className="block text-xs text-muted-foreground" data-testid="disk-dup-last">
              {T.lastOne}
            </span>
          )}
          {gone && (
            <span className="block">
              <StateNote state={member.state} />
            </span>
          )}
        </td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top whitespace-nowrap')}>{member.placeLabel}</td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 text-right align-top whitespace-nowrap tabular-nums')}>{sizeText(member.sizeBytes)}</td>
        <td className={cn(CELL_GAP, WIDE_NOWRAP, 'pt-1 align-top text-muted-foreground')}>
          <When value={member.modifiedAt} />
        </td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
          <CopyButton name={member.name} kind="file" folderPath={member.folderPath} />
        </td>
      </tr>
      <tr className={cn('border-b', gone && 'opacity-60')}>
        <td />
        <td colSpan={5} className={cn(CELL_GAP, 'pb-1 text-xs break-all text-muted-foreground')} data-testid="disk-dup-path">
          {member.path}
        </td>
      </tr>
    </>
  )
}
