/**
 * ItemQueries 포트 — 명령줄(`ragdb items`)이 쓰는 조회 하나만 포트로 둡니다.
 * 나머지 조회(요약, 홈, 수집 경로, 묶음, 상세, 중복, 활동)는 packages/queries 가 함수로 내고
 * 서버의 routes 가 직접 부릅니다. 자료 조회는 항상 store 의 visibleItems(scope) 를 거칩니다.
 */
import type { views } from '@ragdb/contract'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface ItemQueries {
  listItems(scope: Scope, query: views.ItemListQuery): Promise<PortResult<views.ItemListResponse>>
}
