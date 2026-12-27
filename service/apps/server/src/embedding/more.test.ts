/**
 * 가까운 글로 하는 짐작과 준비 n/m — 진짜 장부와 vectors.db 를 진짜 찾기 일꾼으로 봅니다. 벡터는 지어낸 것입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { openDatabase, type SqliteHandle } from '@ragdb/store'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { sql } from 'kysely'
import { signatureOf } from '../classify/signals.ts'
import { DOC_LOOK_VERSION } from '../projects/docs/clues.ts'
import { createProjectDocs } from '../projects/docs/service.ts'
import { nearestRows, type DocMeans } from './finder-core.ts'
import { createEmbeddingMore, type EmbeddingMore } from './more.ts'
import { createSeek, type Seek } from './seek.ts'
import { voteOf } from './suggest.ts'
import { seedVectorSet, type FixtureDoc } from './vector-schema.fixture.ts'
import { ensureVectorSchema, readSets, type VectorDatabase } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

let t: TestStore
let vectors: SqliteHandle<VectorDatabase>
let seek: Seek
let more: EmbeddingMore
let scope: Scope
let docs: FixtureDoc[]
let on: boolean

beforeEach(async () => {
  t = await openTestStore()
  vectors = openDatabase<VectorDatabase>(vectorDbPath(t.home))
  await ensureVectorSchema(vectors)
  seek = createSeek({ home: t.home, store: t.store, clock: t.clock, sets: () => readSets(vectors.db, t.scope.workspaceId) })
  on = true
  more = createEmbeddingMore({ store: t.store, clock: t.clock, embedding: { isOn: async () => on, seek } })
  scope = withProject(t.scope, (await t.seed.project()).id as ProductProjectId)
  docs = []
})
afterEach(async () => {
  await seek.close()
  await vectors.close()
  await t.cleanup()
})

/** 묶음마다 다른 축에 모인 6차원 벡터. 같은 묶음끼리는 가깝고 다른 묶음끼리는 멉니다 */
const near = (group: number, i: number): Float32Array => {
  const v = Float32Array.from({ length: 6 }, (_, axis) => (axis === group ? 1 : 0.02 * ((i * 7 + axis * 3) % 5)))
  const size = Math.hypot(...v)
  return v.map((x) => x / size)
}

async function add(path: string, group: number, over: Record<string, unknown> = {}): Promise<{ id: string; sha: string }> {
  const { item, revision } = await t.seed.item({ path, content: path, projectId: scope.projectId, ...over } as never)
  if (!docs.some((doc) => doc.sha256 === revision.sha256)) {
    await t.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'done', method: 'text', quality: 'good', chars: 1_000, output_path: 'x' })
    docs.push({ sha256: revision.sha256, vectors: [near(group, docs.length)] })
  }
  await t.seed.docLook({ item_id: item.id, revision_id: revision.id, version: DOC_LOOK_VERSION, has_text: 1 })
  return { id: item.id, sha: revision.sha256 }
}
const many = async (name: string, group: number, count: number): Promise<Array<{ id: string; sha: string }>> => {
  const out = []
  for (let i = 0; i < count; i += 1) out.push(await add(`${name} ${i}.md`, group))
  return out
}
const seedSet = () => seedVectorSet(vectors, { workspaceId: t.scope.workspaceId, docs })

async function category(id: string, name: string, kind = 'topic', deletedAt: number | null = null): Promise<void> {
  await t.store.write(async (trx) =>
    trx.insertInto('category').values({ id, workspace_id: t.scope.workspaceId, kind, stage: 'confirmed', name, name_key: name, keywords_json: '[]', repo_id: null, origin: 'user', basis_json: null, merged_into_id: null, created_by: null, created_at: 1, updated_at: 1, deleted_at: deletedAt } as never).execute(),
  )
}
const place = async (itemId: string, categoryId: string, status = 'active', over: Record<string, unknown> = {}): Promise<unknown> =>
  t.store.write(async (trx) =>
    trx.insertInto('item_category').values({ workspace_id: t.scope.workspaceId, item_id: itemId, category_id: categoryId, status, origin: 'manual', confidence: 'confirmed', evidence_json: '[]', ref_id: null, decided_by_member_id: null, created_at: 1, updated_at: 1, ...over } as never).execute(),
  )
const unplaced = async (item: { id: string }, signature: string | null = null): Promise<unknown> =>
  t.store.write(async (trx) => {
    const { current_revision_id: revision } = await trx.selectFrom('item').select('current_revision_id').where('id', '=', item.id as never).executeTakeFirstOrThrow()
    await trx.insertInto('classify_state').values({ workspace_id: t.scope.workspaceId, item_id: item.id, revision_id: revision, engine_version: '1', status: 'unplaced', aside_kind: null, aside_decision: null, signature, candidates_json: '[]', features_json: null, classified_at: 1 } as never).execute()
  })
const kindOf = async (itemId: string, kind: string, state = 'yes'): Promise<unknown> =>
  t.store.write(async (trx) =>
    trx.insertInto('project_doc_kind').values({ workspace_id: t.scope.workspaceId, project_id: scope.projectId, item_id: itemId, kind, state, decided_by: 'member', clue: 'pick', auto_at: null, change_id: null, decided_at: 1, member_id: t.scope.memberId, prev_state: null, prev_by: null, prev_clue: null } as never).execute(),
  )

describe('표', () => {
  const nearOf = (count: number) => Array.from({ length: count }, (_, i) => ({ sha256: `s${i}`, similarity: 1 - i / 100 }))
  const placesOf = (letters: string) => new Map([...letters].map((letter, i) => [`s${i}`, new Map([[letter, `itm_${i}`]])]))
  it.each([
    ['aaaaabbb', 'a', 5],
    ['aaaabbbb', null, 0],
    ['aa', null, 0],
    ['aaabb', 'a', 3],
    ['aaabbb', null, 0],
  ])('%s', (letters, winner, votes) => {
    const vote = voteOf(nearOf(letters.length), placesOf(letters), () => true)
    expect([vote?.place ?? null, vote?.votes ?? 0]).toEqual([winner, votes])
  })
  it('권하지 않는 자리가 이기면 다음 자리를 대신 내지 않습니다', () => {
    expect(voteOf(nearOf(8), placesOf('aaaaabbb'), (one) => one !== 'a')).toBeNull()
  })
})

describe('카테고리', () => {
  it('가까운 자료가 모인 주제를 내고 장부를 바꾸지 않습니다. 모인 것이 모자라거나 가까운 것이 없으면 내지 않습니다', async () => {
    await category('cat_loan', '대출')
    await category('cat_event', '행사')
    await category('cat_gone', '지운 주제', 'topic', 5)
    for (const one of await many('대출/규칙', 0, 5)) await place(one.id, 'cat_loan')
    for (const one of await many('행사/안내', 1, 2)) await place(one.id, 'cat_event')
    for (const one of await many('옛/글', 2, 4)) await place(one.id, 'cat_gone')
    await many('그 밖/글', 3, 6)
    const [loan, event, gone, far] = [await add('새 대출.md', 0), await add('새 행사.md', 1), await add('새 옛글.md', 2), await add('동떨어진 글.md', 3)]
    for (const one of [loan, event, gone, far]) await unplaced(one)
    await seedSet()
    const before = await sql<{ n: number }>`select total_changes() as n`.execute(t.store.db)
    const found = await more.nearCategories(scope, 500)
    expect(found).toMatchObject({ state: 'ready', items: [{ itemId: loan.id, categoryId: 'cat_loan', name: '대출', votes: 5, of: 5 }] })
    expect(found.items[0]?.nearest).toHaveLength(3)
    expect((await sql<{ n: number }>`select total_changes() as n`.execute(t.store.db)).rows).toEqual(before.rows)
  })

  it('사람이 뗀 주제와 저장소 카테고리는 권하지 않고, 같은 내용의 사본은 한 표입니다', async () => {
    await category('cat_loan', '대출')
    await category('cat_repo', 'loan-api', 'repo')
    await category('cat_copy', '사본')
    for (const one of await many('대출/규칙', 0, 5)) await place(one.id, 'cat_loan')
    for (const one of await many('코드/글', 1, 5)) await place(one.id, 'cat_repo')
    for (let i = 0; i < 5; i += 1) await place((await add(`사본/글 ${i}.md`, 2, { content: '같은 글' })).id, 'cat_copy')
    await many('그 밖/글', 3, 6)
    const [removed, repo, copy, fine] = [await add('뗀 글.md', 0), await add('코드 설명.md', 1), await add('사본 닮은 글.md', 2), await add('새 대출.md', 0)]
    for (const one of [removed, repo, copy, fine]) await unplaced(one)
    await place(removed.id, 'cat_loan', 'removed')
    await seedSet()
    expect((await more.nearCategories(scope, 500)).items.map((one) => one.itemId)).toEqual([fine.id])
    expect((await more.nearCategories(scope, 1)).items.length).toBeLessThanOrEqual(1)
  })

  it("'늘 자리 없이 둔다'고 답한 꼴의 자료에는 권하지 않습니다. 그 규칙을 끄면 다시 권합니다", async () => {
    await category('cat_loan', '대출')
    for (const one of await many('대출/규칙', 0, 5)) await place(one.id, 'cat_loan')
    await many('그 밖/글', 3, 6)
    const [byName, byWord, fine] = [await add('안내문_1.md', 0), await add('전시 이야기.md', 0), await add('새 대출.md', 0)]
    const name = signatureOf('안내문_1.md')?.signature as string
    await unplaced(byName, name)
    await unplaced(byWord, 'word:전시')
    await unplaced(fine)
    for (const value of [name, 'word:전시']) {
      const spec = { v: 1, match: { type: 'signature', value }, action: { type: 'unplaced' } }
      await t.store.write(async (trx) =>
        trx.insertInto('rule').values({ id: `rul_${value}`, workspace_id: t.scope.workspaceId, scope_kind: 'workspace', scope_id: null, key: `classify:sig:${value}`, name: '묻지 않고 그대로 둠', kind: 'classify', spec_json: JSON.stringify(spec), origin: 'answer', enabled: 1, default_exclusion: 0, created_by: null, created_at: 1, updated_at: 1 } as never).execute(),
      )
    }
    await seedSet()
    expect((await more.nearCategories(scope, 500)).items.map((one) => one.itemId)).toEqual([fine.id])
    await t.store.write(async (trx) => trx.updateTable('rule').set({ enabled: 0 } as never).execute())
    expect((await more.nearCategories(scope, 500)).items).toHaveLength(3)
  })

  it('확인하지 않은 가정 분류는 근거가 아니고, 떼어 낸 자료와 내용이 같은 사본에도 그 카테고리를 권하지 않습니다', async () => {
    await category('cat_loan', '대출')
    await category('cat_event', '행사')
    for (const one of await many('대출/규칙', 0, 5)) await place(one.id, 'cat_loan')
    for (const one of await many('행사/안내', 1, 5)) await place(one.id, 'cat_event', 'active', { origin: 'auto', confidence: 'assumed' })
    await many('그 밖/글', 3, 6)
    const [removed, copy, event, fine] = [await add('뗀 글.md', 0, { content: '같은 글' }), await add('뗀 글 사본.md', 0, { content: '같은 글' }), await add('새 행사.md', 1), await add('새 대출.md', 0)]
    for (const one of [removed, copy, event, fine]) await unplaced(one)
    await place(removed.id, 'cat_loan', 'removed')
    await seedSet()
    expect((await more.nearCategories(scope, 500)).items.map((one) => one.itemId)).toEqual([fine.id])
  })

  it('만든 벡터가 없으면 빈 목록이고, 찾기 일꾼이 답하지 못하면 빈 목록으로 답하지 않습니다', async () => {
    expect(await more.nearCategories(scope, 10)).toEqual({ state: 'ready', items: [] })
    await many('대출/규칙', 0, 1)
    await seedSet()
    await seek.close()
    await expect(more.nearCategories(scope, 10)).rejects.toThrow('견주지 못했습니다')
    on = false
    expect(await more.nearCategories(scope, 10)).toEqual({ state: 'off', items: [] })
  })
})

describe('문서의 갈래', () => {
  it('가까운 문서의 갈래로 묶고, 거절한 갈래와 그 밖의 문서는 내지 않습니다. 목록은 그 묶음으로 거릅니다', async () => {
    for (const one of await many('가/글', 0, 5)) await kindOf(one.id, 'flow')
    for (const one of await many('나/글', 1, 5)) await kindOf(one.id, v1.DOC_KIND_OTHER)
    await many('다/글', 3, 6)
    const [a, no, other] = [await add('라/새 글.md', 0), await add('라/거절한 글.md', 0), await add('라/그 밖.md', 1)]
    await kindOf(no.id, 'flow', 'no')
    // 거절한 글과 내용이 같은 사본에도 다시 권하지 않습니다.
    await add('라/거절한 글 사본.md', 0, { content: '라/거절한 글.md' })
    await seedSet()
    expect(await more.nearDocs(scope)).toEqual({
      state: 'ready',
      groups: [{ key: 'near:flow', source: 'near', kind: 'flow', clue: null, confidence: 'ask', words: [], place: null, count: 1, itemIds: [a.id], samples: ['새 글.md'] }],
    })
    expect(other.id).toBeTruthy()

    const service = createProjectDocs({ store: t.store, clock: t.clock, ids: t.ids, drift: { digest: async () => ({ rows: [] }) as never }, near: more.nearKinds })
    const listed = async (group: string) => (await service.list(scope, { kind: 'all', group, limit: 100, offset: 0 } as never)).rows.map((row) => row.itemId)
    expect([await listed('near:flow'), await listed('near:terms')]).toEqual([[a.id], []])
    on = false
    expect([await more.nearDocs(scope), await listed('near:flow')]).toEqual([{ state: 'off', groups: [] }, []])
  })
})

describe('견줄 갈래가 없을 때', () => {
  it('정해 둔 갈래가 하나뿐이면 갈래를 권하지 않습니다. 다른 갈래가 생기면 권합니다', async () => {
    for (const one of await many('가/글', 0, 5)) await kindOf(one.id, 'flow')
    const others = await many('나/글', 1, 5)
    await many('다/글', 3, 6)
    await add('라/새 글.md', 0)
    await seedSet()
    expect(await more.nearDocs(scope)).toEqual({ state: 'ready', groups: [] })
    await kindOf((others[0] as { id: string }).id, 'terms')
    expect((await more.nearDocs(scope)).groups.map((group) => [group.kind, group.count])).toEqual([['flow', 1]])
  })
})

describe('글의 겹침', () => {
  it('근거에 적는 겹침은 화면의 제목과 같은 셈(반올림)입니다', async () => {
    const members = ['가.md', '나.md'].map((title) => ({ itemId: title, revisionId: title, sourceId: 's', title, path: title, kind: 'document/markdown', sha256: title.padEnd(64, '0'), chars: 900 }))
    const evidence = async (min: number, max: number): Promise<string | undefined> => {
      const fixed = { ...seek, nearText: async () => ({ ok: true as const, total: 2, ready: 2, docs: 2, capped: false, groups: [{ min, max, members }] }) }
      return (await createEmbeddingMore({ store: t.store, clock: t.clock, embedding: { isOn: async () => false, seek: fixed } }).nearText(scope)).groups[0]?.evidence
    }
    expect(await evidence(0.96875, 0.96875)).toContain('글이 97% 겹칩니다')
    expect(await evidence(0.796875, 0.828125)).toContain('글이 80%~83% 겹칩니다')
  })
})

describe('준비 n/m', () => {
  it('범위마다 세고, 데이터세트면 실릴 글로 셉니다. 만든 벡터가 없으면 0/n 입니다', async () => {
    await many('대출/규칙', 0, 3)
    expect(await more.coverage(scope)).toEqual({ state: 'ready', ready: 0, total: 3, failed: 0 })
    expect(await seek.coverage(scope)).toBeNull()
    await seedSet()
    await add('새 글.md', 0)
    await add('가린 글.md', 0, { secretSuspect: true })
    expect(await more.coverage(scope)).toEqual({ state: 'ready', ready: 3, total: 4, failed: 0 })
    expect(await more.coverage(scope, v1.DatasetRecipe.parse({}))).toEqual({ state: 'ready', ready: 3, total: 4, failed: 0 })
    await seek.close()
    await expect(more.coverage(scope)).rejects.toThrow('세지 못했습니다')
  })
})

describe('가까운 글(셈)', () => {
  const breathe = async (): Promise<void> => undefined
  it('정해진 글이 모두 먼 글이면 그 가운데 덜 먼 것을 내지 않습니다. 부호로 먼저 골라도 가까운 것을 놓치지 않습니다', async () => {
    const [n, dims] = [2_000, 512]
    let s = 7
    const rnd = (): number => (s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32 - 0.5
    const centers = Array.from({ length: 20 }, () => Array.from({ length: dims }, rnd))
    const data = new Float32Array(n * dims)
    for (let row = 0; row < n; row += 1) {
      const v = (centers[row % 20] as number[]).map((x) => x + rnd() * 0.8)
      const size = Math.hypot(...v)
      v.forEach((x, i) => (data[row * dims + i] = x / size))
    }
    const means = { dims, data, shas: [] } as unknown as DocMeans
    const all = Array.from({ length: n }, (_, row) => row)
    const among = all.filter((row) => row % 20 < 10)
    const queries = all.filter((row) => row % 20 === 3 || row % 20 === 15).slice(0, 60)
    const found = await nearestRows(means, queries, among, all, 8, breathe)
    queries.forEach((row, at) => {
      const got = (found[at] ?? []).map((one) => one.row)
      if (row % 20 === 15) expect(got.length).toBeLessThan(3)
      else expect([got.length, got.every((one) => one % 20 === 3 && one !== row)]).toEqual([8, true])
    })
    expect(await nearestRows(means, [0], [1, 2], all.slice(0, 8), 8, breathe)).toEqual([[]])
  })
})
