import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { starterKeys, useSurveyRepos } from '../../api/starter'
import { useCancelSurvey, useDirs, useStartSurvey, useSurvey } from '../../api/survey'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note } from '../../parts'
import { FRAME } from '../../starter/frame-text'

const T = FRAME.survey

/**
 * 걸음 2 안에서 다른 폴더를 살펴보는 자리. 넣기의 폴더 탐색기와 달리 살펴보기 화면으로 가지 않는다 —
 * 도는 동안과 끝난 것을 여기서 보이고, 끝나면 '아직 받지 않은 것' 묶음을 다시 받는다.
 */
export function SurveyPicker({ surveyId, onStart, onClose }: { surveyId: string | null; onStart: (surveyId: string) => void; onClose: () => void }) {
  const [path, setPath] = useState<string | null>(null)
  const dirs = useDirs(path, surveyId === null)
  const start = useStartSurvey()
  const data = dirs.data
  // 다른 층을 불러오는 동안에는 앞의 층이 보인다. 그동안 앞의 폴더로 살펴보기가 나가지 않게 잠근다.
  const loadingOther = dirs.isFetching && (data?.path ?? null) !== path
  const shown = data?.path ?? null

  return (
    <section className="space-y-3 rounded-lg border bg-card p-3 text-sm" aria-label={T.title} data-testid="starter-survey">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{T.title}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {T.close}
        </Button>
      </div>
      {surveyId !== null ? (
        <Progress surveyId={surveyId} />
      ) : (
        <>
          <nav aria-label={T.crumbs} className="flex flex-wrap items-center gap-1">
            {(data?.crumbs ?? []).map((crumb, index) => (
              <span key={`${index}-${crumb.label}`} className="flex items-center gap-1">
                {index > 0 && <span aria-hidden="true">›</span>}
                <button type="button" className="rounded px-1 font-medium underline-offset-4 hover:underline" onClick={() => setPath(crumb.path)}>
                  {crumb.label}
                </button>
              </span>
            ))}
          </nav>
          {path === null && data !== undefined && data.quick.length > 0 && (
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              {data.quick.map((quick) => (
                <button key={quick.path} type="button" title={quick.path} className={cn('font-medium underline-offset-4 hover:underline', LINK_TONE)} onClick={() => setPath(quick.path)}>
                  {quick.label}
                </button>
              ))}
            </p>
          )}
          {dirs.isError ? (
            <div className="space-y-2">
              <ErrorNote error={dirs.error} />
              <Button type="button" variant="outline" size="sm" onClick={() => (path === null ? void dirs.refetch() : setPath(null))}>
                {T.again}
              </Button>
            </div>
          ) : data === undefined ? (
            <Loading />
          ) : data.dirs.length === 0 ? (
            <Note>{T.noDirs}</Note>
          ) : (
            <ul className={cn('max-h-56 overflow-y-auto border-y', loadingOther && 'opacity-60')}>
              {data.dirs.map((dir) => (
                <li key={dir.path} className="border-b last:border-b-0">
                  <button
                    type="button"
                    disabled={!dir.enterable}
                    onClick={() => setPath(dir.path)}
                    className="w-full px-2 py-1 text-left break-all hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
                    data-testid="starter-survey-dir"
                  >
                    {dir.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data?.truncated === true && <Note>{T.truncated}</Note>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-all">{shown ?? T.choose}</p>
            <Button
              type="button"
              variant="outline"
              disabled={data === undefined || !data.canSurvey || shown === null || loadingOther || start.isPending || dirs.isError}
              onClick={() => {
                if (shown !== null) start.mutate(shown, { onSuccess: (state) => onStart(state.surveyId) })
              }}
              data-testid="starter-survey-go"
            >
              {start.isPending ? T.starting : T.start}
            </Button>
          </div>
          {data !== undefined && shown !== null && !data.canSurvey && <Note>{T.driveOnly}</Note>}
          {start.isError && <ErrorNote error={start.error} />}
          <Note>{T.note}</Note>
        </>
      )}
    </section>
  )
}

function Progress({ surveyId }: { surveyId: string }) {
  const client = useQueryClient()
  const survey = useSurvey(surveyId)
  const cancel = useCancelSurvey(surveyId)
  const repos = useSurveyRepos()
  const status = survey.data?.status
  // 끝나면 '아직 받지 않은 것' 묶음을 다시 받는다.
  useEffect(() => {
    if (status === 'done') void client.invalidateQueries({ queryKey: starterKeys.surveyRepos })
  }, [client, status])

  if (survey.isError) return <ErrorNote error={survey.error} />
  if (survey.data === undefined) return <Loading />
  if (status === 'running') {
    const { files, folders } = survey.data.progress
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p data-testid="starter-survey-running">{T.running(formatCount(files), formatCount(folders))}</p>
        <Button type="button" variant="outline" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          {T.stop}
        </Button>
        {cancel.isError && <ErrorNote error={cancel.error} />}
      </div>
    )
  }
  if (status === 'failed') {
    return (
      <div className="space-y-1">
        <p role="status">{T.failed}</p>
        {survey.data.error !== null && <Note>{survey.data.error}</Note>}
      </div>
    )
  }
  if (status === 'canceled') return <p role="status">{T.canceled}</p>
  if (repos.isError) return <ErrorNote error={repos.error} />
  if (repos.isFetching || repos.data === undefined || repos.data === null) return <Loading />
  return (
    <p role="status" data-testid="starter-survey-done">
      {T.done(formatCount(repos.data.repos.length))}
    </p>
  )
}
