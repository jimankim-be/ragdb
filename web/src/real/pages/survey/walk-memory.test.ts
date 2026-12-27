import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WALK_KEEP_MS,
  WALK_STORAGE_KEY,
  clearWalk,
  markRowSent,
  openCountOf,
  readWalk,
  removeRow,
  setRowClosed,
  setRowOn,
  setRowSurvey,
  startWalk,
  type WalkMemory,
} from './walk-memory'

const stored = () => window.localStorage.getItem(WALK_STORAGE_KEY)
const row = (key: string, over: Partial<WalkMemory['rows'][number]> = {}) => ({ key, surveyId: null, on: true, sent: false, ...over })
const put = (value: unknown) => window.localStorage.setItem(WALK_STORAGE_KEY, typeof value === 'string' ? value : JSON.stringify(value))

describe('여러 곳 살펴보기 묶음을 이 브라우저에 적는 것', () => {
  beforeEach(() => clearWalk())
  afterEach(() => {
    vi.restoreAllMocks()
    clearWalk()
  })

  it('아무것도 없으면 묶음이 없다', () => {
    expect(readWalk()).toBeNull()
  })

  it('새 묶음: 줄마다 번호 없음 · 체크 켜짐 · 보내지 않음이고, 다시 시작하면 덮어쓴다', () => {
    startWalk(['downloads', 'desktop'])
    const walk = readWalk()!
    expect(walk.v).toBe(1)
    expect(walk.rows).toEqual([row('downloads'), row('desktop')])
    expect(JSON.parse(stored()!)).toEqual(walk)
    // 같은 글이면 같은 객체다(다시 그리지 않게).
    expect(readWalk()).toBe(walk)

    startWalk(['src_01example', 'src_01example'])
    expect(readWalk()!.rows).toEqual([row('src_01example')])
    startWalk([])
    expect(readWalk()).toBeNull()
  })

  it('줄을 고친다: 번호 · 체크 · 보냄 · 빼기. 마지막 줄을 빼면 묶음이 없어진다', () => {
    startWalk(['downloads', 'desktop'])
    setRowSurvey('downloads', 'svy_01example')
    setRowOn('desktop', false)
    markRowSent('downloads')
    expect(readWalk()!.rows).toEqual([row('downloads', { surveyId: 'svy_01example', sent: true }), row('desktop', { on: false })])

    // 없는 열쇠와 이상한 번호는 아무것도 바꾸지 않는다.
    const before = readWalk()
    setRowSurvey('nowhere', 'svy_02example')
    setRowSurvey('desktop', 'bad id/..')
    markRowSent('nowhere')
    expect(readWalk()).toBe(before)

    // 다시 살펴보면(번호가 바뀌면) 보냈다는 표시는 지워진다.
    setRowSurvey('downloads', null)
    expect(readWalk()!.rows[0]).toEqual(row('downloads'))

    removeRow('downloads')
    expect(readWalk()!.rows).toEqual([row('desktop', { on: false })])
    removeRow('desktop')
    expect(readWalk()).toBeNull()
    expect(stored()).toBeNull()
  })

  it('마무리 표시: 받을 것이 없는 곳에 붙이고 뗀다. 받기를 보낸 곳에는 붙지 않고, 다시 살펴보거나 받기를 보내면 지워진다', () => {
    startWalk(['downloads', 'desktop', 'docs'])
    setRowSurvey('downloads', 'svy_01example')
    setRowSurvey('desktop', 'svy_02example')
    expect(openCountOf(readWalk())).toBe(3)
    markRowSent('downloads')
    setRowClosed('desktop', true)
    expect(readWalk()!.rows[1]).toEqual(row('desktop', { surveyId: 'svy_02example', closed: true }))
    // 이어 볼 것의 수: 보낸 곳과 마무리한 곳은 빠진다.
    expect(openCountOf(readWalk())).toBe(1)
    expect(openCountOf(null)).toBe(0)

    // 같은 값을 다시 적으면 아무것도 바뀌지 않는다. 받기를 보낸 곳에는 붙지 않는다.
    const before = readWalk()
    setRowClosed('desktop', true)
    setRowClosed('downloads', true)
    setRowClosed('docs', false)
    setRowClosed('nowhere', true)
    expect(readWalk()).toBe(before)

    // 새로 고쳐도(적힌 글에서 다시 읽어도) 남는다.
    expect(JSON.parse(stored()!).rows.map((one: { closed?: boolean }) => one.closed)).toEqual([undefined, true, undefined])

    // 뗀다 · 다시 살펴본다 · 받기를 보낸다 — 어느 쪽이든 표시가 없어진다.
    setRowClosed('desktop', false)
    expect(readWalk()!.rows[1]).toEqual(row('desktop', { surveyId: 'svy_02example' }))
    expect('closed' in readWalk()!.rows[1]!).toBe(false)
    setRowClosed('desktop', true)
    setRowSurvey('desktop', 'svy_03example')
    expect('closed' in readWalk()!.rows[1]!).toBe(false)
    setRowClosed('desktop', true)
    markRowSent('desktop')
    expect(readWalk()!.rows[1]).toEqual(row('desktop', { surveyId: 'svy_03example', sent: true }))
    expect('closed' in readWalk()!.rows[1]!).toBe(false)
    expect(openCountOf(readWalk())).toBe(1)
  })

  it('적힌 글의 마무리 표시: 참 · 거짓 · 없음은 읽고, 받기를 보낸 곳의 것은 버리고, 다른 꼴이면 묶음을 버린다', () => {
    const at = Date.now()
    const rows = (closed: unknown, sent = false) => ({ v: 1, at, rows: [{ key: 'downloads', surveyId: 'svy_01example', on: true, sent, closed }] })
    put(rows(true))
    expect(readWalk()!.rows[0]!.closed).toBe(true)
    put(rows(false))
    expect('closed' in readWalk()!.rows[0]!).toBe(false)
    put(rows(true, true))
    expect('closed' in readWalk()!.rows[0]!).toBe(false)
    put(rows('yes'))
    expect(readWalk()).toBeNull()
  })

  const good = (over: Record<string, unknown> = {}) => ({ v: 1, at: Date.now(), rows: [row('downloads', { surveyId: 'svy_01example' })], ...over })

  it.each([
    ['깨진 글', '{"v":1,'],
    ['객체가 아님', '"yes"'],
    ['모르는 판', good({ v: 2 })],
    ['빈 줄', good({ rows: [] })],
    ['줄이 배열이 아님', good({ rows: 'downloads' })],
    ['51줄', good({ rows: Array.from({ length: 51 }, (_, index) => row(`place-${index}`)) })],
    ['같은 열쇠 두 번', good({ rows: [row('downloads'), row('downloads')] })],
    ['빈 열쇠', good({ rows: [row('')] })],
    ['번호에 빗금', good({ rows: [row('downloads', { surveyId: 'svy/01' })] })],
    ['번호에 빈칸', good({ rows: [row('downloads', { surveyId: 'svy 01' })] })],
    ['체크가 글', good({ rows: [{ ...row('downloads'), on: 'yes' }] })],
    ['보냄이 없음', good({ rows: [{ key: 'downloads', surveyId: null, on: true }] })],
    ['때가 수가 아님', good({ at: '2026-12-25' })],
    ['8일 전', good({ at: Date.now() - 8 * 24 * 60 * 60 * 1000 })],
  ])('꼴이 어긋나거나 낡으면(%s) 버린다', (_name, raw) => {
    put(raw)
    expect(readWalk()).toBeNull()
  })

  it('6일 전의 묶음은 남고, 7일이 지나면 같은 글이어도 버린다', () => {
    const at = Date.now() - 6 * 24 * 60 * 60 * 1000
    put(good({ at }))
    expect(readWalk()!.rows).toHaveLength(1)
    vi.spyOn(Date, 'now').mockReturnValue(at + WALK_KEEP_MS + 1)
    expect(readWalk()).toBeNull()
  })

  it('저장이 막힌 브라우저에서도 이번 방문 동안은 읽히고, 지울 수 있다', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('저장할 수 없습니다')
    })
    startWalk(['downloads'])
    setRowSurvey('downloads', 'svy_01example')
    expect(readWalk()!.rows).toEqual([row('downloads', { surveyId: 'svy_01example' })])
    expect(stored()).toBeNull()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('지울 수 없습니다')
    })
    clearWalk()
    expect(readWalk()).toBeNull()
  })

  it('기억에는 경로도 곳의 이름도 들어가지 않는다(열쇠와 살펴보기 번호뿐)', () => {
    startWalk(['downloads', 'src_01example'])
    setRowSurvey('downloads', 'svy_01example')
    const raw = stored()!
    expect(raw).not.toMatch(/\\|:\/|C:|sandbox|다운로드/)
    expect(Object.keys(JSON.parse(raw).rows[0]).sort()).toEqual(['key', 'on', 'sent', 'surveyId'])
  })
})
