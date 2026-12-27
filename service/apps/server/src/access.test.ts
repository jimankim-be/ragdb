/**
 * 잠금 · 화면 내기 · 전송 관문 · MCP — 실제 장부와 실제 일꾼으로 한 번 돌려 봅니다(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 만든 가상의 글 파일입니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { createQueries } from '@ragdb/queries'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from './app.ts'
import { createEgressGate } from './egress.ts'
import { loadOrCreateAccessKey, readAccessKey, sessionTokenOf } from './lock.ts'
import { assembleServices, type Services } from './main.ts'
import { createMcpServer, runMcpStdio } from './mcp/server.ts'
import { createMcpTools } from './mcp/tools.ts'
import { resolveInside } from './static.ts'

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-access-')
  docs = createTempDir('ragdb-access-docs-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  docs.cleanup()
  await temp.cleanup()
})

const json = { 'content-type': 'application/json' }

describe('잠금', () => {
  it('열쇠는 데이터 폴더의 파일에 한 번 만들고 다시 읽습니다', () => {
    expect(readAccessKey(temp.home)).toBeNull()
    const first = loadOrCreateAccessKey(temp.home)
    expect([first.created, /^[0-9a-f]{64}$/.test(first.key)]).toEqual([true, true])
    expect(loadOrCreateAccessKey(temp.home)).toMatchObject({ key: first.key, created: false })
    expect(readAccessKey(temp.home)).toBe(first.key)
  })

  it('켜면 /api 는 쿠키나 Bearer 열쇠가 있어야 하고, 화면에서 열쇠를 붙여 넣어 열 수 있습니다. 주지 않으면 잠금 없이 돕니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    const { key } = loadOrCreateAccessKey(temp.home)
    app = await buildApp(services, { lock: { key } })
    const cookie = `ragdb_access=${sessionTokenOf(key)}`

    expect((await app.inject({ url: '/api/summary' })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/none' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/v1/sources', headers: json, payload: '{}' })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/summary', headers: { cookie: `ragdb_access=${key}` } })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/summary', headers: { cookie } })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/summary', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/v1/lock' })).json()).toEqual({ enabled: true, unlocked: false })
    expect((await app.inject({ url: '/api/v1/lock', headers: { cookie } })).json()).toEqual({ enabled: true, unlocked: true })

    const wrong = await app.inject({ method: 'POST', url: '/api/v1/unlock', headers: json, payload: JSON.stringify({ key: 'x' }) })
    expect([wrong.statusCode, wrong.headers['set-cookie']]).toEqual([401, undefined])
    const pasted = await app.inject({ method: 'POST', url: '/api/v1/unlock', headers: json, payload: JSON.stringify({ key }) })
    expect([pasted.statusCode, String(pasted.headers['set-cookie']).startsWith(`${cookie};`)]).toEqual([200, true])
    // 다른 사이트의 화면이 쿠키를 실어 불러도 Origin 검사가 먼저 막습니다.
    expect((await app.inject({ url: '/api/summary', headers: { cookie, origin: 'http://evil.example' } })).statusCode).toBe(403)

    const open = await buildApp(services)
    try {
      expect((await open.inject({ url: '/api/summary' })).statusCode).toBe(200)
      expect((await open.inject({ url: '/api/v1/lock' })).json()).toEqual({ enabled: false, unlocked: true })
    } finally {
      await open.close()
    }
  })
})

describe('화면 내기', () => {
  it('정해 둔 폴더 안의 파일만 내고, /api 의 없는 주소는 그대로 404 와 { message } 입니다', async () => {
    const web = join(docs.path, 'web')
    mkdirSync(join(web, 'assets'), { recursive: true })
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>가상 화면</title>')
    writeFileSync(join(web, 'assets', 'app-abc.js'), 'console.log(1)')
    writeFileSync(join(docs.path, 'outside.txt'), '밖의 파일')
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services, { webDir: web, lock: { key: loadOrCreateAccessKey(temp.home).key } })

    const index = await app.inject({ url: '/' })
    expect([index.statusCode, index.headers['content-type'], index.body.includes('가상 화면')]).toEqual([200, 'text/html; charset=utf-8', true])
    const asset = await app.inject({ url: '/assets/app-abc.js' })
    expect([asset.statusCode, asset.headers['content-type'], asset.headers['cache-control']]).toEqual([200, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable'])
    for (const url of ['/../outside.txt', '/%2e%2e/outside.txt', '/..%5coutside.txt', '/assets/../../outside.txt', '/nope.js']) {
      expect([url, (await app.inject({ url })).statusCode]).toEqual([url, 404])
    }
    expect(resolveInside(web, '/../outside.txt')).toBeNull()
    expect(resolveInside(web, '/c:/x')).toBeNull()
    // 화면은 잠그지 않지만 /api 는 잠겨 있고, 열면 없는 주소는 API 의 404 입니다.
    expect((await app.inject({ url: '/api/none' })).statusCode).toBe(401)
    const missing = await app.inject({ url: '/api/none', headers: { authorization: `Bearer ${readAccessKey(temp.home)}` } })
    expect([missing.statusCode, missing.json()]).toEqual([404, { message: '없는 주소입니다: GET /api/none' }])
    expect((await app.inject({ method: 'POST', url: '/', headers: json, payload: '{}' })).statusCode).toBe(404)
  })
})

/** 가상의 글 파일 셋(하나는 비밀 값이 든 것)을 넣고 끝날 때까지 기다립니다 */
async function ingestDocs(): Promise<Scope> {
  writeFileSync(join(docs.path, '연체료 정책.md'), '# 연체료 정책\n\n연체료는 하루 100원입니다.\n최대 3000원까지 받습니다.\n')
  writeFileSync(join(docs.path, '대출 안내.txt'), '대출 기간은 14일입니다.\n연체료는 정책 문서를 봅니다.\n')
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
  const scope = await services.auth.resolve()
  if (scope.status !== 'ok') throw new Error('scope')
  return scope.value
}

describe('MCP 서버와 전송 관문', () => {
  it('stdio 로 초기화 · 도구 목록 · 검색 · 목록 · 읽기를 하고, 비밀 의심 자료는 내주지 않으며, 나간 것과 막은 것이 전송 기록에 남습니다', async () => {
    const scope = await ingestDocs()
    const s = services as Services
    const gate = createEgressGate({ store: s.store, clock: s.clock })
    const tools = createMcpTools({ store: s.store, search: s.search, extractor: s.extractor, queries: createQueries({ store: s.store, clock: s.clock }), gate, scope })
    const server = createMcpServer({ tools, version: '0.0.0' })

    const input = new PassThrough()
    const output = new PassThrough()
    const answers: Array<Record<string, any>> = []
    let buffer = ''
    output.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        answers.push(JSON.parse(buffer.slice(0, at)))
        buffer = buffer.slice(at + 1)
      }
    })
    const done = runMcpStdio(server, input, output)
    let nextId = 0
    const ask = async (method: string, params?: unknown): Promise<Record<string, any>> => {
      const id = (nextId += 1)
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (const started = Date.now(); Date.now() - started < 10_000; await sleep(5)) {
        const answer = answers.find((one) => one.id === id)
        if (answer !== undefined) return answer
      }
      throw new Error(`답이 오지 않았습니다: ${method}`)
    }
    const callTool = async (name: string, args: unknown): Promise<{ text: string; isError: boolean }> => {
      const answer = await ask('tools/call', { name, arguments: args })
      return { text: answer.result.content[0].text as string, isError: answer.result.isError as boolean }
    }

    const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-claude', version: '1.2.3' } })
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ragdb' } })
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    input.write('이것은 JSON 이 아닙니다\n')
    expect((await ask('ping')).result).toEqual({})
    expect(answers.some((one) => one.id === null && one.error?.code === -32700)).toBe(true)
    const listed = await ask('tools/list')
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['search_text', 'search_meaning', 'list_items', 'read_item', 'list_sources', 'list_categories'])
    expect(listed.result.tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true)
    expect((await ask('resources/list')).error.code).toBe(-32601)
    expect((await ask('tools/call', { name: 'delete_item', arguments: {} })).error.code).toBe(-32602)

    const found = await callTool('search_text', { query: '연체료' })
    expect(found.isError).toBe(false)
    expect(found.text).toContain('연체료 정책.md')
    expect(found.text).toContain('대출 안내.txt')
    expect(found.text).not.toContain('설정.txt')

    const items = await callTool('list_items', {})
    expect(items.text).toContain('자료 2건')
    expect(items.text).not.toContain('설정.txt')
    const policyId = /^(itm_\S+)\s.*연체료 정책\.md/m.exec(items.text)?.[1] as string

    const read = await callTool('read_item', { itemId: policyId, startLine: 3, maxLines: 1 })
    expect(read.isError).toBe(false)
    expect(read.text).toContain('줄 3~3 / 전체')
    expect(read.text).toContain('연체료는 하루 100원입니다.')
    expect(read.text).not.toContain('최대 3000원')

    // 비밀 의심 자료: 목록에는(화면용 조회) 있지만 MCP 는 내주지 않고, 막은 것으로 기록합니다.
    const secret = await s.store.db.selectFrom('item').select(['id', 'secret_suspect', 'quarantine_reason']).where('file_name', '=', '설정.txt').executeTakeFirstOrThrow()
    expect(secret.secret_suspect === 1 || secret.quarantine_reason !== null).toBe(true)
    const refused = await callTool('read_item', { itemId: secret.id })
    expect(refused.isError).toBe(true)
    expect(refused.text).not.toContain('wJalr')
    expect((await callTool('read_item', { itemId: 'itm_none' })).isError).toBe(true)
    expect((await callTool('search_text', {})).isError).toBe(true)
    // 관문에 직접 넣어도 막습니다(도구가 거르지 못한 경우의 마지막 문).
    expect(await gate.release(scope, { channel: 'mcp', destination: 'x', action: 'read_item', summary: 'x', itemIds: [policyId, secret.id], text: '글' })).toMatchObject({ ok: false })

    expect((await callTool('list_sources', {})).text).toContain('읽을 수 있는 자료 2건')
    expect((await callTool('list_categories', {})).isError).toBe(false)

    input.end()
    await done

    const log = (await (app as FastifyInstance).inject({ url: '/api/v1/egress' })).json() as v1.EgressListResponse
    expect([log.total, log.sent, log.refused]).toEqual([7, 5, 2])
    expect(log.rows.every((row) => row.channel === 'mcp')).toBe(true)
    expect(log.rows.filter((row) => row.destination === 'test-claude 1.2.3').length).toBe(6)
    const readRow = log.rows.find((row) => row.action === 'read_item' && row.outcome === 'sent')
    expect(readRow).toMatchObject({ itemCount: 1, itemIds: [policyId], chars: read.text.length })
    expect(readRow?.summary).toContain('연체료 정책.md')
    expect(JSON.stringify(log)).not.toContain('하루 100원')

    const setup = (await (app as FastifyInstance).inject({ url: '/api/v1/mcp/setup' })).json() as v1.McpSetupResponse
    expect(setup.args.at(-1)).toBe('mcp')
    expect(setup.env).toEqual({ RAGDB_HOME: temp.home.root })
    expect(setup.claudeCode).toContain('claude mcp add')
    expect(JSON.parse(setup.json).mcpServers.ragdb.args).toEqual(setup.args)
    expect(setup.tools).toHaveLength(6)
  })
})
