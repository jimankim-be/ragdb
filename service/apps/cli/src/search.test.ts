/** 명령줄의 찾는 말이 바깥 API 로 나가는 조건 — 임베딩 서버는 가짜 fetch 이고 네트워크에 나가지 않습니다. 자료는 지어낸 도서관 글입니다 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Closeable, SearchIndex } from '@ragdb/core'
import { createSearchIndex } from '@ragdb/search'
import type { Services } from '@ragdb/server'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { createFakeExtractor } from '../../../packages/search/src/testing.ts'
import { createBench, useRemote, type Bench } from '../../server/src/embedding/compute.fixture.ts'
import { createEmbedderPort } from '../../server/src/embedding/port.ts'
import type { Embedding } from '../../server/src/embedding/service.ts'
import { projectScopeOf, runEval, runSearch } from './search.ts'

let t: TestStore
let bench: Bench
let index: SearchIndex & Closeable
let embedding: Embedding
let services: Services
let out: string[]
let err: string[]
const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) }

beforeEach(async () => {
  out = []
  err = []
  t = await openTestStore()
  const extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  bench = createBench(t as never)
  embedding = bench.open({ extractor })
  services = { store: t.store, search: index, embedder: createEmbedderPort(embedding) } as unknown as Services
  const text = '반납일을 넘기면 하루에 100원입니다.'
  const { revision } = await t.seed.item({ path: 'docs/연체 안내.md', content: text })
  await extractor.put(t.scope, revision.sha256, text)
  await index.indexRevision(t.scope, revision.id)
})
afterEach(async () => {
  await embedding.close()
  await index.close()
  await t.cleanup()
})

it('화면까지만 승인했으면 찾는 말을 보내지 않고 까닭을 적습니다. 넓게 승인하면 보내고, 품질 재기는 --yes 가 있어야 보냅니다', async () => {
  await useRemote(embedding, t.scope)
  await embedding.sync(t.scope, { budgetMs: 60_000 })
  const file = join(t.home.root, 'questions.jsonl')
  writeFileSync(file, '{"q":"반납일","want":["연체 안내.md"]}\n')
  const before = bench.asked.length
  const search = () => runSearch(io, services, t.scope, { q: '반납일', limit: 20, mode: undefined, filter: undefined })

  expect(await search()).toMatchObject({ status: 'ok' })
  expect(err).toEqual(["내 Claude 와 명령줄에서 찾는 말을 보내도 되는지 승인하지 않아 낱말로만 찾았습니다. 설정의 '뜻으로 찾기'에서 승인할 수 있습니다."])
  expect(out[0]).toBe("'반납일' — 1건")
  // 나갈 것이 없으면 묻지 않고 낱말만 잽니다.
  expect(await runEval(io, services, t.scope, { file, yes: false })).toBe(true)
  expect(out.join('\n')).toContain('승인하지 않아 재지 못했습니다.')
  expect(bench.asked.length).toBe(before)

  await embedding.approve(t.scope, 'everywhere')
  err.length = 0
  out.length = 0
  await search()
  expect([err, out[0], bench.asked.length]).toEqual([[], "'반납일' — 1건 (뜻으로 견준 글 1/1)", before + 1])
  expect(await runEval(io, services, t.scope, { file, yes: false })).toBe(false)
  expect([err, bench.asked.length]).toEqual([['질문 1개가 embed.library.example 로 나갑니다. 보내려면 --yes 를 붙입니다.'], before + 1])
  expect(await runEval(io, services, t.scope, { file, yes: true })).toBe(true)
  expect(bench.asked.length).toBe(before + 2)
})

it('섞어 찾기는 같은 글을 한 줄로 합치고, 몇 개 더 있는지 적습니다', async () => {
  await t.seed.item({ path: 'docs/사본/연체 안내.md', content: '반납일을 넘기면 하루에 100원입니다.' })
  await embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
  await embedding.sync(t.scope, { budgetMs: 60_000 })
  await runSearch(io, services, t.scope, { q: '반납일', limit: 20, mode: undefined, filter: undefined })
  expect(out[0]).toContain('1건')
  expect(out[1]).toMatch(/연체 안내\.md {2}\[낱말\+뜻\] {2}같은 글 1개 더$/)
})

it('이름이 같은 프로젝트가 둘이면 고르지 않고 ID 를 알립니다', async () => {
  const ids = [(await t.seed.project({ name: '대출 관리' })).id, (await t.seed.project({ name: '대출 관리' })).id]
  const found = await projectScopeOf(services, t.scope, '대출 관리')
  expect(found.status).toBe('failed')
  if (found.status === 'failed') for (const id of ids) expect(found.error.message).toContain(id)
  expect(await projectScopeOf(services, t.scope, ids[1])).toMatchObject({ status: 'ok', value: { projectId: ids[1] } })
  expect(await projectScopeOf(services, t.scope, undefined)).toEqual({ status: 'ok', value: t.scope })
})
