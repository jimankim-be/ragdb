/**
 * '이 Scope 가 볼 수 있는 자료' — 조회 범위를 정하는 한 계층.
 *
 * 검색(search)의 후보 거르기와 조회(queries)의 모든 자료 조회는 이 파일의 질의 조각만 씁니다.
 * 자료 표(item)를 직접 읽는 조회를 따로 쓰지 않습니다. 규칙이 바뀌면 이 파일만 고칩니다.
 *
 *   visibleItems(db, scope)       이 Scope 가 목록에서 볼 수 있는 자료
 *     - 같은 작업 공간
 *     - 지우지 않은 것(deleted_at 이 비어 있음)
 *     - 공개 범위: shared 이거나 자기 것(owner_member_id = scope.memberId)
 *     - scope.projectId 가 있으면: 그 프로젝트에 '포함'으로 연결된 것(project_item.status = 'included')
 *       scope.projectId 가 null 이면: 작업 공간 보관소 전체(프로젝트 연결을 보지 않음)
 *     격리된 자료와 '비밀 의심' 자료도 목록에는 나옵니다(격리 구역 화면이 보여 줍니다).
 *
 *   bodyVisibleItems(db, scope)   본문을 내보여도 되는 자료 = visibleItems 가운데
 *     - '비밀 의심'이 아니고(secret_suspect = 0)
 *     - 격리 구역에 있지 않고(quarantine_reason 이 비어 있음)
 *     - 민감 자료 결정이 '정리 공간에서 뺌'(exclude)이 아닌 것
 *     낱말 색인에 넣을 자료, 검색 결과, 본문 발췌는 이것을 씁니다.
 *
 * 돌려주는 것은 kysely 의 질의 만들개(item 의 별칭은 `i`)입니다. 이어서 select · join · where · orderBy 를 붙입니다:
 *
 *     const rows = await visibleItems(db, scope)
 *       .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
 *       .select(['i.id', 'i.display_path', 'r.sha256'])
 *       .orderBy('i.received_at', 'desc').orderBy('i.id')
 *       .execute()
 */
import type { ItemId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import type { Kysely, SelectQueryBuilder, Transaction } from 'kysely'
import type { Database, ItemTable } from './schema.ts'

type Db = Kysely<Database> | Transaction<Database>
/** item 을 별칭 i 로 고른 질의 만들개 */
export type VisibleItemsQuery = SelectQueryBuilder<Database & { i: ItemTable }, 'i', object>

export function visibleItems(db: Db, scope: Scope): VisibleItemsQuery {
  let query: VisibleItemsQuery = db
    .selectFrom('item as i')
    .where('i.workspace_id', '=', scope.workspaceId)
    .where('i.deleted_at', 'is', null)
    .where((eb) => eb.or([eb('i.visibility', '=', 'shared'), eb('i.owner_member_id', '=', scope.memberId)]))
  const projectId = scope.projectId
  if (projectId !== null) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('project_item as pi')
          .select('pi.item_id')
          .whereRef('pi.item_id', '=', 'i.id')
          .where('pi.workspace_id', '=', scope.workspaceId)
          .where('pi.project_id', '=', projectId)
          .where('pi.status', '=', 'included'),
      ),
    )
  }
  return query
}

export function bodyVisibleItems(db: Db, scope: Scope): VisibleItemsQuery {
  return visibleItems(db, scope)
    .where('i.secret_suspect', '=', 0)
    .where('i.quarantine_reason', 'is', null)
    .where((eb) => eb.or([eb('i.sensitivity_decision', 'is', null), eb('i.sensitivity_decision', '!=', 'exclude')]))
}

const ID_CHUNK = 500

/**
 * 자료 ID 목록에서 지금 이 Scope 가 본문을 볼 수 있는 것만 남깁니다.
 * 검색이 색인에서 뽑은 후보를 **조회 시점에** 장부로 한 번 더 거를 때 씁니다
 * (판정 규칙이 바뀌어도 색인을 다시 만들기 전에 새지 않게).
 */
export async function filterBodyVisibleItemIds(db: Db, scope: Scope, itemIds: readonly ItemId[]): Promise<Set<ItemId>> {
  const allowed = new Set<ItemId>()
  for (let at = 0; at < itemIds.length; at += ID_CHUNK) {
    const chunk = itemIds.slice(at, at + ID_CHUNK)
    const rows = await bodyVisibleItems(db, scope).select('i.id').where('i.id', 'in', chunk).execute()
    for (const row of rows) allowed.add(row.id)
  }
  return allowed
}

/** 자료 하나를 이 Scope 가 볼 수 있는지(목록 기준) */
export async function isItemVisible(db: Db, scope: Scope, itemId: ItemId): Promise<boolean> {
  const row = await visibleItems(db, scope).select('i.id').where('i.id', '=', itemId).executeTakeFirst()
  return row !== undefined
}
