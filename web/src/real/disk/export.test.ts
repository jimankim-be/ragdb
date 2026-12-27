import { describe, expect, it } from 'vitest'
import { ruleLines, type DiskFindingsResponse, type DiskRule } from '../api/disk'
import { DUP_GROUPS, NEW_SCAN_ID, SCAN_ID, findingsOf, result, seqOf, sizeRow } from '../test/disk-fixtures'
import { ScanChangedError, collectPicked, csvCell, csvFileName, toCsv, uniqueFolders } from './export'
import { initialPick, pickEntry, rememberGroup, setRow, setRule } from './selection'

const lines = ruleLines(result())

/** 서버를 흉내 낸 쪽 넘기기. 나간 요청을 적는다 */
function pages(asked: string[] = [], scanId = SCAN_ID, pageSize = 200) {
  return (rule: DiskRule, page: number): Promise<DiskFindingsResponse> => {
    asked.push(`${rule}:${page}`)
    const all = findingsOf(rule)
    return Promise.resolve({ scanId, rule, repo: null, total: all.length, page, pageSize, rows: all.slice((page - 1) * pageSize, page * pageSize) })
  }
}

describe('목록 내보내기 — CSV', () => {
  it('식으로 읽히는 칸 앞에 작은따옴표를 붙인다', () => {
    expect(csvCell('=1+1')).toBe("'=1+1")
    expect(csvCell('+82')).toBe("'+82")
    expect(csvCell('-loan')).toBe("'-loan")
    expect(csvCell('@loan')).toBe("'@loan")
    expect(csvCell('\tloan')).toBe("'\tloan")
    expect(csvCell('\rloan')).toBe('"\'\rloan"')
    expect(csvCell('\nloan')).toBe('"\'\nloan"')
    expect(csvCell('loan=1')).toBe('loan=1')
  })

  it('따옴표 · 쉼표 · 줄바꿈은 CSV 규칙대로 싼다', () => {
    expect(csvCell('연체자, 통계')).toBe('"연체자, 통계"')
    expect(csvCell('"통계"')).toBe('"""통계"""')
    expect(csvCell('두\n줄')).toBe('"두\n줄"')
    expect(csvCell('=a,"b"')).toBe('"\'=a,""b"""')
  })

  it('BOM 으로 시작하고 머리 줄과 열의 차례가 정해져 있다', () => {
    const text = toCsv([
      { folderPath: 'C:\\sandbox\\Downloads', name: '=대출규정 (1).txt', path: 'C:\\sandbox\\Downloads\\=대출규정 (1).txt', sizeBytes: 2048, modifiedAt: '2026-01-02T03:04:05.000Z', why: '본디 파일이 바로 옆에 있음', confidence: '확실' },
      { folderPath: 'C:\\sandbox\\Downloads', name: 'a.bin', path: 'C:\\sandbox\\Downloads\\a.bin', sizeBytes: null, modifiedAt: null, why: '큰 파일', confidence: '직접 고름' },
    ])
    expect(text.charCodeAt(0)).toBe(0xfeff)
    const rows = text.slice(1).split('\r\n')
    expect(rows[0]).toBe('폴더,이름,온 경로,크기(바이트),고친 날,까닭,확실함')
    expect(rows[1]).toBe("C:\\sandbox\\Downloads,'=대출규정 (1).txt,C:\\sandbox\\Downloads\\=대출규정 (1).txt,2048,2026-01-02T03:04:05.000Z,본디 파일이 바로 옆에 있음,확실")
    expect(rows[2]).toBe('C:\\sandbox\\Downloads,a.bin,C:\\sandbox\\Downloads\\a.bin,,,큰 파일,직접 고름')
    expect(rows[3]).toBe('')
  })

  it('파일 이름에 화면의 시계로 날짜를 적는다', () => {
    expect(csvFileName(new Date(2026, 11, 5))).toBe('디스크-정리-고른-것-20261205.csv')
  })
})

describe('목록 내보내기 — 고른 줄 모으기', () => {
  it('체크된 규칙 전체 − 뺀 줄 + 낱개로 고른 줄 + 직접 고른 줄', async () => {
    let state = initialPick(SCAN_ID)
    state = setRow(state, { seq: seqOf('dup-copy', 1), rule: 'dup-copy', bytes: 1 }, false)
    state = setRow(state, { seq: seqOf('installer', 3), rule: 'installer', bytes: 1 }, true)
    state = pickEntry(state, 'big', sizeRow(), '큰 파일', true)
    const asked: string[] = []
    const got = await collectPicked(state, lines, { fetchPage: pages(asked) })
    expect(got.cut).toBe(false)
    expect(got.rows).toHaveLength(58 - 1 + 1 + 1)
    const names = got.rows.map((row) => row.name)
    expect(names).not.toContain('=대출규정 (1).txt')
    expect(names).toContain('loan-installer-4.bin')
    expect(names).toContain('장서점검_교육영상 (1).mp4')
    // 임시 파일은 「아마」라 처음에 체크돼 있지 않다 — 낱개로 고르지 않았으면 담기지 않는다.
    expect(names).not.toContain('~$loan-notice.docx')
    expect(asked.some((one) => one.startsWith('temp-file'))).toBe(false)
    // 아마 · 물어봐야 함의 규칙은 낱개로 고른 것이 있을 때만 묻는다.
    expect(asked.some((one) => one.startsWith('build-dir'))).toBe(false)
    expect(asked.some((one) => one.startsWith('empty-file'))).toBe(false)
    expect(asked).toContain('installer:1')
    // 직접 고른 줄은 고를 때의 경로 그대로이고 확실함 칸이 「직접 고름」이다.
    expect(got.rows.at(-1)).toMatchObject({ path: 'C:\\sandbox\\Downloads\\수서회의_녹화_원본.mp4', confidence: '직접 고름', why: '큰 파일' })
    // 폴더 줄은 그 폴더 자신, 파일 줄은 든 폴더.
    expect(got.rows.find((row) => row.name === 'node_modules')?.folderPath).toBe('C:\\sandbox\\work\\reader-app\\node_modules')
    expect(got.rows.find((row) => row.name === 'loan-export.csv.crdownload')?.folderPath).toBe('C:\\sandbox\\Downloads')
  })

  it('같은 온 경로는 한 번만 담는다', async () => {
    // 직접 고른 줄이 규칙 줄과 같은 파일이다.
    const same = sizeRow({ no: 99, name: 'loan-export.csv.crdownload', path: 'C:\\sandbox\\Downloads\\loan-export.csv.crdownload' })
    const state = pickEntry(initialPick(SCAN_ID), 'big', same, '큰 파일', true)
    const got = await collectPicked(state, lines, { fetchPage: pages() })
    expect(got.rows.filter((row) => row.path === same.path)).toHaveLength(1)
    expect(got.rows).toHaveLength(58)
  })

  it('윗선을 넘으면 거기까지만 담고 잘렸다고 알린다', async () => {
    const got = await collectPicked(initialPick(SCAN_ID), lines, { maxRows: 20, fetchPage: pages() })
    expect(got.rows).toHaveLength(20)
    expect(got.cut).toBe(true)
    const all = await collectPicked(initialPick(SCAN_ID), lines, { maxRows: 58, fetchPage: pages() })
    expect(all.rows).toHaveLength(58)
    expect(all.cut).toBe(false)
  })

  it('쪽을 넘겨 가며 모은다', async () => {
    const asked: string[] = []
    const state = setRule(setRule(initialPick(SCAN_ID), 'parts-dir', false), 'partial-download', false)
    const got = await collectPicked(state, lines, { fetchPage: pages(asked, SCAN_ID, 10) })
    expect(got.rows).toHaveLength(38)
    expect(asked).toEqual(['dup-copy:1', 'dup-copy:2', 'dup-copy:3', 'dup-copy:4'])
  })

  it('모으는 도중 찾기 번호가 바뀌었으면 멈춘다', async () => {
    await expect(collectPicked(initialPick(SCAN_ID), lines, { fetchPage: pages([], NEW_SCAN_ID) })).rejects.toBeInstanceOf(ScanChangedError)
  })

  it('한 묶음의 벌이 모두 골라졌으면 한 벌을 뺀다', async () => {
    const group = { ...DUP_GROUPS[1]!, members: DUP_GROUPS[1]!.members.map((member, index) => ({ ...member, seq: seqOf('dup-elsewhere', index) })) }
    let state = rememberGroup(initialPick(SCAN_ID), group)
    for (const member of group.members) state = setRow(state, { seq: member.seq, rule: 'dup-elsewhere', bytes: 1 }, true)
    const got = await collectPicked(state, lines, { fetchPage: pages() })
    expect(got.keptGroups).toBe(1)
    expect(got.rows).toHaveLength(58 + 1)
  })
})

describe('위치 복사', () => {
  it('겹치지 않게 모으고 윗선에서 자른다', () => {
    const row = (folderPath: string) => ({ folderPath, name: 'a', path: `${folderPath}\\a`, sizeBytes: 1, modifiedAt: null, why: '', confidence: '' })
    expect(uniqueFolders([row('C:\\a'), row('C:\\a'), row('C:\\b')])).toEqual({ paths: ['C:\\a', 'C:\\b'], all: 2 })
    expect(uniqueFolders([row('C:\\a'), row('C:\\b'), row('C:\\c')], 2)).toEqual({ paths: ['C:\\a', 'C:\\b'], all: 3 })
  })
})
