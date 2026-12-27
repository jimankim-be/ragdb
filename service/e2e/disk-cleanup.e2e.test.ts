/**
 * 끝에서 끝까지(서버): 디스크 정리 — 찾기 → 지우기 켜기 → 비우기 전 확인(계획) → 비우기 → 정리 기록.
 *
 * 포트를 열지 않습니다(fastify.inject). 자료는 임시 폴더에 만든 가상의 '이 PC'이고 시험용 울타리(RAGDB_SURVEY_SANDBOX)로 그 안만 훑고 그 안만 지웁니다.
 * 휴지통은 가짜(testkit 의 createFakeRecycleBin)입니다 — 다른 프로그램을 띄우지 않고 진짜 휴지통에 아무것도 보내지 않습니다.
 * 이 PC의 실제 드라이브는 훑지 않고, 실제 파일은 하나도 지우지 않습니다. 답은 모두 약속(@ragdb/contract)의 꼴로 읽어 봅니다.
 */
import { existsSync, readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import { assembleServices, buildApp, type Services } from '@ragdb/server'
import { createDiskSandbox, createFakeRecycleBin, createFencedServer, createTempDir, createTempHome, type DiskSandbox, type FakeRecycleBin, type FencedServer, type TempDir, type TempHome } from '@ragdb/testkit'

const CAPS = { dupMinBytes: 1_000, bigFileBytes: 500_000, oldMinBytes: 10_000, folderMinBytes: 100_000 }
let temp: TempHome
let pc: TempDir
let outer: TempDir
let box: DiskSandbox
let bin: FakeRecycleBin
let server: FencedServer<Services, FastifyInstance>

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

beforeAll(async () => {
  temp = await createTempHome('ragdb-e2e-cleanup-')
  pc = createTempDir('ragdb-e2e-cleanup-pc-')
  outer = createTempDir('ragdb-e2e-cleanup-out-')
  box = createDiskSandbox(pc.path, { nowMs: Date.now(), outside: outer.path })
  bin = createFakeRecycleBin(pc.path)
  server = await createFencedServer({
    fence: pc.path,
    assemble: () => assembleServices({ env: temp.env, init: true }),
    build: (made) => buildApp(made, { disk: { caps: CAPS, recycleBin: bin } }),
  })
}, 120_000)

afterAll(async () => {
  await server?.close()
  // 가짜 휴지통 폴더(울타리 옆에 이 시험이 만든 것)를 임시 폴더 안으로 옮겨 함께 치웁니다.
  if (bin !== undefined && existsSync(bin.binDir)) renameSync(bin.binDir, join(outer.path, 'fake-bin'))
  pc.cleanup()
  outer.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, status = 200): Promise<T> {
  const response = await server.app.inject({ method, url, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) }) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

describe('디스크 정리: 찾고 → 확인하고 → 비우고 → 기록을 봅니다', () => {
  it('확실한 부품 폴더는 바로 지우고 나머지는 휴지통으로 보내며, 고르지 않은 것과 울타리 밖은 그대로입니다', async () => {
    // 1. 찾기
    const started = await call<v1.DiskScanState>('POST', '/api/v1/disk/scans', { drives: ['drv_box', 'drv_e'] })
    let scan = started
    for (let at = 0; at < 1500 && scan.status === 'running'; at += 1) {
      await sleep(20)
      scan = await call<v1.DiskScanState>('GET', `/api/v1/disk/scans/${started.scanId}`)
    }
    expect([scan.status, scan.step]).toEqual(['done', 'saving'])
    const overview = v1.DiskOverview.parse(await call('GET', '/api/v1/disk'))
    expect(overview.cleanup).toEqual({ enabled: false, enabledAt: null, run: null })
    expect(overview.result?.freeAsOf).toBe('scan')
    const rowsOf = async (rule: string): Promise<v1.DiskFinding[]> => v1.DiskFindingsResponse.parse(await call('GET', `/api/v1/disk/findings?rule=${rule}&state=listed&pageSize=200`)).rows
    const parts = await rowsOf('parts-dir')
    const installers = await rowsOf('installer')
    const builds = await rowsOf('build-dir')
    const asks = await rowsOf('archive-extracted')
    expect([parts.length, installers.length, builds.length, asks.length]).toEqual([4, 2, 2, 1])
    const picked = [...parts, ...installers, ...builds, ...asks]
    const body = { scanId: started.scanId, seqs: picked.map((row) => row.seq) }

    // 2. 켜기 전에는 계획도 세울 수 없습니다. 켠 값은 서버가 기억합니다.
    await call('POST', '/api/v1/disk/cleanup/plans', body, 409)
    expect(v1.DiskCleanupInfo.parse(await call('POST', '/api/v1/disk/cleanup/setting', { enabled: true })).enabled).toBe(true)

    // 3. 비우기 전 확인: 개수 · 크기 · 되돌리는 법(다시 만드는 명령). 아무것도 바뀌지 않습니다.
    const before = snapshot(pc.path)
    const outside = snapshot(outer.path)
    const plan = v1.DiskCleanupPlan.parse(await call('POST', '/api/v1/disk/cleanup/plans', body))
    expect([plan.picked, plan.purge, plan.trash, plan.ask]).toEqual([9, { count: 4, bytes: 111_000 }, { count: 4, bytes: 306_000 }, { count: 1, bytes: 50_000 }])
    expect(plan.purgeDirs.every((dir) => v1.DISK_PURGE_DIR_NAMES.includes(dir.name) && dir.remake !== '')).toBe(true)
    expect(snapshot(pc.path)).toEqual(before)

    // 4. 비우기: 확인 장에서 본 숫자를 그대로 보냅니다('물어봐야 함'은 체크하지 않음).
    const start = v1.DiskCleanupStart.parse(await call('POST', '/api/v1/disk/cleanup/runs', { planId: plan.planId, includeAsk: false, purge: plan.purge, trash: plan.trash }))
    if (!start.started) throw new Error(`시작하지 못했습니다: ${start.why}`)
    let state = start.state
    for (let at = 0; at < 1500 && state.status === 'running'; at += 1) {
      await sleep(20)
      state = v1.DiskCleanupState.parse(await call('GET', `/api/v1/disk/cleanup/runs/${state.cleanupId}`))
    }
    expect(state).toMatchObject({ status: 'done', error: null, progress: { total: 8, done: 8 } })
    expect(state.totals).toMatchObject({ purged: plan.purge, trashed: plan.trash, skipped: { count: 0, bytes: 0 }, failed: { count: 0, bytes: 0 }, unverified: { count: 0, bytes: 0 } })

    // 5. 디스크: 고른 여덟 자리만 없어졌습니다. '물어봐야 함' · 고르지 않은 것 · 울타리 밖(접합점 너머 포함)은 그대로입니다.
    const relOf = (path: string): string => path.slice(pc.path.length + 1).replace(/\\/g, '/')
    const gone = [...parts, ...installers, ...builds].map((row) => relOf(row.path))
    const want = Object.fromEntries(Object.entries(before).filter(([key]) => !gone.some((rel) => key === rel || key === `${rel}/` || key.startsWith(`${rel}/`))))
    expect(snapshot(pc.path)).toEqual(want)
    expect(snapshot(outer.path)).toEqual(outside)
    expect(existsSync(asks[0]?.path as string)).toBe(true)
    if (box.junctions) expect(existsSync(join(outer.path, 'mods', 'outer-kit', 'big.js'))).toBe(true)
    // 휴지통 길로 간 것만 가짜 휴지통에 있습니다(바로 지운 폴더는 없습니다).
    expect(bin.moved.map(relOf).sort()).toEqual([...installers, ...builds].map((row) => relOf(row.path)).sort())
    expect(readdirSync(bin.binDir)).toHaveLength(4)

    // 6. 정리 기록: 무엇을 · 언제 · 어느 길로.
    const log = v1.DiskCleanupLogResponse.parse(await call('GET', '/api/v1/disk/cleanup/runs'))
    expect([log.total, log.runs[0]?.cleanupId, log.runs[0]?.mine]).toEqual([1, state.cleanupId, true])
    const items = v1.DiskCleanupItemsResponse.parse(await call('GET', `/api/v1/disk/cleanup/runs/${state.cleanupId}/items`))
    expect(items.total).toBe(8)
    expect(items.rows.map((row) => `${row.way}/${row.outcome}`)).toEqual([...Array.from({ length: 4 }, () => 'trash/trashed'), ...Array.from({ length: 4 }, () => 'purge/purged')])
    expect(items.rows.every((row) => row.at !== null && row.path.startsWith(pc.path))).toBe(true)
    expect(items.rows.filter((row) => row.way === 'purge').every((row) => row.remake !== null && row.repoName !== null)).toBe(true)

    // 7. 결과: 비운 것이 따로 세어지고, 남은 공간을 다시 잰 때가 바뀝니다.
    const after = v1.DiskOverview.parse(await call('GET', '/api/v1/disk'))
    expect(after.result?.removed).toEqual({ count: 8, bytes: plan.purge.bytes + plan.trash.bytes })
    expect([after.result?.changed, after.result?.broken, after.result?.freeAsOf]).toEqual([0, 0, 'cleanup'])
    expect(after.cleanup.run?.cleanupId).toBe(state.cleanupId)
    expect(v1.DiskFindingsResponse.parse(await call('GET', '/api/v1/disk/findings?rule=parts-dir&state=removed')).rows.map((row) => row.state)).toEqual(['removed', 'removed', 'removed', 'removed'])
  }, 120_000)
})
