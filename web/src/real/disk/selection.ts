import { useEffect, useSyncExternalStore } from 'react'
import { DISK_RULES, DISK_RULE_INFO, SIZE_PICK_RULES, type DiskDupGroup, type DiskRule, type DiskRuleLine, type DiskSizeRow, type DiskSizeTab } from '../api/disk'

/**
 * 고른 것 — 브라우저에만 있다(sessionStorage). 서버에 보내지 않는다.
 * 합계 · 목록 내보내기 · 위치 복사에만 쓰인다. 탭을 닫으면 사라진다.
 *
 * groups — 「똑같은 파일」 화면에서 손댄 묶음의 벌 목록. "한 묶음의 벌을 모두 고를 수 없다"를 내보내기 직전에 한 번 더 보는 데 쓴다.
 * 「크기와 나이로 보기」에서 고른 줄의 열쇠는 '갈래:번호'다(찾기 하나 안에서만 뜻이 있다). 저장 열쇠의 v2 는 이 꼴을 뜻한다.
 */

export const PICK_KEY = 'ragdb.disk.pick.v2'

export interface PickRow {
  on: boolean
  rule: DiskRule
  bytes: number | null
}

export interface PickEntry {
  name: string
  path: string
  folderPath: string
  sizeBytes: number | null
  modifiedAt: string | null
  why: string
}

export interface PickGroup {
  /** 남길 벌을 뺀 벌의 줄 번호와 규칙 */
  members: Array<{ seq: number; rule: DiskRule }>
  /** 남길 벌이 정해진 묶음인가(정해졌으면 나머지를 모두 골라도 한 벌이 남는다) */
  hasKeep: boolean
}

export interface PickState {
  scanId: string | null
  rules: Record<DiskRule, boolean>
  rows: Record<number, PickRow>
  /** 「크기와 나이로 보기」에서 고른 줄. 열쇠는 '갈래:갈래 안의 번호' — 찾기 번호(scanId)에 묶인다 */
  entries: Record<string, PickEntry>
  groups: Record<number, PickGroup>
  /** 찾은 지 오래된 결과로 시작했는가 — 그러면 확실한 규칙도 처음에 체크하지 않는다. 없으면 false 로 본다 */
  old?: boolean
}

function firstRules(old = false): Record<DiskRule, boolean> {
  const rules = {} as Record<DiskRule, boolean>
  for (const rule of DISK_RULES) rules[rule] = !old && DISK_RULE_INFO[rule].confidence === 'sure'
  return rules
}

/** 처음 값 — 확실한 규칙만 체크. 찾은 지 오래된 결과(old)면 아무것도 체크하지 않는다 */
export function initialPick(scanId: string | null, old = false): PickState {
  const state: PickState = { scanId, rules: firstRules(old), rows: {}, entries: {}, groups: {} }
  return old ? { ...state, old: true } : state
}

/**
 * 찾기 번호가 바뀌면 고른 것을 모두 버리고 처음 값으로 돌아간다 — 직접 고른 줄(entries)의 번호도 그 찾기 안에서만 뜻이 있다.
 * 같은 찾기라도 그 사이 결과가 오래된 것이 됐으면(또는 그 반대면) 규칙 · 줄을 처음 값으로 되돌린다 — 오래된 결과에 체크가 남지 않게.
 * 이때 직접 고른 줄은 남긴다(같은 찾기의 같은 줄이다).
 */
export function withScan(state: PickState, scanId: string | null, old = false): PickState {
  if (state.scanId === scanId && (state.old ?? false) === old) return state
  const next = initialPick(scanId, old)
  return state.scanId === scanId ? { ...next, entries: state.entries } : next
}

/** 찾기가 바뀌면 버려질, 직접 손댄 것이 있는가(규칙의 처음 체크는 치지 않는다) */
export function hasOwnPicks(state: PickState): boolean {
  return Object.keys(state.rows).length > 0 || Object.keys(state.entries).length > 0
}

/** 줄 하나가 지금 골라져 있는가(낱개로 바꾼 것이 있으면 그것, 없으면 규칙의 체크) */
export function isRowOn(state: PickState, seq: number, rule: DiskRule): boolean {
  return state.rows[seq]?.on ?? state.rules[rule]
}

/** 규칙의 "모두 고르기". 그 규칙에서 낱개로 바꾼 것은 버린다 */
export function setRule(state: PickState, rule: DiskRule, on: boolean): PickState {
  const rows: Record<number, PickRow> = {}
  for (const [seq, row] of Object.entries(state.rows)) if (row.rule !== rule) rows[Number(seq)] = row
  return { ...state, rules: { ...state.rules, [rule]: on }, rows }
}

export function setRow(
  state: PickState,
  row: { seq: number; rule: DiskRule; bytes: number | null },
  on: boolean,
): PickState {
  const rows = { ...state.rows }
  if (state.rules[row.rule] === on) delete rows[row.seq]
  else rows[row.seq] = { on, rule: row.rule, bytes: row.bytes }
  return { ...state, rows }
}

/** 줄을 "비울 것이 아님"으로 뺐을 때 — 낱개로 바꾼 값을 버린다(합계는 서버가 다시 센 값을 따른다) */
export function dropRow(state: PickState, seq: number): PickState {
  if (state.rows[seq] === undefined) return state
  const rows = { ...state.rows }
  delete rows[seq]
  return { ...state, rows }
}

export function entryKey(tab: DiskSizeTab, no: number): string {
  return `${tab}:${no}`
}

/** 그 줄이 가리키는 규칙 줄(디스크 정리에 올라 있는 파일 줄). 묶음으로만 고르는 규칙이거나 규칙을 모르면 null */
export function findingOf(row: DiskSizeRow): { seq: number; rule: DiskRule; bytes: number | null } | null {
  if (row.findingSeq === null || row.findingRule === null || !SIZE_PICK_RULES.includes(row.findingRule)) return null
  return { seq: row.findingSeq, rule: row.findingRule, bytes: row.sizeBytes }
}

/**
 * 「크기와 나이로 보기」의 줄을 고르거나 푼다. 고를 때 화면이 가진 값을 통째로 기억한다.
 * - selectable 이 false 인 줄(절대 올리지 않는 것 · 폴더 줄 · 크기만 잰 곳의 파일)은 담지 않는다.
 * - findingSeq 가 있는 줄은 entries 가 아니라 그 규칙 줄(rows)을 켜고 끈다 — 그 줄의 규칙(findingRule)을 모르거나
 *   묶음으로만 고르는 규칙이면 아무것도 하지 않는다.
 */
export function pickEntry(state: PickState, tab: DiskSizeTab, row: DiskSizeRow, why: string, on: boolean): PickState {
  if (!row.selectable || row.kind !== 'file') return state
  if (row.findingSeq !== null) {
    const finding = findingOf(row)
    return finding === null ? state : setRow(state, finding, on)
  }
  const key = entryKey(tab, row.no)
  const entries = { ...state.entries }
  if (on) {
    entries[key] = {
      name: row.name,
      path: row.path,
      folderPath: row.folderPath,
      sizeBytes: row.sizeBytes,
      modifiedAt: row.modifiedAt,
      why,
    }
  } else delete entries[key]
  return { ...state, entries }
}

// ── 똑같은 파일 묶음: 한 묶음의 벌을 모두 고를 수 없다 ──

/** 남은 벌로 치는 것은 상태가 listed · kept 인 벌뿐이다(비운 벌 · 바뀐 벌 · 비우다 만 벌은 세지 않는다) */
function groupOf(group: DiskDupGroup): PickGroup {
  return {
    hasKeep: group.members.some((member) => member.role === 'keep' && (member.state === 'kept' || member.state === 'listed')),
    members: group.members
      .filter((member) => member.role !== 'keep' && member.state === 'listed')
      .map((member) => ({ seq: member.seq, rule: member.rule })),
  }
}

export function rememberGroup(state: PickState, group: DiskDupGroup): PickState {
  return { ...state, groups: { ...state.groups, [group.no]: groupOf(group) } }
}

/** 이 벌을 더 고르면 묶음의 벌이 모두 골라지는가 → 그러면 고를 수 없다(「한 벌은 남깁니다」) */
export function isLastOfGroup(state: PickState, group: DiskDupGroup, seq: number): boolean {
  const { hasKeep, members } = groupOf(group)
  if (hasKeep) return false
  const target = members.find((member) => member.seq === seq)
  if (target === undefined || isRowOn(state, target.seq, target.rule)) return false
  return members.every((member) => member.seq === seq || isRowOn(state, member.seq, member.rule))
}

/**
 * 내보내기 직전에 한 번 더: 남길 벌이 없는 묶음에서 벌이 모두 골라졌으면 마지막 벌 하나를 뺀다.
 * 돌려주는 것은 빼야 할 줄 번호.
 */
export function guardGroups(state: PickState, picked: ReadonlySet<number>): number[] {
  const drop: number[] = []
  for (const group of Object.values(state.groups)) {
    if (group.hasKeep || group.members.length === 0) continue
    if (group.members.every((member) => picked.has(member.seq))) drop.push(group.members[group.members.length - 1]!.seq)
  }
  return drop
}

// ── 합계 ──

export interface PickTotals {
  count: number
  bytes: number
  rules: Array<{ rule: DiskRule; count: number; bytes: number }>
  /** 「크기와 나이로 보기」에서 고른 것. 까닭(갈래의 글)마다 */
  entries: Array<{ why: string; count: number; bytes: number }>
}

/** 합계 = 체크된 규칙의 줄 합 ± 낱개로 바꾼 줄 + entries 의 줄 */
export function pickTotals(state: PickState, lines: readonly DiskRuleLine[]): PickTotals {
  const rules: PickTotals['rules'] = []
  for (const rule of DISK_RULES) {
    const line = lines.find((one) => one.rule === rule)
    let count = state.rules[rule] ? (line?.count ?? 0) : 0
    let bytes = state.rules[rule] ? (line?.bytes ?? 0) : 0
    for (const row of Object.values(state.rows)) {
      if (row.rule !== rule || row.on === state.rules[rule]) continue
      const sign = row.on ? 1 : -1
      count += sign
      bytes += sign * (row.bytes ?? 0)
    }
    if (count > 0) rules.push({ rule, count, bytes: Math.max(0, bytes) })
  }
  const byWhy = new Map<string, { count: number; bytes: number }>()
  for (const entry of Object.values(state.entries)) {
    const sum = byWhy.get(entry.why) ?? { count: 0, bytes: 0 }
    sum.count += 1
    sum.bytes += entry.sizeBytes ?? 0
    byWhy.set(entry.why, sum)
  }
  const entries = [...byWhy].map(([why, sum]) => ({ why, ...sum }))
  const all = [...rules, ...entries]
  return {
    count: all.reduce((n, one) => n + one.count, 0),
    bytes: all.reduce((n, one) => n + one.bytes, 0),
    rules,
    entries,
  }
}

// ── 저장 ──

function isPickState(value: unknown): value is PickState {
  if (value === null || typeof value !== 'object') return false
  const state = value as Partial<PickState>
  return (
    (state.scanId === null || typeof state.scanId === 'string') &&
    typeof state.rules === 'object' &&
    state.rules !== null &&
    typeof state.rows === 'object' &&
    state.rows !== null &&
    typeof state.entries === 'object' &&
    state.entries !== null
  )
}

export function loadPick(): PickState {
  try {
    const raw = window.sessionStorage.getItem(PICK_KEY)
    if (raw === null) return initialPick(null)
    const parsed: unknown = JSON.parse(raw)
    if (!isPickState(parsed)) return initialPick(null)
    return { ...parsed, rules: { ...firstRules(parsed.old === true), ...parsed.rules }, groups: parsed.groups ?? {} }
  } catch {
    return initialPick(null)
  }
}

let current: PickState | null = null
/** 찾기가 바뀌어 직접 손댄 것(낱개 체크 · 직접 고른 줄)을 버린 횟수 — 고른 것 판이 한 번 알리고 0 으로 되돌린다 */
let dropped = 0
const listeners = new Set<() => void>()

export function getPick(): PickState {
  current ??= loadPick()
  return current
}

export function updatePick(change: (state: PickState) => PickState): void {
  const next = change(getPick())
  if (next === current) return
  current = next
  try {
    window.sessionStorage.setItem(PICK_KEY, JSON.stringify(next))
  } catch {
    // 저장하지 못해도(용량 · 막힌 저장소) 이 화면에서는 그대로 쓴다.
  }
  for (const listener of listeners) listener()
}

/** 기억한 것을 버리고 저장소에서 다시 읽는다(시험이 쓴다) */
export function reloadPick(): void {
  current = null
  dropped = 0
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * 고른 것. scanId 는 끝난 찾기의 번호(없으면 null, 아직 모르면 undefined).
 * 번호가 바뀌었으면 규칙 · 줄을 처음 값으로 되돌린 것을 돌려준다.
 * old 는 그 결과가 찾은 지 오래됐는가 — 그러면 처음 값에 체크가 없다.
 */
export function usePick(scanId: string | null | undefined, old = false): PickState {
  const state = useSyncExternalStore(subscribe, getPick)
  useEffect(() => {
    if (scanId === undefined) return
    const before = getPick()
    if (before.scanId !== null && scanId !== null && before.scanId !== scanId && hasOwnPicks(before)) dropped += 1
    updatePick((now) => withScan(now, scanId, old))
  }, [scanId, old])
  return scanId === undefined ? state : withScan(state, scanId, old)
}

/** 찾기가 바뀌어 직접 손댄 것을 버렸는가(0 보다 크면 그렇다). 알린 뒤 ackPickDropped 로 되돌린다 */
export function usePickDropped(): number {
  return useSyncExternalStore(subscribe, () => dropped)
}

export function ackPickDropped(): void {
  if (dropped === 0) return
  dropped = 0
  for (const listener of listeners) listener()
}
