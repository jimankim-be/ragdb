/**
 * LLM 연결과 보강 — 실제 장부와 실제 일꾼으로 돌리고, LLM 은 이 PC에 띄운 가짜 서버(같은 응답 모양)로 받습니다.
 * 실제 Anthropic · OpenAI 로는 보내지 않습니다. 키는 지어낸 시험 값입니다.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'
import { LLM_KEY_FILE } from './keys.ts'
import { ANTHROPIC_URL_ENV, OPENAI_URL_ENV } from './providers.ts'

const TEST_KEY = 'sk-ant-test-0000000000000000-not-a-real-key'
const TEST_OPENAI_KEY = 'sk-test-openai-000000000000-not-a-real-key'
const json = { 'content-type': 'application/json' }

interface Seen {
  url: string
  headers: Record<string, string | string[] | undefined>
  body: Record<string, unknown>
}

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null
let fake: Server
let seen: Seen[] = []
/** 가짜 서버가 다음 답에 쓸 것(없으면 종류에 맞는 보통의 답) */
let nextReply: { status?: number; stop?: string; value?: unknown } = {}

function replyFor(schema: Record<string, unknown> | undefined): unknown {
  const keys = Object.keys((schema?.['properties'] as Record<string, unknown> | undefined) ?? {})
  if (keys.includes('summary')) return { summary: '연체료를 하루 100원, 최대 3000원까지 받는다는 정책', reason: '글의 첫 두 문장이 그렇게 말합니다.', confidence: 'high' }
  if (keys.includes('description')) return { name: '연체료 규정', description: '연체료의 금액과 한도를 정한 문서입니다.', reason: '파일 이름이 모두 연체료를 다룹니다.', confidence: 'medium' }
  if (keys.includes('sentence')) return { sentence: '고친 문장', reason: '이름이 바뀌었습니다.', confidence: 'low' }
  if (keys.includes('action')) return { action: 'create', name: '연체료', category: null, reason: '모두 연체료를 다룹니다.', confidence: 'medium' }
  return { ok: true }
}

beforeEach(async () => {
  temp = await createTempHome('ragdb-llm-')
  docs = createTempDir('ragdb-llm-docs-')
  seen = []
  nextReply = {}
  fake = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      seen.push({ url: request.url ?? '', headers: request.headers, body })
      const { status = 200, stop, value } = nextReply
      nextReply = {}
      response.writeHead(status, { 'content-type': 'application/json' })
      if (status !== 200) {
        response.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
      } else if (request.url === '/v1/messages') {
        const schema = ((body['output_config'] as Record<string, unknown>)['format'] as Record<string, unknown>)['schema'] as Record<string, unknown>
        response.end(
          JSON.stringify({
            id: 'msg_fake',
            type: 'message',
            role: 'assistant',
            model: body['model'],
            content: [
              { type: 'thinking', thinking: '', signature: 'x' },
              { type: 'text', text: JSON.stringify(value ?? replyFor(schema)) },
            ],
            stop_reason: stop ?? 'end_turn',
            usage: { input_tokens: 123, output_tokens: 45 },
          }),
        )
      } else {
        response.end(JSON.stringify({ model: body['model'], choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(replyFor({ properties: { summary: {} } })) } }], usage: { prompt_tokens: 77, completion_tokens: 11 } }))
      }
    })
  })
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`
  process.env[ANTHROPIC_URL_ENV] = base
  process.env[OPENAI_URL_ENV] = base
})

afterEach(async () => {
  delete process.env[ANTHROPIC_URL_ENV]
  delete process.env[OPENAI_URL_ENV]
  await app?.close()
  await services?.close()
  app = null
  services = null
  await new Promise<void>((resolve) => fake.close(() => resolve()))
  docs.cleanup()
  await temp.cleanup()
})

/** 가상의 글 파일 셋(하나는 비밀 값이 든 것)을 넣고 끝날 때까지 기다립니다. 자료 ID 를 파일 이름으로 돌려줍니다 */
async function ingestDocs(): Promise<Record<string, string>> {
  writeFileSync(join(docs.path, '연체료 정책.md'), '# 연체료 정책\n\n연체료는 하루 100원입니다.\n최대 3000원까지 받습니다.\n')
  writeFileSync(join(docs.path, '연체료 감면.txt'), '연체료 감면은 회원 등급에 따라 다릅니다.\n')
  writeFileSync(join(docs.path, '설정.txt'), '연체료 계산 서버의 열쇠\naws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nAKIAIOSFODNN7EXAMPLE\n')
  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
  const created = (await app.inject({ method: 'POST', url: '/api/v1/sources', headers: json, payload: JSON.stringify({ path: docs.path }) })).json() as v1.CreateSourceResponse
  expect((await app.inject({ method: 'POST', url: `/api/v1/sources/${created.sourceId}/receive`, headers: json, payload: '{}' })).statusCode).toBe(200)
  for (const started = Date.now(); ; ) {
    const status = (await app.inject({ url: '/api/v1/status' })).json() as v1.StatusResponse
    if (status.batches.length === 0) break
    if (Date.now() - started > 60_000) throw new Error('묶음이 끝나지 않았습니다')
    await sleep(40)
  }
  const list = (await app.inject({ url: '/api/v1/library/items' })).json() as { rows: { id: string; name: string }[] }
  return Object.fromEntries(list.rows.map((row) => [row.name, row.id]))
}

const post = async (url: string, body: unknown) => app!.inject({ method: 'POST', url, headers: json, payload: JSON.stringify(body) })
const saveKey = async (provider: string, key: string) => app!.inject({ method: 'PUT', url: `/api/v1/llm/keys/${provider}`, headers: json, payload: JSON.stringify({ key }) })

describe('LLM 연결', () => {
  it('키가 없으면 꺼져 있고 보낼 수 없습니다. 키는 데이터 폴더의 파일에만 있고 응답과 장부에 없습니다. 지우면 다시 꺼집니다', async () => {
    const ids = await ingestDocs()
    const before = (await app!.inject({ url: '/api/v1/llm' })).json() as v1.LlmStatus
    expect([before.connected, before.active, before.providers.map((row) => row.hasKey)]).toEqual([false, null, [false, false]])
    expect(((await app!.inject({ url: '/api/v1/features' })).json() as v1.FeaturesResponse).llm.connected).toBe(false)
    expect((await post('/api/v1/llm/plan', { kind: 'item-summary', subjects: [ids['연체료 정책.md']] })).statusCode).toBe(409)

    expect((await saveKey('anthropic', 'short')).statusCode).toBe(400)
    const saved = await saveKey('anthropic', TEST_KEY)
    expect(saved.statusCode).toBe(200)
    expect(saved.body).not.toContain(TEST_KEY)
    const status = saved.json() as v1.LlmStatus
    expect([status.connected, status.active, status.providers[0]?.hasKey, status.providers[0]?.model]).toEqual([true, 'anthropic', true, 'claude-opus-5-6'])
    expect(readFileSync(join(temp.home.root, LLM_KEY_FILE), 'utf8')).toContain(TEST_KEY)
    expect(readFileSync(temp.home.workspaceDb).includes(TEST_KEY)).toBe(false)
    const features = (await app!.inject({ url: '/api/v1/features' })).json() as v1.FeaturesResponse
    expect(features.llm.connected).toBe(true)
    expect(features.features.filter((line) => line.grade === 'llm' && line.state === 'on').map((line) => line.key).sort()).toEqual(['category-polish', 'doc-kind', 'drift-fix', 'item-summary', 'question-suggest'])
    expect(((await app!.inject({ url: '/api/v1/status' })).json() as v1.StatusResponse).llm.state).toBe('on')

    const removed = (await app!.inject({ method: 'DELETE', url: '/api/v1/llm/keys/anthropic' })).json() as v1.LlmStatus
    expect(removed.connected).toBe(false)
    expect(existsSync(join(temp.home.root, LLM_KEY_FILE))).toBe(false)
  })

  it('보내기 전에 무엇을 몇 건 · 몇 토큰 보내는지 내고, 승인 없이는 보내지 않습니다. 보낸 것은 토큰 수와 함께 전송 기록에 남습니다', async () => {
    const ids = await ingestDocs()
    await saveKey('anthropic', TEST_KEY)
    const subject = ids['연체료 정책.md'] as string

    const plan = (await post('/api/v1/llm/plan', { kind: 'item-summary', subjects: [subject] })).json() as v1.LlmPlan
    expect([plan.count, plan.items, plan.standing, plan.model, plan.skipped]).toEqual([1, 1, false, 'claude-opus-5-6', []])
    expect(plan.estTokens).toBeGreaterThan(0)
    expect(plan.host).toContain('127.0.0.1')

    // 승인 없이는 409 이고 가짜 서버에 아무것도 가지 않습니다.
    expect((await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject] })).statusCode).toBe(409)
    expect(seen).toHaveLength(0)

    const ran = (await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject], approved: true })).json() as v1.LlmRunResponse
    expect(ran.failed).toEqual([])
    expect(ran.results[0]).toMatchObject({ kind: 'item-summary', subject, confidence: 'high', decidedBy: 'llm', model: 'claude-opus-5-6', inputTokens: 123, outputTokens: 45, stale: false })
    expect(ran.results[0]?.suggestion.summary).toContain('연체료')
    expect(ran.results[0]?.suggestion.reason).not.toBe('')

    // 요청의 모양: 공식 문서의 머리글과 본문 칸
    expect(seen).toHaveLength(1)
    const sent = seen[0] as Seen
    expect([sent.url, sent.headers['x-api-key'], sent.headers['anthropic-version']]).toEqual(['/v1/messages', TEST_KEY, '2026-10-21'])
    expect(sent.body).toMatchObject({ model: 'claude-opus-5-6', output_config: { effort: 'low', format: { type: 'json_schema' } } })
    expect(Object.keys(sent.body)).not.toEqual(expect.arrayContaining(['temperature', 'thinking']))
    expect(JSON.stringify(sent.body['messages'])).toContain('하루 100원')

    const egress = (await app!.inject({ url: '/api/v1/egress' })).json() as v1.EgressListResponse
    expect(egress.rows[0]).toMatchObject({ channel: 'llm', outcome: 'sent', action: 'item-summary', itemCount: 1, tokensIn: 123, tokensOut: 45, decidedBy: 'member' })
    expect(egress.rows[0]?.destination).toContain('claude-opus-5-6')
    expect(egress.tokens).toBe(168)
    expect(JSON.stringify(egress)).not.toContain(TEST_KEY)

    // 받아 둔 제안을 다시 읽습니다.
    const stored = (await post('/api/v1/llm/results', { kind: 'item-summary', subjects: [subject] })).json() as v1.LlmResultsResponse
    expect(stored.results[0]?.suggestion.summary).toBe(ran.results[0]?.suggestion.summary)
  })

  it("'이 종류는 다시 묻지 않기'를 켜면 그 종류만 묻지 않고 보내고, 풀면 다시 묻습니다", async () => {
    const ids = await ingestDocs()
    await saveKey('anthropic', TEST_KEY)
    const subject = ids['연체료 정책.md'] as string
    expect((await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject], approved: true, remember: true })).statusCode).toBe(200)

    const again = await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject] })
    expect(again.statusCode).toBe(200)
    expect(((await app!.inject({ url: '/api/v1/egress' })).json() as v1.EgressListResponse).rows[0]?.decidedBy).toBe('member-standing')
    // 다른 종류는 여전히 묻습니다.
    const category = (await post('/api/v1/categories', { name: '연체료' })).json() as v1.ClassifyCategory
    await post('/api/v1/classify/assign', { itemIds: [subject], add: [category.id] })
    expect((await post('/api/v1/llm/run', { kind: 'category-polish', subjects: [category.id] })).statusCode).toBe(409)

    const status = (await app!.inject({ method: 'DELETE', url: '/api/v1/llm/consents/item-summary' })).json() as v1.LlmStatus
    expect(status.kinds.find((row) => row.kind === 'item-summary')?.consentAt).toBeNull()
    expect((await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject] })).statusCode).toBe(409)

    // 카테고리 다듬기: 파일 이름만 가고 글은 가지 않습니다.
    seen = []
    const polished = (await post('/api/v1/llm/run', { kind: 'category-polish', subjects: [category.id], approved: true })).json() as v1.LlmRunResponse
    expect(polished.results[0]?.suggestion).toMatchObject({ name: '연체료 규정', description: '연체료의 금액과 한도를 정한 문서입니다.' })
    expect(JSON.stringify(seen[0]?.body['messages'])).toContain('연체료 정책.md')
    expect(JSON.stringify(seen[0]?.body['messages'])).not.toContain('하루 100원')
  })

  it('비밀 값 의심 자료는 보내지 않고, 키가 틀리면 까닭을 알리며, 모양이 틀린 답은 쓰지 않습니다', async () => {
    const ids = await ingestDocs()
    await saveKey('anthropic', TEST_KEY)
    const secret = ids['설정.txt'] as string
    const plan = (await post('/api/v1/llm/plan', { kind: 'item-summary', subjects: [secret] })).json() as v1.LlmPlan
    expect([plan.count, plan.skipped.length]).toEqual([0, 1])
    const ran = (await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [secret], approved: true })).json() as v1.LlmRunResponse
    expect([ran.results.length, ran.skipped.length]).toEqual([0, 1])
    expect(seen).toHaveLength(0)

    const subject = ids['연체료 정책.md'] as string
    nextReply = { status: 401 }
    const refused = (await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject], approved: true })).json() as v1.LlmRunResponse
    expect(refused.results).toEqual([])
    expect(refused.failed[0]?.reason).toContain('키')
    expect(JSON.stringify(refused)).not.toContain(TEST_KEY)

    nextReply = { stop: 'refusal' }
    expect(((await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject], approved: true })).json() as v1.LlmRunResponse).failed[0]?.reason).toContain('거절')

    nextReply = { value: { summary: 42 } }
    const bad = (await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [subject], approved: true })).json() as v1.LlmRunResponse
    expect([bad.results.length, bad.failed.length]).toEqual([0, 1])
    expect(((await post('/api/v1/llm/results', { kind: 'item-summary', subjects: [subject] })).json() as v1.LlmResultsResponse).results).toEqual([])
  })

  it('OpenAI 키로 바꿔 쓸 수 있고, 연결 확인은 자료 없이 짧은 글만 보냅니다', async () => {
    const ids = await ingestDocs()
    await saveKey('anthropic', TEST_KEY)
    await saveKey('openai', TEST_OPENAI_KEY)
    const status = (await app!.inject({ method: 'PATCH', url: '/api/v1/llm/settings', headers: json, payload: JSON.stringify({ activeProvider: 'openai', openaiModel: 'gpt-5-mini' }) })).json() as v1.LlmStatus
    expect([status.active, status.providers[1]?.model]).toEqual(['openai', 'gpt-5-mini'])

    const ran = (await post('/api/v1/llm/run', { kind: 'item-summary', subjects: [ids['연체료 정책.md']], approved: true })).json() as v1.LlmRunResponse
    expect(ran.results[0]).toMatchObject({ provider: 'openai', model: 'gpt-5-mini', inputTokens: 77, outputTokens: 11 })
    expect([seen[0]?.url, seen[0]?.headers['authorization']]).toEqual(['/v1/chat/completions', `Bearer ${TEST_OPENAI_KEY}`])

    seen = []
    const tested = (await post('/api/v1/llm/keys/anthropic/test', {})).json() as v1.LlmTestResponse
    expect([tested.ok, tested.inputTokens]).toEqual([true, 123])
    expect(JSON.stringify(seen[0]?.body)).not.toContain('연체료')
    expect(((await app!.inject({ url: '/api/v1/egress' })).json() as v1.EgressListResponse).rows[0]).toMatchObject({ action: 'connection-test', itemCount: 0 })
  })
})
