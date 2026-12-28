import { useLocation } from 'react-router'
import { formatCount } from '@/lib/format'
import { useProjects } from '../../api/classify'
import { PrimaryLink } from '../../guide/links'
import { formatWhen } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../../parts'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS, projectPath } from '../../screens'
import { SHEET } from '../../lib/tone'

const T = PROJECTS.list

/**
 * 「프로젝트」 — 프로젝트 목록. 수는 모두 서버가 센 값이다.
 * 이 화면에서 프로젝트를 만들지 않는다(틀 '프로젝트 만들기'와 위쪽 띠의 고르개가 그 일을 한다).
 */
export function Projects() {
  const projects = useProjects()
  // 프로젝트를 지우고 넘어왔으면 그 이름을 한 번 알린다.
  const deleted = (useLocation().state as { deleted?: string } | null)?.deleted
  const rows = projects.data?.projects

  return (
    <Page title={T.title} testId="real-projects">
      <p className="text-sm">{T.lead}</p>
      {typeof deleted === 'string' && (
        <p role="status" className="text-sm" data-testid="project-deleted">
          {T.deleted(deleted)}
        </p>
      )}
      {projects.isPending ? (
        <Loading />
      ) : rows === undefined ? (
        <ErrorNote error={projects.error} />
      ) : (
        <>
          <div className={SHEET}>
            <table className="w-full text-left text-sm" data-testid="project-table">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1.5 pr-4 font-medium">
                    {T.colName}
                  </th>
                  <th scope="col" className="py-1.5 pr-4 text-right font-medium">
                    {T.colItems}
                  </th>
                  <th scope="col" className="py-1.5 pr-4 text-right font-medium">
                    {T.colRepos}
                  </th>
                  <th scope="col" className="py-1.5 pr-4 font-medium">
                    {T.colMade}
                  </th>
                  <th scope="col" className="py-1.5 font-medium">
                    <span className="sr-only">{T.open}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t" data-testid="project-row" data-id={row.id}>
                    <th scope="row" className="py-2 pr-4 font-medium break-all">
                      {row.name}
                      {row.isDefault && <span className="ml-1 font-normal text-muted-foreground">{T.base}</span>}
                    </th>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatCount(row.items)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatCount(row.repos)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground">{formatWhen(row.createdAt)}</td>
                    <td className="py-2">
                      <TextLink to={projectPath(row.id)}>
                        <span aria-hidden="true">{T.open}</span>
                        <span className="sr-only">{T.openLabel(row.name)}</span>
                      </TextLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.every((row) => row.isDefault) && <Note>{T.onlyBase}</Note>}
        </>
      )}
      <p>
        <PrimaryLink to={REAL_PATHS.starterProject} testId="projects-to-starter">
          {T.toStarter}
        </PrimaryLink>
      </p>
    </Page>
  )
}
