/** 품질 재기 — 답의 자리는 지어낸 벡터로 정해 두고 셈이 맞는지 봅니다. 임베딩 서버는 가짜 fetch 입니다 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Closeable, SearchIndex } from '@ragdb/core'
import { createSearchIndex } from '@ragdb/search'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { createFakeExtractor, type FakeExtractor } from '../../../../packages/search/src/testing.ts'
import type { BlendDeps } from './blend.ts'
import { createBench, useRemote, type Bench } from './compute.fixture.ts'
import { evalLines, evaluateSearch, parseQuestions } from './evaluate.ts'
import type { Embedding } from './service.ts'

let t: TestStore
let bench: Bench
let index: SearchIndex & Closeable
let extractor: FakeExtractor
let embedding: Embedding
let deps: BlendDeps

beforeEach(async () => {
  t = await openTestStore()
  extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  bench = createBench(t as never)
  // '늦'은 첫째 글이 가장 가깝고 둘째 글이 다음입니다.
  bench.vectorOf = (text) => (/늦/.test(text) ? [1, 0, 0] : /100원/.test(text) ? [0.9, 0.4, 0] : /예약/.test(text) ? [0.6, 0.8, 0] : [0, 0, 1])
  embedding = bench.open({ extractor })
  deps = { store: t.store, index, embedding }
  for (const [path, text] of [['규정/연체 안내.md', '하루에 100원입니다.'], ['사본/연체 안내.md', '하루에 100원입니다.'], ['규정/예약 규칙.md', '예약은 세 권까지입니다.'], ['시설/주차장.md', '주차장은 두 시간까지 무료입니다.']] as const) {
    const { revision } = await t.seed.item({ path, content: text })
    await extractor.put(t.scope, revision.sha256, text)
    await index.indexRevision(t.scope, revision.id)
  }
})
afterEach(async () => {
  await embedding.close()
  await index.close()
  await t.cleanup()
})

const QUESTIONS = parseQuestions(
  ['{"q":"늦으면?","want":["규정/연체 안내.md"]}', '{"q":"늦으면 다음은?","want":["예약 규칙.md"]}', '', '{"q":"주차장 무료","want":["시설\\\\주차장.md"]}', '{"q":"없는 글","want":["체 안내.md"]}'].join('\r\n'),
)

describe('재기', () => {
  it('방식마다 맞은 비율 · MRR · 놓친 질문을 내고, 답이 없는 질문은 따로 셉니다', async () => {
    await embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
    await embedding.sync(t.scope, { budgetMs: 60_000 })
    const before = bench.asked.length
    const report = await evaluateSearch(deps, t.scope, QUESTIONS, 'cli')
    expect(report).toMatchObject({ asked: 3, absent: ['없는 글'], coverage: { ready: 3, total: 3 } })
    const [words, meaning, hybrid] = report.scores
    expect(words).toMatchObject({ mode: 'words', unmeasured: null, hitAt: { 1: 1 / 3, 3: 1 / 3, 10: 1 / 3 }, missed: ['늦으면?', '늦으면 다음은?'] })
    expect(meaning).toMatchObject({ mode: 'meaning', unmeasured: null, hitAt: { 1: 2 / 3, 3: 1, 10: 1 }, missed: [] })
    expect(meaning?.mrr).toBeCloseTo((1 + 0.5 + 1) / 3, 10)
    expect(hybrid).toMatchObject({ mode: 'hybrid', unmeasured: null, hitAt: { 3: 1 } })
    // 찾는 말은 질문마다 한 번만 계산합니다.
    expect(bench.asked.length - before).toBe(3)
    const lines = evalLines(report, 'Ollama').join('\n')
    expect(lines).toContain('질문 3개 · 뜻으로 견준 글 3/3')
    expect(lines).toMatch(/뜻: 맞음 @1 67% · @3 100% · @10 100% · MRR 0\.83 · \d+ms/)
    expect(lines).toContain('답으로 적은 자료가 없어 재지 않은 질문 1개\n  없는 글')
  })

  it('뜻으로 찾지 못하면 낱말의 점수를 뜻의 점수로 적지 않고 까닭을 적습니다', async () => {
    const off = await evaluateSearch(deps, t.scope, QUESTIONS, 'cli')
    expect(off.scores.map((one) => one.unmeasured)).toEqual([null, 'off', 'off'])
    expect(off.coverage).toBeNull()
    expect(evalLines(off, '').join('\n')).toContain('섞어서: 뜻으로 찾기가 꺼져 있어 재지 못했습니다.')

    await useRemote(embedding, t.scope)
    await embedding.sync(t.scope, { budgetMs: 60_000 })
    const before = bench.asked.length
    expect((await evaluateSearch(deps, t.scope, QUESTIONS, 'cli')).scores.map((one) => one.unmeasured)).toEqual([null, 'needs-query-approval', 'needs-query-approval'])
    expect(bench.asked.length).toBe(before)
  })
})

it('질문 파일이 틀리면 몇 번째 줄인지 알립니다', () => {
  for (const [text, why] of [['{"q":"가","want":["a.md"]}\n{', '2번째 줄: JSON'], ['{"q":"","want":["a.md"]}', '1번째 줄: q'], ['{"q":"가","want":[]}', '1번째 줄: want'], ['null', '1번째 줄: q'], ['\n', '질문이 없습니다']] as const) expect(() => parseQuestions(text)).toThrow(why)
})
