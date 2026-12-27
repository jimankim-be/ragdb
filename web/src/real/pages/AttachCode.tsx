import type { McpSetup } from '../api/access'
import { ATTACH as T } from '../lib/attach-text'
import { Note } from '../parts'
import { CopyBlock } from './CopyBlock'

/**
 * Claude Code에 붙이는 길 — 명령 한 줄, claude 명령이 없을 때 .mcp.json 으로 붙이는 길, 붙었는지 확인하는 법.
 * 글을 보여 주고 복사만 한다. 명령을 대신 실행하거나 파일을 만들지 않는다.
 */
export function AttachCode({ mcp, ask, copyId }: { mcp: McpSetup; ask: string; copyId: string }) {
  return (
    <div className="space-y-3 text-sm">
      <p>{T.run}</p>
      <CopyBlock text={mcp.claudeCode} label={T.commandLabel} testId={copyId} />

      {/* 서버가 본 PATH 는 사용자의 터미널과 다를 수 있어, 있다고 나와도 이 길을 접어서 남겨 둔다 */}
      <details open={mcp.claudeOnPath !== true} data-testid="attach-file">
        <summary className="cursor-pointer font-medium">{T.missing}</summary>
        <div className="mt-2 space-y-2">
          <p>
            {T.missingWhy}
            {mcp.claudeOnPath === false && ` ${T.notOnPath}`}
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              {T.fileMake} {T.fileMerge} <code className="break-all">{mcp.name}</code>
            </li>
            <li>{T.fileOpen}</li>
          </ol>
          <CopyBlock text={mcp.json} label={T.fileLabel} testId="attach-file-text" />
          <Note>{T.fileNote}</Note>
        </div>
      </details>

      <div className="space-y-1" data-testid="attach-check">
        <h3 className="font-medium">{T.check}</h3>
        <p>
          {T.checkMcp} <code className="break-all">{mcp.name}</code>
        </p>
        <p>
          {T.checkAsk} <q>{ask}</q>
        </p>
      </div>
    </div>
  )
}
