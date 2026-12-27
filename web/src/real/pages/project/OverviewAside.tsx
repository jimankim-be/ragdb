import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { formatCount } from '@/lib/format'
import type { OverviewDocs } from '../../api/project-docs'
import type { ProjectDetail, ProjectOverviewResponse } from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { Note, TextLink } from '../../parts'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS, projectPath } from '../../screens'
import { docsLink } from './docs-link'

const T = OVERVIEW.side

/** 「한눈에」의 오른쪽 칸 — 문서가 갈래마다 얼마나 있는지, 내 Claude 가 보는 범위와 자료의 구성. 센 수만 적고 점수를 매기지 않는다. 모르는 값의 줄은 그리지 않는다 */
export function OverviewAside({ detail, overview }: { detail: ProjectDetail; overview: ProjectOverviewResponse }) {
  const { counts, given, held, vanished, lastRead, docs } = overview
  const base = detail.project.isDefault
  return (
    <aside aria-label={T.label} className="space-y-5 text-sm min-[1120px]:border-l min-[1120px]:pl-5" data-testid="project-side">
      {docs != null && (docs.total > 0 || docs.reading > 0) && <Filled projectId={detail.project.id} docs={docs} />}
      <section className="space-y-2">
        <h2 className="font-semibold">{T.scope}</h2>
        {base ? (
          <p>
            {T.base} <TextLink to={REAL_PATHS.connectClaude} className={LINK_TONE}>{PROJECTS.tabs.connect}</TextLink>
          </p>
        ) : (
          <>
            <dl className="space-y-1">
              {given !== undefined && <Fact name={T.given}>{formatCount(given.docs + given.code + given.other)}</Fact>}
              {held !== undefined && (
                <Fact name={T.held}>
                  {formatCount(held)}
                  {held > 0 && <span className="text-muted-foreground"> — {T.heldWhy}</span>}
                </Fact>
              )}
              {vanished !== undefined && vanished > 0 && <Fact name={T.vanished}>{formatCount(vanished)}</Fact>}
              {lastRead != null && <Fact name={T.read}>{formatWhen(lastRead.at)}</Fact>}
            </dl>
            {lastRead === null && <Note>{T.readNone}</Note>}
            <p>
              <TextLink to={projectPath(detail.project.id, 'connect')} className={LINK_TONE}>{PROJECTS.tabs.connect}</TextLink>
            </p>
          </>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">{T.made}</h2>
        <dl className="space-y-1">
          <Fact name={T.repos}>{formatCount(counts.repos)}</Fact>
          <Fact name={T.docs}>{formatCount(counts.docs)}</Fact>
          <Fact name={T.code}>{formatCount(counts.code)}</Fact>
          {counts.other > 0 && <Fact name={T.other}>{formatCount(counts.other)}</Fact>}
        </dl>
      </section>
    </aside>
  )
}

/** 채워진 정도 — 갈래마다의 문서 수. 막대는 가장 많은 갈래를 가득으로 한 견줌일 뿐이고, 수가 글로 있어 낭독기에는 숨긴다 */
function Filled({ projectId, docs }: { projectId: string; docs: OverviewDocs }) {
  const D = OVERVIEW.docs
  const most = Math.max(1, ...docs.kinds.map((one) => one.count))
  const left = formatCount(docs.reading)
  return (
    <section className="space-y-2" data-testid="project-filled">
      <h2 className="font-semibold">
        {D.title} <span className="font-normal text-muted-foreground">{D.total(formatCount(docs.total))}</span>
      </h2>
      {docs.reading > 0 &&
        (docs.stalled ? (
          <p>
            {D.stalled(left)} · <TextLink to={docsLink(projectId)} className={LINK_TONE}>{D.resume}</TextLink>
          </p>
        ) : (
          <p role="status" className="text-muted-foreground">{D.reading(left)}</p>
        ))}
      <ul className="space-y-1">
        {docs.kinds.map((one) => (
          <li key={one.key}>
            <Link to={docsLink(projectId, one.key)} className="group grid grid-cols-[minmax(0,1fr)_6rem_3rem] items-center gap-x-3" data-testid="project-filled-kind">
              <span className={cn('break-words underline-offset-4 group-hover:underline', LINK_TONE)}>{one.label}</span>
              <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-foreground/70" style={{ width: `${(one.count / most) * 100}%` }} />
              </span>{' '}
              <span className="text-right text-muted-foreground tabular-nums">{formatCount(one.count)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {docs.none > 0 && (
        <p className="text-muted-foreground" data-testid="project-filled-none">
          {D.none(formatCount(docs.none))} ·{' '}
          <TextLink to={docsLink(projectId, 'none')} className={LINK_TONE}>{docs.groups.count > 0 ? D.groups(formatCount(docs.groups.count)) : D.see}</TextLink>
        </p>
      )}
    </section>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9.25rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
