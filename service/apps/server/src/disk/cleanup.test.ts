/**
 * 디스크 정리 — 비우기(계획 → 실행 → 기록)를 실제 장부로 돌려 봅니다(포트는 열지 않음, fastify.inject).
 *
 * 자료는 임시 폴더에 만든 가상의 '이 PC'(testkit 의 createDiskSandbox)이고, 시험용 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 훑고 그 안만 지웁니다.
 * 휴지통은 가짜(testkit 의 createFakeRecycleBin)입니다 — 다른 프로그램을 띄우지 않고, 진짜 휴지통에 아무것도 보내지 않습니다.
 * 지워지는 것은 이 시험이 울타리 안에 지어낸 파일 · 폴더뿐입니다. 이 PC의 실제 드라이브는 훑지 않습니다.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1, type DiskCleanupId, type DiskScanId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { createDiskSandbox, createFakeRecycleBin, createFencedServer, createSeeder, createTempDir, createTempHome, withRawFenceEnv, type DiskSandbox, type FakeRecycleBin, type FakeRecycleScript, type FencedServer, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices } from '../main.ts'
import { CLEANUP_BUSY_LATER_MESSAGE, CLEANUP_FENCED_MESSAGE, CLEANUP_HALT_TRASH_MESSAGE, CLEANUP_HALT_UNVERIFIED_MESSAGE, CLEANUP_OFF_MESSAGE, CLEANUP_RESULT_CHANGED_MESSAGE, CLEANUP_RUNNING_MESSAGE, CLEANUP_SERVER_STOPPED_MESSAGE, currentText, failedReason, reasonText, wayOf } from './cleanup.ts'
import { createDiskService, DISK_BUSY_CLEANUP_MESSAGE } from './service.ts'

type Services = Awaited<ReturnType<typeof assembleServices>>
type Service = ReturnType<typeof createDiskService>

const DAY = 24 * 60 * 60 * 1000
const json = { 'content-type': 'application/json' }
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
let nowMs: number
let bin: FakeRecycleBin
/** 가짜 휴지통의 답을 시험마다 바꿉니다(같은 객체를 고칩니다) */
const script: FakeRecycleScript = {}
const resetScript = (): void => {
  for (const key of Object.keys(script)) delete (script as Record<string, unknown>)[key]
}

function put(path: string, data: string | Uint8Array, mtimeMs: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

/** 폴더 아래의 모든 파일(상대 경로 → 크기:고친 날). 링크는 'link' 로만 적고 들어가지 않습니다 */
function snapshot(dir: string, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const key = rel === '' ? dirent.name : `${rel}/${dirent.name}`
    if (dirent.isSymbolicLink()) out[key] = 'link'
    else if (dirent.isDirectory()) {
      out[`${key}/`] = 'dir'
      Object.assign(out, snapshot(join(dir, dirent.name), key))
    } else {
      const info = statSync(join(dir, dirent.name))
      out[key] = `${info.size}:${Math.trunc(info.mtimeMs)}`
    }
  }
  return out
}
/** 앞의 모습에서 지운 자리(와 그 아래)를 뺀 것 */
function without(before: Record<string, string>, removed: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(before).filter(([key]) => !removed.some((rel) => key === rel || key === `${rel}/` || key.startsWith(`${rel}/`))))
}

beforeAll(async () => {
  temp = await createTempHome('ragdb-cleanup-')
  pc = createTempDir('ragdb-cleanup-pc-')
  outer = createTempDir('ragdb-cleanup-out-')
  nowMs = Date.now()
  box = createDiskSandbox(pc.path, { nowMs, outside: outer.path })
  bin = createFakeRecycleBin(pc.path, script)
  server = await createFencedServer({
    fence: pc.path,
    assemble: () => assembleServices({ env: temp.env, init: true }),
    build: (made) => buildApp(made, { disk: { caps: CAPS, recycleBin: bin } }),
  })
  services = server.services
  app = server.app
  const resolved = await services.auth.resolve({})
  if (resolved.status !== 'ok') throw new Error('작업 공간을 찾지 못했습니다')
  scope = resolved.value
}, 120_000)

afterAll(async () => {
  await server?.close()
  pc.cleanup()
  outer.cleanup()
  createTempDirCleanup(bin?.binDir)
  await temp.cleanup()
})

/** 가짜 휴지통 폴더(울타리 옆의 임시 폴더)는 시험이 만든 것입니다 — 이름만 바꿔 임시 폴더 안으로 넣어 함께 치웁니다 */
function createTempDirCleanup(dir: string | undefined): void {
  if (dir === undefined || !existsSync(dir)) return
  const holder = createTempDir('ragdb-cleanup-bin-')
  renameSync(dir, join(holder.path, 'bin'))
  holder.cleanup()
}

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await app.inject({ method, url: encodeURI(url), ...(method === 'GET' ? {} : { headers: json, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 400)]).toEqual([url, status, response.body.slice(0, 400)])
  return response.json() as T
}
const get = <T>(url: string, status = 200): Promise<T> => call<T>('GET', url, undefined, status)
const post = <T>(url: string, body: unknown = {}, status = 200): Promise<T> => call<T>('POST', url, body, status)

async function scanNow(drives: readonly string[] = BOTH): Promise<v1.DiskScanState> {
  const started = await post<v1.DiskScanState>('/api/v1/disk/scans', { drives })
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

const relOf = (path: string): string => path.slice(pc.path.length + 1).replace(/\\/g, '/')
/** 상태가 state 인 모든 줄(상대 경로 → 줄) */
async function findings(state = 'listed'): Promise<Record<string, v1.DiskFinding>> {
  const out: Record<string, v1.DiskFinding> = {}
  for (const rule of v1.DISK_RULES) {
    for (let page = 1; page < 50; page += 1) {
      const got = await get<v1.DiskFindingsResponse>(`/api/v1/disk/findings?rule=${rule}&state=${state}&pageSize=200&page=${page}`)
      for (const row of got.rows) out[relOf(row.path)] = row
      if (got.rows.length < 200) break
    }
  }
  return out
}
const resultNow = async (): Promise<v1.DiskResult> => (await get<v1.DiskOverview>('/api/v1/disk?drives=0')).result as v1.DiskResult
const cleanupNow = async (): Promise<v1.DiskCleanupInfo> => (await get<v1.DiskOverview>('/api/v1/disk?drives=0')).cleanup

let scanId = ''
/** 다시 찾고, 올라온 줄을 돌려줍니다 */
async function rescan(): Promise<Record<string, v1.DiskFinding>> {
  scanId = (await scanNow()).scanId
  return findings()
}
const seqsOf = (rows: Record<string, v1.DiskFinding>, rels: readonly string[]): number[] =>
  rels.map((rel) => {
    const row = rows[rel]
    if (row === undefined) throw new Error(`올라오지 않은 줄: ${rel}`)
    return row.seq
  })
const planFor = (seqs: readonly number[]): Promise<v1.DiskCleanupPlan> => post<v1.DiskCleanupPlan>('/api/v1/disk/cleanup/plans', { scanId, seqs })
const bodyOf = (plan: v1.DiskCleanupPlan, includeAsk = false): v1.DiskCleanupRunBody => ({
  planId: plan.planId,
  includeAsk,
  purge: plan.purge,
  trash: includeAsk ? { count: plan.trash.count + plan.ask.count, bytes: plan.trash.bytes + plan.ask.bytes } : plan.trash,
})
async function waitRun(id: string): Promise<v1.DiskCleanupState> {
  for (let at = 0; at < 1500; at += 1) {
    const state = await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}`)
    if (state.status !== 'running') return state
    await sleep(20)
  }
  throw new Error('비우기가 끝나지 않았습니다')
}
/** 계획 → 실행 → 끝날 때까지. 시작하지 못하면 던집니다 */
async function runFor(rows: Record<string, v1.DiskFinding>, rels: readonly string[], includeAsk = false): Promise<{ plan: v1.DiskCleanupPlan; state: v1.DiskCleanupState }> {
  const plan = await planFor(seqsOf(rows, rels))
  const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan, includeAsk))
  if (!start.started) throw new Error(`시작하지 못했습니다: ${start.why}`)
  return { plan, state: await waitRun(start.state.cleanupId) }
}
const itemsOf = async (id: string, show = 'all'): Promise<v1.DiskCleanupItem[]> => (await get<v1.DiskCleanupItemsResponse>(`/api/v1/disk/cleanup/runs/${id}/items?show=${show}&pageSize=200`)).rows
const briefItems = (rows: readonly v1.DiskCleanupItem[]): string[] => rows.map((row) => `${relOf(row.path)} ${row.way} ${row.outcome}${row.reason === null ? '' : ` ${row.reason}`}`)
/** 풀어 줄 때까지 붙잡는 문 */
function gateOf(): { wait: Promise<void>; open(): void; entered: Promise<void>; enter(): void } {
  let open: () => void = () => undefined
  let enter: () => void = () => undefined
  const wait = new Promise<void>((done) => (open = done))
  const entered = new Promise<void>((done) => (enter = done))
  return { wait, open, entered, enter }
}
const serviceOf = (over: Partial<Parameters<typeof createDiskService>[0]> = {}): Service => createDiskService({ services, caps: CAPS, recycleBin: bin, ...over })
const zero = { count: 0, bytes: 0 }

let rows: Record<string, v1.DiskFinding> = {}

describe('켜기 · 계획', () => {
  it('꺼져 있으면 계획 · 실행은 409 이고, 켠 값은 서버가 작업 공간마다 기억합니다', async () => {
    expect(await cleanupNow()).toEqual({ enabled: false, enabledAt: null, run: null })
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0] }, 409)).message).toBe(CLEANUP_OFF_MESSAGE)
    const on = await post<v1.DiskCleanupInfo>('/api/v1/disk/cleanup/setting', { enabled: true })
    expect(on).toMatchObject({ enabled: true, run: null })
    expect(on.enabledAt).not.toBeNull()
    expect(await cleanupNow()).toEqual(on)
    // 켜도 찾은 결과가 없으면 비울 것이 없습니다.
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0] }, 404)
    // 끄면 다시 409, 다시 켜면 됩니다. 값은 장부에 한 줄입니다.
    expect(await post<v1.DiskCleanupInfo>('/api/v1/disk/cleanup/setting', { enabled: false })).toEqual({ enabled: false, enabledAt: null, run: null })
    await post('/api/v1/disk/cleanup/plans', { scanId: 'dsk_x', seqs: [0] }, 409)
    await post('/api/v1/disk/cleanup/setting', { enabled: true })
    expect(await services.store.db.selectFrom('disk_cleanup_setting').select(['workspace_id', 'enabled']).execute()).toEqual([{ workspace_id: scope.workspaceId, enabled: 1 }])
  })

  it('계획은 아무것도 지우지 않고 기록도 남기지 않습니다 — 길은 서버가 정합니다', async () => {
    // 받은 자료(위치만 기억한 원본)와 뒤의 시험이 쓸 자료를 더합니다.
    const seed = createSeeder(services.store, scope, services.ids, () => services.clock.now())
    const inbox = await seed.source({ root_path: join(box.documents, '받은것'), name: '받은 자료' })
    await seed.item({ sourceId: inbox.id, path: 'loan-archive.zip', sizeBytes: 100_000, storage: 'referenced' as never })
    put(join(pc.path, 'Windows', 'Temp', 'loan-leftover.tmp'), new Uint8Array(300).fill(1), nowMs - 3 * DAY)
    put(join(box.downloads, 'loan-keys', '.env'), 'TOKEN=EXAMPLE\n', nowMs - 3 * DAY)
    put(join(box.downloads, '주민등록등본_사본.pdf'), new Uint8Array(500).fill(2), nowMs - 3 * DAY)
    rows = await rescan()
    const before = snapshot(pc.path)
    const seqs = Object.values(rows).map((row) => row.seq)
    // 겹친 번호는 한 번으로, 모르는 번호는 '고를 수 없는 줄'로 칩니다.
    const plan = await planFor([...seqs, ...seqs.slice(0, 3), 99_999])
    expect(snapshot(pc.path)).toEqual(before)
    expect(bin.sent).toEqual([])
    expect(bin.moved).toEqual([])
    expect(existsSync(bin.binDir)).toBe(false)
    expect(await services.store.db.selectFrom('disk_cleanup_run').selectAll().execute()).toEqual([])
    expect(await services.store.db.selectFrom('disk_cleanup_item').selectAll().execute()).toEqual([])
    expect(plan.picked).toBe(seqs.length + 1)
    expect(plan.scanId).toBe(scanId)
    expect(Date.parse(plan.expiresAt) - services.clock.now()).toBeLessThanOrEqual(v1.DISK_LIMITS.cleanupPlanMinutes * 60_000)
    // 바로 지움은 규칙이 parts-dir(확실) · 이름이 허용 목록 · 다시 만드는 명령을 아는 폴더뿐입니다.
    const sure = Object.entries(rows).filter(([, row]) => row.rule === 'parts-dir')
    expect(sure.map(([rel]) => rel).sort()).toEqual(['work/catalog-sync/.venv', 'work/loan-mono/packages/inner/node_modules', 'work/reader-app/node_modules', 'work/shelf-mono/packages/x/node_modules'])
    expect(plan.purge).toEqual({ count: 4, bytes: 111_000 })
    expect(plan.purgeDirs.map((dir) => [dir.repoName, dir.name, dir.bytes, dir.fileCount, dir.remake])).toEqual([
      ['shelf-mono', 'node_modules', 30_000, 5, 'pnpm install'],
      ['reader-app', 'node_modules', 30_000, 5, 'npm ci'],
      ['inner', 'node_modules', 30_000, 5, 'npm ci'],
      ['catalog-sync', '.venv', 21_000, 3, 'uv sync'],
    ])
    for (const dir of plan.purgeDirs) expect(v1.DISK_PURGE_DIR_NAMES).toContain(dir.name)
    expect(plan.remakeSample).toBe('npm ci')
    expect(plan.lines.filter((line) => line.way === 'purge')).toEqual([{ rule: 'parts-dir', confidence: 'sure', way: 'purge', count: 4, bytes: 111_000, example: 'shelf-mono', places: 4 }])
    // 그 밖의 모든 것은 휴지통 길입니다. '물어봐야 함'은 따로 셉니다.
    const trashLines = plan.lines.filter((line) => line.way === 'trash')
    expect(trashLines.every((line) => line.rule !== 'parts-dir')).toBe(true)
    const sumOf = (list: readonly v1.DiskCleanupPlanLine[]): { count: number; bytes: number } => ({ count: list.reduce((sum, line) => sum + line.count, 0), bytes: list.reduce((sum, line) => sum + line.bytes, 0) })
    expect(sumOf(trashLines.filter((line) => line.confidence !== 'ask'))).toEqual(plan.trash)
    expect(sumOf(trashLines.filter((line) => line.confidence === 'ask'))).toEqual(plan.ask)
    expect(plan.ask).toEqual({ count: 6, bytes: 179_000 })
    expect([plan.trashDirs, plan.askDirs]).toEqual([2, 5])
    expect([plan.purgeLeft, plan.noRemake, plan.trashOff]).toEqual([zero, zero, []])
    // 남길 벌을 정하지 못한 두 벌은 뺍니다(어느 쪽이 마지막 벌일지 모릅니다). 모르는 번호는 '고를 수 없는 줄'.
    expect(plan.skipped.map((one) => [one.reason, one.count, one.bytes])).toEqual([['keeper-gone', 2, 140_000], ['not-listed', 1, 0]])
    expect(plan.skipped[0]?.text).toBe(reasonText('keeper-gone', null, false))
    expect(plan.purge.count + plan.trash.count + plan.ask.count + 3).toBe(plan.picked)
    // 미리 보기는 휴지통에 물어보기만 했습니다(보낸 것은 없습니다).
    expect(bin.probed.length).toBe(plan.trash.count + plan.ask.count)
    expect([bin.opened, bin.closed]).toEqual([1, 1])
  })

  it('wayOf · failedReason: 바로 지움은 parts-dir + 허용 이름 + 다시 만드는 명령이 모두 맞을 때뿐입니다', () => {
    expect(wayOf({ rule: 'parts-dir', name: 'node_modules', remake: 'npm ci' })).toBe('purge')
    expect(wayOf({ rule: 'parts-dir', name: '.venv', remake: 'uv sync' })).toBe('purge')
    for (const row of [
      { rule: 'parts-dir', name: 'node_modules', remake: null },
      { rule: 'parts-dir', name: 'node_modules', remake: '' },
      { rule: 'parts-dir', name: 'dist', remake: 'npm ci' },
      { rule: 'parts-dir', name: 'target', remake: 'cargo build' },
      { rule: 'parts-dir-unsure', name: 'node_modules', remake: 'npm ci' },
      { rule: 'build-dir', name: 'node_modules', remake: 'npm ci' },
      { rule: 'installer', name: 'node_modules', remake: 'npm ci' },
    ]) expect([row, wayOf(row)]).toEqual([row, 'trash'])
    expect(failedReason('80070020')).toEqual({ reason: 'in-use', detail: null })
    expect(failedReason('80070021')).toEqual({ reason: 'in-use', detail: null })
    expect(failedReason('80070005')).toEqual({ reason: 'denied', detail: null })
    expect(failedReason('80004005')).toEqual({ reason: 'failed', detail: '80004005' })
    // 모든 까닭에 쉬운 말 문장이 있습니다.
    for (const reason of v1.DISK_CLEANUP_REASONS) expect(reasonText(reason, null, false).length).toBeGreaterThan(4)
    // '못 함'의 까닭: 코드 값을 그대로 보이지 않고 쓰는 말로 바꿉니다.
    expect(reasonText('failed', null, false)).toBe('지우지 못했습니다')
    expect(reasonText('failed', 'still-there', false)).toBe('지우지 못했습니다. 원래 자리에 그대로 있습니다')
    expect(reasonText('failed', 'timeout', false)).toBe('시간이 너무 오래 걸려 그만두었습니다. 원래 자리에 그대로 있습니다')
    expect(reasonText('failed', '80070003', false)).toBe('지우지 못했습니다(윈도우 오류 0x80070003)')
    expect(reasonText('failed', '8007007b', true)).toBe('지우지 못했습니다(윈도우 오류 0x8007007B)')
    expect(reasonText('failed', 'interrupted:untouched', true)).toBe('비우다가 오류가 나서 지우지 않았습니다. 원래 자리에 그대로 있습니다')
    for (const detail of ['interrupted', 'interrupted:gone', 'interrupted:still-there', 'interrupted:partly-moved', 'something-else']) expect(reasonText('failed', detail, false)).not.toMatch(/[a-z]{4,}/)
    expect(reasonText('received', 'receiving', false)).toContain('받고 있는')
    // 올리지 않은 줄(최근 저장소 · 동기화 폴더 따위)의 번호도 이 까닭입니다 — "뺐거나 비웠다"고 잘라 말하지 않습니다.
    expect(reasonText('not-listed', null, false)).toBe('비울 수 있는 줄이 아닙니다(올리지 않았거나, 뺐거나, 이미 비운 줄)')
    // 진행의 「지금」: 폴더 줄에는 저장소 이름을 곁에 적습니다.
    expect([currentText('node_modules', 'shelf-web'), currentText('node_modules', null), currentText('report.zip', ''), currentText('dist', 'dist')]).toEqual(['node_modules (shelf-web)', 'node_modules', 'report.zip', 'dist'])
  })

  it('지우기 직전 다시 확인: 장부의 줄을 고쳐 지을 수 없는 자리를 가리키게 해도 계획에 들지 않습니다', async () => {
    const db = services.store.db
    const fileBase = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['Downloads/scanner-setup-2.1.exe'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const dirBase = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['work/reader-app/node_modules'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    type Row = typeof fileBase
    const lower = (text: string): string => text.normalize('NFC').toLowerCase()
    const forged: Array<{ want: string; row: Row }> = []
    const add = (want: string, base: Row, rel: string, over: Partial<Row> = {}): void => {
      forged.push({ want, row: { ...base, seq: 9_000 + forged.length, rel_path: rel, path_key: lower(rel), name: rel.split('/').at(-1) as string, state: 'listed', ...over } })
    }
    add('shallow', fileBase, 'pagefile.sys')
    add('shallow', dirBase, 'Documents')
    add('area', fileBase, 'Windows/Temp/loan-leftover.tmp', { size_bytes: 300 })
    add('area', fileBase, 'AppData/Local/loan-cache/blob.bin')
    add('secret', fileBase, 'Downloads/loan-keys/.env')
    add('personal', fileBase, 'Downloads/주민등록등본_사본.pdf', { size_bytes: 500 })
    add('forbidden', fileBase, '../far/outer-setup.exe')
    add('forbidden', fileBase, 'Downloads/../../far/outer-setup.exe')
    add('bad-name', fileBase, 'Downloads/loan.')
    add('bad-name', fileBase, 'Downloads/NUL.tmp')
    add('forbidden', fileBase, 'far/outer-setup.exe', { root_path: outer.path, root_key: lower(outer.path.replace(/\\/g, '/')) })
    add('cloud', fileBase, 'loan-sync/대출통계_묶음.zip')
    add('received', fileBase, 'Documents/받은것/loan-archive.zip', { size_bytes: 100_000 })
    add('forbidden', dirBase, 'Documents/받은것')
    add('vanished', fileBase, 'Downloads/gone-file.tmp')
    add('changed', fileBase, 'Downloads/scanner-setup-2.1.exe', { size_bytes: Number(fileBase.size_bytes) + 1 })
    add('changed', fileBase, 'Downloads/scanner-setup-2.1.exe', { mtime_ms: Number(fileBase.mtime_ms) + 1 })
    add('changed', fileBase, 'work/reader-app/dist')
    add('rule-changed', dirBase, 'Documents/열람실')
    add('partial-measure', dirBase, 'work/reader-app/node_modules', { size_floor: 1 })
    add('partial-measure', dirBase, 'work/reader-app/node_modules', { file_count: null })
    if (box.junctions) {
      // 접합점을 지나 울타리 밖을 가리키는 경로: 울타리 확인이 먼저 막습니다.
      add('outside-fence', fileBase, 'work/link-out/outer-setup.exe', { size_bytes: 10_000 })
      add('link', dirBase, 'work/link-mods/node_modules', { repo_rel: 'work/link-mods', repo_name: 'link-mods' })
    }
    // 다시 만드는 명령을 지운 parts-dir 줄: 바로 지우지 않고 휴지통 길로 갑니다(건너뛰지 않습니다).
    const noRemakeSeq = 9_900
    await services.store.write(async (trx) => {
      for (const one of forged) await trx.insertInto('disk_finding').values(one.row).execute()
      await trx.insertInto('disk_finding').values({ ...dirBase, seq: noRemakeSeq, remake: null }).execute()
    })
    const before = snapshot(pc.path)
    const outside = snapshot(outer.path)
    try {
      // 줄 하나씩 계획을 세워 까닭을 봅니다.
      const got: Array<[number, string, string]> = []
      for (const one of forged) {
        const plan = await planFor([one.row.seq])
        expect([one.row.rel_path, plan.purge, plan.trash, plan.ask]).toEqual([one.row.rel_path, zero, zero, zero])
        got.push([one.row.seq, one.row.rel_path, plan.skipped.map((skip) => skip.reason).join(',')])
      }
      expect(got).toEqual(forged.map((one) => [one.row.seq, one.row.rel_path, one.want]))
      const soft = await planFor([noRemakeSeq])
      expect([soft.purge, soft.trash, soft.noRemake, soft.purgeDirs, soft.trashDirs]).toEqual([zero, { count: 1, bytes: 30_000 }, { count: 1, bytes: 30_000 }, [], 1])
      expect(soft.lines).toEqual([{ rule: 'parts-dir', confidence: 'sure', way: 'trash', count: 1, bytes: 30_000, example: 'reader-app', places: 1 }])
      // (폴더 줄의 규칙 · 안의 수는 저장소를 다시 걸어야 알 수 있어 실행 때 줄마다 봅니다 — 아래 '지어낸 폴더 줄' 시험.)
      // 모두 한꺼번에 실행하려 해도(숫자를 지어내도) 시작하지 않습니다.
      const all = await planFor(forged.map((one) => one.row.seq))
      expect([all.purge, all.trash, all.ask]).toEqual([zero, zero, zero])
      const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', { planId: all.planId, includeAsk: true, purge: { count: 3, bytes: 90_000 }, trash: { count: forged.length - 3, bytes: 1 } })
      expect(start).toMatchObject({ started: false, why: 'plan-changed' })
      const empty = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf((start as { plan: v1.DiskCleanupPlan }).plan, true))
      expect(empty).toMatchObject({ started: false, why: 'plan-changed' })
    } finally {
      await services.store.write(async (trx) => void (await trx.deleteFrom('disk_finding').where('scan_id', '=', scanId as DiskScanId).where('seq', '>=', 9_000).execute()))
    }
    expect(snapshot(pc.path)).toEqual(before)
    expect(snapshot(outer.path)).toEqual(outside)
    expect(bin.sent).toEqual([])
    expect(await db.selectFrom('disk_cleanup_run').selectAll().execute()).toEqual([])
  })

  it('확인 값이 다르면 지우지 않고 계획을 새로 줍니다. 계획은 한 번만 쓸 수 있습니다', async () => {
    const before = snapshot(pc.path)
    const picked = ['Downloads/scanner-setup-2.1.exe', 'work/reader-app/node_modules', 'Downloads/backup-2025.zip']
    const plan = await planFor(seqsOf(rows, picked))
    expect([plan.purge, plan.trash, plan.ask]).toEqual([{ count: 1, bytes: 30_000 }, { count: 1, bytes: 150_000 }, { count: 1, bytes: 50_000 }])
    // 숫자 넷 가운데 하나라도 다르면 시작하지 않습니다.
    const wrongs: Array<Partial<v1.DiskCleanupRunBody>> = [
      { purge: { count: 2, bytes: 30_000 } },
      { purge: { count: 1, bytes: 29_999 } },
      { trash: { count: 2, bytes: 150_000 } },
      { trash: { count: 1, bytes: 150_001 } },
      // '물어봐야 함'을 넣겠다고 하면서 넣지 않은 숫자를 보냄 · 그 반대
      { includeAsk: true },
      { trash: { count: 2, bytes: 200_000 } },
    ]
    let current = plan
    for (const wrong of wrongs) {
      const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', { ...bodyOf(current), ...wrong })
      expect([wrong, start.started]).toEqual([wrong, false])
      if (start.started) throw new Error('시작하면 안 됩니다')
      expect(start.why).toBe('plan-changed')
      expect(start.plan?.planId).not.toBe(current.planId)
      expect([start.plan?.purge, start.plan?.trash, start.plan?.ask]).toEqual([plan.purge, plan.trash, plan.ask])
      // 쓴 계획 번호를 다시 쓰면 '지난 계획'입니다(새 계획은 주지 않습니다).
      expect(await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(current))).toEqual({ started: false, why: 'plan-expired', plan: null })
      current = await planFor(seqsOf(rows, picked))
    }
    // 모르는 계획 번호.
    expect(await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', { ...bodyOf(current), planId: 'dpl_none' })).toEqual({ started: false, why: 'plan-expired', plan: null })
    // 계획을 세운 뒤 파일이 바뀌면 숫자가 달라져 시작하지 않습니다.
    const setup = join(box.downloads, 'scanner-setup-2.1.exe')
    const kept = statSync(setup)
    appendFileSync(setup, 'x')
    const changed = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(current))
    expect(changed).toMatchObject({ started: false, why: 'plan-changed', plan: { trash: zero, purge: { count: 1, bytes: 30_000 }, skipped: [{ reason: 'changed', count: 1, bytes: 150_000 }] } })
    // 시험 자료를 앞의 모습으로 되돌립니다(시험이 제 자료에 하는 일입니다).
    writeFileSync(setup, new Uint8Array(kept.size).fill(0))
    put(setup, readSame(kept.size, 3), Math.trunc(kept.mtimeMs))
    // 지난 찾기의 번호로는 계획을 세울 수 없습니다.
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/plans', { scanId: 'dsk_older', seqs: [0] }, 409)).message).toBe(CLEANUP_RESULT_CHANGED_MESSAGE)
    expect(Object.keys(snapshot(pc.path))).toEqual(Object.keys(before))
    expect(bin.sent).toEqual([])
    expect(await services.store.db.selectFrom('disk_cleanup_run').selectAll().execute()).toEqual([])
  })
})

/** 크기만 같은 내용(시험 자료를 되돌릴 때) */
function readSame(size: number, fill: number): Uint8Array {
  return new Uint8Array(size).fill(fill)
}

describe('실행 · 정리 기록', () => {
  it('휴지통 길(파일 → 폴더)을 먼저, 바로 지움을 맨 끝에 하고 줄마다 기록합니다. 고르지 않은 것은 그대로입니다', async () => {
    const before = snapshot(pc.path)
    const outside = snapshot(outer.path)
    const picked = ['work/reader-app/node_modules', 'work/shelf-site/dist', 'Downloads/loan-export.csv.crdownload', 'work/catalog-sync/.venv', 'Downloads/scanner-setup-2.1.exe', 'Downloads/backup-2025.zip']
    const free = (await resultNow()).drives.map((drive) => drive.removed)
    expect(free).toEqual([zero, zero])
    // '물어봐야 함'(backup-2025.zip)은 체크하지 않았습니다.
    const { plan, state } = await runFor(rows, picked, false)
    expect([plan.purge, plan.trash, plan.ask]).toEqual([{ count: 2, bytes: 51_000 }, { count: 3, bytes: 172_000 }, { count: 1, bytes: 50_000 }])
    expect(state).toMatchObject({ scanId, mine: true, status: 'done', step: 'finishing', error: null, progress: { total: 5, done: 5, current: null }, planned: { purge: plan.purge, trash: plan.trash }, skippedWhy: [] })
    expect(state.totals).toEqual({ purged: plan.purge, trashed: plan.trash, skipped: zero, failed: zero, partial: zero, unverified: zero, notRun: zero })
    expect(state.finishedAt).not.toBeNull()
    // 줄의 차례: 휴지통 파일(큰 것부터) → 휴지통 폴더 → 바로 지움.
    const items = await itemsOf(state.cleanupId)
    expect(briefItems(items)).toEqual([
      'Downloads/scanner-setup-2.1.exe trash trashed',
      'Downloads/loan-export.csv.crdownload trash trashed',
      'work/shelf-site/dist trash trashed',
      'work/reader-app/node_modules purge purged',
      'work/catalog-sync/.venv purge purged',
    ])
    expect(items.map((item) => item.no)).toEqual([0, 1, 2, 3, 4])
    expect(items.every((item) => item.at !== null && item.reasonText === null)).toBe(true)
    expect(items.map((item) => [item.kind, item.remake, item.repoName, item.sizeBytes, item.fileCount])).toEqual([
      ['file', null, null, 150_000, null],
      ['file', null, null, 4_000, null],
      ['dir', null, 'shelf-site', 18_000, 2],
      ['dir', 'npm ci', 'reader-app', 30_000, 5],
      ['dir', 'uv sync', 'catalog-sync', 21_000, 3],
    ])
    expect((await itemsOf(state.cleanupId, 'purged')).length).toBe(2)
    expect((await itemsOf(state.cleanupId, 'trashed')).length).toBe(3)
    for (const show of ['skipped', 'not-run', 'trouble']) expect((await itemsOf(state.cleanupId, show)).length).toBe(0)
    // 줄마다 '시작'을 적은 뒤에 '끝'을 적었습니다.
    const raw = await services.store.db.selectFrom('disk_cleanup_item').select(['no', 'started_at', 'finished_at']).where('run_id', '=', state.cleanupId as DiskCleanupId).orderBy('no').execute()
    expect(raw.every((row) => row.started_at !== null && row.finished_at !== null && Number(row.started_at) <= Number(row.finished_at))).toBe(true)
    // 디스크: 고른 다섯 자리만 없어졌고, 나머지는 글자 하나 그대로입니다. 울타리 밖도 그대로입니다.
    const removed = picked.slice(0, 5)
    expect(snapshot(pc.path)).toEqual(without(before, removed))
    expect(snapshot(outer.path)).toEqual(outside)
    expect(existsSync(join(box.downloads, 'backup-2025.zip'))).toBe(true)
    // 휴지통으로 간 것은 가짜 휴지통에 있습니다(바로 지운 것은 없습니다).
    expect(bin.sent.map(relOf)).toEqual(['Downloads/scanner-setup-2.1.exe', 'Downloads/loan-export.csv.crdownload', 'work/shelf-site/dist'])
    expect(bin.moved).toEqual(bin.sent)
    expect(readdirSync(bin.binDir).sort()).toEqual(['0001-scanner-setup-2.1.exe', '0002-loan-export.csv.crdownload', '0003-dist'])
    expect(readdirSync(join(bin.binDir, '0003-dist')).sort()).toEqual(['assets', 'index.html'])
    // 결과: 비운 줄은 removed 로 남고, 합계가 그만큼 옮겨졌습니다.
    const gone = await findings('removed')
    expect(Object.keys(gone).sort()).toEqual([...removed].sort())
    expect(Object.values(gone).every((row) => row.state === 'removed')).toBe(true)
    const left = await findings()
    for (const rel of removed) expect(left[rel]).toBeUndefined()
    expect(Object.keys(left).length).toBe(Object.keys(rows).length - 5)
    const result = await resultNow()
    expect([result.removed, result.changed, result.broken, result.freeAsOf]).toEqual([{ count: 5, bytes: 223_000 }, 0, 0, 'cleanup'])
    expect(result.drives.map((drive) => drive.removed)).toEqual([{ count: 5, bytes: 223_000 }, zero])
    // 규칙 줄: 남은 것(count)과 비운 것(removed)을 따로 셉니다.
    const ruleLines = Object.fromEntries(result.groups.flatMap((group) => group.rules).map((one) => [one.rule, [one.count, one.removed, one.changed]]))
    expect([ruleLines['parts-dir'], ruleLines['build-dir'], ruleLines.installer, ruleLines['partial-download']]).toEqual([[2, 2, 0], [1, 1, 0], [1, 1, 0], [0, 1, 0]])
    // 화면의 머리: 가장 최근 비우기. 정리 기록: 한 줄.
    expect((await cleanupNow()).run).toEqual(state)
    expect(await get<v1.DiskCleanupLogResponse>('/api/v1/disk/cleanup/runs')).toEqual({ total: 1, page: 1, pageSize: 20, runs: [state] })
    expect(state.drives).toHaveLength(1)
    expect(state.drives[0]?.freeAfter).not.toBeNull()
    // 비운 줄은 '빼기'를 눌러도 그대로이고, 다시 고르면 '고를 수 없는 줄'입니다.
    const seq = (rows['Downloads/scanner-setup-2.1.exe'] as v1.DiskFinding).seq
    expect(await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId, seq, dismissed: true })).toEqual({ scanId, seq, state: 'removed' })
    const again = await planFor([seq, (rows['Downloads/marker.txt'] as v1.DiskFinding).seq])
    expect([again.trash, again.skipped.map((one) => [one.reason, one.count])]).toEqual([{ count: 1, bytes: 0 }, [['not-listed', 1]]])
  })

  it('찾은 뒤(계획 뒤에도) 바뀐 파일 · 폴더는 건너뛰고 까닭을 적습니다 — 줄마다 지우기 바로 앞에 다시 봅니다', async () => {
    const picked = ['Downloads/장서점검_교육영상 (1).mp4', 'Downloads/loan-cache.tmp', 'Downloads/~$loan-notice.docx', 'work/reader-app/dist', 'work/shelf-mono/packages/x/node_modules']
    const gate = gateOf()
    script.holdSend = (item) => (item.path.endsWith('(1).mp4') ? (gate.enter(), gate.wait) : undefined)
    const plan = await planFor(seqsOf(rows, picked))
    expect([plan.purge.count, plan.trash.count]).toEqual([1, 4])
    const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    await gate.entered
    // 첫 줄을 보내는 사이에 나머지가 바뀝니다(시험이 제 자료에 하는 일입니다).
    appendFileSync(join(box.downloads, 'loan-cache.tmp'), 'more')
    renameSync(join(box.downloads, '~$loan-notice.docx'), join(box.downloads, 'loan-notice-kept.docx'))
    put(join(box.work, 'reader-app', 'dist', 'assets', 'late.js'), 'late\n', nowMs - 100 * DAY)
    put(join(box.work, 'shelf-mono', 'packages', 'x', 'node_modules', 'shelf-kit', 'lib', 'late.js'), 'late\n', nowMs - 100 * DAY)
    const during = await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${start.state.cleanupId}`)
    expect(during).toMatchObject({ status: 'running', step: 'trash', progress: { total: 5, done: 0, current: '장서점검_교육영상 (1).mp4' }, drives: [] })
    const midway = snapshot(pc.path)
    gate.open()
    const state = await waitRun(start.state.cleanupId)
    resetScript()
    expect(state).toMatchObject({ status: 'done', error: null, progress: { total: 5, done: 5 } })
    expect(briefItems(await itemsOf(state.cleanupId))).toEqual([
      'Downloads/장서점검_교육영상 (1).mp4 trash trashed',
      'Downloads/loan-cache.tmp trash skipped changed',
      'Downloads/~$loan-notice.docx trash skipped vanished',
      'work/reader-app/dist trash skipped changed',
      'work/shelf-mono/packages/x/node_modules purge skipped changed',
    ])
    expect(state.totals).toMatchObject({ purged: zero, trashed: { count: 1, bytes: 300_000 }, skipped: { count: 4, bytes: 3_000 + 162 + 18_000 + 30_000 } })
    expect(state.skippedWhy).toEqual([{ reason: 'changed', text: reasonText('changed', null, false), count: 3 }, { reason: 'vanished', text: reasonText('vanished', null, false), count: 1 }])
    expect((await itemsOf(state.cleanupId, 'skipped')).map((item) => item.reasonText)).toEqual(['찾은 뒤에 바뀌었습니다', '이미 없습니다', '찾은 뒤에 바뀌었습니다', '찾은 뒤에 바뀌었습니다'])
    // 바뀐 것은 손대지 않았습니다: 영상 하나만 없어졌습니다.
    expect(snapshot(pc.path)).toEqual(without(midway, ['Downloads/장서점검_교육영상 (1).mp4']))
    expect(readdirSync(join(box.work, 'shelf-mono', 'packages', 'x', 'node_modules', 'shelf-kit', 'lib'))).toHaveLength(6)
    // 건너뛴 줄은 '바뀜'으로 남아 다시 고를 수 없습니다(다시 찾으면 새로 나옵니다).
    const changed = await findings('changed')
    expect(Object.keys(changed).sort()).toEqual(picked.slice(1).sort())
    const result = await resultNow()
    expect([result.removed, result.changed, result.broken]).toEqual([{ count: 6, bytes: 523_000 }, 4, 0])
    const seq = (rows['Downloads/loan-cache.tmp'] as v1.DiskFinding).seq
    expect(await post<v1.DiskDismissResponse>('/api/v1/disk/dismissals', { scanId, seq, dismissed: true })).toEqual({ scanId, seq, state: 'changed' })
    // 똑같은 파일 묶음에서도 비운 벌은 '비움'으로 보입니다(남긴 벌은 그대로).
    const dups = v1.DiskDupsResponse.parse(await get('/api/v1/disk/dups?filter=all&pageSize=50'))
    const video = dups.groups.find((group) => group.members.some((member) => member.name === '장서점검_교육영상 (1).mp4'))
    expect(video?.members.map((member) => [member.name, member.state]).sort()).toEqual([['장서점검_교육영상 (1).mp4', 'removed'], ['장서점검_교육영상.mp4', 'kept'], ['장서점검_교육영상.mp4', 'listed']])
    expect((await planFor([seq])).skipped.map((one) => one.reason)).toEqual(['not-listed'])
  })

  it('한 번에 하나: 비우는 중에는 찾기 · 계획 · 실행 · 빼기 · 끄기가 409 이고, [그만]은 다음 줄부터 멈춥니다', async () => {
    const picked = ['Downloads/장서점검_교육영상.mp4', 'Downloads/연체자_통계.xlsx', 'Downloads/marker.txt', 'work/loan-mono/packages/inner/node_modules']
    const gate = gateOf()
    script.holdSend = (item) => (item.path.endsWith('장서점검_교육영상.mp4') ? (gate.enter(), gate.wait) : undefined)
    const plan = await planFor(seqsOf(rows, picked))
    const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const id = start.state.cleanupId
    await gate.entered
    expect((await post<{ message: string }>('/api/v1/disk/scans', { drives: BOTH }, 409)).message).toBe(DISK_BUSY_CLEANUP_MESSAGE)
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/plans', { scanId, seqs: [0] }, 409)).message).toBe(CLEANUP_RUNNING_MESSAGE)
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/runs', bodyOf(plan), 409)).message).toBe(CLEANUP_RUNNING_MESSAGE)
    expect((await post<{ message: string }>('/api/v1/disk/dismissals', { scanId, seq: 0, dismissed: true }, 409)).message).toBe(DISK_BUSY_CLEANUP_MESSAGE)
    expect((await post<{ message: string }>('/api/v1/disk/cleanup/setting', { enabled: false }, 409)).message).toBe(CLEANUP_BUSY_LATER_MESSAGE)
    // 읽는 길은 그대로 됩니다. 화면의 머리는 도는 비우기를 보여 줍니다.
    expect((await cleanupNow()).run).toMatchObject({ cleanupId: id, status: 'running' })
    expect((await itemsOf(id)).map((item) => item.outcome)).toEqual(['started', 'pending', 'pending', 'pending'])
    expect((await itemsOf(id, 'not-run')).length).toBe(3)
    expect((await itemsOf(id, 'trouble')).length).toBe(1)
    // [그만]: 지금 줄은 끝까지 가고, 다음 줄부터 손대지 않습니다. 되돌릴 수 없는 바로 지움은 맨 끝이라 차례가 오지 않았습니다.
    const stopping = v1.DiskCleanupState.parse(await post(`/api/v1/disk/cleanup/runs/${id}/stop`))
    expect(stopping.status).toBe('running')
    gate.open()
    const state = await waitRun(id)
    resetScript()
    expect(state).toMatchObject({ status: 'stopped', error: null, progress: { total: 4, done: 4 } })
    expect(briefItems(await itemsOf(id))).toEqual([
      'Downloads/장서점검_교육영상.mp4 trash trashed',
      'Downloads/연체자_통계.xlsx trash not-run stopped',
      'Downloads/marker.txt trash not-run stopped',
      'work/loan-mono/packages/inner/node_modules purge not-run stopped',
    ])
    expect(state.totals).toMatchObject({ trashed: { count: 1, bytes: 300_000 }, notRun: { count: 3, bytes: 110_000 }, purged: zero })
    for (const rel of picked.slice(1)) expect([rel, existsSync(join(pc.path, ...rel.split('/')))]).toEqual([rel, true])
    // 차례가 오지 않은 줄은 그대로 고를 수 있습니다. 끝난 뒤에는 다시 찾을 수 있습니다(여기서는 하지 않습니다).
    const left = await findings()
    for (const rel of picked.slice(1)) expect(left[rel]?.state).toBe('listed')
    // 끝난 비우기에 [그만]을 눌러도 달라지지 않습니다.
    expect(await post<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}/stop`)).toEqual(state)
  })

  it('휴지통에 들어갔는지 확인하지 못하면 거기서 멈춥니다(남은 줄 · 바로 지움은 하지 않습니다)', async () => {
    // ① 원래 자리에서 사라졌는데 휴지통에서 찾지 못함
    script.onSend = (item) => (item.path.endsWith('연체자_통계.xlsx') ? 'gone-unverified' : undefined)
    const first = (await runFor(rows, ['Downloads/연체자_통계.xlsx', 'Downloads/marker.txt', 'work/loan-mono/packages/inner/node_modules'])).state
    resetScript()
    expect(first).toMatchObject({ status: 'halted', error: CLEANUP_HALT_UNVERIFIED_MESSAGE })
    expect(briefItems(await itemsOf(first.cleanupId))).toEqual([
      'Downloads/연체자_통계.xlsx trash unverified unverified',
      'Downloads/marker.txt trash not-run halted',
      'work/loan-mono/packages/inner/node_modules purge not-run halted',
    ])
    expect((await itemsOf(first.cleanupId, 'trouble'))[0]?.reasonText).toBe('원래 자리에서는 사라졌지만 휴지통에 들어갔는지 확인하지 못했습니다')
    expect(first.totals).toMatchObject({ unverified: { count: 1, bytes: 80_000 }, notRun: { count: 2, bytes: 30_000 }, trashed: zero, purged: zero })
    expect(existsSync(join(box.work, 'loan-mono', 'packages', 'inner', 'node_modules', 'shelf-kit'))).toBe(true)
    // ② "실패"라 했는데 원래 자리에서 사라짐
    script.onSend = (item) => (item.path.endsWith('loan-archive.zip') ? 'lie-failed' : undefined)
    const second = (await runFor(rows, ['Downloads/loan-archive.zip', 'Downloads/marker.txt'])).state
    resetScript()
    expect(second).toMatchObject({ status: 'halted', error: CLEANUP_HALT_UNVERIFIED_MESSAGE })
    expect(briefItems(await itemsOf(second.cleanupId))).toEqual(['Downloads/loan-archive.zip trash unverified unverified', 'Downloads/marker.txt trash not-run halted'])
    // ③ 폴더가 반만 옮겨짐('물어봐야 함'을 체크한 줄)
    script.onSend = (item) => (item.path.endsWith('build') ? 'half-moved' : undefined)
    const third = (await runFor(rows, ['work/loan-report/build', 'Downloads/marker.txt'], true)).state
    resetScript()
    expect(third).toMatchObject({ status: 'halted', error: CLEANUP_HALT_UNVERIFIED_MESSAGE })
    // 파일이 먼저라 marker.txt 는 보내졌고, 폴더에서 멈췄습니다.
    const thirdItems = await itemsOf(third.cleanupId)
    expect(briefItems(thirdItems)).toEqual(['Downloads/marker.txt trash trashed', 'work/loan-report/build trash unverified unverified'])
    expect(thirdItems[1]?.reasonText).toBe('폴더의 일부만 옮겨졌습니다. 나머지는 원래 자리에 있습니다')
    expect(existsSync(join(box.work, 'loan-report', 'build'))).toBe(true)
    // 확인하지 못한 줄은 다시 고를 수 없고, 결과의 '확인하지 못한 줄'에 셉니다.
    const broken = await findings('changed')
    expect(['Downloads/연체자_통계.xlsx', 'Downloads/loan-archive.zip', 'work/loan-report/build'].map((rel) => broken[rel]?.state)).toEqual(['unverified', 'unverified', 'unverified'])
    const result = await resultNow()
    expect([result.changed, result.broken]).toEqual([4, 3])
  })

  it('보내지 못한 것은 그대로 두고 까닭을 적습니다. 휴지통 기능을 부를 수 없게 되면 멈춥니다', async () => {
    // 쓰는 중 · 휴지통으로 보낼 수 없음: 그 줄만 넘어가고 계속합니다.
    script.onSend = (item) => (item.path.endsWith('대출규정 (1).txt') ? 'not-recyclable' : item.path.endsWith('~$loan-notice.docx') ? 'failed:80070020' : item.path.endsWith('scanner-setup-2.1.exe') ? 'failed:80070005' : undefined)
    // 앞의 시험이 이름을 바꿔 둔 파일을 되돌려 다시 찾습니다(시험 자료).
    renameSync(join(box.downloads, 'loan-notice-kept.docx'), join(box.downloads, '~$loan-notice.docx'))
    put(join(box.downloads, 'scanner-setup-2.1.exe'), new Uint8Array(1_500).fill(4), nowMs - 3 * DAY)
    rows = await rescan()
    const before = snapshot(pc.path)
    const soft = (await runFor(rows, ['drive-e/Downloads/loan-setup.exe', 'Downloads/대출규정 (1).txt', 'Downloads/~$loan-notice.docx', 'Downloads/scanner-setup-2.1.exe'])).state
    resetScript()
    expect(soft).toMatchObject({ status: 'done', error: null })
    const softItems = await itemsOf(soft.cleanupId)
    expect(briefItems(softItems)).toEqual([
      'drive-e/Downloads/loan-setup.exe trash trashed',
      'Downloads/대출규정 (1).txt trash skipped not-recyclable',
      'Downloads/scanner-setup-2.1.exe trash failed denied',
      'Downloads/~$loan-notice.docx trash failed in-use',
    ])
    expect(softItems.slice(1).map((item) => item.reasonText)).toEqual(['윈도우가 휴지통으로 보낼 수 없다고 해서 그만두었습니다. 원래 자리에 그대로 있습니다', '지울 권한이 없습니다', '다른 프로그램이 쓰는 중입니다'])
    expect(snapshot(pc.path)).toEqual(without(before, ['drive-e/Downloads/loan-setup.exe']))
    // 그대로 있는 줄은 다시 고를 수 있습니다. 둘째 드라이브의 것을 비웠습니다.
    const left = await findings()
    expect(['Downloads/대출규정 (1).txt', 'Downloads/~$loan-notice.docx', 'Downloads/scanner-setup-2.1.exe'].map((rel) => left[rel]?.state)).toEqual(['listed', 'listed', 'listed'])
    expect((await resultNow()).drives.map((drive) => drive.removed)).toEqual([zero, { count: 1, bytes: 120_000 }])
    expect(soft.drives.map((drive) => drive.label)).toEqual(['E:'])

    // 시간이 넘어 끝낸 뒤 다시 열 수 없으면: 그 줄은 '못 함', 거기서 멈춥니다. 바로 지움은 하지 않습니다.
    script.onSend = (item) => {
      if (!item.path.endsWith('회의록-녹화.mp4')) return undefined
      script.unavailable = 'restricted'
      return 'timeout'
    }
    const hard = (await runFor(rows, ['drive-e/keep/회의록-녹화.mp4', 'Downloads/대출규정 (1).txt', 'Downloads/~$loan-notice.docx', 'work/loan-mono/packages/inner/node_modules'])).state
    resetScript()
    expect(hard.status).toBe('halted')
    expect(hard.error).toBe(`${CLEANUP_HALT_TRASH_MESSAGE} 윈도우의 정책이 스크립트를 제한하고 있습니다.`)
    expect(briefItems(await itemsOf(hard.cleanupId))).toEqual([
      'drive-e/keep/회의록-녹화.mp4 trash failed failed',
      'Downloads/대출규정 (1).txt trash failed trash-unavailable',
      'Downloads/~$loan-notice.docx trash not-run halted',
      'work/loan-mono/packages/inner/node_modules purge not-run halted',
    ])
    expect((await itemsOf(hard.cleanupId, 'trouble')).map((item) => item.reasonText)).toEqual(['시간이 너무 오래 걸려 그만두었습니다. 원래 자리에 그대로 있습니다', '휴지통 기능을 부를 수 없어 지우지 않았습니다'])
    expect(snapshot(pc.path)).toEqual(without(before, ['drive-e/Downloads/loan-setup.exe']))

    // 처음부터 부를 수 없으면: 휴지통 길은 계획에서 모두 빠지고, 바로 지움만 남습니다(숨기지 않고 까닭을 보입니다).
    script.unavailable = 'not-interactive'
    const off = await planFor(seqsOf(rows, ['Downloads/대출규정 (1).txt', 'drive-e/keep/회의록-녹화.mp4', 'work/loan-mono/packages/inner/node_modules']))
    expect([off.trash, off.purge, off.skipped.map((one) => [one.reason, one.count])]).toEqual([zero, { count: 1, bytes: 30_000 }, [['trash-unavailable', 2]]])
    expect(off.trashOff.map((one) => one.label).sort()).toEqual(['E:', (await resultNow()).drives[0]?.label].sort())
    resetScript()
    // 휴지통의 크기: 휴지통보다 큰 것 · 자리가 모자란 것 · 휴지통이 꺼진 드라이브는 계획에서 빠집니다.
    script.maxBytes = 100_000
    script.usedBytes = 99_000
    script.onProbe = (item) => (item.path.endsWith('~$loan-notice.docx') ? 'bin-off' : undefined)
    const tight = await planFor(seqsOf(rows, ['drive-e/keep/회의록-녹화.mp4', 'Downloads/대출규정 (1).txt', 'Downloads/~$loan-notice.docx', 'Downloads/backup-2025.zip']))
    resetScript()
    expect(tight.skipped.map((one) => [one.reason, one.count]).sort()).toEqual([['bin-full', 2], ['bin-off', 1], ['too-big', 1]])
    expect([tight.trash, tight.ask, tight.trashOff.length]).toEqual([zero, zero, 1])
    expect(snapshot(pc.path)).toEqual(without(before, ['drive-e/Downloads/loan-setup.exe']))
  })
})

describe('울타리 · 다른 작업 공간 · 꺼짐', () => {
  it('울타리가 서비스가 아는 것과 다르면(없어졌거나 다른 폴더면) 계획 · 실행을 받지 않습니다', async () => {
    const service = serviceOf()
    const before = snapshot(pc.path)
    const seqs = seqsOf(rows, ['Downloads/대출규정 (1).txt', 'work/loan-mono/packages/inner/node_modules'])
    try {
      // 보통은 됩니다.
      const plan = await service.cleanup.plan(scope, { scanId, seqs })
      expect([plan.purge.count, plan.trash.count]).toEqual([1, 1])
      for (const fence of [undefined, outer.path, join(pc.path, 'work'), 'not-absolute', '']) {
        await expect(withRawFenceEnv(fence, () => service.cleanup.plan(scope, { scanId, seqs }))).rejects.toMatchObject({ kind: 'conflict', message: CLEANUP_FENCED_MESSAGE })
        await expect(withRawFenceEnv(fence, () => service.cleanup.run(scope, bodyOf(plan)))).rejects.toMatchObject({ kind: 'conflict', message: CLEANUP_FENCED_MESSAGE })
      }
      // 이 프로그램의 것으로 정한 자리는 비우지 않습니다.
      const owned = serviceOf({ ownPaths: [join(box.work, 'loan-mono')] })
      try {
        const mine = await owned.cleanup.plan(scope, { scanId, seqs })
        expect([mine.purge, mine.trash.count, mine.skipped.map((one) => [one.reason, one.text])]).toEqual([zero, 1, [['own', '이 프로그램의 것입니다']]])
      } finally {
        await owned.stop()
      }
    } finally {
      await service.stop()
    }
    expect(snapshot(pc.path)).toEqual(before)
  })

  it('켜는 값은 작업 공간마다이고, 정리 기록은 다른 작업 공간에서도 보입니다(이 PC의 디스크는 하나입니다)', async () => {
    const otherScope = { ...scope, workspaceId: 'ws_other_library' } as Scope
    const mine = await services.store.db.selectFrom('workspace').selectAll().where('id', '=', scope.workspaceId).executeTakeFirstOrThrow()
    await services.store.write(async (trx) => void (await trx.insertInto('workspace').values({ ...mine, id: otherScope.workspaceId, name: '다른 열람실', created_at: services.clock.now() }).execute()))
    const service = serviceOf()
    try {
      // 다른 작업 공간은 켜지 않았습니다: 계획은 409. 켜도 그 작업 공간의 결과가 없으면 비울 것이 없습니다.
      expect(await service.cleanup.info(otherScope)).toEqual({ enabled: false, enabledAt: null, run: null })
      await expect(service.cleanup.plan(otherScope, { scanId, seqs: [0] })).rejects.toMatchObject({ kind: 'conflict', message: CLEANUP_OFF_MESSAGE })
      expect((await service.cleanup.setting(otherScope, { enabled: true })).enabled).toBe(true)
      await expect(service.cleanup.plan(otherScope, { scanId, seqs: [0] })).rejects.toMatchObject({ kind: 'not_found' })
      expect((await cleanupNow()).enabled).toBe(true)
      // 기록은 모두 보입니다 — 누가 한 것인지(작업 공간 이름)와 내 것인지가 실립니다.
      const mineLog = await get<v1.DiskCleanupLogResponse>('/api/v1/disk/cleanup/runs?pageSize=50')
      const otherLog = await service.cleanup.log(otherScope, { page: 1, pageSize: 50 })
      expect(otherLog.total).toBe(mineLog.total)
      expect(otherLog.total).toBeGreaterThanOrEqual(7)
      expect(otherLog.runs.map((run) => run.cleanupId)).toEqual(mineLog.runs.map((run) => run.cleanupId))
      expect([...new Set(mineLog.runs.map((run) => run.mine))]).toEqual([true])
      expect([...new Set(otherLog.runs.map((run) => `${run.mine}/${run.workspaceName}`))]).toEqual([`false/${mine.name}`])
      // 새것부터이고, 쪽으로 나눠 읽을 수 있습니다.
      const times = mineLog.runs.map((run) => Date.parse(run.startedAt))
      expect([...times].sort((a, b) => b - a)).toEqual(times)
      const paged = await get<v1.DiskCleanupLogResponse>('/api/v1/disk/cleanup/runs?page=2&pageSize=2')
      expect([paged.total, paged.page, paged.pageSize, paged.runs.map((run) => run.cleanupId)]).toEqual([mineLog.total, 2, 2, mineLog.runs.slice(2, 4).map((run) => run.cleanupId)])
      const first = otherLog.runs.at(-1) as v1.DiskCleanupState
      expect((await service.cleanup.items(otherScope, first.cleanupId, { show: 'all', page: 1, pageSize: 100 })).rows.length).toBe(5)
    } finally {
      await service.stop()
    }
  })

  it('지어낸 폴더 줄: 확실하지 않은 폴더를 "확실"로 고쳐 적어도 바로 지우지 않습니다(줄마다 저장소를 다시 판정합니다)', async () => {
    const db = services.store.db
    const base = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['work/loan-mono/packages/inner/node_modules'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    type Row = typeof base
    const forged: Array<{ want: string; row: Row }> = []
    const add = (want: string, rel: string, over: Partial<Row> = {}): void => {
      const repoRel = rel.slice(0, rel.lastIndexOf('/'))
      forged.push({ want, row: { ...base, seq: 9_000 + forged.length, rel_path: rel, path_key: rel.toLowerCase(), name: rel.split('/').at(-1) as string, repo_rel: repoRel, repo_name: repoRel.split('/').at(-1) as string, state: 'listed', ...over } })
    }
    // 잠금 파일이 없는 저장소 · 저장소가 아닌 폴더(둘 다 '물어봐야 함')를 parts-dir(확실)로 고쳐 적음
    add('rule-changed', 'work/barcode-tools/node_modules')
    add('rule-changed', 'work/notes-tool/node_modules')
    // 어제 손댄 저장소
    add('recent', 'work/loan-api/node_modules')
    // 빌드 폴더를 부품 폴더로 고쳐 적음(이름이 허용 목록에 없어 휴지통 길이지만, 규칙이 달라 건너뜁니다)
    add('rule-changed', 'work/reader-app/dist', { file_count: 2, size_bytes: 18_000 })
    // 안의 파일 수를 다르게 적음
    add('changed', 'work/loan-mono/packages/inner/node_modules', { file_count: 4 })
    // 없는 폴더
    add('vanished', 'work/loan-api/venv')
    await services.store.write(async (trx) => {
      for (const one of forged) await trx.insertInto('disk_finding').values(one.row).execute()
    })
    const before = snapshot(pc.path)
    const sentBefore = bin.sent.length
    try {
      const plan = await planFor(forged.map((one) => one.row.seq))
      // 없는 폴더는 계획에서 빠집니다. 나머지는 실행 때 줄마다 다시 봅니다.
      expect(plan.skipped.map((one) => [one.reason, one.count])).toEqual([['vanished', 1]])
      expect([plan.purge.count, plan.trash.count]).toEqual([4, 1])
      const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan))
      if (!start.started) throw new Error('시작하지 못했습니다')
      const state = await waitRun(start.state.cleanupId)
      expect(state).toMatchObject({ status: 'done', totals: { purged: zero, trashed: zero, partial: zero, unverified: zero, failed: zero } })
      const items = await itemsOf(state.cleanupId)
      expect(items.map((item) => [item.seq, relOf(item.path), item.outcome, item.reason]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual(forged.map((one) => [one.row.seq, one.row.rel_path, 'skipped', one.want]))
      expect(state.totals.skipped.count).toBe(6)
    } finally {
      await services.store.write(async (trx) => void (await trx.deleteFrom('disk_finding').where('scan_id', '=', scanId as DiskScanId).where('seq', '>=', 9_000).execute()))
    }
    // 아무것도 지워지지 않았고, 휴지통으로도 가지 않았습니다.
    expect(snapshot(pc.path)).toEqual(before)
    expect(bin.sent.length).toBe(sentBefore)
  })

  it('비우는 중에 프로그램이 꺼지면: 한도 안에서만 기다리고, 다음에 켤 때 끝을 모르는 줄을 디스크를 보고 닫습니다', async () => {
    rows = await rescan()
    const gate = gateOf()
    const ownBin = createFakeRecycleBin(pc.path, { holdSend: (item) => (item.path.endsWith('회의록-녹화.mp4') ? (gate.enter(), gate.wait) : undefined) })
    const service = serviceOf({ recycleBin: ownBin, stopWaitMs: 50 })
    const seqs = seqsOf(rows, ['drive-e/keep/회의록-녹화.mp4', 'Downloads/대출규정 (1).txt', 'work/loan-mono/packages/inner/node_modules'])
    const plan = await service.cleanup.plan(scope, { scanId, seqs })
    const start = await service.cleanup.run(scope, bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const id = start.state.cleanupId
    await gate.entered
    const before = snapshot(pc.path)
    // 닫기: 첫 줄이 끝나지 않아 한도(50ms) 뒤에 손을 뗍니다. 띄운 것(가짜 세션)을 닫습니다.
    await service.stop()
    expect(ownBin.closed).toBeGreaterThanOrEqual(1)
    // 그 뒤에 깨어나도 아무것도 옮기지 않고, 장부에도 쓰지 않습니다.
    gate.open()
    await sleep(100)
    expect(ownBin.moved).toEqual([])
    expect(snapshot(pc.path)).toEqual(before)
    const raw = await services.store.db.selectFrom('disk_cleanup_item').select(['no', 'outcome']).where('run_id', '=', id as DiskCleanupId).orderBy('no').execute()
    expect(raw.map((row) => row.outcome)).toEqual(['started', 'pending', 'pending'])
    expect((await services.store.db.selectFrom('disk_cleanup_run').select('status').where('id', '=', id as DiskCleanupId).executeTakeFirstOrThrow()).status).toBe('running')
    // 다음에 켠 서버(여기서는 앱의 서비스)가 화면을 열 때 쓸어 닫습니다.
    const swept = await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}`)
    expect(swept).toMatchObject({ status: 'failed', error: CLEANUP_SERVER_STOPPED_MESSAGE, progress: { total: 3, done: 3 } })
    const items = await itemsOf(id)
    expect(briefItems(items)).toEqual([
      'drive-e/keep/회의록-녹화.mp4 trash unverified server-stopped',
      'Downloads/대출규정 (1).txt trash not-run server-stopped',
      'work/loan-mono/packages/inner/node_modules purge not-run server-stopped',
    ])
    expect(items[0]?.reasonText).toBe('프로그램이 꺼져 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 있습니다')
    // 원래 자리에 그대로 있는 줄은 다시 고를 수 있습니다.
    const left = await findings()
    expect(['drive-e/keep/회의록-녹화.mp4', 'Downloads/대출규정 (1).txt', 'work/loan-mono/packages/inner/node_modules'].map((rel) => left[rel]?.state)).toEqual(['listed', 'listed', 'listed'])
    expect((await cleanupNow()).run?.cleanupId).toBe(id)
  })

  it('꺼진 사이에 끝을 모르게 된 줄: 사라진 파일은 "확인하지 못함", 일부만 지워진 폴더는 "일부만 지움"으로 닫습니다', async () => {
    const db = services.store.db
    const file = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['Downloads/대출규정 (1).txt'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const dir = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['work/loan-mono/packages/inner/node_modules'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const whole = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['work/barcode-tools/node_modules'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const id = 'dcl_sweepcase' as DiskCleanupId
    const now = services.clock.now()
    const item = (no: number, row: typeof file, way: 'purge' | 'trash', outcome: 'started' | 'pending') => ({
      run_id: id, no, workspace_id: row.workspace_id, seq: row.seq, root_key: row.root_key, root_path: row.root_path, rel_path: row.rel_path, path_key: row.path_key, name: row.name,
      entry_kind: row.entry_kind === 'dir' ? ('dir' as const) : ('file' as const), rule: row.rule, way, size_bytes: row.size_bytes, shared_bytes: row.shared_bytes, file_count: row.file_count, mtime_ms: row.mtime_ms,
      remake: row.remake, repo_name: row.repo_name, outcome, reason: null, detail: null, started_at: outcome === 'started' ? now : null, finished_at: null,
    })
    // 꺼지기 직전의 모습을 지어냅니다: 파일 하나는 사라졌고, 부품 폴더 하나는 안의 파일 하나가 없어졌고, 하나는 그대로입니다(시험 자료).
    renameSync(join(box.downloads, '대출규정 (1).txt'), join(box.downloads, 'kept-elsewhere.txt'))
    renameSync(join(box.work, 'loan-mono', 'packages', 'inner', 'node_modules', 'shelf-kit', 'lib', 'part-0.js'), join(box.work, 'loan-mono', 'packages', 'inner', 'part-0.kept'))
    await services.store.write(async (trx) => {
      const mine = await trx.selectFrom('disk_cleanup_run').selectAll().limit(1).executeTakeFirstOrThrow()
      await trx.insertInto('disk_cleanup_run').values({ ...mine, id, scan_id: scanId as DiskScanId, status: 'running', error: null, planned_json: JSON.stringify({ purge: { count: 2, bytes: 60_000 }, trash: { count: 1, bytes: 2_000 }, total: 3 }), totals_json: null, drives_json: null, started_at: now, finished_at: null }).execute()
      await trx.insertInto('disk_cleanup_item').values([item(0, file, 'trash', 'started'), item(1, dir, 'purge', 'started'), item(2, whole, 'purge', 'started')]).execute()
    })
    const swept = await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}`)
    expect(swept).toMatchObject({ status: 'failed', error: CLEANUP_SERVER_STOPPED_MESSAGE })
    expect(briefItems(await itemsOf(id))).toEqual([
      'Downloads/대출규정 (1).txt trash unverified server-stopped',
      'work/loan-mono/packages/inner/node_modules purge partial server-stopped',
      // 손대기 전 그대로인 폴더는 '차례가 오지 않음'입니다.
      'work/barcode-tools/node_modules purge not-run server-stopped',
    ])
    expect(swept.totals).toMatchObject({ unverified: { count: 1, bytes: 2_000 }, partial: { count: 1, bytes: 30_000 }, notRun: { count: 1, bytes: 30_000 } })
    // 끝을 모르는 줄은 다시 고를 수 없게 되고, 그대로인 줄은 남습니다.
    const broken = await findings('changed')
    expect([broken['Downloads/대출규정 (1).txt']?.state, broken['work/loan-mono/packages/inner/node_modules']?.state]).toEqual(['unverified', 'partial'])
    expect((await findings())['work/barcode-tools/node_modules']?.state).toBe('listed')
    expect((await resultNow()).broken).toBe(2)
    // 한 번 닫은 것은 다시 쓸지 않습니다.
    expect(await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}`)).toEqual(swept)
  })
})

describe('윗선', () => {
  it('바로 지우는 폴더는 한 번에 200개까지입니다 — 나머지는 이번 계획에 담지 않고, 다음에 이어서 합니다', async () => {
    const idle = nowMs - 100 * DAY
    const total = v1.DISK_LIMITS.cleanupMaxPurgeDirs + 3
    for (let at = 0; at < total; at += 1) {
      const repo = join(box.work, 'many', `loan-kit-${String(at).padStart(3, '0')}`)
      put(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
      put(join(repo, 'package.json'), '{ "name": "loan-kit", "private": true }\n', idle)
      put(join(repo, 'package-lock.json'), '{ "lockfileVersion": 3 }\n', idle)
      // 크기를 달리해 큰 것부터 담기는지 봅니다.
      put(join(repo, 'node_modules', 'shelf-kit', 'index.js'), new Uint8Array(100 + at).fill(5), idle)
    }
    rows = await rescan()
    const many = Object.entries(rows).filter(([rel, row]) => rel.startsWith('work/many/') && row.rule === 'parts-dir')
    expect(many.length).toBe(total)
    const before = snapshot(pc.path)
    const plan = await planFor(many.map(([, row]) => row.seq))
    const sizes = Array.from({ length: total }, (_, at) => 100 + at).sort((a, b) => b - a)
    const top = sizes.slice(0, 200).reduce((sum, size) => sum + size, 0)
    const rest = sizes.slice(200).reduce((sum, size) => sum + size, 0)
    expect([plan.picked, plan.purge, plan.purgeLeft, plan.purgeDirs.length, plan.skipped]).toEqual([total, { count: 200, bytes: top }, { count: 3, bytes: rest }, 200, []])
    expect(plan.purgeDirs[0]).toMatchObject({ repoName: `loan-kit-${total - 1}`, name: 'node_modules', bytes: sizes[0], fileCount: 1, remake: 'npm ci' })
    expect(snapshot(pc.path)).toEqual(before)
    // 실행은 계획에 담긴 200개만 합니다(다시 자르지 않습니다).
    const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const state = await waitRun(start.state.cleanupId)
    expect(state).toMatchObject({ status: 'done', progress: { total: 200, done: 200 }, totals: { purged: { count: 200, bytes: top }, skipped: zero } })
    const left = readdirSync(join(box.work, 'many')).filter((name) => existsSync(join(box.work, 'many', name, 'node_modules')))
    expect(left.sort()).toEqual(['loan-kit-000', 'loan-kit-001', 'loan-kit-002'])
    // 지운 것은 node_modules 뿐입니다: 저장소의 다른 파일은 그대로입니다.
    expect(readdirSync(join(box.work, 'many', 'loan-kit-100')).sort()).toEqual(['.git', 'package-lock.json', 'package.json'])
    // 남은 셋은 다음 계획에 담깁니다.
    const next = await planFor(many.map(([, row]) => row.seq))
    expect([next.purge, next.purgeLeft, next.skipped.map((one) => [one.reason, one.count])]).toEqual([{ count: 3, bytes: rest }, zero, [['not-listed', 200]]])
    expect((await resultNow()).removed).toEqual({ count: 200, bytes: top })
  }, 120_000)
})

describe('찾은 뒤에 달라진 자리 · 폴더 안의 것', () => {
  it('휴지통으로 갈 폴더 안에 비밀 값 파일이 있으면 보내지 않습니다. 찾은 뒤 윗폴더가 동기화 폴더가 되면 건너뜁니다', async () => {
    const idle = nowMs - 100 * DAY
    const repo = join(box.work, 'loan-kiosk')
    put(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
    put(join(repo, 'package.json'), '{ "name": "loan-kiosk", "private": true }\n', idle)
    put(join(repo, 'package-lock.json'), '{ "lockfileVersion": 3 }\n', idle)
    put(join(repo, '.gitignore'), 'dist\nnode_modules\n', idle)
    put(join(repo, 'dist', 'app.js'), new Uint8Array(900).fill(6), idle)
    put(join(repo, 'dist', '.env'), 'TOKEN=EXAMPLE\n', idle)
    // 부품 폴더 안의 인증서 꼴 파일은 내려받은 부품의 것입니다 — 다시 만들 수 있어 그대로 지웁니다.
    put(join(repo, 'node_modules', 'shelf-kit', 'index.js'), new Uint8Array(700).fill(6), idle)
    put(join(repo, 'node_modules', 'shelf-kit', 'cert.pem'), 'EXAMPLE\n', idle)
    rows = await rescan()
    expect([rows['work/loan-kiosk/dist']?.rule, rows['work/loan-kiosk/node_modules']?.rule]).toEqual(['build-dir', 'parts-dir'])
    const before = snapshot(pc.path)
    const { state } = await runFor(rows, ['work/loan-kiosk/dist', 'work/loan-kiosk/node_modules'])
    expect(state.status).toBe('done')
    const items = await itemsOf(state.cleanupId)
    expect(briefItems(items)).toEqual(['work/loan-kiosk/dist trash skipped secret', 'work/loan-kiosk/node_modules purge purged'])
    expect(items[0]?.reasonText).toBe('안에 비밀 값 파일로 보이는 것이 있습니다 — .env')
    expect(snapshot(pc.path)).toEqual(without(before, ['work/loan-kiosk/node_modules']))
    expect(readdirSync(join(repo, 'dist')).sort()).toEqual(['.env', 'app.js'])

    // 찾은 뒤에 윗폴더에 동기화 표식이 생겼습니다(시험 자료).
    const target = 'Downloads/~$loan-notice.docx'
    expect(rows[target]?.state).toBe('listed')
    mkdirSync(join(box.downloads, '.stfolder'))
    try {
      const plan = await planFor(seqsOf(rows, [target]))
      expect([plan.trash, plan.skipped.map((one) => [one.reason, one.text])]).toEqual([zero, [['cloud', '동기화 폴더 안입니다']]])
    } finally {
      renameSync(join(box.downloads, '.stfolder'), join(outer.path, 'moved-marker'))
    }
    // 표식이 없어지면 다시 고를 수 있습니다.
    expect((await planFor(seqsOf(rows, [target]))).trash.count).toBe(1)
    expect(existsSync(join(box.downloads, '~$loan-notice.docx'))).toBe(true)
  })
})

describe('뜻밖의 오류 · 받는 중인 폴더', () => {
  const settled = (): number => nowMs - 3 * DAY
  const desk = (): string => join(box.work, 'loan-desk')
  /** 장부에 쓰기가 시험이 정한 때에 던지는 서비스 묶음(그 밖의 것은 진짜 그대로) */
  function flaky(shouldThrow: () => boolean): { made: Services; thrown: () => number } {
    let thrown = 0
    const store = new Proxy(services.store, {
      get(target, prop) {
        if (prop === 'write') {
          return async (fn: Parameters<Services['store']['write']>[0]) => {
            if (shouldThrow()) {
              thrown += 1
              throw new Error('시험이 지어낸 오류: 장부에 쓸 수 없습니다')
            }
            return target.write(fn)
          }
        }
        const value: unknown = Reflect.get(target, prop, target)
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
      },
    })
    return { made: { ...services, store }, thrown: () => thrown }
  }
  async function waitVia(service: Service, id: string): Promise<v1.DiskCleanupState> {
    for (let at = 0; at < 1500; at += 1) {
      const state = await service.cleanup.state(scope, id)
      if (state.status !== 'running') return state
      await sleep(20)
    }
    throw new Error('비우기가 끝나지 않았습니다')
  }
  const rawItems = async (id: string) => services.store.db.selectFrom('disk_cleanup_item').select(['no', 'name', 'outcome', 'reason', 'detail']).where('run_id', '=', id as DiskCleanupId).orderBy('no').execute()

  it('지운 뒤 끝을 적다가 던져도 그 줄이 "하는 중"으로 남지 않습니다 — 적으려던 끝을 다시 적고 비우기를 닫습니다', async () => {
    const repo = desk()
    put(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n', nowMs - 100 * DAY)
    put(join(repo, 'package.json'), '{ "name": "loan-desk", "private": true }\n', nowMs - 100 * DAY)
    put(join(repo, 'package-lock.json'), '{ "lockfileVersion": 3 }\n', nowMs - 100 * DAY)
    put(join(repo, '.gitignore'), 'dist\nnode_modules\n', nowMs - 100 * DAY)
    put(join(repo, 'dist', 'app.js'), new Uint8Array(900).fill(6), nowMs - 100 * DAY)
    put(join(repo, 'node_modules', 'shelf-kit', 'index.js'), new Uint8Array(700).fill(6), nowMs - 100 * DAY)
    put(join(box.downloads, '~$loan-desk-a.docx'), new Uint8Array(162).fill(7), settled())
    put(join(box.downloads, '~$loan-desk-b.docx'), new Uint8Array(200).fill(7), settled())
    put(join(box.downloads, '~$loan-desk-c.docx'), new Uint8Array(162).fill(8), settled())
    put(join(box.downloads, '~$loan-desk-d.docx'), new Uint8Array(162).fill(9), settled())
    put(join(box.downloads, '~$loan-desk-e.docx'), new Uint8Array(162).fill(5), settled())
    rows = await rescan()
    const parts = join(repo, 'node_modules')
    // 부품 폴더가 사라진 뒤의 첫 쓰기(= 그 줄의 끝을 적는 쓰기)가 한 번 던집니다.
    let armed = true
    const broken = flaky(() => armed && !existsSync(parts) && !(armed = false))
    const service = serviceOf({ services: broken.made })
    const plan = await service.cleanup.plan(scope, { scanId, seqs: seqsOf(rows, ['Downloads/~$loan-desk-a.docx', 'work/loan-desk/node_modules']) })
    const start = await service.cleanup.run(scope, bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const state = await waitVia(service, start.state.cleanupId)
    expect(broken.thrown()).toBe(1)
    expect(existsSync(parts)).toBe(false)
    // 프로그램은 꺼지지 않았습니다 — 까닭은 "비우다가 멈췄습니다(…)"이고, 줄은 실제로 한 일 그대로입니다.
    expect(state.status).toBe('failed')
    expect(state.error).toMatch(/^비우다가 멈췄습니다\(/)
    expect(state.error).not.toBe(CLEANUP_SERVER_STOPPED_MESSAGE)
    expect(briefItems(await itemsOf(state.cleanupId))).toEqual(['Downloads/~$loan-desk-a.docx trash trashed', 'work/loan-desk/node_modules purge purged'])
    expect(state.totals).toMatchObject({ purged: { count: 1 }, trashed: { count: 1 }, notRun: zero })
    expect(state.progress).toMatchObject({ total: 2, done: 2 })
    expect(state.drives.length).toBeGreaterThanOrEqual(1)
    // 찾은 줄도 '비움'으로 바뀌어 다시 고를 수 없습니다.
    const left = await findings()
    expect([left['Downloads/~$loan-desk-a.docx'], left['work/loan-desk/node_modules']]).toEqual([undefined, undefined])
    const result = await resultNow()
    expect(result.freeAsOf).toBe('cleanup')
  })

  it('휴지통 부름이 던지면: 시작만 적힌 줄은 디스크를 보고 닫고, 남은 줄은 하지 않습니다(기록에 "하는 중"이 남지 않습니다)', async () => {
    const ownBin = createFakeRecycleBin(pc.path, { holdSend: (item) => (item.path.endsWith('~$loan-desk-b.docx') ? Promise.reject(new Error('시험이 지어낸 오류: 부르다 끊김')) : undefined) })
    const service = serviceOf({ recycleBin: ownBin })
    const plan = await service.cleanup.plan(scope, { scanId, seqs: seqsOf(rows, ['Downloads/~$loan-desk-b.docx', 'Downloads/~$loan-desk-c.docx', 'work/loan-desk/dist']) })
    const start = await service.cleanup.run(scope, bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const state = await waitVia(service, start.state.cleanupId)
    expect(state.status).toBe('failed')
    expect(state.error).toMatch(/^비우다가 멈췄습니다\(/)
    const items = await itemsOf(state.cleanupId)
    expect(briefItems(items)).toEqual([
      'Downloads/~$loan-desk-b.docx trash unverified failed',
      'Downloads/~$loan-desk-c.docx trash not-run halted',
      'work/loan-desk/dist trash not-run halted',
    ])
    expect(items[0]?.reasonText).toBe('비우다가 오류가 나서 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 있습니다')
    expect((await rawItems(state.cleanupId)).filter((row) => row.outcome === 'started' || row.outcome === 'pending')).toEqual([])
    expect(ownBin.moved).toEqual([])
    expect(['~$loan-desk-b.docx', '~$loan-desk-c.docx'].map((name) => existsSync(join(box.downloads, name)))).toEqual([true, true])
    // 그대로 있는 줄은 다시 고를 수 있습니다.
    const left = await findings()
    expect(['Downloads/~$loan-desk-b.docx', 'Downloads/~$loan-desk-c.docx', 'work/loan-desk/dist'].map((rel) => left[rel]?.state)).toEqual(['listed', 'listed', 'listed'])
  })

  it('닫는 쓰기마저 던지면 running 으로 둔 채 자리를 놓고, 다음에 읽을 때 디스크를 보고 같은 까닭으로 닫습니다', async () => {
    const target = join(box.downloads, '~$loan-desk-c.docx')
    let on = true
    const broken = flaky(() => on && !existsSync(target))
    const service = serviceOf({ services: broken.made })
    const plan = await service.cleanup.plan(scope, { scanId, seqs: seqsOf(rows, ['Downloads/~$loan-desk-c.docx', 'work/loan-desk/dist']) })
    const start = await service.cleanup.run(scope, bodyOf(plan))
    if (!start.started) throw new Error('시작하지 못했습니다')
    const id = start.state.cleanupId
    // 끝을 적는 쓰기와 닫는 쓰기가 모두 던질 때까지 기다립니다.
    for (let at = 0; at < 500 && broken.thrown() < 2; at += 1) await sleep(10)
    expect(broken.thrown()).toBe(2)
    await sleep(50)
    expect((await rawItems(id)).map((row) => row.outcome)).toEqual(['started', 'pending'])
    expect((await services.store.db.selectFrom('disk_cleanup_run').select('status').where('id', '=', id as DiskCleanupId).executeTakeFirstOrThrow()).status).toBe('running')
    // 장부가 다시 써지면: 같은 서비스가 읽을 때 쓸어 닫습니다.
    on = false
    const state = await waitVia(service, id)
    expect(state.status).toBe('failed')
    expect(state.error).toMatch(/^비우다가 멈췄습니다\(/)
    const items = await itemsOf(id)
    expect(briefItems(items)).toEqual(['Downloads/~$loan-desk-c.docx trash unverified failed', 'work/loan-desk/dist trash not-run halted'])
    expect(items[0]?.reasonText).toBe('비우다가 오류가 나서 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 없습니다')
    expect((await findings('changed'))['Downloads/~$loan-desk-c.docx']?.state).toBe('unverified')
    expect((await findings())['work/loan-desk/dist']?.state).toBe('listed')
  })

  it('꺼진 사이에 같은 이름의 다른 파일이 된 줄은 "그대로 있다"고 적지 않고, 다시 고를 수 없게 합니다', async () => {
    const db = services.store.db
    const same = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['Downloads/~$loan-desk-d.docx'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const other = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scanId as DiskScanId).where('seq', '=', (rows['Downloads/~$loan-desk-e.docx'] as v1.DiskFinding).seq).executeTakeFirstOrThrow()
    const id = 'dcl_sweepfile' as DiskCleanupId
    const now = services.clock.now()
    const item = (no: number, row: typeof same) => ({
      run_id: id, no, workspace_id: row.workspace_id, seq: row.seq, root_key: row.root_key, root_path: row.root_path, rel_path: row.rel_path, path_key: row.path_key, name: row.name,
      entry_kind: 'file' as const, rule: row.rule, way: 'trash' as const, size_bytes: row.size_bytes, shared_bytes: row.shared_bytes, file_count: row.file_count, mtime_ms: row.mtime_ms,
      remake: row.remake, repo_name: row.repo_name, outcome: 'started' as const, reason: null, detail: null, started_at: now, finished_at: null,
    })
    // 꺼진 사이에 하나는 내용이 바뀌었습니다(시험 자료). 하나는 그대로입니다.
    appendFileSync(join(box.downloads, '~$loan-desk-e.docx'), 'changed while stopped')
    await services.store.write(async (trx) => {
      const mine = await trx.selectFrom('disk_cleanup_run').selectAll().limit(1).executeTakeFirstOrThrow()
      await trx.insertInto('disk_cleanup_run').values({ ...mine, id, scan_id: scanId as DiskScanId, status: 'running', error: null, planned_json: JSON.stringify({ purge: zero, trash: { count: 2, bytes: 324 }, total: 2 }), totals_json: null, drives_json: null, started_at: now, finished_at: null }).execute()
      await trx.insertInto('disk_cleanup_item').values([item(0, same), item(1, other)]).execute()
    })
    const swept = await get<v1.DiskCleanupState>(`/api/v1/disk/cleanup/runs/${id}`)
    expect(swept).toMatchObject({ status: 'failed', error: CLEANUP_SERVER_STOPPED_MESSAGE })
    const items = await itemsOf(id)
    expect(briefItems(items)).toEqual(['Downloads/~$loan-desk-d.docx trash unverified server-stopped', 'Downloads/~$loan-desk-e.docx trash unverified server-stopped'])
    expect(items.map((one) => one.reasonText)).toEqual(['프로그램이 꺼져 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 있습니다', '프로그램이 꺼져 끝났는지 확인하지 못했습니다'])
    expect((await findings())['Downloads/~$loan-desk-d.docx']?.state).toBe('listed')
    expect((await findings())['Downloads/~$loan-desk-e.docx']).toBeUndefined()
    expect((await findings('changed'))['Downloads/~$loan-desk-e.docx']?.state).toBe('unverified')
  })

  it('받기가 끝나지 않은 수집 경로 아래는 item 이 아직 없어도 계획에 들지 않습니다(받은 자료의 원본이 될 것)', async () => {
    rows = await rescan()
    const seed = createSeeder(services.store, scope, services.ids, () => services.clock.now())
    const db = services.store.db
    const picked = ['work/loan-desk/dist', 'Downloads/~$loan-desk-b.docx']
    expect((await planFor(seqsOf(rows, picked))).trash.count).toBe(2)
    // 찾은 뒤에 그 폴더들을 '위치만 기억'으로 넣기 시작했습니다: source 줄만 있고 item 은 아직 없습니다.
    const repoSource = await seed.source({ root_path: desk(), name: '대출 창구 저장소', storage_default: 'referenced' as never })
    const downSource = await seed.source({ root_path: box.downloads, name: '내려받은 것', storage_default: 'referenced' as never })
    expect(await db.selectFrom('item').select('id').where('source_id', 'in', [repoSource.id, downSource.id]).execute()).toEqual([])
    const before = snapshot(pc.path)
    const blocked = await planFor(seqsOf(rows, picked))
    expect([blocked.purge, blocked.trash, blocked.ask]).toEqual([zero, zero, zero])
    expect(blocked.skipped.map((one) => [one.reason, one.count])).toEqual([['received', 2]])
    // 한 번 다 받은 뒤(받는 묶음이 없음)에는 item 으로 판정합니다 — item 이 아닌 것은 다시 고를 수 있습니다.
    await services.store.write(async (trx) => void (await trx.updateTable('source').set({ last_received_at: services.clock.now() }).where('id', 'in', [repoSource.id, downSource.id]).execute()))
    expect((await planFor(seqsOf(rows, picked))).trash.count).toBe(2)
    // 다시 받는 중(또는 받다가 멈춘) 묶음이 있으면 또 막습니다.
    const batch = await seed.batch({ source_id: downSource.id, status: 'receiving', finished_at: null })
    const again = await planFor(seqsOf(rows, picked))
    expect([again.trash.count, again.skipped.map((one) => [one.reason, one.count])]).toEqual([1, [['received', 1]]])
    // 실행의 다시 확인도 같습니다: 계획 뒤에 받기가 시작되면 그 줄은 건너뜁니다.
    await services.store.write(async (trx) => void (await trx.updateTable('batch').set({ status: 'done' }).where('id', '=', batch.id).execute()))
    const plan = await planFor(seqsOf(rows, picked))
    expect(plan.trash.count).toBe(2)
    await services.store.write(async (trx) => void (await trx.updateTable('batch').set({ status: 'scanning' }).where('id', '=', batch.id).execute()))
    const start = await post<v1.DiskCleanupStart>('/api/v1/disk/cleanup/runs', bodyOf(plan))
    expect(start.started).toBe(false)
    expect(snapshot(pc.path)).toEqual(before)
    expect(bin.sent.filter((path) => path.includes('loan-desk'))).toEqual(bin.moved.filter((path) => path.includes('loan-desk')))
    // 뒤의 시험에 남지 않게 지어낸 수집 경로를 뗍니다.
    await services.store.write(async (trx) => {
      await trx.deleteFrom('batch').where('id', '=', batch.id).execute()
      await trx.deleteFrom('source').where('id', 'in', [repoSource.id, downSource.id]).execute()
    })
  })
})
