/**
 * 여러 저장소가 한 프로젝트에 있을 때의 판정과, 되돌리고 잇고 뺀 뒤 저절로 이어지는 견주기.
 * 지어낸 도서관 저장소를 실제로 받아 봅니다. 뒤의 것은 포트를 연 서버(빈 포트, 127.0.0.1)로 봅니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { unwrap, type Scope } from '@ragdb/core'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'
import { createDrift, type Drift } from './drift.ts'
import { mayInherit } from './judge.ts'

describe('물려받았을 수 있는 클래스', () => {
  const of = (path: string, text: string): boolean => mayInherit(path, text.split('\n'), text.split('\n').findIndex((line) => line.includes('class ')) + 1)
  it('상속은 클래스를 정의한 자리에서만 봅니다', () => {
    expect(of('fine.py', 'class FineRule:\n    def __init__(self, rule: int):\n        pass')).toBe(false)
    expect(of('fine.py', 'class FineRule(object):\n    def a(self):\n        pass')).toBe(false)
    expect(of('fine.py', '@dataclass\nclass FineRule:\n    days: int')).toBe(false)
    expect(of('fine.py', 'class FineRule(BaseRule):\n    pass')).toBe(true)
    expect(of('fine.py', 'class FineRule(\n    BaseRule,\n):\n    pass')).toBe(true)
    expect(of('fine.py', '@with_logging\nclass FineRule:\n    pass')).toBe(true)
    expect(of('fine.ts', 'export class FineRule {\n  round(days: number): number {')).toBe(false)
    expect(of('fine.ts', 'export class FineRule extends BaseRule {')).toBe(true)
    expect(of('Fine.kt', 'class FineRule(\n  val days: Int,\n) : BaseRule(days) {')).toBe(true)
    expect(of('Fine.java', '@Data\npublic class FineRule {')).toBe(true)
  })
})

let temp: TempHome
let work: TempDir
let services: Services
let app: FastifyInstance
let scope: Scope
let drift: Drift
let sourceId: string

function put(rel: string, text: string): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function repo(name: string): void {
  put(`${name}/.git/HEAD`, 'ref: refs/heads/main\n')
  put(`${name}/.git/config`, '[core]\n\trepositoryformatversion = 0\n')
  mkdirSync(join(work.path, name, '.git/objects'), { recursive: true })
  mkdirSync(join(work.path, name, '.git/refs/heads'), { recursive: true })
}

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const address = app.server.address()
  const host = address !== null && typeof address === 'object' ? `127.0.0.1:${address.port}` : 'localhost'
  const response = await app.inject({ method, url, headers: { host, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) }, ...(method === 'POST' ? { payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode < 300 ? 'ok' : response.body.slice(0, 300)]).toEqual([url, 'ok'])
  return response.json() as T
}

async function idle(): Promise<void> {
  for (const begun = Date.now(); ; ) {
    if ((await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).execute()).length === 0) return
    if (Date.now() - begun > 60_000) throw new Error('뒤의 일이 끝나지 않았습니다')
    await sleep(40)
  }
}

async function receive(): Promise<string> {
  const { batchId } = await call<{ batchId: string }>('POST', `/api/v1/sources/${sourceId}/receive`)
  await idle()
  for (let round = 0; round < 50; round += 1) if ((await drift.sync(scope)).pending === 0) return batchId
  throw new Error('견주기가 끝나지 않았습니다')
}

/** 부른 쪽이 견주지 않아도 남은 것이 0 이 되는지 기다립니다 */
async function settled(): Promise<number> {
  for (const begun = Date.now(); Date.now() - begun < 20_000; await sleep(50)) if ((await drift.pending(scope)) === 0) return 0
  return drift.pending(scope)
}

async function verdicts(path: string): Promise<Record<string, string>> {
  const { id } = await services.store.db.selectFrom('item').select('id').where('display_path', '=', path).executeTakeFirstOrThrow()
  const rows = await services.store.db.selectFrom('doc_mention').select(['name', 'status', 'confidence']).where('item_id', '=', id).orderBy('seq').execute()
  return Object.fromEntries(rows.map((row) => [row.name, row.status === 'present' ? '있음' : row.status === 'unlinked' ? '견주지 않음' : row.confidence === 'high' ? '확실' : '확인 안 됨']))
}

const repoId = async (name: string): Promise<string> => (await services.store.db.selectFrom('git_repo').select('id').where('name', '=', name).executeTakeFirstOrThrow()).id
const HOLD_DOC = 'loan-hold/docs/예약 API.md'

beforeAll(async () => {
  temp = await createTempHome('ragdb-drift-repair-')
  work = createTempDir('ragdb-drift-repair-work-')
  repo('loan-hold')
  put('loan-hold/src/server.ts', "import express from 'express'\nconst app = express()\napp.get('/api/v2/holds/:holdId', showHold)\napp.put('/api/v2/holds/:holdId', editHold)\nexport function showHold(): void {}\nexport function editHold(): void {}\nexport function dropHold(): void {}\n")
  put('loan-hold/db/schema.sql', 'CREATE TABLE pickup_desk (id int);\n')
  put('loan-hold/src/desk.json', '{ "pickupDesk": 1 }\n')
  put(HOLD_DOC, '# 예약 API\n\n- `GET /api/v2/holds/{holdId}`\n- `PATCH /api/v2/holds/{holdId}`\n\n표는 `pickup_desk` 입니다. `showHold()` 를 부릅니다.\n')
  repo('loan-fine')
  put('loan-fine/fines/urls.py', 'from django.urls import path\nfrom . import views\nurlpatterns = [\n    path("<int:pk>/", views.detail),\n]\n')
  put('loan-fine/fines/rule.py', 'class FineCalculator:\n    def __init__(self, rule: dict):\n        self.rule = rule\n\n    def total(self) -> int:\n        return 0\n')
  put('loan-fine/docs/연체료.md', '`FineCalculator.total()` 로 셉니다. `FineCalculator.round_up()` 으로 올립니다.\n')
  services = await assembleServices({ env: temp.env, init: true, workers: 2 })
  app = await buildApp(services)
  scope = unwrap(await services.auth.resolve())
  drift = createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock })
  sourceId = (await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })).sourceId
  await receive()
}, 120_000)

afterAll(async () => {
  await app?.close()
  await services?.close()
  work?.cleanup()
  await temp?.cleanup()
})

describe('판정', () => {
  it('느슨한 주소(<int:pk>/)를 등록한 저장소를 함께 넣어도, 메서드가 틀린 주소는 확실한 어긋남이다', async () => {
    expect(await verdicts(HOLD_DOC)).toMatchObject({ 'GET /api/v2/holds/{holdId}': '있음', 'PATCH /api/v2/holds/{holdId}': '확실' })
    const project = (await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '도서관 대출' })).id
    for (const name of ['loan-hold', 'loan-fine']) await call('POST', `/api/v1/projects/${project}/items`, { action: 'link', repoId: await repoId(name) })
    for (let round = 0; round < 20 && (await drift.sync(scope)).pending > 0; round += 1);
    expect(await verdicts(HOLD_DOC)).toMatchObject({ 'GET /api/v2/holds/{holdId}': '있음', 'PATCH /api/v2/holds/{holdId}': '확실' })
  })

  it('파이썬 클래스에 없는 메서드는 다음 줄이 def 여도 확실한 어긋남이다', async () => {
    expect(await verdicts('loan-fine/docs/연체료.md')).toMatchObject({ total: '있음', round_up: '확실' })
  })

  it('글자까지 같은 이름이 없어졌으면, 다른 꼴의 이름이 남아 있어도 있음이라고 하지 않는다', async () => {
    expect(await verdicts(HOLD_DOC)).toMatchObject({ pickup_desk: '있음' })
    put('loan-hold/db/schema.sql', 'CREATE TABLE pickup_counter (id int);\n')
    await receive()
    expect(await verdicts(HOLD_DOC)).toMatchObject({ pickup_desk: '확인 안 됨' })
  })
})

describe('저절로 이어 견주기(포트를 연 서버)', () => {
  it('묶음을 되돌린 뒤와 프로젝트에 잇고 뺀 뒤, 아무 화면도 열지 않아도 남은 것이 0 이 된다', async () => {
    await app.listen({ host: '127.0.0.1', port: 0 })
    await sleep(100)
    await idle()

    put('loan-hold/src/late.ts', 'export function sendNotice(): void {}\n')
    put('loan-hold/docs/알림.md', '`showHold()` 뒤에 부릅니다.\n')
    put('loan-fine/docs/연체료.md', '`FineCalculator.total()` 로 셉니다.\n')
    const batchId = await receive()
    await idle()
    const jobs = async (): Promise<number> => (await services.store.db.selectFrom('job').select('id').where('kind', '=', 'drift_sync').execute()).length
    const project = (await services.store.db.selectFrom('project').select('id').where('name', '=', '도서관 대출').executeTakeFirstOrThrow()).id
    const fine = await repoId('loan-fine')
    const steps: Array<[string, () => Promise<unknown>]> = [
      ['되돌리기', () => call('POST', `/api/v1/batches/${batchId}/revert`)],
      ['빼기', () => call('POST', `/api/v1/projects/${project}/items`, { action: 'unlink', repoId: fine })],
      ['잇기', () => call('POST', `/api/v1/projects/${project}/items`, { action: 'link', repoId: fine })],
    ]
    for (const [name, send] of steps) {
      const before = await jobs()
      await send()
      expect([name, await settled()]).toEqual([name, 0])
      await idle()
      expect([name, (await jobs()) > before]).toEqual([name, true])
    }
  }, 90_000)
})
