import { useSyncExternalStore } from 'react'

/**
 * 길 지도가 이 브라우저에 적어 두는 것. 서버는 이 값을 모른다 —
 * 그래서 화면은 이것으로 켠 체크를 '이 브라우저에서 …'라고 적는다.
 * 저장이 안 되는 브라우저에서도 화면은 그대로 돈다(읽기 · 쓰기 모두 실패를 삼킨다).
 */
export const GUIDE_STORAGE_KEY = 'ragdb.real.guide'

export type GuideView = 'auto' | 'open' | 'line' | 'off'
export type GuideMark = 'searched' | 'categoriesSeen' | 'answered' | 'claudeSeen' | 'completed'

export interface GuideMemory {
  v: 1
  /** auto: 자료가 없으면 펼치고 있으면 한 줄 · open: 펼침 · line: 한 줄 · off: 치움 */
  view: GuideView
  searched: boolean
  categoriesSeen: boolean
  answered: boolean
  /** 전송 기록에서 내 Claude가 읽어 간 줄을 이 브라우저가 본 적이 있다 */
  claudeSeen: boolean
  /** 다섯 곳이 모두 켜진 것을 본 적이 있다 */
  completed: boolean
  /**
   * 표시를 적을 때 홈에 있던 수집 경로 하나의 id. 지금 홈에 이 경로가 없으면 다른 데이터 폴더로 보고 표시를 쓰지 않는다.
   * 수집 경로를 본 적이 없으면 null.
   */
  anchor: string | null
}

export const FIRST_GUIDE: GuideMemory = {
  v: 1,
  view: 'auto',
  searched: false,
  categoriesSeen: false,
  answered: false,
  claudeSeen: false,
  completed: false,
  anchor: null,
}

const MARKS: readonly GuideMark[] = ['searched', 'categoriesSeen', 'answered', 'claudeSeen', 'completed']
const VIEWS: readonly GuideView[] = ['auto', 'open', 'line', 'off']

function parse(raw: string | null): GuideMemory {
  if (raw === null) return FIRST_GUIDE
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return FIRST_GUIDE
    const record = value as Record<string, unknown>
    if (record.v !== 1 || !VIEWS.includes(record.view as GuideView)) return FIRST_GUIDE
    if (MARKS.some((mark) => typeof record[mark] !== 'boolean')) return FIRST_GUIDE
    return {
      v: 1,
      view: record.view as GuideView,
      searched: record.searched === true,
      categoriesSeen: record.categoriesSeen === true,
      answered: record.answered === true,
      claudeSeen: record.claudeSeen === true,
      completed: record.completed === true,
      // 이 칸이 없던 때에 적힌 값도 그대로 읽는다(없으면 null).
      anchor: typeof record.anchor === 'string' && record.anchor !== '' ? record.anchor : null,
    }
  } catch {
    return FIRST_GUIDE
  }
}

/** 저장하지 못한 브라우저에서 이번 방문 동안만 들고 있는 값(치우기가 그 자리에서는 되게) */
let unsaved: string | undefined

function readRaw(): string | null {
  if (unsaved !== undefined) return unsaved
  try {
    return window.localStorage.getItem(GUIDE_STORAGE_KEY)
  } catch {
    return null
  }
}

// 같은 글이면 같은 객체를 돌려준다(useSyncExternalStore 가 값이 바뀌었는지 객체로 견준다).
let cache: { raw: string | null; value: GuideMemory } = { raw: null, value: FIRST_GUIDE }
const listeners = new Set<() => void>()

export function readGuide(): GuideMemory {
  const raw = readRaw()
  if (raw !== cache.raw) cache = { raw, value: parse(raw) }
  return cache.value
}

function write(next: GuideMemory): void {
  const raw = JSON.stringify(next)
  try {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, raw)
    unsaved = undefined
  } catch {
    // 저장하지 못해도 화면은 그대로 돈다. 이번 방문 동안만 기억하고, 다시 열면 적기 전의 값이다.
    unsaved = raw
  }
  for (const listener of listeners) listener()
}

export function setGuideView(view: GuideView): void {
  const now = readGuide()
  if (now.view !== view) write({ ...now, view })
}

export function markGuide(mark: GuideMark): void {
  const now = readGuide()
  if (!now[mark]) write({ ...now, [mark]: true })
}

/**
 * 지금의 홈에서 믿을 수 있는 기억. 표시는 '이 브라우저'의 것이라 데이터 폴더를 모른다 — 그래서 홈이 주는 값으로 두 가지를 거른다.
 * - 받은 자료가 0건이면 표시를 모두 끈다(다 되돌렸거나 새 데이터 폴더다. '다 지남'도 꺼서 빈 홈에 길 지도가 다시 나온다).
 * - 표시를 적을 때 있던 수집 경로(anchor)가 지금 홈에 없으면 다른 데이터 폴더로 보고 표시를 모두 끈다.
 * 치웠는지(view)는 그대로 둔다. 바꿀 것이 없으면 받은 객체를 그대로 돌려준다.
 */
export function trustedGuide(memory: GuideMemory, rawTotal: number, sourceIds: readonly string[]): GuideMemory {
  const first = sourceIds.length === 0 ? null : sourceIds.reduce((low, id) => (id < low ? id : low))
  const moved = memory.anchor !== null && sourceIds.length > 0 && !sourceIds.includes(memory.anchor)
  // 경로가 하나도 없으면 anchor 를 비우고, 있던 경로가 그대로면 둔다(경로를 더하거나 떼어도 표시가 꺼지지 않게).
  const anchor = sourceIds.length === 0 ? null : memory.anchor === null || moved ? first : memory.anchor
  const marked = MARKS.some((mark) => memory[mark])
  if (rawTotal <= 0 || moved) {
    return marked || memory.anchor !== anchor ? { ...FIRST_GUIDE, view: memory.view, anchor } : memory
  }
  return memory.anchor === anchor ? memory : { ...memory, anchor }
}

/** trustedGuide 의 결과를 이 브라우저에 적는다(달라진 것이 있을 때만) */
export function syncGuide(rawTotal: number, sourceIds: readonly string[]): void {
  const now = readGuide()
  const next = trustedGuide(now, rawTotal, sourceIds)
  if (next !== now) write(next)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 지금 적혀 있는 값. 이 화면에서 적으면 바로 따라 바뀐다 */
export function useGuideMemory(): GuideMemory {
  return useSyncExternalStore(subscribe, readGuide)
}
