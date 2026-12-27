/**
 * 짧은 글 여럿을 한 요청에 — 나간 것은 기록과 맞고, 묶음이 안 되면 글 하나씩 보내는 길로 갑니다.
 * 임베딩 서버는 가짜 fetch 이고 자료는 지어낸 도서관 글입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createBench, longText, useRemote, type Bench } from './compute.fixture.ts'
import { CHECK_SENTENCE } from './compute.ts'
import type { Embedding } from './service.ts'
import { metaKey, openVectorFile, readMeta, writeMeta } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

let t: TestStore
let bench: Bench
let embedding: Embedding

beforeEach(async () => {
  t = await openTestStore()
  bench = createBench(t as never)
  embedding = bench.open()
})
afterEach(async () => {
  await embedding.close()
  await t.cleanup()
})

const useOllama = async (): Promise<void> => embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
const sync = (budgetMs = 60_000) => embedding.sync(t.scope, { budgetMs })
const progress = async () => (await embedding.state(t.scope)).progress
const name = (index: number): string => `안내/${String(index).padStart(3, '0')}.md`
const fill = async (count: number, over: (index: number) => string = (index) => `대출 안내 ${index}`): Promise<{ id: string; sha: string }[]> => {
  const made = []
  for (let index = 1; index <= count; index += 1) made.push(await bench.add(name(index), over(index)))
  return made
}
/** 요청마다 담긴 조각의 수. 확인 문장은 뺍니다 */
const sizes = (): number[] => bench.asked.filter((call) => !call.texts.some((text) => text.endsWith(CHECK_SENTENCE))).map((call) => call.texts.length)
const refuse = (status: number): Response => new Response('{"error":"x"}', { status })

describe('짧은 글 묶기', () => {
  it('글 마흔 개를 묶음 크기만큼씩 보내고, 벡터는 저마다의 글에 붙습니다', async () => {
    const docs = await fill(40)
    await useOllama()
    expect(await sync()).toMatchObject({ embedded: 40, pending: 0, stopped: null })
    expect(sizes()).toEqual([16, 16, 8])
    const rows = await bench.rows<{ sha256: string; preview: string }>('select d.sha256, c.preview from vec_chunk c join vec_doc d on d.id = c.doc_id')
    expect(rows.map((row) => `${row.sha256} ${row.preview}`).sort()).toEqual(docs.map((doc, index) => `${doc.sha} 대출 안내 ${index + 1}`).sort())
    const query = await embedding.queryVector(t.scope, '대출 안내 23', 'screen')
    expect(query.ok && (await embedding.seek.search(t.scope, query, { limit: 1 }))).toMatchObject({ ok: true, hits: [{ title: '023.md' }] })
  })

  it('묶음에 다 들어가지 않는 글은 쪼개 섞지 않고 따로 보냅니다', async () => {
    await bench.add('가.md', '연체료 안내')
    await bench.add('나.md', '예약 안내')
    const long = await bench.add('다 긴 글.md', longText(20))
    await bench.add('라.md', '반납 안내')
    await useOllama()
    expect(await sync()).toMatchObject({ embedded: 4, pending: 0 })
    expect(sizes()).toEqual([2, 16, 4, 1])
    expect(await bench.rows(`select chunks from vec_doc where sha256 = '${long.sha}'`)).toEqual([{ chunks: 20 }])
  })

  it('바깥으로 나가면 요청 하나에 기록 한 줄이고, 든 자료가 모두 적힙니다', async () => {
    const docs = await fill(70)
    await useRemote(embedding, t.scope)
    await sync()
    const rows = (await bench.gate.list(t.scope, { limit: 200 })).rows.filter((row) => row.action === 'embed')
    expect(rows).toHaveLength(bench.asked.length)
    expect(rows.reduce((sum, row) => sum + row.chars, 0)).toBe(bench.sent().join('').length)
    expect(rows.flatMap((row) => row.itemIds).sort()).toEqual(docs.map((doc) => doc.id).sort())
    expect(rows.map((row) => row.summary)).toContain('벡터 계산: 001.md 등 글 32개 (조각 32개)')
  })
})

describe('못 담은 글', () => {
  it('자리가 모자라 못 담은 짧은 글은 다음 묶음의 첫 글이 됩니다', async () => {
    for (const [index, count] of [9, 9, 5, 9].entries()) await bench.add(`${index}.md`, longText(count))
    await useOllama()
    expect(await sync()).toMatchObject({ embedded: 4, pending: 0 })
    expect(sizes()).toEqual([9, 14, 9])
  })
})

describe('기록에 남는 자료 번호', () => {
  it('사본이 많아 자료가 쉰을 넘으면 묶음을 나눕니다(기록에는 번호가 쉰 개까지만 남습니다)', async () => {
    const all: string[] = []
    for (let index = 1; index <= 3; index += 1) {
      const text = `대출 안내 ${index}`
      all.push((await bench.add(`${index}.md`, text, { content: text })).id)
      for (let copy = 1; copy < 20; copy += 1) all.push((await t.seed.item({ path: `사본${copy}/${index}.md`, content: text } as never)).item.id)
    }
    await useRemote(embedding, t.scope)
    await sync()
    const rows = (await bench.gate.list(t.scope, { limit: 200 })).rows.filter((row) => row.action === 'embed')
    expect(rows.map((row) => row.itemCount).sort()).toEqual([20, 40])
    expect(rows.flatMap((row) => row.itemIds).sort()).toEqual(all.sort())
  })
})

describe('묶음이 안 될 때', () => {
  it('글 하나가 거절되면 그 묶음만 하나씩 보내고, 다음 묶음은 다시 묶습니다', async () => {
    await fill(32, (index) => (index === 3 ? '깨진 글' : `대출 안내 ${index}`))
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨진')) ? refuse(400) : undefined)
    expect(await sync()).toMatchObject({ embedded: 31, pending: 0 })
    expect(await progress()).toMatchObject({ embeddedDocs: 31, failedDocs: 1 })
    expect(sizes()).toEqual([16, ...Array.from({ length: 16 }, () => 1), 16])
  })

  it('5xx 는 그 자리에서 나눠 보내지 않고 물러나며, 다음 차례에 하나씩 보내 막는 글을 가려냅니다', async () => {
    await fill(6, (index) => (index === 4 ? '막는 글' : `대출 안내 ${index}`))
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('막는')) ? refuse(503) : undefined)
    expect(await sync()).toMatchObject({ embedded: 0 })
    expect(sizes()).toEqual([6])
    for (let turn = 0; turn < 4; turn += 1) {
      bench.now += 2 * 60 * 60_000
      await sync()
    }
    expect(await progress()).toMatchObject({ embeddedDocs: 5, failedDocs: 1, pendingDocs: 0 })
  })

  it('묶음을 보내다 일꾼이 죽었으면 다음 차례에는 하나씩 보냅니다. 묶음의 어느 글 탓인지 모르기 때문입니다', async () => {
    const docs = await fill(5)
    await useOllama()
    const handle = await openVectorFile(vectorDbPath(t.home))
    try {
      // 보내는 동안에는 묶음의 첫 글이 '하는 중'으로 적혀 있습니다.
      let during: string | null = null
      bench.answer = async (call) => {
        if (call.texts.length === 1) return undefined
        during ??= await readMeta(handle.db, metaKey.trying(t.scope.workspaceId))
        return refuse(503)
      }
      await sync()
      expect(during).toBe(`${docs[0]?.sha},1`)
      // 죽었으면 그 표시가 그대로 남습니다.
      await writeMeta(handle.db, metaKey.trying(t.scope.workspaceId), during)
      await writeMeta(handle.db, metaKey.stall(t.scope.workspaceId), null)
    } finally {
      await handle.close()
    }
    bench.answer = null
    bench.asked.length = 0
    bench.now += 60 * 60_000
    expect(await sync()).toMatchObject({ embedded: 5, pending: 0 })
    expect(sizes()).toEqual([1, 1, 1, 1, 1])
  })

  it('그새 가려진 자료가 묶음에 있으면 그 글만 보내지 않습니다', async () => {
    const docs = await fill(4)
    await useRemote(embedding, t.scope)
    const hidden = docs[1] as { id: string }
    const release = bench.gate.release.bind(bench.gate)
    let first = true
    bench.gate.release = async (scope, envelope) => {
      if (first && envelope.action === 'embed') {
        first = false
        await t.store.write(async (trx) => {
          await trx.updateTable('item').set({ secret_suspect: 1 } as never).where('id', '=', hidden.id as never).execute()
        })
      }
      return release(scope, envelope)
    }
    await sync()
    expect(bench.sent().some((text) => text.includes('대출 안내 2'))).toBe(false)
    expect(bench.sent().filter((text) => text.includes('대출 안내'))).toHaveLength(3)
  })
})
