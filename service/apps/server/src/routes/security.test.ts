/**
 * 로컬 안전 장치 시험(security.ts) — Host·Origin 검사, 쓰기 요청은 JSON 본문만.
 * 포트를 열지 않고 fastify.inject 로 부릅니다. 수집 포트는 대역이고, 거절된 요청이 포트에 닿지 않는 것을 봅니다.
 */
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createNoEmbedder, ok, type BlobStore, type Closeable, type Extractor, type Ingest, type JobQueue, type JobRunner, type SearchIndex } from '@ragdb/core'
import { createItemQueries } from '@ragdb/queries'
import { createLocalAuth } from '@ragdb/store'
import { createTempHome, openTestStore, type TempHome, type TestStore } from '@ragdb/testkit'
import { buildApp, type BuildAppOptions } from '../app.ts'
import type { Services } from '../main.ts'
import { isAllowedHost, normalizeOrigin, parseHost } from '../security.ts'

const PORT = 5273
const SELF = `127.0.0.1:${PORT}`
const WEB_DEV_ORIGIN = 'http://localhost:5174'
const LIBRARY_PATH = 'X:/example/library-docs'

let temp: TempHome
let t: TestStore
let sourceId: string
/** 수집 포트에 닿은 요청 수 */
let reached = 0
let app: FastifyInstance
const apps: FastifyInstance[] = []

function makeServices(): Services {
  const ingest = {
    async registerSource(_scope: unknown, input: { path: string }) {
      reached += 1
      return ok({
        sourceId,
        created: false,
        name: '도서관 운영 문서',
        rootPath: input.path,
        rootKey: input.path.toLowerCase(),
        kind: 'folder',
        method: 'local-agent',
        storage: 'copied',
        scopePath: null,
      })
    },
  } as unknown as Ingest
  return {
    home: t.home,
    store: t.store,
    clock: t.clock,
    ids: t.ids,
    auth: createLocalAuth(t.store),
    blobStore: {} as BlobStore,
    ingest,
    jobs: { queue: {} as JobQueue, runner: {} as JobRunner },
    extractor: { list: () => [] } as unknown as Extractor,
    search: {} as SearchIndex & Closeable,
    embedder: createNoEmbedder(),
    queries: createItemQueries({ store: t.store, clock: t.clock }),
    parts: [],
    firstRun: null,
    async close() {},
  }
}

async function appWith(options: BuildAppOptions): Promise<FastifyInstance> {
  const built = await buildApp(makeServices(), options)
  apps.push(built)
  return built
}

beforeAll(async () => {
  temp = await createTempHome('ragdb-security-')
  t = await openTestStore({ home: temp.home })
  sourceId = (await t.seed.source({ name: '도서관 운영 문서', root_path: LIBRARY_PATH })).id
  await t.seed.item({ path: '규정/연체료 정책.md', content: '연체료는 하루 100원', sourceId: sourceId as never })
  app = await appWith({ port: PORT, allowedOrigins: [WEB_DEV_ORIGIN] })
})

afterAll(async () => {
  for (const built of apps) await built.close()
  await t.cleanup()
  await temp.cleanup()
})

beforeEach(() => {
  reached = 0
})

interface Sent {
  statusCode: number
  headers: Record<string, unknown>
  json(): unknown
}

/** 수집 경로를 더하는 쓰기 요청 */
async function write(headers: Record<string, string>, payload: string = JSON.stringify({ path: LIBRARY_PATH }), on: FastifyInstance = app): Promise<Sent> {
  return on.inject({ method: 'POST', url: '/api/v1/sources', headers: { host: SELF, 'content-type': 'application/json', ...headers }, payload })
}

async function read(headers: Record<string, string>, on: FastifyInstance = app): Promise<Sent> {
  return on.inject({ method: 'GET', url: '/api/summary', headers: { host: SELF, ...headers } })
}

function expectRejected(response: Sent, status: number): void {
  expect(response.statusCode).toBe(status)
  expect(String(response.headers['content-type'])).toContain('application/json')
  const body = response.json() as { message?: unknown }
  expect(Object.keys(body as object)).toEqual(['message'])
  expect(typeof body.message).toBe('string')
  expect(reached).toBe(0)
}

describe('Host 검사', () => {
  it('127.0.0.1 과 localhost 로 온 요청은 받습니다', async () => {
    expect((await read({})).statusCode).toBe(200)
    expect((await read({ host: `localhost:${PORT}` })).statusCode).toBe(200)
    expect((await read({ host: `LOCALHOST:${PORT}` })).statusCode).toBe(200)
    expect((await write({})).statusCode).toBe(200)
    expect(reached).toBe(1)
  })

  it('틀린 Host 로 보낸 쓰기 요청과 읽기 요청을 거절합니다', async () => {
    for (const host of [
      // 다른 이름으로 이 주소를 가리키게 만든 요청(DNS 바꿔치기)
      `library.example:${PORT}`,
      `127.0.0.1.library.example:${PORT}`,
      `localhost.library.example:${PORT}`,
      // 다른 포트, 포트 없음(= 80)
      '127.0.0.1:5173',
      '127.0.0.1',
      // 다른 주소 표기, 모양이 틀린 값
      `[::1]:${PORT}`,
      `0.0.0.0:${PORT}`,
      `127.0.0.1:${PORT}@library.example`,
      '',
    ]) {
      expectRejected(await write({ host }), 403)
      expectRejected(await read({ host }), 403)
    }
  })

  it('묶인 포트를 모르면(시험용 앱) 이름만 봅니다', async () => {
    const loose = await appWith({})
    expect((await read({ host: 'localhost' }, loose)).statusCode).toBe(200)
    expect((await read({ host: '127.0.0.1:9999' }, loose)).statusCode).toBe(200)
    expectRejected(await read({ host: 'library.example' }, loose), 403)
    expectRejected(await write({ host: 'library.example' }, undefined, loose), 403)
  })

  it('Host 풀이 함수', () => {
    expect(parseHost('127.0.0.1:5273')).toEqual({ name: '127.0.0.1', port: 5273 })
    expect(parseHost('Localhost')).toEqual({ name: 'localhost', port: null })
    expect(parseHost('127.0.0.1:99999')).toBeNull()
    expect(parseHost('a b')).toBeNull()
    expect(parseHost(undefined)).toBeNull()
    expect(isAllowedHost('localhost:5273', 5273)).toBe(true)
    expect(isAllowedHost('localhost:5274', 5273)).toBe(false)
    expect(isAllowedHost('localhost', 80)).toBe(true)
  })
})

describe('Origin 검사', () => {
  it('다른 사이트의 Origin 으로 보낸 쓰기 요청을 거절합니다', async () => {
    for (const origin of [
      'https://library.example',
      'http://library.example:5273',
      // 포트만 다른 같은 PC 의 다른 화면
      'http://127.0.0.1:5173',
      'http://localhost:9000',
      // http 가 아닌 출처, 모양이 틀린 값
      `https://${SELF}`,
      'null',
      'file://',
      `http://${SELF}.library.example`,
    ]) {
      expectRejected(await write({ origin }), 403)
    }
  })

  it('다른 사이트의 Origin 으로 보낸 읽기 요청도 거절하고 CORS 머리글을 내지 않습니다', async () => {
    const response = await read({ origin: 'https://library.example' })
    expectRejected(response, 403)
    expect(response.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('이 서버 자신의 Origin 과 Origin 이 없는 요청(명령줄)은 받습니다', async () => {
    expect((await write({ origin: `http://${SELF}` })).statusCode).toBe(200)
    expect((await write({ host: `localhost:${PORT}`, origin: `http://localhost:${PORT}` })).statusCode).toBe(200)
    expect((await write({})).statusCode).toBe(200)
    expect(reached).toBe(3)
    // Host 와 이름이 다른 자기 주소는 같은 출처가 아닙니다.
    reached = 0
    expectRejected(await write({ host: `localhost:${PORT}`, origin: `http://${SELF}` }), 403)
  })

  it("Origin 이 없어도 브라우저가 '다른 사이트에서 옴'이라고 알리면 거절합니다", async () => {
    expectRejected(await write({ 'sec-fetch-site': 'cross-site' }), 403)
    expect((await write({ 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200)
  })

  it('허용한 출처에는 CORS 머리글을 붙이고 사전 확인 요청에 답합니다', async () => {
    const response = await write({ origin: WEB_DEV_ORIGIN })
    expect(response.statusCode).toBe(200)
    expect(response.headers['access-control-allow-origin']).toBe(WEB_DEV_ORIGIN)
    expect(response.headers['access-control-allow-credentials']).toBeUndefined()

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/sources',
      headers: { host: SELF, origin: WEB_DEV_ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    })
    expect(preflight.statusCode).toBe(200)
    expect(String(preflight.headers['content-type'])).toContain('application/json')
    expect(preflight.headers['access-control-allow-origin']).toBe(WEB_DEV_ORIGIN)
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('POST')
    expect(String(preflight.headers['access-control-allow-headers'])).toContain('Content-Type')

    // 허용하지 않은 출처의 사전 확인은 거절합니다.
    reached = 0
    const refused = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/sources',
      headers: { host: SELF, origin: 'https://library.example', 'access-control-request-method': 'POST' },
    })
    expectRejected(refused, 403)
    expect(refused.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('허용한 출처가 없으면(기본) 자기 자신 말고는 모두 거절합니다', async () => {
    const strict = await appWith({ port: PORT })
    expectRejected(await write({ origin: WEB_DEV_ORIGIN }, undefined, strict), 403)
    const own = await write({ origin: `http://${SELF}` }, undefined, strict)
    expect(own.statusCode).toBe(200)
    expect(own.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('모양이 틀린 허용 출처는 켤 때 알립니다', async () => {
    await expect(buildApp(makeServices(), { allowedOrigins: ['localhost:5174'] })).rejects.toMatchObject({ kind: 'invalid_input' })
    await expect(buildApp(makeServices(), { allowedOrigins: ['*'] })).rejects.toMatchObject({ kind: 'invalid_input' })
    expect(normalizeOrigin('HTTP://LocalHost:5174/')).toBe('http://localhost:5174')
    expect(normalizeOrigin('http://localhost:5174/path')).toBeNull()
  })
})

describe('쓰기 요청의 본문은 JSON 만', () => {
  it('다른 사이트의 양식이 사전 확인 없이 보낼 수 있는 형식을 받지 않습니다', async () => {
    const body = JSON.stringify({ path: LIBRARY_PATH })
    expectRejected(await write({ 'content-type': 'text/plain' }, body), 400)
    expectRejected(await write({ 'content-type': 'text/plain; charset=utf-8' }, body), 400)
    expectRejected(await write({ 'content-type': 'application/x-www-form-urlencoded' }, 'path=X%3A%2Fexample'), 400)
    expectRejected(await write({ 'content-type': 'multipart/form-data; boundary=x' }, '--x--'), 400)
    // Content-Type 이 없는 본문
    const bare = await app.inject({ method: 'POST', url: '/api/v1/sources', headers: { host: SELF, 'content-type': '' }, payload: body })
    expectRejected(bare, 400)
  })

  it('JSON 이 아닌 글과 원형을 건드리는 이름은 400 입니다', async () => {
    expectRejected(await write({}, '{"path": '), 400)
    expectRejected(await write({}, '{"path": "X:/example/library-docs", "__proto__": {"kind": "git"}}'), 400)
  })

  it('application/json 본문(문자 집합 표기 포함)은 받습니다', async () => {
    expect((await write({ 'content-type': 'application/json; charset=utf-8' })).statusCode).toBe(200)
    expect((await write({ 'content-type': 'Application/JSON' })).statusCode).toBe(200)
    expect(reached).toBe(2)
  })
})

describe('응답 머리글', () => {
  it('성공과 거절 모두 X-Content-Type-Options: nosniff 를 붙입니다', async () => {
    expect((await read({})).headers['x-content-type-options']).toBe('nosniff')
    expect((await read({ host: 'library.example' })).headers['x-content-type-options']).toBe('nosniff')
  })
})
