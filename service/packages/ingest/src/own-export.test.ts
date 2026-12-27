/**
 * 프로젝트를 받은 폴더(표지 .ragdb-export.json)를 자료로 훑을 때 — 임시 폴더의 지어낸 도서관 자료로만 봅니다.
 */
import { cpSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RuleId } from '@ragdb/contract'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES } from '@ragdb/core'
import { createTempDir, initGitRepos, makeJunction, type TempDir } from '@ragdb/testkit'
import { createGitRunner } from './git.ts'
import { exportHash, IGNORE_HEAD, IGNORE_REPOS } from './own-export.ts'
import { scanSource, type ScanInput, type ScanOutput } from './scan.ts'
import { scanPicked } from './scan-picked.ts'

const RULES = compileExclusionRules(DEFAULT_EXCLUSION_RULES).map((rule, at) => ({ ...rule, ruleId: `rul_${at}` as RuleId }))
const OWNER = 'prj_loan'
const HASH = 'a'.repeat(64)
const MAP = '<!-- ragdb:map 시작 — 안내 -->\n# 지도\n<!-- ragdb:map 끝 -->\n'
const temps: TempDir[] = []
afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup()
})

function put(root: string, rel: string, text = '도서관 대출 관리\n'): void {
  const abs = join(root, ...rel.split('/'))
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, text)
}
const marker = (files: string[], over: Record<string, unknown> = {}): string =>
  JSON.stringify({ tool: 'ragdb', kind: 'project', owner: OWNER, format: 1, writtenAt: '', state: 'done', files: Object.fromEntries(files.map((rel) => [rel, { hash: [HASH, exportHash('도서관 대출 관리\n')] }])), picked: [], ignored: ['loan-api', 'team/loan-web'], ...over })

/** 저장소 둘의 윗 폴더에 받은 모양. .git 은 빈 폴더라 git 목록은 실패하고 폴더 걷기로 물러섭니다 */
function received(over: Record<string, unknown> = {}, files = ['CLAUDE.md', 'AGENTS.md', 'repos.md', '.gitignore', 'guide/index.md', 'guide/design/대출 설계.md']): string {
  const temp = createTempDir('ragdb-own-')
  temps.push(temp)
  const root = join(temp.path, 'work')
  for (const rel of ['loan-api', 'team/loan-web']) {
    mkdirSync(join(root, rel, '.git'), { recursive: true })
    put(root, `${rel}/src/loan.ts`, 'export const loan = 1\n')
  }
  put(root, '회의.md')
  put(root, '.ragdb-export.json', marker(files, over))
  put(root, '.ragdb-tmp-0123456789ab')
  put(root, 'CLAUDE.md', `내 규칙\n\n${MAP}`)
  put(root, 'AGENTS.md')
  put(root, 'repos.md')
  put(root, '.gitignore', '/.ragdb-*\n/loan-api/\n/team/loan-web/\n/버림/\n')
  put(root, 'guide/index.md')
  put(root, 'guide/design/대출 설계.md')
  put(root, 'guide/design/내가 더한 글.md')
  put(root, '버림/메모.md')
  return root
}
const scan = (root: string, over: Partial<ScanInput> = {}) => scanSource({ rootAbs: root, rules: RULES, mode: 'auto', scopeKey: null, git: createGitRunner({ tmpDir: tmpdir() }), exportOwners: new Set([OWNER]), ...over })
const taken = (out: ScanOutput): string[] => out.lines.filter((line) => line.outcome === 'pending').map((line) => line.relPath).sort()
const ours = (out: ScanOutput): string[] => out.lines.filter((line) => line.reason === 'own-export').map((line) => line.relPath).sort()
const MINE = ['guide/design/내가 더한 글.md', 'loan-api/src/loan.ts', 'team/loan-web/src/loan.ts', '회의.md'].sort()
const OURS = ['.gitignore', '.ragdb-export.json', '.ragdb-tmp-0123456789ab', 'AGENTS.md', 'CLAUDE.md', 'guide/design/대출 설계.md', 'guide/index.md', 'repos.md'].sort()

describe('우리가 받아 둔 폴더를 훑을 때', () => {
  it('우리가 쓴 파일만 까닭을 적어 빼고, 우리 .gitignore 가 뺀 저장소는 받습니다', async () => {
    const root = received()
    const out = await scan(root)
    expect(taken(out)).toEqual(MINE)
    expect(ours(out)).toEqual(OURS)
    expect(out.lines.find((line) => line.relPath === '버림')).toMatchObject({ outcome: 'excluded', reason: 'gitignore' })
  })

  it('받은 폴더를 git 저장소로 만들었어도 같고, 그 폴더를 저장소로 치지 않습니다', async () => {
    const root = received()
    mkdirSync(join(root, '.git'))
    const out = await scan(root)
    expect(taken(out)).toEqual(MINE)
    expect(ours(out)).toEqual([...OURS, '.git'].sort())
    expect([...out.repos, ...out.walkedRepos].map((repo) => repo.relRoot).sort()).toEqual(['loan-api', 'team/loan-web'])
  })

  it('윗 폴더를 훑거나 받은 폴더 안을 훑어도 같습니다', async () => {
    const root = received()
    mkdirSync(join(root, '.git'))
    const up = await scan(join(root, '..'), { mode: 'walk' })
    expect(ours(up)).toEqual([...OURS, '.git'].map((rel) => `work/${rel}`).sort())
    expect(taken(await scan(join(root, 'guide')))).toEqual(['design/내가 더한 글.md'])
    expect(taken(await scan(root, { scopeKey: 'guide/design' }))).toEqual(['guide/design/내가 더한 글.md'])
  })

  it('지도를 붙이지 않은 내 CLAUDE.md 는 받습니다', async () => {
    const root = received()
    put(root, 'CLAUDE.md', '내 규칙\n')
    expect(taken(await scan(root))).toContain('CLAUDE.md')
  })

  it('이 장부가 쓴 것이 아닌 표지, 우리 자리가 아닌 경로, 깨진 표지는 따르지 않습니다', async () => {
    const other = await scan(received({ owner: 'prj_other' }))
    expect(ours(other)).toEqual([])
    expect(taken(other)).toContain('guide/index.md')
    expect(ours(await scan(received({}, ['회의.md', '../밖.md', 'loan-api/src/loan.ts', 'guide/../회의.md'])))).toEqual(['.ragdb-export.json', '.ragdb-tmp-0123456789ab'])
    const broken = received()
    put(broken, '.ragdb-export.json', '{"tool":"rag')
    expect(ours(await scan(broken))).toEqual([])
  })

  it('내 .gitignore 면 거기에 적힌 저장소는 그대로 뺍니다', async () => {
    const out = await scan(received({}, ['CLAUDE.md', 'guide/index.md']))
    expect(taken(out).some((rel) => rel.includes('loan.ts'))).toBe(false)
  })

  it('소문자로 적힌 내 claude.md 와 제 글로 바꾼 AGENTS.md 는 받습니다', async () => {
    const root = received()
    unlinkSync(join(root, 'CLAUDE.md'))
    put(root, 'claude.md', '내 규칙\n')
    put(root, 'AGENTS.md', '우리 팀 규칙\n')
    expect(taken(await scan(root))).toEqual([...MINE, 'AGENTS.md', 'claude.md'].sort())
  })

  it('다른 장부가 받은 폴더에서도 저장소는 빠지지 않습니다', async () => {
    const out = await scan(received({ owner: 'prj_other' }))
    expect(taken(out)).toEqual(expect.arrayContaining(['loan-api/src/loan.ts', 'team/loan-web/src/loan.ts', 'guide/index.md']))
  })

  /** 받은 폴더(team)의 윗 폴더를 git 저장소로 만든 모양 */
  function outerRepo(forced: string[] = [], before: (up: string) => void = () => {}): string {
    const up = createTempDir('ragdb-own-up-')
    temps.push(up)
    cpSync(received(), join(up.path, 'team'), { recursive: true })
    put(up.path, '메모.md')
    before(up.path)
    initGitRepos(['.', 'team/loan-api', 'team/team/loan-web'].map((rel) => join(up.path, rel)), forced)
    return up.path
  }

  it('윗 저장소에서 감춘 파일은 받지 않고, 무시 모양에 걸려도 추적하는 파일은 받습니다', async () => {
    const up = outerRepo(['team/대출기록.log', 'team/build/대출규정.md'], (root) => {
      put(root, '.gitignore', '*.log\n')
      put(root, 'team/대출기록.log')
      put(root, 'team/build/대출규정.md')
      put(root, 'team/개인메모.md')
    })
    put(up, '.git/info/exclude', '개인메모.md\n/team/team/\n')
    const got = taken(await scan(up))
    expect(got).toEqual(expect.arrayContaining(['team/대출기록.log', 'team/build/대출규정.md', 'team/loan-api/src/loan.ts']))
    expect(got).not.toContain('team/개인메모.md')
    expect(got.some((rel) => rel.startsWith('team/team/'))).toBe(false)
  })

  it('표지 없이 git 으로 옮겨 온 폴더에서도 우리 .gitignore 가 뺀 저장소를 받습니다', async () => {
    const root = received()
    unlinkSync(join(root, '.ragdb-export.json'))
    unlinkSync(join(root, '.ragdb-tmp-0123456789ab'))
    put(root, '연체 [옛]/src/fee.ts', 'export const fee = 300\n')
    mkdirSync(join(root, '연체 [옛]', '.git'))
    const head = `${IGNORE_HEAD}\n/.ragdb-*\n${IGNORE_REPOS}\n/loan-api/\n/team/loan-web/\n/연체 \\[옛\\]/\n\n/버림/\n`
    put(root, '.gitignore', head)
    initGitRepos(['.', 'loan-api', 'team/loan-web', '연체 [옛]'].map((rel) => join(root, rel)))
    const want = ['loan-api/src/loan.ts', 'team/loan-web/src/loan.ts', '연체 [옛]/src/fee.ts', 'guide/index.md']
    const got = taken(await scan(root))
    expect(got).toEqual(expect.arrayContaining(want))
    expect(got).not.toContain('버림/메모.md')
    // 머리글이 다르면 사용자의 .gitignore 입니다.
    put(root, '.gitignore', `# 우리 팀\n${head}`)
    expect(taken(await scan(root)).some((rel) => rel.endsWith('loan.ts'))).toBe(false)
  })

  it('받은 뒤에 윗 폴더를 git 저장소로 만들어도 우리 파일은 빼고 저장소는 받습니다', async () => {
    const out = await scan(outerRepo())
    expect(out.scanMode).toBe('git')
    expect(taken(out)).toEqual([...MINE.map((rel) => `team/${rel}`), '메모.md'].sort())
    // 표지와 임시 파일은 우리 .gitignore 때문에 git 목록에 없습니다.
    expect(ours(out)).toEqual(OURS.filter((rel) => !rel.startsWith('.ragdb-')).map((rel) => `team/${rel}`))
    expect(out.repos.map((repo) => repo.relRoot).sort()).toEqual(['', 'team/loan-api', 'team/team/loan-web'])
  })

  it('git 이 따로 감춘 파일은 받은 폴더를 걸을 때도 받지 않습니다', async () => {
    const root = received()
    put(root, '.git/info/exclude', '회의.md\n')
    expect(taken(await scan(root))).not.toContain('회의.md')
  })

  it('링크로 가리킨 안쪽 폴더를 훑어도 우리 파일은 뺍니다', async () => {
    const link = createTempDir('ragdb-own-link-')
    temps.push(link)
    makeJunction(join(received(), 'guide'), join(link.path, '바로가기'))
    expect(taken(await scan(join(link.path, '바로가기')))).toEqual(['design/내가 더한 글.md'])
  })

  it('파일을 골라 받을 때도 우리가 쓴 것은 뺍니다', async () => {
    const root = received()
    const out = await scanPicked({ rootAbs: root, rules: RULES, paths: ['회의.md', 'CLAUDE.md', 'guide/design/대출 설계.md', 'guide/design/내가 더한 글.md'], exportOwners: new Set([OWNER]) })
    expect(taken(out)).toEqual(['guide/design/내가 더한 글.md', '회의.md'])
    expect(ours(out)).toEqual(['CLAUDE.md', 'guide/design/대출 설계.md'])
  })
})
