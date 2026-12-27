/**
 * 디스크 정리의 시간 재기 — 파일을 많이 만든 나무 하나를 "드라이브"로 삼아 「비울 것 찾기」를 돌려 봅니다.
 *
 *     npm run measure:disk -- --files 500000 --dir <운영체제 임시 폴더 아래의 없는(또는 빈) 폴더>
 *     npm run measure:disk -- --files 20000 --dir <…> --keep        끝나도 나무를 남김
 *     npm run measure:disk -- --files 20000 --flat 100000 --dir <…>  폴더 하나에 파일 10만 개를 더함(파일이 아주 많은 폴더 하나에서 막히는 시간을 봅니다)
 *
 * 이 PC의 실제 드라이브는 읽지 않습니다: 환경 변수에 기대지 않고 디스크 서비스의 listDrives 를 바꿔 끼워 --dir 하나만 드라이브로 냅니다.
 * 포트를 열지 않습니다(fastify.inject). 장부는 따로 만든 임시 데이터 폴더에 둡니다.
 *
 * --dir 지키기(이 판에서 디스크를 지우는 코드는 이 스크립트뿐입니다):
 *   · 없거나 빈 폴더일 때만 받습니다. 아니면 바로 끝냅니다.
 *   · 운영체제 임시 폴더(os.tmpdir()) 아래여야 합니다. 드라이브 뿌리 · 사용자 홈 · 프로젝트 폴더와 그 윗폴더는 거절합니다.
 *   · 만들 때 표식 파일(.measure-disk-tree)을 넣습니다. 지울 때는 그 표식이 있는 폴더에서, 자기가 만든 아래 폴더 이름만 지웁니다.
 *
 * 결과는 한 번 잰 값입니다. 다른 일이 함께 돌면 달라집니다. 50만 개는 만드는 데만 몇 분이 걸리고 디스크를 1GB 쯤 씁니다.
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, parse, resolve, sep } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { v1 } from '@ragdb/contract'
import { assembleServices, buildApp, type Services } from '@ragdb/server'

const { values } = parseArgs({ options: { files: { type: 'string', default: '500000' }, flat: { type: 'string', default: '0' }, dir: { type: 'string' }, keep: { type: 'boolean', default: false } } })
const FILES = Number(values.files)
/** 폴더 하나에 몰아 넣는 파일 수(0 이면 만들지 않습니다) */
const FLAT = Number(values.flat)
const MARKER = '.measure-disk-tree'
/** 이 스크립트가 --dir 아래에 만드는 폴더 이름. 지울 때도 이 이름만 지웁니다 */
const MADE = ['work', 'Documents', 'Downloads', 'AppData', 'Pictures'] as const
const DAY = 24 * 60 * 60 * 1000

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const under = (path: string, parent: string): boolean => {
  const a = path.toLowerCase()
  const b = parent.toLowerCase()
  return a !== b && a.startsWith(b.endsWith(sep) ? b : b + sep)
}
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** --dir 이 써도 되는 자리인지 봅니다. 안 되면 바로 끝냅니다. 되면 절대 경로와, 폴더를 이 스크립트가 만들었는지를 돌려줍니다 */
function guardDir(raw: string | undefined): { dir: string; created: boolean } {
  if (raw === undefined || raw.trim() === '') fail('--dir 을 주세요(운영체제 임시 폴더 아래의 없는 폴더나 빈 폴더).')
  if (!Number.isInteger(FILES) || FILES < 1000 || FILES > 2_000_000) fail('--files 는 1000 ~ 2000000 사이의 수여야 합니다.')
  if (!Number.isInteger(FLAT) || FLAT < 0 || FLAT > 190_000) fail('--flat 은 0 ~ 190000 사이의 수여야 합니다(폴더 하나의 이름 윗선 20만 아래).')
  const dir = resolve(raw)
  const temp = realpathSync(tmpdir())
  const project = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  if (parse(dir).root === dir) fail(`드라이브 뿌리는 받지 않습니다: ${dir}`)
  if (!under(dir, temp) && !under(dir, resolve(tmpdir()))) fail(`운영체제 임시 폴더(${temp}) 아래의 폴더만 받습니다: ${dir}`)
  for (const [label, keep] of [['사용자 홈', resolve(homedir())], ['프로젝트 폴더', project]] as const) {
    if (same(dir, keep) || under(keep, dir) || (label === '프로젝트 폴더' && under(dir, keep))) fail(`${label}와 그 윗폴더는 받지 않습니다: ${dir}`)
  }
  if (!existsSync(dir)) {
    // 윗폴더가 링크면 엉뚱한 자리에 만들게 됩니다 — 풀어 본 자리도 임시 폴더 아래여야 합니다.
    const parent = dirname(dir)
    if (!existsSync(parent)) fail(`윗폴더가 없습니다: ${parent}`)
    const realParent = realpathSync(parent)
    if (!same(realParent, temp) && !under(realParent, temp)) fail(`윗폴더가 임시 폴더 밖으로 이어집니다: ${parent}`)
    mkdirSync(dir)
    return { dir, created: true }
  }
  const info = lstatSync(dir)
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`폴더가 아니거나 링크입니다: ${dir}`)
  if (!under(realpathSync(dir), temp)) fail(`임시 폴더 밖으로 이어지는 폴더입니다: ${dir}`)
  if (readdirSync(dir).length > 0) fail(`빈 폴더가 아닙니다(없는 폴더나 빈 폴더만 받습니다): ${dir}`)
  return { dir, created: false }
}

/** 표식이 있는 폴더에서, 이 스크립트가 만든 아래 폴더 이름만 지웁니다 */
function removeTree(dir: string, created: boolean): void {
  if (!existsSync(join(dir, MARKER))) {
    console.log(`표식(${MARKER})이 없어 지우지 않았습니다: ${dir}`)
    return
  }
  for (const name of MADE) rmSync(join(dir, name), { recursive: true, force: true })
  rmSync(join(dir, MARKER), { force: true })
  // 폴더 자신은 이 스크립트가 만들었고 비었을 때만 지웁니다(비지 않았으면 그대로 둡니다).
  if (created && readdirSync(dir).length === 0) rmdirSync(dir)
}

interface TreeCounts {
  files: number
  bytes: number
  repos: number
}

/** 나무 만들기. 파일은 대부분 1~200바이트입니다. 이름은 지어낸 도서관 대출 업무 자료입니다 */
function buildTree(dir: string, nowMs: number): TreeCounts {
  const scale = FILES / 500_000
  const counts: TreeCounts = { files: 0, bytes: 0, repos: 0 }
  const old = new Date(nowMs - 200 * DAY)
  const put = (path: string, data: string | Uint8Array, aged = false): void => {
    writeFileSync(path, data)
    if (aged) utimesSync(path, old, old)
    counts.files += 1
    counts.bytes += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength
  }
  const small = (at: number): string => 'x'.repeat(1 + (at % 200))
  writeFileSync(join(dir, MARKER), 'measure-disk 가 만든 나무입니다.\n')

  // 저장소: 저마다 node_modules 에 파일 1,200개 · 잠금 파일 · .git (모두 36만).
  const repos = Math.max(1, Math.round(300 * scale))
  for (let r = 0; r < repos; r += 1) {
    const repo = join(dir, 'work', `loan-app-${String(r).padStart(3, '0')}`)
    mkdirSync(join(repo, '.git'), { recursive: true })
    put(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n', true)
    put(join(repo, 'package.json'), '{"name":"loan-app"}\n', true)
    put(join(repo, 'package-lock.json'), '{"lockfileVersion":3}\n', true)
    put(join(repo, '.gitignore'), 'node_modules\n', true)
    for (let p = 0; p < 12; p += 1) {
      const pack = join(repo, 'node_modules', `loan-part-${p}`)
      mkdirSync(pack, { recursive: true })
      for (let f = 0; f < 100; f += 1) put(join(pack, `m${f}.js`), small(r + p + f))
    }
    counts.repos += 1
  }

  // 흩어진 문서: 깊이 6, 폴더마다 200개. 크기가 같은 짝과 2MB 짜리 똑같은 파일을 섞습니다.
  const docs = Math.max(200, Math.round(20_000 * scale))
  const samePairs = Math.round(2_000 * scale)
  const bigPairs = Math.max(1, Math.round(200 * scale))
  let made = 0
  let folder = 0
  while (made < docs) {
    const segs = ['Documents', '대출', `연도-${folder % 7}`, `분기-${folder % 4}`, `묶음-${folder % 5}`, `철-${folder}`]
    const at = join(dir, ...segs)
    mkdirSync(at, { recursive: true })
    for (let f = 0; f < 200 && made < docs; f += 1) {
      // 크기는 같고 내용은 다른 짝(머리를 읽어 갈라야 합니다).
      if (made < samePairs * 2) put(join(at, `연체통계-${made}.txt`), `${String(made).padStart(8, '0')}${'y'.repeat(1_500)}`, true)
      else put(join(at, `대출기록-${made}.txt`), small(made), true)
      made += 1
    }
    folder += 1
  }
  const big = new Uint8Array(2 * 1024 * 1024)
  for (let b = 0; b < bigPairs; b += 1) {
    big.fill(b % 251)
    big[0] = b & 0xff
    big[1] = (b >> 8) & 0xff
    const one = join(dir, 'Documents', '교육영상', `묶음-${b % 10}`)
    const two = join(dir, 'Documents', '보관', `묶음-${b % 10}`)
    mkdirSync(one, { recursive: true })
    mkdirSync(two, { recursive: true })
    put(join(one, `장서점검-${b}.mp4`), big, true)
    put(join(two, `장서점검-${b}.mp4`), big, true)
  }

  // 다운로드: 규칙에 걸리는 파일(오래된 .tmp · 받다 만 파일)을 규칙마다의 윗선을 넘게.
  const downloads = Math.max(100, Math.round(100_000 * scale))
  mkdirSync(join(dir, 'Downloads'), { recursive: true })
  for (let d = 0; d < downloads; d += 1) {
    const sub = join(dir, 'Downloads', `받은것-${Math.floor(d / 1000)}`)
    if (d % 1000 === 0) mkdirSync(sub, { recursive: true })
    put(join(sub, d % 2 === 0 ? `loan-cache-${d}.tmp` : `loan-export-${d}.csv.crdownload`), small(d), true)
  }

  // 프로그램이 자료를 두는 꼴의 폴더(크기만 잽니다).
  const appData = Math.max(100, Math.round(20_000 * scale))
  for (let a = 0; a < appData; a += 1) {
    const sub = join(dir, 'AppData', 'Local', 'loan-cache', `shard-${Math.floor(a / 500)}`)
    if (a % 500 === 0) mkdirSync(sub, { recursive: true })
    put(join(sub, `blob-${a}.bin`), small(a))
  }

  // 파일이 아주 많은 폴더 하나(사진 · 기록 묶음의 꼴). 판정하는 고리가 이 폴더 하나에서 이벤트 루프를 얼마나 붙잡는지 봅니다.
  if (FLAT > 0) {
    const flat = join(dir, 'Pictures', '장서사진')
    mkdirSync(flat, { recursive: true })
    for (let f = 0; f < FLAT; f += 1) put(join(flat, `장서사진-${String(f).padStart(6, '0')}.jpg`), small(f), true)
  }
  return counts
}

const ms = (value: number): string => `${value.toFixed(0)}ms`
const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(0)}MB`
const median = (list: number[]): number => (list.length === 0 ? 0 : ([...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] as number))
const worst = (list: number[]): number => list.reduce((top, value) => Math.max(top, value), 0)

interface RunReport {
  state: v1.DiskScanState
  totalMs: number
  steps: Array<{ step: string; ms: number }>
  /** 이벤트 루프가 가장 오래 막힌 시간: saving 앞 / saving */
  blockMs: { before: number; saving: number }
  peakRss: number
  overview: number[]
  poll: number[]
  /** 도는 동안 다른 파일 읽기(lstat 한 번)가 답하는 데 걸린 시간 — Node 의 파일 일꾼이 훑기에 다 붙잡히지 않는지 봅니다 */
  otherFs: number[]
}

async function runScan(app: Awaited<ReturnType<typeof buildApp>>): Promise<RunReport> {
  const loop = monitorEventLoopDelay({ resolution: 10 })
  const call = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ value: T; took: number }> => {
    const at = performance.now()
    const response = await app.inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
    if (response.statusCode !== 200) throw new Error(`${method} ${url} 가 ${response.statusCode} 을 냈습니다: ${response.body.slice(0, 300)}`)
    return { value: response.json() as T, took: performance.now() - at }
  }
  const started = performance.now()
  loop.enable()
  const first = (await call<v1.DiskScanState>('POST', '/api/v1/disk/scans', { drives: ['drv_box'] })).value
  const report: RunReport = { state: first, totalMs: 0, steps: [], blockMs: { before: 0, saving: 0 }, peakRss: process.memoryUsage().rss, overview: [], poll: [], otherFs: [] }
  let step = first.step
  let stepAt = started
  let lastRss = 0
  for (;;) {
    await sleep(100)
    const now = performance.now()
    if (now - lastRss >= 500) {
      report.peakRss = Math.max(report.peakRss, process.memoryUsage().rss)
      lastRss = now
    }
    const state = await call<v1.DiskScanState>('GET', `/api/v1/disk/scans/${first.scanId}`)
    report.poll.push(state.took)
    report.overview.push((await call<v1.DiskOverview>('GET', '/api/v1/disk')).took)
    // 훑기와 상관없는 파일 읽기 하나(장부 폴더의 lstat): 화면 파일 내주기 · 넣기가 기다리게 될 시간의 어림입니다.
    const fsAt = performance.now()
    await lstat(home)
    report.otherFs.push(performance.now() - fsAt)
    if (state.value.step !== step || state.value.status !== 'running') {
      report.steps.push({ step, ms: performance.now() - stepAt })
      if (state.value.step === 'saving' && step !== 'saving') {
        report.blockMs.before = loop.max / 1e6
        loop.reset()
      }
      step = state.value.step
      stepAt = performance.now()
    }
    if (state.value.status !== 'running') {
      report.state = state.value
      break
    }
  }
  loop.disable()
  if (report.steps.some((one) => one.step === 'saving')) report.blockMs.saving = loop.max / 1e6
  else report.blockMs.before = Math.max(report.blockMs.before, loop.max / 1e6)
  report.totalMs = performance.now() - started
  report.peakRss = Math.max(report.peakRss, process.memoryUsage().rss)
  return report
}

function printRun(title: string, run: RunReport, rssBefore: number): void {
  const stats = run.state.stats
  console.log(`\n── ${title}: ${run.state.status}${run.state.error === null ? '' : ` (${run.state.error})`} · ${(run.totalMs / 1000).toFixed(1)}초`)
  console.log(`  걸음마다: ${run.steps.map((one) => `${one.step} ${(one.ms / 1000).toFixed(1)}초`).join(' · ')} (0.1초마다 물어 본 값이라 그만큼 어긋납니다)`)
  if (stats !== null) {
    const walking = run.steps.filter((one) => one.step === 'walking').reduce((sum, one) => sum + one.ms, 0)
    console.log(`  항목 ${stats.entries}개 · 훑기 초당 ${walking > 0 ? Math.round(stats.entries / (walking / 1000)) : 0}개 · 저장소 ${stats.repos}개 · 윗선에 닿음 ${stats.truncated ? `예(${stats.stoppedBy ?? '저장소 윗선'})` : '아니오'} · 밀려난 줄 ${stats.overflow.count}개`)
  }
  console.log(`  이벤트 루프가 가장 오래 막힌 시간: 적기 앞 ${ms(run.blockMs.before)} · 적는 동안 ${ms(run.blockMs.saving)} (보려는 값 200ms 아래)`)
  console.log(`  도는 동안 조회: GET /disk 가운데값 ${ms(median(run.overview))} · 가장 느린 값 ${ms(worst(run.overview))} / GET /disk/scans/:id 가운데값 ${ms(median(run.poll))} · 가장 느린 값 ${ms(worst(run.poll))} (보려는 값 300ms 아래)`)
  console.log(`  도는 동안 다른 파일 읽기(lstat 한 번): 가운데값 ${run.otherFs.length === 0 ? '-' : `${median(run.otherFs).toFixed(1)}ms`} · 가장 느린 값 ${run.otherFs.length === 0 ? '-' : `${worst(run.otherFs).toFixed(1)}ms`} (${run.otherFs.length}번)`)
  console.log(`  가장 높았던 RSS ${mb(run.peakRss)} · 늘어난 양 ${mb(Math.max(0, run.peakRss - rssBefore))} (보려는 값 400MB 아래)`)
}

const guarded = guardDir(values.dir)
const home = mkdtempSync(join(tmpdir(), 'ragdb-measure-disk-'))
let services: Services | null = null
try {
  const nowMs = Date.now()
  console.log(`디스크 정리 재기: 파일 약 ${FILES}개${FLAT > 0 ? ` + 한 폴더에 ${FLAT}개` : ''} — 나무 ${guarded.dir} · 장부 ${home}`)
  let at = performance.now()
  const tree = buildTree(guarded.dir, nowMs)
  console.log(`나무 만들기: ${((performance.now() - at) / 1000).toFixed(1)}초 (파일 ${tree.files}개 · ${mb(tree.bytes)} · 저장소 ${tree.repos}개)`)

  services = await assembleServices({ env: { RAGDB_HOME: join(home, 'home') }, init: true })
  // 드라이브는 --dir 하나뿐입니다(실제 드라이브는 읽지 않습니다). 홈도 그 폴더입니다. 환경 변수(임시 폴더 따위)는 보지 않게 빈 것을 줍니다.
  const drive = { id: 'drv_box', label: 'measure', path: guarded.dir, kind: 'local' as const, target: null, freeBytes: null, totalBytes: null }
  const app = await buildApp(services, { disk: { listDrives: async () => [drive], homeDir: guarded.dir, env: {} } })
  try {
    const rssBefore = process.memoryUsage().rss
    const first = await runScan(app)
    printRun('첫 찾기', first, rssBefore)

    // 끝난 뒤: 줄이 찬 장부에서 GET /disk.
    const after: number[] = []
    for (let turn = 0; turn < 7; turn += 1) {
      at = performance.now()
      const response = await app.inject({ method: 'GET', url: '/api/v1/disk' })
      if (response.statusCode !== 200) throw new Error(`GET /api/v1/disk 가 ${response.statusCode} 을 냈습니다`)
      after.push(performance.now() - at)
    }
    const findings = Number((await services.store.db.selectFrom('disk_finding').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    const sizes = Number((await services.store.db.selectFrom('disk_size_row').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    console.log(`\n── 끝난 뒤의 장부: 찾은 줄 ${findings}개 · 크기 줄 ${sizes}개 — GET /disk 가운데값 ${ms(median(after))} · 가장 느린 값 ${ms(worst(after))}`)

    // 한 번 더: 옛 줄을 나눠 지우는 동안의 막힘.
    const second = await runScan(app)
    printRun('한 번 더 찾기(옛 줄을 지움)', second, rssBefore)
    console.log('\n한 번 잰 값입니다. 다른 일이 함께 돌면 달라집니다.')
  } finally {
    await app.close()
  }
} finally {
  await services?.close()
  rmSync(home, { recursive: true, force: true })
  if (values.keep === true) console.log(`나무를 남겼습니다(--keep): ${guarded.dir}`)
  else removeTree(guarded.dir, guarded.created)
}
