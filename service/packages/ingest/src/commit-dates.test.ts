/** 파일마다의 마지막 커밋 때를 git 한 번으로 읽기 — 출력 풀이와, 임시 폴더에 만든 가상의 저장소에서 실제로 읽기 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGitRepoFixture, GIT_FIXTURE_DATE, hasGit, type GitRepoFixture } from '@ragdb/testkit'
import { withProject } from '@ragdb/core'
import { openTestStore } from '@ragdb/store/testing'
import { ANCESTOR_COMMAND, COMMIT_DATES_COMMAND, createCommitDatesReader, createGitRunner } from './git.ts'
import { createRepoReader } from './repos.ts'

describe('출력 풀이', () => {
  const out = Buffer.from('\x1e300\0\n연체.md\0a b.md\0\x1e200\0\x1e100\0\n연체.md\0반납.md\0', 'utf8')
  it('새것부터 읽어 처음 나온 때를 쓰고, 조각이 글자 가운데서 끊겨도 같습니다', () => {
    for (const size of [1, 3, out.length]) {
      const reader = createCommitDatesReader(new Set(['연체.md', 'a b.md', '없는 것.md', '반납.md']))
      for (let at = 0; at < out.length; at += size) expect(reader.push(out.subarray(at, at + size))).toBe(false)
      expect([...reader.dates]).toEqual([['연체.md', 300_000], ['a b.md', 300_000], ['반납.md', 100_000]])
    }
  })
  it('찾는 것을 모두 찾으면 그만 읽으라고 답하고, 풀어 쓴 한글 이름도 같은 이름으로 봅니다', () => {
    expect(createCommitDatesReader(new Set(['연체.md'])).push(out)).toBe(true)
    const reader = createCommitDatesReader(new Set(['반납.md']))
    reader.push(Buffer.from(`\x1e5\0\n${'반납.md'.normalize('NFD')}\0`, 'utf8'))
    expect(reader.dates.get('반납.md')).toBe(5000)
  })
})

describe.skipIf(!hasGit())('실제 저장소', () => {
  let repo: GitRepoFixture | null = null
  afterEach(() => repo?.cleanup())

  it('한 번에 읽고, 앞 커밋을 주면 그 뒤의 것만 봅니다. 저장소의 설정에 흔들리지 않습니다', async () => {
    repo = createGitRepoFixture()
    repo.git(['config', '--local', 'log.showRoot', 'false'])
    repo.git(['config', '--local', 'diff.relative', 'true'])
    const git = createGitRunner({ tmpDir: tmpdir() })
    const wanted = new Set([...repo.trackedPaths.map((path) => path.normalize('NFC')), '새 문서.md'])
    const first = await git.commitDates(repo.root, repo.head, null, wanted)
    expect(first.result.ok).toBe(true)
    expect(first.dates.size).toBe(repo.trackedPaths.length)
    expect(new Set(first.dates.values())).toEqual(new Set([Date.parse(GIT_FIXTURE_DATE)]))

    writeFileSync(join(repo.root, '새 문서.md'), '# 새 문서\n')
    repo.git(['add', '--', '새 문서.md'])
    repo.git(['commit', '--quiet', '--no-gpg-sign', '-m', '문서'])
    const head = repo.git(['rev-parse', 'HEAD']).trim()
    expect([...(await git.commitDates(repo.root, head, repo.head, wanted)).dates.keys()]).toEqual(['새 문서.md'])
    expect((await git.commitDates(repo.root, head, 'a'.repeat(40), wanted)).result.ok).toBe(false)
    expect(git.calls).toHaveLength(3)
  }, 60_000)

  it('저장소를 앞 커밋으로 되돌렸으면 처음부터 다시 읽습니다', async () => {
    repo = createGitRepoFixture()
    const path = repo.trackedPaths.find((one) => one.endsWith('.md')) as string
    writeFileSync(join(repo.root, path), '# 고친 글\n')
    repo.git(['commit', '--quiet', '--no-gpg-sign', '-a', '-m', '고침'])
    const later = repo.git(['rev-parse', 'HEAD']).trim()
    const t = await openTestStore()
    try {
      const source = await t.seed.source({ root_path: repo.root })
      const { id } = await t.seed.repo({ source_id: source.id, rel_root: '', head_commit: later })
      const reader = createRepoReader({ store: t.store })
      const read = (since: string | null) => reader.commitDates(withProject(t.scope, null), id, [path, '없는 것.md'], since)
      expect(await read(repo.head)).toMatchObject({ head: later, whole: false })
      await t.store.write((trx) => trx.updateTable('git_repo').set({ head_commit: repo?.head as string }).execute())
      const back = await read(later)
      expect(back).toMatchObject({ head: repo.head, whole: true })
      expect([...(back?.dates.keys() ?? [])]).toEqual([path.normalize('NFC')])
    } finally {
      await t.cleanup()
    }
  }, 60_000)

  it('커밋 ID 가 아닌 것은 git 에 넘기지 않고, 명령은 읽기뿐입니다', async () => {
    const git = createGitRunner({ tmpDir: tmpdir() })
    await expect(git.commitDates('.', '--output=x', null, new Set(['a']))).rejects.toThrow('커밋 ID')
    await expect(git.commitDates('.', 'a'.repeat(40), 'HEAD', new Set(['a']))).rejects.toThrow('커밋 ID')
    await expect(git.isAncestor('.', 'HEAD', 'a'.repeat(40))).rejects.toThrow('커밋 ID')
    await expect(git.isAncestor('.', 'a'.repeat(40), '--all')).rejects.toThrow('커밋 ID')
    expect(ANCESTOR_COMMAND).toEqual(['merge-base', '--is-ancestor'])
    expect(git.calls).toHaveLength(0)
    expect(COMMIT_DATES_COMMAND[0]).toBe('log')
    expect(COMMIT_DATES_COMMAND.some((arg) => /^--(exec|output|ext-diff|textconv)/.test(arg))).toBe(false)
  })
})
