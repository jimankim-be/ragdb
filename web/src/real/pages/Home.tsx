import { formatCount } from '@/lib/format'
import { useRealHome } from '../api/hooks'
import { useProjectTodo } from '../api/projects'
import { GuideBringBack, PathMap } from '../guide/PathMap'
import { useGuide } from '../guide/useGuide'
import { formatWhen } from '../lib/text'
import { COUNT_TAG, GOAL_TAG } from '../lib/tone'
import type { ReactNode } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { PrimaryLink } from '../guide/links'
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
    <Page title="홈" testId="real-home" wide>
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

/** 표의 수 한 칸. 손볼 것이 있을 때만 색을 입히고, 모르는 수는 0 으로 적지 않는다 */
function Count({ n }: { n: number | null }) {
  return (
    <TableCell className="text-right tabular-nums">
      {n === null ? (
        <>
          <span aria-hidden="true" className="text-muted-foreground">–</span>
          <span className="sr-only">{P.unknown}</span>
        </>
      ) : n > 0 ? (
        <span className={COUNT_TAG}>{formatCount(n)}</span>
      ) : (
        '0'
      )}
    </TableCell>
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
    <Section
      title={P.title}
      testId="home-projects"
      flush
      action={
        data.total > data.rows.length && (
          <TextLink to={REAL_PATHS.projects} className="text-sm">
            {P.more(formatCount(data.total - data.rows.length))}
          </TextLink>
        )
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{P.name}</TableHead>
            <TableHead className="text-right">{P.drift}</TableHead>
            <TableHead className="text-right">{P.missing}</TableHead>
            <TableHead className="text-right">{P.fresh}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.map((row) => (
            <TableRow key={row.projectId} data-testid="home-project">
              <TableCell className="break-words whitespace-normal">
                <TextLink to={projectPath(row.projectId)}>{row.name}</TextLink>
              </TableCell>
              <Count n={row.drift} />
              {/* 한눈에의 '빠진 것'과 같은 수: 코드와 견준 것에 빈 갈래를 더한다. 견준 수를 모르면 아는 것만 적는다. */}
              <Count n={row.missing === null && !row.emptyKinds ? null : (row.missing ?? 0) + (row.emptyKinds ?? 0)} />
              <Count n={row.fresh} />
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

/** 받은 자료의 수 하나 */
function Stat({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{name}</dt>{' '}
      <dd className="text-xl font-bold tabular-nums">{children}건</dd>
    </div>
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

      {next !== null && (
        <section className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border bg-card p-4" data-testid="home-next">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className={GOAL_TAG}>다음 할 일</h2>
            <p className="text-lg leading-snug font-bold">{next.text}</p>
            {next.effectText !== '' && <p className="text-sm text-muted-foreground">{next.effectText}</p>}
          </div>
          {nextTo !== null && (
            <PrimaryLink to={nextTo} testId="home-next-go">
              {next.text}
            </PrimaryLink>
          )}
        </section>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <ProjectTodo />

          <Section title="받은 자료" testId="home-raw" action={data.raw.total > 0 && <TextLink to={REAL_PATHS.items} className="text-sm">자료 목록 보기</TextLink>}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
              <Stat name="받은 자료">
                <span data-testid="home-raw-total">{formatCount(data.raw.total)}</span>
              </Stat>{' '}
              <Stat name="읽기를 마친 것">{formatCount(data.funnel.read)}</Stat>{' '}
              <Stat name="읽기를 기다리는 것">
                <span data-testid="home-pending-read">{formatCount(data.waiting.pendingRead)}</span>
              </Stat>{' '}
              <Stat name="읽다가 실패한 것">{formatCount(data.funnel.readFailed)}</Stat>
            </dl>
            {data.funnel.read > 0 && (
              <Note>
                읽기를 마친 것에는 그림처럼 글이 없어 파일 정보만 남긴 자료도 들어 있습니다(자료 목록에 '파일 정보만'으로
                나옵니다).
              </Note>
            )}
            {data.raw.total === 0 && (
              <p className="text-sm">
                아직 받은 자료가 없습니다 — <TextLink to={REAL_PATHS.drop}>넣기</TextLink>
              </p>
            )}
          </Section>
        </div>

        <div className="space-y-4">
          {data.job !== null && (
            <Section title="돌고 있는 작업" testId="home-job">
              <p className="text-sm">
                {data.job.label}
                {data.job.total > 0 && ` — ${formatCount(data.job.done)} / ${formatCount(data.job.total)}`}
              </p>
            </Section>
          )}

          <Section title="수집 경로별 건수" testId="home-sources" flush={data.raw.sources.length > 0}>
            {data.raw.sources.length === 0 ? (
              <Note>등록된 수집 경로가 없습니다.</Note>
            ) : (
              <ul className="divide-y text-sm">
                {data.raw.sources.map((source) => (
                  <li key={source.sourceId} className="flex justify-between gap-4 px-4 py-2.5">
                    <TextLink to={itemsPath({ sourceId: source.sourceId })} className="min-w-0 break-words">
                      {source.name}
                    </TextLink>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {source.status === 'receiving' && <span className="mr-2 text-xs text-link">받는 중</span>}
                      {formatCount(source.raw)}건
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {data.attention.length > 0 && (
            <Section title="살펴볼 것" testId="home-attention">
              <ul className="space-y-1.5 text-sm">
                {data.attention.map((line) => {
                  const to = realGoto(line.goto, line.key)
                  return <li key={line.key}>{to === null ? line.text : <TextLink to={to}>{line.text}</TextLink>}</li>
                })}
              </ul>
            </Section>
          )}

          <Section title="최근 활동" testId="home-activity" action={data.activity.length > 0 && <TextLink to={REAL_PATHS.activity} className="text-sm">활동 기록 모두 보기</TextLink>}>
            {data.activity.length === 0 ? (
              <Note>아직 활동이 없습니다.</Note>
            ) : (
              <ul className="space-y-2.5 text-sm">
                {data.activity.slice(0, 5).map((line) => (
                  <li key={line.id}>
                    <span className="block text-xs text-muted-foreground">{formatWhen(line.at)}</span>{' '}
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
        </div>
      </div>

      <GuideBringBack guide={guide} />
    </>
  )
}
