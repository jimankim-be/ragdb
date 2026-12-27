/**
 * 폴더 걷기의 울타리 — 데이터 폴더(보관소·장부·열쇠 파일)와, 받는 쪽이 넘겨준 '안으로 들어가지 않을 폴더'.
 * 임시 폴더에 만든 가상 자료로만 시험합니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RuleId } from '@ragdb/contract'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES } from '@ragdb/core'
import { createTempDir, type TempDir } from '@ragdb/testkit'
import type { GitRunner } from './git.ts'
import { DataDirScanRefused, dataDirKeyUnder, scanSource } from './scan.ts'
import { scanPicked } from './scan-picked.ts'

const RULES = compileExclusionRules(DEFAULT_EXCLUSION_RULES).map((rule, at) => ({ ...rule, ruleId: `rul_${at}` as RuleId }))
// 폴더 걷기(mode 'walk')는 git 을 부르지 않습니다.
const NO_GIT = {} as GitRunner
const temps: TempDir[] = []

afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup()
})

function put(root: string, rel: string, text = '도서관 대출 관리'): void {
  const abs = join(root, ...rel.split('/'))
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, text)
}

function tree(): string {
  const temp = createTempDir('ragdb-scan-guard-')
  temps.push(temp)
  put(temp.path, '안내.md')
  put(temp.path, '규정/대출 규정.md')
  put(temp.path, '.ragdb-example/access-key', 'EXAMPLE-not-a-real-key')
  put(temp.path, '.ragdb-example/blobs/ab/cdef', 'EXAMPLE')
  put(temp.path, '.ragdb-example/workspace.db', 'EXAMPLE')
  put(temp.path, '.cache/큰 파일.bin', 'x'.repeat(5000))
  put(temp.path, '규정/.cache/또 큰 파일.bin', 'x'.repeat(5000))
  put(temp.path, 'kiosk/README.md')
  put(temp.path, 'kiosk/src/main.js', "console.log('kiosk')\n")
  return temp.path
}

describe('데이터 폴더는 받지 않습니다', () => {
  it('수집 경로 안에 데이터 폴더가 있으면 폴더 줄 하나만 남기고 안으로 들어가지 않습니다', async () => {
    const root = tree()
    const dataRoot = join(root, '.ragdb-example')
    const out = await scanSource({ rootAbs: root, rules: RULES, mode: 'walk', scopeKey: null, git: NO_GIT, dataRoot })
    const data = out.lines.filter((line) => line.pathKey.startsWith('.ragdb-example'))
    expect(data.map((line) => [line.relPath, line.isDir, line.outcome, line.reason])).toEqual([['.ragdb-example', true, 'excluded', 'data-dir']])
    expect(out.lines.filter((line) => line.outcome === 'pending').map((line) => line.relPath).sort()).toEqual(['.cache/큰 파일.bin', 'kiosk/README.md', 'kiosk/src/main.js', '규정/.cache/또 큰 파일.bin', '규정/대출 규정.md', '안내.md'].sort())
    // 데이터 폴더를 모르는 훑기(예전 동작)에서는 열쇠 파일이 받을 줄로 나옵니다 — 그래서 이 검사가 필요합니다.
    const before = await scanSource({ rootAbs: root, rules: RULES, mode: 'walk', scopeKey: null, git: NO_GIT })
    expect(before.lines.some((line) => line.relPath === '.ragdb-example/access-key' && line.outcome === 'pending')).toBe(true)
  })

  it('뿌리가 데이터 폴더이거나 그 안이면 훑지 않습니다. 대소문자만 다른 경로도 같습니다', async () => {
    const root = tree()
    const dataRoot = join(root, '.ragdb-example')
    await expect(scanSource({ rootAbs: dataRoot, rules: RULES, mode: 'walk', scopeKey: null, git: NO_GIT, dataRoot })).rejects.toBeInstanceOf(DataDirScanRefused)
    await expect(scanSource({ rootAbs: join(dataRoot, 'blobs'), rules: RULES, mode: 'walk', scopeKey: null, git: NO_GIT, dataRoot })).rejects.toBeInstanceOf(DataDirScanRefused)
    await expect(scanPicked({ rootAbs: dataRoot, rules: RULES, paths: ['access-key'], dataRoot })).rejects.toBeInstanceOf(DataDirScanRefused)
    expect(await dataDirKeyUnder(root, dataRoot.toUpperCase())).toBe('.ragdb-example')
    expect(await dataDirKeyUnder(root, join(root, '..', 'elsewhere-example'))).toBeNull()
  })

  it('고른 파일만 받을 때도 데이터 폴더 안을 가리키는 경로는 받지 않습니다', async () => {
    const root = tree()
    const out = await scanPicked({ rootAbs: root, rules: RULES, paths: ['안내.md', '.ragdb-example/access-key'], dataRoot: join(root, '.ragdb-example') })
    expect(out.lines.map((line) => [line.relPath, line.outcome, line.reason]).sort()).toEqual([['.ragdb-example/access-key', 'excluded', 'data-dir'], ['안내.md', 'pending', null]].sort())
  })
})

describe('안으로 들어가지 않을 폴더(skipPaths · skipDirNames)', () => {
  it('준 상대 경로와 폴더 이름은 폴더 줄 하나로 적고 안을 훑지 않습니다', async () => {
    const root = tree()
    const out = await scanSource({ rootAbs: root, rules: RULES, mode: 'walk', scopeKey: null, git: NO_GIT, dataRoot: join(root, '.ragdb-example'), skipPaths: ['Kiosk'], skipDirNames: ['.cache'] })
    expect(out.lines.filter((line) => line.reason === 'skipped-dir').map((line) => [line.relPath, line.isDir, line.outcome]).sort()).toEqual([['.cache', true, 'excluded'], ['kiosk', true, 'excluded'], ['규정/.cache', true, 'excluded']].sort())
    expect(out.lines.filter((line) => line.outcome === 'pending').map((line) => line.relPath).sort()).toEqual(['규정/대출 규정.md', '안내.md'].sort())
  })
})
