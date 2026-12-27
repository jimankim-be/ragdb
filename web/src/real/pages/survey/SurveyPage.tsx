import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useStartedBatches } from '../../api/hooks'
import { isSelectable, useCancelSurvey, useSelection, useSurvey, type SurveyState } from '../../api/survey'
import { StepBand } from '../../guide/StepBand'
import { BAND } from '../../guide/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, TextLink, Warning } from '../../parts'
import { REAL_PATHS, surveyPath } from '../../screens'
import { BundleList } from './BundleList'
import { Finished } from './Finished'
import { ReceiveBar, StartedList, StorageChoices } from './ReceiveBar'
import { ReceiveInto } from './ReceiveInto'
import { useReceiveFlow } from './receive-flow'
import { useSurveyStarter } from './start'
import { STEP_TEXT, allFinished, monthText, remainingOf, sumOf } from './text'

/** band: 넣기의 네 걸음 띠. 불러오는 중 · 없는 살펴보기 · 오류에는 넣지 않는다 */
function Frame({ title, band, children }: { title: string; band?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6" data-testid="real-survey">
      <p className="text-xs text-muted-foreground">
        <TextLink to={REAL_PATHS.drop}>넣기</TextLink> › 살펴보기
      </p>
      <h1 className="text-xl font-semibold">{title}</h1>
      {band}
      {children}
    </div>
  )
}

/** 살펴보기 하나 — 도는 동안에는 진행을, 끝나면 무더기 한 장과 받기를 보인다. ?view=left 면 둔 것만 */
export function SurveyPage() {
  const { surveyId = '' } = useParams()
  const [params] = useSearchParams()
  const leftOnly = params.get('view') === 'left'
  const survey = useSurvey(surveyId)

  if (survey.isPending) {
    return (
      <Frame title="살펴보기">
        <Loading />
      </Frame>
    )
  }
  if (survey.isError) {
    const missing = survey.error instanceof ApiError && survey.error.status === 404
    return (
      <Frame title="살펴보기">
        {missing ? (
          <p className="text-sm" data-testid="survey-error">
            없는 살펴보기입니다. 같은 곳을 다시 살펴봤다면 앞의 결과는 지워집니다.{' '}
            <TextLink to={REAL_PATHS.drop}>넣기로 가기</TextLink>
          </p>
        ) : (
          <ErrorNote error={survey.error} />
        )}
      </Frame>
    )
  }

  const state = survey.data
  if (state.status === 'done' && state.result !== null) {
    return <Done key={state.surveyId} state={state} leftOnly={leftOnly} />
  }
  return <NotDone state={state} />
}

function NotDone({ state }: { state: SurveyState }) {
  const cancel = useCancelSurvey(state.surveyId)
  const again = useSurveyStarter()
  const running = state.status === 'running'

  return (
    <Frame
      title={running ? `${state.place.label} — 살펴보는 중` : `${state.place.label} — 살펴보기`}
      // 멈췄거나 실패해도 띠는 어디에 있는지만 말한다(끝나지 못했다는 말은 아래 상자가 한다).
      band={<StepBand done={[1]} now={2} effect={2} />}
    >
      <p className="text-xs break-all text-muted-foreground">{state.place.path}</p>
      <div
        className="space-y-2 rounded-lg border p-4 text-sm"
        role="status"
        data-testid="survey-progress"
        data-status={state.status}
      >
        {running ? (
          <>
            <p>
              읽기만 합니다. 이름·크기·고친 날만 보고, 아무것도 받거나 옮기지 않습니다. 파일이 많으면 오래 걸릴 수
              있습니다.
            </p>
            <p data-testid="survey-progress-count" data-value={state.progress.files} data-folders={state.progress.folders}>
              {STEP_TEXT[state.progress.step]} · 파일 <strong>{formatCount(state.progress.files)}</strong> · 폴더{' '}
              {formatCount(state.progress.folders)}
              {state.progress.current !== null && (
                <span className="ml-2 break-all text-xs text-muted-foreground">지금: {state.progress.current}</span>
              )}
            </p>
            {state.progress.step === 'comparing' && state.progress.candidates !== undefined && (
              <p
                className="text-xs text-muted-foreground"
                data-testid="survey-progress-compare"
                data-value={state.progress.compared ?? 0}
              >
                같은 문서가 있는지 보려고 크기가 같은 것만 내용을 견줍니다 · 견준 파일{' '}
                {formatCount(state.progress.compared ?? 0)} · 후보 {formatCount(state.progress.candidates)}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
              data-testid="survey-cancel"
            >
              {cancel.isPending ? '멈추는 중…' : '그만 살펴보기'}
            </Button>
            {cancel.isError && <ErrorNote error={cancel.error} />}
          </>
        ) : state.status === 'canceled' ? (
          <p>살펴보기를 멈췄습니다. 아무것도 받지 않았습니다.</p>
        ) : (
          <>
            <p>살펴보기를 끝내지 못했습니다. 아무것도 받지 않았습니다.</p>
            <p className="break-all text-destructive" role="alert" data-testid="survey-error">
              {state.error ?? '까닭을 알 수 없습니다.'}
            </p>
          </>
        )}
      </div>
      {!running && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={again.isPending} onClick={() => again.go(state.place.path)}>
            {again.isPending ? '시작하는 중…' : '다시 살펴보기'}
          </Button>
          <TextLink to={REAL_PATHS.drop}>넣기로 돌아가기</TextLink>
        </div>
      )}
      {again.error !== null && <ErrorNote error={again.error} place="scan" />}
    </Frame>
  )
}

function Done({ state, leftOnly }: { state: SurveyState; leftOnly: boolean }) {
  const result = state.result!
  const selection = useSelection(state.surveyId)
  const flow = useReceiveFlow(state.surveyId)
  const sum = sumOf(result)
  // 두는 쪽으로 나눈 것 가운데 아직 남은 것(통째로 받으면 함께 들어오는 것)
  const heldBack = result.bundles
    .filter((bundle) => bundle.side === 'leave' && isSelectable(bundle) && remainingOf(bundle) > 0)
    .map((bundle) => ({ key: bundle.key, label: bundle.label, count: remainingOf(bundle) }))
  const heldCount = heldBack.reduce((sum, bundle) => sum + bundle.count, 0)
  const personalCount = heldBack.find((bundle) => bundle.key === 'personal')?.count ?? 0
  // 개인 서류로 보이는 것이 있으면 서버의 판정과 상관없이 정돈된 폴더처럼 다루지 않는다(통째로 받기가 첫 단추로 나오지 않게).
  const tidy = result.verdict !== 'mixed' && personalCount === 0
  // 통째로 받을 것이 남았는지: 고를 수 있는 줄이 하나라도 남아 있을 때만
  const canWhole = result.bundles.some((bundle) => isSelectable(bundle) && remainingOf(bundle) > 0)
  const already = result.already ?? 0
  // 정돈된 폴더는 한 줄 요약이 먼저이고, 무더기는 접어 둔다. 둔 것 보기나 이미 일부를 넘긴 뒤에는 펴서 보인다.
  const [showBundles, setShowBundles] = useState(!tidy || leftOnly || sum.handed > 0)
  const [askWhole, setAskWhole] = useState(false)
  const heldText = heldBack.map((bundle) => `${bundle.label} ${formatCount(bundle.count)}`).join(' · ')
  const busy = selection.isPending || flow.isPending
  const started = flow.answer?.batches ?? result.batches
  const nothingLeft = result.left.count === 0
  const stateOf = useStartedBatches(started.map((batch) => batch.batchId))
  const states = started.map((batch) => stateOf(batch.batchId))
  const answered = (flow.answer?.batches.length ?? 0) > 0
  // 낱개 파일 없이 저장소만 든 폴더. 줄의 수가 파일 수가 아니라 저장소 수이고, 크기는 아직 모른다.
  const filled = result.bundles.filter((bundle) => bundle.count > 0)
  const onlyRepos = result.verdict !== 'repo' && filled.length > 0 && filled.every((bundle) => bundle.key === 'repos')

  return (
    <Frame
      title={leftOnly ? `${state.place.label}에 둔 것` : `${state.place.label} — 살펴본 결과`}
      band={
        // 이번 방문에서 받기를 눌러 묶음이 시작됐고 화면에 남은 때만 ④. 시작한 묶음이 모두 끝나면 ④에도 ✓를 붙인다.
        (answered || nothingLeft) && allFinished(states) ? (
          <StepBand done={[1, 2, 3, 4]} now={null} />
        ) : answered ? (
          <StepBand done={[1, 2, 3]} now={4} note={BAND.started} />
        ) : nothingLeft ? (
          // 둔 것이 없는 곳(모두 넘겼거나 처음부터 없음): 정할 것이 없으므로 ③을 '지금'이라 하지 않고 '이걸 하면'도 적지 않는다.
          // ③ · ④에 ✓도 붙이지 않는다 — 넘긴 것이 모두 끝난 때는 위에서 갈랐다.
          <StepBand done={[1, 2]} now={null} />
        ) : (
          <StepBand done={[1, 2]} now={3} effect={3} />
        )
      }
    >
      <div className="space-y-1" data-testid="survey-head">
        <p className="text-xs break-all text-muted-foreground">
          {state.place.path}
          {state.place.cloud === 'onedrive' && ' · OneDrive에 있음'}
        </p>
        <p className="text-sm" data-testid="survey-total" data-value={result.total.count} data-bytes={result.total.bytes}>
          {onlyRepos ? `저장소 ${formatCount(result.total.count)}개${sum.handed === 0 ? ' · 크기는 받을 때 셉니다' : ''}` : `${formatCount(result.total.count)}개 · ${sizeText(result.total.bytes)}`}
          {result.total.oldest !== null && ` · 가장 오래된 것 ${monthText(result.total.oldest)}`}
          {' · '}
          {sum.handed === 0 ? (
            already > 0 ? (
              <>
                이 곳에서 이미 받은 것 <span data-testid="survey-already" data-value={already}>{formatCount(already)}</span> ·
                이번 살펴보기에서는 <strong>아무것도 받지 않았습니다</strong>
              </>
            ) : (
              <strong>아무것도 받지 않았습니다</strong>
            )
          ) : (
            <>
              받기로 넘긴 것 {formatCount(sum.handed)} · 둔 것{' '}
              <strong data-value={result.left.count}>{formatCount(result.left.count)}</strong>
            </>
          )}
        </p>
        {leftOnly && (
          <p className="text-sm">
            살펴보고 받지 않은 것입니다. 원본은 그 자리에 그대로 있습니다. 무더기째로든 펼쳐서 낱개로든 골라 받을 수
            있습니다. <TextLink to={surveyPath(state.surveyId)}>전체 결과 보기</TextLink>
          </p>
        )}
      </div>

      {result.truncated && (
        <Warning>파일이 너무 많아 30만 줄에서 멈췄습니다. 그 뒤의 것은 살펴보지 못했습니다. 더 안쪽 폴더를 골라 주세요.</Warning>
      )}

      {tidy ? (
        <div className="space-y-2 rounded-lg border p-4" data-testid="survey-verdict" data-verdict={result.verdict}>
          <p className="text-sm" data-testid="survey-tidy">
            <strong>
              {onlyRepos
                ? `저장소 ${formatCount(result.total.count)}개가 든 폴더입니다`
                : result.verdict === 'repo'
                  ? '저장소로 보입니다'
                  : '문서 폴더로 보입니다'}
            </strong>
            {!onlyRepos && ` · 파일 ${formatCount(result.total.count)}`}
            {result.verdict === 'repo' && ' · 파일 낱개가 아니라 저장소로 받습니다'}
          </p>
          <Note>{result.verdictReason}</Note>
          {canWhole && heldCount > 0 && (
            <p className="text-sm" data-testid="survey-held-note" data-value={heldCount}>
              두는 쪽으로 나눈 것이 <strong>{formatCount(heldCount)}개</strong> 있습니다({heldText}). 통째로 받으면 이것도 함께
              들어옵니다. 빼고 받으려면 '가려 받기로 보기'에서 골라 받으세요.
            </p>
          )}
          {canWhole && (
            <div className="flex flex-wrap items-center gap-3">
              {heldCount > 0 && result.picked.count > 0 && (
                <Button type="button" disabled={busy} onClick={() => flow.start('picked')} data-testid="survey-sure">
                  {flow.isPending ? '받기를 시작하는 중…' : `확실한 것만 받기(${formatCount(result.picked.count)}개)`}
                </Button>
              )}
              <Button
                type="button"
                variant={heldCount > 0 ? 'outline' : 'default'}
                disabled={busy}
                onClick={() => flow.start('whole')}
                data-testid="survey-whole"
              >
                {flow.isPending ? '받기를 시작하는 중…' : heldCount > 0 ? '두는 것까지 통째로 받기' : '통째로 받기'}
              </Button>
              <button
                type="button"
                aria-expanded={showBundles}
                onClick={() => setShowBundles((value) => !value)}
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                data-testid="survey-show-bundles"
              >
                {showBundles ? '가려 받기 접기 ▾' : '가려 받기로 보기 ▸'}
              </button>
            </div>
          )}
          {!showBundles && canWhole && (
            <>
              <StorageChoices flow={flow} shortOfSpace={false} />
              <ReceiveInto />
              {flow.error !== null && (
                <div data-testid="survey-receive-error">
                  <ErrorNote error={flow.error} place="scan" />
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <p
          className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm"
          data-testid="survey-verdict"
          data-verdict={result.verdict}
        >
          <strong>{result.verdict === 'mixed' ? '섞인 폴더로 보입니다' : '개인 서류로 보이는 것이 있습니다'}</strong> —{' '}
          {result.verdict === 'mixed' ? result.verdictReason : `개인 서류로 보이는 것이 ${formatCount(personalCount)}개입니다.`} 그래서{' '}
          <strong>확실한 것만 골라 두었습니다</strong>.
          원본은 옮기거나 지우지 않습니다.
        </p>
      )}

      <Finished states={states} />
      <StartedList batches={started} skipped={flow.answer?.skipped ?? []} stateOf={stateOf} />

      {showBundles && (
        <>
          <BundleList
            surveyId={state.surveyId}
            result={result}
            leftOnly={leftOnly}
            busy={busy}
            onSelect={(body) => selection.mutate(body)}
          />
          {selection.isError && <ErrorNote error={selection.error} />}
          {nothingLeft ? (
            <Note>모두 받기로 넘겼습니다. 둔 것이 없습니다.</Note>
          ) : (
            <ReceiveBar surveyId={state.surveyId} result={result} flow={flow} />
          )}
        </>
      )}

      {!tidy && canWhole && (
        <div className="text-sm">
          {askWhole ? (
            <div className="space-y-2 rounded-lg border p-3" role="group" aria-label="통째로 받기 확인">
              <p data-testid="survey-whole-warning" data-held={heldCount} data-personal={personalCount}>
                가리지 않고 이 폴더를 통째로 받습니다. 두는 것으로 나눈 것
                {heldCount > 0 && (
                  <>
                    {' '}
                    <strong>{formatCount(heldCount)}개</strong>({heldText})
                  </>
                )}
                도 지금의 받기 규칙대로 들어옵니다.
                {personalCount > 0 && (
                  <>
                    {' '}
                    <strong>개인 서류로 보이는 것 {formatCount(personalCount)}개</strong>도 복사되고 찾기에 나옵니다.
                  </>
                )}{' '}
                안을 보지 않은 폴더(캐시 따위)와 임시·잠금·비밀 값 파일은 받지 않습니다.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={() => flow.start('whole')} data-testid="survey-whole">
                  통째로 받기
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAskWhole(false)}>
                  그만두기
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="text-muted-foreground underline underline-offset-4"
              onClick={() => setAskWhole(true)}
              data-testid="survey-whole-ask"
            >
              가리지 않고 통째로 받기…
            </button>
          )}
        </div>
      )}

      <p className="text-sm">
        <TextLink to={REAL_PATHS.left}>둔 것 목록</TextLink>
        {' · '}
        <TextLink to={REAL_PATHS.drop}>다른 곳 넣기</TextLink>
      </p>
    </Frame>
  )
}
