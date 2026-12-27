/**
 * 계산하는 곳이 말썽일 때 — 목록이 안 오는 곳, 늘 오류를 내는 글, 길이가 달라진 모델, 끊긴 마무리, 찾다가 안 오류.
 * 임베딩 서버는 가짜이고 자료는 지어낸 도서관 글입니다.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createBench, longText, OLLAMA, REMOTE, useRemote, type Bench } from './compute.fixture.ts'
import { classifyResponse } from './errors.ts'
import { hashEmbed } from './providers.ts'
import { createResumer } from './resume.ts'
import type { Embedding } from './service.ts'
import { openVectorFile } from './vector-schema.ts'

const LOCAL = 'http://127.0.0.1:18080/v1'
const HOUR = 60 * 60_000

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

const refuse = (status: number, body: unknown = {}): Response => Response.json(body, { status })
const sync = () => embedding.sync(t.scope, { budgetMs: 60_000 })
const state = () => embedding.state(t.scope)
const ollama = (model = 'bge-m3') => embedding.configure(t.scope, { provider: 'ollama', model })
const local = (model = 'local-embed', baseUrl = LOCAL) => embedding.configure(t.scope, { provider: 'openai', model, baseUrl })
const ask = async (): Promise<string> => {
  const found = await embedding.queryVector(t.scope, '대출 기간', 'screen')
  return found.ok ? 'ok' : found.reason
}
const failures = async () => (await embedding.failures(t.scope, { limit: 20, offset: 0 })).rows
const hide = (id: string) => t.store.write(async (trx) => void (await trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', id as never).execute()))
/** 다시 해 볼 때를 넘겨 가며 여러 차례 */
const turns = async (count: number): Promise<void> => {
  for (let turn = 0; turn < count; turn += 1) {
    await sync()
    bench.now += HOUR
  }
}

describe('모델 목록이 이상할 때', () => {
  it('이 PC의 API 갈래: 목록이 늦거나 끊기거나 5xx 면, 밖으로 보내는 모델인지 모르므로 글도 찾는 말도 보내지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    bench.tags = [{ name: 'plain-embed:latest', remote_host: 'https://cloud.example' }]
    for (const answer of [() => refuse(500), () => refuse(429), () => Promise.reject(new TypeError('fetch failed')), () => Promise.reject(new DOMException('', 'TimeoutError'))]) {
      bench.list = answer
      await local('plain-embed', `${OLLAMA}/v1`)
      await sync()
      expect(await state()).toMatchObject({ ready: false, blockedBy: 'ollama-down', relay: false })
      expect(await ask()).toBe('unreachable')
    }
    expect(bench.asked).toHaveLength(0)
  })

  it('목록이 1초 늦어도 기다려서, 밖으로 보내는 모델이면 막습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    bench.list = (_url, signal) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error))
        setTimeout(() => resolve(Response.json({ models: [{ name: 'plain-embed:latest', remote_host: 'https://cloud.example' }] })), 1_000)
      })
    await local('plain-embed', `${OLLAMA}/v1`)
    await sync()
    expect((await state()).blockedBy).toBe('cloud-model')
    expect(bench.asked).toHaveLength(0)
  })

  it('목록에 없는 이름은 보내지 않고, 달리 적은 같은 이름은 같은 모델로 봅니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    bench.tags = [{ name: 'plain-embed:latest', remote_host: 'https://cloud.example' }, { name: 'bge-m3:latest' }]
    for (const [model, block] of [
      ['Plain-Embed', 'cloud-model'],
      ['library/plain-embed', 'cloud-model'],
      ['registry.ollama.ai/library/plain-embed:latest', 'cloud-model'],
      ['none-embed', 'model-missing'],
    ] as const) {
      await local(model, `${OLLAMA}/v1`)
      await sync()
      expect([model, (await state()).blockedBy]).toEqual([model, block])
    }
    expect(bench.asked).toHaveLength(0)
    await local('BGE-M3', `${OLLAMA}/v1`)
    expect(await state()).toMatchObject({ ready: true, relay: false })
  })

  it('목록이 없는 다른 프로그램(404, 200 에 다른 글, 다른 곳으로 넘김)은 막지 않고 알립니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    for (const answer of [() => refuse(404), () => Response.json({ error: 'unexpected endpoint' }), () => new Response('<html>'), () => new Response(null, { status: 302, headers: { location: 'https://other.example/' } })]) {
      bench.list = answer
      await local()
      expect(await state()).toMatchObject({ ready: true, relay: true })
    }
  })

  it('모델을 바꾸는 중에 Ollama 가 답하지 않으면, 앞의 세트는 두고 찾는 말은 보내지 않습니다', async () => {
    bench.tags = [{ name: 'bge-m3:latest' }, { name: 'nomic-embed-text:latest' }]
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    await ollama('nomic-embed-text')
    bench.asked.length = 0
    bench.list = () => refuse(500)
    embedding = await (async () => {
      await embedding.close()
      return bench.open()
    })()
    expect(await ask()).toBe('unreachable')
    expect(bench.asked).toHaveLength(0)
    expect((await state()).switching).toMatchObject({ fromModel: 'bge-m3', searchingWith: 'old' })
  })
})

describe('늘 오류를 내는 글', () => {
  it.each([503, 0])('글 하나가 늘 %s(0 은 끊김)이어도 하루 미뤄 두고 뒤의 글을 만듭니다', async (status) => {
    await bench.add('1.md', '깨짐')
    for (const name of ['2', '3', '4']) await bench.add(`${name}.md`, `대출 기간 안내 ${name}`)
    await useRemote(embedding, t.scope)
    bench.answer = (call) => {
      if (!call.texts.some((text) => text.includes('깨짐'))) return undefined
      if (status === 0) throw new TypeError('fetch failed')
      return refuse(status)
    }
    // 첫 차례는 넷을 묶어 보내다 물러나고, 다음 차례부터 하나씩 보내 셋을 셉니다.
    await turns(4)
    expect((await state()).progress).toMatchObject({ embeddedDocs: 3, pendingDocs: 0, failedDocs: 1 })
    expect((await failures()).map((row) => [row.title, row.code, Date.parse(row.retryAt ?? '') - Date.parse(row.at)])).toEqual([['1.md', status === 0 ? 'unreachable' : 'busy', 24 * HOUR]])
    // 하루 뒤에 다시 볼 때는 새로 온 글이 먼저입니다.
    bench.now += 24 * HOUR
    await bench.add('9.md', '반납 안내')
    bench.asked.length = 0
    await sync()
    expect(bench.sent()[0]).toBe('반납 안내')
    expect((await state()).progress).toMatchObject({ embeddedDocs: 4, pendingDocs: 1 })
    bench.answer = null
    bench.now += HOUR
    await sync()
    expect((await state()).progress).toMatchObject({ embeddedDocs: 5, failedDocs: 0 })
  })

  it('계산하는 곳이 통째로 안 되거나 요청이 몰린 것(429)이면 글을 탓하지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await useRemote(embedding, t.scope)
    for (const status of [503, 429]) {
      bench.answer = () => refuse(status)
      await turns(6)
      expect((await state()).progress).toMatchObject({ pendingDocs: 1, failedDocs: 0 })
    }
  })

  it('이 PC의 모델이 며칠 500 만 내도 이 모델로 안 된다고 굳히지 않고, 고쳐지면 저절로 잇습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    bench.answer = () => refuse(500)
    await turns(5)
    expect((await state()).lastError?.code).toBe('input')
    expect(await embedding.work(t.scope)).toBe('now')
    bench.answer = null
    await sync()
    expect(await state()).toMatchObject({ lastError: null, progress: { embeddedDocs: 1 } })
  })

  it('나눠 다시 보내는 한도를 넘겨도 한 번도 보내지 않은 묶음은 보냅니다', async () => {
    await bench.add('규칙.md', longText(200, (index) => (index < 64 && index >= 8 && index % 3 === 0 ? '깨짐' : '')))
    await useRemote(embedding, t.scope)
    bench.answer = (call) => (call.texts.some((text) => text.includes('깨짐')) ? refuse(400) : undefined)
    await sync()
    expect(bench.sent().some((text) => text.includes('대목 200\n'))).toBe(true)
    expect((await state()).progress).toMatchObject({ embeddedDocs: 1, skippedDocs: 1 })
  })
})

describe('이름은 같은데 벡터의 길이가 달라진 모델', () => {
  const grow = (): void => {
    bench.vectorOf = (text) => [...hashEmbed(text, 48)]
  }
  const dims = () => bench.rows<{ dims: number }>('select distinct dims from vec_doc')

  it('이 PC의 서버면 새 글을 만들 때 알아채 저절로 다시 만듭니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await local()
    await sync()
    grow()
    await bench.add('2.md', '반납 안내')
    expect((await sync()).embedded).toBe(2)
    expect(await dims()).toEqual([{ dims: 48 }])
    expect(await ask()).toBe('ok')
    expect((await state()).lastError).toBeNull()
  })

  it('이 PC의 서버면 찾다가도 알아채 다시 만듭니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await local()
    await sync()
    grow()
    expect(await ask()).toBe('model-changed')
    expect(await embedding.work(t.scope)).toBe('now')
    await sync()
    expect(await ask()).toBe('ok')
    expect(await dims()).toEqual([{ dims: 48 }])
  })

  it('바깥 API 면 저절로 다시 보내지 않고, 벡터를 지우고 다시 만들면 됩니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await useRemote(embedding, t.scope)
    await sync()
    grow()
    await bench.add('2.md', '반납 안내')
    await sync()
    expect((await state()).lastError?.code).toBe('model-unfit')
    expect(await embedding.work(t.scope)).toBe('waiting')
    expect((await state()).progress).toMatchObject({ embeddedDocs: 1, failedDocs: 0 })
    await embedding.clear(t.scope)
    expect((await sync()).embedded).toBe(2)
    expect(await ask()).toBe('ok')
  })
})

describe('끊긴 마무리', () => {
  it('남은 글이 가려져 할 일이 없어져도 새 모델로 갈아탑니다', async () => {
    bench.tags = [{ name: 'bge-m3:latest' }, { name: 'nomic-embed-text:latest' }]
    await bench.add('1.md', '대출 기간 안내')
    const { id } = await bench.add('2.md', '반납 안내')
    await ollama()
    await sync()
    await ollama('nomic-embed-text')
    bench.answer = (call) => (call.texts.some((text) => text.includes('반납')) ? refuse(503) : undefined)
    await sync()
    expect((await state()).switching).not.toBeNull()
    await hide(id)
    bench.now += HOUR
    expect(await embedding.work(t.scope)).toBe('now')
    await sync()
    expect(await state()).toMatchObject({ switching: null, lastError: null, progress: { retryAt: null } })
    expect(await embedding.work(t.scope)).toBe('done')
  })

  it('줄인 묶음은 할 일을 다 마치면 도로 커집니다', async () => {
    bench.tags = [{ name: 'bge-m3:latest' }]
    await bench.add('1.md', longText(40))
    await embedding.close()
    embedding = bench.open({ timeouts: { batchMs: 50 } })
    await ollama()
    let slow = true
    bench.answer = (_call, _index, signal) =>
      slow ? new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error))) : undefined
    await sync()
    slow = false
    const size = async (): Promise<number | null> => {
      const [row] = await bench.rows<{ value: string }>("select value from vec_meta where key like 'batch:%'")
      return row === undefined ? null : Number.parseInt(row.value, 10)
    }
    const small = await size()
    expect(small).toBeGreaterThan(0)
    for (let index = 0; index < 8 && (await size()) !== null; index += 1) {
      await sync()
      await bench.add(`새 글 ${index}.md`, `반납 안내 ${index}`)
    }
    expect(await size()).toBeNull()
  })

  it('Ollama 가 목록에는 있는데 없다고 답하면 간격을 두고 다시 봅니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    bench.answer = () => refuse(404)
    await sync()
    expect(await embedding.work(t.scope)).toBe('waiting')
    expect((await state()).progress?.retryAt).not.toBeNull()
    bench.now += HOUR
    expect(await embedding.work(t.scope)).toBe('now')
  })

  it('지울 글을 보지 못했으면 한 것으로 치지 않고 다음에 다시 봅니다', async () => {
    let looked = 0
    const resumer = createResumer({
      store: t.store,
      clock: { now: () => bench.now },
      embedding: { work: async () => 'done', sweep: async () => (++looked === 1 ? null : { removed: 0 }) },
      scope: async () => t.scope,
      enqueue: async () => true,
    })
    for (let index = 0; index < 3; index += 1) await resumer.tick()
    await resumer.stop()
    expect(looked).toBe(2)
  })
})

describe('사용자가 고쳐야 하는 것', () => {
  it('다 만든 뒤 찾다가 안 오류도 상태에 남고, 다시 되면 지워집니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await useRemote(embedding, t.scope)
    await sync()
    bench.answer = () => refuse(401)
    expect(await ask()).toBe('unauthorized')
    expect((await state()).lastError?.code).toBe('unauthorized')
    // 할 일이 없는 차례가 돌아도 남아 있습니다.
    await sync()
    expect((await state()).lastError?.code).toBe('unauthorized')
    bench.answer = null
    expect(await ask()).toBe('ok')
    expect((await state()).lastError).toBeNull()
  })

  it('늦게 온 옛 설정의 오류는 새 설정의 상태에 적지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await useRemote(embedding, t.scope)
    await sync()
    bench.answer = async () => {
      bench.now += 1_000
      await ollama()
      return refuse(401)
    }
    await ask()
    expect(await state()).toMatchObject({ provider: 'ollama', lastError: null })
  })

  it('키가 틀린 것을 안 뒤에는 새 글이 와도 보내 보지 않고, 다시 해 보라고 하면 보냅니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await useRemote(embedding, t.scope)
    bench.answer = () => refuse(401)
    await sync()
    bench.asked.length = 0
    await bench.add('2.md', '반납 안내')
    expect(await sync()).toMatchObject({ next: 'none', pending: 2 })
    expect(bench.asked).toHaveLength(0)
    bench.answer = null
    await embedding.retry(t.scope)
    expect((await sync()).embedded).toBe(2)
  })

  it('400 에 담긴 키 · 한도 오류는 글 탓으로 보지 않습니다', () => {
    const body = (code: string): string => JSON.stringify({ error: { code } })
    expect([classifyResponse(400, body('invalid_api_key'), false), classifyResponse(400, body('insufficient_quota'), false), classifyResponse(400, body('other'), false)]).toEqual(['unauthorized', 'quota', 'input'])
  })

  it('저장한 키는 그 키를 받은 주소에만 씁니다. 다른 주소로 바꾸면 지우고 새로 받습니다', async () => {
    const key = join(t.home.root, 'embedding-key')
    await useRemote(embedding, t.scope)
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: REMOTE, model: 'embed-large' })
    expect(readFileSync(key, 'utf8')).toContain('EXAMPLE')
    await embedding.configure(t.scope, { provider: 'openai', baseUrl: 'https://other.example/v1', model: 'embed-large' })
    expect(existsSync(key)).toBe(false)
    expect((await state()).blockedBy).toBe('no-key')
  })
})

describe('벡터 파일', () => {
  const file = (): string => join(t.home.root, 'vectors.db')

  it('옛 판의 프로그램이 새 파일에 적은 벡터를 이어받고, 우리가 버린 세트의 줄은 되살리지 않습니다', async () => {
    await bench.add('1.md', '대출 기간 안내')
    await ollama()
    await sync()
    await embedding.close()
    const drop = async (mark: boolean): Promise<void> => {
      const handle = await openVectorFile(file())
      await handle.write(async (trx) => {
        const set = await trx.selectFrom('vec_set').selectAll().executeTakeFirstOrThrow()
        await trx.deleteFrom('vec_set').execute()
        await trx.deleteFrom('vec_meta').where('key', 'like', 'build:%').execute()
        await trx.deleteFrom('vec_meta').where('key', 'like', 'search:%').execute()
        if (mark) await trx.insertInto('vec_meta').values({ key: `dropped:${set.workspace_id}:${set.model_key}`, value: '1' }).execute()
      })
      await handle.close()
    }
    await drop(false)
    embedding = bench.open()
    bench.asked.length = 0
    expect((await state()).progress).toMatchObject({ embeddedDocs: 1, pendingDocs: 0 })
    expect(bench.asked).toHaveLength(0)
    await embedding.close()
    await drop(true)
    embedding = bench.open()
    expect((await state()).progress).toMatchObject({ embeddedDocs: 0, pendingDocs: 1 })
    expect(await bench.rows("select key from vec_meta where key like 'dropped:%'")).toEqual([])
  })

  it('가려진 글의 앞부분은 파일의 빈자리에도 남지 않습니다', async () => {
    const { id } = await bench.add('1.md', '대출증 번호 비밀쪽지')
    for (const name of ['2', '3', '4']) await bench.add(`${name}.md`, longText(6))
    await ollama()
    await sync()
    await embedding.close()
    expect(readFileSync(file()).includes('비밀쪽지')).toBe(true)
    embedding = bench.open()
    await hide(id)
    expect(await embedding.sweep(t.scope)).toEqual({ removed: 1 })
    await embedding.close()
    expect(readFileSync(file()).includes('비밀쪽지')).toBe(false)
  })
})
