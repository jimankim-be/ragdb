import { Fragment, useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { CLEANUP_ITEMS_SHOWS, useCleanupItems, useCleanupLog, type CleanupItemsShow, type DiskCleanupItem, type DiskCleanupState } from '../../api/disk'
import { copyText } from '../../disk/export'
import { DISK, OUTCOME_LABEL, asSentence } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { CELL_GAP, DISK_BOX, HEAD_ROW, OFF_LOOK, SIZE_CELL, TIGHT, WIDE_NOWRAP, diskWhen, sizeOrDash, useTitleFocus } from './helpers'
import { Crumb, DiskError, MoreButton, When } from './parts'
import { SHEET } from '../../lib/tone'

const T = DISK.cleanup.log
const WARN_MARK = 'inline-block rounded border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 text-xs whitespace-nowrap'

/**
 * 「디스크 정리 › 정리 기록」 — 이 프로그램이 원래 파일에 손댄 것(무엇을 · 언제 · 어느 길로 · 건너뛴 것과 까닭).
 * 디스크는 PC 하나의 것이므로 작업 공간을 가리지 않고 이 PC 에서 비운 것을 모두 보인다.
 * 읽기만 한다. 여기서 되살리거나 다시 지우는 길은 없다.
 */
export function DiskLog() {
  useTitleFocus('real-disk-log')
  const log = useCleanupLog()
  const runs = log.data?.pages.flatMap((page) => page.runs) ?? []
  return (
    <Page title={T.title} testId="real-disk-log">
      <Crumb here={T.here} />
      <p className="text-sm">{T.sub}</p>
      {log.isPending ? (
        <Loading text={T.loading} />
      ) : log.isError ? (
        <div className="space-y-2">
          <DiskError error={log.error} />
          <Button type="button" variant="outline" size="xs" onClick={() => void log.refetch()} data-testid="disk-log-retry">
            {DISK.common.retry}
          </Button>
        </div>
      ) : runs.length === 0 ? (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="disk-log-empty">
          {T.empty} <TextLink to={REAL_PATHS.disk}>{DISK.common.toHome}</TextLink>
        </p>
      ) : (
        <div className={cn(DISK_BOX, 'space-y-3')}>
          <Runs runs={runs} />
          {log.hasNextPage && <MoreButton onClick={() => void log.fetchNextPage()} busy={log.isFetchingNextPage} />}
        </div>
      )}
    </Page>
  )
}

function sumText(sum: { count: number; bytes: number }): string {
  return sum.count === 0 ? DISK.common.unknown : T.sum(formatCount(sum.count), sizeText(sum.bytes))
}

/** 건너뜀 · 못 함 = 건너뜀 + 지우지 못함 + 일부만 지움 + 확인하지 못함 */
function missedOf(run: DiskCleanupState): number {
  const t = run.totals
  return t.skipped.count + t.failed.count + t.partial.count + t.unverified.count
}

function Runs({ runs }: { runs: readonly DiskCleanupState[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) =>
    setOpen((before) => {
      const next = new Set(before)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <div className={SHEET}>
      <table className="w-full text-left text-sm" aria-label={T.tableLabel} data-testid="disk-log-table">
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className="py-1 font-normal">
              {T.cols.when}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.purged}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.trashed}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.missed}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              {T.cols.status}
            </th>
            <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
              <span className="sr-only">{T.cols.open}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const isOpen = open.has(run.cleanupId)
            const rowsId = `disk-log-items-${run.cleanupId}`
            const missed = missedOf(run)
            // 멈춘 비우기에서 차례가 오지 않은 줄 — 건너뛴 것이 없어도 이 칸이 비어 보이지 않게 한다.
            const notRun = run.totals.notRun.count
            const missedParts = [...(missed > 0 ? [DISK.common.count(formatCount(missed))] : []), ...(notRun > 0 ? [T.notRun(formatCount(notRun))] : [])]
            const when = diskWhen(run.startedAt)
            return (
              <Fragment key={run.cleanupId}>
                <tr className={cn(!isOpen && 'border-b')} data-testid="disk-log-run" data-cleanup-id={run.cleanupId} data-status={run.status}>
                  <td className={cn(WIDE_NOWRAP, 'py-1 align-top')}>
                    <When value={run.startedAt} />
                    {!run.mine && (
                      <span className="block text-xs text-muted-foreground" data-testid="disk-log-workspace">
                        {T.workspace(run.workspaceName)}
                      </span>
                    )}
                  </td>
                  <td className={cn(CELL_GAP, 'py-1 align-top tabular-nums')} data-testid="disk-log-purged" data-value={run.totals.purged.count}>
                    {sumText(run.totals.purged)}
                  </td>
                  <td className={cn(CELL_GAP, 'py-1 align-top tabular-nums')} data-testid="disk-log-trashed" data-value={run.totals.trashed.count}>
                    {sumText(run.totals.trashed)}
                  </td>
                  <td className={cn(CELL_GAP, 'py-1 align-top tabular-nums')} data-testid="disk-log-missed" data-value={missed} data-not-run={notRun}>
                    {missedParts.length === 0 ? DISK.common.unknown : missedParts.join(' · ')}
                  </td>
                  <td className={cn(CELL_GAP, 'py-1 align-top')} data-testid="disk-log-status">
                    {/* 끝남은 평소라 빈칸으로 둔다. 평소와 다른 끝만 적는다 */}
                    {T.status[run.status] !== '' && <span className={run.status === 'running' ? undefined : WARN_MARK}>{T.status[run.status]}</span>}
                  </td>
                  <td className={cn(CELL_GAP, TIGHT, 'py-1 align-top')}>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      aria-expanded={isOpen}
                      aria-controls={rowsId}
                      aria-label={isOpen ? T.closeLabel(when) : T.openLabel(when)}
                      onClick={() => toggle(run.cleanupId)}
                      data-testid="disk-log-open"
                    >
                      {isOpen ? T.close : T.open}
                    </Button>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="border-b">
                    <td colSpan={6} id={rowsId} className="py-2 pl-4" data-testid="disk-log-items">
                      {run.error !== null && <p className="mb-2 text-sm">{asSentence(run.error)}</p>}
                      <Items run={run} when={when} />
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

/** 비우기 하나의 줄들 — 펼칠 때 묻는다. 거르개와 [더 보기] */
function Items({ run, when }: { run: DiskCleanupState; when: string }) {
  const [show, setShow] = useState<CleanupItemsShow>('all')
  const items = useCleanupItems(run.cleanupId, show, true)
  const rows = items.data?.pages.flatMap((page) => page.rows) ?? []
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label={T.filterLabel}>
        {CLEANUP_ITEMS_SHOWS.map((key) => (
          <Button
            key={key}
            type="button"
            variant={show === key ? 'secondary' : 'outline'}
            size="xs"
            aria-pressed={show === key}
            onClick={() => setShow(key)}
            data-testid="disk-log-filter"
            data-show={key}
          >
            {T.filter[key]}
          </Button>
        ))}
      </div>
      {show === 'trouble' && <Note>{T.troubleNote}</Note>}
      {show === 'trashed' && <Note>{T.trashedNote}</Note>}
      {items.isPending ? (
        <Loading text={T.itemsLoading} />
      ) : items.isError ? (
        <div className="space-y-2">
          <ErrorNote error={items.error} />
          <Button type="button" variant="outline" size="xs" onClick={() => void items.refetch()} data-testid="disk-log-items-retry">
            {DISK.common.retry}
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <Note>{T.itemsNone}</Note>
      ) : (
        <>
          {show === 'all' && rows.some((row) => row.outcome === 'trashed') && <Note>{T.trashedNote}</Note>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label={T.itemsLabel(when)}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th scope="col" className="py-1 font-normal">
                    {T.itemCols.name}
                  </th>
                  <th scope="col" className={cn(CELL_GAP, 'py-1 text-right font-normal')}>
                    {T.itemCols.size}
                  </th>
                  <th scope="col" className={cn(CELL_GAP, 'py-1 font-normal')}>
                    {T.itemCols.outcome}
                  </th>
                </tr>
              </thead>
              {rows.map((row) => (
                <ItemRow key={row.no} row={row} />
              ))}
            </table>
          </div>
          {items.hasNextPage && <MoreButton onClick={() => void items.fetchNextPage()} busy={items.isFetchingNextPage} />}
        </>
      )}
    </div>
  )
}

/** 평소와 다른 끝(살펴볼 것)만 주의 빛으로 */
const TROUBLE: readonly DiskCleanupItem['outcome'][] = ['failed', 'partial', 'unverified', 'started']

function ItemRow({ row }: { row: DiskCleanupItem }) {
  const remade = (row.outcome === 'purged' || row.outcome === 'partial') && row.remake !== null
  return (
    // 줄 하나 = tbody 하나(줄 둘: 값들, 그 아래 경로와 까닭)
    <tbody className="border-b last:border-b-0" data-testid="disk-log-item" data-seq={row.seq} data-outcome={row.outcome}>
      <tr>
        <td className="pt-1 align-top">
          <span className="break-all">{row.name}</span>
        </td>
        <td className={cn(CELL_GAP, SIZE_CELL, 'pt-1 text-right align-top whitespace-nowrap tabular-nums')}>{sizeOrDash(row.sizeBytes)}</td>
        <td className={cn(CELL_GAP, TIGHT, 'pt-1 align-top')}>
          <span className={TROUBLE.includes(row.outcome) ? WARN_MARK : 'whitespace-nowrap'} data-testid="disk-log-outcome">
            {OUTCOME_LABEL[row.outcome]}
          </span>
        </td>
      </tr>
      <tr>
        <td colSpan={3} className="pb-1 text-xs text-muted-foreground">
          <span className="block font-mono break-all" data-testid="disk-log-path">
            {row.path}
          </span>
          {row.reasonText !== null && (
            <span className="block" data-testid="disk-log-why">
              {row.reasonText}
            </span>
          )}
          {remade && row.remake !== null && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground" data-testid="disk-log-remake">
              <span>
                {row.repoName !== null ? T.remake(row.repoName) : T.remakeNoRepo}
                <code className="font-mono">{row.remake}</code>
              </span>
              <CopyCommand name={row.name} command={row.remake} />
            </span>
          )}
        </td>
      </tr>
    </tbody>
  )
}

const COPIED_MS = 2_000

/** [명령 복사] — 되면 단추 글이 잠깐 「복사했습니다」가 되고, 안 되면 곁에 알린다(줄의 [위치 복사]와 같은 꼴) */
function CopyCommand({ name, command }: { name: string; command: string }) {
  const [done, setDone] = useState<'ok' | 'fail' | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )
  const copy = () => {
    void copyText(command).then((ok) => {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      setDone(ok ? 'ok' : 'fail')
      if (ok) timer.current = setTimeout(() => setDone(null), COPIED_MS)
    })
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" variant="outline" size="xs" className={OFF_LOOK} aria-label={T.copyCommandLabel(name)} onClick={copy} data-testid="disk-log-copy" data-done={done ?? undefined}>
        {done === 'ok' ? DISK.common.copiedShort : T.copyCommand}
      </Button>
      <span role="status" className="sr-only">
        {done === 'ok' ? DISK.common.copiedShort : ''}
      </span>
      {done === 'fail' && (
        <span role="alert" className="text-xs text-destructive" data-testid="disk-log-copy-failed">
          {DISK.common.copyFailedShort}
        </span>
      )}
    </span>
  )
}
