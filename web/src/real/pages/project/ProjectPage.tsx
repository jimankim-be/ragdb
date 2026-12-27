import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { getActiveProject, useSwitchProject } from '../../api/classify'
import { useProjectDetail, useProjectDriftSync, useProjectOverview, useProjectScattered, type ProjectDetail, type ProjectOverviewResponse } from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, Page, TextLink } from '../../parts'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { PROJECT_TABS, REAL_PATHS, itemsPath, projectPath, type ProjectTab } from '../../screens'
import { ConnectTab } from './ConnectTab'
import { DocsTab } from './DocsTab'
import { ItemsTab } from './ItemsTab'
import { OverviewTab } from './OverviewTab'
import { RenameProject } from './RenameProject'
import { ReposTab } from './ReposTab'
import { ADD_PARAM, ADD_REPO_BUTTON, FIND_STATE } from './go'

const T = PROJECTS
const O = OVERVIEW.head

/**
 * 「프로젝트」 — 프로젝트 하나. 한눈에(손볼 것) · 문서 · 저장소 · 자료 · 내 Claude에 붙이기의 다섯 탭이고, 탭은 주소에 남는다.
 *
 * 화면을 여는 것만으로는 읽기(GET)만 나간다. 바꾸는 요청은 단추를 누르고, 무엇이 바뀌는지 본 뒤에만 나간다.
 * 규칙을 만들지 않는다 — 새로 받는 자료가 저절로 이 프로젝트로 오지 않는다.
 */
export function ProjectPage() {
  const { projectId = '', tab } = useParams()
  const detail = useProjectDetail(projectId)
  // 위쪽 띠에서 프로젝트를 바꾸면 모든 조회를 다시 받는다. 답이 같아도 다시 그려 '지금 보고 있는가'를 맞추려고 isFetching 을 읽는다.
  const { isFetching } = detail

  const known = PROJECT_TABS.find((one) => one === tab)
  if (tab !== undefined && known === undefined) return <Navigate to={projectPath(projectId)} replace />

  // 기본 프로젝트에는 문서 갈래가 없다.
  if (known === 'docs' && detail.data?.project.isDefault === true) return <Navigate to={projectPath(projectId)} replace />

  if (detail.isPending) {
    return (
      <Page title={T.list.title} testId="real-project">
        <Loading />
      </Page>
    )
  }
  if (detail.data === undefined) {
    const gone = detail.error instanceof ApiError && (detail.error.status === 404 || detail.error.status === 400)
    return (
      <Page title={T.list.title} testId="real-project">
        {gone ? (
          <p className="text-sm" data-testid="project-not-found">
            {T.page.notFound}
          </p>
        ) : (
          <ErrorNote error={detail.error} />
        )}
        <p className="text-sm">
          <TextLink to={REAL_PATHS.projects}>{T.page.back}</TextLink>
        </p>
      </Page>
    )
  }
  // 프로젝트가 바뀌면 화면의 상태(고른 것 · 열어 둔 상자)를 새로 시작한다.
  return <Loaded key={projectId} detail={detail.data} tab={known} refreshing={isFetching} />
}

function Loaded({ detail, tab, refreshing }: { detail: ProjectDetail; tab: ProjectTab | undefined; refreshing: boolean }) {
  const navigate = useNavigate()
  const switchTo = useSwitchProject()
  const { project } = detail
  const base = project.isDefault
  const active = getActiveProject()
  const viewing = active === project.id || (base && active === null)
  const scattered = useProjectScattered(project.id, !base && tab === undefined)
  const sync = useProjectDriftSync(project.id)
  const overview = useProjectOverview(project.id)
  // 저장소 탭에서는 그 탭의 일인 [저장소 더하기] 하나를 머리에 둔다. 펼침은 주소에 남고 탭 안에서 그린다.
  const [params, setParams] = useSearchParams()
  const adding = params.get(ADD_PARAM) === 'repo'
  const toggleAdd = () => {
    const next = new URLSearchParams(params)
    if (adding) next.delete(ADD_PARAM)
    else next.set(ADD_PARAM, 'repo')
    setParams(next, { replace: true })
  }
  // 자료 탭은 한 번 열면 떼지 않고 감춘다 — 고른 것과 찾은 것이 다른 탭에 다녀와도 남는다.
  const [itemsOpened, setItemsOpened] = useState(tab === 'items')
  if (tab === 'items' && !itemsOpened) setItemsOpened(true)

  return (
    // 표와 오른쪽 칸이 함께 들어가야 해서 다른 화면(Page)보다 넓다.
    <div className="mx-auto max-w-7xl space-y-4 p-6" data-testid="real-project">
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-80 space-y-0.5">
          <h1 className="text-xl font-semibold break-words outline-none">
            <Link to={REAL_PATHS.projects} className="underline-offset-4 hover:underline">
              {O.crumb}
            </Link>
            {' › '}
            {project.name}
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="project-counts" aria-busy={refreshing}>
            {overview.data === undefined ? T.page.counts(formatCount(project.items), formatCount(project.repos), formatCount(detail.outside)) : countsLine(overview.data)}
          </p>
          {base && <Note>{T.page.baseNote}</Note>}
        </div>
        {!base && tab === 'repos' && (
          <Button id={ADD_REPO_BUTTON} type="button" variant="outline" size="sm" aria-expanded={adding} onClick={toggleAdd}>
            {T.add.repo}
          </Button>
        )}
        {!base && tab !== 'repos' && project.items > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => void navigate(projectPath(project.id, 'items'), { state: FIND_STATE })}>
            {O.find}
          </Button>
        )}
        {!base && tab !== 'repos' && <RenameProject detail={detail} />}
      </header>

      <Tabs detail={detail} tab={tab} docs={overview.data?.counts.docs} />
      {!viewing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="project-away">
          <span>{base ? O.awayBase : O.away}</span>
          <Button
            type="button"
            variant="link"
            className={cn('h-auto min-h-6 p-0 text-xs', LINK_TONE)}
            aria-label={T.page.switch(project.name)}
            onClick={() => {
              switchTo(base ? null : project.id)
              void navigate(itemsPath())
            }}
          >
            {O.switch}
          </Button>
        </div>
      )}
      {tab === undefined && <OverviewTab detail={detail} viewing={viewing} scattered={scattered} sync={sync} />}
      {tab === 'docs' && <DocsTab detail={detail} viewing={viewing} />}
      {tab === 'repos' && <ReposTab detail={detail} viewing={viewing} />}
      {itemsOpened && (
        <div hidden={tab !== 'items'}>
          <ItemsTab detail={detail} />
        </div>
      )}
      {tab === 'connect' && <ConnectTab detail={detail} />}
    </div>
  )
}

/** 머리의 수 한 줄. '한눈에'의 오른쪽 칸과 같은 수다 */
function countsLine({ counts, receivedAt }: ProjectOverviewResponse): string {
  const line = O.counts(formatCount(counts.repos), formatCount(counts.docs), formatCount(counts.code), counts.other === 0 ? null : formatCount(counts.other))
  return receivedAt == null ? line : line + O.received(formatWhen(receivedAt))
}

/** docs 는 한눈에가 세는 문서 수. 오기 전에는 비운다 */
function Tabs({ detail, tab, docs }: { detail: ProjectDetail; tab: ProjectTab | undefined; docs: number | undefined }) {
  const { project } = detail
  const tabs: { key: ProjectTab | undefined; text: string; count?: number }[] = [
    { key: undefined, text: T.tabs.overview },
    ...(project.isDefault ? [] : [{ key: 'docs' as const, text: T.tabs.docs, count: docs }]),
    { key: 'repos', text: T.tabs.repos, count: project.repos },
    { key: 'items', text: T.tabs.items, count: project.items },
    { key: 'connect', text: T.tabs.connect },
  ]
  return (
    <nav aria-label={T.tabs.label} className="flex flex-wrap gap-x-5 border-b" data-testid="project-tabs">
      {tabs.map((one) => (
        <Link
          key={one.text}
          to={projectPath(project.id, one.key)}
          aria-current={tab === one.key ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 py-2 text-sm',
            tab === one.key ? 'border-foreground font-semibold' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {one.text}
          {one.count !== undefined && <span className="font-normal text-muted-foreground"> {formatCount(one.count)}</span>}
        </Link>
      ))}
    </nav>
  )
}
