/**
 * 규칙 표에서 제외 규칙을 읽습니다. 수집(ingest)은 core 의 상수가 아니라 이 함수로 장부의 규칙을 읽어 판정합니다
 * (사용자가 끈 규칙은 빠집니다).
 */
import type { RuleId } from '@ragdb/contract'
import { compileExclusionRules, type CompiledExclusionRule, type ExclusionRuleSpec, type Scope } from '@ragdb/core'
import type { Kysely, Transaction } from 'kysely'
import type { Database } from './schema.ts'

export interface LoadedExclusionRule extends CompiledExclusionRule {
  ruleId: RuleId
}

/** 켜져 있는 제외 규칙(작업 공간 범위). 순서는 넣은 순서(기본 규칙의 판정 순서)입니다 */
export async function loadExclusionRules(db: Kysely<Database> | Transaction<Database>, scope: Pick<Scope, 'workspaceId'>): Promise<LoadedExclusionRule[]> {
  const rows = await db
    .selectFrom('rule')
    .select(['id', 'spec_json'])
    .where('workspace_id', '=', scope.workspaceId)
    .where('kind', '=', 'exclusion')
    .where('enabled', '=', 1)
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  const specs = rows.map((row) => JSON.parse(row.spec_json) as ExclusionRuleSpec)
  return compileExclusionRules(specs).map((compiled, at) => ({ ...compiled, ruleId: (rows[at] as (typeof rows)[number]).id }))
}
