/**
 * 끝에서 끝까지(뜻으로 찾기): 받기 → 읽기 → 색인 → 벡터 계산 → 섞어 찾기 · 비슷한 자료 · 거의 같은 문서.
 *
 * 임베딩은 시험용 가짜(RAGDB_EMBEDDER=fake, 글자 n-gram 해시)입니다. 모델을 내려받지 않고 네트워크에 나가지 않습니다.
 * 포트를 열지 않습니다(fastify.inject). 자료는 임시 폴더에 지어낸 도서관 대출 문서입니다.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { openVectorFile } from '../apps/server/src/embedding/vector-schema.ts'
import { assembleServices, buildApp, type Services } from '@ragdb/server'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'

const FAKE_ENV = 'RAGDB_EMBEDDER'
let temp: TempHome
let work: TempDir
let services: Services
let app: FastifyInstance
let sourceId: string | null = null
const envBefore = process.env[FAKE_ENV]

beforeEach(async () => {
  sourceId = null
  temp = await createTempHome('ragdb-e2e-embed-')
  work = createTempDir('ragdb-e2e-embed-work-')
  // 일꾼 스레드는 이 프로세스의 환경 변수를 봅니다.
  process.env[FAKE_ENV] = 'fake'
  services = await assembleServices({ env: { ...temp.env, [FAKE_ENV]: 'fake' }, init: true })
  app = await buildApp(services, { disk: { listDrives: async () => [] } })
})

afterEach(async () => {
  await app.close()
  await services.close()
  if (envBefore === undefined) delete process.env[FAKE_ENV]
  else process.env[FAKE_ENV] = envBefore
  work.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body: unknown = {}): Promise<T> {
  const response = await app.inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) } : {}) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, 200, response.body.slice(0, 300)])
  return response.json() as T
}

function put(rel: string, text: string): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  for (const begun = Date.now(); !(await done()); await sleep(50)) if (Date.now() - begun > 90_000) throw new Error(`${what} 끝나지 않았습니다`)
}

const idle = (): Promise<void> =>
  until('작업이', async () => {
    const moving = await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).executeTakeFirst()
    return moving === undefined && (await call<v1.StatusResponse>('GET', '/api/v1/status')).batches.length === 0
  })

async function receive(): Promise<void> {
  sourceId ??= (await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })).sourceId
  await call('POST', `/api/v1/sources/${sourceId}/receive`)
  await idle()
}

const state = (): Promise<v1.EmbeddingStateResponse> => call('GET', '/api/v1/embedding')
async function embed(): Promise<void> {
  await until('벡터 계산이', async () => {
    const { progress } = await state()
    return progress?.pendingDocs === 0 && !progress.running
  })
  await idle()
}

const search = (q: string, mode: 'words' | 'meaning' | 'hybrid' = 'hybrid', limit = 30): Promise<v1.SemanticSearchResponse> => call('GET', `/api/v1/search/semantic?mode=${mode}&limit=${limit}&q=${encodeURIComponent(q)}`)
const titles = (found: v1.SemanticSearchResponse): string[] => found.rows.map((row) => row.title)

describe('뜻으로 찾기', () => {
  it('꺼져 있으면 낱말로 찾고 까닭을 냅니다. 켜면 섞어 찾고, 멈추면 새 글만 계산하지 않습니다', async () => {
    put('규정/연체료.md', '# 연체료\n\n책을 늦게 돌려주면 하루에 100원이 붙습니다.\n')
    put('시설/열람실 이용.md', '# 열람실 이용\n\n열람실은 오전 9시에 열고 오후 10시에 닫습니다.\n')
    await receive()
    for (const mode of ['hybrid', 'meaning'] as const) {
      const off = await search('연체료', mode)
      expect([titles(off), off.used, off.fallback, off.model]).toEqual([['연체료.md'], ['words'], 'off', null])
    }

    await call('POST', '/api/v1/embedding/config', { provider: 'fake' })
    await embed()
    const on = await search('열람실은 몇 시에 닫습니까')
    expect([on.used, on.fallback, on.coverage, on.rows[0]?.title]).toEqual([['words', 'meaning'], null, { ready: 2, total: 2, failed: 0 }, '열람실 이용.md'])
    expect(on.rows[0]?.matched).toContain('meaning')

    expect((await call<v1.EmbeddingStateResponse>('POST', '/api/v1/embedding/pause')).paused).toBe(true)
    put('규정/대출 기간.md', '# 대출 기간\n\n일반 도서는 14일 동안 빌립니다.\n')
    await receive()
    expect(await call('POST', '/api/v1/embedding/sync')).toEqual({ started: false, pendingDocs: 1 })
    // 멈춘 동안에도 만든 데까지 뜻으로 찾고, 새 글은 낱말로 찾습니다.
    const paused = await search('대출 기간')
    expect([paused.fallback, paused.coverage, paused.pendingDocs, paused.rows[0]?.title]).toEqual([null, { ready: 2, total: 3, failed: 0 }, 1, '대출 기간.md'])
    expect((await call<v1.EmbeddingStateResponse>('POST', '/api/v1/embedding/resume')).paused).toBe(false)
    await embed()
    expect((await search('대출 기간')).coverage).toEqual({ ready: 3, total: 3, failed: 0 })
    expect((await call<v1.EmbeddingFailuresResponse>('GET', '/api/v1/embedding/failures')).rows).toEqual([])
    for (const action of ['retry', 'refresh']) {
      await call('POST', `/api/v1/embedding/${action}`)
      await embed()
    }
    expect((await state()).progress).toMatchObject({ embeddedDocs: 3, pendingDocs: 0 })
  })

  it('찾은 뒤에 벡터를 지우고 고친 글로 다시 만들면 새 글로 찾습니다', async () => {
    put('가.md', '# 대출 안내\n\n책은 14일 동안 빌립니다.\n')
    put('나.md', '# 열람실 좌석\n\n좌석은 무인 발권기에서 받습니다.\n')
    await receive()
    await call('POST', '/api/v1/embedding/config', { provider: 'fake' })
    await embed()
    expect(titles(await search('열람실 좌석', 'meaning'))[0]).toBe('나.md')
    await call('POST', '/api/v1/embedding/clear')
    put('나.md', '# 전시실 관람 시간\n\n전시실은 저녁 6시에 닫습니다.\n')
    await receive()
    await call('POST', '/api/v1/embedding/sync')
    await embed()
    const found = await search('전시실 관람 시간', 'meaning')
    expect(found.rows[0]).toMatchObject({ title: '나.md' })
    expect(found.rows[0]?.snippets[0]?.text).toContain('전시실')
    expect(found.rows[0]?.similarity).toBeGreaterThan(0.4)
  })

  it('다른 프로젝트의 가까운 글이 200개여도 이 프로젝트의 글이 나오고, 사본은 한 줄입니다', async () => {
    for (let i = 0; i < 200; i += 1) put(`행사/${i}.md`, `연체료 면제 신청 ${i}\n`)
    for (let i = 0; i < 41; i += 1) put(`사본/${i}.md`, '연체료 면제 신청 안내\n')
    put('규정/기준.md', '# 면제 기준\n\n입원하면 연체료 면제를 신청합니다. 창구에서 서류를 받습니다.\n')
    await receive()
    const { db } = services.store
    const base = await db.selectFrom('project').selectAll().executeTakeFirstOrThrow()
    await services.store.write(async (trx) => {
      const other = `${base.id.slice(0, -1)}${base.id.endsWith('0') ? '1' : '0'}` as typeof base.id
      await trx.insertInto('project').values({ ...base, id: other, name: '행사 준비', is_default: 0 }).execute()
      await trx.updateTable('project_item').set({ project_id: other }).where('item_id', 'in', trx.selectFrom('item').select('id').where('display_path', 'like', '%행사/%')).execute()
    })
    await call('POST', '/api/v1/embedding/config', { provider: 'fake' })
    await embed()
    for (const mode of ['meaning', 'hybrid'] as const) {
      const found = await search('연체료 면제 신청', mode, 10)
      expect([mode, found.rows.length, new Set(found.rows.map((row) => row.title === '기준.md')).size]).toEqual([mode, 2, 2])
      expect(found.rows.map((row) => row.copies).sort((a, b) => a - b)).toEqual([0, 40])
    }
  })

  it('비슷한 자료와 거의 같은 문서를 냅니다. 원본이 없어져도 받아 둔 글로 됩니다', async () => {
    const fee = '# 연체료 안내\n\n책을 늦게 돌려주면 연체료가 붙습니다. 하루에 100원이고 한 권마다 따로 셉니다.\n'
    put('연체료 안내.md', fee)
    put('연체료 안내 (수정).md', fee.replace('100원', '200원'))
    put('전시.md', '# 신착 도서 전시\n\n새로 들어온 책을 3층 로비에서 전시합니다.\n')
    await receive()
    await call('POST', '/api/v1/embedding/config', { provider: 'fake' })
    await embed()
    rmSync(join(work.path, '전시.md'))
    const id = (await search('연체료 안내')).rows.find((row) => row.title === '연체료 안내.md')?.itemId
    expect((await call<v1.SimilarItemsResponse>('GET', `/api/v1/items/${id}/similar`)).rows[0]?.title).toBe('연체료 안내 (수정).md')
    const near = await call<v1.NearDuplicatesResponse>('GET', '/api/v1/embedding/near-duplicates')
    expect(near.groups.map((group) => group.members.map((member) => member.title).sort())).toEqual([['연체료 안내 (수정).md', '연체료 안내.md']])
  })

  it('다시 해 볼 때가 30분 뒤여도 ragdb ingest 는 기다리지 않고 돌아옵니다', async () => {
    put('가.md', '# 대출 안내\n\n책은 14일 동안 빌립니다.\n')
    await receive()
    // 듣는 것이 없는 이 PC의 자리입니다.
    await call('POST', '/api/v1/embedding/config', { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'demo-embed' })
    await idle()
    const { id: workspaceId } = await services.store.db.selectFrom('workspace').select('id').executeTakeFirstOrThrow()
    const vectors = await openVectorFile(join(temp.home.root, 'vectors.db'))
    await vectors.write(async (trx) => void (await trx.insertInto('vec_meta').values({ key: `retry:${workspaceId}`, value: `${Date.now() + 30 * 60_000},4,busy` }).onConflict((oc) => oc.column('key').doUpdateSet({ value: `${Date.now() + 30 * 60_000},4,busy` })).execute()))
    await vectors.close()
    put('나.md', '# 반납 안내\n\n반납함은 정문 옆에 있습니다.\n')
    const env = { ...process.env, ...temp.env, RAGDB_SURVEY_SANDBOX: work.path }
    await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../bin/ragdb.mjs', import.meta.url)), 'ingest', work.path], { timeout: 60_000, env })
    expect((await state()).progress).toMatchObject({ targetDocs: 2, embeddedDocs: 0, pendingDocs: 2 })
    expect(await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).execute()).toEqual([])
  })

  it('계산하던 프로세스가 같은 글에서 거듭 죽으면 그 글만 빼고 나머지를 만듭니다', async () => {
    put('가.md', '깨진 글\n')
    put('나.md', '# 대출 안내\n\n책은 14일 동안 빌립니다.\n')
    await receive()
    const at = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href)
    const script = `import { assembleServices } from ${at('../apps/server/src/main.ts')}
import { createEmbedding } from ${at('../apps/server/src/embedding/service.ts')}
const services = await assembleServices({})
const scope = (await services.auth.resolve()).value
const fetch = async (url, init) => {
  if (url.endsWith('/api/tags')) return new Response('', { status: 404 })
  const { input } = JSON.parse(init.body)
  // 정리할 틈 없이 죽습니다.
  if (input.some((text) => text.includes('깨진'))) process.kill(process.pid, 'SIGKILL')
  return Response.json({ data: input.map((text, index) => ({ index, embedding: [1, text.length, 2] })) })
}
const embedding = createEmbedding({ store: services.store, home: services.home, extractor: services.extractor, clock: services.clock, fetch })
await embedding.configure(scope, { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'demo-embed' })
await embedding.sync(scope, { budgetMs: 20000 })
await embedding.close()
await services.close()`
    const run = async (): Promise<boolean> =>
      promisify(execFile)(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], { timeout: 30_000, env: { ...process.env, ...temp.env } }).then(
        () => true,
        (error: { stderr?: string }) => {
          expect(error.stderr ?? '').toBe('')
          return false
        },
      )
    const ended: boolean[] = []
    while (ended.length < 6 && ended.at(-1) !== true) ended.push(await run())
    expect(ended).toEqual([false, false, false, true])
    expect((await state()).progress).toMatchObject({ embeddedDocs: 1, pendingDocs: 0, failedDocs: 1 })
    expect((await call<v1.EmbeddingFailuresResponse>('GET', '/api/v1/embedding/failures')).rows.map((row) => [row.title, row.reason])).toEqual([['가.md', 'stuck']])
  })

  it('명령줄처럼 한 번 묻고 끝나는 프로세스: 답을 기다리는 동안 끝나지 않고, 받으면 닫지 않아도 끝납니다', async () => {
    const at = (name: string): string => JSON.stringify(new URL(`../apps/server/src/embedding/${name}`, import.meta.url).href)
    const script = `import { createFinder } from ${at('finder.ts')}
const finder = createFinder({ homeRoot: ${JSON.stringify(temp.home.root)} })
finder.ask({ op: 'gone', scope: { workspaceId: 'ws', projectId: null, memberId: 'm', role: 'owner' } }).then((answer) => console.log(JSON.stringify(answer)))`
    // 벡터 파일이 없으면 finder 는 없다고 답합니다. 답이 왔다는 것과 저절로 끝난 것을 봅니다.
    const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], { timeout: 30_000 })
    expect(JSON.parse(stdout)).toHaveProperty('ok')
  })
})
