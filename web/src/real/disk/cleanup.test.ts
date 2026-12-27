import { describe, expect, it } from 'vitest'
import type { DiskCleanupItemsResponse, DiskFinding, DiskFindingsResponse, DiskRule, DiskRuleLine } from '../api/disk'
import { CLEANUP_ITEMS, SCAN_ID, cleanupItem, finding, plan, seqOf } from '../test/disk-fixtures'
import { collectSeqs, dropGone, goneSeqs, planSkipped, planSums, runBody } from './cleanup'
import { ScanChangedError } from './export'
import { initialPick, rememberGroup, setRow, setRule, type PickState } from './selection'

const PAGE = 200

function line(rule: DiskRule, count: number): DiskRuleLine {
  return { rule, confidence: 'sure', count, bytes: count * 1000, removed: 0, changed: 0 }
}

/** 규칙마다의 줄을 쪽으로 나눠 주는 가짜. 부른 쪽을 적는다 */
function pager(rows: Partial<Record<DiskRule, DiskFinding[]>>, scanId = SCAN_ID) {
  const asked: string[] = []
  const fetchPage = (rule: DiskRule, page: number): Promise<DiskFindingsResponse> => {
    asked.push(`${rule}:${page}`)
    const all = rows[rule] ?? []
    return Promise.resolve({ scanId, rule, repo: null, total: all.length, page, pageSize: PAGE, rows: all.slice((page - 1) * PAGE, page * PAGE) })
  }
  return { asked, fetchPage }
}

/** 큰 것부터 n 줄(서버가 주는 차례) */
function many(rule: DiskRule, n: number, top = 10_000_000): DiskFinding[] {
  return Array.from({ length: n }, (_, index) => finding(rule, index, { sizeBytes: top - index }))
}

function none(): PickState {
  const state = initialPick(SCAN_ID)
  for (const rule of Object.keys(state.rules) as DiskRule[]) state.rules[rule] = false
  return state
}

describe('collectSeqs — 고른 줄의 번호 모으기', () => {
  it('체크된 규칙의 줄에서 뺀 줄을 빼고, 낱개로 켠 줄을 더한다. 큰 것부터 세운다', async () => {
    const rows = { 'parts-dir': many('parts-dir', 3, 900), installer: many('installer', 4, 5000) }
    let state = setRule(none(), 'parts-dir', true)
    state = setRow(state, { seq: seqOf('parts-dir', 1), rule: 'parts-dir', bytes: 899 }, false)
    state = setRow(state, { seq: seqOf('installer', 2), rule: 'installer', bytes: 4998 }, true)
    const { fetchPage } = pager(rows)
    const got = await collectSeqs(state, [line('parts-dir', 3), line('installer', 4)], { fetchPage })
    expect(got).toEqual({ seqs: [seqOf('installer', 2), seqOf('parts-dir', 0), seqOf('parts-dir', 2)], over: 0, keptGroups: 0 })
  })

  it('고른 것이 없는 규칙은 묻지 않는다. 낱개로 켠 줄을 다 찾으면 더 묻지 않는다', async () => {
    const rows = { installer: many('installer', 450), 'temp-file': many('temp-file', 10) }
    const state = setRow(none(), { seq: seqOf('installer', 3), rule: 'installer', bytes: 1 }, true)
    const { asked, fetchPage } = pager(rows)
    const got = await collectSeqs(state, [line('installer', 450), line('temp-file', 10)], { fetchPage })
    expect(got.seqs).toEqual([seqOf('installer', 3)])
    expect(asked).toEqual(['installer:1'])
  })

  it('한 번에 2,000개까지 — 넘으면 큰 것부터 2,000개만 담고 나머지 수를 알린다', async () => {
    // 작은 줄이 많은 규칙과 큰 줄이 있는 규칙: 규칙의 차례가 아니라 크기로 고른다.
    const rows = { 'empty-file': many('empty-file', 2500, 5000), 'parts-dir': many('parts-dir', 300, 9_000_000) }
    let state = setRule(none(), 'empty-file', true)
    state = setRule(state, 'parts-dir', true)
    const { asked, fetchPage } = pager(rows)
    const seen: number[] = []
    const got = await collectSeqs(state, [line('empty-file', 2500), line('parts-dir', 300)], { max: 2000, fetchPage, onProgress: (n) => seen.push(n) })
    expect(got.seqs).toHaveLength(2000)
    // 큰 부품 폴더 300개가 모두 들고, 나머지 1,700개는 빈 파일 가운데 큰 것부터다.
    expect(got.seqs.slice(0, 300)).toEqual(Array.from({ length: 300 }, (_, index) => seqOf('parts-dir', index)))
    expect(got.seqs.slice(300)).toEqual(Array.from({ length: 1700 }, (_, index) => seqOf('empty-file', index)))
    expect(got.over).toBe(800)
    // 규칙마다 앞에서 2,000줄(10쪽)까지만 받는다.
    expect(asked.filter((one) => one.startsWith('empty-file:'))).toHaveLength(10)
    expect(asked.filter((one) => one.startsWith('parts-dir:'))).toHaveLength(2)
    expect(seen.at(-1)).toBe(2300)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })

  it('올린 줄(listed)만 담는다. 「크기와 나이로 보기」에서 낱개로 고른 파일(entries)은 담지 않는다', async () => {
    const rows = { 'parts-dir': [finding('parts-dir', 0), finding('parts-dir', 1, { state: 'changed' }), finding('parts-dir', 2, { state: 'dismissed' })] }
    const state: PickState = { ...setRule(none(), 'parts-dir', true), entries: { 'big:7': { name: 'loan-scan.iso', path: 'C:\\sandbox\\loan-scan.iso', folderPath: 'C:\\sandbox', sizeBytes: 5, why: '큰 파일' } as never } }
    const { fetchPage } = pager(rows)
    const got = await collectSeqs(state, [line('parts-dir', 3)], { fetchPage })
    expect(got.seqs).toEqual([seqOf('parts-dir', 0)])
  })

  it('그 사이 새로 찾았으면(찾기 번호가 다르면) 멈춘다', async () => {
    const { fetchPage } = pager({ 'parts-dir': many('parts-dir', 2) }, 'dsc_other')
    await expect(collectSeqs(setRule(none(), 'parts-dir', true), [line('parts-dir', 2)], { fetchPage })).rejects.toBeInstanceOf(ScanChangedError)
  })

  it('남길 벌이 없는 묶음의 벌을 모두 골랐으면 한 벌을 뺀다', async () => {
    const a = seqOf('dup-elsewhere', 0)
    const b = seqOf('dup-elsewhere', 1)
    const member = (seq: number) => ({ seq, role: 'undecided' as const, rule: 'dup-elsewhere' as const, name: 'loan-list.xlsx', placeLabel: 'C:', path: `C:\\sandbox\\${seq}\\loan-list.xlsx`, folderPath: `C:\\sandbox\\${seq}`, sizeBytes: 10, modifiedAt: null, state: 'listed' as const })
    let state = setRule(none(), 'dup-elsewhere', true)
    state = rememberGroup(state, { no: 1, copies: 2, sizeBytes: 10, spareBytes: 10, members: [member(a), member(b)] } as never)
    const { fetchPage } = pager({ 'dup-elsewhere': [finding('dup-elsewhere', 0), finding('dup-elsewhere', 1)] })
    const got = await collectSeqs(state, [line('dup-elsewhere', 2)], { fetchPage })
    expect(got.seqs).toEqual([a])
    expect(got.keptGroups).toBe(1)
    expect(got.over).toBe(0)
  })
})

describe('확인 장의 숫자', () => {
  it("'물어봐야 함'은 체크했을 때만 휴지통 쪽 숫자에 든다. 실행 요청에는 그 숫자와 계획 번호만 싣는다", () => {
    const one = plan()
    expect(planSums(one, false)).toEqual({ purge: one.purge, trash: one.trash, all: { count: 20, bytes: one.purge.bytes + one.trash.bytes } })
    expect(planSums(one, true).trash).toEqual({ count: 7, bytes: one.trash.bytes + one.ask.bytes })
    expect(planSums(one, true).all.count).toBe(21)
    expect(runBody(one, true)).toEqual({ planId: one.planId, includeAsk: true, purge: one.purge, trash: { count: 7, bytes: one.trash.bytes + one.ask.bytes } })
    expect(Object.keys(runBody(one, false)).sort()).toEqual(['includeAsk', 'planId', 'purge', 'trash'])
    expect(planSkipped(one)).toBe(1)
  })
})

describe('비운 뒤 고른 것 맞추기', () => {
  it('비움 · 일부만 지움 · 확인하지 못함 · 바뀌어 건너뜀만 더는 고를 수 없는 줄로 친다', async () => {
    const items = [...CLEANUP_ITEMS, cleanupItem({ seq: 999_001, no: 20, outcome: 'skipped', reason: 'changed', reasonText: '찾은 뒤에 바뀌었습니다' })]
    const asked: number[] = []
    const fetchItems = (cleanupId: string, page: number): Promise<DiskCleanupItemsResponse> => {
      asked.push(page)
      return Promise.resolve({ cleanupId, total: items.length, page, pageSize: 4, rows: items.slice((page - 1) * 4, page * 4) })
    }
    const gone = await goneSeqs('dcl_01example', fetchItems)
    const want = items.filter((one) => ['purged', 'trashed', 'partial', 'unverified'].includes(one.outcome) || one.reason === 'changed').map((one) => one.seq)
    expect([...gone].sort()).toEqual([...want].sort())
    // 맨 위 바로 아래라 건너뛴 줄 · 지우지 못한 줄 · 차례가 오지 않은 줄은 올린 줄 그대로다.
    for (const one of items.filter((row) => ['failed', 'not-run', 'pending'].includes(row.outcome) || row.reason === 'shallow')) expect(gone.has(one.seq)).toBe(false)
    expect(asked).toEqual([1, 2, 3])
  })

  it('낱개로 바꾼 줄 가운데 사라진 것만 버린다. 버릴 것이 없으면 같은 값을 돌려준다', () => {
    let state = setRow(none(), { seq: 11, rule: 'installer', bytes: 5 }, true)
    state = setRow(state, { seq: 12, rule: 'installer', bytes: 6 }, true)
    expect(dropGone(state, new Set([99]))).toBe(state)
    const next = dropGone(state, new Set([11]))
    expect(Object.keys(next.rows)).toEqual(['12'])
    expect(next.rules).toBe(state.rules)
  })
})

describe('똑같은 파일 묶음 — 남은 벌로 치는 것', () => {
  it('남길 벌이 이미 비워졌으면(바뀌었으면) 남은 벌로 치지 않는다 — 마지막 올린 벌은 고를 수 없다', async () => {
    const { isLastOfGroup } = await import('./selection')
    const member = (seq: number, role: 'keep' | 'spare', state: 'listed' | 'kept' | 'removed' | 'changed') => ({ seq, role, rule: 'dup-copy' as const, name: 'loan-list.xlsx', placeLabel: 'C:', path: `C:\\sandbox\\${seq}\\loan-list.xlsx`, folderPath: `C:\\sandbox\\${seq}`, sizeBytes: 10, modifiedAt: null, state })
    const group = (keep: 'kept' | 'removed' | 'changed') => ({ no: 1, copies: 3, sizeBytes: 10, spareBytes: 20, members: [member(1, 'keep', keep), member(2, 'spare', 'listed'), member(3, 'spare', 'removed')] }) as never
    const state = none()
    expect(isLastOfGroup(state, group('kept'), 2)).toBe(false)
    expect(isLastOfGroup(state, group('removed'), 2)).toBe(true)
    expect(isLastOfGroup(state, group('changed'), 2)).toBe(true)
    // 묶음을 기억할 때도 같다 — 비운 벌은 고를 벌로 세지 않는다.
    expect(rememberGroup(state, group('removed')).groups[1]).toEqual({ hasKeep: false, members: [{ seq: 2, rule: 'dup-copy' }] })
  })
})
