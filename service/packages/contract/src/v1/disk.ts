/**
 * /api/v1/disk — 「디스크 정리」. 여기의 zod 스키마가 원본입니다(화면 사본: web/src/real/api/disk.ts).
 *
 *   GET  /api/v1/disk                     첫 화면의 값: 지금 보이는 드라이브, 지금 찾기, 끝난 결과의 합계.
 *                                         drives=1(기본)이면 드라이브를 확인합니다(찾기가 도는 동안에는 캐시만). drives=0 이면 장부만 읽습니다
 *   POST /api/v1/disk/scans               비울 것 찾기 시작(바로 답함). 본문 { drives } 는 서버가 지은 드라이브 번호(drv_…)뿐입니다
 *   GET  /api/v1/disk/scans/:id           진행
 *   POST /api/v1/disk/scans/:id/cancel    멈추기. { keep: true } 면 찾은 데까지로 결과를 내고, 아니면 버립니다
 *   GET  /api/v1/disk/findings            규칙 하나, 또는 저장소 하나의 줄(쪽). drive 로 거를 수 있습니다
 *   GET  /api/v1/disk/code                저장소 줄(쪽)
 *   GET  /api/v1/disk/dups                똑같은 파일 묶음(쪽)
 *   GET  /api/v1/disk/sizes               크기와 나이로 보기(끝난 찾기가 담아 둔 줄의 쪽)
 *   POST /api/v1/disk/dismissals          "비울 것이 아님" 표시 · 되돌리기
 *   POST /api/v1/disk/cleanup/setting     지우기를 켜고 끈다(장부만 쓴다)
 *   POST /api/v1/disk/cleanup/plans       비우기 계획(디스크의 아무것도 바꾸지 않는다)
 *   POST /api/v1/disk/cleanup/runs        계획을 실행한다(바로 답하고 뒤에서 돈다)
 *   GET  /api/v1/disk/cleanup/runs/:id    비우기의 진행
 *   POST /api/v1/disk/cleanup/runs/:id/stop  다음 줄부터 멈춘다
 *   GET  /api/v1/disk/cleanup/runs        정리 기록(비우기마다 한 줄, 모든 작업 공간)
 *   GET  /api/v1/disk/cleanup/runs/:id/items  그 비우기의 줄들
 *
 * 원래 파일을 바꾸는 길은 `POST /disk/cleanup/runs` 하나뿐입니다. 경로를 받는 길은 없습니다
 * (드라이브 번호 · 찾기 번호 · 줄 번호 · 계획 번호만). 시각은 ISO 글자열, 크기는 바이트입니다.
 * 디스크 정리는 넣기의 살펴보기와 이어져 있지 않습니다 — 고른 드라이브를 직접 훑습니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const isoTime = z.string()
const scanId = z.string().regex(/^dsk_[0-9a-z_]+$/, 'dsk_ 로 시작하는 ID 여야 합니다')
const driveId = z.string().regex(/^drv_[0-9a-z]+$/, 'drv_ 로 시작하는 ID 여야 합니다')
const cleanupId = z.string().regex(/^dcl_[0-9a-z_]+$/, 'dcl_ 로 시작하는 ID 여야 합니다')
const planId = z.string().regex(/^dpl_[0-9a-z_]+$/, 'dpl_ 로 시작하는 ID 여야 합니다')

export const DISK_GROUPS = ['remake', 'redownload', 'duplicate', 'leftover'] as const
export type DiskGroup = (typeof DISK_GROUPS)[number]
export const DISK_CONFIDENCES = ['sure', 'likely', 'ask'] as const
export type DiskConfidence = (typeof DISK_CONFIDENCES)[number]
export const DISK_RULES = [
  'parts-dir', 'parts-dir-unsure', 'build-dir', 'build-dir-unsure',   // remake
  'installer',                                                          // redownload
  'dup-copy', 'dup-elsewhere', 'archive-extracted',                     // duplicate
  'partial-download', 'temp-file', 'empty-file',                        // leftover
] as const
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
  'parts-dir':         { group: 'remake',     confidence: 'sure' },
  'parts-dir-unsure':  { group: 'remake',     confidence: 'ask' },
  'build-dir':         { group: 'remake',     confidence: 'likely' },
  'build-dir-unsure':  { group: 'remake',     confidence: 'ask' },
  'installer':         { group: 'redownload', confidence: 'likely' },
  'dup-copy':          { group: 'duplicate',  confidence: 'sure' },
  'dup-elsewhere':     { group: 'duplicate',  confidence: 'likely' },
  'archive-extracted': { group: 'duplicate',  confidence: 'ask' },
  'partial-download':  { group: 'leftover',   confidence: 'sure' },
  // 임시 파일은 '확실'에 두지 않는다: 열어 둔 문서의 ~$… 잠금 파일 · 프로그램이 쓰는 .tmp 가 섞인다(처음부터 체크되지 않게).
  'temp-file':         { group: 'leftover',   confidence: 'likely' },
  'empty-file':        { group: 'leftover',   confidence: 'likely' },
}

export const DISK_CLEANUP_WAYS = ['purge', 'trash'] as const          // 바로 지움 · 휴지통으로
export type DiskCleanupWay = (typeof DISK_CLEANUP_WAYS)[number]
/** 규칙의 보통 길(「기준」 표에 보인다). 줄마다의 길은 서버가 정한다: parts-dir 이어도 다시 만드는 명령을 모르면 trash */
export const DISK_RULE_WAY: Record<DiskRule, DiskCleanupWay> = {
  'parts-dir': 'purge',
  'parts-dir-unsure': 'trash', 'build-dir': 'trash', 'build-dir-unsure': 'trash',
  'installer': 'trash', 'dup-copy': 'trash', 'dup-elsewhere': 'trash', 'archive-extracted': 'trash',
  'partial-download': 'trash', 'temp-file': 'trash', 'empty-file': 'trash',
}
/** 바로 지우는 폴더의 이름(소문자). 값은 여기 한 곳에만 있다 — ingest 의 PARTS_DIR_NAMES 는 이 배열로 짓는다 */
export const DISK_PURGE_DIR_NAMES: readonly string[] = ['node_modules', '.venv', 'venv']

export const DISK_CLEANUP_STATUSES = ['running', 'done', 'stopped', 'halted', 'failed'] as const
export const DISK_CLEANUP_STEPS = ['checking', 'trash', 'purge', 'finishing'] as const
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

/** 화면이 문장에 쓰는 값(서비스 상수와 같은 값) */
export const DISK_LIMITS = {
  repoIdleDays: 30, leftoverAgeDays: 1, staleResultDays: 7, noticeMinBytes: 1_000_000_000,
  dupMinBytes: 1_000_000, dupHeadBytes: 65_536, dupCandidates: 200_000, dupCopyPairs: 20_000,
  dupReadBudgetBytes: 8 * 1_073_741_824, dupFileMaxBytes: 4 * 1_073_741_824,
  walkEntries: 20_000_000, dirNames: 200_000, measureRepoEntries: 500_000, measureDepth: 60, findingsPerRule: 5_000,
  bigFileBytes: 100_000_000, oldYears: 2, oldMinBytes: 10_000_000, sizeRows: 2_000,
  folderMinBytes: 100_000_000, folderRows: 1_000, folderCounters: 50_000,
  pageSize: 200, dupPageSize: 50, copyPathMax: 200, exportMaxRows: 20_000,
  /** 한 번에 비울 줄 수(요청의 seqs 윗선) · 그 가운데 바로 지우는 폴더 수 · 계획이 살아 있는 시간(분) */
  cleanupMaxLines: 2_000, cleanupMaxPurgeDirs: 200, cleanupPlanMinutes: 10,
  /** 드라이브 뿌리에서 이보다 얕은 경로는 지우지 않는다(조각 수) · 휴지통으로 보낼 수 있는 경로 길이(글자 수) */
  cleanupMinDepth: 2, cleanupTrashPathMax: 240,
} as const

// ───────────────────────────── 입력 ─────────────────────────────

/** GET /api/v1/disk 의 조건. drives=0 이면 드라이브를 확인하지 않고 장부만 읽는다(drives 는 빈 배열, present 는 null) */
export const DiskOverviewQuery = z.object({ drives: z.enum(['0', '1']).default('1') }).strict()
export type DiskOverviewQuery = z.infer<typeof DiskOverviewQuery>
/** drives 는 꼭 준다. 지금 목록에 없거나 고를 수 없는(network · alias) 번호가 있으면 400 */
export const StartDiskScanBody = z.object({ drives: z.array(driveId).min(1).max(32) }).strict()
export type StartDiskScanBody = z.infer<typeof StartDiskScanBody>
/** keep 이 true 면 찾은 데까지로 결과를 낸다. 없거나 false 면 버린다 */
export const CancelDiskScanBody = z.object({ keep: z.boolean().optional() }).strict()
export type CancelDiskScanBody = z.infer<typeof CancelDiskScanBody>
export const DiskScanIdParam = z.object({ id: scanId }).strict()
/** rule 과 repo 가운데 꼭 하나만 준다(둘 다 없거나 둘 다 있으면 400) */
export const DiskFindingsQuery = z.object({
  rule: z.enum(DISK_RULES).optional(),
  repo: z.coerce.number().int().min(1).optional(),       // DiskCodeRepo.no
  /** state=changed 는 changed · partial · unverified 줄을 함께 준다(줄마다 제 state 가 실린다) */
  state: z.enum(['listed', 'held-recent', 'held-cloud', 'dismissed', 'removed', 'changed']).default('listed'),
  /** 빼면 모든 드라이브 */
  drive: driveId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
}).strict()
export type DiskFindingsQuery = z.infer<typeof DiskFindingsQuery>
export const DiskCodeQuery = z.object({
  show: z.enum(['idle', 'recent']).default('idle'),
  /** 빼면 모든 드라이브 */
  drive: driveId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
}).strict()
export type DiskCodeQuery = z.infer<typeof DiskCodeQuery>
export const DiskDupsQuery = z.object({
  filter: z.enum(['all', 'undecided', 'downloads']).default('all'),
  /** 빼면 모든 드라이브 */
  drive: driveId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strict()
export type DiskDupsQuery = z.infer<typeof DiskDupsQuery>
export const DiskSizesQuery = z.object({
  tab: z.enum(DISK_SIZE_TABS).default('big'),
  /** 빼면 모든 드라이브 */
  drive: driveId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
}).strict()
export type DiskSizesQuery = z.infer<typeof DiskSizesQuery>
export const DiskDismissBody = z.object({ scanId, seq: z.number().int().min(0), dismissed: z.boolean() }).strict()
export type DiskDismissBody = z.infer<typeof DiskDismissBody>

export const DiskCleanupSettingBody = z.object({ enabled: z.boolean() }).strict()
export type DiskCleanupSettingBody = z.infer<typeof DiskCleanupSettingBody>
/** seqs 는 그 찾기의 줄 번호(DiskFinding.seq). 겹친 번호는 서버가 한 번으로 친다 */
export const DiskCleanupPlanBody = z.object({
  scanId,
  seqs: z.array(z.number().int().min(0)).min(1).max(DISK_LIMITS.cleanupMaxLines),
}).strict()
export type DiskCleanupPlanBody = z.infer<typeof DiskCleanupPlanBody>
/**
 * 확인 장에서 본 숫자를 그대로 싣는다. 서버가 지금 다시 셈한 값과 하나라도 다르면 지우지 않는다.
 * includeAsk 가 true 면 trash 는 계획의 trash + ask, false 면 계획의 trash 다.
 */
export const DiskCleanupRunBody = z.object({
  planId,
  includeAsk: z.boolean(),
  purge: z.object({ count, bytes: count }).strict(),
  trash: z.object({ count, bytes: count }).strict(),
}).strict()
export type DiskCleanupRunBody = z.infer<typeof DiskCleanupRunBody>
export const DiskCleanupIdParam = z.object({ id: cleanupId }).strict()
export const DiskCleanupStopBody = z.object({}).strict()
export const DiskCleanupLogQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strict()
export type DiskCleanupLogQuery = z.infer<typeof DiskCleanupLogQuery>
/** not-run = not-run · pending / trouble = failed · partial · unverified · started */
export const DiskCleanupItemsQuery = z.object({
  show: z.enum(['all', 'purged', 'trashed', 'skipped', 'not-run', 'trouble']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
}).strict()
export type DiskCleanupItemsQuery = z.infer<typeof DiskCleanupItemsQuery>

// ───────────────────────────── 답 ─────────────────────────────

const Sum = z.object({ count, bytes: count })
export type DiskSum = z.infer<typeof Sum>

export const DiskScanStats = z.object({
  elapsedMs: count,
  /** 본 항목(파일 + 폴더) · 본 파일 */
  entries: count,
  files: count,
  /** 권한이 없어 넘어간 폴더 · 파일 수 → 0 보다 크면 합계는 아랫값 */
  unreadable: count,
  /** 내용을 견주기 직전에 다시 보니 없어진 · 바뀐 파일 */
  vanished: count,
  changed: count,
  /** 따라가지 않은 링크 · 접합점 */
  links: count,
  /** 윗선(항목 수 · 깊이)에서 멈춘 곳이 있음 */
  truncated: z.boolean(),
  /** 훑기를 도중에 끝낸 까닭: 사용자가 「여기까지만 보고 끝내기」 / 항목 윗선(walkEntries). 끝까지 훑었으면 null */
  stoppedBy: z.enum(['user', 'limit']).nullable(),
  /** 그때 훑던 드라이브의 이름표. stoppedBy 가 null 이면 null */
  stoppedAt: z.string().nullable(),
  /** 규칙마다의 윗선(findingsPerRule)을 넘어 담지 못한 줄(합계에 들지 않았다) */
  overflow: Sum,
  /** 알려진 곳(다운로드 · 바탕 화면 · 문서) 밖이라 올리지 않은 빈 파일 · 임시 파일 · 받다 만 파일 */
  leftoverElsewhere: Sum,
  /** 항목이 너무 많아(dirNames) 크기만 센 폴더 */
  hugeDirs: count,
  /** 읽는 양 · 후보 수의 윗선 때문에 견주지 못한 묶음 */
  dupSkippedGroups: count,
  /** 이보다 작은 파일은 견주지 않았다(같은 폴더의 복사본은 빼고). dupMinBytes 에서 시작해 후보가 넘치면 두 배씩 오른다 */
  dupFloorBytes: count,
  repos: count,
  idleRepos: count,
  idleReposWithDirs: count,
  recentRepos: count,
  /** 다 재지 못한 저장소(윗선 · 읽지 못한 폴더) */
  partialRepos: count,
})
export type DiskScanStats = z.infer<typeof DiskScanStats>

export const DiskScanState = z.object({
  scanId: z.string(),
  status: z.enum(['running', 'done', 'failed', 'canceled']),
  step: z.enum(DISK_SCAN_STEPS),
  progress: z.object({
    /** walking */
    drivesDone: count,
    drivesTotal: count,
    /** 지금 훑는 드라이브의 번호와 이름표 */
    driveId: z.string().nullable(),
    drive: z.string().nullable(),
    /** 그 드라이브에서 본 파일 크기의 합 */
    driveScannedBytes: count,
    /** 끝난 드라이브마다 한 줄(훑은 차례) */
    doneDrives: z.array(z.object({ label: z.string(), entries: count, foundBytes: count })),
    /** 지금 보는 폴더: 드라이브 뿌리에서 세 조각까지의 상대 경로 */
    current: z.string().nullable(),
    entries: count,
    files: count,
    /** 본 파일 크기의 합(모든 드라이브) */
    scannedBytes: count,
    /** 지금까지 찾은 비워도 되는 것의 크기(올린 줄 + 잰 부품 · 빌드 폴더. 받은 것을 가리기 전의 값) */
    foundBytes: count,
    repos: count,
    /** comparing: 내용을 견준 파일 수 / 후보 수 */
    compared: count,
    candidates: count,
  }),
  error: z.string().nullable(),
  startedAt: isoTime,
  finishedAt: isoTime.nullable(),
  stats: DiskScanStats.nullable(),
})
export type DiskScanState = z.infer<typeof DiskScanState>

/** 지금 이 PC에 보이는 드라이브(찾기 전에 고르는 줄) */
export const DiskDrive = z.object({
  id: z.string(),                      // 'drv_c'
  label: z.string(),                   // 'C:'
  path: z.string(),                    // 'C:\\'
  /** local 만 고를 수 있다 */
  kind: z.enum(DISK_DRIVE_KINDS),
  /** alias 일 때 풀린 경로. 아니면 null */
  target: z.string().nullable(),
  /** 처음 체크: kind 가 local 이고, 끝난 찾기가 있으면 그때 훑은 드라이브, 없으면 모든 local */
  selected: z.boolean(),
  freeBytes: count.nullable(),
  totalBytes: count.nullable(),
})
export type DiskDrive = z.infer<typeof DiskDrive>

/** 드라이브를 어디까지 훑었는가 */
export const DISK_DRIVE_WALKS = ['full', 'cut', 'not-started', 'no-answer', 'unreadable', 'interrupted'] as const
export type DiskDriveWalk = (typeof DISK_DRIVE_WALKS)[number]

/** 끝난 찾기가 훑은 드라이브(찾은 때의 값) */
export const DiskScannedDrive = z.object({
  id: z.string(),
  label: z.string(),
  path: z.string(),
  entries: count,
  files: count,
  /** 훑은 파일 크기의 합(크기만 잰 곳 포함) */
  bytes: count,
  /** 이 드라이브에서 올린 것(listed) */
  found: Sum,
  unreadable: count,
  truncated: z.boolean(),
  /** 훑는 도중 연결이 끊겨 이 드라이브에서 얻은 것을 모두 버렸다 */
  interrupted: z.boolean(),
  /**
   * full 끝까지 / cut 도중까지(「여기까지만」 · 항목 윗선) / not-started 앞 드라이브에서 끝내 시작하지 않음
   * no-answer 고른 뒤 답하지 않음 / unreadable 뿌리를 읽지 못함 / interrupted 훑는 도중 끊김
   * truncated · interrupted 는 그대로 둔다: truncated = cut · not-started, interrupted = no-answer · unreadable · interrupted
   */
  walk: z.enum(DISK_DRIVE_WALKS),
  /** 이 드라이브에서 이 프로그램이 비운 것. otherBytes 는 max(0, 전체 − 남은 공간 − (bytes − removed.bytes)) */
  removed: Sum,
  freeBytes: count.nullable(),
  totalBytes: count.nullable(),
  /** max(0, 전체 − 남은 공간 − bytes). 훑지 않은 곳 · 읽지 못한 곳 · 디스크가 스스로 쓰는 자리(대략). 못 쟀으면 null */
  otherBytes: count.nullable(),
  /** 지금도 연결돼 있는가(드라이브 목록 캐시의 값). drives=0 으로 물었으면 null */
  present: z.boolean().nullable(),
})
export type DiskScannedDrive = z.infer<typeof DiskScannedDrive>

export const DiskUntouched = z.object({
  /** 들어가지 않은 폴더의 수와 그 윗줄(50개까지) */
  notEntered: count,
  /** system 윈도우 · 프로그램 폴더 · 휴지통 / own-data 이 프로그램의 것 / other-user 다른 사용자의 폴더 / mount 다른 디스크를 붙인 자리 */
  notEnteredTop: z.array(z.object({ path: z.string(), area: z.enum(['system', 'own-data', 'other-user', 'mount']) })),
  /** 크기만 잰 곳: 폴더 수와 크기의 합 */
  sizedOnly: Sum,
  /** 크기만 잰 곳 가운데 프로그램이 깔린 것으로 보이는 폴더(이름 · 내용 신호) */
  programDirs: count,
  /** 들어가지 않은 다른 사용자의 폴더 수(Users 아래의 홈이 아닌 폴더. Public · Default 포함) */
  otherUsers: count,
  /** 따라가지 않은 링크 · 접합점 */
  links: count,
})
export type DiskUntouched = z.infer<typeof DiskUntouched>

/** count · bytes 는 listed 만. 넷이 모두 0 인 규칙만 답에서 빠진다(listed · dismissed · removed · changed) */
export const DiskRuleLine = z.object({
  rule: z.enum(DISK_RULES), confidence: z.enum(DISK_CONFIDENCES), count, bytes: count,
  /** 이 규칙에서 비운 줄 수(state removed) */
  removed: count,
  /** 이 규칙에서 고를 수 없게 된 줄 수(state changed · partial · unverified) */
  changed: count,
})
export type DiskRuleLine = z.infer<typeof DiskRuleLine>
/** rules 는 큰 것부터 */
export const DiskGroupLine = z.object({ group: z.enum(DISK_GROUPS), count, bytes: count, rules: z.array(DiskRuleLine) })
export type DiskGroupLine = z.infer<typeof DiskGroupLine>

export const DiskResult = z.object({
  scanId: z.string(),
  finishedAt: isoTime,
  /** listed 만. 폴더는 size_bytes(함께 쓰는 크기를 뺀 값) */
  totals: z.object({ sure: Sum, likely: Sum, ask: Sum }),
  /** totals 의 합 */
  all: Sum,
  /** 큰 묶음부터. 줄이 없는 묶음도 0 으로 낸다 */
  groups: z.array(DiskGroupLine),
  /** 최근에 손댄 저장소라 올리지 않은 것 */
  held: z.object({ repos: count, dirs: count, bytes: count }),
  /** 동기화 폴더 아래라 올리지 않은 것 */
  heldCloud: Sum,
  /** 올린 폴더 가운데 다른 곳과 함께 써서 돌아오지 않는 크기의 합(합계에 들지 않았다) */
  sharedBytes: count,
  dismissed: count,
  /** 이 결과에서 이 프로그램이 비운 줄(state removed) */
  removed: Sum,
  /** 찾은 뒤 바뀌었거나 없어져 고를 수 없게 된 줄 수(state changed) */
  changed: count,
  /** 이 프로그램이 비우다 만 줄 수(state partial · unverified) */
  broken: count,
  /** drives[].freeBytes 를 잰 때: 찾기가 끝난 때 / 마지막으로 비운 뒤 */
  freeAsOf: z.enum(['scan', 'cleanup']),
  /** 훑으며 센 값(모든 드라이브의 합). old 는 oldMinBytes 이상인 것만 */
  unjudged: z.object({ big: Sum, old: Sum, shots: Sum }),
  /** 찾은 뒤에 시작한 받기가 있다. 받은 것은 목록에서 빠지지만 합계는 다시 찾아야 맞는다 */
  receivedSince: z.boolean(),
  /** 훑은 차례대로 */
  drives: z.array(DiskScannedDrive),
  untouched: DiskUntouched,
  stats: DiskScanStats,
})
export type DiskResult = z.infer<typeof DiskResult>

/** 계획의 표 한 줄: 규칙 × 길. '물어봐야 함'(confidence 가 ask)인 줄은 체크해야 든다 */
export const DiskCleanupPlanLine = z.object({
  rule: z.enum(DISK_RULES),
  confidence: z.enum(DISK_CONFIDENCES),
  way: z.enum(DISK_CLEANUP_WAYS),
  count,
  bytes: count,
  /** 폴더 규칙: 가장 큰 줄의 저장소 이름(저장소 밖이면 윗폴더 이름). 파일 규칙: 가장 큰 줄의 파일 이름 */
  example: z.string().nullable(),
  /** 폴더 규칙: 이 줄들이 놓인 저장소(또는 윗폴더)의 수. 파일 규칙: null */
  places: count.nullable(),
})
export type DiskCleanupPlanLine = z.infer<typeof DiskCleanupPlanLine>

/** 바로 지우는 폴더 하나(확인 장의 접힌 목록). 큰 것부터 */
export const DiskCleanupPurgeDir = z.object({
  /** 저장소 이름 */
  repoName: z.string(),
  /** 그 폴더가 든 폴더의 온 경로 */
  folderPath: z.string(),
  /** 폴더 이름(node_modules 따위) */
  name: z.string(),
  bytes: count,
  fileCount: count.nullable(),
  /** 다시 만드는 명령(바로 지움은 늘 있다) */
  remake: z.string(),
})
export type DiskCleanupPurgeDir = z.infer<typeof DiskCleanupPurgeDir>

export const DiskCleanupPlan = z.object({
  planId: z.string(),
  scanId: z.string(),
  /** 이때가 지나면 실행이 plan-expired 로 답한다 */
  expiresAt: isoTime,
  /** 찾기가 끝난 때(「찾은 뒤 N분이 지났습니다」) */
  scannedAt: isoTime,
  /** 받은 줄 수(겹친 번호를 한 번으로 친 것) */
  picked: count,
  /** 실행하면 비우려는 것. 미리 본 확인을 통과한 줄만. 크기는 줄 목록에 보이는 크기(size_bytes)의 합 */
  purge: Sum,
  /** 휴지통으로 가는 것 가운데 '물어봐야 함'이 아닌 것 */
  trash: Sum,
  /** 휴지통으로 가는 '물어봐야 함'. 실행의 includeAsk 가 true 일 때만 비운다 */
  ask: Sum,
  /** trash · ask 가운데 폴더 줄의 수(「폴더 N개는 보내기 직전에 안을 다시 살핍니다」) */
  trashDirs: count,
  askDirs: count,
  /** 바로 지움인 것부터, 그다음 큰 것부터 */
  lines: z.array(DiskCleanupPlanLine),
  /** 바로 지우는 폴더(큰 것부터, cleanupMaxPurgeDirs 개까지) */
  purgeDirs: z.array(DiskCleanupPurgeDir),
  /** 윗선에 밀려 이번 계획에 담지 않은 바로 지울 폴더(purge · skipped 어디에도 세지 않는다) */
  purgeLeft: Sum,
  /** 다시 만드는 명령을 몰라 휴지통 길로 돌린 parts-dir 줄(trash 에 들어 있다) */
  noRemake: Sum,
  /** 바로 지우는 폴더의 가장 흔한 명령 하나("npm ci"). 없으면 null */
  remakeSample: z.string().nullable(),
  /** 미리 본 확인에서 걸려 뺀 줄(까닭마다, 많은 것부터) */
  skipped: z.array(z.object({ reason: z.enum(DISK_CLEANUP_REASONS), text: z.string(), count, bytes: count })),
  /** 휴지통을 쓸 수 없는 드라이브(그 드라이브의 휴지통 대상은 skipped 에 들어 있다) */
  trashOff: z.array(z.object({ label: z.string(), text: z.string() })),
})
export type DiskCleanupPlan = z.infer<typeof DiskCleanupPlan>

export const DiskCleanupTotals = z.object({
  purged: Sum,
  trashed: Sum,
  skipped: Sum,
  /** 해 봤으나 그대로 있음 */
  failed: Sum,
  /** 바로 지우다 일부만 지움(되돌릴 수 없다) */
  partial: Sum,
  unverified: Sum,
  notRun: Sum,
})
export type DiskCleanupTotals = z.infer<typeof DiskCleanupTotals>

export const DiskCleanupState = z.object({
  cleanupId: z.string(),
  scanId: z.string(),
  /** 이 비우기를 한 작업 공간의 이름과, 그것이 지금 요청한 작업 공간인가 */
  workspaceName: z.string(),
  mine: z.boolean(),
  status: z.enum(DISK_CLEANUP_STATUSES),
  step: z.enum(DISK_CLEANUP_STEPS),
  /** halted · failed 의 까닭(쉬운 말 한두 문장). 그 밖에는 null */
  error: z.string().nullable(),
  progress: z.object({
    /** 실행하려는 줄 수(= planned.purge.count + planned.trash.count). 계획에서 미리 뺀 줄은 세지 않는다 */
    total: count,
    /** 그 가운데 끝을 적은 줄 수 */
    done: count,
    /** 지금 하는 줄의 이름. 없으면 null */
    current: z.string().nullable(),
  }),
  /** 확인 장에서 누른 숫자 */
  planned: z.object({ purge: Sum, trash: Sum }),
  /** 도는 동안에도 지금까지의 값. skipped 에는 계획에서 미리 뺀 줄도 든다 */
  totals: DiskCleanupTotals,
  /** 건너뛴 까닭마다의 수(많은 것부터) */
  skippedWhy: z.array(z.object({ reason: z.enum(DISK_CLEANUP_REASONS), text: z.string(), count })),
  /** 끝난 뒤: 손댄 드라이브마다의 남은 공간(못 쟀으면 null). 도는 동안에는 빈 배열 */
  drives: z.array(z.object({ label: z.string(), freeBefore: count.nullable(), freeAfter: count.nullable(), totalBytes: count.nullable() })),
  startedAt: isoTime,
  finishedAt: isoTime.nullable(),
})
export type DiskCleanupState = z.infer<typeof DiskCleanupState>

/** started 가 false 면 아무것도 지우지 않았다. plan 은 지금 다시 만든 계획(만들 수 없으면 null) */
export const DiskCleanupStart = z.discriminatedUnion('started', [
  z.object({ started: z.literal(true), state: DiskCleanupState }),
  z.object({ started: z.literal(false), why: z.enum(['plan-changed', 'plan-expired']), plan: DiskCleanupPlan.nullable() }),
])
export type DiskCleanupStart = z.infer<typeof DiskCleanupStart>

export const DiskCleanupItem = z.object({
  /** 그 찾기의 줄 번호 */
  seq: count,
  /** 이 비우기 안의 차례(0 부터) */
  no: count,
  rule: z.enum(DISK_RULES),
  confidence: z.enum(DISK_CONFIDENCES),
  way: z.enum(DISK_CLEANUP_WAYS),
  kind: z.enum(['file', 'dir']),
  name: z.string(),
  /** 원래 자리의 온 경로 */
  path: z.string(),
  folderPath: z.string(),
  /** 찾을 때의 크기 */
  sizeBytes: count.nullable(),
  fileCount: count.nullable(),
  outcome: z.enum(DISK_CLEANUP_OUTCOMES),
  reason: z.enum(DISK_CLEANUP_REASONS).nullable(),
  /** 까닭 한 문장(서버가 쉬운 말로 짓는다). 까닭이 없으면 null */
  reasonText: z.string().nullable(),
  /** 폴더 줄: 다시 만드는 명령과 그 저장소의 이름. 모르면 null */
  remake: z.string().nullable(),
  repoName: z.string().nullable(),
  /** 이 줄의 끝을 적은 때 */
  at: isoTime.nullable(),
})
export type DiskCleanupItem = z.infer<typeof DiskCleanupItem>

export const DiskCleanupLogResponse = z.object({ total: count, page: count, pageSize: count, runs: z.array(DiskCleanupState) })
export type DiskCleanupLogResponse = z.infer<typeof DiskCleanupLogResponse>
export const DiskCleanupItemsResponse = z.object({ cleanupId: z.string(), total: count, page: count, pageSize: count, rows: z.array(DiskCleanupItem) })
export type DiskCleanupItemsResponse = z.infer<typeof DiskCleanupItemsResponse>

export const DiskCleanupInfo = z.object({
  /** 이 작업 공간에서 지우기를 켰는가 */
  enabled: z.boolean(),
  enabledAt: isoTime.nullable(),
  /** 도는 것이 있으면(어느 작업 공간의 것이든) 그것, 없으면 이 작업 공간의 가장 최근 것. 없으면 null */
  run: DiskCleanupState.nullable(),
})
export type DiskCleanupInfo = z.infer<typeof DiskCleanupInfo>

const limitsShape = Object.fromEntries(Object.keys(DISK_LIMITS).map((key) => [key, count])) as Record<keyof typeof DISK_LIMITS, typeof count>

export const DiskOverview = z.object({
  /** 지금 보이는 드라이브. 글자 차례. 울타리가 있으면 그 안의 것만. drives=0 이면 빈 배열 */
  drives: z.array(DiskDrive),
  /** 도는 것이 있으면 그것, 없으면 가장 최근 것 */
  scan: DiskScanState.nullable(),
  /** 끝난 찾기가 없으면 null */
  result: DiskResult.nullable(),
  limits: z.object(limitsShape),
  /** 지우기를 켠 값과 지금 · 가장 최근 비우기 */
  cleanup: DiskCleanupInfo,
})
export type DiskOverview = z.infer<typeof DiskOverview>

export const DiskFinding = z.object({
  seq: count,
  rule: z.enum(DISK_RULES),
  group: z.enum(DISK_GROUPS),
  confidence: z.enum(DISK_CONFIDENCES),
  state: z.enum(DISK_STATES),
  kind: z.enum(['file', 'dir']),
  name: z.string(),
  placeLabel: z.string(),
  /** 그 줄 자신의 온 경로(보이기 · CSV 의 '온 경로' 열) */
  path: z.string(),
  /** [위치 복사]가 베끼는 경로. 서버가 짓는다. 파일 줄은 든 폴더, 폴더 줄(kind dir)은 그 폴더 자신 */
  folderPath: z.string(),
  sizeBytes: count.nullable(),
  /** 폴더 줄: 다른 곳과 함께 써서(하드 링크) 지워도 돌아오지 않는 크기. sizeBytes 에 들지 않았다. 없으면 0, 파일 줄은 null */
  sharedBytes: count.nullable(),
  /** true 면 다 재지 못했다 — 화면은 「이보다 큽니다」를 붙인다 */
  sizeIsFloor: z.boolean(),
  fileCount: count.nullable(),
  modifiedAt: isoTime.nullable(),
  /** 까닭 한 문장(서버가 쉬운 말로 짓는다) */
  why: z.string(),
  repo: z.object({ no: count, name: z.string(), lastTouchedAt: isoTime.nullable() }).nullable(),
  remake: z.string().nullable(),
  dupGroup: count.nullable(),
})
export type DiskFinding = z.infer<typeof DiskFinding>

export const DiskFindingsResponse = z.object({
  scanId: z.string(),
  rule: z.enum(DISK_RULES).nullable(),
  repo: count.nullable(),
  total: count,
  page: count,
  pageSize: count,
  rows: z.array(DiskFinding),
})
export type DiskFindingsResponse = z.infer<typeof DiskFindingsResponse>

export const DiskCodeRepo = z.object({
  no: count,
  name: z.string(),
  placeLabel: z.string(),
  path: z.string(),
  lastTouchedAt: isoTime.nullable(),
  dirs: count,
  bytes: count,
  sharedBytes: count,
  /** 이 저장소의 폴더 가운데 확실한 것(parts-dir · listed) */
  sure: Sum,
  /** 다 재지 못한 저장소(윗선 · 읽지 못한 폴더) */
  partial: z.boolean(),
})
export type DiskCodeRepo = z.infer<typeof DiskCodeRepo>

export const DiskCodeResponse = z.object({
  scanId: z.string(),
  summary: z.object({ repos: count, idleRepos: count, idleReposWithDirs: count, recentRepos: count, partialRepos: count, dirs: count, bytes: count, elapsedMs: count }),
  show: z.enum(['idle', 'recent']),
  /** show=idle: 올린 폴더(listed · dismissed)가 있는 저장소 / show=recent: 최근에 손대 올리지 않은 저장소(held-recent). 큰 저장소부터 */
  total: count,
  page: count,
  pageSize: count,
  repos: z.array(DiskCodeRepo),
})
export type DiskCodeResponse = z.infer<typeof DiskCodeResponse>

export const DiskDupMember = z.object({
  seq: count,
  role: z.enum(['keep', 'spare', 'undecided']),
  rule: z.enum(['dup-copy', 'dup-elsewhere']),
  name: z.string(),
  placeLabel: z.string(),
  path: z.string(),
  folderPath: z.string(),
  sizeBytes: count,
  modifiedAt: isoTime.nullable(),
  state: z.enum(['listed', 'dismissed', 'kept', 'removed', 'changed', 'partial', 'unverified']),
})
export type DiskDupMember = z.infer<typeof DiskDupMember>

export const DISK_KEEP_WHYS = ['received', 'tidy', 'earliest'] as const
export type DiskKeepWhy = (typeof DISK_KEEP_WHYS)[number]

export const DiskDupGroup = z.object({
  no: count,
  copies: count,
  /** 남길 벌을 빼고 얻는 크기. 남길 벌을 못 정했으면 한 벌을 남긴다고 치고 셈한다 */
  spareBytes: count,
  keepWhy: z.enum(DISK_KEEP_WHYS).nullable(),
  /** 남길 벌을 못 정한 까닭(쉬운 말). 정했으면 null */
  undecidedWhy: z.string().nullable(),
  members: z.array(DiskDupMember),
})
export type DiskDupGroup = z.infer<typeof DiskDupGroup>

export const DiskDupsResponse = z.object({
  scanId: z.string(),
  summary: z.object({ groups: count, spareFiles: count, spareBytes: count, undecided: count, skippedGroups: count }),
  total: count,
  page: count,
  pageSize: count,
  /** spareBytes 큰 것부터 */
  groups: z.array(DiskDupGroup),
})
export type DiskDupsResponse = z.infer<typeof DiskDupsResponse>

export const DiskSizeRow = z.object({
  /** 갈래 안의 번호(찾기 하나 안에서만 뜻이 있다) */
  no: count,
  kind: z.enum(['file', 'dir']),
  name: z.string(),
  driveLabel: z.string(),
  path: z.string(),
  folderPath: z.string(),              // 파일 줄은 든 폴더, 폴더 줄은 그 폴더 자신
  sizeBytes: count.nullable(),
  sizeIsFloor: z.boolean(),
  fileCount: count.nullable(),         // 폴더만
  modifiedAt: isoTime.nullable(),      // 파일만
  /** 폴더 줄은 늘 false. 크기만 잰 곳의 파일 줄도 false */
  selectable: z.boolean(),
  lockedWhy: z.string().nullable(),
  findingSeq: count.nullable(),
  /** findingSeq 가 있으면 그 줄의 규칙 — 화면이 그 규칙 줄의 체크와 한 몸으로 센다 */
  findingRule: z.enum(DISK_RULES).nullable(),
  /** 그 자리에 찾은 줄이 있으면 그 상태(없으면 null). findingSeq · findingRule 은 지금처럼 listed 일 때만 준다 */
  findingState: z.enum(DISK_STATES).nullable(),
})
export type DiskSizeRow = z.infer<typeof DiskSizeRow>

export const DiskSizesResponse = z.object({
  scanId: z.string(),
  tab: z.enum(DISK_SIZE_TABS),
  /** 거른 드라이브의 번호. 모든 드라이브면 null */
  drive: z.string().nullable(),
  /** 훑으며 센 전체(담은 줄보다 많을 수 있다): drive 가 있으면 summary.unjudged[drive][tab], 없으면 그 합.
   *  folders 는 count = 걸러진 담은 줄 수, bytes = 0(폴더는 서로 품어 합을 내지 않는다) */
  total: Sum,
  /** rows.total 은 걸러진(drive) 담은 줄 수 */
  rows: z.object({ total: count, page: count, pageSize: count, rows: z.array(DiskSizeRow) }),
})
export type DiskSizesResponse = z.infer<typeof DiskSizesResponse>

export const DiskDismissResponse = z.object({ scanId: z.string(), seq: count, state: z.enum(DISK_STATES) })
export type DiskDismissResponse = z.infer<typeof DiskDismissResponse>
