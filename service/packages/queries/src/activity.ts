/**
 * 활동 기록(GET /api/activity). 새것이 위.
 *
 * '누가'는 표의 값(actor_type, actor_member_id, actor_ref)을 그대로 읽습니다.
 * 활동 기록은 자료를 지워도 남으므로 자료 표와 잇지 않습니다.
 * 프로젝트가 정해진 Scope 에서는 그 프로젝트의 줄과 프로젝트가 없는(작업 공간 전체의) 줄을 봅니다.
 */
import type { Activity, ActivityActor, ActivityTab, RuleId, views } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import type { ActivityTable } from '@ragdb/store'
import { sql } from 'kysely'
import { dateTimeOf, num, parseJson, type Db, type QueryContext } from './base.ts'

export const ACTIVITY_TABS: readonly ActivityTab[] = ['all', 'ingest', 'llm', 'outbound']

function actorOf(row: ActivityTable): ActivityActor {
  switch (row.actor_type) {
    case 'member':
      // 구성원이 비어 있는 줄은 자동으로 한 일로 봅니다(화면 형식에 '구성원 없는 구성원'이 없습니다).
      return row.actor_member_id === null ? { type: 'auto' } : { type: 'member', memberId: row.actor_member_id }
    case 'my-llm':
      return row.actor_member_id === null ? { type: 'auto' } : { type: 'my-llm', memberId: row.actor_member_id }
    case 'rule':
      return row.actor_ref === null ? { type: 'coordinator' } : { type: 'rule', ruleId: row.actor_ref as RuleId, madeBy: row.actor_member_id }
    case 'coordinator':
      return { type: 'coordinator' }
    default:
      return { type: 'auto' }
  }
}

function toActivity(row: ActivityTable): Activity {
  const refs = parseJson<Activity['refs']>(row.refs_json, {})
  const detail = parseJson<Activity['detail']>(row.detail_json, null)
  return {
    id: row.id,
    at: dateTimeOf(row.at),
    actor: actorOf(row),
    kind: row.kind,
    text: row.text,
    itemCount: row.item_count,
    undoable: row.undoable === 1,
    undone: row.undone === 1,
    detail: detail !== null && typeof detail.before === 'string' && typeof detail.after === 'string' ? { before: detail.before, after: detail.after } : null,
    refs: {
      ...(typeof refs === 'object' && refs !== null ? refs : {}),
      ...(row.batch_id === null ? {} : { batchId: row.batch_id }),
      ...(row.item_id === null ? {} : { itemId: row.item_id }),
    },
    outbound: row.outbound === 1,
  }
}

function scoped(db: Db, scope: Scope) {
  let query = db.selectFrom('activity as a').where('a.workspace_id', '=', scope.workspaceId)
  const projectId = scope.projectId
  if (projectId !== null) query = query.where((eb) => eb.or([eb('a.project_id', 'is', null), eb('a.project_id', '=', projectId)]))
  return query
}

export async function listActivity(ctx: QueryContext, scope: Scope, query: views.ActivityQuery = {}): Promise<views.ActivityList> {
  const { db } = ctx
  const tab: ActivityTab = ACTIVITY_TABS.find((candidate) => candidate === query.tab) ?? 'all'

  const tally = await scoped(db, scope)
    .select((eb) => [
      eb.fn.countAll().as('all_count'),
      sql<number>`sum(case when ${sql.ref('a.kind')} = 'ingest' then 1 else 0 end)`.as('ingest_count'),
      sql<number>`sum(case when ${sql.ref('a.kind')} = 'llm-send' then 1 else 0 end)`.as('llm_count'),
      sql<number>`sum(case when ${sql.ref('a.outbound')} = 1 then 1 else 0 end)`.as('outbound_count'),
    ])
    .executeTakeFirst()
  const counts: Record<ActivityTab, number> = {
    all: num(tally?.all_count),
    ingest: num(tally?.ingest_count),
    llm: num(tally?.llm_count),
    outbound: num(tally?.outbound_count),
  }

  let rows = scoped(db, scope).selectAll('a')
  if (tab === 'ingest') rows = rows.where('a.kind', '=', 'ingest')
  else if (tab === 'llm') rows = rows.where('a.kind', '=', 'llm-send')
  else if (tab === 'outbound') rows = rows.where('a.outbound', '=', 1)
  rows = rows.orderBy('a.at', 'desc').orderBy('a.id', 'desc')
  const limit = query.limit
  if (limit !== undefined && Number.isInteger(limit) && limit > 0) rows = rows.limit(limit)

  return { tab, rows: (await rows.execute()).map(toActivity), total: counts[tab], counts }
}
