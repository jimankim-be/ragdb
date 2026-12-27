/**
 * 임베딩 — 가짜 임베딩(글자 n-gram 해시)으로 끝에서 끝까지(실제 장부·실제 일꾼, 포트는 열지 않음),
 * 그리고 밖으로 나가는 연결의 승인·전송 관문과 Ollama 연결(가짜 fetch).
 * 모델을 내려받지 않고 네트워크에 나가지 않습니다. 넣는 자료는 임시 폴더에 만든 가상의 도서관 문서입니다.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { createEgressGate } from '../egress.ts'
import { assembleServices, type Services } from '../main.ts'
import { hashEmbed, normalizeApiBase, type FetchLike } from './providers.ts'
import { createEmbedding, EMBEDDING_KEY_FILE, FAKE_ENV } from './service.ts'
import { EMBED_SYNC_KIND } from './step.ts'
import { openVectorFile } from './vector-schema.ts'
import { VECTOR_DB_FILE } from './vector-store.ts'

const cosine = (a: Float32Array, b: Float32Array): number => a.reduce((sum, value, index) => sum + value * (b[index] as number), 0)

describe('가짜 임베딩과 주소 검사', () => {
  it('같은 글은 같은 벡터, 비슷한 글이 다른 글보다 가깝습니다', () => {
    const a = hashEmbed('연체료는 하루에 100원씩 붙습니다')
    expect([...hashEmbed('연체료는 하루에 100원씩 붙습니다')]).toEqual([...a])
    expect(cosine(a, a)).toBeCloseTo(1, 5)
    expect(cosine(a, hashEmbed('연체료는 하루에 200원씩 붙습니다'))).toBeGreaterThan(cosine(a, hashEmbed('신착 도서 전시는 3층 로비에서 엽니다')) + 0.3)
  })

  it('API 주소는 https 만 받고(이 PC 자신은 http 도), 키나 조건이 든 주소는 받지 않습니다', () => {
    expect(normalizeApiBase('https://embed.library.example/v1/')).toEqual({ baseUrl: 'https://embed.library.example/v1', host: 'embed.library.example', local: false })
    expect(normalizeApiBase('http://127.0.0.1:1234/v1').local).toBe(true)
    expect(() => normalizeApiBase('http://embed.library.example/v1')).toThrow(/https/)
    expect(() => normalizeApiBase('https://user:pw@embed.library.example/v1')).toThrow(/키 칸/)
    expect(() => normalizeApiBase('https://embed.library.example/v1?key=1')).toThrow()
  })
})

// ───────────────────────────── 한 번 돌려 보기 ─────────────────────────────

/** 검증 숫자가 맞는 가상의 주민등록번호 꼴(격리되는 자료를 만들려고) */
function fakeRrn(front12: string): string {
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]
  const sum = [...front12].reduce((total, digit, index) => total + Number(digit) * (weights[index] as number), 0)
  return `${front12.slice(0, 6)}-${front12.slice(6)}${(11 - (sum % 11)) % 10}`
}

let temp: TempHome
let work: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null
const envBefore = process.env[FAKE_ENV]

beforeEach(async () => {
  temp = await createTempHome('ragdb-embed-')
  work = createTempDir('ragdb-embed-work-')
  // 일꾼 스레드는 이 프로세스의 환경 변수를 봅니다.
  process.env[FAKE_ENV] = 'fake'
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  if (envBefore === undefined) delete process.env[FAKE_ENV]
  else process.env[FAKE_ENV] = envBefore
  work.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

function put(rel: string, text: string): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

async function receive(sourceId: string): Promise<void> {
  await call<v1.ReceiveSourceResponse>('POST', `/api/v1/sources/${sourceId}/receive`, {})
  for (const begun = Date.now(); ; ) {
    const status = await call<v1.StatusResponse>('GET', '/api/v1/status')
    // 묶음이 닫힌 뒤에도 일꾼은 임베딩이 켜져 있는지 보고 계산을 잇습니다. 그것까지 끝나야 시험이 켠 연결을 일꾼이 쓰지 않습니다.
    const moving = await (services as Services).store.db.selectFrom('job').select('id').where('kind', 'in', ['finish_batch', EMBED_SYNC_KIND]).where('status', 'in', ['queued', 'leased']).limit(1).executeTakeFirst()
    if (status.batches.length === 0 && moving === undefined) return
    if (Date.now() - begun > 60_000) throw new Error('묶음이 끝나지 않았습니다')
    await sleep(40)
  }
}

async function embedded(): Promise<v1.EmbeddingStateResponse> {
  for (const begun = Date.now(); ; ) {
    const state = await call<v1.EmbeddingStateResponse>('GET', '/api/v1/embedding')
    if (state.progress?.pendingDocs === 0 && !state.progress.running) return state
    if (Date.now() - begun > 60_000) throw new Error(`벡터 계산이 끝나지 않았습니다: ${JSON.stringify(state.progress)} ${state.lastError?.message ?? ''}`)
    await sleep(60)
  }
}

const FEE = ['# 연체료 안내', '', '책을 늦게 돌려주면 연체료가 붙습니다.', '', '## 연체료 계산', '', '연체료는 하루에 100원이고 한 권마다 따로 셉니다. 최대 금액은 책값입니다.', '', '## 면제', '', '입원이나 재난으로 늦었으면 연체료를 면제합니다.'].join('\n')

function library(): void {
  put('규정/연체료 안내.md', FEE)
  // 거의 같은 문서: 한 낱말만 다른 사본
  put('규정/연체료 안내 (수정).md', FEE.replace('100원', '200원'))
  put('행사/신착 도서 전시.md', '# 신착 도서 전시\n\n이번 달 새로 들어온 책을 3층 로비에서 전시합니다. 전시는 매주 화요일에 바뀝니다.\n')
  put('시설/열람실 이용.md', '# 열람실 이용\n\n열람실은 오전 9시에 열고 오후 10시에 닫습니다. 좌석은 무인 발권기에서 받습니다.\n')
  put('회원/회원 명부.md', `# 회원 명부\n\n이름: 김가상\n주민번호: ${fakeRrn('900101123456')}\n연체료 미납 내역이 있습니다.\n`)
}

describe('뜻으로 찾기(끝에서 끝까지, 가짜 임베딩)', () => {
  it('꺼져 있으면 알려 주고, 켜면 대기열에서 계산해 뜻으로 찾기 · 섞어 찾기 · 비슷한 자료 · 거의 같은 문서가 됩니다', async () => {
    library()
    services = await assembleServices({ env: { ...temp.env, [FAKE_ENV]: 'fake' }, init: true })
    app = await buildApp(services)
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })
    await receive(source.sourceId)

    // 기본은 꺼져 있습니다. 무엇을 하면 켜지는지 알려 줍니다.
    const off = await call<v1.EmbeddingStateResponse>('GET', '/api/v1/embedding')
    expect([off.provider, off.ready, off.blockedBy, off.fakeAvailable]).toEqual(['off', false, 'off', true])
    expect(off.hint).toContain('Ollama')
    // 꺼져 있는 동안에는 벡터 파일을 만들지 않습니다.
    expect(existsSync(join(temp.home.root, VECTOR_DB_FILE))).toBe(false)
    // 격리된 회원 명부는 대상에서 빠집니다(글이 있는 자료 넷).
    expect(off.progress).toMatchObject({ targetDocs: 4, embeddedDocs: 0, running: false })
    expect(await call<v1.SemanticSearchResponse>('GET', '/api/v1/search/semantic?q=%EC%97%B0%EC%B2%B4%EB%A3%8C')).toMatchObject({ used: ['words'], fallback: 'off' })
    expect((await call<v1.SimilarItemsResponse>('GET', '/api/v1/items/itm_x/similar')).state).toBe('off')
    expect((await call<v1.StatusResponse>('GET', '/api/v1/status')).embedding.state).toBe('none')

    // 켜면 바로 계산을 시작합니다.
    const on = await call<v1.EmbeddingStateResponse>('POST', '/api/v1/embedding/config', { provider: 'fake' })
    expect([on.provider, on.ready, on.external, on.progress?.running]).toEqual(['fake', true, false, true])
    const done = await embedded()
    expect(done.progress).toMatchObject({ targetDocs: 4, embeddedDocs: 4, pendingDocs: 0, percent: 100 })
    expect(done.progress?.chunks).toBeGreaterThanOrEqual(4)
    expect(done.vectorBytes).toBeGreaterThan(0)
    expect(existsSync(join(temp.home.root, VECTOR_DB_FILE))).toBe(true)
    expect((await call<v1.StatusResponse>('GET', '/api/v1/status')).embedding).toEqual({ state: 'ready', model: 'hash-ngram-v1' })
    // 밖으로 나간 것이 없습니다.
    expect((await call<v1.EgressListResponse>('GET', '/api/v1/egress')).total).toBe(0)

    // 뜻으로 찾기: 낱말이 똑같지 않아도 가까운 글이 먼저 나옵니다. 격리 자료는 나오지 않습니다.
    const meaning = await call<v1.SemanticSearchResponse>('GET', `/api/v1/search/semantic?mode=meaning&q=${encodeURIComponent('열람실은 몇 시에 닫습니까')}`)
    expect(meaning.model).toBe('hash-ngram-v1')
    expect(meaning.rows[0]).toMatchObject({ title: '열람실 이용.md', matched: ['meaning'], meaningRank: 1, wordRank: null })
    expect((meaning.rows[0] as v1.SemanticSearchRow).similarity).toBeGreaterThan(0.2)
    expect((meaning.rows[0] as v1.SemanticSearchRow).snippets[0]?.line).toBeGreaterThanOrEqual(1)
    expect(meaning.rows.map((row) => row.title)).not.toContain('회원 명부.md')

    // 섞어 찾기: 낱말과 뜻이 모두 맞은 것이 위로 오고, 무엇으로 맞았는지 남습니다.
    const hybrid = await call<v1.SemanticSearchResponse>('GET', `/api/v1/search/semantic?mode=hybrid&q=${encodeURIComponent('연체료 면제')}`)
    expect(hybrid.rows.slice(0, 2).map((row) => row.title).sort()).toEqual(['연체료 안내 (수정).md', '연체료 안내.md'])
    expect((hybrid.rows[0] as v1.SemanticSearchRow).matched).toEqual(['words', 'meaning'])
    expect((hybrid.rows[0] as v1.SemanticSearchRow).snippets.some((snippet) => snippet.matches.length > 0)).toBe(true)
    expect(hybrid.rows.map((row) => row.title)).not.toContain('회원 명부.md')

    // 비슷한 자료와 거의 같은 문서
    const fee = (hybrid.rows.find((row) => row.title === '연체료 안내.md') as v1.SemanticSearchRow).itemId
    const similar = await call<v1.SimilarItemsResponse>('GET', `/api/v1/items/${fee}/similar`)
    expect(similar.state).toBe('ready')
    expect(similar.rows[0]).toMatchObject({ title: '연체료 안내 (수정).md', decidedBy: 'embedding' })
    const near = await call<v1.NearDuplicatesResponse>('GET', '/api/v1/embedding/near-duplicates')
    expect(near.groups).toHaveLength(1)
    expect((near.groups[0] as v1.NearDuplicateGroup).members.map((member) => member.title).sort()).toEqual(['연체료 안내 (수정).md', '연체료 안내.md'])
    expect(near.groups[0]).toMatchObject({ decidedBy: 'embedding' })
    expect((near.groups[0] as v1.NearDuplicateGroup).evidence).toContain('hash-ngram-v1')

    // 새 자료를 받으면 묶음이 닫힌 뒤 이어서 계산합니다.
    put('규정/대출 기간.md', '# 대출 기간\n\n일반 도서는 14일, 연속 간행물은 7일 동안 빌릴 수 있습니다.\n')
    await receive(source.sourceId)
    expect((await embedded()).progress).toMatchObject({ targetDocs: 5, embeddedDocs: 5 })

    // 벡터를 지우고 다시 만듭니다.
    expect((await call<v1.EmbeddingClearResponse>('POST', '/api/v1/embedding/clear', {})).removedDocs).toBe(5)
    expect((await call<v1.EmbeddingStateResponse>('GET', '/api/v1/embedding')).progress?.embeddedDocs).toBe(0)
    expect(await call<v1.EmbeddingSyncResponse>('POST', '/api/v1/embedding/sync', {})).toEqual({ started: true, pendingDocs: 5 })
    expect((await embedded()).progress?.embeddedDocs).toBe(5)

    // 다시 만들라는 표시만 있고 남은 글이 0 이어도 바로 시작합니다.
    const vectors = await openVectorFile(join(temp.home.root, VECTOR_DB_FILE))
    await vectors.write((trx) => trx.updateTable('vec_doc').set({ rule: 0 }).execute())
    await vectors.close()
    expect(await call<v1.EmbeddingSyncResponse>('POST', '/api/v1/embedding/sync', {})).toEqual({ started: true, pendingDocs: 0 })
    await embedded()

    // 끄면 다시 낱말로만 찾습니다.
    expect((await call<v1.EmbeddingStateResponse>('POST', '/api/v1/embedding/config', { provider: 'off' })).ready).toBe(false)
    expect((await call<v1.SemanticSearchResponse>('GET', '/api/v1/search/semantic?q=x')).fallback).toBe('off')
  }, 180_000)
})

describe('밖으로 나가는 연결과 Ollama(가짜 fetch)', () => {
  it('API 키 연결은 승인 전에는 아무것도 보내지 않고, 승인 뒤에는 보낸 글이 모두 전송 기록에 남습니다. 키는 내주지 않습니다', async () => {
    library()
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })
    await receive(source.sourceId)
    const scope = (await services.auth.resolve({ workspaceId: null, projectId: null })) as { status: 'ok'; value: never }
    const sent: Array<{ url: string; auth: string | null; inputs: string[] }> = []
    const fetcher: FetchLike = async (url, init) => {
      // 이 PC의 Ollama 가 떠 있는지 묻는 요청(밖으로 나가는 것이 아닙니다)
      if (url.startsWith('http://127.0.0.1:11434/')) throw new TypeError('fetch failed')
      const body = JSON.parse(String(init?.body ?? '{}')) as { input?: string[] }
      sent.push({ url, auth: new Headers(init?.headers).get('authorization'), inputs: body.input ?? [] })
      return Response.json({ data: (body.input ?? []).map((text, index) => ({ index, embedding: [...hashEmbed(text, 32)] })) })
    }
    const gate = createEgressGate({ store: services.store, clock: services.clock })
    const embedding = createEmbedding({ store: services.store, home: services.home, extractor: services.extractor, clock: services.clock, gate, fetch: fetcher, env: {} })
    try {
      await embedding.configure(scope.value, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-small', apiKey: 'sk-test-fake-key-0001' })
      const before = await embedding.state(scope.value)
      expect([before.ready, before.blockedBy, before.external, before.approved, before.hasKey, before.destination]).toEqual([false, 'needs-approval', true, false, true, 'embed.library.example'])
      expect(JSON.stringify(before)).not.toContain('sk-test')
      expect(readFileSync(join(services.home.root, EMBEDDING_KEY_FILE), 'utf8').trim()).toBe('sk-test-fake-key-0001')

      // 승인 전: 보내지 않습니다.
      expect(await embedding.sync(scope.value, { budgetMs: 10_000 })).toMatchObject({ embedded: 0, pending: 4 })
      expect(await embedding.queryVector(scope.value, '연체료', 'screen')).toEqual({ ok: false, reason: 'needs-approval' })
      expect(sent).toHaveLength(0)

      // 승인 화면에 보일 것: 어디로, 얼마나, 무엇이 빠지는지, 본보기
      const preview = await embedding.approval(scope.value)
      expect(preview).toMatchObject({ needed: true, approved: false, destination: 'embed.library.example', model: 'embed-small', docs: 4 })
      expect(preview.leftOut).toEqual([{ label: '격리 구역', count: 1 }])
      expect(preview.sample?.text).toBeTruthy()

      await embedding.approve(scope.value, 'screen')
      expect(await embedding.sync(scope.value, { budgetMs: 30_000 })).toEqual({ embedded: 4, pending: 0, stopped: null, next: 'none' })
      expect(sent.every((one) => one.url === 'https://embed.library.example/v1/embeddings' && one.auth === 'Bearer sk-test-fake-key-0001')).toBe(true)
      // 격리된 글은 나가지 않았습니다.
      expect(sent.flatMap((one) => one.inputs).join('\n')).not.toContain('주민번호')
      const log = await gate.list(scope.value)
      expect(new Set(log.rows.filter((row) => row.channel === 'embedding' && row.outcome === 'sent' && row.action === 'embed').flatMap((row) => row.itemIds)).size).toBe(4)
      expect(log.rows.every((row) => row.decidedBy === 'member' && row.destination === 'embed.library.example')).toBe(true)

      // 찾는 말도 관문을 거칩니다.
      const query = await embedding.queryVector(scope.value, '연체료 계산', 'screen')
      const found = query.ok ? await embedding.seek.search(scope.value, query, { limit: 5 }) : query
      expect(found.ok && found.hits[0]?.title).toContain('연체료 안내')
      expect((await gate.list(scope.value)).rows[0]).toMatchObject({ channel: 'embedding', action: 'embed-query', itemCount: 0 })

      // 대상(모델)이 바뀌면 승인을 다시 받습니다.
      await embedding.configure(scope.value, { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-large' })
      expect((await embedding.state(scope.value)).blockedBy).toBe('needs-approval')
      // 끄면 키 파일을 지웁니다.
      await embedding.configure(scope.value, { provider: 'off' })
      expect(existsSync(join(services.home.root, EMBEDDING_KEY_FILE))).toBe(false)
    } finally {
      await embedding.close()
    }
  }, 120_000)

  it('Ollama: 꺼져 있으면 무엇을 하면 되는지 알리고, 떠 있으면 그 모델로 계산합니다. 모델을 바꾸면 다 만들 때까지 앞의 벡터로 찾습니다', async () => {
    library()
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })
    await receive(source.sourceId)
    const scope = (await services.auth.resolve({ workspaceId: null, projectId: null })) as { status: 'ok'; value: never }
    let up = false
    const asked: string[] = []
    const fetcher: FetchLike = async (url, init) => {
      if (!up) throw new TypeError('fetch failed')
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: 'chat-model:latest', details: { family: 'llama' } }, { name: 'bge-m3:latest', details: { family: 'bert' } }, { name: 'nomic-embed-text:latest', details: { family: 'nomic-bert' } }] })
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; input: string[] }
      asked.push(body.model)
      return Response.json({ embeddings: body.input.map((text) => [...hashEmbed(text, 48)]) })
    }
    const embedding = createEmbedding({ store: services.store, home: services.home, extractor: services.extractor, clock: services.clock, fetch: fetcher, env: {} })
    try {
      await embedding.configure(scope.value, { provider: 'ollama', model: 'bge-m3' })
      const down = await embedding.state(scope.value)
      expect([down.ready, down.blockedBy, down.ollama.running, down.external]).toEqual([false, 'ollama-down', false, false])
      expect(down.hint).toContain('Ollama 를 켜면')
      expect((await embedding.sync(scope.value, { budgetMs: 5_000 })).embedded).toBe(0)

      up = true
      const state = await (async () => {
        // 떠 있는지 본 결과는 3초 동안 다시 묻지 않습니다 — 설정을 다시 저장하면 바로 다시 봅니다.
        await embedding.configure(scope.value, { provider: 'ollama', model: 'bge-m3' })
        return embedding.state(scope.value)
      })()
      expect(state.ready).toBe(true)
      expect(state.ollama.models.map((model) => `${model.name}:${model.looksEmbedding}`)).toEqual(['bge-m3:latest:true', 'nomic-embed-text:latest:true', 'chat-model:latest:false'])
      expect(await embedding.sync(scope.value, { budgetMs: 30_000 })).toEqual({ embedded: 4, pending: 0, stopped: null, next: 'none' })
      expect(new Set(asked)).toEqual(new Set(['bge-m3']))
      expect(embedding.info()).toEqual({ model: 'bge-m3', dimensions: 0 })

      // 없는 모델
      await embedding.configure(scope.value, { provider: 'ollama', model: 'none-such' })
      expect((await embedding.state(scope.value)).blockedBy).toBe('model-missing')
      // 모델을 바꾸면 새 벡터를 따로 만들고, 다 될 때까지 앞의 것으로 찾습니다.
      await embedding.configure(scope.value, { provider: 'ollama', model: 'nomic-embed-text' })
      expect((await embedding.state(scope.value)).progress).toMatchObject({ embeddedDocs: 0, pendingDocs: 4 })
      expect((await embedding.state(scope.value)).switching).toEqual({ fromModel: 'bge-m3', searchingWith: 'old', canGoBack: true })
      expect(await embedding.queryVector(scope.value, '연체료', 'screen')).toMatchObject({ ok: true })
      expect(asked.at(-1)).toBe('bge-m3')
      expect((await embedding.sync(scope.value, { budgetMs: 30_000 })).embedded).toBe(4)
      expect((await embedding.state(scope.value)).progress).toMatchObject({ embeddedDocs: 4, chunks: expect.any(Number) as number })
      expect((await embedding.state(scope.value)).switching).toBeNull()
    } finally {
      await embedding.close()
    }
  }, 120_000)
})
