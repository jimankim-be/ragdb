import { createContext, useContext, useState, type ReactNode } from 'react'
import { formatCount } from '@/lib/format'
import { useLlmPlan, useLlmResults, useLlmRun, useLlmStatus, type LlmKind, type LlmPlan, type LlmResult, type LlmRunResult } from '../api/llm'
import { ErrorNote, TextLink } from '../parts'
import { REAL_PATHS } from '../screens'

/**
 * LLM 이 있으면 좋아지는 기능의 공통 조각.
 *
 *   연결이 없을 때   단추를 두지 않고 'LLM 필요' 표시와 연결하러 가는 길만 보인다.
 *   연결이 있을 때   단추를 누르면 먼저 무엇을 몇 건 · 대략 몇 토큰 · 어디로 보내는지 보이고, 승인해야 보낸다.
 *                   '이 종류는 다시 묻지 않기'를 켜 둔 종류는 묻지 않고 바로 보낸다(서버가 확인한다).
 *   받은 것          제안일 뿐이다. 근거 · 확신 정도 · 모델을 함께 보이고, 받아들이는 단추는 부르는 화면이 children 으로 붙인다.
 */

const CONFIDENCE_LABEL: Record<LlmResult['confidence'], string> = { high: '확신 높음', medium: '확신 보통', low: '확신 낮음' }
const smallButton = 'h-7 rounded-md border px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50'
const primaryButton = 'h-7 rounded-md border border-primary bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50'

export function LlmBadge() {
  return <span className="shrink-0 rounded border px-1.5 text-[0.7rem] font-medium text-muted-foreground">LLM 필요</span>
}

/** 여러 대상의 받아 둔 제안을 한 번에 읽어 아래의 LlmAssist 들에 나눠 준다(목록 화면용). 없으면 LlmAssist 가 스스로 읽는다 */
const StoredContext = createContext<{ kind: LlmKind; bySubject: Map<string, LlmResult>; ready: boolean } | null>(null)

export function LlmResultsProvider({ kind, subjects, children }: { kind: LlmKind; subjects: string[]; children: ReactNode }) {
  const status = useLlmStatus()
  // 한 번에 읽는 수의 한도(서버가 300까지 받는다). 넘는 것은 받아 둔 제안을 미리 보이지 않을 뿐 물어볼 수는 있다.
  const stored = useLlmResults(kind, subjects.slice(0, 300), status.data?.connected === true)
  const bySubject = new Map((stored.data?.results ?? []).map((row) => [row.subject, row]))
  return <StoredContext.Provider value={{ kind, bySubject, ready: !stored.isPending || status.data?.connected !== true }}>{children}</StoredContext.Provider>
}

/** 화면 위에 한 번 보이는 'LLM 필요' 줄 — 목록의 줄마다 되풀이하지 않으려고 따로 둔다. 연결이 있으면 아무것도 그리지 않는다 */
export function LlmNeedNote({ what }: { what: string }) {
  const status = useLlmStatus()
  if (status.data === undefined || status.data.connected) return null
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="llm-need">
      <LlmBadge />
      <span>
        {what} — LLM을 연결하면 쓸 수 있습니다. 없어도 나머지는 그대로 됩니다. <TextLink to={REAL_PATHS.llm}>LLM 연결</TextLink>
      </span>
    </p>
  )
}

export function LlmAssist({
  kind,
  subject,
  ask,
  what,
  quiet = false,
  children,
}: {
  kind: LlmKind
  subject: string
  /** 단추의 글. 예: 'LLM에 답 제안 받기' */
  ask: string
  /** 연결이 없을 때 보이는 기능 이름. 예: '답 제안' */
  what: string
  /** true 면 연결이 없을 때 아무것도 그리지 않는다(화면 위에 LlmNeedNote 를 따로 둔 목록의 줄) */
  quiet?: boolean
  /** 받은 제안 아래에 붙일 것(받아들이는 단추 등) */
  children?: (result: LlmResult) => ReactNode
}) {
  const status = useLlmStatus()
  const shared = useContext(StoredContext)
  const fromShared = shared !== null && shared.kind === kind
  const own = useLlmResults(kind, [subject], status.data?.connected === true && !fromShared)
  const plan = useLlmPlan()
  const run = useLlmRun()
  const [pending, setPending] = useState<LlmPlan | null>(null)
  const [remember, setRemember] = useState(false)
  const [outcome, setOutcome] = useState<LlmRunResult | null>(null)

  if (status.data === undefined) return null
  if (!status.data.connected) {
    if (quiet) return null
    return (
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="llm-need">
        <LlmBadge />
        <span>
          {what} — LLM을 연결하면 쓸 수 있습니다. <TextLink to={REAL_PATHS.llm}>LLM 연결</TextLink>
        </span>
      </p>
    )
  }

  const stored = outcome?.results[0] ?? (fromShared ? shared.bySubject.get(subject) : own.data?.results[0]) ?? null
  const busy = plan.isPending || run.isPending
  const problem = outcome === null ? null : (outcome.failed[0]?.reason ?? outcome.skipped[0]?.reason ?? null)

  const send = (approved: boolean) =>
    run.mutate(
      { kind, subjects: [subject], approved, remember: approved && remember },
      {
        onSuccess: (result) => {
          setOutcome(result)
          setPending(null)
        },
      },
    )

  const start = () => {
    setOutcome(null)
    run.reset()
    plan.mutate(
      { kind, subjects: [subject] },
      {
        onSuccess: (made) => {
          // 다시 묻지 않기로 해 둔 종류이고 보낼 것이 있으면 바로 보낸다.
          if (made.standing && made.count > 0) send(false)
          else setPending(made)
        },
      },
    )
  }

  return (
    <div className="space-y-1.5" data-testid="llm-assist" data-kind={kind}>
      {stored !== null && (
        <div className="space-y-1 rounded-md border bg-card border-dashed p-2 text-sm" data-testid="llm-result">
          <p className="break-words">
            <span className="mr-1.5 rounded border px-1 text-[0.7rem] text-muted-foreground">LLM 제안</span>
            {mainText(stored)}
          </p>
          {stored.suggestion.description !== null && <p className="text-xs break-words">{stored.suggestion.description}</p>}
          <p className="text-xs text-muted-foreground break-words">
            근거: {stored.suggestion.reason || '적지 않음'} · {CONFIDENCE_LABEL[stored.confidence]} · {stored.model} · 토큰 {formatCount(stored.inputTokens + stored.outputTokens)}
            {stored.stale && ' · 자료가 그 뒤에 바뀌었습니다(앞선 내용을 보고 낸 제안)'}
          </p>
          {children?.(stored)}
        </div>
      )}

      {pending === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={smallButton} disabled={busy} onClick={start} data-testid="llm-ask">
            {busy ? (run.isPending ? 'LLM의 답을 기다리는 중…' : '보낼 것을 세는 중…') : stored === null ? ask : '다시 받기'}
          </button>
          <LlmBadge />
        </div>
      ) : pending.count === 0 ? (
        <p className="text-xs" role="status" data-testid="llm-skipped">
          보내지 않았습니다. {pending.skipped[0]?.reason ?? '보낼 것이 없습니다.'}{' '}
          <button type="button" className="text-link underline underline-offset-3 hover:decoration-2" onClick={() => setPending(null)}>
            닫기
          </button>
        </p>
      ) : (
        <LlmApproval plan={pending} remember={remember} onRemember={setRemember} busy={busy} waiting={run.isPending} onSend={() => send(true)} onCancel={() => setPending(null)} />
      )}

      {problem !== null && (
        <p className="text-xs" role="status" data-testid="llm-problem">
          제안을 받지 못했습니다. {problem}
        </p>
      )}
      {plan.isError && <ErrorNote error={plan.error} />}
      {run.isError && <ErrorNote error={run.error} />}
    </div>
  )
}

/**
 * 보내기 전의 승인 상자 — 어디로, 몇 건, 약 몇 토큰, 무엇을 보내는지 보이고 [보내기]를 눌러야 나간다.
 * 보내는 것을 한 줄씩 아는 종류(line.parts)는 접어 둔 목록으로 모두 볼 수 있다.
 */
export function LlmApproval({
  plan,
  amount,
  remember,
  onRemember,
  busy,
  waiting = false,
  focusIt,
  onSend,
  onCancel,
}: {
  plan: LlmPlan
  /** 무엇을 얼마나. 없으면 'N건을' */
  amount?: string
  remember: boolean
  onRemember: (on: boolean) => void
  busy: boolean
  /** 보내고 답을 기다리는 중 */
  waiting?: boolean
  /** 누른 단추가 사라진 자리에 뜰 때 초점을 받는다 */
  focusIt?: (element: HTMLElement | null) => void
  onSend: () => void
  onCancel: () => void
}) {
  const parts = plan.lines.flatMap((line) => line.parts ?? [])
  return (
    <div ref={focusIt} tabIndex={focusIt === undefined ? undefined : -1} className="space-y-1.5 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-sm" role="group" aria-label="LLM에 보내기 전에 확인" data-testid="llm-approve">
      <p>
        <strong>{plan.providerLabel}</strong>({plan.host} · {plan.model})로 {amount ?? `${formatCount(plan.count)}건을`} 보냅니다 — 글자 {formatCount(plan.chars)}자, 약{' '}
        {formatCount(plan.estTokens)} 토큰. 내 키의 요금으로 나갑니다.
      </p>
      <p className="text-xs">보내는 것: {plan.sends}</p>
      {parts.length === 0 ? (
        plan.lines.map((line) => (
          <p key={line.subject} className="text-xs break-words">
            · {line.title}
            {line.note !== null && ` — ${line.note}`}
          </p>
        ))
      ) : (
        <details className="text-xs" data-testid="llm-parts">
          <summary className="cursor-pointer">보낼 이름과 제목 보기</summary>
          <ul className="mt-1 max-h-60 list-disc space-y-0.5 overflow-y-auto pl-5">
            {plan.lines.flatMap((line) =>
              (line.parts ?? []).map((part, index) => (
                <li key={`${line.subject}-${index}`} className="break-all">
                  {part}
                </li>
              )),
            )}
          </ul>
        </details>
      )}
      <label className="flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={remember} onChange={(event) => onRemember(event.target.checked)} />
        이 종류({plan.label})는 다시 묻지 않기
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={onSend} data-testid="llm-send">
          {waiting ? 'LLM의 답을 기다리는 중…' : '보내기'}
        </button>
        <button type="button" className={smallButton} disabled={busy} onClick={onCancel}>
          보내지 않기
        </button>
      </div>
    </div>
  )
}

function mainText(result: LlmResult): string {
  const s = result.suggestion
  if (result.kind === 'item-summary') return s.summary ?? ''
  if (result.kind === 'drift-fix') return s.sentence ?? ''
  if (result.kind === 'category-polish') return `이름: ${s.name ?? ''}`
  if (s.action === 'existing') return `있는 카테고리 '${s.name ?? ''}'에 두기`
  if (s.action === 'create') return `새 카테고리 '${s.name ?? ''}'에 두기`
  return '자리 없이 그대로 두기'
}
