/** 준비 n/m 과 제안의 요청 — 뜻으로 찾기가 꺼져 있을 때의 답과 받는 값의 검사, 글이 거의 같은 문서의 시작. 포트를 열지 않습니다. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { v1 } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'

let temp: TempHome
let docs: TempDir
let services: Services
let app: FastifyInstance
let project: string

beforeAll(async () => {
  temp = await createTempHome('ragdb-embed-more-')
  docs = createTempDir('ragdb-embed-more-docs-')
  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services, { disk: { listDrives: async () => [] } })
  const made = await app.inject({ method: 'POST', url: '/api/v1/projects', payload: { name: '도서관 대출 관리' } })
  project = (made.json() as { id: string }).id
})
afterAll(async () => {
  await app.close()
  await services.close()
  docs.cleanup()
  await temp.cleanup()
})

const get = async (url: string) => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() as unknown }
}

it('꺼져 있으면 off 로 답합니다', async () => {
  expect(v1.EmbeddingCoverageResponse.parse((await get('/api/v1/embedding/coverage')).body)).toEqual({ state: 'off', ready: 0, total: 0, failed: 0 })
  expect(v1.NearCategoriesResponse.parse((await get('/api/v1/classify/near?limit=500')).body)).toEqual({ state: 'off', items: [] })
  expect(v1.NearDocsResponse.parse((await get(`/api/v1/projects/${project}/docs/near`)).body)).toEqual({ state: 'off', groups: [] })
})

it('받는 값이 틀리면 400 입니다', async () => {
  for (const url of ['/api/v1/embedding/coverage?dataset=x', '/api/v1/embedding/coverage?project=prj_a&dataset=dst_a', '/api/v1/classify/near?limit=501', '/api/v1/projects/x/docs/near']) {
    expect([url, (await get(url)).status]).toEqual([url, 400])
  }
})

it('없는 프로젝트와 데이터세트는 404, 기본 프로젝트의 문서 갈래는 409 입니다. 꺼져 있어도 그렇습니다', async () => {
  const status = async (url: string): Promise<number> => (await get(url)).status
  expect(await status(`/api/v1/embedding/coverage?project=${project}`)).toBe(200)
  for (const url of ['/api/v1/embedding/coverage?project=prj_none', '/api/v1/embedding/coverage?dataset=dst_none', '/api/v1/projects/prj_none/docs/near']) expect([url, await status(url)]).toEqual([url, 404])
  const { id } = await services.store.db.selectFrom('project').select('id').where('is_default', '=', 1).executeTakeFirstOrThrow()
  expect(await status(`/api/v1/projects/${id}/docs/near`)).toBe(409)
})

it('견줄 글이 없으면 준비를 시작하지 않습니다', async () => {
  expect(v1.NearTextResponse.parse((await get('/api/v1/near-text')).body)).toMatchObject({ ready: 0, total: 0, running: false, groups: [] })
  const response = await app.inject({ method: 'POST', url: '/api/v1/near-text/start', payload: {} })
  expect([response.statusCode, response.json()]).toEqual([200, { started: false, pendingDocs: 0 }])
})

it('시작하면 일꾼이 서명을 마치고, 거의 같은 두 글이 묶여 나옵니다', async () => {
  const text = Array.from({ length: 40 }, (_, i) => `${i * 7919}번 서가의 책은 ${i * 31 + 7}일 안에 돌려줍니다.`).join('\n')
  writeFileSync(join(docs.path, '대출 규칙.md'), text, 'utf8')
  writeFileSync(join(docs.path, '대출 규칙 고침.md'), `${text}\n덧붙인 줄`, 'utf8')
  const source = await app.inject({ method: 'POST', url: '/api/v1/sources', payload: { path: docs.path } })
  const received = await app.inject({ method: 'POST', url: `/api/v1/sources/${(source.json() as v1.CreateSourceResponse).sourceId}/receive`, payload: {} })
  expect([source.statusCode, received.statusCode]).toEqual([200, 200])
  const read = async () => v1.NearTextResponse.parse((await get('/api/v1/near-text')).body)
  await vi.waitFor(async () => expect((await read()).total).toBe(2), { timeout: 30_000, interval: 200 })
  const started = await app.inject({ method: 'POST', url: '/api/v1/near-text/start', payload: {} })
  expect(started.json()).toEqual({ started: true, pendingDocs: 2 })
  await vi.waitFor(async () => expect(await read()).toMatchObject({ ready: 2, running: false, groups: [{ decidedBy: 'text', members: [{}, {}] }] }), { timeout: 30_000, interval: 200 })
}, 90_000)
