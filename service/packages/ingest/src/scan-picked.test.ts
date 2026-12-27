/**
 * 고른 파일만 훑기(scan-picked.ts) — 받은 경로 목록만 살피고, 위험한 모양의 경로와 링크는 열어 보지 않습니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES } from '@ragdb/core'
import type { LoadedExclusionRule } from '@ragdb/store'
import { createTempDir, makeJunction, type TempDir } from '@ragdb/testkit'
import { scanPicked } from './scan-picked.ts'

const RULES = compileExclusionRules(DEFAULT_EXCLUSION_RULES).map((rule, at) => ({ ...rule, ruleId: `rul_${at}` })) as unknown as LoadedExclusionRule[]

let temp: TempDir
let outside: TempDir
let linked = true

beforeAll(() => {
  temp = createTempDir('ragdb-picked-')
  outside = createTempDir('ragdb-picked-out-')
  mkdirSync(join(temp.path, '대출 통계'), { recursive: true })
  mkdirSync(join(temp.path, 'node_modules', 'left-pad'), { recursive: true })
  writeFileSync(join(temp.path, '이용 안내.md'), '# 이용 안내\n')
  writeFileSync(join(temp.path, '대출 통계', '회의록 12월.md'), '# 회의록\n')
  writeFileSync(join(temp.path, '고르지 않은 것.md'), '고르지 않았습니다\n')
  writeFileSync(join(temp.path, '빈 문서.md'), '')
  writeFileSync(join(temp.path, '.env'), 'API_KEY=EXAMPLE\n')
  writeFileSync(join(temp.path, 'node_modules', 'left-pad', 'index.js'), 'x')
  writeFileSync(join(outside.path, '밖의 글.md'), '수집 경로 밖\n')
  try {
    makeJunction(outside.path, join(temp.path, '바로가기'))
  } catch {
    linked = false
  }
})

afterAll(() => {
  temp.cleanup()
  outside.cleanup()
})

describe('scanPicked', () => {
  it('고른 경로만 줄로 만들고, 같은 경로는 한 번만, 경로순으로 냅니다', async () => {
    const out = await scanPicked({ rootAbs: temp.path, rules: RULES, paths: ['이용 안내.md', '대출 통계/회의록 12월.md', '대출 통계\\회의록 12월.md', '이용 안내.md'] })
    expect(out.scanMode).toBe('walk')
    expect(out.lines.map((line) => [line.relPath, line.outcome])).toEqual([
      ['대출 통계/회의록 12월.md', 'pending'],
      ['이용 안내.md', 'pending'],
    ])
    expect(out.lines.every((line) => line.sizeBytes !== null && line.mtimeMs !== null)).toBe(true)
  })

  it('폴더 걷기와 같은 판정: 이름 규칙 · 0바이트 · 없는 파일 · 폴더', async () => {
    const out = await scanPicked({ rootAbs: temp.path, rules: RULES, paths: ['.env', 'node_modules/left-pad/index.js', '빈 문서.md', '없는 파일.md', '대출 통계'] })
    expect(Object.fromEntries(out.lines.map((line) => [line.relPath, [line.outcome, line.reason]]))).toEqual({
      '.env': ['excluded', 'secret-file'],
      'node_modules/left-pad/index.js': ['excluded', 'dependency-dir'],
      '빈 문서.md': ['excluded', 'empty-file'],
      '없는 파일.md': ['not_received', 'vanished'],
      '대출 통계': ['not_received', 'unreadable'],
    })
  })

  it('수집 경로 밖을 가리키는 경로와 링크 아래의 파일은 열어 보지 않습니다', async () => {
    const paths = ['../밖의 글.md', '대출 통계/../../밖의 글.md', '/etc/hosts', 'C:/Windows/win.ini']
    if (linked) paths.push('바로가기/밖의 글.md', '바로가기')
    const out = await scanPicked({ rootAbs: temp.path, rules: RULES, paths })
    expect(out.lines.filter((line) => line.outcome === 'pending')).toEqual([])
    expect(out.lines.every((line) => line.outcome === 'not_received' && line.sizeBytes === null)).toBe(true)
    if (linked) expect(out.lines.filter((line) => line.reason === 'link').map((line) => line.relPath).sort()).toEqual(['바로가기', '바로가기/밖의 글.md'])
  })
})
