import { http, HttpResponse, type RequestHandler } from 'msw'
import {
  DISK_LIMITS,
  DISK_RULE_INFO,
  type CleanupItemsShow,
  type DiskCleanupInfo,
  type DiskCleanupItem,
  type DiskCleanupItemsResponse,
  type DiskCleanupLogResponse,
  type DiskCleanupPlan,
  type DiskCleanupRunBody,
  type DiskCleanupStart,
  type DiskCleanupState,
  type DiskCleanupTotals,
  type DiskCodeRepo,
  type DiskCodeResponse,
  type DiskDrive,
  type DiskDupGroup,
  type DiskDupsResponse,
  type DiskFinding,
  type DiskFindingsResponse,
  type DiskGroup,
  type DiskOverview,
  type DiskResult,
  type DiskRule,
  type DiskRuleLine,
  type DiskScanState,
  type DiskScanStats,
  type DiskScannedDrive,
  type DiskSizeRow,
  type DiskSizeTab,
  type DiskSizesResponse,
  type DiskUntouched,
} from '../api/disk'
import { apiAt, quietServer } from './render'

/**
 * 「디스크 정리」 화면 시험의 가짜 응답.
 * 값은 모두 지은 것이다(가상 업무 '도서관 대출 관리'. 이 PC의 실제 드라이브 · 폴더 · 파일 이름이 아니다).
 * 드라이브는 넷이다: C: · E:(이 PC에 붙은 것 — 고를 수 있다), Z:(네트워크), S:(다른 폴더의 별명) — 뒤의 둘은 훑지 않는다.
 * 맞음을 지킨다: 합 = 확실 + 아마 + 물어봐야 함 = 묶음 넷의 합 = 39.3GB.
 */

export const SCAN_ID = 'dsk_01example'
export const NEW_SCAN_ID = 'dsk_02example'
export const DRV_C = 'drv_c'
export const DRV_E = 'drv_e'
export const DRV_Z = 'drv_z'
export const DRV_S = 'drv_s'
const ROOT = 'C:\\sandbox'
const GB = 1_000_000_000
const MB = 1_000_000

/** 지금부터 n일 앞의 시각(화면이 "살펴본 지 N일"을 제 시계로 세므로 시험 자료도 지금을 기준으로 짓는다) */
export function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString()
}

export function drive(over: Partial<DiskDrive> = {}): DiskDrive {
  return { id: DRV_C, label: 'C:', path: 'C:\\', kind: 'local', target: null, selected: true, freeBytes: 41 * GB, totalBytes: 512 * GB, ...over }
}

/** 지금 보이는 드라이브 — 글자 차례 */
export function drives(): DiskDrive[] {
  return [
    drive(),
    drive({ id: DRV_E, label: 'E:', path: 'E:\\', freeBytes: 200 * GB, totalBytes: 1000 * GB }),
    drive({ id: DRV_S, label: 'S:', path: 'S:\\', kind: 'alias', target: 'C:\\sandbox\\shelf', selected: false, freeBytes: null, totalBytes: null }),
    drive({ id: DRV_Z, label: 'Z:', path: 'Z:\\', kind: 'network', selected: false, freeBytes: null, totalBytes: null }),
  ]
}

/** 끝난 찾기가 훑은 드라이브 */
export function scannedDrive(over: Partial<DiskScannedDrive> = {}): DiskScannedDrive {
  return {
    id: DRV_C,
    label: 'C:',
    path: 'C:\\',
    entries: 1_200_000,
    files: 1_050_000,
    bytes: 380 * GB,
    found: { count: 250, bytes: Math.round(30.1 * GB) },
    removed: { count: 0, bytes: 0 },
    unreadable: 0,
    truncated: false,
    interrupted: false,
    walk: 'full',
    freeBytes: 41 * GB,
    totalBytes: 512 * GB,
    otherBytes: 91 * GB,
    present: true,
    ...over,
  }
}

export function scannedDrives(): DiskScannedDrive[] {
  return [
    scannedDrive(),
    scannedDrive({
      id: DRV_E,
      label: 'E:',
      path: 'E:\\',
      entries: 300_000,
      files: 280_000,
      bytes: 700 * GB,
      found: { count: 28, bytes: Math.round(9.2 * GB) },
      freeBytes: 200 * GB,
      totalBytes: 1000 * GB,
      otherBytes: 100 * GB,
    }),
  ]
}

export function untouched(over: Partial<DiskUntouched> = {}): DiskUntouched {
  return {
    notEntered: 3,
    notEnteredTop: [
      { path: 'C:\\Windows', area: 'system' },
      { path: 'C:\\Program Files', area: 'system' },
      { path: 'C:\\sandbox\\ragdb-home', area: 'own-data' },
    ],
    sizedOnly: { count: 4, bytes: 52 * GB },
    programDirs: 0,
    otherUsers: 0,
    links: 0,
    ...over,
  }
}

export function stats(over: Partial<DiskScanStats> = {}): DiskScanStats {
  return {
    elapsedMs: 192_000,
    entries: 1_500_000,
    files: 1_330_000,
    unreadable: 0,
    vanished: 0,
    changed: 0,
    links: 0,
    truncated: false,
    stoppedBy: null,
    stoppedAt: null,
    overflow: { count: 0, bytes: 0 },
    leftoverElsewhere: { count: 0, bytes: 0 },
    hugeDirs: 0,
    dupSkippedGroups: 0,
    dupFloorBytes: 1_000_000,
    repos: 9,
    idleRepos: 8,
    idleReposWithDirs: 7,
    recentRepos: 1,
    partialRepos: 0,
    ...over,
  }
}

/** 규칙별 합 — [개수, 바이트] */
const LINES: Record<DiskRule, [number, number]> = {
  'parts-dir': [14, 21.4 * GB],
  'parts-dir-unsure': [3, 1.5 * GB],
  'build-dir': [9, 3.6 * GB],
  'build-dir-unsure': [2, 0.4 * GB],
  installer: [41, 5.9 * GB],
  'dup-copy': [38, 1.2 * GB],
  'dup-elsewhere': [17, 2.4 * GB],
  'archive-extracted': [5, 0.5 * GB],
  'partial-download': [6, 2.1 * GB],
  'temp-file': [23, 0.3 * GB],
  'empty-file': [120, 0],
}

function line(rule: DiskRule): DiskRuleLine {
  const [count, bytes] = LINES[rule]
  return { rule, confidence: DISK_RULE_INFO[rule].confidence, count, bytes: Math.round(bytes), removed: 0, changed: 0 }
}

function groupLine(group: DiskGroup, rules: DiskRule[]): DiskResult['groups'][number] {
  const lines = rules.map(line).sort((a, b) => b.bytes - a.bytes)
  return { group, count: lines.reduce((n, one) => n + one.count, 0), bytes: lines.reduce((n, one) => n + one.bytes, 0), rules: lines }
}

export function result(over: Partial<DiskResult> = {}): DiskResult {
  const groups = [
    groupLine('remake', ['parts-dir', 'parts-dir-unsure', 'build-dir', 'build-dir-unsure']),
    groupLine('redownload', ['installer']),
    groupLine('duplicate', ['dup-copy', 'dup-elsewhere', 'archive-extracted']),
    groupLine('leftover', ['partial-download', 'temp-file', 'empty-file']),
  ]
  const lines = groups.flatMap((group) => group.rules)
  const sumOf = (confidence: string) => {
    const mine = lines.filter((one) => one.confidence === confidence)
    return { count: mine.reduce((n, one) => n + one.count, 0), bytes: mine.reduce((n, one) => n + one.bytes, 0) }
  }
  return {
    scanId: SCAN_ID,
    finishedAt: daysAgo(0.5),
    totals: { sure: sumOf('sure'), likely: sumOf('likely'), ask: sumOf('ask') },
    all: { count: lines.reduce((n, one) => n + one.count, 0), bytes: lines.reduce((n, one) => n + one.bytes, 0) },
    groups,
    held: { repos: 1, dirs: 1, bytes: Math.round(1.8 * GB) },
    heldCloud: { count: 0, bytes: 0 },
    sharedBytes: 0,
    dismissed: 0,
    removed: { count: 0, bytes: 0 },
    changed: 0,
    broken: 0,
    freeAsOf: 'scan',
    unjudged: {
      big: { count: 12, bytes: Math.round(8.2 * GB) },
      old: { count: 310, bytes: Math.round(4.1 * GB) },
      shots: { count: 96, bytes: 220 * MB },
    },
    receivedSince: false,
    drives: scannedDrives(),
    untouched: untouched(),
    stats: stats(),
    ...over,
  }
}

export function scan(over: Partial<DiskScanState> = {}): DiskScanState {
  return {
    scanId: SCAN_ID,
    status: 'done',
    step: 'saving',
    progress: {
      drivesDone: 2,
      drivesTotal: 2,
      driveId: null,
      drive: null,
      driveScannedBytes: 0,
      doneDrives: [
        { label: 'C:', entries: 1_200_000, foundBytes: Math.round(30.1 * GB) },
        { label: 'E:', entries: 300_000, foundBytes: Math.round(9.2 * GB) },
      ],
      current: null,
      entries: 1_500_000,
      files: 1_330_000,
      scannedBytes: 1080 * GB,
      foundBytes: Math.round(39.3 * GB),
      repos: 9,
      compared: 64,
      candidates: 64,
    },
    error: null,
    startedAt: daysAgo(0.6),
    finishedAt: daysAgo(0.5),
    stats: stats(),
    ...over,
  }
}

export function runningScan(step: DiskScanState['step'], scanId = NEW_SCAN_ID): DiskScanState {
  return scan({
    scanId,
    status: 'running',
    step,
    // 둘째 드라이브(E:)를 훑는 중 — 첫째(C:)는 끝났다
    progress: {
      drivesDone: 1,
      drivesTotal: 2,
      driveId: DRV_E,
      drive: 'E:',
      driveScannedBytes: 120 * GB,
      doneDrives: [{ label: 'C:', entries: 1_200_000, foundBytes: Math.round(30.1 * GB) }],
      current: 'work\\reader-app\\src',
      entries: 1_261_200,
      files: 1_100_000,
      scannedBytes: 500 * GB,
      foundBytes: Math.round(31.5 * GB),
      repos: 3,
      compared: 12,
      candidates: 64,
    },
    finishedAt: null,
    stats: null,
  })
}

/** 지우기를 켠 값. 처음에는 꺼져 있다 */
export function cleanupInfo(over: Partial<DiskCleanupInfo> = {}): DiskCleanupInfo {
  return { enabled: false, enabledAt: null, run: null, ...over }
}

/** 끝난 찾기가 있는 첫 화면의 값(지우기는 꺼져 있다) */
export function overview(over: Partial<DiskOverview> = {}): DiskOverview {
  return { drives: drives(), scan: scan(), result: result(), limits: DISK_LIMITS, cleanup: cleanupInfo(), ...over }
}

/** 지우기를 켜 둔 첫 화면의 값 */
export function overviewOn(over: Partial<DiskOverview> = {}): DiskOverview {
  return overview({ cleanup: cleanupInfo({ enabled: true, enabledAt: daysAgo(3) }), ...over })
}

/** 아직 찾아보지 않음 — 드라이브는 보인다 */
export function readyOverview(over: Partial<DiskOverview> = {}): DiskOverview {
  return overview({ scan: null, result: null, ...over })
}

/** 드라이브를 확인하지 않고 물었을 때(drives=0)의 답: 드라이브 목록이 비고, 훑은 드라이브가 지금 있는지는 모른다 */
export function lightOf(full: DiskOverview): DiskOverview {
  return {
    ...full,
    drives: [],
    result: full.result === null ? null : { ...full.result, drives: full.result.drives.map((one) => ({ ...one, present: null })) },
  }
}

// ── 낱개 줄 ──

/** 규칙마다 앞쪽 줄의 이름(나머지는 번호를 붙여 짓는다) */
const NAMES: Partial<Record<DiskRule, string[]>> = {
  'parts-dir': ['node_modules', '.venv'],
  'build-dir': ['dist'],
  installer: ['scanner-setup-2.1.exe'],
  'dup-copy': ['장서점검_교육영상 (1).mp4', '=대출규정 (1).txt', '\t연체자, "통계" (1).xlsx'],
  'dup-elsewhere': ['연체자_통계.xlsx'],
  'archive-extracted': ['backup-2025.zip'],
  'partial-download': ['loan-export.csv.crdownload'],
  'temp-file': ['~$loan-notice.docx', 'loan-cache.tmp'],
  'empty-file': ['marker.txt'],
}

const REPO_OF: Partial<Record<DiskRule, { no: number; name: string }>> = {
  'parts-dir': { no: 1, name: 'reader-app' },
  'parts-dir-unsure': { no: 3, name: 'barcode-tools' },
  'build-dir': { no: 1, name: 'reader-app' },
  'build-dir-unsure': { no: 4, name: 'loan-report' },
}

const WHY: Record<DiskRule, string> = {
  'parts-dir': '잠금 파일(package-lock.json)이 있고, 30일 넘게 손대지 않은 저장소',
  'parts-dir-unsure': '잠금 파일이 없음 — 다른 판이 깔릴 수 있음',
  'build-dir': '.gitignore 가 빼 둔 폴더 — 버전 관리에 든 파일이 있는지는 확인하지 못함',
  'build-dir-unsure': '이름은 맞지만 .gitignore 에 없음 — 소스일 수 있음',
  installer: '프로그램을 까는 데 한 번 쓰는 파일',
  'dup-copy': '본디 파일 「장서점검_교육영상.mp4」이 바로 옆에 있음',
  'dup-elsewhere': '내용이 같은 파일이 다른 폴더에 있음',
  'archive-extracted': '이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다',
  'partial-download': '받다 만 파일 · 하루 넘게 그대로',
  'temp-file': '임시 파일 · 하루 넘게 그대로',
  'empty-file': '내용이 없는 파일',
}

/** 줄 번호는 규칙마다 1000 씩 떨어뜨려 겹치지 않게 한다 */
const SEQ_BASE: Record<DiskRule, number> = {
  'parts-dir': 1000,
  'parts-dir-unsure': 2000,
  'build-dir': 3000,
  'build-dir-unsure': 4000,
  installer: 5000,
  'dup-copy': 6000,
  'dup-elsewhere': 7000,
  'archive-extracted': 8000,
  'partial-download': 9000,
  'temp-file': 10000,
  'empty-file': 11000,
}

export function seqOf(rule: DiskRule, index = 0): number {
  return SEQ_BASE[rule] + index
}

/** 줄 번호가 속한 규칙(가짜 서버가 뺀 줄의 규칙을 알아내는 데 쓴다) */
export function ruleOfSeq(seq: number): DiskRule {
  const found = (Object.keys(SEQ_BASE) as DiskRule[]).find((rule) => SEQ_BASE[rule] === Math.floor(seq / 1000) * 1000)
  if (found === undefined) throw new Error(`규칙을 모르는 줄 번호입니다: ${seq}`)
  return found
}

/**
 * 줄 하나를 뺐을 때(delta 1) · 되돌렸을 때(delta -1)의 합계 — 진짜 서버와 같은 꼴로 고친다:
 * 규칙의 개수 · 크기와 묶음 · 확실함별 합이 줄고, 올린 줄이 하나도 남지 않은 규칙은 rules 에서 빠진다.
 */
export function resultAfterDismiss(before: DiskResult, rule: DiskRule, bytes: number, delta: 1 | -1): DiskResult {
  const info = DISK_RULE_INFO[rule]
  const groups = before.groups.map((group) => {
    if (group.group !== info.group) return group
    const had = group.rules.find((one) => one.rule === rule) ?? { rule, confidence: info.confidence, count: 0, bytes: 0, removed: 0, changed: 0 }
    const next = { ...had, count: had.count - delta, bytes: had.bytes - delta * bytes }
    const rules = [...group.rules.filter((one) => one.rule !== rule), ...(next.count > 0 ? [next] : [])].sort((a, b) => b.bytes - a.bytes)
    return { ...group, count: group.count - delta, bytes: group.bytes - delta * bytes, rules }
  })
  const sum = before.totals[info.confidence]
  return {
    ...before,
    groups,
    totals: { ...before.totals, [info.confidence]: { count: sum.count - delta, bytes: sum.bytes - delta * bytes } },
    all: { count: before.all.count - delta, bytes: before.all.bytes - delta * bytes },
    dismissed: before.dismissed + delta,
  }
}

export function finding(rule: DiskRule, index = 0, over: Partial<DiskFinding> = {}): DiskFinding {
  const [count, bytes] = LINES[rule]
  const info = DISK_RULE_INFO[rule]
  const repo = REPO_OF[rule] ?? null
  const dir = info.group === 'remake'
  const name = NAMES[rule]?.[index] ?? (dir ? 'node_modules' : `loan-${rule}-${index + 1}.bin`)
  const folder = dir ? `${ROOT}\\work\\${repo?.name ?? 'notes-tool'}${index === 0 ? '' : `\\packages\\p${index}`}` : `${ROOT}\\Downloads`
  const path = `${folder}\\${name}`
  return {
    seq: seqOf(rule, index),
    rule,
    group: info.group,
    confidence: info.confidence,
    state: 'listed',
    kind: dir ? 'dir' : 'file',
    name,
    placeLabel: 'C:',
    path,
    folderPath: dir ? path : folder,
    sizeBytes: Math.round(bytes / count),
    sharedBytes: dir ? 0 : null,
    sizeIsFloor: false,
    fileCount: dir ? 5 : null,
    modifiedAt: daysAgo(100),
    why: WHY[rule],
    repo: repo === null ? null : { ...repo, lastTouchedAt: daysAgo(100) },
    remake: rule === 'parts-dir' ? 'npm ci' : rule === 'build-dir' ? 'npm run build' : null,
    dupGroup: rule === 'dup-copy' || rule === 'dup-elsewhere' ? index + 1 : null,
    ...over,
  }
}

/** 규칙의 모든 줄(합계의 개수만큼) */
export function findingsOf(rule: DiskRule): DiskFinding[] {
  return Array.from({ length: LINES[rule][0] }, (_, index) => finding(rule, index))
}

function pageOf<T>(rows: T[], url: URL, fallback: number): { rows: T[]; total: number; page: number; pageSize: number } {
  const page = Number(url.searchParams.get('page') ?? '1')
  const pageSize = Number(url.searchParams.get('pageSize') ?? String(fallback))
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize }
}

// ── 코드를 두는 폴더 ──

export function codeRepo(over: Partial<DiskCodeRepo> = {}): DiskCodeRepo {
  return {
    no: 1,
    name: 'reader-app',
    placeLabel: 'C:',
    path: `${ROOT}\\work\\reader-app`,
    lastTouchedAt: daysAgo(100),
    dirs: 2,
    bytes: Math.round(2.4 * GB),
    sharedBytes: 0,
    sure: { count: 1, bytes: Math.round(2.1 * GB) },
    partial: false,
    ...over,
  }
}

export const IDLE_REPOS: DiskCodeRepo[] = [
  codeRepo(),
  codeRepo({
    no: 2,
    name: 'shelf-mono',
    path: `${ROOT}\\work\\shelf-mono`,
    dirs: 1,
    bytes: Math.round(1.9 * GB),
    sharedBytes: 600 * MB,
    partial: true,
    sure: { count: 0, bytes: 0 },
  }),
]
export const RECENT_REPOS: DiskCodeRepo[] = [
  codeRepo({ no: 5, name: 'loan-api', path: `${ROOT}\\work\\loan-api`, lastTouchedAt: daysAgo(1), dirs: 1, bytes: Math.round(1.8 * GB), sure: { count: 0, bytes: 0 } }),
]

export function codeResponse(show: 'idle' | 'recent', repos: DiskCodeRepo[] = show === 'idle' ? IDLE_REPOS : RECENT_REPOS): DiskCodeResponse {
  return {
    scanId: SCAN_ID,
    summary: { repos: 9, idleRepos: 8, idleReposWithDirs: 7, recentRepos: 1, partialRepos: 1, dirs: 28, bytes: Math.round(26.9 * GB), elapsedMs: 192_000 },
    show,
    total: repos.length,
    page: 1,
    pageSize: 50,
    repos,
  }
}

/** 저장소 하나의 폴더 줄 */
export function repoFindings(no: number, state: string): DiskFinding[] {
  if (state === 'held-recent') {
    return [finding('parts-dir', 20, { state: 'held-recent', name: 'node_modules', path: `${ROOT}\\work\\loan-api\\node_modules`, folderPath: `${ROOT}\\work\\loan-api\\node_modules`, repo: { no, name: 'loan-api', lastTouchedAt: daysAgo(1) } })]
  }
  if (no === 2) {
    return [finding('parts-dir-unsure', 5, { name: 'node_modules', sharedBytes: 600 * MB, sizeIsFloor: true, why: '저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함', repo: { no, name: 'shelf-mono', lastTouchedAt: daysAgo(100) } })]
  }
  return [finding('parts-dir', 0), finding('build-dir', 0)]
}

// ── 똑같은 파일 ──

export const DUP_GROUPS: DiskDupGroup[] = [
  {
    no: 1,
    copies: 3,
    spareBytes: 600 * MB,
    keepWhy: 'tidy',
    undecidedWhy: null,
    members: [
      { seq: 7900, role: 'keep', rule: 'dup-elsewhere', name: '장서점검_교육영상.mp4', placeLabel: 'C:', path: `${ROOT}\\Documents\\장서점검\\장서점검_교육영상.mp4`, folderPath: `${ROOT}\\Documents\\장서점검`, sizeBytes: 300 * MB, modifiedAt: daysAgo(200), state: 'kept' },
      { seq: 7001, role: 'spare', rule: 'dup-elsewhere', name: '장서점검_교육영상.mp4', placeLabel: 'C:', path: `${ROOT}\\Downloads\\장서점검_교육영상.mp4`, folderPath: `${ROOT}\\Downloads`, sizeBytes: 300 * MB, modifiedAt: daysAgo(40), state: 'listed' },
      { seq: 6000, role: 'spare', rule: 'dup-copy', name: '장서점검_교육영상 (1).mp4', placeLabel: 'C:', path: `${ROOT}\\Downloads\\장서점검_교육영상 (1).mp4`, folderPath: `${ROOT}\\Downloads`, sizeBytes: 300 * MB, modifiedAt: daysAgo(39), state: 'listed' },
    ],
  },
  {
    no: 2,
    copies: 2,
    spareBytes: 4 * MB,
    keepWhy: null,
    undecidedWhy: '고친 날이 같음',
    members: [
      { seq: 7010, role: 'undecided', rule: 'dup-elsewhere', name: '바코드스캐너_설명서.pdf', placeLabel: 'C:', path: `${ROOT}\\Documents\\장비\\바코드스캐너_설명서.pdf`, folderPath: `${ROOT}\\Documents\\장비`, sizeBytes: 4 * MB, modifiedAt: daysAgo(300), state: 'listed' },
      { seq: 7011, role: 'undecided', rule: 'dup-elsewhere', name: '바코드스캐너_설명서.pdf', placeLabel: 'C:', path: `${ROOT}\\Documents\\열람실\\장비\\바코드스캐너_설명서.pdf`, folderPath: `${ROOT}\\Documents\\열람실\\장비`, sizeBytes: 4 * MB, modifiedAt: daysAgo(300), state: 'listed' },
    ],
  },
]

export function dupsResponse(groups: DiskDupGroup[] = DUP_GROUPS, over: Partial<DiskDupsResponse['summary']> = {}): DiskDupsResponse {
  return {
    scanId: SCAN_ID,
    summary: { groups: 31, spareFiles: 55, spareBytes: Math.round(3.6 * GB), undecided: 1, skippedGroups: 0, ...over },
    total: groups.length,
    page: 1,
    pageSize: 20,
    groups,
  }
}

// ── 크기와 나이로 보기 ──

export function sizeRow(over: Partial<DiskSizeRow> = {}): DiskSizeRow {
  return {
    no: 11,
    kind: 'file',
    name: '수서회의_녹화_원본.mp4',
    driveLabel: 'C:',
    path: `${ROOT}\\Downloads\\수서회의_녹화_원본.mp4`,
    folderPath: `${ROOT}\\Downloads`,
    sizeBytes: 900 * MB,
    sizeIsFloor: false,
    fileCount: null,
    modifiedAt: daysAgo(400),
    selectable: true,
    lockedWhy: null,
    findingSeq: null,
    findingRule: null,
    findingState: null,
    ...over,
  }
}

export const SIZE_ROWS: DiskSizeRow[] = [
  sizeRow(),
  // 디스크 정리에 올라 있는 줄(받다 만 파일 — 확실한 규칙)
  sizeRow({ no: 12, name: 'loan-export.csv.crdownload', path: `${ROOT}\\Downloads\\loan-export.csv.crdownload`, sizeBytes: 350 * MB, findingSeq: seqOf('partial-download'), findingRule: 'partial-download', findingState: 'listed' }),
  // 디스크 정리에 올라 있는 줄(설치 파일 — 아마)
  sizeRow({ no: 13, name: 'scanner-setup-2.1.exe', path: `${ROOT}\\Downloads\\scanner-setup-2.1.exe`, sizeBytes: 144 * MB, findingSeq: seqOf('installer'), findingRule: 'installer', findingState: 'listed' }),
  sizeRow({ no: 14, name: '급여명세서_3월.pdf', path: `${ROOT}\\Downloads\\급여명세서_3월.pdf`, sizeBytes: 120 * MB, selectable: false, lockedWhy: '개인 서류로 보이는 것 — 고를 수 없습니다' }),
  // 프로그램이 쓰는 자리의 큰 파일 — 보이되 고를 수 없다
  sizeRow({ no: 15, name: 'loan-vm.vhdx', path: `${ROOT}\\AppData\\Local\\loan-vm\\loan-vm.vhdx`, folderPath: `${ROOT}\\AppData\\Local\\loan-vm`, sizeBytes: 110 * MB, selectable: false, lockedWhy: '프로그램이 쓰는 자료 파일 — 그 프로그램에서 정리해야 합니다' }),
  // 다른 드라이브의 줄
  sizeRow({ no: 16, name: '장서사진_묶음.zip', driveLabel: 'E:', path: 'E:\\backup\\장서사진_묶음.zip', folderPath: 'E:\\backup', sizeBytes: 105 * MB }),
]

/** 서버가 폴더 줄마다 적어 보내는 흔한 까닭(service 의 LOCKED_WHY.folder 와 같은 글) */
export const FOLDER_LOCKED = '폴더는 여기서 고르지 않습니다'

/** 「큰 폴더」 갈래의 줄 — 고르지 못한다 */
export const FOLDER_ROWS: DiskSizeRow[] = [
  // 진짜 서버는 자리의 까닭이 없는 폴더 줄에도 늘 이 문장을 적어 보낸다
  sizeRow({ no: 1, kind: 'dir', name: 'Users', path: 'C:\\Users', folderPath: 'C:\\Users', sizeBytes: 210 * GB, fileCount: 640_000, modifiedAt: null, selectable: false, lockedWhy: FOLDER_LOCKED }),
  sizeRow({
    no: 2,
    kind: 'dir',
    name: 'Program Files',
    path: 'C:\\Program Files',
    folderPath: 'C:\\Program Files',
    sizeBytes: 60 * GB,
    sizeIsFloor: true,
    fileCount: 210_000,
    modifiedAt: null,
    selectable: false,
    lockedWhy: '프로그램이 깔린 폴더 — 들어가지 않았습니다',
  }),
  sizeRow({ no: 3, kind: 'dir', name: 'backup', driveLabel: 'E:', path: 'E:\\backup', folderPath: 'E:\\backup', sizeBytes: 400 * GB, fileCount: 90_000, modifiedAt: null, selectable: false, lockedWhy: FOLDER_LOCKED }),
]

/** drive 는 드라이브 번호(없으면 모든 드라이브). 훑으며 센 전체(total)는 따로 주지 않으면 담은 줄과 같다 */
export function sizesResponse(tab: DiskSizeTab, rows: DiskSizeRow[] = SIZE_ROWS, driveId: string | null = null, total?: { count: number; bytes: number }): DiskSizesResponse {
  const label = driveId === null ? null : (scannedDrives().find((one) => one.id === driveId)?.label ?? null)
  const mine = label === null ? rows : rows.filter((row) => row.driveLabel === label)
  return {
    scanId: SCAN_ID,
    tab,
    drive: driveId,
    total: tab === 'folders' ? { count: mine.length, bytes: 0 } : (total ?? { count: mine.length, bytes: mine.reduce((n, row) => n + (row.sizeBytes ?? 0), 0) }),
    rows: { total: mine.length, page: 1, pageSize: 50, rows: mine },
  }
}

// ── 비우기 ──

export const PLAN_ID = 'dpl_01example'
export const NEW_PLAN_ID = 'dpl_02example'
export const CLEANUP_ID = 'dcl_01example'

/**
 * 비우기 계획 — 고른 22개 가운데: 바로 지울 부품 폴더 14개(21.4GB), 휴지통으로 갈 받다 만 파일 6개(2.1GB),
 * '물어봐야 함'인 부품 폴더 1개(0.5GB — 체크해야 든다), 드라이브 맨 위 바로 아래라 뺀 것 1개.
 */
export function plan(over: Partial<DiskCleanupPlan> = {}): DiskCleanupPlan {
  return {
    planId: PLAN_ID,
    scanId: SCAN_ID,
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    scannedAt: daysAgo(0.5),
    picked: 22,
    purge: { count: 14, bytes: Math.round(21.4 * GB) },
    trash: { count: 6, bytes: Math.round(2.1 * GB) },
    ask: { count: 1, bytes: 500 * MB },
    trashDirs: 0,
    askDirs: 1,
    lines: [
      { rule: 'parts-dir', confidence: 'sure', way: 'purge', count: 14, bytes: Math.round(21.4 * GB), example: 'reader-app', places: 8 },
      { rule: 'partial-download', confidence: 'sure', way: 'trash', count: 6, bytes: Math.round(2.1 * GB), example: 'loan-export.csv.crdownload', places: null },
      { rule: 'parts-dir-unsure', confidence: 'ask', way: 'trash', count: 1, bytes: 500 * MB, example: 'barcode-tools', places: 1 },
    ],
    purgeDirs: [
      { repoName: 'reader-app', folderPath: `${ROOT}\\work\\reader-app`, name: 'node_modules', bytes: Math.round(2.1 * GB), fileCount: 41_000, remake: 'npm ci' },
      { repoName: 'loan-api', folderPath: `${ROOT}\\work\\loan-api`, name: '.venv', bytes: 900 * MB, fileCount: 9_000, remake: 'uv sync' },
    ],
    purgeLeft: { count: 0, bytes: 0 },
    noRemake: { count: 0, bytes: 0 },
    remakeSample: 'npm ci',
    skipped: [{ reason: 'shallow', text: '드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요', count: 1, bytes: 144 * MB }],
    trashOff: [],
    ...over,
  }
}

export function cleanupTotals(over: Partial<DiskCleanupTotals> = {}): DiskCleanupTotals {
  const none = { count: 0, bytes: 0 }
  return { purged: none, trashed: none, skipped: none, failed: none, partial: none, unverified: none, notRun: none, ...over }
}

/** 도는 비우기 — 스무 줄 가운데 세 줄째 */
export function cleanupRun(over: Partial<DiskCleanupState> = {}): DiskCleanupState {
  return {
    cleanupId: CLEANUP_ID,
    scanId: SCAN_ID,
    workspaceName: '도서관 대출 관리',
    mine: true,
    status: 'running',
    step: 'trash',
    error: null,
    progress: { total: 20, done: 3, current: 'loan-export.csv.crdownload' },
    planned: { purge: { count: 14, bytes: Math.round(21.4 * GB) }, trash: { count: 6, bytes: Math.round(2.1 * GB) } },
    totals: cleanupTotals({ trashed: { count: 3, bytes: Math.round(1.1 * GB) }, skipped: { count: 1, bytes: 144 * MB } }),
    skippedWhy: [{ reason: 'shallow', text: '드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요', count: 1 }],
    drives: [],
    startedAt: daysAgo(0),
    finishedAt: null,
    ...over,
  }
}

/** 끝난 비우기 — 바로 지움 14개 · 휴지통 5개 · 건너뜀 2개(맨 위 바로 아래 1 · 찾은 뒤 바뀜 1) */
export function cleanupDone(over: Partial<DiskCleanupState> = {}): DiskCleanupState {
  return cleanupRun({
    status: 'done',
    step: 'finishing',
    progress: { total: 20, done: 20, current: null },
    totals: cleanupTotals({
      purged: { count: 14, bytes: Math.round(21.4 * GB) },
      trashed: { count: 5, bytes: Math.round(1.8 * GB) },
      skipped: { count: 2, bytes: 494 * MB },
    }),
    skippedWhy: [
      { reason: 'shallow', text: '드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요', count: 1 },
      { reason: 'changed', text: '찾은 뒤에 바뀌었습니다', count: 1 },
    ],
    drives: [{ label: 'C:', freeBefore: 41 * GB, freeAfter: Math.round(62.4 * GB), totalBytes: 512 * GB }],
    finishedAt: daysAgo(0),
    ...over,
  })
}

export function cleanupItem(over: Partial<DiskCleanupItem> = {}): DiskCleanupItem {
  return {
    seq: seqOf('parts-dir'),
    no: 0,
    rule: 'parts-dir',
    confidence: 'sure',
    way: 'purge',
    kind: 'dir',
    name: 'node_modules',
    path: `${ROOT}\\work\\reader-app\\node_modules`,
    folderPath: `${ROOT}\\work\\reader-app`,
    sizeBytes: Math.round(2.1 * GB),
    fileCount: 41_000,
    outcome: 'purged',
    reason: null,
    reasonText: null,
    remake: 'npm ci',
    repoName: 'reader-app',
    at: daysAgo(0),
    ...over,
  }
}

function fileItem(no: number, name: string, over: Partial<DiskCleanupItem>): DiskCleanupItem {
  return cleanupItem({
    seq: seqOf('partial-download', no),
    no,
    rule: 'partial-download',
    way: 'trash',
    kind: 'file',
    name,
    path: `${ROOT}\\Downloads\\${name}`,
    folderPath: `${ROOT}\\Downloads`,
    sizeBytes: 350 * MB,
    fileCount: null,
    outcome: 'trashed',
    remake: null,
    repoName: null,
    ...over,
  })
}

/** 끝이 아홉 가지 모두 든 줄들(정리 기록의 이름표를 보는 데 쓴다) */
export const CLEANUP_ITEMS: DiskCleanupItem[] = [
  cleanupItem(),
  fileItem(1, 'loan-export.csv.crdownload', {}),
  fileItem(2, 'loan-setup.exe', { rule: 'installer', confidence: 'likely', path: 'C:\\loan-setup.exe', folderPath: 'C:\\', outcome: 'skipped', reason: 'shallow', reasonText: '드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요' }),
  fileItem(3, 'loan-report.pdf.part', { outcome: 'failed', reason: 'in-use', reasonText: '다른 프로그램이 쓰는 중입니다' }),
  cleanupItem({ seq: seqOf('parts-dir', 1), no: 4, path: `${ROOT}\\work\\loan-api\\node_modules`, folderPath: `${ROOT}\\work\\loan-api`, repoName: 'loan-api', outcome: 'partial', reason: 'left-behind', reasonText: '지우지 못한 파일 3개가 남았습니다. 폴더는 일부만 지워졌습니다' }),
  fileItem(5, 'loan-notice.zip.crdownload', { outcome: 'unverified', reason: 'unverified', reasonText: '원래 자리에서는 사라졌지만 휴지통에 들어갔는지 확인하지 못했습니다' }),
  fileItem(6, 'loan-backup.iso.part', { outcome: 'not-run', reason: 'halted', reasonText: '앞에서 멈춰 차례가 오지 않았습니다' }),
  fileItem(7, 'loan-stats.csv.crdownload', { outcome: 'pending' }),
  fileItem(8, 'loan-photos.zip.part', { outcome: 'started' }),
]

const ITEMS_SHOW: Record<CleanupItemsShow, readonly DiskCleanupItem['outcome'][] | null> = {
  all: null,
  purged: ['purged'],
  trashed: ['trashed'],
  skipped: ['skipped'],
  'not-run': ['not-run', 'pending'],
  trouble: ['failed', 'partial', 'unverified', 'started'],
}

// ── 가짜 서버 ──

export interface DiskFake {
  /** 시험이 도중에 바꿔 끼울 수 있는 값 */
  state: {
    overview: DiskOverview
    scan: DiskScanState
    /** findings 가 답에 적는 찾기 번호(모으는 도중 새로 찾은 경우를 흉내 낼 때 바꾼다) */
    findingsScanId: string
    findings: (rule: DiskRule) => DiskFinding[]
    /** 이 프로그램이 비운 줄(removed) · 바뀌었거나 비우다 만 줄(changed). 기본은 없음 */
    gone: (rule: DiskRule, wanted: 'removed' | 'changed') => DiskFinding[]
    /** "비울 것이 아님"으로 뺀 줄 번호. 가짜 서버가 진짜처럼 기억한다: 올린 목록에서 빠지고 뺀 것 목록(state=dismissed)에 나온다 */
    dismissed: Set<number>
    /** drive 는 질의에 실린 드라이브 번호(없으면 null) — 진짜 서버는 거르면 저장소 수도 그 드라이브 것으로 낸다 */
    code: (show: 'idle' | 'recent', drive: string | null) => DiskCodeResponse
    sizeRows: DiskSizeRow[]
    folderRows: DiskSizeRow[]
    /** 「크기와 나이로 보기」의 훑으며 센 전체. null 이면 담은 줄과 같다 */
    sizeTotal: { count: number; bytes: number } | null
    /** sizes 가 답에 적는 찾기 번호(목록을 연 채 새 찾기가 끝난 경우를 흉내 낼 때 바꾼다) */
    sizesScanId: string
    dups: DiskDupsResponse
    /** 계획 요청의 답. 함수면 그때마다 부른다(받은 줄 번호를 본다) */
    plan: DiskCleanupPlan | ((seqs: number[]) => DiskCleanupPlan)
    /** 실행 요청의 답을 짓는다. 기본은 "시작함"(state.run) */
    start: (body: DiskCleanupRunBody) => DiskCleanupStart
    /** 진행 요청(GET runs/:id)과 [그만]의 답 */
    run: DiskCleanupState
    /** 정리 기록의 비우기들 */
    logRuns: DiskCleanupState[]
    /** 비우기의 줄들(어느 비우기든 같은 것을 준다) */
    items: DiskCleanupItem[]
  }
  /** 시작 · 멈춤 요청의 본문: { path: '/v1/disk/scans', body: { drives: […] } } */
  sent: Array<{ path: string; body: unknown }>
  /** 나간 요청 기록: 'GET /v1/disk/findings?rule=…' */
  asked: string[]
  handlers: RequestHandler[]
}

/** 디스크 정리의 길(찾기 아홉 + 비우기 일곱)을 흉내 낸다. 그 밖의 요청은 renderRealApp 의 막이(500)가 받는다 */
export function diskServer(first: DiskOverview = overview()): DiskFake {
  const asked: string[] = []
  const sent: DiskFake['sent'] = []
  const state: DiskFake['state'] = {
    overview: first,
    scan: runningScan('reading'),
    findingsScanId: SCAN_ID,
    findings: findingsOf,
    gone: () => [],
    dismissed: new Set<number>(),
    code: (show) => codeResponse(show),
    sizeRows: SIZE_ROWS,
    folderRows: FOLDER_ROWS,
    sizeTotal: null,
    sizesScanId: SCAN_ID,
    dups: dupsResponse(),
    plan: plan(),
    start: () => ({ started: true, state: state.run }),
    run: cleanupRun(),
    logRuns: [],
    items: CLEANUP_ITEMS,
  }
  const handlers: RequestHandler[] = [
    ...quietServer(),
    // 기록만 하고 답하지 않는다(아래 처리기가 답한다).
    http.all(apiAt('/v1/disk*'), ({ request }) => {
      const url = new URL(request.url)
      asked.push(`${request.method} ${url.pathname.replace(/^\/api/, '')}${url.search}`)
    }),
    // drives=0 이면 드라이브를 확인하지 않은 답(드라이브 목록 없음)을 준다.
    http.get(apiAt('/v1/disk'), ({ request }) =>
      HttpResponse.json(new URL(request.url).searchParams.get('drives') === '0' ? lightOf(state.overview) : state.overview),
    ),
    http.post(apiAt('/v1/disk/scans'), async ({ request }) => {
      const body = (await request.json().catch(() => null)) as { drives?: unknown } | null
      sent.push({ path: '/v1/disk/scans', body })
      // 진짜 서버처럼 drives 가 없거나 비면 400 으로 막는다.
      if (body === null || !Array.isArray(body.drives) || body.drives.length === 0) {
        return HttpResponse.json({ message: '훑을 드라이브를 하나 이상 골라 주세요.' }, { status: 400 })
      }
      state.overview = { ...state.overview, scan: state.scan }
      return HttpResponse.json(state.scan)
    }),
    http.get(apiAt('/v1/disk/scans/:id'), () => HttpResponse.json(state.scan)),
    http.post(apiAt('/v1/disk/scans/:id/cancel'), async ({ request }) => {
      const body = (await request.json().catch(() => null)) as { keep?: boolean } | null
      sent.push({ path: '/v1/disk/scans/cancel', body })
      // keep 이면 버리지 않는다. 진짜 서버처럼: 훑는 중에 받으면 훑기만 끝내고 견주기는 그대로 한다(걸음은 시험이 옮긴다),
      // 견주는 중에 받으면 남은 견주기를 건너뛰고 적는다 — 적는 동안은 아직 도는 중이다.
      state.scan =
        body?.keep === true
          ? state.scan.step === 'comparing'
            ? { ...state.scan, step: 'saving' }
            : state.scan
          : { ...state.scan, status: 'canceled', finishedAt: daysAgo(0) }
      state.overview = { ...state.overview, scan: state.scan }
      return HttpResponse.json(state.scan)
    }),
    http.get(apiAt('/v1/disk/findings'), ({ request }) => {
      const url = new URL(request.url)
      const rule = url.searchParams.get('rule') as DiskRule | null
      const repo = url.searchParams.get('repo')
      const wanted = url.searchParams.get('state') ?? 'listed'
      // 진짜 서버처럼 상태가 같은 줄 위에서 쪽을 나눈다: 뺀 줄은 올린 목록에서 빠지고 뺀 것 목록에만 나온다.
      const split = (rows: DiskFinding[]): DiskFinding[] =>
        wanted === 'dismissed'
          ? rows.filter((row) => state.dismissed.has(row.seq)).map((row) => ({ ...row, state: 'dismissed' as const }))
          : rows.filter((row) => !state.dismissed.has(row.seq))
      const all =
        rule !== null
          ? wanted === 'listed' || wanted === 'dismissed'
            ? split(state.findings(rule))
            : wanted === 'held-cloud' && rule === 'partial-download'
              ? [finding('partial-download', 50, { state: 'held-cloud', name: 'old-setup.exe.crdownload', path: `${ROOT}\\OneDrive\\old-setup.exe.crdownload`, folderPath: `${ROOT}\\OneDrive` })]
              : wanted === 'removed' || wanted === 'changed'
                ? state.gone(rule, wanted)
                : []
          : wanted === 'listed' || wanted === 'dismissed'
            ? split(repoFindings(Number(repo), 'listed'))
            : repoFindings(Number(repo), wanted)
      const body: DiskFindingsResponse = { scanId: state.findingsScanId, rule, repo: repo === null ? null : Number(repo), ...pageOf(all, url, 50) }
      return HttpResponse.json(body)
    }),
    http.get(apiAt('/v1/disk/code'), ({ request }) => {
      const url = new URL(request.url)
      return HttpResponse.json(state.code(url.searchParams.get('show') === 'recent' ? 'recent' : 'idle', url.searchParams.get('drive')))
    }),
    http.get(apiAt('/v1/disk/dups'), () => HttpResponse.json(state.dups)),
    http.get(apiAt('/v1/disk/sizes'), ({ request }) => {
      const url = new URL(request.url)
      const tab = (url.searchParams.get('tab') ?? 'big') as DiskSizeTab
      const driveId = url.searchParams.get('drive')
      // 쪽을 나눠 준다(pageSize 가 줄 수보다 크면 한 쪽이다).
      const whole = sizesResponse(tab, tab === 'folders' ? state.folderRows : state.sizeRows, driveId, state.sizeTotal ?? undefined)
      return HttpResponse.json({ ...whole, scanId: state.sizesScanId, rows: pageOf(whole.rows.rows, url, 50) })
    }),
    // ── 비우기 ──
    http.post(apiAt('/v1/disk/cleanup/setting'), async ({ request }) => {
      const body = (await request.json().catch(() => null)) as { enabled?: boolean } | null
      sent.push({ path: '/v1/disk/cleanup/setting', body })
      const enabled = body?.enabled === true
      const info: DiskCleanupInfo = { ...state.overview.cleanup, enabled, enabledAt: enabled ? daysAgo(0) : null }
      state.overview = { ...state.overview, cleanup: info }
      return HttpResponse.json(info)
    }),
    http.post(apiAt('/v1/disk/cleanup/plans'), async ({ request }) => {
      const body = (await request.json().catch(() => null)) as { scanId?: string; seqs?: number[] } | null
      sent.push({ path: '/v1/disk/cleanup/plans', body })
      // 진짜 서버처럼 꺼져 있으면 거절한다.
      if (!state.overview.cleanup.enabled) return HttpResponse.json({ message: '지우기가 꺼져 있습니다. [비우기]를 눌러 먼저 켜 주세요' }, { status: 409 })
      return HttpResponse.json(typeof state.plan === 'function' ? state.plan(body?.seqs ?? []) : state.plan)
    }),
    http.post(apiAt('/v1/disk/cleanup/runs'), async ({ request }) => {
      const body = (await request.json()) as DiskCleanupRunBody
      sent.push({ path: '/v1/disk/cleanup/runs', body })
      const answer = state.start(body)
      if (answer.started) state.overview = { ...state.overview, cleanup: { ...state.overview.cleanup, run: answer.state } }
      return HttpResponse.json(answer)
    }),
    http.get(apiAt('/v1/disk/cleanup/runs'), ({ request }) => {
      const paged = pageOf(state.logRuns, new URL(request.url), 20)
      const body: DiskCleanupLogResponse = { total: paged.total, page: paged.page, pageSize: paged.pageSize, runs: paged.rows }
      return HttpResponse.json(body)
    }),
    http.get(apiAt('/v1/disk/cleanup/runs/:id'), () => HttpResponse.json(state.run)),
    http.post(apiAt('/v1/disk/cleanup/runs/:id/stop'), async ({ request }) => {
      sent.push({ path: '/v1/disk/cleanup/runs/stop', body: await request.json().catch(() => null) })
      return HttpResponse.json(state.run)
    }),
    http.get(apiAt('/v1/disk/cleanup/runs/:id/items'), ({ request, params }) => {
      const url = new URL(request.url)
      const wanted = ITEMS_SHOW[(url.searchParams.get('show') ?? 'all') as CleanupItemsShow]
      const mine = wanted === null ? state.items : state.items.filter((row) => wanted.includes(row.outcome))
      const paged = pageOf(mine, url, 100)
      const body: DiskCleanupItemsResponse = { cleanupId: String(params.id), total: paged.total, page: paged.page, pageSize: paged.pageSize, rows: paged.rows }
      return HttpResponse.json(body)
    }),
    http.post(apiAt('/v1/disk/dismissals'), async ({ request }) => {
      const body = (await request.json()) as { scanId: string; seq: number; dismissed: boolean }
      const was = state.dismissed.has(body.seq)
      if (was !== body.dismissed) {
        if (body.dismissed) state.dismissed.add(body.seq)
        else state.dismissed.delete(body.seq)
        const before = state.overview.result
        if (before !== null) {
          const rule = ruleOfSeq(body.seq)
          const bytes = state.findings(rule).find((row) => row.seq === body.seq)?.sizeBytes ?? 0
          state.overview = { ...state.overview, result: resultAfterDismiss(before, rule, bytes, body.dismissed ? 1 : -1) }
        }
      }
      return HttpResponse.json({ scanId: body.scanId, seq: body.seq, state: body.dismissed ? 'dismissed' : 'listed' })
    }),
  ]
  return { state, asked, sent, handlers }
}
