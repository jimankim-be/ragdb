import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import type { ProjectItemsResponse } from '../../api/projects'
import { ErrorNote } from '../../parts'
import { PROJECTS } from '../../project/text'
import { DidLine } from './DidLine'
import { useFreshLink } from './fresh'

const T = PROJECTS.fresh

/**
 * 이은 저장소 · 폴더에 새로 생긴 파일을 마저 잇는 단추와, 이은 뒤의 결과 줄(되돌리기).
 * 저절로 잇지 않는다. 새 파일도 방금 이은 결과도 없으면 아무것도 그리지 않는다.
 * 되돌렸거나 그 사이 새 파일이 더 들어왔으면 결과 줄 옆에 단추가 다시 나온다.
 */
export function FreshFiles({ projectId, files, name, send }: { projectId: string; files: number; name?: string; send: (runId: string) => Promise<ProjectItemsResponse> }) {
  const { busy, did, error, focusIt, go } = useFreshLink(projectId, send)

  if (files === 0 && did === null && error === null) return null
  return (
    <div className="mt-1 space-y-2" data-testid="project-fresh">
      {files > 0 && (
        <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={name === undefined ? undefined : T.goFor(name, formatCount(files))} onClick={() => void go()}>
          {T.go(formatCount(files))}
        </Button>
      )}
      {error !== null && <ErrorNote error={error} />}
      {did !== null && <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="project-fresh-done" />}
    </div>
  )
}
