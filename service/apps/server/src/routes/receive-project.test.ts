/**
 * 만든 프로젝트를 고른 채 받기 — 실제 장부와 실제 일꾼으로 돌립니다(포트는 열지 않음).
 * 서버처럼 일꾼을 기본 프로젝트로 먼저 띄워 두고, 요청은 X-Project 로 다른 프로젝트를 가리킵니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BatchId, ProductProjectId, SourceId } from '@ragdb/contract'
import { failed, unwrap, type Scope } from '@ragdb/core'
import { zipDeterministic, createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, WORKERS_NOT_STARTED, type Services } from '../main.ts'
import { startBatch } from '../pipeline.ts'
import { SANDBOX_ENV } from '../survey/service.ts'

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
  temp = await createTempHome('ragdb-receive-project-')
  pc = createTempDir('ragdb-receive-project-pc-')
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

const scopeOf = async (projectId?: string): Promise<Scope> => unwrap(await services.auth.resolve(projectId === undefined ? {} : { projectId }))

async function post(url: string, body: unknown, project?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...(project === undefined ? {} : { 'x-project': project }) }, payload: JSON.stringify(body) })
  return { status: response.statusCode, body: response.json() as Record<string, unknown> }
}

async function makeProject(name: string): Promise<ProductProjectId> {
  const id = services.ids.newId('project')
  const scope = await scopeOf()
  await services.store.write(async (trx) => {
    await trx.insertInto('project').values({ id, workspace_id: scope.workspaceId, name, is_default: 0, created_by: scope.memberId, created_at: services.clock.now() }).execute()
  })
  return id
}

function folder(name: string, files: Record<string, string | Uint8Array>): string {
  const dir = join(pc.path, name)
  mkdirSync(dir, { recursive: true })
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  return dir
}

async function sourceOf(path: string): Promise<SourceId> {
  return (await post('/api/v1/sources', { path })).body.sourceId as SourceId
}

async function finished(batchId: unknown): Promise<void> {
  for (let at = 0; at < 1200; at += 1) {
    const row = await services.store.db.selectFrom('batch').select('status').where('id', '=', batchId as BatchId).executeTakeFirstOrThrow()
    if (row.status === 'done') return
    await sleep(50)
  }
  throw new Error('묶음이 끝나지 않았습니다')
}

async function namesIn(projectId: ProductProjectId | null): Promise<string[]> {
  const rows = await services.store.db
    .selectFrom('project_item as p')
    .innerJoin('item as i', 'i.id', 'p.item_id')
    .select('i.file_name')
    .where('p.project_id', '=', projectId as ProductProjectId)
    .where('p.status', '=', 'included')
    .orderBy('i.file_name')
    .execute()
  return rows.map((row) => row.file_name)
}

it('두 프로젝트로 함께 받아도 409 없이 끝나고, 압축 파일 안의 것까지 고른 프로젝트와 기본 프로젝트에 이어집니다', async () => {
  const main = await scopeOf()
  unwrap(await services.jobs.runner.start(main)) // 서버가 켤 때 하는 일
  const [loans, returns] = [await makeProject('도서관 대출'), await makeProject('도서관 반납')]
  const zip = zipDeterministic([{ name: 'loan-in-zip.md', data: '# 압축 안의 대출 안내\n' }])
  const a = await sourceOf(folder('loan-docs', { 'loan-rule.md': '# 대출 규칙\n', 'loan-pack.zip': zip }))
  const b = await sourceOf(folder('return-docs', { 'return-rule.md': '# 반납 규칙\n' }))

  const [first, second] = await Promise.all([post(`/api/v1/sources/${a}/receive`, {}, loans), post(`/api/v1/sources/${b}/receive`, {}, returns)])
  expect([first.status, second.status]).toEqual([200, 200])
  await finished(first.body.batchId)
  await finished(second.body.batchId)

  expect(await namesIn(loans)).toEqual(['loan-in-zip.md', 'loan-pack.zip', 'loan-rule.md'])
  expect(await namesIn(returns)).toEqual(['return-rule.md'])
  expect(await namesIn(main.projectId)).toEqual(['loan-in-zip.md', 'loan-pack.zip', 'loan-rule.md', 'return-rule.md'])

  // 이미 받은 것을 다른 프로젝트를 고른 채 다시 받으면 새로 생긴 파일만 이어집니다. 전부터 있던 것과, 그 안에 새로 생긴 것은 잇지 않습니다.
  folder('loan-docs', {
    'loan-new.md': '# 새 안내\n',
    'loan-pack.zip': zipDeterministic([{ name: 'loan-in-zip.md', data: '# 압축 안의 대출 안내\n' }, { name: 'loan-in-zip-2.md', data: '# 압축 안의 둘째 안내\n' }]),
  })
  const again = await post(`/api/v1/sources/${a}/receive`, {}, returns)
  expect(again.status).toBe(200)
  await finished(again.body.batchId)
  expect(await namesIn(returns)).toEqual(['loan-new.md', 'return-rule.md'])
  expect(await namesIn(main.projectId)).toEqual(['loan-in-zip-2.md', 'loan-in-zip.md', 'loan-new.md', 'loan-pack.zip', 'loan-rule.md', 'return-rule.md'])

  // 상태 응답이 마지막으로 끝난 묶음을 알려 줍니다.
  const status = (await app.inject({ method: 'GET', url: '/api/v1/status' })).json() as { batches: unknown[]; lastFinished: unknown }
  expect(status).toMatchObject({ batches: [], lastFinished: { batchId: again.body.batchId, finishedAt: expect.stringMatching(/^\d{4}-.*Z$/) } })
}, 90_000)

it('다시 받아도 그 프로젝트에 넣지 않은 저장소는 들어오지 않고, 통째로 이은 저장소의 새 파일과 처음 받는 저장소만 이어집니다', async () => {
  unwrap(await services.jobs.runner.start(await scopeOf()))
  const loans = await makeProject('도서관 대출')
  /** 받기가 저장소로 알아볼 만큼만 있는 폴더 */
  const repo = (name: string, files: Record<string, string>): void => {
    mkdirSync(join(pc.path, 'dev', name, '.git', 'objects'), { recursive: true })
    mkdirSync(join(pc.path, 'dev', name, '.git', 'refs', 'heads'), { recursive: true })
    writeFileSync(join(pc.path, 'dev', name, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(pc.path, 'dev', name, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n')
    folder(`dev/${name}`, files)
  }
  repo('loan-api', { 'api-fee.ts': 'export const a = 1\n', 'api-removed.ts': 'export const b = 1\n' })
  repo('loan-batch', { 'batch-one.ts': 'export const c = 1\n', 'batch-two.ts': 'export const d = 1\n' })
  repo('room-booking', { 'room.ts': 'export const e = 1\n' })
  folder('dev', { 'dev-memo.md': '# 저장소 밖의 메모\n' })
  const source = await sourceOf(join(pc.path, 'dev'))
  await finished((await post(`/api/v1/sources/${source}/receive`, {})).body.batchId)

  const repoOf = async (name: string): Promise<string> => (await services.store.db.selectFrom('git_repo').select('id').where('name', '=', name).executeTakeFirstOrThrow()).id
  const itemOf = async (name: string): Promise<string> => (await services.store.db.selectFrom('item').select('id').where('file_name', '=', name).executeTakeFirstOrThrow()).id
  const items = `/api/v1/projects/${loans}/items`
  await post(items, { action: 'link', repoId: await repoOf('loan-api'), via: 'frame' })
  await post(items, { action: 'unlink', itemIds: [await itemOf('api-removed.ts')] })
  await post(items, { action: 'link', itemIds: [await itemOf('batch-one.ts')] })

  // 달라진 것 없이 다시 받으면 프로젝트도 그대로입니다.
  await finished((await post(`/api/v1/sources/${source}/receive`, {}, loans)).body.batchId)
  expect(await namesIn(loans)).toEqual(['api-fee.ts', 'batch-one.ts'])

  folder('dev/loan-api', { 'api-fee.ts': 'export const a = 2\n', 'api-new.ts': 'export const f = 1\n' })
  folder('dev/loan-batch', { 'batch-new.ts': 'export const g = 1\n' })
  folder('dev/room-booking', { 'room.ts': 'export const e = 2\n', 'room-new.ts': 'export const h = 1\n' })
  repo('loan-gate', { 'gate-one.ts': 'export const i = 1\n', 'gate-two.ts': 'export const j = 1\n' })
  await finished((await post(`/api/v1/sources/${source}/receive`, {}, loans)).body.batchId)
  expect(await namesIn(loans)).toEqual(['api-fee.ts', 'api-new.ts', 'batch-one.ts', 'gate-one.ts', 'gate-two.ts'])
  expect(await namesIn((await scopeOf()).projectId)).toHaveLength(11)
}, 90_000)

it('살펴보기에서 가려 받아도 고른 프로젝트에 이어집니다', async () => {
  unwrap(await services.jobs.runner.start(await scopeOf()))
  const loans = await makeProject('도서관 대출')
  const dir = folder('loan-inbox', { 'loan-notice.md': '# 연체 안내\n' })
  const survey = await post('/api/v1/surveys', { path: dir }, loans)
  for (let at = 0; at < 400; at += 1) {
    const state = (await app.inject({ method: 'GET', url: `/api/v1/surveys/${String(survey.body.surveyId)}` })).json() as { status: string }
    if (state.status !== 'running') break
    await sleep(25)
  }
  const got = await post(`/api/v1/surveys/${String(survey.body.surveyId)}/receive`, { mode: 'whole' }, loans)
  expect([got.status, got.body.message]).toEqual([200, undefined])
  await finished((got.body.batches as Array<{ batchId: string }>)[0]?.batchId)
  expect(await namesIn(loans)).toEqual(['loan-notice.md'])
}, 90_000)

it('받기 도중 꺼졌다 켜져도(만료된 빌림, 다시 시도) 고른 프로젝트에 이어집니다', async () => {
  const loans = await makeProject('도서관 대출')
  const source = await sourceOf(folder('loan-docs', { 'loan-rule.md': '# 대출 규칙\n' }))
  const scanned = unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, await scopeOf(loans), source))
  // 일꾼이 집은 채 서버가 꺼진 자리
  await services.store.write(async (trx) => {
    await trx.updateTable('job').set({ status: 'leased', attempts: 1, lease_owner: 'gone', lease_expires_at: 1 }).where('batch_id', '=', scanned.batchId).execute()
  })
  await close()
  await open()
  unwrap(await services.jobs.runner.start(await scopeOf()))
  await finished(scanned.batchId)
  expect(await namesIn(loans)).toEqual(['loan-rule.md'])
  expect(await namesIn((await scopeOf()).projectId)).toEqual(['loan-rule.md'])
}, 90_000)

it('앞 판이 넣은 작업(프로젝트가 적히지 않음)과 그 사이 지운 프로젝트의 작업은 기본 프로젝트로 받습니다', async () => {
  const [old, gone] = [await makeProject('도서관 대출'), await makeProject('도서관 반납')]
  const deps = { ingest: services.ingest, queue: services.jobs.queue }
  const a = unwrap(await startBatch(deps, await scopeOf(old), await sourceOf(folder('loan-docs', { 'loan-rule.md': '# 대출 규칙\n' }))))
  const zip = zipDeterministic([{ name: 'return-in-zip.md', data: '# 압축 안의 반납 안내\n' }])
  const b = unwrap(await startBatch(deps, await scopeOf(gone), await sourceOf(folder('return-docs', { 'return-pack.zip': zip }))))
  await services.store.write(async (trx) => {
    await trx.updateTable('job').set({ payload_json: JSON.stringify({ batchId: a.batchId, limit: 200 }) }).where('batch_id', '=', a.batchId).execute()
    await trx.deleteFrom('project').where('id', '=', gone).execute()
  })
  // 일꾼을 처음 띄운 요청의 프로젝트가 앞 판의 작업에 새지 않습니다.
  unwrap(await services.jobs.runner.start(await scopeOf(old)))
  await finished(a.batchId)
  await finished(b.batchId)
  expect(await namesIn(old)).toEqual([])
  expect(await namesIn((await scopeOf()).projectId)).toEqual(['loan-rule.md', 'return-in-zip.md', 'return-pack.zip'])
}, 90_000)

it('일꾼을 띄우지 못하면 내부 글이 아니라 할 일을 적은 글을 냅니다', async () => {
  const source = await sourceOf(folder('loan-docs', { 'loan-rule.md': '# 대출 규칙\n' }))
  services.jobs.runner.start = async () => failed('conflict', '일꾼 내부의 말')
  const got = await post(`/api/v1/sources/${source}/receive`, {})
  expect(got).toEqual({ status: 409, body: { message: WORKERS_NOT_STARTED } })
})
