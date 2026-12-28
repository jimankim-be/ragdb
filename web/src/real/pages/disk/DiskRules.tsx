import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { DISK_GROUPS, DISK_RULES, DISK_RULE_INFO, DISK_RULE_WAY, isCleaning, useCleanupSetting, useDisk } from '../../api/disk'
import { CONFIDENCE_LABEL, DISK, GROUP_NAME, RULE_LABEL, WAY_LABEL } from '../../disk/text'
import { ErrorNote, Page } from '../../parts'
import { OFF_LOOK, diskWhen, limitsOf, useTitleFocus } from './helpers'
import { ConfidenceMark, Crumb, DiskError } from './parts'
import { SHEET } from '../../lib/tone'

const T = DISK.rules
const C = DISK.cleanup

/**
 * 「디스크 정리 › 기준」 — 무엇을 왜 올리고 무엇을 올리지 않는지, 비우면 어느 길로 가는지.
 * 맨 아래 한 줄에서 지우기를 끌 수 있다(켜는 것은 [비우기]를 누를 때 묻는다) — 그 값을 알려고 첫 화면의 값을 받아 온다.
 * 표의 문턱 값은 받은 값이 없으면 화면의 사본으로 그린다.
 */
export function DiskRules() {
  useTitleFocus('real-disk-rules')
  const disk = useDisk()
  const limits = limitsOf(disk.data)
  const idle = T.days(limits.repoIdleDays)
  const age = T.days(limits.leftoverAgeDays)
  // 첫 화면의 [왜 없나요]로 왔으면 그 묶음으로 간다.
  const hash = useLocation().hash
  useEffect(() => {
    if (hash === '#never') document.getElementById('never')?.scrollIntoView()
  }, [hash])

  return (
    <Page title={T.title} testId="real-disk-rules">
      <Crumb here={T.here} rulesLink={false} />
      <p className="text-sm">{T.sub}</p>
      <div className={SHEET}>
        <table className="w-full text-left text-sm" data-testid="disk-rules-table">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-1 font-normal">
                {T.cols.what}
              </th>
              <th scope="col" className="min-w-[14rem] py-1 font-normal">
                {T.cols.how}
              </th>
              <th scope="col" className="py-1 font-normal">
                {T.cols.confidence}
              </th>
              <th scope="col" className="py-1 font-normal">
                {T.cols.lose}
              </th>
              <th scope="col" className="py-1 pr-2 font-normal">
                {T.cols.first}
              </th>
              <th scope="col" className="py-1 font-normal">
                {T.cols.way}
              </th>
            </tr>
          </thead>
          {DISK_GROUPS.map((group) => (
            <tbody key={group}>
              <tr className="border-b bg-muted/40">
                <th scope="colgroup" colSpan={6} className="px-1 py-1.5 text-sm font-semibold">
                  {GROUP_NAME[group]}
                </th>
              </tr>
              {DISK_RULES.filter((rule) => DISK_RULE_INFO[rule].group === group).map((rule) => {
                const info = DISK_RULE_INFO[rule]
                return (
                  <tr key={rule} className="border-b" data-testid="disk-rules-row" data-rule={rule}>
                    <th scope="row" className="py-1 pr-2 align-top font-medium">
                      {RULE_LABEL[rule].what}
                    </th>
                    <td className="py-1 pr-2 align-top text-muted-foreground">{T.rows[rule].how(idle, age)}</td>
                    <td className="py-1 pr-2 align-top">
                      <ConfidenceMark confidence={info.confidence} />
                    </td>
                    <td className="py-1 pr-2 align-top text-muted-foreground">{T.rows[rule].lose}</td>
                    <td className="py-1 pr-2 align-top whitespace-nowrap" data-testid="disk-rules-first">
                      {info.confidence === 'sure' ? T.first.check : T.first.show}
                    </td>
                    <td className="py-1 align-top" data-testid="disk-rules-way" data-value={DISK_RULE_WAY[rule]}>
                      {DISK_RULE_WAY[rule] === 'purge' ? T.wayPurge : WAY_LABEL[DISK_RULE_WAY[rule]]}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          ))}
          <tbody>
            <tr className="border-b bg-muted/40">
              <th scope="colgroup" colSpan={6} className="px-1 py-1.5 text-sm font-semibold">
                {T.unjudgedHead}
              </th>
            </tr>
            <tr className="border-b" data-testid="disk-rules-unjudged">
              <th scope="row" className="py-1 pr-2 align-top font-medium">
                {T.unjudged.what}
              </th>
              <td className="py-1 pr-2 align-top text-muted-foreground">{T.unjudged.how}</td>
              <td className="py-1 pr-2 align-top">{CONFIDENCE_LABEL.ask}</td>
              <td className="py-1 pr-2 align-top text-muted-foreground">{T.unjudged.lose}</td>
              <td className="py-1 pr-2 align-top whitespace-nowrap">{T.first.never}</td>
              <td className="py-1 align-top whitespace-nowrap">{T.wayNone}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-sm" data-testid="disk-rules-ways">
        {T.ways}
      </p>

      <section id="never" className="space-y-2" data-testid="disk-rules-never">
        <h2 className="text-[0.9375rem] font-bold">{T.neverHead}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="py-1 font-normal">
                  {T.neverCols.what}
                </th>
                <th scope="col" className="py-1 font-normal">
                  {T.neverCols.why}
                </th>
              </tr>
            </thead>
            <tbody>
              {T.never.map(([what, why]) => (
                <tr key={what} className="border-b last:border-b-0">
                  <th scope="row" className="py-1 pr-2 align-top font-medium">
                    {what}
                  </th>
                  <td className="py-1 align-top text-muted-foreground">{why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="space-y-1 text-sm text-muted-foreground" data-testid="disk-rules-notes">
        <p>{T.age}</p>
        <p data-testid="disk-rules-values">{T.values(idle, age)}</p>
        <p>{T.ignore}</p>
        <p>{T.recheck}</p>
      </div>

      <CleanupSetting disk={disk} />
    </Page>
  )
}

/**
 * 「이 화면에서 지우기: 켜 둠 / 꺼 둠」 한 줄. 끄는 자리는 여기뿐이다.
 * 켜는 단추는 두지 않는다 — 켜는 것은 [비우기]를 누를 때 무엇이 바뀌는지와 함께 묻는다.
 */
function CleanupSetting({ disk }: { disk: ReturnType<typeof useDisk> }) {
  const setting = useCleanupSetting()
  const [turnedOff, setTurnedOff] = useState(false)
  const line = useRef<HTMLSpanElement>(null)
  // [끄기]를 누른 뒤 단추가 사라진다 — 초점을 그 한 줄의 글로 옮긴다.
  useEffect(() => {
    if (turnedOff) line.current?.focus()
  }, [turnedOff])

  if (disk.isPending) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="disk-rules-cleanup">
        {C.settingChecking}
      </p>
    )
  }
  if (disk.isError) {
    return (
      <div className="space-y-2" data-testid="disk-rules-cleanup">
        <DiskError error={disk.error} />
        <Button type="button" variant="outline" size="xs" onClick={() => void disk.refetch()} data-testid="disk-rules-cleanup-retry">
          {DISK.common.retry}
        </Button>
      </div>
    )
  }
  const info = disk.data.cleanup
  const cleaning = isCleaning(disk.data)
  const off = cleaning || setting.isPending
  const turnOff = () => {
    if (off) return
    setting.mutate(false, { onSuccess: () => setTurnedOff(true) })
  }
  return (
    <div className="space-y-1 text-sm" data-testid="disk-rules-cleanup" data-enabled={info.enabled}>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span ref={line} tabIndex={-1} className="outline-none" data-testid="disk-rules-cleanup-line">
          {info.enabled ? C.settingOn(diskWhen(info.enabledAt)) : C.settingOff}
        </span>
        {info.enabled && (
          <>
            <Button type="button" variant="outline" size="xs" className={OFF_LOOK} aria-disabled={off} onClick={turnOff} data-testid="disk-rules-cleanup-off">
              {C.turnOff}
            </Button>
            {cleaning && (
              <span className="text-xs text-muted-foreground" data-testid="disk-rules-cleanup-busy">
                {C.turnOffBusy}
              </span>
            )}
          </>
        )}
      </p>
      {/* 바뀌는 알림은 늘 있는 이 자리에 */}
      <p role="status" data-testid="disk-rules-cleanup-said">
        {turnedOff && !info.enabled ? C.turnedOff : ''}
      </p>
      {setting.isError && <ErrorNote error={setting.error} />}
    </div>
  )
}
