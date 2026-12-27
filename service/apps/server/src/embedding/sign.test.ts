/**
 * 글이 거의 같은 문서 — 서명의 어림과, 시작에서 묶음까지. 임베딩은 꺼진 채이고 네트워크에 나가지 않습니다. 자료는 지어낸 도서관 글입니다.
 */
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { JobHandler, LeasedJob } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createBench, type Bench } from './compute.fixture.ts'
import { BAND_DOCS, groupSignatures, SIG_SLOTS } from './finder-core.ts'
import { createEmbeddingMore, type EmbeddingMore } from './more.ts'
import type { Embedding } from './service.ts'
import { signatureOf } from './sign.ts'
import { TEXT_SIG_KIND, withTextSigning } from './sign-step.ts'
import { vectorDbPath } from './vector-store.ts'

const breathe = async (): Promise<void> => undefined
/** from 번째부터 count 문장. 문장마다 다릅니다 */
const lines = (count: number, from = 0): string => Array.from({ length: count }, (_, i) => `${(from + i) * 7919}번 서가의 책은 ${(from + i) * 31 + 7}일 안에 돌려줍니다.`).join('\n')

const shinglesOf = (text: string): Set<string> => {
  const plain = text.toLowerCase().replace(/\s+/g, ' ').trim()
  return new Set(Array.from({ length: plain.length - 4 }, (_, i) => plain.slice(i, i + 5)))
}
function overlap(a: string, b: string): number {
  const [x, y] = [shinglesOf(a), shinglesOf(b)]
  const both = [...x].filter((one) => y.has(one)).length
  return both / (x.size + y.size - both)
}
const sameSlots = (a: Uint32Array, b: Uint32Array): number => a.filter((value, i) => value === b[i]).length / SIG_SLOTS

describe('서명', () => {
  it('같은 칸의 비율이 실제로 겹친 정도와 비슷합니다', () => {
    const errors: number[] = []
    for (let shift = 0; shift <= 60; shift += 2) {
      const [a, b] = [lines(60), lines(60, shift)]
      errors.push(sameSlots(signatureOf(a) as Uint32Array, signatureOf(b) as Uint32Array) - overlap(a, b))
    }
    // 128칸의 표준오차는 0.044 까지입니다.
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.15)
    expect(Math.abs(errors.reduce((sum, one) => sum + one, 0) / errors.length)).toBeLessThan(0.04)
  })

  it('빈칸과 대소문자만 다르면 같고, 200자보다 짧으면 견주지 않습니다', () => {
    const text = `Loan API 안내\n${lines(20)}`
    expect(signatureOf(text)).toEqual(signatureOf(`  ${text.toUpperCase().replaceAll('\n', ' \r\n\n')} `))
    expect([signatureOf('가'.repeat(199)), signatureOf(`${'가'.repeat(199)}${' '.repeat(50)}`)]).toEqual([null, null])
    expect(signatureOf('가'.repeat(200))).not.toBeNull()
  })

  it('한 띠에 너무 많이 모이면 거기서는 짝을 찾지 않고 알립니다', async () => {
    const sig = signatureOf(lines(20)) as Uint32Array
    const copies = (count: number): Uint32Array => Uint32Array.from({ length: count * SIG_SLOTS }, (_, i) => sig[i % SIG_SLOTS] as number)
    expect(await groupSignatures(copies(BAND_DOCS), 0.8, breathe)).toMatchObject({ capped: false, groups: [{ min: 1, max: 1, members: { length: BAND_DOCS } }] })
    expect(await groupSignatures(copies(BAND_DOCS + 1), 0.8, breathe)).toEqual({ capped: true, groups: [] })
    expect(await groupSignatures(new Uint32Array(0), 0.8, breathe)).toEqual({ capped: false, groups: [] })
  })
})

it('조금씩 고친 판이 이어진 묶음은 가장 먼 짝의 겹침을 적습니다', async () => {
  const versions = Array.from({ length: 8 }, (_, i) => signatureOf(lines(60, i * 4)) as Uint32Array)
  const sigs = new Uint32Array(versions.length * SIG_SLOTS)
  versions.forEach((sig, i) => sigs.set(sig, i * SIG_SLOTS))
  const { groups } = await groupSignatures(sigs, 0.7, breathe)
  const [group] = groups
  expect((group?.members.length ?? 0) >= 3).toBe(true)
  const members = group?.members ?? []
  const scores = members.flatMap((a, i) => members.slice(i + 1).map((b) => sameSlots(versions[a] as Uint32Array, versions[b] as Uint32Array)))
  expect([group?.min, group?.max]).toEqual([Math.min(...scores), Math.max(...scores)])
  expect(group?.min).toBeLessThan(0.7)
})

describe('시작에서 묶음까지', () => {
  let t: TestStore
  let bench: Bench
  let embedding: Embedding
  let more: EmbeddingMore

  beforeEach(async () => {
    t = await openTestStore()
    bench = createBench(t as never)
    embedding = bench.open()
    more = createEmbeddingMore({ store: t.store, clock: t.clock, embedding })
  })
  afterEach(async () => {
    await embedding.close()
    await t.cleanup()
  })

  const titles = async (): Promise<string[][]> => (await more.nearText(t.scope)).groups.map((group) => group.members.map((one) => one.title).sort())
  const context = () => ({ scope: t.scope, workerId: 'worker-test', signal: new AbortController().signal, heartbeat: () => undefined })
  const job = (payload: LeasedJob['payload']): LeasedJob => ({ id: 'job_1', kind: 'x', payload, batchId: null, attempt: 1, maxAttempts: 1, timeoutMs: 1, leaseExpiresAt: 0 }) as unknown as LeasedJob

  it('시작하기 전에는 0/n 이고 파일을 만들지 않습니다. 서명한 만큼 준비가 늘고, 볼 수 있는 글만 묶습니다', async () => {
    await bench.add('대출 규칙.md', lines(60))
    await bench.add('대출 규칙 고침.md', `${lines(60)}\n덧붙인 한 줄입니다.`)
    await bench.add('행사 안내.md', lines(60, 500))
    await bench.add('메모.md', '짧은 글')
    await bench.add('메모 2.md', '짧은 글!')
    await bench.add('가린 규칙.md', `${lines(60)}\n가린 글입니다.`, { secretSuspect: true })
    expect(await more.nearText(t.scope)).toMatchObject({ ready: 0, total: 5, pendingDocs: 5, running: false, groups: [], model: null })
    expect([existsSync(vectorDbPath(t.home)), await embedding.signer.started(t.scope)]).toEqual([false, false])

    expect(await embedding.signer.sign(t.scope, { budgetMs: 60_000 })).toEqual({ signed: 5, unreadable: 0, left: 0 })
    const found = await more.nearText(t.scope)
    expect(found).toMatchObject({ ready: 5, total: 5, pendingDocs: 0, docs: 3, capped: false })
    expect(await titles()).toEqual([['대출 규칙 고침.md', '대출 규칙.md']])
    expect(found.groups[0]?.similarity.min).toBeGreaterThan(0.9)
    expect(await embedding.isOn(t.scope)).toBe(false)
    expect(bench.asked).toEqual([])
  })

  it('다시 읽어 글자 수가 달라진 글은 새로 서명할 때까지 준비된 것이 아닙니다. 읽지 못한 글도 준비로 세지 않습니다', async () => {
    const a = await bench.add('대출 규칙.md', lines(60))
    await bench.add('대출 규칙 고침.md', `${lines(60)}\n덧붙인 한 줄입니다.`)
    await bench.add('사라진 글.md', null)
    expect(await embedding.signer.sign(t.scope, { budgetMs: 60_000 })).toEqual({ signed: 2, unreadable: 1, left: 0 })
    expect(await more.nearText(t.scope)).toMatchObject({ ready: 2, total: 3 })
    const text = lines(60, 900)
    bench.texts.set(a.sha, `${text} `)
    await t.store.write(async (trx) => trx.updateTable('derivation').set({ chars: text.length + 1 }).where('input_key', '=', a.sha).execute())
    expect(await more.nearText(t.scope)).toMatchObject({ ready: 1, groups: [] })
    expect(await embedding.signer.sign(t.scope, { budgetMs: 60_000 })).toMatchObject({ signed: 1 })
    expect(await more.nearText(t.scope)).toMatchObject({ ready: 2, groups: [] })
  })

  it('화면에 보이는 글자 수(빈칸을 세지 않음)가 200자보다 짧은 글은 견주지 않습니다', async () => {
    const text = lines(9)
    for (const [name, chars] of [['대출 규칙', 199], ['반납 규칙', 200]] as const) {
      for (const mark of ['', '!']) {
        const { sha } = await bench.add(`${name}${mark}.md`, `${name} ${text}${mark}`)
        await t.store.write(async (trx) => trx.updateTable('derivation').set({ chars }).where('input_key', '=', sha).execute())
      }
    }
    await embedding.signer.sign(t.scope, { budgetMs: 60_000 })
    expect(await more.nearText(t.scope)).toMatchObject({ ready: 4, total: 4, docs: 2 })
    expect(await titles()).toEqual([['반납 규칙!.md', '반납 규칙.md']])
  })

  it('묶음이 닫히면 시작한 적이 있을 때만 새 글을 잇고, 시간이 모자라면 다음 차례로 넘깁니다', async () => {
    await bench.add('대출 규칙.md', lines(60))
    let closed = true
    const finish: JobHandler = async () => ({ status: 'done', result: { closed } })
    const handlers = withTextSigning({ finish_batch: finish }, { signer: embedding.signer })
    const finishBatch = async () => (handlers.finish_batch as JobHandler)(context(), job({ batchId: 'bat_1' }))
    expect(await finishBatch()).toEqual({ status: 'done', result: { closed: true } })
    expect(existsSync(vectorDbPath(t.home))).toBe(false)

    expect(await (handlers[TEXT_SIG_KIND] as JobHandler)(context(), job({ seed: 's', round: 0 }))).toEqual({ status: 'done', result: { signed: 1, unreadable: 0, left: 0 }, next: [] })
    expect(await finishBatch()).toMatchObject({ next: [{ kind: TEXT_SIG_KIND, payload: { seed: 'bat_1', round: 0 } }] })
    closed = false
    expect(await finishBatch()).toEqual({ status: 'done', result: { closed: false } })

    const round = async (result: { signed: number; unreadable: number; left: number }) =>
      (withTextSigning({}, { signer: { started: async () => true, sign: async () => result } })[TEXT_SIG_KIND] as JobHandler)(context(), job({ seed: 's', round: 3 }))
    expect(await round({ signed: 5, unreadable: 0, left: 2 })).toMatchObject({ next: [{ payload: { seed: 's', round: 4 } }] })
    // 하나도 적지 못했으면 잇지 않습니다.
    expect(await round({ signed: 0, unreadable: 5, left: 2 })).toMatchObject({ next: [] })
  })
})
