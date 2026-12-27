/**
 * 흩어진 것 찾기와 프로젝트의 새 길 — 길로 불러 봅니다(fastify.inject. 한 시험만 운영체제가 고른 빈 포트를 잠깐 엽니다).
 *
 *   읽기만 함   찾기 길을 부르기 전과 뒤에 장부의 모든 표가 같고, 쓰기 트랜잭션과 본문 읽기가 한 번도 불리지 않습니다.
 *   보호        새 길도 지금 길과 같은 검사(Host · Origin · 잠금 열쇠 · 쓰기 본문은 JSON)를 받습니다. 새 길을 위한 예외가 없습니다.
 *   주소 길이   저장소 id 200개 + 수집 경로 id 50개 + 80자 이름을 실은 GET 이 inject 와 실제 연결 둘 다에서 답합니다.
 *
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import { createNoEmbedder, failed, type BlobStore, type Closeable, type Extractor, type Ingest, type JobQueue, type JobRunner, type SearchIndex } from '@ragdb/core'
import { createItemQueries } from '@ragdb/queries'
import { createLocalAuth, LEDGER_TABLES, type Store } from '@ragdb/store'
import { createTempHome, openTestStore, seedScatterWorld, type ScatterWorld, type TempHome, type TestStore } from '@ragdb/testkit'
import { buildApp, type BuildAppOptions } from '../app.ts'
import type { Services } from '../main.ts'
import { serve } from '../serve.ts'

/** inject 가 Host 머리글에 적는 포트(실제로 열지 않습니다) */
const PORT = 5291
const SELF = `127.0.0.1:${PORT}`
const RUN = 'run000000001'

let temp: TempHome
let t: TestStore
let world: ScatterWorld
let app: FastifyInstance
let locked: FastifyInstance
/** 이 시험에서만 쓰는 열쇠(파일에 적지 않습니다) */
const lockKey = randomBytes(32).toString('hex')
const apps: FastifyInstance[] = []
/** 찾기 길이 부르면 안 되는 것들이 불린 수 */
const calls = { write: 0, readText: 0 }

function makeServices(): Services {
  // 쓰기 트랜잭션을 세는 장부(읽기 연결은 그대로)
  const store = Object.create(t.store) as Store
  store.write = ((fn: Parameters<Store['write']>[0]) => {
    calls.write += 1
    return t.store.write(fn)
  }) as Store['write']
  const extractor = {
    list: () => [],
    readText: async () => {
      calls.readText += 1
      return failed('not_found', '이 시험은 글을 읽지 않습니다')
    },
  } as unknown as Extractor
  return {
    home: t.home,
    store,
    clock: t.clock,
    ids: t.ids,
    auth: createLocalAuth(t.store),
    blobStore: {} as BlobStore,
    ingest: {} as Ingest,
    jobs: { queue: {} as JobQueue, runner: {} as JobRunner },
    extractor,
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
  temp = await createTempHome('ragdb-scatter-routes-')
  t = await openTestStore({ home: temp.home })
  world = await seedScatterWorld(t, { fillers: 25 })
  app = await appWith({ port: PORT })
  locked = await appWith({ port: PORT, lock: { key: lockKey } })
})

afterAll(async () => {
  for (const built of apps) await built.close()
  await t.cleanup()
  await temp.cleanup()
})

beforeEach(() => {
  calls.write = 0
  calls.readText = 0
})

interface Sent {
  statusCode: number
  headers: Record<string, unknown>
  body: string
  json(): unknown
}

const queryOf = (params: Record<string, string>): string => new URLSearchParams(params).toString()
const frameQuery = (): Record<string, string> => ({ repoIds: world.ask.repoIds.join(','), sourceIds: world.ask.sourceIds.join(','), name: world.ask.name })

async function get(url: string, headers: Record<string, string> = {}, on: FastifyInstance = app): Promise<Sent> {
  return on.inject({ method: 'GET', url, headers: { host: SELF, ...headers } })
}

async function send(method: 'POST' | 'DELETE' | 'PATCH', url: string, body: unknown, headers: Record<string, string> = {}, on: FastifyInstance = app): Promise<Sent> {
  if (body === undefined) return on.inject({ method, url, headers: { host: SELF, ...headers } })
  return on.inject({ method, url, headers: { host: SELF, 'content-type': 'application/json', ...headers }, payload: typeof body === 'string' ? body : JSON.stringify(body) })
}

/** 장부의 모든 표의 줄 수와 내용 지문 */
async function ledgerPrint(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const table of [...LEDGER_TABLES, 'schema_migration']) {
    const rows = (await sql<Record<string, unknown>>`select * from ${sql.table(table)} order by rowid`.execute(t.store.db)).rows
    out[table] = `${rows.length}:${createHash('sha256').update(JSON.stringify(rows)).digest('hex')}`
  }
  return out
}

async function newProject(name: string): Promise<string> {
  const made = await send('POST', '/api/v1/projects', { name })
  expect(made.statusCode).toBe(200)
  return (made.json() as v1.ProjectRow).id
}

function expectMessage(response: Sent, status: number, part?: string): void {
  expect(response.statusCode).toBe(status)
  expect(String(response.headers['content-type'])).toContain('application/json')
  const body = response.json() as { message?: unknown }
  expect(typeof body.message).toBe('string')
  if (part !== undefined) expect(String(body.message)).toContain(part)
}

describe('찾기는 읽기만 합니다', () => {
  it('찾기와 묶음 줄을 부르기 전과 뒤에 장부의 모든 표가 같고, 쓰기 트랜잭션 · 본문 읽기가 한 번도 불리지 않습니다', async () => {
    const before = await ledgerPrint()
    const found = await get(`/api/v1/scattered?${queryOf(frameQuery())}`)
    expect(found.statusCode).toBe(200)
    const body = found.json() as v1.ScatteredResponse
    expect(body.total).toEqual({ items: 10, sure: 4, likely: 3, ask: 3 })
    expect(body.bundles).toHaveLength(8)
    for (const bundle of body.bundles) {
      const items = await get(`/api/v1/scattered/items?${queryOf({ ...frameQuery(), bundle: bundle.key })}`)
      expect(items.statusCode).toBe(200)
      expect((items.json() as v1.ScatteredItemsResponse).rows.map((row) => row.itemId)).toEqual(bundle.itemIds)
    }
    // 같은 물음을 다시 해도 같다(서버에 남긴 것이 없다)
    expect((await get(`/api/v1/scattered?${queryOf(frameQuery())}`)).json()).toEqual(body)
    expectMessage(await get(`/api/v1/scattered/items?${queryOf({ ...frameQuery(), bundle: 'b_0000000000000000' })}`), 404, '묶음을 찾지 못했습니다')
    expectMessage(await get(`/api/v1/scattered?${queryOf({ projectId: 'prj_ghost' })}`), 404, '프로젝트를 찾지 못했습니다')
    expect(calls).toEqual({ write: 0, readText: 0 })
    expect(await ledgerPrint()).toEqual(before)
  })

  it('프로젝트로 물어도, 프로젝트 하나와 그 자료 줄을 읽어도 장부가 그대로입니다', async () => {
    const projectId = await newProject('읽기만 보는 곳')
    for (const repoId of world.ask.repoIds) expect((await send('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', repoId, via: 'frame', runId: RUN })).statusCode).toBe(200)
    expect((await send('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', sourceId: world.sources.frame, via: 'frame', runId: RUN })).json()).toMatchObject({ matched: 3, changed: 3 })
    calls.write = 0
    const before = await ledgerPrint()
    const found = await get(`/api/v1/scattered?${queryOf({ projectId })}`)
    expect(found.statusCode).toBe(200)
    expect((found.json() as v1.ScatteredResponse).total.items).toBe(10)
    const detail = await get(`/api/v1/projects/${projectId}`)
    expect(detail.statusCode).toBe(200)
    expect(detail.json()).toMatchObject({ project: { name: '읽기만 보는 곳', items: 7, repos: 2 }, byLink: { frame: 7 }, outside: 3, excluded: 0 })
    const list = await get(`/api/v1/projects/${projectId}/items?where=outside&link=frame&limit=2`)
    expect(list.statusCode).toBe(200)
    expect(list.json()).toMatchObject({ projectId, total: 3, limit: 2, offset: 0 })
    expect((await get('/api/v1/projects')).json()).toMatchObject({ projects: expect.arrayContaining([expect.objectContaining({ id: projectId, items: 7, repos: 2 })]) })
    expect(calls).toEqual({ write: 0, readText: 0 })
    expect(await ledgerPrint()).toEqual(before)
    // 뒷정리: 이 틀이 이은 것만 빼고, 빈 프로젝트를 지운다
    expect((await send('POST', `/api/v1/projects/${projectId}/items`, { action: 'unlink', runId: RUN })).json()).toEqual({ projectId, action: 'unlink', matched: 7, changed: 7, removedAt: null })
    expect((await send('DELETE', `/api/v1/projects/${projectId}`, undefined)).json()).toEqual({ projectId, deleted: true, clearedLinks: 0 })
  })

  it('답에 원격 주소 · 자격 정보 · 절대 경로가 없습니다', async () => {
    // 원격 주소에 자격 정보가 남아 있는 저장소(옛 판이 지우지 못하고 적어 둔 것처럼)
    await t.store.write((trx) => trx.updateTable('git_repo').set({ remote_url: 'https://reader:EXAMPLE-TOKEN@git.library.example/circulation/loan-api.git' }).where('id', '=', world.repos.loanApi).execute())
    const texts: string[] = []
    const found = await get(`/api/v1/scattered?${queryOf(frameQuery())}`)
    texts.push(found.body)
    for (const bundle of (found.json() as v1.ScatteredResponse).bundles) texts.push((await get(`/api/v1/scattered/items?${queryOf({ ...frameQuery(), bundle: bundle.key })}`)).body)
    expect(texts.join('\n')).toContain('circulation')
    for (const banned of ['EXAMPLE-TOKEN', 'reader:', 'git.library.example', 'https://', 'X:/example', 'X:\\\\example', temp.root]) expect(texts.some((text) => text.includes(banned))).toBe(false)
  })
})

describe('새 길의 입력 검사', () => {
  it('조회의 모르는 칸 · 뼈대 없는 물음 · 틀린 id 는 400 입니다', async () => {
    expectMessage(await get(`/api/v1/scattered?${queryOf({ ...frameQuery(), skip: 'loan' })}`), 400, '모르는 칸')
    expectMessage(await get('/api/v1/scattered'), 400, '가운데 하나는 있어야 합니다')
    expectMessage(await get(`/api/v1/scattered?${queryOf({ name: '대출' })}`), 400)
    expectMessage(await get(`/api/v1/scattered?${queryOf({ repoIds: 'loan-api' })}`), 400, 'repo_ 로 시작하는')
    expectMessage(await get(`/api/v1/scattered/items?${queryOf(frameQuery())}`), 400)
    expectMessage(await get(`/api/v1/scattered/items?${queryOf({ ...frameQuery(), bundle: '../x' })}`), 400, '묶음 열쇠')
    expectMessage(await get(`/api/v1/projects/${t.scope.projectId}/items?force=1`), 400, '모르는 칸')
    expectMessage(await get(`/api/v1/projects/${t.scope.projectId}/items?limit=500`), 400)
    expectMessage(await get('/api/v1/projects/loan'), 400)
    expectMessage(await get('/api/v1/projects/prj_ghost'), 404)
    expectMessage(await get('/api/v1/projects/prj_ghost/items'), 404)
    expectMessage(await send('DELETE', '/api/v1/projects/loan', undefined), 400)
    expectMessage(await send('DELETE', '/api/v1/projects/prj_ghost', undefined), 404)
  })

  it('잇기 · 빼기의 틀린 본문은 400 이고 장부가 그대로입니다', async () => {
    const projectId = await newProject('본문 검사')
    const before = await ledgerPrint()
    const url = `/api/v1/projects/${projectId}/items`
    for (const body of [
      { action: 'link', itemIds: [world.hit.n1], repoId: world.repos.loanApi },
      { action: 'link' },
      { action: 'unlink', itemIds: [world.hit.n1], via: 'manual' },
      { action: 'link', itemIds: [world.hit.n1], runId: RUN },
      { action: 'unlink', itemIds: [world.hit.n1], runId: RUN },
      { action: 'link', repoId: world.repos.loanApi, via: 'frame', runId: 'RUN' },
      { action: 'link', repoId: world.repos.loanApi, force: true },
    ]) {
      expectMessage(await send('POST', url, body), 400)
    }
    expectMessage(await send('POST', url, { action: 'link', repoId: 'repo_ghost' }), 404, '저장소를 찾지 못했습니다')
    expectMessage(await send('POST', `/api/v1/projects/${t.scope.projectId}/items`, { action: 'unlink', repoId: world.repos.loanApi }), 409, '기본 프로젝트에서는 통째로 뺄 수 없습니다')
    expect(await ledgerPrint()).toEqual(before)
    expect((await send('DELETE', `/api/v1/projects/${projectId}`, undefined)).statusCode).toBe(200)
  })

  it('지우기: 기본 프로젝트와 자료가 이어진 프로젝트는 409, 빈 프로젝트만 지워집니다', async () => {
    const projectId = await newProject('지우기 검사')
    expect((await send('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', itemIds: [world.hit.n1] })).json()).toMatchObject({ matched: 1, changed: 1 })
    const before = await ledgerPrint()
    expectMessage(await send('DELETE', `/api/v1/projects/${t.scope.projectId}`, undefined), 409, '기본 프로젝트는 지울 수 없습니다')
    expectMessage(await send('DELETE', `/api/v1/projects/${projectId}`, undefined), 409, '이어진 자료 1개')
    expect(await ledgerPrint()).toEqual(before)
    expect((await send('POST', `/api/v1/projects/${projectId}/items`, { action: 'unlink', itemIds: [world.hit.n1] })).statusCode).toBe(200)
    const gone = await send('DELETE', `/api/v1/projects/${projectId}`, undefined)
    expect(gone.statusCode).toBe(200)
    expect(gone.json()).toEqual({ projectId, deleted: true, clearedLinks: 1 })
    expectMessage(await get(`/api/v1/projects/${projectId}`), 404)
    // 지운 프로젝트를 X-Project 로 실은 요청은 지금 동작대로 404 입니다(화면은 지우기 전에 기본으로 바꿉니다).
    expect((await get('/api/v1/projects', { 'x-project': projectId })).statusCode).toBe(404)
  })
})

describe('새 길도 같은 보호를 받습니다', () => {
  let projectId: string
  /** 새 길과 고친 길 전부: [메서드, 주소, 본문] */
  let routes: [method: 'GET' | 'POST' | 'DELETE', url: string, body: unknown][]

  beforeAll(async () => {
    projectId = await newProject('보호 검사')
    routes = [
      ['GET', `/api/v1/scattered?${queryOf(frameQuery())}`, undefined],
      ['GET', `/api/v1/scattered/items?${queryOf({ ...frameQuery(), bundle: 'b_0000000000000000' })}`, undefined],
      ['GET', `/api/v1/projects/${projectId}`, undefined],
      ['GET', `/api/v1/projects/${projectId}/items`, undefined],
      ['POST', `/api/v1/projects/${projectId}/items`, { action: 'link', repoId: world.repos.loanApi, via: 'frame', runId: RUN }],
      ['POST', `/api/v1/projects/${projectId}/items`, { action: 'unlink', runId: RUN }],
      ['DELETE', `/api/v1/projects/${projectId}`, undefined],
    ]
  })

  const call = (route: (typeof routes)[number], headers: Record<string, string>, on: FastifyInstance = app): Promise<Sent> => (route[0] === 'GET' ? get(route[1], headers, on) : send(route[0], route[1], route[2], headers, on))

  it('틀린 Host, 다른 사이트의 Origin, 다른 사이트에서 왔다는 표시가 붙은 요청은 모두 403 이고 장부가 그대로입니다', async () => {
    const before = await ledgerPrint()
    for (const route of routes) {
      const rejected: Record<string, string>[] = [
        { host: `library.example:${PORT}` },
        { host: '127.0.0.1:5173' },
        { host: `127.0.0.1.library.example:${PORT}` },
        { origin: 'https://library.example' },
        { origin: 'http://127.0.0.1:5173' },
        { origin: 'null' },
        { 'sec-fetch-site': 'cross-site' },
      ]
      for (const headers of rejected) expectMessage(await call(route, headers), 403)
    }
    expect(calls.write).toBe(0)
    expect(await ledgerPrint()).toEqual(before)
  })

  it('잠금을 켜면 열쇠 없이는 401 이고, 틀린 열쇠도 401 입니다. 장부가 그대로입니다', async () => {
    const before = await ledgerPrint()
    for (const route of routes) {
      expectMessage(await call(route, {}, locked), 401)
      expectMessage(await call(route, { authorization: `Bearer ${'0'.repeat(64)}` }, locked), 401)
    }
    expect(calls.write).toBe(0)
    expect(await ledgerPrint()).toEqual(before)
  })

  it('쓰기 길의 본문은 JSON 만 받습니다(다른 사이트의 양식이 사전 확인 없이 보낼 수 있는 형식은 400)', async () => {
    const before = await ledgerPrint()
    const body = JSON.stringify({ action: 'link', repoId: world.repos.loanApi })
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      expectMessage(await send('POST', `/api/v1/projects/${projectId}/items`, body, { 'content-type': type }), 400)
      expectMessage(await send('DELETE', `/api/v1/projects/${projectId}`, body, { 'content-type': type }), 400)
    }
    expect(await ledgerPrint()).toEqual(before)
  })

  it('열쇠가 맞고 자기 자신에게서 온 요청은 받습니다(마지막에 빈 프로젝트를 지웁니다)', async () => {
    const auth = { authorization: `Bearer ${lockKey}`, origin: `http://${SELF}` }
    const statuses: number[] = []
    for (const route of routes) statuses.push((await call(route, auth, locked)).statusCode)
    // 묶음 열쇠는 지어낸 것이라 404, 나머지는 200. 잇고(4개) → 그 실행을 빼고 → 지운다.
    expect(statuses).toEqual([200, 404, 200, 200, 200, 200, 200])
    expectMessage(await get(`/api/v1/projects/${projectId}`), 404)
  })

  it('보호를 맡은 파일에 새 길의 이름이 없습니다(예외를 두지 않았습니다)', () => {
    for (const file of ['security.ts', 'lock.ts', 'app.ts']) {
      const text = readFileSync(join(import.meta.dirname, '..', file), 'utf8')
      expect([file, text.includes('scattered')]).toEqual([file, false])
      expect([file, /projects/.test(text)]).toEqual([file, false])
    }
  })
})

describe('주소 길이', () => {
  const repoIds = Array.from({ length: v1.SCATTER_LIMITS.repoIds }, (_, at) => `repo_01kfh${String(at).padStart(21, '0')}`)
  const sourceIds = Array.from({ length: v1.SCATTER_LIMITS.sourceIds }, (_, at) => `src_01kfh${String(at).padStart(21, '0')}`)
  const longQuery = (): string => queryOf({ repoIds: [...world.ask.repoIds, ...repoIds.slice(2)].join(','), sourceIds: [...world.ask.sourceIds, ...sourceIds.slice(1)].join(','), name: '대출 개편 '.repeat(13).trim() })

  it('저장소 id 200개 + 수집 경로 id 50개 + 긴 이름을 실은 찾기가 답합니다(inject)', async () => {
    const url = `/api/v1/scattered?${longQuery()}`
    expect(url.length).toBeGreaterThan(8000)
    const response = await get(url)
    expect(response.statusCode).toBe(200)
    // 장부에 없는 id 는 건너뛰고, 있는 뼈대로 찾는다
    expect((response.json() as v1.ScatteredResponse).frame).toEqual({ repos: 2, sources: 1, docs: 3 })
    expectMessage(await get(`/api/v1/scattered?${queryOf({ repoIds: [...repoIds, 'repo_one_more'].join(',') })}`), 400)
  })

  it('같은 주소가 실제 연결(127.0.0.1 의 빈 포트)에서도 답합니다', async () => {
    const running = await serve(makeServices(), { port: 0, lock: { key: lockKey } })
    try {
      const path = `/api/v1/scattered?${longQuery()}`
      const answer = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: running.port, path, method: 'GET', headers: { host: `127.0.0.1:${running.port}`, authorization: `Bearer ${lockKey}` } }, (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
        })
        req.on('error', reject)
        req.end()
      })
      expect(answer.status).toBe(200)
      expect((JSON.parse(answer.body) as v1.ScatteredResponse).frame).toEqual({ repos: 2, sources: 1, docs: 3 })
      expect(Buffer.byteLength(path)).toBeGreaterThan(8000)
    } finally {
      await running.close()
    }
  })
})
