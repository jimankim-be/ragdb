/**
 * contract:check — 살아 있는 web 과 떠 둔 것(사본, 스키마, 제품 정의 값, views)의 비교.
 * 실제 web 폴더 대신 web 노릇을 하는 임시 폴더를 씁니다(실제 web 의 상태에 결과가 흔들리지 않게).
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { diffSchemas, reachableDefinitions } from '../../check/schema-diff.ts'
import { loadWebSchema } from '../../check/validate.ts'
import { compareWithLiveWeb } from '../../scripts/lib/live-check.ts'
import { CONTRACT_ROOT, DEFINITIONS_DIR, diffTrees, listTree, SCHEMA_DIR, SNAPSHOT_DIR, STRIP_TYPES_ARGV, VIEWS_DIR } from '../../scripts/lib/paths.ts'
import { createFakeWeb } from './fake-web.ts'

const SCRIPT = join(CONTRACT_ROOT, 'scripts', 'contract-check.ts')

function ownedTrees() {
  return [SNAPSHOT_DIR, SCHEMA_DIR, DEFINITIONS_DIR, VIEWS_DIR].map((dir) => listTree(dir))
}

describe('contract:check — 살아 있는 web 과 사본의 차이', () => {
  it('web 이 사본과 같으면 차이 0건이고, web 폴더와 떠 둔 것 어디에도 쓰지 않습니다', () => {
    const web = createFakeWeb('ragdb-contract-live-same-')
    try {
      const beforeWeb = listTree(web.src)
      const beforeOwned = ownedTrees()
      const report = compareWithLiveWeb(web.src)
      expect(report.files).toEqual([])
      expect(report.definitions).toEqual([])
      expect(report.missingRoots).toEqual([])
      expect(report.values).toEqual([])
      expect(report.types).toEqual({ ok: true, output: '' })
      expect(report.stale).toEqual([])
      expect(report.unverified).toEqual([])
      expect(report.differences).toBe(0)
      expect(diffTrees(beforeWeb, listTree(web.src))).toEqual([])
      ownedTrees().forEach((tree, index) => expect(diffTrees(beforeOwned[index]!, tree)).toEqual([]))
    } finally {
      web.cleanup()
    }
  }, 180_000)

  it('web 의 응답 형식이 바뀌면 파일·정의(쓰는 요청과 함께)·형식 동등 검사에서 차이를 보고합니다', () => {
    const web = createFakeWeb('ragdb-contract-live-changed-')
    try {
      // 화면이 Summary 에 칸을 하나 더하고, 형식 파일의 접두어 형식 하나를 풀었다고 칩니다.
      web.edit('api/summary.ts', (text) => text.replace('export interface Summary {', 'export interface Summary {\n  overdueLoans: number'))
      web.edit('model/common.ts', (text) => `${text}\n// 주석만 더한 줄 — 정의의 차이로 잡히면 안 됩니다\n`)
      const beforeWeb = listTree(web.src)
      const report = compareWithLiveWeb(web.src)

      expect(report.files).toEqual(['web 에서 바뀜: model/common.ts (형식 검사에 들어가는 파일)', 'web 에서 바뀜: api/summary.ts (참고용 파일)'])
      expect(report.definitions.map((change) => `${change.change} ${change.name}`)).toEqual(['changed Summary'])
      const change = report.definitions[0]!
      expect(change.usedBy).toEqual(['GET /api/summary'])
      expect(change.firstStage).toBe(true)
      expect(change.detail.join('\n')).toContain('overdueLoans')
      expect(report.types.ok).toBe(false)
      expect(report.types.output).toMatch(/type-equality\.ts\(\d+,\d+\): error TS2344/)
      expect(report.differences).toBeGreaterThanOrEqual(4)
      expect(diffTrees(beforeWeb, listTree(web.src))).toEqual([])

      // 명령으로 돌려도 같은 것을 보고하고 끝 번호 1 로 끝납니다.
      const run = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, SCRIPT, '--web', web.src], { encoding: 'utf8', shell: false, windowsHide: true })
      expect(run.status).toBe(1)
      expect(run.stdout).toContain('정의 바뀜: Summary — GET /api/summary')
      expect(run.stdout).toContain('web 에서 바뀜: api/summary.ts')
      expect(diffTrees(beforeWeb, listTree(web.src))).toEqual([])
    } finally {
      web.cleanup()
    }
  }, 180_000)

  it('web 에서 응답 형식이 사라지면 사라졌다고 보고합니다', () => {
    const web = createFakeWeb('ragdb-contract-live-missing-')
    try {
      web.edit('api/members.ts', (text) => text.replace('export interface MemberList', 'export interface MemberDirectory'))
      const report = compareWithLiveWeb(web.src)
      expect(report.missingRoots).toEqual(['MemberList'])
      expect(report.definitions.find((change) => change.name === 'MemberList')?.change).toBe('removed')
      expect(report.types.ok).toBe(false)
    } finally {
      web.cleanup()
    }
  }, 180_000)

  it('명령은 web 이 사본과 같으면 끝 번호 0 으로 끝납니다', () => {
    const web = createFakeWeb('ragdb-contract-live-cli-')
    try {
      const run = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, SCRIPT, '--web', web.src], { encoding: 'utf8', shell: false, windowsHide: true })
      expect(run.stdout).toContain('차이가 없습니다. 떠 둔 것이 지금의 web 과 같습니다.')
      expect(run.status).toBe(0)
    } finally {
      web.cleanup()
    }
  }, 180_000)
})

describe('스키마 두 벌의 차이', () => {
  it('바뀐 정의를 (다른 정의를 거쳐서라도) 쓰는 요청을 전부 찾습니다', () => {
    const base = loadWebSchema()
    const next = structuredClone(base)
    const row = next.definitions.ItemListRow as { properties: Record<string, unknown> }
    row.properties.lateFee = { type: 'number' }
    delete next.definitions.Directory
    const changes = diffSchemas(base, next)
    expect(changes.map((change) => `${change.change} ${change.name}`)).toEqual(['removed Directory', 'changed ItemListRow'])
    const rowChange = changes[1]!
    expect(rowChange.usedBy).toEqual(expect.arrayContaining(['GET /api/items', 'GET /api/items/:itemId']))
    expect(rowChange.usedBy).not.toContain('GET /api/summary')
    expect(rowChange.detail).toEqual(['properties.lateFee: 새로 생김'])
    expect(changes[0]!.usedBy).toEqual(['GET /api/directory'])
    expect(reachableDefinitions(base, 'ItemListResponse').has('ItemListRow')).toBe(true)
    expect(diffSchemas(base, structuredClone(base))).toEqual([])
  })
})
