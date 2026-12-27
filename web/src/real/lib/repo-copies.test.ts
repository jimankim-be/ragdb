import { describe, expect, it } from 'vitest'
import { copiesOf, hasNewerCopy, remoteKey } from './repo-copies'

const repo = (id: string, remoteUrl: string | null, lastCommitAt: string | null = null) => ({ id, remoteUrl, lastCommitAt })

describe('같은 저장소의 다른 사본', () => {
  it('적는 법이 달라도 같은 원격 주소로 본다', () => {
    const key = 'git.example/library/loan-api'
    for (const url of ['https://git.example/library/loan-api.git', 'git@git.example:library/loan-api.git', 'ssh://git@git.example:2222/library/loan-api', 'HTTPS://Git.Example/Library/loan-api/']) {
      expect(remoteKey(url)).toBe(key)
    }
    expect(remoteKey('C:\\repos\\loan-api.git')).toBe('c:/repos/loan-api')
  })

  it('원격 주소가 같은 것만 묶고, 주소가 없는 저장소끼리는 묶지 않는다', () => {
    const all = [repo('a', 'https://git.example/x/loan.git'), repo('b', 'git@git.example:x/loan.git'), repo('c', 'https://git.example/x/loan-web.git'), repo('d', null), repo('e', null)]
    expect(copiesOf(all[0]!, all).map((one) => one.id)).toEqual(['b'])
    expect(copiesOf(all[2]!, all)).toEqual([])
    expect(copiesOf(all[3]!, all)).toEqual([])
  })

  it('다른 사본의 마지막 커밋이 더 새것일 때만 더 오래됐다고 한다', () => {
    const old = repo('a', 'u', '2025-01-01T00:00:00.000Z')
    const fresh = repo('b', 'u', '2026-01-01T00:00:00.000Z')
    expect(hasNewerCopy(old, [fresh])).toBe(true)
    expect(hasNewerCopy(fresh, [old])).toBe(false)
    expect(hasNewerCopy(old, [repo('c', 'u', null)])).toBe(false)
  })
})
