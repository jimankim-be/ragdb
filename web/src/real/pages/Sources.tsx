import { useState } from 'react'
import { isMoving, useRealSources, useServerStatus } from '../api/hooks'
import { useSurveyList } from '../api/survey'
import { formatWhen, sourceKindLabel, storageLabel } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, batchPath, itemsPath, previewPath, surveyPath } from '../screens'
import { DetachSource } from './DetachSource'

/** 위치 글자를 견주기 좋게: 구분자 통일, 끝의 구분자 떼기, 소문자 */
const placeKey = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').normalize('NFC').toLowerCase()

/** 수집 경로 목록 — GET /api/sources */
export function Sources() {
  const sources = useRealSources()
  const status = useServerStatus()
  // 살펴보고 골라 받은 곳: 둔 것이 남아 있으면 '다시 받기'(폴더 전체)를 누르기 전에 알린다.
  const surveys = useSurveyList()
  const leftByPlace = new Map((surveys.data?.surveys ?? []).map((survey) => [placeKey(survey.path), survey]))
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <Page title="수집 경로" testId="real-sources">
      <p className="text-sm">
        이 PC에서 넣은 위치의 목록입니다. 새 위치는 <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 넣습니다.
      </p>
      {notice !== null && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="sources-notice">
          {notice}
        </p>
      )}
      {sources.isPending ? (
        <Loading />
      ) : sources.isError ? (
        <ErrorNote error={sources.error} />
      ) : sources.data.sources.length === 0 ? (
        <p className="text-sm">아직 등록된 수집 경로가 없습니다.</p>
      ) : (
        <ul className="space-y-3">
          {sources.data.sources.map((source) => {
            const running = (status.data?.batches ?? []).find(
              (batch) => batch.sourceId === source.id && isMoving(batch),
            )
            const held = leftByPlace.get(placeKey(source.location))
            const heldLeft = held !== undefined && held.left.count > 0 ? held : undefined
            return (
              <li key={source.id} className="space-y-1 rounded-lg border bg-card p-4" data-testid={`source-${source.id}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[0.9375rem] font-bold">{source.name}</h2>
                  <span className="text-xs text-muted-foreground">
                    {sourceKindLabel(source.kind)} · {storageLabel(source.storage)}
                  </span>
                </div>
                <p className="text-xs break-all text-muted-foreground">{source.location}</p>
                <p className="text-sm">
                  {source.lastReceivedAt === null
                    ? '아직 받지 않음'
                    : `마지막으로 받은 때 ${formatWhen(source.lastReceivedAt)}`}
                  {running !== undefined && (
                    <>
                      {' · '}
                      <TextLink to={batchPath(running.batchId)}>받는 중(묶음 #{running.batchNo})</TextLink>
                    </>
                  )}
                </p>
                {heldLeft !== undefined && (
                  <p
                    className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm"
                    data-testid="source-held-note"
                    data-value={heldLeft.left.count}
                  >
                    이 곳은 살펴보고 <strong>골라 받은 곳</strong>입니다. 둔 것이 {heldLeft.left.count.toLocaleString('ko-KR')}개
                    있습니다. 아래의 '폴더 전체 다시 받기'는 가리지 않고 폴더 전체를 받으므로 둔 것(설치 파일, 개인 서류로 보이는
                    것 따위)도 받을 대상이 됩니다.{' '}
                    <TextLink to={surveyPath(heldLeft.surveyId, { left: true })}>둔 것에서 골라 받기</TextLink>
                  </p>
                )}
                <div className="flex flex-wrap items-start gap-4 text-sm">
                  <TextLink to={previewPath(source.id)}>
                    {source.lastReceivedAt === null ? '미리 보고 받기' : heldLeft !== undefined ? '폴더 전체 다시 받기' : '다시 받기'}
                  </TextLink>
                  <TextLink to={itemsPath({ sourceId: source.id })}>자료 보기</TextLink>
                  <DetachSource source={source} onDone={setNotice} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <Note>경로를 떼도 넣은 자리의 원본 파일은 그대로 둡니다. 받은 자료가 있으면 남길지 함께 뺄지 묻습니다.</Note>
    </Page>
  )
}
