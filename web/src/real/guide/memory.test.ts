import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_GUIDE, GUIDE_STORAGE_KEY, markGuide, readGuide, setGuideView, syncGuide, trustedGuide, type GuideMemory } from './memory'

describe('길 지도가 이 브라우저에 적는 것', () => {
  beforeEach(() => window.localStorage.removeItem(GUIDE_STORAGE_KEY))
  afterEach(() => vi.restoreAllMocks())

  it('아무것도 없으면 처음 값이다(모두 꺼져 있고, 모습은 알아서)', () => {
    expect(readGuide()).toEqual(FIRST_GUIDE)
    expect(FIRST_GUIDE).toEqual({ v: 1, view: 'auto', searched: false, categoriesSeen: false, answered: false, claudeSeen: false, completed: false, anchor: null })
  })

  it.each([
    ['깨진 글', '{"v":1,'],
    ['모르는 판', JSON.stringify({ ...FIRST_GUIDE, v: 2, searched: true })],
    ['모르는 모습', JSON.stringify({ ...FIRST_GUIDE, view: 'wide', searched: true })],
    ['칸이 빠짐', JSON.stringify({ v: 1, view: 'off', searched: true })],
    ['객체가 아님', '"yes"'],
  ])('읽지 못하거나 모양이 다르면(%s) 처음 값으로 본다', (_name, raw) => {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, raw)
    expect(readGuide()).toEqual(FIRST_GUIDE)
  })

  it('표시 하나를 적어도 다른 칸은 그대로다', () => {
    setGuideView('line')
    markGuide('searched')
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, view: 'line', searched: true })
    markGuide('answered')
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, view: 'line', searched: true, answered: true })
    expect(JSON.parse(window.localStorage.getItem(GUIDE_STORAGE_KEY) ?? '{}')).toEqual(readGuide())
  })

  const ALL: GuideMemory = { ...FIRST_GUIDE, view: 'off', searched: true, categoriesSeen: true, answered: true, claudeSeen: true, completed: true }

  it("받은 자료가 0건인 홈에서는 표시를 모두 끈다('다 지남'도). 치웠는지(view)는 남는다", () => {
    // 수집 경로가 남아 있어도(다 되돌린 때) 끈다.
    expect(trustedGuide({ ...ALL, anchor: 'src_01example' }, 0, ['src_01example'])).toEqual({ ...FIRST_GUIDE, view: 'off', anchor: 'src_01example' })
    // 수집 경로도 없으면 anchor 도 비운다.
    expect(trustedGuide({ ...ALL, anchor: 'src_01example' }, 0, [])).toEqual({ ...FIRST_GUIDE, view: 'off' })
    // 바꿀 것이 없으면 받은 객체 그대로다(다시 그리지 않게).
    expect(trustedGuide(FIRST_GUIDE, 0, [])).toBe(FIRST_GUIDE)
  })

  it('표시를 적을 때의 수집 경로가 지금 홈에 없으면(다른 데이터 폴더) 표시를 끄고 새 경로를 적는다', () => {
    const before = { ...ALL, anchor: 'src_01example' }
    expect(trustedGuide(before, 18, ['src_09example', 'src_07example'])).toEqual({ ...FIRST_GUIDE, view: 'off', anchor: 'src_07example' })
    // 그 경로가 그대로 있으면 경로가 늘어도 표시는 남는다.
    expect(trustedGuide(before, 18, ['src_00example', 'src_01example'])).toBe(before)
  })

  it('수집 경로를 처음 본 때에는 표시를 남기고 경로만 적는다(홈을 거치지 않고 넣고 찾아본 사람)', () => {
    const before = { ...FIRST_GUIDE, searched: true }
    expect(trustedGuide(before, 18, ['src_02example', 'src_01example'])).toEqual({ ...before, anchor: 'src_01example' })
    // 경로를 알 수 없으면(목록이 빔) 건드리지 않는다.
    expect(trustedGuide(before, 18, [])).toBe(before)
  })

  it('syncGuide 는 달라진 것이 있을 때만 이 브라우저에 적는다', () => {
    const wrote = vi.spyOn(Storage.prototype, 'setItem')
    syncGuide(0, [])
    expect(wrote).not.toHaveBeenCalled()
    markGuide('searched')
    syncGuide(18, ['src_01example'])
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, searched: true, anchor: 'src_01example' })
    const calls = wrote.mock.calls.length
    syncGuide(18, ['src_01example'])
    expect(wrote.mock.calls.length).toBe(calls)
    syncGuide(18, ['src_05example'])
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, anchor: 'src_05example' })
  })

  it('anchor 칸이 없던 때에 적힌 값도 읽는다', () => {
    window.localStorage.setItem(
      GUIDE_STORAGE_KEY,
      JSON.stringify({ v: 1, view: 'line', searched: true, categoriesSeen: false, answered: false, claudeSeen: false, completed: false }),
    )
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, view: 'line', searched: true })
  })

  it('저장이 막힌 브라우저에서도 죽지 않고, 이번 방문 동안은 적은 값을 쓴다', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('저장할 수 없습니다')
    })
    expect(() => setGuideView('off')).not.toThrow()
    expect(() => markGuide('searched')).not.toThrow()
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, view: 'off', searched: true })
    expect(window.localStorage.getItem(GUIDE_STORAGE_KEY)).toBeNull()

    // 저장이 다시 되면 저장소의 값을 따른다.
    blocked.mockRestore()
    setGuideView('line')
    expect(JSON.parse(window.localStorage.getItem(GUIDE_STORAGE_KEY) ?? '{}')).toEqual({ ...FIRST_GUIDE, view: 'line', searched: true })
    window.localStorage.removeItem(GUIDE_STORAGE_KEY)
    expect(readGuide()).toEqual(FIRST_GUIDE)
  })

  it('읽기가 막혀도 죽지 않는다', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('읽을 수 없습니다')
    })
    expect(readGuide()).toEqual(FIRST_GUIDE)
  })
})
