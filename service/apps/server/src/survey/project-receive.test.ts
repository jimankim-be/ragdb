/**
 * 받지 않은 저장소의 목록, 묶으면서 받기, 되돌리기 — 실제 장부와 실제 일꾼으로 돌립니다(포트는 열지 않음).
 * 자료는 임시 폴더에 지어낸 도서관 대출 저장소이고, 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 봅니다.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BatchId, ProductProjectId, v1 } from '@ragdb/contract'
import { failed, ok, unwrap, withProject, type Scope } from '@ragdb/core'
import { createTempDir, createTempHome, zipDeterministic, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'
import { RECEIVE_TEXT } from './project-receive.ts'
import { SANDBOX_ENV } from './service.ts'

const RUN = 'abcdef012345'

let temp: TempHome
let pc: TempDir
let services: Services
let app: FastifyInstance
let savedEnv: string | undefined

async function open(): Promise<void> {
  services = await assembleServices({ env: temp.env, init: true, workers: 2 })
  app = await buildApp(services)
}
async function close(): Promise<void> {
  await app.close()
  await services.close()
}
beforeEach(async () => {
  temp = await createTempHome('ragdb-project-receive-')
  pc = createTempDir('ragdb-project-receive-pc-')
  savedEnv = process.env[SANDBOX_ENV]
  process.env[SANDBOX_ENV] = pc.path
  await open()
})
afterEach(async () => {
  await close()
  if (savedEnv === undefined) delete process.env[SANDBOX_ENV]
  else process.env[SANDBOX_ENV] = savedEnv
  pc.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await app.inject({ method, url, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}
const listed = (): Promise<v1.SurveyReposResponse> => call('GET', '/api/v1/surveys/repos')
const names = async (): Promise<string[]> => (await listed()).repos.map((row) => row.name)
const take = (project: string, repos: unknown, status = 200, runId = RUN): Promise<v1.ProjectReceiveResponse> => call('POST', `/api/v1/projects/${project}/receive`, { runId, repos }, status)
const receives = async (project: string, runId = RUN): Promise<v1.ProjectReceivesResponse['rows']> => (await call<v1.ProjectReceivesResponse>('GET', `/api/v1/projects/${project}/receives?runId=${runId}`)).rows
const undo = (project: string): Promise<v1.ProjectItemsResponse> => call('POST', `/api/v1/projects/${project}/items`, { action: 'unlink', runId: RUN })
const makeProject = async (name: string): Promise<ProductProjectId> => (await call<{ id: ProductProjectId }>('POST', '/api/v1/projects', { name })).id

/** 받기가 저장소로 알아볼 만큼만 있는 폴더 */
function repo(path: string, files: Record<string, string | Uint8Array>): string {
  const dir = join(pc.path, ...path.split('/'))
  mkdirSync(join(dir, '.git', 'objects'), { recursive: true })
  mkdirSync(join(dir, '.git', 'refs', 'heads'), { recursive: true })
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(dir, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n')
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  return dir
}

async function survey(path: string): Promise<string> {
  const { surveyId } = await call<v1.SurveyState>('POST', '/api/v1/surveys', { path })
  for (let at = 0; at < 400; at += 1) {
    const state = await call<v1.SurveyState>('GET', `/api/v1/surveys/${surveyId}`)
    if (state.status === 'done') return surveyId
    if (state.status !== 'running') throw new Error(state.error ?? state.status)
    await sleep(25)
  }
  throw new Error('살펴보기가 끝나지 않았습니다')
}

const refOf = async (name: string): Promise<{ surveyId: string; seq: number }> => {
  const found = (await listed()).repos.find((one) => one.name === name)
  if (found === undefined) throw new Error(`목록에 없습니다: ${name}`)
  return { surveyId: found.surveyId, seq: found.seq }
}

async function settled(project: string, runId = RUN): Promise<v1.ProjectReceivesResponse['rows']> {
  for (let at = 0; at < 1200; at += 1) {
    const rows = await receives(project, runId)
    if (rows.every((row) => row.state !== 'receiving')) return rows
    await sleep(50)
  }
  throw new Error('받기가 끝나지 않았습니다')
}

async function namesIn(projectId: ProductProjectId): Promise<string[]> {
  const rows = await services.store.db.selectFrom('project_item as p').innerJoin('item as i', 'i.id', 'p.item_id').select('i.file_name').where('p.project_id', '=', projectId).where('p.status', '=', 'included').orderBy('i.file_name').execute()
  return rows.map((row) => row.file_name)
}
const mainScope = async (): Promise<Scope> => unwrap(await services.auth.resolve({}))
const baseId = async (): Promise<ProductProjectId> => (await mainScope()).projectId as ProductProjectId

/** 일꾼을 띄우지 않게 막아 둡니다. 돌려주는 함수를 부르면 풀고 띄웁니다 */
function holdWorkers(): () => Promise<void> {
  const start = services.jobs.runner.start
  services.jobs.runner.start = async () => ok(undefined as never)
  return async () => {
    services.jobs.runner.start = start
    unwrap(await start.call(services.jobs.runner, await mainScope()))
  }
}

it('살펴본 저장소 가운데 받지 않은 것만 내고, 받으면 새 프로젝트와 기본 프로젝트에 이어지고 목록에서 빠집니다', async () => {
  expect(await listed()).toEqual({ surveys: 0, repos: [], truncated: false })
  const api = repo('dev/loan-api', { 'loan.ts': 'export const a = 1\n' })
  repo('dev/loan-batch', { 'batch.ts': 'export const b = 1\n' })
  repo('dev/room-booking', { 'room.ts': 'export const c = 1\n' })
  const surveyId = await survey(join(pc.path, 'dev'))
  // 안쪽을 따로 살펴봐도 한 번만, 가장 나중에 살펴본 줄로 나옵니다.
  const inner = await survey(api)
  const before = await listed()
  expect(before).toMatchObject({ surveys: 2, truncated: false })
  expect(before.repos.map((one) => [one.name, one.location, one.surveyId])).toEqual([
    ['loan-api', api, inner],
    ['loan-batch', join(pc.path, 'dev', 'loan-batch'), surveyId],
    ['room-booking', join(pc.path, 'dev', 'room-booking'), surveyId],
  ])

  const project = await makeProject('도서관 대출')
  const [one, two] = [await refOf('loan-api'), await refOf('loan-batch')]
  const outer = await services.store.db.selectFrom('survey_entry').select('seq').where('survey_id', '=', surveyId as never).where('name', '=', 'loan-api').executeTakeFirstOrThrow()
  // 같은 줄 두 번, 같은 폴더를 다른 살펴보기의 줄로 한 번 더.
  const got = await take(project, [one, one, two, { surveyId, seq: Number(outer.seq) }])
  expect(got.skipped).toEqual([])
  expect(got.batches.map((batch) => batch.label)).toEqual(['loan-api 저장소', 'loan-batch 저장소', 'loan-api 저장소'])
  expect(got.batches[2]?.batchId).toBe(got.batches[0]?.batchId)

  expect(await settled(project)).toMatchObject([
    { label: 'loan-api 저장소', ...one, state: 'done', received: 1, total: 1, unread: 0, message: null, undone: false },
    { label: 'loan-batch 저장소', state: 'done', received: 1, total: 1 },
  ])
  expect(await namesIn(project)).toEqual(['batch.ts', 'loan.ts'])
  expect(await namesIn(await baseId())).toEqual(['batch.ts', 'loan.ts'])
  expect(await names()).toEqual(['room-booking'])

  // 다시 보내면 새 묶음을 만들지 않습니다. 다른 실행이 고르면 '이미 받은 저장소'입니다.
  expect((await take(project, [one, two])).batches.map((batch) => batch.batchId)).toEqual(got.batches.slice(0, 2).map((batch) => batch.batchId))
  const other = await makeProject('도서관 반납')
  expect(await take(other, [one], 200, '000000000000')).toMatchObject({ batches: [], skipped: [{ ...one, label: 'loan-api', message: RECEIVE_TEXT.already }] })
  expect(await receives(other)).toEqual([])
  // 받은 표시가 프로젝트 지우기를 막지 않습니다.
  await undo(project)
  expect((await app.inject({ method: 'DELETE', url: `/api/v1/projects/${project}` })).statusCode).toBe(200)
}, 90_000)

it('폴더로 이미 받은 저장소와 그 안쪽의 저장소는 목록에 없고, 묶음을 되돌리면 다시 나옵니다', async () => {
  repo('dev/loan-api', { 'loan.ts': 'export const a = 1\n' })
  const nested = repo('dev/loan-api/vendor-kit', { 'kit.ts': 'export const k = 1\n' })
  await survey(nested)
  await survey(join(pc.path, 'dev'))
  expect(await names()).toEqual(['loan-api'])

  const source = await call<{ sourceId: string }>('POST', '/api/v1/sources', { path: join(pc.path, 'dev') })
  const { batchId } = await call<{ batchId: string }>('POST', `/api/v1/sources/${source.sourceId}/receive`)
  for (let at = 0; at < 1200; at += 1) {
    if ((await services.store.db.selectFrom('batch').select('status').where('id', '=', batchId as BatchId).executeTakeFirstOrThrow()).status === 'done') break
    await sleep(50)
  }
  expect(await listed()).toMatchObject({ surveys: 2, repos: [] })
  await services.store.write(async (trx) => void (await trx.updateTable('batch').set({ status: 'reverted', reverted_at: 1 }).where('id', '=', batchId as BatchId).execute()))
  expect(await names()).toEqual(['loan-api'])
}, 90_000)

it('사라진 폴더 · 저장소가 아니게 된 폴더 · 지워진 살펴보기는 까닭을 싣고, 나머지는 시작합니다', async () => {
  const gone = repo('dev/loan-gone', { 'a.ts': 'export const a = 1\n' })
  const plain = repo('dev/loan-plain', { 'b.ts': 'export const b = 1\n' })
  repo('dev/loan-ok', { 'c.ts': 'export const c = 1\n' })
  await survey(join(pc.path, 'dev'))
  const refs = [await refOf('loan-gone'), await refOf('loan-plain'), { surveyId: 'svy_none', seq: 0 }, await refOf('loan-ok')]
  rmSync(gone, { recursive: true })
  rmSync(join(plain, '.git'), { recursive: true })
  const project = await makeProject('도서관 대출')
  const got = await take(project, refs)
  expect(got.skipped.map((line) => [line.label, line.message])).toEqual([
    ['loan-gone', RECEIVE_TEXT.goneFolder],
    ['loan-plain', RECEIVE_TEXT.notRepo],
    [null, RECEIVE_TEXT.goneRow],
  ])
  expect(got.batches.map((batch) => batch.label)).toEqual(['loan-ok 저장소'])
  await settled(project)
  expect(await namesIn(project)).toEqual(['c.ts'])
}, 90_000)

it('경로 · 모르는 칸 · 너무 많은 수는 400, 기본 프로젝트는 409, 없는 프로젝트는 404', async () => {
  const ref = { surveyId: 'svy_none', seq: 0 }
  const project = await makeProject('도서관 대출')
  await take(project, [{ ...ref, path: pc.path }], 400)
  await take(project, [], 400)
  await take(project, Array.from({ length: 21 }, (_, seq) => ({ ...ref, seq })), 400)
  await take(await baseId(), [ref], 409)
  await take('prj_none', [ref], 404)
  await call('GET', `/api/v1/projects/prj_none/receives?runId=${RUN}`, undefined, 404)
  await call('GET', `/api/v1/projects/${project}/receives`, undefined, 400)
})

it('받는 중에 되돌리면 이미 이어진 것이 빠지고 뒤에 들어오는 것도 이어지지 않으며, 자료는 기본 프로젝트에 남습니다', async () => {
  repo('dev/loan-api', { 'a.ts': 'export const a = 1\n', 'b.ts': 'export const b = 1\n', 'c.zip': zipDeterministic([{ name: 'in-zip.md', data: '# 압축 안의 대출 안내\n' }]) })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const release = holdWorkers()
  const ref = await refOf('loan-api')
  const batchId = (await take(project, [ref])).batches[0]?.batchId as BatchId
  unwrap(await services.ingest.receive(withProject(await mainScope(), project), batchId, { limit: 1 }))
  expect(await receives(project)).toMatchObject([{ state: 'receiving', received: 1, total: 3, undone: false }])
  expect(await namesIn(project)).toHaveLength(1)

  expect(await undo(project)).toMatchObject({ changed: 1, removedAt: null })
  expect(await receives(project)).toMatchObject([{ state: 'receiving', undone: true }])
  await release()
  expect(await settled(project)).toMatchObject([{ state: 'done', undone: true }])
  expect(await namesIn(project)).toEqual([])
  expect(await namesIn(await baseId())).toEqual(['a.ts', 'b.ts', 'c.zip', 'in-zip.md'])
  expect(await undo(project)).toMatchObject({ changed: 0 })

  // '같은 것을 다시 잇기': 같은 실행으로 다시 보내면 받은 자료를 다시 잇습니다. 다시 받지는 않습니다.
  expect((await take(project, [ref])).batches[0]?.batchId).toBe(batchId)
  expect(await namesIn(project)).toEqual(['a.ts', 'b.ts', 'c.zip', 'in-zip.md'])
  expect(await receives(project)).toMatchObject([{ undone: false }])
  expect(await undo(project)).toMatchObject({ changed: 4 })
}, 90_000)

it('같은 것을 다시 이으면 문서를 읽는 일이 뒤에서 이어집니다', async () => {
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  const host = address !== null && typeof address === 'object' ? `127.0.0.1:${address.port}` : ''
  const inject = app.inject.bind(app) as unknown as (options: { headers?: object }) => unknown
  app.inject = ((options: { headers?: object }) => inject({ ...options, headers: { ...options.headers, host } })) as never
  repo('dev/loan-api', { '안내.md': '# 대출 안내\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const release = holdWorkers()
  const ref = await refOf('loan-api')
  await take(project, [ref])
  await undo(project)
  await release()
  await settled(project)
  const looks = async (): Promise<number> => (await services.store.db.selectFrom('doc_look').select('item_id').execute()).length
  expect(await looks()).toBe(0)
  await take(project, [ref])
  expect(await namesIn(project)).toEqual(['안내.md'])
  for (let at = 0; at < 200 && (await looks()) === 0; at += 1) await sleep(50)
  expect(await looks()).toBe(1)
}, 90_000)

it('받기 요청이 도는 사이에 되돌리면 막 시작한 것은 이어지지 않고 남은 것은 시작하지 않습니다', async () => {
  repo('dev/loan-api', { 'a.ts': 'export const a = 1\n' })
  repo('dev/loan-batch', { 'b.ts': 'export const b = 1\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const refs = [await refOf('loan-api'), await refOf('loan-batch')]
  // 첫 저장소를 훑은 바로 뒤(표시를 적기 전)에 되돌리기가 끼어듭니다.
  const scan = services.ingest.scan
  services.ingest.scan = async (...args) => {
    const scanned = await scan(...args)
    await undo(project)
    return scanned
  }
  const got = await take(project, refs)
  services.ingest.scan = scan
  expect(got.batches).toHaveLength(1)
  expect(got.skipped).toMatchObject([{ label: 'loan-batch', message: RECEIVE_TEXT.undone }])
  expect(await settled(project)).toMatchObject([{ state: 'done', undone: true }])
  expect(await namesIn(project)).toEqual([])
  expect(await namesIn(await baseId())).toEqual(['a.ts'])
}, 90_000)

it('서버를 껐다 켜도 이어서 받고, 같은 실행으로 다시 보내거나 되돌릴 수 있습니다', async () => {
  repo('dev/loan-api', { 'a.ts': 'export const a = 1\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  holdWorkers()
  const ref = await refOf('loan-api')
  const first = await take(project, [ref])
  await close()
  await open()
  // 껐다 켠 서버가 다시 보낸 요청에 일꾼도 띄웁니다.
  expect(await take(project, [ref])).toEqual(first)
  expect(await settled(project)).toMatchObject([{ state: 'done' }])
  expect(await namesIn(project)).toEqual(['a.ts'])
  expect(await undo(project)).toMatchObject({ changed: 1 })
}, 90_000)

it('두 번 겹쳐 눌러도 묶음은 하나이고, 일꾼을 띄우지 못하면 409 지만 다시 보내면 그 묶음을 잇습니다', async () => {
  repo('dev/loan-api', { 'a.ts': 'export const a = 1\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const ref = await refOf('loan-api')
  const start = services.jobs.runner.start
  services.jobs.runner.start = async () => failed('conflict', '일꾼 내부의 말')
  await take(project, [ref], 409)
  expect(await receives(project)).toHaveLength(1)
  services.jobs.runner.start = start
  const [a, b] = await Promise.all([take(project, [ref]), take(project, [ref])])
  expect(a.batches).toHaveLength(1)
  expect(b).toEqual(a)
  await settled(project)
  expect(await namesIn(project)).toEqual(['a.ts'])
}, 90_000)

it('시작한 뒤에 폴더가 없어지거나 작업이 멈추면 실패와 까닭을 냅니다', async () => {
  const api = repo('dev/loan-api', { 'a.ts': 'export const a = 1\n' })
  repo('dev/loan-batch', { 'b.ts': 'export const b = 1\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const release = holdWorkers()
  const got = await take(project, [await refOf('loan-api'), await refOf('loan-batch')])
  renameSync(api, join(pc.path, 'moved'))
  await services.store.write(async (trx) => void (await trx.updateTable('job').set({ status: 'failed', error_kind: 'io', error_message: '디스크를 읽지 못했습니다' }).where('batch_id', '=', got.batches[1]?.batchId as BatchId).execute()))
  await release()
  const rows = await settled(project)
  expect(rows).toMatchObject([
    { label: 'loan-api 저장소', state: 'failed', received: 0, total: 0 },
    { label: 'loan-batch 저장소', state: 'failed', message: '받기가 도중에 멈췄습니다: 디스크를 읽지 못했습니다' },
  ])
  expect(rows[0]?.message).toContain('파일을 하나도 읽지 못했습니다(1개)')
}, 90_000)

it('받는 도중에 폴더가 없어져 일부만 받았으면 읽지 못한 수를 함께 냅니다', async () => {
  const api = repo('dev/loan-api', { 'a.ts': 'export const a = 1\n', 'b.ts': 'export const b = 1\n', 'c.ts': 'export const c = 1\n' })
  await survey(join(pc.path, 'dev'))
  const project = await makeProject('도서관 대출')
  const release = holdWorkers()
  const batchId = (await take(project, [await refOf('loan-api')])).batches[0]?.batchId as BatchId
  unwrap(await services.ingest.receive(withProject(await mainScope(), project), batchId, { limit: 1 }))
  renameSync(api, join(pc.path, 'moved'))
  await release()
  expect(await settled(project)).toMatchObject([{ state: 'done', received: 1, total: 1, unread: 2, message: null }])
}, 90_000)
