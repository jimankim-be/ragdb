import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { openTestStore, type TestStore } from './testing.ts'
import { bodyVisibleItems, filterBodyVisibleItemIds, isItemVisible, visibleItems } from './visible-items.ts'

let t: TestStore

beforeEach(async () => {
  t = await openTestStore()
})

afterEach(async () => {
  await t.cleanup()
})

async function pathsOf(scope: Scope, body = false): Promise<string[]> {
  const query = body ? bodyVisibleItems(t.store.db, scope) : visibleItems(t.store.db, scope)
  return (await query.select('i.display_path').orderBy('i.display_path').execute()).map((row) => row.display_path)
}

describe('이 Scope 가 볼 수 있는 자료', () => {
  it('프로젝트에 포함으로 연결된 자료만 나옵니다', async () => {
    const other = await t.seed.project()
    await t.seed.item({ path: '가.md' })
    await t.seed.item({ path: '나.md', projectId: other.id })
    await t.seed.item({ path: '다.md', projectId: null })
    await t.seed.item({ path: '라.md', projectStatus: 'excluded' })
    expect(await pathsOf(t.scope)).toEqual(['가.md'])
    expect(await pathsOf(withProject(t.scope, other.id))).toEqual(['나.md'])
  })

  it('projectId 가 null 이면 작업 공간 보관소 전체가 나옵니다', async () => {
    const other = await t.seed.project()
    await t.seed.item({ path: '가.md' })
    await t.seed.item({ path: '나.md', projectId: other.id })
    await t.seed.item({ path: '다.md', projectId: null })
    expect(await pathsOf(withProject(t.scope, null))).toEqual(['가.md', '나.md', '다.md'])
  })

  it('다른 사람의 private 자료는 나오지 않고 shared 자료는 나옵니다', async () => {
    const someone = await t.seed.member()
    await t.seed.item({ path: '내것.md' })
    await t.seed.item({ path: '남의것-비공개.md', ownerMemberId: someone.id, visibility: 'private' })
    await t.seed.item({ path: '남의것-공유.md', ownerMemberId: someone.id, visibility: 'shared' })
    expect(await pathsOf(t.scope)).toEqual(['남의것-공유.md', '내것.md'])
    const asSomeone: Scope = { ...t.scope, memberId: someone.id, role: 'uploader' }
    expect(await pathsOf(asSomeone)).toEqual(['남의것-공유.md', '남의것-비공개.md'])
  })

  it('다른 작업 공간의 Scope 로는 아무것도 나오지 않습니다', async () => {
    await t.seed.item({ path: '가.md' })
    expect(await pathsOf({ ...t.scope, workspaceId: 'ws_other', projectId: null })).toEqual([])
  })

  it("'비밀 의심'·격리·뺌 자료는 목록에는 나오고 본문 조회에는 나오지 않습니다", async () => {
    const plain = await t.seed.item({ path: '보통.md' })
    const secret = await t.seed.item({ path: '비밀.conf', secretSuspect: true })
    const quarantined = await t.seed.item({ path: '격리.pdf', quarantineReason: 'read-failed' })
    const excluded = await t.seed.item({ path: '뺌.md', sensitivityDecision: 'exclude' })
    const masked = await t.seed.item({ path: '가림.md', sensitivityDecision: 'mask' })
    expect(await pathsOf(t.scope)).toEqual(['가림.md', '격리.pdf', '보통.md', '비밀.conf', '뺌.md'])
    expect(await pathsOf(t.scope, true)).toEqual(['가림.md', '보통.md'])

    const allowed = await filterBodyVisibleItemIds(t.store.db, t.scope, [plain.item.id, secret.item.id, quarantined.item.id, excluded.item.id, masked.item.id])
    expect([...allowed].sort()).toEqual([plain.item.id, masked.item.id].sort())
  })

  it('색인을 만든 뒤에 표시가 바뀌어도 조회 시점에 걸러집니다', async () => {
    const seeded = await t.seed.item({ path: '설정.conf' })
    expect((await filterBodyVisibleItemIds(t.store.db, t.scope, [seeded.item.id])).has(seeded.item.id)).toBe(true)
    await t.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', seeded.item.id).execute())
    expect((await filterBodyVisibleItemIds(t.store.db, t.scope, [seeded.item.id])).has(seeded.item.id)).toBe(false)
    expect(await isItemVisible(t.store.db, t.scope, seeded.item.id)).toBe(true)
  })

  it('지운 자료는 나오지 않습니다', async () => {
    const seeded = await t.seed.item({ path: '지움.md' })
    await t.store.write((trx) => trx.updateTable('item').set({ deleted_at: t.clock.now() }).where('id', '=', seeded.item.id).execute())
    expect(await pathsOf(t.scope)).toEqual([])
  })

  it('많은 ID 도 나눠서 거릅니다', async () => {
    const ids: ItemId[] = []
    for (let n = 0; n < 12; n += 1) ids.push((await t.seed.item({ path: `묶음/${n}.md` })).item.id)
    const padded: ItemId[] = [...ids, ...Array.from({ length: 1200 }, (_, n): ItemId => `itm_missing${n}`)]
    expect((await filterBodyVisibleItemIds(t.store.db, t.scope, padded)).size).toBe(12)
  })
})
