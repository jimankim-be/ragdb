import { formatCount } from '@/lib/format'
import type { DocsChange } from '../../api/project-docs'
import { DOCS } from '../../project/docs-text'
import type { Did } from './DidLine'

/** 갈래를 바꾼 것의 결과 줄. 여러 번에 나누어 보냈으면 changes 가 여럿이고, 되돌리기는 하나다 */
export function didKind(
  changes: DocsChange | readonly DocsChange[],
  text: (n: string) => string,
  undo: (changeIds: readonly string[]) => Promise<{ changed: number }>,
  key: string,
): Did {
  const all = 'changed' in changes ? [changes] : changes
  const ids = all.flatMap((change) => (change.changeId === null ? [] : [change.changeId]))
  const changed = all.reduce((sum, change) => sum + change.changed, 0)
  return {
    key,
    text: changed === 0 ? DOCS.groups.unchanged : text(formatCount(changed)),
    undo: ids.length === 0 ? null : { send: async () => (await undo(ids)).changed, done: DOCS.groups.undone },
  }
}
