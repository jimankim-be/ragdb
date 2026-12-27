import { describe, expect, it } from 'vitest'
import { placeStates } from './checks'
import { FIRST_GUIDE, type GuideMemory } from './memory'
import { datasetList, egressList, egressRow } from '../test/guide-fixtures'
import { MAP } from './text'

const memory = (over: Partial<GuideMemory> = {}): GuideMemory => ({ ...FIRST_GUIDE, ...over })
const doneKeys = (states: ReturnType<typeof placeStates>) => states.places.filter((place) => place.done).map((place) => place.key)
const of = (states: ReturnType<typeof placeStates>, key: string) => states.places.find((place) => place.key === key)!

describe('길 지도의 체크 셈(placeStates)', () => {
  it('자료가 0건이면 기억과 서버 값이 모두 켜져 있어도 다섯 칸이 꺼져 있고, 지금은 ①이다', () => {
    const states = placeStates({
      rawTotal: 0,
      memory: memory({ searched: true, categoriesSeen: true, answered: true, claudeSeen: true, completed: true }),
      datasets: datasetList(2),
      egress: egressList([egressRow()]),
    })
    expect(doneKeys(states)).toEqual([])
    expect(states.nowKey).toBe('add')
    expect(states.doneCount).toBe(0)
    expect(states.unknown).toEqual([])
  })

  it('자료만 있으면 ①만 서버 값으로 켜지고 지금은 ②다(미리 채우는 칸이 없다)', () => {
    const states = placeStates({ rawTotal: 1, memory: memory(), datasets: datasetList(0), egress: egressList() })
    expect(doneKeys(states)).toEqual(['add'])
    expect(of(states, 'add').source).toBe('server')
    expect(states.nowKey).toBe('search')
    expect(states.doneCount).toBe(1)
    expect(states.unknown).toEqual([])
  })

  it('②는 이 브라우저의 기억으로만 켜지고, 말에 그렇게 적는다', () => {
    const states = placeStates({ rawTotal: 3, memory: memory({ searched: true }), datasets: datasetList(0), egress: egressList() })
    expect(of(states, 'search')).toMatchObject({ done: true, source: 'browser' })
    expect(of(states, 'search').doneText).toContain('이 브라우저')
    expect(states.nowKey).toBe('organize')
  })

  it('③은 질문에 답했거나 카테고리를 열어 본 기억으로 켜지고, 말이 서로 다르다', () => {
    const base = { rawTotal: 3, datasets: datasetList(0), egress: egressList() }
    const seen = of(placeStates({ ...base, memory: memory({ categoriesSeen: true }) }), 'organize')
    const answered = of(placeStates({ ...base, memory: memory({ answered: true }) }), 'organize')
    const both = of(placeStates({ ...base, memory: memory({ answered: true, categoriesSeen: true }) }), 'organize')
    expect(seen).toMatchObject({ done: true, source: 'browser' })
    expect(seen.doneText).toContain('카테고리를 열어 봤습니다')
    expect(answered.doneText).toContain('질문에 답했습니다')
    expect(both.doneText).toBe(answered.doneText)
    expect(seen.doneText).toContain('이 브라우저')
    expect(answered.doneText).toContain('이 브라우저')
  })

  it('④는 데이터세트가 하나 이상일 때만 켜지고, 받지 못했으면 꺼진 채 확인하지 못한 곳에 든다', () => {
    const base = { rawTotal: 3, memory: memory(), egress: egressList() }
    expect(of(placeStates({ ...base, datasets: datasetList(1) }), 'dataset')).toMatchObject({ done: true, source: 'server' })
    expect(of(placeStates({ ...base, datasets: datasetList(0) }), 'dataset').done).toBe(false)
    const failed = placeStates({ ...base, datasets: undefined })
    expect(of(failed, 'dataset').done).toBe(false)
    expect(failed.unknown).toEqual(['dataset'])
    expect(MAP.unknown(failed.unknown)).toBe('④는 지금 확인하지 못했습니다')
  })

  it('⑤는 내 Claude(MCP)로 실제로 나간 줄이 있을 때만 켜진다 — 거절된 줄과 다른 길은 치지 않는다', () => {
    const base = { rawTotal: 3, memory: memory(), datasets: datasetList(0) }
    expect(of(placeStates({ ...base, egress: egressList([egressRow()]) }), 'claude')).toMatchObject({ done: true, source: 'server' })
    expect(of(placeStates({ ...base, egress: egressList([egressRow({ outcome: 'refused' })]) }), 'claude').done).toBe(false)
    expect(of(placeStates({ ...base, egress: egressList([egressRow({ channel: 'llm' })]) }), 'claude').done).toBe(false)
    expect(of(placeStates({ ...base, egress: egressList([egressRow({ channel: 'export' })]) }), 'claude').done).toBe(false)
    // 기록이 비어 있으면 '안 읽어 감'을 안다.
    expect(placeStates({ ...base, egress: egressList() }).unknown).toEqual([])
  })

  it('전송 기록의 첫 쪽에 없고 줄이 더 있으면 ⑤는 꺼진 채 확인하지 못한 곳이고, 전에 본 기억이 있으면 그 말로 켠다', () => {
    const base = { rawTotal: 3, datasets: datasetList(0), egress: egressList([egressRow({ channel: 'llm' })], 450) }
    const blind = placeStates({ ...base, memory: memory() })
    expect(of(blind, 'claude').done).toBe(false)
    expect(blind.unknown).toEqual(['claude'])
    expect(MAP.unknown(blind.unknown)).toBe('⑤는 지금 확인하지 못했습니다')

    const remembered = placeStates({ ...base, memory: memory({ claudeSeen: true }) })
    expect(of(remembered, 'claude')).toMatchObject({ done: true, source: 'browser' })
    expect(of(remembered, 'claude').doneText).toContain('이 브라우저가 전에 봤습니다')
    expect(remembered.unknown).toEqual([])

    // 둘 다 받지 못했으면 둘 다 적는다.
    const none = placeStates({ rawTotal: 3, memory: memory(), datasets: undefined, egress: undefined })
    expect(MAP.unknown(none.unknown)).toBe('④와 ⑤는 지금 확인하지 못했습니다')
  })

  it("④가 ②보다 먼저 켜져도 '지금'은 꺼진 첫 칸(②)이고, 칸의 차례는 곳의 차례 그대로다", () => {
    const states = placeStates({ rawTotal: 3, memory: memory(), datasets: datasetList(1), egress: egressList() })
    expect(states.places.map((place) => place.done)).toEqual([true, false, false, true, false])
    expect(states.nowKey).toBe('search')
    expect(states.doneCount).toBe(2)
  })

  it('다섯이 모두 켜지면 지금 칸이 없다', () => {
    const states = placeStates({
      rawTotal: 3,
      memory: memory({ searched: true, answered: true }),
      datasets: datasetList(1),
      egress: egressList([egressRow()]),
    })
    expect(states.doneCount).toBe(5)
    expect(states.nowKey).toBeNull()
  })
})
