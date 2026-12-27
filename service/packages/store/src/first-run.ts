/**
 * 첫 실행 씨앗 — 작업 공간 1 · 소유자 1 · 기본 프로젝트 1 · 기본 제외 규칙.
 * 몇 번을 돌려도 한 벌만 남습니다(`ragdb init` 을 두 번 돌려도 같습니다).
 *
 * 기본 제외 규칙은 열쇠(rule.key)로 찾아 없는 것만 넣습니다. 이미 있는 줄은 건드리지 않습니다
 * (사용자가 끈 규칙을 다시 켜지 않기 위해서입니다).
 */
import { createIdFactory, type IdFactory, type MemberId, type ProductProjectId, type WorkspaceId } from '@ragdb/contract'
import { DEFAULT_EXCLUSION_RULES, systemClock, type Clock, type Scope } from '@ragdb/core'
import type { Database } from './schema.ts'
import type { SqliteHandle } from './sqlite.ts'

export const DEFAULT_WORKSPACE_NAME = '내 작업 공간'
export const DEFAULT_OWNER_NAME = '소유자'
export const DEFAULT_PROJECT_NAME = '기본 프로젝트'

export interface FirstRunOptions {
  clock?: Clock
  ids?: IdFactory
}

export interface FirstRunResult {
  workspaceId: WorkspaceId
  ownerId: MemberId
  projectId: ProductProjectId
  /** true 면 이번에 작업 공간을 새로 만들었습니다 */
  created: boolean
  /** 이번에 넣은 기본 제외 규칙 수 */
  rulesAdded: number
}

export async function ensureFirstRun(handle: SqliteHandle<Database>, options: FirstRunOptions = {}): Promise<FirstRunResult> {
  const clock = options.clock ?? systemClock
  const ids = options.ids ?? createIdFactory({ now: () => clock.now() })
  return handle.write(async (trx) => {
    const now = clock.now()
    let created = false

    let workspace = await trx.selectFrom('workspace').select('id').orderBy('created_at').orderBy('id').executeTakeFirst()
    if (workspace === undefined) {
      workspace = { id: ids.newId('workspace') }
      await trx.insertInto('workspace').values({ id: workspace.id, name: DEFAULT_WORKSPACE_NAME, created_at: now }).execute()
      created = true
    }
    const workspaceId = workspace.id

    let owner = await trx
      .selectFrom('membership')
      .select('member_id')
      .where('workspace_id', '=', workspaceId)
      .where('role', '=', 'owner')
      .orderBy('joined_at')
      .orderBy('member_id')
      .executeTakeFirst()
    if (owner === undefined) {
      owner = { member_id: ids.newId('member') }
      await trx.insertInto('member').values({ id: owner.member_id, workspace_id: workspaceId, name: DEFAULT_OWNER_NAME, email: '', created_at: now }).execute()
      await trx.insertInto('membership').values({ workspace_id: workspaceId, member_id: owner.member_id, role: 'owner', joined_at: now }).execute()
    }
    const ownerId = owner.member_id

    let project = await trx.selectFrom('project').select('id').where('workspace_id', '=', workspaceId).where('is_default', '=', 1).executeTakeFirst()
    if (project === undefined) {
      project = { id: ids.newId('project') }
      await trx
        .insertInto('project')
        .values({ id: project.id, workspace_id: workspaceId, name: DEFAULT_PROJECT_NAME, is_default: 1, created_by: ownerId, created_at: now })
        .execute()
    }

    const haveKeys = new Set(
      (await trx.selectFrom('rule').select('key').where('workspace_id', '=', workspaceId).where('key', 'is not', null).execute()).map((row) => row.key),
    )
    let rulesAdded = 0
    for (const spec of DEFAULT_EXCLUSION_RULES) {
      if (haveKeys.has(spec.key)) continue
      await trx
        .insertInto('rule')
        .values({
          id: ids.newId('rule'),
          workspace_id: workspaceId,
          scope_kind: 'workspace',
          scope_id: workspaceId,
          key: spec.key,
          name: spec.name,
          kind: 'exclusion',
          spec_json: JSON.stringify(spec),
          origin: 'default',
          enabled: 1,
          default_exclusion: 1,
          created_by: null,
          created_at: now,
          updated_at: now,
        })
        .execute()
      rulesAdded += 1
    }

    return { workspaceId, ownerId, projectId: project.id, created, rulesAdded }
  })
}

/** 첫 실행 결과에서 소유자의 Scope(기본 프로젝트)를 만듭니다 */
export function ownerScopeOf(result: Pick<FirstRunResult, 'workspaceId' | 'ownerId' | 'projectId'>): Scope {
  return { workspaceId: result.workspaceId, projectId: result.projectId, memberId: result.ownerId, role: 'owner' }
}
