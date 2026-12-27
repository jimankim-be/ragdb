import { useSyncExternalStore } from 'react'

/**
 * 넣기에서 여러 곳을 한 번에 살펴볼 때, 그 묶음을 이 브라우저에 적어 두는 것(guide/memory.ts 와 같은 꼴).
 * 적는 것은 곳의 열쇠(GET /v1/places 의 key)와 살펴보기 번호뿐이다 — **경로와 곳의 이름은 적지 않는다.**
 * 묶음은 한 번에 하나뿐이다. 저장이 안 되는 브라우저에서도 화면은 그대로 돈다(읽기 · 쓰기 모두 실패를 삼킨다).
 */
export const WALK_STORAGE_KEY = 'ragdb.real.walk'
/** 이보다 오래된 묶음은 읽을 때 버린다 */
export const WALK_KEEP_MS = 7 * 24 * 60 * 60 * 1000
export const WALK_MAX_ROWS = 50

export interface WalkRow {
  /** GET /v1/places 의 PlaceRow.key. 경로가 아니다 */
  key: string
  /** 시작한 살펴보기. 아직 시작하지 않았으면(차례를 기다리면) null */
  surveyId: string | null
  /** 걸음 ③의 체크. 처음에는 true */
  on: boolean
  /** 이 묶음에서 받기를 보내 서버가 받아 준 곳 */
  sent: boolean
  /**
   * 더 할 것이 없다고 마무리한 곳 — 다른 곳의 받기를 보냈을 때 이 곳은 받을 것이 없었다.
   * 넣기 화면은 살펴보기를 조회하지 않으므로, '이어 볼 것이 없다'를 이 표시로 안다. 표시가 있을 때만 적는다.
   */
  closed?: true
}

export interface WalkMemory {
  v: 1
  /** 묶음을 만든 때(Date.now()). 낡은 기억을 버리는 데만 쓴다 */
  at: number
  rows: WalkRow[]
}

const SURVEY_ID = /^[A-Za-z0-9_-]{1,80}$/

function parseRow(value: unknown): WalkRow | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (typeof record.key !== 'string' || record.key.length < 1 || record.key.length > 200) return null
  if (record.surveyId !== null && (typeof record.surveyId !== 'string' || !SURVEY_ID.test(record.surveyId))) return null
  if (typeof record.on !== 'boolean' || typeof record.sent !== 'boolean') return null
  if (record.closed !== undefined && typeof record.closed !== 'boolean') return null
  const row: WalkRow = { key: record.key, surveyId: record.surveyId, on: record.on, sent: record.sent }
  // 받기를 보낸 곳에는 붙지 않는 표시다.
  if (record.closed === true && !record.sent) row.closed = true
  return row
}

/** 적힌 글을 묶음으로 읽는다. 꼴이 하나라도 어긋나면 null(묶음 없음). 낡았는지는 여기서 보지 않는다 */
function parse(raw: string | null): WalkMemory | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    if (record.v !== 1 || typeof record.at !== 'number' || !Number.isFinite(record.at)) return null
    if (!Array.isArray(record.rows) || record.rows.length === 0 || record.rows.length > WALK_MAX_ROWS) return null
    const rows: WalkRow[] = []
    const seen = new Set<string>()
    for (const one of record.rows as unknown[]) {
      const row = parseRow(one)
      if (row === null || seen.has(row.key)) return null
      seen.add(row.key)
      rows.push(row)
    }
    return { v: 1, at: record.at, rows }
  } catch {
    return null
  }
}

/** 저장하지 못한 브라우저에서 이번 방문 동안만 들고 있는 값. 지웠으면 null, 들고 있는 것이 없으면 undefined */
let unsaved: string | null | undefined

function readRaw(): string | null {
  if (unsaved !== undefined) return unsaved
  try {
    return window.localStorage.getItem(WALK_STORAGE_KEY)
  } catch {
    return null
  }
}

// 같은 글이면 같은 객체를 돌려준다(useSyncExternalStore 가 값이 바뀌었는지 객체로 견준다).
let cache: { raw: string | null; value: WalkMemory | null } = { raw: null, value: null }
const listeners = new Set<() => void>()

/** 지금 적혀 있는 묶음. 없거나, 꼴이 어긋나거나, 7일이 지났으면 null */
export function readWalk(): WalkMemory | null {
  const raw = readRaw()
  if (raw !== cache.raw) cache = { raw, value: parse(raw) }
  const value = cache.value
  if (value === null) return null
  return Date.now() - value.at > WALK_KEEP_MS ? null : value
}

function tell(): void {
  for (const listener of listeners) listener()
}

function write(next: WalkMemory): void {
  const raw = JSON.stringify(next)
  try {
    window.localStorage.setItem(WALK_STORAGE_KEY, raw)
    unsaved = undefined
  } catch {
    // 저장하지 못해도 화면은 그대로 돈다. 이번 방문 동안만 기억한다.
    unsaved = raw
  }
  tell()
}

/** 묶음을 지운다(살펴본 결과는 서버에 그대로 있다) */
export function clearWalk(): void {
  try {
    window.localStorage.removeItem(WALK_STORAGE_KEY)
    unsaved = undefined
  } catch {
    unsaved = null
  }
  tell()
}

/** 새 묶음을 적는다. 앞의 묶음은 덮어쓴다. 같은 열쇠는 한 번만, 50곳까지 */
export function startWalk(keys: readonly string[]): void {
  const unique = [...new Set(keys)].filter((key) => key.length >= 1 && key.length <= 200).slice(0, WALK_MAX_ROWS)
  if (unique.length === 0) {
    clearWalk()
    return
  }
  write({ v: 1, at: Date.now(), rows: unique.map((key) => ({ key, surveyId: null, on: true, sent: false })) })
}

function change(key: string, to: (row: WalkRow) => WalkRow): void {
  const now = readWalk()
  if (now === null) return
  const before = now.rows.find((row) => row.key === key)
  if (before === undefined) return
  const after = to(before)
  if (
    after.surveyId === before.surveyId &&
    after.on === before.on &&
    after.sent === before.sent &&
    (after.closed === true) === (before.closed === true)
  )
    return
  write({ ...now, rows: now.rows.map((row) => (row.key === key ? after : row)) })
}

/** closed 표시를 뗀 줄 */
function reopened(row: WalkRow): WalkRow {
  const { closed: _closed, ...rest } = row
  return rest
}

/** 줄의 살펴보기를 적는다. 번호가 바뀌면(다시 살펴보면) 받기를 보냈다는 표시와 마무리 표시는 지운다. null 이면 다시 차례를 기다린다 */
export function setRowSurvey(key: string, surveyId: string | null): void {
  if (surveyId !== null && !SURVEY_ID.test(surveyId)) return
  change(key, (row) => (row.surveyId === surveyId ? row : { ...reopened(row), surveyId, sent: false }))
}

export function setRowOn(key: string, on: boolean): void {
  change(key, (row) => ({ ...row, on }))
}

export function markRowSent(key: string): void {
  change(key, (row) => ({ ...reopened(row), sent: true }))
}

/**
 * 받을 것이 없는 곳을 마무리했다고 적거나(closed = true), 그 표시를 뗀다.
 * 받기를 보낸 곳에는 적지 않는다(그 곳은 sent 가 말한다).
 */
export function setRowClosed(key: string, closed: boolean): void {
  change(key, (row) => (closed && !row.sent ? { ...row, closed: true } : reopened(row)))
}

/** 이 묶음에서 아직 할 것이 남은 곳의 수 — 받기를 보내지 않았고 마무리하지도 않은 곳. 넣기의 '이어 보기'가 이 수를 쓴다 */
export function openCountOf(walk: WalkMemory | null): number {
  return walk === null ? 0 : walk.rows.filter((row) => !row.sent && row.closed !== true).length
}

/** 줄 하나를 뺀다. 마지막 줄을 빼면 묶음이 없어진다 */
export function removeRow(key: string): void {
  const now = readWalk()
  if (now === null || !now.rows.some((row) => row.key === key)) return
  const rows = now.rows.filter((row) => row.key !== key)
  if (rows.length === 0) clearWalk()
  else write({ ...now, rows })
}

function onStorage(event: StorageEvent): void {
  // 다른 탭이 고친 것도 따라간다. key 가 null 이면 모두 지운 것이다.
  if (event.key === null || event.key === WALK_STORAGE_KEY) tell()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

/** 지금 적혀 있는 묶음. 이 화면에서 적으면 바로 따라 바뀐다 */
export function useWalk(): WalkMemory | null {
  return useSyncExternalStore(subscribe, readWalk)
}
