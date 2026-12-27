import { formatCount } from '@/lib/format'
import { useRealHome } from '../api/hooks'
import { useProjectTodo } from '../api/projects'
import { GuideBringBack, PathMap } from '../guide/PathMap'
import { useGuide } from '../guide/useGuide'
import { formatWhen } from '../lib/text'
import { LINK_TONE } from '../lib/tone'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { OVERVIEW } from '../project/overview-text'
import { FROM_NEXT_ACTION, REAL_PATHS, batchPath, itemsPath, projectPath, realGoto } from '../screens'

const P = OVERVIEW.home
const FIRST_ADD = { text: '첫 폴더 넣기', effectText: '폴더 하나를 넣으면 글을 읽어서 낱말로 찾을 수 있게 됩니다' }

/**
 * 홈 — GET /api/home 의 실제 값만 보인다.
 * 읽지 않는 칸: scene·moment, 질문·데이터세트·분류 관련 칸, 다음 할 일의 effortText, thenAction.
 *
 * 서버의 문장을 그대로 쓰지 않는 곳:
 * - 다음 할 일의 '처음 넣기'(goto 가 /start): 서버 문장('던져 넣기', '정리가 시작됩니다') 대신
 *   이 화면의 넣기 방식(위치를 고르거나 적음)과 되는 일(읽기·찾기)에 맞는 문장을 쓴다.
 * - 최근 활동의 묶음 줄: 문장은 서버가 적은 그대로 보이고, 그 묶음의 영수증으로 가는 링크를 붙인다.
 *
 * 맨 위의 길 지도(guide/PathMap)는 홈 조회가 성공했을 때만 그린다. 길 지도가 보이는 동안에는
 * 서버의 '다음 할 일' 구역을 그리지 않는다 — 한 화면에서 '다음'을 말하는 곳은 길 지도 하나다.
 * 그 구역이 말하던 것은 다른 구역에 그대로 있다: 도는 묶음은 '돌고 있는 작업', 읽기 실패는 '살펴볼 것'.
 * 길 지도를 치웠거나 다 지나 숨었으면 서버의 다음 할 일을 전처럼 그린다.
 */
export function Home() {
  const home = useRealHome()

  return (
    <Page title="홈" testId="real-home">
      {home.isPending ? (
        <Loading />
      ) : home.isError ? (
        <ErrorNote error={home.error} />
      ) : (
        <HomeBody data={home.data} />
      )}
    </Page>
  )
}

/**
 * 손볼 것이 있는 프로젝트마다 한 줄(많은 다섯). 홈의 조회와 따로 묻는다 —
 * 늦어도 홈을 막지 않게, 받는 동안과 실패했을 때와 줄이 없을 때는 아무것도 그리지 않는다.
 */
function ProjectTodo() {
  const { data } = useProjectTodo()
  if (data == null || data.rows.length === 0) return null
  return (
    <Section title={P.title} testId="home-projects">
      <ul className="space-y-1 text-sm">
        {data.rows.map((row) => {
          // 한눈에의 '빠진 것'과 같은 수: 코드와 견준 것에 빈 갈래를 더한다. 견준 수를 모르면 아는 것만 적는다.
          const missing = (row.missing ?? 0) + (row.emptyKinds ?? 0)
          return (
            <li key={row.projectId} className="break-words">
              <TextLink to={projectPath(row.projectId)} className={LINK_TONE}>{row.name}</TextLink>
              {' — '}
              {[
                row.drift > 0 ? P.drift(formatCount(row.drift)) : null,
                missing > 0 ? P.missing(formatCount(missing)) : null,
                row.fresh > 0 ? P.fresh(formatCount(row.fresh)) : null,
              ]
                .filter((part) => part !== null)
                .join(' · ')}
            </li>
          )
        })}
      </ul>
      {data.total > data.rows.length && (
        <p className="text-sm">
          <TextLink to={REAL_PATHS.projects} className={LINK_TONE}>
            {P.more(formatCount(data.total - data.rows.length))}
          </TextLink>
        </p>
      )}
    </Section>
  )
}

function HomeBody({ data }: { data: NonNullable<ReturnType<typeof useRealHome>['data']> }) {
  const guide = useGuide(data)
  const fromServer = guide.mode !== 'hidden' ? null : data.nextAction
  const next = fromServer === null ? null : fromServer.goto === '/start' ? { ...fromServer, ...FIRST_ADD } : fromServer
  const nextTo = next === null ? null : realGoto(next.goto, FROM_NEXT_ACTION)

  return (
    <>
      <PathMap guide={guide} />

      <Section title="받은 자료" testId="home-raw">
        <p className="text-sm">
          받은 자료 <strong data-testid="home-raw-total">{formatCount(data.raw.total)}</strong>건 · 읽기를 마친 것{' '}
          {formatCount(data.funnel.read)}건 · 읽기를 기다리는 것{' '}
          <span data-testid="home-pending-read">{formatCount(data.waiting.pendingRead)}</span>건 · 읽다가 실패한 것{' '}
          {formatCount(data.funnel.readFailed)}건
        </p>
        {data.funnel.read > 0 && (
          <Note>
            읽기를 마친 것에는 그림처럼 글이 없어 파일 정보만 남긴 자료도 들어 있습니다(자료 목록에 '파일 정보만'으로
            나옵니다).
          </Note>
        )}
        {data.raw.total === 0 ? (
          <p className="text-sm">
            아직 받은 자료가 없습니다 — <TextLink to={REAL_PATHS.drop}>넣기</TextLink>
          </p>
        ) : (
          <p className="text-sm">
            <TextLink to={REAL_PATHS.items}>자료 목록 보기</TextLink>
          </p>
        )}
      </Section>

      <ProjectTodo />

      <Section title="수집 경로별 건수" testId="home-sources">
        {data.raw.sources.length === 0 ? (
          <Note>등록된 수집 경로가 없습니다.</Note>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.raw.sources.map((source) => (
              <li key={source.sourceId} className="flex justify-between gap-4">
                <TextLink to={itemsPath({ sourceId: source.sourceId })}>{source.name}</TextLink>
                <span>
                  {source.status === 'receiving' && <span className="mr-2 text-xs text-primary">받는 중</span>}
                  {formatCount(source.raw)}건
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {data.job !== null && (
        <Section title="돌고 있는 작업" testId="home-job">
          <p className="text-sm">
            {data.job.label}
            {data.job.total > 0 && ` — ${formatCount(data.job.done)} / ${formatCount(data.job.total)}`}
          </p>
        </Section>
      )}

      {next !== null && (
        <Section title="다음 할 일" testId="home-next">
          <p className="text-sm">{nextTo === null ? next.text : <TextLink to={nextTo}>{next.text}</TextLink>}</p>
          {next.effectText !== '' && <Note>{next.effectText}</Note>}
        </Section>
      )}

      {data.attention.length > 0 && (
        <Section title="살펴볼 것" testId="home-attention">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {data.attention.map((line) => {
              const to = realGoto(line.goto, line.key)
              return <li key={line.key}>{to === null ? line.text : <TextLink to={to}>{line.text}</TextLink>}</li>
            })}
          </ul>
        </Section>
      )}

      <Section title="최근 활동" testId="home-activity">
        {data.activity.length > 0 && (
          <p className="text-sm">
            <TextLink to={REAL_PATHS.activity}>활동 기록 모두 보기</TextLink>
          </p>
        )}
        {data.activity.length === 0 ? (
          <Note>아직 활동이 없습니다.</Note>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.activity.slice(0, 5).map((line) => (
              <li key={line.id} className="flex gap-3">
                <span className="shrink-0 text-xs text-muted-foreground">{formatWhen(line.at)}</span>
                <span>
                  {line.text}
                  {line.kind === 'ingest' && line.refs?.batchId !== undefined && (
                    <>
                      {' — '}
                      <TextLink to={batchPath(line.refs.batchId)}>영수증 보기</TextLink>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <GuideBringBack guide={guide} />
    </>
  )
}
