/**
 * 틀이 묶으면서 받은 묶음의 이음 — 표시(setting) 읽기 · 적기, 되돌리기, 다시 잇기.
 * 되돌리기는 classify/service.ts(runId 로 빼기)가, 나머지는 project-receive.ts 가 부릅니다. 모두 쓰기 트랜잭션 하나 안에서 합니다.
 *
 * 받기 요청이 도는 사이의 되돌리기: 저장소를 하나씩 시작하므로 아직 표시가 없는 묶음이 있을 수 있습니다.
 * 그래서 도는 요청을 이 프로세스의 기억에 두고, 되돌리기가 거기에도 알립니다(뒤의 저장소는 시작하지 않고, 막 시작한 것은 '되돌림'으로 적힙니다).
 * 되돌리기는 자료를 지우지 않고 받기를 멈추지 않습니다. 기본 프로젝트의 이음은 건드리지 않습니다.
 */
import type { BatchId, ProductProjectId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { parseStarterMark, STARTER_MARK_KEY, STARTER_MARK_SCOPE, type StarterBatchMark } from '@ragdb/ingest'
import type { Database, Store } from '@ragdb/store'
import type { Transaction } from 'kysely'

type Trx = Transaction<Database>

export interface StarterMarkRow extends StarterBatchMark {
  batchId: BatchId
}

export interface StarterRun {
  undone: boolean
}
const liveRuns = new Map<string, Set<StarterRun>>()
const runKey = (scope: Scope, projectId: string, runId: string): string => [scope.workspaceId, projectId, runId].join(' ')

/** 받기 요청 하나를 '도는 중'으로 올립니다. 끝나면 end 를 부릅니다 */
export function beginStarterRun(scope: Scope, projectId: string, runId: string): { run: StarterRun; end(): void } {
  const key = runKey(scope, projectId, runId)
  const run: StarterRun = { undone: false }
  const set = liveRuns.get(key) ?? new Set<StarterRun>()
  liveRuns.set(key, set.add(run))
  return {
    run,
    end() {
      set.delete(run)
      if (set.size === 0 && liveRuns.get(key) === set) liveRuns.delete(key)
    },
  }
}

export async function starterMarksOf(db: Store['db'] | Trx, scope: Scope, projectId: string, runId: string): Promise<StarterMarkRow[]> {
  const rows = await db.selectFrom('setting').select(['scope_id', 'value_json']).where('workspace_id', '=', scope.workspaceId).where('scope_kind', '=', STARTER_MARK_SCOPE).where('key', '=', STARTER_MARK_KEY).execute()
  return rows.flatMap((row) => {
    const mark = parseStarterMark(row.value_json)
    return mark !== null && mark.projectId === projectId && mark.runId === runId ? [{ ...mark, batchId: row.scope_id as BatchId }] : []
  })
}

/** 이 묶음이 그 프로젝트에 이은 줄을 지웁니다('뺌'으로 남기지 않습니다). 사용자가 뺀 줄은 그대로 둡니다 */
async function dropBatchLinks(trx: Trx, scope: Scope, projectId: string, batchId: BatchId): Promise<number> {
  const gone = await trx
    .deleteFrom('project_item')
    .where('workspace_id', '=', scope.workspaceId)
    .where('project_id', '=', projectId as ProductProjectId)
    .where('link_kind', '=', 'batch')
    .where('link_ref_id', '=', batchId)
    .where('status', '=', 'included')
    .executeTakeFirst()
  return Number(gone.numDeletedRows)
}

async function setUndone(trx: Trx, scope: Scope, row: StarterMarkRow, undone: boolean, now: number): Promise<void> {
  const { batchId, ...mark } = row
  await trx
    .updateTable('setting')
    .set({ value_json: JSON.stringify({ ...mark, undone }), updated_by: scope.memberId, updated_at: now })
    .where('workspace_id', '=', scope.workspaceId)
    .where('scope_kind', '=', STARTER_MARK_SCOPE)
    .where('scope_id', '=', batchId)
    .where('key', '=', STARTER_MARK_KEY)
    .execute()
}

/** 막 시작한 묶음의 표시. 시작하는 사이에 되돌렸으면 '되돌림'으로 적고 벌써 이어진 것을 뺍니다 */
export async function writeStarterMark(trx: Trx, scope: Scope, row: Omit<StarterMarkRow, 'undone'>, run: StarterRun, now: number): Promise<void> {
  const { batchId, ...mark } = row
  await trx
    .insertInto('setting')
    .values({ workspace_id: scope.workspaceId, scope_kind: STARTER_MARK_SCOPE, scope_id: batchId, key: STARTER_MARK_KEY, value_json: JSON.stringify({ ...mark, undone: run.undone }), updated_by: scope.memberId, updated_at: now })
    .execute()
  if (run.undone) await dropBatchLinks(trx, scope, row.projectId, batchId)
}

/** 그 실행이 받은 묶음의 이음을 빼고, 뒤에 들어오는 것도 이어지지 않게 합니다. 돌려주는 값은 뺀 줄 수 */
export async function undoStarterBatches(trx: Trx, scope: Scope, projectId: string, runId: string, now: number): Promise<number> {
  for (const run of liveRuns.get(runKey(scope, projectId, runId)) ?? []) run.undone = true
  let changed = 0
  for (const row of await starterMarksOf(trx, scope, projectId, runId)) {
    if (!row.undone) await setUndone(trx, scope, row, true, now)
    changed += await dropBatchLinks(trx, scope, projectId, row.batchId)
  }
  return changed
}

/** 되돌린 뒤 같은 것을 다시 보냈습니다: 그 묶음이 처음 들여온 자료를 다시 잇습니다(아직 받는 중이면 나머지는 받기가 잇습니다) */
export async function redoStarterBatch(trx: Trx, scope: Scope, row: StarterMarkRow, now: number): Promise<void> {
  await setUndone(trx, scope, row, false, now)
  const projectId = row.projectId as ProductProjectId
  await trx
    .insertInto('project_item')
    .columns(['workspace_id', 'project_id', 'item_id', 'status', 'link_kind', 'link_ref_id', 'linked_by_member_id', 'linked_at', 'excluded_rule_id', 'excluded_at'])
    .expression((eb) =>
      eb
        .selectFrom('item as i')
        .select((x) => [
          'i.workspace_id',
          x.val(projectId).as('project_id'),
          'i.id',
          x.val('included' as const).as('status'),
          x.val('batch' as const).as('link_kind'),
          x.val(row.batchId as string).as('link_ref_id'),
          x.val(scope.memberId).as('linked_by_member_id'),
          x.val(now).as('linked_at'),
          x.val(null).as('excluded_rule_id'),
          x.val(null).as('excluded_at'),
        ])
        .where('i.workspace_id', '=', scope.workspaceId)
        .where('i.first_batch_id', '=', row.batchId)
        .where('i.deleted_at', 'is', null)
        .where((x) => x.not(x.exists(x.selectFrom('project_item as p').select('p.item_id').where('p.project_id', '=', projectId).whereRef('p.item_id', '=', 'i.id')))),
    )
    .execute()
}
