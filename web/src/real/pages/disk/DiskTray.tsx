import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { DISK_LIMITS, diskKeys, ruleLines, type DiskOverview } from '../../api/disk'
import { collectPicked, copyText, csvFileName, saveTextFile, sayDisk, ScanChangedError, toCsv, uniqueFolders, useDiskSaid } from '../../disk/export'
import { ackPickDropped, pickTotals, usePickDropped } from '../../disk/selection'
import { DISK, RULE_LABEL } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Note, Section, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { useCleanFlow } from './cleanFlow'
import { CleanButton, CleanDialogs, CleanNotes, CleanupBox } from './DiskClean'
import { useDiskPick } from './helpers'

const T = DISK.tray

/**
 * 고른 것 판 — 첫 화면 · 코드 폴더 · 똑같은 파일 · 크기와 나이 화면의 맨 아래에 같은 것을 그린다.
 * 할 수 있는 일은 셋이다: [N개 비우기] · 목록을 파일로 내보내기 · 위치 복사. 원래 파일을 바꾸는 것은 [비우기] 하나이고,
 * 약속 문장은 이 자리 하나뿐이다. 비우는 중 · 끝난 뒤 상자는 판 바로 위에 그린다(첫 화면은 제 자리에 따로 그리므로 box 를 끈다).
 */
export function DiskTray({ overview, box = true }: { overview: DiskOverview | undefined; box?: boolean }) {
  const client = useQueryClient()
  const result = overview?.result ?? null
  // 화면의 표와 같은 처음 값을 쓴다(찾은 지 오래된 결과면 체크 없음) — 둘이 다르면 서로의 고른 것을 지운다.
  const pick = useDiskPick(overview)
  const lines = ruleLines(result)
  const totals = pickTotals(pick, lines)
  const said = useDiskSaid()
  const [busy, setBusy] = useState<'export' | 'copy' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const none = totals.count === 0
  // 앞 화면에서 남은 알림을 들고 오지 않는다.
  useEffect(() => sayDisk(''), [])
  // 새로 찾아 결과가 바뀌면 직접 고른 것(낱개 체크 · 크기와 나이에서 고른 줄)은 버려진다 — 한 번 알린다.
  const dropped = usePickDropped()
  useEffect(() => {
    if (dropped === 0) return
    sayDisk(T.scanChanged)
    ackPickDropped()
  }, [dropped])
  const limits = overview?.limits ?? DISK_LIMITS
  // 비우기에는 찾은 줄(규칙의 줄)만 든다 — 「크기와 나이로 보기」에서 낱개로 고른 파일은 세지 않는다.
  const ruleCount = totals.rules.reduce((n, one) => n + one.count, 0)
  const entryCount = totals.entries.reduce((n, one) => n + one.count, 0)
  const flow = useCleanFlow({ overview, pick, lines, ruleCount, entryCount })

  const run = async (kind: 'export' | 'copy') => {
    if (busy !== null || none) return
    setBusy(kind)
    setProgress(0)
    setError(null)
    sayDisk('')
    try {
      const collected = await collectPicked(pick, lines, { maxRows: limits.exportMaxRows, onProgress: setProgress })
      const kept = collected.keptGroups > 0 ? ` · ${T.keptOne(formatCount(collected.keptGroups))}` : ''
      if (kind === 'export') {
        saveTextFile(toCsv(collected.rows), csvFileName(new Date()))
        sayDisk((collected.cut ? T.cut(formatCount(limits.exportMaxRows)) : T.exported(formatCount(collected.rows.length))) + kept)
      } else {
        const { paths, all } = uniqueFolders(collected.rows, limits.copyPathMax)
        const ok = await copyText(paths.join('\n'))
        sayDisk(
          !ok
            ? DISK.common.copyFailed
            : (all > paths.length
                ? DISK.common.copiedCut(formatCount(all), formatCount(paths.length))
                : DISK.common.copied(formatCount(paths.length))) + kept,
        )
      }
    } catch (caught) {
      if (caught instanceof ScanChangedError) {
        // 모으는 사이 새로 찾았다. 파일은 만들지 않고, 첫 화면의 값과 줄 목록을 다시 받는다.
        sayDisk(T.scanChanged)
        void client.invalidateQueries({ queryKey: diskKeys.overview })
        void client.invalidateQueries({ queryKey: diskKeys.lists })
      } else setError(caught)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
    {box && overview !== undefined && <CleanupBox overview={overview} />}
    <Section title={T.title} testId="disk-tray">
      {none ? (
        <p className="text-sm" data-testid="tray-none">
          {T.none}
        </p>
      ) : (
        <>
          <p className="text-sm font-medium" data-testid="tray-sum" data-count={totals.count} data-bytes={totals.bytes}>
            {T.sum(formatCount(totals.count), sizeText(totals.bytes))}
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="tray-parts">
            {totals.rules.map((one) => (
              <span key={one.rule} data-rule={one.rule} data-count={one.count}>
                {T.part(RULE_LABEL[one.rule].what, formatCount(one.count), sizeText(one.bytes))}
              </span>
            ))}
            {totals.entries.map((one) => (
              <span key={one.why} data-count={one.count}>
                {T.part(one.why, formatCount(one.count), sizeText(one.bytes))}
              </span>
            ))}
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <CleanButton flow={flow} />
        <Button
          type="button"
          variant="outline"
          disabled={none}
          aria-disabled={busy !== null}
          onClick={() => void run('export')}
          data-testid="tray-export"
        >
          {busy === 'export' ? T.exporting(formatCount(progress), formatCount(totals.count)) : T.export}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={none}
          aria-disabled={busy !== null}
          onClick={() => void run('copy')}
          data-testid="tray-copy"
        >
          {T.copy}
        </Button>
        {none && <span className="text-xs text-muted-foreground">{T.noneWhy}</span>}
      </div>
      <CleanNotes flow={flow} />
      {/* 바뀌는 알림(복사됨 · 내보냄)은 늘 있는 이 자리에 */}
      <p role="status" className="text-sm" data-testid="disk-status">
        {said}
      </p>
      {error !== null && <ErrorNote error={error} />}
      <Note className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span data-testid="disk-promise">{T.promise}</span>
        <TextLink to={REAL_PATHS.diskLog} className="whitespace-nowrap">
          {T.logLink}
        </TextLink>
      </Note>
      <CleanDialogs flow={flow} />
    </Section>
    </>
  )
}
