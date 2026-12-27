/**
 * 벡터 계산 한 차례 — 문제 글 하나가 나머지를 막지 않고, 보낸 것은 기록과 맞고, 끊겨도 이어받습니다.
 * 임베딩 서버는 가짜 fetch 이고 자료는 지어낸 도서관 글입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createBench, longText, OLLAMA, useRemote, type Bench } from './compute.fixture.ts'
import type { Embedding } from './service.ts'

const CHECK = '도서관은 아홉 시에 문을 엽니다'
let t: TestStore
let bench: Bench
let embedding: Embedding
const opened: Embedding[] = []

beforeEach(async () => {
  t = await openTestStore()
  bench = createBench(t as never)
  embedding = open()
})
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close()
  await t.cleanup()
})

function open(more: Parameters<Bench['open']>[0] = {}): Embedding {
  const one = bench.open(more)
  opened.push(one)
  return one
}

const useOllama = async (model = 'bge-m3'): Promise<void> => embedding.configure(t.scope, { provider: 'ollama', model })
const sync = (budgetMs = 60_000, one = embedding) => one.sync(t.scope, { budgetMs })
const progress = async () => (await embedding.state(t.scope)).progress
const refuse = (status: number, body: unknown = { error: 'x' }, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers })
const chunksOf = async (sha: string): Promise<number> => (await bench.rows<{ chunks: number }>(`select chunks from vec_doc where sha256 = '${sha}'`))[0]?.chunks ?? 0
/** 확인 문장은 빼고, 보낸 글 */
const sentTexts = (): string[] => bench.sent().filter((text) => !text.endsWith(CHECK))

describe('문제 글을 가르기', () => {
  it('열 글 가운데 셋째가 늘 400 이어도 아홉이 되고, 하나는 못 만든 글에 있습니다', async () => {
    for (let index = 1; index <= 10; index += 1) await bench.add(`안내/${String(index).padStart(2, '0')}.md`, index === 3 ? '깨진 글' : `대출 안내 ${index}`)
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨진')) ? refuse(400) : undefined)
    expect(await sync()).toMatchObject({ embedded: 9, pending: 0, stopped: null })
    expect(await progress()).toMatchObject({ targetDocs: 10, embeddedDocs: 9, pendingDocs: 0, failedDocs: 1, percent: 100 })
    const failures = await embedding.failures(t.scope, { limit: 20, offset: 0 })
    expect(failures).toMatchObject({ total: 1, rows: [{ title: '03.md', reason: 'rejected', code: 'input', copies: 0, retryAt: null }] })
    // 다시 돌려도 그 글을 또 보내지 않습니다.
    const before = bench.asked.length
    await sync()
    expect(bench.asked.length).toBe(before)
  })

  it('100조각 가운데 6개가 늘 400 이면 94조각이 남고, 다시 해 보기 뒤에 100조각이 됩니다', async () => {
    const { sha } = await bench.add('규정/긴 규칙.md', longText(100, (index) => (index % 17 === 5 ? '깨짐' : '')))
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? refuse(500) : undefined)
    await sync()
    expect(await chunksOf(sha)).toBe(94)
    expect(await progress()).toMatchObject({ embeddedDocs: 1, failedDocs: 0, skippedDocs: 1 })
    bench.answer = null
    await embedding.retry(t.scope)
    expect(await embedding.work(t.scope)).toBe('now')
    // 새것으로 바꿀 때까지 옛 벡터가 남습니다.
    expect(await chunksOf(sha)).toBe(94)
    await sync()
    expect(await chunksOf(sha)).toBe(100)
    expect(await progress()).toMatchObject({ embeddedDocs: 1, skippedDocs: 0 })
    expect(await embedding.work(t.scope)).toBe('done')
  })

  it.each([
    ['개수가 모자란 답', (texts: string[]) => Response.json({ embeddings: texts.slice(1).map(() => [1, 0]) })],
    ['숫자가 아닌 값', (texts: string[]) => Response.json({ embeddings: texts.map(() => [1, null]) })],
    ['차원이 바뀐 답', (texts: string[]) => Response.json({ embeddings: texts.map(() => [1, 0]) })],
    ['JSON 이 아닌 답', () => new Response('<html>')],
  ])('%s 은 저장하지 않고 그 조각만 뺍니다', async (_name, answer) => {
    const { sha } = await bench.add('규정/규칙.md', longText(10, (index) => (index === 4 ? '깨짐' : '')))
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? answer(call.texts) : undefined)
    await sync()
    expect(await chunksOf(sha)).toBe(9)
    expect(await bench.rows('select distinct length(vector) as bytes from vec_chunk')).toEqual([{ bytes: 128 }])
  })

  it('확인 문장까지 안 되면 글을 탓하지 않고 나중에 다시 하며, 차례 셋에 잇달으면 모델을 바꾸라고 알립니다', async () => {
    await bench.add('안내.md', '대출 안내')
    await useOllama()
    bench.answer = () => refuse(400)
    for (const code of ['input', 'input', 'model-unfit']) {
      expect((await sync()).next).toBe('none')
      const state = await embedding.state(t.scope)
      expect([state.lastError?.code, state.progress?.failedDocs, state.progress?.pendingDocs]).toEqual([code, 0, 1])
      expect(state.progress?.retryAt === null).toBe(code === 'model-unfit')
      bench.now += 60 * 60_000
    }
    expect(await embedding.work(t.scope)).toBe('waiting')
    // 다시 해 보기를 누르면 됩니다.
    bench.answer = null
    await embedding.retry(t.scope)
    expect(await embedding.work(t.scope)).toBe('now')
    expect((await sync()).embedded).toBe(1)
    expect((await embedding.state(t.scope)).lastError).toBeNull()
  })

  it('처음 여덟 조각이 다 안 되면 거기서 그만두고, 절반까지 빠진 글은 남깁니다', async () => {
    const bad = await bench.add('가 전부.md', longText(60, () => '깨짐'))
    const half = await bench.add('나 절반.md', longText(10, (index) => (index % 2 === 0 ? '깨짐' : '')))
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? refuse(422) : undefined)
    await sync()
    expect([await chunksOf(bad.sha), await chunksOf(half.sha)]).toEqual([0, 5])
    // 뒤쪽 조각은 처음 묶음에만 들어 있었습니다.
    expect(sentTexts().filter((text) => text.includes('60번째'))).toHaveLength(0)
  })

  it('길어서 거절된 조각은 반으로 나눠 백 자까지 다시 해 봅니다. 늘 truncate: false 로 보냅니다', async () => {
    const { sha } = await bench.add('규정/긴 문장.md', `${'연체료와 대출 기간을 함께 적은 문장. '.repeat(30)}`)
    await useOllama()
    bench.answer = (call) => (call.texts.some((text) => text.length > 300) ? refuse(400, { error: 'the input length exceeds the context length' }) : undefined)
    await sync()
    expect(await chunksOf(sha)).toBeGreaterThanOrEqual(3)
    expect((await progress())?.skippedDocs).toBe(0)
  })

  it('읽어 둔 글이 없거나 글자가 없는 글은 빼고, 없던 글은 한 시간 뒤에 다시 봅니다', async () => {
    // 빈칸뿐인 글이 맨 앞이어도 찾기가 됩니다.
    await bench.add('0 빈 글.md', ' \n\n ')
    const lost = await bench.add('1 없는 글.md', null)
    await bench.add('2 안내.md', '대출 기간 안내')
    await useOllama()
    expect(await sync()).toMatchObject({ embedded: 1, pending: 0 })
    expect(await progress()).toMatchObject({ pendingDocs: 0, failedDocs: 2, percent: 100 })
    const query = await embedding.queryVector(t.scope, '대출 기간 안내', 'screen')
    expect(query.ok && (await embedding.seek.search(t.scope, query, { limit: 5 }))).toMatchObject({ ok: true, hits: [{ title: '2 안내.md' }] })
    expect((await embedding.failures(t.scope, { limit: 1, offset: 1 })).rows.map((row) => row.reason)).toEqual(['unreadable'])
    expect(await embedding.work(t.scope)).toBe('done')
    bench.texts.set(lost.sha, '이제 읽은 글')
    bench.now += 61 * 60_000
    expect(await embedding.work(t.scope)).toBe('now')
    expect((await sync()).embedded).toBe(1)
  })

  it("'#' 줄 3,000개짜리 글도 모든 조각이 800자 이하이고, 앞부분만 만든 글로 셉니다", async () => {
    await bench.add('제목만.md', Array.from({ length: 3_000 }, (_, index) => `# 서가 ${index}`).join('\n'))
    await bench.add('아주 긴 글.md', longText(301))
    await useOllama()
    await sync()
    expect(Math.max(...sentTexts().map((text) => text.length))).toBeLessThanOrEqual(800)
    expect(await progress()).toMatchObject({ embeddedDocs: 2, truncatedDocs: 1 })
  })
})

describe('나중에 저절로', () => {
  it('닿지 못하면 간격을 늘려 가며 때를 적고, 나아가면 처음으로 돌립니다. 이어 할 작업은 넣지 않습니다', async () => {
    await bench.add('안내.md', '대출 안내')
    await useOllama()
    bench.answer = () => refuse(503)
    for (const wait of [30, 120, 600, 1_800, 1_800]) {
      expect(await sync()).toMatchObject({ embedded: 0, pending: 1, next: 'none' })
      expect((await progress())?.retryAt).toBe(new Date(bench.now + wait * 1_000).toISOString())
      expect(await embedding.work(t.scope)).toBe('waiting')
      bench.now += wait * 1_000 + 1
      expect(await embedding.work(t.scope)).toBe('now')
    }
    bench.answer = null
    expect(await sync()).toMatchObject({ embedded: 1, pending: 0, next: 'none' })
    expect(await embedding.state(t.scope)).toMatchObject({ lastError: null, progress: { retryAt: null } })
  })

  it('Retry-After 를 초와 날짜로 읽고, 그때까지 보내지 않습니다. 많아야 한 시간입니다', async () => {
    await bench.add('안내.md', '대출 안내')
    await useRemote(embedding, t.scope)
    const headers = { value: '90' }
    bench.answer = () => refuse(429, { error: { code: 'rate_limit_exceeded' } }, { 'retry-after': headers.value })
    await sync()
    expect((await progress())?.retryAt).toBe(new Date(bench.now + 90_000).toISOString())
    const asked = bench.asked.length
    await sync()
    expect(bench.asked.length).toBe(asked)
    bench.now += 90_001
    headers.value = new Date(bench.now + 300_000).toUTCString()
    await sync()
    expect(Math.abs(Date.parse((await progress())?.retryAt as string) - bench.now - 300_000)).toBeLessThan(1_001)
    bench.now += 301_000
    headers.value = '999999'
    await sync()
    expect((await progress())?.retryAt).toBe(new Date(bench.now + 3_600_000).toISOString())
  })

  it.each([
    [401, {}, 'unauthorized', '키가 맞지 않습니다'],
    [403, {}, 'forbidden', '권한'],
    [429, { error: { code: 'insufficient_quota' } }, 'quota', '한도'],
    [404, { error: { code: 'model_not_found' } }, 'model-missing', '모델'],
  ])('%i %o 은 이어 하지 않고 알립니다', async (status, body, code, words) => {
    await bench.add('안내.md', '대출 안내')
    await useRemote(embedding, t.scope)
    bench.answer = () => refuse(status, body)
    expect((await sync()).next).toBe('none')
    const state = await embedding.state(t.scope)
    expect([state.lastError?.code, state.progress?.retryAt]).toEqual([code, null])
    expect(state.lastError?.message).toContain(words)
    bench.now += 24 * 60 * 60_000
    expect(await embedding.work(t.scope)).toBe('waiting')
    // 키를 다시 넣으면 이어집니다.
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-small', apiKey: 'sk-EXAMPLE-0002' })
    expect(await embedding.work(t.scope)).toBe('now')
  })

  it('늦으면 묶음을 반으로 줄여 적어 두고 다음 차례와 다른 일꾼이 이어 씁니다. 늦는 글 하나가 끝없이 되풀이되지 않습니다', async () => {
    await embedding.close()
    opened.length = 0
    embedding = open({ timeouts: { batchMs: 60 } })
    await bench.add('1 안내.md', '대출 안내')
    const slow = await bench.add('2 늦는 글.md', longText(3, () => '느림'))
    await bench.add('3 안내.md', '반납 안내')
    await useOllama()
    const never = (signal: AbortSignal | null) => new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))
    bench.answer = (call, _index, signal) => (call.texts.some((text) => text.includes('느림')) ? never(signal) : undefined)
    let turns = 0
    for (let result = await sync(); ; result = await sync(60_000, open({ timeouts: { batchMs: 60 } }))) {
      turns += 1
      if (result.next === 'none') break
      expect(turns).toBeLessThan(10)
    }
    expect((await progress())?.pendingDocs).toBe(0)
    expect(await embedding.failures(t.scope, { limit: 20, offset: 0 })).toMatchObject({ total: 1, rows: [{ title: '2 늦는 글.md', reason: 'rejected', code: 'slow' }] })
    expect(sentTexts().filter((text) => text.includes('느림')).length).toBeLessThanOrEqual(9)
    expect(await chunksOf(slow.sha)).toBe(0)
    expect(await bench.rows("select value from vec_meta where key like 'batch:%'")).toEqual([{ value: '1' }])
  })
})

describe('끊기고 이어받기', () => {
  it('시간이 여러 번 다 돼도 조각마다 한 번만 보내고, 다 되기 전에는 셈과 찾기에 없습니다', async () => {
    const { sha } = await bench.add('규정/긴 규칙.md', longText(100))
    await useOllama()
    let turns = 0
    bench.answer = async () => {
      await new Promise((resolve) => setTimeout(resolve, 15))
      return undefined
    }
    for (let result = await sync(10); result.next === 'now'; result = await sync(10, open())) {
      turns += 1
      expect(turns).toBeLessThan(20)
      expect(await progress()).toMatchObject({ embeddedDocs: 0, pendingDocs: 1, chunks: 0 })
      expect(await embedding.queryVector(t.scope, '대출', 'screen')).toEqual({ ok: false, reason: 'no-vectors' })
    }
    expect(turns).toBeGreaterThan(2)
    expect(await chunksOf(sha)).toBe(100)
    expect(sentTexts()).toHaveLength(100)
    expect(new Set(sentTexts()).size).toBe(100)
    expect(await bench.rows('select * from vec_part')).toEqual([])
  })

  it('읽어 낸 글이 그새 달라졌으면 앞의 조각을 쓰지 않습니다', async () => {
    const { sha } = await bench.add('규정/긴 규칙.md', longText(20))
    await useOllama()
    bench.answer = (_call, index) => (index === 2 ? refuse(503) : undefined)
    await sync()
    expect(await bench.rows('select count(*) as n from vec_part')).toEqual([{ n: 16 }])
    bench.now += 31_000
    bench.texts.set(sha, longText(20, (index) => (index < 3 ? '고친 글' : '')))
    await sync()
    expect(await bench.rows('select count(*) as n from vec_chunk')).toEqual([{ n: 20 }])
    expect(sentTexts().filter((text) => text.includes('고친 글'))).toHaveLength(3)
  })

  it('같은 글에서 세 번 죽으면 빼고 다음 글로 갑니다. 서버를 멈춘 것은 세지 않습니다', async () => {
    const { sha } = await bench.add('1 죽는 글.md', '죽는 글')
    await bench.add('2 안내.md', '대출 안내')
    await useOllama()
    const ws = t.scope.workspaceId
    const { openVectorFile, writeMeta, metaKey } = await import('./vector-schema.ts')
    const { vectorDbPath } = await import('./vector-store.ts')
    const handle = await openVectorFile(vectorDbPath(t.home))
    try {
      // 멈춤 요청은 표시를 지우고 다음 차례를 남깁니다.
      const stop = new AbortController()
      bench.answer = (_call, index) => {
        if (index !== 1) return undefined
        stop.abort()
        return refuse(500)
      }
      expect(await embedding.sync(t.scope, { budgetMs: 60_000, signal: stop.signal })).toMatchObject({ next: 'now' })
      expect(await bench.rows("select * from vec_meta where key like 'trying:%'")).toEqual([])
      bench.answer = null
      await writeMeta(handle.db, metaKey.trying(ws), `${sha},3`)
      await sync()
    } finally {
      await handle.close()
    }
    expect((await embedding.failures(t.scope, { limit: 20, offset: 0 })).rows).toMatchObject([{ title: '1 죽는 글.md', reason: 'stuck' }])
    expect((await progress())?.embeddedDocs).toBe(1)
  })
})

describe('밖으로 나가는 것', () => {
  it('요청 하나마다 기록 한 줄이고 글자 수가 같습니다. 500 에서는 나눠 보내지 않습니다', async () => {
    await bench.add('규정/긴 규칙.md', longText(70, (index) => (index === 40 ? '깨짐' : '')))
    await useRemote(embedding, t.scope)
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? refuse(400) : undefined)
    await sync()
    const log = await bench.gate.list(t.scope, { limit: 200 })
    expect(log.rows).toHaveLength(bench.asked.length)
    expect(log.chars).toBe(bench.sent().reduce((sum, text) => sum + text.length, 0))
    expect(log.rows.filter((row) => row.action === 'embed-check')).toHaveLength(1)
    expect(log.rows.map((row) => row.summary)).toContain('벡터 계산: 긴 규칙.md (조각 1~32/70)')

    await bench.add('안내.md', '대출 안내')
    bench.answer = () => refuse(500)
    const before = bench.asked.length
    await sync()
    expect(bench.asked.length).toBe(before + 1)
    expect((await embedding.state(t.scope)).lastError?.code).toBe('busy')
  })

  it('글 하나를 나눠 다시 보내는 요청은 마흔 번까지입니다', async () => {
    const { sha } = await bench.add('규정/긴 규칙.md', longText(200, (index) => (index >= 100 && index % 3 === 0 ? '깨짐' : '')))
    await useRemote(embedding, t.scope)
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? refuse(400) : undefined)
    await sync()
    // 처음 보내는 묶음 일곱, 확인 문장 하나, 다시 보내는 것 마흔
    expect(bench.asked.length).toBeLessThanOrEqual(48)
    expect(await chunksOf(sha)).toBeGreaterThan(100)
  })

  it('다른 프로젝트의 글을 계산해도 거절 기록이 생기지 않습니다', async () => {
    const other = await t.seed.project()
    await bench.add('행사 안내.md', '신착 도서 전시', { projectId: other.id })
    await bench.add('대출 안내.md', '대출 기간')
    await useRemote(embedding, t.scope)
    expect((await sync()).embedded).toBe(2)
    expect((await bench.gate.list(t.scope)).refused).toBe(0)
  })

  it('긴 글이 나가는 사이에 격리되면 남은 묶음을 보내지 않고, 못 만든 글에도 적지 않습니다. 풀면 다시 대상입니다', async () => {
    const { id } = await bench.add('규정/긴 규칙.md', longText(100))
    await useRemote(embedding, t.scope)
    const mark = (value: 0 | 1) => t.store.write(async (trx) => void (await trx.updateTable('item').set({ secret_suspect: value }).where('id', '=', id as never).execute()))
    bench.answer = async (_call, index) => {
      if (index === 0) await mark(1)
      return undefined
    }
    await sync()
    expect(bench.asked).toHaveLength(1)
    expect(await bench.rows('select * from vec_part')).toEqual([])
    expect(await progress()).toMatchObject({ targetDocs: 0, failedDocs: 0 })
    bench.answer = null
    await mark(0)
    expect(await embedding.work(t.scope)).toBe('now')
    expect((await sync()).embedded).toBe(1)
  })

  it('첫 요청이 걸려 있을 때 끄거나 멈추거나 승인할 곳이 바뀌면 둘째 요청이 나가지 않습니다', async () => {
    await bench.add('1.md', '대출 안내')
    await bench.add('2.md', '반납 안내')
    const during: Array<() => Promise<void>> = [
      () => embedding.configure(t.scope, { provider: 'off' }),
      () => embedding.pause(t.scope),
      () => embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://other.library.example/v1', model: 'embed-small' }),
      () => embedding.configure(t.scope, { provider: 'ollama', model: 'bge-m3' }),
    ]
    for (const change of during) {
      await useRemote(embedding, t.scope)
      await embedding.resume(t.scope)
      await embedding.clear(t.scope)
      bench.asked.length = 0
      bench.answer = async (_call, index) => {
        if (index === 0) await change()
        return undefined
      }
      await sync()
      expect(bench.asked).toHaveLength(1)
    }
  })

  it('상대 서버의 원문과 키 꼴의 글이 장부 · 상태 · 답 어디에도 남지 않습니다', async () => {
    await bench.add('안내.md', '대출 안내')
    await useRemote(embedding, t.scope)
    const leak = 'sk-EXAMPLE-LEAK 대출 안내의 한 대목'
    const errors: string[] = []
    const real = console.error
    console.error = (...args: unknown[]) => void errors.push(args.join(' '))
    try {
      for (const status of [400, 401, 403, 404, 429, 500, 503]) {
        bench.answer = () => refuse(status, { error: { message: leak, code: leak, type: leak }, code: leak })
        await embedding.retry(t.scope)
        const result = await sync()
        const row = await t.store.db.selectFrom('embedding_config').select('last_error').executeTakeFirst()
        expect(row?.last_error).toBeTruthy()
        for (const text of [JSON.stringify(result), JSON.stringify(row), JSON.stringify(await embedding.state(t.scope)), JSON.stringify(await bench.rows('select * from vec_fail')), errors.join()]) expect(text).not.toContain('LEAK')
      }
      // 옛 판이 적어 둔 글도 내지 않습니다.
      await t.store.write(async (trx) => void (await trx.updateTable('embedding_config').set({ last_error: `임베딩 서버가 500 로 답했습니다: ${leak}`, last_error_at: 1 }).execute()))
      const state = await embedding.state(t.scope)
      expect(state.lastError?.code).toBe('unknown')
      expect(JSON.stringify(state)).not.toContain('LEAK')
    } finally {
      console.error = real
    }
  })
})

describe('이 PC의 주소', () => {
  it('글을 밖으로 보내는 모델에는 요청하지 않습니다: 이름 · remote_host · 주소가 이 PC인 API 갈래', async () => {
    await bench.add('안내.md', '대출 안내')
    bench.tags = [{ name: 'plain-embed:latest', remote_host: 'https://cloud.example' }, { name: 'demo-embed:cloud' }, { name: 'bge-m3:latest', size: 1_200 }]
    for (const body of [
      { provider: 'ollama', model: 'plain-embed' },
      { provider: 'ollama', model: 'demo-embed:cloud' },
      { provider: 'openai', model: 'demo-embed:cloud', baseUrl: `${OLLAMA}/v1` },
      { provider: 'openai', model: 'plain-embed', baseUrl: `${OLLAMA}/v1` },
      { provider: 'openai', model: 'demo-cloud', baseUrl: 'http://127.0.0.1:18080/v1' },
    ] as const) {
      await embedding.configure(t.scope, body)
      expect((await sync()).embedded).toBe(0)
      const state = await embedding.state(t.scope)
      expect([state.ready, state.blockedBy]).toEqual([false, 'cloud-model'])
      expect(await embedding.queryVector(t.scope, '대출', 'screen')).toEqual({ ok: false, reason: 'cloud-model' })
    }
    expect(bench.asked).toHaveLength(0)
    const state = await embedding.state(t.scope)
    expect(state.ollama.models.map((model) => [model.name, model.cloud, model.bytes, model.help?.korean ?? null])).toEqual([
      ['bge-m3:latest', false, 1_200, 'good'],
      ['demo-embed:cloud', true, null, null],
      ['plain-embed:latest', true, null, null],
    ])
  })

  it('다시 밖으로 보내는지 알 수 없는 프로그램이면 그렇다고 알리고, 막지는 않습니다', async () => {
    await bench.add('안내.md', '대출 안내')
    await embedding.configure(t.scope, { provider: 'openai', model: 'local-embed', baseUrl: 'http://127.0.0.1:18080/v1' })
    expect(await embedding.state(t.scope)).toMatchObject({ ready: true, external: false, relay: true })
    expect((await sync()).embedded).toBe(1)
    await embedding.configure(t.scope, { provider: 'openai', model: 'bge-m3', baseUrl: `${OLLAMA}/v1` })
    expect(await embedding.state(t.scope)).toMatchObject({ ready: true, relay: false })
  })
})
