/**
 * AuthContext 의 로컬 구현 — 로그인 없이 고정 소유자 한 명.
 * 고정 소유자는 상수가 아니라 장부의 값(첫 실행 씨앗이 넣은 membership 의 owner)을 읽습니다.
 */
import type { MemberId, MemberRole, ProductProjectId, WorkspaceId } from '@ragdb/contract'
import { failed, ok, type AuthContext, type PortResult, type Scope, type ScopeHint } from '@ragdb/core'
import type { Database } from './schema.ts'
import type { SqliteHandle } from './sqlite.ts'

export function createLocalAuth(handle: SqliteHandle<Database>): AuthContext {
  return {
    async resolve(hint: ScopeHint = {}): Promise<PortResult<Scope>> {
      const db = handle.db
      const wanted = hint.workspaceId ?? null
      const workspace =
        wanted === null
          ? await db.selectFrom('workspace').select('id').orderBy('created_at').orderBy('id').executeTakeFirst()
          : await db.selectFrom('workspace').select('id').where('id', '=', wanted as WorkspaceId).executeTakeFirst()
      if (workspace === undefined) {
        return failed('not_found', wanted === null ? '작업 공간이 없습니다. 먼저 `ragdb init` 을 돌립니다.' : `작업 공간을 찾지 못했습니다: ${wanted}`)
      }

      const owner = await db
        .selectFrom('membership')
        .select(['member_id', 'role'])
        .where('workspace_id', '=', workspace.id)
        .where('role', '=', 'owner')
        .orderBy('joined_at')
        .orderBy('member_id')
        .executeTakeFirst()
      if (owner === undefined) return failed('not_found', '작업 공간에 소유자가 없습니다.')
      const memberId: MemberId = owner.member_id
      const role: MemberRole = owner.role

      if (hint.allProjects === true) return ok({ workspaceId: workspace.id, projectId: null, memberId, role })

      const wantedProject = hint.projectId ?? null
      const project =
        wantedProject === null
          ? await db.selectFrom('project').select('id').where('workspace_id', '=', workspace.id).where('is_default', '=', 1).executeTakeFirst()
          : await db
              .selectFrom('project')
              .select('id')
              .where('workspace_id', '=', workspace.id)
              .where('id', '=', wantedProject as ProductProjectId)
              .executeTakeFirst()
      if (project === undefined) {
        return failed('not_found', wantedProject === null ? '기본 프로젝트가 없습니다.' : `프로젝트를 찾지 못했습니다: ${wantedProject}`)
      }
      return ok({ workspaceId: workspace.id, projectId: project.id, memberId, role })
    },
  }
}
