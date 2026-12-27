/**
 * 찾기 일꾼 — 진짜 장부와 vectors.db 를 진짜 스레드로 봅니다. 벡터는 지어낸 것이고 모델도 네트워크도 없습니다.
 * 일꾼의 삶(늦음 · 죽음 · 쉼 · 닫기)은 대역(finder.worker-fixture.ts)으로 봅니다.
 */
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductProjectId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { openDatabase, type SqliteHandle } from '@ragdb/store'
import { createTempHome, openTestStore, type SeedItemInput, type TestStore } from '@ragdb/store/testing'
import { createFinder, type Finder, type FinderLimits } from './finder.ts'
import type { FinderCall } from './finder-protocol.ts'
import { createSeek, type Seek, type SeekResult } from './seek.ts'
import { seedVectorSet, type FixtureDoc } from './vector-schema.fixture.ts'
import { ensureVectorSchema, readSets, writeMeta, type SetInfo, type VectorDatabase } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

let t: TestStore
let vectors: SqliteHandle<VectorDatabase>
let seek: Seek

beforeEach(async () => {
  t = await openTestStore()
  vectors = openDatabase<VectorDatabase>(vectorDbPath(t.home))
  await ensureVectorSchema(vectors)
  seek = createSeek({ home: t.home, store: t.store, clock: t.clock, sets: () => readSets(vectors.db, t.scope.workspaceId) })
})
afterEach(async () => {
  await seek.close()
  await vectors.close()
  await t.cleanup()
})

async function item(path: string, input: Partial<SeedItemInput> = {}): Promise<{ id: string; sha: string }> {
  const { item: row, revision } = await t.seed.item({ path, content: path, ...input })
  const seen = await t.store.db.selectFrom('derivation').select('id').where('input_key', '=', revision.sha256).executeTakeFirst()
  if (seen === undefined) await t.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'done', method: 'text', quality: 'good', chars: 1_000, output_path: `derived/${revision.sha256}.md` })
  return { id: row.id, sha: revision.sha256 }
}

/** x 축과의 가까움이 cos 인 2차원 벡터 */
const at = (cos: number): Float32Array => Float32Array.from([cos, Math.sqrt(1 - cos * cos)])
const X = at(1)
const seedSet = (docs: FixtureDoc[], over: Partial<Parameters<typeof seedVectorSet>[1]> = {}): Promise<SetInfo> => seedVectorSet(vectors, { workspaceId: t.scope.workspaceId, docs, ...over })
const titles = (result: SeekResult): string[] | string => (result.ok ? result.hits.map((hit) => hit.title) : result.code)

/** baseId 자료를 본떠 글 1 … count-1 을 장부와 세트에 한 번에 넣습니다 */
async function manyDocs(baseId: string, set: SetInfo, count: number, vectorOf: (i: number) => Float32Array): Promise<void> {
  const [row, revision, link] = await Promise.all([
    t.store.db.selectFrom('item').selectAll().where('id', '=', baseId as never).executeTakeFirstOrThrow(),
    t.store.db.selectFrom('item_revision').selectAll().where('item_id', '=', baseId as never).executeTakeFirstOrThrow(),
    t.store.db.selectFrom('project_item').selectAll().where('item_id', '=', baseId as never).executeTakeFirstOrThrow(),
  ])
  const derivation = await t.store.db.selectFrom('derivation').selectAll().where('input_key', '=', revision.sha256).executeTakeFirstOrThrow()
  const shaOf = (i: number): string => i.toString(16).padStart(64, '0')
  await t.store.write(async (trx) => {
    for (let i = 1; i < count; i += 1) {
      const name = `글 ${i}.md`
      await trx.insertInto('blob').values({ workspace_id: t.scope.workspaceId, sha256: shaOf(i), size_bytes: 1, storage: 'copied', created_at: 1 }).execute()
      await trx.insertInto('item').values({ ...row, id: `itm_${i}` as never, item_key: name as never, display_path: name, file_name: name, current_revision_id: `rev_${i}` as never }).execute()
      await trx.insertInto('item_revision').values({ ...revision, id: `rev_${i}` as never, item_id: `itm_${i}` as never, sha256: shaOf(i) }).execute()
      await trx.insertInto('derivation').values({ ...derivation, id: `drv_${i}` as never, input_key: shaOf(i) }).execute()
      await trx.insertInto('project_item').values({ ...link, item_id: `itm_${i}` as never }).execute()
    }
  })
  await vectors.write(async (trx) => {
    for (let i = 1; i < count; i += 1) {
      const vector = vectorOf(i)
      const doc = await trx.insertInto('vec_doc').values({ workspace_id: set.workspaceId, sha256: shaOf(i), model_key: set.modelKey, dims: vector.length, chunks: 1, chars: 10, truncated: 0, embedded_at: 1 }).returning('id').executeTakeFirstOrThrow()
      await trx.insertInto('vec_chunk').values({ doc_id: doc.id, workspace_id: set.workspaceId, model_key: set.modelKey, seq: 0, line: i, start: 0, preview: `조각 ${i}`, vector: Buffer.from(vector.buffer) }).execute()
    }
  })
}

describe('찾기', () => {
  it('볼 수 있는 글 안에서 순위를 매깁니다: 다른 프로젝트의 가까운 글이 200개여도 이 프로젝트의 글이 나오고, 사본 41개는 한 줄입니다', async () => {
    const other = await t.seed.project()
    const theirs: FixtureDoc[] = []
    for (let i = 0; i < 200; i += 1) theirs.push({ sha256: (await item(`행사 ${i}.md`, { projectId: other.id })).sha, vectors: [at(0.99)] })
    const mine = await item('연체 안내.md')
    for (let i = 0; i < 41; i += 1) await item(`사본/규칙 ${i}.md`, { content: '규칙' })
    const rule = (await item('사본/규칙 0-1.md', { content: '규칙' })).sha
    const set = await seedSet([...theirs, { sha256: mine.sha, vectors: [at(0.1), at(0.7)] }, { sha256: rule, vectors: [at(0.8)] }])

    const found = await seek.search(t.scope, { vector: X, setId: set.id }, { limit: 30 })
    if (!found.ok) throw new Error(found.code)
    expect([found.compared, found.total, found.model]).toEqual([2, 2, 'hash-ngram-v1'])
    expect(found.hits.map((hit) => [hit.sha256, hit.copies])).toEqual([[rule, 41], [mine.sha, 0]])
    // 발췌는 가장 가까운 조각의 것입니다.
    expect(found.hits[1]).toMatchObject({ title: '연체 안내.md', snippet: { text: '연체 안내 1', start: 100, line: 2 } })
    expect(found.hits[1]?.similarity).toBeCloseTo(0.7, 5)
    expect(titles(await seek.search(withProject(t.scope, other.id as ProductProjectId), { vector: X, setId: set.id }, { limit: 3 }))).toHaveLength(3)
    // 거르개도 순위를 매기기 전에 겁니다.
    const filtered = await seek.search(withProject(t.scope, null), { vector: X, setId: set.id }, { limit: 30, filter: { pathHas: '사본/규칙 0' } })
    expect(filtered).toMatchObject({ ok: true, compared: 1, hits: [{ sha256: rule, copies: 1 }] })
  })

  it('찾은 뒤에 글이 바뀌면 새 벡터로 찾습니다. 지운 줄의 번호를 다시 써도, 조각 수가 같아도 그렇습니다', async () => {
    const [a, b, c] = [await item('대출 안내.md'), await item('연체 안내.md'), await item('반납 안내.md')]
    const set = await seedSet([{ sha256: a.sha, vectors: [at(0.5)] }, { sha256: b.sha, vectors: [at(0.9)] }])
    const query = { vector: X, setId: set.id }
    expect(titles(await seek.search(t.scope, query, { limit: 5 }))).toEqual(['연체 안내.md', '대출 안내.md'])
    expect(titles(await seek.similar(t.scope, a.sha, 5))).toEqual(['연체 안내.md'])

    const rows = () => vectors.db.selectFrom('vec_doc as d').innerJoin('vec_chunk as c', 'c.doc_id', 'd.id').select(['d.id', 'c.id as chunk', 'd.sha256']).orderBy('d.id').execute()
    const before = (await rows()).at(-1)
    await vectors.write(async (trx) => {
      await trx.deleteFrom('vec_chunk').where('doc_id', '=', before?.id as number).execute()
      await trx.deleteFrom('vec_doc').where('id', '=', before?.id as number).execute()
      const row = await trx.insertInto('vec_doc').values({ workspace_id: set.workspaceId, sha256: c.sha, model_key: set.modelKey, dims: 2, chunks: 1, chars: 10, truncated: 0, embedded_at: 1 }).returning('id').executeTakeFirstOrThrow()
      await trx.insertInto('vec_chunk').values({ doc_id: row.id, workspace_id: set.workspaceId, model_key: set.modelKey, seq: 0, line: 1, start: 0, preview: '반납', vector: Buffer.from(at(0.6).buffer) }).execute()
    })
    const after = (await rows()).at(-1)
    expect([after?.id, after?.chunk]).toEqual([before?.id, before?.chunk])
    const again = await seek.search(t.scope, query, { limit: 5 })
    expect(titles(again)).toEqual(['반납 안내.md', '대출 안내.md'])
    expect(again.ok && again.hits[0]?.similarity).toBeCloseTo(0.6, 5)
    expect(titles(await seek.similar(t.scope, a.sha, 5))).toEqual(['반납 안내.md'])
  })

  it('가려진 자료와 남의 자료는 범위와 거르개를 어떻게 줘도 나오지 않습니다', async () => {
    const someone = await t.seed.member()
    const open = await item('대출 안내.md')
    const secret = await item('비밀.conf', { secretSuspect: true })
    const held = await item('격리.md', { quarantineReason: 'read-failed' })
    const theirs = await item('남의 메모.md', { ownerMemberId: someone.id })
    const set = await seedSet([open, secret, held, theirs].map((one) => ({ sha256: one.sha, vectors: [at(0.9)] })))
    const query = { vector: X, setId: set.id }
    const ids = [open.id, secret.id, held.id, theirs.id]
    for (const scope of [t.scope, withProject(t.scope, null)]) {
      expect(titles(await seek.search(scope, query, { limit: 9 }))).toEqual(['대출 안내.md'])
      expect(titles(await seek.search(scope, query, { limit: 9, filter: { itemIds: ids } }))).toEqual(['대출 안내.md'])
    }
    // 구성원만 다른 요청이 '볼 수 있는 글'을 나눠 쓰지 않습니다.
    const asSomeone: Scope = { ...t.scope, memberId: someone.id }
    expect(titles(await seek.search(asSomeone, query, { limit: 9 }))).toEqual(['남의 메모.md'])
    expect([await seek.similar(t.scope, secret.sha, 5), await seek.similar(t.scope, theirs.sha, 5)]).toEqual([{ ok: false, code: 'no-doc' }, { ok: false, code: 'no-doc' }])
    expect(await seek.near(t.scope, 0.9)).toMatchObject({ ok: true, docs: 1, groups: [] })

    // 찾은 뒤에 격리되면 다음 찾기부터 빠집니다.
    await t.store.write((trx) => trx.updateTable('item').set({ quarantine_reason: 'read-failed' }).where('id', '=', open.id as never).execute())
    expect(await seek.search(t.scope, query, { limit: 9 })).toMatchObject({ ok: true, compared: 0, hits: [] })
  })

  it('일꾼이 셈한 뒤에 가려진 자료도 나오지 않습니다', async () => {
    const [open, hidden] = [await item('대출 안내.md'), await item('연체 안내.md')]
    await item('사본.md', { content: '연체 안내.md', quarantineReason: 'read-failed' })
    const set = await seedSet([open, hidden].map((one) => ({ sha256: one.sha, vectors: [at(0.9)] })))
    const real = createFinder({ homeRoot: t.home.root })
    const late: Finder = {
      async ask(call, options) {
        const answer = await real.ask(call, options)
        await t.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', hidden.id as never).execute())
        return answer
      },
      close: () => real.close(),
    }
    const racing = createSeek({ home: t.home, store: t.store, clock: t.clock, sets: () => readSets(vectors.db, t.scope.workspaceId), finder: late })
    try {
      expect(await racing.search(t.scope, { vector: X, setId: set.id }, { limit: 9 })).toMatchObject({ ok: true, compared: 2, total: 1, hits: [{ title: '대출 안내.md' }] })
    } finally {
      await racing.close()
    }
  })

  it('짝지은 세트로만 견줍니다: 갈아탄 뒤에도 옛 세트의 벡터는 옛 세트와, 지워졌으면 no-set, 길이가 다르면 dims', async () => {
    const [a, b] = [await item('대출 안내.md'), await item('연체 안내.md')]
    const old = await seedSet([{ sha256: a.sha, vectors: [at(0.9)] }, { sha256: b.sha, vectors: [at(0.2)] }], { modelKey: 'ollama:bge-m3:c800-80' })
    const fresh = await seedSet([{ sha256: a.sha, vectors: [at(0.2)] }, { sha256: b.sha, vectors: [at(0.9)] }], { modelKey: 'ollama:snowflake-arctic-embed2:c800-80' })
    const first = await seek.search(t.scope, { vector: X, setId: old.id }, { limit: 1 })
    expect([titles(first), first.ok && first.model]).toEqual([['대출 안내.md'], 'bge-m3'])
    expect(titles(await seek.search(t.scope, { vector: X, setId: fresh.id }, { limit: 1 }))).toEqual(['연체 안내.md'])
    expect(titles(await seek.search(t.scope, { vector: Float32Array.from([1, 0, 0]), setId: fresh.id }, { limit: 1 }))).toBe('dims')
    await vectors.db.deleteFrom('vec_set').where('id', '=', old.id).execute()
    expect(titles(await seek.search(t.scope, { vector: X, setId: old.id }, { limit: 1 }))).toBe('no-set')
    // 다른 작업 공간의 세트 번호로도 나오지 않습니다.
    const foreign = await seedVectorSet(vectors, { workspaceId: 'ws_other', docs: [{ sha256: a.sha, vectors: [X] }] })
    expect(titles(await seek.search(t.scope, { vector: X, setId: foreign.id }, { limit: 1 }))).toBe('no-set')
  })

  it('조각이 여러 쪽에 걸친 큰 범위도 하나씩 견준 것과 같습니다', async () => {
    // 글 4,000개를 넘기면 파일을 차례로 훑는 길로 갑니다.
    const docs = 4_100
    const base = await item('글 0.md')
    const set = await seedSet([{ sha256: base.sha, vectors: [at(0.01)] }])
    // 다른 세트의 줄이 사이에 끼어 있어도 섞이지 않습니다.
    await seedSet([{ sha256: base.sha, vectors: [at(1)] }], { modelKey: 'ollama:bge-m3:c800-80', as: [] })
    await manyDocs(base.id, set, docs, (i) => at(i / docs))
    const found = await seek.search(t.scope, { vector: X, setId: set.id }, { limit: 3 })
    expect(found).toMatchObject({ ok: true, compared: docs, hits: [4_099, 4_098, 4_097].map((i) => ({ title: `글 ${i}.md`, snippet: { text: `조각 ${i}`, line: i } })) })
    // 평균에서 표준편차만큼 위(고르게 퍼졌으므로 위쪽 두 할쯤)만 '가까운 글'입니다.
    expect(found.ok && Math.round((found.total / docs) * 10)).toBe(2)
  }, 60_000)
})

describe('비슷한 자료 · 거의 같은 문서 · 셈', () => {
  it('조각의 평균으로 견주고, 사본은 묶음에 모두 넣습니다', async () => {
    const [a, b, c] = [await item('연체 안내.md'), await item('연체 안내 (수정).md'), await item('행사.md')]
    await item('사본/연체 안내.md', { content: '연체 안내.md' })
    const other = await t.seed.project()
    const far = await item('다른 곳.md', { projectId: other.id })
    await seedSet([
      { sha256: a.sha, vectors: [at(1), at(0.96)], chars: 300 },
      { sha256: b.sha, vectors: [at(0.97)], chars: 310 },
      { sha256: c.sha, vectors: [at(0)] },
      { sha256: far.sha, vectors: [at(1)] },
    ])
    expect(await seek.similar(t.scope, a.sha, 8)).toMatchObject({ ok: true, compared: 2, hits: [{ title: '연체 안내 (수정).md', copies: 0, snippet: null }, { title: '행사.md' }] })
    expect(await seek.similar(t.scope, 'none', 8)).toEqual({ ok: false, code: 'no-doc' })
    // 묶음에 적는 글자 수는 계산할 때 센 것(300 · 310)이 아니라 장부의 것입니다.
    await t.store.write(async (trx) => trx.updateTable('derivation').set({ chars: 1_010 }).where('input_key', '=', b.sha).execute())
    const near = await seek.near(t.scope, 0.95)
    if (!near.ok) throw new Error(near.code)
    expect([near.docs, near.capped, near.groups.length]).toEqual([3, false, 1])
    expect(near.groups[0]?.members.map((one) => [one.path, one.chars])).toEqual([['사본/연체 안내.md', 1_000], ['연체 안내.md', 1_000], ['연체 안내 (수정).md', 1_010]])
    // 겹친 요청과 되풀이도 같은 답입니다.
    expect(await Promise.all([seek.near(t.scope, 0.95), seek.near(t.scope, 0.95)])).toEqual([near, near])
    expect(await seek.near(t.scope, 0.999)).toMatchObject({ groups: [] })
  })

  it('near 가 셈하는 동안 찾기가 답합니다', async () => {
    const dims = 4_096
    const flat = (i: number): Float32Array => Float32Array.from({ length: dims }, (_, d) => (d === i ? 1 : 0))
    const base = await item('글 0.md')
    const set = await seedSet([{ sha256: base.sha, vectors: [flat(0)] }])
    await manyDocs(base.id, set, 900, flat)
    // 먼저 한 번 찾아 '볼 수 있는 글'과 평균을 올려 둡니다. 남는 것은 40만 쌍을 견주는 일입니다.
    await seek.similar(t.scope, base.sha, 1)
    const order: string[] = []
    const near = seek.near(t.scope, 0.9).then((found) => order.push(found.ok ? `near ${found.docs}` : found.code))
    const search = seek.search(t.scope, { vector: flat(3), setId: set.id }, { limit: 1 }).then((found) => order.push(String(titles(found))))
    await Promise.all([near, search])
    expect(order).toEqual(['글 3.md', 'near 900'])
  }, 60_000)

  it('벡터 파일이 모르는 판이면 읽지 않고, 파일은 그대로 둡니다', async () => {
    const one = await item('대출 안내.md')
    const set = await seedSet([{ sha256: one.sha, vectors: [X] }])
    expect(titles(await seek.search(t.scope, { vector: X, setId: set.id }, { limit: 3 }))).toEqual(['대출 안내.md'])
    await writeMeta(vectors.db, 'schema', '99')
    expect([titles(await seek.search(t.scope, { vector: X, setId: set.id }, { limit: 3 })), await seek.counts(t.scope), await seek.gone(t.scope)]).toEqual(['no-set', null, null])
    expect((await vectors.db.selectFrom('vec_doc').selectAll().execute()).length).toBe(1)
  })
})

// ───────────────────────────── 일꾼의 삶 ─────────────────────────────

describe('일꾼의 삶(대역)', () => {
  const scope = { workspaceId: 'ws', projectId: null, memberId: 'm', role: 'owner' }
  const HOLD: FinderCall = { op: 'counts', scope, setId: null, now: 0 }
  const DIE: FinderCall = { op: 'near', scope, setId: 1, threshold: 0.9 }
  const ECHO: FinderCall = { op: 'gone', scope }
  const LOST = { ok: false, code: 'finder' }
  let finder: Finder | null = null
  const open = (limits: Partial<FinderLimits> = {}): Finder => (finder = createFinder({ homeRoot: t.home.root, entry: new URL('./finder.worker-fixture.ts', import.meta.url), limits }))
  /** 답한 스레드의 번호 */
  const thread = async (one: Finder, options?: { quiet?: boolean }): Promise<string> => {
    const answer = await one.ask(ECHO, options)
    return answer.ok ? (answer.value as string[])[0] as string : answer.code
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(async () => {
    await finder?.close()
    finder = null
    vi.restoreAllMocks()
  })

  it('죽으면 기다리던 요청이 모두 실패로 끝나고 다음 요청이 됩니다. 세 번 죽으면 쉬었다가 다시 뜹니다', async () => {
    const one = open({ restMs: 400 })
    const first = await thread(one)
    expect(await Promise.all([one.ask(HOLD), one.ask(DIE)])).toEqual([LOST, LOST])
    const second = await thread(one)
    expect(second).not.toBe(first)
    expect(await one.ask(DIE)).toEqual(LOST)
    expect(await one.ask(DIE)).toEqual(LOST)
    expect(await thread(one)).toBe('finder')
    await sleep(450)
    expect(Number(await thread(one))).toBeGreaterThan(Number(second))
  })

  it('일꾼이 붙잡혀 있어도 이 스레드는 다른 일을 합니다', async () => {
    const one = open()
    let answered = false
    const waiting = one.ask(HOLD).then(() => (answered = true))
    expect(await thread(one)).not.toBe('finder')
    expect(await t.store.db.selectFrom('workspace').select('id').execute()).toHaveLength(1)
    expect(answered).toBe(false)
    await one.close()
    await waiting
  })

  it('답이 늦으면 일꾼을 끝내고 실패로 답합니다. 다음 요청은 새 일꾼이 답합니다', async () => {
    const one = open({ askMs: 1_500 })
    const first = await thread(one)
    expect(await one.ask(HOLD)).toEqual(LOST)
    expect(await thread(one)).not.toBe(first)
  })

  it('쉬면 내리고 다시 띄웁니다. 저절로 되풀이하는 부름(quiet)은 쉰 시간을 되돌리지 않습니다', async () => {
    const one = open({ idleMs: 500 })
    const first = await thread(one)
    for (let i = 0; i < 4; i += 1) {
      await sleep(200)
      expect(await thread(one)).toBe(first)
    }
    let last = first
    for (let i = 0; i < 4; i += 1) {
      await sleep(200)
      last = await thread(one, { quiet: true })
    }
    expect(last).not.toBe(first)
  })

  it('닫으면 기다리던 요청이 실패로 끝나고, 그 뒤에는 띄우지 않습니다', async () => {
    const one = open()
    await thread(one)
    const waiting = one.ask(HOLD)
    await one.close()
    expect([await waiting, await one.ask(ECHO)]).toEqual([LOST, LOST])
  })

  it('찾다가 닫아도 파일을 놓아 임시 폴더를 바로 지울 수 있습니다', async () => {
    const temp = await createTempHome()
    const inner = await openTestStore({ home: temp.home })
    const handle = openDatabase<VectorDatabase>(vectorDbPath(temp.home))
    await ensureVectorSchema(handle)
    const real = createFinder({ homeRoot: temp.home.root })
    expect((await real.ask({ op: 'gone', scope: { ...inner.scope } })).ok).toBe(true)
    const waiting = real.ask({ op: 'near', scope: { ...inner.scope }, setId: 1, threshold: 0.9 })
    await real.close()
    expect((await waiting).ok).toBe(false)
    await handle.close()
    // 읽던 연결이 먼저 닫혀야 -wal 이 남지 않습니다.
    expect(existsSync(`${vectorDbPath(temp.home)}-wal`)).toBe(false)
    await inner.cleanup()
    await temp.cleanup()
    expect(existsSync(temp.home.root)).toBe(false)
  })
})
