/**
 * 묶음 되돌리기 · 수집 경로 떼기 · 걸음별 진행 — 실제 장부와 실제 일꾼으로 한 번 돌려 봅니다(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 만든 가상의 글 파일입니다.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1, views } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from './app.ts'
import { assembleServices, type Services } from './main.ts'

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-retract-')
  docs = createTempDir('ragdb-retract-docs-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  docs.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body: unknown, status: number): Promise<T> {
  const response = await (app as FastifyInstance).inject({
    method,
    url,
    ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}),
  })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}
const get = <T>(url: string, status = 200): Promise<T> => call<T>('GET', url, undefined, status)
const post = <T>(url: string, body: unknown = {}, status = 200): Promise<T> => call<T>('POST', url, body, status)

/** 돌고 있는 묶음이 없어질 때까지 기다리며, 그동안 본 상태 줄을 모읍니다 */
async function waitForIdle(): Promise<v1.StatusResponse['batches']> {
  const seen: v1.StatusResponse['batches'] = []
  for (const started = Date.now(); ; ) {
    const status = await get<v1.StatusResponse>('/api/v1/status')
    seen.push(...status.batches)
    if (status.batches.length === 0) return seen
    if (Date.now() - started > 60_000) throw new Error(`묶음이 끝나지 않았습니다: ${JSON.stringify(status.batches)}`)
    await sleep(40)
  }
}

async function receive(sourceId: string): Promise<{ batchId: string; seen: v1.StatusResponse['batches'] }> {
  const started = await post<v1.ReceiveSourceResponse>(`/api/v1/sources/${sourceId}/receive`)
  return { batchId: started.batchId, seen: await waitForIdle() }
}

async function hits(q: string): Promise<string[]> {
  const found = await get<v1.SearchResponse>(`/api/v1/search?q=${encodeURIComponent(q)}`)
  return found.rows.map((row) => row.path).sort()
}

function blobFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
}

describe('묶음 되돌리기와 수집 경로 떼기', () => {
  it('되돌리면 그 묶음이 새로 들여온 자료와 판이 물리고, 다시 받으면 돌아옵니다. 경로를 떼면 목록에서 빠집니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const blobsDir = services.home.blobsDir
    const file = (name: string, text: string): void => writeFileSync(join(docs.path, name), text, 'utf8')
    file('a.md', '# 대출 규정\n\n연체료는 하루에 백 원입니다.\n')
    file('b.md', '# 열람실 안내\n\n열람실은 아홉 시에 엽니다.\n')
    file('c.txt', '회의록: 서가 정리 일정을 정했습니다.\n')

    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    const first = await receive(source.sourceId)
    // 걸음별 진행: 도는 동안의 줄마다 받기·읽기·색인 숫자와 합친 퍼센트가 실립니다.
    expect(first.seen.length).toBeGreaterThan(0)
    for (const line of first.seen) {
      expect(line.steps.receive.total).toBe(3)
      for (const step of [line.steps.receive, line.steps.read, line.steps.index]) expect(step.done).toBeLessThanOrEqual(step.total)
      expect(line.percent).toBeGreaterThanOrEqual(0)
      expect(line.percent).toBeLessThanOrEqual(99)
      expect(line.label).not.toBe('')
    }
    expect(await hits('연체료')).toEqual(['a.md'])
    expect(blobFiles(blobsDir)).toHaveLength(3)

    // 둘째 묶음: a 를 고치고 d 를 더합니다.
    file('a.md', '# 대출 규정\n\n연체료는 없어졌습니다. 대신 반납함을 씁니다.\n')
    file('d.md', '# 새 소식\n\n전시회가 열립니다.\n')
    const second = await receive(source.sourceId)
    expect(await hits('반납함')).toEqual(['a.md'])
    expect(await hits('전시회')).toEqual(['d.md'])
    expect(blobFiles(blobsDir)).toHaveLength(5)

    // 되돌리기 전의 숫자
    const plan = await get<v1.BatchRevertPlan>(`/api/v1/batches/${second.batchId}/revert-plan`)
    expect(plan).toMatchObject({ allowed: true, reverted: false, batchNo: 2, seenByLaterBatches: 0 })
    expect(plan.numbers).toMatchObject({ itemsRemoved: 1, itemsRolledBack: 1, itemsHistoryOnly: 0, revisions: 2, indexed: 2, blobsDeleted: 2, contentsKept: 0 })
    expect(plan.numbers.blobBytes).toBeGreaterThan(0)

    // 되돌리기
    const reverted = await post<v1.BatchRevertResponse>(`/api/v1/batches/${second.batchId}/revert`)
    expect(reverted.numbers).toEqual(plan.numbers)
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(3)
    expect(await hits('전시회')).toEqual([])
    expect(await hits('반납함')).toEqual([])
    // a 는 앞선 판으로 돌아가 다시 찾을 수 있습니다.
    expect(await hits('연체료')).toEqual(['a.md'])
    expect(blobFiles(blobsDir)).toHaveLength(3)
    expect((await get<views.BatchDetail>(`/api/batches/${second.batchId}`)).status).toBe('reverted')
    const activity = await get<views.ActivityList>('/api/activity')
    expect(activity.rows[0]).toMatchObject({ kind: 'revert', itemCount: 2 })
    expect(activity.rows.find((row) => row.kind === 'ingest' && row.refs.batchId === second.batchId)?.undone).toBe(true)
    // 원본은 그대로입니다.
    expect(existsSync(join(docs.path, 'd.md'))).toBe(true)
    const again = await post<v1.ErrorResponse>(`/api/v1/batches/${second.batchId}/revert`, {}, 409)
    expect(again.message).toBe('묶음 #2 은 이미 되돌렸습니다.')
    expect((await get<v1.BatchRevertPlan>(`/api/v1/batches/${second.batchId}/revert-plan`)).allowed).toBe(false)

    // 다시 받으면 물렸던 자료가 돌아오고(같은 내용을 다시 읽어) 찾을 수 있습니다.
    const third = await receive(source.sourceId)
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(4)
    expect(await hits('전시회')).toEqual(['d.md'])
    expect(await hits('반납함')).toEqual(['a.md'])
    expect((await get<views.BatchDetail>(`/api/batches/${third.batchId}`)).receipt.received).toBe(4)

    // 수집 경로 떼기: 받은 자료가 있으면 어떻게 할지 골라야 합니다.
    const detachPlan = await get<v1.SourceDetachPlan>(`/api/v1/sources/${source.sourceId}/detach-plan`)
    expect(detachPlan).toMatchObject({ received: true, batches: 3, items: 4, allowed: true })
    expect(detachPlan.numbers).toMatchObject({ itemsRemoved: 4, blobsDeleted: 5 })
    await post(`/api/v1/sources/${source.sourceId}/detach`, {}, 400)
    const detached = await post<v1.SourceDetachResponse>(`/api/v1/sources/${source.sourceId}/detach`, { items: 'remove' })
    expect(detached).toMatchObject({ removedItems: true, items: 4 })
    expect((await get<views.SourceList>('/api/sources')).sources).toEqual([])
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(0)
    expect(await hits('연체료')).toEqual([])
    expect(blobFiles(blobsDir)).toEqual([])
    expect(readdirSync(docs.path).sort()).toEqual(['a.md', 'b.md', 'c.txt', 'd.md'])
    await get(`/api/v1/sources/${source.sourceId}/detach-plan`, 404)
  })

  it('받지 않은 경로는 묻지 않고 떼고, 자료를 남기고 떼면 자료가 목록에 남습니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    writeFileSync(join(docs.path, 'note.md'), '# 메모\n\n분실물 보관 기간은 한 달입니다.\n', 'utf8')
    const empty = join(docs.path, 'sub')
    mkdirSync(empty)

    // 등록만 한 경로
    const idle = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: empty })
    expect(await get<v1.SourceDetachPlan>(`/api/v1/sources/${idle.sourceId}/detach-plan`)).toMatchObject({ received: false, items: 0 })
    expect(await post<v1.SourceDetachResponse>(`/api/v1/sources/${idle.sourceId}/detach`)).toMatchObject({ removedItems: false, items: 0 })

    // 받은 경로를 자료는 남기고 뗌
    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    await receive(source.sourceId)
    await post(`/api/v1/sources/${source.sourceId}/detach`, { items: 'keep' })
    expect((await get<views.SourceList>('/api/sources')).sources).toEqual([])
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(1)
    expect(await hits('분실물')).toEqual(['note.md'])
    expect((await get<views.ActivityList>('/api/activity')).rows[0]).toMatchObject({ kind: 'settings' })
  })
})
