/**
 * 대상과 남은 글 — 자료의 모든 상태에서 써 내기(export/rows.ts)의 'text' 와 같은 글을 고르고, 가르기에 빈틈이 없습니다.
 */
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProductProjectId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { openDatabase, type DerivationTable, type SqliteHandle } from '@ragdb/store'
import { openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { loadExportRows } from '../export/rows.ts'
import { fromScopeWire, scopeKey, toScopeWire } from './finder-protocol.ts'
import { createSeek, type Seek } from './seek.ts'
import { acceptOf, countTargets, goneShas, knownShas, loadSetState, sortTargets, targetDocs, workspaceScope, type SetState } from './targets.ts'
import { seedVectorSet } from './vector-schema.fixture.ts'
import { ensureVectorSchema, readSets, writeMeta, type SetPair, type VectorDatabase } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

let t: TestStore
let vectors: SqliteHandle<VectorDatabase> | null = null

beforeEach(async () => {
  t = await openTestStore()
})
afterEach(async () => {
  await vectors?.close()
  vectors = null
  await t.cleanup()
})

/** 읽어 낸 글이 있는 자료 하나. over 가 null 이면 읽기 결과를 만들지 않습니다 */
async function item(input: SeedItemInput, over: Partial<DerivationTable> | null = {}): Promise<{ id: string; sha: string }> {
  const { item: row, revision } = await t.seed.item({ content: input.path, ...input })
  const seen = await t.store.db.selectFrom('derivation').select('id').where('input_key', '=', revision.sha256).executeTakeFirst()
  if (over !== null && seen === undefined) {
    await t.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'done', method: 'text', quality: 'good', chars: 1_000, output_path: `derived/${revision.sha256}.md`, ...over })
  }
  return { id: row.id, sha: revision.sha256 }
}

async function openVectors(): Promise<SqliteHandle<VectorDatabase>> {
  vectors = openDatabase<VectorDatabase>(vectorDbPath(t.home))
  await ensureVectorSchema(vectors)
  return vectors
}

const vec = (...values: number[]): Float32Array => Float32Array.from(values)
const all = (scope: Scope = t.scope): Scope => withProject(scope, null)

describe('대상', () => {
  it("자료의 모든 상태에서 써 내기의 'text' 와 같은 글 · 같은 차례 · 같은 자료입니다", async () => {
    await item({ path: '안내/연체 안내.md' })
    await item({ path: '안내/사본.md', content: '안내/연체 안내.md' })
    await item({ path: '회원 규칙.md', sensitivityDecision: 'mask' })
    await item({ path: '비밀.conf', secretSuspect: true })
    await item({ path: '격리.pdf', quarantineReason: 'read-failed' })
    await item({ path: '뺌.md', sensitivityDecision: 'exclude' })
    await item({ path: '읽기 실패.pdf' }, { status: 'failed', failure_reason: 'corrupt', quality: null, method: null, chars: null, output_path: null })
    await item({ path: '읽는 중.md' }, null)
    await item({ path: '표지.png' }, { method: 'metadata-only', chars: 120 })
    await item({ path: '품질 없음.md' }, { quality: null })
    await item({ path: '빈 글.md' }, { chars: 0 })
    await item({ path: '원본 없음.md' }, { status: 'unrecoverable' })
    await item({ path: '글도 없음.md' }, { status: 'unrecoverable', output_path: null })
    await item({ path: '방법 없음.md' }, { method: null })
    // 같은 글의 읽기 결과가 둘이면 done 을 봅니다.
    const twice = await item({ path: '두 번 읽음.md' }, { status: 'failed', processor_version: '0', chars: null, quality: null })
    await t.seed.derivation({ kind: 'text', input_key: twice.sha, status: 'done', processor_version: '9', method: 'text', quality: 'good', chars: 50, output_path: 'derived/x.md' })

    const expected = new Map<string, { title: string; chars: number; itemIds: string[] }>()
    for (const row of (await loadExportRows(t.store.db, all())).rows.filter((one) => one.state === 'text')) {
      const doc = expected.get(row.sha256)
      if (doc === undefined) expected.set(row.sha256, { title: row.fileName, chars: row.chars, itemIds: [row.id] })
      else doc.itemIds.push(row.id)
    }
    const docs = await targetDocs(t.store.db, all())
    expect([...docs].map(([sha, doc]) => [sha, { title: doc.title, chars: doc.chars, itemIds: doc.itemIds }])).toEqual([...expected])
    expect([...docs.values()].map((doc) => doc.title).sort()).toEqual(['두 번 읽음.md', '방법 없음.md', '사본.md', '원본 없음.md', '회원 규칙.md'])
    expect([...docs.values()].find((doc) => doc.title === '사본.md')?.itemIds).toHaveLength(2)
  })

  it('범위와 구성원을 지킵니다', async () => {
    const other = await t.seed.project()
    const someone = await t.seed.member()
    await item({ path: '대출 안내.md' })
    await item({ path: '행사 안내.md', projectId: other.id })
    await item({ path: '남의 메모.md', ownerMemberId: someone.id })
    await item({ path: '함께 보는 글.md', ownerMemberId: someone.id, visibility: 'shared' })
    const titles = async (scope: Scope): Promise<string[]> => [...(await targetDocs(t.store.db, scope)).values()].map((doc) => doc.title).sort()
    expect(await titles(t.scope)).toEqual(['대출 안내.md', '함께 보는 글.md'])
    expect(await titles(withProject(t.scope, other.id as ProductProjectId))).toEqual(['행사 안내.md'])
    expect(await titles(workspaceScope(t.scope))).toEqual(['대출 안내.md', '함께 보는 글.md', '행사 안내.md'])
    // 일꾼으로 건너갔다 와도 같습니다.
    const theirs: Scope = { ...t.scope, memberId: someone.id }
    expect(await titles(fromScopeWire(structuredClone(toScopeWire(theirs))))).toEqual(['남의 메모.md', '함께 보는 글.md'])
    expect(scopeKey(toScopeWire(theirs))).not.toBe(scopeKey(toScopeWire(t.scope)))
    expect(scopeKey(toScopeWire(t.scope), { pathHas: 'a' })).not.toBe(scopeKey(toScopeWire(t.scope)))
  })

  it('거르개는 종류 묶음 · 경로 · 자료 ID 를 모두 봅니다', async () => {
    const loan = await item({ path: 'Docs/대출 안내.md', kind: 'document/markdown' })
    await item({ path: 'src/loan.ts', kind: 'code/code' })
    const titles = async (filter: Parameters<typeof targetDocs>[2]): Promise<string[]> => [...(await targetDocs(t.store.db, t.scope, filter)).values()].map((doc) => doc.title).sort()
    expect(await titles({ kinds: ['code'] })).toEqual(['loan.ts'])
    expect(await titles({ pathHas: 'docs\\대출'.normalize('NFD') })).toEqual(['대출 안내.md'])
    expect(await titles({ itemIds: [loan.id] })).toEqual(['대출 안내.md'])
    expect(await titles({ itemIds: [loan.id], kinds: ['code'] })).toEqual([])
    expect(await titles({ itemIds: [] })).toEqual([])
    expect(acceptOf(undefined)({ itemId: 'x', kind: '', extension: '', path: '' })).toBe(true)
  })
})

describe('지울 글', () => {
  it('없어지거나 가려진 글만이고, 읽는 중 · 읽기 실패 · 다른 프로젝트의 글은 남깁니다', async () => {
    const other = await t.seed.project()
    const kept = [
      await item({ path: '대출 안내.md' }),
      await item({ path: '읽는 중.md' }, null),
      await item({ path: '읽기 실패.md' }, { status: 'failed', chars: null, quality: null }),
      await item({ path: '행사.md', projectId: other.id }),
      // 사본 하나만 격리됐으면 남깁니다.
      await item({ path: '규칙.md', content: '규칙' }),
    ]
    await item({ path: '규칙 사본.md', content: '규칙', quarantineReason: 'read-failed' })
    const gone = [await item({ path: '비밀.md', secretSuspect: true }), await item({ path: '격리.md', quarantineReason: 'read-failed' }), await item({ path: '뺌.md', sensitivityDecision: 'exclude' }), await item({ path: '지움.md' })]
    await t.store.write((trx) => trx.updateTable('item').set({ deleted_at: 1 }).where('id', '=', (gone[3] as { id: string }).id as never).execute())
    const known = [...kept, ...gone].map((one) => one.sha)
    expect(await goneShas(t.store.db, t.scope, [...known, 'unknown'])).toEqual([...gone.map((one) => one.sha), 'unknown'])
  })

  it('vectors.db 가 아는 글은 모든 세트의 벡터 · 만들다 만 조각 · 못 만든 글 · 서명입니다', async () => {
    const handle = await openVectors()
    const ws = t.scope.workspaceId
    const set = await seedVectorSet(handle, { workspaceId: ws, docs: [{ sha256: 'doc', vectors: [vec(1, 0)] }], fails: [{ sha256: 'fail', reason: 'empty' }] })
    await seedVectorSet(handle, { workspaceId: ws, modelKey: 'ollama:bge-m3:c800-80', docs: [{ sha256: 'old', vectors: [vec(1, 0)] }], as: [] })
    await seedVectorSet(handle, { workspaceId: 'ws_other', docs: [{ sha256: 'theirs', vectors: [vec(1, 0)] }] })
    await handle.db.insertInto('vec_part').values({ set_id: set.id, sha256: 'part', seq: 0, text_hash: 'h', vector: null }).execute()
    await handle.db.insertInto('text_sig').values({ workspace_id: ws, sha256: 'sig', version: 1, chars: 1, sig: null, at: 1 }).execute()
    expect([...(await knownShas(handle.db, ws))].sort()).toEqual(['doc', 'fail', 'old', 'part', 'sig'])
  })
})

describe('가르기와 셈', () => {
  const doc = (over: Partial<{ chunks: number; chars: number; truncated: boolean; skipped: number; rule: number }> = {}) => ({ chunks: 1, chars: 100, truncated: false, skipped: 0, rule: 2, ...over })
  const fail = (retryAt: number | null) => ({ reason: 'rejected' as const, code: null, times: 1, at: 0, retryAt })
  const NOW = 1_000

  it('대상은 만든 글 · 남은 글 · 못 만든 글로 빠짐없이 갈립니다', () => {
    const state: SetState = {
      docs: new Map([
        ['done', doc()],
        ['kept', doc({ rule: 0 })],
        ['redo', doc({ rule: 0, skipped: 2 })],
        ['cut', doc({ rule: 1, chars: 2_000 })],
        ['cut-failed', doc({ rule: 1, chars: 2_000 })],
        ['long', doc({ rule: 1, chars: 900_000, chunks: 300, truncated: true })],
        ['old', doc({ rule: 1, chars: 800 })],
        ['stray', doc()],
      ]),
      fails: new Map([
        ['never', fail(null)],
        ['later', fail(NOW + 1)],
        ['due', fail(NOW)],
        ['kept', fail(null)],
        ['cut-failed', fail(NOW)],
      ]),
    }
    const shas = ['new', 'done', 'kept', 'redo', 'cut', 'cut-failed', 'long', 'old', 'never', 'later', 'due']
    const sorted = sortTargets(shas, state, NOW)
    expect(sorted).toEqual({
      embedded: ['done', 'kept', 'redo', 'cut', 'cut-failed', 'long', 'old'],
      pending: ['new', 'due'],
      failed: ['never', 'later'],
      // 다시 만들다 실패한 글(kept, cut-failed)은 되풀이하지 않습니다.
      redo: ['redo'],
      improvable: ['cut'],
    })
    const targets = new Map(shas.map((sha) => [sha, { sha256: sha, title: `${sha}.md`, chars: 1_000, itemIds: [sha] }]))
    const counts = countTargets(targets, state, NOW)
    expect(counts).toMatchObject({ target: 11, embedded: 7, pending: 2, failed: 2, redo: 1, improvable: 1, truncated: 1, skipped: 1, chunks: 306, chars: 11_000 })
    expect(counts.embedded + counts.pending + counts.failed).toBe(counts.target)
    expect(countTargets(targets, null, NOW)).toMatchObject({ target: 11, embedded: 0, pending: 11, failed: 0, chunks: 0 })
    // 글이 아주 길어도 한 글의 어림은 한도까지입니다.
    expect(countTargets(new Map([['a', { sha256: 'a', title: 'a', chars: 9_000_000, itemIds: ['a'] }]]), null, NOW).chunksEstimate).toBe(300)
  })
})

describe('Seek 의 셈', () => {
  const opened: Seek[] = []
  const seekOf = (sets: () => Promise<SetPair>): Seek => {
    const seek = createSeek({ home: t.home, store: t.store, clock: t.clock, sets })
    opened.push(seek)
    return seek
  }
  // 바깥의 정리(장부를 닫고 폴더를 지움)보다 먼저 돕니다.
  afterEach(async () => {
    for (const seek of opened.splice(0)) await seek.close()
  })

  it('셈은 작업 공간 전체, 준비는 부른 범위입니다', async () => {
    const other = await t.seed.project()
    const mine = await item({ path: '대출 안내.md' })
    const theirs = await item({ path: '행사.md', projectId: other.id })
    const broken = await item({ path: '깨진 글.md' })
    const handle = await openVectors()
    await seedVectorSet(handle, { workspaceId: t.scope.workspaceId, docs: [{ sha256: mine.sha, vectors: [vec(1, 0)] }, { sha256: 'left', vectors: [vec(1, 0)] }], fails: [{ sha256: broken.sha, reason: 'rejected' }] })
    const seek = seekOf(() => readSets(handle.db, t.scope.workspaceId))
    expect(await seek.counts(t.scope)).toMatchObject({ target: 3, embedded: 1, pending: 1, failed: 1, chunks: 1 })
    expect(await seek.coverage(t.scope)).toEqual({ ready: 1, total: 2, failed: 1 })
    expect(await seek.coverage(withProject(t.scope, other.id as ProductProjectId))).toEqual({ ready: 0, total: 1, failed: 0 })
    // 범위 밖의 글을 달라고 해도 세지 않습니다.
    expect(await seek.coverage(t.scope, { sha256s: [mine.sha, theirs.sha] })).toEqual({ ready: 1, total: 1, failed: 0 })
    expect(await seek.gone(t.scope)).toEqual(['left'])
    expect(await loadSetState(handle.db, { workspaceId: 'ws_other', modelKey: 'x' })).toEqual({ docs: new Map(), fails: new Map() })

    // 모르는 판이면 0 이 아니라 '세지 못함'입니다.
    const known = await readSets(handle.db, t.scope.workspaceId)
    await writeMeta(handle.db, 'schema', '99')
    const blind = seekOf(async () => known)
    expect([await blind.counts(t.scope), await blind.coverage(t.scope), await blind.gone(t.scope)]).toEqual([null, null, null])
    expect(await seekOf(() => Promise.reject(new Error('열지 못함'))).counts(t.scope)).toBeNull()
  })

  it('벡터 파일이 없으면 만들지 않고, 대상은 셉니다', async () => {
    await item({ path: '대출 안내.md' })
    const seek = seekOf(async () => ({ search: null, build: null }))
    expect(await seek.counts(t.scope)).toMatchObject({ target: 1, embedded: 0, pending: 1 })
    expect([await seek.coverage(t.scope), await seek.gone(t.scope)]).toEqual([null, []])
    expect(existsSync(vectorDbPath(t.home))).toBe(false)
  })
})
