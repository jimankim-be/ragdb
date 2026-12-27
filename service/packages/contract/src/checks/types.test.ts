/**
 * 형식 동등 검사(check/tsconfig.json 프로젝트)의 시험 — 통과하는가, 그리고 views 를 일부러 바꾸면 실패하는가.
 * 바꾼 views 는 운영체제 임시 폴더에 적습니다(src/views 는 건드리지 않습니다).
 */
import { afterAll, describe, expect, it } from 'vitest'
import { diffTrees, listTree, makeTempDir, removeTempDir, VIEWS_DIR } from '../../scripts/lib/paths.ts'
import { runTypeEquality, shortenPaths, writeMutatedView } from '../../scripts/lib/type-equality.ts'

const temps: string[] = []
afterAll(() => {
  for (const dir of temps) removeTempDir(dir)
})

/** views 의 파일 하나를 바꿔 견준 결과 */
function runWithMutation(fileName: string, mutate: (text: string) => string) {
  const dir = makeTempDir('ragdb-contract-views-')
  temps.push(dir)
  writeMutatedView(dir, fileName, mutate)
  const result = runTypeEquality({ viewsOverride: dir })
  return { ...result, output: shortenPaths(result.output) }
}

const FAILED = /type-equality\.ts\(\d+,\d+\): error TS2344/

describe('형식 동등 검사 — views 와 화면 훅 파일(사본)의 형식', () => {
  it('지금의 views 는 통과합니다(단언 도구의 자체 확인 포함)', () => {
    const result = runTypeEquality()
    expect(shortenPaths(result.output)).toBe('')
    expect(result.ok).toBe(true)
  }, 120_000)

  it('고치지 않은 views 를 임시 프로젝트로 견줘도 통과합니다(임시 프로젝트가 같은 것을 본다는 확인)', () => {
    const dir = makeTempDir('ragdb-contract-views-')
    temps.push(dir)
    const result = runTypeEquality({ viewsOverride: dir })
    expect(shortenPaths(result.output)).toBe('')
    expect(result.ok).toBe(true)
  }, 120_000)

  it('칸의 형식을 바꾸면 실패합니다(number → string)', () => {
    const before = listTree(VIEWS_DIR)
    const result = runWithMutation('summary.ts', (text) => text.replace('itemCount: number', 'itemCount: string'))
    expect(result.ok).toBe(false)
    expect(result.output).toMatch(FAILED)
    expect(diffTrees(before, listTree(VIEWS_DIR))).toEqual([])
  }, 120_000)

  it('null 을 칸 없음으로 바꾸면 실패합니다', () => {
    const result = runWithMutation('summary.ts', (text) => text.replace('job: SummaryJob | null', 'job?: SummaryJob'))
    expect(result.ok).toBe(false)
    expect(result.output).toMatch(FAILED)
  }, 120_000)

  it('접두어 글자값을 string 으로 바꾸면 실패합니다', () => {
    const result = runWithMutation('sources.ts', (text) => text.replace('latestBatchId: BatchId | null', 'latestBatchId: string | null'))
    expect(result.ok).toBe(false)
    expect(result.output).toMatch(FAILED)
  }, 120_000)

  it('글자값 합집합의 갈래 하나를 빼면 실패합니다', () => {
    const result = runWithMutation('items.ts', (text) => text.replace("export type ItemSort = 'date-desc' | 'date-asc' | 'received-desc' | 'title'", "export type ItemSort = 'date-desc' | 'date-asc' | 'title'"))
    expect(result.ok).toBe(false)
    expect(result.output).toMatch(FAILED)
  }, 120_000)

  it('칸 하나를 더하면 실패합니다', () => {
    const result = runWithMutation('activity.ts', (text) => text.replace(/export interface ActivityList \{/, 'export interface ActivityList {\n  overdueLoans?: number'))
    expect(result.ok).toBe(false)
    expect(result.output).toMatch(FAILED)
  }, 120_000)

  it('바꿀 자리가 없으면 모르고 지나가지 않습니다', () => {
    const dir = makeTempDir('ragdb-contract-views-')
    temps.push(dir)
    expect(() => writeMutatedView(dir, 'summary.ts', (text) => text.replace('lateFee: number', 'lateFee: string'))).toThrow(/바꿀 자리를 찾지 못했습니다/)
  })
})
