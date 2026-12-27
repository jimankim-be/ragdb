/**
 * 디스크 정리 — 규칙. 모두 순수 함수입니다(디스크와 장부를 보지 않습니다. 시험은 표로 합니다).
 *
 *   neverReason     절대 올리지 않는 것(개인 서류 · 비밀 값 파일 · 링크 · 받은 자료의 원본). 어떤 규칙보다 먼저 봅니다
 *   areaOf          드라이브를 통째로 훑을 때의 구역: 들어가지 않는 곳 / 크기만 재는 곳
 *   placeKindOfPath 그 자리가 다운로드 · 바탕 화면 · 문서 가운데 어디인지
 *   judgeFile       파일 한 줄의 규칙. 살펴본 줄의 무더기·까닭이 아니라 이름 · 확장자 · 크기 · 고친 날을 봅니다
 *   judgeDevDir     부품 · 빌드 폴더 하나의 규칙과, 최근에 손댄 저장소면 '올리지 않음(held-recent)'
 *   ignoreVerdict   .gitignore 의 글만 읽어 확실히 아는 것만 'ignored' 로 답합니다(git 을 부르지 않습니다)
 *   pickKeeper      똑같은 파일 묶음에서 남길 벌: 받은 자료의 원본 › 정돈된 폴더 › 가장 먼저 고친 것
 *   whySentence     까닭 한 문장 · remakeHint 적어 주기만 하는 명령
 *   judgeWalkFile   훑으며 만난 파일 한 줄의 판정(찾기와, 지우기 직전의 다시 확인이 함께 씁니다)
 *   judgeRepoDirs   저장소 하나(또는 저장소 밖의 폴더 하나)의 부품 · 빌드 폴더 판정(같음)
 *
 * 한 줄이 두 규칙에 맞으면 더 확실한 쪽 하나에만 올립니다(같은 확실함이면 규칙 표의 위쪽).
 * 까닭을 대지 못한 것은 올리지 않습니다. 나이는 모두 고친 날로 잽니다(모르면 나이를 따지는 규칙에 올리지 않습니다).
 */
import { v1 } from '@ragdb/contract'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES, matchNameExclusion, SECRET_FILE_RULE_KEY } from '@ragdb/core'
import { copyBaseOf, personalWordIn, type TypeGroup } from '../survey/bundles.ts'

export type DiskRule = v1.DiskRule
export type DiskPlaceKind = 'downloads' | 'desktop' | 'documents' | 'source' | 'picked'
export type NeverReason = 'personal' | 'secret' | 'link' | 'received'
export type KeepWhy = v1.DiskKeepWhy

const DAY_MS = 24 * 60 * 60 * 1000
const LIMITS = v1.DISK_LIMITS

/** 부품 폴더 · 빌드 폴더로 올리는 이름(소문자). vendor · __pycache__ · .gradle · .idea · .vs 는 올리지 않습니다 */
export const PARTS_DIR_NAMES: ReadonlySet<string> = new Set(v1.DISK_PURGE_DIR_NAMES)
export const BUILD_DIR_NAMES: ReadonlySet<string> = new Set(['dist', 'build', 'target', 'out', '.next'])

export function devDirKind(name: string): 'parts' | 'build' | null {
  const lower = name.normalize('NFC').toLowerCase()
  return PARTS_DIR_NAMES.has(lower) ? 'parts' : BUILD_DIR_NAMES.has(lower) ? 'build' : null
}

// ───────────────────────────── 절대 올리지 않는 것 ─────────────────────────────

export interface LineFacts {
  /** 파일 이름(확장자 포함, 원래 모양) */
  name: string
  /** 확장자(점 없이, 소문자) */
  extension: string
  sizeBytes: number | null
  mtimeMs: number | null
  typeGroup: TypeGroup
  /** 살펴본 줄의 무더기와 까닭(더하는 근거로만 씁니다) */
  bundle?: string | null
  why?: string | null
  /** 받은 자료의 원본(서비스가 장부의 받은 item 으로 채웁니다) */
  received: boolean
  /** 링크 · 접합점(서비스가 살펴본 줄과 찾는 때의 lstat 로 채웁니다) */
  isLink: boolean
}

const SECRET_RULES = compileExclusionRules(DEFAULT_EXCLUSION_RULES.filter((rule) => rule.key === SECRET_FILE_RULE_KEY))

const matchesSecret = (name: string): boolean => matchNameExclusion(SECRET_RULES, { name, isDir: false, gitTracked: false }) !== null

/** 이름 뒤에 덧붙는 확장자(받다 만 것 · 임시). 떼고 남은 이름으로 비밀 값 파일인지 다시 봅니다 */
const WRAPPING_EXT: ReadonlySet<string> = new Set(['crdownload', 'part', 'partial', 'download', 'tmp'])
/** 벗겨 볼 이름의 윗선(이름 하나에서 나오는 변형은 몇 개뿐입니다 — 끝없이 돌지 않게 두는 값) */
const NAME_VARIANT_MAX = 32

/**
 * 비밀 값 파일의 이름인지. 코드에 박힌 기본 모양만 봅니다(사용자가 규칙 표를 끄거나 바꿨어도 듣습니다).
 * 이름을 벗겨 가며 다시 봅니다: 끝의 받다 만 것 · 임시 확장자(loan-api.pem.crdownload · loan-vault.kdbx.tmp),
 * 머리의 `~$`, 복사본 표시('.env (1)' · 'loan-api - 복사본.key'). 벗긴 이름 가운데 하나라도 맞으면 비밀 값 파일입니다.
 */
export function isSecretName(name: string): boolean {
  const seen = new Set<string>()
  const queue: string[] = [name]
  while (queue.length > 0 && seen.size < NAME_VARIANT_MAX) {
    const current = (queue.pop() as string).trim()
    if (current === '' || seen.has(current)) continue
    seen.add(current)
    if (matchesSecret(current)) return true
    const dot = current.lastIndexOf('.')
    if (dot > 0 && WRAPPING_EXT.has(current.slice(dot + 1).toLowerCase())) queue.push(current.slice(0, dot))
    if (current.startsWith('~$')) queue.push(current.slice(2))
    const base = copyBaseOf(current)
    if (base !== null) queue.push(base)
    // 확장자가 없는 이름('.env (1)')의 복사본 표시는 copyBaseOf 가 이름과 확장자를 가르는 자리에 따라 놓칠 수 있어 따로 뗍니다.
    const bare = /^(.+?)(?: \(\d+\)| - 복사본(?: \(\d+\))?| - copy(?: \(\d+\))?|의 복사본)$/i.exec(current)
    if (bare !== null) queue.push(bare[1] as string)
  }
  return false
}

export function neverReason(line: LineFacts): NeverReason | null {
  if (line.isLink || line.why === 'link') return 'link'
  if (line.received) return 'received'
  if (isSecretName(line.name) || line.why === 'rule:secret-file') return 'secret'
  if (personalWordIn(line.name) !== null || line.bundle === 'personal') return 'personal'
  return null
}

// ───────────────────────────── 온 경로 열쇠 ─────────────────────────────

/**
 * 뿌리 열쇠 + 경로 열쇠 → 온 경로 열쇠. 뿌리 열쇠가 `/` 로 끝나면 구분자를 더하지 않습니다.
 *   ('c:', 'users/a') → 'c:/users/a' · ('/', 'home/a') → '/home/a' · ('c:', '') → 'c:'
 */
export function fullKeyOf(rootKey: string, pathKey: string): string {
  if (pathKey === '') return rootKey
  return rootKey.endsWith('/') ? `${rootKey}${pathKey}` : `${rootKey}/${pathKey}`
}

const underKey = (key: string, parent: string): boolean => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`)

// ───────────────────────────── 올리지 않는 곳(구역) ─────────────────────────────

/**
 * 드라이브를 통째로 훑을 때 폴더 하나가 어떤 구역인지.
 *   system       들어가지 않습니다(윈도우 · 프로그램 폴더 · 휴지통 · 복원 지점 · 백업 폴더)
 *   other-user   들어가지 않습니다(다른 사용자의 폴더 — 읽히더라도 그 안의 파일 이름을 보지 않습니다)
 *   app-data · tool-home · cache · program   크기만 잽니다(비울 것으로 올리지 않습니다)
 */
export type DiskArea = 'system' | 'app-data' | 'tool-home' | 'cache' | 'program' | 'other-user'
/** 크기만 재는 곳. 'other-user' 는 이제 들어가지 않지만, 앞선 판이 장부에 적어 둔 줄을 읽으려고 형에는 남깁니다 */
export type SizedArea = Exclude<DiskArea, 'system'>

export interface AreaContext {
  /** 그 폴더의 온 경로 열쇠 */
  fullKey: string
  /** 서버를 띄운 사용자의 홈(이 드라이브에 있는 것만). 울타리면 울타리 뿌리 */
  homeKeys: readonly string[]
  /** 환경 변수의 값을 열쇠로 바꾼 것. system = SystemRoot · ProgramFiles · ProgramFiles(x86) · ProgramData, appData = LOCALAPPDATA · APPDATA · TEMP · TMP */
  envKeys: { system: readonly string[]; appData: readonly string[] }
}

/** 드라이브 바로 아래 첫 조각으로 알아보는, 들어가지 않는 곳 */
const SYSTEM_TOP: ReadonlySet<string> = new Set([
  'windows', 'program files', 'program files (x86)', 'programdata', 'recovery', 'perflogs', 'msocache', 'config.msi', 'windows.old',
  'boot', 'efi', 'filehistory', 'windowsimagebackup', 'recycler', 'recycled', '.trashes',
])
/** 어느 깊이든 들어가지 않는 곳 */
const SYSTEM_ANYWHERE: ReadonlySet<string> = new Set(['$recycle.bin', 'system volume information'])
/** 저장소 밖에서 만나면 크기만 재는 이름(살펴보기가 가지치는 이름과 같습니다) */
export const CACHE_DIR_NAMES: ReadonlySet<string> = new Set(['.cache', '.gradle', '.m2', '.nuget', '__pycache__', '.idea', '.vs', '.turbo', '.trash'])
/** 어느 깊이든 프로그램이 깔린 것으로 보는 이름 */
const PROGRAM_SEGMENTS: ReadonlySet<string> = new Set([
  'steamapps', 'steamlibrary', 'epic games', 'xboxgames', 'windowsapps', 'wpsystem', 'msys64', 'msys2', 'cygwin64', 'cygwin',
  'scoop', 'chocolatey', 'miniconda3', 'anaconda3', 'miniforge3',
])

/** 드라이브 뿌리 바로 아래의 파일 가운데 규칙에도 큰 파일에도 올리지 않는 것(소문자) */
export const ROOT_SYSTEM_FILES: ReadonlySet<string> = new Set(['pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log', 'dumpstack.log.tmp', 'bootmgr', 'bootnxt'])
/** 프로그램이 쓰는 자료 파일의 확장자(가상 머신 디스크 · 데이터베이스 · 메일 저장 파일). 규칙 · 똑같은 파일 후보에 넣지 않고, 크기 갈래에서는 잠급니다 */
export const APP_DATA_EXTS: ReadonlySet<string> = new Set(['vhdx', 'vhd', 'vmdk', 'vdi', 'qcow2', 'mdf', 'ldf', 'ndf', 'ibd', 'sqlite', 'sqlite3', 'db', 'pst', 'ost'])
/** 프로그램 부품의 확장자. 똑같은 파일 후보에 넣지 않습니다(프로그램마다 같은 런타임 파일이 올라오지 않게). .exe · .msi 는 그대로 견줍니다 */
export const PROGRAM_PART_EXTS: ReadonlySet<string> = new Set(['dll', 'sys', 'ocx', 'drv', 'pyd', 'node', 'so', 'lib', 'a'])

/**
 * 폴더 하나의 구역. relSegs 는 드라이브 뿌리에서의 조각(소문자 · NFC)입니다. 울타리에서도 가짜 드라이브의 뿌리에서 셉니다.
 * 차례: 들어가지 않는 곳 → AppData → 홈의 도구 폴더 → 프로그램이 깔린 이름 → 캐시 이름 → 다른 사용자의 폴더.
 * 내용으로 보는 프로그램 신호(.exe 와 .dll 이 함께 든 폴더)는 걷는 쪽(walk.ts)이 봅니다.
 */
/** 파일 이름 목록에 .exe 와 .dll 이 함께 있는지(프로그램이 깔린 폴더의 신호) */
export function hasProgramSignal(fileNames: readonly string[]): boolean {
  let exe = false
  let dll = false
  for (const name of fileNames) {
    const lower = name.toLowerCase()
    if (lower.endsWith('.exe')) exe = true
    else if (lower.endsWith('.dll')) dll = true
    if (exe && dll) return true
  }
  return false
}

export function areaOf(relSegs: readonly string[], ctx: AreaContext): DiskArea | null {
  const first = relSegs[0]
  if (first === undefined) return null
  // ── 들어가지 않는 곳
  if (SYSTEM_TOP.has(first) || /^found\.\d{3}$/.test(first) || first.startsWith('.trash-') || first.startsWith('$')) return 'system'
  if (relSegs.some((segment) => SYSTEM_ANYWHERE.has(segment))) return 'system'
  if (ctx.envKeys.system.some((base) => underKey(ctx.fullKey, base))) return 'system'
  // ── 크기만 재는 곳
  if (relSegs.includes('appdata') || ctx.envKeys.appData.some((base) => underKey(ctx.fullKey, base))) return 'app-data'
  for (const home of ctx.homeKeys) {
    if (!underKey(ctx.fullKey, home) || ctx.fullKey === home) continue
    const inner = ctx.fullKey.slice(home.endsWith('/') ? home.length : home.length + 1).split('/')
    if ((inner[0] as string).startsWith('.')) return 'tool-home'
    if (inner[0] === 'go' && inner[1] === 'pkg') return 'tool-home'
  }
  for (let at = 0; at < relSegs.length; at += 1) {
    const segment = relSegs[at] as string
    if (PROGRAM_SEGMENTS.has(segment) || /^python\d{2,3}$/.test(segment)) return 'program'
    if (segment === 'sdk' && relSegs[at - 1] === 'android') return 'program'
  }
  if (relSegs.some((segment) => CACHE_DIR_NAMES.has(segment))) return 'cache'
  if (first === 'users' && relSegs.length >= 2) {
    // <드라이브>/users/<이름> 의 열쇠: 온 경로에서 그 뒤의 조각을 뗍니다.
    const tail = relSegs.slice(2).join('/')
    const userKey = tail === '' ? ctx.fullKey : ctx.fullKey.slice(0, ctx.fullKey.length - tail.length - 1)
    // 홈(또는 홈을 품은 폴더)이 아니면 다른 사용자의 폴더입니다(Public · Default 포함).
    if (!ctx.homeKeys.some((home) => underKey(home, userKey))) return 'other-user'
  }
  return null
}

// ───────────────────────────── 알려진 곳(다운로드 · 바탕 화면 · 문서) ─────────────────────────────

export interface PlaceKindContext {
  /** 찾아 둔 알려진 곳(findKnownPlaces). 차례는 상관없습니다 — 가장 안쪽 것을 고릅니다 */
  known: ReadonlyArray<{ rootKey: string; kind: 'downloads' | 'desktop' | 'documents' }>
  homeKeys: readonly string[]
  /** 훑는 드라이브들의 뿌리 열쇠 */
  driveKeys: readonly string[]
}

const HOME_PLACE_NAMES: Readonly<Record<string, 'downloads' | 'desktop' | 'documents'>> = {
  downloads: 'downloads', 다운로드: 'downloads', desktop: 'desktop', '바탕 화면': 'desktop', documents: 'documents', 문서: 'documents',
}

/**
 * 그 자리(파일이든 폴더든 — 온 경로 열쇠)가 다운로드 · 바탕 화면 · 문서 가운데 어디에 있는지.
 *   ① 찾아 둔 알려진 곳 가운데 그 자리를 품은 가장 안쪽
 *   ② 없으면 자리가 정해진 이름만: 홈 바로 아래의 downloads · 다운로드 / desktop · 바탕 화면 / documents · 문서, 드라이브 바로 아래의 downloads · 다운로드
 *   ③ 그 밖은 picked — 깊은 자리의 downloads(웹 서버가 내주는 폴더, release/downloads)는 picked 입니다
 */
export function placeKindOfPath(fullKey: string, ctx: PlaceKindContext): DiskPlaceKind {
  let best: { rootKey: string; kind: 'downloads' | 'desktop' | 'documents' } | null = null
  for (const place of ctx.known) if (underKey(fullKey, place.rootKey) && (best === null || place.rootKey.length > best.rootKey.length)) best = place
  if (best !== null) return best.kind
  const firstUnder = (base: string): string | null => {
    if (fullKey === base || !underKey(fullKey, base)) return null
    return fullKey.slice(base.endsWith('/') ? base.length : base.length + 1).split('/')[0] ?? null
  }
  for (const home of ctx.homeKeys) {
    const name = firstUnder(home)
    const kind = name === null ? undefined : HOME_PLACE_NAMES[name]
    if (kind !== undefined) return kind
  }
  for (const drive of ctx.driveKeys) {
    const name = firstUnder(drive)
    if (name === 'downloads' || name === '다운로드') return 'downloads'
  }
  return 'picked'
}

// ───────────────────────────── 동기화 폴더 ─────────────────────────────

/** 이름으로 알아보는 동기화 폴더(OneDrive · Dropbox · Google Drive · iCloud Drive · Synology Drive · MEGA · Nextcloud · ownCloud · pCloud · MYBOX). 소문자 */
const CLOUD_SEGMENTS: ReadonlySet<string> = new Set([
  'onedrive', 'dropbox', 'google drive', 'googledrive', 'iclouddrive', 'icloud drive', 'my drive', '내 드라이브',
  'synologydrive', 'megasync', 'nextcloud', 'owncloud', 'pcloud', 'mybox',
])
/** 짧아서 흔한 폴더 이름과 겹치는 것. 홈 바로 아래나 드라이브 바로 아래일 때만 동기화 폴더로 봅니다 */
const CLOUD_SHORT_SEGMENTS: ReadonlySet<string> = new Set(['box', 'mega'])
/** 그 폴더가 동기화 폴더라는 표식(그 폴더 안의 이름, 소문자) */
export const CLOUD_MARKER_NAMES: ReadonlySet<string> = new Set(['.stfolder', '.dropbox', '.synologyworkingdirectory'])

/**
 * 온 경로 열쇠의 어느 조각이 동기화 폴더의 이름인지. 환경 변수로 아는 OneDrive 뿌리(cloudRootKeys)에 더해 봅니다.
 * 이름만 보므로 틀릴 수 있지만, 틀려도 그 줄이 '올리지 않음(held-cloud)'으로 빠질 뿐입니다(읽지 않는 쪽 — 안전한 쪽).
 */
export function isCloudPathKey(fullKey: string): boolean {
  for (const raw of fullKey.replace(/\\/g, '/').normalize('NFC').toLowerCase().split('/')) {
    const segment = raw.trim()
    // 'onedrive - 회사 이름', 'dropbox (개인)' 같은 꼴도 봅니다.
    if (CLOUD_SEGMENTS.has(segment) || segment.startsWith('onedrive - ') || segment.startsWith('dropbox (')) return true
  }
  return false
}

/** 짧은 이름(box · mega)의 동기화 폴더 아래인지: bases(홈 · 드라이브 뿌리의 열쇠) 바로 아래의 그 이름일 때만 */
export function isShortCloudKey(fullKey: string, bases: readonly string[]): boolean {
  for (const base of bases) {
    if (fullKey === base || !underKey(fullKey, base)) continue
    const first = fullKey.slice(base.endsWith('/') ? base.length : base.length + 1).split('/')[0]
    if (first !== undefined && CLOUD_SHORT_SEGMENTS.has(first.trim())) return true
  }
  return false
}

// ───────────────────────────── 파일 규칙 ─────────────────────────────

export interface Verdict {
  rule: DiskRule
  /** 규칙이 쓰는 짧은 글(없으면 null) */
  detail: string | null
}

const PARTIAL_EXT: ReadonlySet<string> = new Set(['crdownload', 'part', 'partial', 'download'])
/** 살펴보기에서는 임시 파일이지만 비울 것으로 올리지 않는 이름(폴더의 꾸밈 · 미리 보기 캐시) */
const NEVER_TEMP_NAMES: ReadonlySet<string> = new Set(['desktop.ini', 'thumbs.db', '.ds_store'])
const CONFIDENCE_RANK: Record<v1.DiskConfidence, number> = { sure: 0, likely: 1, ask: 2 }

/** 더 확실한 쪽, 같으면 규칙 표의 위쪽 */
export function strongerRule(a: DiskRule, b: DiskRule): DiskRule {
  const byConfidence = CONFIDENCE_RANK[v1.DISK_RULE_INFO[a].confidence] - CONFIDENCE_RANK[v1.DISK_RULE_INFO[b].confidence]
  if (byConfidence !== 0) return byConfidence < 0 ? a : b
  return v1.DISK_RULES.indexOf(a) <= v1.DISK_RULES.indexOf(b) ? a : b
}

export function judgeFile(line: LineFacts, ctx: { nowMs: number; placeKind: DiskPlaceKind; hasSameNameDir: boolean }): Verdict | null {
  if (neverReason(line) !== null) return null
  const lower = line.name.normalize('NFC').toLowerCase()
  if (NEVER_TEMP_NAMES.has(lower)) return null
  const settled = line.mtimeMs !== null && ctx.nowMs - line.mtimeMs > LIMITS.leftoverAgeDays * DAY_MS
  const found: DiskRule[] = []
  if (PARTIAL_EXT.has(line.extension) && settled) found.push('partial-download')
  if ((line.name.startsWith('~$') || line.extension === 'tmp') && settled) found.push('temp-file')
  if (line.typeGroup === 'installer' && ctx.placeKind === 'downloads') found.push('installer')
  if (line.sizeBytes === 0 && settled) found.push('empty-file')
  if (line.typeGroup === 'archive' && ctx.hasSameNameDir) found.push('archive-extracted')
  if (found.length === 0) return null
  return { rule: found.reduce((best, rule) => strongerRule(best, rule)), detail: null }
}

const KNOWN_PLACE_KINDS: ReadonlySet<string> = new Set(['downloads', 'desktop', 'documents'])
const LEFTOVER_RULES: ReadonlySet<string> = new Set(['empty-file', 'temp-file', 'partial-download'])

export interface WalkFileFacts {
  /** 파일 이름(원래 모양)과 소문자 · NFC 로 바꾼 이름 */
  name: string
  lower: string
  extension: string
  sizeBytes: number
  mtimeMs: number
  typeGroup: TypeGroup
  /** 드라이브 뿌리 바로 아래의 파일인지 */
  atDriveRoot: boolean
}

export interface WalkFileVerdict {
  /**
   * 규칙에도 똑같은 파일 후보에도 넣지 않는 까닭. 없으면 null.
   *   root-system 드라이브 뿌리의 시스템 파일(크기 갈래에도 올리지 않습니다) · never 절대 올리지 않는 것 · app-data 프로그램이 쓰는 자료 파일
   */
  skip: 'root-system' | 'never' | 'app-data' | null
  never: NeverReason | null
  /** 올릴 규칙. 없으면 null */
  rule: DiskRule | null
  detail: string | null
  /** 남은 파일 셋(빈 · 임시 · 받다 만)인데 알려진 곳 밖이라 올리지 않음 */
  leftoverElsewhere: boolean
}

/**
 * 훑으며 만난 파일 한 줄의 판정. 차례: 뿌리의 시스템 파일 → 절대 올리지 않는 것 → 프로그램이 쓰는 자료 파일 → 파일 규칙(judgeFile)
 * → 남은 파일 셋은 알려진 곳(다운로드 · 바탕 화면 · 문서)에서만.
 * placeKind · hasSameNameDir 는 필요할 때만 부릅니다(걷는 쪽이 폴더마다 한 번만 셈하게).
 */
export function judgeWalkFile(file: WalkFileFacts, ctx: { nowMs: number; placeKind(): DiskPlaceKind; hasSameNameDir(): boolean }): WalkFileVerdict {
  const none = { never: null, rule: null, detail: null, leftoverElsewhere: false } as const
  if (file.atDriveRoot && ROOT_SYSTEM_FILES.has(file.lower)) return { ...none, skip: 'root-system' }
  const facts: LineFacts = { name: file.name, extension: file.extension, sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs, typeGroup: file.typeGroup, bundle: null, why: null, received: false, isLink: false }
  const never = neverReason(facts)
  if (never !== null) return { ...none, skip: 'never', never }
  if (APP_DATA_EXTS.has(file.extension)) return { ...none, skip: 'app-data' }
  const placeKind = ctx.placeKind()
  const verdict = judgeFile(facts, { nowMs: ctx.nowMs, placeKind, hasSameNameDir: file.typeGroup === 'archive' && ctx.hasSameNameDir() })
  if (verdict === null) return { ...none, skip: null }
  // 남은 파일 셋(빈 파일 · 임시 파일 · 받다 만 파일)은 알려진 곳 안에서만 올립니다. 그 밖에서는 수와 크기만 셉니다.
  if (LEFTOVER_RULES.has(verdict.rule) && !KNOWN_PLACE_KINDS.has(placeKind)) return { ...none, skip: null, leftoverElsewhere: true }
  return { skip: null, never: null, rule: verdict.rule, detail: verdict.detail, leftoverElsewhere: false }
}

/** 압축 파일과 이름이 같은 폴더의 이름(확장자를 뺀 이름). 뺄 확장자가 없으면 null */
export function extractedDirName(name: string): string | null {
  const at = name.lastIndexOf('.')
  if (at <= 0) return null
  const stem = name.slice(0, at).trim()
  return stem === '' || stem === '.' || stem === '..' ? null : stem
}

/** 화면 갈무리로 보이는 이름인지(그림 종류 + 이름의 머리) */
export function isScreenshot(name: string, typeGroup: TypeGroup): boolean {
  if (typeGroup !== 'image') return false
  return /^(스크린샷|screenshot|화면 캡처|캡처)/i.test(name.normalize('NFC'))
}

// ───────────────────────────── 부품 · 빌드 폴더 규칙 ─────────────────────────────

export interface DevDirFacts {
  /** 폴더 이름(원래 모양) */
  name: string
  kind: 'parts' | 'build'
  /** 같은 폴더의 파일 이름 */
  siblings: readonly string[]
  /** 잠금 파일을 찾은 자리: 같은 자리 / 저장소 뿌리까지 올라가며 만난 윗폴더 / 없음 */
  lockAt: 'beside' | 'ancestor' | null
  lockName: string | null
  ignore: 'ignored' | 'not-ignored' | 'unsure'
  inRepo: boolean
  /** 저장소를 마지막으로 고친 날. 못 봤으면 null */
  repoTouchedMs: number | null
  /** 저장소를 다 살피지 못함(윗선 · 읽지 못한 폴더) */
  repoPartial: boolean
  /** 저장소 안에 들어가 보지 않은 안쪽 저장소가 있음(그쪽에서 이 폴더를 쓰는지 알지 못합니다) */
  repoNested?: boolean
  /** 저장소 뿌리나 이 폴더가 든 자리에 .exe 와 .dll 이 함께 있음(내려받아 그대로 쓰는 도구일 수 있습니다) */
  repoProgram?: boolean
  /** 이 폴더 아래에 받은 자료가 하나라도 있음 */
  received: boolean
}

export interface DevVerdict extends Verdict {
  state: 'listed' | 'held-recent'
}

const NODE_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb'] as const
const PY_LOCKS = ['uv.lock', 'poetry.lock', 'pipfile.lock'] as const
const NODE_BUILD_DIRS: ReadonlySet<string> = new Set(['dist', 'build', 'out', '.next'])

const CONFIG_FILES: Record<string, readonly string[]> = {
  node_modules: ['package.json'],
  '.venv': ['pyproject.toml', 'requirements.txt', 'pipfile', 'setup.py'],
  venv: ['pyproject.toml', 'requirements.txt', 'pipfile', 'setup.py'],
  target: ['cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts'],
  dist: ['package.json', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts'],
  build: ['package.json', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts'],
  out: ['package.json', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts'],
  '.next': ['package.json', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts'],
}

const LOCK_NAMES: ReadonlySet<string> = new Set<string>([...NODE_LOCKS, ...PY_LOCKS])
/** 잠금 파일의 이름인지(부품 폴더의 잠금 파일만 봅니다) */
export const isLockName = (name: string): boolean => LOCK_NAMES.has(name.normalize('NFC').toLowerCase())

const lowerNames = (names: readonly string[]): Set<string> => new Set(names.map((name) => name.normalize('NFC').toLowerCase()))

/** 그 폴더에 맞는 잠금 파일의 이름(원래 모양). 파일 이름 목록에 없으면 null. 빌드 폴더는 명령을 고르는 데만 씁니다 */
export function lockFor(dirName: string, fileNames: readonly string[]): string | null {
  const lower = dirName.normalize('NFC').toLowerCase()
  const wanted: readonly string[] = lower === 'node_modules' || NODE_BUILD_DIRS.has(lower) ? NODE_LOCKS : lower === '.venv' || lower === 'venv' ? PY_LOCKS : []
  for (const lock of wanted) {
    const hit = fileNames.find((name) => name.normalize('NFC').toLowerCase() === lock)
    if (hit !== undefined) return hit
  }
  return null
}

/** 같은 자리에 그 폴더의 설정 파일이 있는지 */
export function hasConfigFile(dirName: string, siblings: readonly string[]): boolean {
  const wanted = CONFIG_FILES[dirName.normalize('NFC').toLowerCase()]
  if (wanted === undefined) return false
  const have = lowerNames(siblings)
  return wanted.some((name) => have.has(name))
}

export function judgeDevDir(dir: DevDirFacts, ctx: { nowMs: number }): DevVerdict | null {
  // 받은 파일이 든 폴더는 올리지 않습니다(추적 중인 dist 는 받은 소스입니다).
  if (dir.received) return null
  const kind = devDirKind(dir.name)
  if (kind === null || kind !== dir.kind) return null
  // 설정 파일이 같은 자리에 없으면 올리지 않습니다(이름만 node_modules 인 폴더).
  if (!hasConfigFile(dir.name, dir.siblings)) return null
  const state: DevVerdict['state'] = dir.inRepo && dir.repoTouchedMs !== null && ctx.nowMs - dir.repoTouchedMs <= LIMITS.repoIdleDays * DAY_MS ? 'held-recent' : 'listed'
  const unseen = dir.repoPartial || dir.repoTouchedMs === null
  if (kind === 'parts') {
    if (!dir.inRepo) return { rule: 'parts-dir-unsure', detail: 'no-repo', state }
    if (dir.lockAt === null || dir.lockName === null) return { rule: 'parts-dir-unsure', detail: 'no-lock', state }
    if (unseen) return { rule: 'parts-dir-unsure', detail: 'partial', state }
    if (dir.repoNested === true) return { rule: 'parts-dir-unsure', detail: 'nested', state }
    // 프로그램이 함께 든 저장소: "30일 넘게 고치지 않음"이 "쓰지 않음"은 아닙니다 — 확실에 두지 않습니다.
    if (dir.repoProgram === true) return { rule: 'parts-dir-unsure', detail: 'program', state }
    return { rule: 'parts-dir', detail: dir.lockName, state }
  }
  if (!dir.inRepo) return { rule: 'build-dir-unsure', detail: 'no-repo', state }
  if (dir.ignore !== 'ignored') return { rule: 'build-dir-unsure', detail: dir.ignore, state }
  if (unseen) return { rule: 'build-dir-unsure', detail: 'partial', state }
  if (dir.repoNested === true) return { rule: 'build-dir-unsure', detail: 'nested', state }
  if (dir.repoProgram === true) return { rule: 'build-dir-unsure', detail: 'program', state }
  return { rule: 'build-dir', detail: null, state }
}

/** 적어 주기만 하는 명령. 모르면 null (이 프로그램은 실행하지 않습니다) */
export function remakeHint(dir: Pick<DevDirFacts, 'name' | 'siblings' | 'lockName'>): string | null {
  const lower = dir.name.normalize('NFC').toLowerCase()
  const lock = dir.lockName === null ? null : dir.lockName.normalize('NFC').toLowerCase()
  const have = lowerNames(dir.siblings)
  if (lower === 'node_modules') {
    if (lock === 'package-lock.json' || lock === 'npm-shrinkwrap.json') return 'npm ci'
    if (lock === 'yarn.lock') return 'yarn install'
    if (lock === 'pnpm-lock.yaml') return 'pnpm install'
    if (lock === 'bun.lockb') return 'bun install'
    return null
  }
  if (lower === '.venv' || lower === 'venv') {
    if (lock === 'uv.lock') return 'uv sync'
    if (lock === 'poetry.lock') return 'poetry install'
    if (lock === 'pipfile.lock') return 'pipenv sync'
    return have.has('requirements.txt') ? 'pip install -r requirements.txt' : null
  }
  if (lower === 'target') {
    if (have.has('cargo.toml')) return 'cargo build'
    if (have.has('pom.xml')) return 'mvn package'
    if (have.has('build.gradle') || have.has('build.gradle.kts')) return 'gradle build'
    return null
  }
  if (NODE_BUILD_DIRS.has(lower)) {
    if (!have.has('package.json')) return null
    if (lock === 'package-lock.json' || lock === 'npm-shrinkwrap.json') return 'npm run build'
    if (lock === 'pnpm-lock.yaml') return 'pnpm build'
    if (lock === 'yarn.lock') return 'yarn build'
    return null
  }
  return null
}

/** 잰 부품 · 빌드 폴더 하나(measure.ts 의 DevDirScan 과 같은 꼴 — 이 파일은 디스크를 모릅니다) */
export interface RepoDirMeasured {
  rel: string
  name: string
  kind: 'parts' | 'build'
  siblings: readonly string[]
  lockAt: 'beside' | 'ancestor' | null
  lockName: string | null
  ignore: 'ignored' | 'not-ignored' | 'unsure'
}

/** 잰 저장소 하나(measure.ts 의 RepoScan 과 같은 꼴) */
export interface RepoMeasured<D extends RepoDirMeasured = RepoDirMeasured> {
  lastTouchedMs: number | null
  truncated: boolean
  unreadable: number
  nestedRepos: number
  rootProgram: boolean
  dirs: readonly D[]
}

export interface RepoDirsVerdict<D extends RepoDirMeasured = RepoDirMeasured> {
  /** 다 재지 못한 저장소(윗선 · 읽지 못한 폴더) */
  repoPartial: boolean
  /** 최근에 손댄 저장소(저장소 밖의 폴더면 늘 거짓) */
  recent: boolean
  /** 올릴 폴더(판정이 없는 폴더는 빠집니다). 잰 차례 그대로 */
  dirs: Array<{ dir: D; rule: DiskRule; detail: string | null; state: DevVerdict['state']; remake: string | null }>
}

/**
 * 저장소 하나(isRepo 가 거짓이면 저장소 밖의 부품 · 빌드 폴더 하나)의 폴더 판정. 찾기와, 지우기 직전의 다시 확인이 함께 씁니다.
 *   away      홈 밖의 저장소: "30일 넘게 손대지 않음"이 "쓰지 않음"은 아니라 확실 · 아마를 '물어봄'으로 낮춥니다
 *   received  그 폴더(저장소 안의 상대 위치) 아래에 받은 자료가 있는지
 */
export function judgeRepoDirs<D extends RepoDirMeasured>(scan: RepoMeasured<D>, ctx: { isRepo: boolean; away: boolean; received(dir: D): boolean; nowMs: number }): RepoDirsVerdict<D> {
  const { isRepo, nowMs } = ctx
  const repoPartial = scan.truncated || scan.unreadable > 0
  // 들어가 보지 않은 안쪽 저장소가 있으면 "요즘 손댔는지"를 다 알지 못합니다 — 확실에 두지 않습니다.
  const repoNested = isRepo && scan.nestedRepos > 0
  const recent = isRepo && scan.lastTouchedMs !== null && nowMs - scan.lastTouchedMs <= LIMITS.repoIdleDays * DAY_MS
  const dirs: RepoDirsVerdict<D>['dirs'] = []
  for (const dir of scan.dirs) {
    const facts: DevDirFacts = {
      name: dir.name,
      kind: dir.kind,
      siblings: dir.siblings,
      lockAt: dir.lockAt,
      lockName: dir.lockName,
      ignore: dir.ignore,
      inRepo: isRepo,
      repoTouchedMs: isRepo ? scan.lastTouchedMs : null,
      repoPartial,
      repoNested,
      // 저장소 뿌리나 이 폴더가 든 자리에 .exe 와 .dll 이 함께 있으면 내려받아 그대로 쓰는 도구일 수 있습니다.
      repoProgram: isRepo && (scan.rootProgram || hasProgramSignal(dir.siblings)),
      received: ctx.received(dir),
    }
    const verdict = judgeDevDir(facts, { nowMs })
    if (verdict === null) continue
    let rule: DiskRule = verdict.rule
    let detail = verdict.detail
    if (ctx.away && (rule === 'parts-dir' || rule === 'build-dir')) {
      rule = rule === 'parts-dir' ? 'parts-dir-unsure' : 'build-dir-unsure'
      detail = 'away'
    }
    dirs.push({ dir, rule, detail, state: verdict.state, remake: remakeHint(facts) })
  }
  return { repoPartial, recent, dirs }
}

// ───────────────────────────── 무시 규칙 읽기 ─────────────────────────────

function segmentMatches(pattern: string, name: string): boolean {
  if (pattern === '**') return true
  let source = ''
  for (let at = 0; at < pattern.length; at += 1) {
    const ch = pattern[at] as string
    if (ch === '*') source += '[^/]*'
    else if (ch === '?') source += '[^/]'
    else if (ch === '[') {
      const end = pattern.indexOf(']', at + 1)
      if (end === -1) return true // 닫히지 않은 대괄호: 맞을 수 있다고 봅니다
      source += `[${pattern.slice(at + 1, end).replace(/\\/g, '\\\\')}]`
      at = end
    } else source += ch.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  try {
    return new RegExp(`^${source}$`, 'i').test(name)
  } catch {
    return true
  }
}

/** 무시 규칙의 한 줄이 그 폴더에 닿는지: 'exact' = 확실한 꼴로 그 이름, 'maybe' = 맞을 수도 있음, 'no' = 닿지 않음 */
function touches(pattern: string, relSegs: readonly string[], atTop: boolean): 'exact' | 'maybe' | 'no' {
  const name = relSegs[relSegs.length - 1] as string
  const anchored = pattern.startsWith('/')
  const body = pattern.replace(/^\*\*\//, '').replace(/^\//, '').replace(/\/$/, '')
  // 확실한 꼴: 이름 · 이름/ · /이름 · /이름/ · **/이름 · **/이름/
  if (body !== '' && !body.includes('/') && !/[*?[\\]/.test(body)) {
    // `/이름` 은 그 .gitignore 가 있는 자리 바로 아래일 때만 맞습니다.
    if (anchored && !atTop) return 'no'
    if (body === name) return 'exact'
    return body.toLowerCase() === name.toLowerCase() ? 'maybe' : 'no'
  }
  const segments = pattern.replace(/^\//, '').replace(/\/$/, '').split('/').map((segment) => segment.replace(/\\(.)/g, '$1'))
  if (segments.length === 1) return relSegs.some((segment) => segmentMatches(segments[0] as string, segment)) ? 'maybe' : 'no'
  if (segments.includes('**')) return segments.some((segment) => segment !== '**' && segmentMatches(segment, name)) ? 'maybe' : 'no'
  // 조각이 여럿인 줄은 그 자리에서부터 차례로 맞춥니다(`build/*` 는 build 에만 닿습니다).
  for (let at = 0; at < Math.min(segments.length, relSegs.length); at += 1) {
    if (!segmentMatches(segments[at] as string, relSegs[at] as string)) return 'no'
  }
  return 'maybe'
}

function scanIgnore(text: string, relSegs: readonly string[]): { hit: boolean; unsure: boolean } {
  let hit = false
  let unsure = false
  const atTop = relSegs.length === 1
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '')
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('!')) {
      // 그 이름을 되살릴 수 있는 줄이 있으면 확실하지 않습니다.
      if (touches(line.slice(1), relSegs, atTop) !== 'no') unsure = true
      continue
    }
    const touched = touches(line, relSegs, atTop)
    if (touched === 'exact') hit = true
    else if (touched === 'maybe') unsure = true
  }
  return { hit, unsure }
}

/**
 * 무시 규칙의 글만 읽어 그 폴더가 빠졌는지 답합니다. git 의 판단과 똑같지 않으므로 확실히 아는 것만 'ignored' 입니다.
 *   ignoreText   저장소 뿌리의 .gitignore 글(없으면 빈 글자)
 *   relDir       저장소 안의 상대 위치(구분자 /). 예: 'dist', 'packages/web/dist'
 *   besideText   그 폴더가 든 자리의 .gitignore 글(뿌리 바로 아래면 주지 않습니다)
 */
export function ignoreVerdict(ignoreText: string, relDir: string, besideText: string | null = null): 'ignored' | 'not-ignored' | 'unsure' {
  const parts = relDir.split('/').filter((part) => part !== '')
  const name = parts[parts.length - 1]
  if (name === undefined) return 'unsure'
  const root = scanIgnore(ignoreText, parts)
  const beside = besideText === null ? { hit: false, unsure: false } : scanIgnore(besideText, [name])
  if (root.unsure || beside.unsure) return 'unsure'
  return root.hit || beside.hit ? 'ignored' : 'not-ignored'
}

// ───────────────────────────── 남길 벌 ─────────────────────────────

export interface CopyFacts {
  /** 받은 자료의 원본 */
  received: boolean
  placeKind: DiskPlaceKind
  /** 곳의 폴더 이름과 그 안의 폴더 조각들(파일 이름은 빼고) */
  dirParts: readonly string[]
  mtimeMs: number | null
}

const UNTIDY_PARTS: ReadonlySet<string> = new Set(['임시', 'temp', 'tmp', '새 폴더'])

/** 정돈된 폴더에 있는 벌인지: 다운로드 · 바탕 화면이 아니고, 경로의 어느 조각도 임시 · temp · tmp · 새 폴더가 아님 */
export function isTidyCopy(copy: Pick<CopyFacts, 'placeKind' | 'dirParts'>): boolean {
  if (copy.placeKind === 'downloads' || copy.placeKind === 'desktop') return false
  return !copy.dirParts.some((part) => UNTIDY_PARTS.has(part.normalize('NFC').toLowerCase()))
}

/** keep 은 남길 벌의 자리(받은 원본이 둘이면 둘). 정하지 못하면 keep 이 비고 undecidedWhy 에 까닭 */
export function pickKeeper(members: readonly CopyFacts[]): { keep: number[]; why: KeepWhy | null; undecidedWhy: string | null } {
  const all = members.map((_, at) => at)
  if (all.length === 0) return { keep: [], why: null, undecidedWhy: null }
  const received = all.filter((at) => (members[at] as CopyFacts).received)
  if (received.length > 0) return { keep: received, why: 'received', undecidedWhy: null }
  const tidy = all.filter((at) => isTidyCopy(members[at] as CopyFacts))
  if (tidy.length === 1) return { keep: tidy, why: 'tidy', undecidedWhy: null }
  const pool = tidy.length > 1 ? tidy : all
  if (pool.length === 1) return { keep: pool, why: 'earliest', undecidedWhy: null }
  const times = pool.map((at) => (members[at] as CopyFacts).mtimeMs)
  if (times.every((time): time is number => time !== null)) {
    const earliest = Math.min(...times)
    const first = pool.filter((at) => (members[at] as CopyFacts).mtimeMs === earliest)
    if (first.length === 1) return { keep: first, why: 'earliest', undecidedWhy: null }
  }
  const allLoose = pool.every((at) => {
    const kind = (members[at] as CopyFacts).placeKind
    return kind === 'downloads' || kind === 'desktop'
  })
  return { keep: [], why: null, undecidedWhy: tidy.length > 1 ? '두 자리 모두 정돈된 폴더' : allLoose ? '두 자리 모두 다운로드 · 바탕 화면' : '고친 날이 같음' }
}

/** 이름이 복사본 꼴이면 본디 이름(확장자 포함). survey 의 copyBaseOf 그대로입니다 */
export const copyOriginalName = copyBaseOf

// ───────────────────────────── 까닭 한 문장 ─────────────────────────────

const daysText = (days: number): string => (days === 1 ? '하루' : `${days}일`)
const NESTED_SENTENCE = '안쪽에 다른 저장소가 있음 — 그쪽에서 요즘 쓰는지 확인하지 못함'
const AWAY_SENTENCE = '사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다'
const PROGRAM_SENTENCE = '실행 파일(.exe · .dll)이 함께 든 저장소입니다 — 고치지 않을 뿐 쓰고 있는 도구일 수 있습니다'
export const CLOUD_SUFFIX = ' · 동기화 폴더 — 지우면 다른 기기에서도 지워집니다'

export function whySentence(rule: DiskRule, detail: string | null): string {
  const idle = `${LIMITS.repoIdleDays}일`
  const aged = daysText(LIMITS.leftoverAgeDays)
  switch (rule) {
    case 'parts-dir':
      return `잠금 파일(${detail ?? ''})이 있고, ${idle} 넘게 손대지 않은 저장소`
    case 'parts-dir-unsure':
      if (detail === 'no-repo') return '저장소 밖의 폴더 — 요즘 쓰는지 확인하지 못함'
      if (detail === 'partial') return '저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함'
      if (detail === 'nested') return NESTED_SENTENCE
      if (detail === 'away') return AWAY_SENTENCE
      if (detail === 'program') return PROGRAM_SENTENCE
      return '잠금 파일이 없음 — 다른 판이 깔릴 수 있음'
    case 'build-dir':
      return '.gitignore 가 빼 둔 폴더 — 버전 관리에 든 파일이 있는지는 확인하지 못함'
    case 'build-dir-unsure':
      if (detail === 'not-ignored') return '이름은 맞지만 .gitignore 에 없음 — 소스일 수 있음'
      if (detail === 'no-repo') return '저장소 밖의 폴더 — 요즘 쓰는지 확인하지 못함'
      if (detail === 'partial') return '저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함'
      if (detail === 'nested') return NESTED_SENTENCE
      if (detail === 'away') return AWAY_SENTENCE
      if (detail === 'program') return PROGRAM_SENTENCE
      return '이름은 맞지만 버전 관리에서 뺐는지 확인하지 못함'
    case 'installer':
      return '프로그램을 까는 데 한 번 쓰는 파일'
    case 'dup-copy':
      return detail === null || detail === '' ? '본디 파일이 바로 옆에 있음' : `본디 파일 「${detail}」이 바로 옆에 있음`
    case 'dup-elsewhere':
      return '내용이 같은 파일이 다른 폴더에 있음'
    case 'archive-extracted':
      return '이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다'
    case 'partial-download':
      return `받다 만 파일 · ${aged} 넘게 그대로`
    case 'temp-file':
      return `임시 파일 · ${aged} 넘게 그대로`
    case 'empty-file':
      return '내용이 없는 파일'
  }
}
