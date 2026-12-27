/**
 * 디스크 정리(찾기 · 보여 주기와 길의 안전 장치) — 실제 장부로 돌려 봅니다(포트는 열지 않음, fastify.inject).
 * 자료는 임시 폴더에 만든 가상의 '이 PC'(testkit 의 createDiskSandbox)이고, 시험용 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 훑게 합니다.
 * 울타리 뿌리가 드라이브 하나(drv_box)이자 사용자 홈이고, 그 안의 drive-e 가 둘째 드라이브(drv_e), netdrive-z 가 네트워크 드라이브(drv_z)입니다.
 * 이 PC의 실제 드라이브는 훑지 않습니다. 파일을 지우거나 고치는 것은 시험 자료에 하는 일입니다(서비스 코드가 아닙니다).
 * 넣기의 살펴보기는 한 번도 돌리지 않습니다 — 디스크 정리는 살펴본 곳과 상관없이 드라이브를 직접 훑습니다.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { v1, type DiskScanId } from '@ragdb/contract'
import { toPathKey, toRootKey, type Scope } from '@ragdb/core'
import { createDiskSandbox, createFencedServer, createSeeder, createTempDir, createTempHome, DISK_SIZES, FENCE_ENV, requireFence, type DiskSandbox, type FencedServer, type Seeder, type TempDir, type TempHome } from '@ragdb/testkit'

/** 읽지 못하는 폴더를 흉내 냅니다: 이 이름이 든 폴더는 열 수 없습니다(EACCES) */
const DENIED = 'no-entry-shelf'
/** 뿌리의 목록을 읽지 못하는 드라이브를 흉내 냅니다: 이 이름으로 끝나는 폴더(자신만)는 열 수 없습니다. 그 아래 폴더는 열립니다 */
const LOCKED_ROOT = 'locked-root'
/** 디스크를 읽는 호출을 세는 가짜(진짜를 그대로 부르고 수만 셉니다). watching 일 때만 셉니다 */
const fsWatch = vi.hoisted(() => ({ watching: false, calls: [] as string[] }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(real)) {
    out[name] =
      typeof value === 'function' && /^[a-z]/.test(name)
        ? function (this: unknown, ...args: unknown[]) {
            if (fsWatch.watching) fsWatch.calls.push(`fs/promises.${name}`)
            if (name === 'opendir' && typeof args[0] === 'string' && (args[0].includes('no-entry-shelf') || /locked-root[\\/]?$/.test(args[0]))) return Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
            return (value as (...rest: unknown[]) => unknown).apply(this, args)
          }
        : value
  }
  return { ...out, default: out }
})

const { buildApp } = await import('../app.ts')
const { loadOrCreateAccessKey } = await import('../lock.ts')
const { assembleServices } = await import('../main.ts')
const { createDiskService, diskStartupLine, DISK_STALE_MESSAGE, DISK_INTERRUPTED_MESSAGE, DISK_NO_ANSWER_MESSAGE, DISK_ROOT_UNREADABLE_MESSAGE, DISK_SANDBOX_HOME_MESSAGE } = await import('../disk/service.ts')
const { disk: dk } = await import('@ragdb/ingest')
const { MIGRATIONS, diskDrivesMigration } = await import('@ragdb/store')
// 이주 0014 는 모든 것이 끝난 맨 마지막에 등록합니다. 그 전에도 이 시험이 돌게, 목록에 없으면 여기서 끼워 넣습니다.
if (!MIGRATIONS.some((migration) => migration.name === diskDrivesMigration.name)) (MIGRATIONS as Array<(typeof MIGRATIONS)[number]>).push(diskDrivesMigration)
type Services = Awaited<ReturnType<typeof assembleServices>>
type DiskDeps = Parameters<typeof createDiskService>[0]

const DAY = 24 * 60 * 60 * 1000
const json = { 'content-type': 'application/json' }
/** 시험 자료의 크기에 맞춰 낮춘 문턱 */
const CAPS = { dupMinBytes: 1_000, bigFileBytes: 500_000, oldMinBytes: 10_000, folderMinBytes: 100_000 }
const BOTH = ['drv_box', 'drv_e']

let temp: TempHome
let pc: TempDir
let outer: TempDir
let box: DiskSandbox
let server: FencedServer<Services, FastifyInstance>
let services: Services
let app: FastifyInstance
let scope: Scope
let seed: Seeder
let nowMs: number

function put(path: string, data: string | Uint8Array, mtimeMs: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

function snapshot(dir: string, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const key = rel === '' ? dirent.name : `${rel}/${dirent.name}`
    if (dirent.isSymbolicLink()) out[key] = 'link'
    else if (dirent.isDirectory()) Object.assign(out, snapshot(join(dir, dirent.name), key))
    else {
      const info = statSync(join(dir, dirent.name))
      out[key] = `${info.size}:${Math.trunc(info.mtimeMs)}`
    }
  }
  return out
}

beforeAll(async () => {
  temp = await createTempHome('ragdb-disk-')
  pc = createTempDir('ragdb-disk-pc-')
  outer = createTempDir('ragdb-disk-out-')
  nowMs = Date.now()
  box = createDiskSandbox(pc.path, { nowMs, outside: outer.path })
  // 「크기와 나이로 보기」에 쓸 오래된 것 · 화면 갈무리, 뒤의 시험이 받은 것으로 만들 설치 파일, 읽지 못하는 폴더(시험 자료에 더하는 것).
  const old = nowMs - 3 * 365 * DAY
  put(join(box.documents, '옛자료', '2019_대출통계.xlsx'), new Uint8Array(12_345).fill(7), old)
  put(join(box.documents, '받은것', '옛_수서목록.pdf'), new Uint8Array(23_456).fill(8), old)
  put(join(box.downloads, '주민등록등본_2020.pdf'), new Uint8Array(34_567).fill(9), old)
  put(join(box.downloads, '스크린샷 2025-11-05 101010.png'), new Uint8Array(4_567).fill(10), nowMs - 60 * DAY)
  put(join(box.downloads, 'old-viewer-setup.msi'), new Uint8Array(77_777).fill(11), nowMs - 90 * DAY)
  put(join(box.downloads, 'other-desk-setup.msi'), new Uint8Array(66_666).fill(12), nowMs - 90 * DAY)
  put(join(box.documents, DENIED, 'hidden.tmp'), new Uint8Array(1_234).fill(13), old)
  server = await createFencedServer({
    fence: pc.path,
    assemble: () => assembleServices({ env: temp.env, init: true }),
    build: (made) => buildApp(made, { disk: { caps: CAPS } }),
  })
  services = server.services
  app = server.app
  const resolved = await services.auth.resolve({})
  if (resolved.status !== 'ok') throw new Error('작업 공간을 찾지 못했습니다')
  scope = resolved.value
  seed = createSeeder(services.store, scope, services.ids, () => services.clock.now())
}, 120_000)

afterAll(async () => {
  await server?.close()
  pc.cleanup()
  outer.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await app.inject({ method, url: encodeURI(url), ...(method === 'GET' ? {} : { headers: json, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 400)]).toEqual([url, status, response.body.slice(0, 400)])
  return response.json() as T
}
const get = <T>(url: string, status = 200): Promise<T> => call<T>('GET', url, undefined, status)
const post = <T>(url: string, body: unknown = {}, status = 200): Promise<T> => call<T>('POST', url, body, status)

async function scanNow(drives: readonly string[] = BOTH): Promise<v1.DiskScanState> {
  const started = await post<v1.DiskScanState>('/api/v1/disk/scans', { drives })
  expect(started.scanId).toMatch(/^dsk_/)
  for (let at = 0; at < 1500; at += 1) {
    const state = await get<v1.DiskScanState>(`/api/v1/disk/scans/${started.scanId}`)
    if (state.status !== 'running') {
      expect([state.status, state.error]).toEqual(['done', null])
      return state
    }
    await sleep(20)
  }
  throw new Error('찾기가 끝나지 않았습니다')
}

type Service = ReturnType<typeof createDiskService>
/** 서비스를 직접 만들어 한 번 찾습니다(윗선 · 걸음을 바꿔 끼우는 시험용). 끝난 상태를 돌려줍니다 */
async function runWith(service: Service, drives: readonly string[] = BOTH): Promise<v1.DiskScanState> {
  const started = await service.start(scope, { drives: [...drives] })
  let state = started
  for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
    await sleep(20)
    state = await service.state(scope, started.scanId)
  }
  return state
}
const serviceOf = (over: Partial<DiskDeps> = {}): Service => createDiskService({ services, caps: CAPS, ...over })

const overview = (): Promise<v1.DiskOverview> => get<v1.DiskOverview>('/api/v1/disk')
const resultNow = async (): Promise<v1.DiskResult> => (await get<v1.DiskOverview>('/api/v1/disk?drives=0')).result as v1.DiskResult
const STATES = ['listed', 'held-recent', 'held-cloud', 'dismissed'] as const

/** 규칙마다 · 상태마다 모든 줄 */
async function allFindings(drive?: string): Promise<v1.DiskFinding[]> {
  const out: v1.DiskFinding[] = []
  for (const rule of v1.DISK_RULES) {
    for (const state of STATES) {
      const page = await get<v1.DiskFindingsResponse>(`/api/v1/disk/findings?rule=${rule}&state=${state}&pageSize=200${drive === undefined ? '' : `&drive=${drive}`}`)
      out.push(...page.rows)
    }
  }
  return out
}
async function allDups(filter = 'all', drive?: string): Promise<v1.DiskDupsResponse> {
  return get<v1.DiskDupsResponse>(`/api/v1/disk/dups?filter=${filter}&pageSize=50${drive === undefined ? '' : `&drive=${drive}`}`)
}
/** 울타리 안의 상대 경로(구분자 /) */
const relOf = (path: string): string => path.slice(pc.path.length + 1).replace(/\\/g, '/')
const byRel = (rows: readonly v1.DiskFinding[]): Record<string, v1.DiskFinding> => Object.fromEntries(rows.map((row) => [relOf(row.path), row]))
const sortedEntries = (map: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(map).sort((a, b) => (a[0] < b[0] ? -1 : 1)))
const brief = (rows: readonly v1.DiskFinding[]): Record<string, string> => sortedEntries(Object.fromEntries(rows.map((row) => [relOf(row.path), `${row.rule}/${row.state}/${row.confidence}`])))
const sumOf = (list: ReadonlyArray<{ sizeBytes: number | null }>): { count: number; bytes: number } => ({ count: list.length, bytes: list.reduce((sum, row) => sum + (row.sizeBytes ?? 0), 0) })

/** 이 자리(와 그 아래)의 것은 어떤 규칙에도 올라오면 안 됩니다 */
const NEVER_PREFIXES = [
  'Windows/', 'Program Files/', '$Recycle.Bin/', 'FileHistory/', 'AppData/', '.gradle/', '.git/', 'python312/', 'Users/', 'loan-tools/', 'misc/', 'vm/', 'netdrive-z/', 'drive-box/',
  'work/loan-big/', 'work/loan-api/src', 'work/link-out', 'work/link-mods', 'Documents/받은것/', `Documents/${DENIED}/`, 'pagefile.sys',
]
const NEVER_NAMES = ['급여명세서_3월.pdf', '여권사본.pdf.crdownload', '~$급여명세서.docx', '비밀번호.txt', '.env', 'desktop.ini', '주민등록등본_2020.pdf', '빈폴더', 'outer-setup.exe', '바깥_자료.txt', 'big.js', 'loan-test.vhdx', 'loan-data.bin', 'hidden.tmp']

/** 지어낸 자료에서 나와야 하는 줄(규칙/상태/확실함) */
const EXPECTED_BASE: Record<string, string> = {
  'Downloads/scanner-setup-2.1.exe': 'installer/listed/likely',
  'Downloads/old-viewer-setup.msi': 'installer/listed/likely',
  'Downloads/loan-export.csv.crdownload': 'partial-download/listed/sure',
  'Downloads/~$loan-notice.docx': 'temp-file/listed/likely',
  'Downloads/loan-cache.tmp': 'temp-file/listed/likely',
  'Downloads/장서점검_교육영상 (1).mp4': 'dup-copy/listed/sure',
  'Downloads/장서점검_교육영상.mp4': 'dup-elsewhere/listed/likely',
  'Downloads/연체자_통계.xlsx': 'dup-elsewhere/listed/likely',
  'Downloads/대출규정 (1).txt': 'dup-copy/listed/sure',
  'Downloads/backup-2025.zip': 'archive-extracted/listed/ask',
  'Downloads/marker.txt': 'empty-file/listed/likely',
  'Downloads/loan-archive.zip': 'dup-elsewhere/listed/likely',
  'Documents/장비/바코드스캐너_설명서.pdf': 'dup-elsewhere/listed/likely',
  'Documents/열람실/장비/바코드스캐너_설명서.pdf': 'dup-elsewhere/listed/likely',
  'work/reader-app/node_modules': 'parts-dir/listed/sure',
  'work/reader-app/dist': 'build-dir/listed/likely',
  'work/catalog-sync/.venv': 'parts-dir/listed/sure',
  'work/barcode-tools/node_modules': 'parts-dir-unsure/listed/ask',
  'work/loan-report/build': 'build-dir-unsure/listed/ask',
  'work/loan-api/node_modules': 'parts-dir/held-recent/sure',
  'work/shelf-mono/packages/x/node_modules': 'parts-dir/listed/sure',
  'work/fines-pip/.venv': 'parts-dir-unsure/listed/ask',
  'work/notes-tool/node_modules': 'parts-dir-unsure/listed/ask',
  // 안쪽 저장소는 따로 재집니다.
  'work/loan-mono/packages/inner/node_modules': 'parts-dir/listed/sure',
  // 표식(.stfolder)으로 아는 동기화 폴더.
  'loan-sync/대출통계_묶음.zip': 'archive-extracted/held-cloud/ask',
  // 둘째 드라이브: 드라이브 바로 아래의 다운로드, 드라이브를 넘는 똑같은 파일, 홈 밖의 저장소.
  'drive-e/Downloads/loan-setup.exe': 'installer/listed/likely',
  'drive-e/keep/회의록-녹화.mp4': 'dup-elsewhere/listed/likely',
  'drive-e/tools/loan-cli/node_modules': 'parts-dir-unsure/listed/ask',
}

describe('찾기 전 — 살펴본 곳이 하나도 없는 새 장부', () => {
  it('GET /disk 는 울타리 안의 드라이브만 내고, 읽는 길은 404 입니다', async () => {
    const first = await overview()
    expect(first.drives.map((drive) => [drive.id, drive.label, drive.kind, drive.selected, drive.path, drive.target])).toEqual([
      ['drv_box', basename(pc.path), 'local', true, pc.path, null],
      ['drv_e', 'E:', 'local', true, box.driveE, null],
      // 네트워크 드라이브는 보이기만 하고 고를 수 없습니다.
      ['drv_z', 'Z:', 'network', false, box.netDriveZ, null],
    ])
    expect(first.drives[0]?.totalBytes).toBeGreaterThan(0)
    expect(first).toMatchObject({ scan: null, result: null })
    expect(first.limits).toEqual(v1.DISK_LIMITS)
    for (const url of ['/api/v1/disk/findings?rule=installer', '/api/v1/disk/code', '/api/v1/disk/dups', '/api/v1/disk/sizes']) {
      expect((await get<{ message: string }>(url, 404)).message).toBe('아직 비울 것을 찾아보지 않았습니다')
    }
    expect((await post<{ message: string }>('/api/v1/disk/dismissals', { scanId: 'dsk_none', seq: 0, dismissed: true }, 404)).message).toBe('아직 비울 것을 찾아보지 않았습니다')
    await get('/api/v1/disk/scans/dsk_none', 404)
  })

  it('시작 기록의 한 줄: 울타리가 있으면 그 경로, 없으면 실제 드라이브', () => {
    expect(diskStartupLine({ [FENCE_ENV]: pc.path })).toBe(`디스크 정리: 울타리 ${pc.path}`)
    expect(diskStartupLine({})).toBe('디스크 정리: 실제 드라이브')
    expect(diskStartupLine({ [FENCE_ENV]: '  ' })).toBe('디스크 정리: 실제 드라이브')
  })

  it('울타리 없이 서버를 만드는 도우미는 던집니다', async () => {
    expect(() => requireFence(undefined)).toThrow('울타리가 없습니다')
    expect(() => requireFence('  ')).toThrow('울타리가 없습니다')
    expect(() => requireFence(join(pc.path, 'no', 'such'))).toThrow('울타리 폴더가 없습니다')
    expect(() => requireFence(join(box.downloads, 'marker.txt'))).toThrow('울타리가 폴더가 아닙니다')
    expect(() => requireFence(dirname(dirname(dirname(pc.path))).slice(0, 3))).toThrow('드라이브 뿌리는 울타리로 쓸 수 없습니다')
    let built = 0
    await expect(createFencedServer({ fence: '', assemble: async () => ((built += 1), { close: async () => undefined }), build: async () => ({ close: async () => undefined }) })).rejects.toThrow('울타리가 없습니다')
    expect(built).toBe(0)
    // 던진 뒤에도 환경 변수는 그대로입니다.
    expect(process.env[FENCE_ENV]).toBe(pc.path)
  })
})

describe('안전 장치 뒤에 있습니다', () => {
  const ROUTES: Array<['GET' | 'POST', string, unknown]> = [
    ['GET', '/api/v1/disk', undefined],
    ['POST', '/api/v1/disk/scans', { drives: ['drv_box'] }],
    ['GET', '/api/v1/disk/scans/dsk_x', undefined],
    ['POST', '/api/v1/disk/scans/dsk_x/cancel', {}],
    ['GET', '/api/v1/disk/findings?rule=installer', undefined],
    ['GET', '/api/v1/disk/code', undefined],
    ['GET', '/api/v1/disk/dups', undefined],
    ['GET', '/api/v1/disk/sizes', undefined],
    ['POST', '/api/v1/disk/dismissals', { scanId: 'dsk_x', seq: 0, dismissed: true }],
    // 비우기의 길 일곱(지우는 길 셋: setting · plans · runs)
    ['POST', '/api/v1/disk/cleanup/setting', { enabled: true }],
    ['POST', '/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0] }],
    ['POST', '/api/v1/disk/cleanup/runs', { planId: 'dpl_x', includeAsk: false, purge: { count: 0, bytes: 0 }, trash: { count: 1, bytes: 1 } }],
    ['GET', '/api/v1/disk/cleanup/runs', undefined],
    ['GET', '/api/v1/disk/cleanup/runs/dcl_x', undefined],
    ['POST', '/api/v1/disk/cleanup/runs/dcl_x/stop', {}],
    ['GET', '/api/v1/disk/cleanup/runs/dcl_x/items', undefined],
  ]

  it('다른 출처 · 다른 Host 의 요청은 모든 길에서 403 입니다', async () => {
    for (const [method, url, payload] of ROUTES) {
      const evil = await app.inject({ method, url, headers: { ...(payload === undefined ? {} : json), origin: 'https://evil.example' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) })
      expect([method, url, evil.statusCode]).toEqual([method, url, 403])
      const badHost = await app.inject({ method, url, headers: { ...(payload === undefined ? {} : json), host: 'evil.example' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) })
      expect([method, url, badHost.statusCode]).toEqual([method, url, 403])
      // Origin 이 없어도 다른 사이트에서 온 요청(Sec-Fetch-Site: cross-site)은 403 입니다.
      const crossSite = await app.inject({ method, url, headers: { ...(payload === undefined ? {} : json), 'sec-fetch-site': 'cross-site' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) })
      expect([method, url, crossSite.statusCode]).toEqual([method, url, 403])
    }
    // 막힌 요청은 아무것도 켜지 않았습니다.
    expect((await overview()).cleanup).toEqual({ enabled: false, enabledAt: null, run: null })
  })

  it('JSON 이 아닌 본문(다른 출처의 단순 요청 꼴)은 받지 않습니다', async () => {
    for (const [method, url, payload] of ROUTES) {
      if (method !== 'POST') continue
      const form = await app.inject({ method, url, headers: { 'content-type': 'text/plain' }, payload: JSON.stringify(payload) })
      expect([400, 415]).toContain(form.statusCode)
    }
    expect((await overview()).scan).toBeNull()
  })

  it('잠금이 켜져 있으면 열쇠 없이는 모든 길이 401 입니다', async () => {
    const { key } = loadOrCreateAccessKey(temp.home)
    const locked = await buildApp(services, { lock: { key } })
    try {
      for (const [method, url, payload] of ROUTES) {
        const response = await locked.inject({ method, url, ...(payload === undefined ? {} : { headers: json, payload: JSON.stringify(payload) }) })
        expect([method, url, response.statusCode]).toEqual([method, url, 401])
      }
      const opened = await locked.inject({ method: 'GET', url: '/api/v1/disk', headers: { authorization: `Bearer ${key}` } })
      expect(opened.statusCode).toBe(200)
    } finally {
      await locked.close()
    }
  })

  it('경로를 받는 길이 없습니다 — 받는 것은 서버가 지은 드라이브 번호뿐', async () => {
    const path = box.downloads
    await post('/api/v1/disk/scans', { drives: ['drv_box'], path }, 400)
    await post('/api/v1/disk/scans', { path }, 400)
    // drives 가 없으면 400 입니다(본문 {} 로 모르는 사이에 드라이브 전체를 훑게 되지 않게).
    await post('/api/v1/disk/scans', {}, 400)
    await post('/api/v1/disk/scans', { drives: [] }, 400)
    // 번호의 꼴이 아닌 값(경로 · 글자)은 400.
    for (const bad of [pc.path, 'C:\\', 'c:', 'drv_', 'drv_C', '../drv_e', 'drv_e/..']) await post('/api/v1/disk/scans', { drives: [bad] }, 400)
    // 지금 목록에 없는 번호 · 고를 수 없는 번호.
    expect((await post<{ message: string }>('/api/v1/disk/scans', { drives: ['drv_x'] }, 400)).message).toBe('드라이브를 찾지 못했습니다: drv_x')
    expect((await post<{ message: string }>('/api/v1/disk/scans', { drives: ['drv_box', 'drv_c'] }, 400)).message).toBe('드라이브를 찾지 못했습니다: drv_c')
    expect((await post<{ message: string }>('/api/v1/disk/scans', { drives: ['drv_z'] }, 400)).message).toBe('이 드라이브는 훑지 않습니다: drv_z')
    expect((await overview()).scan).toBeNull()
    await post('/api/v1/disk/scans/dsk_x/cancel', { path }, 400)
    await post('/api/v1/disk/scans/dsk_x/cancel', { keep: 'yes' }, 400)
    await post('/api/v1/disk/dismissals', { scanId: 'dsk_x', seq: 0, dismissed: true, path }, 400)
    // 비우기의 길도 경로를 받지 않습니다: 찾기 번호 + 줄 번호, 계획 번호 + 숫자 넷뿐입니다.
    await post('/api/v1/disk/cleanup/setting', { enabled: true, path }, 400)
    await post('/api/v1/disk/cleanup/setting', { enabled: 'yes' }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0], path }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0], paths: [path] }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [path] }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [] }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: path, seqs: [0] }, 400)
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: Array.from({ length: v1.DISK_LIMITS.cleanupMaxLines + 1 }, (_, at) => at) }, 400)
    const numbers = { purge: { count: 0, bytes: 0 }, trash: { count: 1, bytes: 1 } }
    await post('/api/v1/disk/cleanup/runs', { planId: 'dpl_x', includeAsk: false, ...numbers, path }, 400)
    await post('/api/v1/disk/cleanup/runs', { planId: path, includeAsk: false, ...numbers }, 400)
    await post('/api/v1/disk/cleanup/runs', { planId: 'dpl_x', includeAsk: false, purge: { count: 0, bytes: 0, path }, trash: numbers.trash }, 400)
    await post('/api/v1/disk/cleanup/runs', { planId: 'dpl_x', includeAsk: false, ...numbers, way: 'purge' }, 400)
    await post('/api/v1/disk/cleanup/runs/dcl_x/stop', { path }, 400)
    await get('/api/v1/disk/cleanup/runs/..%2F..%2Fx', 400)
    for (const url of ['/api/v1/disk/cleanup/runs?path=x', '/api/v1/disk/cleanup/runs/dcl_x/items?path=x', '/api/v1/disk/cleanup/runs/dcl_x/items?show=everything']) await get(url, 400)
    // 꺼져 있으면 계획 · 실행은 409, 모르는 비우기 번호는 404 입니다.
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0] }, 409)).message).toBe('지우기가 꺼져 있습니다. [비우기]를 눌러 먼저 켜 주세요')
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/runs', { planId: 'dpl_x', includeAsk: false, ...numbers }, 409)).message).toBe('지우기가 꺼져 있습니다. [비우기]를 눌러 먼저 켜 주세요')
    expect((await get<{ message: string }>('/api/v1/disk/cleanup/runs/dcl_x', 404)).message).toBe('비우기를 찾지 못했습니다: dcl_x')
    await post('/api/v1/disk/cleanup/runs/dcl_x/stop', {}, 404)
    await get('/api/v1/disk/cleanup/runs/dcl_x/items', 404)
    expect(await get<v1.DiskCleanupLogResponse>('/api/v1/disk/cleanup/runs')).toEqual({ total: 0, page: 1, pageSize: 20, runs: [] })
    for (const url of ['/api/v1/disk?path=x', '/api/v1/disk?drives=2', '/api/v1/disk/findings?rule=installer&path=x', '/api/v1/disk/code?path=x', '/api/v1/disk/dups?path=x', '/api/v1/disk/sizes?path=x', '/api/v1/disk/sizes?surveyId=svy_x']) await get(url, 400)
    await get('/api/v1/disk/scans/..%2F..%2Fx', 400)
    await get('/api/v1/disk/sizes?drive=C:%5CUsers', 400)
    await get('/api/v1/disk/findings?rule=installer&drive=C:', 400)
  })

  it('쪽의 윗선과 조건', async () => {
    await get('/api/v1/disk/findings?rule=installer&pageSize=201', 400)
    await get('/api/v1/disk/code?pageSize=201', 400)
    await get('/api/v1/disk/sizes?pageSize=201', 400)
    await get('/api/v1/disk/dups?pageSize=51', 400)
    await get('/api/v1/disk/findings?rule=no-such-rule', 400)
    await get('/api/v1/disk/findings?rule=installer&state=kept', 400)
    await get('/api/v1/disk/findings?rule=installer&page=0', 400)
    await get('/api/v1/disk/sizes?tab=tree', 400)
  })

  it('시험 러너 안에서 울타리가 없으면 드라이브가 비고 시작은 400 입니다. 울타리 값이 없는 폴더 · 드라이브 뿌리여도 빕니다', async () => {
    for (const env of [{ VITEST: 'true' }, { [FENCE_ENV]: join(pc.path, 'no', 'such') }, { [FENCE_ENV]: pc.path.slice(0, 3) }]) {
      const service = createDiskService({ services, env })
      expect((await service.overview(scope)).drives).toEqual([])
      await expect(service.start(scope, { drives: ['drv_c'] })).rejects.toMatchObject({ kind: 'invalid_input', message: '드라이브를 찾지 못했습니다: drv_c' })
      await expect(service.start(scope, { drives: ['drv_box'] })).rejects.toMatchObject({ kind: 'invalid_input' })
      await service.stop()
    }
    expect(await services.store.db.selectFrom('disk_scan').select('id').execute()).toEqual([])
  })
})

describe('드라이브를 통째로 훑어 비울 것 찾기', () => {
  let before: Record<string, string>
  let outsideBefore: Record<string, string>
  let first: v1.DiskScanState
  let rows: v1.DiskFinding[]
  let otherScope: Scope

  beforeAll(async () => {
    before = snapshot(pc.path)
    outsideBefore = snapshot(outer.path)
    // 받은 자료: 수집 경로의 뿌리는 드라이브 안의 폴더입니다(안쪽 폴더로 넣은 것 · 위치만 기억한 것).
    const inbox = await seed.source({ root_path: join(box.documents, '받은것'), name: '받은것' })
    await seed.item({ sourceId: inbox.id, path: 'loan-archive.zip', sizeBytes: DISK_SIZES.archive, kind: 'archive/zip' as never })
    await seed.item({ sourceId: inbox.id, path: '수서회의_녹화.mp4', sizeBytes: DISK_SIZES.meeting, storage: 'referenced' as never, kind: 'media/video' as never })
    await seed.item({ sourceId: inbox.id, path: '옛_수서목록.pdf', sizeBytes: 23_456 })
    const site = await seed.source({ root_path: join(box.work, 'shelf-site'), name: 'shelf-site', kind: 'git' as never })
    await seed.item({ sourceId: site.id, path: 'dist/index.html', sizeBytes: 9_000 })
    // 다른 작업 공간이 받은 원본도 올리지 않습니다(이 PC의 디스크는 하나입니다).
    otherScope = { ...scope, workspaceId: 'ws_other_library' } as Scope
    const now = services.clock.now()
    const mine = await services.store.db.selectFrom('workspace').selectAll().where('id', '=', scope.workspaceId).executeTakeFirstOrThrow()
    await services.store.write(async (trx) => {
      await trx.insertInto('workspace').values({ ...mine, id: otherScope.workspaceId, created_at: now }).execute()
    })
    const otherSeed = createSeeder(services.store, otherScope, services.ids, () => services.clock.now())
    const desk = await otherSeed.source({ root_path: box.downloads, name: '다른 작업 공간의 다운로드' })
    await otherSeed.item({ sourceId: desk.id, path: 'other-desk-setup.msi', sizeBytes: 66_666 })
    first = await scanNow()
    rows = await allFindings()
  }, 120_000)

  it('넣기의 살펴보기 없이 찾아집니다 — survey · survey_entry 는 0줄 그대로', async () => {
    expect(first).toMatchObject({ status: 'done', error: null, step: 'saving' })
    for (const table of ['survey', 'survey_entry'] as const) {
      const counted = await services.store.db.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
      expect([table, Number(counted?.n)]).toEqual([table, 0])
    }
    expect(rows.length).toBeGreaterThan(0)
  })

  it('지어낸 자료의 줄마다 규칙 · 상태 · 확실함이 맞습니다', () => {
    expect(brief(rows)).toEqual(sortedEntries(EXPECTED_BASE))
    // 읽지 못한 폴더는 하나(Documents/no-entry-shelf). 세고 넘어갑니다.
    expect(first.stats).toMatchObject({ unreadable: 1, changed: 0, vanished: 0, truncated: false, stoppedBy: null, stoppedAt: null, dupSkippedGroups: 0, partialRepos: 0, hugeDirs: 0, overflow: { count: 0, bytes: 0 }, dupFloorBytes: CAPS.dupMinBytes })
    // 저장소: work 아래 아홉(reader-app · catalog-sync · barcode-tools · loan-report · loan-api · shelf-mono · shelf-site · fines-pip · link-mods)
    // + loan-big + loan-mono + 그 안쪽 저장소 + 둘째 드라이브의 loan-cli = 열셋. 홈에 둔 .git 은 저장소로 보지 않습니다. 최근 것은 loan-api 하나.
    expect(first.stats).toMatchObject({ repos: 13, recentRepos: 1, idleRepos: 12, idleReposWithDirs: 8 })
    // 알려진 곳 밖의 남은 파일은 올리지 않고 셉니다: misc/notes.tmp · misc/empty.txt · OneDrive/old-setup.exe.crdownload.
    expect(first.stats?.leftoverElsewhere).toEqual({ count: 3, bytes: 1_500 + 0 + DISK_SIZES.cloudPartial })
    expect(first.stats?.links).toBe(box.junctions ? 1 : 0)
    expect(first.stats?.entries).toBeGreaterThan(DISK_SIZES.bigRepoFiles)
  })

  it('줄의 값: 크기 · 파일 수 · 까닭 · 다시 만드는 법 · 위치 · 드라이브 이름표', () => {
    const found = byRel(rows)
    const mods = found['work/reader-app/node_modules'] as v1.DiskFinding
    expect(mods).toMatchObject({ kind: 'dir', group: 'remake', sizeBytes: DISK_SIZES.nodeModules.bytes, sharedBytes: 0, sizeIsFloor: false, fileCount: 5, remake: 'npm ci', modifiedAt: null, dupGroup: null, placeLabel: basename(pc.path) })
    expect(mods.why).toBe('잠금 파일(package-lock.json)이 있고, 30일 넘게 손대지 않은 저장소')
    expect(mods.repo).toMatchObject({ name: 'reader-app' })
    expect(mods.repo?.lastTouchedAt).toBe(new Date(nowMs - 100 * DAY).toISOString())
    // 폴더 줄의 위치는 그 폴더 자신입니다.
    expect(mods.folderPath).toBe(mods.path)
    expect(found['work/reader-app/dist']).toMatchObject({ remake: 'npm run build', sizeBytes: DISK_SIZES.buildDir.bytes, fileCount: 2, why: '.gitignore 가 빼 둔 폴더 — 버전 관리에 든 파일이 있는지는 확인하지 못함' })
    expect(found['work/catalog-sync/.venv']).toMatchObject({ remake: 'uv sync', sizeBytes: DISK_SIZES.venv.bytes, why: '잠금 파일(uv.lock)이 있고, 30일 넘게 손대지 않은 저장소' })
    expect(found['work/shelf-mono/packages/x/node_modules']).toMatchObject({ remake: 'pnpm install', why: '잠금 파일(pnpm-lock.yaml)이 있고, 30일 넘게 손대지 않은 저장소' })
    expect(found['work/barcode-tools/node_modules']).toMatchObject({ remake: null, why: '잠금 파일이 없음 — 다른 판이 깔릴 수 있음' })
    expect(found['work/fines-pip/.venv']).toMatchObject({ remake: 'pip install -r requirements.txt', why: '잠금 파일이 없음 — 다른 판이 깔릴 수 있음' })
    expect(found['work/loan-report/build']).toMatchObject({ remake: null, why: '이름은 맞지만 .gitignore 에 없음 — 소스일 수 있음' })
    expect(found['work/notes-tool/node_modules']).toMatchObject({ why: '저장소 밖의 폴더 — 요즘 쓰는지 확인하지 못함', remake: 'npm ci' })
    expect(found['work/notes-tool/node_modules']?.repo).toMatchObject({ name: 'notes-tool', lastTouchedAt: null })
    expect(found['work/loan-api/node_modules']?.repo?.lastTouchedAt).toBe(new Date(nowMs - 1 * DAY).toISOString())
    // 안쪽 저장소는 자기 이름의 저장소로 따로 올라옵니다.
    expect(found['work/loan-mono/packages/inner/node_modules']).toMatchObject({ sizeBytes: DISK_SIZES.nodeModules.bytes, remake: 'npm ci' })
    expect(found['work/loan-mono/packages/inner/node_modules']?.repo).toMatchObject({ name: 'inner' })
    // 홈 밖의 저장소: 잠금 파일이 있어도 "확실"에 두지 않습니다.
    expect(found['drive-e/tools/loan-cli/node_modules']).toMatchObject({ placeLabel: 'E:', why: '사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다', sizeBytes: DISK_SIZES.nodeModules.bytes, remake: 'npm ci' })

    const setup = found['Downloads/scanner-setup-2.1.exe'] as v1.DiskFinding
    expect(setup).toMatchObject({ kind: 'file', group: 'redownload', placeLabel: basename(pc.path), sizeBytes: DISK_SIZES.installer, sharedBytes: null, fileCount: null, repo: null, why: '프로그램을 까는 데 한 번 쓰는 파일' })
    // 파일 줄의 위치는 든 폴더입니다(설치 파일의 온 경로를 주소 칸에 붙이면 실행됩니다).
    expect(setup.folderPath).toBe(box.downloads)
    expect(setup.path).toBe(join(box.downloads, 'scanner-setup-2.1.exe'))
    // 드라이브 바로 아래의 다운로드.
    expect(found['drive-e/Downloads/loan-setup.exe']).toMatchObject({ placeLabel: 'E:', sizeBytes: DISK_SIZES.setupE, path: join(box.driveE, 'Downloads', 'loan-setup.exe') })
    // 작은 복사본도 이제 묶음 번호를 받습니다(같은 폴더의 복사본 짝).
    expect(found['Downloads/대출규정 (1).txt']).toMatchObject({ why: '본디 파일 「대출규정.txt」이 바로 옆에 있음', sizeBytes: DISK_SIZES.rules })
    expect(found['Downloads/대출규정 (1).txt']?.dupGroup).not.toBeNull()
    expect(found['Downloads/장서점검_교육영상 (1).mp4']?.why).toBe('본디 파일 「장서점검_교육영상.mp4」이 바로 옆에 있음')
    expect(found['Downloads/loan-archive.zip']?.why).toBe('내용이 같은 파일이 다른 폴더에 있음')
    expect(found['Downloads/backup-2025.zip']?.why).toBe('이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다')
    expect(found['Downloads/loan-export.csv.crdownload']?.why).toBe('받다 만 파일 · 하루 넘게 그대로')
    expect(found['Downloads/loan-cache.tmp']?.why).toBe('임시 파일 · 하루 넘게 그대로')
    expect(found['Downloads/marker.txt']).toMatchObject({ why: '내용이 없는 파일', sizeBytes: 0 })
    expect(found['loan-sync/대출통계_묶음.zip']?.why).toBe('이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다 · 동기화 폴더 — 지우면 다른 기기에서도 지워집니다')
  })

  it('들어가지 않는 곳 · 크기만 재는 곳 · 저장소 안의 파일 · 링크 너머 · 개인 서류 · 받은 자료는 findings · dups · code 어디에도 없습니다', async () => {
    const dups = await allDups()
    const code = [...(await get<v1.DiskCodeResponse>('/api/v1/disk/code')).repos, ...(await get<v1.DiskCodeResponse>('/api/v1/disk/code?show=recent')).repos]
    const spares = dups.groups.flatMap((group) => group.members.filter((member) => member.role !== 'keep'))
    const everything = JSON.stringify({ rows, spares, code })
    for (const name of NEVER_NAMES) expect([name, everything.includes(JSON.stringify(name).slice(1, -1))]).toEqual([name, false])
    const paths = [...rows.map((row) => relOf(row.path)), ...dups.groups.flatMap((group) => group.members.map((member) => relOf(member.path))), ...code.map((repo) => relOf(repo.path))]
    for (const prefix of NEVER_PREFIXES) expect([prefix, paths.filter((path) => path === prefix || path.startsWith(prefix)).filter((path) => !path.startsWith('Documents/받은것/loan-archive.zip'))]).toEqual([prefix, []])
    // 받은 것: 위치만 기억한 영상과 shelf-site 의 dist(추적 중인 소스), 다른 작업 공간이 받은 설치 파일은 올라오지 않습니다.
    expect(everything).not.toContain('수서회의_녹화')
    expect(everything).not.toContain('shelf-site')
    expect(everything).not.toContain('other-desk-setup')
    // 깊은 자리의 downloads 는 다운로드가 아닙니다 — 그 안의 설치 파일은 올라오지 않습니다.
    expect(rows.filter((row) => row.rule === 'installer').map((row) => relOf(row.path)).sort()).toEqual(['Downloads/old-viewer-setup.msi', 'Downloads/scanner-setup-2.1.exe', 'drive-e/Downloads/loan-setup.exe'])
    // 남은 파일 셋은 알려진 곳(다운로드) 안의 것뿐입니다.
    for (const row of rows.filter((one) => ['empty-file', 'temp-file', 'partial-download'].includes(one.rule))) expect(relOf(row.path).startsWith('Downloads/')).toBe(true)
  })

  it('훑지 않은 곳: 들어가지 않은 폴더와 크기만 잰 곳의 셈', async () => {
    const result = await resultNow()
    const top = Object.fromEntries(result.untouched.notEnteredTop.map((one) => [relOf(one.path), one.area]))
    // 다른 사용자의 폴더(Users/loan-guest)는 들어가지 않습니다 — 갈래는 제 이름(other-user)으로 나옵니다.
    expect(top).toEqual({ Windows: 'system', 'Program Files': 'system', '$Recycle.Bin': 'system', FileHistory: 'system', 'Users/loan-guest': 'other-user' })
    expect(result.untouched.notEntered).toBe(5)
    // 크기만 잰 곳: AppData(app-data) · .gradle · .git(홈의 도구 폴더) · python312(이름) · loan-tools/reader(.exe 와 .dll)
    expect(result.untouched.sizedOnly.count).toBe(5)
    // 다른 사용자의 폴더 안의 것은 크기 줄(큰 파일 · 큰 폴더 · 오래된 것 · 화면 갈무리)에도 장부에도 없습니다.
    for (const table of ['disk_size_row', 'disk_finding'] as const) {
      const inside = await services.store.db.selectFrom(table).select('rel_path').where('scan_id', '=', first.scanId as DiskScanId).where('path_key', 'like', 'users/%').execute()
      expect([table, inside]).toEqual([table, []])
    }
    expect(result.untouched.sizedOnly.bytes).toBeGreaterThan(DISK_SIZES.appBlob + DISK_SIZES.toolData)
    expect(result.untouched).toMatchObject({ programDirs: 2, otherUsers: 1, links: box.junctions ? 1 : 0 })
    // 드라이브마다의 셈.
    expect(result.drives.map((drive) => [drive.id, drive.label, drive.path, drive.interrupted, drive.truncated, drive.present])).toEqual([
      ['drv_box', basename(pc.path), pc.path, false, false, null],
      ['drv_e', 'E:', box.driveE, false, false, null],
    ])
    const listed = rows.filter((row) => row.state === 'listed')
    const boxDrive = result.drives[0] as v1.DiskScannedDrive
    const eDrive = result.drives[1] as v1.DiskScannedDrive
    expect(eDrive.found).toEqual(sumOf(listed.filter((row) => relOf(row.path).startsWith('drive-e/'))))
    expect(boxDrive.found).toEqual(sumOf(listed.filter((row) => !relOf(row.path).startsWith('drive-e/'))))
    expect(boxDrive.unreadable).toBe(1)
    expect(boxDrive.bytes).toBeGreaterThan(2 * DISK_SIZES.toolData)
    expect(eDrive.bytes).toBeGreaterThan(DISK_SIZES.setupE + DISK_SIZES.record)
    expect(boxDrive.totalBytes).toBeGreaterThan(0)
    expect(boxDrive.otherBytes).toBe(Math.max(0, (boxDrive.totalBytes as number) - (boxDrive.freeBytes as number) - boxDrive.bytes))
    expect(boxDrive.entries + eDrive.entries).toBe(result.stats.entries)
    // drives=1 로 물으면 지금도 연결돼 있는지가 실립니다.
    expect(((await overview()).result as v1.DiskResult).drives.map((drive) => drive.present)).toEqual([true, true])
  })

  it('똑같은 파일 묶음: 남길 벌은 받은 원본 › 정돈된 폴더, 드라이브를 넘나들며 견줍니다', async () => {
    const dups = await allDups()
    expect(dups.summary).toMatchObject({ groups: 6, undecided: 1, skippedGroups: 0 })
    expect(dups.total).toBe(6)
    const groupOf = (name: string): v1.DiskDupGroup => dups.groups.find((group) => group.members.some((member) => member.name === name)) as v1.DiskDupGroup
    const roles = (group: v1.DiskDupGroup): Record<string, string> => Object.fromEntries(group.members.map((member) => [relOf(member.path), `${member.role}/${member.rule}/${member.state}`]))

    const video = groupOf('장서점검_교육영상 (1).mp4')
    expect(roles(video)).toEqual({
      'Documents/장서점검/장서점검_교육영상.mp4': 'keep/dup-elsewhere/kept',
      'Downloads/장서점검_교육영상 (1).mp4': 'spare/dup-copy/listed',
      'Downloads/장서점검_교육영상.mp4': 'spare/dup-elsewhere/listed',
    })
    // 동기화 폴더의 같은 영상은 견주지 않았습니다(읽지 않습니다).
    expect(video).toMatchObject({ copies: 3, keepWhy: 'tidy', undecidedWhy: null, spareBytes: 2 * DISK_SIZES.video })

    const archive = groupOf('loan-archive.zip')
    expect(roles(archive)).toEqual({ 'Documents/받은것/loan-archive.zip': 'keep/dup-elsewhere/kept', 'Downloads/loan-archive.zip': 'spare/dup-elsewhere/listed' })
    expect(archive).toMatchObject({ keepWhy: 'received', spareBytes: DISK_SIZES.archive })
    expect(groupOf('연체자_통계.xlsx')).toMatchObject({ keepWhy: 'tidy', copies: 2, spareBytes: DISK_SIZES.sheet })

    const manual = groupOf('바코드스캐너_설명서.pdf')
    expect(manual).toMatchObject({ keepWhy: null, undecidedWhy: '두 자리 모두 정돈된 폴더', copies: 2, spareBytes: DISK_SIZES.manual })
    expect(manual.members.map((member) => member.role)).toEqual(['undecided', 'undecided'])

    // 작은 복사본(같은 폴더의 복사본 짝)도 묶음이 됩니다.
    const rules = groupOf('대출규정 (1).txt')
    expect(roles(rules)).toEqual({ 'Downloads/대출규정 (1).txt': 'spare/dup-copy/listed', 'Downloads/대출규정.txt': 'keep/dup-elsewhere/kept' })
    // 드라이브를 넘는 똑같은 파일: 문서 폴더의 벌을 남깁니다.
    const record = groupOf('회의록-녹화.mp4')
    expect(roles(record)).toEqual({ 'Documents/회의/회의록-녹화.mp4': 'keep/dup-elsewhere/kept', 'drive-e/keep/회의록-녹화.mp4': 'spare/dup-elsewhere/listed' })
    expect(record.members.map((member) => member.placeLabel).sort()).toEqual(['E:', basename(pc.path)].sort())
    // 프로그램 폴더 안의 같은 내용(loan-data.bin)은 견주지 않습니다 — 묶음이 없습니다.
    expect(dups.groups.some((group) => group.members.some((member) => member.name === 'loan-data.bin'))).toBe(false)

    // 큰 묶음부터.
    expect(dups.groups.map((group) => group.spareBytes)).toEqual(dups.groups.map((group) => group.spareBytes).sort((a, b) => b - a))
    expect(dups.summary.spareBytes).toBe(dups.groups.reduce((sum, group) => sum + group.spareBytes, 0))
    expect(dups.summary.spareFiles).toBe(2 + 1 + 1 + 1 + 1 + 1)
    // 거르개: 못 정한 것 / 다운로드에 벌이 있는 것(place_kind) / 드라이브.
    expect((await allDups('undecided')).groups.map((group) => group.no)).toEqual([manual.no])
    expect((await allDups('downloads')).groups.map((group) => group.no).sort()).toEqual([video.no, archive.no, groupOf('연체자_통계.xlsx').no, rules.no].sort())
    const onE = await allDups('all', 'drv_e')
    expect(onE.groups.map((group) => group.no)).toEqual([record.no])
    expect(onE.summary).toMatchObject({ groups: 1, spareFiles: 1, spareBytes: DISK_SIZES.record })
    // 묶음의 벌은 다른 드라이브의 것도 함께 보여 줍니다.
    expect(onE.groups[0]?.members).toHaveLength(2)
    expect((await allDups('all', 'drv_q')).groups).toEqual([])
    // 남길 벌에는 "비울 것이 아님"을 할 수 없습니다.
    const keeper = archive.members.find((member) => member.role === 'keep') as v1.DiskDupMember
    expect((await post<{ message: string }>('/api/v1/disk/dismissals', { scanId: first.scanId, seq: keeper.seq, dismissed: true }, 409)).message).toBe('남길 벌은 뺄 수 없습니다')
  })

  it('코드를 두는 폴더: 저장소 줄과 그 안의 폴더, 드라이브로 거르기', async () => {
    const code = await get<v1.DiskCodeResponse>('/api/v1/disk/code')
    expect(code.summary).toMatchObject({ repos: 13, idleRepos: 12, idleReposWithDirs: 8, recentRepos: 1, partialRepos: 0, dirs: 10 })
    expect(code.summary.bytes).toBe(6 * DISK_SIZES.nodeModules.bytes + 2 * DISK_SIZES.venv.bytes + 2 * DISK_SIZES.buildDir.bytes)
    expect(code.total).toBe(9)
    expect(code.repos.map((repo) => repo.name).sort()).toEqual(['barcode-tools', 'catalog-sync', 'fines-pip', 'inner', 'loan-cli', 'loan-report', 'notes-tool', 'reader-app', 'shelf-mono'])
    // 큰 저장소부터.
    expect(code.repos.map((repo) => repo.bytes)).toEqual(code.repos.map((repo) => repo.bytes).sort((a, b) => b - a))
    const reader = code.repos.find((repo) => repo.name === 'reader-app') as v1.DiskCodeRepo
    expect(reader).toMatchObject({ dirs: 2, bytes: DISK_SIZES.nodeModules.bytes + DISK_SIZES.buildDir.bytes, sharedBytes: 0, sure: { count: 1, bytes: DISK_SIZES.nodeModules.bytes }, partial: false, placeLabel: basename(pc.path), path: join(box.work, 'reader-app') })
    expect(code.repos.find((repo) => repo.name === 'notes-tool')).toMatchObject({ path: join(box.work, 'notes-tool'), lastTouchedAt: null, sure: { count: 0, bytes: 0 } })
    expect(code.repos.find((repo) => repo.name === 'inner')).toMatchObject({ path: join(box.work, 'loan-mono', 'packages', 'inner'), sure: { count: 1, bytes: DISK_SIZES.nodeModules.bytes } })
    expect(code.repos.find((repo) => repo.name === 'loan-cli')).toMatchObject({ path: join(box.driveE, 'tools', 'loan-cli'), placeLabel: 'E:', sure: { count: 0, bytes: 0 } })

    // repo 조건으로 저장소 하나의 폴더만 나옵니다.
    const inside = await get<v1.DiskFindingsResponse>(`/api/v1/disk/findings?repo=${reader.no}`)
    expect(inside).toMatchObject({ rule: null, repo: reader.no, total: 2 })
    expect(inside.rows.map((row) => relOf(row.path)).sort()).toEqual(['work/reader-app/dist', 'work/reader-app/node_modules'])
    // rule 과 repo 는 꼭 하나만.
    await get(`/api/v1/disk/findings?rule=parts-dir&repo=${reader.no}`, 400)
    await get('/api/v1/disk/findings', 400)

    const recent = await get<v1.DiskCodeResponse>('/api/v1/disk/code?show=recent')
    expect(recent.repos.map((repo) => repo.name)).toEqual(['loan-api'])
    expect(recent.repos[0]).toMatchObject({ dirs: 1, bytes: DISK_SIZES.nodeModules.bytes, sure: { count: 0, bytes: 0 } })
    const held = await get<v1.DiskFindingsResponse>(`/api/v1/disk/findings?repo=${recent.repos[0]?.no}&state=held-recent`)
    expect(held.rows.map((row) => relOf(row.path))).toEqual(['work/loan-api/node_modules'])
    // 쪽 나누기.
    const paged = await get<v1.DiskCodeResponse>('/api/v1/disk/code?pageSize=4&page=3')
    expect(paged).toMatchObject({ total: 9, page: 3, pageSize: 4 })
    expect(paged.repos).toHaveLength(1)
    // 드라이브로 거르기.
    const onE = await get<v1.DiskCodeResponse>('/api/v1/disk/code?drive=drv_e')
    expect(onE.repos.map((repo) => repo.name)).toEqual(['loan-cli'])
    expect(onE).toMatchObject({ total: 1, summary: { dirs: 1, bytes: DISK_SIZES.nodeModules.bytes } })
    expect((await get<v1.DiskCodeResponse>('/api/v1/disk/code?drive=drv_box')).total).toBe(8)
    expect((await get<v1.DiskCodeResponse>('/api/v1/disk/code?drive=drv_q')).repos).toEqual([])
    expect(brief(await allFindings('drv_e'))).toEqual(sortedEntries(Object.fromEntries(Object.entries(EXPECTED_BASE).filter(([rel]) => rel.startsWith('drive-e/')))))
    expect(brief(await allFindings('drv_box'))).toEqual(sortedEntries(Object.fromEntries(Object.entries(EXPECTED_BASE).filter(([rel]) => !rel.startsWith('drive-e/')))))
    expect(await allFindings('drv_q')).toEqual([])
  })

  /** 합계(한 번 셈해 둔 값)가 줄을 직접 센 값과 같은지 */
  async function expectSumsMatchRows(): Promise<v1.DiskResult> {
    const total = await resultNow()
    const all = await allFindings()
    const listed = all.filter((row) => row.state === 'listed')
    expect(total.all).toEqual(sumOf(listed))
    for (const confidence of v1.DISK_CONFIDENCES) expect([confidence, total.totals[confidence]]).toEqual([confidence, sumOf(listed.filter((row) => row.confidence === confidence))])
    expect(total.groups.map((group) => group.group).sort()).toEqual([...v1.DISK_GROUPS].sort())
    for (const group of total.groups) {
      expect([group.group, group.rules.reduce((sum, rule) => sum + rule.bytes, 0), group.rules.reduce((sum, rule) => sum + rule.count, 0)]).toEqual([group.group, group.bytes, group.count])
      for (const rule of group.rules) expect([rule.rule, { count: rule.count, bytes: rule.bytes }, rule.confidence]).toEqual([rule.rule, sumOf(listed.filter((row) => row.rule === rule.rule)), v1.DISK_RULE_INFO[rule.rule].confidence])
    }
    // 올린 줄이나 뺀 줄이 있는 규칙만 냅니다.
    const present = new Set(total.groups.flatMap((group) => group.rules).map((line) => line.rule))
    expect([...present].sort()).toEqual([...new Set(all.filter((row) => row.state === 'listed' || row.state === 'dismissed').map((row) => row.rule))].sort())
    // 큰 묶음부터.
    expect(total.groups.map((group) => group.bytes)).toEqual(total.groups.map((group) => group.bytes).sort((a, b) => b - a))
    expect(total.dismissed).toBe(all.filter((row) => row.state === 'dismissed').length)
    expect(total.heldCloud).toEqual(sumOf(all.filter((row) => row.state === 'held-cloud')))
    expect({ dirs: total.held.dirs, bytes: total.held.bytes }).toEqual({ dirs: all.filter((row) => row.state === 'held-recent').length, bytes: sumOf(all.filter((row) => row.state === 'held-recent')).bytes })
    expect(total.drives.reduce((sum, drive) => ({ count: sum.count + drive.found.count, bytes: sum.bytes + drive.found.bytes }), { count: 0, bytes: 0 })).toEqual(total.all)
    return total
  }

  it('합계의 맞음: all = sure + likely + ask = 묶음 넷의 합, held · kept 는 들지 않습니다', async () => {
    const total = await expectSumsMatchRows()
    expect(total.scanId).toBe(first.scanId)
    expect(total.all.count).toBe(total.totals.sure.count + total.totals.likely.count + total.totals.ask.count)
    expect(total.groups.reduce((sum, group) => sum + group.bytes, 0)).toBe(total.all.bytes)
    expect(total.held).toEqual({ repos: 1, dirs: 1, bytes: DISK_SIZES.nodeModules.bytes })
    expect(total.heldCloud).toEqual({ count: 1, bytes: 40_000 })
    expect(total).toMatchObject({ sharedBytes: 0, dismissed: 0, receivedSince: false })
    // 훑으며 센 값(모든 드라이브의 합).
    expect(total.unjudged.big).toEqual({ count: 4, bytes: 2 * DISK_SIZES.toolData + DISK_SIZES.vhdx + DISK_SIZES.appBlob })
    expect(total.unjudged.old).toEqual({ count: 4, bytes: 12_345 + 23_456 + 34_567 + DISK_SIZES.vhdx })
    expect(total.unjudged.shots).toEqual({ count: 1, bytes: 4_567 })
    expect(total.stats).toEqual(first.stats)
  })

  it('크기와 나이로 보기: 번호는 큰 것부터, 올리지 않는 것은 고를 수 없는 줄로 나옵니다', async () => {
    const big = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes')
    expect(big).toMatchObject({ scanId: first.scanId, tab: 'big', drive: null, total: { count: 4, bytes: 2 * DISK_SIZES.toolData + DISK_SIZES.vhdx + DISK_SIZES.appBlob }, rows: { total: 4, page: 1, pageSize: 50 } })
    // 번호는 갈래 안에서 크기 큰 것부터(같으면 경로 열쇠 차례), 0 부터.
    expect(big.rows.rows.map((row) => [row.no, relOf(row.path), row.selectable, row.lockedWhy])).toEqual([
      [0, 'Documents/자료/loan-data.bin', true, null],
      [1, 'loan-tools/reader/data/loan-data.bin', false, '프로그램이 깔린 것으로 보이는 폴더 — 고를 수 없습니다'],
      [2, 'vm/loan-test.vhdx', false, '프로그램이 쓰는 자료 파일로 보임 — 고를 수 없습니다'],
      [3, 'AppData/Local/loan-cache/blob.bin', false, '프로그램이 자료를 두는 자리 — 고를 수 없습니다'],
    ])
    expect(big.rows.rows[0]).toMatchObject({ kind: 'file', driveLabel: basename(pc.path), sizeBytes: DISK_SIZES.toolData, sizeIsFloor: false, fileCount: null, findingSeq: null, findingRule: null, folderPath: join(box.documents, '자료') })

    const old = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=old')
    // 「오래된 큰 파일」도 큰 것부터입니다. 크기만 잰 곳의 파일은 여기에 없습니다.
    expect(old.rows.rows.map((row) => [row.name, row.selectable, row.lockedWhy])).toEqual([
      ['loan-test.vhdx', false, '프로그램이 쓰는 자료 파일로 보임 — 고를 수 없습니다'],
      ['주민등록등본_2020.pdf', false, '개인 서류로 보이는 것 — 고를 수 없습니다'],
      ['옛_수서목록.pdf', false, '받은 자료의 원본 — 고를 수 없습니다'],
      ['2019_대출통계.xlsx', true, null],
    ])
    expect(old.total).toEqual({ count: 4, bytes: 12_345 + 23_456 + 34_567 + DISK_SIZES.vhdx })
    const shots = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=shots')
    expect(shots.rows.rows.map((row) => [row.name, row.selectable])).toEqual([['스크린샷 2025-11-05 101010.png', true]])
    expect(shots.total).toEqual({ count: 1, bytes: 4_567 })

    // 큰 폴더: 폴더는 고르지 않습니다. 크기만 잰 곳의 폴더는 그 까닭으로 잠깁니다.
    const folders = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=folders&pageSize=200')
    expect(folders.total).toEqual({ count: folders.rows.total, bytes: 0 })
    expect(folders.rows.rows.map((row) => row.no)).toEqual(folders.rows.rows.map((_, at) => at))
    expect(folders.rows.rows.map((row) => row.sizeBytes)).toEqual(folders.rows.rows.map((row) => row.sizeBytes as number).sort((a, b) => b - a))
    for (const row of folders.rows.rows) expect([relOf(row.path), row.kind, row.selectable, row.findingSeq, row.modifiedAt, row.folderPath === row.path, (row.sizeBytes ?? 0) >= CAPS.folderMinBytes]).toEqual([relOf(row.path), 'dir', false, null, null, true, true])
    const folder = Object.fromEntries(folders.rows.rows.map((row) => [relOf(row.path), row]))
    expect(folder['AppData/Local/loan-cache']).toMatchObject({ lockedWhy: '프로그램이 자료를 두는 자리 — 고를 수 없습니다', sizeBytes: DISK_SIZES.appBlob + 2_000 + 3_000, fileCount: 3 })
    expect(folder['Documents/자료']).toMatchObject({ lockedWhy: '폴더는 여기서 고르지 않습니다', sizeBytes: DISK_SIZES.toolData, fileCount: 1, sizeIsFloor: false })
    expect(folder['loan-tools/reader']).toMatchObject({ lockedWhy: '프로그램이 깔린 것으로 보이는 폴더 — 고를 수 없습니다' })
    expect(folder['drive-e/keep']).toMatchObject({ driveLabel: 'E:', sizeBytes: DISK_SIZES.record, fileCount: 1 })
    // 읽지 못한 폴더를 품은 폴더의 크기는 아랫값입니다.
    expect(folder.Documents).toMatchObject({ sizeIsFloor: true })
    // 저장소도 폴더로서 듭니다(파일 600개).
    expect(folder.work?.fileCount).toBeGreaterThan(DISK_SIZES.bigRepoFiles)
    // 들어가지 않은 곳 · 보여 주지 않는 깊이의 폴더는 없습니다.
    expect(Object.keys(folder).filter((rel) => rel.startsWith('Windows') || rel.startsWith('Program Files') || rel.split('/').length > 4)).toEqual([])
    expect(Object.keys(folder).every((rel) => rel.split('/').length <= 3 || rel.startsWith('AppData/'))).toBe(true)

    // 드라이브로 거르면 그 드라이브의 줄만 같은 차례로, total 은 그 드라이브의 센 값입니다.
    const onE = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=folders&drive=drv_e')
    expect(onE.drive).toBe('drv_e')
    expect(onE.rows.rows.map((row) => row.no)).toEqual(folders.rows.rows.filter((row) => row.driveLabel === 'E:').map((row) => row.no))
    expect(onE.rows.rows.length).toBeGreaterThan(0)
    expect(await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?drive=drv_e')).toMatchObject({ total: { count: 0, bytes: 0 }, rows: { total: 0, rows: [] } })
    expect((await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?drive=drv_box')).rows.rows.map((row) => row.no)).toEqual([0, 1, 2, 3])
    expect(await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?drive=drv_q&tab=old')).toMatchObject({ drive: 'drv_q', total: { count: 0, bytes: 0 }, rows: { total: 0 } })
    // 쪽 나누기.
    expect((await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?pageSize=3&page=2')).rows.rows.map((row) => row.no)).toEqual([3])
  })

  it('읽는 길은 디스크를 읽지 않습니다(fs 를 지켜보는 가짜가 한 번도 불리지 않음). 찾기가 부르는 것은 허용 목록 안입니다', async () => {
    fsWatch.calls.length = 0
    fsWatch.watching = true
    try {
      // drives=0 이면 드라이브도 확인하지 않습니다.
      const quiet = await get<v1.DiskOverview>('/api/v1/disk?drives=0')
      expect(quiet.drives).toEqual([])
      expect(quiet.result?.drives.map((drive) => drive.present)).toEqual([null, null])
      await get(`/api/v1/disk/scans/${first.scanId}`)
      await get('/api/v1/disk/findings?rule=installer')
      await get('/api/v1/disk/code')
      await get('/api/v1/disk/dups')
      for (const tab of v1.DISK_SIZE_TABS) await get(`/api/v1/disk/sizes?tab=${tab}`)
    } finally {
      fsWatch.watching = false
    }
    expect(fsWatch.calls).toEqual([])
    // 가짜가 정말로 지켜보고 있는지: 찾기는 디스크를 읽습니다.
    fsWatch.watching = true
    try {
      await scanNow()
    } finally {
      fsWatch.watching = false
    }
    const seen = new Set(fsWatch.calls)
    expect(seen.has('fs/promises.lstat')).toBe(true)
    expect(seen.has('fs/promises.opendir')).toBe(true)
    expect(seen.has('fs/promises.statfs')).toBe(true)
    // 찾기가 부르는 것도 허용 목록 안입니다.
    expect([...seen].sort().filter((name) => !['fs/promises.lstat', 'fs/promises.readdir', 'fs/promises.opendir', 'fs/promises.statfs', 'fs/promises.realpath'].includes(name))).toEqual([])
    fsWatch.calls.length = 0
    rows = await allFindings()
    expect(brief(rows)).toEqual(sortedEntries(EXPECTED_BASE))
  })

  it('전후 대조: 모든 길을 한 번씩 부른 앞뒤로 울타리 안팎의 지문이 같습니다', async () => {
    const result = await resultNow()
    const seq = (byRel(rows)['Downloads/marker.txt'] as v1.DiskFinding).seq
    await post('/api/v1/disk/dismissals', { scanId: result.scanId, seq, dismissed: true })
    await post('/api/v1/disk/dismissals', { scanId: result.scanId, seq, dismissed: false })
    await post(`/api/v1/disk/scans/${result.scanId}/cancel`)
    await post(`/api/v1/disk/scans/${result.scanId}/cancel`, { keep: true })
    await get('/api/v1/disk/sizes?tab=old')
    expect(snapshot(pc.path)).toEqual(before)
    expect(snapshot(outer.path)).toEqual(outsideBefore)
  })

  it('"비울 것이 아님" → 합계에서 빠짐 → 다시 찾아도 dismissed → 되돌리기. 합계는 늘 줄을 직접 센 값과 같습니다', async () => {
    const start = await resultNow()
    const setup = byRel(rows)['Downloads/scanner-setup-2.1.exe'] as v1.DiskFinding
    expect(await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: start.scanId, seq: setup.seq, dismissed: true })).toEqual({ scanId: start.scanId, seq: setup.seq, state: 'dismissed' })
    const after = await expectSumsMatchRows()
    expect(after.all).toEqual({ count: start.all.count - 1, bytes: start.all.bytes - DISK_SIZES.installer })
    expect(after.dismissed).toBe(1)
    expect((await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=installer')).rows.map((row) => row.name)).toEqual(['loan-setup.exe', 'old-viewer-setup.msi'])
    expect((await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=installer&state=dismissed')).rows.map((row) => row.name)).toEqual(['scanner-setup-2.1.exe'])
    // 폴더 줄(부품 폴더)도 같은 식으로 빠지고 돌아옵니다.
    const mods = byRel(rows)['work/reader-app/node_modules'] as v1.DiskFinding
    await post('/api/v1/disk/dismissals', { scanId: start.scanId, seq: mods.seq, dismissed: true })
    expect((await expectSumsMatchRows()).dismissed).toBe(2)
    await post('/api/v1/disk/dismissals', { scanId: start.scanId, seq: mods.seq, dismissed: false })
    expect((await expectSumsMatchRows()).all).toEqual(after.all)
    // 같은 요청을 두 번 보내도 합계가 두 번 바뀌지 않습니다.
    await post('/api/v1/disk/dismissals', { scanId: start.scanId, seq: setup.seq, dismissed: true })
    expect((await resultNow()).all).toEqual(after.all)
    // 올리지 않은 줄(held)은 상태가 그대로이고, 뺀 자리만 기억합니다.
    const heldRow = byRel(rows)['loan-sync/대출통계_묶음.zip'] as v1.DiskFinding
    expect((await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: start.scanId, seq: heldRow.seq, dismissed: true })).state).toBe('held-cloud')
    expect((await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: start.scanId, seq: heldRow.seq, dismissed: false })).state).toBe('held-cloud')
    expect((await resultNow()).all).toEqual(after.all)
    // 없는 줄 · 옛 찾기 번호.
    await post('/api/v1/disk/dismissals', { scanId: start.scanId, seq: 99_999, dismissed: true }, 404)
    expect((await post<{ message: string }>('/api/v1/disk/dismissals', { scanId: 'dsk_old', seq: setup.seq, dismissed: true }, 409)).message).toBe('결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')

    // 다시 찾아도 뺀 것은 올라오지 않습니다.
    const again = await scanNow()
    expect(again.scanId).not.toBe(start.scanId)
    rows = await allFindings()
    expect(brief(rows)).toEqual(sortedEntries({ ...EXPECTED_BASE, 'Downloads/scanner-setup-2.1.exe': 'installer/dismissed/likely' }))
    const rescanned = await expectSumsMatchRows()
    expect(rescanned.all).toEqual(after.all)
    expect(rescanned.dismissed).toBe(1)
    // 앞선 찾기는 지워졌습니다(끝난 찾기는 하나만 남습니다 — 줄과 크기 줄 모두).
    await get(`/api/v1/disk/scans/${start.scanId}`, 404)
    expect(await services.store.db.selectFrom('disk_scan').select('id').execute()).toEqual([{ id: again.scanId }])
    expect((await services.store.db.selectFrom('disk_finding').select('scan_id').distinct().execute()).map((row) => row.scan_id)).toEqual([again.scanId])
    expect((await services.store.db.selectFrom('disk_size_row').select('scan_id').distinct().execute()).map((row) => row.scan_id)).toEqual([again.scanId])

    // 되돌리기.
    const back = byRel(rows)['Downloads/scanner-setup-2.1.exe'] as v1.DiskFinding
    expect((await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: again.scanId, seq: back.seq, dismissed: false })).state).toBe('listed')
    expect((await expectSumsMatchRows()).all).toEqual(start.all)
    expect(await services.store.db.selectFrom('disk_dismiss').selectAll().execute()).toEqual([])
  })

  it('규칙의 마지막 줄을 "비울 것이 아님"으로 빼도 그 규칙은 count 0 으로 남아 되돌릴 줄을 찾을 수 있습니다', async () => {
    const start = await resultNow()
    const ruleLine = (result: v1.DiskResult): v1.DiskRuleLine | undefined => result.groups.flatMap((group) => group.rules).find((line) => line.rule === 'archive-extracted')
    // 이 규칙의 올린 줄은 backup-2025.zip 하나뿐입니다(동기화 폴더의 것은 held-cloud).
    const only = (await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=archive-extracted')).rows
    expect(only.map((row) => row.name)).toEqual(['backup-2025.zip'])
    const seq = (only[0] as v1.DiskFinding).seq
    const bytes = (only[0] as v1.DiskFinding).sizeBytes as number
    expect(ruleLine(start)).toMatchObject({ count: 1, bytes })
    await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: start.scanId, seq, dismissed: true })
    const after = await expectSumsMatchRows()
    // 규칙 줄이 사라지지 않습니다: 올린 줄은 0, 합계에서는 빠집니다.
    expect(ruleLine(after)).toEqual({ rule: 'archive-extracted', confidence: 'ask', count: 0, bytes: 0, removed: 0, changed: 0 })
    expect(after.dismissed).toBe(start.dismissed + 1)
    expect(after.all).toEqual({ count: start.all.count - 1, bytes: start.all.bytes - bytes })
    const hidden = await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=archive-extracted&state=dismissed')
    expect(hidden.rows.map((row) => [row.name, row.seq, row.state])).toEqual([['backup-2025.zip', seq, 'dismissed']])
    expect((await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: start.scanId, seq, dismissed: false })).state).toBe('listed')
    const back = await expectSumsMatchRows()
    expect(ruleLine(back)).toMatchObject({ count: 1, bytes })
    expect(back.all).toEqual(start.all)
    expect(back.dismissed).toBe(start.dismissed)
  })

  it('옛 꼴의 뺀 자리(살펴본 곳 뿌리 + 그 안의 상대 경로)도 그대로 듣고, 되돌리면 모두 지워집니다', async () => {
    // 옛 판이 적던 꼴: root_key = 살펴본 곳(다운로드)의 뿌리, path_key = 그 안의 상대 경로.
    await services.store.write(async (trx) => {
      await trx.insertInto('disk_dismiss').values({ workspace_id: scope.workspaceId, root_key: toRootKey(box.downloads), path_key: toPathKey('loan-cache.tmp'), dismissed_at: services.clock.now(), member_id: scope.memberId }).execute()
    })
    const scanned = await scanNow()
    rows = await allFindings()
    const cache = byRel(rows)['Downloads/loan-cache.tmp'] as v1.DiskFinding
    expect(cache.state).toBe('dismissed')
    // 새 꼴(드라이브 뿌리 + 드라이브 안의 상대 경로)의 줄이 하나 더 있어도 되돌리기는 온 경로가 같은 줄을 모두 지웁니다.
    await post('/api/v1/disk/dismissals', { scanId: scanned.scanId, seq: cache.seq, dismissed: true })
    expect(await services.store.db.selectFrom('disk_dismiss').select('root_key').execute()).toHaveLength(2)
    expect((await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId: scanned.scanId, seq: cache.seq, dismissed: false })).state).toBe('listed')
    expect(await services.store.db.selectFrom('disk_dismiss').selectAll().execute()).toEqual([])
    await scanNow()
    rows = await allFindings()
    expect(brief(rows)).toEqual(sortedEntries(EXPECTED_BASE))
    await expectSumsMatchRows()
  })

  it('다른 작업 공간에는 찾기 · 결과 · 뺀 것이 보이지 않습니다', async () => {
    for (const url of ['/api/v1/disk', '/api/v1/disk/findings?rule=installer', '/api/v1/disk/code', '/api/v1/disk/dups', '/api/v1/disk/sizes']) {
      const response = await app.inject({ method: 'GET', url, headers: { 'x-workspace': 'ws_none' } })
      expect([url, response.statusCode]).toEqual([url, 404])
      expect(response.body).not.toContain('scanner-setup')
    }
    // 서비스에 다른 작업 공간의 Scope 를 직접 줘도 같습니다.
    const service = serviceOf()
    expect(await service.overview(otherScope, { drives: '0' })).toMatchObject({ drives: [], scan: null, result: null })
    await expect(service.findings(otherScope, { rule: 'installer', state: 'listed', page: 1, pageSize: 50 })).rejects.toMatchObject({ kind: 'not_found' })
    await expect(service.dups(otherScope, { filter: 'all', page: 1, pageSize: 20 })).rejects.toMatchObject({ kind: 'not_found' })
    await expect(service.sizes(otherScope, { tab: 'old', page: 1, pageSize: 50 })).rejects.toMatchObject({ kind: 'not_found' })
    const mine = await resultNow()
    await expect(service.dismiss(otherScope, { scanId: mine.scanId, seq: 0, dismissed: true })).rejects.toMatchObject({ kind: 'not_found' })
    await expect(service.state(otherScope, mine.scanId)).rejects.toMatchObject({ kind: 'not_found' })
    await service.stop()
  })

  it('고른 드라이브만 훑습니다 — 다음에 처음 체크되는 것도 그때 훑은 드라이브입니다', async () => {
    const onlyE = await scanNow(['drv_e'])
    const result = await resultNow()
    expect(result.scanId).toBe(onlyE.scanId)
    expect(result.drives.map((drive) => drive.id)).toEqual(['drv_e'])
    expect(brief(await allFindings())).toEqual(sortedEntries({ 'drive-e/Downloads/loan-setup.exe': 'installer/listed/likely', 'drive-e/tools/loan-cli/node_modules': 'parts-dir-unsure/listed/ask' }))
    expect((await allDups()).groups).toEqual([])
    expect(result.untouched).toMatchObject({ notEntered: 0, notEnteredTop: [] })
    expect((await overview()).drives.map((drive) => [drive.id, drive.selected])).toEqual([['drv_box', false], ['drv_e', true], ['drv_z', false]])
    // 같은 번호를 두 번 보내도 한 번만 훑습니다.
    await scanNow(['drv_box', 'drv_box'])
    expect((await resultNow()).drives.map((drive) => drive.id)).toEqual(['drv_box'])
    // 둘째 드라이브 폴더(drive-e)는 drv_box 를 훑을 때 들어가지 않습니다(다른 드라이브입니다). 예약 이름 drive-box 는 보통 폴더로 훑입니다.
    expect(brief(await allFindings())).toEqual(sortedEntries(Object.fromEntries(Object.entries(EXPECTED_BASE).filter(([rel]) => !rel.startsWith('drive-e/')))))
    const folders = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=folders&pageSize=200')
    expect(folders.rows.rows.some((row) => relOf(row.path).startsWith('drive-e') || relOf(row.path).startsWith('netdrive-z'))).toBe(false)
    await scanNow()
    rows = await allFindings()
    expect(brief(rows)).toEqual(sortedEntries(EXPECTED_BASE))
  })

  it('이 프로그램의 것(ownPaths)은 들어가지 않고 "훑지 않은 곳"에 적습니다', async () => {
    const service = serviceOf({ ownPaths: [join(box.documents, '열람실'), join(box.work, 'reader-app', 'node_modules')] })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      const result = (await service.overview(scope, { drives: '0' })).result as v1.DiskResult
      expect(result.untouched.notEntered).toBe(6)
      expect(result.untouched.notEnteredTop.filter((one) => one.area === 'own-data').map((one) => relOf(one.path))).toEqual(['Documents/열람실'])
      const found = brief(await allFindings())
      // 그 안의 벌이 없어져 설명서 묶음이 사라지고, 저장소 안의 이 프로그램 폴더도 재지 않습니다.
      expect(found['Documents/장비/바코드스캐너_설명서.pdf']).toBeUndefined()
      expect(found['Documents/열람실/장비/바코드스캐너_설명서.pdf']).toBeUndefined()
      expect(found['work/reader-app/node_modules']).toBeUndefined()
      expect(found['work/reader-app/dist']).toBe('build-dir/listed/likely')
    } finally {
      await service.stop()
    }
    await scanNow()
    rows = await allFindings()
  })

  it('찾은 뒤에 받은 것은 목록에서 빠지고 receivedSince 로 알립니다', async () => {
    expect((await resultNow()).receivedSince).toBe(false)
    const beforeTotal = (await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=installer')).total
    await sleep(5)
    const downloads = await seed.source({ root_path: box.downloads, name: '다운로드에서 받은 것' })
    await seed.item({ sourceId: downloads.id, path: 'scanner-setup-2.1.exe', sizeBytes: DISK_SIZES.installer })
    await seed.item({ sourceId: downloads.id, path: '연체자_통계.xlsx', sizeBytes: DISK_SIZES.sheet })
    const installers = await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=installer')
    expect(installers.rows.map((row) => row.name)).toEqual(['loan-setup.exe', 'old-viewer-setup.msi'])
    // 합계는 고치지 않습니다.
    expect(installers.total).toBe(beforeTotal)
    expect((await resultNow()).receivedSince).toBe(true)
    // 똑같은 파일 묶음에서는 그 벌을 「남김 — 받은 자료의 원본」으로 바꿔 냅니다.
    const sheet = (await allDups()).groups.find((group) => group.members.some((member) => member.name === '연체자_통계.xlsx')) as v1.DiskDupGroup
    expect(sheet.keepWhy).toBe('received')
    expect(sheet.members.map((member) => [relOf(member.path), member.role, member.state]).sort()).toEqual([
      ['Documents/통계/연체자_통계.xlsx', 'keep', 'kept'],
      ['Downloads/연체자_통계.xlsx', 'keep', 'kept'],
    ])
    expect(sheet.spareBytes).toBe(0)

    // 다시 찾으면 받은 것은 올라오지 않습니다. 남길 벌은 받은 자료의 원본이 정돈된 폴더보다 먼저입니다.
    await scanNow()
    rows = await allFindings()
    const found = brief(rows)
    expect(found['Downloads/scanner-setup-2.1.exe']).toBeUndefined()
    expect(found['Downloads/연체자_통계.xlsx']).toBeUndefined()
    expect(found['Documents/통계/연체자_통계.xlsx']).toBe('dup-elsewhere/listed/likely')
    const again = (await allDups()).groups.find((group) => group.members.some((member) => member.name === '연체자_통계.xlsx')) as v1.DiskDupGroup
    expect(again.keepWhy).toBe('received')
    expect(again.members.map((member) => [relOf(member.path), member.role]).sort()).toEqual([
      ['Documents/통계/연체자_통계.xlsx', 'spare'],
      ['Downloads/연체자_통계.xlsx', 'keep'],
    ])
    expect((await resultNow()).receivedSince).toBe(false)
  })
})

describe('도는 중 · 멈춤 · 끊김', () => {
  const gateOf = (): { wait: Promise<void>; open(): void } => {
    let open: () => void = () => undefined
    const wait = new Promise<void>((resolve) => (open = resolve))
    return { wait, open }
  }
  const scanRows = async (scanId: string): Promise<number> => Number((await services.store.db.selectFrom('disk_finding').select((eb) => eb.fn.countAll<number>().as('n')).where('scan_id', '=', scanId as DiskScanId).executeTakeFirst())?.n)
  const sizeRows = async (scanId: string): Promise<number> => Number((await services.store.db.selectFrom('disk_size_row').select((eb) => eb.fn.countAll<number>().as('n')).where('scan_id', '=', scanId as DiskScanId).executeTakeFirst())?.n)

  it('도는 중에 또 시작하면 같은 찾기를 돌려주고, 도는 동안의 조회는 드라이브를 다시 재지 않습니다. 버리고 그만하면 앞선 결과가 남습니다', async () => {
    const prior = await resultNow()
    const gate = gateOf()
    const seen: string[] = []
    const listed: Array<{ cachedOnly: boolean; fresh: boolean }> = []
    const real = dk.createDriveLister()
    const service = serviceOf({
      listDrives: (input) => {
        listed.push({ cachedOnly: input.cachedOnly === true, fresh: input.fresh === true })
        return real(input)
      },
      onStep: (step) => {
        seen.push(step)
      },
      onDrive: async (driveId) => {
        seen.push(driveId)
        if (driveId === 'drv_e') await gate.wait
      },
    })
    const started = await service.start(scope, { drives: BOTH })
    expect(started).toMatchObject({ status: 'running', stats: null, finishedAt: null })
    const second = await service.start(scope, { drives: ['drv_e'] })
    expect(second.scanId).toBe(started.scanId)
    for (let at = 0; at < 500 && !seen.includes('drv_e'); at += 1) await sleep(10)
    // 첫 드라이브를 다 훑고 둘째 드라이브 앞에서 기다리는 중입니다.
    const during = await service.state(scope, started.scanId)
    expect(during).toMatchObject({ step: 'walking', status: 'running' })
    expect(during.progress).toMatchObject({ drivesDone: 1, drivesTotal: 2, driveId: 'drv_e', drive: 'E:', compared: 0 })
    expect(during.progress.doneDrives.map((drive) => drive.label)).toEqual([basename(pc.path)])
    expect(during.progress.doneDrives[0]?.entries).toBeGreaterThan(DISK_SIZES.bigRepoFiles)
    expect(during.progress.doneDrives[0]?.foundBytes).toBeGreaterThan(0)
    expect(during.progress.entries).toBe(during.progress.doneDrives[0]?.entries)
    expect(during.progress.scannedBytes).toBeGreaterThan(2 * DISK_SIZES.toolData)
    expect(during.progress.repos).toBe(12)
    // 도는 중에도 앞선 결과가 그대로 보입니다. 드라이브 목록은 기억해 둔 값만 냅니다(다시 재지 않습니다).
    listed.length = 0
    const view = await service.overview(scope)
    expect(listed).toEqual([{ cachedOnly: true, fresh: false }])
    expect(view.drives.map((drive) => drive.id)).toEqual(['drv_box', 'drv_e', 'drv_z'])
    expect(view.scan).toMatchObject({ scanId: started.scanId, status: 'running' })
    expect(view.result?.scanId).toBe(prior.scanId)
    expect(view.result?.all).toEqual(prior.all)
    // drives=0 이면 목록을 아예 부르지 않습니다.
    listed.length = 0
    expect((await service.overview(scope, { drives: '0' })).drives).toEqual([])
    expect(listed).toEqual([])

    const canceling = service.cancel(scope, started.scanId)
    gate.open()
    const canceled = await canceling
    expect(canceled).toMatchObject({ scanId: started.scanId, status: 'canceled', error: null, stats: null })
    expect(canceled.finishedAt).not.toBeNull()
    expect(seen).not.toContain('comparing')
    // 줄은 적지 않았고 앞선 결과가 그대로입니다.
    expect(await scanRows(started.scanId)).toBe(0)
    expect(await sizeRows(started.scanId)).toBe(0)
    const after = await get<v1.DiskOverview>('/api/v1/disk?drives=0')
    expect(after.result?.scanId).toBe(prior.scanId)
    expect(after.result?.all).toEqual(prior.all)
    expect(after.scan).toMatchObject({ scanId: started.scanId, status: 'canceled' })
    expect((await get<v1.DiskFindingsResponse>('/api/v1/disk/findings?rule=installer')).scanId).toBe(prior.scanId)

    // 새로 시작하면 canceled 줄이 지워집니다.
    const next = await scanNow()
    expect(await services.store.db.selectFrom('disk_scan').select(['id', 'status']).execute()).toEqual([{ id: next.scanId, status: 'done' }])
    await service.stop()
  })

  it('「여기까지만 보고 끝내기」(keep): 찾은 데까지로 결과를 냅니다', async () => {
    let service: Service | undefined
    let scanId = ''
    service = serviceOf({
      onDrive: async (driveId) => {
        // 둘째 드라이브를 훑기 직전에 누릅니다. 요청은 기다리지 않고 지금 상태를 돌려줍니다.
        if (driveId === 'drv_e') expect(await (service as Service).cancel(scope, scanId, { keep: true })).toMatchObject({ status: 'running', step: 'walking' })
      },
    })
    try {
      const started = await service.start(scope, { drives: BOTH })
      scanId = started.scanId
      let state = started
      for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
        await sleep(20)
        state = await service.state(scope, scanId)
      }
      expect([state.status, state.error]).toEqual(['done', null])
      expect(state.stats).toMatchObject({ stoppedBy: 'user', stoppedAt: 'E:', truncated: true })
      // 첫 드라이브의 줄은 그대로 있고(견주기도 했습니다), 둘째 드라이브에서 찾은 것은 없습니다.
      const found = brief(await allFindings())
      expect(found['Downloads/old-viewer-setup.msi']).toBe('installer/listed/likely')
      expect(found['Downloads/장서점검_교육영상 (1).mp4']).toBe('dup-copy/listed/sure')
      expect(found['work/reader-app/node_modules']).toBe('parts-dir/listed/sure')
      expect(Object.keys(found).filter((rel) => rel.startsWith('drive-e/'))).toEqual([])
      const result = await resultNow()
      expect(result.scanId).toBe(scanId)
      expect(result.drives.map((drive) => [drive.id, drive.interrupted, drive.files > 0])).toEqual([['drv_box', false, true], ['drv_e', false, false]])
      // 「여기까지만」으로 끝낸 드라이브는 도중까지만 훑은 것으로 남습니다(끝까지 훑은 첫 드라이브는 그대로).
      expect(result.drives.map((drive) => [drive.id, drive.truncated, drive.walk])).toEqual([['drv_box', false, 'full'], ['drv_e', true, 'cut']])
      // 끝난 찾기의 걸음은 마지막 걸음입니다.
      expect(state.step).toBe('saving')
      // 끝난 찾기에 누르면 아무 일도 없습니다.
      expect(await service.cancel(scope, scanId, { keep: true })).toMatchObject({ status: 'done' })
    } finally {
      await service.stop()
    }
  })

  it('견주는 중에 「여기까지만」을 누르면 남은 견주기를 건너뛰고 적습니다', async () => {
    let service: Service | undefined
    let scanId = ''
    service = serviceOf({
      onStep: async (step) => {
        if (step === 'comparing') await (service as Service).cancel(scope, scanId, { keep: true })
      },
    })
    try {
      const started = await service.start(scope, { drives: BOTH })
      scanId = started.scanId
      let state = started
      for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
        await sleep(20)
        state = await service.state(scope, scanId)
      }
      expect([state.status, state.error]).toEqual(['done', null])
      expect(state.stats).toMatchObject({ stoppedBy: 'user' })
      expect(state.stats?.dupSkippedGroups).toBeGreaterThan(0)
      // 파일 규칙 · 부품 폴더의 줄은 그대로 있고, 똑같은 파일 묶음은 없습니다.
      const found = brief(await allFindings())
      expect(found['Downloads/old-viewer-setup.msi']).toBe('installer/listed/likely')
      expect(found['drive-e/tools/loan-cli/node_modules']).toBe('parts-dir-unsure/listed/ask')
      expect((await allDups()).groups).toEqual([])
    } finally {
      await service.stop()
    }
  })

  it('돌아오지 않는 훑기에서도 멈춤과 서버 닫기는 한도 안에 돌아오고, 장부는 canceled 입니다', async () => {
    const prior = (await scanNow()).scanId
    const hung = new Promise<void>(() => undefined)
    const service = serviceOf({ stopWaitMs: 150, onDrive: () => hung })
    const started = await service.start(scope, { drives: BOTH })
    for (let at = 0; at < 300 && (await service.state(scope, started.scanId)).step !== 'walking'; at += 1) await sleep(10)
    const at = Date.now()
    const canceled = await service.cancel(scope, started.scanId)
    expect(Date.now() - at).toBeLessThan(3_000)
    expect(canceled).toMatchObject({ status: 'canceled', error: null })
    expect(await scanRows(started.scanId)).toBe(0)
    expect((await resultNow()).scanId).toBe(prior)
    // 서버 닫기도 같습니다.
    const again = await service.start(scope, { drives: ['drv_e'] })
    expect(again.scanId).not.toBe(started.scanId)
    const closing = Date.now()
    await service.stop()
    expect(Date.now() - closing).toBeLessThan(3_000)
    expect(await services.store.db.selectFrom('disk_scan').select('status').where('id', '=', again.scanId as DiskScanId).executeTakeFirst()).toEqual({ status: 'canceled' })
    expect((await resultNow()).scanId).toBe(prior)
  })

  it('도중에 끊긴 드라이브: 그 드라이브에서 얻은 것은 버리고 나머지로 끝냅니다. 하나뿐이면 실패하고 앞선 결과가 남습니다', async () => {
    const away = join(pc.path, 'unplugged-e')
    const unplug = (driveId: string): void => {
      if (driveId === 'drv_e') renameSync(box.driveE, away)
    }
    const service = serviceOf({ onDrive: unplug })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      const result = await resultNow()
      expect(result.drives.map((drive) => [drive.id, drive.interrupted, drive.found])).toEqual([
        ['drv_box', false, (result.drives[0] as v1.DiskScannedDrive).found],
        ['drv_e', true, { count: 0, bytes: 0 }],
      ])
      expect((result.drives[0] as v1.DiskScannedDrive).found.count).toBeGreaterThan(0)
      const found = brief(await allFindings())
      expect(Object.keys(found).filter((rel) => rel.startsWith('drive-e/') || rel.startsWith('unplugged-e/'))).toEqual([])
      expect(found['Downloads/scanner-setup-2.1.exe']).toBeUndefined()
      expect(found['Downloads/loan-cache.tmp']).toBe('temp-file/listed/likely')
      expect((await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=folders&drive=drv_e')).rows.total).toBe(0)
      // 끊긴 드라이브는 지금 목록에도 없습니다(목록을 기억해 두지 않은 새 서비스로 봅니다 — 기억은 잠깐 남습니다).
      const viewer = serviceOf()
      expect(((await viewer.overview(scope)).result as v1.DiskResult).drives.map((drive) => drive.present)).toEqual([true, false])
      await viewer.stop()
      renameSync(away, box.driveE)

      // 드라이브가 하나뿐이면 실패로 끝나고 앞선 결과가 그대로입니다.
      const failed = await runWith(service, ['drv_e'])
      expect(failed).toMatchObject({ status: 'failed', error: '드라이브가 도중에 끊겼습니다', stats: null })
      expect(DISK_INTERRUPTED_MESSAGE).toBe('드라이브가 도중에 끊겼습니다')
      expect(await scanRows(failed.scanId)).toBe(0)
      expect((await resultNow()).scanId).toBe(result.scanId)
    } finally {
      if (existsSync(away)) renameSync(away, box.driveE)
      await service.stop()
    }
    await scanNow()
  })

  it('서버 다시 켜기: running 으로 남은 줄은 실패가 되고, 치우다 만 옛 끝난 찾기는 치워집니다', async () => {
    const prior = await resultNow()
    const stale = 'dsk_stale_one' as DiskScanId
    const leftover = 'dsk_old_done' as DiskScanId
    await services.store.write(async (trx) => {
      const row = { workspace_id: scope.workspaceId, error: null, stats_json: null, summary_json: null, member_id: scope.memberId }
      await trx.insertInto('disk_scan').values({ ...row, id: stale, status: 'running', started_at: services.clock.now(), finished_at: null }).execute()
      // 끝맺은 뒤 옛 줄을 치우는 도중에 꺼져 남은 옛 끝난 찾기.
      await trx.insertInto('disk_scan').values({ ...row, id: leftover, status: 'done', started_at: 1_000, finished_at: 2_000 }).execute()
      const half = await trx.selectFrom('disk_finding').selectAll().where('scan_id', '=', prior.scanId as DiskScanId).limit(3).execute()
      await trx.insertInto('disk_finding').values(half.flatMap((one) => [{ ...one, scan_id: stale }, { ...one, scan_id: leftover }])).execute()
      const sizes = await trx.selectFrom('disk_size_row').selectAll().where('scan_id', '=', prior.scanId as DiskScanId).limit(3).execute()
      await trx.insertInto('disk_size_row').values(sizes.flatMap((one) => [{ ...one, scan_id: stale }, { ...one, scan_id: leftover }])).execute()
    })
    // 서비스를 새로 만듭니다(메모리에 도는 것이 없습니다).
    const fresh = await buildApp(services, { disk: { caps: CAPS } })
    try {
      const response = await fresh.inject({ method: 'GET', url: '/api/v1/disk?drives=0' })
      const seen = response.json() as v1.DiskOverview
      expect(seen.scan).toMatchObject({ scanId: stale, status: 'failed', error: '서버가 꺼져 멈췄습니다' })
      expect(DISK_STALE_MESSAGE).toBe('서버가 꺼져 멈췄습니다')
      expect(seen.result?.scanId).toBe(prior.scanId)
      expect(seen.result?.all).toEqual(prior.all)
      for (const id of [stale, leftover]) {
        expect([id, await scanRows(id), await sizeRows(id)]).toEqual([id, 0, 0])
      }
      expect((await services.store.db.selectFrom('disk_scan').select(['id', 'status']).execute()).sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual([{ id: prior.scanId, status: 'done' }, { id: stale, status: 'failed' }].sort((a, b) => (a.id < b.id ? -1 : 1)))
    } finally {
      await fresh.close()
    }
    // 실패한 줄은 다음 찾기를 시작할 때 지워집니다.
    await scanNow()
    await get(`/api/v1/disk/scans/${stale}`, 404)
  })
})

describe('윗선', () => {
  it('항목 윗선(walkEntries)에 닿으면 찾은 데까지로 결과를 냅니다', async () => {
    const service = serviceOf({ caps: { ...CAPS, walkEntries: 60 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      expect(state.stats).toMatchObject({ truncated: true, stoppedBy: 'limit', stoppedAt: basename(pc.path) })
      const result = await resultNow()
      // 남은 드라이브는 훑지 않았습니다.
      expect(result.drives.map((drive) => [drive.id, drive.truncated, drive.entries > 0])).toEqual([['drv_box', true, true], ['drv_e', true, false]])
    } finally {
      await service.stop()
    }
  })

  it('규칙마다의 윗선(findingsPerRule)을 넘으면 큰 것이 남고, 밀려난 것은 overflow 에 셉니다', async () => {
    const service = serviceOf({ caps: { ...CAPS, findingsPerRule: 1 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      const all = await allFindings()
      // 설치 파일 넷(받은 것 하나는 빼고) 가운데 가장 큰 것 하나만 남습니다 — 드라이브를 넘어 하나입니다.
      expect(all.filter((row) => row.rule === 'installer').map((row) => [relOf(row.path), row.sizeBytes])).toEqual([['drive-e/Downloads/loan-setup.exe', DISK_SIZES.setupE]])
      expect(all.filter((row) => row.rule === 'temp-file').map((row) => row.name)).toEqual(['loan-cache.tmp'])
      for (const rule of v1.DISK_RULES) expect([rule, all.filter((row) => row.rule === rule).length <= 1]).toEqual([rule, true])
      expect(state.stats?.overflow.count).toBeGreaterThan(3)
      expect(state.stats?.overflow.bytes).toBeGreaterThan(77_777)
      // 합계는 담은 줄만입니다.
      expect((await resultNow()).all).toEqual(sumOf(all.filter((row) => row.state === 'listed')))
    } finally {
      await service.stop()
    }
  })

  it('똑같은 파일 후보의 윗선(dupCandidates)을 넘으면 아랫선이 오르고, 같은 폴더의 복사본 짝은 남습니다', async () => {
    const service = serviceOf({ caps: { ...CAPS, dupCandidates: 4 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      expect(state.stats?.dupFloorBytes).toBeGreaterThan(CAPS.dupMinBytes)
      const found = brief(await allFindings())
      // 2,000바이트짜리 복사본 짝은 아랫선과 상관없이 견줍니다.
      expect(found['Downloads/대출규정 (1).txt']).toBe('dup-copy/listed/sure')
      expect(found['Downloads/장서점검_교육영상 (1).mp4']).toBe('dup-copy/listed/sure')
      // 아랫선보다 작은 다른 폴더의 벌은 견주지 않았습니다.
      expect(found['Documents/장비/바코드스캐너_설명서.pdf']).toBeUndefined()
    } finally {
      await service.stop()
    }
  })

  it('크기 줄의 윗선(sizeRows · folderRows)은 드라이브마다이고, 센 값은 그대로입니다. 이름이 너무 많은 폴더는 크기만 셉니다', async () => {
    const service = serviceOf({ caps: { ...CAPS, bigFileBytes: 100_000, sizeRows: 1, folderRows: 2, dirNames: 5 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      const big = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes')
      // 드라이브마다 가장 큰 것 하나씩.
      expect(big.rows.total).toBe(2)
      expect(big.total.count).toBeGreaterThan(big.rows.total)
      expect(big.rows.rows.map((row) => [row.no, row.driveLabel, row.sizeBytes])).toEqual([[0, basename(pc.path), DISK_SIZES.toolData], [1, 'E:', DISK_SIZES.record]])
      const boxOnly = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?drive=drv_box')
      expect(boxOnly.rows.total).toBe(1)
      expect(boxOnly.total.count).toBeGreaterThan(1)
      expect(boxOnly.total.count + (await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?drive=drv_e')).total.count).toBe(big.total.count)
      const folders = await get<v1.DiskSizesResponse>('/api/v1/disk/sizes?tab=folders')
      expect(folders.rows.rows.map((row) => row.driveLabel).sort()).toEqual(['E:', 'E:', basename(pc.path), basename(pc.path)].sort())
      // 이름이 다섯을 넘는 폴더(다운로드 · 울타리 뿌리 따위)는 규칙을 보지 않고 크기만 셉니다.
      expect(state.stats?.hugeDirs).toBeGreaterThan(0)
      const found = brief(await allFindings())
      expect(found['Downloads/loan-cache.tmp']).toBeUndefined()
      expect(found['Downloads/scanner-setup-2.1.exe']).toBeUndefined()
      // 그 아래 폴더는 보통대로 훑습니다(저장소가 재집니다).
      expect(found['drive-e/tools/loan-cli/node_modules']).toBe('parts-dir-unsure/listed/ask')
    } finally {
      await service.stop()
    }
  })

  it('저장소 윗선을 넘으면 다 재지 못한 것은 확실에 두지 않습니다', async () => {
    const service = serviceOf({ caps: { ...CAPS, measureRepoEntries: 8 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      expect(state.stats?.truncated).toBe(true)
      expect(state.stats?.partialRepos).toBeGreaterThan(0)
      const sure = await service.findings(scope, { rule: 'parts-dir', state: 'listed', page: 1, pageSize: 200 })
      expect(sure.rows).toEqual([])
      const unsure = await service.findings(scope, { rule: 'parts-dir-unsure', state: 'listed', page: 1, pageSize: 200 })
      const floors = unsure.rows.filter((row) => row.sizeIsFloor)
      expect(floors.length).toBeGreaterThan(0)
      const code = await service.code(scope, { show: 'idle', page: 1, pageSize: 50 })
      expect(code.repos.some((repo) => repo.partial)).toBe(true)
      expect(code.summary.partialRepos).toBe(state.stats?.partialRepos)
    } finally {
      await service.stop()
    }
  })
})

describe('빈 결과가 멀쩡한 앞선 결과를 덮지 않습니다', () => {
  it('훑기 전(reading)에 온 「여기까지만」은 받지 않습니다 — 찾기는 끝까지 돕니다', async () => {
    let service: Service | undefined
    let scanId = ''
    let answered: v1.DiskScanState | undefined
    service = serviceOf({
      onStep: async (step) => {
        if (step !== 'reading') return
        // 시작 요청이 돌아오기도 전입니다: 도는 찾기의 번호를 첫 화면 값에서 얻습니다.
        const live = (await (service as Service).overview(scope, { drives: '0' })).scan as v1.DiskScanState
        answered = await (service as Service).cancel(scope, live.scanId, { keep: true })
      },
    })
    try {
      const started = await service.start(scope, { drives: BOTH })
      scanId = started.scanId
      let state = started
      for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
        await sleep(20)
        state = await service.state(scope, scanId)
      }
      expect(answered).toMatchObject({ status: 'running', step: 'reading' })
      expect([state.status, state.error]).toEqual(['done', null])
      // 받지 않았으니 도중에 끝낸 것이 아닙니다: 두 드라이브를 끝까지 훑은 결과입니다.
      expect(state.stats).toMatchObject({ stoppedBy: null, stoppedAt: null, truncated: false })
      const found = brief(await allFindings())
      expect(found['Downloads/old-viewer-setup.msi']).toBe('installer/listed/likely')
      expect(found['drive-e/tools/loan-cli/node_modules']).toBe('parts-dir-unsure/listed/ask')
      expect(found['Downloads/장서점검_교육영상 (1).mp4']).toBe('dup-copy/listed/sure')
      const result = await resultNow()
      expect(result.scanId).toBe(scanId)
      expect(result.drives.map((drive) => [drive.id, drive.interrupted, drive.truncated, drive.files > 0])).toEqual([['drv_box', false, false, true], ['drv_e', false, false, true]])
    } finally {
      await service.stop()
    }
  })

  it('훑는 중에 누른 「여기까지만」은 훑기만 끝내고, 견주는 중에 한 번 더 누르면 남은 견주기를 건너뜁니다', async () => {
    let service: Service | undefined
    let scanId = ''
    const answers: Array<[string, string | null]> = []
    service = serviceOf({
      onDrive: async (driveId) => {
        if (driveId === 'drv_e') answers.push(['walking', (await (service as Service).cancel(scope, scanId, { keep: true })).step])
      },
      onStep: async (step) => {
        if (step === 'comparing') answers.push(['comparing', (await (service as Service).cancel(scope, scanId, { keep: true })).step])
      },
    })
    try {
      const started = await service.start(scope, { drives: BOTH })
      scanId = started.scanId
      let state = started
      for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
        await sleep(20)
        state = await service.state(scope, scanId)
      }
      expect(answers).toEqual([['walking', 'walking'], ['comparing', 'comparing']])
      expect([state.status, state.error]).toEqual(['done', null])
      // 훑기를 끝낸 자리는 둘째 드라이브이고, 견주기도 건너뛰어 똑같은 파일 묶음이 없습니다(건너뛴 묶음은 셉니다).
      expect(state.stats).toMatchObject({ stoppedBy: 'user', stoppedAt: 'E:', truncated: true })
      expect(state.stats?.dupSkippedGroups).toBeGreaterThan(0)
      expect((await allDups()).groups).toEqual([])
      const found = brief(await allFindings())
      expect(found['Downloads/old-viewer-setup.msi']).toBe('installer/listed/likely')
      expect(found['work/reader-app/node_modules']).toBe('parts-dir/listed/sure')
    } finally {
      await service.stop()
    }
    await scanNow()
  })

  it('뿌리의 목록을 읽지 못한 드라이브는 끊긴 것과 같이 다룹니다. 하나뿐이면 실패하고 앞선 결과가 남습니다', async () => {
    const prior = await resultNow()
    const holder = createTempDir('ragdb-disk-locked-')
    const fence = join(holder.path, LOCKED_ROOT)
    put(join(fence, 'Downloads', 'loan-cache.tmp'), new Uint8Array(2_000).fill(1), nowMs - 60 * DAY)
    put(join(fence, 'drive-e', 'Downloads', 'loan-setup.exe'), new Uint8Array(3_000).fill(2), nowMs - 60 * DAY)
    const service = createDiskService({ services, caps: CAPS, env: { [FENCE_ENV]: fence } })
    try {
      // 드라이브가 하나뿐: 항목 0 · 읽지 못한 곳 1 인 빈 결과로 끝내지 않고 실패합니다.
      const failed = await runWith(service, ['drv_box'])
      expect(failed).toMatchObject({ status: 'failed', error: '드라이브를 읽지 못했습니다', stats: null })
      expect(DISK_ROOT_UNREADABLE_MESSAGE).toBe('드라이브를 읽지 못했습니다')
      expect((await resultNow()).scanId).toBe(prior.scanId)
      expect((await resultNow()).all).toEqual(prior.all)
      // 둘을 고르면 읽힌 드라이브의 것으로 끝내고, 읽지 못한 드라이브는 결과에 '끊김'으로 남습니다.
      const state = await runWith(service, ['drv_box', 'drv_e'])
      expect([state.status, state.error]).toEqual(['done', null])
      const result = (await service.overview(scope, { drives: '0' })).result as v1.DiskResult
      expect(result.drives.map((drive) => [drive.id, drive.interrupted, drive.entries, drive.unreadable, drive.found.count])).toEqual([
        ['drv_box', true, 0, 1, 0],
        ['drv_e', false, 2, 0, 1],
      ])
    } finally {
      await service.stop()
      holder.cleanup()
    }
    await scanNow()
  })

  it('찾기를 시작하고 다시 확인할 때 답하지 않은 드라이브는 결과에 끊김으로 남습니다. 하나뿐이면 「답하지 않았습니다」로 실패합니다', async () => {
    const prior = await resultNow()
    const real = dk.createDriveLister()
    let fresh = 0
    // 처음 목록에는 E: 가 있지만, 찾기가 다시 확인할 때(fresh)는 답하지 않습니다(쉬던 디스크가 깨어나지 않음).
    const service = serviceOf({
      driveRetryWaitMs: 5,
      listDrives: async (input) => {
        const all = await real(input)
        if (input.fresh !== true) return all
        fresh += 1
        return all.filter((drive) => drive.id !== 'drv_e')
      },
    })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      // 한 번 묻고 두 번 더 물었습니다.
      expect(fresh).toBe(3)
      const result = (await service.overview(scope, { drives: '0' })).result as v1.DiskResult
      expect(result.drives.map((drive) => [drive.id, drive.label, drive.path, drive.interrupted, drive.entries > 0])).toEqual([
        ['drv_box', basename(pc.path), pc.path, false, true],
        ['drv_e', 'E:', box.driveE, true, false],
      ])
      expect(Object.keys(brief(await allFindings())).filter((rel) => rel.startsWith('drive-e/'))).toEqual([])

      const failed = await runWith(service, ['drv_e'])
      expect(failed).toMatchObject({ status: 'failed', error: DISK_NO_ANSWER_MESSAGE, stats: null })
      expect(DISK_NO_ANSWER_MESSAGE).toBe('드라이브가 답하지 않았습니다. 잠시 뒤에 다시 찾아 주세요')
      expect((await resultNow()).scanId).toBe(result.scanId)
    } finally {
      await service.stop()
    }
    const again = await scanNow()
    expect(again.scanId).not.toBe(prior.scanId)
  })
})

describe('크기와 나이로 보기 — 「비울 것이 아님」으로 뺀 줄', () => {
  it('뺀 줄은 디스크 정리에 올라 있는 줄처럼 보이지 않습니다(고를 수 없는 줄). 되돌리면 다시 이어집니다', async () => {
    // 설치 파일(77,777바이트)이 「큰 파일」에도 나오게 문턱을 낮춥니다.
    const service = serviceOf({ caps: { ...CAPS, bigFileBytes: 50_000 } })
    try {
      const state = await runWith(service)
      expect([state.status, state.error]).toEqual(['done', null])
      const rowOf = async (): Promise<v1.DiskSizeRow> => (await service.sizes(scope, { tab: 'big', page: 1, pageSize: 200 })).rows.rows.find((row) => row.name === 'old-viewer-setup.msi') as v1.DiskSizeRow
      const listed = await rowOf()
      expect(listed).toMatchObject({ selectable: true, lockedWhy: null, findingRule: 'installer' })
      const seq = listed.findingSeq as number
      expect(typeof seq).toBe('number')

      await service.dismiss(scope, { scanId: state.scanId, seq, dismissed: true })
      // 뺀 줄: 올린 줄과 이어 주지 않고(findingSeq · findingRule 없음) 고를 수 없는 줄로 냅니다.
      expect(await rowOf()).toMatchObject({ selectable: false, lockedWhy: '비울 것이 아니라고 뺀 것 — 고를 수 없습니다', findingSeq: null, findingRule: null })
      // 올라 있는 다른 줄은 그대로 이어집니다.
      const others = (await service.sizes(scope, { tab: 'big', page: 1, pageSize: 200 })).rows.rows.filter((row) => row.findingSeq !== null)
      expect(others.length).toBeGreaterThan(0)
      expect(others.every((row) => row.selectable && row.findingRule !== null)).toBe(true)

      await service.dismiss(scope, { scanId: state.scanId, seq, dismissed: false })
      expect(await rowOf()).toMatchObject({ selectable: true, lockedWhy: null, findingSeq: seq, findingRule: 'installer' })
    } finally {
      await service.stop()
    }
    await scanNow()
  })
})

describe('실제 꼴 — 홈이 드라이브 뿌리가 아니라 <드라이브>/Users/<이름>', () => {
  let real: TempDir
  let realOut: TempDir
  let service: Service
  let state: v1.DiskScanState
  let junction = true
  const relIn = (path: string): string => path.slice(real.path.length + 1).replace(/\\/g, '/')
  const all = async (): Promise<v1.DiskFinding[]> => {
    const out: v1.DiskFinding[] = []
    for (const rule of v1.DISK_RULES) for (const one of STATES) out.push(...(await service.findings(scope, { rule, state: one, page: 1, pageSize: 200 })).rows)
    return out
  }
  const repoAt = (dir: string, mtimeMs: number, program = false): void => {
    put(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n', mtimeMs)
    put(join(dir, 'package.json'), '{}', mtimeMs)
    put(join(dir, 'package-lock.json'), '{}', mtimeMs)
    put(join(dir, 'node_modules', 'loan-lib', 'index.js'), new Uint8Array(6_000).fill(3), mtimeMs)
    if (program) {
      put(join(dir, `${basename(dir)}.exe`), new Uint8Array(1_000).fill(4), mtimeMs)
      put(join(dir, 'loan-core.dll'), new Uint8Array(1_000).fill(5), mtimeMs)
    }
  }

  beforeAll(async () => {
    real = createTempDir('ragdb-disk-real-')
    realOut = createTempDir('ragdb-disk-real-out-')
    const old = nowMs - 100 * DAY
    const home = join(real.path, 'drive-c', 'Users', 'kim')
    put(join(home, 'Downloads', 'loan-cache.tmp'), new Uint8Array(2_000).fill(1), old)
    put(join(home, 'Downloads', 'loan-setup.exe'), new Uint8Array(3_000).fill(2), old)
    // 홈의 도구 폴더(점으로 시작): 크기만 잽니다.
    put(join(home, '.vscode', 'extensions', 'old.tmp'), new Uint8Array(4_000).fill(6), old)
    // 홈 바로 아래의 짧은 이름 동기화 폴더.
    put(join(home, 'box', '대출통계.zip'), new Uint8Array(5_000).fill(7), old)
    put(join(home, 'box', '대출통계', 'a.csv'), 'a,b\n', old)
    // 홈 아래의 저장소: 보통 것과, 내려받아 그대로 쓰는 도구(.exe 와 .dll 이 뿌리에 함께).
    repoAt(join(home, 'work', 'loan-web'), old)
    repoAt(join(home, 'tools', 'loan-cli'), old, true)
    // 홈에서의 층을 보려는 깊은 폴더.
    put(join(home, 'a', 'b', 'c', 'd', 'loan-notes.bin'), new Uint8Array(20_000).fill(10), old)
    // 홈과 같은 드라이브이지만 홈 밖인 저장소.
    repoAt(join(real.path, 'drive-c', 'code', 'loan-etl'), old)
    // 다른 사용자의 폴더.
    put(join(real.path, 'drive-c', 'Users', 'loan-guest', 'Downloads', 'guest-notes.tmp'), new Uint8Array(600_000).fill(8), old)
    // 둘째 드라이브: 오래된 저장소 하나, 요즘 손댄 저장소 하나.
    repoAt(join(real.path, 'drive-d', 'tools', 'loan-batch'), old)
    repoAt(join(real.path, 'drive-d', 'tools', 'loan-live'), nowMs - 1 * DAY)
    // 다른 볼륨을 붙인 자리를 흉내 냅니다: 접합점을 만들고, 그 이름을 lstat 이 "보통 폴더"라고 답하게 바꿔 끼웁니다.
    put(join(realOut.path, 'volume', 'loan-volume.tmp'), new Uint8Array(700_000).fill(9), old)
    try {
      symlinkSync(join(realOut.path, 'volume'), join(real.path, 'drive-c', 'mounted'), 'junction')
    } catch {
      junction = false
    }
    service = createDiskService({
      services,
      // 지어낸 폴더가 작아 「큰 폴더」의 문턱을 낮춥니다.
      caps: { ...CAPS, folderMinBytes: 1_000 },
      env: { [FENCE_ENV]: real.path },
      homeDir: home,
      walk: { direntKind: async (_dirent, abs) => (abs.endsWith('mounted') ? 'dir' : 'link') },
    })
    state = await runWith(service, ['drv_c', 'drv_d'])
  }, 120_000)

  afterAll(async () => {
    await service?.stop()
    real?.cleanup()
    realOut?.cleanup()
    await scanNow()
  })

  it('울타리가 있어도 울타리 안쪽의 폴더는 홈으로 받고, 밖이면 던집니다', async () => {
    expect(() => createDiskService({ services, env: { [FENCE_ENV]: real.path }, homeDir: outer.path })).toThrow(DISK_SANDBOX_HOME_MESSAGE)
    expect(() => createDiskService({ services, env: { [FENCE_ENV]: real.path }, homeDir: dirname(real.path) })).toThrow(DISK_SANDBOX_HOME_MESSAGE)
    for (const homeDir of [real.path, null, undefined]) await createDiskService({ services, env: { [FENCE_ENV]: real.path }, homeDir }).stop()
    expect((await service.overview(scope)).drives.map((drive) => [drive.id, drive.kind])).toEqual([['drv_box', 'local'], ['drv_c', 'local'], ['drv_d', 'local']])
  })

  it('줄마다의 규칙: 홈 아래의 저장소는 확실, 실행 파일이 함께 든 저장소와 홈 밖의 저장소는 물어봄, 홈 바로 아래의 box 는 동기화 폴더', async () => {
    expect([state.status, state.error]).toEqual(['done', null])
    const rows = await all()
    expect(sortedEntries(Object.fromEntries(rows.map((row) => [relIn(row.path), `${row.rule}/${row.state}/${row.confidence}`])))).toEqual(
      sortedEntries({
        'drive-c/Users/kim/Downloads/loan-cache.tmp': 'temp-file/listed/likely',
        'drive-c/Users/kim/Downloads/loan-setup.exe': 'installer/listed/likely',
        'drive-c/Users/kim/box/대출통계.zip': 'archive-extracted/held-cloud/ask',
        'drive-c/Users/kim/work/loan-web/node_modules': 'parts-dir/listed/sure',
        'drive-c/Users/kim/tools/loan-cli/node_modules': 'parts-dir-unsure/listed/ask',
        'drive-c/code/loan-etl/node_modules': 'parts-dir-unsure/listed/ask',
        'drive-d/tools/loan-batch/node_modules': 'parts-dir-unsure/listed/ask',
        'drive-d/tools/loan-live/node_modules': 'parts-dir-unsure/held-recent/ask',
      }),
    )
    const why = Object.fromEntries(rows.map((row) => [relIn(row.path), row.why]))
    // 내려받아 그대로 쓰는 도구: 잠금 파일이 있고 30일 넘게 고치지 않았어도 처음부터 체크되지 않습니다.
    expect(why['drive-c/Users/kim/tools/loan-cli/node_modules']).toBe('실행 파일(.exe · .dll)이 함께 든 저장소입니다 — 고치지 않을 뿐 쓰고 있는 도구일 수 있습니다')
    // 홈과 같은 드라이브여도 홈 밖이면 "사용자 폴더 밖".
    expect(why['drive-c/code/loan-etl/node_modules']).toBe('사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다')
    expect(why['drive-d/tools/loan-batch/node_modules']).toBe('사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다')
    expect(why['drive-c/Users/kim/work/loan-web/node_modules']).toBe('잠금 파일(package-lock.json)이 있고, 30일 넘게 손대지 않은 저장소')
    // 처음 체크되는 것(확실 + 올림)은 홈 아래의 보통 저장소 하나뿐입니다.
    expect(rows.filter((row) => row.confidence === 'sure' && row.state === 'listed').map((row) => relIn(row.path))).toEqual(['drive-c/Users/kim/work/loan-web/node_modules'])
  })

  it('다른 사용자의 폴더 · 다른 볼륨을 붙인 자리는 들어가지 않고, 홈의 도구 폴더는 크기만 잽니다', async () => {
    const result = (await service.overview(scope, { drives: '0' })).result as v1.DiskResult
    const top = Object.fromEntries(result.untouched.notEnteredTop.map((one) => [relIn(one.path), one.area]))
    expect(top).toEqual({ 'drive-c/Users/loan-guest': 'other-user', ...(junction ? { 'drive-c/mounted': 'mount' } : {}) })
    expect(result.untouched).toMatchObject({ notEntered: junction ? 2 : 1, otherUsers: 1, programDirs: 0, links: 0, sizedOnly: { count: 1, bytes: 4_000 } })
    // 그 안의 이름은 큰 파일 · 큰 폴더 · 규칙 줄 어디에도 없습니다(600KB · 700KB 로 문턱을 넘는 파일입니다).
    const big = await service.sizes(scope, { tab: 'big', page: 1, pageSize: 200 })
    const folders = await service.sizes(scope, { tab: 'folders', page: 1, pageSize: 200 })
    const everything = JSON.stringify([big, folders, await all()])
    for (const name of ['guest-notes', 'loan-volume', 'loan-guest', 'mounted']) expect([name, everything.includes(name)]).toEqual([name, false])
    // 큰 폴더는 홈에서 셋째 층까지 나옵니다(드라이브에서는 다섯째 층).
    const shown = folders.rows.rows.map((row) => relIn(row.path))
    expect(shown).toContain('drive-c/Users/kim/work/loan-web')
    expect(shown).toContain('drive-c/Users/kim/a/b/c')
    expect(shown).not.toContain('drive-c/Users/kim/a/b/c/d')
    expect(folders.rows.rows.find((row) => relIn(row.path) === 'drive-c/Users/kim/.vscode')).toMatchObject({ selectable: false, lockedWhy: '도구가 자료를 두는 자리 — 고를 수 없습니다' })
  })

  it('「코드를 두는 폴더」를 드라이브로 거르면 저장소 수도 그 드라이브 것입니다', async () => {
    const pick = (summary: v1.DiskCodeResponse['summary']): number[] => [summary.repos, summary.idleRepos, summary.idleReposWithDirs, summary.recentRepos, summary.partialRepos, summary.dirs]
    const everywhere = await service.code(scope, { show: 'idle', page: 1, pageSize: 50 })
    expect(pick(everywhere.summary)).toEqual([5, 4, 4, 1, 0, 4])
    expect(everywhere.summary).toMatchObject({ repos: state.stats?.repos, idleRepos: state.stats?.idleRepos, recentRepos: state.stats?.recentRepos, idleReposWithDirs: state.stats?.idleReposWithDirs })
    const onC = await service.code(scope, { show: 'idle', drive: 'drv_c', page: 1, pageSize: 50 })
    expect(pick(onC.summary)).toEqual([3, 3, 3, 0, 0, 3])
    expect(onC.repos.map((repo) => repo.name).sort()).toEqual(['loan-cli', 'loan-etl', 'loan-web'])
    const onD = await service.code(scope, { show: 'idle', drive: 'drv_d', page: 1, pageSize: 50 })
    expect(pick(onD.summary)).toEqual([2, 1, 1, 1, 0, 1])
    expect(onD.repos.map((repo) => repo.name)).toEqual(['loan-batch'])
    expect((await service.code(scope, { show: 'recent', drive: 'drv_d', page: 1, pageSize: 50 })).repos.map((repo) => repo.name)).toEqual(['loan-live'])
    // 최근 저장소가 없는 드라이브: 수도 0, 줄도 없습니다(전체 값 1 이 섞여 나오지 않습니다).
    const recentOnC = await service.code(scope, { show: 'recent', drive: 'drv_c', page: 1, pageSize: 50 })
    expect([recentOnC.summary.recentRepos, recentOnC.repos]).toEqual([0, []])
    // 그 찾기가 훑지 않은 드라이브.
    expect(pick((await service.code(scope, { show: 'idle', drive: 'drv_q', page: 1, pageSize: 50 })).summary)).toEqual([0, 0, 0, 0, 0, 0])
  })
})
