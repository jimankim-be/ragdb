import { beforeEach, describe, expect, it } from 'vitest'
import { ruleLines } from '../api/disk'
import { DUP_GROUPS, SCAN_ID, NEW_SCAN_ID, result, seqOf, sizeRow } from '../test/disk-fixtures'
import {
  PICK_KEY,
  dropRow,
  entryKey,
  hasOwnPicks,
  getPick,
  guardGroups,
  initialPick,
  isLastOfGroup,
  isRowOn,
  loadPick,
  pickEntry,
  pickTotals,
  reloadPick,
  rememberGroup,
  setRow,
  setRule,
  updatePick,
  withScan,
} from './selection'

const lines = ruleLines(result())

beforeEach(() => {
  window.sessionStorage.clear()
  reloadPick()
})

describe('고른 것 — 처음 값과 합계', () => {
  it('처음에 체크된 규칙은 확실한 셋뿐이다 — 임시 파일은 「아마」라 들지 않는다', () => {
    const state = initialPick(SCAN_ID)
    const on = Object.entries(state.rules).filter(([, value]) => value).map(([rule]) => rule)
    expect(on.sort()).toEqual(['dup-copy', 'partial-download', 'parts-dir'])
  })

  it('합계 = 체크된 규칙의 합 ± 낱개로 바꾼 줄 + 직접 고른 줄', () => {
    let state = initialPick(SCAN_ID)
    const first = pickTotals(state, lines)
    expect(first.count).toBe(58)
    expect(first.bytes).toBe(24_700_000_000)

    // 규칙을 끄면 준다.
    state = setRule(state, 'parts-dir', false)
    expect(pickTotals(state, lines).count).toBe(58 - 14)
    // 꺼진 규칙의 줄을 낱개로 더하면 는다.
    state = setRow(state, { seq: seqOf('installer'), rule: 'installer', bytes: 100 }, true)
    expect(pickTotals(state, lines).count).toBe(58 - 14 + 1)
    // 켜진 규칙의 줄을 낱개로 빼면 준다.
    state = setRow(state, { seq: seqOf('partial-download'), rule: 'partial-download', bytes: 10 }, false)
    expect(pickTotals(state, lines).count).toBe(58 - 14)
    // 규칙과 같은 값으로 되돌리면 낱개 표시가 사라진다.
    state = setRow(state, { seq: seqOf('partial-download'), rule: 'partial-download', bytes: 10 }, true)
    expect(state.rows[seqOf('partial-download')]).toBeUndefined()
    // "비울 것이 아님"으로 뺀 줄은 낱개 표시를 버린다.
    expect(dropRow(state, seqOf('installer')).rows[seqOf('installer')]).toBeUndefined()
  })

  it('찾기 번호가 바뀌면 규칙 · 줄 · 직접 고른 줄 모두 처음 값으로 돌아간다(줄 번호는 그 찾기 안에서만 뜻이 있다)', () => {
    let state = setRule(initialPick(SCAN_ID), 'parts-dir', false)
    state = pickEntry(state, 'big', sizeRow(), '큰 파일', true)
    const next = withScan(state, NEW_SCAN_ID)
    expect(next.rules['parts-dir']).toBe(true)
    expect(next.rows).toEqual({})
    expect(next.entries).toEqual({})
    expect(hasOwnPicks(state)).toBe(true)
    expect(hasOwnPicks(next)).toBe(false)
    expect(entryKey('big', 11)).toBe('big:11')
    expect(withScan(next, NEW_SCAN_ID)).toBe(next)
  })

  it('찾은 지 오래된 결과로 시작하면 확실한 규칙도 체크하지 않는다. 같은 찾기가 그 사이 오래된 것이 되면 처음 값으로 돌아간다', () => {
    const old = initialPick(SCAN_ID, true)
    expect(Object.values(old.rules).every((on) => !on)).toBe(true)
    expect(old.old).toBe(true)
    expect(isRowOn(old, seqOf('temp-file'), 'temp-file')).toBe(false)
    expect(pickTotals(old, lines).count).toBe(0)
    // 직접 고른 것은 그대로 센다.
    expect(pickTotals(setRule(old, 'temp-file', true), lines).count).toBe(lines.find((one) => one.rule === 'temp-file')!.count)
    expect(withScan(old, SCAN_ID, true)).toBe(old)

    // 새 결과에서 고르던 것이 있어도, 그 결과가 오래된 것이 되면 체크를 남기지 않는다(직접 고른 줄 entries 는 남는다).
    let fresh = pickEntry(initialPick(SCAN_ID), 'big', sizeRow(), '큰 파일', true)
    fresh = setRow(fresh, { seq: seqOf('installer'), rule: 'installer', bytes: 5 }, true)
    expect(withScan(fresh, SCAN_ID)).toBe(fresh)
    const aged = withScan(fresh, SCAN_ID, true)
    expect(Object.values(aged.rules).every((on) => !on)).toBe(true)
    expect(aged.rows).toEqual({})
    expect(Object.keys(aged.entries)).toEqual([entryKey('big', 11)])
    // 다시 찾아 새 결과가 되면 확실한 규칙이 다시 체크된다.
    expect(withScan(aged, NEW_SCAN_ID).rules['parts-dir']).toBe(true)
    expect(withScan(aged, NEW_SCAN_ID).old).toBeUndefined()
  })
})

describe('고른 것 — 「크기와 나이로 보기」의 줄', () => {
  it('고를 수 없는 줄(selectable false)은 담지 않는다', () => {
    const state = initialPick(SCAN_ID)
    const locked = sizeRow({ selectable: false, lockedWhy: '개인 서류로 보이는 것 — 고를 수 없습니다' })
    expect(pickEntry(state, 'big', locked, '큰 파일', true)).toBe(state)
    // 올라 있는 줄이면서 고를 수 없는 줄도 마찬가지다.
    const both = sizeRow({ selectable: false, findingSeq: seqOf('installer'), findingRule: 'installer' })
    expect(pickEntry(state, 'big', both, '큰 파일', true)).toBe(state)
  })

  it('디스크 정리에 올라 있는 줄은 그 규칙 줄을 켜고 끈다 — 두 번 세지 않는다', () => {
    const state = initialPick(SCAN_ID)
    const row = sizeRow({ no: 12, findingSeq: seqOf('partial-download'), findingRule: 'partial-download', sizeBytes: 350 })
    // 이미 체크된 규칙의 줄이다 — 켜도 합계가 그대로다.
    const on = pickEntry(state, 'big', row, '큰 파일', true)
    expect(on.entries).toEqual({})
    expect(pickTotals(on, lines).count).toBe(58)
    const off = pickEntry(state, 'big', row, '큰 파일', false)
    expect(off.entries).toEqual({})
    expect(isRowOn(off, seqOf('partial-download'), 'partial-download')).toBe(false)
    expect(pickTotals(off, lines).count).toBe(57)
    // 그 줄의 규칙을 모르거나, 묶음으로만 고르는 규칙이면 아무것도 하지 않는다.
    expect(pickEntry(state, 'big', { ...row, findingRule: null }, '큰 파일', true)).toBe(state)
    expect(pickEntry(state, 'big', { ...row, findingRule: 'dup-elsewhere' }, '큰 파일', true)).toBe(state)
    // 폴더 줄은 고르지 못한다.
    expect(pickEntry(state, 'folders', sizeRow({ kind: 'dir', selectable: true }), '큰 폴더', true)).toBe(state)
  })

  it('고를 때의 값을 통째로 기억하고, 풀면 버린다', () => {
    let state = pickEntry(initialPick(SCAN_ID), 'big', sizeRow(), '큰 파일', true)
    expect(state.entries[entryKey('big', 11)]).toMatchObject({ name: '수서회의_녹화_원본.mp4', why: '큰 파일', folderPath: 'C:\\sandbox\\Downloads' })
    const totals = pickTotals(state, lines)
    expect(totals.count).toBe(59)
    expect(totals.entries).toEqual([{ why: '큰 파일', count: 1, bytes: 900_000_000 }])
    state = pickEntry(state, 'big', sizeRow(), '큰 파일', false)
    expect(state.entries).toEqual({})
  })
})

describe('고른 것 — 한 묶음의 벌을 모두 고를 수 없다', () => {
  const decided = DUP_GROUPS[0]!
  const undecided = DUP_GROUPS[1]!

  it('남길 벌을 못 정한 묶음의 마지막 벌은 고를 수 없다', () => {
    let state = initialPick(SCAN_ID)
    expect(isLastOfGroup(state, undecided, 7010)).toBe(false)
    state = setRow(rememberGroup(state, undecided), { seq: 7010, rule: 'dup-elsewhere', bytes: 4 }, true)
    expect(isLastOfGroup(state, undecided, 7011)).toBe(true)
    // 이미 고른 벌은 풀 수 있어야 한다.
    expect(isLastOfGroup(state, undecided, 7010)).toBe(false)
  })

  it('남길 벌이 정해진 묶음은 나머지를 모두 골라도 된다', () => {
    const state = setRow(initialPick(SCAN_ID), { seq: 7001, rule: 'dup-elsewhere', bytes: 1 }, true)
    expect(isLastOfGroup(state, decided, 7001)).toBe(false)
    expect(isLastOfGroup(initialPick(SCAN_ID), decided, 7001)).toBe(false)
  })

  it('내보내기 직전에 한 번 더 본다 — 모두 골라졌으면 한 벌을 뺀다', () => {
    const state = rememberGroup(rememberGroup(initialPick(SCAN_ID), undecided), decided)
    expect(guardGroups(state, new Set([7010]))).toEqual([])
    expect(guardGroups(state, new Set([7010, 7011, 7001, 6000]))).toEqual([7011])
  })
})

describe('고른 것 — 저장', () => {
  it('sessionStorage 의 정해진 열쇠에 적고, 다시 읽는다. 깨진 값은 처음 값으로 읽는다', () => {
    updatePick((state) => setRule(withScan(state, SCAN_ID), 'temp-file', false))
    const raw = window.sessionStorage.getItem(PICK_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw!)).toMatchObject({ scanId: SCAN_ID, rules: { 'temp-file': false } })
    reloadPick()
    expect(getPick().rules['temp-file']).toBe(false)
    expect(window.localStorage.getItem(PICK_KEY)).toBeNull()

    window.sessionStorage.setItem(PICK_KEY, '{"scanId":3')
    expect(loadPick()).toEqual(initialPick(null))
    window.sessionStorage.setItem(PICK_KEY, '{"scanId":"x","rules":null}')
    expect(loadPick()).toEqual(initialPick(null))
  })
})
