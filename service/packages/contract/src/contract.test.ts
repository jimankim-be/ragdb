import { describe, expect, it } from 'vitest'
import { createIdFactory, defaultStorageFor, duplicateGroupIdOf, ID_PREFIX, isIdOf, sourceKindOf, type EntryCounts } from './index.ts'
import { entryCountsBalanced, toBatchReceipt } from './views/receipt.ts'
import { CreateSourceBody, SearchSnippet } from './v1/index.ts'

describe('ID', () => {
  it('접두어 + 소문자 ULID 이고, 같은 밀리초에도 순서가 지켜집니다', () => {
    const ids = createIdFactory({ now: () => Date.UTC(2026, 0, 5), random: () => 0.5 })
    const a = ids.newId('item')
    const b = ids.newId('item')
    expect(a).toMatch(/^itm_[0-9a-z]{26}$/)
    expect(a < b).toBe(true)
    expect(isIdOf('item', a)).toBe(true)
    expect(isIdOf('batch', a)).toBe(false)
    expect(new Set(Object.values(ID_PREFIX)).size).toBe(Object.values(ID_PREFIX).length)
  })

  it('now 와 random 을 고정하면 같은 ID 열이 나옵니다', () => {
    const make = () => createIdFactory({ now: () => Date.UTC(2026, 0, 5), random: () => 0.25 })
    const first = make()
    const second = make()
    expect([first.newId('workspace'), first.newId('revision')]).toEqual([second.newId('workspace'), second.newId('revision')])
  })

  it('중복 묶음의 ID 는 내용 해시에서 계산합니다', () => {
    const sha = 'ab'.repeat(32)
    expect(duplicateGroupIdOf(sha)).toBe(duplicateGroupIdOf(sha))
    expect(duplicateGroupIdOf(sha)).not.toBe(duplicateGroupIdOf('cd'.repeat(32)))
  })
})

describe('영수증', () => {
  const counts: EntryCounts = {
    scanned: 21,
    received: 18,
    alreadyHad: 0,
    excluded: 3,
    notReceived: 0,
    pending: 0,
    excludedByReason: { 'empty-file': 1, 'os-temp-file': 2 },
    notReceivedByReason: {},
  }

  it('훑음 = 받음 + 이미 있음 + 제외 + 받지 않음', () => {
    expect(entryCountsBalanced(counts)).toBe(true)
    expect(entryCountsBalanced({ ...counts, received: 17 })).toBe(false)
    expect(entryCountsBalanced({ ...counts, received: 17, pending: 1 })).toBe(true)
  })

  it('화면의 영수증 모양으로 바꿉니다', () => {
    const receipt = toBatchReceipt(counts, { corrupt: 1 })
    expect(JSON.stringify(receipt)).toContain('18')
    expect(Object.keys(receipt).length).toBeGreaterThan(0)
  })
})

describe('수집 경로의 종류와 보관 방식', () => {
  it('던져 넣은 폴더는 복사, git 저장소와 동기화 폴더는 위치만 기억', () => {
    expect(defaultStorageFor(sourceKindOf('folder'))).toBe('copied')
    expect(defaultStorageFor(sourceKindOf('git'))).toBe('referenced')
    expect(defaultStorageFor(sourceKindOf('sync'))).toBe('referenced')
  })
})

describe('v1 스키마', () => {
  it('수집 경로 만들기: 경로가 있어야 하고 종류·보관 방식은 정해진 값만', () => {
    expect(CreateSourceBody.safeParse({ path: 'D:/library/docs' }).success).toBe(true)
    expect(CreateSourceBody.safeParse({ path: 'D:/library/docs', kind: 'sync', storage: 'reference' }).success).toBe(true)
    expect(CreateSourceBody.safeParse({ path: 'D:/library/docs', storage: 'move' }).success).toBe(false)
    expect(CreateSourceBody.safeParse({}).success).toBe(false)
  })

  it('검색 발췌에는 시작 위치와 줄 번호가 있습니다', () => {
    expect(Object.keys(SearchSnippet.shape)).toEqual(expect.arrayContaining(['text', 'start', 'line']))
  })
})
