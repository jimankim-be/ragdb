/**
 * Scope — 모든 쓰임새 함수의 첫 인자.
 * "누가, 어느 작업 공간의, 어느 프로젝트에서" 를 담습니다. 조회와 쓰기는 늘 workspaceId 로 거릅니다.
 *
 * projectId 가 null 이면 '작업 공간 보관소 전체'를 봅니다. 이때도 공개 범위(visibility)는 지킵니다.
 * 자료 조회는 store 의 visibleItems(scope) 한 곳을 거칩니다. 자료 표를 직접 읽는 조회를 따로 쓰지 않습니다.
 */
import type { MemberId, MemberRole, ProductProjectId, WorkspaceId } from '@ragdb/contract'

export interface Scope {
  workspaceId: WorkspaceId
  /** 지금 보는 프로젝트(첫 실행 때 만든 기본 프로젝트가 기본값). null 이면 작업 공간 보관소 전체 */
  projectId: ProductProjectId | null
  /** 요청한 사람. 로컬에서는 고정 소유자 */
  memberId: MemberId
  role: MemberRole
}

/** 다른 프로젝트(또는 null: 작업 공간 전체)를 가리키는 Scope 를 만듭니다(작업 공간과 사람은 그대로) */
export function withProject(scope: Scope, projectId: ProductProjectId | null): Scope {
  return { ...scope, projectId }
}
