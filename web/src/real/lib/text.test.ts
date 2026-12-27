import { describe, expect, it } from 'vitest'
import { formatWhen } from './text'

const at = (year: number) => new Date(year, 2, 4, 10, 2)

describe('formatWhen', () => {
  it('올해면 해를 적지 않고, 올해가 아니면 해를 붙인다', () => {
    const now = new Date(2026, 11, 27)
    expect(formatWhen(at(2026).toISOString(), now)).toBe('3월 4일 10:02')
    expect(formatWhen(at(2025).toISOString(), now)).toBe('2025년 3월 4일 10:02')
  })

  it('빈 값은 빈 글, 읽지 못하는 값은 그대로 돌려준다', () => {
    expect(formatWhen(null)).toBe('')
    expect(formatWhen('모름')).toBe('모름')
  })
})
