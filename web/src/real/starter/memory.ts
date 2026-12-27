import { useSyncExternalStore } from 'react'
import type { ProjectTypeKey } from '../api/project-docs'
import type { SurveyRepoRef } from '../api/starter'

/**
 * 틀 '프로젝트 만들기'의 하다 만 것과 끝낸 것을 이 브라우저에 적어 두는 것(pages/survey/walk-memory.ts 와 같은 꼴).
 *
 * 적는 것: 걸음, 저장소 id · 수집 경로 id, 만든 프로젝트 id, 수 몇 개,
 * 걸음 3에서 고른 자료 id 와 묶음 열쇠, 실행 표시(묶기를 누를 때 지은 12자), 받을 저장소의 살펴보기 번호와 줄 번호.
 * 프로젝트 이름은 **만들기 전까지만** 적는다(만든 뒤에는 지우고 id 로 서버 목록에서 읽는다).
 * **적지 않는 것**: 경로, 파일 이름, 저장소 · 수집 경로의 이름, 단서의 낱말.
 * 따로 한 줄(PROJECT_NO_STORAGE_KEY): 프로젝트 id 마다, 흩어진 것 묶음 가운데 [아님]이라 한 묶음 열쇠. 「프로젝트」 화면의 다시 찾기가 쓴다.
 *
 * 판(v)은 1 그대로다. 걸음 3과 함께 생긴 칸(run · scatter · scatterDone · scattered · scatterLinked)과
 * 받을 저장소와 함께 생긴 칸(take · takeSent · touched · takeSkipped)과 형식(type)은
 * 없으면 기본값으로 읽는다 — 옛 초안과 끝낸 줄(되돌리기 길)을 버리지 않는다.
 * 저장이 안 되는 브라우저에서도 화면은 그대로 돈다(읽기 · 쓰기 모두 실패를 삼킨다).
 */
export const STARTER_STORAGE_KEY = 'ragdb.real.starter.project'
const DAY_MS = 24 * 60 * 60 * 1000
/** 프로젝트를 만들기 전의 초안(서버에 바뀐 것이 없음)은 이보다 오래되면 버린다 */
export const DRAFT_KEEP_MS = 7 * DAY_MS
/** 만든 뒤의 초안과 끝낸 줄. 버리면 이어 하기 · 되돌리기 길이 사라지므로 길게 둔다 */
export const MADE_KEEP_MS = 30 * DAY_MS
export const STARTER_MAX_REPOS = 200
export const STARTER_MAX_SOURCES = 50
export const STARTER_MAX_DONE = 5
export const STARTER_NAME_MAX = 80
export const STARTER_MAX_BUNDLES = 40
/** 서버의 묶음 20 × 묶음당 200 과 같다 */
export const STARTER_MAX_PICKED = 4000
export const STARTER_MAX_TAKE = 100

export type StarterStep = 'name' | 'frame' | 'scatter' | 'bind'
const STEPS: readonly StarterStep[] = ['name', 'frame', 'scatter', 'bind']

export interface StarterPick {
  /** 저장소 id */
  repoIds: string[]
  /** 수집 경로 id(그 수집 경로의 저장소 밖 자료) */
  sourceIds: string[]
}

export interface StarterScatter {
  /** 이 프로젝트 것이라고 한 묶음과 그 안에서 고른 자료 id */
  picks: { key: string; ids: string[] }[]
  /** 아니라고 한 묶음 */
  no: string[]
  /** 한 번이라도 화면에 나온 묶음(다시 들어왔을 때 '처음 보는 확실'만 미리 체크하려고) */
  seen: string[]
}

export interface StarterDraft extends StarterPick {
  /** 마지막으로 고친 때(Date.now()) */
  at: number
  step: StarterStep
  /** 사용자가 친 이름. 프로젝트를 만든 뒤에는 null */
  name: string | null
  /** 고른 형식. null 이면 '알아서'(서버가 저장소가 있는지로 정한다). 프로젝트를 만든 뒤에는 null */
  type: ProjectTypeKey | null
  /** 묶기를 누른 적이 있는가(만들기 요청이 나갔을 수 있다는 표시) */
  tried: boolean
  /** 만든 프로젝트. 있으면 이름 걸음은 잠기고 묶기는 잇기만 한다 */
  projectId: string | null
  /** 이 프로젝트에 잇기를 끝낸 줄 */
  done: StarterPick
  /** 서버가 changed 로 답한 수의 합(새로 이은 것) */
  linked: number
  /** 틀의 실행 표시(영문 소문자 · 숫자 12자). 묶기를 처음 누를 때 짓는다. 그 전에는 null */
  run: string | null
  /** 걸음 3의 답. 아직 걸음 3에 온 적이 없으면 null */
  scatter: StarterScatter | null
  /** 흩어진 것 잇기를 끝냈는가 */
  scatterDone: boolean
  /** 흩어진 데서 골라 보낸 자료 수(끝낸 뒤에 적는다) */
  scattered: number
  /** 그 가운데 서버가 새로 이었다고 답한 수 */
  scatterLinked: number
  /** 묶을 때 받을 저장소(아직 받지 않은 것). 살펴보기의 번호와 줄 번호로만 가리킨다 */
  take: SurveyRepoRef[]
  /** 받기 요청을 보낸 적이 있는가(시작된 받기가 있을 수 있다) */
  takeSent: boolean
  /** 사용자가 뼈대의 체크를 손댔는가. 손댔으면 미리 체크를 다시 셈하지 않는다 */
  touched: boolean
}

export interface StarterDone extends StarterPick {
  /** 끝난 때 */
  at: number
  projectId: string
  linked: number
  /** 고를 때 센 수 */
  expected: number
  /** 되돌린 때. 아니면 null */
  undoneAt: number | null
  /** 되돌리며 뺀 수(서버의 changed 합) */
  unlinked: number
  /** 틀의 실행 표시. 옛 끝낸 줄에는 없다(null) — 그때는 저장소 · 폴더째 뺀다 */
  run: string | null
  /** 흩어진 데서 골라 보낸 자료 수 */
  scattered: number
  /** 그 가운데 서버가 새로 이었다고 답한 수 */
  scatterLinked: number
  /** 묶으면서 받으려 한 저장소 */
  take: SurveyRepoRef[]
  /** 그 가운데 받기를 시작하지 못한 수 */
  takeSkipped: number
}

export interface StarterMemory {
  v: 1
  draft: StarterDraft | null
  /** 새것이 앞 */
  done: StarterDone[]
}

const ID = /^[A-Za-z0-9_-]{1,80}$/
const RUN = /^[a-z0-9]{12}$/
const SURVEY = /^svy_[0-9a-z_]{1,80}$/
const BUNDLE = /^b_[0-9a-f]{16}$/
const EMPTY: StarterMemory = { v: 1, draft: null, done: [] }

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function parseIds(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null
  const out: string[] = []
  for (const one of value as unknown[]) {
    if (typeof one !== 'string' || !ID.test(one) || out.includes(one)) return null
    out.push(one)
  }
  return out
}

function parsePick(value: unknown): StarterPick | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const repoIds = parseIds(record.repoIds, STARTER_MAX_REPOS)
  const sourceIds = parseIds(record.sourceIds, STARTER_MAX_SOURCES)
  return repoIds === null || sourceIds === null ? null : { repoIds, sourceIds }
}

function parseKeys(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > STARTER_MAX_BUNDLES) return null
  const out: string[] = []
  for (const one of value as unknown[]) {
    if (typeof one !== 'string' || !BUNDLE.test(one) || out.includes(one)) return null
    out.push(one)
  }
  return out
}

/** undefined: 꼴이 어긋남 */
function parseScatter(value: unknown): StarterScatter | null | undefined {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const no = parseKeys(record.no)
  const seen = parseKeys(record.seen)
  if (no === null || seen === null) return undefined
  if (!Array.isArray(record.picks) || record.picks.length > STARTER_MAX_BUNDLES) return undefined
  const picks: StarterScatter['picks'] = []
  const all = new Set<string>()
  for (const one of record.picks as unknown[]) {
    if (typeof one !== 'object' || one === null) return undefined
    const pick = one as Record<string, unknown>
    if (typeof pick.key !== 'string' || !BUNDLE.test(pick.key) || picks.some((before) => before.key === pick.key)) return undefined
    const ids = parseIds(pick.ids, STARTER_MAX_PICKED)
    if (ids === null || ids.length === 0) return undefined
    for (const id of ids) {
      if (all.has(id)) return undefined
      all.add(id)
    }
    picks.push({ key: pick.key, ids })
  }
  if (all.size > STARTER_MAX_PICKED) return undefined
  return { picks, no, seen }
}

/** 없으면(옛 꼴) null. undefined: 꼴이 어긋남 */
function parseRun(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null
  return typeof value === 'string' && RUN.test(value) ? value : undefined
}

/** 없으면(옛 꼴) 0. null: 꼴이 어긋남 */
function parseCount(value: unknown): number | null {
  if (value === undefined) return 0
  return isCount(value) ? value : null
}

function isTake(one: unknown): one is SurveyRepoRef {
  if (typeof one !== 'object' || one === null) return false
  const { surveyId, seq } = one as Record<string, unknown>
  return typeof surveyId === 'string' && SURVEY.test(surveyId) && isCount(seq)
}

export function sameTake(a: SurveyRepoRef, b: SurveyRepoRef): boolean {
  return a.surveyId === b.surveyId && a.seq === b.seq
}

/** 겹친 것과 꼴에 안 맞는 것을 버리고 윗선에서 자른다. 번호 둘만 남긴다(이름과 경로를 적지 않는다) */
function cleanTake(list: readonly unknown[]): SurveyRepoRef[] {
  const out: SurveyRepoRef[] = []
  for (const one of list) {
    if (isTake(one) && !out.some((before) => sameTake(before, one))) out.push({ surveyId: one.surveyId, seq: one.seq })
  }
  return out.slice(0, STARTER_MAX_TAKE)
}

/** 없으면(옛 꼴) 빈 목록. null: 꼴이 어긋남 */
function parseTake(value: unknown): SurveyRepoRef[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const take = cleanTake(value as unknown[])
  return take.length === value.length ? take : null
}

function parseDraft(value: unknown): StarterDraft | null {
  const pick = parsePick(value)
  if (pick === null) return null
  const record = value as Record<string, unknown>
  if (!isTime(record.at)) return null
  const step = STEPS.find((one) => one === record.step)
  if (step === undefined) return null
  if (record.name !== null && (typeof record.name !== 'string' || record.name.length < 1 || record.name.length > STARTER_NAME_MAX)) return null
  const type = record.type ?? null
  if (type !== null && type !== 'dev' && type !== 'basic') return null
  if (typeof record.tried !== 'boolean') return null
  if (record.projectId !== null && (typeof record.projectId !== 'string' || !ID.test(record.projectId))) return null
  const done = parsePick(record.done)
  if (done === null || !isCount(record.linked)) return null
  // 만든 뒤에는 이름을 적어 두지 않는다. 적혀 있으면 어긋난 글이다.
  if (record.projectId !== null && record.name !== null) return null
  const run = parseRun(record.run)
  const scatter = parseScatter(record.scatter)
  const scattered = parseCount(record.scattered)
  const scatterLinked = parseCount(record.scatterLinked)
  if (run === undefined || scatter === undefined || scattered === null || scatterLinked === null) return null
  if (record.scatterDone !== undefined && typeof record.scatterDone !== 'boolean') return null
  const take = parseTake(record.take)
  if (take === null) return null
  if (record.takeSent !== undefined && typeof record.takeSent !== 'boolean') return null
  if (record.touched !== undefined && typeof record.touched !== 'boolean') return null
  return {
    ...pick,
    at: record.at,
    step,
    name: record.name,
    type: record.projectId === null ? type : null,
    tried: record.tried,
    projectId: record.projectId,
    done,
    linked: record.linked,
    run,
    scatter,
    scatterDone: record.scatterDone === true,
    scattered,
    scatterLinked,
    take,
    takeSent: record.takeSent === true,
    // 미리 체크가 생기기 전의 초안에 고른 것이 있으면 사용자가 고른 것이다.
    touched: record.touched ?? pick.repoIds.length + pick.sourceIds.length > 0,
  }
}

function parseDone(value: unknown): StarterDone | null {
  const pick = parsePick(value)
  if (pick === null) return null
  const record = value as Record<string, unknown>
  if (!isTime(record.at) || typeof record.projectId !== 'string' || !ID.test(record.projectId)) return null
  if (!isCount(record.linked) || !isCount(record.expected) || !isCount(record.unlinked)) return null
  if (record.undoneAt !== null && !isTime(record.undoneAt)) return null
  const run = parseRun(record.run)
  const scattered = parseCount(record.scattered)
  const scatterLinked = parseCount(record.scatterLinked)
  const take = parseTake(record.take)
  const takeSkipped = parseCount(record.takeSkipped)
  if (run === undefined || scattered === null || scatterLinked === null || take === null || takeSkipped === null) return null
  return {
    ...pick,
    at: record.at,
    projectId: record.projectId,
    linked: record.linked,
    expected: record.expected,
    undoneAt: record.undoneAt,
    unlinked: record.unlinked,
    run,
    scattered,
    scatterLinked,
    take,
    takeSkipped,
  }
}

/** 적힌 글을 기억으로 읽는다. 꼴이 하나라도 어긋나면 null(전체를 버린다). 낡았는지는 여기서 보지 않는다 */
export function parseStarter(raw: string | null): StarterMemory | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    if (record.v !== 1) return null
    let draft: StarterDraft | null = null
    if (record.draft !== null) {
      draft = parseDraft(record.draft)
      if (draft === null) return null
    }
    if (!Array.isArray(record.done) || record.done.length > STARTER_MAX_DONE) return null
    const done: StarterDone[] = []
    for (const one of record.done as unknown[]) {
      const row = parseDone(one)
      if (row === null || done.some((before) => before.projectId === row.projectId)) return null
      done.push(row)
    }
    return { v: 1, draft, done }
  } catch {
    return null
  }
}

function draftKeepMs(draft: StarterDraft): number {
  return draft.projectId === null ? DRAFT_KEEP_MS : MADE_KEEP_MS
}

/** 저장하지 못한 브라우저에서 이번 방문 동안만 들고 있는 값. 지웠으면 null, 들고 있는 것이 없으면 undefined */
let unsaved: string | null | undefined

function readRaw(): string | null {
  if (unsaved !== undefined) return unsaved
  try {
    return window.localStorage.getItem(STARTER_STORAGE_KEY)
  } catch {
    return null
  }
}

// 같은 글이면(그리고 낡아 버릴 것이 새로 생기지 않았으면) 같은 객체를 돌려준다 — useSyncExternalStore 가 객체로 견준다.
let cache: { raw: string | null; view: StarterMemory; until: number } = { raw: null, view: EMPTY, until: Infinity }
const listeners = new Set<() => void>()

/** 지금 적혀 있는 기억. 없거나 꼴이 어긋나면 빈 기억. 낡은 초안 · 끝낸 줄은 빼고 준다 */
export function readStarter(): StarterMemory {
  const raw = readRaw()
  const now = Date.now()
  if (raw === cache.raw && now <= cache.until) return cache.view
  const parsed = parseStarter(raw)
  if (parsed === null) {
    cache = { raw, view: EMPTY, until: Infinity }
    return EMPTY
  }
  const draft = parsed.draft !== null && now - parsed.draft.at <= draftKeepMs(parsed.draft) ? parsed.draft : null
  const done = parsed.done.filter((row) => now - row.at <= MADE_KEEP_MS)
  // 남은 것 가운데 가장 먼저 낡는 때까지는 이 값을 그대로 쓴다.
  const until = Math.min(draft === null ? Infinity : draft.at + draftKeepMs(draft), ...done.map((row) => row.at + MADE_KEEP_MS))
  const view: StarterMemory = draft === null && done.length === 0 ? EMPTY : { v: 1, draft, done }
  cache = { raw, view, until }
  return view
}

function tell(): void {
  for (const listener of listeners) listener()
}

function write(next: StarterMemory): void {
  if (next.draft === null && next.done.length === 0) {
    try {
      window.localStorage.removeItem(STARTER_STORAGE_KEY)
      unsaved = undefined
    } catch {
      unsaved = null
    }
    tell()
    return
  }
  const raw = JSON.stringify(next)
  try {
    window.localStorage.setItem(STARTER_STORAGE_KEY, raw)
    unsaved = undefined
  } catch {
    // 저장하지 못해도 화면은 그대로 돈다. 이번 방문 동안만 기억한다.
    unsaved = raw
  }
  tell()
}

function cleanIds(ids: readonly string[], max: number): string[] {
  return [...new Set(ids)].filter((id) => ID.test(id)).slice(0, max)
}

function cleanPick(pick: StarterPick): StarterPick {
  return { repoIds: cleanIds(pick.repoIds, STARTER_MAX_REPOS), sourceIds: cleanIds(pick.sourceIds, STARTER_MAX_SOURCES) }
}

/** 꼴에 안 맞는 열쇠 · id 를 버리고, 겹친 id 는 먼저 나온 묶음에만 두고, 윗선에서 자른다 */
function cleanScatter(scatter: StarterScatter | null): StarterScatter | null {
  if (scatter === null) return null
  const keys = (list: readonly string[]) => [...new Set(list)].filter((key) => BUNDLE.test(key)).slice(0, STARTER_MAX_BUNDLES)
  const picks: StarterScatter['picks'] = []
  const all = new Set<string>()
  for (const pick of scatter.picks) {
    if (picks.length >= STARTER_MAX_BUNDLES) break
    if (!BUNDLE.test(pick.key) || picks.some((before) => before.key === pick.key)) continue
    const ids: string[] = []
    for (const id of pick.ids) {
      if (all.size >= STARTER_MAX_PICKED) break
      if (!ID.test(id) || all.has(id)) continue
      all.add(id)
      ids.push(id)
    }
    if (ids.length > 0) picks.push({ key: pick.key, ids })
  }
  return { picks, no: keys(scatter.no), seen: keys(scatter.seen) }
}

/** 걸음 3에서 고른 자료 id 모두(묶음의 차례대로) */
export function scatterIds(scatter: StarterScatter | null): string[] {
  return scatter === null ? [] : scatter.picks.flatMap((pick) => pick.ids)
}

/** 틀의 실행 표시를 짓는다(영문 소문자 · 숫자 12자). 뜻이 있는 글을 싣지 않는다 */
export function newRunId(): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(12)
  globalThis.crypto.getRandomValues(bytes)
  return [...bytes].map((byte) => letters[byte % letters.length]).join('')
}

function freshDraft(): StarterDraft {
  return {
    at: 0,
    step: 'name',
    name: null,
    type: null,
    tried: false,
    projectId: null,
    repoIds: [],
    sourceIds: [],
    done: { repoIds: [], sourceIds: [] },
    linked: 0,
    run: null,
    scatter: null,
    scatterDone: false,
    scattered: 0,
    scatterLinked: 0,
    take: [],
    takeSent: false,
    touched: false,
  }
}

/**
 * 초안을 고친다(없으면 새로 만든다). 준 칸만 바뀐다.
 * projectId 가 생기면 이름은 지운다 — 그 뒤로는 서버 목록에서 읽는다.
 */
export function saveDraft(patch: Partial<Omit<StarterDraft, 'at'>>): void {
  const now = readStarter()
  // 고른 것을 들고 새로 생기는 초안은 손댄 것으로 본다(미리 체크가 그것을 덮지 않게).
  const fresh = now.draft ?? { ...freshDraft(), touched: (patch.repoIds?.length ?? 0) + (patch.sourceIds?.length ?? 0) > 0 }
  const merged: StarterDraft = { ...fresh, ...patch, at: Date.now() }
  const pick = cleanPick(merged)
  const projectId = merged.projectId !== null && ID.test(merged.projectId) ? merged.projectId : null
  const typed = merged.name === null ? '' : merged.name.trim().slice(0, STARTER_NAME_MAX)
  write({
    v: 1,
    done: now.done,
    draft: {
      ...merged,
      ...pick,
      projectId,
      name: projectId !== null || typed === '' ? null : typed,
      type: projectId === null ? merged.type : null,
      done: cleanPick(merged.done),
      linked: isCount(merged.linked) ? merged.linked : 0,
      run: merged.run !== null && RUN.test(merged.run) ? merged.run : null,
      scatter: cleanScatter(merged.scatter),
      scatterDone: merged.scatterDone === true,
      scattered: isCount(merged.scattered) ? merged.scattered : 0,
      scatterLinked: isCount(merged.scatterLinked) ? merged.scatterLinked : 0,
      take: cleanTake(merged.take),
      takeSent: merged.takeSent === true,
      touched: merged.touched === true,
    },
  })
}

/** 초안을 지운다. 끝낸 줄은 그대로 둔다 */
export function clearDraft(): void {
  const now = readStarter()
  if (now.draft === null) return
  write({ v: 1, draft: null, done: now.done })
}

/**
 * 묶기를 끝낸 초안을 끝낸 줄의 맨 앞으로 옮긴다. 만든 프로젝트가 없는 초안이면 아무것도 하지 않는다.
 * expected 는 고를 때 센 수(모르면 0), takeSkipped 는 받기를 시작하지 못한 수.
 */
export function finishDraft(expected: number, takeSkipped = 0): StarterDone | null {
  const now = readStarter()
  const draft = now.draft
  if (draft === null || draft.projectId === null) return null
  const row: StarterDone = {
    at: Date.now(),
    projectId: draft.projectId,
    repoIds: draft.done.repoIds,
    sourceIds: draft.done.sourceIds,
    linked: draft.linked,
    expected: isCount(expected) ? expected : 0,
    undoneAt: null,
    unlinked: 0,
    run: draft.run,
    scattered: draft.scattered,
    scatterLinked: draft.scatterLinked,
    take: draft.takeSent ? draft.take : [],
    takeSkipped: isCount(takeSkipped) ? takeSkipped : 0,
  }
  // 걸음 3에서 [아님]이라 한 묶음은 「프로젝트」 화면의 다시 찾기에서도 미리 체크하지 않게 넘겨 둔다(열쇠만).
  if (draft.scatter !== null && draft.scatter.no.length > 0) saveProjectNo(draft.projectId, [...draft.scatter.no, ...readProjectNo(draft.projectId)])
  write({ v: 1, draft: null, done: [row, ...now.done.filter((before) => before.projectId !== row.projectId)].slice(0, STARTER_MAX_DONE) })
  return row
}

/**
 * 프로젝트를 만든 뒤의 초안을 내려놓는다(서버는 바꾸지 않는다). 이은 줄이 있으면 끝낸 줄로 옮겨 되돌리기 길을 남기고('kept'),
 * 없으면 초안만 지운다('cleared'). 만든 프로젝트가 없는 초안이면 아무것도 하지 않는다(null).
 */
export function setAsideDraft(): 'kept' | 'cleared' | null {
  const draft = readStarter().draft
  if (draft === null || draft.projectId === null) return null
  if (draft.done.repoIds.length + draft.done.sourceIds.length === 0 && !draft.scatterDone && !draft.takeSent) {
    clearDraft()
    return 'cleared'
  }
  // 고를 때 센 수는 적지 않는다(0 은 '모름') — 다 잇지 않았으므로 견줄 수가 아니다.
  return finishDraft(0) === null ? null : 'kept'
}

/** 끝낸 줄에 되돌렸다고 적는다 */
export function markUndone(projectId: string, unlinked: number): void {
  const now = readStarter()
  if (!now.done.some((row) => row.projectId === projectId)) return
  write({
    ...now,
    done: now.done.map((row) => (row.projectId === projectId ? { ...row, undoneAt: Date.now(), unlinked: isCount(unlinked) ? unlinked : 0 } : row)),
  })
}

/** 끝낸 줄 하나를 지운다(그 프로젝트가 서버에 없을 때) */
export function forgetDone(projectId: string): void {
  const now = readStarter()
  if (!now.done.some((row) => row.projectId === projectId)) return
  write({ ...now, done: now.done.filter((row) => row.projectId !== projectId) })
}

/**
 * 되돌린 끝낸 줄을 초안으로 되살린다('같은 것을 다시 잇기'). 프로젝트는 이미 있으므로 묶기는 잇기만 한다.
 * 하다 만 다른 초안이 있으면 덮어쓰지 않고 false 를 돌려준다.
 */
export function reviveDone(projectId: string): boolean {
  const now = readStarter()
  const row = now.done.find((one) => one.projectId === projectId)
  if (row === undefined || now.draft !== null) return false
  write({
    v: 1,
    // 흩어진 것은 다시 찾게 한다(그 사이 자료가 바뀌었을 수 있다). 실행 표시는 그대로 옮긴다.
    // 묶으면서 받은 저장소도 그대로 옮긴다: 같은 실행 표시로 다시 보내면 서버가 받지 않고 다시 잇는다.
    draft: { ...freshDraft(), at: Date.now(), touched: true, take: row.take, step: 'scatter', tried: true, projectId, repoIds: row.repoIds, sourceIds: row.sourceIds, run: row.run },
    done: now.done.filter((one) => one.projectId !== projectId),
  })
  return true
}

function onStorage(event: StorageEvent): void {
  // 다른 탭이 고친 것도 따라간다. key 가 null 이면 모두 지운 것이다.
  if (event.key === null || event.key === STARTER_STORAGE_KEY) tell()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

/** 지금 적혀 있는 기억. 이 화면에서 적으면 바로 따라 바뀐다 */
export function useStarter(): StarterMemory {
  return useSyncExternalStore(subscribe, readStarter)
}

/** 시험이 끝에 치울 때만 쓴다: 저장소의 글과 이번 방문의 기억을 모두 지운다 */
export function resetStarterForTest(): void {
  unsaved = undefined
  try {
    window.localStorage.removeItem(STARTER_STORAGE_KEY)
    window.localStorage.removeItem(PROJECT_NO_STORAGE_KEY)
  } catch {
    // 지우지 못해도 시험은 이어 간다.
  }
  cache = { raw: null, view: EMPTY, until: Infinity }
  tell()
}

/**
 * 「프로젝트」 화면에서 그 프로젝트의 자료를 뺀 뒤에 부른다. 하다 만 것이 그 프로젝트의 것이면 '이미 이었습니다'로 적어 둔 줄을 비운다 —
 * 어느 줄이 빠졌는지 화면이 다 알지 못하므로 모두 비운다. 잇기는 다시 보내도 안전하다(서버가 이미 이어진 것은 세지 않는다).
 */
export function forgetLinkedInDraft(projectId: string): void {
  const draft = readStarter().draft
  if (draft === null || draft.projectId !== projectId) return
  if (draft.done.repoIds.length + draft.done.sourceIds.length === 0 && !draft.scatterDone) return
  saveDraft({ done: { repoIds: [], sourceIds: [] }, scatterDone: false })
}

// ───────────────────────────── 프로젝트마다의 '아님' ─────────────────────────────

export const PROJECT_NO_STORAGE_KEY = 'ragdb.real.project.scatter-no'
const PROJECT_NO_MAX_PROJECTS = 20

function readProjectNoAll(): Record<string, string[]> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(PROJECT_NO_STORAGE_KEY) ?? 'null')
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
    const out: Record<string, string[]> = {}
    for (const [projectId, keys] of Object.entries(value as Record<string, unknown>).slice(0, PROJECT_NO_MAX_PROJECTS)) {
      if (!ID.test(projectId) || !Array.isArray(keys)) continue
      out[projectId] = [...new Set(keys.filter((key): key is string => typeof key === 'string' && BUNDLE.test(key)))].slice(0, STARTER_MAX_BUNDLES)
    }
    return out
  } catch {
    return {}
  }
}

/** 이 프로젝트의 흩어진 것 묶음 가운데 사용자가 [아님]이라 한 묶음 열쇠(이 브라우저의 기억, 열쇠만) */
export function readProjectNo(projectId: string): string[] {
  return readProjectNoAll()[projectId] ?? []
}

/** [아님]이라 한 묶음 열쇠를 적는다(새 것 먼저). 빈 목록이면 그 프로젝트의 줄을 지운다 */
export function saveProjectNo(projectId: string, keys: readonly string[]): void {
  if (!ID.test(projectId)) return
  const all = readProjectNoAll()
  delete all[projectId]
  const clean = [...new Set(keys)].filter((key) => BUNDLE.test(key)).slice(0, STARTER_MAX_BUNDLES)
  // 방금 고친 프로젝트를 앞에 둔다(윗선을 넘으면 오래 건드리지 않은 프로젝트부터 버려진다).
  const next = Object.fromEntries([...(clean.length > 0 ? [[projectId, clean] as const] : []), ...Object.entries(all)].slice(0, PROJECT_NO_MAX_PROJECTS))
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(PROJECT_NO_STORAGE_KEY)
    else window.localStorage.setItem(PROJECT_NO_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 적지 못해도 화면은 그대로 쓴다(다음에 다시 물을 뿐이다).
  }
}
