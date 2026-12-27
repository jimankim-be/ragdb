/**
 * 세트 갈아타기 · 멈춤 · 상태 · 찾는 말 · 저절로 잇기. 임베딩 서버는 가짜이고 자료는 지어낸 도서관 글입니다.
 */
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIdFactory } from '@ragdb/contract'
import type { JobHandler, SearchIndex } from '@ragdb/core'
import { createJobQueue } from '@ragdb/jobs'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { findBlended } from './blend.ts'
import { createBench, longText, useRemote, type Bench } from './compute.fixture.ts'
import { createResumer, type EmbedResumer } from './resume.ts'
import type { Embedding } from './service.ts'
import { EMBED_SYNC_KIND, embedSyncJob, withEmbeddingSync } from './step.ts'
import { writeOldVectorFile } from './vector-schema.fixture.ts'
import { openVectorFile, writeMeta } from './vector-schema.ts'

let t: TestStore
let bench: Bench
let embedding: Embedding
beforeEach(async () => {
  t = await openTestStore()
  bench = createBench(t as never)
  bench.tags = [
    { name: 'bge-m3:latest', digest: 'sha256:aaaaaaaaaaaaaaaa' },
    { name: 'nomic-embed-text:latest', digest: 'sha256:cccccccccccccccc' },
  ]
  embedding = bench.open()
})
afterEach(async () => {
  await embedding.close()
  await t.cleanup()
})

const ollama = (model = 'bge-m3') => embedding.configure(t.scope, { provider: 'ollama', model })
const sync = () => embedding.sync(t.scope, { budgetMs: 60_000 })
const state = () => embedding.state(t.scope)
const sets = () => bench.rows<{ id: number; model: string }>('select id, model from vec_set order by id')
const ask = async (): Promise<string> => {
  const found = await embedding.queryVector(t.scope, '대출 기간', 'screen')
  return found.ok ? (bench.asked.at(-1)?.model as string) : found.reason
}

describe('갈아타기', () => {
  it('넷 가운데 둘을 만든 뒤에도 앞의 모델로 찾고, 다 되면 새 모델로 바뀌며 앞의 줄이 없어집니다', async () => {
    // 아홉 조각짜리는 한 요청에 하나만 들어갑니다.
    for (const name of ['1', '2', '3', '4']) await bench.add(`${name}.md`, longText(9))
    await ollama()
    await sync()
    await ollama('nomic-embed-text')
    bench.asked.length = 0
    bench.answer = (_call, index) => (index === 3 ? new Response('{}', { status: 503 }) : undefined)
    await sync()
    expect((await state()).progress).toMatchObject({ embeddedDocs: 2, pendingDocs: 2 })
    expect((await state()).switching).toEqual({ fromModel: 'bge-m3', searchingWith: 'old', canGoBack: true })
    expect(await ask()).toBe('bge-m3')
    bench.answer = null
    bench.now += 60 * 60_000
    await sync()
    expect(await ask()).toBe('nomic-embed-text')
    expect((await sets()).map((set) => set.model)).toEqual(['nomic-embed-text'])
    expect(await bench.rows('select count(distinct model_key) as n, count(*) as chunks from vec_chunk')).toEqual([{ n: 1, chunks: 36 }])
  })

  it('A→B→A 는 다시 계산하지 않고, 하나도 못 만든 새 세트 때문에 앞의 것을 버리지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    const first = (await sets())[0]?.id
    await ollama('nomic-embed-text')
    bench.answer = () => new Response('{}', { status: 400 })
    for (let turn = 0; turn < 4; turn += 1) {
      await sync()
      bench.now += 60 * 60_000
    }
    expect(await sets()).toHaveLength(2)
    bench.answer = null
    bench.asked.length = 0
    await ollama()
    expect((await sync()).embedded).toBe(0)
    expect(bench.asked).toHaveLength(0)
    expect((await sets()).map((set) => set.id)).toEqual([first])
    expect((await state()).switching).toBeNull()
  })

  it('앞이 바깥 API 였으면 찾는 말을 거기로 보내지 않고 새 벡터로 찾습니다', async () => {
    for (const name of ['1', '2']) await bench.add(`${name}.md`, longText(9))
    await useRemote(embedding, t.scope)
    await sync()
    await ollama()
    bench.asked.length = 0
    expect(await ask()).toBe('no-vectors')
    expect((await state()).switching).toEqual({ fromModel: 'embed-small', searchingWith: 'new', canGoBack: false })
    bench.answer = (_call, index) => (index === 2 ? new Response('{}', { status: 503 }) : undefined)
    await sync()
    expect(await ask()).toBe('bge-m3')
    expect(bench.asked.every((call) => call.url.startsWith('http://127.0.0.1:11434/'))).toBe(true)
  })

  it('모델이 도는 중에 바뀌면 늦게 온 답을 새 세트에 적지 않고, 다음 차례를 바로 잇습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    bench.answer = async (_call, index) => {
      if (index === 1) await ollama('nomic-embed-text')
      return undefined
    }
    expect(await sync()).toMatchObject({ embedded: 0, next: 'now' })
    expect(await bench.rows('select * from vec_doc')).toEqual([])
    bench.answer = null
    expect((await sync()).embedded).toBe(1)
  })

  it('걸려 있던 요청의 답은 그사이 지우거나 되돌린 세트에 들어가지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    bench.answer = async (_call, index) => {
      if (index === 1) await embedding.clear(t.scope)
      return undefined
    }
    expect(await sync()).toMatchObject({ embedded: 0, next: 'now' })
    expect(await bench.rows('select * from vec_doc')).toEqual([])
    bench.answer = null
    expect((await sync()).embedded).toBe(1)
  })

  it('이름은 같고 내용이 바뀐 모델: 벡터가 같으면 그대로 두고, 다르면 새로 만듭니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    const digest = (value: string) => {
      bench.tags = [{ name: 'bge-m3:latest', digest: `sha256:${value.repeat(16)}` }]
    }
    digest('b')
    await ollama()
    expect(await ask()).toBe('bge-m3')
    expect(await sets()).toHaveLength(1)
    expect((await sync()).embedded).toBe(0)
    digest('d')
    bench.vectorOf = (text) => Array.from({ length: 32 }, (_, index) => ((text.length * 7 + index * 13) % 11) - 5)
    await ollama()
    expect(await ask()).toBe('model-changed')
    expect((await state()).switching?.searchingWith).toBe('new')
    expect((await sync()).embedded).toBe(1)
    expect(await ask()).toBe('bge-m3')
    expect(await sets()).toHaveLength(1)
  })
})

describe('찾는 말', () => {
  it('막힌 까닭을 갈라 내고, 던지지 않습니다', async () => {
    expect(await ask()).toBe('off')
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await t.store.write(async (trx) => void (await trx.updateTable('embedding_config').set({ model: null }).execute()))
    expect(await ask()).toBe('no-model')
    await ollama('none-such')
    expect(await ask()).toBe('model-missing')
    await ollama()
    expect(await ask()).toBe('no-vectors')
    await sync()
    const asked = bench.asked.length
    bench.answer = () => new Response('{}', { status: 400 })
    expect(await ask()).toBe('model-unfit')
    bench.answer = () => new Response('{}', { status: 503 })
    expect(await ask()).toBe('busy')
    bench.answer = () => Response.json({ embeddings: [[1, 0]] })
    expect(await ask()).toBe('model-changed')
    expect(bench.asked.length).toBe(asked + 3)
    bench.tags = null
    await ollama()
    expect(await ask()).toBe('unreachable')
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-small' })
    expect(await ask()).toBe('no-key')
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-small', apiKey: 'sk-EXAMPLE-1' })
    expect(await ask()).toBe('needs-approval')
  })

  it('한 번 늦으면 1분 동안은 기다리지 않고 물러납니다', async () => {
    await embedding.close()
    embedding = bench.open({ timeouts: { queryMs: 50 } })
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    bench.answer = (_call, _index, signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))
    expect(await ask()).toBe('slow')
    const asked = bench.asked.length
    expect(await ask()).toBe('slow')
    expect(bench.asked.length).toBe(asked)
    bench.answer = null
    bench.now += 60_001
    expect(await ask()).toBe('bge-m3')
  })

  it('늦어서 쉬는 동안에도 설정을 다시 저장하면 섞어 찾기가 바로 뜻으로 찾습니다', async () => {
    await embedding.close()
    embedding = bench.open({ timeouts: { queryMs: 50 } })
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    const index = { searchWords: async () => ({ status: 'ok', value: { hits: [], total: 0 } }) } as unknown as SearchIndex
    const find = () => findBlended({ store: t.store, index, embedding }, t.scope, { q: '대출 기간', from: 'screen', mode: 'hybrid', limit: 5, offset: 0 })
    bench.answer = (_call, _index, signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))
    expect((await find()).fallback).toBe('slow')
    bench.answer = null
    expect((await find()).fallback).toBe('slow')
    await ollama()
    expect(await find()).toMatchObject({ fallback: null, rows: [{ title: '1.md' }] })
  })
})

describe('비슷한 자료와 거의 같은 문서', () => {
  const similar = (id: string) => embedding.similar(t.scope, id)

  it('꺼짐 · 차례를 기다리는 글 · 못 만든 글 · 가려진 글을 갈라 답합니다. 사본은 수로만 냅니다', async () => {
    const a = await bench.add('1.md', '대출 기간 안내')
    const b = await bench.add('2.md', '대출 기간 안내 (수정)')
    const empty = await bench.add('3.md', ' ')
    expect(await similar(a.id)).toMatchObject({ state: 'off', model: null })
    expect(await embedding.nearDuplicates(t.scope, 0.9)).toMatchObject({ state: 'off', model: null })
    await ollama()
    expect(await similar(a.id)).toMatchObject({ state: 'not-embedded', model: 'bge-m3', rows: [] })
    await sync()
    expect(await similar(a.id)).toMatchObject({ state: 'ready', model: 'bge-m3', identical: 0, rows: [{ itemId: b.id, title: '2.md', decidedBy: 'embedding' }] })
    expect(await similar(empty.id)).toMatchObject({ state: 'no-text', rows: [] })
    const near = await embedding.nearDuplicates(t.scope, 0.5)
    expect(near).toMatchObject({ state: 'ready', docs: 2, capped: false, pendingDocs: 0, groups: [{ decidedBy: 'embedding', members: [{ title: '1.md' }, { title: '2.md' }] }] })
    await t.store.write(async (trx) => void (await trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', b.id as never).execute()))
    expect((await similar(a.id)).rows).toEqual([])
    expect((await similar(b.id)).state).toBe('no-text')
    expect((await embedding.nearDuplicates(t.scope, 0.5)).groups).toEqual([])
  })

  it('거의 같은 문서: 글이 2,000개를 넘어도 모두 견줍니다', async () => {
    const dims = 32
    const docs: Array<{ sha256: string; vectors: Float32Array[] }> = []
    for (let at = 0; at < 2_100; at += 1) {
      const { sha } = await bench.add(`${at}.md`, `대출 안내 ${at}`)
      // 끝의 둘만 같은 쪽을 봅니다. 나머지는 부호가 저마다 달라 멉니다.
      const code = at === 2_099 ? 2_098 : at
      const vector = Float32Array.from({ length: dims }, (_, d) => ((Math.imul(code + 1, 0x9e3779b1) >>> d) & 1) === 1 ? 1 : -1).map((value) => value / Math.sqrt(dims))
      docs.push({ sha256: sha, vectors: [vector] })
    }
    await writeOldVectorFile(join(t.home.root, 'vectors.db'), t.scope.workspaceId, { 'ollama:bge-m3:c800-80': docs })
    await ollama()
    const near = await embedding.nearDuplicates(t.scope, 0.99)
    expect([near.docs, near.capped]).toEqual([2_100, false])
    expect(near.groups.map((group) => group.members.map((member) => member.title).sort())).toContainEqual(['2098.md', '2099.md'])
  }, 120_000)

  it('벡터 파일이 모르는 판이면 빈 결과가 아니라 오류이고, 상태는 답하고, 닫을 수 있습니다', async () => {
    const { id } = await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    await embedding.close()
    const handle = await openVectorFile(join(t.home.root, 'vectors.db'))
    await writeMeta(handle.db, 'schema', '99')
    await handle.close()
    embedding = bench.open()
    await expect(similar(id)).rejects.toMatchObject({ kind: 'conflict' })
    await expect(embedding.nearDuplicates(t.scope, 0.9)).rejects.toMatchObject({ kind: 'conflict' })
    expect(await state()).toMatchObject({ canSearch: true, progress: null })
    expect(await ask()).toBe('finder')
    await expect(embedding.close()).resolves.toBeUndefined()
  })

  it('찾기 일꾼이 답하지 못하면 빈 목록이 아니라 오류입니다', async () => {
    const { id } = await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    await embedding.seek.close()
    await expect(similar(id)).rejects.toMatchObject({ kind: 'internal' })
    await expect(embedding.nearDuplicates(t.scope, 0.9)).rejects.toMatchObject({ kind: 'internal' })
  })
})

describe('상태', () => {
  it('꺼져 있으면 파일을 만들지 않고, 대상과 예상을 셉니다. 읽기는 장부에 아무것도 쓰지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    const off = await state()
    expect(off).toMatchObject({ canSearch: false, switching: null, estimate: { docs: 1, chunks: 1 }, progress: { targetDocs: 1, embeddedDocs: 0, percent: 0, etaSeconds: null } })
    expect(await embedding.sweep(t.scope)).toEqual({ removed: 0 })
    expect(existsSync(join(t.home.root, 'vectors.db'))).toBe(false)
  })

  it('어느 프로젝트에서 보든 작업 공간 전체를 셉니다', async () => {
    const other = await t.seed.project()
    await bench.add('여기.md', '대출 안내')
    await bench.add('저기.md', ' ', { projectId: other.id })
    await ollama()
    await sync()
    expect((await state()).progress).toMatchObject({ targetDocs: 2, embeddedDocs: 1, failedDocs: 1 })
    expect((await embedding.state({ ...t.scope, projectId: other.id })).progress).toMatchObject({ targetDocs: 2, embeddedDocs: 1, failedDocs: 1 })
    expect((await embedding.failures(t.scope, { limit: 20, offset: 0 })).rows.map((row) => row.title)).toEqual(['저기.md'])
  })

  it('안 되는 동안 여러 번 열어도 파일이 자라지 않고, 다시 켠 서버가 같은 까닭과 때를 답합니다', async () => {
    await bench.add('1.md', '대출 안내')
    await ollama()
    bench.answer = () => new Response('{}', { status: 503 })
    await sync()
    const first = await state()
    for (let at = 0; at < 30; at += 1) expect((await state()).vectorBytes).toBe(first.vectorBytes)
    await embedding.close()
    embedding = bench.open()
    const again = await state()
    expect([again.lastError, again.progress?.retryAt]).toEqual([first.lastError, first.progress?.retryAt])
    expect(first.lastError?.code).toBe('busy')
  })
})

describe('잠시 멈춤과 저절로 잇기', () => {
  let resumer: EmbedResumer
  let added: number
  beforeEach(() => {
    added = 0
    resumer = createResumer({
      store: t.store,
      clock: { now: () => bench.now },
      embedding,
      scope: async () => t.scope,
      enqueue: async () => {
        added += 1
        return true
      },
    })
  })
  afterEach(() => resumer.stop())

  it('멈추면 나가는 것이 없고 잇지 않으며, 다시 켠 서버에서도 멈춰 있습니다. 이어 하면 남은 것만 합니다', async () => {
    await bench.add('1.md', '대출 안내')
    await ollama()
    await sync()
    await bench.add('2.md', '반납 안내')
    await embedding.pause(t.scope)
    bench.asked.length = 0
    expect(await sync()).toMatchObject({ embedded: 0, next: 'none' })
    expect(bench.asked).toHaveLength(0)
    await embedding.close()
    embedding = bench.open()
    expect((await state()).paused).toBe(true)
    expect(await embedding.work(t.scope)).toBe('waiting')
    // 멈춘 동안에도 찾을 수 있습니다.
    expect(await ask()).toBe('bge-m3')
    await embedding.resume(t.scope)
    expect(await embedding.work(t.scope)).toBe('now')
    expect((await sync()).embedded).toBe(1)
    await embedding.configure(t.scope, { provider: 'off' })
    await expect(embedding.pause(t.scope)).rejects.toMatchObject({ kind: 'conflict' })
  })

  it('뜰 때 할 일이 없으면 넣지 않고, 글이 생기거나 때가 되면 하나 넣습니다', async () => {
    await bench.add('1.md', '대출 안내')
    await ollama()
    await sync()
    expect(await resumer.tick()).toBe(false)
    await bench.add('2.md', '반납 안내')
    bench.tags = null
    await sync()
    expect(await resumer.tick()).toBe(false)
    bench.now += 31_000
    expect(await resumer.tick()).toBe(true)
    // 기다리는 작업이 있으면 더 넣지 않습니다.
    await t.seed.job({ kind: 'embed_sync', status: 'queued' })
    expect(await resumer.tick()).toBe(false)
    expect(added).toBe(1)
  })

  it('진짜 대기열: 처음 두 번이 503 이어도 저절로 끝나고, 넣은 작업이 끝없이 늘지 않습니다', async () => {
    await bench.add('1.md', '대출 안내')
    // 셀 것이 아닌 자료: 읽지 못한 것과 파일 정보만 있는 그림
    const { revision } = await t.seed.item({ path: '표지.png' })
    await t.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'failed', chars: 0 })
    await ollama()
    const clock = { now: () => bench.now }
    const queue = createJobQueue({ store: t.store, clock, ids: createIdFactory({ now: clock.now }) })
    const handler = withEmbeddingSync({}, { embedding, store: t.store, clock })[EMBED_SYNC_KIND] as JobHandler
    const real = createResumer({
      store: t.store,
      clock,
      embedding,
      scope: async () => t.scope,
      enqueue: async (scope) => (await queue.enqueue(scope, [embedSyncJob(`resume-${bench.now}`, 0)])).status === 'ok',
    })
    let calls = 0
    bench.answer = () => {
      calls += 1
      return calls <= 2 ? new Response('{}', { status: 503 }) : undefined
    }
    for (let at = 0; at < 120; at += 1) {
      await real.tick()
      const leased = await queue.lease(t.scope, { workerId: 'w', executor: 'node', capabilities: [], kinds: [EMBED_SYNC_KIND], limit: 1 })
      for (const job of leased.status === 'ok' ? leased.value : []) {
        const outcome = await handler({ scope: t.scope, workerId: 'w', signal: new AbortController().signal, heartbeat: () => undefined }, job)
        await queue.complete(t.scope, job.id, 'w', outcome)
      }
      bench.now += 30_000
    }
    await real.stop()
    expect((await state()).progress).toMatchObject({ targetDocs: 1, embeddedDocs: 1 })
    expect(await t.store.db.selectFrom('job').select('status').execute()).toEqual([{ status: 'done' }, { status: 'done' }, { status: 'done' }])
  }, 60_000)

  it('멈췄거나 꺼 두었어도 가려진 글은 벡터 파일에서 지웁니다', async () => {
    const { id } = await bench.add('1.md', '대출 안내')
    await bench.add('2.md', longText(3))
    await ollama()
    await sync()
    await embedding.pause(t.scope)
    await resumer.tick()
    await t.store.write(async (trx) => void (await trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', id as never).execute()))
    await embedding.configure(t.scope, { provider: 'off' })
    bench.now += 6 * 60_000
    await resumer.tick()
    expect(await bench.rows('select count(*) as n from vec_doc')).toEqual([{ n: 1 }])
    expect(JSON.stringify(await bench.rows('select preview from vec_chunk'))).not.toContain('대출 안내')
    expect(added).toBe(0)
  })
})

describe('앞말', () => {
  it('글과 찾는 말에 모델의 앞말을 붙여 보냅니다. 붙이지 않고 만든 옛 세트는 붙이지 않고 묻습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama('nomic-embed-text')
    await sync()
    await ask()
    const texts = bench.sent()
    expect(texts.slice(-2)).toEqual(['search_document: 대출 기간 안내', 'search_query: 대출 기간'])
  })

  it('바깥 API 로 만든 옛 파일은 판을 올려도 요청이 없고, 다시 계산을 누른 뒤에만 나갑니다', async () => {
    const { sha } = await bench.add('1.md', '대출 기간 안내')
    const choose = () => embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'nomic-embed-text', apiKey: 'sk-EXAMPLE-1' })
    await choose()
    await embedding.approve(t.scope, 'screen')
    await embedding.close()
    await rm(join(t.home.root, 'vectors.db'), { force: true })
    await writeOldVectorFile(join(t.home.root, 'vectors.db'), t.scope.workspaceId, { 'openai:embed.library.example:nomic-embed-text:c800-80': [{ sha256: sha, vectors: [new Float32Array(32).fill(0.1)] }] })
    embedding = bench.open()
    expect(await embedding.work(t.scope)).toBe('done')
    expect((await sync()).embedded).toBe(0)
    expect(bench.asked).toHaveLength(0)
    expect((await state()).progress).toMatchObject({ embeddedDocs: 1, improvableDocs: 1 })
    // 앞말 없이 만든 벡터이므로 찾는 말에도 붙이지 않습니다.
    await ask()
    expect(bench.sent()).toEqual(['대출 기간'])
    await embedding.refresh(t.scope)
    expect((await sync()).embedded).toBe(1)
    expect(bench.sent().at(-1)).toBe('search_document: 대출 기간 안내')
    expect((await state()).progress?.improvableDocs).toBe(0)
  })
})
