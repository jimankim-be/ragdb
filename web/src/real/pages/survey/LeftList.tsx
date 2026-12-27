import { Link } from 'react-router'
import { formatCount } from '@/lib/format'
import { useSurveyList } from '../../api/survey'
import { formatWhen, sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../../parts'
import { REAL_PATHS, surveyPath } from '../../screens'
import { DiskNotice } from '../disk/DiskNotice'

/** 둔 것 — 살펴보고 받지 않은 것은 사라지지 않고 여기에 남는다. 살펴본 곳마다 한 줄 */
export function LeftList() {
  const list = useSurveyList()

  return (
    <Page title="둔 것" testId="real-left">
      <p className="text-sm">
        살펴보고 받지 않은 것입니다. 원본은 그 자리에 그대로 있고, 여기에는 이름·크기·둔 까닭만 남아 있습니다. 열어서
        무더기째로든 낱개로든 골라 받을 수 있습니다.
      </p>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNote error={list.error} />
      ) : list.data.surveys.length === 0 ? (
        <p className="rounded-lg border px-3 py-2 text-sm" data-testid="left-empty">
          둔 것이 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 폴더를 살펴보면, 받지 않은 것이 여기에
          남습니다.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {list.data.surveys.map((row) => (
            <li
              key={row.surveyId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
              data-testid="left-row"
              data-survey-id={row.surveyId}
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm">
                  <span className="font-semibold">{row.label}</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {formatWhen(row.finishedAt)}에 살펴봄 · 전체 {formatCount(row.total)} · 받기로 넘긴 것{' '}
                    {formatCount(row.handed)}
                  </span>
                </p>
                <p className="text-xs break-all text-muted-foreground">{row.path}</p>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-sm">
                  둔 것{' '}
                  <strong data-testid="left-count" data-value={row.left.count}>
                    {formatCount(row.left.count)}
                  </strong>
                  개 <span className="text-xs text-muted-foreground">{sizeText(row.left.bytes)}</span>
                </span>
                <Link
                  to={surveyPath(row.surveyId, { left: true })}
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  data-testid="left-open"
                >
                  열어서 골라 받기
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {/* 덤이다 — 목록 아래에 둔다. 답이 늦게 와도 목록의 줄이 밀리지 않는다 */}
      <DiskNotice />
      <Note>같은 곳을 다시 살펴보면 그곳의 줄은 새 결과로 바뀝니다. 무더기에 정해 둔 것은 다음 살펴보기의 기본값으로 남습니다.</Note>
    </Page>
  )
}
