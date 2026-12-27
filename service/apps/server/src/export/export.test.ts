/**
 * .md 색인 써 내기와 데이터세트 — 실제 장부·일꾼으로 가상의 글 파일을 받아서 한 번 돌려 봅니다(포트는 열지 않음).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'

let temp: TempHome
let docs: TempDir
let out: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-export-')
  docs = createTempDir('ragdb-export-docs-')
  out = createTempDir('ragdb-export-out-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  docs.cleanup()
  out.cleanup()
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

async function receive(sourceId: string): Promise<void> {
  await post<v1.ReceiveSourceResponse>(`/api/v1/sources/${sourceId}/receive`)
  for (const started = Date.now(); ; ) {
    const status = await get<v1.StatusResponse>('/api/v1/status')
    if (status.batches.length === 0) return
    if (Date.now() - started > 60_000) throw new Error(`묶음이 끝나지 않았습니다: ${JSON.stringify(status.batches)}`)
    await sleep(40)
  }
}

const file = (name: string, text: string | Uint8Array): void => writeFileSync(join(docs.path, name), text)

/** 가상의 도서관 자료: 글 셋(둘은 내용이 같음), 비밀 값 의심 하나, 글이 없는 파일 하나 */
async function setUp(): Promise<string> {
  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
  file('대출규정.md', '# 대출 규정\n\n## 기간\n\n책은 두 주 동안 빌립니다.\n\n## 연체\n\n연체료는 하루에 백 원입니다.\n')
  file('대출규정-복사본.md', '# 대출 규정\n\n## 기간\n\n책은 두 주 동안 빌립니다.\n\n## 연체\n\n연체료는 하루에 백 원입니다.\n')
  file('열람실.txt', '열람실은 아홉 시에 엽니다. 자리는 먼저 온 순서입니다.\n')
  file('키.txt', '접근 키: AKIAABCDEFGHIJKLMNOP\n')
  file('표지.bin', new Uint8Array([0, 1, 2, 3, 250, 251, 252, 0, 0, 7]))
  const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
  await receive(source.sourceId)
  return source.sourceId
}

describe('.md 색인 써 내기', () => {
  it('AGENTS.md · index.md · 자료 글을 쓰고, 비밀 값 의심 자료는 빼고 적으며, 다시 쓰면 바뀐 것만 씁니다', async () => {
    const sourceId = await setUp()
    const dir = join(out.path, 'index')

    const plan = await get<v1.IndexExportPlan>('/api/v1/index-export')
    expect(plan).toMatchObject({ total: 5, withText: 3, leftOut: 1, lastRun: null })
    expect(plan.defaultDir.startsWith(services!.home.root)).toBe(true)

    const first = await post<v1.IndexExportResult>('/api/v1/index-export', { dir })
    expect(first).toMatchObject({ written: 3, unchanged: 0, removed: 0, withText: 3, listedOnly: 1, leftOut: 1 })
    expect(readdirSync(dir).sort()).toEqual(['.ragdb-export.json', 'AGENTS.md', 'index.md', 'items'])
    const itemFiles = readdirSync(join(dir, 'items'))
    expect(itemFiles).toHaveLength(3)

    const index = readFileSync(join(dir, 'index.md'), 'utf8')
    expect(index).toContain('대출규정.md')
    expect(index).toContain('대출 규정 — 책은 두 주 동안 빌립니다.')
    expect(index).toContain('비밀 값 의심 — 1건 (싣지 않음)')
    expect(index).toContain('키.txt')
    expect(index).toContain('표지.bin')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('index.md')

    // 자료 글: 머리에 원본 자리 · 해시 · 판 · 처리기, 그 아래 읽어 낸 글. 비밀 값은 어느 파일에도 없습니다.
    const all = itemFiles.map((name) => readFileSync(join(dir, 'items', name), 'utf8'))
    const loan = all.find((text) => text.includes('title: "대출규정.md"')) as string
    expect(loan).toMatch(/^---\nid: itm_/)
    expect(loan).toMatch(/\nsha256: [0-9a-f]{64}\n/)
    expect(loan).toContain('\nrevision: 1\n')
    expect(loan).toMatch(/\norigin: ".*대출규정\.md"\n/)
    expect(loan).toMatch(/\nprocessor: ".+@.+"\n/)
    expect(loan).toContain('연체료는 하루에 백 원입니다.')
    expect([...all, index].some((text) => text.includes('AKIAABCDEFGHIJKLMNOP'))).toBe(false)

    // 다시 쓰면 그대로 둡니다.
    const second = await post<v1.IndexExportResult>('/api/v1/index-export', { dir })
    expect(second).toMatchObject({ written: 0, unchanged: 3, removed: 0 })

    // 원본 하나를 고쳐 다시 받으면 그 자료만 다시 씁니다.
    file('열람실.txt', '열람실은 여덟 시에 엽니다. 자리는 먼저 온 순서입니다.\n')
    await receive(sourceId)
    const third = await post<v1.IndexExportResult>('/api/v1/index-export', { dir })
    expect(third).toMatchObject({ written: 1, unchanged: 2, removed: 0 })
    expect(readdirSync(join(dir, 'items')).map((name) => readFileSync(join(dir, 'items', name), 'utf8')).some((text) => text.includes('여덟 시') && text.includes('\nrevision: 2\n'))).toBe(true)
    expect((await get<v1.IndexExportPlan>('/api/v1/index-export')).lastRun).toMatchObject({ dir: third.dir, numbers: { written: 1 } })
  })

  it('수집 경로와 겹치는 폴더, 남의 파일이 있는 폴더, 상대 경로에는 쓰지 않습니다', async () => {
    await setUp()
    const inside = await post<{ message: string }>('/api/v1/index-export', { dir: join(docs.path, 'index') }, 400)
    expect(inside.message).toContain('수집 경로')
    expect(existsSync(join(docs.path, 'index'))).toBe(false)

    const busy = join(out.path, 'busy')
    mkdirSync(busy)
    writeFileSync(join(busy, 'notes.txt'), '다른 파일', 'utf8')
    const refused = await post<{ message: string }>('/api/v1/index-export', { dir: busy }, 409)
    expect(refused.message).toContain('비어 있지 않은 폴더')
    expect(readdirSync(busy)).toEqual(['notes.txt'])

    await post('/api/v1/index-export', { dir: 'relative/index' }, 400)
    await post('/api/v1/index-export', { dir: join(services!.home.root, 'blobs', 'x') }, 400)
  })
})

describe('데이터세트', () => {
  it('조건으로 묶고, 준비 상태를 점검하고, 조각으로 나눠 jsonl 로 내보냅니다', async () => {
    const sourceId = await setUp()

    const options = await get<v1.DatasetOptions>('/api/v1/datasets/options')
    expect(options.total).toBe(5)
    expect(options.sources).toEqual([{ key: sourceId, label: expect.any(String), count: 5 }])
    expect(options.exts.find((line) => line.key === 'md')?.count).toBe(2)

    // 저장하기 전에 조건만으로 미리 봅니다.
    const preview = await post<v1.DatasetPreviewResponse>('/api/v1/datasets/preview', { recipe: { exts: ['bin'] } })
    expect(preview.readiness).toMatchObject({ verdict: 'not-ready', items: 1, usable: 0 })

    const created = await post<v1.DatasetDetail>('/api/v1/datasets', { name: '도서관 안내', note: '대출과 열람실', recipe: { sourceIds: [sourceId] } })
    expect(created.id).toMatch(/^dst_/)
    expect(created).toMatchObject({ items: 5, usable: 2, verdict: 'ready' })
    const check = (key: string): v1.ReadinessCheck => created.readiness.checks.find((one) => one.key === key) as v1.ReadinessCheck
    expect(check('duplicates')).toMatchObject({ status: 'warn', count: 1 })
    expect(check('secret')).toMatchObject({ status: 'warn', count: 1 })
    expect(check('no-text').count).toBe(1)
    expect(check('read-failed')).toMatchObject({ status: 'pass', count: 0 })
    expect(created.readiness.lengths.buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(2)
    expect(created.readiness.chunkEstimate).toBeGreaterThanOrEqual(2)

    await post('/api/v1/datasets', { name: '도서관 안내', recipe: {} }, 409)
    expect((await get<v1.DatasetListResponse>('/api/v1/datasets')).datasets.map((one) => one.name)).toEqual(['도서관 안내'])

    // 조각 미리 보기: 한도를 작게 주면 제목마다 끊깁니다.
    const loanId = created.sample.find((line) => line.name.startsWith('대출규정') && line.state === 'text')?.id as string
    const chunks = await get<v1.DatasetChunksResponse>(`/api/v1/datasets/${created.id}/chunks?itemId=${loanId}&maxChars=200`)
    expect(chunks.chunks.map((chunk) => chunk.headings)).toEqual([['대출 규정', '기간'], ['대출 규정', '연체']])

    const dir = join(out.path, 'dataset')
    const exported = await post<v1.DatasetExportResult>(`/api/v1/datasets/${created.id}/export`, { dir })
    expect(exported).toMatchObject({ items: 2, files: ['chunks.jsonl', 'dataset.json', 'README.md'] })
    const lines = readFileSync(join(dir, 'chunks.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { id: string; text: string; metadata: Record<string, unknown> })
    expect(lines).toHaveLength(exported.chunks)
    expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length)
    expect(lines.some((line) => line.text.includes('연체료는 하루에 백 원입니다.'))).toBe(true)
    expect(lines.some((line) => line.text.includes('AKIA'))).toBe(false)
    expect(lines[0]?.metadata).toMatchObject({ dataset: '도서관 안내', revision: 1, chunk_index: 0 })
    expect(typeof lines[0]?.metadata.sha256).toBe('string')
    const manifest = JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8')) as { numbers: { items: number }; vectors: { state: string } }
    expect(manifest).toMatchObject({ numbers: { items: 2 }, vectors: { state: 'none' } })

    // 고치기 · 써 낸 기록 · 지우기(써 낸 파일은 그대로)
    const renamed = await post<v1.DatasetDetail>(`/api/v1/datasets/${created.id}`, { name: '도서관', chunk: { maxChars: 400, overlapChars: 50 } })
    expect(renamed).toMatchObject({ name: '도서관', chunk: { maxChars: 400, overlapChars: 50 } })
    expect(renamed.exports).toHaveLength(1)
    await post(`/api/v1/datasets/${created.id}/delete`)
    await get(`/api/v1/datasets/${created.id}`, 404)
    expect(existsSync(join(dir, 'chunks.jsonl'))).toBe(true)
  })
})
