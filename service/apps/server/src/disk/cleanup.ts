/**
 * 디스크 정리 — 비우기. 계획 · 실행 · 정리 기록 · 지운 뒤 찾기 결과 고침. (요청은 routes/v1/disk.ts, 훑기 재료는 ./service.ts 가 줍니다.)
 *
 *   info      지우기를 켠 값과 지금 · 가장 최근 비우기
 *   setting   지우기를 켜고 끕니다(장부만 씁니다)
 *   plan      비우기 계획. 디스크의 아무것도 바꾸지 않습니다(읽기와 휴지통 미리 보기만. 장부도 쓰지 않습니다)
 *   run       계획을 실행합니다. 들머리 확인 뒤 바로 답하고 뒤에서 돕니다
 *   state     진행 · stopRun 다음 줄부터 멈춤 · log 정리 기록(모든 작업 공간) · items 그 비우기의 줄들
 *   sweepRuns 서버가 꺼져 running 으로 남은 비우기를 정직하게 닫습니다
 *
 * 지키는 것
 *   - 경로 글자를 받지 않습니다. 받는 것은 찾기 번호 + 줄 번호(계획), 계획 번호 + 숫자 넷(실행)뿐이고, 경로는 장부의 줄에서 서버가 짓습니다.
 *   - 길은 둘뿐입니다(wayOf 하나가 정합니다): 다시 만드는 명령을 아는 '확실'한 부품 폴더만 바로 지우고(purge), 그 밖의 모든 것은 휴지통으로(trash).
 *     완전 삭제를 고르는 길 · 저절로 지우는 규칙 · 휴지통 비우기 · 옮기기 · 이름 바꾸기는 없습니다.
 *   - 지우기 직전에 줄마다 다시 확인합니다(recheckLine ①~⑩). 어긋나면 건너뛰고 까닭을 기록에 남깁니다.
 *     드라이브 뿌리 · 홈 · 알려진 폴더 자신 · 얕은 경로 · 이 프로그램의 것은 무조건 거절합니다(forbiddenTarget).
 *   - 휴지통으로 갔는지 확인하지 못하면 "지우지 않았습니다"라 적지 않고 "확인하지 못했습니다"로 적고, 비우기 전체를 그 자리에서 멈춥니다.
 *   - 한 번에 하나(slot). 찾는 중에는 비우지 않습니다. [그만]은 다음 줄부터 듣습니다. 줄마다 "시작 → 끝"을 장부에 적습니다.
 *   - 이 파일은 파일 시스템도 다른 프로그램도 직접 부르지 않습니다. 디스크를 보는 일 · 지우는 일은 packages/ingest/src/disk 의
 *     cleanup-check.ts(읽기) · purge.ts(바로 지움) · recycle.ts(휴지통)가 하고, 그 지우는 함수들은 울타리를 스스로 한 번 더 봅니다.
 */
import { dirname, join } from 'node:path'
import { v1, type DiskCleanupId, type DiskScanId } from '@ragdb/contract'
import { RagdbError, toRootKey, type Scope } from '@ragdb/core'
import { disk as dk } from '@ragdb/ingest'
import type { DiskCleanupItemTable, DiskCleanupRunTable, DiskFindingTable, DiskScanTable } from '@ragdb/store'
import type { Busy, DiskMaterials, ScanSummary, SumBucket } from './service.ts'

const LIMITS = v1.DISK_LIMITS
const DAY_MS = 24 * 60 * 60 * 1000
const KEY_CHUNK = 400
const INSERT_CHUNK = 200
/** 폴더 안의 가장 긴 경로가 이보다 길면 휴지통으로 보내지 않습니다(윈도우의 옛 경로 윗선) */
const TRASH_INNER_PATH_MAX = 259
const COUNT_MAX_ENTRIES = 5_000_000
const COUNT_MAX_DEPTH = 64

export const CLEANUP_OFF_MESSAGE = '지우기가 꺼져 있습니다. [비우기]를 눌러 먼저 켜 주세요'
export const CLEANUP_SCANNING_MESSAGE = '비울 것을 찾는 중에는 비우지 않습니다'
export const CLEANUP_RUNNING_MESSAGE = '이미 비우는 중입니다'
export const CLEANUP_BUSY_LATER_MESSAGE = '비우는 중입니다. 끝난 뒤에 해 주세요'
export const CLEANUP_PLANNING_MESSAGE = '비우기 전 확인을 하는 중입니다. 잠시 뒤에 다시 해 주세요'
export const CLEANUP_FENCED_MESSAGE = '이 서버는 지금 비울 수 없게 막혀 있습니다'
export const CLEANUP_NO_RESULT_MESSAGE = '아직 비울 것을 찾아보지 않았습니다'
export const CLEANUP_RESULT_CHANGED_MESSAGE = '결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요'
export const CLEANUP_SERVER_STOPPED_MESSAGE = '비우는 중에 프로그램이 꺼졌습니다'
export const CLEANUP_HALT_UNVERIFIED_MESSAGE = '휴지통에 들어갔는지 확인하지 못한 것이 있어 멈췄습니다.'
export const CLEANUP_HALT_TRASH_MESSAGE = '휴지통 기능을 부를 수 없어 멈췄습니다.'

type Sum = { count: number; bytes: number }
type FindingRow = DiskFindingTable
type ItemRow = DiskCleanupItemTable
type Reason = v1.DiskCleanupReason
type Outcome = v1.DiskCleanupOutcome

const zero = (): Sum => ({ count: 0, bytes: 0 })
const n = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value))
const iso = (ms: number | string | null): string | null => (ms === null ? null : new Date(Number(ms)).toISOString())
const lowerOf = (name: string): string => name.normalize('NFC').toLowerCase()
const isUnder = (key: string, parent: string): boolean => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`)
const pathOf = (rootPath: string, rel: string): string => (rel === '' ? rootPath : join(rootPath, ...rel.split('/')))
const extensionOf = (name: string): string => {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}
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

/** 길은 이 함수 하나가 정합니다(계획 · 실행 · 기록이 모두 이것을 씁니다) */
export function wayOf(row: Pick<FindingRow, 'rule' | 'name' | 'remake'>): v1.DiskCleanupWay {
  const name = row.name.normalize('NFC').toLowerCase()
  return row.rule === 'parts-dir' && v1.DISK_PURGE_DIR_NAMES.includes(name) && row.remake !== null && row.remake !== '' ? 'purge' : 'trash'
}

/** 건너뛴 까닭 가운데 "정말 바뀐 것" — 찾은 줄을 changed 로 바꿉니다. 그 밖의 까닭은 줄을 그대로 둡니다(다시 찾아도 똑같이 올라옵니다) */
const REALLY_CHANGED: ReadonlySet<Reason> = new Set<Reason>(['vanished', 'changed', 'rule-changed', 'recent', 'link', 'mount', 'received', 'secret', 'personal', 'cloud', 'area', 'own'])
/** 휴지통 미리 보기 · 보내기가 "손대지 않았다"고 답한 것 → 까닭 */
const BIN_REASONS: Readonly<Record<string, Reason>> = {
  'bad-path': 'bad-name', 'too-long': 'too-long', mount: 'mount', 'too-big': 'too-big', 'bin-full': 'bin-full', 'bin-off': 'bin-off', 'bin-unknown': 'bin-unknown',
  'drive-type': 'drive-type', missing: 'vanished', changed: 'changed', 'outside-fence': 'outside-fence', 'not-recyclable': 'not-recyclable',
}
const TRASH_OFF_REASONS: ReadonlySet<Reason> = new Set<Reason>(['bin-off', 'bin-unknown', 'drive-type', 'trash-unavailable'])
const DUP_RULES: ReadonlySet<string> = new Set(['dup-copy', 'dup-elsewhere'])

/** 까닭 한 문장(쉬운 말). 화면이 그대로 보입니다 */
export function reasonText(reason: Reason, detail: string | null, isDir: boolean): string {
  const tail = detail === null || detail === '' ? '' : ` — ${detail}`
  switch (reason) {
    case 'not-listed': return '비울 수 있는 줄이 아닙니다(올리지 않았거나, 뺐거나, 이미 비운 줄)'
    case 'forbidden': return '홈 · 알려진 폴더처럼 지우지 않는 자리입니다'
    case 'shallow': return '드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요'
    case 'bad-name': return '이름이 윈도우에서 다른 파일로 읽힐 수 있는 꼴입니다(끝의 점 · 빈칸, 예약 이름)'
    case 'area': return '윈도우나 프로그램 폴더 안입니다'
    case 'own': return '이 프로그램의 것입니다'
    case 'cloud': return '동기화 폴더 안입니다'
    case 'received': return detail === 'receiving' ? '이 프로그램이 받고 있는(또는 받다가 멈춘) 폴더 안입니다. 받은 자료의 원본일 수 있습니다' : '이 프로그램이 받은 자료의 원본입니다'
    case 'secret': return isDir ? `안에 비밀 값 파일로 보이는 것이 있습니다${tail}` : '비밀 값 파일로 보입니다'
    case 'personal': return isDir ? `안에 개인 서류로 보이는 것이 있습니다${tail}` : '개인 서류로 보입니다'
    case 'link': return '경로에 링크나 접합점이 끼어 있습니다'
    case 'mount': return '경로에 다른 디스크를 붙인 자리가 끼어 있습니다'
    case 'outside-fence': return '이 자리는 지울 수 없게 막혀 있습니다'
    case 'vanished': return '이미 없습니다'
    case 'changed': return '찾은 뒤에 바뀌었습니다'
    case 'rule-changed': return '지금 다시 보니 같은 규칙에 들지 않습니다'
    case 'recent': return '저장소를 최근에 손댔습니다'
    case 'keeper-gone': return '남길 벌이 없어졌거나 바뀌었습니다. 이것이 마지막 벌일 수 있습니다'
    case 'partial-measure': return '크기를 다 재지 못한 폴더입니다'
    case 'has-link': return '안에 링크나 접합점이 있어 휴지통으로 보내지 않습니다'
    case 'has-reparse': return '안에 다른 디스크를 붙인 자리나 동기화 자리 표시가 있어 지우지 않습니다'
    case 'unreadable': return '읽을 수 없어 확인하지 못했습니다'
    case 'too-long': return '경로가 너무 길어 휴지통으로 보낼 수 없습니다'
    case 'too-big': return '휴지통보다 큽니다'
    case 'bin-full': return '휴지통에 자리가 모자랍니다'
    case 'bin-off': return '이 드라이브는 휴지통을 거치지 않고 바로 지우게 되어 있습니다'
    case 'bin-unknown': return '이 드라이브의 휴지통 상태를 확인할 수 없어 지우지 않았습니다'
    case 'drive-type': return '휴지통이 없는 드라이브입니다'
    case 'not-recyclable': return '윈도우가 휴지통으로 보낼 수 없다고 해서 그만두었습니다. 원래 자리에 그대로 있습니다'
    case 'trash-unavailable': return '휴지통 기능을 부를 수 없어 지우지 않았습니다'
    case 'in-use': return '다른 프로그램이 쓰는 중입니다'
    case 'denied': return '지울 권한이 없습니다'
    case 'left-behind': return `지우지 못한 파일 ${detail === null ? '몇' : (detail.split('/')[0] ?? '몇')}개가 남았습니다. 폴더는 일부만 지워졌습니다`
    case 'unverified': return detail === 'partly-moved' ? '폴더의 일부만 옮겨졌습니다. 나머지는 원래 자리에 있습니다' : '원래 자리에서는 사라졌지만 휴지통에 들어갔는지 확인하지 못했습니다'
    case 'stopped': return '[그만]을 눌러 차례가 오지 않았습니다'
    case 'halted': return '앞에서 멈춰 차례가 오지 않았습니다'
    case 'server-stopped': return detail === 'still-there' ? '프로그램이 꺼져 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 있습니다' : '프로그램이 꺼져 끝났는지 확인하지 못했습니다'
    case 'failed': return failedText(detail)
  }
}

/** 진행의 「지금」에 적는 글: 줄의 이름. 폴더 줄은 이름이 모두 같으므로(node_modules 따위) 저장소 이름을 곁에 적습니다 */
export function currentText(name: string, repoName: string | null): string {
  return repoName === null || repoName === '' || repoName === name ? name : `${name} (${repoName})`
}

/** '못 함'의 까닭 글. detail 의 값(코드)은 그대로 보이지 않고 쓰는 말로 바꿉니다 */
function failedText(detail: string | null): string {
  if (detail === 'still-there') return '지우지 못했습니다. 원래 자리에 그대로 있습니다'
  if (detail === 'timeout') return '시간이 너무 오래 걸려 그만두었습니다. 원래 자리에 그대로 있습니다'
  // 비우다가 뜻밖의 오류로 멈춘 줄(프로그램은 꺼지지 않았습니다): 디스크를 보고 닫은 것
  if (detail === 'interrupted:untouched') return '비우다가 오류가 나서 지우지 않았습니다. 원래 자리에 그대로 있습니다'
  if (detail === 'interrupted:still-there') return '비우다가 오류가 나서 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 있습니다'
  if (detail === 'interrupted:gone') return '비우다가 오류가 나서 끝났는지 확인하지 못했습니다. 지금은 원래 자리에 없습니다'
  if (detail !== null && detail.startsWith('interrupted')) return '비우다가 오류가 나서 끝났는지 확인하지 못했습니다'
  if (detail !== null && /^[0-9a-f]{8}$/i.test(detail)) return `지우지 못했습니다(윈도우 오류 0x${detail.toUpperCase()})`
  return '지우지 못했습니다'
}

/** 윈도우가 알린 실패 숫자(16진수 8자리) → 까닭 */
export function failedReason(hex: string): { reason: Reason; detail: string | null } {
  const code = hex.toLowerCase()
  if (code === '80070020' || code === '80070021') return { reason: 'in-use', detail: null }
  if (code === '80070005') return { reason: 'denied', detail: null }
  return { reason: 'failed', detail: code }
}

type Recheck =
  | { ok: true; abs: string; way: v1.DiskCleanupWay; trashBytes: number; stat: Extract<dk.TargetStat, { found: true }>; count: dk.DirCount | null }
  | { ok: false; reason: Reason; detail?: string }

interface RecheckContext {
  scan: DiskScanTable
  startedMs: number
  nowMs: number
  fence: dk.Fence
  /** 이 찾기가 훑은 드라이브: 뿌리 열쇠 → 뿌리 경로 */
  drives: Map<string, string>
  driveKeys: string[]
  knownKeys: string[]
  ownKeys: Set<string>
  receivedRoots: string[]
  isCloudKey(fullKey: string): boolean
  placeKindOf(fullKey: string): dk.DiskPlaceKind
  /** 이 비우기에 든 줄 번호(남길 벌은 이 밖에서 고릅니다) */
  lineSeqs: ReadonlySet<number>
  /** 기억: 윗폴더마다의 신호 · 저장소마다의 다시 판정 · 남길 벌 후보 */
  signals: Map<string, Promise<dk.DirSignals>>
  repos: Map<string, Promise<RepoVerdict | null>>
  keepers: Map<number, Promise<Array<{ row: FindingRow; stat: dk.TargetStat }>>>
}
type RepoVerdict = { recent: boolean; dirs: Map<string, { rule: v1.DiskRule; state: string; remake: string | null }> }

interface PlanLineIn {
  row: FindingRow
  way: v1.DiskCleanupWay
  ask: boolean
}
interface Computed {
  seqs: number[]
  purge: PlanLineIn[]
  trash: PlanLineIn[]
  ask: PlanLineIn[]
  purgeLeft: PlanLineIn[]
  skipped: Array<{ row: FindingRow | null; seq: number; reason: Reason; detail: string | null }>
  sums: { purge: Sum; trash: Sum; ask: Sum }
  /** 미리 보기에 쓴 세션(실행이 이어 씁니다). 휴지통 줄이 없으면 null */
  session: dk.RecycleSession | null
}
interface StoredPlan {
  planId: string
  workspaceId: string
  scanId: string
  seqs: number[]
  purgeSeqs: number[]
  expiresAt: number
}
/** 적으려다 못 적은 줄의 끝 */
interface KnownEnd {
  no: number
  outcome: Outcome
  reason: Reason | null
  detail: string | null
  touched: boolean
}
interface LiveRun {
  id: DiskCleanupId
  step: v1.DiskCleanupState['step']
  current: string | null
}

export type DiskCleanup = ReturnType<typeof createDiskCleanup>

export function createDiskCleanup(m: DiskMaterials) {
  const { store, clock, ids } = m.services
  const db = store.db
  /** 계획은 서버의 메모리에만 있습니다(작업 공간마다 가장 새 것 하나). 다시 켜면 사라집니다 */
  const plans = new Map<string, StoredPlan>()
  let live: LiveRun | null = null
  let sweeping: Promise<void> | null = null
  /** 뜻밖의 오류로 멈췄는데 그 자리에서 닫지 못한 비우기: 번호 → 까닭 글(다음 쓸기가 이 글로 닫습니다) */
  const crashed = new Map<string, string>()

  const sumOf = (lines: readonly PlanLineIn[]): Sum => ({ count: lines.length, bytes: lines.reduce((sum, line) => sum + n(line.row.size_bytes), 0) })
  const confidenceOf = (rule: string): v1.DiskConfidence => v1.DISK_RULE_INFO[rule as v1.DiskRule]?.confidence ?? 'ask'

  // ───────────────────────────── 들머리 ─────────────────────────────

  /** 자리를 잡습니다(동기 — 첫 await 앞에서 부릅니다). 못 잡으면 409 */
  function claim(next: Busy): void {
    if (m.slot.claim(next)) return
    if (m.slot.scanning()) throw new RagdbError('conflict', CLEANUP_SCANNING_MESSAGE)
    throw new RagdbError('conflict', m.slot.busy?.kind === 'plan' ? CLEANUP_PLANNING_MESSAGE : CLEANUP_RUNNING_MESSAGE)
  }

  async function enabledRow(workspaceId: string) {
    return (await db.selectFrom('disk_cleanup_setting').selectAll().where('workspace_id', '=', workspaceId as DiskScanTable['workspace_id']).executeTakeFirst()) ?? null
  }

  /**
   * 지워도 되는 서버인지. 지우는 함수는 process.env 의 울타리로 막고 서비스는 deps.env 의 울타리로 훑으므로, 둘이 같을 때만 비웁니다.
   * 시험 러너 안인데 울타리가 없거나, 울타리의 꼴이 틀렸거나, 둘이 다르면 409.
   */
  async function requireFence(): Promise<dk.Fence> {
    const fence = await dk.fenceOf()
    if (fence.on && fence.dir === null) throw new RagdbError('conflict', CLEANUP_FENCED_MESSAGE)
    if (fence.on !== (m.sandbox !== null)) throw new RagdbError('conflict', CLEANUP_FENCED_MESSAGE)
    if (fence.on && m.sandbox !== null) {
      const mine = await dk.realKeysOf([m.sandbox])
      if (mine[0] === undefined || mine[0] !== toRootKey(fence.dir as string)) throw new RagdbError('conflict', CLEANUP_FENCED_MESSAGE)
    }
    return fence
  }

  /** 계획 · 실행이 함께 보는 것: 켜져 있는가 · 울타리 · 가장 최근의 끝난 찾기 · 너무 오래되지 않았는가 */
  async function entry(scope: Scope): Promise<{ fence: dk.Fence; scan: DiskScanTable }> {
    await m.sweep(scope)
    const setting = await enabledRow(scope.workspaceId)
    if (setting === null || Number(setting.enabled) !== 1) throw new RagdbError('conflict', CLEANUP_OFF_MESSAGE)
    const fence = await requireFence()
    const scan = await m.doneScan(scope)
    if (scan === null) throw new RagdbError('not_found', CLEANUP_NO_RESULT_MESSAGE)
    if (clock.now() - n(scan.finished_at ?? scan.started_at) > LIMITS.staleResultDays * DAY_MS) throw new RagdbError('conflict', `찾은 지 ${LIMITS.staleResultDays}일이 넘었습니다. 다시 찾은 뒤에 비워 주세요`)
    return { fence, scan }
  }

  // ───────────────────────────── 다시 확인 ─────────────────────────────

  async function contextOf(scan: DiskScanTable, fence: dk.Fence, lineSeqs: ReadonlySet<number>): Promise<RecheckContext> {
    const summary = m.summaryOf(scan)
    const drives = new Map<string, string>()
    for (const drive of summary.drives ?? []) drives.set(toRootKey(drive.path), drive.path)
    const driveKeys = [...drives.keys()]
    const known = await m.knownPlaces()
    return {
      scan,
      startedMs: n(scan.started_at),
      nowMs: clock.now(),
      fence,
      drives,
      driveKeys,
      knownKeys: known.map((place) => place.rootKey),
      ownKeys: await m.ownKeys(),
      receivedRoots: await m.receivedRoots(),
      isCloudKey: m.cloudKeyTest(driveKeys),
      placeKindOf: await m.placeKindTest(driveKeys),
      lineSeqs,
      signals: new Map(),
      repos: new Map(),
      keepers: new Map(),
    }
  }

  const signalsOf = (ctx: RecheckContext, dirAbs: string): Promise<dk.DirSignals> => {
    const key = toRootKey(dirAbs)
    let made = ctx.signals.get(key)
    if (made === undefined) {
      made = dk.dirSignals(dirAbs, m.caps.dirNames)
      ctx.signals.set(key, made)
    }
    return made
  }

  /** ② 무조건 거절: 순수 판정(디스크를 보지 않습니다) */
  function forbiddenTarget(row: FindingRow, ctx: RecheckContext): { reason: Reason } | { parts: string[]; fullKey: string; rootPath: string } {
    const parts = row.rel_path === '' ? null : dk.cleanupRelParts(row.rel_path)
    if (parts === null || parts.length === 0) return { reason: 'forbidden' }
    if (parts.some((part) => dk.badNamePart(part))) return { reason: 'bad-name' }
    // 뿌리는 이 찾기가 훑은 드라이브여야 하고, 장부의 경로와 글자 그대로 같아야 합니다.
    const rootPath = ctx.drives.get(row.root_key)
    if (rootPath === undefined || rootPath !== row.root_path) return { reason: 'forbidden' }
    if (parts.length < LIMITS.cleanupMinDepth) return { reason: 'shallow' }
    const fullKey = dk.fullKeyOf(row.root_key, row.path_key)
    if (dk.fullKeyOf(row.root_key, parts.map(lowerOf).join('/')) !== fullKey) return { reason: 'forbidden' }
    // 홈 · 알려진 폴더 · 받은 자료 뿌리 · 다른 드라이브의 뿌리: 자신과 윗자리.
    for (const key of [...m.homeKeys, ...ctx.knownKeys, ...ctx.receivedRoots, ...ctx.driveKeys]) if (isUnder(key, fullKey)) return { reason: 'forbidden' }
    // 이 프로그램의 것: 자신 · 윗자리 · 안쪽.
    for (const key of ctx.ownKeys) if (isUnder(key, fullKey) || isUnder(fullKey, key)) return { reason: 'own' }
    return { parts, fullKey, rootPath }
  }

  /** 남길 벌(똑같은 파일 규칙): 같은 묶음에서 이 비우기에 들지 않은 멀쩡한 벌이 하나는 있어야 합니다 */
  async function keeperOk(row: FindingRow, ctx: RecheckContext, target: Extract<dk.TargetStat, { found: true }>): Promise<boolean> {
    if (row.dup_group === null) return false
    const group = n(row.dup_group)
    let made = ctx.keepers.get(group)
    if (made === undefined) {
      made = (async () => {
        const rows = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', ctx.scan.id).where('dup_group', '=', group).where('state', 'in', ['kept', 'listed']).orderBy('seq', 'asc').execute()
        const out: Array<{ row: FindingRow; stat: dk.TargetStat }> = []
        for (const one of rows) {
          if (ctx.lineSeqs.has(one.seq)) continue
          const parts = dk.cleanupRelParts(one.rel_path)
          if (parts === null || parts.length === 0) continue
          out.push({ row: one, stat: await dk.statTarget(one.root_path, parts) })
        }
        return out
      })()
      ctx.keepers.set(group, made)
    }
    for (const { row: keeper, stat } of await made) {
      if (keeper.seq === row.seq || !stat.found) continue
      if (stat.kind !== 'file' || stat.isLink || !stat.sameReal || !stat.sameVolume) continue
      if (stat.size !== n(keeper.size_bytes) || stat.mtimeMs !== n(keeper.mtime_ms)) continue
      // 지울 파일과 같은 파일을 가리키면(하드 링크 · 같은 자리) 남길 벌이 아닙니다.
      if (stat.dev === target.dev && stat.ino === target.ino) continue
      return true
    }
    return false
  }

  /** ⑧ 폴더 규칙: 그 저장소(또는 저장소 밖의 폴더)를 지금 다시 훑어 판정합니다. 저장소마다 한 번만 */
  function repoVerdict(row: FindingRow, ctx: RecheckContext, rootPath: string): Promise<RepoVerdict | null> {
    const loose = row.detail === 'no-repo'
    const unitRel = loose ? row.rel_path : (row.repo_rel ?? '')
    const key = `${row.root_key}\u0000${loose ? 'loose' : 'repo'}\u0000${unitRel}`
    let made = ctx.repos.get(key)
    if (made === undefined) {
      made = (async (): Promise<RepoVerdict | null> => {
        if (unitRel === '') return null
        const measure = m.measureContext({ rootKey: row.root_key, rootPath, ownKeys: ctx.ownKeys, skipKeys: new Set(ctx.driveKeys.filter((one) => one !== row.root_key)) })
        const scan = loose ? await dk.scanLooseDir(rootPath, unitRel, measure) : await dk.scanRepo(rootPath, unitRel, measure)
        if (scan === null || scan.canceled) return null
        // 저장소인가는 장부의 말을 믿지 않고 지금 다시 봅니다(훑기와 같은 규칙: 그 폴더에 .git 이 있는가). 없으면 저장소 밖의 폴더로 판정합니다.
        const unitParts = dk.cleanupRelParts(unitRel)
        const isRepo = !loose && unitParts !== null && (await dk.statTarget(rootPath, [...unitParts, '.git'])).found
        const baseRel = loose ? (unitRel.includes('/') ? unitRel.slice(0, unitRel.lastIndexOf('/')) : '') : unitRel
        const relOf = (dir: dk.DevDirScan): string => (baseRel === '' ? dir.rel : `${baseRel}/${dir.rel}`)
        const keyOf = (dir: dk.DevDirScan): string => dk.fullKeyOf(row.root_key, lowerOf(relOf(dir)))
        const got = await m.receivedAmong(scan.dirs.map((dir) => ({ fullKey: keyOf(dir), isDir: true })))
        const receivedDirs = new Set(scan.dirs.filter((_, at) => got.has(at)))
        const away = !m.homeKeys.some((home) => isUnder(home, row.root_key) && isUnder(dk.fullKeyOf(row.root_key, lowerOf(unitRel)), home))
        const judged = dk.judgeRepoDirs(scan, { isRepo, away, received: (dir) => receivedDirs.has(dir), nowMs: ctx.nowMs })
        const dirs = new Map<string, { rule: v1.DiskRule; state: string; remake: string | null }>()
        for (const one of judged.dirs) dirs.set(lowerOf(relOf(one.dir)), { rule: one.rule, state: one.state, remake: one.remake })
        return { recent: judged.recent, dirs }
      })().catch(() => null)
      ctx.repos.set(key, made)
    }
    return made
  }

  /**
   * 줄 하나를 지우기 직전에 다시 확인합니다. 앞에서 걸리면 뒤는 보지 않습니다.
   *   cheap  계획과 실행의 들머리(파일은 lstat 한두 번, 폴더는 lstat 한 번 — 저장소를 다시 걷지 않습니다). ⑩ 미리 보기는 부르는 쪽이 합니다
   *   deep   줄을 지우기 바로 앞(폴더는 저장소를 다시 판정하고 안을 셉니다)
   */
  async function recheckLine(row: FindingRow, ctx: RecheckContext, depth: 'cheap' | 'deep'): Promise<Recheck> {
    // ① 가장 최근의 끝난 찾기의 줄이고 상태가 listed 인가
    if (row.scan_id !== ctx.scan.id || row.state !== 'listed') return { ok: false, reason: 'not-listed' }
    const isDir = row.entry_kind === 'dir'
    // ② 무조건 거절
    const allowed = forbiddenTarget(row, ctx)
    if ('reason' in allowed) return { ok: false, reason: allowed.reason }
    const { parts, fullKey, rootPath } = allowed
    const abs = join(rootPath, ...parts)
    // ③ 울타리
    if (!(await dk.insideFence(abs, ctx.fence))) return { ok: false, reason: 'outside-fence' }
    // ④ 올리지 않는 곳을 지금 값으로 다시 — (가) 구역
    const segs = parts.map(lowerOf)
    // 대상의 윗폴더마다 봅니다(부품 · 빌드 폴더 자신의 이름은 구역 판정에 넣지 않습니다 — 찾기도 그 폴더를 구역으로 보지 않고 잽니다).
    for (let at = 1; at < segs.length; at += 1) {
      const key = dk.fullKeyOf(row.root_key, segs.slice(0, at).join('/'))
      if (dk.areaOf(segs.slice(0, at), m.areaContext(key)) !== null) return { ok: false, reason: 'area' }
    }
    const parentKey = segs.length === 1 ? row.root_key : dk.fullKeyOf(row.root_key, segs.slice(0, -1).join('/'))
    if (ctx.isCloudKey(isDir ? fullKey : parentKey) || ctx.isCloudKey(parentKey)) return { ok: false, reason: 'cloud' }
    // (나) 윗폴더의 내용 신호: 뿌리부터 대상의 윗폴더까지
    const special = (key: string): boolean => key === row.root_key || [...m.homeKeys, ...ctx.knownKeys].some((one) => isUnder(one, key))
    // 저장소 안의 폴더 줄: 저장소 뿌리와 그 안쪽의 ".exe 와 .dll" 은 찾기가 구역이 아니라 '물어봐야 함'으로 낮추는 신호입니다(⑧ 의 다시 판정이 봅니다).
    const repoDepth = isDir && row.detail !== 'no-repo' && row.repo_rel !== null && row.repo_rel !== '' ? row.repo_rel.split('/').length : Number.POSITIVE_INFINITY
    for (let at = 0; at < parts.length; at += 1) {
      const dirAbs = at === 0 ? rootPath : join(rootPath, ...parts.slice(0, at))
      const dirKey = at === 0 ? row.root_key : dk.fullKeyOf(row.root_key, segs.slice(0, at).join('/'))
      const signals = await signalsOf(ctx, dirAbs)
      if (signals.unreadable) return { ok: false, reason: 'unreadable' }
      if (signals.marker || (signals.placeholderFile && !special(dirKey))) return { ok: false, reason: 'cloud' }
      if (signals.exeAndDll && at < repoDepth && !special(dirKey) && !ctx.knownKeys.includes(dirKey)) return { ok: false, reason: 'area' }
      if (signals.reparseNames.has(segs[at] as string)) return { ok: false, reason: 'link' }
    }
    // ⑤ 올리지 않는 것
    const extension = extensionOf(row.name)
    let judged: dk.WalkFileVerdict | null = null
    if (!isDir) {
      const parentAbs = dirname(abs)
      const siblings = await signalsOf(ctx, parentAbs)
      judged = dk.judgeWalkFile(
        { name: row.name, lower: lowerOf(row.name), extension, sizeBytes: n(row.size_bytes), mtimeMs: n(row.mtime_ms), typeGroup: m.typeGroupOf(row.path_key, extension), atDriveRoot: parts.length === 1 },
        {
          nowMs: ctx.nowMs,
          placeKind: () => ctx.placeKindOf(parentKey),
          hasSameNameDir: () => {
            const dirName = dk.extractedDirName(row.name)
            return dirName !== null && siblings.dirNames.has(lowerOf(dirName))
          },
        },
      )
      if (judged.skip === 'never') return { ok: false, reason: judged.never === 'secret' ? 'secret' : judged.never === 'personal' ? 'personal' : judged.never === 'received' ? 'received' : 'link' }
    }
    // 받기가 끝나지 않은 수집 경로 아래: item 이 아직 적히지 않았어도 받은 자료의 원본으로 칩니다(줄마다 지금 값으로 봅니다).
    if ((await m.receivingRoots()).some((root) => isUnder(fullKey, root))) return { ok: false, reason: 'received', detail: 'receiving' }
    if ((await m.receivedAmong([{ fullKey, isDir }])).size > 0) return { ok: false, reason: 'received' }
    // ⑥ 링크 · 다른 볼륨
    const stat = await dk.statTarget(rootPath, parts)
    if (!stat.found) return { ok: false, reason: stat.why }
    if (stat.isLink || !stat.sameReal) return { ok: false, reason: 'link' }
    if (!stat.sameVolume) return { ok: false, reason: 'mount' }
    // ⑦ 찾을 때와 같은가
    if (!isDir) {
      if (stat.kind !== 'file' || stat.size !== n(row.size_bytes) || stat.mtimeMs !== n(row.mtime_ms)) return { ok: false, reason: 'changed' }
    } else {
      if (stat.kind !== 'dir') return { ok: false, reason: 'changed' }
      if (Number(row.size_floor) !== 0 || row.file_count === null || row.size_bytes === null) return { ok: false, reason: 'partial-measure' }
      if (dk.devDirKind(row.name) === null) return { ok: false, reason: 'rule-changed' }
    }
    // ⑧ 규칙이 지금도 그 규칙인가
    let way = wayOf(row)
    if (!isDir) {
      if (DUP_RULES.has(row.rule)) {
        if (judged !== null && judged.skip !== null) return { ok: false, reason: 'rule-changed' }
        if (!(await keeperOk(row, ctx, stat))) return { ok: false, reason: 'keeper-gone' }
      } else if (judged === null || judged.rule !== row.rule) return { ok: false, reason: 'rule-changed' }
    } else if (depth === 'deep') {
      const verdict = await repoVerdict(row, ctx, rootPath)
      if (verdict === null) return { ok: false, reason: 'unreadable' }
      const mine = verdict.dirs.get(lowerOf(row.rel_path))
      if (mine === undefined) return { ok: false, reason: 'rule-changed' }
      if (mine.state === 'held-recent' || (verdict.recent && mine.state !== 'listed')) return { ok: false, reason: 'recent' }
      if (mine.rule !== row.rule || mine.state !== 'listed') return { ok: false, reason: 'rule-changed' }
      // 바로 지움은 다시 지은 명령으로도 여전히 바로 지움이어야 합니다.
      if (way === 'purge' && wayOf({ rule: mine.rule, name: row.name, remake: mine.remake }) !== 'purge') return { ok: false, reason: 'rule-changed' }
    }
    // ⑨ 폴더(deep)의 안. 바로 지움 줄은 지우는 함수(purgeDir)의 첫 돌기가 같은 것을 봅니다 — 같은 폴더를 겹쳐 걷지 않습니다.
    let count: dk.DirCount | null = null
    if (way === 'trash' && abs.length > LIMITS.cleanupTrashPathMax) return { ok: false, reason: 'too-long' }
    if (isDir && depth === 'deep' && way === 'trash') {
      const isParts = dk.PARTS_DIR_NAMES.has(lowerOf(row.name))
      count = await dk.countDir(abs, { rootDev: (await dk.devOf(abs)) ?? '', maxEntries: COUNT_MAX_ENTRIES, maxDepth: COUNT_MAX_DEPTH, names: !isParts })
      if (count.reparse > 0) return { ok: false, reason: 'has-reparse' }
      if (count.cut || count.unreadable > 0) return { ok: false, reason: 'unreadable' }
      if (count.files !== n(row.file_count) || count.bytes !== n(row.size_bytes) || count.sharedBytes !== n(row.shared_bytes)) return { ok: false, reason: 'changed' }
      if (count.newestMs !== null && count.newestMs > ctx.startedMs) return { ok: false, reason: 'changed' }
      if (count.links > 0) return { ok: false, reason: 'has-link' }
      if (count.longestPath > TRASH_INNER_PATH_MAX) return { ok: false, reason: 'too-long' }
      if (count.secretName !== null) return { ok: false, reason: 'secret', detail: count.secretName }
      if (count.personalName !== null) return { ok: false, reason: 'personal', detail: count.personalName }
    }
    way = wayOf(row)
    const trashBytes = !isDir ? stat.size : count !== null ? count.fullBytes : n(row.size_bytes) + n(row.shared_bytes)
    return { ok: true, abs, way, trashBytes, stat, count }
  }

  const recycleItemOf = (row: FindingRow, checked: Extract<Recheck, { ok: true }>): dk.RecycleItem => ({ path: checked.abs, kind: row.entry_kind === 'dir' ? 'dir' : 'file', bytes: checked.trashBytes, mtimeMs: row.entry_kind === 'dir' ? null : checked.stat.mtimeMs })

  // ───────────────────────────── 계획 ─────────────────────────────

  /**
   * 줄들을 지금 다시 보고(cheap) 길마다 가릅니다. 아무것도 바꾸지 않습니다.
   * fixedPurge 가 있으면(실행의 들머리) 바로 지움은 그 줄들 그대로입니다 — 다시 자르지 않습니다.
   */
  async function compute(scan: DiskScanTable, fence: dk.Fence, seqsIn: readonly number[], fixedPurge: ReadonlySet<number> | null): Promise<Computed> {
    const seqs = [...new Set(seqsIn)].sort((a, b) => a - b)
    const ctx = await contextOf(scan, fence, new Set(seqs))
    const rows = new Map<number, FindingRow>()
    for (const part of chunked(seqs, KEY_CHUNK)) for (const row of await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scan.id).where('seq', 'in', part).execute()) rows.set(row.seq, row)
    const out: Computed = { seqs, purge: [], trash: [], ask: [], purgeLeft: [], skipped: [], sums: { purge: zero(), trash: zero(), ask: zero() }, session: null }
    const purgeAll: PlanLineIn[] = []
    const trashAll: Array<PlanLineIn & { checked: Extract<Recheck, { ok: true }> }> = []
    for (const seq of seqs) {
      const row = rows.get(seq)
      if (row === undefined) {
        out.skipped.push({ row: null, seq, reason: 'not-listed', detail: null })
        continue
      }
      const checked = await recheckLine(row, ctx, 'cheap')
      if (!checked.ok) {
        out.skipped.push({ row, seq, reason: checked.reason, detail: checked.detail ?? null })
        continue
      }
      const line: PlanLineIn = { row, way: checked.way, ask: confidenceOf(row.rule) === 'ask' }
      if (checked.way === 'purge') purgeAll.push(line)
      else trashAll.push({ ...line, checked })
    }
    // 바로 지우는 폴더: 큰 것부터 윗선까지만. 나머지는 이번 계획에 담지 않습니다(오류가 아닙니다).
    purgeAll.sort((a, b) => n(b.row.size_bytes) - n(a.row.size_bytes) || a.row.seq - b.row.seq)
    purgeAll.forEach((line, at) => {
      const take = fixedPurge === null ? at < LIMITS.cleanupMaxPurgeDirs : fixedPurge.has(line.row.seq)
      ;(take ? out.purge : out.purgeLeft).push(line)
    })
    // 휴지통: '물어봐야 함'이 아닌 것을 먼저, 그 뒤에 '물어봐야 함'을 같은 미리 보기 세션으로 봅니다(자리는 더해 가며 봅니다).
    trashAll.sort((a, b) => Number(a.ask) - Number(b.ask) || n(b.row.size_bytes) - n(a.row.size_bytes) || a.row.seq - b.row.seq)
    if (trashAll.length > 0) {
      const session = await m.recycleBin.open()
      out.session = session
      for (const line of trashAll) {
        const reply = session.ok ? await session.probe(recycleItemOf(line.row, line.checked)) : { r: 'trash-unavailable', pre: 0, post: 0 }
        if (reply.r === 'ok') (line.ask ? out.ask : out.trash).push({ row: line.row, way: 'trash', ask: line.ask })
        else out.skipped.push({ row: line.row, seq: line.row.seq, reason: BIN_REASONS[reply.r] ?? 'trash-unavailable', detail: null })
      }
    }
    out.sums = { purge: sumOf(out.purge), trash: sumOf(out.trash), ask: sumOf(out.ask) }
    return out
  }

  function planOf(scan: DiskScanTable, made: Computed, planId: string, expiresAt: number): v1.DiskCleanupPlan {
    // 표: 규칙 × 길
    const table = new Map<string, { rule: v1.DiskRule; way: v1.DiskCleanupWay; count: number; bytes: number; top: FindingRow; places: Set<string> }>()
    for (const line of [...made.purge, ...made.trash, ...made.ask]) {
      const key = `${line.row.rule}\u0000${line.way}`
      const mine = table.get(key)
      const bytes = n(line.row.size_bytes)
      const place = `${line.row.root_key}\u0000${line.row.repo_rel ?? ''}`
      if (mine === undefined) table.set(key, { rule: line.row.rule as v1.DiskRule, way: line.way, count: 1, bytes, top: line.row, places: new Set([place]) })
      else {
        mine.count += 1
        mine.bytes += bytes
        mine.places.add(place)
        if (bytes > n(mine.top.size_bytes)) mine.top = line.row
      }
    }
    const lines: v1.DiskCleanupPlanLine[] = [...table.values()]
      .map((one) => {
        const isDir = one.top.entry_kind === 'dir'
        return { rule: one.rule, confidence: confidenceOf(one.rule), way: one.way, count: one.count, bytes: one.bytes, example: isDir ? (one.top.repo_name ?? one.top.name) : one.top.name, places: isDir ? one.places.size : null }
      })
      .sort((a, b) => Number(b.way === 'purge') - Number(a.way === 'purge') || b.bytes - a.bytes || b.count - a.count)
    const purgeDirs: v1.DiskCleanupPurgeDir[] = made.purge.map((line) => {
      const abs = pathOf(line.row.root_path, line.row.rel_path)
      return { repoName: line.row.repo_name ?? '', folderPath: dirname(abs), name: line.row.name, bytes: n(line.row.size_bytes), fileCount: line.row.file_count === null ? null : n(line.row.file_count), remake: line.row.remake ?? '' }
    })
    const remakes = new Map<string, number>()
    for (const dir of purgeDirs) remakes.set(dir.remake, (remakes.get(dir.remake) ?? 0) + 1)
    const remakeSample = [...remakes.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null
    const skipped = new Map<Reason, { count: number; bytes: number; dir: boolean }>()
    const trashOff = new Map<string, string>()
    for (const one of made.skipped) {
      const mine = skipped.get(one.reason) ?? { count: 0, bytes: 0, dir: false }
      skipped.set(one.reason, { count: mine.count + 1, bytes: mine.bytes + n(one.row?.size_bytes), dir: mine.dir || one.row?.entry_kind === 'dir' })
      if (one.row !== null && TRASH_OFF_REASONS.has(one.reason) && !trashOff.has(one.row.place_label)) trashOff.set(one.row.place_label, reasonText(one.reason, null, false))
    }
    const noRemake = made.trash.filter((line) => line.row.rule === 'parts-dir')
    return {
      planId,
      scanId: scan.id,
      expiresAt: iso(expiresAt) as string,
      scannedAt: iso(scan.finished_at ?? scan.started_at) as string,
      picked: made.seqs.length,
      purge: made.sums.purge,
      trash: made.sums.trash,
      ask: made.sums.ask,
      trashDirs: made.trash.filter((line) => line.row.entry_kind === 'dir').length,
      askDirs: made.ask.filter((line) => line.row.entry_kind === 'dir').length,
      lines,
      purgeDirs,
      purgeLeft: sumOf(made.purgeLeft),
      noRemake: sumOf(noRemake),
      remakeSample,
      skipped: [...skipped.entries()].map(([reason, one]) => ({ reason, text: reasonText(reason, null, false), count: one.count, bytes: one.bytes })).sort((a, b) => b.count - a.count || b.bytes - a.bytes),
      trashOff: [...trashOff.entries()].map(([label, text]) => ({ label, text })),
    }
  }

  function keepPlan(scope: Scope, scan: DiskScanTable, made: Computed): v1.DiskCleanupPlan {
    const planId = ids.newId('diskPlan')
    const expiresAt = clock.now() + LIMITS.cleanupPlanMinutes * 60_000
    plans.set(scope.workspaceId, { planId, workspaceId: scope.workspaceId, scanId: scan.id, seqs: made.seqs, purgeSeqs: made.purge.map((line) => line.row.seq), expiresAt })
    return planOf(scan, made, planId, expiresAt)
  }

  async function plan(scope: Scope, body: v1.DiskCleanupPlanBody): Promise<v1.DiskCleanupPlan> {
    const mine: Busy = { kind: 'plan' }
    claim(mine)
    let session: dk.RecycleSession | null = null
    try {
      const { fence, scan } = await entry(scope)
      if (scan.id !== body.scanId) throw new RagdbError('conflict', CLEANUP_RESULT_CHANGED_MESSAGE)
      const made = await compute(scan, fence, body.seqs, null)
      session = made.session
      return keepPlan(scope, scan, made)
    } finally {
      await session?.close().catch(() => undefined)
      m.slot.release(mine)
    }
  }

  // ───────────────────────────── 장부 고침 ─────────────────────────────

  type Trx = Parameters<Parameters<typeof store.write>[0]>[0]

  /** 찾은 줄의 상태를 바꾸고(listed 일 때만) 합계를 그 줄만큼 고칩니다. 비운 자리는 크기 줄에서도 지웁니다 */
  async function moveFinding(trx: Trx, scanId: string, item: Pick<ItemRow, 'seq' | 'root_key' | 'path_key' | 'rule' | 'size_bytes' | 'shared_bytes'>, state: 'removed' | 'changed' | 'partial' | 'unverified'): Promise<void> {
    const changed = await trx.updateTable('disk_finding').set({ state }).where('scan_id', '=', scanId as DiskScanId).where('seq', '=', item.seq).where('state', '=', 'listed').executeTakeFirst()
    if (Number(changed.numUpdatedRows ?? 0) === 0) return
    const fresh = await trx.selectFrom('disk_scan').select('summary_json').where('id', '=', scanId as DiskScanId).executeTakeFirst()
    if (fresh !== undefined) {
      const summary = parseJson<Partial<ScanSummary>>(fresh.summary_json, {})
      const to: SumBucket = state === 'removed' ? 'removed' : state === 'changed' ? 'changed' : 'broken'
      m.moveLine(summary, item, 'listed', to)
      await trx.updateTable('disk_scan').set({ summary_json: JSON.stringify(summary) }).where('id', '=', scanId as DiskScanId).execute()
    }
    if (state === 'removed') {
      // 비운 자리와 그 아래의 크기 줄을 지웁니다(윗폴더의 크기는 고치지 않습니다).
      const prefix = `${item.path_key}/`
      await trx.deleteFrom('disk_size_row').where('scan_id', '=', scanId as DiskScanId).where('root_key', '=', item.root_key).where((eb) => eb.or([eb('path_key', '=', item.path_key), eb.and([eb('path_key', '>=', prefix), eb('path_key', '<', `${item.path_key}0`)])])).execute()
    }
  }

  /** 줄의 끝 → 찾은 줄의 상태(바꾸지 않으면 null) */
  function findingStateOf(outcome: Outcome, reason: Reason | null, touched: boolean): 'removed' | 'changed' | 'partial' | 'unverified' | null {
    if (outcome === 'purged' || outcome === 'trashed') return 'removed'
    if (outcome === 'partial') return 'partial'
    if (outcome === 'unverified') return touched ? 'unverified' : null
    if (outcome === 'skipped' && reason !== null && REALLY_CHANGED.has(reason)) return 'changed'
    return null
  }

  // ───────────────────────────── 실행 ─────────────────────────────

  const itemOf = (runId: DiskCleanupId, no: number, row: FindingRow, way: v1.DiskCleanupWay, outcome: Outcome, reason: Reason | null, detail: string | null, finishedAt: number | null): ItemRow => ({
    run_id: runId,
    no,
    workspace_id: row.workspace_id,
    seq: row.seq,
    root_key: row.root_key,
    root_path: row.root_path,
    rel_path: row.rel_path,
    path_key: row.path_key,
    name: row.name,
    entry_kind: row.entry_kind === 'dir' ? 'dir' : 'file',
    rule: row.rule,
    way,
    size_bytes: row.size_bytes === null ? null : n(row.size_bytes),
    shared_bytes: row.shared_bytes === null ? null : n(row.shared_bytes),
    file_count: row.file_count === null ? null : n(row.file_count),
    mtime_ms: row.mtime_ms,
    remake: row.remake,
    repo_name: row.repo_name,
    outcome,
    reason,
    detail,
    started_at: null,
    finished_at: finishedAt,
  })

  async function run(scope: Scope, body: v1.DiskCleanupRunBody): Promise<v1.DiskCleanupStart> {
    const runId = ids.newId('diskCleanup')
    const mine: Extract<Busy, { kind: 'run' }> = { kind: 'run', id: runId, workspaceId: scope.workspaceId, stop: false, session: null, done: Promise.resolve() }
    claim(mine)
    let started = false
    let session: dk.RecycleSession | null = null
    try {
      const { fence, scan } = await entry(scope)
      const stored = plans.get(scope.workspaceId)
      // 계획은 한 번 쓰면 버립니다.
      if (stored !== undefined && stored.planId === body.planId) plans.delete(scope.workspaceId)
      if (stored === undefined || stored.planId !== body.planId || stored.scanId !== scan.id) return { started: false, why: 'plan-expired', plan: null }
      if (stored.expiresAt < clock.now()) {
        const again = await compute(scan, fence, stored.seqs, null)
        session = again.session
        return { started: false, why: 'plan-expired', plan: keepPlan(scope, scan, again) }
      }
      // 지금 다시 셈한 숫자가 확인 장의 숫자와 모두 같아야 합니다.
      const made = await compute(scan, fence, stored.seqs, new Set(stored.purgeSeqs))
      session = made.session
      const trashLines = body.includeAsk ? [...made.trash, ...made.ask] : made.trash
      const trash = sumOf(trashLines)
      const same = made.sums.purge.count === body.purge.count && made.sums.purge.bytes === body.purge.bytes && trash.count === body.trash.count && trash.bytes === body.trash.bytes
      if (!same || (made.purge.length === 0 && trashLines.length === 0)) {
        if (same) return { started: false, why: 'plan-changed', plan: keepPlan(scope, scan, made) }
        await session?.close().catch(() => undefined)
        const again = await compute(scan, fence, stored.seqs, null)
        session = again.session
        return { started: false, why: 'plan-changed', plan: keepPlan(scope, scan, again) }
      }
      // 차례: 휴지통(파일 → 폴더) → 바로 지움은 맨 끝(되돌릴 수 없는 것을 가장 늦게).
      const order = [...trashLines.filter((line) => line.row.entry_kind !== 'dir'), ...trashLines.filter((line) => line.row.entry_kind === 'dir'), ...made.purge]
      const now = clock.now()
      const items: ItemRow[] = order.map((line, no) => itemOf(runId, no, line.row, line.way, 'pending', null, null, null))
      // 계획에서 미리 뺀 줄도 까닭과 함께 적습니다. 체크하지 않은 '물어봐야 함' 줄과 윗선에 밀린 폴더는 적지 않습니다(이번에 하려던 것이 아닙니다).
      const preSkipped = made.skipped.filter((one): one is typeof one & { row: FindingRow } => one.row !== null && (body.includeAsk || confidenceOf(one.row.rule) !== 'ask'))
      for (const one of preSkipped) items.push(itemOf(runId, items.length, one.row, wayOf(one.row), 'skipped', one.reason, one.detail, now))
      const planned = { purge: made.sums.purge, trash, total: order.length }
      const ctx = await contextOf(scan, fence, new Set(order.map((line) => line.row.seq)))
      await store.write(async (trx) => {
        await trx.insertInto('disk_cleanup_run').values({ id: runId, workspace_id: scope.workspaceId as DiskCleanupRunTable['workspace_id'], scan_id: scan.id, status: 'running', error: null, planned_json: JSON.stringify(planned), totals_json: null, drives_json: null, started_at: now, finished_at: null, member_id: scope.memberId as DiskCleanupRunTable['member_id'] }).execute()
        for (const part of chunked(items, INSERT_CHUNK)) await trx.insertInto('disk_cleanup_item').values(part).execute()
        // 미리 뺀 줄 가운데 "정말 바뀐 까닭"인 것은 찾은 줄도 바뀐 것으로 적습니다.
        for (const one of preSkipped) if (REALLY_CHANGED.has(one.reason)) await moveFinding(trx, scan.id, one.row, 'changed')
      })
      mine.session = session
      live = { id: runId, step: 'trash', current: null }
      started = true
      // 요청은 바로 답하고, 비우기는 뒤에서 돕니다.
      mine.done = work(mine, scan, ctx, items.slice(0, order.length)).finally(() => {
        if (live?.id === runId) live = null
        m.slot.release(mine)
      })
      return { started: true, state: await stateOf(scope, runId) }
    } finally {
      if (!started) {
        await session?.close().catch(() => undefined)
        m.slot.release(mine)
      }
    }
  }

  /** 뒤에서 도는 일: 줄마다 다시 확인(deep) → 시작 적기 → 지우기 → 다시 보기 → 끝 적기 */
  async function work(mine: Extract<Busy, { kind: 'run' }>, scan: DiskScanTable, ctx: RecheckContext, items: readonly ItemRow[]): Promise<void> {
    const runId = mine.id as DiskCleanupId
    let halt: string | null = null
    const touchedRoots = new Map<string, string>()
    /** 닫힌 뒤에는 쓰지 않습니다(그 줄은 started 로 남고, 다음에 켤 때의 쓸기가 닫습니다) */
    const write = async (fn: (trx: Trx) => Promise<void>): Promise<boolean> => {
      if (m.isClosed()) return false
      await store.write(fn)
      return true
    }
    /** 지금 적으려는 끝. 적다가 던지면 catch 가 이 값으로 다시 적습니다(이미 지운 줄이 '하는 중'으로 남지 않게) */
    let intended: KnownEnd | null = null
    const finishItem = async (item: ItemRow, outcome: Outcome, reason: Reason | null, detail: string | null, touched: boolean): Promise<boolean> => {
      intended = { no: item.no, outcome, reason, detail, touched }
      const wrote = await write(async (trx) => {
        await trx.updateTable('disk_cleanup_item').set({ outcome, reason, detail, finished_at: clock.now() }).where('run_id', '=', runId).where('no', '=', item.no).execute()
        const state = findingStateOf(outcome, reason, touched)
        if (state !== null) await moveFinding(trx, scan.id, item, state)
      })
      intended = null
      return wrote
    }
    try {
      for (const item of items) {
        if (m.isClosed()) return
        if (halt !== null || mine.stop) {
          if (!(await finishItem(item, 'not-run', halt !== null ? 'halted' : 'stopped', null, false))) return
          continue
        }
        if (live !== null) live = { ...live, step: item.way === 'purge' ? 'purge' : 'trash', current: currentText(item.name, item.entry_kind === 'dir' ? item.repo_name : null) }
        const row = await db.selectFrom('disk_finding').selectAll().where('scan_id', '=', scan.id).where('seq', '=', item.seq).executeTakeFirst()
        const checked: Recheck = row === undefined ? { ok: false, reason: 'not-listed' } : await recheckLine(row, ctx, 'deep')
        if (!checked.ok || row === undefined) {
          const failed = checked as Extract<Recheck, { ok: false }>
          if (!(await finishItem(item, 'skipped', failed.reason, failed.detail ?? null, false))) return
          continue
        }
        // 다시 확인하는 사이에 길이 달라졌으면 손대지 않습니다(계획에서 본 길 그대로만 갑니다).
        if (checked.way !== item.way) {
          if (!(await finishItem(item, 'skipped', 'rule-changed', null, false))) return
          continue
        }
        const parts = dk.cleanupRelParts(item.rel_path) as string[]
        // 줄을 건드리기 전에 '시작'을 적습니다.
        if (!(await write(async (trx) => void (await trx.updateTable('disk_cleanup_item').set({ outcome: 'started', started_at: clock.now() }).where('run_id', '=', runId).where('no', '=', item.no).execute())))) return

        if (item.way === 'purge') {
          const result = await dk.purgeDir(item.root_path, parts, { files: n(item.file_count), bytes: n(item.size_bytes), sharedBytes: n(item.shared_bytes), notAfterMs: ctx.startedMs })
          if (result.done) {
            touchedRoots.set(item.root_key, item.root_path)
            if (!(await finishItem(item, 'purged', null, null, true))) return
          } else if (result.why === 'refused') {
            if (!(await finishItem(item, 'skipped', result.reason === 'name' ? 'bad-name' : result.reason, null, false))) return
          } else {
            touchedRoots.set(item.root_key, item.root_path)
            if (!(await finishItem(item, 'partial', 'left-behind', `${result.left}/${result.files}/${result.bytes}/${result.code}`, true))) return
          }
          continue
        }

        // 휴지통: 세션은 실행 한 번에 하나를 열어 끝까지 씁니다(시간 넘김으로 끝냈으면 새로 엽니다).
        if (mine.session === null) mine.session = await m.recycleBin.open()
        const session = mine.session
        if (!session.ok) {
          halt = `${CLEANUP_HALT_TRASH_MESSAGE}${haltWhy(session.why)}`
          if (!(await finishItem(item, 'failed', 'trash-unavailable', null, false))) return
          continue
        }
        const isDir = item.entry_kind === 'dir'
        const reply = await session.send(recycleItemOf(row, checked), isDir ? dk.RECYCLE_TIMEOUTS.sendDir : dk.RECYCLE_TIMEOUTS.sendFile)
        // 답이 무엇이든 원래 자리를 다시 봅니다.
        const after = await dk.statTarget(item.root_path, parts)
        let look: 'gone' | 'same' | 'differs'
        if (!after.found) look = after.why === 'vanished' ? 'gone' : 'differs'
        else if (!isDir) look = after.kind === 'file' && after.size === checked.stat.size && after.mtimeMs === checked.stat.mtimeMs ? 'same' : 'differs'
        else {
          const again = after.kind !== 'dir' ? null : await dk.countDir(checked.abs, { rootDev: (await dk.devOf(checked.abs)) ?? '', maxEntries: COUNT_MAX_ENTRIES, maxDepth: COUNT_MAX_DEPTH, names: false })
          look = again !== null && checked.count !== null && again.files === checked.count.files && again.bytes === checked.count.bytes && again.sharedBytes === checked.count.sharedBytes ? 'same' : 'differs'
        }
        if (reply.r === 'timeout') {
          // 시간이 넘어 끝낸 세션은 버립니다. 남은 줄이 있으면 새로 엽니다.
          await session.close(0).catch(() => undefined)
          mine.session = null
        }
        const unverified = async (): Promise<boolean> => {
          halt = CLEANUP_HALT_UNVERIFIED_MESSAGE
          touchedRoots.set(item.root_key, item.root_path)
          return finishItem(item, 'unverified', 'unverified', look === 'differs' && isDir ? 'partly-moved' : null, true)
        }
        let wrote: boolean
        if (reply.r === 'recycled') {
          if (look === 'gone') {
            touchedRoots.set(item.root_key, item.root_path)
            wrote = await finishItem(item, 'trashed', null, null, true)
          } else if (look === 'same') wrote = await finishItem(item, 'failed', 'failed', 'still-there', false)
          else wrote = await unverified()
        } else if (reply.r === 'missing') wrote = await finishItem(item, 'skipped', 'vanished', null, false)
        else if (reply.r === 'changed') wrote = await finishItem(item, 'skipped', look === 'gone' ? 'vanished' : 'changed', null, false)
        else if (look !== 'same') wrote = await unverified()
        else if (reply.r === 'still-there') wrote = await finishItem(item, 'failed', 'failed', 'still-there', false)
        else if (BIN_REASONS[reply.r] !== undefined) wrote = await finishItem(item, 'skipped', BIN_REASONS[reply.r] as Reason, null, false)
        else if (/^failed:[0-9a-fA-F]{8}$/.test(reply.r)) {
          const why = failedReason(reply.r.slice('failed:'.length))
          wrote = await finishItem(item, 'failed', why.reason, why.detail, false)
        } else if (reply.r === 'timeout') wrote = await finishItem(item, 'failed', 'failed', 'timeout', false)
        else {
          // 스크립트를 부를 수 없거나 줄을 읽지 못했습니다: 그대로 있음을 봤으니 '못 함'으로 적고 멈춥니다.
          halt = `${CLEANUP_HALT_TRASH_MESSAGE}${haltWhy(reply.r === 'trash-unavailable' ? session.why : 'script-error')}`
          wrote = await finishItem(item, 'failed', 'trash-unavailable', reply.detail ?? null, false)
        }
        if (!wrote) return
      }
      // ── finishing: 세션을 닫고, 손댄 드라이브의 남은 공간을 다시 재고, 합계 · 상태를 적습니다.
      if (live !== null) live = { ...live, step: 'finishing', current: null }
      await mine.session?.close().catch(() => undefined)
      mine.session = null
      const free = await measureFree(scan.id, touchedRoots)
      const totals = await totalsOf(runId)
      const status: v1.DiskCleanupState['status'] = halt !== null ? 'halted' : totals.stopped > 0 ? 'stopped' : 'done'
      await write(async (trx) => {
        await applyFree(trx, scan.id, free.freeNow)
        await trx.updateTable('disk_cleanup_run').set({ status, error: halt, totals_json: JSON.stringify(totals.totals), drives_json: JSON.stringify(free.drives), finished_at: clock.now() }).where('id', '=', runId).where('status', '=', 'running').execute()
      })
    } catch (error) {
      // 뜻밖의 오류: 끝을 적지 못한 줄을 먼저 정직하게 닫은 뒤에 비우기를 '실패'로 닫습니다.
      //   - 적으려다 못 적은 끝(intended)은 그 값 그대로 다시 적습니다(이미 지운 줄이 '하는 중'으로 남지 않습니다).
      //   - 시작만 적힌 줄은 쓸기와 같은 표로 디스크를 보고 닫습니다. 차례가 오지 않은 줄은 '하지 않음'입니다.
      // 여기서도 닫지 못하면(장부에 쓸 수 없음) 비우기를 running 으로 둔 채 까닭만 기억해 두고, 자리를 놓은 뒤의 쓸기가 닫습니다.
      const message = `비우다가 멈췄습니다(${(error instanceof Error ? error.message : String(error)).slice(0, 200)})`
      await mine.session?.close(0).catch(() => undefined)
      mine.session = null
      if (m.isClosed()) return
      crashed.set(runId, message)
      try {
        if (await closeOpenRun(runId, { why: 'interrupted', error: message, known: intended, touchedRoots })) crashed.delete(runId)
      } catch {
        // 그대로 둡니다: status 는 running, 줄은 pending · started. sweepRuns 가 다음에 읽을 때 닫습니다.
      }
    }
  }

  /** 손댄 드라이브의 남은 공간을 다시 잽니다(디스크만 봅니다) */
  async function measureFree(scanId: string, touchedRoots: ReadonlyMap<string, string>): Promise<{ drives: v1.DiskCleanupState['drives']; freeNow: Map<string, { freeBytes: number; totalBytes: number }> }> {
    const drives: v1.DiskCleanupState['drives'] = []
    const freeNow = new Map<string, { freeBytes: number; totalBytes: number }>()
    if (touchedRoots.size === 0) return { drives, freeNow }
    const summary = m.summaryOf((await db.selectFrom('disk_scan').select('summary_json').where('id', '=', scanId as DiskScanId).executeTakeFirst()) ?? { summary_json: null })
    for (const [rootKey, rootPath] of touchedRoots) {
      const before = (summary.drives ?? []).find((drive) => toRootKey(drive.path) === rootKey)
      const space = await m.freeSpaceOf(rootPath).catch(() => null)
      if (space !== null) freeNow.set(rootKey, space)
      drives.push({ label: before?.label ?? rootPath, freeBefore: before?.freeBytes ?? null, freeAfter: space?.freeBytes ?? null, totalBytes: space?.totalBytes ?? before?.totalBytes ?? null })
    }
    return { drives, freeNow }
  }

  /** 다시 잰 남은 공간을 찾기 결과의 드라이브 줄에 적습니다 */
  async function applyFree(trx: Trx, scanId: string, freeNow: ReadonlyMap<string, { freeBytes: number; totalBytes: number }>): Promise<void> {
    if (freeNow.size === 0) return
    const fresh = await trx.selectFrom('disk_scan').select('summary_json').where('id', '=', scanId as DiskScanId).executeTakeFirst()
    if (fresh === undefined) return
    const now = parseJson<Partial<ScanSummary>>(fresh.summary_json, {})
    for (const drive of now.drives ?? []) {
      const space = freeNow.get(toRootKey(drive.path))
      if (space === undefined) continue
      drive.freeBytes = space.freeBytes
      drive.totalBytes = space.totalBytes
      drive.otherBytes = Math.max(0, space.totalBytes - space.freeBytes - (drive.bytes - (drive.removed?.bytes ?? 0)))
    }
    now.freeAsOf = 'cleanup'
    await trx.updateTable('disk_scan').set({ summary_json: JSON.stringify(now) }).where('id', '=', scanId as DiskScanId).execute()
  }

  const haltWhy = (why: string): string =>
    why === 'restricted' ? ' 윈도우의 정책이 스크립트를 제한하고 있습니다.' : why === 'not-interactive' ? ' 화면이 없는 세션에서는 휴지통을 쓸 수 없습니다.' : ' 보안 프로그램이나 정책이 막았을 수 있습니다.'

  // ───────────────────────────── 읽는 길 ─────────────────────────────

  /** 줄에서 센 합계. stopped 는 [그만]으로 차례가 오지 않은 줄 수 */
  async function totalsOf(runId: DiskCleanupId): Promise<{ totals: v1.DiskCleanupTotals; skippedWhy: Array<{ reason: Reason; count: number }>; stopped: number }> {
    const rows = await db
      .selectFrom('disk_cleanup_item')
      .select(['outcome', 'reason'])
      .select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.sum<number>('size_bytes').as('bytes')])
      .where('run_id', '=', runId)
      .groupBy(['outcome', 'reason'])
      .execute()
    const totals: v1.DiskCleanupTotals = { purged: zero(), trashed: zero(), skipped: zero(), failed: zero(), partial: zero(), unverified: zero(), notRun: zero() }
    const why = new Map<Reason, number>()
    let stopped = 0
    for (const row of rows) {
      const key = row.outcome === 'not-run' || row.outcome === 'pending' ? 'notRun' : row.outcome === 'started' ? null : (row.outcome as keyof v1.DiskCleanupTotals)
      if (key !== null && totals[key] !== undefined) totals[key] = { count: totals[key].count + n(row.n), bytes: totals[key].bytes + n(row.bytes) }
      if (row.outcome === 'skipped' && row.reason !== null) why.set(row.reason as Reason, (why.get(row.reason as Reason) ?? 0) + n(row.n))
      if (row.outcome === 'not-run' && row.reason === 'stopped') stopped += n(row.n)
    }
    return { totals, skippedWhy: [...why.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count), stopped }
  }

  const workspaceNames = new Map<string, string>()
  async function workspaceName(id: string): Promise<string> {
    const known = workspaceNames.get(id)
    if (known !== undefined) return known
    const row = await db.selectFrom('workspace').select('name').where('id', '=', id as DiskScanTable['workspace_id']).executeTakeFirst()
    const name = row?.name ?? ''
    workspaceNames.set(id, name)
    return name
  }

  async function stateOfRun(scope: Pick<Scope, 'workspaceId'>, row: DiskCleanupRunTable): Promise<v1.DiskCleanupState> {
    const planned = parseJson<{ purge?: Sum; trash?: Sum; total?: number }>(row.planned_json, {})
    const counted = await totalsOf(row.id)
    const total = n(planned.total ?? n(planned.purge?.count) + n(planned.trash?.count))
    // 실행하려던 줄(번호가 total 보다 작은 줄) 가운데 끝을 적은 줄 수
    const doneRow = await db.selectFrom('disk_cleanup_item').select((eb) => eb.fn.countAll<number>().as('n')).where('run_id', '=', row.id).where('no', '<', total).where('outcome', 'not in', ['pending', 'started']).executeTakeFirst()
    const mine = live !== null && live.id === row.id && row.status === 'running' ? live : null
    return {
      cleanupId: row.id,
      scanId: row.scan_id,
      workspaceName: await workspaceName(row.workspace_id),
      mine: row.workspace_id === scope.workspaceId,
      status: row.status as v1.DiskCleanupState['status'],
      step: mine?.step ?? (row.status === 'running' ? 'checking' : 'finishing'),
      error: row.error,
      progress: { total, done: Math.min(total, n(doneRow?.n)), current: mine?.current ?? null },
      planned: { purge: planned.purge ?? zero(), trash: planned.trash ?? zero() },
      totals: row.totals_json === null ? counted.totals : parseJson<v1.DiskCleanupTotals>(row.totals_json, counted.totals),
      skippedWhy: counted.skippedWhy.map((one) => ({ reason: one.reason, text: reasonText(one.reason, null, false), count: one.count })),
      drives: row.status === 'running' ? [] : parseJson<v1.DiskCleanupState['drives']>(row.drives_json, []),
      startedAt: iso(row.started_at) as string,
      finishedAt: iso(row.finished_at),
    }
  }

  /** 비우기 하나(어느 작업 공간의 것이든 — 이 PC 의 디스크는 하나입니다) */
  async function loadRun(id: string): Promise<DiskCleanupRunTable> {
    const row = await db.selectFrom('disk_cleanup_run').selectAll().where('id', '=', id as DiskCleanupId).executeTakeFirst()
    if (row === undefined) throw new RagdbError('not_found', `비우기를 찾지 못했습니다: ${id}`)
    return row
  }

  async function stateOf(scope: Pick<Scope, 'workspaceId'>, id: string): Promise<v1.DiskCleanupState> {
    await sweepRuns()
    return stateOfRun(scope, await loadRun(id))
  }

  async function stopRun(scope: Scope, id: string): Promise<v1.DiskCleanupState> {
    await loadRun(id)
    const busy = m.slot.busy
    // 다음 줄부터 멈춥니다(지금 줄은 끝까지 갑니다).
    if (busy !== null && busy.kind === 'run' && busy.id === id) busy.stop = true
    return stateOfRun(scope, await loadRun(id))
  }

  async function info(scope: Pick<Scope, 'workspaceId'>): Promise<v1.DiskCleanupInfo> {
    const setting = await enabledRow(scope.workspaceId)
    const enabled = setting !== null && Number(setting.enabled) === 1
    const busy = m.slot.busy
    let row = busy !== null && busy.kind === 'run' ? await db.selectFrom('disk_cleanup_run').selectAll().where('id', '=', busy.id as DiskCleanupId).executeTakeFirst() : undefined
    row ??= await db.selectFrom('disk_cleanup_run').selectAll().where('workspace_id', '=', scope.workspaceId as DiskCleanupRunTable['workspace_id']).orderBy('started_at', 'desc').executeTakeFirst()
    return { enabled, enabledAt: setting !== null && enabled ? iso(setting.changed_at) : null, run: row === undefined ? null : await stateOfRun(scope, row) }
  }

  async function setSetting(scope: Scope, body: v1.DiskCleanupSettingBody): Promise<v1.DiskCleanupInfo> {
    // 비우는 중에는 끄지 않습니다.
    if (!body.enabled && m.slot.busy !== null && m.slot.busy.kind === 'run') throw new RagdbError('conflict', CLEANUP_BUSY_LATER_MESSAGE)
    const now = clock.now()
    await store.write(async (trx) => {
      await trx
        .insertInto('disk_cleanup_setting')
        .values({ workspace_id: scope.workspaceId as DiskScanTable['workspace_id'], enabled: body.enabled ? 1 : 0, changed_at: now, member_id: scope.memberId as DiskScanTable['member_id'] })
        .onConflict((oc) => oc.column('workspace_id').doUpdateSet({ enabled: body.enabled ? 1 : 0, changed_at: now, member_id: scope.memberId as DiskScanTable['member_id'] }))
        .execute()
    })
    if (!body.enabled) plans.delete(scope.workspaceId)
    return info(scope)
  }

  /** 정리 기록: 비우기마다 한 줄, 새것부터. 모든 작업 공간(이 PC 의 디스크는 하나입니다) */
  async function log(scope: Scope, query: v1.DiskCleanupLogQuery): Promise<v1.DiskCleanupLogResponse> {
    await sweepRuns()
    const counted = await db.selectFrom('disk_cleanup_run').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    const rows = await db.selectFrom('disk_cleanup_run').selectAll().orderBy('started_at', 'desc').orderBy('id', 'desc').limit(query.pageSize).offset((query.page - 1) * query.pageSize).execute()
    const runs: v1.DiskCleanupState[] = []
    for (const row of rows) runs.push(await stateOfRun(scope, row))
    return { total: n(counted?.n), page: query.page, pageSize: query.pageSize, runs }
  }

  const SHOW: Readonly<Record<Exclude<v1.DiskCleanupItemsQuery['show'], 'all'>, readonly Outcome[]>> = {
    purged: ['purged'], trashed: ['trashed'], skipped: ['skipped'], 'not-run': ['not-run', 'pending'], trouble: ['failed', 'partial', 'unverified', 'started'],
  }

  async function itemsOf(_scope: Scope, id: string, query: v1.DiskCleanupItemsQuery): Promise<v1.DiskCleanupItemsResponse> {
    await sweepRuns()
    const runRow = await loadRun(id)
    let base = db.selectFrom('disk_cleanup_item').where('run_id', '=', runRow.id)
    if (query.show !== 'all') base = base.where('outcome', 'in', [...SHOW[query.show]])
    const counted = await base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    const rows = await base.selectAll().orderBy('no', 'asc').limit(query.pageSize).offset((query.page - 1) * query.pageSize).execute()
    return {
      cleanupId: runRow.id,
      total: n(counted?.n),
      page: query.page,
      pageSize: query.pageSize,
      rows: rows.map((row) => {
        const path = pathOf(row.root_path, row.rel_path)
        const isDir = row.entry_kind === 'dir'
        return {
          seq: row.seq,
          no: row.no,
          rule: row.rule as v1.DiskRule,
          confidence: confidenceOf(row.rule),
          way: row.way as v1.DiskCleanupWay,
          kind: isDir ? 'dir' : 'file',
          name: row.name,
          path,
          folderPath: isDir ? path : dirname(path),
          sizeBytes: row.size_bytes === null ? null : n(row.size_bytes),
          fileCount: row.file_count === null ? null : n(row.file_count),
          outcome: row.outcome as Outcome,
          reason: row.reason as Reason | null,
          reasonText: row.reason === null ? null : reasonText(row.reason as Reason, row.detail, isDir),
          remake: isDir ? row.remake : null,
          repoName: isDir ? row.repo_name : null,
          at: iso(row.finished_at),
        }
      }),
    }
  }

  // ───────────────────────────── 쓸기 ─────────────────────────────

  /**
   * 서버가 꺼졌다 켜진 뒤: running 으로 남은 비우기(지금 이 프로세스가 돌리는 것은 빼고)를 '실패'로 닫습니다.
   * 디스크를 보는 일을 먼저 다 하고, 쓰는 것은 한 트랜잭션에서 status 가 아직 running 인지 다시 본 뒤에만 합니다. 한 번에 하나만 돕니다.
   */
  function sweepRuns(): Promise<void> {
    sweeping ??= sweepOnce().finally(() => {
      sweeping = null
    })
    return sweeping
  }

  async function sweepOnce(): Promise<void> {
    const busy = m.slot.busy
    const mineId = busy !== null && busy.kind === 'run' ? busy.id : null
    const stale = (await db.selectFrom('disk_cleanup_run').selectAll().where('status', '=', 'running').execute()).filter((row) => row.id !== mineId)
    for (const runRow of stale) {
      // 이 프로세스에서 뜻밖의 오류로 멈췄는데 그 자리에서 닫지 못한 것은 그 까닭 글로, 그 밖의 것은 "프로그램이 꺼졌습니다"로 닫습니다.
      const crash = crashed.get(runRow.id)
      if (await closeOpenRun(runRow.id, crash === undefined ? { why: 'server-stopped', error: CLEANUP_SERVER_STOPPED_MESSAGE } : { why: 'interrupted', error: crash })) crashed.delete(runRow.id)
    }
  }

  /**
   * running 으로 남은 비우기 하나의 "끝을 적지 못한 줄"을 닫고 비우기를 '실패'로 닫습니다. 닫았으면(또는 이미 닫혀 있으면) true.
   *   why 'server-stopped'  꺼졌다 켜진 뒤의 쓸기
   *   why 'interrupted'     도는 중 뜻밖의 오류(프로그램은 꺼지지 않았습니다). known 은 적으려다 못 적은 끝
   * 차례가 오지 않은 줄(pending)은 '하지 않음'. 시작만 적힌 줄(started)은 디스크를 보고:
   *   바로 지움   없음 → 일부만 지움 · 안이 기록과 같음 → 하지 않음 · 그 밖 → 일부만 지움
   *   휴지통      없음 → 확인하지 못함 · 폴더의 안이 다름 → 확인하지 못함(일부만 옮겨짐) · 파일의 크기 · 고친 날이 다름 → 확인하지 못함
   *               기록과 같음 → 확인하지 못함(지금은 원래 자리에 있음. 찾은 줄은 그대로 둡니다)
   */
  async function closeOpenRun(
    runId: string,
    how: { why: 'server-stopped' | 'interrupted'; error: string; known?: KnownEnd | null; touchedRoots?: ReadonlyMap<string, string> },
  ): Promise<boolean> {
    const runRow = await db.selectFrom('disk_cleanup_run').selectAll().where('id', '=', runId as DiskCleanupId).executeTakeFirst()
    if (runRow === undefined || runRow.status !== 'running') return true
    const stopped = how.why === 'server-stopped'
    const reason: Reason = stopped ? 'server-stopped' : 'failed'
    const detailOf = (what: 'gone' | 'partly-moved' | 'still-there' | 'untouched' | null): string | null => (stopped ? (what === 'untouched' ? null : what) : what === null ? 'interrupted' : `interrupted:${what}`)
    const open = await db.selectFrom('disk_cleanup_item').selectAll().where('run_id', '=', runRow.id).where('outcome', 'in', ['pending', 'started']).orderBy('no', 'asc').execute()
    const ends: Array<{ item: ItemRow; outcome: Outcome; reason: Reason | null; detail: string | null; state: 'removed' | 'changed' | 'partial' | 'unverified' | null }> = []
    for (const item of open) {
      const known = how.known ?? null
      if (known !== null && known.no === item.no) {
        ends.push({ item, outcome: known.outcome, reason: known.reason, detail: known.detail, state: findingStateOf(known.outcome, known.reason, known.touched) })
        continue
      }
      if (item.outcome === 'pending') {
        ends.push({ item, outcome: 'not-run', reason: stopped ? 'server-stopped' : 'halted', detail: null, state: null })
        continue
      }
      const parts = dk.cleanupRelParts(item.rel_path)
      const stat = parts === null || parts.length === 0 ? ({ found: false, why: 'unreadable' } as const) : await dk.statTarget(item.root_path, parts)
      const isDir = item.entry_kind === 'dir'
      let sameCount: boolean | null = null
      if (stat.found && isDir) {
        const abs = pathOf(item.root_path, item.rel_path)
        const count = stat.kind !== 'dir' ? null : await dk.countDir(abs, { rootDev: (await dk.devOf(abs)) ?? '', maxEntries: COUNT_MAX_ENTRIES, maxDepth: COUNT_MAX_DEPTH, names: false })
        sameCount = count !== null && !count.cut && count.unreadable === 0 && count.files === n(item.file_count) && count.bytes === n(item.size_bytes) && count.sharedBytes === n(item.shared_bytes)
      }
      // 파일은 크기 · 고친 날이 기록과 같아야 "그대로 있다"고 적습니다(같은 이름의 다른 파일일 수 있습니다).
      const sameFile = stat.found && !isDir && stat.kind === 'file' && stat.size === n(item.size_bytes) && stat.mtimeMs === n(item.mtime_ms)
      if (item.way === 'purge') {
        if (!stat.found) ends.push({ item, outcome: 'partial', reason, detail: detailOf('gone'), state: 'partial' })
        else if (sameCount === true) ends.push({ item, outcome: 'not-run', reason, detail: detailOf('untouched'), state: null })
        else ends.push({ item, outcome: 'partial', reason, detail: detailOf(null), state: 'partial' })
      } else if (!stat.found) ends.push({ item, outcome: 'unverified', reason, detail: detailOf(stopped ? null : 'gone'), state: 'unverified' })
      else if (isDir && sameCount === false) ends.push({ item, outcome: 'unverified', reason, detail: detailOf('partly-moved'), state: 'unverified' })
      else if (!isDir && !sameFile) ends.push({ item, outcome: 'unverified', reason, detail: detailOf(null), state: 'unverified' })
      // 원래 자리에 그대로 있어도 '못 함'으로 단정하지 않습니다 — 남의 손에 남은 프로그램이 하던 항목 하나를 조금 뒤에 마저 보낼 수 있습니다.
      else ends.push({ item, outcome: 'unverified', reason, detail: detailOf('still-there'), state: null })
    }
    // 손댄 드라이브(이미 끝난 줄의 것 + 지금 닫는 줄 가운데 디스크가 달라진 것)의 남은 공간을 다시 잽니다.
    const touched = new Map<string, string>(how.touchedRoots ?? [])
    for (const end of ends) if (end.state === 'removed' || end.state === 'partial' || end.state === 'unverified') touched.set(end.item.root_key, end.item.root_path)
    const free = await measureFree(runRow.scan_id, touched)
    await store.write(async (trx) => {
      const fresh = await trx.selectFrom('disk_cleanup_run').select('status').where('id', '=', runRow.id).executeTakeFirst()
      if (fresh === undefined || fresh.status !== 'running') return
      const now = clock.now()
      for (const end of ends) {
        await trx.updateTable('disk_cleanup_item').set({ outcome: end.outcome, reason: end.reason, detail: end.detail, finished_at: now }).where('run_id', '=', runRow.id).where('no', '=', end.item.no).where('outcome', 'in', ['pending', 'started']).execute()
        if (end.state !== null) await moveFinding(trx, runRow.scan_id, end.item, end.state)
      }
      await applyFree(trx, runRow.scan_id, free.freeNow)
      await trx.updateTable('disk_cleanup_run').set({ status: 'failed', error: how.error, drives_json: JSON.stringify(free.drives), finished_at: now }).where('id', '=', runRow.id).execute()
    })
    return true
  }

  /** 서버를 닫을 때: 비우기를 다음 줄부터 멈추고 한도 안에서만 기다립니다. 안 끝나면 띄운 프로그램을 끝냅니다 */
  async function stop(onGiveUp: () => void = () => undefined): Promise<void> {
    const busy = m.slot.busy
    if (busy === null || busy.kind !== 'run') return
    busy.stop = true
    let timer: NodeJS.Timeout | undefined
    const finished = await Promise.race([busy.done.then(() => true, () => true), new Promise<boolean>((done) => (timer = setTimeout(() => done(false), m.stopWaitMs)))])
    if (timer !== undefined) clearTimeout(timer)
    if (finished) return
    // 그 뒤에 깨어난 비우기가 장부에 쓰지 않게 "닫혔음"을 먼저 세우고, 띄운 프로그램을 끝냅니다.
    onGiveUp()
    await busy.session?.close(0).catch(() => undefined)
  }

  return { info, setting: setSetting, plan, run, state: stateOf, stopRun, log, items: itemsOf, sweepRuns, stop }
}
