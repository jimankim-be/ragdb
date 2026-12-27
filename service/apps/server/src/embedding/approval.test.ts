/**
 * 찾는 말의 승인 범위 — 바깥 API 면 내 Claude 와 명령줄의 찾는 말은 거기까지 밝힌 승인이 있어야 나갑니다.
 * 임베딩 서버는 가짜 fetch 이고 자료는 지어낸 도서관 글입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createBench, REMOTE, useRemote, type Bench } from './compute.fixture.ts'
import { fallbackText } from './fallback-text.ts'
import type { Embedding } from './service.ts'

let t: TestStore
let bench: Bench
let embedding: Embedding

beforeEach(async () => {
  t = await openTestStore()
  bench = createBench(t as never)
  embedding = bench.open()
  await bench.add('안내/연체 안내.md', '반납일을 넘기면 하루에 100원입니다.')
})
afterEach(async () => {
  await embedding.close()
  await t.cleanup()
})

const approvals = async () => {
  const { approved, queryApproval } = await embedding.state(t.scope)
  return [approved, queryApproval, (await embedding.approval(t.scope)).queryApproval]
}
const summaries = async (): Promise<string[]> => (await bench.gate.list(t.scope)).rows.filter((row) => row.action === 'embed-query').map((row) => row.summary)

describe('바깥 API', () => {
  it('화면까지만 승인했으면 화면의 찾는 말만 나가고, 내 Claude 와 명령줄의 것은 요청도 기록도 없습니다', async () => {
    await useRemote(embedding, t.scope)
    await embedding.sync(t.scope, { budgetMs: 60_000 })
    expect(await approvals()).toEqual([true, 'screen', 'screen'])
    const before = bench.asked.length
    for (const from of ['mcp', 'cli'] as const) expect(await embedding.queryVector(t.scope, '책을 늦게 돌려주면', from)).toEqual({ ok: false, reason: 'needs-query-approval' })
    expect([bench.asked.length, await summaries()]).toEqual([before, []])
    expect(await embedding.queryVector(t.scope, '연체료', 'screen')).toMatchObject({ ok: true })
    expect(bench.asked.length).toBe(before + 1)
  })

  it('넓게 다시 승인하면 셋 다 나가고 어디서 찾았는지 기록에 남습니다. 만든 벡터는 그대로이고, 모델이 바뀌면 승인이 풀립니다', async () => {
    await useRemote(embedding, t.scope)
    await embedding.sync(t.scope, { budgetMs: 60_000 })
    const before = bench.asked.length
    await embedding.approve(t.scope, 'everywhere')
    expect(await approvals()).toEqual([true, 'everywhere', 'everywhere'])
    expect(await embedding.sync(t.scope, { budgetMs: 60_000 })).toMatchObject({ embedded: 0, pending: 0 })
    expect(bench.asked.length).toBe(before)
    for (const from of ['screen', 'mcp', 'cli'] as const) expect(await embedding.queryVector(t.scope, '연체료', from)).toMatchObject({ ok: true })
    expect((await summaries()).sort()).toEqual(['내 Claude 에서 뜻으로 찾기: 찾는 말(3자)', '뜻으로 찾기: 찾는 말(3자)', '명령줄에서 뜻으로 찾기: 찾는 말(3자)'].sort())
    // 같은 설정을 다시 저장하면 남고, 대상이 바뀌면 풀립니다.
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: REMOTE, model: 'embed-small' })
    expect(await approvals()).toEqual([true, 'everywhere', 'everywhere'])
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: REMOTE, model: 'embed-large' })
    expect(await approvals()).toEqual([false, null, null])
    expect(await embedding.queryVector(t.scope, '연체료', 'mcp')).toMatchObject({ ok: false })
  })
})

it('이 PC의 모델이면 승인과 상관없이 어디서든 찾습니다', async () => {
  await embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
  await embedding.sync(t.scope, { budgetMs: 60_000 })
  expect(await approvals()).toEqual([false, null, null])
  for (const from of ['screen', 'mcp', 'cli'] as const) expect(await embedding.queryVector(t.scope, '연체료', from)).toMatchObject({ ok: true })
  expect(await embedding.place(t.scope)).toBe('Ollama')
})

it('꺼 두어도 만들어 둔 것의 수를 알립니다. 같은 모델로 다시 켜면 계산할 것이 없습니다', async () => {
  await embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
  await embedding.sync(t.scope, { budgetMs: 60_000 })
  await embedding.configure(t.scope, { provider: 'off' })
  expect((await embedding.state(t.scope)).progress).toMatchObject({ embeddedDocs: 1, pendingDocs: 0 })
  await embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' })
  expect((await embedding.state(t.scope)).progress).toMatchObject({ embeddedDocs: 1, pendingDocs: 0 })
})

it('승인 본문에 범위가 없으면 화면까지입니다', () => {
  expect(v1.EmbeddingApproveBody.parse({})).toEqual({ queries: 'screen' })
})

it('물러난 까닭마다 한 줄이 있습니다', () => {
  const lines = v1.FALLBACK_REASONS.map((reason) => fallbackText(reason, 'embed.library.example'))
  expect(new Set(lines).size).toBe(lines.length)
  for (const line of lines) expect(line).toMatch(/낱말로만 찾았습니다\./)
  expect(fallbackText('unreachable', 'Ollama')).toBe('Ollama 에 연결되지 않아 낱말로만 찾았습니다.')
})
