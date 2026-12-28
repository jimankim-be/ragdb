import { Link, useParams } from 'react-router'
import { cn } from 'cn'
import { ApiError } from '@/api/client'
import { formatCount } from '@/lib/format'
import type { Batch, BatchReceipt } from '@/model/source'
import { isMoving, useLiveBatch } from '../api/hooks'
import { useSurveyList, type SurveyListResponse } from '../api/survey'
import type { StatusBatch } from '../api/v1'
import { NextSteps } from '../guide/NextSteps'
import { StepBand } from '../guide/StepBand'
import { BAND, SHORT, type StepNumber } from '../guide/text'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS, itemsPath, surveyPath } from '../screens'
import { BatchSteps } from './BatchSteps'
import { RevertBatch } from './RevertBatch'
import { FINISH } from './survey/text'

type Step = 'receiving' | 'reading' | 'done' | 'reverted'

const STEPS: ReadonlyArray<{ key: Step | 'scanned'; label: string }> = [
  { key: 'scanned', label: '훑기' },
  { key: 'receiving', label: '받는 중' },
  { key: 'reading', label: '읽는 중' },
  { key: 'done', label: '끝남' },
]

/** 지금 걸음: 상태 응답에 이 묶음의 줄이 있으면 그 stage, 없으면 묶음의 status 로 정한다 */
function stepOf(batch: Batch, line: StatusBatch | null): Step {
  if (batch.status === 'done') return 'done'
  if (batch.status === 'reverted') return 'reverted'
  if (line !== null) return line.stage === 'reading' || line.stage === 'done' ? 'reading' : 'receiving'
  return batch.status === 'receiving' ? 'receiving' : 'reading'
}

/** 묶음 진행과 영수증 — 끝나기 전에는 진행을, 끝난 뒤에는 영수증을 보인다 */
export function BatchPage() {
  const { batchId = '' } = useParams()
  const { batch, line, stalled } = useLiveBatch(batchId)
  // 이 묶음이 살펴보기에서 시작됐는지(아니면 목록이 비어 온다). 걸음 띠와 '둔 것' 줄이 함께 쓴다.
  const surveys = useSurveyList(batchId, batch.data !== undefined && batch.data.status !== 'reverted')

  if (batch.isPending) {
    return (
      <Page title="묶음" testId="real-batch">
        <Loading />
      </Page>
    )
  }
  if (batch.isError) {
    const missing = batch.error instanceof ApiError && batch.error.status === 404
    return (
      <Page title="묶음" testId="real-batch">
        {missing ? <p className="text-sm">없는 묶음입니다.</p> : <ErrorNote error={batch.error} />}
      </Page>
    )
  }

  const data = batch.data
  const step = stepOf(data, line)
  const finished = step === 'done' && data.status === 'done'
  const stopped = !finished && step !== 'reverted' && stalled && line !== null && !isMoving(line)
  // 넣기의 ①②③은 살펴보기를 거쳐 온 묶음에만 ✓를 붙인다. 바로 받은 묶음이나 목록을 받지 못한 때는 표시 없이 둔다.
  const walked: StepNumber[] = (surveys.data?.surveys.length ?? 0) > 0 ? [1, 2, 3] : []

  return (
    <Page title={`묶음 #${data.no}`} testId="real-batch">
      <p className="text-sm text-muted-foreground">
        {data.label} · {formatWhen(data.startedAt)}
        {data.finishedAt !== null && ` ~ ${formatWhen(data.finishedAt)}`}
      </p>

      {step === 'reverted' ? (
        <p className="text-sm" data-testid="batch-step">
          되돌린 묶음 — 이 묶음이 새로 들여온 자료는 물렸습니다. 같은 위치를 다시 받으면 돌아옵니다.
        </p>
      ) : (
        <>
          {finished ? (
            <StepBand done={[...walked, 4]} now={null} />
          ) : (
            // 멈춘 묶음도 ④에 있다(✓는 붙이지 않는다). '이걸 하면' 줄은 도는 동안에만 보인다.
            <StepBand done={walked} now={4} effect={stopped ? null : 4} />
          )}
          {/* 받기 안에서 벌어지는 일. 넣기의 '지금 걸음'(aria-current="step")은 위의 띠 하나만 말하고,
              이 줄은 그 안에서 지금 하는 일을 aria-current="true"와 읽개용 글로 알린다(색과 굵기만으로 알리지 않는다) */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">{BAND.inside}</span>
            <ol className="flex flex-wrap gap-1.5" data-testid="batch-steps">
              {STEPS.map((item, index) => {
                const now = STEPS.findIndex((candidate) => candidate.key === step)
                const state = index < now ? 'past' : index === now ? 'now' : 'next'
                return (
                  <li
                    key={item.key}
                    data-state={state}
                    aria-current={state === 'now' ? 'true' : undefined}
                    className={cn(
                      'rounded-full border px-2 py-0.5',
                      state === 'now' && 'border-pill bg-pill font-bold text-pill-foreground',
                      state === 'next' && 'text-muted-foreground',
                    )}
                  >
                    {item.key === 'scanned' ? '훑기(끝남)' : item.label}
                    {state === 'now' && <span className="sr-only"> {BAND.insideNow}</span>}
                  </li>
                )
              })}
            </ol>
          </div>
        </>
      )}

      {stopped && line !== null ? (
        <Stalled line={line} batch={data} />
      ) : !finished && step !== 'reverted' ? (
        <Progress step={step} line={line} />
      ) : null}

      {finished && <Receipt batch={data} title="영수증" finished showNext={data.receipt.received - data.receipt.alreadyHad > 0} />}
      {finished && <NextSteps batch={data} />}
      {finished && <AfterLinks batch={data} surveys={surveys.data} />}
      {step === 'reverted' && <Receipt batch={data} title="되돌리기 전의 영수증" finished />}
      {(finished || stopped) && <RevertBatch batch={data} />}
    </Page>
  )
}

function Bar({ done, total }: { done: number; total: number }) {
  const percent = total <= 0 ? 0 : Math.min(100, Math.round((done / total) * 100))
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-track"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={Math.min(done, total)}
    >
      <div className="h-full bg-ok" style={{ width: `${percent}%` }} />
    </div>
  )
}

function Trouble({ line }: { line: StatusBatch }) {
  return (
    <>
      {line.jobs.failed > 0 && <p data-testid="batch-failed-jobs">실패한 작업 {formatCount(line.jobs.failed)}</p>}
      {line.jobs.blocked > 0 && <p data-testid="batch-blocked-jobs">막힌 작업 {formatCount(line.jobs.blocked)}</p>}
    </>
  )
}

/** 도는 동안의 숫자. 상태 응답의 줄이 없으면 걸음만 보인다 — 퍼센트를 지어내지 않는다 */
function Progress({ step, line }: { step: Step; line: StatusBatch | null }) {
  return (
    <Section title="진행" testId="batch-progress">
      {line === null ? (
        <Note>지금 걸음만 알 수 있습니다. 숫자는 서버가 알려 주는 대로 보입니다.</Note>
      ) : line.steps !== undefined ? (
        // 걸음별 진행을 알려 주는 서버: 받기·읽기·색인을 한꺼번에 보인다.
        <div className="space-y-2 text-sm">
          <BatchSteps line={line} />
          <Trouble line={line} />
        </div>
      ) : step === 'receiving' ? (
        <div className="space-y-2 text-sm">
          <p data-testid="batch-receiving">
            받음 {formatCount(line.entries.received)} · 이미 있음 {formatCount(line.entries.already_had)} · 남음{' '}
            {formatCount(line.entries.pending)}
          </p>
          <Bar
            done={line.entries.received + line.entries.already_had}
            total={line.entries.received + line.entries.already_had + line.entries.pending}
          />
          <Trouble line={line} />
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          {line.progress === undefined ? (
            <Note>읽는 중입니다. 이 서버는 읽기 진행 숫자를 알려 주지 않습니다.</Note>
          ) : line.progress.total === 0 ? (
            <p data-testid="batch-reading">새로 읽을 자료가 없습니다. 마무리하는 중입니다.</p>
          ) : line.progress.done >= line.progress.total && (line.jobs.active ?? 0) > 0 ? (
            // 읽기 숫자는 다 찼는데 작업이 남은 때 — 꽉 찬 막대로 멈춘 것처럼 보이지 않게 남은 작업 수를 보인다.
            <p data-testid="batch-finishing">
              읽기가 끝난 자료 {formatCount(line.progress.done)} / {formatCount(line.progress.total)}. 찾을 수 있게
              낱말 색인을 만드는 등 마무리 작업이 남았습니다 — 남은 작업{' '}
              <strong>{formatCount(line.jobs.active ?? 0)}</strong>
            </p>
          ) : (
            <>
              <p data-testid="batch-reading">
                읽기가 끝난 자료 {formatCount(line.progress.done)} / {formatCount(line.progress.total)}
              </p>
              <Bar done={line.progress.done} total={line.progress.total} />
            </>
          )}
          <Trouble line={line} />
        </div>
      )}
      <Note>이 창을 닫아도 서버가 끝까지 받습니다. 서버를 끄면 다음에 켤 때 이어서 합니다.</Note>
      <Note>받는 도중에는 멈출 수 없습니다. 끝난 뒤에 이 화면에서 묶음을 되돌릴 수 있습니다.</Note>
    </Section>
  )
}

function Stalled({ line, batch }: { line: StatusBatch; batch: Batch }) {
  return (
    <>
      <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm" data-testid="batch-stalled">
        이 묶음은 끝나지 않고 멈춰 있습니다. 막힌 작업 {formatCount(line.jobs.blocked)} · 실패한 작업{' '}
        {formatCount(line.jobs.failed)}. 지금까지 받은 것은 아래 숫자와 같습니다. 같은 수집 경로를 다시 받을 수
        있습니다.
      </p>
      <Receipt batch={batch} title="지금까지" finished={false} pending={line.entries.pending} />
    </>
  )
}

function lines(rows: ReadonlyArray<{ key: string; label: string; count: number }>): string {
  return rows.map((row) => `${row.label} ${formatCount(row.count)}`).join(' · ')
}

/**
 * 영수증. 서버가 준 숫자를 그대로 보인다(맞지 않아도 고치지 않는다).
 * 끝나지 않은 묶음에는 아직 판정하지 않은 줄이 있어 '훑음 = 받지 않음 + 받음'이 맞지 않는 것이 정상이다 —
 * 그때는 '맞지 않습니다' 대신 판정하지 않은 수(상태 응답의 entries.pending)를 보인다.
 */
function Receipt({
  batch,
  title,
  finished,
  pending = 0,
  showNext = false,
}: {
  batch: Batch
  title: string
  finished: boolean
  pending?: number
  /** 아래에 '이제 할 수 있는 것'이 이어지는 영수증(끝난 묶음)인가. 되돌린 묶음과 멈춘 묶음은 아니다 */
  showNext?: boolean
}) {
  const receipt: BatchReceipt = batch.receipt
  const fresh = receipt.received - receipt.alreadyHad
  const adds = receipt.scanned === receipt.notReceived + receipt.received

  return (
    <Section title={title} testId="batch-receipt">
      <dl className="space-y-1 text-sm">
        <Row label="훑음" value={receipt.scanned} testId="receipt-scanned" />
        <Row
          label="받지 않음"
          value={receipt.notReceived}
          detail={lines(receipt.notReceivedLines)}
          testId="receipt-not-received"
          indent
        />
        <Row
          label="받음"
          value={receipt.received}
          detail={`새로 받았거나 바뀐 것 ${formatCount(fresh)} · 이미 있던 것 ${formatCount(receipt.alreadyHad)}`}
          testId="receipt-received"
          indent
        />
        {!finished && pending > 0 && (
          <Row label="아직 판정하지 않은 것" value={pending} testId="receipt-pending" indent />
        )}
        {receipt.excluded !== 0 && (
          <Row
            label="받은 뒤 정리에서 뺌"
            value={receipt.excluded}
            detail={lines(receipt.excludedLines)}
            testId="receipt-excluded"
          />
        )}
        <Row
          label="이번에 새로 읽다가 실패"
          value={receipt.readFailed}
          detail={lines(receipt.readFailedLines)}
          testId="receipt-read-failed"
        />
      </dl>
      {finished && !adds && <p className="text-sm" data-testid="receipt-mismatch">숫자가 서로 맞지 않습니다.</p>}
      {receipt.alreadyHad > 0 && (
        <p className="text-sm" data-testid="receipt-already-note">
          이미 있던 자료의 읽기 결과는 이 숫자에 들어 있지 않습니다. 자료 목록에서 '읽기 실패'로 걸러 보세요.{' '}
          <TextLink to={itemsPath({ state: 'failed' })}>읽기 실패한 자료 보기</TextLink>
        </p>
      )}
      {showNext && <Note>{SHORT.receiptNote}</Note>}
    </Section>
  )
}

function Row({
  label,
  value,
  detail,
  testId,
  indent = false,
}: {
  label: string
  value: number
  detail?: string
  testId: string
  indent?: boolean
}) {
  return (
    <div className={cn('flex flex-wrap gap-x-3', indent && 'pl-4')} data-testid={testId} data-value={value}>
      <dt className="font-medium">{label}</dt>
      <dd>
        {formatCount(value)}
        {detail !== undefined && detail !== '' && <span className="ml-3 text-xs text-muted-foreground">{detail}</span>}
      </dd>
    </div>
  )
}

/** 영수증 뒤의 나머지 길. 찾기 · 카테고리는 위의 '이제 할 수 있는 것'에 있어 여기에 다시 두지 않는다 */
function AfterLinks({ batch, surveys }: { batch: Batch; surveys: SurveyListResponse | undefined }) {
  const fresh = batch.receipt.received - batch.receipt.alreadyHad
  // 이 묶음이 살펴보기에서 시작된 것이면, 그때 받지 않고 둔 것으로 가는 줄을 붙인다(아니면 목록이 비어 온다).
  const left = surveys?.surveys.find((row) => row.left.count > 0)
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" data-testid="batch-links">
      {left !== undefined && (
        <li>
          <Link
            to={surveyPath(left.surveyId, { left: true })}
            className="font-medium text-link underline underline-offset-3 hover:decoration-2"
            data-testid="batch-left-link"
            data-value={left.left.count}
          >
            둔 것 {formatCount(left.left.count)}개
          </Link>
        </li>
      )}
      {fresh > 0 ? (
        <>
          <li>
            <TextLink to={REAL_PATHS.starterProject}>{FINISH.makeProject}</TextLink>
          </li>
          <li>
            <TextLink to={itemsPath({ batchId: batch.id })}>이 묶음이 새로 들여온 자료 보기</TextLink>
          </li>
          <li>
            <TextLink to={itemsPath({ batchId: batch.id, state: 'failed' })}>그 가운데 읽기 실패만 보기</TextLink>
          </li>
        </>
      ) : (
        <li>
          <TextLink to={itemsPath({ sourceId: batch.sourceId })}>이 수집 경로의 자료 보기</TextLink>
        </li>
      )}
      <li>
        <TextLink to={REAL_PATHS.drop}>다른 것 넣기</TextLink>
      </li>
    </ul>
  )
}
