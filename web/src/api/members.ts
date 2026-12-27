import { useQuery } from '@tanstack/react-query'
import type { Member, RolePermission } from '@/model/activity'
import type { MemberId } from '@/model/ids'
import { api } from './client'

/** GET /api/members — 구성원과 역할 설명 표 */
export interface MemberList {
  /** 혼자 쓸 때는 소유자 한 명, 팀이면 넷 */
  members: Member[]
  /** 화면에 들어와 있는 사람(로그인 인증은 만들지 않는다 — 늘 소유자다) */
  currentMemberId: MemberId
  team: boolean
  roles: RolePermission[]
}

export const memberKeys = {
  all: ['members'] as const,
}

export function fetchMembers(): Promise<MemberList> {
  return api.get<MemberList>('/members')
}

export function useMembers() {
  return useQuery({ queryKey: memberKeys.all, queryFn: fetchMembers })
}
