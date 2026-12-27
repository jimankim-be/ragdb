import { describe, expect, it } from 'vitest'
import { bundlesWith, surveyDone, surveyResult, surveyRunning } from '../../test/survey-fixtures'
import { sumOf } from './text'
import type { WalkRow } from './walk-memory'
import { closedKeysOf, isActive, isMoving, phaseOf, rowStateOf, rowSumOf, totalOf, type RowInput, type RowState, type SurveyLook } from './walk-model'

const row = (over: Partial<WalkRow> = {}): WalkRow => ({ key: 'downloads', surveyId: null, on: true, sent: false, ...over })
const withId = row({ surveyId: 'svy_02example' })
const look = (over: Partial<SurveyLook> = {}): SurveyLook => ({ pending: false, failed: false, missing: false, data: undefined, ...over })
const input = (over: Partial<RowInput>): RowInput => ({ row: row(), placeKnown: true, mark: undefined, look: null, ...over })

describe('줄의 상태 — 기억과 조회에서 미루어 정한다', () => {
  it.each<[RowState, Partial<RowInput>]>([
    ['queued', {}],
    ['queued', { placeKnown: null }],
    ['starting', { mark: 'starting' }],
    ['blocked', { mark: 'blocked' }],
    ['start-failed', { mark: 'failed' }],
    ['lost', { placeKnown: false }],
    ['loading', { row: withId, look: look({ pending: true }) }],
    ['gone', { row: withId, look: look({ failed: true, missing: true }) }],
    ['load-failed', { row: withId, look: look({ failed: true }) }],
    ['running', { row: withId, look: look({ data: surveyRunning }) }],
    ['done', { row: withId, look: look({ data: surveyDone() }) }],
    ['failed', { row: withId, look: look({ data: { ...surveyRunning, status: 'failed', error: '읽을 권한이 없습니다' } }) }],
    ['canceled', { row: withId, look: look({ data: { ...surveyRunning, status: 'canceled' } }) }],
    // 끝났다는데 결과가 없으면 끝내지 못한 것으로 본다.
    ['failed', { row: withId, look: look({ data: { ...surveyRunning, status: 'done' } }) }],
    // 다시 묻다 실패하면 앞의 답을 값처럼 보이지 않는다.
    ['load-failed', { row: withId, look: look({ failed: true, data: surveyRunning }) }],
    ['gone', { row: withId, look: look({ failed: true, missing: true, data: surveyDone() }) }],
    // 번호가 있는 줄은 시작 표시가 남아 있어도 조회를 따른다.
    ['done', { row: withId, mark: 'blocked', look: look({ data: surveyDone() }) }],
  ])('%s', (state, over) => {
    expect(rowStateOf(input(over))).toBe(state)
  })

  it('기다리거나 도는 상태와, 서버의 자리를 차지하는 상태', () => {
    const all: RowState[] = ['queued', 'starting', 'blocked', 'start-failed', 'lost', 'loading', 'gone', 'load-failed', 'running', 'done', 'failed', 'canceled']
    expect(all.filter(isMoving)).toEqual(['queued', 'starting', 'blocked', 'loading', 'running'])
    expect(all.filter(isActive)).toEqual(['starting', 'loading', 'running'])
  })
})

describe('화면의 모습', () => {
  // 셋째 값은 그 줄의 M(지금 받으려는 수). 적지 않으면 받을 것이 있는 줄이다.
  const rows = (...list: Array<[RowState, boolean?, number?]>) => list.map(([state, sent = false, pick = 1]) => ({ state, sent, pick }))
  const phase = (list: ReturnType<typeof rows>, over: { sending?: boolean; startedNow?: boolean } = {}) =>
    phaseOf({ rows: list, sending: false, startedNow: false, ...over })

  it('여섯 가지', () => {
    expect(phase([])).toBe('empty')
    expect(phase(rows(['done'], ['running']))).toBe('looking')
    expect(phase(rows(['done'], ['queued']))).toBe('looking')
    expect(phase(rows(['done'], ['blocked']))).toBe('looking')
    expect(phase(rows(['done'], ['done']))).toBe('pick')
    expect(phase(rows(['done'], ['failed']))).toBe('pick')
    expect(phase(rows(['failed'], ['canceled'], ['gone'], ['start-failed'], ['lost'], ['load-failed']))).toBe('none')
    expect(phase(rows(['done'], ['done']), { sending: true })).toBe('sending')
    expect(phase(rows(['done', true], ['done', true], ['failed']))).toBe('sent')
  })

  it('받기를 보낸 곳과 아직인 곳이 섞이면: 이번 방문에서 시작했으면 받은 뒤, 돌아왔으면 받을 것 정하기', () => {
    expect(phase(rows(['done', true], ['done']), { startedNow: true })).toBe('sent')
    expect(phase(rows(['done', true], ['done']))).toBe('pick')
    // 받은 뒤에 실패한 곳을 다시 살펴보면 살펴보는 모습으로 돌아간다.
    expect(phase(rows(['done', true], ['queued']), { startedNow: true })).toBe('looking')
  })

  it('받을 것이 없는 곳(M = 0)이 끼어 있어도 다 받은 뒤는 끝난다. 아무 곳도 보내지 않았으면 받을 것 정하기에 머문다', () => {
    // 받기를 보낸 곳이 있고 남은 곳이 모두 M = 0 이면: 돌아와도(이번 방문에서 시작한 것이 아니어도) 받은 뒤다.
    expect(phase(rows(['done', true, 0], ['done', false, 0]))).toBe('sent')
    expect(phase(rows(['done', true, 0], ['done', false, 0], ['failed']))).toBe('sent')
    // 받기가 거절돼 받을 것이 남은 곳(M > 0)이 있으면 돌아왔을 때 받을 것 정하기다.
    expect(phase(rows(['done', true, 0], ['done', false, 0], ['done', false, 4]))).toBe('pick')
    // 아무 곳도 보내지 않았으면 모두 M = 0 이어도 받을 것 정하기에 머문다(단추가 꺼지고 까닭이 보인다).
    expect(phase(rows(['done', false, 0], ['done', false, 0]))).toBe('pick')
    expect(phase(rows(['done', false, 0]))).toBe('pick')
    // 받기를 보낸 줄이 끝난 줄이 아니면(다시 살펴보는 중이 아니라 실패로 남았으면) 보낸 곳으로 세지 않는다.
    expect(phase(rows(['failed', true, 0], ['done', false, 0]))).toBe('pick')
  })

  it('마무리 표시가 붙는 줄: 받기를 보낸 곳이 있을 때의, 보내지 않았고 받을 것이 없는 끝난 줄', () => {
    const keyed = (...list: Array<[string, RowState, boolean, number]>) => list.map(([key, state, sent, pick]) => ({ key, state, sent, pick }))
    expect(closedKeysOf(keyed(['a', 'done', true, 0], ['b', 'done', false, 0], ['c', 'done', false, 3], ['d', 'failed', false, 0]))).toEqual(['b'])
    // 아무 곳도 보내지 않았으면 붙지 않는다(그 묶음은 아직 이어 볼 것이다).
    expect(closedKeysOf(keyed(['a', 'done', false, 0], ['b', 'done', false, 0]))).toEqual([])
    expect(closedKeysOf(keyed(['a', 'failed', true, 0], ['b', 'done', false, 0]))).toEqual([])
    expect(closedKeysOf([])).toEqual([])
  })
})

describe('숫자 — 더해서 맞는다', () => {
  const adds = (sum: ReturnType<typeof rowSumOf>) => sum.total === sum.handed + sum.pick + sum.leave

  it('곳 한 줄: N = H + M + K, 두는 것은 한 곳 화면의 둠과 같은 수', () => {
    const plain = rowSumOf(surveyResult())
    expect(plain).toEqual({ total: 31, handed: 0, pick: 9, leave: 22, already: 0, repos: 2 })
    expect(plain.leave).toBe(sumOf(surveyResult()).leave)

    const handed = surveyResult({ bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }), picked: { count: 3, bytes: 30000, repos: 2 }, already: 4 })
    expect(rowSumOf(handed)).toEqual({ total: 31, handed: 6, pick: 3, leave: 22, already: 4, repos: 2 })
    expect(rowSumOf(handed).leave).toBe(sumOf(handed).leave)

    const none = rowSumOf(surveyResult({ picked: { count: 0, bytes: 0, repos: 0 } }))
    expect(none).toMatchObject({ total: 31, handed: 0, pick: 0, leave: 31 })
  })

  it('있을 수 없는 값(받으려는 것이 남은 것보다 많음, 넘긴 것이 전체보다 많음)에서도 맞고 음수가 없다', () => {
    const cases = [
      surveyResult({ picked: { count: 99, bytes: 0, repos: 0 } }),
      surveyResult({ bundles: bundlesWith('docs-recent', { handed: 6 }), picked: { count: 99, bytes: 0, repos: 0 } }),
      surveyResult({ bundles: bundlesWith('docs-recent', { handed: 500 }) }),
      surveyResult({ total: { count: 0, bytes: 0, oldest: null }, bundles: [], picked: { count: 0, bytes: 0, repos: 0 } }),
    ]
    for (const result of cases) {
      const sum = rowSumOf(result)
      expect(adds(sum)).toBe(true)
      for (const value of [sum.total, sum.handed, sum.pick, sum.leave, sum.already]) expect(value).toBeGreaterThanOrEqual(0)
    }
  })

  it('합계 = 체크했고 받을 것이 있는 줄들의 합', () => {
    const a = rowSumOf(surveyResult())
    const b = rowSumOf(surveyResult({ bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }), picked: { count: 3, bytes: 0, repos: 2 } }))
    const zero = rowSumOf(surveyResult({ picked: { count: 0, bytes: 0, repos: 0 } }))
    const total = totalOf([
      { on: true, sum: a },
      { on: true, sum: b },
      { on: false, sum: a },
      { on: true, sum: zero },
    ])
    expect(total).toEqual({ places: 2, pick: 12, leave: 44, handed: 6, total: 62, unchecked: 2, repos: 4 })
    expect(total.total).toBe(total.handed + total.pick + total.leave)
    expect(totalOf([])).toEqual({ places: 0, pick: 0, leave: 0, handed: 0, total: 0, unchecked: 0, repos: 0 })
  })

  it('저장소: 받으려는 것 안에 든 수만 세고, 체크를 끈 곳 · 받을 것이 없는 곳의 것은 합계에 넣지 않는다', () => {
    const two = rowSumOf(surveyResult())
    const none = rowSumOf(surveyResult({ picked: { count: 0, bytes: 0, repos: 0 } }))
    const plain = rowSumOf(surveyResult({ picked: { count: 9, bytes: 1, repos: 0 } }))
    expect([two.repos, none.repos, plain.repos]).toEqual([2, 0, 0])
    // 있을 수 없는 값에서도 받으려는 수를 넘지 않고 음수가 없다.
    expect(rowSumOf(surveyResult({ picked: { count: 1, bytes: 1, repos: 7 } })).repos).toBe(1)
    expect(rowSumOf(surveyResult({ picked: { count: 3, bytes: 1, repos: -2 } })).repos).toBe(0)
    expect(totalOf([{ on: true, sum: two }, { on: false, sum: two }, { on: true, sum: plain }, { on: true, sum: none }]).repos).toBe(2)
  })
})
