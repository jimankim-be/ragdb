/**
 * 틀(시작하기 › 프로젝트 만들기)이 묶으면서 시작한 받기의 표시. setting 표의 한 줄입니다(이주 없음).
 *   scope_kind 'batch' · scope_id <묶음 번호> · key 'starter' · value_json StarterBatchMark
 * 적고 고치는 것은 apps/server 의 survey/ 이고, 여기서는 받기의 이음 단계가 '되돌림'을 봅니다.
 * scope_kind 를 'project' 로 두지 않습니다 — 그런 줄이 있으면 프로젝트를 지울 수 없습니다.
 */
import type { BatchId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import type { Db } from './ledger.ts'

export const STARTER_MARK_SCOPE = 'batch'
export const STARTER_MARK_KEY = 'starter'

export interface StarterBatchMark {
  projectId: string
  runId: string
  surveyId: string
  seq: number
  /** 되돌림: 이 묶음은 받되 projectId 에는 잇지 않습니다 */
  undone: boolean
}

export function parseStarterMark(json: string): StarterBatchMark | null {
  try {
    const value = JSON.parse(json) as Partial<StarterBatchMark> | null
    if (value === null || typeof value.projectId !== 'string' || typeof value.runId !== 'string' || typeof value.surveyId !== 'string' || typeof value.seq !== 'number') return null
    return { projectId: value.projectId, runId: value.runId, surveyId: value.surveyId, seq: value.seq, undone: value.undone === true }
  } catch {
    return null
  }
}

/** 이 묶음이 되돌려져 잇지 말아야 할 프로젝트. 없으면 null */
export async function undoneProjectOf(db: Db, scope: Scope, batchId: BatchId): Promise<string | null> {
  const row = await db.selectFrom('setting').select('value_json').where('workspace_id', '=', scope.workspaceId).where('scope_kind', '=', STARTER_MARK_SCOPE).where('scope_id', '=', batchId).where('key', '=', STARTER_MARK_KEY).executeTakeFirst()
  const mark = row === undefined ? null : parseStarterMark(row.value_json)
  return mark !== null && mark.undone ? mark.projectId : null
}
