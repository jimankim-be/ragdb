import { useSearchParams } from 'react-router'
import { cn } from 'cn'
import { SEG, SEG_ITEM, SEG_ON } from '../lib/tone'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { getActiveProject } from '../api/classify'
import {
  DRIFT_KIND_LABEL,
  useDrift,
  useDriftAutoSync,
  useDriftIgnore,
  type DriftDoc,
  type DriftFinding,
  type DriftIgnoreBody,
  type DriftShow,
} from '../api/drift'
import { ErrorNote, Loading, Note, Page, TextLink, Warning } from '../parts'
import { LlmAssist, LlmNeedNote, LlmResultsProvider } from './LlmAssist'
import { REAL_PATHS, itemPath, projectPath } from '../screens'

/**
 * 문서 어긋남 — GET /api/v1/drift.
 * 받은 코드에서 뽑은 이름(파일·함수·클래스·API 주소·설정 키·환경 변수)과 문서에 적힌 이름을 견줘,
 * 문서에는 있는데 지금 코드에는 없는 이름을 문서별로 보인다. 문서보다 가리키는 코드가 한참 뒤에 바뀐 문서도 알린다.
 * 첫 화면은 틀렸다고 볼 근거가 있는 것만이다. 찾지 못했을 뿐인 이름은 다른 보기에 두고 수만 보인다. 보기는 주소(?show=)에 남는다.
 * 화면을 열면 새로 받은 자료를 스스로 살핀다. 고치는 것은 '무시' 표시뿐이고 문서나 코드는 건드리지 않는다.
 */

const EMPTY_TEXT: Record<DriftShow, string> = { sure: '살펴볼 것이 없습니다.', unsure: '확인하지 못한 이름이 없습니다.', ignored: '무시한 것이 없습니다.' }
const BASIS_LABEL: Record<string, string> = { commit: '마지막 커밋', mtime: '파일을 고친 날' }

/** 이 PC 의 날짜로 '2026-03-02' */
function day(value: string | null): string {
  if (value === null) return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  const two = (n: number) => String(n).padStart(2, '0')
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`
}

export function Drift() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('show')
  const show: DriftShow = asked === 'unsure' || asked === 'ignored' ? asked : 'sure'
  const setShow = (next: DriftShow) => setParams(next === 'sure' ? {} : { show: next }, { replace: true })
  const drift = useDrift(show)
  const sync = useDriftAutoSync(drift.data?.state.pending)
  const ignore = useDriftIgnore()

  if (drift.isPending) {
    return (
      <Page title="문서 어긋남" testId="real-drift">
        <Loading />
      </Page>
    )
  }
  if (drift.isError) {
    return (
      <Page title="문서 어긋남" testId="real-drift">
        <ErrorNote error={drift.error} />
      </Page>
    )
  }

  const { state, summary, docs, total } = drift.data
  const act = (body: DriftIgnoreBody) => ignore.mutate(body)
  const viewing = getActiveProject()

  return (
    <Page title="문서 어긋남" testId="real-drift">
      {state.pending > 0 && (
        <Warning testId="drift-pending">
          {sync.running
            ? `새로 받은 자료를 살피는 중입니다 — 남은 것 ${formatCount(state.pending)}개. 끝나면 아래 목록이 저절로 바뀝니다.`
            : `아직 살피지 않은 자료가 ${formatCount(state.pending)}개 있습니다. 받는 중인 묶음이 끝난 뒤 이 화면을 다시 열면 이어서 살핍니다.`}
        </Warning>
      )}
      {sync.error !== null && <ErrorNote error={sync.error} />}
      {ignore.isError && <ErrorNote error={ignore.error} />}

      {state.codeFiles === 0 && state.pending === 0 ? (
        <div className="space-y-2 text-sm" data-testid="drift-no-code">
          {viewing === null ? (
            <>
              <p>견줄 코드가 없습니다.</p>
              <p>
                소스코드가 든 폴더나 git 저장소를 <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 넣으면, 함께 넣은
                문서에 적힌 파일 경로·함수 이름·API 주소·설정 키·환경 변수가 지금 코드에 있는지 견줍니다.
              </p>
            </>
          ) : (
            <>
              <p>지금 보고 있는 프로젝트에 이어진 코드가 없습니다.</p>
              <p>
                <TextLink to={projectPath(viewing, 'repos')}>이 프로젝트에 저장소 더하기</TextLink>
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          <p className="text-sm" data-testid="drift-summary">
            {summary.sureDocs === 0
              ? '코드와 다르다고 볼 근거가 있는 문서가 없습니다.'
              : `문서 ${formatCount(summary.sureDocs)}개에서 코드와 다른 이름 ${formatCount(summary.sure)}개, 오래됐을 수 있는 문서 ${formatCount(summary.sureStale)}개를 찾았습니다.`}
          </p>
          <Note>
            코드 파일 {formatCount(state.codeFiles)}개에서 이름 {formatCount(state.names)}개를 뽑아 문서{' '}
            {formatCount(state.docs)}개와 견줬습니다. 이름만 견줍니다(LLM 을 쓰지 않습니다) — 숫자나 절차처럼 뜻이 달라진
            설명은 찾지 못합니다. 틀릴 수 있으니, 아닌 것은 '무시'로 치워 두세요. 문서와 코드는 고치지 않습니다.
          </Note>

          <div className={SEG} role="tablist" aria-label="보기">
            <ShowTab current={show} value="sure" onPick={setShow} label={`살펴볼 것 ${formatCount(summary.sure + summary.sureStale)}`} />
            <ShowTab current={show} value="unsure" onPick={setShow} label={`확인하지 못한 것 ${formatCount(summary.unsure + summary.stale - summary.sureStale)}`} />
            <ShowTab current={show} value="ignored" onPick={setShow} label={`무시한 것 ${formatCount(summary.ignored)}`} />
          </div>

          {show === 'unsure' && (
            <p className="text-sm" data-testid="drift-unsure-note">
              코드에서 찾지 못했지만 틀렸다고 볼 근거도 없는 것입니다. 다른 시스템이나 외부 라이브러리의 이름일 수 있습니다.
            </p>
          )}

          {drift.isPlaceholderData ? (
            <Loading />
          ) : docs.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="drift-empty">
              {EMPTY_TEXT[show]}
            </p>
          ) : (
            <LlmResultsProvider kind="drift-fix" subjects={docs.flatMap((doc) => doc.findings.map((one) => `${doc.itemId}|${one.kind}|${one.nameKey}`))}>
              <LlmNeedNote what="고칠 문장 제안" />
              <ul className="space-y-4" data-testid="drift-docs">
                {docs.map((doc) => (
                  <DocCard key={doc.itemId} doc={doc} show={show} staleGapDays={state.staleGapDays} busy={ignore.isPending} onIgnore={act} />
                ))}
              </ul>
            </LlmResultsProvider>
          )}
          {total > docs.length && <Note>문서 {formatCount(total)}개 가운데 앞의 {formatCount(docs.length)}개만 보입니다.</Note>}
        </>
      )}
    </Page>
  )
}

function ShowTab({ current, value, label, onPick }: { current: DriftShow; value: DriftShow; label: string; onPick: (value: DriftShow) => void }) {
  return (
    <button type="button" role="tab" aria-selected={current === value} className={cn(SEG_ITEM, current === value && SEG_ON)} onClick={() => onPick(value)}>
      {label}
    </button>
  )
}

function DocCard({ doc, show, staleGapDays, busy, onIgnore }: { doc: DriftDoc; show: DriftShow; staleGapDays: number; busy: boolean; onIgnore: (body: DriftIgnoreBody) => void }) {
  const stale = doc.stale

  return (
    <li className="space-y-3 rounded-lg border bg-card p-4" data-testid="drift-doc">
      <div className="space-y-1">
        <h2 className="text-base font-medium break-all">
          <TextLink to={itemPath(doc.itemId)}>{doc.fileName}</TextLink>
        </h2>
        <p className="text-xs break-all text-muted-foreground">
          {doc.sourceName} › {doc.path}
          {doc.repoName !== null && ` · 저장소 ${doc.repoName}`}
        </p>
        <p className="text-xs text-muted-foreground">
          이 문서에 적힌 이름 {formatCount(doc.mentions)}개 가운데 {formatCount(doc.present)}개는 지금 코드에 있습니다.
        </p>
      </div>

      {stale !== null && (
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm" data-testid="drift-stale">
          <p className="min-w-0 flex-1">
            <span className="font-medium">오래됐을 수 있음</span> — 이 문서는 {day(stale.docAt)}({BASIS_LABEL[stale.docBasis] ?? stale.docBasis})
            것이고, 문서가 가리키는 코드
            {stale.codeItemId !== null && stale.codePath !== null && (
              <>
                {' '}
                <TextLink to={itemPath(stale.codeItemId)} className="break-all">
                  {stale.codePath}
                </TextLink>
              </>
            )}
            {stale.codePath === null ? '는' : ' 는'} {day(stale.codeAt)}({BASIS_LABEL[stale.codeBasis] ?? stale.codeBasis})에 바뀌었습니다 —{' '}
            {formatCount(stale.gapDays)}일 뒤입니다({formatCount(staleGapDays)}일 넘게 벌어지면 알립니다).
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onIgnore({ itemId: doc.itemId, kind: 'stale', nameKey: '-', name: '', ignored: !stale.ignored })}
          >
            {stale.ignored ? '되돌리기' : '무시'}
          </Button>
        </div>
      )}

      {doc.findings.length > 0 && (
        <ul className="divide-y" data-testid="drift-findings">
          {doc.findings.map((one) => (
            <FindingRow key={one.seq} docId={doc.itemId} finding={one} mixed={show === 'ignored'} busy={busy} onIgnore={onIgnore} />
          ))}
        </ul>
      )}
      {doc.findingsTotal > doc.findings.length && (
        <Note>
          이름 {formatCount(doc.findingsTotal)}개 가운데 앞의 {formatCount(doc.findings.length)}개만 보입니다.
        </Note>
      )}
    </li>
  )
}

function FindingRow({
  docId,
  finding,
  mixed,
  busy,
  onIgnore,
}: {
  docId: string
  finding: DriftFinding
  /** 확실한 것과 확인하지 못한 것이 섞인 보기인가(그때만 줄마다 어느 쪽인지 적는다) */
  mixed: boolean
  busy: boolean
  onIgnore: (body: DriftIgnoreBody) => void
}) {
  const body = { kind: finding.kind, nameKey: finding.nameKey, name: finding.name }
  const seen = finding.lastSeen
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="drift-finding">
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <TextLink to={itemPath(docId, finding.line)}>{formatCount(finding.line)}번째 줄</TextLink>
          <span className="rounded border px-1.5 text-xs text-muted-foreground">{DRIFT_KIND_LABEL[finding.kind]}</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">{finding.name}</code>
          <span className={cn('text-xs font-medium', !finding.sure ? 'text-muted-foreground' : finding.status === 'gone' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}>
            {finding.status === 'gone' ? '코드에서 없어짐' : finding.sure ? '코드에 없음' : '코드에서 찾지 못함'}
          </span>
          {mixed && <span className="text-xs text-muted-foreground">{finding.sure ? '근거 있음' : '확인하지 못함'}</span>}
        </p>
        {finding.lineText !== null && finding.lineText !== '' && (
          <p className="border-l-2 pl-2 text-xs break-all text-muted-foreground" data-testid="drift-line-text">
            {finding.lineText}
          </p>
        )}
        <p className="text-xs break-all">{finding.evidence}</p>
        {seen !== null && (
          <p className="text-xs break-all" data-testid="drift-last-seen">
            코드에서 마지막으로 보인 곳:{' '}
            <TextLink to={itemPath(seen.itemId, seen.line ?? undefined)}>
              {seen.path}
              {seen.line !== null && ` ${formatCount(seen.line)}번째 줄`}
            </TextLink>
            {seen.goneAt !== null && ` · ${day(seen.goneAt)}부터 보이지 않음`}
          </p>
        )}
        {finding.suggestion !== null && <p className="text-xs break-all">{finding.suggestion}</p>}
        {/* LLM 필요: 고칠 문장 제안. 문서는 고치지 않고 문장만 보인다 */}
        {finding.ignored === null && <LlmAssist quiet kind="drift-fix" subject={`${docId}|${finding.kind}|${finding.nameKey}`} ask="LLM에 고칠 문장 제안 받기" what="고칠 문장 제안" />}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {finding.ignored === null ? (
          <>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onIgnore({ ...body, itemId: docId, ignored: true })}>
              이 문서에서 무시
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} title="이 이름을 어느 문서에서도 알리지 않습니다" onClick={() => onIgnore({ ...body, itemId: null, ignored: true })}>
              모든 문서에서 무시
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onIgnore({ ...body, itemId: finding.ignored === 'all' ? null : docId, ignored: false })}>
            되돌리기{finding.ignored === 'all' ? '(모든 문서)' : ''}
          </Button>
        )}
      </div>
    </li>
  )
}
