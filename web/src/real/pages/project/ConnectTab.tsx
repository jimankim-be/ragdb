import { formatCount } from '@/lib/format'
import { useProjectConnect, type ProjectDetail } from '../../api/projects'
import { ATTACH } from '../../lib/attach-text'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS } from '../../screens'
import { AttachCode } from '../AttachCode'
import { CopyBlock } from '../CopyBlock'
import { FolderExport, FolderJump } from './FolderExport'

const T = PROJECTS.connect

/** 내 Claude에 붙이기 탭. 글을 보여 주고 복사만 한다 — 명령을 대신 실행하거나 Claude 의 설정을 고치지 않는다 */
export function ConnectTab({ detail }: { detail: ProjectDetail }) {
  return (
    <div className="space-y-6" data-testid="project-tab-connect">
      {detail.project.isDefault ? (
        <p className="text-sm" data-testid="project-connect-base">
          {T.base} <TextLink to={REAL_PATHS.connectClaude}>{PROJECTS.tabs.connect}</TextLink>
        </p>
      ) : (
        <>
          <FolderJump projectId={detail.project.id} />
          <ConnectOne projectId={detail.project.id} />
          {/* 붙이기 조회가 실패해도 남는다 */}
          <FolderExport key={detail.project.id} projectId={detail.project.id} />
        </>
      )}
    </div>
  )
}

function ConnectOne({ projectId }: { projectId: string }) {
  const connect = useProjectConnect(projectId)
  if (connect.data === undefined) return connect.isError ? <ErrorNote error={connect.error} /> : <Loading />
  const { mcp, scope, guide } = connect.data

  return (
    <>
      <div className="space-y-1">
        <p className="text-sm" data-testid="project-connect-scope">
          {scope.given === 0 ? T.givenNone : T.given(formatCount(scope.given))}
          {scope.held > 0 && ` ${T.held(formatCount(scope.held))}`}
        </p>
        <Note>{T.whole}</Note>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{ATTACH.title}</h2>
        <AttachCode mcp={mcp} ask={ATTACH.askProject(mcp.name)} copyId="project-copy-code" />
        {/* 붙인 것은 프로젝트의 번호로 이어져 있어 이름이 바뀌어도 그대로 읽는다 */}
        <Note>{T.renamed}</Note>
      </section>

      <details className="text-sm" data-testid="project-connect-desktop">
        <summary className="cursor-pointer font-semibold">{T.desktop}</summary>
        <div className="mt-2 space-y-2">
          <ol className="list-decimal space-y-1 pl-5">
            <li>{T.desktopOpen}</li>
            <li>
              {T.desktopPaste} <code className="break-all">{mcp.name}</code>
            </li>
            <li>{T.desktopRestart}</li>
          </ol>
          <CopyBlock text={mcp.json} label="Claude Desktop 설정" testId="project-copy-desktop" />
        </div>
      </details>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{T.guide}</h2>
        <Note>{T.guideNote}</Note>
        <pre className="rounded-md border bg-muted p-3 font-sans text-sm break-words whitespace-pre-wrap" aria-label={T.guide} data-testid="project-guide">
          {guide}
        </pre>
      </section>

      <Note>
        {T.log} <TextLink to={REAL_PATHS.egress}>{T.logLink}</TextLink>
        {T.logTail}
      </Note>
    </>
  )
}
