import { formatCount } from '@/lib/format'
import type { OverviewDocs } from '../../api/project-docs'
import type { ProjectMissingList, ProjectMissingRow } from '../../api/projects'
import { OVERVIEW } from '../../project/overview-text'
import { projectPath } from '../../screens'
import { docsLink } from './docs-link'

/** 빠진 것의 글과 가는 곳. 할 일 표와 그 위의 「다음 할 일」이 같은 것을 쓴다 */
const T = OVERVIEW.missing
const E = OVERVIEW.empty

export type EmptyKind = OverviewDocs['empty'][number]

/** 빠진 것 한 줄의 '무엇' 글. 저장소 줄은 이름만 고정폭이라 따로 그린다 */
export function missingWhat(row: ProjectMissingRow): string {
  if (row.kind === 'repo') return `${row.name}${T.repoAfter}`
  return row.kind === 'apis-none' ? T.apisNone : row.kind === 'envs' ? T.envs(formatCount(row.count)) : T.apis(formatCount(row.count))
}

/** 펼칠 목록의 이름. 저장소 줄에는 목록이 없다 */
export const missingListOf = (row: ProjectMissingRow): ProjectMissingList => (row.kind === 'envs' ? 'envs' : 'apis')

export const missingToggleId = (kind: ProjectMissingList) => `project-missing-toggle-${kind}`

export const missingRepoPath = (projectId: string, repoId: string) => `${projectPath(projectId, 'repos')}?repo=${encodeURIComponent(repoId)}`

/** 빈 갈래 하나의 글과 가는 곳 */
export function emptyText(projectId: string, { kind, label, why, waiting, unsorted }: EmptyKind) {
  return {
    what: why === 'unsorted' ? E.unsorted(label) : E.none(label),
    reason:
      why === 'waiting'
        ? E.waitingWhy(label, formatCount(waiting))
        : why === 'unsorted'
          ? E.unsortedWhy(formatCount(unsorted))
          : why === 'gone'
            ? E.goneWhy
            : E.noneWhy(kind),
    go: why === 'waiting' ? E.answer : E.pick,
    to: docsLink(projectId, why === 'waiting' ? kind : why === 'unsorted' ? 'none' : undefined),
  }
}
