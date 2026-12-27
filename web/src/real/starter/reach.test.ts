import { describe, expect, it } from 'vitest'
import { reachOf, reachWords, remoteGroup, seedOf } from './reach'

describe('이름 닿기', () => {
  it('흔한 낱말 · 짧은 낱말 · 숫자는 견주는 데 쓰지 않는다', () => {
    expect(reachWords('대출 API 개편')).toEqual(['대출'])
    expect(reachWords('loan-api v2 2026')).toEqual(['loan'])
    expect(reachWords('LoanNotice app')).toEqual(['loan'])
    expect(reachWords('api web 앱 a 관리 시스템')).toEqual([])
  })

  it('조각과 같아야 닿고, 한글은 앞머리여도 닿는다. 낱말 안에 우연히 든 글자열과 윗폴더 이름에는 닿지 않는다', () => {
    const loan = reachWords('loan 개편')
    expect(reachOf(loan, null, { name: 'loan-api' })).toEqual({ words: ['loan'], group: null })
    expect(reachOf(loan, null, { name: 'loanApi' })?.words).toEqual(['loan'])
    expect(reachOf(loan, null, { name: 'sloane' })).toBeNull()
    expect(reachOf(loan, null, { name: 'loan/room-booking' })).toBeNull()
    expect(reachOf(reachWords('대출 개편'), null, { name: '대출관리' })?.words).toEqual(['대출'])
    expect(reachOf(reachWords('대출 개편'), null, { name: '미대출' })).toBeNull()
    expect(reachOf(reachWords('대출 개편'), null, { name: 'loan-api' })).toBeNull()
    expect(reachOf(reachWords('api 앱'), null, { name: 'loan-api' })).toBeNull()
  })

  it('처음 고른 저장소의 이름과 원격 그룹으로 다시 뽑는다', () => {
    const seed = seedOf({ name: 'loan-api', label: 'work/loan-api', remoteUrl: 'https://git.library.example/circulation/loan-api.git' })
    expect(seed).toEqual({ words: ['loan'], group: 'git.library.example/circulation' })
    expect(reachOf([], seed, { name: 'loan-web', remoteUrl: null })).toEqual({ words: ['loan'], group: null })
    expect(reachOf([], seed, { name: 'sender', remoteUrl: 'git@git.library.example:circulation/sender.git' })).toEqual({ words: [], group: 'circulation' })
    expect(reachOf([], seed, { name: 'sender', remoteUrl: 'https://git.library.example/room/sender.git' })).toBeNull()
  })

  it('원격이 없거나 이 PC 의 길이면 그룹이 없다', () => {
    expect(remoteGroup(null)).toBeNull()
    expect(remoteGroup('D:/bare/loan.git')).toBeNull()
    expect(remoteGroup('../loan.git')).toBeNull()
    expect(remoteGroup('https://git.library.example/loan.git')).toBeNull()
    expect(remoteGroup('git@git.library.example:a/b/loan.git')).toBe('git.library.example/a/b')
    // 원격이 없는 것끼리 같은 그룹이라고 하지 않는다.
    expect(reachOf([], seedOf({ name: 'zzz', remoteUrl: null }), { name: 'yyy', remoteUrl: null })).toBeNull()
  })
})
