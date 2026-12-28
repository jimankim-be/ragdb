import { useState } from 'react'
import { cn } from 'cn'
import { SEG, SEG_ITEM, SEG_ON } from '../lib/tone'
import {
  useQuarantine,
  useQuarantineDecide,
  useQuarantineRescan,
  useQuarantineRule,
  type QuarantineDecision,
  type QuarantineFinding,
  type QuarantineResponse,
  type QuarantineRow,
  type QuarantineState,
} from '../api/quarantine'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink, Warning } from '../parts'
import { itemPath, itemsPath } from '../screens'

const PAGE_STEP = 100
const PAGE_MAX = 500
const SAMPLES_SHOWN = 3

const TABS: { state: QuarantineState; label: string }[] = [
  { state: 'pending', label: '결정할 것' },
  { state: 'masked', label: '계속 가리는 것' },
  { state: 'kept', label: '괜찮다고 푼 것' },
]

const EMPTY_TEXT: Record<QuarantineState, string> = {
  pending: '결정할 자료가 없습니다.',
  masked: '계속 가리기로 한 자료가 없습니다.',
  kept: '괜찮다고 푼 자료가 없습니다.',
}

/** 상태마다 할 수 있는 일(단추 순서대로) */
const ACTIONS: Record<QuarantineState, { decision: QuarantineDecision; label: string; primary?: boolean }[]> = {
  pending: [
    { decision: 'keep', label: '괜찮음 — 찾기에 넣기', primary: true },
    { decision: 'mask', label: '계속 가리기' },
  ],
  masked: [
    { decision: 'keep', label: '괜찮음 — 찾기에 넣기', primary: true },
    { decision: 'pending', label: '결정 되돌리기' },
  ],
  kept: [{ decision: 'pending', label: '다시 가리기' }],
}

function doneText(decision: QuarantineDecision, changed: number, skipped: number): string {
  const tail = skipped > 0 ? ` (${skipped}건은 그사이 상태가 달라져 건너뜀)` : ''
  if (decision === 'keep') return `${changed}건을 괜찮음으로 풀었습니다. 이제 찾기와 본문에 나옵니다.${tail}`
  if (decision === 'mask') return `${changed}건을 계속 가립니다. 찾기와 본문에 나오지 않습니다.${tail}`
  return `${changed}건의 결정을 되돌렸습니다. 결정할 것에 다시 나옵니다.${tail}`
}

const buttonClass = (primary = false) =>
  cn(
    'rounded-md border bg-card px-2.5 py-1 text-sm disabled:opacity-50',
    primary ? 'border-primary bg-primary text-primary-foreground hover:opacity-90' : 'hover:bg-muted',
  )

function FindingLine({
  finding,
  row,
  canTurnOff,
  onAskOff,
}: {
  finding: QuarantineFinding
  row: QuarantineRow
  canTurnOff: boolean
  onAskOff: (itemId: string, sourceId: string, ruleId: string) => void
}) {
  // 명부처럼 여러 건이 걸린 자료는 앞의 세 곳만 보인다.
  const shown = finding.samples.slice(0, SAMPLES_SHOWN)
  const more = finding.distinct - shown.length
  return (
    <li className="text-sm" data-testid={`finding-${row.itemId}-${finding.ruleId}`}>
      <span className="font-medium">{finding.label}</span> {finding.count}곳
      {finding.confidence !== 'high' && <span className="text-muted-foreground"> · 모양만 보고 판단</span>}
      {finding.samples.length === 0 ? (
        <span className="text-muted-foreground"> — 원본 파일에서 찾음(줄 위치는 모름)</span>
      ) : (
        <span className="text-muted-foreground">
          {' — '}
          {shown.map((sample, index) => (
            <span key={`${sample.line}-${index}`}>
              {index > 0 && ', '}
              {sample.line}번째 줄 <code className="rounded bg-muted px-1">{sample.masked}</code>
            </span>
          ))}
          {more > 0 && ` 외 ${more}개`}
        </span>
      )}
      {canTurnOff && (
        <>
          {' '}
          <button
            type="button"
            className="text-xs text-link underline underline-offset-3 hover:decoration-2"
            onClick={() => onAskOff(row.itemId, row.sourceId, finding.ruleId)}
          >
            이 수집 경로에서 이 규칙 끄기
          </button>
        </>
      )}
    </li>
  )
}

/** 격리 구역 — GET /api/v1/quarantine 과 결정·규칙 끄기 */
export function Quarantine() {
  const [state, setState] = useState<QuarantineState>('pending')
  const [rule, setRule] = useState<string | undefined>(undefined)
  const [source, setSource] = useState<string | undefined>(undefined)
  const [limit, setLimit] = useState(PAGE_STEP)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<{ text: string; undo?: { itemIds: string[] } } | null>(null)
  const [askOff, setAskOff] = useState<{ itemId: string; sourceId: string; ruleId: string } | null>(null)

  const list = useQuarantine({ state, limit, ...(rule === undefined ? {} : { rule }), ...(source === undefined ? {} : { source }) })
  const decide = useQuarantineDecide()
  const ruleSwitch = useQuarantineRule()
  const rescan = useQuarantineRescan()
  const busy = decide.isPending || ruleSwitch.isPending || rescan.isPending

  const changeView = (next: { state?: QuarantineState; rule?: string | undefined; source?: string | undefined }) => {
    if (next.state !== undefined) {
      setState(next.state)
      setRule(undefined)
      setSource(undefined)
    }
    if ('rule' in next) setRule(next.rule)
    if ('source' in next) setSource(next.source)
    setLimit(PAGE_STEP)
    setPicked(new Set())
    setAskOff(null)
  }

  const run = (itemIds: string[], decision: QuarantineDecision, undoable = true) => {
    if (itemIds.length === 0) return
    setNotice(null)
    decide.mutate(
      { itemIds, decision },
      {
        onSuccess: (result) => {
          setPicked(new Set())
          setNotice({
            text: doneText(decision, result.changed, result.skipped),
            // 되돌리기는 '결정 되돌리기'와 같은 요청이다. 되돌린 것을 또 되돌리는 단추는 두지 않는다.
            ...(undoable && decision !== 'pending' && result.changed > 0 ? { undo: { itemIds } } : {}),
          })
        },
      },
    )
  }

  const switchRule = (sourceId: string, ruleId: string, off: boolean, label: string, sourceName: string) => {
    setNotice(null)
    ruleSwitch.mutate(
      { sourceId, ruleId, off },
      {
        onSuccess: (result) => {
          setAskOff(null)
          setPicked(new Set())
          setNotice({
            text: off
              ? `'${sourceName}'에서 '${label}' 규칙을 껐습니다. 풀려서 찾기에 들어간 자료 ${result.released}건.`
              : `'${sourceName}'에서 '${label}' 규칙을 다시 켰습니다. 다시 가려진 자료 ${result.requarantined}건.`,
          })
        },
      },
    )
  }

  const error = decide.error ?? ruleSwitch.error ?? rescan.error

  return (
    <Page title="격리 구역" testId="real-quarantine">
      <p className="text-sm">
        비밀 값(키·토큰)이나 개인정보처럼 보이는 것이 든 자료를 모아 둔 곳입니다. 결정하기 전에는 찾기 결과와 본문에 나오지
        않습니다. 넣은 자리의 원본 파일은 건드리지 않습니다.
      </p>

      {notice !== null && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="quarantine-notice">
          {notice.text}
          {notice.undo !== undefined && (
            <>
              {' '}
              <button
                type="button"
                className="font-medium text-link underline underline-offset-3 hover:decoration-2"
                disabled={busy}
                onClick={() => run(notice.undo?.itemIds ?? [], 'pending', false)}
              >
                되돌리기
              </button>
            </>
          )}
        </p>
      )}
      {error !== null && <ErrorNote error={error} />}

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNote error={list.error} />
      ) : (
        <Body
          data={list.data}
          state={state}
          rule={rule}
          source={source}
          limit={limit}
          picked={picked}
          busy={busy}
          askOff={askOff}
          rescanning={rescan.isPending}
          onView={changeView}
          onMore={() => setLimit((value) => Math.min(PAGE_MAX, value + PAGE_STEP))}
          onPick={setPicked}
          onRun={run}
          onAskOff={(itemId, sourceId, ruleId) => setAskOff({ itemId, sourceId, ruleId })}
          onCancelOff={() => setAskOff(null)}
          onSwitchRule={switchRule}
          onRescan={() => {
            setNotice(null)
            rescan.mutate(undefined, {
              onSuccess: (result) =>
                setNotice({
                  text:
                    result.remaining > 0
                      ? `${result.checked}건을 검사했습니다. 아직 ${result.remaining}건이 남았습니다.`
                      : `${result.checked}건을 검사했습니다. 새로 가려진 자료 ${result.quarantined}건.`,
                }),
            })
          }}
        />
      )}

      <Note>
        읽지 못한 자료(암호·손상·지원하지 않는 형식)는 <TextLink to={itemsPath({ state: 'failed' })}>자료 목록</TextLink>에서
        봅니다.
      </Note>
    </Page>
  )
}

function Body({
  data,
  state,
  rule,
  source,
  limit,
  picked,
  busy,
  askOff,
  rescanning,
  onView,
  onMore,
  onPick,
  onRun,
  onAskOff,
  onCancelOff,
  onSwitchRule,
  onRescan,
}: {
  data: QuarantineResponse
  state: QuarantineState
  rule: string | undefined
  source: string | undefined
  limit: number
  picked: ReadonlySet<string>
  busy: boolean
  askOff: { itemId: string; sourceId: string; ruleId: string } | null
  rescanning: boolean
  onView: (next: { state?: QuarantineState; rule?: string | undefined; source?: string | undefined }) => void
  onMore: () => void
  onPick: (next: ReadonlySet<string>) => void
  onRun: (itemIds: string[], decision: QuarantineDecision) => void
  onAskOff: (itemId: string, sourceId: string, ruleId: string) => void
  onCancelOff: () => void
  onSwitchRule: (sourceId: string, ruleId: string, off: boolean, label: string, sourceName: string) => void
  onRescan: () => void
}) {
  const rows = data.rows
  const pickedIds = rows.filter((row) => picked.has(row.itemId)).map((row) => row.itemId)
  const allPicked = rows.length > 0 && pickedIds.length === rows.length
  const actions = ACTIONS[state]
  const hasSecret = rows.some((row) => picked.has(row.itemId) && row.findings.some((finding) => finding.kind === 'secret'))

  const toggle = (itemId: string) => {
    const next = new Set(picked)
    if (next.has(itemId)) next.delete(itemId)
    else next.add(itemId)
    onPick(next)
  }

  return (
    <>
      {data.unscreened > 0 && (
        <Warning testId="quarantine-unscreened">
          이 검사가 생기기 전에 받았거나 규칙이 바뀌어, 아직 검사하지 않은 자료가 {data.unscreened}건 있습니다.{' '}
          <button type="button" className={buttonClass()} disabled={busy} onClick={onRescan}>
            {rescanning ? '검사하는 중…' : '지금 검사'}
          </button>
        </Warning>
      )}

      <div className={SEG} role="tablist" aria-label="상태">
        {TABS.map((tab) => (
          <button
            key={tab.state}
            type="button"
            role="tab"
            aria-selected={state === tab.state}
            data-testid={`quarantine-tab-${tab.state}`}
            className={cn(SEG_ITEM, state === tab.state && SEG_ON)}
            onClick={() => onView({ state: tab.state })}
          >
            {tab.label} {data.counts[tab.state]}
          </button>
        ))}
      </div>

      {(data.rules.length > 1 || data.sources.length > 1 || rule !== undefined || source !== undefined) && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="quarantine-filters">
          <span className="text-xs text-muted-foreground">걸린 이유</span>
          <button
            type="button"
            aria-pressed={rule === undefined}
            className={cn('rounded-full border px-2.5 py-0.5', rule === undefined && 'bg-muted font-medium')}
            onClick={() => onView({ rule: undefined })}
          >
            모두
          </button>
          {data.rules.map((one) => (
            <button
              key={one.ruleId}
              type="button"
              aria-pressed={rule === one.ruleId}
              className={cn('rounded-full border px-2.5 py-0.5', rule === one.ruleId && 'bg-muted font-medium')}
              onClick={() => onView({ rule: rule === one.ruleId ? undefined : one.ruleId })}
            >
              {one.label} {one.items}
            </button>
          ))}
          {(data.sources.length > 1 || source !== undefined) && (
            <label className="ml-2 flex items-center gap-1">
              <span className="text-xs text-muted-foreground">수집 경로</span>
              <select
                className="rounded-md border bg-background px-2 py-0.5"
                value={source ?? ''}
                onChange={(event) => onView({ source: event.target.value === '' ? undefined : event.target.value })}
              >
                <option value="">모두</option>
                {data.sources.map((one) => (
                  <option key={one.sourceId} value={one.sourceId}>
                    {one.name} ({one.items})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="text-sm" data-testid="quarantine-empty">
          {EMPTY_TEXT[state]}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm" data-testid="quarantine-bulk">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allPicked}
                onChange={() => onPick(allPicked ? new Set() : new Set(rows.map((row) => row.itemId)))}
              />
              모두 고르기({rows.length}건)
            </label>
            <span className="text-muted-foreground" data-testid="quarantine-picked">
              고른 것 {pickedIds.length}건
            </span>
            {actions.map((action) => (
              <button
                key={action.decision}
                type="button"
                className={buttonClass(action.primary)}
                disabled={busy || pickedIds.length === 0}
                onClick={() => onRun(pickedIds, action.decision)}
              >
                {action.label}
              </button>
            ))}
            {hasSecret && state !== 'kept' && (
              <span className="text-xs text-muted-foreground">
                비밀 값이 든 자료를 풀면 그 값이 찾기 결과와 본문에 그대로 나옵니다.
              </span>
            )}
          </div>

          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.itemId} className="space-y-2 rounded-lg border bg-card p-4" data-testid={`quarantine-row-${row.itemId}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <label className="flex min-w-0 items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={picked.has(row.itemId)}
                      onChange={() => toggle(row.itemId)}
                      aria-label={`${row.fileName} 고르기`}
                    />
                    <span className="min-w-0">
                      <TextLink to={itemPath(row.itemId)}>{row.fileName}</TextLink>
                      <span className="block text-xs break-all text-muted-foreground">
                        {row.sourceName} · {row.path}
                        {row.decidedAt !== null && ` · 결정한 때 ${formatWhen(row.decidedAt)}`}
                      </span>
                    </span>
                  </label>
                  <span className="flex shrink-0 flex-wrap gap-2">
                    {actions.map((action) => (
                      <button
                        key={action.decision}
                        type="button"
                        className={buttonClass(action.primary)}
                        disabled={busy}
                        onClick={() => onRun([row.itemId], action.decision)}
                      >
                        {action.label}
                      </button>
                    ))}
                  </span>
                </div>
                <ul className="list-disc space-y-1 pl-9">
                  {row.findings.map((finding) => (
                    <FindingLine
                      key={finding.ruleId}
                      finding={finding}
                      row={row}
                      canTurnOff={state !== 'kept' && !busy}
                      onAskOff={onAskOff}
                    />
                  ))}
                </ul>
                {askOff !== null &&
                  askOff.itemId === row.itemId &&
                  (() => {
                    const finding = row.findings.find((one) => one.ruleId === askOff.ruleId)
                    const pair = data.ruleSources.find((one) => one.sourceId === askOff.sourceId && one.ruleId === askOff.ruleId)
                    const label = finding?.label ?? askOff.ruleId
                    return (
                      <div className="space-y-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm" data-testid="quarantine-ask-off">
                        <p>
                          수집 경로 <strong>{row.sourceName}</strong>에서 <strong>{label}</strong> 규칙을 끕니다. 이 규칙으로만
                          걸린 자료 {pair?.onlyThis ?? 0}건이 풀려 찾기에 들어가고, 앞으로 이 수집 경로에서는 이 규칙으로
                          가리지 않습니다. 다른 규칙에도 걸린 자료는 그대로 가려 둡니다. 아래 '꺼 둔 규칙'에서 다시 켤 수
                          있습니다.
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className={buttonClass(true)}
                            disabled={busy}
                            onClick={() => onSwitchRule(askOff.sourceId, askOff.ruleId, true, label, row.sourceName)}
                          >
                            규칙 끄기
                          </button>
                          <button type="button" className={buttonClass()} onClick={onCancelOff}>
                            그만두기
                          </button>
                        </div>
                      </div>
                    )
                  })()}
              </li>
            ))}
          </ul>

          {data.total > rows.length && (
            <p className="text-sm">
              {data.total}건 가운데 {rows.length}건을 보이고 있습니다.{' '}
              {limit < PAGE_MAX ? (
                <button type="button" className={buttonClass()} onClick={onMore}>
                  더 보기
                </button>
              ) : (
                '걸린 이유나 수집 경로로 좁혀 보세요.'
              )}
            </p>
          )}
        </>
      )}

      {data.rulesOff.length > 0 && (
        <Section title="꺼 둔 규칙" testId="quarantine-rules-off">
          <ul className="space-y-1 text-sm">
            {data.rulesOff.map((off) => (
              <li key={`${off.sourceId}-${off.ruleId}`} className="flex flex-wrap items-center gap-2">
                <span>
                  {off.sourceName} · <span className="font-medium">{off.label}</span>
                  <span className="text-xs text-muted-foreground"> · 끈 때 {formatWhen(off.offAt)}</span>
                </span>
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={busy}
                  onClick={() => onSwitchRule(off.sourceId, off.ruleId, false, off.label, off.sourceName)}
                >
                  다시 켜기
                </button>
              </li>
            ))}
          </ul>
          <Note>다시 켜면 그 규칙에 걸리는 자료가 다시 가려집니다(괜찮다고 정한 자료는 그대로 둡니다).</Note>
        </Section>
      )}
    </>
  )
}
