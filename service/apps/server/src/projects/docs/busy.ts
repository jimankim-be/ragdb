/**
 * 문서를 읽고 나누는 일이 돌고 있거나 곧 돌 것인가 — 멈춤 표시, 고친 날을 받는 중, 나누기 미루기가 함께 봅니다. 장부를 읽기만 합니다.
 */
import type { Scope } from '@ragdb/core'
import type { Database, Store } from '@ragdb/store'
import type { Transaction } from 'kysely'

type Db = Store['db'] | Transaction<Database>

/** 문서를 읽고 나누는 일(step.ts)의 작업 이름 */
export const DOC_KIND_SYNC_KIND = 'doc_kind_sync'

const ACTIVE = ['queued', 'leased'] as const

/**
 * 자료가 더 들어오는 중인가: 열려 있고 세워 두지 않은 묶음 가운데 맡은 작업이 있는 것(막 만들어 작업을 아직 넣지 않은 것도).
 * 작업이 모두 실패해 닫히지 못한 묶음은 치지 않습니다. 치면 기다리는 쪽이 끝나지 않습니다.
 */
export async function isReceiving(db: Db, scope: Scope): Promise<boolean> {
  const ws = scope.workspaceId
  const batch = await db
    .selectFrom('batch as b')
    .select('b.id')
    .where('b.workspace_id', '=', ws)
    .where('b.finished_at', 'is', null)
    .where('b.paused_at', 'is', null)
    .where((eb) => {
      const jobs = eb.selectFrom('job as j').select('j.id').where('j.workspace_id', '=', ws).whereRef('j.batch_id', '=', 'b.id')
      return eb.or([eb.exists(jobs.where('j.status', 'in', ACTIVE)), eb.not(eb.exists(jobs))])
    })
    .limit(1)
    .executeTakeFirst()
  return batch !== undefined
}

/** 맡은 작업이 있거나, 받는 중인 묶음이 닫히면서 작업이 이어질 것인가 */
export async function areDocsBusy(db: Db, scope: Scope): Promise<boolean> {
  const job = await db.selectFrom('job').select('id').where('workspace_id', '=', scope.workspaceId).where('kind', 'in', [DOC_KIND_SYNC_KIND, 'finish_batch']).where('status', 'in', ACTIVE).limit(1).executeTakeFirst()
  return job !== undefined || (await isReceiving(db, scope))
}
