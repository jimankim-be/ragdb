import { useContext, useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { api } from '@/api/client'
import { toQueryString } from '@/api/query'
import { PollingContext } from './hooks'

/**
 * 디스크 정리(/api/v1/disk).
 * 형식의 원본은 service/packages/contract/src/v1/disk.ts 의 zod 스키마이고, 여기 것은 contract 의 손 사본이다.
 * 둘이 어긋나는지 자동으로 잡는 검사는 없다.
 * 원래 파일을 바꾸는 길은 POST /disk/cleanup/runs 하나뿐이다. 경로를 받는 길은 없다 —
 * 서버가 지은 드라이브 번호(drv_…) · 찾기 번호 · 줄 번호 · 계획 번호만 보낸다.
 */

export const DISK_GROUPS = ['remake', 'redownload', 'duplicate', 'leftover'] as const
export const DISK_CONFIDENCES = ['sure', 'likely', 'ask'] as const
export const DISK_RULES = [
  'parts-dir',
  'parts-dir-unsure',
  'build-dir',
  'build-dir-unsure',
  'installer',
  'dup-copy',
  'dup-elsewhere',
  'archive-extracted',
  'partial-download',
  'temp-file',
  'empty-file',
] as const

export type DiskGroup = (typeof DISK_GROUPS)[number]
export type DiskConfidence = (typeof DISK_CONFIDENCES)[number]
export type DiskRule = (typeof DISK_RULES)[number]
/**
 * 뒤의 넷은 비우기가 만든다(넷 다 합계에 들지 않고 고를 수 없다).
 *   removed 이 프로그램이 비움 · changed 찾은 뒤 바뀌었거나 없어짐(남이 바꿈)
 *   partial 이 프로그램이 바로 지우다 일부만 지움 · unverified 이 프로그램이 손댔으나 끝(휴지통에 들어갔는지)을 확인하지 못함
 */
export const DISK_STATES = ['listed', 'held-recent', 'held-cloud', 'dismissed', 'kept', 'removed', 'changed', 'partial', 'unverified'] as const
export type DiskState = (typeof DISK_STATES)[number]
export const DISK_SCAN_STEPS = ['reading', 'walking', 'comparing', 'saving'] as const
export type DiskScanStep = (typeof DISK_SCAN_STEPS)[number]
export const DISK_SIZE_TABS = ['big', 'old', 'shots', 'folders'] as const
export type DiskSizeTab = (typeof DISK_SIZE_TABS)[number]
export const DISK_DRIVE_KINDS = ['local', 'network', 'alias'] as const
export type DiskDriveKind = (typeof DISK_DRIVE_KINDS)[number]

/** 규칙마다 묶음과 확실함은 하나로 정해진다. 처음 체크 = confidence 가 sure 이고 state 가 listed */
export const DISK_RULE_INFO: Record<DiskRule, { group: DiskGroup; confidence: DiskConfidence }> = {
  'parts-dir': { group: 'remake', confidence: 'sure' },
  'parts-dir-unsure': { group: 'remake', confidence: 'ask' },
  'build-dir': { group: 'remake', confidence: 'likely' },
  'build-dir-unsure': { group: 'remake', confidence: 'ask' },
  installer: { group: 'redownload', confidence: 'likely' },
  'dup-copy': { group: 'duplicate', confidence: 'sure' },
  'dup-elsewhere': { group: 'duplicate', confidence: 'likely' },
  'archive-extracted': { group: 'duplicate', confidence: 'ask' },
  'partial-download': { group: 'leftover', confidence: 'sure' },
  'temp-file': { group: 'leftover', confidence: 'likely' },
  'empty-file': { group: 'leftover', confidence: 'likely' },
}

/** 바로 지움 · 휴지통으로 */
export const DISK_CLEANUP_WAYS = ['purge', 'trash'] as const
export type DiskCleanupWay = (typeof DISK_CLEANUP_WAYS)[number]
/** 규칙의 보통 길(「기준」 표에 보인다). 줄마다의 길은 서버가 정한다: parts-dir 이어도 다시 만드는 명령을 모르면 trash */
export const DISK_RULE_WAY: Record<DiskRule, DiskCleanupWay> = {
  'parts-dir': 'purge',
  'parts-dir-unsure': 'trash',
  'build-dir': 'trash',
  'build-dir-unsure': 'trash',
  installer: 'trash',
  'dup-copy': 'trash',
  'dup-elsewhere': 'trash',
  'archive-extracted': 'trash',
  'partial-download': 'trash',
  'temp-file': 'trash',
  'empty-file': 'trash',
}
/** 바로 지우는 폴더의 이름(소문자) */
export const DISK_PURGE_DIR_NAMES: readonly string[] = ['node_modules', '.venv', 'venv']

export const DISK_CLEANUP_STATUSES = ['running', 'done', 'stopped', 'halted', 'failed'] as const
export type DiskCleanupStatus = (typeof DISK_CLEANUP_STATUSES)[number]
export const DISK_CLEANUP_STEPS = ['checking', 'trash', 'purge', 'finishing'] as const
export type DiskCleanupStep = (typeof DISK_CLEANUP_STEPS)[number]
/**
 * 줄 하나의 끝. pending · started 는 도는 중(또는 꺼진 뒤 아직 쓸지 않은 동안)에만 보인다.
 *   purged 바로 지움 · trashed 휴지통으로 보냄(윈도우가 휴지통에 든 것을 알려 줬고 원래 자리에서 사라짐)
 *   skipped 다시 확인에서 걸려 손대지 않음 · failed 해 봤으나 그대로 있음(다시 세어 확인함)
 *   partial 바로 지우다 일부만 지움 · unverified 원래 자리에서 사라졌거나 일부가 옮겨졌거나 끝을 모르는데 확인하지 못함
 *   not-run 멈춤 · 중단으로 차례가 오지 않음
 */
export const DISK_CLEANUP_OUTCOMES = ['pending', 'started', 'purged', 'trashed', 'skipped', 'failed', 'partial', 'unverified', 'not-run'] as const
export type DiskCleanupOutcome = (typeof DISK_CLEANUP_OUTCOMES)[number]
/** 건너뜀 · 못 함의 까닭(글은 서버가 reasonText 로 짓는다) */
export const DISK_CLEANUP_REASONS = [
  'not-listed', 'forbidden', 'shallow', 'bad-name', 'area', 'own', 'cloud', 'received', 'secret', 'personal',
  'link', 'mount', 'outside-fence', 'vanished', 'changed', 'rule-changed', 'recent', 'keeper-gone', 'partial-measure',
  'has-link', 'has-reparse', 'unreadable', 'too-long', 'too-big', 'bin-full', 'bin-off', 'bin-unknown', 'drive-type',
  'not-recyclable', 'trash-unavailable', 'in-use', 'denied', 'left-behind', 'unverified', 'stopped', 'halted',
  'server-stopped', 'failed',
] as const
export type DiskCleanupReason = (typeof DISK_CLEANUP_REASONS)[number]
/**
 * 건너뛴 줄 가운데 "정말 바뀐 까닭" — 서버가 이 줄들의 상태를 changed 로 바꾼다.
 * 화면은 비우기가 끝난 뒤 고른 것에서 이 줄들을 빼는 데만 쓴다.
 */
export const DISK_CLEANUP_CHANGED_REASONS: readonly DiskCleanupReason[] = [
  'vanished', 'changed', 'rule-changed', 'recent', 'link', 'mount', 'received', 'secret', 'personal', 'cloud', 'area', 'own',
]

export const DISK_DRIVE_WALKS = ['full', 'cut', 'not-started', 'no-answer', 'unreadable', 'interrupted'] as const
export type DiskDriveWalk = (typeof DISK_DRIVE_WALKS)[number]

/** 화면이 문장에 쓰는 값(서비스 상수와 같은 값) */
export const DISK_LIMITS = {
  repoIdleDays: 30, leftoverAgeDays: 1, staleResultDays: 7, noticeMinBytes: 1_000_000_000,
  dupMinBytes: 1_000_000, dupHeadBytes: 65_536, dupCandidates: 200_000, dupCopyPairs: 20_000,
  dupReadBudgetBytes: 8 * 1_073_741_824, dupFileMaxBytes: 4 * 1_073_741_824,
  walkEntries: 20_000_000, dirNames: 200_000, measureRepoEntries: 500_000, measureDepth: 60, findingsPerRule: 5_000,
  bigFileBytes: 100_000_000, oldYears: 2, oldMinBytes: 10_000_000, sizeRows: 2_000,
  folderMinBytes: 100_000_000, folderRows: 1_000, folderCounters: 50_000,
  pageSize: 200, dupPageSize: 50, copyPathMax: 200, exportMaxRows: 20_000,
  /** 한 번에 비울 줄 수 · 그 가운데 바로 지우는 폴더 수 · 계획이 살아 있는 시간(분) · 지우지 않는 얕은 깊이 · 휴지통으로 보낼 수 있는 경로 길이 */
  cleanupMaxLines: 2_000, cleanupMaxPurgeDirs: 200, cleanupPlanMinutes: 10, cleanupMinDepth: 2, cleanupTrashPathMax: 240,
} as const
export type DiskLimits = { readonly [K in keyof typeof DISK_LIMITS]: number }

// ── 답 ──

export interface Sum {
  count: number
  bytes: number
}

export interface DiskScanStats {
  elapsedMs: number
  /** 본 항목(파일 + 폴더) · 본 파일 */
  entries: number
  files: number
  /** 권한이 없어 넘어간 폴더 · 파일 수 → 0 보다 크면 합계는 아랫값 */
  unreadable: number
  /** 내용을 견주기 직전에 다시 보니 없어진 · 바뀐 파일 */
  vanished: number
  changed: number
  /** 따라가지 않은 링크 · 접합점 */
  links: number
  /** 윗선(항목 수 · 깊이)에서 멈춘 곳이 있음 */
  truncated: boolean
  /** 훑기를 도중에 끝낸 까닭: 사용자가 「여기까지만 보고 끝내기」 / 항목 윗선(walkEntries). 끝까지 훑었으면 null */
  stoppedBy: 'user' | 'limit' | null
  /** 그때 훑던 드라이브의 이름표. stoppedBy 가 null 이면 null */
  stoppedAt: string | null
  /** 규칙마다의 윗선(findingsPerRule)을 넘어 담지 못한 줄(합계에 들지 않았다) */
  overflow: Sum
  /** 알려진 곳(다운로드 · 바탕 화면 · 문서) 밖이라 올리지 않은 빈 파일 · 임시 파일 · 받다 만 파일 */
  leftoverElsewhere: Sum
  /** 항목이 너무 많아(dirNames) 크기만 센 폴더 */
  hugeDirs: number
  /** 읽는 양 · 후보 수의 윗선 때문에 견주지 못한 묶음 */
  dupSkippedGroups: number
  /** 이보다 작은 파일은 견주지 않았다(같은 폴더의 복사본은 빼고). dupMinBytes 에서 시작해 후보가 넘치면 두 배씩 오른다 */
  dupFloorBytes: number
  repos: number
  idleRepos: number
  idleReposWithDirs: number
  recentRepos: number
  partialRepos: number
}

export interface DiskScanState {
  scanId: string
  status: 'running' | 'done' | 'failed' | 'canceled'
  step: DiskScanStep
  progress: {
    /** walking */
    drivesDone: number
    drivesTotal: number
    /** 지금 훑는 드라이브의 번호와 이름표 */
    driveId: string | null
    drive: string | null
    /** 그 드라이브에서 본 파일 크기의 합 */
    driveScannedBytes: number
    /** 끝난 드라이브마다 한 줄(훑은 차례) */
    doneDrives: Array<{ label: string; entries: number; foundBytes: number }>
    /** 지금 보는 폴더: 드라이브 뿌리에서 세 조각까지의 상대 경로 */
    current: string | null
    entries: number
    files: number
    /** 본 파일 크기의 합(모든 드라이브) */
    scannedBytes: number
    /** 지금까지 찾은 비워도 되는 것의 크기(올린 줄 + 잰 부품 · 빌드 폴더. 받은 것을 가리기 전의 값) */
    foundBytes: number
    repos: number
    /** comparing: 내용을 견준 파일 수 / 후보 수 */
    compared: number
    candidates: number
  }
  error: string | null
  startedAt: string
  finishedAt: string | null
  stats: DiskScanStats | null
}

/** 지금 이 PC에 보이는 드라이브(찾기 전에 고르는 줄) */
export interface DiskDrive {
  /** 'drv_c' */
  id: string
  /** 'C:' */
  label: string
  /** 'C:\\' */
  path: string
  /** local 만 고를 수 있다 */
  kind: DiskDriveKind
  /** alias 일 때 풀린 경로. 아니면 null */
  target: string | null
  /** 처음 체크: kind 가 local 이고, 끝난 찾기가 있으면 그때 훑은 드라이브, 없으면 모든 local */
  selected: boolean
  freeBytes: number | null
  totalBytes: number | null
}

/** 끝난 찾기가 훑은 드라이브(찾은 때의 값) */
export interface DiskScannedDrive {
  id: string
  label: string
  path: string
  entries: number
  files: number
  /** 훑은 파일 크기의 합(크기만 잰 곳 포함) */
  bytes: number
  /** 이 드라이브에서 올린 것(listed) */
  found: Sum
  unreadable: number
  /** 이 드라이브에서 이 프로그램이 비운 것 */
  removed: Sum
  truncated: boolean
  /** 훑는 도중 연결이 끊겨 이 드라이브에서 얻은 것을 모두 버렸다 */
  interrupted: boolean
  /**
   * full 끝까지 / cut 도중까지(「여기까지만」 · 항목 윗선) / not-started 앞 드라이브에서 끝내 시작하지 않음
   * no-answer 고른 뒤 답하지 않음 / unreadable 뿌리를 읽지 못함 / interrupted 훑는 도중 끊김
   * truncated = cut · not-started, interrupted = no-answer · unreadable · interrupted
   */
  walk: DiskDriveWalk
  freeBytes: number | null
  totalBytes: number | null
  /** max(0, 전체 − 남은 공간 − (bytes − removed.bytes)). 훑지 않은 곳 · 읽지 못한 곳 · 디스크가 스스로 쓰는 자리(대략). 못 쟀으면 null */
  otherBytes: number | null
  /** 지금도 연결돼 있는가(드라이브 목록 캐시의 값). drives=0 으로 물었으면 null */
  present: boolean | null
}

export type DiskNotEnteredArea = 'system' | 'own-data' | 'other-user' | 'mount'

export interface DiskUntouched {
  /** 들어가지 않은 폴더의 수와 그 윗줄(50개까지) */
  notEntered: number
  /** system 윈도우 · 프로그램 폴더 · 휴지통 / own-data 이 프로그램의 것 / other-user 다른 사용자의 폴더 / mount 다른 디스크를 붙인 자리 */
  notEnteredTop: Array<{ path: string; area: DiskNotEnteredArea }>
  /** 크기만 잰 곳: 폴더 수와 크기의 합 */
  sizedOnly: Sum
  /** 크기만 잰 곳 가운데 프로그램이 깔린 것으로 보이는 폴더(이름 · 내용 신호) */
  programDirs: number
  /** 들어가지 않은 다른 사용자의 폴더 수(Users 아래의 홈이 아닌 폴더. Public · Default 포함) */
  otherUsers: number
  /** 따라가지 않은 링크 · 접합점 */
  links: number
}

/** count · bytes 는 listed 만. 넷이 모두 0 인 규칙만 답에서 빠진다(listed · dismissed · removed · changed) */
export interface DiskRuleLine {
  rule: DiskRule
  confidence: DiskConfidence
  count: number
  bytes: number
  /** 이 규칙에서 비운 줄 수(state removed) */
  removed: number
  /** 이 규칙에서 고를 수 없게 된 줄 수(state changed · partial · unverified) */
  changed: number
}
export interface DiskGroupLine {
  group: DiskGroup
  count: number
  bytes: number
  rules: DiskRuleLine[]
}

export interface DiskResult {
  scanId: string
  finishedAt: string
  totals: Record<DiskConfidence, Sum>
  all: Sum
  groups: DiskGroupLine[]
  held: { repos: number; dirs: number; bytes: number }
  heldCloud: Sum
  sharedBytes: number
  dismissed: number
  /** 이 결과에서 이 프로그램이 비운 줄(state removed) */
  removed: Sum
  /** 찾은 뒤 바뀌었거나 없어져 고를 수 없게 된 줄 수(state changed) */
  changed: number
  /** 이 프로그램이 비우다 만 줄 수(state partial · unverified) */
  broken: number
  /** drives[].freeBytes 를 잰 때: 찾기가 끝난 때 / 마지막으로 비운 뒤 */
  freeAsOf: 'scan' | 'cleanup'
  /** 훑으며 센 값(모든 드라이브의 합). old 는 oldMinBytes 이상인 것만 */
  unjudged: { big: Sum; old: Sum; shots: Sum }
  receivedSince: boolean
  /** 훑은 차례대로 */
  drives: DiskScannedDrive[]
  untouched: DiskUntouched
  stats: DiskScanStats
}

export interface DiskOverview {
  /** 지금 보이는 드라이브. 글자 차례. 울타리가 있으면 그 안의 것만. drives=0 이면 빈 배열 */
  drives: DiskDrive[]
  /** 도는 것이 있으면 그것, 없으면 가장 최근 것 */
  scan: DiskScanState | null
  /** 끝난 찾기가 없으면 null */
  result: DiskResult | null
  limits: DiskLimits
  /** 지우기를 켠 값과, 지금 · 가장 최근 비우기 */
  cleanup: DiskCleanupInfo
}

export interface DiskFinding {
  seq: number
  rule: DiskRule
  group: DiskGroup
  confidence: DiskConfidence
  state: DiskState
  kind: 'file' | 'dir'
  name: string
  /** 드라이브 이름표('C:') */
  placeLabel: string
  path: string
  /** [위치 복사]가 베끼는 경로. 파일 줄은 든 폴더, 폴더 줄은 그 폴더 자신 */
  folderPath: string
  sizeBytes: number | null
  sharedBytes: number | null
  sizeIsFloor: boolean
  fileCount: number | null
  modifiedAt: string | null
  why: string
  repo: { no: number; name: string; lastTouchedAt: string | null } | null
  remake: string | null
  dupGroup: number | null
}
export interface DiskFindingsResponse {
  scanId: string
  rule: DiskRule | null
  repo: number | null
  total: number
  page: number
  pageSize: number
  rows: DiskFinding[]
}

export interface DiskCodeRepo {
  no: number
  name: string
  placeLabel: string
  path: string
  lastTouchedAt: string | null
  dirs: number
  bytes: number
  sharedBytes: number
  sure: Sum
  partial: boolean
}
export interface DiskCodeResponse {
  scanId: string
  summary: {
    repos: number
    idleRepos: number
    idleReposWithDirs: number
    recentRepos: number
    partialRepos: number
    dirs: number
    bytes: number
    elapsedMs: number
  }
  show: 'idle' | 'recent'
  total: number
  page: number
  pageSize: number
  repos: DiskCodeRepo[]
}

export interface DiskDupMember {
  seq: number
  role: 'keep' | 'spare' | 'undecided'
  rule: 'dup-copy' | 'dup-elsewhere'
  name: string
  placeLabel: string
  path: string
  folderPath: string
  sizeBytes: number
  modifiedAt: string | null
  state: 'listed' | 'dismissed' | 'kept' | 'removed' | 'changed' | 'partial' | 'unverified'
}
export interface DiskDupGroup {
  no: number
  copies: number
  spareBytes: number
  keepWhy: 'received' | 'tidy' | 'earliest' | null
  undecidedWhy: string | null
  members: DiskDupMember[]
}
export interface DiskDupsResponse {
  scanId: string
  summary: { groups: number; spareFiles: number; spareBytes: number; undecided: number; skippedGroups: number }
  total: number
  page: number
  pageSize: number
  groups: DiskDupGroup[]
}

export interface DiskSizeRow {
  /** 갈래 안의 번호(찾기 하나 안에서만 뜻이 있다) */
  no: number
  kind: 'file' | 'dir'
  name: string
  driveLabel: string
  path: string
  /** 파일 줄은 든 폴더, 폴더 줄은 그 폴더 자신 */
  folderPath: string
  sizeBytes: number | null
  sizeIsFloor: boolean
  /** 폴더만 */
  fileCount: number | null
  /** 파일만 */
  modifiedAt: string | null
  /** 폴더 줄은 늘 false. 크기만 잰 곳의 파일 줄도 false. 「비울 것이 아님」으로 뺀 줄도 false(lockedWhy 에 그렇게 적혀 오고 findingSeq 는 null) */
  selectable: boolean
  lockedWhy: string | null
  findingSeq: number | null
  /** findingSeq 가 있으면 그 줄의 규칙 — 화면이 그 규칙 줄의 체크와 한 몸으로 센다 */
  findingRule: DiskRule | null
  /** 그 자리에 찾은 줄이 있으면 그 상태(없으면 null). findingSeq · findingRule 은 listed 일 때만 온다 */
  findingState: DiskState | null
}
export interface DiskSizesResponse {
  scanId: string
  tab: DiskSizeTab
  /** 거른 드라이브의 번호. 모든 드라이브면 null */
  drive: string | null
  /**
   * 훑으며 센 전체(담은 줄보다 많을 수 있다): drive 가 있으면 그 드라이브의 것, 없으면 그 합.
   * folders 는 count = 걸러진 담은 줄 수, bytes = 0(폴더는 서로 품어 합을 내지 않는다)
   */
  total: Sum
  /** rows.total 은 걸러진(drive) 담은 줄 수 */
  rows: { total: number; page: number; pageSize: number; rows: DiskSizeRow[] }
}

export interface DiskDismissResponse {
  scanId: string
  seq: number
  state: DiskState
}

// ── 비우기 ──

/** 계획의 표 한 줄: 규칙 × 길. '물어봐야 함'(confidence 가 ask)인 줄은 체크해야 든다 */
export interface DiskCleanupPlanLine {
  rule: DiskRule
  confidence: DiskConfidence
  way: DiskCleanupWay
  count: number
  bytes: number
  /** 폴더 규칙: 가장 큰 줄의 저장소 이름(저장소 밖이면 윗폴더 이름). 파일 규칙: 가장 큰 줄의 파일 이름 */
  example: string | null
  /** 폴더 규칙: 이 줄들이 놓인 저장소(또는 윗폴더)의 수. 파일 규칙: null */
  places: number | null
}

/** 바로 지우는 폴더 하나(확인 장의 접힌 목록). 큰 것부터 */
export interface DiskCleanupPurgeDir {
  repoName: string
  /** 그 폴더가 든 폴더의 온 경로 */
  folderPath: string
  /** 폴더 이름(node_modules 따위) */
  name: string
  bytes: number
  fileCount: number | null
  /** 다시 만드는 명령(바로 지움은 늘 있다) */
  remake: string
}

export interface DiskCleanupPlan {
  planId: string
  scanId: string
  /** 이때가 지나면 실행이 plan-expired 로 답한다 */
  expiresAt: string
  /** 찾기가 끝난 때 */
  scannedAt: string
  /** 받은 줄 수(겹친 번호를 한 번으로 친 것) */
  picked: number
  /** 실행하면 비우려는 것. 미리 본 확인을 통과한 줄만 */
  purge: Sum
  /** 휴지통으로 가는 것 가운데 '물어봐야 함'이 아닌 것 */
  trash: Sum
  /** 휴지통으로 가는 '물어봐야 함'. 실행의 includeAsk 가 true 일 때만 비운다 */
  ask: Sum
  /** trash · ask 가운데 폴더 줄의 수 */
  trashDirs: number
  askDirs: number
  /** 바로 지움인 것부터, 그다음 큰 것부터 */
  lines: DiskCleanupPlanLine[]
  /** 바로 지우는 폴더(큰 것부터, cleanupMaxPurgeDirs 개까지) */
  purgeDirs: DiskCleanupPurgeDir[]
  /** 윗선에 밀려 이번 계획에 담지 않은 바로 지울 폴더 */
  purgeLeft: Sum
  /** 다시 만드는 명령을 몰라 휴지통 길로 돌린 parts-dir 줄(trash 에 들어 있다) */
  noRemake: Sum
  /** 바로 지우는 폴더의 가장 흔한 명령 하나. 없으면 null */
  remakeSample: string | null
  /** 미리 본 확인에서 걸려 뺀 줄(까닭마다, 많은 것부터) */
  skipped: Array<{ reason: DiskCleanupReason; text: string; count: number; bytes: number }>
  /** 휴지통을 쓸 수 없는 드라이브 */
  trashOff: Array<{ label: string; text: string }>
}

export interface DiskCleanupTotals {
  purged: Sum
  trashed: Sum
  skipped: Sum
  /** 해 봤으나 그대로 있음 */
  failed: Sum
  /** 바로 지우다 일부만 지움(되돌릴 수 없다) */
  partial: Sum
  unverified: Sum
  notRun: Sum
}

export interface DiskCleanupState {
  cleanupId: string
  scanId: string
  /** 이 비우기를 한 작업 공간의 이름과, 그것이 지금 요청한 작업 공간인가 */
  workspaceName: string
  mine: boolean
  status: DiskCleanupStatus
  step: DiskCleanupStep
  /** halted · failed 의 까닭(쉬운 말 한두 문장). 그 밖에는 null */
  error: string | null
  progress: {
    /** 실행하려는 줄 수. 계획에서 미리 뺀 줄은 세지 않는다 */
    total: number
    /** 그 가운데 끝을 적은 줄 수 */
    done: number
    /** 지금 하는 줄의 이름. 없으면 null */
    current: string | null
  }
  /** 확인 장에서 누른 숫자 */
  planned: { purge: Sum; trash: Sum }
  /** 도는 동안에도 지금까지의 값. skipped 에는 계획에서 미리 뺀 줄도 든다 */
  totals: DiskCleanupTotals
  /** 건너뛴 까닭마다의 수(많은 것부터) */
  skippedWhy: Array<{ reason: DiskCleanupReason; text: string; count: number }>
  /** 끝난 뒤: 손댄 드라이브마다의 남은 공간(못 쟀으면 null). 도는 동안에는 빈 배열 */
  drives: Array<{ label: string; freeBefore: number | null; freeAfter: number | null; totalBytes: number | null }>
  startedAt: string
  finishedAt: string | null
}

/** started 가 false 면 아무것도 지우지 않았다. plan 은 지금 다시 만든 계획(만들 수 없으면 null) */
export type DiskCleanupStart =
  | { started: true; state: DiskCleanupState }
  | { started: false; why: 'plan-changed' | 'plan-expired'; plan: DiskCleanupPlan | null }

export interface DiskCleanupItem {
  /** 그 찾기의 줄 번호 */
  seq: number
  /** 이 비우기 안의 차례(0 부터) */
  no: number
  rule: DiskRule
  confidence: DiskConfidence
  way: DiskCleanupWay
  kind: 'file' | 'dir'
  name: string
  /** 원래 자리의 온 경로 */
  path: string
  folderPath: string
  /** 찾을 때의 크기 */
  sizeBytes: number | null
  fileCount: number | null
  outcome: DiskCleanupOutcome
  reason: DiskCleanupReason | null
  /** 까닭 한 문장(서버가 쉬운 말로 짓는다). 까닭이 없으면 null */
  reasonText: string | null
  /** 폴더 줄: 다시 만드는 명령과 그 저장소의 이름. 모르면 null */
  remake: string | null
  repoName: string | null
  /** 이 줄의 끝을 적은 때 */
  at: string | null
}

export interface DiskCleanupLogResponse {
  total: number
  page: number
  pageSize: number
  runs: DiskCleanupState[]
}
export interface DiskCleanupItemsResponse {
  cleanupId: string
  total: number
  page: number
  pageSize: number
  rows: DiskCleanupItem[]
}

export interface DiskCleanupInfo {
  /** 이 작업 공간에서 지우기를 켰는가 */
  enabled: boolean
  enabledAt: string | null
  /** 도는 것이 있으면(어느 작업 공간의 것이든) 그것, 없으면 이 작업 공간의 가장 최근 것. 없으면 null */
  run: DiskCleanupState | null
}

/** 요청: 줄 번호만 싣는다(경로는 싣지 않는다) */
export interface DiskCleanupPlanBody {
  scanId: string
  seqs: number[]
}
/**
 * 확인 장에서 본 숫자를 그대로 싣는다. 서버가 지금 다시 셈한 값과 하나라도 다르면 지우지 않는다.
 * includeAsk 가 true 면 trash 는 계획의 trash + ask, false 면 계획의 trash 다.
 */
export interface DiskCleanupRunBody {
  planId: string
  includeAsk: boolean
  purge: Sum
  trash: Sum
}
export type CleanupItemsShow = 'all' | 'purged' | 'trashed' | 'skipped' | 'not-run' | 'trouble'
export const CLEANUP_ITEMS_SHOWS: readonly CleanupItemsShow[] = ['all', 'purged', 'trashed', 'skipped', 'not-run', 'trouble']

// ── 요청 ──

/** changed 는 changed · partial · unverified 줄을 함께 준다(줄마다 제 state 가 실린다) */
export type FindingsState = 'listed' | 'held-recent' | 'held-cloud' | 'dismissed' | 'removed' | 'changed'
/** rule 과 repo 가운데 꼭 하나만 준다 */
export type FindingsOf = { rule: DiskRule; repo?: undefined } | { repo: number; rule?: undefined }
export type DupFilter = 'all' | 'undecided' | 'downloads'

export const FINDINGS_PAGE_SIZE = 50
export const CODE_PAGE_SIZE = 50
export const DUPS_PAGE_SIZE = 20
export const SIZES_PAGE_SIZE = 50

/**
 * 첫 화면의 값. drives 가 false 면 드라이브를 확인하지 않고 장부만 읽는다(drives=0 — 답의 drives 는 빈 배열, present 는 null).
 */
export function fetchDisk(drives = true): Promise<DiskOverview> {
  return api.get<Partial<DiskOverview>>(drives ? '/v1/disk' : '/v1/disk?drives=0').then(fillOverview)
}

const NO_CLEANUP: DiskCleanupInfo = { enabled: false, enabledAt: null, run: null }

/** 값이 없는 드라이브(앞선 판이 적은 결과)의 훑은 데를 미룬다 — 서버와 같은 차례 */
function walkOf(drive: { interrupted: boolean; truncated: boolean; entries: number }): DiskDriveWalk {
  if (drive.interrupted) return 'interrupted'
  if (drive.truncated) return drive.entries === 0 ? 'not-started' : 'cut'
  return 'full'
}

/**
 * 지우기가 생기기 전의 서버가 준 답에도 화면이 깨지지 않게, 새로 생긴 칸이 없으면 "아무것도 비우지 않음"으로 채운다.
 * (그런 서버에서 [비우기]를 누르면 서버가 그 길을 모른다고 답하고, 화면은 그 글을 보인다.)
 */
export function fillOverview(raw: Partial<DiskOverview>): DiskOverview {
  const none: Sum = { count: 0, bytes: 0 }
  const result =
    raw.result === null || raw.result === undefined
      ? null
      : {
          ...raw.result,
          removed: raw.result.removed ?? none,
          changed: raw.result.changed ?? 0,
          broken: raw.result.broken ?? 0,
          freeAsOf: raw.result.freeAsOf ?? ('scan' as const),
          groups: raw.result.groups.map((group) => ({
            ...group,
            rules: group.rules.map((line) => ({ ...line, removed: line.removed ?? 0, changed: line.changed ?? 0 })),
          })),
          drives: raw.result.drives.map((drive) => ({ ...drive, removed: drive.removed ?? none, walk: drive.walk ?? walkOf(drive) })),
        }
  return {
    drives: raw.drives ?? [],
    scan: raw.scan ?? null,
    result,
    limits: { ...DISK_LIMITS, ...raw.limits },
    cleanup: raw.cleanup ?? NO_CLEANUP,
  }
}

/** drives 는 꼭 준다 — 서버가 지은 번호(drv_…)뿐이다. 빈 본문은 보내지 않는다(서버가 400 으로 막는다) */
export function startDiskScan(body: { drives: string[] }): Promise<DiskScanState> {
  return api.post<DiskScanState>('/v1/disk/scans', { drives: body.drives })
}

export function fetchDiskScan(scanId: string): Promise<DiskScanState> {
  return api.get<DiskScanState>(`/v1/disk/scans/${encodeURIComponent(scanId)}`)
}

/** keep 이 true 면 찾은 데까지로 결과를 낸다(「여기까지만 보고 끝내기」). 아니면 이번 것을 버린다(「버리고 그만」) */
export function cancelDiskScan(scanId: string, keep = false): Promise<DiskScanState> {
  return api.post<DiskScanState>(`/v1/disk/scans/${encodeURIComponent(scanId)}/cancel`, keep ? { keep: true } : {})
}

/** drive 를 빼면(빈 글자) 모든 드라이브 */
export function fetchFindings(
  of: FindingsOf,
  state: FindingsState,
  page: number,
  pageSize: number = FINDINGS_PAGE_SIZE,
  drive = '',
): Promise<DiskFindingsResponse> {
  return api.get<DiskFindingsResponse>(`/v1/disk/findings${toQueryString({ ...of, state, page, pageSize, drive })}`)
}

export function fetchCode(show: 'idle' | 'recent', page: number, drive = ''): Promise<DiskCodeResponse> {
  return api.get<DiskCodeResponse>(`/v1/disk/code${toQueryString({ show, page, pageSize: CODE_PAGE_SIZE, drive })}`)
}

export function fetchDups(filter: DupFilter, page: number, drive = ''): Promise<DiskDupsResponse> {
  return api.get<DiskDupsResponse>(`/v1/disk/dups${toQueryString({ filter, page, pageSize: DUPS_PAGE_SIZE, drive })}`)
}

export function fetchSizes(tab: DiskSizeTab, drive: string, page: number): Promise<DiskSizesResponse> {
  return api.get<DiskSizesResponse>(`/v1/disk/sizes${toQueryString({ tab, drive, page, pageSize: SIZES_PAGE_SIZE })}`).then((answer) => ({
    ...answer,
    // 앞선 판의 서버는 findingState 를 주지 않는다 — 줄 번호가 있으면 올라 있는 줄이다.
    rows: {
      ...answer.rows,
      rows: answer.rows.rows.map((row) => ({ ...row, findingState: row.findingState ?? (row.findingSeq !== null ? ('listed' as const) : null) })),
    },
  }))
}

export function postDismiss(body: { scanId: string; seq: number; dismissed: boolean }): Promise<DiskDismissResponse> {
  return api.post<DiskDismissResponse>('/v1/disk/dismissals', body)
}

// ── 비우기의 요청 ──

export const CLEANUP_LOG_PAGE_SIZE = 20
export const CLEANUP_ITEMS_PAGE_SIZE = 100

export function postCleanupSetting(enabled: boolean): Promise<DiskCleanupInfo> {
  return api.post<DiskCleanupInfo>('/v1/disk/cleanup/setting', { enabled })
}

/** 계획을 만든다 — 디스크의 아무것도 바꾸지 않는다 */
export function postCleanupPlan(body: DiskCleanupPlanBody): Promise<DiskCleanupPlan> {
  return api.post<DiskCleanupPlan>('/v1/disk/cleanup/plans', { scanId: body.scanId, seqs: body.seqs })
}

/** 계획을 실행한다. 원래 파일을 바꾸는 요청은 이것 하나다 */
export function postCleanupRun(body: DiskCleanupRunBody): Promise<DiskCleanupStart> {
  return api.post<DiskCleanupStart>('/v1/disk/cleanup/runs', {
    planId: body.planId,
    includeAsk: body.includeAsk,
    purge: { count: body.purge.count, bytes: body.purge.bytes },
    trash: { count: body.trash.count, bytes: body.trash.bytes },
  })
}

export function fetchCleanupRun(cleanupId: string): Promise<DiskCleanupState> {
  return api.get<DiskCleanupState>(`/v1/disk/cleanup/runs/${encodeURIComponent(cleanupId)}`)
}

export function stopCleanupRun(cleanupId: string): Promise<DiskCleanupState> {
  return api.post<DiskCleanupState>(`/v1/disk/cleanup/runs/${encodeURIComponent(cleanupId)}/stop`, {})
}

export function fetchCleanupLog(page: number): Promise<DiskCleanupLogResponse> {
  return api.get<DiskCleanupLogResponse>(`/v1/disk/cleanup/runs${toQueryString({ page, pageSize: CLEANUP_LOG_PAGE_SIZE })}`)
}

export function fetchCleanupItems(cleanupId: string, show: CleanupItemsShow, page: number, pageSize: number = CLEANUP_ITEMS_PAGE_SIZE): Promise<DiskCleanupItemsResponse> {
  return api.get<DiskCleanupItemsResponse>(`/v1/disk/cleanup/runs/${encodeURIComponent(cleanupId)}/items${toQueryString({ show, page, pageSize })}`)
}

// ── 조회 열쇠 · 훅 ──

export const diskKeys = {
  all: ['real', 'disk'] as const,
  overview: ['real', 'disk', 'overview'] as const,
  /** 드라이브를 확인하지 않는 조회(drives=0) — 「둔 것」의 알림 한 줄이 쓴다. overview 를 낡게 하면 함께 낡는다 */
  overviewLight: ['real', 'disk', 'overview', 'light'] as const,
  scan: (scanId: string) => ['real', 'disk', 'scan', scanId] as const,
  /** 끝난 찾기의 줄을 읽는 조회 전부(새로 찾으면 통째로 낡는다) */
  lists: ['real', 'disk', 'list'] as const,
  /** 줄 목록 전부(규칙 · 저장소 · 상태 · 드라이브를 가리지 않고). 열쇠의 일곱째 칸이 상태다 */
  findingsAll: ['real', 'disk', 'list', 'findings'] as const,
  dupsAll: ['real', 'disk', 'list', 'dups'] as const,
  findings: (of: FindingsOf, state: FindingsState, drive = '') =>
    ['real', 'disk', 'list', 'findings', of.rule ?? '', of.repo ?? 0, state, drive] as const,
  code: (show: 'idle' | 'recent', drive = '') => ['real', 'disk', 'list', 'code', show, drive] as const,
  dups: (filter: DupFilter, drive = '') => ['real', 'disk', 'list', 'dups', filter, drive] as const,
  sizes: (tab: DiskSizeTab, drive = '') => ['real', 'disk', 'list', 'sizes', tab, drive] as const,
  cleanupRun: (cleanupId: string) => ['real', 'disk', 'cleanup', 'run', cleanupId] as const,
  /** 정리 기록 전부(비우기 목록과 줄들). 비우기가 끝나면 통째로 낡는다 */
  cleanupLogAll: ['real', 'disk', 'cleanup', 'log'] as const,
  cleanupLog: ['real', 'disk', 'cleanup', 'log', 'runs'] as const,
  cleanupItems: (cleanupId: string, show: CleanupItemsShow) => ['real', 'disk', 'cleanup', 'log', 'items', cleanupId, show] as const,
}

/** 진행을 다시 묻는 간격(밀리초) */
export const DISK_POLL_MS = 1_000
/** 진행 요청이 실패한 뒤에는 이 배수만큼 느리게 계속 묻는다(멈추지 않는다) */
export const DISK_POLL_SLOW_FACTOR = 5

/**
 * 첫 화면의 값. 디스크 정리 화면들은 드라이브 목록과 함께 받는다(drives 기본값 true).
 * 「둔 것」의 알림 한 줄은 drives: false 로 묻는다 — 드라이브를 건드리지 않고 장부만 읽으며, 캐시 열쇠도 따로다.
 */
export function useDisk(options: { drives?: boolean; enabled?: boolean } = {}) {
  const drives = options.drives ?? true
  return useQuery({
    queryKey: drives ? diskKeys.overview : diskKeys.overviewLight,
    queryFn: () => fetchDisk(drives),
    enabled: options.enabled ?? true,
    staleTime: 0,
  })
}

/**
 * 첫 화면의 값과, 찾기가 도는 동안의 진행.
 * 도는 동안만 1초마다 진행을 묻고, 끝나면(끝남 · 실패 · 멈춤) 첫 화면의 값과 줄 목록을 다시 받는다.
 * 진행 요청이 실패해도 묻기를 멈추지 않는다: 느린 간격으로 계속 묻고, 실패할 때마다 첫 화면의 값을 다시 받아
 * 그 사이 찾기가 끝났는지 맞춘다.
 */
export function useDiskWatch() {
  const client = useQueryClient()
  const polling = useContext(PollingContext)
  const overview = useDisk()
  const known = overview.data?.scan ?? null
  const runningId = known !== null && known.status === 'running' ? known.scanId : ''
  const progress = useQuery({
    queryKey: diskKeys.scan(runningId),
    queryFn: () => fetchDiskScan(runningId),
    enabled: runningId !== '',
    staleTime: 0,
    refetchInterval: (query) => {
      const fast = Math.min(DISK_POLL_MS, polling.batchMs)
      if (query.state.status === 'error') return fast * DISK_POLL_SLOW_FACTOR
      const data = query.state.data
      return data === undefined || data.status === 'running' ? fast : false
    },
  })
  const ended = runningId !== '' && progress.data !== undefined && progress.data.status !== 'running'
  useEffect(() => {
    if (!ended) return
    void client.invalidateQueries({ queryKey: diskKeys.overview })
    void client.invalidateQueries({ queryKey: diskKeys.lists })
  }, [ended, client])
  // 진행을 받지 못했다 — 서버에서는 끝났을 수 있으므로 첫 화면의 값으로 상태를 맞춘다(실패할 때마다 한 번).
  const failures = progress.isError ? progress.errorUpdateCount : 0
  useEffect(() => {
    if (failures === 0) return
    void client.invalidateQueries({ queryKey: diskKeys.overview })
  }, [failures, client])

  // 진행 요청이 실패한 동안에는 마지막으로 받은 진행(멈춘 숫자)이 아니라 첫 화면의 값이 아는 것을 보인다.
  const scan: DiskScanState | null = runningId !== '' && progress.data !== undefined && !progress.isError ? progress.data : known
  const retryProgress = () => {
    void progress.refetch()
    void client.invalidateQueries({ queryKey: diskKeys.overview })
  }
  return {
    overview,
    scan,
    running: scan !== null && scan.status === 'running',
    progressError: runningId !== '' && progress.isError ? progress.error : null,
    retryProgress,
  }
}

function putScan(client: ReturnType<typeof useQueryClient>, state: DiskScanState) {
  client.setQueryData(diskKeys.scan(state.scanId), state)
  client.setQueryData<DiskOverview>(diskKeys.overview, (old) => (old === undefined ? old : { ...old, scan: state }))
}

export function useStartDiskScan() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { drives: string[] }) => startDiskScan(body),
    onSuccess: (state) => putScan(client, state),
  })
}

export function useCancelDiskScan() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { scanId: string; keep: boolean }) => cancelDiskScan(input.scanId, input.keep),
    onSuccess: (state) => {
      putScan(client, state)
      void client.invalidateQueries({ queryKey: diskKeys.overview })
    },
  })
}

/** 다음 쪽의 번호. 없으면 undefined */
export function nextPage(last: { total: number; page: number; pageSize: number }): number | undefined {
  return last.pageSize > 0 && last.page * last.pageSize < last.total ? last.page + 1 : undefined
}

/** 규칙 하나, 또는 저장소 하나의 줄. [더 보기]로 쪽을 잇는다. 끝난 찾기가 없으면 꺼 둔다 */
export function useFindings(of: FindingsOf, state: FindingsState, enabled: boolean, drive = '') {
  return useInfiniteQuery({
    queryKey: diskKeys.findings(of, state, drive),
    queryFn: ({ pageParam }) => fetchFindings(of, state, pageParam, FINDINGS_PAGE_SIZE, drive),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    enabled,
    staleTime: 0,
  })
}

export function useDiskCode(show: 'idle' | 'recent', enabled: boolean, drive = '') {
  return useInfiniteQuery({
    queryKey: diskKeys.code(show, drive),
    queryFn: ({ pageParam }) => fetchCode(show, pageParam, drive),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    enabled,
    staleTime: 0,
  })
}

export function useDiskDups(filter: DupFilter, enabled: boolean, drive = '') {
  return useInfiniteQuery({
    queryKey: diskKeys.dups(filter, drive),
    queryFn: ({ pageParam }) => fetchDups(filter, pageParam, drive),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    enabled,
    staleTime: 0,
  })
}

/** 끝난 찾기가 있을 때만 묻는다. drive 가 빈 글자면 모든 드라이브 */
export function useDiskSizes(tab: DiskSizeTab, drive: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: diskKeys.sizes(tab, drive),
    queryFn: ({ pageParam }) => fetchSizes(tab, drive, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPage(last.rows),
    enabled,
    staleTime: 0,
  })
}

type FindingPages = InfiniteData<DiskFindingsResponse, number>

/**
 * "비울 것이 아님" 표시 · 되돌리기.
 * from 은 누른 줄이 든 목록의 상태(listed 또는 dismissed)다.
 * - 같은 상태의 목록은 다시 받지 않고 그 줄의 상태만 고쳐 적는다 — 줄이 제자리에서 흐려지고 [되돌리기]가 남는다.
 *   화면이 따로 기억하지 않고 조회 캐시에 적으므로, 접었다 펼쳐도 다시 받기 전까지 같은 모습이다.
 * - 다른 상태의 목록(뺀 것 목록 ↔ 올린 목록)과 묶음은 다시 받는다.
 * - 합계는 첫 화면의 값을 다시 받아 맞춘다.
 */
export function useDismiss() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { scanId: string; seq: number; dismissed: boolean; from: FindingsState }) =>
      postDismiss({ scanId: input.scanId, seq: input.seq, dismissed: input.dismissed }),
    onSuccess: (answer, input) => {
      client.setQueriesData<FindingPages>(
        { queryKey: diskKeys.findingsAll, predicate: (query) => query.queryKey[6] === input.from },
        (old) =>
          old === undefined
            ? old
            : {
                ...old,
                pages: old.pages.map((page) =>
                  page.rows.some((row) => row.seq === answer.seq)
                    ? { ...page, rows: page.rows.map((row) => (row.seq === answer.seq ? { ...row, state: answer.state } : row)) }
                    : page,
                ),
              },
      )
      void client.invalidateQueries({ queryKey: diskKeys.findingsAll, predicate: (query) => query.queryKey[6] !== input.from })
      void client.invalidateQueries({ queryKey: diskKeys.dupsAll })
    },
    onSettled: () => void client.invalidateQueries({ queryKey: diskKeys.overview }),
  })
}

/** 「크기와 나이로 보기」의 줄과 한 몸으로 고를 수 있는 규칙(파일 규칙. 묶음으로만 고르는 것은 뺀다) */
export const SIZE_PICK_RULES: readonly DiskRule[] = ['installer', 'dup-copy', 'archive-extracted', 'partial-download', 'temp-file', 'empty-file']

// ── 화면이 함께 쓰는 셈 ──

export function ruleLines(result: DiskResult | null): DiskRuleLine[] {
  return result === null ? [] : result.groups.flatMap((group) => group.rules)
}

export const SURE_RULES: readonly DiskRule[] = DISK_RULES.filter((rule) => DISK_RULE_INFO[rule].confidence === 'sure')

// ── 비우기의 훅 ──

function putCleanupRun(client: ReturnType<typeof useQueryClient>, state: DiskCleanupState) {
  client.setQueryData(diskKeys.cleanupRun(state.cleanupId), state)
  client.setQueryData<DiskOverview>(diskKeys.overview, (old) => (old === undefined ? old : { ...old, cleanup: { ...old.cleanup, run: state } }))
}

/** 지금 비우는 중인가 — 첫 화면의 값이 아는 대로(진행은 useCleanupWatch 가 맞춘다) */
export function isCleaning(overview: Pick<DiskOverview, 'cleanup'> | undefined): boolean {
  return overview?.cleanup.run?.status === 'running'
}

/**
 * 비우기가 도는 동안의 진행. 찾기의 useDiskWatch 와 같은 꼴이다:
 * 도는 동안만 1초마다 묻고, 끝나면 첫 화면의 값 · 줄 목록 · 정리 기록을 다시 받는다.
 * 진행 요청이 실패해도 묻기를 멈추지 않는다(느리게). 그동안 숫자는 마지막으로 받은 값을 그대로 둔다.
 * 다른 화면에 갔다 와도 첫 화면의 값(cleanup.run)으로 이어진다.
 */
export function useCleanupWatch(overview: DiskOverview | undefined) {
  const client = useQueryClient()
  const polling = useContext(PollingContext)
  const known = overview?.cleanup.run ?? null
  const runningId = known !== null && known.status === 'running' ? known.cleanupId : ''
  const progress = useQuery({
    queryKey: diskKeys.cleanupRun(runningId),
    queryFn: () => fetchCleanupRun(runningId),
    enabled: runningId !== '',
    staleTime: 0,
    refetchInterval: (query) => {
      const fast = Math.min(DISK_POLL_MS, polling.batchMs)
      if (query.state.status === 'error') return fast * DISK_POLL_SLOW_FACTOR
      const data = query.state.data
      return data === undefined || data.status === 'running' ? fast : false
    },
  })
  const latest = runningId !== '' && progress.data !== undefined ? progress.data : null
  const ended = latest !== null && latest.status !== 'running' ? latest : null
  useEffect(() => {
    if (ended === null) return
    // 끝난 값을 첫 화면의 값에 바로 적는다(끝난 뒤 상자가 곧바로 보이게). 합계 · 줄 목록 · 기록은 다시 받는다.
    client.setQueryData<DiskOverview>(diskKeys.overview, (old) => (old === undefined ? old : { ...old, cleanup: { ...old.cleanup, run: ended } }))
    void client.invalidateQueries({ queryKey: diskKeys.overview })
    void client.invalidateQueries({ queryKey: diskKeys.lists })
    void client.invalidateQueries({ queryKey: diskKeys.cleanupLogAll })
  }, [ended, client])
  const failures = progress.isError ? progress.errorUpdateCount : 0
  useEffect(() => {
    if (failures === 0) return
    void client.invalidateQueries({ queryKey: diskKeys.overview })
  }, [failures, client])
  const run: DiskCleanupState | null = latest ?? known
  return {
    run,
    cleaning: run !== null && run.status === 'running',
    progressError: runningId !== '' && progress.isError ? progress.error : null,
  }
}

export function useCleanupSetting() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (enabled: boolean) => postCleanupSetting(enabled),
    onSuccess: (info) => {
      client.setQueryData<DiskOverview>(diskKeys.overview, (old) => (old === undefined ? old : { ...old, cleanup: info }))
    },
  })
}

export function useCleanupStart() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: DiskCleanupRunBody) => postCleanupRun(body),
    onSuccess: (answer) => {
      if (answer.started) putCleanupRun(client, answer.state)
    },
  })
}

export function useCleanupStop() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (cleanupId: string) => stopCleanupRun(cleanupId),
    onSuccess: (state) => client.setQueryData(diskKeys.cleanupRun(state.cleanupId), state),
  })
}

/** 정리 기록 — 비우기 한 번이 한 줄, 새것부터 */
export function useCleanupLog() {
  return useInfiniteQuery({
    queryKey: diskKeys.cleanupLog,
    queryFn: ({ pageParam }) => fetchCleanupLog(pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    staleTime: 0,
  })
}

/** 비우기 하나의 줄들 */
export function useCleanupItems(cleanupId: string, show: CleanupItemsShow, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: diskKeys.cleanupItems(cleanupId, show),
    queryFn: ({ pageParam }) => fetchCleanupItems(cleanupId, show, pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    enabled,
    staleTime: 0,
  })
}

/**
 * 지금 비우는 중인가 — 이미 받은 첫 화면의 값을 지켜보기만 한다(새로 묻지 않는다).
 * 줄 목록처럼 여러 번 그려지는 부품이 쓴다.
 */
export function useCleaning(): boolean {
  const { data } = useQuery({ queryKey: diskKeys.overview, queryFn: () => fetchDisk(true), enabled: false })
  return isCleaning(data)
}
