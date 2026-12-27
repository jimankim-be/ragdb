import { formatCount } from '@/lib/format'
import type { FolderKept, FolderSilenced, ProjectFolderResult } from '../../api/project-folder'
import { FOLDER, KEPT_ORDER, keptGroup } from '../../project/folder-text'
import { CopyBlock } from '../CopyBlock'
import { DirLine } from '../ExportParts'

const T = FOLDER.result

/** 받은 뒤. 이어서 할 일(붙일 글 · 명령)과 덮지 않은 것을 보인다 */
export function FolderResult({ result }: { result: ProjectFolderResult }) {
  const counts = ([['written', T.written], ['same', T.same], ['removed', T.removed]] as const).flatMap(([key, text]) => (result[key] > 0 ? [text(formatCount(result[key]))] : []))
  const command = [`cd "${result.dir}"`, ['claude', ...result.outside.map((dir) => `--add-dir "${dir}"`)].join(' ')].join('\n')

  return (
    <div className="space-y-4 text-sm" data-testid="folder-result">
      {result.snippet !== null && (
        // 붙일 글은 지도 전체라 길다. 아래의 결과가 밀려나지 않게 안에서 굴린다.
        <div className="space-y-2 [&_pre]:max-h-64 [&_pre]:overflow-y-auto" data-testid="folder-paste">
          <p className="break-words">{T.paste(`${result.dir}/CLAUDE.md`)}</p>
          <CopyBlock text={result.snippet} label={T.pasteLabel} testId="folder-snippet" />
        </div>
      )}
      <div className="space-y-1">
        <p role="status" data-testid="folder-done">
          <strong>{result.map === 'foreign' ? T.doneDocs : T.done}</strong> {counts.join(' · ')}
        </p>
        <DirLine dir={result.dir} testId="folder-result-dir" />
      </div>
      <div className="space-y-1">
        <h3 className="font-medium">{T.command}</h3>
        <CopyBlock text={command} label={T.command} testId="folder-command" />
      </div>
      {result.newlyHeld > 0 && <p>{T.newlyHeld(formatCount(result.newlyHeld))}</p>}
      {result.links.unfinished > 0 && <p>{T.unfinished(formatCount(result.links.unfinished))}</p>}
      <KeptFiles kept={result.kept} total={result.keptTotal} />
      <Silenced rows={result.silenced} />
    </div>
  )
}

/** 덮지 않는 파일을 까닭마다 묶는다. 직접 지워야 하는 것이 맨 위다 */
export function KeptFiles({ kept, total }: { kept: FolderKept[]; total: number }) {
  if (total === 0) return null
  const groups = KEPT_ORDER.map((why) => ({ why, files: kept.filter((one) => keptGroup(one) === why) })).filter((group) => group.files.length > 0)
  return (
    <div className="space-y-2 text-sm" data-testid="folder-kept">
      <h3 className="font-medium">{FOLDER.kept.title}</h3>
      {groups.map(({ why, files }) => (
        <div key={why} data-why={why}>
          <p>{FOLDER.kept.why[why]}</p>
          <ul className="max-h-48 list-disc overflow-y-auto pl-5">
            {files.map((file) => (
              <li key={file.path}>
                <code className="text-xs break-all">{file.path}</code>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {total > kept.length && <p>{FOLDER.kept.more(formatCount(total - kept.length))}</p>}
    </div>
  )
}

/** 지도 때문에 AGENTS.md가 읽히지 않게 되는 자리. 받기 전과 뒤에 같은 글을 보인다 */
export function Silenced({ rows }: { rows: FolderSilenced[] }) {
  if (rows.length === 0) return null
  const repos = rows.filter((row) => row.at !== '').map((row) => row.at)
  return (
    <div className="space-y-2 text-sm" data-testid="folder-silenced">
      {repos.length > 0 && <p className="break-words">{FOLDER.silenced.repos(repos.join(', '))}</p>}
      {repos.length < rows.length && <p>{FOLDER.silenced.self}</p>}
      <CopyBlock text={FOLDER.silenced.line} label={FOLDER.silenced.label} testId="folder-silenced-line" />
    </div>
  )
}
