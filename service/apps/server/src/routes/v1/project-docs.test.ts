/**
 * /api/v1/projects/:id/docs — 지어낸 도서관 저장소를 실제로 받아, 포트를 연 서버(빈 포트, 127.0.0.1)로 봅니다.
 * 응답은 모두 계약의 스키마로 다시 풀어 봅니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1, type ItemId } from '@ragdb/contract'
import { createGitRepoFixture, createTempDir, createTempHome, GIT_FIXTURE_DATE, hasGit, type GitRepoFixture, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'

let temp: TempHome
let work: TempDir
let repo: GitRepoFixture
let services: Services
let app: FastifyInstance
let project: string
let sourceId: string

const SPEC = 'openapi: 3.0.0\ninfo:\n  title: 대출\npaths:\n  /loans:\n    get: {}\n'

function put(rel: string, text: string): void {
  const path = join(repo.root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

async function send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const address = app.server.address()
  const host = address !== null && typeof address === 'object' ? `127.0.0.1:${address.port}` : 'localhost'
  const write = method === 'POST' || method === 'PATCH'
  const response = await app.inject({ method, url, headers: { host, ...(write ? { 'content-type': 'application/json' } : {}) }, ...(write ? { payload: JSON.stringify(body ?? {}) } : {}) })
  return { status: response.statusCode, body: response.body === '' ? null : response.json() }
}
async function ok<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> {
  const done = await send(method, url, body)
  expect([url, done.status < 300 ? 'ok' : done.body]).toEqual([url, 'ok'])
  return done.body as T
}

async function idle(): Promise<void> {
  // 요청 뒤에 이어 넣는 작업이 있으므로 잠깐 조용한지까지 봅니다.
  for (let quiet = 0, begun = Date.now(); quiet < 5; await sleep(40)) {
    const busy = await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).execute()
    quiet = busy.length === 0 ? quiet + 1 : 0
    if (Date.now() - begun > 90_000) throw new Error('뒤의 일이 끝나지 않았습니다')
  }
}
const base = (): string => `/api/v1/projects/${project}`
const seen = async (): Promise<v1.DocsResponse> => v1.DocsResponse.parse((await send('GET', `${base()}/docs`)).body)
const list = async (query = ''): Promise<v1.DocsListResponse> => v1.DocsListResponse.parse((await send('GET', `${base()}/docs/list${query}`)).body)
const rowOf = async (name: string): Promise<v1.DocRow | undefined> => (await list(`?q=${encodeURIComponent(name)}`)).rows[0]
const receive = async (): Promise<void> => {
  await ok('POST', `/api/v1/sources/${sourceId}/receive`)
  await idle()
}

describe.skipIf(!hasGit())('문서 갈래의 주소', () => {
  beforeAll(async () => {
    temp = await createTempHome('ragdb-docs-route-')
    work = createTempDir('ragdb-docs-route-work-')
    repo = createGitRepoFixture({ dir: work.path })
    put('openapi.yaml', SPEC)
    put('docs/연장 이야기.md', '# 연장 이야기\n\n## 하나\n\n## 둘\n')
    repo.git(['add', '--', 'openapi.yaml', 'docs/연장 이야기.md'])
    repo.git(['commit', '--quiet', '--no-gpg-sign', '-m', '문서'])
    services = await assembleServices({ env: temp.env, init: true, workers: 2 })
    app = await buildApp(services)
    await app.listen({ host: '127.0.0.1', port: 0 })
    sourceId = (await ok<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })).sourceId
    await receive()
    project = (await ok<v1.ProjectRow>('POST', '/api/v1/projects', { name: '대출 관리' })).id
    const [first] = (await ok<v1.RepoListResponse>('GET', '/api/v1/repos')).repos as [v1.RepoRow]
    await ok('POST', `${base()}/items`, { action: 'link', repoId: first.id })
    await idle()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await services?.close()
    repo?.cleanup()
    work?.cleanup()
    await temp?.cleanup()
  })

  it('저장소를 이으면 부르지 않아도 뒤에서 읽고, 확실한 것만 나누고, 고친 날을 압니다', async () => {
    const docs = await seen()
    expect(docs).toMatchObject({ projectId: project, reading: 0, stalled: false, space: { type: 'dev', typeBy: 'rule' } })
    expect(docs.total).toBe(docs.none + docs.other + docs.kinds.reduce((sum, kind) => sum + kind.count, 0))
    expect(await rowOf('openapi.yaml')).toMatchObject({ kind: 'api', by: 'rule', clue: 'spec-openapi', changedAt: new Date(GIT_FIXTURE_DATE).toISOString() })
    expect(await rowOf('연장 이야기')).toMatchObject({ title: '연장 이야기', sections: 2 })
    const auto = v1.DocsAutoResponse.parse((await send('GET', `${base()}/docs/auto`)).body)
    expect(auto.count).toBe(docs.auto.count)
    expect(auto.rows.some((row) => row.fileName === 'openapi.yaml' && row.state === 'kept')).toBe(true)
    for (const group of docs.groups) expect((await list(`?group=${encodeURIComponent(group.key)}&limit=1`)).total).toBe(group.count)
  }, 60_000)

  it('GET 은 장부를 바꾸지 않습니다', async () => {
    const changes = async (): Promise<unknown> => [await services.store.db.selectFrom('project_doc_kind').selectAll().execute(), await services.store.db.selectFrom('project_space').selectAll().execute(), await services.store.db.selectFrom('doc_look').selectAll().execute(), (await services.store.db.selectFrom('job').select('id').execute()).length]
    const before = await changes()
    await seen()
    await list()
    await send('GET', `${base()}/docs/auto`)
    expect(await changes()).toEqual(before)
  })

  it('나누고, 아니라 하고, 되돌립니다', async () => {
    const id = (await rowOf('연장 이야기'))?.itemId as string
    const put1 = v1.DocsChangeResponse.parse((await send('POST', `${base()}/docs/kind`, { itemIds: [id], kind: 'domain' })).body)
    expect(put1.changed).toBe(1)
    expect(await rowOf('연장 이야기')).toMatchObject({ kind: 'domain', by: 'member', clue: 'pick' })
    expect(v1.DocsUndoResponse.parse((await send('POST', `${base()}/docs/undo`, { changeId: put1.changeId })).body)).toEqual({ changed: 1 })
    expect(await rowOf('연장 이야기')).toMatchObject({ kind: null, by: null })
    expect(v1.DocsChangeResponse.parse((await send('POST', `${base()}/docs/refuse`, { itemIds: [id], kind: 'domain' })).body).changed).toBe(1)

    const undone = v1.DocsChangeResponse.parse((await send('POST', `${base()}/docs/auto`, { action: 'undo' })).body)
    expect(undone.changed).toBeGreaterThan(0)
    await receive()
    expect(await rowOf('openapi.yaml')).toMatchObject({ kind: null })
    expect((await seen()).auto).toMatchObject({ count: 0, undone: undone.changed })
    expect((await ok<v1.DocsChangeResponse>('POST', `${base()}/docs/auto`, { action: 'redo' })).changed).toBe(undone.changed)
    expect(await rowOf('openapi.yaml')).toMatchObject({ kind: 'api', by: 'rule' })
  }, 90_000)

  it('확실한 것도 묻기를 켜면 새 문서를 나누지 않고, 끄면 뒤에서 나눕니다', async () => {
    expect(v1.DocsSpace.parse((await send('PATCH', `${base()}/space`, { askAll: true })).body).askAll).toBe(true)
    put('v2/openapi.yaml', `${SPEC}  /holds:\n    get: {}\n`)
    await receive()
    await ok('POST', `${base()}/items`, { action: 'link', repoId: (await ok<v1.RepoListResponse>('GET', '/api/v1/repos')).repos[0]?.id })
    await idle()
    const apis = async (): Promise<number> => (await list('?q=openapi.yaml&kind=api')).total
    expect(await apis()).toBe(1)
    await ok('PATCH', `${base()}/space`, { askAll: false })
    await idle()
    expect(await apis()).toBe(2)
  }, 90_000)

  it('이어서 읽기는 남은 것이 있을 때만 작업을 넣습니다', async () => {
    const sync = async (): Promise<v1.DocsSyncResponse> => v1.DocsSyncResponse.parse((await send('POST', `${base()}/docs/sync`)).body)
    expect(await sync()).toEqual({ started: false, reading: 0 })
    await services.store.write((trx) => trx.updateTable('doc_look').set({ version: 0 }).execute())
    expect((await seen()).stalled).toBe(true)
    expect((await sync()).started).toBe(true)
    await idle()
    expect(await seen()).toMatchObject({ reading: 0, stalled: false })
  }, 60_000)

  it('격리에서 푼 문서를 부르지 않아도 읽습니다', async () => {
    // 지어낸 열쇠입니다. 시험 안에서 이어 붙여 만듭니다.
    put('docs/열쇠 안내.md', `# 열쇠 안내\n\nkey = AKIA${'EXAMPLE'.padEnd(16, 'X')}\n`)
    await receive()
    await ok('POST', `${base()}/items`, { action: 'link', repoId: (await ok<v1.RepoListResponse>('GET', '/api/v1/repos')).repos[0]?.id })
    await idle()
    const hidden = (await rowOf('열쇠 안내')) as v1.DocRow
    expect(hidden).toMatchObject({ title: null })
    expect((await ok<v1.QuarantineDecideResponse>('POST', '/api/v1/quarantine/decide', { itemIds: [hidden.itemId], decision: 'keep' })).changed).toBe(1)
    await idle()
    expect(await rowOf('열쇠 안내')).toMatchObject({ title: '열쇠 안내' })
    expect(await seen()).toMatchObject({ reading: 0, stalled: false, dating: false })
  }, 90_000)

  it('틀린 요청은 400, 기본 프로젝트는 409, 없는 프로젝트는 404 입니다', async () => {
    const main = (await ok<v1.ProjectsResponse>('GET', '/api/v1/projects')).projects.find((row) => row.isDefault)?.id as string
    const calls: Array<['GET' | 'POST' | 'PATCH', string, unknown?]> = [
      ['GET', 'docs'], ['GET', 'docs/list'], ['GET', 'docs/auto'],
      ['POST', 'docs/kind', { itemIds: ['itm_x'], kind: 'api' }], ['POST', 'docs/refuse', { itemIds: ['itm_x'], kind: 'api' }],
      ['POST', 'docs/undo', { changeId: 'kch_01ke5q860047c4fezdqk8yzg12' }], ['POST', 'docs/auto', { action: 'undo' }], ['POST', 'docs/sync'], ['PATCH', 'space', { askAll: true }],
    ]
    for (const [method, path, body] of calls) {
      expect([path, (await send(method, `/api/v1/projects/${main}/${path}`, body)).status]).toEqual([path, 409])
      expect([path, (await send(method, `/api/v1/projects/prj_none/${path}`, body)).status]).toEqual([path, 404])
    }
    for (const [method, path, body] of [['POST', 'docs/kind', { itemIds: [], kind: 'api' }], ['POST', 'docs/kind', { itemIds: ['itm_x'], kind: 'decided' }], ['POST', 'docs/auto', { action: 'redo', askAll: true }], ['PATCH', 'space', {}], ['PATCH', 'space', { names: { design: '용어' } }], ['GET', 'docs/list?limit=9999']] as const) {
      expect([path, (await send(method, `${base()}/${path}`, body)).status]).toEqual([path, 400])
    }
  })

  it('묶음을 되돌리면 읽어 둔 사실을 지우고 정한 갈래는 남깁니다. 다시 받으면 그대로 돌아옵니다', async () => {
    const id = (await rowOf('연장 이야기'))?.itemId as string
    await ok('POST', `${base()}/docs/kind`, { itemIds: [id], kind: 'design' })
    const looks = async () => (await services.store.db.selectFrom('doc_look').select('item_id').where('item_id', '=', id as ItemId).execute()).length
    expect(await looks()).toBe(1)
    const batches = await services.store.db.selectFrom('batch').select('id').orderBy('no', 'desc').execute()
    for (const batch of batches) await send('POST', `/api/v1/batches/${batch.id}/revert`)
    await idle()
    expect(await looks()).toBe(0)
    expect((await seen()).total).toBe(0)
    await receive()
    expect(await rowOf('연장 이야기')).toMatchObject({ kind: 'design', by: 'member', title: '연장 이야기' })
  }, 120_000)

  it('형식을 골라 만들 수 있고, 지우면 형식과 갈래의 줄이 함께 지워집니다', async () => {
    const other = await ok<v1.ProjectRow>('POST', '/api/v1/projects', { name: '열람실', type: 'basic' })
    expect(v1.DocsResponse.parse((await send('GET', `/api/v1/projects/${other.id}/docs`)).body).space).toMatchObject({ type: 'basic', typeBy: 'member' })
    const id = (await rowOf('연장 이야기'))?.itemId as string
    await ok('POST', `/api/v1/projects/${other.id}/items`, { action: 'link', itemIds: [id] })
    await idle()
    await ok('POST', `/api/v1/projects/${other.id}/docs/kind`, { itemIds: [id], kind: 'decided' })
    await ok('POST', `/api/v1/projects/${other.id}/items`, { action: 'unlink', itemIds: [id] })
    await ok('DELETE', `/api/v1/projects/${other.id}`)
    for (const table of ['project_doc_kind', 'project_space'] as const) expect(await services.store.db.selectFrom(table).select('project_id').where('project_id', '=', other.id as never).execute()).toEqual([])
    expect(await rowOf('연장 이야기')).toMatchObject({ kind: 'design' })
  }, 60_000)
})
