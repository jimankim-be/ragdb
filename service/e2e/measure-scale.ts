/**
 * 규모 측정 — 작은 파일을 많이 넣어 걸음별 시간과 조회 응답 시간을 잽니다.
 *
 *     npm run measure:scale                  작은 파일 30,000개
 *     npm run measure:scale -- --count 3000  개수를 바꿔서
 *
 * 하는 일: 운영체제 임시 폴더에 시험 자료와 데이터 폴더를 만들고 → 훑기 → 받기 → 읽기 → 색인을 돌리면서
 * 걸음마다 끝난 때를 장부에서 읽고(0.25초 간격), 도는 동안 GET /api/home 과 GET /api/items 의 응답 시간을 잽니다.
 * 그 뒤 같은 폴더를 한 번 더 넣어 시간을 재고, 데이터 폴더의 크기를 셉니다. 끝나면 임시 폴더를 지웁니다.
 * 포트를 열지 않습니다(fastify.inject). 쓰는 자리는 운영체제 임시 폴더뿐입니다.
 * 결과는 한 번 잰 값입니다. 다른 일이 함께 돌면 달라집니다.
 */
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { unwrap, type Scope } from '@ragdb/core'
import { assembleServices, buildApp, startBatch, type Services } from '@ragdb/server'
import { writeBulkTree } from '@ragdb/testkit'

const args = parseArgs({ options: { count: { type: 'string' }, workers: { type: 'string' }, keep: { type: 'boolean' } } })
const count = Number(args.values.count ?? 30000)
if (!Number.isInteger(count) || count <= 0) throw new Error(`--count 는 1 이상의 정수입니다: ${args.values.count}`)
const workers = args.values.workers === undefined ? undefined : Number(args.values.workers)

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}초`

function dirSize(dir: string): { bytes: number; files: number } {
  let bytes = 0
  let files = 0
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const abs = join(at, entry.name)
      if (entry.isDirectory()) walk(abs)
      else {
        try {
          bytes += statSync(abs).size
          files += 1
        } catch {
          // 세는 사이에 사라진 파일
        }
      }
    }
  }
  walk(dir)
  return { bytes, files }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] as number
}

interface StageClock {
  receivedAt: number | null
  extractedAt: number | null
  indexedAt: number | null
}

async function counts(services: Services, batchId: string): Promise<{ pending: number; texts: number; fts: number }> {
  const db = services.store.db
  const pending = await db.selectFrom('batch_entry').select((eb) => eb.fn.countAll<number>().as('n')).where('batch_id', '=', batchId as never).where('outcome', '=', 'pending').executeTakeFirstOrThrow()
  const texts = await db.selectFrom('derivation').select((eb) => eb.fn.countAll<number>().as('n')).where('kind', '=', 'text').executeTakeFirstOrThrow()
  const fts = await db.selectFrom('derivation').select((eb) => eb.fn.countAll<number>().as('n')).where('kind', '=', 'fts').executeTakeFirstOrThrow()
  return { pending: Number(pending.n), texts: Number(texts.n), fts: Number(fts.n) }
}

async function runBatch(
  services: Services,
  scope: Scope,
  app: Awaited<ReturnType<typeof buildApp>>,
  sourceId: string,
  expected: { files: number; distinct: number },
): Promise<{ scanMs: number; totalMs: number; stages: StageClock; home: number[]; items: number[]; summary: unknown }> {
  const started = performance.now()
  const scanned = unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, sourceId as never))
  const scanMs = performance.now() - started

  const stages: StageClock = { receivedAt: null, extractedAt: null, indexedAt: null }
  const home: number[] = []
  const items: number[] = []
  const watch = { running: true }
  const watcher = (async () => {
    let turn = 0
    while (watch.running) {
      const now = await counts(services, scanned.batchId)
      const at = performance.now() - started
      if (stages.receivedAt === null && now.pending === 0) stages.receivedAt = at
      if (stages.extractedAt === null && now.pending === 0 && now.texts >= expected.distinct) stages.extractedAt = at
      if (stages.indexedAt === null && now.fts >= expected.files) stages.indexedAt = at
      // 진행 중의 조회 응답 시간(1초에 한 번쯤)
      if (turn % 4 === 0) {
        let t = performance.now()
        const homeResponse = await app.inject({ method: 'GET', url: '/api/home' })
        if (homeResponse.statusCode !== 200) throw new Error(`/api/home 이 ${homeResponse.statusCode} 을 냈습니다: ${homeResponse.body}`)
        home.push(performance.now() - t)
        t = performance.now()
        const itemsResponse = await app.inject({ method: 'GET', url: '/api/items?page=1&pageSize=50' })
        if (itemsResponse.statusCode !== 200) throw new Error(`/api/items 가 ${itemsResponse.statusCode} 을 냈습니다: ${itemsResponse.body}`)
        items.push(performance.now() - t)
      }
      turn += 1
      await sleep(250)
    }
  })()

  const drained = unwrap(await services.jobs.runner.drain(scope))
  const totalMs = performance.now() - started
  watch.running = false
  await watcher
  const final = await counts(services, scanned.batchId)
  if (stages.receivedAt === null && final.pending === 0) stages.receivedAt = totalMs
  if (stages.extractedAt === null && final.texts >= expected.distinct) stages.extractedAt = totalMs
  if (stages.indexedAt === null && final.fts >= expected.files) stages.indexedAt = totalMs
  const receipt = unwrap(await services.ingest.receipt(scope, scanned.batchId))
  return { scanMs, totalMs, stages, home, items, summary: { scanned: scanned.scanned, counts: receipt.counts, jobs: drained, final } }
}

const work = mkdtempSync(join(tmpdir(), 'ragdb-scale-'))
const env = { RAGDB_HOME: join(work, 'home') }
let services: Services | null = null
try {
  console.log(`규모 측정: 작은 파일 ${count}개 — 임시 폴더 ${work}`)
  let t = performance.now()
  const bulk = writeBulkTree(join(work, 'tree'), { count })
  console.log(`시험 자료 만들기: ${seconds(performance.now() - t)} (파일 ${bulk.files}개, 폴더 ${bulk.dirs}개, ${(bulk.bytes / 1024 / 1024).toFixed(2)}MB, 서로 다른 내용 ${bulk.distinctContents}개)`)

  services = await assembleServices({ env, init: true, ...(workers === undefined ? {} : { workers }) })
  const scope = unwrap(await services.auth.resolve())
  // 디스크 정리가 이 PC의 실제 드라이브를 내지 않게 합니다(listDrives 덮어쓰기 — 드라이브 없음).
  const app = await buildApp(services, { disk: { listDrives: async () => [] } })
  const source = unwrap(await services.ingest.registerSource(scope, { path: bulk.root }))
  const expected = { files: bulk.files, distinct: bulk.distinctContents }

  const first = await runBatch(services, scope, app, source.sourceId, expected)
  const stage = (at: number | null): string => (at === null ? '끝나지 않음' : seconds(at))
  console.log('\n처음 넣기')
  console.log(`  훑기: ${seconds(first.scanMs)}`)
  console.log(`  받기가 끝난 때(시작부터): ${stage(first.stages.receivedAt)}`)
  console.log(`  읽기가 끝난 때(시작부터): ${stage(first.stages.extractedAt)}`)
  console.log(`  색인이 끝난 때(시작부터): ${stage(first.stages.indexedAt)}`)
  console.log(`  전체(묶음 닫기까지): ${seconds(first.totalMs)} — 1초에 ${(count / (first.totalMs / 1000)).toFixed(0)}개`)
  console.log(`  진행 중 GET /api/home: ${first.home.length}번, 가운데값 ${percentile(first.home, 50).toFixed(0)}ms · 95% ${percentile(first.home, 95).toFixed(0)}ms · 가장 느림 ${Math.max(0, ...first.home).toFixed(0)}ms`)
  console.log(`  진행 중 GET /api/items: ${first.items.length}번, 가운데값 ${percentile(first.items, 50).toFixed(0)}ms · 95% ${percentile(first.items, 95).toFixed(0)}ms · 가장 느림 ${Math.max(0, ...first.items).toFixed(0)}ms`)
  console.log(`  ${JSON.stringify(first.summary)}`)

  // 끝난 뒤의 조회와 검색
  const timed = async (url: string): Promise<string> => {
    const times: number[] = []
    for (let turn = 0; turn < 5; turn += 1) {
      t = performance.now()
      const response = await app.inject({ method: 'GET', url })
      if (response.statusCode !== 200) throw new Error(`${url} 이 ${response.statusCode} 을 냈습니다: ${response.body.slice(0, 200)}`)
      times.push(performance.now() - t)
    }
    return `${decodeURIComponent(url)}: 가운데값 ${percentile(times, 50).toFixed(0)}ms (5번)`
  }
  console.log('\n끝난 뒤의 응답 시간')
  for (const url of ['/api/home', '/api/summary', '/api/items?page=1&pageSize=50', `/api/items?q=${encodeURIComponent('기록-00042')}`, '/api/sources', '/api/batches', `/api/v1/search?q=${encodeURIComponent('연체료')}`, '/api/v1/search?q=late_fee_rule', '/api/v1/status']) {
    console.log(`  ${await timed(url)}`)
  }

  const second = await runBatch(services, scope, app, source.sourceId, expected)
  console.log('\n같은 폴더를 다시 넣기(바뀐 것 없음)')
  console.log(`  훑기: ${seconds(second.scanMs)}`)
  console.log(`  받기가 끝난 때(시작부터): ${stage(second.stages.receivedAt)}`)
  console.log(`  전체: ${seconds(second.totalMs)}`)
  console.log(`  ${JSON.stringify(second.summary)}`)

  await app.close()
  await services.close()
  services = null

  console.log('\n데이터 폴더의 크기')
  for (const name of readdirSync(env.RAGDB_HOME)) {
    const abs = join(env.RAGDB_HOME, name)
    try {
      const isDir = statSync(abs).isDirectory()
      const size = isDir ? dirSize(abs) : { bytes: statSync(abs).size, files: 1 }
      console.log(`  ${name}: ${(size.bytes / 1024 / 1024).toFixed(2)}MB${isDir ? ` (파일 ${size.files}개)` : ''}`)
    } catch {
      // 닫는 중에 사라지는 파일(-wal, -shm)은 건너뜁니다.
    }
  }
  const whole = dirSize(env.RAGDB_HOME)
  console.log(`  합계: ${(whole.bytes / 1024 / 1024).toFixed(2)}MB (원본 ${(bulk.bytes / 1024 / 1024).toFixed(2)}MB)`)
} finally {
  await services?.close()
  if (args.values.keep === true) {
    console.log(`\n임시 폴더를 남겼습니다: ${work}`)
  } else {
    let removed = false
    for (let attempt = 0; attempt < 20 && !removed; attempt += 1) {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
        removed = true
      } catch {
        // Windows 에서는 방금 닫은 파일의 손잡이가 잠깐 남습니다. 쉬었다가 다시 지웁니다.
        await sleep(500)
      }
    }
    console.log(removed ? '\n임시 폴더를 지웠습니다.' : `\n임시 폴더를 지우지 못했습니다. 직접 지워 주세요: ${work}`)
    if (!removed) process.exitCode = 1
  }
}
