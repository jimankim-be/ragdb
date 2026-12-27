/**
 * AuthContext 포트 — 요청에서 Scope 를 정합니다.
 * 로컬에서는 로그인이 없고 고정 소유자 한 명입니다. 그래도 모든 기록에 '누가'를 남깁니다.
 * 요청의 머리글 X-Workspace, X-Project 가 없으면 기본값을 씁니다.
 * 구현: packages/store 의 createLocalAuth.
 */
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface ScopeHint {
  /** X-Workspace 머리글. 없으면 기본 작업 공간 */
  workspaceId?: string | null
  /** X-Project 머리글. 없으면 기본 프로젝트 */
  projectId?: string | null
  /** true 면 프로젝트를 정하지 않습니다(Scope.projectId = null, 작업 공간 보관소 전체) */
  allProjects?: boolean
}

export interface AuthContext {
  /** 없는 작업 공간·프로젝트를 가리키면 not_found 실패 */
  resolve(hint?: ScopeHint): Promise<PortResult<Scope>>
}
