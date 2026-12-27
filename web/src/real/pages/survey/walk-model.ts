import type { SurveyResult, SurveyState } from '../../api/survey'
import { sumOf } from './text'
import type { WalkRow } from './walk-memory'

/**
 * 여러 곳 살펴보기 화면의 셈(순수 함수). 줄의 상태와 화면의 모습은 어디에도 따로 적지 않고,
 * 이 브라우저의 기억(walk-memory)과 서버 조회에서 미루어 정한다. 수는 모두 서버가 준 result 에서 온다.
 */

export type RowState =
  | 'queued'
  | 'starting'
  | 'blocked'
  | 'start-failed'
  | 'lost'
  | 'loading'
  | 'gone'
  | 'load-failed'
  | 'running'
  | 'done'
  | 'failed'
  | 'canceled'

export type Phase = 'empty' | 'looking' | 'pick' | 'none' | 'sending' | 'sent'

/** 시작 요청이 지금 어떤지(useWalkRunner 가 들고 있는 값). 기억에는 적지 않는다 */
export type StartMark = 'starting' | 'blocked' | 'failed'

/** 살펴보기 조회 하나의 지금 */
export interface SurveyLook {
  pending: boolean
  failed: boolean
  /** 실패가 404(없는 살펴보기)인가 */
  missing: boolean
  data: SurveyState | undefined
}

export interface RowInput {
  row: WalkRow
  /** 곳 목록에 이 열쇠가 있는가. 목록이 아직 안 왔으면 null */
  placeKnown: boolean | null
  mark: StartMark | undefined
  /** surveyId 가 있을 때의 조회. 없으면 null */
  look: SurveyLook | null
}

export function rowStateOf({ row, placeKnown, mark, look }: RowInput): RowState {
  if (row.surveyId === null || look === null) {
    if (mark === 'starting') return 'starting'
    if (placeKnown === false) return 'lost'
    if (mark === 'blocked') return 'blocked'
    if (mark === 'failed') return 'start-failed'
    return 'queued'
  }
  // 다시 묻다 실패해도 앞의 답을 값처럼 보이지 않는다(도는 줄이 멈춘 채 남지 않게). 404 는 지워진 것이다.
  if (look.failed) return look.missing ? 'gone' : 'load-failed'
  if (look.data === undefined) return 'loading'
  const state = look.data
  if (state.status === 'running') return 'running'
  if (state.status === 'canceled') return 'canceled'
  if (state.status === 'done' && state.result !== null) return 'done'
  return 'failed'
}

/** 아직 끝나지 않은(기다리거나 도는) 줄의 상태 */
const MOVING: ReadonlySet<RowState> = new Set(['queued', 'starting', 'blocked', 'loading', 'running'])
/** 서버에서 자리를 차지하고 있는(또는 곧 차지할) 줄의 상태 — 시작을 미루는 데 쓴다 */
const ACTIVE: ReadonlySet<RowState> = new Set(['starting', 'loading', 'running'])

export const isMoving = (state: RowState) => MOVING.has(state)
export const isActive = (state: RowState) => ACTIVE.has(state)

/** 끝난 줄 가운데 받을 것이 남은(받기를 보내지 않았고 M 이 1 이상인) 줄인가 */
const hasMore = (row: { state: RowState; sent: boolean; pick: number }) => row.state === 'done' && !row.sent && row.pick > 0

export function phaseOf(input: {
  /** pick = 그 줄의 M(지금 받으려는 수). 끝나지 않은 줄은 0 */
  rows: ReadonlyArray<{ state: RowState; sent: boolean; pick: number }>
  /** 받기를 차례로 보내는 중 */
  sending: boolean
  /** 이번 방문에서 받기를 보내 시작한 곳이 하나 이상 있다 */
  startedNow: boolean
}): Phase {
  if (input.rows.length === 0) return 'empty'
  if (input.sending) return 'sending'
  if (input.rows.some((row) => isMoving(row.state))) return 'looking'
  const done = input.rows.filter((row) => row.state === 'done')
  if (done.length === 0) return 'none'
  if (input.startedNow) return 'sent'
  // 받기를 보낸 곳이 있고 남은 곳에 받을 것이 없으면 다 받은 것이다(받을 것이 없는 곳이 끼어 있어도).
  // 아무 곳도 보내지 않았으면 모두 받을 것이 없어도 받을 것을 정하는 모습에 머문다(단추가 꺼지고 까닭이 보인다).
  if (done.some((row) => row.sent) && !done.some(hasMore)) return 'sent'
  return 'pick'
}

/**
 * 마무리 표시(walk-memory 의 closed)가 붙어야 하는 줄의 열쇠 — 받기를 보낸 곳이 하나라도 있을 때,
 * 받기를 보내지 않았고 받을 것이 없는(M = 0) 끝난 줄. 넣기의 '살펴보던 곳이 N곳'에서 이 줄들이 빠진다.
 */
export function closedKeysOf(rows: ReadonlyArray<{ key: string; state: RowState; sent: boolean; pick: number }>): string[] {
  if (!rows.some((row) => row.state === 'done' && row.sent)) return []
  return rows.filter((row) => row.state === 'done' && !row.sent && row.pick === 0).map((row) => row.key)
}

export interface RowSum {
  /** N = 살펴본 줄 수 */
  total: number
  /** H = 이미 받기로 넘긴 줄 */
  handed: number
  /** M = 지금 받으려는 줄 */
  pick: number
  /** K = 두는 것(N - H - M). 한 곳 화면의 '둠'과 같은 수 */
  leave: number
  /** K 안에 든 '이 곳에서 이미 받았고 그대로인 것' */
  already: number
  /** 지금 받으려는 것 가운데 저장소의 수 */
  repos: number
}

/** 곳 한 줄의 셈. N = H + M + K 가 늘 맞고 음수가 없다 */
export function rowSumOf(result: SurveyResult): RowSum {
  const sum = sumOf(result)
  const total = Math.max(0, sum.total)
  const handed = Math.min(total, Math.max(0, sum.handed))
  const receive = Math.min(total, Math.max(handed, sum.receive))
  return {
    total,
    handed,
    pick: receive - handed,
    leave: total - receive,
    already: Math.max(0, result.already ?? 0),
    // 저장소는 받으려는 것 안에 한 줄씩 들어 있으므로 M 을 넘지 않는다.
    repos: Math.min(receive - handed, Math.max(0, result.picked.repos)),
  }
}

export interface Total {
  /** 받으려는 곳(체크했고 받을 것이 있는 곳)의 수 */
  places: number
  pick: number
  leave: number
  handed: number
  total: number
  /** 받지 않는 곳(체크를 껐거나 받을 것이 없는 곳)의 수 */
  unchecked: number
  /** pick 안에 한 줄로 세어진 저장소의 수(받으면 저장소마다 안의 파일 수만큼 받아진다) */
  repos: number
}

/** 합계 = 체크했고 받을 것이 있는 줄들의 합. total = handed + pick + leave */
export function totalOf(rows: ReadonlyArray<{ on: boolean; sum: RowSum }>): Total {
  const used = rows.filter((row) => row.on && row.sum.pick > 0)
  const add = (pick: (sum: RowSum) => number) => used.reduce((n, row) => n + pick(row.sum), 0)
  return {
    places: used.length,
    pick: add((sum) => sum.pick),
    leave: add((sum) => sum.leave),
    handed: add((sum) => sum.handed),
    total: add((sum) => sum.total),
    unchecked: rows.length - used.length,
    repos: add((sum) => sum.repos),
  }
}

/** 화면이 그리는 곳 한 줄 */
export interface RowView {
  row: WalkRow
  state: RowState
  /** 곳의 이름(살펴보기 상태 → 곳 목록 차례로 찾는다). 모르면 null */
  label: string | null
  survey: SurveyState | null
  /** 시작 · 조회의 실패 */
  error: unknown
  /** 끝난 줄(done)의 셈. 그 밖에는 null */
  sum: RowSum | null
}
