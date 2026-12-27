import { formatCount } from '@/lib/format'
import { restoreLinks, unlinkFrom, type ProjectItemsResponse } from '../../api/projects'
import { PROJECTS } from '../../project/text'
import { newRunId } from '../../starter/memory'
import type { Did } from './DidLine'

/** 실행 표시를 달아 이은 것의 결과. 되돌리면 그 실행이 이은 것만 빠진다 */
export function didLink(projectId: string, runId: string, changed: number): Did {
  return {
    key: runId,
    text: changed === 0 ? PROJECTS.add.doneNone : PROJECTS.add.done(formatCount(changed)),
    undo: changed === 0 ? null : { send: async () => (await unlinkFrom(projectId, { runId })).changed, done: PROJECTS.undo.unlinked },
  }
}

/** 저장소째 · 폴더째 뺀 것의 결과. 되돌리면 이번에 빠진 것만 돌아온다(전에 따로 뺀 것은 뺀 채로 남는다) */
export function didUnlinkWhole(projectId: string, answer: ProjectItemsResponse, text: string): Did {
  const { removedAt } = answer
  return {
    key: newRunId(),
    text,
    undo: removedAt === null ? null : { send: async () => (await restoreLinks(projectId, removedAt)).changed, done: PROJECTS.undo.linked },
  }
}
