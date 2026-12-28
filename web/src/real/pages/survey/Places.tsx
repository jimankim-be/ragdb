import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { isMoving, useRealBatches, useServerStatus } from '../../api/hooks'
import { MAX_RUNNING_SURVEYS, usePlaces, type PlaceRow } from '../../api/survey'
import { StepBand } from '../../guide/StepBand'
import { MULTI, SHORT } from '../../guide/text'
import { formatWhen } from '../../lib/text'
import { ErrorNote, Loading, Note, Section, TextLink } from '../../parts'
import { REAL_PATHS, batchPath, surveyPath } from '../../screens'
import { FolderBrowser } from './FolderBrowser'
import { PathBox } from './PathBox'
import { useSurveyStarter } from './start'
import { WALK_MAX_ROWS, openCountOf, startWalk, useWalk } from './walk-memory'

/**
 * 넣기 — 첫 자리는 '이 PC에서 찾은 곳'. 체크하고 단추를 누르면 먼저 살펴보고, 받을지는 그다음에 정한다.
 * 목록에 없는 곳은 [다른 곳 고르기…](화면 안의 폴더 탐색기), 경로를 적는 길은 아래에 접어 둔다.
 * 곳을 여럿 체크하고 단추 하나로 한꺼번에 살펴볼 수도 있다(여러 곳 살펴보기 화면으로 간다 — 요청은 그 화면이 보낸다).
 */
export function Places() {
  const places = usePlaces()
  const survey = useSurveyStarter()
  const navigate = useNavigate()
  const walk = useWalk()
  const [browsing, setBrowsing] = useState(false)
  // 사용자가 바꾼 체크만 든다. 바꾸지 않은 줄은 처음 값(자주 쌓이는 곳은 체크, 이미 넣은 곳은 체크하지 않음)이다.
  const [changed, setChanged] = useState<Readonly<Record<string, boolean>>>({})

  const rows = places.data?.places ?? []
  const known = rows.filter((row) => row.kind !== 'source')
  const added = rows.filter((row) => row.kind === 'source')
  const isChecked = (row: PlaceRow) => changed[row.key] ?? row.kind !== 'source'
  // 화면에 보이는 차례대로(자주 쌓이는 곳 → 이미 넣은 곳)
  const checkedKeys = [...known, ...added].filter(isChecked).map((row) => row.key)
  const onCheck = (key: string, value: boolean) => setChanged((before) => ({ ...before, [key]: value }))
  // 살펴보던 묶음 가운데 아직 할 것이 남은 곳(받기를 보내지 않았고, 받을 것이 없어 마무리한 곳도 아닌 곳).
  // 남은 곳이 없으면 이어 볼 것이 없다(묶음은 아래 '받는 중' · '최근에 넣은 것'에 보인다).
  const openCount = openCountOf(walk)
  // 묶음에 적을 수 있는 수를 넘으면 말없이 자르지 않고 단추를 끈다.
  const tooMany = checkedKeys.length > WALK_MAX_ROWS
  /** 살펴보던 묶음이 있는데 새로 시작하려 해서 한 번 묻는 중 */
  const [asking, setAsking] = useState(false)
  const startMany = () => {
    if (checkedKeys.length === 0 || tooMany) return
    // 새로 시작하면 살펴보던 묶음을 덮어쓰고, 같은 곳을 다시 살펴보면 서버가 앞의 결과(직접 고른 것 포함)를 지운다. 먼저 묻는다.
    if (openCount > 0 && !asking) {
      setAsking(true)
      return
    }
    // 여기서는 요청을 보내지 않는다. 묶음만 적고 가면 그 화면이 차례로 시작한다.
    startWalk(checkedKeys)
    void navigate(REAL_PATHS.surveyGroup)
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6" data-testid="real-places">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">넣기</h1>
        <div className="flex flex-wrap items-center gap-3">
          <TextLink to={REAL_PATHS.left} className="text-sm">
            둔 것 보기
          </TextLink>
          <Button
            type="button"
            variant="outline"
            aria-expanded={browsing}
            onClick={() => setBrowsing((value) => !value)}
            data-testid="browse-open"
          >
            다른 곳 고르기…
          </Button>
        </div>
      </div>

      <StepBand now={1} effect={1} />

      {openCount > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-sm" data-testid="walk-resume" data-count={openCount}>
          {MULTI.resume(formatCount(openCount))}
          {/* 살펴보던 것이 있는 동안에는 이어 보기가 첫 단추다(아래의 '~곳 살펴보기 →'는 한 단계 내린다) */}
          <Button asChild size="sm">
            <Link to={REAL_PATHS.surveyGroup}>{MULTI.resumeAction}</Link>
          </Button>
        </p>
      )}

      {browsing && <FolderBrowser onClose={() => setBrowsing(false)} />}

      <section className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[0.9375rem] font-bold">이 PC에서 찾은 곳</h2>
          <p className="text-xs text-muted-foreground">{SHORT.placesHint}</p>
        </div>

        {places.isPending ? (
          <Loading text="넣을 만한 곳을 찾는 중…" />
        ) : places.isError ? (
          <ErrorNote error={places.error} />
        ) : rows.length === 0 ? (
          <Note>찾은 곳이 없습니다. '다른 곳 고르기…'로 폴더를 골라 주세요.</Note>
        ) : (
          <div className="space-y-3" data-testid="places-list">
            {known.length > 0 && (
              <PlaceGroup
                title="자주 쌓이는 곳"
                rows={known}
                pendingPath={survey.pendingPath}
                busy={survey.isPending}
                onSurvey={survey.go}
                isChecked={isChecked}
                onCheck={onCheck}
              />
            )}
            {added.length > 0 && (
              <PlaceGroup
                title="이미 넣은 곳"
                rows={added}
                pendingPath={survey.pendingPath}
                busy={survey.isPending}
                onSurvey={survey.go}
                isChecked={isChecked}
                onCheck={onCheck}
              />
            )}
          </div>
        )}
        {rows.length > 0 && (
          <div className="space-y-1">
            <Button
              type="button"
              variant={openCount > 0 ? 'outline' : 'default'}
              disabled={checkedKeys.length === 0 || tooMany || survey.isPending || asking}
              onClick={startMany}
              data-testid="places-start"
              data-count={checkedKeys.length}
            >
              {checkedKeys.length === 0 ? MULTI.startNone : MULTI.start(formatCount(checkedKeys.length))}
            </Button>
            {checkedKeys.length === 0 && (
              <p className="text-xs text-muted-foreground" data-testid="places-start-why">
                {MULTI.startWhy}
              </p>
            )}
            {tooMany && (
              <p className="text-xs text-muted-foreground" data-testid="places-start-many" data-max={WALK_MAX_ROWS}>
                {MULTI.startTooMany(formatCount(WALK_MAX_ROWS))}
              </p>
            )}
            {asking && (
              <div
                role="alertdialog"
                aria-label={MULTI.restartYes}
                className="space-y-2 rounded-lg border bg-card px-3 py-2 text-sm"
                data-testid="places-restart"
                data-count={openCount}
              >
                <p>{MULTI.restartAsk(formatCount(openCount))}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={startMany} data-testid="places-restart-yes">
                    {MULTI.restartYes}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)} data-testid="places-restart-no">
                    {MULTI.restartNo}
                  </Button>
                </div>
              </div>
            )}
            {checkedKeys.length > MAX_RUNNING_SURVEYS && !tooMany && (
              <p className="text-xs text-muted-foreground" data-testid="places-start-queue">
                {MULTI.startQueue}
              </p>
            )}
            <p className="text-xs text-muted-foreground" data-testid="places-readonly">
              {MULTI.readOnly}
            </p>
          </div>
        )}
        {survey.error !== null && <ErrorNote error={survey.error} place="scan" />}
        {places.data !== undefined && (
          <p className="text-xs text-muted-foreground" data-testid="places-note">
            무엇을 살펴봤나요? {places.data.note}
          </p>
        )}
      </section>

      <PathBox />

      <RunningAndRecent />
    </div>
  )
}

function PlaceGroup({
  title,
  rows,
  pendingPath,
  busy,
  onSurvey,
  isChecked,
  onCheck,
}: {
  title: string
  rows: PlaceRow[]
  pendingPath: string | null
  busy: boolean
  onSurvey: (path: string) => void
  isChecked: (row: PlaceRow) => boolean
  onCheck: (key: string, value: boolean) => void
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      <ul className="divide-y">
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
            data-testid="place-row"
            data-place-kind={row.kind}
            data-place-key={row.key}
            data-place-path={row.path}
          >
            <input
              type="checkbox"
              id={`place-check-${row.key}`}
              aria-label={MULTI.checkLabel(row.label)}
              checked={isChecked(row)}
              onChange={(event) => onCheck(row.key, event.target.checked)}
              data-testid="place-check"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm">
                <label htmlFor={`place-check-${row.key}`} className="font-semibold">
                  {row.label}
                </label>
                {row.top === null ? (
                  <span className="ml-2 text-xs text-muted-foreground" data-testid="place-count">
                    개수를 읽지 못했습니다
                  </span>
                ) : (
                  <span
                    className="ml-2 text-xs text-muted-foreground"
                    data-testid="place-count"
                    data-value={row.top.folders + row.top.files}
                  >
                    맨 위 층에 폴더 {formatCount(row.top.folders)} · 파일 {formatCount(row.top.files)}
                  </span>
                )}
                {row.cloud === 'onedrive' && (
                  <span className="ml-2 rounded border px-1 text-[0.7rem] text-muted-foreground">OneDrive에 있음</span>
                )}
              </p>
              <p className="text-xs break-all text-muted-foreground">
                {row.path}
                {row.lastReceivedAt !== null && ` · ${formatWhen(row.lastReceivedAt)}에 받음`}
              </p>
              {row.lastSurvey !== null && (
                <p className="text-xs" data-testid="place-last-survey">
                  {formatWhen(row.lastSurvey.finishedAt)}에 살펴봄 ·{' '}
                  {row.lastSurvey.left > 0 ? (
                    <TextLink to={surveyPath(row.lastSurvey.surveyId, { left: true })}>
                      둔 것 <span data-value={row.lastSurvey.left}>{formatCount(row.lastSurvey.left)}</span>개 보기
                    </TextLink>
                  ) : (
                    <TextLink to={surveyPath(row.lastSurvey.surveyId)}>지난 결과 보기</TextLink>
                  )}
                </p>
              )}
            </div>
            <Button
              type="button"
              // 첫 단추는 아래의 '~곳 살펴보기 →' 하나다. 줄마다의 단추는 한 곳만 바로 살펴보는 길로 남는다.
              variant="outline"
              disabled={busy}
              onClick={() => onSurvey(row.path)}
              data-testid="place-survey"
            >
              {pendingPath === row.path ? '시작하는 중…' : row.lastSurvey !== null ? '다시 살펴보기' : '살펴보기'}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function RunningAndRecent() {
  const status = useServerStatus()
  const batches = useRealBatches()
  const running = status.data?.batches ?? []

  return (
    <>
      {running.length > 0 && (
        <Section title="받는 중" testId="add-running">
          <ul className="space-y-1 text-sm">
            {running.map((batch) => (
              <li key={batch.batchId}>
                <TextLink to={batchPath(batch.batchId)}>
                  묶음 #{batch.batchNo} {isMoving(batch) ? '진행 보기' : '(멈춰 있음) 보기'}
                </TextLink>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="최근에 넣은 것" testId="add-recent">
        {batches.isPending ? (
          <Note>불러오는 중…</Note>
        ) : batches.isError ? (
          <ErrorNote error={batches.error} />
        ) : batches.data.batches.length === 0 ? (
          <Note>아직 넣은 것이 없습니다.</Note>
        ) : (
          <ul className="space-y-1 text-sm">
            {batches.data.batches.slice(0, 5).map((batch) => (
              <li key={batch.id} className="flex flex-wrap justify-between gap-2">
                <TextLink to={batchPath(batch.id)}>
                  묶음 #{batch.no} · {batch.label}
                </TextLink>
                <span className="text-xs text-muted-foreground">
                  받음 {formatCount(batch.receipt.received)} · {formatWhen(batch.startedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
