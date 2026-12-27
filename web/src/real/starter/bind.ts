import { api, ApiError } from '@/api/client'
import type { ProjectRow, ProjectsResponse } from '../api/classify'
import type { ProjectTypeKey } from '../api/project-docs'
import { LINK_CHUNK, linkItems, linkWhole, unlinkFrom } from '../api/projects'
import { receiveIntoProject, type SurveyRepoRef } from '../api/starter'
import type { StarterPick } from './memory'

/**
 * 틀 '프로젝트 만들기'의 묶기와 되돌리기 — 서버에 보내는 요청의 차례. React 밖의 함수다.
 *
 * 묶기: 프로젝트 목록(GET) → 만들기(POST, 아직 없을 때만) → 뼈대의 줄마다 통째로 잇기(POST 하나)
 *       → 흩어진 데서 고른 자료 id 를 2,000개씩 잇기(POST) → 아직 받지 않은 저장소를 5개씩 받기 시작(POST).
 * 받기를 마지막에 두는 까닭: 앞의 것은 곧 끝나고, 받기는 시작하면 창을 닫아도 이어진다. 시작하면 묶기는 끝난 것이다.
 * 이음에는 "틀의 뼈대" · "틀의 흩어진 것"이라는 표시와 실행 표시(runId)를 남긴다 — 되돌리기가 이 틀이 이은 것만 빼는 데 쓴다.
 * 한 줄이 실패하면 거기서 멈춘다(뒤의 줄을 계속하지 않는다).
 * 같은 것을 다시 보내도 서버가 changed 에 세지 않으므로, 멈춘 데서 이어 해도 안전하다.
 */

export { LINK_CHUNK }

/** 흩어진 데서 고른 것은 줄 하나로 다룬다 */
export const SCATTER_ROW_ID = 'scattered'
/** 한 요청에 담는 받을 저장소 수. 저장소마다 시작에 0.6초쯤 걸려, 20개를 한 번에 보내면 12초 동안 멈출 수 없다 */
const TAKE_AT_ONCE = 5
/** 받기 시작도 줄 하나로 다룬다 */
export const TAKE_ROW_ID = 'take'

export interface BindRow {
  kind: 'repo' | 'source' | 'scattered' | 'take'
  /** 저장소 id · 수집 경로 id. 흩어진 줄은 SCATTER_ROW_ID, 받기 줄은 TAKE_ROW_ID */
  id: string
  /** 고를 때 센 수(모르면 0). 화면에 보이는 데만 쓴다 */
  expected: number
}

export interface BindInput {
  /** 만들 프로젝트의 이름(앞뒤 빈칸을 뗀 것). projectId 가 있으면 쓰지 않는다 */
  name: string | null
  /** 고른 형식. 없거나 null 이면 싣지 않는다(서버가 저장소가 있는지로 정한다). 만들 때만 쓴다 */
  type?: ProjectTypeKey | null
  /** 이미 만든 프로젝트. 있으면 만들기를 건너뛴다 */
  projectId: string | null
  /** 뼈대의 줄(저장소 · 폴더) */
  rows: readonly BindRow[]
  /** 이미 잇기를 끝낸 줄(건너뛴다) */
  done: StarterPick
  /** 틀의 실행 표시(영문 소문자 · 숫자 12자) */
  runId: string
  /** 흩어진 데서 고른 자료 id */
  scatterIds: readonly string[]
  /** 흩어진 것 잇기를 이미 끝냈는가(건너뛴다) */
  scatterDone: boolean
  /** 받기 시작할 저장소. 같은 실행 표시로 다시 보내도 새로 시작하지 않는다 */
  take: readonly SurveyRepoRef[]
}

/** 받기를 시작하지 못한 저장소. 이름을 모르면 label 이 null */
export interface TakeSkipped {
  label: string | null
  message: string
}

export type BindEvent =
  | { type: 'created'; projectId: string }
  /** 줄을 보내는 중. 흩어진 줄이 여러 번에 나뉠 때만 sent · total 이 있다 */
  | { type: 'link'; row: BindRow; sent?: number; total?: number }
  | { type: 'row-done'; row: BindRow; changed: number; matched: number }
  /** 받기를 시작했다 */
  | { type: 'taken'; row: BindRow; started: number }

export type BindResult =
  | { ok: true; projectId: string; linked: number; skipped: TakeSkipped[] }
  | {
      ok: false
      at: 'create'
      row: null
      error: unknown
      projectId: null
      linked: 0
      /** 만들어지지 않은 것이 확실한가(4xx 로 거절됐거나, 목록을 다시 받아 없음을 봤다) */
      certain: boolean
    }
  | { ok: false; at: 'link'; row: BindRow; error: unknown; projectId: string; linked: number }
  | { ok: false; at: 'stopped'; row: null; error: null; projectId: string | null; linked: number }
  | {
      ok: false
      at: 'clash'
      row: null
      error: unknown
      projectId: null
      linked: 0
      /** 같은 이름으로 이미 있는 프로젝트. 목록을 받지 못했으면 null */
      existing: ProjectRow | null
    }

type Stopped = () => boolean

function fetchProjects(): Promise<ProjectsResponse> {
  return api.get<ProjectsResponse>('/v1/projects')
}

function chunksOf<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let from = 0; from < list.length; from += size) out.push(list.slice(from, from + size))
  return out
}

function isDone(done: StarterPick, row: BindRow): boolean {
  return (row.kind === 'repo' ? done.repoIds : done.sourceIds).includes(row.id)
}

type Created =
  | { ok: true; projectId: string }
  | Extract<BindResult, { at: 'create' | 'clash' }>

/** 목록을 받아 같은 이름을 보고, 없으면 만든다 */
async function createProject(name: string, type: ProjectTypeKey | null): Promise<Created> {
  // 목록을 못 받았으면 미리 막지 않고 서버의 답(409)에 맡긴다.
  const before = await fetchProjects().catch(() => null)
  const same = before?.projects.find((row) => row.name === name)
  if (same !== undefined) {
    return { ok: false, at: 'clash', row: null, error: null, projectId: null, linked: 0, existing: same }
  }
  try {
    const made = await api.post<ProjectRow>('/v1/projects', type === null ? { name } : { name, type })
    return { ok: true, projectId: made.id }
  } catch (error) {
    const status = error instanceof ApiError ? error.status : null
    if (status === 409) {
      const after = await fetchProjects().catch(() => null)
      const existing = after?.projects.find((row) => row.name === name) ?? null
      return { ok: false, at: 'clash', row: null, error, projectId: null, linked: 0, existing }
    }
    // 서버가 거절했다(4xx) — 만들어지지 않았다.
    if (status !== null && status >= 400 && status < 500) {
      return { ok: false, at: 'create', row: null, error, projectId: null, linked: 0, certain: true }
    }
    // 답을 받지 못했다: 만들어졌는지 모른다. 목록을 다시 받아, 누르기 전에 없던 같은 이름의 id 가 있으면 그것이 방금 만든 것이다.
    const after = await fetchProjects().catch(() => null)
    if (before !== null && after !== null) {
      const known = new Set(before.projects.map((row) => row.id))
      const made = after.projects.find((row) => row.name === name && !known.has(row.id))
      if (made !== undefined) return { ok: true, projectId: made.id }
      return { ok: false, at: 'create', row: null, error, projectId: null, linked: 0, certain: true }
    }
    return { ok: false, at: 'create', row: null, error, projectId: null, linked: 0, certain: false }
  }
}

/**
 * 묶기. on 은 한 데까지를 알린다(화면이 그때마다 기억에 적는다). stopped 가 참이면 다음 요청을 보내지 않고 멈춘다.
 * 분류기를 돌리지 않고, 규칙을 만들지 않는다. 받기는 사용자가 고른 저장소만 시작한다.
 */
export async function runBind(input: BindInput, on: (event: BindEvent) => void, stopped: Stopped): Promise<BindResult> {
  let projectId = input.projectId
  let linked = 0
  const halted = (more = 0): BindResult => ({ ok: false, at: 'stopped', row: null, error: null, projectId, linked: linked + more })

  if (projectId === null) {
    if (stopped()) return halted()
    const made = await createProject(input.name ?? '', input.type ?? null)
    if (!made.ok) return made
    projectId = made.projectId
    on({ type: 'created', projectId })
  }

  // 뼈대: 줄 하나에 요청 하나(저장소 하나, 또는 수집 경로의 저장소 밖 자료).
  for (const row of input.rows) {
    if (row.kind === 'scattered' || row.kind === 'take' || isDone(input.done, row)) continue
    if (stopped()) return halted()
    on({ type: 'link', row })
    try {
      const answer = await linkWhole(projectId, row.kind === 'repo' ? { repoId: row.id } : { sourceId: row.id }, { via: 'frame', runId: input.runId })
      linked += answer.changed
      on({ type: 'row-done', row, changed: answer.changed, matched: answer.matched })
    } catch (error) {
      // 줄은 끝난 것으로 적지 않는다 — 다시 보내도 안전하다.
      return { ok: false, at: 'link', row, error, projectId, linked }
    }
  }

  // 흩어진 것: 고른 자료 id 를 2,000개씩. 도중에 멈추면 이어 할 때 전부 다시 보낸다(서버가 이미 이은 것은 세지 않는다).
  if (input.scatterIds.length > 0 && !input.scatterDone) {
    const row: BindRow = { kind: 'scattered', id: SCATTER_ROW_ID, expected: input.scatterIds.length }
    const parts = chunksOf(input.scatterIds, LINK_CHUNK)
    let changed = 0
    let matched = 0
    let sent = 0
    for (const part of parts) {
      // 이 줄에서 앞의 묶음이 이은 것도 한 데까지에 센다(멈춘 때도, 실패한 때도).
      if (stopped()) return halted(changed)
      on(parts.length > 1 ? { type: 'link', row, sent, total: input.scatterIds.length } : { type: 'link', row })
      try {
        const answer = await linkItems(projectId, part, { via: 'scattered', runId: input.runId })
        changed += answer.changed
        matched += answer.matched
      } catch (error) {
        return { ok: false, at: 'link', row, error, projectId, linked: linked + changed }
      }
      sent += part.length
    }
    linked += changed
    on({ type: 'row-done', row, changed, matched })
  }

  // 받지 않은 저장소: 받기를 시작하기만 한다. 시작하지 못한 것은 묶기를 멈추지 않고 까닭을 모아 돌려준다.
  const skipped: TakeSkipped[] = []
  if (input.take.length > 0) {
    const row: BindRow = { kind: 'take', id: TAKE_ROW_ID, expected: input.take.length }
    let started = 0
    for (const part of chunksOf(input.take, TAKE_AT_ONCE)) {
      if (stopped()) return halted()
      on({ type: 'link', row })
      try {
        const answer = await receiveIntoProject(projectId, input.runId, part)
        started += answer.batches.length
        skipped.push(...answer.skipped.map(({ label, message }) => ({ label, message })))
      } catch (error) {
        return { ok: false, at: 'link', row, error, projectId, linked }
      }
    }
    on({ type: 'taken', row, started })
  }
  return { ok: true, projectId, linked, skipped }
}

export interface UndoInput {
  projectId: string
  /** 틀의 실행 표시. 있으면 그 실행이 이은 것만 뺀다(요청 하나) */
  run: string | null
  /** 실행 표시가 없는 옛 끝낸 줄에서만 쓴다: 저장소 · 폴더째 뺀다 */
  rows: ReadonlyArray<Pick<BindRow, 'kind' | 'id'>>
}

export type UndoResult = { ok: true; unlinked: number } | { ok: false; error: unknown; unlinked: number; stopped: boolean }

/**
 * 되돌리기.
 * 실행 표시가 있으면 그 실행이 이은 것만 뺀다 — 전부터 이어져 있던 것과 다른 길로 이은 것은 서버가 건드리지 않는다.
 * 없으면(옛 끝낸 줄) 고른 저장소 · 폴더의 자료를 통째로 뺀다(예전과 같은 뜻).
 * 프로젝트는 지우지 않는다. 빼기도 다시 보내면 안전하다.
 */
export async function runUndo(input: UndoInput, on: (unlinked: number) => void, stopped: Stopped): Promise<UndoResult> {
  let unlinked = 0
  try {
    if (input.run !== null) {
      if (stopped()) return { ok: false, error: null, unlinked, stopped: true }
      unlinked += (await unlinkFrom(input.projectId, { runId: input.run })).changed
      on(unlinked)
      return { ok: true, unlinked }
    }
    for (const row of input.rows) {
      if (row.kind === 'scattered' || row.kind === 'take') continue
      if (stopped()) return { ok: false, error: null, unlinked, stopped: true }
      unlinked += (await unlinkFrom(input.projectId, row.kind === 'repo' ? { repoId: row.id } : { sourceId: row.id })).changed
      on(unlinked)
    }
  } catch (error) {
    return { ok: false, error, unlinked, stopped: false }
  }
  return { ok: true, unlinked }
}
