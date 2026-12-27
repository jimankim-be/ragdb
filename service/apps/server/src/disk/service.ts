/**
 * 디스크 정리 — 찾기와 읽는 길. 서버 쪽의 일(요청은 routes/v1/disk.ts). 비우기(계획 · 실행 · 정리 기록)는 ./cleanup.ts 입니다.
 *
 *   overview   첫 화면의 값: 지금 보이는 드라이브, 지금 찾기, 끝난 결과의 합계(장부에 한 번 셈해 둔 값을 읽습니다)
 *   start      「비울 것 찾기」 시작. 서버 프로세스 안의 비동기 작업입니다. 한 번에 하나만 돕니다.
 *              reading → walking → comparing → saving. 읽기만 합니다.
 *   state      진행. 서버가 꺼져 멈춘 찾기는 다음 조회 때 '실패'로 바꿉니다.
 *   cancel     멈추기. keep 이면 찾은 데까지로 결과를 내고, 아니면 버립니다(앞선 결과가 그대로 남습니다).
 *   findings   규칙 하나, 또는 저장소 하나의 줄(쪽)
 *   code       저장소 줄(쪽)
 *   dups       똑같은 파일 묶음(쪽)
 *   sizes      크기와 나이로 보기(끝난 찾기가 담아 둔 줄의 쪽)
 *   dismiss    "비울 것이 아님" 표시 · 되돌리기(이 프로그램의 장부만 씁니다)
 *
 * 넣기의 살펴보기와 이어져 있지 않습니다 — 고른 드라이브를 뿌리부터 직접 훑습니다(packages/ingest/src/disk/walk.ts).
 *
 * 지키는 것
 *   - 이 파일에는 원래 파일을 지우거나 옮기거나 이름을 바꾸거나 고치는 길이 없습니다(지우는 길은 ./cleanup.ts 하나 — 줄 번호로만 받습니다).
 *     다른 프로그램을 띄우지 않습니다. git 도 꾸러미 도구도 부르지 않습니다.
 *   - 한 번에 하나: 찾기와 비우기(계획 · 실행)는 함께 돌지 않습니다(slot). 비우는 중에는 찾기 시작 · 빼기를 받지 않습니다.
 *   - 경로를 요청으로 받지 않습니다. 받는 것은 서버가 지은 드라이브 번호(drv_…)뿐이고, 시작할 때 지금의 드라이브 목록과 맞춥니다.
 *     시험용 울타리(RAGDB_SURVEY_SANDBOX)가 있으면 목록에는 그 안의 가짜 드라이브만 있습니다.
 *   - 운영체제 · 프로그램 폴더 · 휴지통 · 이 프로그램의 것 · 다른 사용자의 폴더 · 다른 볼륨을 붙인 자리에는 들어가지 않고, 프로그램이 자료를 두는 자리는 크기만 잽니다.
 *   - 절대 올리지 않는 것(개인 서류 · 비밀 값 파일 · 링크 · 받은 자료의 원본)은 어떤 규칙보다 먼저 뺍니다.
 *     받은 자료는 장부의 받은 item 으로 알아보고(모든 작업 공간), 읽는 길도 돌려주기 전에 한 번 더 견줍니다.
 *   - 동기화 폴더 아래에서는 내용을 읽지 않고 저장소도 재지 않습니다(이름으로 아는 파일 규칙만, held-cloud 로).
 *   - 파일 내용과 해시는 장부에 적지 않습니다. 받기 쪽(일꾼 · 대기열)은 쓰지 않습니다.
 */
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'kysely'
import { v1, type DiskScanId } from '@ragdb/contract'
import { RagdbError, toPathKey, toRootKey, type Scope } from '@ragdb/core'
import { disk as dk, kindByName, survey as sv } from '@ragdb/ingest'
import { typeGroupOf } from '@ragdb/queries'
import type { DiskFindingTable, DiskScanTable, DiskSizeRowTable } from '@ragdb/store'
import type { Services } from '../main.ts'
import { createDiskCleanup } from './cleanup.ts'

/** 시험용 울타리의 환경 변수(살펴보기와 같은 이름) */
const SANDBOX_ENV = 'RAGDB_SURVEY_SANDBOX'
export const DISK_STALE_MESSAGE = '서버가 꺼져 멈췄습니다'
export const NO_RESULT_MESSAGE = '아직 비울 것을 찾아보지 않았습니다'
export const DISK_INTERRUPTED_MESSAGE = '드라이브가 도중에 끊겼습니다'
/** 찾기를 시작하고 다시 확인했을 때 고른 드라이브가 하나도 답하지 않았습니다(쉬던 디스크가 깨어나지 않았거나 뽑혔습니다) */
export const DISK_NO_ANSWER_MESSAGE = '드라이브가 답하지 않았습니다. 잠시 뒤에 다시 찾아 주세요'
/** 드라이브 뿌리의 목록을 읽지 못했습니다(권한 · 잠김) */
export const DISK_ROOT_UNREADABLE_MESSAGE = '드라이브를 읽지 못했습니다'
export const DISK_SANDBOX_HOME_MESSAGE = '시험용 울타리가 있을 때 홈은 울타리 안쪽이어야 합니다'
/** 비우는 중 · 계획을 만드는 중에 온 찾기 시작 · 빼기 */
export const DISK_BUSY_CLEANUP_MESSAGE = '비우는 중입니다. 끝난 뒤에 해 주세요'

const LIMITS = v1.DISK_LIMITS
const DAY_MS = 24 * 60 * 60 * 1000
const YEAR_MS = 365 * DAY_MS
/** 찾은 줄을 장부에 적을 때 한 번의 쓰기에 넣는 줄 수 */
const SAVE_SLICE = 1000
const INSERT_CHUNK = 300
const KEY_CHUNK = 400
/** 앞선 찾기의 줄을 지울 때 한 번의 쓰기에 지우는 줄 수 */
const PURGE_CHUNK = 2000
/** 남은 공간을 재는 시간 한도 */
const FREE_SPACE_TIMEOUT_MS = 2000
/** 멈춤 · 서버 닫기가 도는 찾기를 기다리는 한도 */
const STOP_WAIT_MS = 5000
/** 내용을 견줄(앞부분 64KB 를 읽을) 후보 수의 윗선. 넘는 크기 묶음은 견주지 않고 dupSkippedGroups 에 셉니다 */
const DUP_HEAD_CANDIDATES = 50_000
const NOT_ENTERED_TOP = 50
/** 고른 드라이브가 다시 확인할 때 답하지 않으면 이만큼 쉬었다가 몇 번 더 물어봅니다(쉬던 디스크가 깨어나는 동안) */
const DRIVE_RETRY_WAIT_MS = 1500
const DRIVE_RETRIES = 2
const tick = (): Promise<void> => new Promise((done) => setImmediate(done))

export interface DiskScanCaps {
  walkEntries: number
  dirNames: number
  measureRepoEntries: number
  measureDepth: number
  findingsPerRule: number
  dupMinBytes: number
  dupCandidates: number
  dupCopyPairs: number
  dupReadBudgetBytes: number
  dupFileMaxBytes: number
  /** 크기가 겹쳐 내용을 견줄 후보 수의 윗선(앞부분 읽기 수가 함께 묶입니다) */
  dupHeadCandidates: number
  bigFileBytes: number
  oldMinBytes: number
  sizeRows: number
  folderMinBytes: number
  folderRows: number
  folderCounters: number
}

export interface DiskDeps {
  services: Services
  env?: Record<string, string | undefined>
  /**
   * 사용자 홈(알려진 곳 · 도구 폴더 · 다른 사용자의 폴더를 가리는 데). 기본은 os.homedir().
   * 울타리가 있으면 울타리 뿌리가 홈입니다. 울타리 **안쪽**의 폴더를 주면 그것이 홈입니다(시험이 `drive-c/Users/<이름>` 꼴을 만드는 데 씁니다).
   * 울타리 밖을 주면 던집니다.
   */
  homeDir?: string | null
  /** 드라이브의 남은 공간. 기본은 statfs 한 번(2초 한도) */
  freeSpace?(path: string): Promise<{ freeBytes: number; totalBytes: number } | null>
  /** 윗선을 낮춰 보는 시험용 값 */
  caps?: Partial<DiskScanCaps>
  /** 걸음이 바뀔 때마다 부릅니다(시험이 도는 중의 모습을 보려고 씁니다) */
  onStep?(step: v1.DiskScanStep): Promise<void> | void
  /** 드라이브 하나를 훑기 직전에 부릅니다(시험용) */
  onDrive?(driveId: string): Promise<void> | void
  /** 드라이브 목록을 내는 함수. 기본은 실제 드라이브(울타리가 있으면 그 안의 가짜 드라이브) */
  listDrives?: dk.DriveLister
  /** 이 프로그램의 것(들어가지 않는 폴더)의 경로. 기본은 자료 폴더 · 서버가 도는 소스 나무 · 실행 파일 폴더 · 화면 폴더 */
  ownPaths?: readonly string[]
  /** 멈춤 · 서버 닫기가 기다리는 한도(ms). 기본 5초 */
  stopWaitMs?: number
  /** 훑기에 끼워 넣는 시험용 값(자리 표시 파일 · 마운트 지점을 흉내 내는 direntKind, lstat 을 기다리는 한도) */
  walk?: Pick<dk.WalkDriveInput, 'direntKind' | 'lstatStallMs'>
  /** 고른 드라이브가 답하지 않을 때 다시 물어보기 전에 쉬는 시간(ms). 기본 1.5초 */
  driveRetryWaitMs?: number
  /** 휴지통. 기본은 윈도우의 진짜 휴지통(packages/ingest/src/disk/recycle.ts). 시험은 가짜를 끼웁니다 */
  recycleBin?: dk.RecycleBin
}

/** 한 번에 하나의 자리를 잡은 비우기(계획 · 실행) */
export type Busy =
  | { kind: 'plan' }
  | { kind: 'run'; id: string; workspaceId: string; stop: boolean; session: dk.RecycleSession | null; done: Promise<void> }

/** 합계의 칸: 올린 줄 · 뺀 줄 · 비운 줄 · 바뀐 줄 · 비우다 만 줄 */
export type SumBucket = 'listed' | 'dismissed' | 'removed' | 'changed' | 'broken'

/**
 * 훑기 재료 — 찾기(run)와 비우기(cleanup.ts)가 같은 판정을 쓰도록 꺼내 둔 것. 부를 때마다 지금 값으로 짓습니다.
 */
export interface DiskMaterials {
  services: Services
  /** deps.env 에서 읽은 울타리 */
  sandbox: string | null
  homeDir: string | null
  homeKeys: readonly string[]
  envKeys: { system: readonly string[]; appData: readonly string[] }
  caps: DiskScanCaps
  recycleBin: dk.RecycleBin
  stopWaitMs: number
  /** 이 프로그램의 것의 열쇠 + 그 경로 모두의 실제 경로(realpath) 열쇠 */
  ownKeys(): Promise<Set<string>>
  knownPlaces(): Promise<sv.KnownPlace[]>
  /** 동기화 폴더 아래인지 · 알려진 곳의 갈래(찾기의 run 과 같은 함수) */
  cloudKeyTest(driveKeys: readonly string[]): (fullKey: string) => boolean
  placeKindTest(driveKeys: readonly string[]): Promise<(fullKey: string) => dk.DiskPlaceKind>
  areaContext(fullKey: string): dk.AreaContext
  typeGroupOf(pathKey: string, extension: string): v1.TypeGroup
  /** 모든 작업 공간의 받은 자료 */
  receivedAmong(rows: ReadonlyArray<{ fullKey: string; isDir: boolean }>): Promise<Set<number>>
  /** 모든 작업 공간의 받은 자료 뿌리(열쇠) */
  receivedRoots(): Promise<string[]>
  /** 받기가 끝나지 않은 수집 경로의 뿌리(열쇠): 아직 한 번도 받지 않았거나, 받는 중 · 받다가 멈춘 묶음이 있는 것 */
  receivingRoots(): Promise<string[]>
  /** 찾기와 같은 값: measureRepoEntries · measureDepth · classifyDir · dataKeys */
  measureContext(drive: { rootKey: string; rootPath: string; ownKeys: ReadonlySet<string>; skipKeys: ReadonlySet<string> }): dk.MeasureContext
  freeSpaceOf(path: string): Promise<{ freeBytes: number; totalBytes: number } | null>
  doneScan(scope: Pick<Scope, 'workspaceId'>): Promise<DiskScanTable | null>
  summaryOf(scan: Pick<DiskScanTable, 'summary_json'>): Partial<ScanSummary>
  /** 줄 하나를 한 칸에서 다른 칸으로 옮깁니다(합계 · 규칙 줄 · 드라이브 합) */
  moveLine(summary: Partial<ScanSummary>, row: Pick<DiskFindingTable, 'rule' | 'size_bytes' | 'shared_bytes' | 'root_key'>, from: SumBucket, to: SumBucket): void
  /** 한 번에 하나의 자리. 찾기의 running 과 비우기의 busy 가 서로 보입니다 */
  slot: { scanning(): boolean; busy: Busy | null; claim(next: Busy): boolean; release(mine: Busy): void }
  /** 서버가 닫혔는지(닫힌 뒤에 깨어난 비우기는 쓰지 않습니다) */
  isClosed(): boolean
  /** 꺼져 멈춘 찾기를 치웁니다(비우기의 쓸기는 cleanup 이 스스로 합니다) */
  sweep(scope: Scope): Promise<void>
}

interface RunningScan {
  scanId: DiskScanId
  workspaceId: string
  step: v1.DiskScanStep
  progress: v1.DiskScanState['progress']
  /** 'discard' = 버리고 그만, 'keep' = 여기까지만 보고 끝내기 */
  stop: 'discard' | 'keep' | null
  done: Promise<void>
}

type Sum = { count: number; bytes: number }
export type SummaryDrive = Omit<v1.DiskScannedDrive, 'present'>
/** 드라이브 하나의 저장소 셈(「코드를 두는 폴더」를 드라이브로 거를 때 씁니다) */
interface RepoCounts {
  repos: number
  idleRepos: number
  idleReposWithDirs: number
  recentRepos: number
  partialRepos: number
}

/** 끝날 때 한 번 셈해 둔 합계(뺌 · 되돌리기 · 비우기 때 고칩니다) */
export interface SummarySums {
  totals: v1.DiskResult['totals']
  all: Sum
  groups: v1.DiskGroupLine[]
  held: v1.DiskResult['held']
  heldCloud: Sum
  sharedBytes: number
  dismissed: number
  /** 규칙마다 "비울 것이 아님"으로 뺀 줄 수(올린 줄이 0 이어도 규칙 줄을 남기는 데 씁니다) */
  dismissedRules: Partial<Record<v1.DiskRule, number>>
  /** 이 프로그램이 비운 줄(state removed) · 찾은 뒤 바뀐 줄 수(changed) · 비우다 만 줄 수(partial · unverified). 앞선 판의 결과에는 없습니다 */
  removed?: Sum
  changed?: number
  broken?: number
  removedRules?: Partial<Record<v1.DiskRule, number>>
  /** 규칙마다 고를 수 없게 된 줄 수(changed · partial · unverified) */
  changedRules?: Partial<Record<v1.DiskRule, number>>
}

export interface ScanSummary {
  drives: SummaryDrive[]
  untouched: v1.DiskUntouched
  unjudged: Record<string, { big: Sum; old: Sum; shots: Sum }>
  folders: Record<string, number>
  sums: SummarySums
  /** 드라이브 번호 → 그 드라이브의 저장소 셈(계약 밖의 속 값. 앞선 판의 결과에는 없습니다) */
  repoStats?: Record<string, RepoCounts>
  /** 끝난 찾기의 마지막 걸음(멈춤 · 실패 때도 적습니다) */
  step?: v1.DiskScanStep
  /** drives[].freeBytes 를 잰 때. 없으면 'scan' */
  freeAsOf?: 'scan' | 'cleanup'
}

type Draft = Omit<DiskFindingTable, 'scan_id' | 'seq' | 'workspace_id'>
type FindingRow = DiskFindingTable
type SizeRow = DiskSizeRowTable

const iso = (ms: number | string | null): string | null => (ms === null ? null : new Date(Number(ms)).toISOString())
const n = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value))
const zero = (): Sum => ({ count: 0, bytes: 0 })
const ZERO_PROGRESS: v1.DiskScanState['progress'] = {
  drivesDone: 0, drivesTotal: 0, driveId: null, drive: null, driveScannedBytes: 0, doneDrives: [], current: null,
  entries: 0, files: 0, scannedBytes: 0, foundBytes: 0, repos: 0, compared: 0, candidates: 0,
}
const EMPTY_STATS: v1.DiskScanStats = {
  elapsedMs: 0, entries: 0, files: 0, unreadable: 0, vanished: 0, changed: 0, links: 0, truncated: false, stoppedBy: null, stoppedAt: null,
  overflow: { count: 0, bytes: 0 }, leftoverElsewhere: { count: 0, bytes: 0 }, hugeDirs: 0, dupSkippedGroups: 0, dupFloorBytes: LIMITS.dupMinBytes,
  repos: 0, idleRepos: 0, idleReposWithDirs: 0, recentRepos: 0, partialRepos: 0,
}
/** 똑같은 파일의 벌이 그대로 내는 상태 */
const DUP_MEMBER_STATES: ReadonlySet<string> = new Set(['listed', 'dismissed', 'removed', 'changed', 'partial', 'unverified'])
const EMPTY_UNTOUCHED: v1.DiskUntouched = { notEntered: 0, notEnteredTop: [], sizedOnly: { count: 0, bytes: 0 }, programDirs: 0, otherUsers: 0, links: 0 }

function chunked<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const fullKeyOf = dk.fullKeyOf
const isUnder = (key: string, parent: string): boolean => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`)
const dirKeyOf = (fullKey: string): string => fullKey.slice(0, Math.max(0, fullKey.lastIndexOf('/')))
/** 보여 줄 온 경로(드라이브 뿌리의 원래 모양 + 상대 경로). 경로는 늘 root_path 에서 만듭니다(root_key 로 만들지 않습니다) */
const pathOf = (rootPath: string, rel: string): string => (rel === '' ? rootPath : join(rootPath, ...rel.split('/')))
const extensionOf = (name: string): string => {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}
const surveyTypeGroup = (pathKey: string, extension: string): v1.TypeGroup => (extension === 'log' ? 'other' : typeGroupOf(kindByName(pathKey, extension, false) ?? 'document/other', extension))

const LOCKED_WHY = {
  personal: '개인 서류로 보이는 것 — 고를 수 없습니다',
  secret: '비밀 값 파일 — 고를 수 없습니다',
  received: '받은 자료의 원본 — 고를 수 없습니다',
  cloud: '동기화 폴더에 있음 — 고를 수 없습니다',
  kept: '똑같은 파일 가운데 남길 벌 — 고를 수 없습니다',
  'app-data': '프로그램이 자료를 두는 자리 — 고를 수 없습니다',
  'tool-home': '도구가 자료를 두는 자리 — 고를 수 없습니다',
  cache: '도구가 자료를 두는 자리 — 고를 수 없습니다',
  program: '프로그램이 깔린 것으로 보이는 폴더 — 고를 수 없습니다',
  'other-user': '다른 사용자의 폴더 — 고를 수 없습니다',
  appFile: '프로그램이 쓰는 자료 파일로 보임 — 고를 수 없습니다',
  folder: '폴더는 여기서 고르지 않습니다',
  dismissed: '비울 것이 아니라고 뺀 것 — 고를 수 없습니다',
  removed: '이 프로그램이 비운 것 — 고를 수 없습니다',
  changed: '찾은 뒤에 바뀌었거나 없어진 것 — 고를 수 없습니다',
} as const

/** 서버가 뜰 때 기록에 찍는 한 줄: 디스크 정리가 무엇을 훑게 되는지 */
export function diskStartupLine(env: Record<string, string | undefined> = process.env): string {
  const text = env[SANDBOX_ENV]?.trim()
  return text === undefined || text === '' ? '디스크 정리: 실제 드라이브' : `디스크 정리: 울타리 ${resolve(text)}`
}

/** 서버가 도는 소스 나무의 뿌리(service 와 web 이 든 폴더). 경로 셈만 합니다 — 디스크를 읽지 않습니다 */
function projectRootOf(): string | null {
  try {
    // …/service/apps/server/src/disk/service.ts → …/service → 그 윗폴더
    return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
  } catch {
    return null
  }
}

export type DiskService = ReturnType<typeof createDiskService>

export function createDiskService(deps: DiskDeps) {
  const { services } = deps
  const { store, clock, ids } = services
  const db = store.db
  const env = deps.env ?? process.env
  const sandboxText = env[SANDBOX_ENV]?.trim()
  const sandbox = sandboxText === undefined || sandboxText === '' ? null : resolve(sandboxText)
  const sandboxKey = sandbox === null ? null : toRootKey(sandbox)
  /** 울타리 안쪽의 폴더를 홈으로 받았는지(시험의 `drive-c/Users/<이름>` 꼴) */
  const innerHome = sandbox !== null && sandboxKey !== null && typeof deps.homeDir === 'string' && toRootKey(deps.homeDir) !== sandboxKey
  if (innerHome && !isUnder(toRootKey(deps.homeDir as string), sandboxKey as string)) throw new RagdbError('invalid_input', DISK_SANDBOX_HOME_MESSAGE)
  const homeDir = sandbox !== null ? (innerHome ? resolve(deps.homeDir as string) : sandbox) : deps.homeDir === undefined ? homedir() : deps.homeDir
  // 울타리 안쪽의 홈이면 알려진 곳을 그 홈 바로 아래에서만 찾습니다(환경 변수는 보지 않습니다 — 울타리 밖을 가리킬 수 있습니다).
  const placesInput: sv.FindPlacesInput = innerHome ? { env: {}, homeDir, sandbox: null } : { env, homeDir, sandbox }
  const caps: DiskScanCaps = {
    walkEntries: LIMITS.walkEntries,
    dirNames: LIMITS.dirNames,
    measureRepoEntries: LIMITS.measureRepoEntries,
    measureDepth: LIMITS.measureDepth,
    findingsPerRule: LIMITS.findingsPerRule,
    dupMinBytes: LIMITS.dupMinBytes,
    dupCandidates: LIMITS.dupCandidates,
    dupCopyPairs: LIMITS.dupCopyPairs,
    dupReadBudgetBytes: LIMITS.dupReadBudgetBytes,
    dupFileMaxBytes: LIMITS.dupFileMaxBytes,
    dupHeadCandidates: DUP_HEAD_CANDIDATES,
    bigFileBytes: LIMITS.bigFileBytes,
    oldMinBytes: LIMITS.oldMinBytes,
    sizeRows: LIMITS.sizeRows,
    folderMinBytes: LIMITS.folderMinBytes,
    folderRows: LIMITS.folderRows,
    folderCounters: LIMITS.folderCounters,
    ...deps.caps,
  }
  const freeSpaceOf = deps.freeSpace ?? ((path: string) => dk.freeSpaceOf(path, FREE_SPACE_TIMEOUT_MS))
  const lister: dk.DriveLister = deps.listDrives ?? dk.createDriveLister()
  const stopWaitMs = deps.stopWaitMs ?? STOP_WAIT_MS
  const running = new Map<string, RunningScan>()
  /** 서버를 닫았는지(닫힌 뒤에 깨어난 비우기는 장부에 쓰지 않습니다) */
  let closed = false
  /** 한 번에 하나의 자리: 찾기(running)와 비우기(busy)가 서로 봅니다. claim 은 동기 함수입니다(첫 await 앞에서 부릅니다) */
  const slot: DiskMaterials['slot'] = {
    busy: null,
    scanning: () => running.size > 0,
    claim(next) {
      if (running.size > 0 || slot.busy !== null) return false
      slot.busy = next
      return true
    },
    release(mine) {
      if (slot.busy === mine) slot.busy = null
    },
  }
  /** 끝난 찾기의 마지막 진행(다시 켜면 사라집니다) */
  const lastProgress = new Map<string, v1.DiskScanState['progress']>()

  const listDrives = (how: { cachedOnly?: boolean; fresh?: boolean } = {}): Promise<dk.DriveInfo[]> => lister({ sandbox, env, ...how })
  const cloudKeys = (): string[] => (innerHome ? [toRootKey(join(homeDir as string, 'OneDrive'))] : sv.cloudRootKeys(placesInput))
  const homeKeys: string[] = homeDir === null ? [] : [toRootKey(homeDir)]
  /** 환경 변수로 아는 운영체제 · 프로그램 폴더와 프로그램이 자료를 두는 자리. 울타리가 그 아래에 있으면 보지 않습니다(울타리 전체가 잠기지 않게) */
  const envKeysOf = (names: readonly string[]): string[] =>
    names
      .map((name) => env[name]?.trim())
      .filter((value): value is string => value !== undefined && value !== '')
      .map((value) => toRootKey(value))
      .filter((key) => sandboxKey === null || !isUnder(sandboxKey, key))
  const envKeys = { system: envKeysOf(['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData']), appData: envKeysOf(['LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP']) }

  /** 이 프로그램의 것(자료 폴더 밖): 서버가 도는 소스 나무 · 실행 파일 폴더 · 화면 폴더 */
  const ownExtraPaths = (): string[] => {
    const web = env.RAGDB_WEB_DIR?.trim()
    return [projectRootOf(), dirname(process.execPath), web === undefined || web === '' ? null : resolve(web)].filter((path): path is string => path !== null)
  }

  /** 이 프로그램의 것(들어가지 않는 폴더)의 열쇠 */
  async function ownKeysOf(): Promise<Set<string>> {
    if (deps.ownPaths !== undefined) return new Set(deps.ownPaths.map((path) => toRootKey(path)))
    const keys = await dk.dataKeysOf(services.home.root)
    for (const path of ownExtraPaths()) keys.add(toRootKey(path))
    return keys
  }

  /** 지우기 쪽이 쓰는 값: 위의 열쇠에 그 경로 모두의 실제 경로(realpath) 열쇠를 더합니다 */
  async function ownKeysDeep(): Promise<Set<string>> {
    const keys = await ownKeysOf()
    const paths = deps.ownPaths !== undefined ? [...deps.ownPaths] : [services.home.root, ...ownExtraPaths()]
    for (const key of await dk.realKeysOf(paths)) keys.add(key)
    return keys
  }

  /**
   * 동기화 폴더 아래인지. 환경 변수로 아는 OneDrive 뿌리에 더해 온 경로의 조각 이름으로도 봅니다. 틀려도 held-cloud 로 빠질 뿐입니다.
   * 시험용 울타리가 있으면 이름은 울타리 안쪽 조각만 봅니다.
   */
  const cloudKeyTest = (driveKeys: readonly string[]): ((fullKey: string) => boolean) => {
    const clouds = cloudKeys()
    const cloudBases = [...homeKeys, ...driveKeys]
    return (fullKey) => {
      if (clouds.some((cloudKey) => isUnder(fullKey, cloudKey))) return true
      const inner = sandboxKey === null ? fullKey : fullKey === sandboxKey ? '' : isUnder(fullKey, sandboxKey) ? fullKey.slice(sandboxKey.length + 1) : fullKey
      return dk.isCloudPathKey(inner) || dk.isShortCloudKey(fullKey, cloudBases)
    }
  }
  const placeKindTestOf = (known: ReadonlyArray<{ rootKey: string; kind: 'downloads' | 'desktop' | 'documents' }>, driveKeys: readonly string[]): ((fullKey: string) => dk.DiskPlaceKind) => {
    const placeContext: dk.PlaceKindContext = { known, homeKeys, driveKeys }
    return (fullKey) => dk.placeKindOfPath(fullKey, placeContext)
  }

  // ───────────────────────────── 장부 읽기 도우미 ─────────────────────────────

  /** 찾기 하나의 줄을 나눠 지웁니다(2,000줄씩, 조각 사이에 이벤트 루프를 내줍니다). 끝에 찾기 줄 자신을 지웁니다 */
  async function purgeScan(scanId: DiskScanId): Promise<void> {
    for (const table of ['disk_finding', 'disk_size_row'] as const) {
      for (;;) {
        const gone = await store.write(async (trx) => {
          const result = await sql`delete from ${sql.table(table)} where rowid in (select rowid from ${sql.table(table)} where scan_id = ${scanId} limit ${PURGE_CHUNK})`.execute(trx)
          return Number(result.numAffectedRows ?? 0)
        })
        if (gone < PURGE_CHUNK) break
        await tick()
      }
    }
    await store.write(async (trx) => {
      await trx.deleteFrom('disk_scan').where('id', '=', scanId).where('status', '!=', 'running').execute()
    })
  }

  /** 가장 최근의 끝난 찾기 하나만 남기고 옛 끝난 찾기를 치웁니다(도중에 서버가 꺼져 남은 것 포함) */
  async function purgeOldDone(workspaceId: string): Promise<void> {
    const done = await db.selectFrom('disk_scan').select('id').where('workspace_id', '=', workspaceId as DiskScanTable['workspace_id']).where('status', '=', 'done').orderBy('finished_at', 'desc').orderBy('started_at', 'desc').execute()
    for (const old of done.slice(1)) await purgeScan(old.id)
  }

  /** 서버가 꺼져 running 으로 남은 찾기를 실패로 바꾸고, 적다 만 줄을 지웁니다 */
  async function sweepStale(scope: Scope): Promise<void> {
    const rows = await db.selectFrom('disk_scan').select(['id', 'status']).where('workspace_id', '=', scope.workspaceId).where('status', 'in', ['running', 'done']).execute()
    const stale = rows.filter((row) => row.status === 'running' && !running.has(row.id)).map((row) => row.id)
    if (stale.length > 0) {
      await store.write(async (trx) => {
        await trx.updateTable('disk_scan').set({ status: 'failed', error: DISK_STALE_MESSAGE, finished_at: clock.now() }).where('workspace_id', '=', scope.workspaceId).where('status', '=', 'running').where('id', 'in', stale).execute()
        await trx.deleteFrom('disk_finding').where('workspace_id', '=', scope.workspaceId).where('scan_id', 'in', stale).execute()
        await trx.deleteFrom('disk_size_row').where('workspace_id', '=', scope.workspaceId).where('scan_id', 'in', stale).execute()
      })
    }
    // 끝난 찾기가 둘 넘게 남았으면(끝맺은 뒤 치우는 도중에 서버가 꺼짐) 가장 최근 것만 남깁니다. 찾기가 도는 동안에는 그 찾기가 스스로 치웁니다.
    if (running.size === 0 && rows.filter((row) => row.status === 'done').length > 1) await purgeOldDone(scope.workspaceId)
    // 꺼져 멈춘 비우기도 여기서 정직하게 닫습니다(모든 작업 공간).
    await cleanup.sweepRuns()
  }

  async function doneScan(scope: Pick<Scope, 'workspaceId'>): Promise<DiskScanTable | null> {
    const row = await db.selectFrom('disk_scan').selectAll().where('workspace_id', '=', scope.workspaceId).where('status', '=', 'done').orderBy('finished_at', 'desc').orderBy('started_at', 'desc').executeTakeFirst()
    return row ?? null
  }

  async function resultScan(scope: Scope): Promise<DiskScanTable> {
    await sweepStale(scope)
    const row = await doneScan(scope)
    if (row === null) throw new RagdbError('not_found', NO_RESULT_MESSAGE)
    return row
  }

  const statsOf = (row: DiskScanTable): v1.DiskScanStats => ({ ...EMPTY_STATS, ...parseJson<Partial<v1.DiskScanStats>>(row.stats_json, {}) })
  const summaryOf = (row: Pick<DiskScanTable, 'summary_json'>): Partial<ScanSummary> => parseJson<Partial<ScanSummary>>(row.summary_json, {})

  function stateOfRow(row: DiskScanTable): v1.DiskScanState {
    const live = running.get(row.id)
    return {
      scanId: row.id,
      status: row.status as v1.DiskScanState['status'],
      // 끝난 찾기는 적어 둔 마지막 걸음을 냅니다. 없으면(앞선 판의 줄) 상태로 미룹니다.
      step: live?.step ?? summaryOf(row).step ?? (row.status === 'done' ? 'saving' : 'walking'),
      progress: live !== undefined ? { ...live.progress, doneDrives: [...live.progress.doneDrives] } : (lastProgress.get(row.id) ?? ZERO_PROGRESS),
      error: row.error,
      startedAt: iso(row.started_at) as string,
      finishedAt: iso(row.finished_at),
      stats: row.stats_json === null ? null : statsOf(row),
    }
  }

  async function loadScan(scope: Scope, scanId: string): Promise<DiskScanTable> {
    await sweepStale(scope)
    const row = await db.selectFrom('disk_scan').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', scanId as DiskScanId).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `찾기를 찾지 못했습니다: ${scanId}`)
    return row
  }

  /**
   * 그 줄들 가운데 지금 받은 자료인 것의 자리(번호)를 돌려줍니다. 파일 줄은 그 온 경로가 받은 item 이면, 폴더 줄은 그 아래에 하나라도 있으면.
   * 이 PC의 디스크는 하나라 **모든 작업 공간**의 수집 경로를 봅니다(다른 작업 공간이 받은 원본도 올리지 않습니다).
   * 수집 경로마다 `item_key in (…)` 조각(폴더 줄은 범위 한 번)이고, 조각 사이에 이벤트 루프를 내줍니다.
   */
  async function receivedAmong(rows: ReadonlyArray<{ fullKey: string; isDir: boolean }>): Promise<Set<number>> {
    const out = new Set<number>()
    if (rows.length === 0) return out
    const sources = await db.selectFrom('source').select(['id', 'root_key']).where('root_key', 'is not', null).execute()
    for (const source of sources) {
      const rootKey = source.root_key as string
      const head = rootKey.endsWith('/') ? rootKey : `${rootKey}/`
      const live = () => db.selectFrom('item').select('item_key').where('source_id', '=', source.id).where('key_kind', '=', 'path').where('deleted_at', 'is', null)
      const files = new Map<string, number[]>()
      for (let at = 0; at < rows.length; at += 1) {
        const row = rows[at] as { fullKey: string; isDir: boolean }
        if (out.has(at)) continue
        if (!row.isDir) {
          if (!row.fullKey.startsWith(head)) continue
          const key = row.fullKey.slice(head.length)
          const same = files.get(key)
          if (same === undefined) files.set(key, [at])
          else same.push(at)
          continue
        }
        let hit
        if (row.fullKey.startsWith(head)) {
          const prefix = `${row.fullKey.slice(head.length)}/`
          // '/' 다음 글자는 '0' 입니다: prefix 로 시작하는 열쇠의 범위.
          hit = await live().where('item_key', '>=', prefix).where('item_key', '<', `${prefix.slice(0, -1)}0`).limit(1).executeTakeFirst()
        } else if (isUnder(rootKey, row.fullKey)) {
          hit = await live().limit(1).executeTakeFirst()
        }
        if (hit !== undefined) out.add(at)
      }
      for (const part of chunked([...files.keys()], KEY_CHUNK)) {
        for (const item of await live().where('item_key', 'in', part).execute()) for (const at of files.get(item.item_key) ?? []) out.add(at)
        if (files.size > KEY_CHUNK) await tick()
      }
    }
    return out
  }

  /** 드라이브 번호 → 그 찾기에서의 뿌리 열쇠. 그 찾기가 훑지 않은 번호면 어떤 줄과도 맞지 않는 값 */
  function driveRootKey(summary: Partial<ScanSummary>, driveId: string): string {
    const drive = (summary.drives ?? []).find((one) => one.id === driveId)
    return drive === undefined ? '\u0000' : toRootKey(drive.path)
  }

  // ───────────────────────────── 첫 화면 ─────────────────────────────

  function emptySums(): SummarySums {
    return { totals: { sure: zero(), likely: zero(), ask: zero() }, all: zero(), groups: [], held: { repos: 0, dirs: 0, bytes: 0 }, heldCloud: zero(), sharedBytes: 0, dismissed: 0, dismissedRules: {}, removed: zero(), changed: 0, broken: 0, removedRules: {}, changedRules: {} }
  }

  /** 규칙마다의 올린 줄 합 → 묶음 줄(큰 묶음부터. 줄이 없는 묶음도 0 으로 냅니다) */
  function groupsOf(byRule: ReadonlyMap<v1.DiskRule, Sum>, sums: Pick<SummarySums, 'dismissedRules' | 'removedRules' | 'changedRules'>): v1.DiskGroupLine[] {
    const { dismissedRules } = sums
    const removedRules = sums.removedRules ?? {}
    const changedRules = sums.changedRules ?? {}
    return v1.DISK_GROUPS.map((group) => {
      // 올린 줄(listed)이 있는 규칙과, 올린 줄은 없어도 뺀 줄 · 비운 줄 · 바뀐 줄이 남은 규칙을 냅니다(뒤의 것은 count 0 · bytes 0).
      // 마지막 줄을 "비울 것이 아님"으로 뺀 규칙이 응답에서 사라지면 화면이 되돌릴 줄을 찾을 길이 없습니다(findings?rule=…&state=dismissed).
      // 넷(listed · dismissed · removed · changed)이 모두 0 인 규칙만 답에서 빠집니다.
      const rules: v1.DiskRuleLine[] = v1.DISK_RULES.filter((rule) => v1.DISK_RULE_INFO[rule].group === group && ((byRule.get(rule)?.count ?? 0) > 0 || (dismissedRules[rule] ?? 0) > 0 || (removedRules[rule] ?? 0) > 0 || (changedRules[rule] ?? 0) > 0))
        .map((rule) => ({ rule, confidence: v1.DISK_RULE_INFO[rule].confidence, ...(byRule.get(rule) ?? { count: 0, bytes: 0 }), removed: removedRules[rule] ?? 0, changed: changedRules[rule] ?? 0 }))
        .sort((a, b) => b.bytes - a.bytes || b.count - a.count)
      return { group, count: rules.reduce((sum, rule) => sum + rule.count, 0), bytes: rules.reduce((sum, rule) => sum + rule.bytes, 0), rules }
    }).sort((a, b) => b.bytes - a.bytes || b.count - a.count)
  }

  /**
   * 합계에서 줄 하나를 한 칸(from)에서 빼서 다른 칸(to)에 더합니다. 뺌 · 되돌리기 · 비우기가 같은 트랜잭션에서 부릅니다.
   *   빼기 ('listed','dismissed') · 되돌리기 ('dismissed','listed') · 비움 ('listed','removed') · 바뀜 ('listed','changed') · 비우다 맒 ('listed','broken')
   * listed 에서 빼거나 더할 때만 totals · all · 규칙 합 · sharedBytes 를 고칩니다.
   */
  function adjustSums(sums: SummarySums, row: Pick<FindingRow, 'rule' | 'size_bytes' | 'shared_bytes'>, from: SumBucket, to: SumBucket): void {
    const rule = row.rule as v1.DiskRule
    const info = v1.DISK_RULE_INFO[rule]
    if (info === undefined || from === to) return
    const bytes = n(row.size_bytes)
    const byRule = new Map<v1.DiskRule, Sum>()
    for (const group of sums.groups) for (const line of group.rules) byRule.set(line.rule, { count: line.count, bytes: line.bytes })
    const bump = (rules: Partial<Record<v1.DiskRule, number>> | undefined, sign: 1 | -1): Partial<Record<v1.DiskRule, number>> => ({ ...rules, [rule]: Math.max(0, (rules?.[rule] ?? 0) + sign) })
    const apply = (bucket: SumBucket, sign: 1 | -1): void => {
      if (bucket === 'listed') {
        const mine = byRule.get(rule) ?? zero()
        byRule.set(rule, { count: Math.max(0, mine.count + sign), bytes: Math.max(0, mine.bytes + sign * bytes) })
        sums.totals[info.confidence] = { count: Math.max(0, sums.totals[info.confidence].count + sign), bytes: Math.max(0, sums.totals[info.confidence].bytes + sign * bytes) }
        sums.all = { count: sums.totals.sure.count + sums.totals.likely.count + sums.totals.ask.count, bytes: sums.totals.sure.bytes + sums.totals.likely.bytes + sums.totals.ask.bytes }
        sums.sharedBytes = Math.max(0, sums.sharedBytes + sign * n(row.shared_bytes))
      } else if (bucket === 'dismissed') {
        sums.dismissed = Math.max(0, sums.dismissed + sign)
        sums.dismissedRules = bump(sums.dismissedRules, sign)
      } else if (bucket === 'removed') {
        const removed = sums.removed ?? zero()
        sums.removed = { count: Math.max(0, removed.count + sign), bytes: Math.max(0, removed.bytes + sign * bytes) }
        sums.removedRules = bump(sums.removedRules, sign)
      } else {
        if (bucket === 'changed') sums.changed = Math.max(0, (sums.changed ?? 0) + sign)
        else sums.broken = Math.max(0, (sums.broken ?? 0) + sign)
        sums.changedRules = bump(sums.changedRules, sign)
      }
    }
    apply(from, -1)
    apply(to, 1)
    sums.groups = groupsOf(byRule, sums)
  }

  /** 줄 하나를 옮깁니다: 합계와 그 줄이 든 드라이브의 합(found · removed)을 함께 고칩니다 */
  function moveLine(summary: Partial<ScanSummary>, row: Pick<FindingRow, 'rule' | 'size_bytes' | 'shared_bytes' | 'root_key'>, from: SumBucket, to: SumBucket): void {
    if (summary.sums === undefined || from === to) return
    adjustSums(summary.sums, row, from, to)
    const bytes = n(row.size_bytes)
    const add = (sum: Sum | undefined, sign: 1 | -1): Sum => ({ count: Math.max(0, (sum?.count ?? 0) + sign), bytes: Math.max(0, (sum?.bytes ?? 0) + sign * bytes) })
    for (const drive of summary.drives ?? []) {
      if (toRootKey(drive.path) !== row.root_key) continue
      if (from === 'listed') drive.found = add(drive.found, -1)
      if (to === 'listed') drive.found = add(drive.found, 1)
      if (from === 'removed') drive.removed = add(drive.removed, -1)
      if (to === 'removed') drive.removed = add(drive.removed, 1)
    }
  }

  /** 앞선 판이 적은 드라이브 줄(walk · removed 가 없음)을 지금 꼴로 미루어 냅니다 */
  const driveOut = (drive: SummaryDrive): SummaryDrive => ({
    ...drive,
    walk: drive.walk ?? (drive.interrupted ? 'interrupted' : drive.entries === 0 && drive.truncated ? 'not-started' : drive.truncated ? 'cut' : 'full'),
    removed: drive.removed ?? zero(),
  })

  async function resultOf(scope: Scope, scan: DiskScanTable, present: ReadonlySet<string> | null): Promise<v1.DiskResult> {
    const summary = summaryOf(scan)
    const sums = summary.sums ?? emptySums()
    const unjudged = { big: zero(), old: zero(), shots: zero() }
    for (const one of Object.values(summary.unjudged ?? {})) {
      for (const tab of ['big', 'old', 'shots'] as const) {
        unjudged[tab].count += n(one[tab]?.count)
        unjudged[tab].bytes += n(one[tab]?.bytes)
      }
    }
    const since = await db.selectFrom('batch').select('id').where('workspace_id', '=', scope.workspaceId).where('started_at', '>', n(scan.finished_at)).limit(1).executeTakeFirst()
    return {
      scanId: scan.id,
      finishedAt: iso(scan.finished_at ?? scan.started_at) as string,
      totals: sums.totals,
      all: sums.all,
      // 앞선 판의 규칙 줄에는 removed · changed 칸이 없습니다 — 0 으로 채워 냅니다.
      groups: (sums.groups.length > 0 ? sums.groups : groupsOf(new Map(), emptySums())).map((group) => ({ ...group, rules: group.rules.map((line) => ({ ...line, removed: line.removed ?? 0, changed: line.changed ?? 0 })) })),
      held: sums.held,
      heldCloud: sums.heldCloud,
      sharedBytes: sums.sharedBytes,
      dismissed: sums.dismissed,
      removed: sums.removed ?? zero(),
      changed: sums.changed ?? 0,
      broken: sums.broken ?? 0,
      freeAsOf: summary.freeAsOf ?? 'scan',
      unjudged,
      receivedSince: since !== undefined,
      drives: (summary.drives ?? []).map((drive) => ({ ...driveOut(drive), present: present === null ? null : present.has(drive.id) })),
      untouched: summary.untouched ?? EMPTY_UNTOUCHED,
      stats: statsOf(scan),
    }
  }

  async function overview(scope: Scope, query: v1.DiskOverviewQuery = { drives: '1' }): Promise<v1.DiskOverview> {
    await sweepStale(scope)
    // drives=0 이면 드라이브를 건드리지 않습니다. 찾기가 도는 동안에는 기억해 둔 값만 냅니다(끊긴 드라이브에 걸리지 않게).
    const listed = query.drives === '1' ? await listDrives({ cachedOnly: running.size > 0 }) : null
    const done = await doneScan(scope)
    const scanned = done === null ? null : new Set((summaryOf(done).drives ?? []).map((drive) => drive.id))
    const drives: v1.DiskDrive[] = (listed ?? []).map((drive) => ({
      id: drive.id,
      label: drive.label,
      path: drive.path,
      kind: drive.kind,
      target: drive.target,
      selected: drive.kind === 'local' && (scanned === null || scanned.has(drive.id)),
      freeBytes: drive.freeBytes,
      totalBytes: drive.totalBytes,
    }))

    let latest: DiskScanTable | undefined
    for (const live of running.values()) if (live.workspaceId === scope.workspaceId) latest = await db.selectFrom('disk_scan').selectAll().where('id', '=', live.scanId).executeTakeFirst()
    latest ??= await db.selectFrom('disk_scan').selectAll().where('workspace_id', '=', scope.workspaceId).orderBy('started_at', 'desc').executeTakeFirst()

    return {
      drives,
      scan: latest === undefined ? null : stateOfRow(latest),
      result: done === null ? null : await resultOf(scope, done, listed === null ? null : new Set(listed.map((drive) => drive.id))),
      limits: { ...LIMITS },
      cleanup: await cleanup.info(scope),
    }
  }

  // ───────────────────────────── 비울 것 찾기 ─────────────────────────────

  async function finish(scope: Pick<Scope, 'workspaceId'>, scanId: DiskScanId, status: 'failed' | 'canceled', error: string | null, step: v1.DiskScanStep = running.get(scanId)?.step ?? 'walking'): Promise<void> {
    await store.write(async (trx) => {
      // 마지막 걸음을 적어 둡니다(끝난 뒤의 진행 답이 어디서 멈췄는지 말할 수 있게).
      await trx.updateTable('disk_scan').set({ status, error, finished_at: clock.now(), summary_json: JSON.stringify({ step } satisfies Partial<ScanSummary>) }).where('workspace_id', '=', scope.workspaceId as DiskScanTable['workspace_id']).where('id', '=', scanId).where('status', '=', 'running').execute()
      // 적다가 멈춘 줄은 남기지 않습니다(이 찾기의 줄뿐입니다 — 앞선 결과는 그대로 남습니다).
      await trx.deleteFrom('disk_finding').where('scan_id', '=', scanId).execute()
      await trx.deleteFrom('disk_size_row').where('scan_id', '=', scanId).execute()
    })
  }

  interface DriveRun {
    info: dk.DriveInfo
    rootKey: string
    out: dk.WalkDriveOutput | null
    summary: SummaryDrive
  }

  async function run(scope: Scope, scanId: DiskScanId, startedAt: number, state: RunningScan, wanted: readonly dk.DriveInfo[]): Promise<void> {
    const driveIds = wanted.map((drive) => drive.id)
    const stats: v1.DiskScanStats = { ...EMPTY_STATS, overflow: zero(), leftoverElsewhere: zero(), dupFloorBytes: caps.dupMinBytes }
    const stopNow = (): RunningScan['stop'] => state.stop
    const discarded = (): boolean => stopNow() === 'discard'
    const step = async (name: v1.DiskScanStep): Promise<boolean> => {
      state.step = name
      state.progress = { ...state.progress, current: null }
      await deps.onStep?.(name)
      await tick()
      return !discarded()
    }
    const canceledNow = (): Promise<void> => finish(scope, scanId, 'canceled', null)
    try {
      const nowMs = clock.now()

      // ── reading: 드라이브를 다시 확인하고, 훑는 데 쓸 열쇠들을 읽습니다. 받은 item 은 여기서 읽지 않습니다.
      if (!(await step('reading'))) return await canceledNow()
      let listed = await listDrives({ fresh: true })
      const pickedOf = (): dk.DriveInfo[] => listed.filter((drive) => drive.kind === 'local' && driveIds.includes(drive.id))
      // 고른 드라이브가 제때 답하지 않았으면(쉬던 디스크가 깨어나는 중) 조금 쉬었다가 몇 번 더 물어봅니다.
      for (let tries = 0; tries < DRIVE_RETRIES && pickedOf().length < driveIds.length; tries += 1) {
        await new Promise<void>((done) => setTimeout(done, deps.driveRetryWaitMs ?? DRIVE_RETRY_WAIT_MS))
        if (discarded()) return await canceledNow()
        listed = await listDrives({ fresh: true })
      }
      const picked = pickedOf()
      const clouds = cloudKeys()
      const ownKeys = await ownKeysOf()
      const known = (await sv.findKnownPlaces(placesInput)).map((place) => ({ rootKey: place.rootKey, kind: place.kind }))
      const dismissedKeys = new Set((await db.selectFrom('disk_dismiss').select(['root_key', 'path_key']).where('workspace_id', '=', scope.workspaceId).execute()).map((row) => fullKeyOf(row.root_key, row.path_key)))
      const blankSummary = (info: dk.DriveInfo): SummaryDrive => ({ id: info.id, label: info.label, path: info.path, entries: 0, files: 0, bytes: 0, found: zero(), unreadable: 0, truncated: false, interrupted: false, walk: 'full', removed: zero(), freeBytes: null, totalBytes: null, otherBytes: null })
      const drives: DriveRun[] = picked.map((info) => ({ info, rootKey: toRootKey(info.path), out: null, summary: blankSummary(info) }))
      // 골랐는데 끝내 답하지 않은 드라이브: 훑지 않고, 결과에 '끊김'으로 남겨 화면이 알리게 합니다(시작할 때 본 이름표 · 경로로).
      const silent: SummaryDrive[] = wanted.filter((info) => !picked.some((one) => one.id === info.id)).map((info) => ({ ...blankSummary(info), interrupted: true, walk: 'no-answer' as const }))
      const driveKeys = drives.map((drive) => drive.rootKey)
      // 지금 보이는 드라이브와, 골랐지만 답하지 않은 드라이브의 뿌리(울타리에서는 다른 드라이브가 폴더로 놓여 있어 들어가지 않게 합니다).
      const allDriveKeys = [...new Set([...listed, ...wanted].map((drive) => toRootKey(drive.path)))]
      // 동기화 폴더 판정 · 알려진 곳의 갈래는 지우기 직전의 다시 확인과 같은 함수입니다(cloudKeyTest · placeKindTestOf).
      const isCloudKey = cloudKeyTest(driveKeys)
      const placeKindOf = placeKindTestOf(known, driveKeys)
      if (drives.length === 0) return await finish(scope, scanId, 'failed', DISK_NO_ANSWER_MESSAGE)

      // ── walking: 고른 드라이브를 차례로 하나씩 훑습니다.
      if (!(await step('walking'))) return await canceledNow()
      const shared: dk.WalkShared = { entriesLeft: caps.walkEntries, pairsLeft: caps.dupCopyPairs, dupFloorBytes: caps.dupMinBytes }
      const walkCaps: dk.WalkCaps = {
        dirNames: caps.dirNames,
        measureRepoEntries: caps.measureRepoEntries,
        measureDepth: caps.measureDepth,
        findingsPerRule: caps.findingsPerRule,
        dupCandidates: caps.dupCandidates,
        bigFileBytes: caps.bigFileBytes,
        oldMinBytes: caps.oldMinBytes,
        oldAgeMs: LIMITS.oldYears * YEAR_MS,
        sizeRows: caps.sizeRows,
        folderMinBytes: caps.folderMinBytes,
        folderRows: caps.folderRows,
        folderCounters: caps.folderCounters,
        notEnteredTop: NOT_ENTERED_TOP,
      }
      state.progress = { ...state.progress, drivesTotal: drives.length }
      const base = { entries: 0, files: 0, bytes: 0, foundBytes: 0, repos: 0 }
      let rootBlocked = false
      for (const drive of drives) {
        if (stats.stoppedBy !== null) {
          // 앞선 드라이브에서 훑기를 끝냈습니다: 남은 드라이브는 훑지 않습니다.
          drive.summary.truncated = true
          drive.summary.walk = 'not-started'
          continue
        }
        state.progress = { ...state.progress, driveId: drive.info.id, drive: drive.info.label, driveScannedBytes: 0, current: null }
        await deps.onDrive?.(drive.info.id)
        if (discarded()) return await canceledNow()
        const out = await dk.walkDrive({
          rootAbs: drive.info.path,
          rootKey: drive.rootKey,
          nowMs,
          homeKeys,
          knownKeys: known.map((place) => place.rootKey),
          ownKeys,
          // 다른 드라이브(울타리에서는 울타리 안의 가짜 드라이브 폴더)는 이 드라이브를 훑을 때 들어가지 않습니다.
          skipKeys: new Set(allDriveKeys.filter((key) => key !== drive.rootKey)),
          areaOf: (relSegs, fullKey) => dk.areaOf(relSegs, { fullKey, homeKeys, envKeys }),
          isCloudKey,
          typeGroupOf: surveyTypeGroup,
          placeKindOf,
          caps: walkCaps,
          shared,
          ...deps.walk,
          stop: () => state.stop,
          onProgress: (progress) => {
            state.progress = {
              ...state.progress,
              current: progress.current,
              driveScannedBytes: progress.bytes,
              entries: base.entries + progress.entries,
              files: base.files + progress.files,
              scannedBytes: base.bytes + progress.bytes,
              foundBytes: base.foundBytes + progress.foundBytes,
              repos: base.repos + progress.repos,
            }
          },
        })
        if (out.stopped === 'discard' || discarded()) return await canceledNow()
        stats.entries += out.entries
        // 드라이브 뿌리의 목록조차 읽지 못했습니다(권한 · 잠김): 항목이 0 인 빈 결과로 앞선 결과를 덮지 않게, 끊긴 것과 같이 다룹니다.
        const rootUnreadable = out.entries === 0 && out.unreadable > 0 && out.stopped === null
        if (rootUnreadable && !out.interrupted) rootBlocked = true
        if (out.interrupted || rootUnreadable) {
          // 훑는 도중 끊긴 드라이브: 여기서 얻은 것을 모두 버립니다.
          drive.summary.interrupted = true
          drive.summary.walk = out.interrupted ? 'interrupted' : 'unreadable'
          drive.summary.unreadable = out.unreadable
          drive.summary.entries = out.entries
          state.progress = { ...state.progress, drivesDone: state.progress.drivesDone + 1, doneDrives: [...state.progress.doneDrives, { label: drive.info.label, entries: out.entries, foundBytes: 0 }] }
          base.entries += out.entries
          continue
        }
        drive.out = out
        drive.summary = { ...drive.summary, entries: out.entries, files: out.files, bytes: out.bytes, unreadable: out.unreadable, truncated: out.truncated, walk: out.truncated ? 'cut' : 'full' }
        base.entries += out.entries
        base.files += out.files
        base.bytes += out.bytes
        base.foundBytes += out.foundBytes
        base.repos += out.repos
        state.progress = { ...state.progress, drivesDone: state.progress.drivesDone + 1, doneDrives: [...state.progress.doneDrives, { label: drive.info.label, entries: out.entries, foundBytes: out.foundBytes }] }
        if (out.stopped === 'keep' || out.stopped === 'limit') {
          stats.stoppedBy = out.stopped === 'keep' ? 'user' : 'limit'
          stats.stoppedAt = drive.info.label
          stats.truncated = true
          // 「여기까지만」 · 항목 윗선으로 끝낸 드라이브도 도중까지만 훑은 것입니다.
          drive.summary.truncated = true
          drive.summary.walk = 'cut'
        }
        await tick()
      }
      // 「여기까지만 보고 끝내기」는 훑기를 끝내는 데 썼습니다. 견주기는 그대로 합니다(견주는 도중에 다시 누르면 남은 견주기를 건너뜁니다).
      if (stopNow() === 'keep') state.stop = null
      const walked = drives.filter((drive): drive is DriveRun & { out: dk.WalkDriveOutput } => drive.out !== null)
      // 멀쩡한 드라이브가 하나도 없으면 실패로 끝내 앞선 결과를 남깁니다.
      if (walked.length === 0) return await finish(scope, scanId, 'failed', rootBlocked ? DISK_ROOT_UNREADABLE_MESSAGE : DISK_INTERRUPTED_MESSAGE)
      for (const drive of walked) {
        stats.files += drive.out.files
        stats.unreadable += drive.out.unreadable
        stats.links += drive.out.links
        stats.hugeDirs += drive.out.hugeDirs
        stats.repos += drive.out.repos
        stats.overflow.count += drive.out.overflow.count
        stats.overflow.bytes += drive.out.overflow.bytes
        stats.leftoverElsewhere.count += drive.out.leftoverElsewhere.count
        stats.leftoverElsewhere.bytes += drive.out.leftoverElsewhere.bytes
        stats.dupSkippedGroups += drive.out.skippedPairs
        if (drive.out.truncated) stats.truncated = true
      }

      // ── comparing: 담아 둔 후보끼리 앞부분 → 전체를 견줍니다(드라이브를 넘나들며).
      if (!(await step('comparing'))) return await canceledNow()
      interface Cand {
        drive: DriveRun
        rel: string
        name: string
        fullKey: string
        size: number
        mtime: number
        placeKind: dk.DiskPlaceKind
      }
      const toCand = (drive: DriveRun, one: dk.DupDraft): Cand => ({ drive, rel: one.rel, name: one.name, fullKey: fullKeyOf(drive.rootKey, toPathKey(one.rel)), size: one.sizeBytes, mtime: one.mtimeMs, placeKind: one.placeKind })
      let loose: Cand[] = []
      const pool: Cand[] = []
      for (const drive of walked) {
        for (const one of drive.out.candidates) loose.push(toCand(drive, one))
        for (const one of drive.out.pairCandidates) pool.push(toCand(drive, one))
      }
      // 아랫선은 드라이브를 넘어 하나입니다: 뒤의 드라이브에서 오른 값으로 앞의 후보도 다시 거르고, 합쳐서 윗선을 넘으면 더 올립니다.
      loose = loose.filter((one) => one.size >= shared.dupFloorBytes)
      while (loose.length > caps.dupCandidates) {
        shared.dupFloorBytes = Math.max(1, shared.dupFloorBytes) * 2
        const floor = shared.dupFloorBytes
        loose = loose.filter((one) => one.size >= floor)
      }
      stats.dupFloorBytes = shared.dupFloorBytes
      for (const one of loose) pool.push(one)
      const same = await dk.findSameFiles({
        candidates: pool.map((one, id) => ({ id, rootAbs: one.drive.info.path, relPath: one.rel, fullKey: one.fullKey, sizeBytes: one.size, mtimeMs: one.mtime })),
        cloudKeys: clouds,
        isCanceled: discarded,
        stopEarly: () => stopNow() === 'keep',
        onCandidates: (total) => {
          state.progress.candidates = total
        },
        onCompared: (done) => {
          state.progress.compared = done
        },
        readBudgetBytes: caps.dupReadBudgetBytes,
        fileMaxBytes: caps.dupFileMaxBytes,
        headMaxCandidates: caps.dupHeadCandidates,
      })
      if (same.canceled || discarded()) return await canceledNow()
      stats.changed += same.changed
      stats.vanished += same.vanished
      stats.unreadable += same.unreadable
      stats.dupSkippedGroups += same.skippedGroups
      if (stopNow() === 'keep' && stats.stoppedBy === null) {
        stats.stoppedBy = 'user'
        stats.stoppedAt = walked[walked.length - 1]?.info.label ?? null
      }

      // ── saving ①: 받은 것 가리기 — 남은 것만 장부에 묻습니다.
      if (!(await step('saving'))) return await canceledNow()
      const fileDrafts: Array<{ drive: DriveRun; draft: dk.FileDraft; fullKey: string }> = []
      const dirUnits: Array<{ drive: DriveRun; unit: dk.DevUnit; baseRel: string; dirs: Array<{ dir: dk.DevDirScan; rel: string; fullKey: string }> }> = []
      for (const drive of walked) {
        for (const draft of drive.out.drafts) fileDrafts.push({ drive, draft, fullKey: fullKeyOf(drive.rootKey, toPathKey(draft.rel)) })
        for (const unit of drive.out.units) {
          // 저장소 밖의 덩어리: 그 폴더가 든 자리를 '저장소'의 자리로 적습니다.
          const baseRel = unit.kind === 'repo' ? unit.rel : unit.rel.includes('/') ? unit.rel.slice(0, unit.rel.lastIndexOf('/')) : ''
          dirUnits.push({ drive, unit, baseRel, dirs: unit.scan.dirs.map((dir) => {
            const rel = baseRel === '' ? dir.rel : `${baseRel}/${dir.rel}`
            return { dir, rel, fullKey: fullKeyOf(drive.rootKey, toPathKey(rel)) }
          }) })
        }
      }
      const members = same.groups.flatMap((group) => group.map((id) => pool[id] as Cand))
      const asked: Array<{ fullKey: string; isDir: boolean }> = [
        ...fileDrafts.map((one) => ({ fullKey: one.fullKey, isDir: false })),
        ...dirUnits.flatMap((one) => one.dirs.map((dir) => ({ fullKey: dir.fullKey, isDir: true }))),
        ...members.map((one) => ({ fullKey: one.fullKey, isDir: false })),
      ]
      const got = await receivedAmong(asked)
      if (discarded()) return await canceledNow()
      const receivedFiles = new Set<string>()
      const receivedDirs = new Set<string>()
      asked.forEach((one, at) => {
        if (got.has(at)) (one.isDir ? receivedDirs : receivedFiles).add(one.fullKey)
      })

      const blank = { survey_id: '', shared_bytes: null, size_floor: 0, file_count: null, repo_no: null, repo_name: null, repo_rel: null, repo_touched_ms: null, remake: null, dup_group: null, keep_why: null } as const
      const knownKind = (kind: dk.DiskPlaceKind): string | null => (kind === 'downloads' || kind === 'desktop' || kind === 'documents' ? kind : null)
      const fileRow = (drive: DriveRun, one: { rel: string; name: string; sizeBytes: number; mtimeMs: number; placeKind: dk.DiskPlaceKind }, rule: v1.DiskRule, detail: string | null, fileState: Draft['state']): Draft => ({
        ...blank,
        root_key: drive.rootKey,
        root_path: drive.info.path,
        place_label: drive.info.label,
        rel_path: one.rel,
        path_key: toPathKey(one.rel),
        name: one.name,
        entry_kind: 'file',
        rule,
        state: fileState,
        size_bytes: one.sizeBytes,
        mtime_ms: one.mtimeMs,
        detail,
        place_kind: knownKind(one.placeKind),
      })
      // 파일 규칙의 줄(받은 원본은 뺍니다)
      const drafts = new Map<string, Draft>()
      {
        // 규칙마다의 윗선은 드라이브를 넘어 하나입니다: 큰 것부터 남기고(같으면 경로 차례), 밀려난 것은 수와 크기만 셉니다.
        const byRule = new Map<string, typeof fileDrafts>()
        for (const one of fileDrafts) {
          if (receivedFiles.has(one.fullKey)) continue
          const list = byRule.get(one.draft.rule)
          if (list === undefined) byRule.set(one.draft.rule, [one])
          else list.push(one)
        }
        for (const list of byRule.values()) {
          list.sort((a, b) => b.draft.sizeBytes - a.draft.sizeBytes || (a.fullKey < b.fullKey ? -1 : a.fullKey > b.fullKey ? 1 : 0))
          list.forEach((one, at) => {
            if (at < caps.findingsPerRule) drafts.set(one.fullKey, fileRow(one.drive, one.draft, one.draft.rule, one.draft.detail, one.draft.state))
            else {
              stats.overflow.count += 1
              stats.overflow.bytes += one.draft.sizeBytes
            }
          })
        }
      }

      // 부품 · 빌드 폴더(받은 것을 가린 뒤에 판정합니다)
      let dirDrafts: Draft[] = []
      let repoNo = 0
      const repoStats: Record<string, RepoCounts> = {}
      for (const drive of walked) repoStats[drive.info.id] = { repos: drive.out.repos, idleRepos: 0, idleReposWithDirs: 0, recentRepos: 0, partialRepos: 0 }
      for (const { drive, unit, baseRel, dirs } of dirUnits) {
        const isRepo = unit.kind === 'repo'
        const scan = unit.scan
        const mine = repoStats[drive.info.id] as RepoCounts
        // 홈 밖의 저장소: "30일 넘게 손대지 않음"이 "쓰지 않음"은 아닙니다 — 확실에 두지 않습니다.
        // 홈이 이 드라이브에 있고 저장소가 그 아래일 때만 '홈 아래'입니다(울타리에서는 둘째 드라이브가 홈 폴더 안에 놓이지만 다른 드라이브입니다).
        const away = awayFromHome(drive.rootKey, unit.rel)
        const relOf = new Map(dirs.map((one) => [one.dir, one] as const))
        // 판정은 순수 함수 하나가 합니다(지우기 직전의 다시 확인이 같은 함수를 지금 값으로 다시 돕니다).
        const judged = dk.judgeRepoDirs(scan, { isRepo, away, received: (dir) => receivedDirs.has((relOf.get(dir) as { fullKey: string }).fullKey), nowMs })
        const { repoPartial, recent } = judged
        if (repoPartial) {
          stats.partialRepos += 1
          mine.partialRepos += 1
        }
        if (isRepo) {
          if (recent) {
            stats.recentRepos += 1
            mine.recentRepos += 1
          } else {
            stats.idleRepos += 1
            mine.idleRepos += 1
          }
        }
        const baseName = isRepo ? unit.rel.slice(unit.rel.lastIndexOf('/') + 1) : baseRel === '' ? drive.info.label : baseRel.slice(baseRel.lastIndexOf('/') + 1)
        let listedDirs = 0
        let no: number | null = null
        for (const verdict of judged.dirs) {
          const dir = verdict.dir
          const { rel } = relOf.get(dir) as { rel: string }
          const { rule, detail } = verdict
          if (no === null) {
            repoNo += 1
            no = repoNo
          }
          if (verdict.state === 'listed') listedDirs += 1
          dirDrafts.push({
            ...blank,
            root_key: drive.rootKey,
            root_path: drive.info.path,
            place_label: drive.info.label,
            rel_path: rel,
            path_key: toPathKey(rel),
            name: dir.name,
            entry_kind: 'dir',
            rule,
            state: verdict.state,
            size_bytes: dir.bytes,
            shared_bytes: dir.sharedBytes,
            size_floor: dir.partial ? 1 : 0,
            file_count: dir.files,
            mtime_ms: null,
            detail,
            repo_no: no,
            repo_name: baseName,
            repo_rel: baseRel,
            repo_touched_ms: isRepo ? scan.lastTouchedMs : null,
            remake: verdict.remake,
            place_kind: null,
          })
        }
        if (isRepo && !recent && listedDirs > 0) {
          stats.idleReposWithDirs += 1
          mine.idleReposWithDirs += 1
        }
      }
      // 규칙마다의 윗선: 큰 것부터 남깁니다(같으면 경로 차례).
      {
        const byRule = new Map<string, Draft[]>()
        for (const draft of dirDrafts) {
          const list = byRule.get(draft.rule)
          if (list === undefined) byRule.set(draft.rule, [draft])
          else list.push(draft)
        }
        const keptDirs = new Set<Draft>()
        for (const list of byRule.values()) {
          list.sort((a, b) => n(b.size_bytes) - n(a.size_bytes) || (a.path_key < b.path_key ? -1 : a.path_key > b.path_key ? 1 : 0))
          list.forEach((draft, at) => {
            if (at < caps.findingsPerRule) keptDirs.add(draft)
            else {
              stats.overflow.count += 1
              stats.overflow.bytes += n(draft.size_bytes)
            }
          })
        }
        dirDrafts = dirDrafts.filter((draft) => keptDirs.has(draft))
      }

      // 똑같은 파일 묶음: 받은 원본은 남길 벌이 됩니다.
      {
        type Role = { cand: Cand; rule: 'dup-copy' | 'dup-elsewhere'; kept: dk.KeepWhy | null; detail: string | null }
        const groups: Array<{ staying: Role[]; gain: number }> = []
        for (const group of same.groups) {
          const mine = group.map((id) => pool[id] as Cand).sort((a, b) => (a.fullKey < b.fullKey ? -1 : a.fullKey > b.fullKey ? 1 : 0))
          const keys = new Set(mine.map((one) => one.fullKey))
          const isReceived = (one: Cand): boolean => receivedFiles.has(one.fullKey)
          const roles: Role[] = []
          const rest: Cand[] = []
          for (const one of mine) {
            // 이름이 복사본 꼴이고 같은 폴더에 본디 이름의 벌이 같은 묶음에 있으면 확실한 복사본입니다(받은 원본은 빼고).
            const original = isReceived(one) ? null : dk.copyOriginalName(one.name)
            if (original !== null && keys.has(`${dirKeyOf(one.fullKey)}/${toPathKey(original)}`)) roles.push({ cand: one, rule: 'dup-copy', kept: null, detail: original })
            else rest.push(one)
          }
          const pickedKeep = dk.pickKeeper(
            rest.map((one) => ({
              received: isReceived(one),
              placeKind: one.placeKind,
              dirParts: [one.drive.info.label, ...one.rel.split('/').slice(0, -1)],
              mtimeMs: one.mtime,
            })),
          )
          rest.forEach((one, at) => roles.push({ cand: one, rule: 'dup-elsewhere', kept: pickedKeep.keep.includes(at) ? pickedKeep.why : null, detail: pickedKeep.keep.length === 0 ? pickedKeep.undecidedWhy : null }))

          // 한 줄이 두 규칙에 맞으면 더 확실한 쪽 하나에만 올립니다. 파일 규칙이 이기면 그 벌은 묶음에서 빠집니다.
          const staying = roles.filter((role) => {
            if (role.kept !== null) return true
            const fileRule = drafts.get(role.cand.fullKey)
            return fileRule === undefined || dk.strongerRule(role.rule, fileRule.rule as v1.DiskRule) === role.rule
          })
          const keepers = staying.filter((role) => role.kept !== null)
          const spares = staying.filter((role) => role.kept === null)
          // 남기지 않을 벌이 없는 묶음, 남길 벌을 못 정했는데 벌이 하나뿐인 묶음은 버립니다(파일 규칙의 줄은 그대로 둡니다).
          if (spares.length === 0 || (keepers.length === 0 && spares.length < 2)) continue
          const spareBytes = spares.reduce((sum, role) => sum + role.cand.size, 0)
          groups.push({ staying, gain: keepers.length > 0 ? spareBytes : spareBytes - Math.max(...spares.map((role) => role.cand.size)) })
        }
        // 규칙마다의 윗선은 묶음째로, 얻는 크기가 큰 묶음부터 채웁니다.
        groups.sort((a, b) => b.gain - a.gain)
        const used = { 'dup-copy': 0, 'dup-elsewhere': 0 }
        let groupNo = 0
        for (const group of groups) {
          const need = { 'dup-copy': 0, 'dup-elsewhere': 0 }
          for (const role of group.staying) need[role.rule] += 1
          if (used['dup-copy'] + need['dup-copy'] > caps.findingsPerRule || used['dup-elsewhere'] + need['dup-elsewhere'] > caps.findingsPerRule) {
            for (const role of group.staying) {
              if (role.kept !== null) continue
              stats.overflow.count += 1
              stats.overflow.bytes += role.cand.size
            }
            continue
          }
          used['dup-copy'] += need['dup-copy']
          used['dup-elsewhere'] += need['dup-elsewhere']
          groupNo += 1
          for (const role of group.staying) {
            const draft = fileRow(role.cand.drive, { rel: role.cand.rel, name: role.cand.name, sizeBytes: role.cand.size, mtimeMs: role.cand.mtime, placeKind: role.cand.placeKind }, role.rule, role.detail, role.kept !== null ? 'kept' : 'listed')
            draft.dup_group = groupNo
            draft.keep_why = role.kept
            drafts.set(role.cand.fullKey, draft)
          }
        }
      }

      // ── saving ②: 뺀 것과 맞추고, 나눠 적으며 합계를 셈합니다.
      const allDrafts: Draft[] = [...drafts.values(), ...dirDrafts]
      drafts.clear()
      const sums = emptySums()
      const byRule = new Map<v1.DiskRule, Sum>()
      const heldRepos = new Set<number>()
      const foundByRoot = new Map<string, Sum>()
      let seq = 0
      for (let from = 0; from < allDrafts.length; from += SAVE_SLICE) {
        if (discarded()) return await canceledNow()
        // 조각마다 그 자리에서 줄을 만들어 씁니다.
        const slice: FindingRow[] = []
        for (const draft of allDrafts.slice(from, from + SAVE_SLICE)) {
          // 뺀 자리는 온 경로로 견줍니다(옛 꼴로 적힌 뺀 자리도 온 경로가 같아 그대로 듣습니다).
          const saved = draft.state === 'listed' && dismissedKeys.has(fullKeyOf(draft.root_key, draft.path_key)) ? 'dismissed' : draft.state
          const rule = draft.rule as v1.DiskRule
          const info = v1.DISK_RULE_INFO[rule]
          const bytes = n(draft.size_bytes)
          if (saved === 'listed') {
            sums.totals[info.confidence].count += 1
            sums.totals[info.confidence].bytes += bytes
            const mine = byRule.get(rule) ?? zero()
            byRule.set(rule, { count: mine.count + 1, bytes: mine.bytes + bytes })
            sums.sharedBytes += n(draft.shared_bytes)
            const found = foundByRoot.get(draft.root_key) ?? zero()
            foundByRoot.set(draft.root_key, { count: found.count + 1, bytes: found.bytes + bytes })
          } else if (saved === 'held-recent') {
            sums.held.dirs += 1
            sums.held.bytes += bytes
            if (draft.repo_no !== null) heldRepos.add(draft.repo_no)
          } else if (saved === 'held-cloud') {
            sums.heldCloud.count += 1
            sums.heldCloud.bytes += bytes
          } else if (saved === 'dismissed') {
            sums.dismissed += 1
            sums.dismissedRules[rule] = (sums.dismissedRules[rule] ?? 0) + 1
          }
          slice.push({ ...draft, state: saved, scan_id: scanId, seq, workspace_id: scope.workspaceId as FindingRow['workspace_id'] })
          seq += 1
        }
        let alive = true
        await store.write(async (trx) => {
          const fresh = await trx.selectFrom('disk_scan').select('status').where('id', '=', scanId).executeTakeFirst()
          if (fresh === undefined || fresh.status !== 'running') {
            alive = false
            return
          }
          for (const part of chunked(slice, INSERT_CHUNK)) await trx.insertInto('disk_finding').values(part).execute()
        })
        if (!alive) return
        await tick()
      }
      sums.held.repos = heldRepos.size
      sums.all = { count: sums.totals.sure.count + sums.totals.likely.count + sums.totals.ask.count, bytes: sums.totals.sure.bytes + sums.totals.likely.bytes + sums.totals.ask.bytes }
      sums.groups = groupsOf(byRule, sums)

      // ── saving ③: 크기 줄. 번호는 갈래 안에서 모든 드라이브의 담은 줄을 합쳐 큰 것부터(같으면 경로 열쇠 차례), 0 부터.
      const unjudged: ScanSummary['unjudged'] = {}
      const folders: ScanSummary['folders'] = {}
      const sizeRows: SizeRow[] = []
      const sizeBase = (drive: DriveRun, tab: string, rel: string, name: string): Omit<SizeRow, 'no' | 'entry_kind' | 'size_bytes' | 'size_floor' | 'file_count' | 'mtime_ms' | 'area'> => ({
        scan_id: scanId,
        tab,
        workspace_id: scope.workspaceId as SizeRow['workspace_id'],
        drive_id: drive.info.id,
        drive_label: drive.info.label,
        root_key: drive.rootKey,
        root_path: drive.info.path,
        rel_path: rel,
        path_key: toPathKey(rel),
        name,
      })
      const numbered = (rows: Array<Omit<SizeRow, 'no'>>): void => {
        rows.sort((a, b) => n(b.size_bytes) - n(a.size_bytes) || (a.path_key < b.path_key ? -1 : a.path_key > b.path_key ? 1 : a.drive_id < b.drive_id ? -1 : 1))
        rows.forEach((row, no) => sizeRows.push({ ...row, no }))
      }
      for (const tab of ['big', 'old', 'shots'] as const) {
        const rows: Array<Omit<SizeRow, 'no'>> = []
        for (const drive of walked) {
          ;(unjudged[drive.info.id] ??= { big: zero(), old: zero(), shots: zero() })[tab] = { ...drive.out.sizeSums[tab] }
          for (const one of drive.out.sizeRows[tab]) rows.push({ ...sizeBase(drive, tab, one.rel, one.name), entry_kind: 'file', size_bytes: one.sizeBytes, size_floor: 0, file_count: null, mtime_ms: one.mtimeMs, area: one.area })
        }
        numbered(rows)
      }
      {
        const rows: Array<Omit<SizeRow, 'no'>> = []
        for (const drive of walked) {
          folders[drive.info.id] = drive.out.folders.length
          for (const one of drive.out.folders) rows.push({ ...sizeBase(drive, 'folders', one.rel, one.name), entry_kind: 'dir', size_bytes: one.bytes, size_floor: one.floor ? 1 : 0, file_count: one.files, mtime_ms: null, area: one.area })
        }
        numbered(rows)
      }
      for (const slice of chunked(sizeRows, SAVE_SLICE)) {
        if (discarded()) return await canceledNow()
        let alive = true
        await store.write(async (trx) => {
          const fresh = await trx.selectFrom('disk_scan').select('status').where('id', '=', scanId).executeTakeFirst()
          if (fresh === undefined || fresh.status !== 'running') {
            alive = false
            return
          }
          for (const part of chunked(slice, INSERT_CHUNK)) await trx.insertInto('disk_size_row').values(part).execute()
        })
        if (!alive) return
        await tick()
      }

      // ── saving ④: 드라이브마다 남은 공간.
      const untouched: v1.DiskUntouched = { notEntered: 0, notEnteredTop: [], sizedOnly: zero(), programDirs: 0, otherUsers: 0, links: 0 }
      for (const drive of walked) {
        if (discarded()) return await canceledNow()
        const space = await freeSpaceOf(drive.info.path).catch(() => null)
        drive.summary.found = foundByRoot.get(drive.rootKey) ?? zero()
        if (space !== null) {
          drive.summary.freeBytes = space.freeBytes
          drive.summary.totalBytes = space.totalBytes
          drive.summary.otherBytes = Math.max(0, space.totalBytes - space.freeBytes - drive.out.bytes)
        }
        untouched.notEntered += drive.out.notEntered
        for (const one of drive.out.notEnteredTop) if (untouched.notEnteredTop.length < NOT_ENTERED_TOP) untouched.notEnteredTop.push({ path: pathOf(drive.info.path, one.rel), area: one.area })
        untouched.sizedOnly.count += drive.out.sizedOnly.count
        untouched.sizedOnly.bytes += drive.out.sizedOnly.bytes
        untouched.programDirs += drive.out.programDirs
        untouched.otherUsers += drive.out.otherUsers
        untouched.links += drive.out.links
      }
      if (discarded()) return await canceledNow()

      // ── saving ⑤ ⑥: 합계를 넣고 '끝남'으로 바꿉니다(한 번의 쓰기). 이 쓰기 전에는 새 줄이 어디에도 보이지 않습니다.
      const finishedAt = clock.now()
      stats.elapsedMs = Math.max(0, finishedAt - startedAt)
      const summary: ScanSummary = { drives: [...drives.map((drive) => drive.summary), ...silent], untouched, unjudged, folders, sums, repoStats, step: 'saving', freeAsOf: 'scan' }
      let ended = false
      await store.write(async (trx) => {
        const fresh = await trx.selectFrom('disk_scan').select('status').where('id', '=', scanId).executeTakeFirst()
        if (fresh === undefined || fresh.status !== 'running') return
        await trx.updateTable('disk_scan').set({ status: 'done', error: null, stats_json: JSON.stringify(stats), summary_json: JSON.stringify(summary), finished_at: finishedAt }).where('id', '=', scanId).execute()
        ended = true
      })
      if (!ended) return

      // ── saving ⑦: 앞선 찾기의 줄은 그 뒤에 나눠 지웁니다.
      const older = await db.selectFrom('disk_scan').select('id').where('workspace_id', '=', scope.workspaceId).where('id', '!=', scanId).where('status', '!=', 'running').execute()
      for (const old of older) await purgeScan(old.id)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      const message =
        code === 'EACCES' || code === 'EPERM'
          ? '폴더를 읽을 권한이 없습니다'
          : code === 'ENOENT' || code === 'ENOTDIR'
            ? '폴더를 찾을 수 없습니다(찾는 사이에 없어졌을 수 있습니다)'
            : `비울 것을 찾지 못했습니다(${typeof code === 'string' ? code : error instanceof Error ? error.message : String(error)})`
      await finish(scope, scanId, 'failed', message).catch(() => undefined)
    } finally {
      lastProgress.set(scanId, { ...state.progress, current: null })
      if (lastProgress.size > 20) lastProgress.delete(lastProgress.keys().next().value as string)
      if (running.get(scanId) === state) running.delete(scanId)
    }
  }

  /** 홈 밖의 자리인지(저장소의 자리로 봅니다). 홈이 그 드라이브에 있고 자리가 그 아래일 때만 '홈 아래'입니다 */
  const awayFromHome = (rootKey: string, rel: string): boolean => !homeKeys.some((home) => isUnder(home, rootKey) && isUnder(fullKeyOf(rootKey, toPathKey(rel)), home))

  async function start(scope: Scope, body: v1.StartDiskScanBody): Promise<v1.DiskScanState> {
    // 비우는 중 · 계획을 만드는 중에는 찾지 않습니다(첫 await 앞에서 봅니다).
    if (slot.busy !== null) throw new RagdbError('conflict', DISK_BUSY_CLEANUP_MESSAGE)
    await sweepStale(scope)
    // 도는 것이 있으면 그것을 그대로 돌려줍니다. 한 번에 하나만 돕니다.
    for (const live of running.values()) if (live.workspaceId === scope.workspaceId) return stateOf(scope, live.scanId)
    if (running.size > 0) throw new RagdbError('conflict', '다른 작업 공간에서 비울 것을 찾는 중입니다. 끝난 뒤에 다시 해 주세요.')
    // 위의 await 사이에 비우기가 자리를 잡았을 수 있습니다 — 자리를 잡는 같은 틱에 한 번 더 봅니다.
    if (slot.busy !== null) throw new RagdbError('conflict', DISK_BUSY_CLEANUP_MESSAGE)
    const scanId = ids.newId('diskScan')
    const state: RunningScan = { scanId, workspaceId: scope.workspaceId, step: 'reading', progress: { ...ZERO_PROGRESS, doneDrives: [] }, stop: null, done: Promise.resolve() }
    // 검사와 넣기 사이에 다른 시작이 끼어들지 않게 자리를 먼저 잡습니다.
    running.set(scanId, state)
    try {
      // 받는 것은 서버가 지은 번호뿐입니다. 지금의 목록과 맞춥니다.
      const listed = await listDrives()
      const wanted: dk.DriveInfo[] = []
      for (const id of new Set(body.drives)) {
        const drive = listed.find((one) => one.id === id)
        if (drive === undefined) throw new RagdbError('invalid_input', `드라이브를 찾지 못했습니다: ${id}`)
        if (drive.kind !== 'local') throw new RagdbError('invalid_input', `이 드라이브는 훑지 않습니다: ${id}`)
        wanted.push(drive)
      }
      const startedAt = clock.now()
      await store.write(async (trx) => {
        // 끝나지 않은 앞선 줄(실패 · 멈춤)은 지웁니다 — 알림이 다음 찾기 뒤까지 남지 않게.
        const dead = await trx.selectFrom('disk_scan').select('id').where('workspace_id', '=', scope.workspaceId).where('status', 'in', ['failed', 'canceled']).execute()
        for (const part of chunked(dead.map((row) => row.id), KEY_CHUNK)) {
          await trx.deleteFrom('disk_finding').where('scan_id', 'in', part).execute()
          await trx.deleteFrom('disk_size_row').where('scan_id', 'in', part).execute()
          await trx.deleteFrom('disk_scan').where('id', 'in', part).execute()
        }
        await trx.insertInto('disk_scan').values({ id: scanId, workspace_id: scope.workspaceId as DiskScanTable['workspace_id'], status: 'running', error: null, stats_json: null, summary_json: null, started_at: startedAt, finished_at: null, member_id: scope.memberId as DiskScanTable['member_id'] }).execute()
      })
      // 도중에 서버가 꺼져 남은 옛 끝난 찾기를 치웁니다(가장 최근 것 하나만 남깁니다).
      await purgeOldDone(scope.workspaceId)
      // 요청은 바로 답하고, 찾기는 뒤에서 돕니다.
      state.done = run(scope, scanId, startedAt, state, wanted)
    } catch (error) {
      running.delete(scanId)
      throw error
    }
    return stateOf(scope, scanId)
  }

  async function stateOf(scope: Scope, scanId: string): Promise<v1.DiskScanState> {
    return stateOfRow(await loadScan(scope, scanId))
  }

  /** 도는 찾기가 끝나기를 한도 안에서만 기다립니다. 한도를 넘으면 장부에 '멈춤'으로 적고 돌아옵니다(늦게 깨어난 훑기는 장부의 상태를 보고 쓰지 않습니다) */
  async function waitOrGiveUp(live: RunningScan): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const finished = await Promise.race([
      live.done.then(() => true, () => true),
      new Promise<boolean>((done) => {
        timer = setTimeout(() => done(false), stopWaitMs)
      }),
    ])
    if (timer !== undefined) clearTimeout(timer)
    if (finished) return
    await finish({ workspaceId: live.workspaceId as Scope['workspaceId'] }, live.scanId, 'canceled', null, live.step).catch(() => undefined)
    if (running.get(live.scanId) === live) running.delete(live.scanId)
  }

  async function cancel(scope: Scope, scanId: string, body: v1.CancelDiskScanBody = {}): Promise<v1.DiskScanState> {
    await loadScan(scope, scanId)
    const live = running.get(scanId)
    if (live !== undefined && live.workspaceId === scope.workspaceId) {
      if (body.keep === true) {
        // 「여기까지만 보고 끝내기」: 기다리지 않고 지금 상태를 돌려줍니다. 적는 중(saving)이면 아무 일도 없습니다.
        // 훑기 전(reading)에도 아무 일도 하지 않습니다 — 아직 본 것이 없어, 받으면 빈 결과가 앞선 결과를 덮습니다.
        // 훑는 중에 받은 것은 훑기만 끝내고(견주기는 찾은 데까지 그대로 합니다), 견주는 중에 받은 것은 남은 견주기를 건너뜁니다.
        if (live.stop === null && (live.step === 'walking' || live.step === 'comparing')) live.stop = 'keep'
      } else {
        live.stop = 'discard'
        await waitOrGiveUp(live)
      }
    }
    return stateOf(scope, scanId)
  }

  // ───────────────────────────── 읽는 길 ─────────────────────────────

  function toFinding(row: FindingRow): v1.DiskFinding {
    const rule = row.rule as v1.DiskRule
    const info = v1.DISK_RULE_INFO[rule]
    const path = pathOf(row.root_path, row.rel_path)
    const isDir = row.entry_kind === 'dir'
    return {
      seq: row.seq,
      rule,
      group: info.group,
      confidence: info.confidence,
      state: row.state as v1.DiskState,
      kind: isDir ? 'dir' : 'file',
      name: row.name,
      placeLabel: row.place_label,
      path,
      // 파일 줄은 든 폴더(설치 파일의 온 경로를 주소 칸에 붙이면 실행됩니다), 폴더 줄은 그 폴더 자신.
      folderPath: isDir ? path : dirname(path),
      sizeBytes: row.size_bytes === null ? null : n(row.size_bytes),
      sharedBytes: isDir ? n(row.shared_bytes) : null,
      sizeIsFloor: Number(row.size_floor) === 1,
      fileCount: row.file_count === null ? null : n(row.file_count),
      modifiedAt: iso(row.mtime_ms),
      why: `${dk.whySentence(rule, row.detail)}${row.state === 'held-cloud' ? dk.CLOUD_SUFFIX : ''}`,
      repo: row.repo_no === null ? null : { no: n(row.repo_no), name: row.repo_name ?? '', lastTouchedAt: iso(row.repo_touched_ms) },
      remake: row.remake,
      dupGroup: row.dup_group === null ? null : n(row.dup_group),
    }
  }

  const keyOfRow = (row: Pick<FindingRow, 'root_key' | 'path_key' | 'entry_kind'>): { fullKey: string; isDir: boolean } => ({ fullKey: fullKeyOf(row.root_key, row.path_key), isDir: row.entry_kind === 'dir' })

  async function findings(scope: Scope, query: v1.DiskFindingsQuery): Promise<v1.DiskFindingsResponse> {
    if ((query.rule === undefined) === (query.repo === undefined)) throw new RagdbError('invalid_input', '조건의 값이 올바르지 않습니다: rule 과 repo 가운데 꼭 하나만 주어야 합니다')
    const scan = await resultScan(scope)
    // state=changed 는 고를 수 없게 된 줄 셋(changed · partial · unverified)을 함께 줍니다.
    let base = db.selectFrom('disk_finding').where('scan_id', '=', scan.id).where('state', 'in', query.state === 'changed' ? ['changed', 'partial', 'unverified'] : [query.state])
    base = query.rule !== undefined ? base.where('rule', '=', query.rule) : base.where('repo_no', '=', query.repo as number)
    if (query.drive !== undefined) base = base.where('root_key', '=', driveRootKey(summaryOf(scan), query.drive))
    const counted = await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    const rows = await base
      .selectAll()
      .orderBy('size_bytes', 'desc')
      .orderBy('seq', 'asc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute()
    // 찾은 뒤에 받은 줄은 뺍니다(합계는 고치지 않습니다 — receivedSince 로 알립니다).
    const got = await receivedAmong(rows.map(keyOfRow))
    return { scanId: scan.id, rule: query.rule ?? null, repo: query.repo ?? null, total: n(counted?.n), page: query.page, pageSize: query.pageSize, rows: rows.filter((_, at) => !got.has(at)).map(toFinding) }
  }

  async function codeRepos(scope: Scope, query: v1.DiskCodeQuery): Promise<v1.DiskCodeResponse> {
    const scan = await resultScan(scope)
    const stats = statsOf(scan)
    const scanSummary = summaryOf(scan)
    const rootKey = query.drive === undefined ? null : driveRootKey(scanSummary, query.drive)
    // 드라이브로 거르면 저장소 수도 그 드라이브 것으로 냅니다(그 찾기가 훑지 않은 드라이브면 0).
    // 드라이브마다의 셈이 없는 앞선 판의 결과는 전체 값을 그대로 냅니다(다시 찾으면 맞춰집니다).
    const counts: RepoCounts =
      query.drive === undefined || scanSummary.repoStats === undefined
        ? stats
        : (scanSummary.repoStats[query.drive] ?? { repos: 0, idleRepos: 0, idleReposWithDirs: 0, recentRepos: 0, partialRepos: 0 })
    // 비운 줄 · 바뀐 줄만 남은 저장소도 목록에 남깁니다(폴더 수 · 크기는 올린 줄만 셉니다).
    const states = query.show === 'idle' ? ['listed', 'dismissed', 'removed', 'changed', 'partial', 'unverified'] : ['held-recent']
    const summed = query.show === 'idle' ? 'listed' : 'held-recent'
    let totalsBase = db.selectFrom('disk_finding').where('scan_id', '=', scan.id).where('entry_kind', '=', 'dir').where('state', '=', 'listed')
    if (rootKey !== null) totalsBase = totalsBase.where('root_key', '=', rootKey)
    const totals = await totalsBase.select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.sum<number>('size_bytes').as('bytes')]).executeTakeFirst()
    let repoBase = db.selectFrom('disk_finding').where('scan_id', '=', scan.id).where('repo_no', 'is not', null).where('state', 'in', states)
    if (rootKey !== null) repoBase = repoBase.where('root_key', '=', rootKey)
    const counted = await repoBase.select(sql<number>`count(distinct repo_no)`.as('n')).executeTakeFirst()
    const page = await repoBase
      .select('repo_no')
      .select(sql<number>`sum(case when state = ${summed} then coalesce(size_bytes, 0) else 0 end)`.as('bytes'))
      .groupBy('repo_no')
      .orderBy('bytes', 'desc')
      .orderBy('repo_no', 'asc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute()
    const repoNos = page.map((row) => n(row.repo_no))
    const rows = repoNos.length === 0 ? [] : await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scan.id).where('repo_no', 'in', repoNos).where('state', 'in', states).orderBy('seq', 'asc').execute()
    const got = await receivedAmong(rows.map(keyOfRow))
    const repos: v1.DiskCodeRepo[] = []
    for (const no of repoNos) {
      const mine = rows.filter((row, at) => n(row.repo_no) === no && !got.has(at))
      const first = mine[0]
      // 폴더가 모두 그 뒤에 받은 것이 된 저장소는 내지 않습니다.
      if (first === undefined) continue
      const counting = mine.filter((row) => row.state === summed)
      const sure = counting.filter((row) => row.rule === 'parts-dir' && row.state === 'listed')
      repos.push({
        no,
        name: first.repo_name ?? '',
        placeLabel: first.place_label,
        path: pathOf(first.root_path, first.repo_rel ?? ''),
        lastTouchedAt: iso(first.repo_touched_ms),
        dirs: counting.length,
        bytes: counting.reduce((sum, row) => sum + n(row.size_bytes), 0),
        sharedBytes: counting.reduce((sum, row) => sum + n(row.shared_bytes), 0),
        sure: { count: sure.length, bytes: sure.reduce((sum, row) => sum + n(row.size_bytes), 0) },
        partial: mine.some((row) => Number(row.size_floor) === 1 || row.detail === 'partial'),
      })
    }
    return {
      scanId: scan.id,
      summary: { repos: counts.repos, idleRepos: counts.idleRepos, idleReposWithDirs: counts.idleReposWithDirs, recentRepos: counts.recentRepos, partialRepos: counts.partialRepos, dirs: n(totals?.n), bytes: n(totals?.bytes), elapsedMs: stats.elapsedMs },
      show: query.show,
      total: n(counted?.n),
      page: query.page,
      pageSize: query.pageSize,
      repos,
    }
  }

  async function dups(scope: Scope, query: v1.DiskDupsQuery): Promise<v1.DiskDupsResponse> {
    const scan = await resultScan(scope)
    const stats = statsOf(scan)
    const rootKey = query.drive === undefined ? null : driveRootKey(summaryOf(scan), query.drive)
    // 묶음마다: 남기지 않을 벌(listed)의 크기 합. 남길 벌을 못 정했으면 한 벌을 남긴다고 치고 가장 큰 한 벌을 뺍니다.
    const spare = sql<number>`case when sum(case when state = 'kept' then 1 else 0 end) > 0 then sum(case when state = 'listed' then coalesce(size_bytes, 0) else 0 end) else max(0, sum(case when state = 'listed' then coalesce(size_bytes, 0) else 0 end) - max(coalesce(size_bytes, 0))) end`
    const spareFiles = sql<number>`case when sum(case when state = 'kept' then 1 else 0 end) > 0 then sum(case when state = 'listed' then 1 else 0 end) else max(0, sum(case when state = 'listed' then 1 else 0 end) - 1) end`
    let grouped = db
      .selectFrom('disk_finding')
      .select('dup_group')
      .select([spare.as('spare_bytes'), spareFiles.as('spare_files'), sql<number>`sum(case when state = 'kept' then 1 else 0 end)`.as('kept')])
      .where('scan_id', '=', scan.id)
      .where('dup_group', 'is not', null)
      .groupBy('dup_group')
    // 드라이브로 거르면 그 드라이브에 벌이 하나라도 있는 묶음만 냅니다(묶음의 벌은 모두 보여 줍니다).
    if (rootKey !== null) grouped = grouped.having(sql<number>`sum(case when root_key = ${rootKey} then 1 else 0 end)`, '>', 0)
    const all = await grouped.execute()
    let filtered = grouped
    if (query.filter === 'undecided') filtered = filtered.having(sql<number>`sum(case when state = 'kept' then 1 else 0 end)`, '=', 0)
    // 다운로드에 있는 벌이 하나라도 있는 묶음.
    if (query.filter === 'downloads') filtered = filtered.having(sql<number>`sum(case when place_kind = 'downloads' then 1 else 0 end)`, '>', 0)
    const matching = query.filter === 'all' ? all : await filtered.execute()
    const page = [...matching].sort((a, b) => n(b.spare_bytes) - n(a.spare_bytes) || n(a.dup_group) - n(b.dup_group)).slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
    const groupNos = page.map((row) => n(row.dup_group))
    const rows = groupNos.length === 0 ? [] : await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scan.id).where('dup_group', 'in', groupNos).orderBy('seq', 'asc').execute()
    const got = await receivedAmong(rows.map(keyOfRow))
    const groups: v1.DiskDupGroup[] = []
    for (const no of groupNos) {
      const mine = rows.flatMap((row, at) => (n(row.dup_group) === no ? [{ row, receivedNow: got.has(at) }] : []))
      // 찾은 뒤에 받은 벌은 「남김 — 받은 자료의 원본」으로 바꿔 냅니다.
      const keeps = mine.filter((one) => one.row.state === 'kept' || one.receivedNow)
      const others = mine.filter((one) => !(one.row.state === 'kept' || one.receivedNow))
      const decided = keeps.length > 0
      const members: v1.DiskDupMember[] = mine.map(({ row, receivedNow }) => {
        const keep = row.state === 'kept' || receivedNow
        const path = pathOf(row.root_path, row.rel_path)
        return {
          seq: row.seq,
          role: keep ? 'keep' : decided ? 'spare' : 'undecided',
          rule: row.rule === 'dup-copy' ? 'dup-copy' : 'dup-elsewhere',
          name: row.name,
          placeLabel: row.place_label,
          path,
          folderPath: dirname(path),
          sizeBytes: n(row.size_bytes),
          modifiedAt: iso(row.mtime_ms),
          // 줄의 상태를 그대로 냅니다(비운 벌 · 바뀐 벌이 '올라 있음'으로 보이지 않게).
          state: keep ? 'kept' : DUP_MEMBER_STATES.has(row.state) ? (row.state as v1.DiskDupMember['state']) : 'listed',
        }
      })
      const listed = others.filter((one) => one.row.state === 'listed')
      const listedBytes = listed.reduce((sum, one) => sum + n(one.row.size_bytes), 0)
      const largest = listed.reduce((max, one) => Math.max(max, n(one.row.size_bytes)), 0)
      const anyReceivedNow = keeps.some((one) => one.receivedNow)
      const keepWhy = !decided ? null : anyReceivedNow ? 'received' : ((keeps.find((one) => one.row.keep_why !== null)?.row.keep_why ?? 'earliest') as v1.DiskKeepWhy)
      groups.push({
        no,
        copies: mine.length,
        spareBytes: decided ? listedBytes : Math.max(0, listedBytes - largest),
        keepWhy,
        undecidedWhy: decided ? null : (mine.find((one) => one.row.detail !== null && one.row.rule === 'dup-elsewhere')?.row.detail ?? '고친 날이 같음'),
        members,
      })
    }
    return {
      scanId: scan.id,
      summary: {
        groups: all.length,
        spareFiles: all.reduce((sum, row) => sum + n(row.spare_files), 0),
        spareBytes: all.reduce((sum, row) => sum + n(row.spare_bytes), 0),
        undecided: all.filter((row) => n(row.kept) === 0).length,
        skippedGroups: stats.dupSkippedGroups,
      },
      total: matching.length,
      page: query.page,
      pageSize: query.pageSize,
      groups,
    }
  }

  async function sizes(scope: Scope, query: v1.DiskSizesQuery): Promise<v1.DiskSizesResponse> {
    const scan = await resultScan(scope)
    const summary = summaryOf(scan)
    let base = db.selectFrom('disk_size_row').where('scan_id', '=', scan.id).where('tab', '=', query.tab)
    if (query.drive !== undefined) base = base.where('drive_id', '=', query.drive)
    const stored = n((await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    const entries = await base
      .selectAll()
      .orderBy('no', 'asc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute()

    // 훑으며 센 전체(담은 줄보다 많을 수 있습니다). 폴더는 서로 품어 합을 내지 않습니다.
    let total: Sum = { count: stored, bytes: 0 }
    if (query.tab !== 'folders') {
      const tab = query.tab
      total = zero()
      for (const [driveId, one] of Object.entries(summary.unjudged ?? {})) {
        if (query.drive !== undefined && driveId !== query.drive) continue
        total.count += n(one[tab]?.count)
        total.bytes += n(one[tab]?.bytes)
      }
    }

    // 줄마다 절대 올리지 않는 것을 다시 봅니다(받은 자료는 장부의 받은 item 으로).
    const got = await receivedAmong(entries.map((entry) => ({ fullKey: fullKeyOf(entry.root_key, entry.path_key), isDir: false })))
    const found = new Map<string, { seq: number; state: string; rule: string }>()
    const fileEntries = entries.filter((entry) => entry.entry_kind === 'file')
    for (const rootKey of new Set(fileEntries.map((entry) => entry.root_key))) {
      for (const part of chunked(fileEntries.filter((entry) => entry.root_key === rootKey).map((entry) => entry.path_key), KEY_CHUNK)) {
        const hits = await db.selectFrom('disk_finding').select(['seq', 'path_key', 'state', 'rule']).where('scan_id', '=', scan.id).where('root_key', '=', rootKey).where('entry_kind', '=', 'file').where('path_key', 'in', part).execute()
        for (const hit of hits) found.set(fullKeyOf(rootKey, hit.path_key), { seq: hit.seq, state: hit.state, rule: hit.rule })
      }
    }
    const areaWhy = (area: string | null): string | null => (area === 'cloud' ? LOCKED_WHY.cloud : area === 'app-data' || area === 'tool-home' || area === 'cache' || area === 'program' || area === 'other-user' ? LOCKED_WHY[area] : null)
    const rows: v1.DiskSizeRow[] = entries.map((entry, at) => {
      const path = pathOf(entry.root_path, entry.rel_path)
      const isDir = entry.entry_kind === 'dir'
      const sizeBytes = entry.size_bytes === null ? null : n(entry.size_bytes)
      if (isDir) {
        return {
          no: entry.no, kind: 'dir', name: entry.name, driveLabel: entry.drive_label, path, folderPath: path, sizeBytes, sizeIsFloor: Number(entry.size_floor) === 1,
          fileCount: entry.file_count === null ? null : n(entry.file_count), modifiedAt: null, selectable: false, lockedWhy: areaWhy(entry.area) ?? LOCKED_WHY.folder, findingSeq: null, findingRule: null, findingState: null,
        }
      }
      const extension = extensionOf(entry.name)
      const never = dk.neverReason({ name: entry.name, extension, sizeBytes, mtimeMs: entry.mtime_ms === null ? null : n(entry.mtime_ms), typeGroup: surveyTypeGroup(entry.path_key, extension), bundle: null, why: null, received: got.has(at), isLink: false })
      const finding = found.get(fullKeyOf(entry.root_key, entry.path_key))
      // 「비울 것이 아님」으로 뺀 줄은 고를 수 없는 줄로 냅니다(올라 있는 줄처럼 체크돼 보이지 않게 — 고른 것의 합계는 올린 줄만 셉니다).
      const locked =
        never !== null && never !== 'link'
          ? LOCKED_WHY[never]
          : (areaWhy(entry.area) ??
            (dk.APP_DATA_EXTS.has(extension)
              ? LOCKED_WHY.appFile
              : finding?.state === 'kept'
                ? LOCKED_WHY.kept
                : finding?.state === 'dismissed'
                  ? LOCKED_WHY.dismissed
                  : finding?.state === 'removed'
                    ? LOCKED_WHY.removed
                    : finding?.state === 'changed' || finding?.state === 'partial' || finding?.state === 'unverified'
                      ? LOCKED_WHY.changed
                      : null))
      const linked = locked === null && finding !== undefined && finding.state === 'listed' ? finding : null
      return {
        no: entry.no, kind: 'file', name: entry.name, driveLabel: entry.drive_label, path, folderPath: dirname(path), sizeBytes, sizeIsFloor: false,
        fileCount: null, modifiedAt: iso(entry.mtime_ms), selectable: locked === null, lockedWhy: locked, findingSeq: linked === null ? null : linked.seq, findingRule: linked === null ? null : (linked.rule as v1.DiskRule),
        findingState: finding === undefined ? null : (finding.state as v1.DiskState),
      }
    })
    return { scanId: scan.id, tab: query.tab, drive: query.drive ?? null, total, rows: { total: stored, page: query.page, pageSize: query.pageSize, rows } }
  }

  // ───────────────────────────── "비울 것이 아님" ─────────────────────────────

  async function dismiss(scope: Scope, body: v1.DiskDismissBody): Promise<v1.DiskDismissResponse> {
    // 비우는 중 · 계획을 만드는 중에는 빼지 않습니다(첫 await 앞에서 봅니다).
    if (slot.busy !== null) throw new RagdbError('conflict', DISK_BUSY_CLEANUP_MESSAGE)
    await sweepStale(scope)
    const scan = await doneScan(scope)
    if (scan === null) throw new RagdbError('not_found', NO_RESULT_MESSAGE)
    if (scan.id !== body.scanId) throw new RagdbError('conflict', '결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')
    const row = await db.selectFrom('disk_finding').select(['seq', 'state', 'root_key', 'path_key', 'rule', 'size_bytes', 'shared_bytes']).where('scan_id', '=', scan.id).where('seq', '=', body.seq).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `줄을 찾지 못했습니다: ${body.seq}`)
    if (row.state === 'kept') throw new RagdbError('conflict', '남길 벌은 뺄 수 없습니다')
    // 이 프로그램이 비웠거나 찾은 뒤 바뀐 줄은 상태를 그대로 둡니다(뺄 것이 없습니다).
    if (row.state === 'removed' || row.state === 'changed' || row.state === 'partial' || row.state === 'unverified') return { scanId: scan.id, seq: body.seq, state: row.state }
    // 올리지 않은 줄(held-*)은 상태를 그대로 두고, 뺀 자리만 기억합니다(다음 찾기에서 올라오지 않게).
    const next = row.state === 'held-recent' || row.state === 'held-cloud' ? row.state : body.dismissed ? 'dismissed' : 'listed'
    const fullKey = fullKeyOf(row.root_key, row.path_key)
    await store.write(async (trx) => {
      if (body.dismissed) {
        await trx
          .insertInto('disk_dismiss')
          .values({ workspace_id: scope.workspaceId as DiskScanTable['workspace_id'], root_key: row.root_key, path_key: row.path_key, dismissed_at: clock.now(), member_id: scope.memberId as DiskScanTable['member_id'] })
          .onConflict((oc) => oc.columns(['workspace_id', 'root_key', 'path_key']).doNothing())
          .execute()
      } else {
        // 온 경로가 같은 뺀 자리를 모두 지웁니다 — 옛 꼴(살펴본 곳 뿌리 + 상대 경로)로 적힌 줄이 남아 다음 찾기에서 다시 "뺀 것"이 되지 않게.
        await trx.deleteFrom('disk_dismiss').where('workspace_id', '=', scope.workspaceId).where(sql<string>`case when path_key = '' then root_key else root_key || '/' || path_key end`, '=', fullKey).execute()
      }
      if (next === row.state) return
      await trx.updateTable('disk_finding').set({ state: next }).where('scan_id', '=', scan.id).where('seq', '=', body.seq).execute()
      // 합계는 끝날 때 한 번 셈해 둔 값입니다. 여기서 그 줄만큼만 고칩니다.
      const fresh = await trx.selectFrom('disk_scan').select('summary_json').where('id', '=', scan.id).executeTakeFirst()
      const summary = parseJson<Partial<ScanSummary>>(fresh?.summary_json ?? null, {})
      if (summary.sums === undefined) return
      if (next === 'listed') moveLine(summary, row, 'dismissed', 'listed')
      else moveLine(summary, row, 'listed', 'dismissed')
      await trx.updateTable('disk_scan').set({ summary_json: JSON.stringify(summary) }).where('id', '=', scan.id).execute()
    })
    return { scanId: scan.id, seq: body.seq, state: next as v1.DiskDismissResponse['state'] }
  }

  /** 모든 작업 공간의 받은 자료 뿌리(열쇠) */
  async function receivedRoots(): Promise<string[]> {
    return (await db.selectFrom('source').select('root_key').where('root_key', 'is not', null).execute()).map((row) => row.root_key as string)
  }

  /**
   * 받기가 끝나지 않은 수집 경로의 뿌리. source 줄은 받기를 시작할 때 먼저 생기고 item 은 파일마다 뒤에 적히므로,
   * 이 뿌리 아래는 "아직 item 이 없어도" 받은 자료의 원본으로 칩니다(비우기의 다시 확인이 씁니다).
   *   - 뗀 적이 없고 아직 한 번도 받지 않은 수집 경로(last_received_at 이 비어 있음)
   *   - 훑는 중 · 받는 중으로 남은 묶음이 있는 수집 경로(받다가 멈춘 것도 이 상태로 남습니다)
   */
  async function receivingRoots(): Promise<string[]> {
    const fresh = await db.selectFrom('source').select('root_key').where('root_key', 'is not', null).where('removed_at', 'is', null).where('last_received_at', 'is', null).execute()
    const open = await db
      .selectFrom('batch as b')
      .innerJoin('source as s', 's.id', 'b.source_id')
      .select('s.root_key as root_key')
      .where('s.root_key', 'is not', null)
      .where('b.status', 'in', ['scanning', 'receiving'])
      .execute()
    return [...new Set([...fresh, ...open].map((row) => row.root_key as string))]
  }

  const materials: DiskMaterials = {
    services,
    sandbox,
    homeDir,
    homeKeys,
    envKeys,
    caps,
    recycleBin: deps.recycleBin ?? dk.createRecycleBin(),
    stopWaitMs,
    ownKeys: ownKeysDeep,
    knownPlaces: () => sv.findKnownPlaces(placesInput),
    cloudKeyTest,
    placeKindTest: async (driveKeys) => placeKindTestOf((await sv.findKnownPlaces(placesInput)).map((place) => ({ rootKey: place.rootKey, kind: place.kind })), driveKeys),
    areaContext: (fullKey) => ({ fullKey, homeKeys, envKeys }),
    typeGroupOf: surveyTypeGroup,
    receivedAmong,
    receivedRoots,
    receivingRoots,
    measureContext: (drive) =>
      dk.measureContextFor({
        rootAbs: drive.rootPath,
        rootKey: drive.rootKey,
        ownKeys: drive.ownKeys,
        skipKeys: drive.skipKeys,
        areaOf: (relSegs, fullKey) => dk.areaOf(relSegs, { fullKey, homeKeys, envKeys }),
        isCanceled: () => closed,
        maxEntries: caps.measureRepoEntries,
        maxDepth: caps.measureDepth,
        lstatStallMs: deps.walk?.lstatStallMs,
      }),
    freeSpaceOf,
    doneScan,
    summaryOf,
    moveLine,
    slot,
    isClosed: () => closed,
    sweep: sweepStale,
  }
  const cleanup = createDiskCleanup(materials)

  /** 서버를 닫을 때: 도는 찾기 · 비우기를 멈추고 한도 안에서만 기다립니다(닫힌 장부에 쓰지 않게) */
  async function stop(): Promise<void> {
    const live = [...running.values()]
    for (const state of live) state.stop = 'discard'
    await Promise.all([...live.map((state) => waitOrGiveUp(state)), cleanup.stop(() => {
      closed = true
    })])
    closed = true
  }

  return { overview, start, state: stateOf, cancel, findings, code: codeRepos, dups, sizes, dismiss, stop, cleanup }
}
