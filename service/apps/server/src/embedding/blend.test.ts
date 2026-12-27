/**
 * 섞어 찾기 — 진짜 장부 · 낱말 색인 · finder. 찾는 말의 벡터만 지어냅니다(모델도 네트워크도 없습니다).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { failed, withProject, type Closeable, type SearchIndex } from '@ragdb/core'
import { createSearchIndex } from '@ragdb/search'
import { openDatabase, type SqliteHandle } from '@ragdb/store'
import { openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { createFakeExtractor, type FakeExtractor } from '../../../../packages/search/src/testing.ts'
import { findBlended, type BlendDeps, type BlendRequest, type BlendResult } from './blend.ts'
import { createSeek, type QueryVectorResult, type Seek } from './seek.ts'
import { seedVectorSet, type FixtureDoc } from './vector-schema.fixture.ts'
import { ensureVectorSchema, readSets, type SetInfo, type VectorDatabase } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

let t: TestStore
let index: SearchIndex & Closeable
let extractor: FakeExtractor
let vectors: SqliteHandle<VectorDatabase>
let seek: Seek

beforeEach(async () => {
  t = await openTestStore()
  extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  vectors = openDatabase<VectorDatabase>(vectorDbPath(t.home))
  await ensureVectorSchema(vectors)
  seek = createSeek({ home: t.home, store: t.store, clock: t.clock, sets: () => readSets(vectors.db, t.scope.workspaceId) })
})
afterEach(async () => {
  await seek.close()
  await vectors.close()
  await index.close()
  await t.cleanup()
})

async function add(path: string, text: string, input: Partial<SeedItemInput> = {}): Promise<{ id: string; sha: string }> {
  const { item, revision } = await t.seed.item({ path, content: text, ...input })
  await extractor.put(t.scope, revision.sha256, text)
  expect(await index.indexRevision(t.scope, revision.id)).toMatchObject({ status: 'ok' })
  return { id: item.id, sha: revision.sha256 }
}

const at = (cos: number): Float32Array => Float32Array.from([cos, Math.sqrt(1 - cos * cos)])
const seedSet = (docs: FixtureDoc[], modelKey?: string): Promise<SetInfo> => seedVectorSet(vectors, { workspaceId: t.scope.workspaceId, docs, ...(modelKey === undefined ? {} : { modelKey }) })

type Ask = () => Promise<QueryVectorResult>
const depsOf = (queryVector: Ask, over: Partial<BlendDeps> = {}): BlendDeps => ({ store: t.store, index, embedding: { seek, queryVector }, ...over })
const vectorFor = (set: SetInfo): Ask => async () => ({ ok: true, vector: at(1), setId: set.id })
const find = (deps: BlendDeps, over: Partial<BlendRequest> = {}): Promise<BlendResult> => findBlended(deps, t.scope, { q: '연체료', from: 'screen', mode: 'hybrid', limit: 20, offset: 0, ...over })
const titles = (found: BlendResult): string[] => found.rows.map((row) => row.title)

describe('섞기', () => {
  it('두 쪽의 순위를 합치고 사본은 한 줄로 합칩니다. 보이는 발췌는 낱말이 맞은 자리입니다', async () => {
    const fee = await add('규정/연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    for (let i = 0; i < 4; i += 1) await add(`사본/연체료 ${i}.md`, '# 연체료\n\n하루에 100원입니다.\n')
    const late = await add('안내/늦은 반납.md', '# 늦은 반납\n\n늦게 돌려주면 돈을 냅니다.\n')
    const words = await add('회의/연체료 회의.md', '# 정기 회의\n\n연체료 이야기를 했습니다.\n')
    const set = await seedSet([{ sha256: fee.sha, vectors: [at(0.8)] }, { sha256: late.sha, vectors: [at(0.9)] }])

    const found = await find(depsOf(vectorFor(set)))
    expect(found).toMatchObject({ total: 3, used: ['words', 'meaning'], fallback: null, model: 'hash-ngram-v1', coverage: { ready: 2, total: 3, failed: 0 } })
    expect(found.rows.map((row) => [row.sha256, row.copies, row.wordRank, row.meaningRank])).toEqual([
      [fee.sha, 4, 1, 2],
      [late.sha, 0, null, 1],
      [words.sha, 0, 2, null],
    ])
    expect(found.rows[0]?.score).toBeCloseTo(1 / 61 + 1 / 62, 10)
    expect(found.rows[0]?.snippets.some((one) => one.matches.length > 0)).toBe(true)
    expect(found.rows[1]).toMatchObject({ matched: ['meaning'], snippets: [{ text: '연체 안내 0', matches: [] }] })
    // 쪽을 넘겨도 순서가 같습니다.
    expect([...(await find(depsOf(vectorFor(set)), { limit: 1 })).rows, ...(await find(depsOf(vectorFor(set)), { limit: 2, offset: 1 })).rows]).toEqual(found.rows)

    const meaning = await find(depsOf(vectorFor(set)), { mode: 'meaning' })
    expect(meaning).toMatchObject({ total: 2, used: ['meaning'], fallback: null })
    expect(meaning.rows.map((row) => [row.sha256, row.copies, row.meaningRank])).toEqual([[late.sha, 0, 1], [fee.sha, 4, 2]])
    expect(meaning.rows[0]?.score).toBeCloseTo(0.9, 5)
  })

  it('문장을 넣어도 낱말 쪽이 비지 않습니다. 두 쪽 모두 거르개를 먼저 겁니다', async () => {
    const fee = await add('규정/연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    const other = await add('행사/전시.md', '# 전시\n\n연체료 이야기가 한 줄 있습니다.\n')
    const set = await seedSet([fee, other].map((one) => ({ sha256: one.sha, vectors: [at(0.8)] })))
    const asked = await find(depsOf(vectorFor(set)), { q: '연체료 규칙은 어디에 있어?' })
    expect(asked.rows.find((row) => row.sha256 === fee.sha)).toMatchObject({ matched: ['words', 'meaning'] })
    for (const mode of ['words', 'hybrid', 'meaning'] as const) {
      const found = await find(depsOf(vectorFor(set)), { mode, filter: { pathHas: '규정/' } })
      expect([mode, titles(found)]).toEqual([mode, ['연체료.md']])
    }
  })

  it('견준 수는 거르개에 맞는 글로 셉니다. 그 가운데 벡터가 하나도 없으면 뜻으로 견줬다고 하지 않습니다', async () => {
    const fee = await add('규정/연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    await add('새폴더/새 규칙.md', '# 새 규칙\n\n늦으면 돈을 냅니다.\n')
    const set = await seedSet([{ sha256: fee.sha, vectors: [at(0.8)] }])
    for (const mode of ['hybrid', 'meaning'] as const) {
      expect(await find(depsOf(vectorFor(set)), { mode, q: '벌금', filter: { pathHas: '새폴더' } })).toMatchObject({ total: 0, used: ['words'], fallback: 'no-vectors', coverage: { ready: 0, total: 1, failed: 0 } })
      expect(await find(depsOf(vectorFor(set)), { mode, filter: { pathHas: '규정' } })).toMatchObject({ total: 1, fallback: null, coverage: { ready: 1, total: 1, failed: 0 } })
      expect(await find(depsOf(vectorFor(set)), { mode })).toMatchObject({ coverage: { ready: 1, total: 2, failed: 0 } })
    }
  })

  it('다른 프로젝트의 자료와 가려진 자료는 어느 방식으로도 나오지 않습니다', async () => {
    const project = await t.seed.project()
    const mine = await add('연체료.md', '연체료 안내')
    const theirs = await add('남의 연체료.md', '연체료 행사', { projectId: project.id })
    const held = await add('격리 연체료.md', '연체료 명부', { quarantineReason: 'read-failed' })
    const set = await seedSet([mine, theirs, held].map((one) => ({ sha256: one.sha, vectors: [at(0.9)] })))
    for (const mode of ['words', 'hybrid', 'meaning'] as const) expect([mode, titles(await find(depsOf(vectorFor(set)), { mode }))]).toEqual([mode, ['연체료.md']])
    const there = await findBlended(depsOf(vectorFor(set)), withProject(t.scope, project.id as ProductProjectId), { q: '연체료', from: 'screen', mode: 'hybrid', limit: 5, offset: 0 })
    expect(titles(there)).toEqual(['남의 연체료.md'])
  })
})

describe('물러나기', () => {
  it('까닭이 무엇이든 던지지 않고 낱말 결과와 까닭을 냅니다', async () => {
    await add('연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    for (const reason of v1.FALLBACK_REASONS) {
      for (const mode of ['hybrid', 'meaning'] as const) {
        const found = await find(depsOf(async () => ({ ok: false, reason })), { mode })
        expect(found).toMatchObject({ rows: [{ title: '연체료.md', matched: ['words'], similarity: null }], total: 1, used: ['words'], fallback: reason, coverage: null, model: null })
      }
    }
    expect(await find(depsOf(() => Promise.reject(new Error('죽음'))))).toMatchObject({ total: 1, fallback: 'finder' })
    expect(await find(depsOf(() => Promise.reject(new Error('부르지 않습니다'))), { mode: 'words' })).toMatchObject({ total: 1, fallback: null, used: ['words'] })
  })

  it('찾는 말을 계산하는 사이에 세트가 지워졌으면 한 번만 다시 하고, 길이가 다르거나 벡터가 없으면 까닭을 냅니다', async () => {
    const fee = await add('연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    let asked = 0
    const empty = await seedSet([])
    expect(await find(depsOf(vectorFor(empty)))).toMatchObject({ total: 1, used: ['words'], fallback: 'no-vectors', coverage: { ready: 0, total: 1, failed: 0 } })
    const set = await seedSet([{ sha256: fee.sha, vectors: [at(0.9)] }], 'ollama:bge-m3:c800-80')
    // 답을 받은 때에는 옛 세트가 없습니다.
    const switched = await find(depsOf(async () => ({ ok: true, vector: at(1), setId: (asked += 1) === 1 ? 999 : set.id })))
    expect([asked, switched.fallback, switched.model]).toEqual([2, null, 'bge-m3'])
    asked = 0
    const gone = await find(depsOf(async () => ({ ok: true, vector: at(1), setId: 990 + (asked += 1) })))
    expect([asked, gone.fallback, gone.total]).toEqual([2, 'no-vectors', 1])
    expect(await find(depsOf(async () => ({ ok: true, vector: Float32Array.from([1, 0, 0]), setId: set.id })))).toMatchObject({ total: 1, fallback: 'model-changed' })
  })

  it('낱말 쪽이 실패해도 뜻으로 찾은 것은 내고, 둘 다 안 되면 오류입니다', async () => {
    const fee = await add('연체료.md', '# 연체료\n\n하루에 100원입니다.\n')
    const set = await seedSet([{ sha256: fee.sha, vectors: [at(0.9)] }])
    const broken = { ...index, searchWords: async () => failed('internal', '색인이 깨졌습니다') } as SearchIndex
    expect(await find(depsOf(vectorFor(set), { index: broken }))).toMatchObject({ total: 1, used: ['meaning'], fallback: null })
    await expect(find(depsOf(async () => ({ ok: false, reason: 'off' }), { index: broken }))).rejects.toMatchObject({ kind: 'internal' })
  })

  it('낱말로만 찾을 때도 쪽을 끝까지 넘길 수 있고, 합친 사본 때문에 빠지는 줄이 없습니다', async () => {
    for (let i = 0; i < 70; i += 1) await add(`안내 ${i}.md`, `# 연체료 안내 ${i % 35}\n`)
    const deps = depsOf(async () => ({ ok: false, reason: 'off' }))
    const seen: string[] = []
    for (let offset = 0; ; offset += 10) {
      const page = await find(deps, { limit: 10, offset })
      seen.push(...page.rows.map((row) => row.sha256))
      expect(page.rows.every((row) => row.copies === 1)).toBe(true)
      if (page.rows.length < 10) break
    }
    expect([seen.length, new Set(seen).size]).toEqual([35, 35])
  }, 60_000)
})
