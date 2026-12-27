import { useMcpSetup } from '../api/access'
import { ATTACH } from '../lib/attach-text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS } from '../screens'
import { AttachCode } from './AttachCode'
import { CopyBlock } from './CopyBlock'

/**
 * 내 Claude 에 붙이기 — GET /api/v1/mcp/setup.
 * Claude Code · Claude Desktop 에 붙여 넣을 설정 글을 이 PC의 실제 경로로 보여 준다.
 * 이 화면은 글을 보여 주고 복사만 한다 — Claude 의 설정을 대신 고치지 않는다.
 */
export function ConnectClaude() {
  const setup = useMcpSetup()

  if (setup.isPending) {
    return (
      <Page title="내 Claude에 붙이기" testId="real-connect-claude">
        <Loading />
      </Page>
    )
  }
  if (setup.isError) {
    return (
      <Page title="내 Claude에 붙이기" testId="real-connect-claude">
        <ErrorNote error={setup.error} />
      </Page>
    )
  }

  const data = setup.data
  return (
    <Page title="내 Claude에 붙이기" testId="real-connect-claude">
      <p className="text-sm">
        쓰고 있는 Claude(Claude Code, Claude Desktop)가 이 PC에 받아 둔 자료를 직접 찾아 읽게 합니다. 아래 둘 가운데 쓰는
        쪽 하나만 하면 됩니다. Claude는 <strong>읽기만</strong> 합니다 — 자료를 고치거나 지우지 못합니다.
      </p>
      <p className="text-sm" data-testid="connect-one-project">
        프로젝트 하나만 붙이려면 <TextLink to={REAL_PATHS.projects}>프로젝트</TextLink>에서 그 프로젝트를 열고 '내 Claude에
        붙이기' 탭으로 갑니다.
      </p>

      <Section title={ATTACH.title} testId="connect-claude-code">
        <AttachCode mcp={data} ask={ATTACH.askAll(data.name)} copyId="copy-claude-code" />
        <Note>명령으로 붙이면 어느 폴더에서 Claude Code를 열어도 쓸 수 있습니다(--scope user).</Note>
      </Section>

      <Section title="Claude Desktop에 붙이기" testId="connect-claude-desktop">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Claude Desktop에서 설정 → 개발자 → 설정 편집을 눌러 <code>claude_desktop_config.json</code> 을 엽니다.</li>
          <li>
            아래 글을 넣고 저장합니다. 이미 <code>mcpServers</code> 가 있으면 그 안에 <code>{data.name}</code> 항목만
            더합니다.
          </li>
          <li>Claude Desktop을 완전히 껐다가 다시 켭니다.</li>
        </ol>
        <CopyBlock text={data.json} label="Claude Desktop 설정" testId="copy-claude-desktop" />
      </Section>

      <Section title="Claude가 할 수 있는 일" testId="connect-tools">
        <ul className="space-y-1 text-sm">
          {data.tools.map((tool) => (
            <li key={tool.name} data-testid="connect-tool">
              <span className="font-medium">{tool.title}</span>{' '}
              <code className="text-xs text-muted-foreground">{tool.name}</code>
            </li>
          ))}
        </ul>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>
            비밀 값이 의심되거나 <TextLink to={REAL_PATHS.quarantine}>격리 구역</TextLink>에 있는 자료는 목록에도, 검색에도,
            글에도 내주지 않습니다.
          </li>
          <li>
            Claude가 읽어 간 것은 하나도 빠짐없이 <TextLink to={REAL_PATHS.egress}>전송 기록</TextLink>에 남습니다.
          </li>
          <li>이 화면의 서버가 꺼져 있어도 됩니다. Claude가 필요할 때 읽는 프로그램을 따로 띄웁니다.</li>
        </ul>
        <Note className="break-all">읽는 자료의 자리(데이터 폴더): {data.dataHome}</Note>
      </Section>
    </Page>
  )
}
