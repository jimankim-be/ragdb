import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import {
  useEstimate,
  type ReceiveSurveyResponse,
  type StartedBatch,
  type StoragePick,
  type SurveyResult,
} from '../../api/survey'
import type { StartedState } from '../../api/hooks'
import { SHORT } from '../../guide/text'
import { sizeText } from '../../lib/text'
import { ErrorNote, Note, Section } from '../../parts'
import { batchPath } from '../../screens'
import { StartedNow } from './Finished'
import { ReceiveInto } from './ReceiveInto'
import type { ReceiveFlow } from './receive-flow'
import { FINISH } from './text'

const STORAGE_OPTIONS: ReadonlyArray<{ value: StoragePick; label: string; text: string }> = [
  {
    value: 'default',
    label: '기본값대로(추천)',
    text: '보통 파일은 복사해서 보관하고, 저장소의 파일은 위치만 기억합니다.',
  },
  {
    value: 'copy',
    label: '모두 복사해서 보관',
    text: '원본을 보관소에 한 벌 복사합니다. 원래 파일을 옮기거나 지워도 남습니다. 저장소가 많으면 용량이 크게 늘 수 있습니다.',
  },
  {
    value: 'reference',
    label: '모두 위치만 기억',
    text: '복사하지 않고 어디에 있는지만 적어 둡니다. 용량이 거의 늘지 않습니다. 원래 파일을 옮기거나 지우면 원본을 다시 읽을 수 없습니다(이미 읽어 낸 글은 남습니다).',
  },
]

/** 보관 방식 고르기 — 지금 있는 세 가지 그대로 */
export function StorageChoices({ flow, shortOfSpace }: { flow: ReceiveFlow; shortOfSpace: boolean }) {
  return (
    <fieldset className="space-y-2" disabled={flow.isPending} data-testid="survey-storage">
      <legend className="text-sm font-medium">보관 방식</legend>
      {STORAGE_OPTIONS.map((option) => (
        <label key={option.value} className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="survey-storage"
            value={option.value}
            checked={flow.pick === option.value}
            onChange={() => flow.setPick(option.value)}
            className="mt-1"
            data-testid={`storage-${option.value}`}
          />
          <span>
            <span className="font-medium">{option.label}</span>
            {shortOfSpace && option.value !== 'reference' && flow.pick === option.value && (
              <span className="ml-2 text-xs text-destructive">남은 공간이 모자라 이 방식으로는 받을 수 없습니다</span>
            )}
            <span className="block text-xs text-muted-foreground">{option.text}</span>
          </span>
        </label>
      ))}
      <Note>어느 방식이든 200MB 가 넘는 파일은 위치만 기억합니다. 읽어 낸 글은 항상 보관합니다.</Note>
    </fieldset>
  )
}

/** 시작한 묶음의 목록 — 줄을 누르면 그 묶음의 진행·영수증으로 간다 */
export function StartedList({
  batches,
  skipped,
  stateOf,
}: {
  batches: StartedBatch[]
  stateOf: (batchId: string) => StartedState
  skipped: ReceiveSurveyResponse['skipped']
}) {
  if (batches.length === 0 && skipped.length === 0) return null
  return (
    <Section title="이 살펴보기에서 받기 시작한 묶음" testId="survey-started">
      {batches.length > 0 && (
        <ul className="space-y-1 text-sm">
          {batches.map((batch) => (
            <li key={batch.batchId}>
              <Link
                to={batchPath(batch.batchId)}
                className="font-medium text-link underline underline-offset-3 hover:decoration-2"
                data-testid="started-batch"
                data-batch-id={batch.batchId}
                data-kind={batch.kind}
              >
                묶음 #{batch.batchNo} · {batch.label}
                {batch.count !== null && ` · ${formatCount(batch.count)}개`}
              </Link>
              <StartedNow now={stateOf(batch.batchId)} unknown={FINISH.open} />
            </li>
          ))}
        </ul>
      )}
      {skipped.length > 0 && (
        <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          <p>시작하지 못한 것이 있습니다. 나머지는 시작했습니다.</p>
          <ul className="list-disc pl-5">
            {skipped.map((line) => (
              <li key={`${line.label}-${line.message}`} className="break-all">
                {line.label} — {line.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}

/** 받기 전 — 몇 개를 받으려는지, 보관 방식, 복사하면 드는 용량과 남은 공간, 그리고 [받기] */
export function ReceiveBar({ surveyId, result, flow }: { surveyId: string; result: SurveyResult; flow: ReceiveFlow }) {
  const picked = result.picked
  const sign = `${picked.count}:${picked.bytes}:${picked.repos}`
  const estimate = useEstimate(surveyId, flow.pick, sign, picked.count > 0)
  const data = picked.count > 0 ? estimate.data : undefined
  // 답이 지금 고른 방식의 것일 때만 막는다(방식을 바꾸는 동안에는 앞의 답이 잠깐 보인다).
  const fresh = data !== undefined && data.storage === flow.pick && !estimate.isPlaceholderData
  const short = data !== undefined && fresh && !data.enough && flow.pick !== 'reference'
  const waiting = picked.count > 0 && flow.pick !== 'reference' && !fresh && !estimate.isError

  // 저장소만 골랐으면 크기를 모른다. '약 0B'라고 하지 않는다.
  const unsized = data !== undefined && data.reposUnknown && picked.count === picked.repos && flow.pick !== 'reference'

  return (
    <Section title="받기" testId="survey-receive-bar">
      <p className="text-sm" data-testid="survey-pick-count" data-value={picked.count}>
        {picked.count === 0 ? (
          '받으려는 것이 없습니다. 위에서 무더기를 체크하거나 펼쳐서 파일을 골라 주세요.'
        ) : (
          <>
            <strong>{formatCount(picked.count)}개</strong>를 받으려고 합니다
            {picked.repos > 0 && ` · 저장소 ${formatCount(picked.repos)}개는 저장소로 받습니다`}
            {picked.bytes > 0 && ` · ${sizeText(picked.bytes)}`}
          </>
        )}
      </p>

      <StorageChoices flow={flow} shortOfSpace={short} />
      <ReceiveInto />

      {picked.count > 0 && (
        <div className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="survey-estimate">
          {estimate.isError ? (
            <ErrorNote error={estimate.error} />
          ) : data === undefined ? (
            <span className="text-muted-foreground">용량을 어림하는 중…</span>
          ) : (
            <>
              <p>
                {unsized ? (
                  <span data-testid="estimate-unsized">저장소의 크기는 받을 때 셉니다.</span>
                ) : (
                  <>
                    {flow.pick === 'reference' ? '이 방식은 복사하지 않습니다. 데이터 폴더에 더 드는 용량은 약 ' : '복사하면 데이터 폴더에 약 '}
                    <strong data-testid="estimate-copy-bytes" data-value={data.copyBytes}>
                      {sizeText(data.copyBytes)}
                    </strong>
                    {flow.pick === 'reference' ? '입니다.' : ' 이 더 듭니다.'}
                  </>
                )}{' '}
                데이터 폴더가 있는 디스크의 남은 공간은{' '}
                {data.freeBytes === null ? (
                  <strong data-testid="estimate-free-bytes">잴 수 없었습니다</strong>
                ) : (
                  <>
                    <strong data-testid="estimate-free-bytes" data-value={data.freeBytes}>
                      {sizeText(data.freeBytes)}
                    </strong>
                    입니다
                  </>
                )}
                .
              </p>
              <p className="text-xs break-all text-muted-foreground">
                데이터 폴더: {data.dataDir}
                {data.reposUnknown && !unsized && ' · 저장소의 크기는 세지 않았습니다(더 들 수 있습니다)'}
              </p>
              {short && (
                <p className="mt-1 text-sm text-destructive" role="alert" data-testid="estimate-short">
                  남은 공간이 모자랍니다. 복사하는 방식으로는 받을 수 없습니다 — '모두 위치만 기억'을 고르거나 받을 것을
                  줄여 주세요.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {flow.error !== null && (
        <div data-testid="survey-receive-error">
          <ErrorNote error={flow.error} place="scan" />
        </div>
      )}

      <div className="space-y-1">
        <Button
          type="button"
          disabled={picked.count === 0 || short || waiting || flow.isPending}
          onClick={() => flow.start('picked')}
          data-testid="survey-receive"
        >
          {flow.isPending ? '받기를 시작하는 중…' : `${formatCount(picked.count)}개 받기`}
        </Button>
        <Note>{SHORT.receiveHint}</Note>
      </div>
    </Section>
  )
}
