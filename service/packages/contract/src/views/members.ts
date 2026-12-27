/** GET /api/members — 원본: web/src/api/members.ts */
import type { Member, MemberId, RolePermission } from '../web-model.ts'

export interface MemberList {
  /** 로컬에서는 고정 소유자 한 명 */
  members: Member[]
  currentMemberId: MemberId
  team: boolean
  roles: RolePermission[]
}
