import { describe, expect, it } from 'vitest'
import { withObjectParticle } from './format'

/** 받침에 맞춰 붙이는 목적격 조사("…을/를 불러오지 못했습니다"에 쓴다) */
describe('withObjectParticle', () => {
  it('받침이 있으면 "을", 없으면 "를"을 붙인다', () => {
    expect(withObjectParticle('받는 중 목록')).toBe('받는 중 목록을')
    expect(withObjectParticle('최근에 넣은 것')).toBe('최근에 넣은 것을')
    expect(withObjectParticle('수집 범위')).toBe('수집 범위를')
    expect(withObjectParticle('찾은 서버')).toBe('찾은 서버를')
  })

  it('앞뒤 빈칸은 떼고, 한글로 끝나지 않으면 둘 다 적는다', () => {
    expect(withObjectParticle(' 수집 경로 ')).toBe('수집 경로를')
    expect(withObjectParticle('MCP')).toBe('MCP을(를)')
  })
})
