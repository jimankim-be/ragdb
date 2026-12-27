import {
  DISK_CLEANUP_CHANGED_REASONS,
  DISK_LIMITS,
  DISK_RULES,
  fetchCleanupItems,
  fetchFindings,
  type DiskCleanupItemsResponse,
  type DiskCleanupPlan,
  type DiskCleanupRunBody,
  type DiskFindingsResponse,
  type DiskRule,
  type DiskRuleLine,
  type Sum,
} from '../api/disk'
import { ScanChangedError } from './export'
import { guardGroups, type PickState } from './selection'

/**
 * 비우기에 쓰는 화면 쪽 셈 — 고른 줄의 번호 모으기, 확인 장의 숫자, 비운 뒤 고른 것 맞추기.
 * 서버에 보내는 것은 찾기 번호와 줄 번호뿐이다. 경로는 보내지 않는다.
 */

export interface CollectedSeqs {
  /** 보낼 줄 번호 — 큰 것부터 */
  seqs: number[]
  /** 윗선에 밀려 담지 못한 줄 수 */
  over: number
  /** 한 벌을 남기려고 줄을 뺀 묶음 수 */
  keptGroups: number
}

type FetchPage = (rule: DiskRule, page: number) => Promise<DiskFindingsResponse>

const defaultFetch: FetchPage = (rule, page) => fetchFindings({ rule }, 'listed', page, DISK_LIMITS.pageSize)

/**
 * 고른 것 가운데 찾은 줄(규칙의 줄)의 번호를 모은다: 체크된 규칙 전체 − 뺀 줄 + 낱개로 켠 줄.
 * 「크기와 나이로 보기」에서 낱개로 고른, 찾은 줄이 아닌 파일(entries)은 담지 않는다 — 번호가 없고, 비우기에 들지 않는다.
 * - 규칙마다 큰 것부터 오는 차례 그대로 앞에서 max 줄까지만 받는다(쪽 크기 200 → 규칙마다 10쪽이 윗선).
 * - 한 묶음의 벌을 모두 비우지 않게 guardGroups 를 그대로 거친다.
 * - 모두 모아 큰 것부터 세우고 max 개를 넘으면 앞의 max 개만 보낸다.
 */
export async function collectSeqs(
  state: PickState,
  lines: readonly DiskRuleLine[],
  options: { max?: number; onProgress?: (n: number) => void; fetchPage?: FetchPage } = {},
): Promise<CollectedSeqs> {
  const max = options.max ?? DISK_LIMITS.cleanupMaxLines
  const fetchPage = options.fetchPage ?? defaultFetch
  const found = new Map<number, number>()
  /** 고른 줄의 수(받지 않은 쪽의 것까지) */
  let wanted = 0

  for (const rule of DISK_RULES) {
    const checked = state.rules[rule]
    const mine = Object.entries(state.rows).filter(([, row]) => row.rule === rule)
    const off = new Set(mine.filter(([, row]) => !row.on).map(([seq]) => Number(seq)))
    const on = new Set(mine.filter(([, row]) => row.on).map(([seq]) => Number(seq)))
    const count = lines.find((line) => line.rule === rule)?.count ?? 0
    if (checked ? count === 0 : on.size === 0) continue
    wanted += checked ? Math.max(0, count - off.size) : on.size

    let taken = 0
    let left = on.size
    for (let page = 1; taken < max; page += 1) {
      const answer = await fetchPage(rule, page)
      if (state.scanId !== null && answer.scanId !== state.scanId) throw new ScanChangedError()
      for (const row of answer.rows) {
        if (row.state !== 'listed') continue
        if (checked ? off.has(row.seq) : !on.has(row.seq)) continue
        if (taken >= max) break
        if (!found.has(row.seq)) {
          found.set(row.seq, row.sizeBytes ?? 0)
          taken += 1
        }
        if (!checked) left -= 1
      }
      options.onProgress?.(found.size)
      const end = answer.rows.length === 0 || answer.pageSize <= 0 || answer.page * answer.pageSize >= answer.total
      if (end || (!checked && left <= 0)) break
    }
  }

  const drop = guardGroups(state, new Set(found.keys()))
  for (const seq of drop) found.delete(seq)
  const sorted = [...found].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([seq]) => seq)
  const all = Math.max(sorted.length, wanted - drop.length)
  return { seqs: sorted.slice(0, max), over: Math.max(0, all - Math.min(sorted.length, max)), keptGroups: drop.length }
}

/** 확인 장에 보이는 숫자 — 지금의 체크 값('물어봐야 함'도 보내는가)으로 셈한다. 실행 요청에도 이 값을 그대로 싣는다 */
export function planSums(plan: DiskCleanupPlan, includeAsk: boolean): { purge: Sum; trash: Sum; all: Sum } {
  const trash: Sum = includeAsk
    ? { count: plan.trash.count + plan.ask.count, bytes: plan.trash.bytes + plan.ask.bytes }
    : { count: plan.trash.count, bytes: plan.trash.bytes }
  const purge: Sum = { count: plan.purge.count, bytes: plan.purge.bytes }
  return { purge, trash, all: { count: purge.count + trash.count, bytes: purge.bytes + trash.bytes } }
}

export function runBody(plan: DiskCleanupPlan, includeAsk: boolean): DiskCleanupRunBody {
  const sums = planSums(plan, includeAsk)
  return { planId: plan.planId, includeAsk, purge: sums.purge, trash: sums.trash }
}

/** 계획에서 미리 뺀 줄의 수 */
export function planSkipped(plan: DiskCleanupPlan): number {
  return plan.skipped.reduce((n, one) => n + one.count, 0)
}

// ── 끝난 비우기의 상자를 닫았는가 — 닫으면 그 비우기는 이 탭에서 다시 보이지 않는다 ──

export const CLEANED_SEEN_KEY = 'ragdb.disk.cleaned-seen.v1'

export function readCleanedSeen(): string | null {
  try {
    return window.sessionStorage.getItem(CLEANED_SEEN_KEY)
  } catch {
    return null
  }
}

export function writeCleanedSeen(cleanupId: string): void {
  try {
    window.sessionStorage.setItem(CLEANED_SEEN_KEY, cleanupId)
  } catch {
    // 적지 못해도 이 화면에서는 닫는다.
  }
}

// ── 비운 뒤: 고른 것에서 더는 올린 줄이 아닌 것을 뺀다 ──

type FetchItems = (cleanupId: string, page: number) => Promise<DiskCleanupItemsResponse>

const defaultItems: FetchItems = (cleanupId, page) => fetchCleanupItems(cleanupId, 'all', page, DISK_LIMITS.pageSize)

/**
 * 끝난 비우기의 줄 가운데 더는 고를 수 없게 된 줄의 번호(비움 · 일부만 지움 · 확인하지 못함 · 찾은 뒤 바뀌어 건너뜀).
 * 지우지 못한 줄 · 차례가 오지 않은 줄 · 바뀐 것이 아닌 까닭으로 건너뛴 줄은 올린 줄 그대로라 담지 않는다.
 */
export async function goneSeqs(cleanupId: string, fetchItems: FetchItems = defaultItems): Promise<Set<number>> {
  const gone = new Set<number>()
  for (let page = 1; ; page += 1) {
    const answer = await fetchItems(cleanupId, page)
    for (const row of answer.rows) {
      const changed = row.outcome === 'skipped' && row.reason !== null && DISK_CLEANUP_CHANGED_REASONS.includes(row.reason)
      if (row.outcome === 'purged' || row.outcome === 'trashed' || row.outcome === 'partial' || row.outcome === 'unverified' || changed) gone.add(row.seq)
    }
    if (answer.rows.length === 0 || answer.pageSize <= 0 || answer.page * answer.pageSize >= answer.total) break
  }
  return gone
}

/** 낱개로 바꾼 줄 가운데 더는 올린 줄이 아닌 것을 버린다(규칙의 체크는 그대로 — 그 합은 서버가 다시 센 값을 따른다) */
export function dropGone(state: PickState, gone: ReadonlySet<number>): PickState {
  const keep = Object.entries(state.rows).filter(([seq]) => !gone.has(Number(seq)))
  if (keep.length === Object.keys(state.rows).length) return state
  return { ...state, rows: Object.fromEntries(keep) }
}
