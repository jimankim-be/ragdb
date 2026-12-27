/**
 * 받을 폴더의 검사와 권하는 자리 — 임시 폴더에 지어낸 도서관 저장소의 껍데기만 만들어 봅니다. 저장소는 빈 .git 폴더로 흉내 냅니다.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RagdbError, toDisplayRoot } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/store/testing'
import { createTempDir, makeJunction, type TempDir } from '@ragdb/testkit'
import type { FolderRepo } from './collect.ts'
import { hashOf } from './files.ts'
import { checkPlace, placesOf, suggestPlaces, surroundings } from './place.ts'

const PROJECT = 'prj_loan'
const isWindows = process.platform === 'win32'

let t: TestStore
let temp: TempDir

beforeEach(async () => {
  t = await openTestStore()
  temp = createTempDir('ragdb-place-')
})
afterEach(async () => {
  await t.cleanup()
  temp.cleanup()
})

const at = (rel: string): string => join(temp.path, rel)
const shown = (rel: string): string => toDisplayRoot(at(rel))
const dir = (...rels: string[]): void => rels.forEach((rel) => mkdirSync(at(rel), { recursive: true }))
const file = (rel: string, text = 'x\n'): void => {
  mkdirSync(dirname(at(rel)), { recursive: true })
  writeFileSync(at(rel), text)
}
const marker = (rel: string, over: Record<string, unknown> = {}): void =>
  file(`${rel}/.ragdb-export.json`, JSON.stringify({ tool: 'ragdb', kind: 'project', owner: PROJECT, format: 1, writtenAt: '2026-12-20T00:00:00+09:00', state: 'done', files: {}, picked: [], ...over }))
const source = (rel: string) => t.seed.source({ root_path: shown(rel) })
const tree = (): string[] => (readdirSync(temp.path, { recursive: true }) as string[]).sort()

const check = (input: string, roots: string[] = []) => checkPlace({ db: t.store.db, home: t.home }, t.scope, input, PROJECT, roots)
async function refused(input: string, roots: string[] = []): Promise<[string, string]> {
  try {
    await check(input, roots)
  } catch (error) {
    if (error instanceof RagdbError) return [error.kind, error.message]
    throw error
  }
  return ['ok', '']
}
const BAD = 'invalid_input'
const BUSY = 'conflict'
const said = (kind: string, part: string) => [kind, expect.stringContaining(part)]

describe('쓸 수 있는 자리', () => {
  it('새 폴더, 빈 폴더, 우리 임시 파일만 있는 폴더, 저장소를 하나씩 받은 윗 폴더에는 받을 수 있습니다', async () => {
    dir('빈 폴더', 'work/loan-api/.git', 'work/docs')
    file('멈춘 폴더/.ragdb-tmp-0123456789ab')
    await source('work/loan-api')
    expect(await check(at('새 폴더/안내'))).toEqual({ dir: shown('새 폴더/안내'), exists: false, marker: null })
    expect(await check(at('빈 폴더'))).toEqual({ dir: shown('빈 폴더'), exists: true, marker: null })
    expect(await check(at('멈춘 폴더'))).toMatchObject({ exists: true })
    expect(await check(at('work'), [at('work/loan-api')])).toMatchObject({ dir: shown('work'), exists: true })
  })

  it('전에 받은 폴더는 나중에 git 저장소로 만들었어도 다시 받을 수 있습니다', async () => {
    marker('guide-1')
    file('guide-1/guide/index.md')
    dir('guide-1/.git')
    expect((await check(at('guide-1'))).marker?.owner).toBe(PROJECT)
  })

  it('쓰면 안 되는 자리는 까닭을 말하고, 디스크를 바꾸지 않습니다', async () => {
    dir('work/loan-api/.git', 'work/loan-api/docs', 'mono/.git', 'far/guide/자료', 'plain/.git')
    file('남의 폴더/메모.txt')
    file('파일.txt')
    file('윗 폴더/guide/index.md')
    dir('윗 폴더/loan-web/.git')
    marker('다른 것', { owner: 'prj_other' })
    marker('저장소가 된 것')
    dir('저장소가 된 것/guide/design/.git')
    marker('파일이 든 것')
    file('파일이 든 것/guide')
    file('깨진 것/.ragdb-export.json', '{"tool":"rag')
    file('저장소 표시/.git', 'gitdir: ../x\n')
    await source('far/guide/자료')
    const before = tree()

    expect(await refused('work/새것')).toEqual(said(BAD, '절대 경로'))
    expect(await refused(`${temp.path}/a/../b`)).toEqual(said(BAD, '이름으로 쓸 수 없는'))
    expect(await refused(at('CON'))).toEqual(said(BAD, '이름으로 쓸 수 없는'))
    expect(await refused(at('파일.txt'))).toEqual(said(BAD, '폴더가 아니라 파일'))
    expect(await refused(at('파일.txt/안'))).toEqual(said(BAD, '폴더가 아니라 파일'))
    expect(await refused(at('가'.repeat(145)))).toEqual(said(BAD, '140자'))
    expect(await refused(parse(temp.path).root)).toEqual(said(BAD, '드라이브의 맨 위'))
    expect(await refused(homedir())).toEqual(said(BAD, '사용자 폴더'))
    expect(await refused(dirname(homedir()))).toEqual(said(BAD, '사용자 폴더'))
    expect(await refused(t.home.root)).toEqual(said(BAD, '데이터 폴더'))
    expect(await refused(join(t.home.root, 'exports', 'loan'))).toEqual(said(BAD, '데이터 폴더'))
    expect(await refused(dirname(t.home.root))).toEqual(said(BAD, '데이터 폴더'))
    expect(await refused(at('work/loan-api/docs/새것'))).toEqual(said(BAD, 'git 저장소 안'))
    expect(await refused(at('far'))).toEqual(said(BAD, 'guide 폴더에서 자료를 받고'))
    expect(await refused(at('mono/안/새것'))).toEqual(said(BAD, 'git 저장소 안'))
    expect(await refused(at('plain'))).toEqual(said(BAD, 'git 저장소 안'))
    expect(await refused(at('저장소 표시/새것'))).toEqual(said(BAD, 'git 저장소 안'))
    expect(await refused(at('깨진 것'))).toEqual(said(BUSY, '.ragdb-export.json'))
    expect(await refused(at('다른 것'))).toEqual(said(BUSY, '다른 것을 받아'))
    expect(await refused(at('남의 폴더'))).toEqual(said(BUSY, '비어 있지 않은'))
    expect(await refused(at('윗 폴더'), [at('윗 폴더/loan-web')])).toEqual(said(BUSY, '이미 guide 폴더가'))
    expect(await refused(at('저장소가 된 것'))).toEqual(said(BUSY, 'guide/design'))
    expect(await refused(at('파일이 든 것'))).toEqual(said(BUSY, 'guide 자리에'))
    if (isWindows) {
      expect(await refused('//서버/공유/안내')).toEqual(said(BAD, '네트워크'))
      expect(await refused('/work')).toEqual(said(BAD, '절대 경로'))
      expect(await refused(`${temp.path}/a:b`)).toEqual(said(BAD, "':'"))
    }
    expect(tree()).toEqual(before)
  })

  it('수집 경로인 윗 폴더와 그 안의 새 폴더에도 받을 수 있습니다', async () => {
    dir('work/loan-api/.git')
    await source('work')
    expect(await check(at('work'), [at('work/loan-api')])).toMatchObject({ dir: shown('work'), exists: true })
    expect(await check(at('work/안내'))).toMatchObject({ exists: false })
  })

  it('링크인 guide 에는 받지 않고, 링크로 고른 폴더는 실제 자리로 답합니다', async () => {
    dir('밖')
    marker('받은 것')
    makeJunction(at('밖'), at('받은 것/guide'))
    expect(await refused(at('받은 것'))).toEqual(said(BUSY, 'guide 자리에'))
    makeJunction(at('밖'), at('밖으로'))
    expect((await check(at('밖으로/새것'))).dir).toBe(shown('밖/새것'))
  })

  it('뗀 수집 경로의 자리에는 받을 수 있습니다', async () => {
    dir('old')
    await t.seed.source({ root_path: shown('old'), removed_at: 1 })
    expect(await check(at('old'))).toMatchObject({ exists: true })
  })
})

describe('권하는 자리', () => {
  const suggest = (roots: string[], last: string | null = null) => suggestPlaces({ db: t.store.db, home: t.home }, t.scope, PROJECT, roots, last)

  it('지난번 폴더가 먼저이고, 저장소가 가장 많이 든 윗 폴더를 권합니다', async () => {
    dir('work/loan-api/.git', 'work/loan-web/.git', 'else/notice/.git')
    marker('지난번')
    const roots = [at('work/loan-api'), at('else/notice'), at('work/loan-web')]
    expect(await suggest(roots, at('지난번'))).toEqual({
      places: [
        { dir: shown('지난번'), why: 'last', repos: 0 },
        { dir: shown('work'), why: 'parent', repos: 2 },
      ],
      blocked: null,
    })
    marker('work')
    expect((await suggest(roots, at('work'))).places).toEqual([{ dir: shown('work'), why: 'last', repos: 2 }])
    expect(await suggest([], null)).toEqual({ places: [], blocked: null })
  })

  it('윗 폴더가 수집 경로여도 권하고, 거기에 다른 guide 가 있으면 까닭과 함께 그 옆의 새 폴더를 권하고, 그 폴더가 남의 것이면 권하지 않습니다', async () => {
    dir('work/team/loan-api/.git')
    await source('work')
    const roots = [at('work/team/loan-api')]
    const found = await suggest(roots)
    expect(found).toEqual({ places: [{ dir: shown('work/team'), why: 'parent', repos: 1 }], blocked: null })
    // 다른 프로젝트가 먼저 받은 자리여도 옆을 권합니다.
    marker('work/team', { owner: 'prj_other' })
    expect((await suggest(roots)).places).toEqual([{ dir: shown('work/team-guide'), why: 'beside', repos: 0 }])
    rmSync(at('work/team/.ragdb-export.json'))
    file('work/team/guide/내 안내.md')
    const next = await suggest(roots)
    expect(next.places).toEqual([{ dir: shown('work/team-guide'), why: 'beside', repos: 0 }])
    expect(next.blocked).toEqual({ dir: shown('work/team'), message: expect.stringContaining('이미 guide 폴더가') })
    file('work/team-guide/남의 것.txt')
    expect((await suggest(roots)).places).toEqual([])
  })

  it('관계없는 저장소가 절반을 넘으면 권하지 않습니다', async () => {
    dir('work/loan-api/.git', 'work/other-1/.git')
    expect((await suggest([at('work/loan-api')])).places).toHaveLength(1)
    dir('work/other-2/.git')
    expect(await suggest([at('work/loan-api')])).toEqual({ places: [], blocked: { dir: shown('work'), message: expect.stringContaining('관계없는 저장소가 더 많습니다') } })
  })

  it('저장소의 윗 폴더가 지금 없으면 권하지 않습니다', async () => {
    expect(await suggest([at('없는 폴더/loan-api')])).toEqual({ places: [], blocked: { dir: shown('없는 폴더'), message: expect.stringContaining('찾지 못했습니다') } })
  })
})

describe('둘레', () => {
  const repo = (label: string, root: string): FolderRepo => ({ id: `repo_${label}`, label, name: label, root, remote: null, branch: null, head: null, committedAt: null, language: null, older: false })

  it('닿는 저장소, AGENTS.md 가 읽히지 않게 되는 자리, 관계없는 저장소의 수, 밖의 자리를 말합니다', async () => {
    dir('work/loan-api/.git', 'work/team/loan-web/.git', 'work/other/.git', 'work/읽는 곳/.git', 'work/docs', 'far/notice/.git')
    file('work/team/loan-web/AGENTS.md')
    file('work/loan-api/AGENTS.md')
    file('work/loan-api/.claude/CLAUDE.md')
    file('work/other/AGENTS.md')
    file('work/읽는 곳/AGENTS.md')
    file('work/읽는 곳/CLAUDE.md')
    file('work/docs/AGENTS.md')
    const repos = [repo('loan-api', at('work/loan-api')), repo('loan-web', at('work/team/loan-web')), repo('notice', at('far/notice')), repo('모름', '')]
    expect(await surroundings(at('work'), repos, 'new')).toEqual({
      repos: [
        { label: 'loan-api', at: 'loan-api' },
        { label: 'loan-web', at: 'team/loan-web' },
        { label: 'notice', at: null },
        { label: '모름', at: null },
      ],
      silenced: [
        { at: 'team/loan-web', mine: true },
        { at: 'other', mine: false },
      ],
      otherRepos: 2,
      outside: [shown('far/notice')],
    })
    expect((await surroundings(at('work'), repos, 'foreign')).silenced).toEqual([])
    expect(await surroundings(at('없는 폴더'), repos, 'new')).toMatchObject({ silenced: [], otherRepos: 0 })
  })

  it('고른 폴더 자신의 AGENTS.md 는 우리가 쓴 것이거나 CLAUDE.md 가 끌어오면 말하지 않습니다', async () => {
    file('work/AGENTS.md', '남의 지침\n')
    const self = async (map: 'new' | 'ours') => (await surroundings(at('work'), [], map)).silenced
    expect(await self('new')).toEqual([{ at: '', mine: false }])
    file('work/CLAUDE.md', '지도\n')
    expect(await self('ours')).toHaveLength(1)
    file('work/CLAUDE.md', '지도\n\n@AGENTS.md\n')
    expect(await self('ours')).toEqual([])
    file('ours/AGENTS.md', '우리 글\n')
    marker('ours', { files: { 'AGENTS.md': { hash: [hashOf('우리 글\n')] } } })
    expect((await surroundings(at('ours'), [], 'ours')).silenced).toEqual([])
  })

  it('수집 경로의 상대 자리를 주고, 밖이면 null 입니다', async () => {
    dir('work/team/loan-api', 'far')
    makeJunction(at('work'), at('이름표'))
    const places = await placesOf(at('work'), new Map([['a', at('work/team/loan-api')], ['b', at('far')], ['c', at('이름표/team')], ['d', at('work-2')]]))
    expect(Object.fromEntries(places)).toEqual({ a: 'team/loan-api', b: null, c: 'team', d: null })
  })
})
