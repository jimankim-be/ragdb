import type { DocsListKind } from '../../api/project-docs'
import { projectPath } from '../../screens'

/** 「문서」 탭으로 가는 주소. 갈래를 주지 않으면 모든 문서. 주소에는 정해진 열쇠만 싣는다 */
export function docsLink(projectId: string, kind?: DocsListKind): string {
  return `${projectPath(projectId)}/docs${kind === undefined ? '' : `?kind=${kind}`}`
}

/** 한 일 보기 */
export function docsAutoLink(projectId: string): string {
  return `${docsLink(projectId)}?view=auto`
}
