import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_EXCLUSION_RULES, unwrap } from '@ragdb/core'
import { createLocalAuth } from './local-auth.ts'
import { MIGRATIONS } from './migrate.ts'
import { loadExclusionRules } from './rules.ts'
import { initStore, openStore } from './store.ts'
import { createTempHome, type TempHome } from './testing.ts'

let temp: TempHome

beforeEach(async () => {
  temp = await createTempHome('ragdb-firstrun-')
})

afterEach(async () => {
  await temp.cleanup()
})

async function counts(store: Awaited<ReturnType<typeof openStore>>): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const table of ['workspace', 'member', 'membership', 'project', 'rule'] as const) {
    const row = await store.db.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
    out[table] = row.n
  }
  return out
}

describe('첫 실행 씨앗', () => {
  it('두 번 돌려도 작업 공간 1 · 소유자 1 · 기본 프로젝트 1 · 기본 제외 규칙 한 벌만 있습니다', async () => {
    const first = await initStore(temp.home)
    expect(first.firstRun.created).toBe(true)
    expect(first.firstRun.rulesAdded).toBe(DEFAULT_EXCLUSION_RULES.length)
    expect(first.migration.applied).toEqual(MIGRATIONS.map((migration) => migration.name))
    await first.store.close()

    const second = await initStore(temp.home)
    expect(second.firstRun.created).toBe(false)
    expect(second.firstRun.rulesAdded).toBe(0)
    expect(second.migration.applied).toEqual([])
    expect(second.firstRun.workspaceId).toBe(first.firstRun.workspaceId)
    expect(second.firstRun.ownerId).toBe(first.firstRun.ownerId)
    expect(second.firstRun.projectId).toBe(first.firstRun.projectId)
    expect(await counts(second.store)).toEqual({ workspace: 1, member: 1, membership: 1, project: 1, rule: DEFAULT_EXCLUSION_RULES.length })

    const defaults = await second.store.db.selectFrom('project').select(['is_default', 'workspace_id']).execute()
    expect(defaults).toEqual([{ is_default: 1, workspace_id: first.firstRun.workspaceId }])
    const owner = await second.store.db.selectFrom('membership').select(['role', 'member_id']).executeTakeFirstOrThrow()
    expect(owner).toEqual({ role: 'owner', member_id: first.firstRun.ownerId })
    await second.store.close()
  })

  it('사용자가 끈 기본 규칙을 다시 켜지 않습니다', async () => {
    const first = await initStore(temp.home)
    await first.store.write((trx) => trx.updateTable('rule').set({ enabled: 0 }).where('key', '=', 'default:lock-file').execute())
    await first.store.close()
    const second = await initStore(temp.home)
    const rule = await second.store.db.selectFrom('rule').select('enabled').where('key', '=', 'default:lock-file').executeTakeFirstOrThrow()
    expect(rule.enabled).toBe(0)
    const loaded = await loadExclusionRules(second.store.db, { workspaceId: second.firstRun.workspaceId })
    expect(loaded.map((one) => one.spec.key)).toEqual(DEFAULT_EXCLUSION_RULES.map((spec) => spec.key).filter((key) => key !== 'default:lock-file'))
    await second.store.close()
  })

  it('장부가 없으면 openStore 는 not_found 오류를 냅니다(폴더를 만들지 않습니다)', async () => {
    await expect(openStore(temp.home)).rejects.toMatchObject({ kind: 'not_found' })
  })

  it('로컬 인증은 장부의 소유자와 기본 프로젝트로 Scope 를 만듭니다', async () => {
    const { store, firstRun } = await initStore(temp.home)
    const auth = createLocalAuth(store)
    expect(unwrap(await auth.resolve())).toEqual({ workspaceId: firstRun.workspaceId, projectId: firstRun.projectId, memberId: firstRun.ownerId, role: 'owner' })
    expect(unwrap(await auth.resolve({ allProjects: true })).projectId).toBeNull()
    expect((await auth.resolve({ projectId: 'prj_none' })).status).toBe('failed')
    expect((await auth.resolve({ workspaceId: 'ws_none' })).status).toBe('failed')
    await store.close()
  })
})
