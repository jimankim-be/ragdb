/**
 * git 저장소 받기 — git 호출 규칙, 위치만 기억과 '다시 얻는 길', 저장소와 수집 경로 1:N.
 * 저장소는 시험 때마다 임시 폴더에 만듭니다(createGitRepoFixture). 이 PC의 git 설정은 읽지 않습니다.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CompiledQuery } from 'kysely'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBlobStore } from '@ragdb/blobstore'
import type { BatchId } from '@ragdb/contract'
import { unwrap, type BlobStore, type IngestOptions, type IngestReceipt, type RegisteredSource, type RegisterSourceInput, type ScanResult } from '@ragdb/core'
import {
  createGitRepoFixture,
  createParentFolderFixture,
  createTempDir,
  expectedFixture,
  expectedMode,
  GIT_DELETED_TRACKED_PATH,
  GIT_FIXTURE_DATE,
  GIT_FIXTURE_REMOTE_CLEAN,
  loadExpected,
  makeJunction,
  openTestStore,
  type GitRepoFixture,
  type GitRepoFixtureOptions,
  type TestStore,
} from '@ragdb/testkit'
import { createGitRunner, guardArgs, guardEnv, parseIndex, parseTree, providerOf, READ_COMMANDS, sanitizeRemoteUrl, type ReadCommand } from './git.ts'
import { vcsMarkQuery } from './adopt-repos.ts'
import { adoptWalkedRepos, createIngest, type IngestService } from './index.ts'
import { resolveInside, safeRelParts } from './safe-path.ts'

let t: TestStore
let blobStore: BlobStore
let ingest: IngestService
const cleanups: Array<() => void> = []
let sideDir: string | null = null

beforeEach(async () => {
  t = await openTestStore()
  blobStore = createBlobStore({ home: t.home })
  ingest = createIngest({ store: t.store, blobStore, clock: t.clock, ids: t.ids })
})

afterEach(async () => {
  await t.cleanup()
  for (const cleanup of cleanups.splice(0)) cleanup()
  sideDir = null
})

function gitRepo(options: GitRepoFixtureOptions = {}): GitRepoFixture {
  const repo = createGitRepoFixture(options)
  cleanups.push(repo.cleanup)
  return repo
}

function tempDir(prefix: string): string {
  const temp = createTempDir(prefix)
  cleanups.push(temp.cleanup)
  return temp.path
}

/** 시험이 저장소를 꾸밀 때 쓰는 git(고립된 설정). 수집이 부르는 git 과는 다른 길입니다 */
function rawGit(cwd: string, args: string[]): string {
  // 빈 설정 파일은 저장소 밖(따로 만든 임시 폴더)에 둡니다. 저장소 옆에 두면 바깥 저장소의 목록에 섞입니다.
  sideDir ??= tempDir('ragdb-ingest-gitside-')
  const empty = join(sideDir, 'empty.gitconfig')
  if (!existsSync(empty)) writeFileSync(empty, '')
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: empty,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: '도서관 시험',
      GIT_AUTHOR_EMAIL: 'dev@library.example',
      GIT_AUTHOR_DATE: GIT_FIXTURE_DATE,
      GIT_COMMITTER_NAME: '도서관 시험',
      GIT_COMMITTER_EMAIL: 'dev@library.example',
      GIT_COMMITTER_DATE: GIT_FIXTURE_DATE,
    },
  })
  if (result.error !== undefined || result.status !== 0) throw new Error(`git ${args.join(' ')} 실패: ${result.error?.message ?? result.stderr}`)
  return result.stdout
}

interface Ingested {
  source: RegisteredSource
  scanned: ScanResult
  receipt: IngestReceipt
}

async function ingestAll(service: IngestService, path: string, register: Partial<RegisterSourceInput> = {}, options: IngestOptions = {}): Promise<Ingested> {
  const source = unwrap(await service.registerSource(t.scope, { path, ...register }))
  const scanned = unwrap(await service.scan(t.scope, source.sourceId, { scopePath: source.scopePath, ...options }))
  for (;;) {
    const received = unwrap(await service.receive(t.scope, scanned.batchId))
    if (received.remaining === 0) break
  }
  return { source, scanned, receipt: unwrap(await service.receipt(t.scope, scanned.batchId)) }
}

function storedBlobs(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else out.push(entry.name)
    }
  }
  walk(t.home.blobsDir)
  return out.sort()
}

async function entriesOf(batchId: BatchId) {
  return t.store.db.selectFrom('batch_entry').selectAll().where('batch_id', '=', batchId).orderBy('path_key').execute()
}

async function revisionOf(path: string) {
  return t.store.db
    .selectFrom('item as i')
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .selectAll('r')
    .select(['i.id as itemId', 'i.repo_id as repoId', 'i.display_path as displayPath'])
    .where('i.display_path', '=', path)
    .executeTakeFirstOrThrow()
}

function summary(counts: IngestReceipt['counts']) {
  return { scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }
}

describe('git 호출 규칙', () => {
  it('core.fsmonitor 에 스크립트를 건 저장소를 미리보기·훑기·받기 해도 그 스크립트가 실행되지 않습니다', async () => {
    const repo = gitRepo({ fsmonitorTrap: true })
    const marker = repo.trapMarker as string
    expect(existsSync(marker)).toBe(false)

    const source = unwrap(await ingest.registerSource(t.scope, { path: repo.root }))
    unwrap(await ingest.preview(t.scope, source.sourceId))
    const { receipt, scanned } = await ingestAll(ingest, repo.root)
    expect(scanned.scanMode).toBe('git')
    expect(receipt.counts.received).toBe(expectedMode('library-loans', 'git').counts.received)
    expect(existsSync(marker)).toBe(false)

    // 함정이 살아 있음을 확인합니다: 같은 명령을 보호 없이 돌리면 스크립트가 실행됩니다.
    repo.git(['ls-files', '-co', '--exclude-standard', '-z'])
    expect(existsSync(marker)).toBe(true)
  })

  it('부분 복제로 표시된 저장소에 객체가 빠져 있어도 저장소 설정의 core.sshCommand 가 실행되지 않습니다(빠진 객체를 받아 오지 않음)', async () => {
    const repo = gitRepo({ promisorTrap: true })
    const marker = repo.trapMarker as string
    expect(existsSync(marker)).toBe(false)

    const source = unwrap(await ingest.registerSource(t.scope, { path: repo.root }))
    unwrap(await ingest.preview(t.scope, source.sourceId))
    const { receipt, scanned } = await ingestAll(ingest, repo.root)
    expect(scanned.scanMode).toBe('git')
    expect(receipt.counts.received).toBe(expectedMode('library-loans', 'git').counts.received)
    expect(existsSync(marker)).toBe(false)
    // 커밋의 나무 객체를 읽지 못했으므로 '커밋으로 되살릴 수 있음'이라고 적지 않습니다.
    expect(await revisionOf('docs/연체료 정책.md')).toMatchObject({ git_tracked: 1, git_commit: null, git_path: null, recoverable: 0 })

    // 함정이 살아 있음을 확인합니다: 같은 명령을 보호 없이 돌리면 git 이 빠진 객체를 받아 오려고 스크립트를 실행합니다.
    // 스크립트는 표시만 남기고 실패로 끝나므로 네트워크에는 닿지 않습니다.
    expect(() => repo.git(['ls-tree', '-r', '-z', 'HEAD'])).toThrow()
    expect(existsSync(marker)).toBe(true)
  })

  it('모든 호출에 보호 인자가 붙고, 읽기 명령만 부릅니다', async () => {
    const repo = gitRepo()
    await ingestAll(ingest, repo.root)
    const calls = ingest.gitCalls()
    expect(calls.length).toBeGreaterThan(0)
    const hooksArg = calls[0]?.find((arg) => arg.startsWith('core.hooksPath=')) ?? ''
    const hooksDir = hooksArg.slice('core.hooksPath='.length)
    expect(existsSync(hooksDir)).toBe(true)
    expect(readdirSync(hooksDir)).toEqual([])
    const guard = guardArgs(hooksDir)
    const seen = new Set<string>()
    for (const call of calls) {
      expect(call.slice(0, guard.length)).toEqual(guard)
      expect(call.join(' ')).toContain('-c core.fsmonitor=false')
      expect(call.join(' ')).toContain('-c core.untrackedCache=false')
      // 밖으로 나가는 길과 저장소가 정한 연결·자격 명령을 막는 인자
      expect(call.join(' ')).toContain('-c protocol.allow=never')
      for (const emptied of ['core.sshCommand=', 'core.gitProxy=', 'core.askPass=', 'credential.helper=']) expect([emptied, call.includes(emptied)]).toEqual([emptied, true])
      const command = call.slice(guard.length).join(' ')
      expect(READ_COMMANDS).toContain(command)
      seen.add(command)
    }
    // 읽기 명령을 실제로 씁니다.
    for (const command of ['ls-files -co --exclude-standard -z', 'ls-files -s -z', 'rev-parse HEAD', 'rev-parse --abbrev-ref HEAD', 'config --get remote.origin.url', 'log -1 --format=%ct']) {
      expect([command, seen.has(command)]).toEqual([command, true])
    }
  })

  it('목록에 없는 명령은 부르지 못합니다(상태를 바꾸는 명령을 쓰지 않음)', () => {
    const runner = createGitRunner({ tmpDir: t.home.tmpDir })
    expect(() => runner.run(t.home.root, 'status --porcelain' as ReadCommand)).toThrow(/허용하지 않는/)
    expect(() => runner.run(t.home.root, 'gc' as ReadCommand)).toThrow(/허용하지 않는/)
    expect(runner.calls).toEqual([])
  })

  it('환경 변수로 잠금과 물음을 끄고, 다른 저장소를 가리키는 변수를 지웁니다', () => {
    const env = guardEnv({ PATH: 'x', GIT_DIR: '/다른/저장소/.git', GIT_WORK_TREE: '/다른', GIT_INDEX_FILE: '/다른/index', GIT_TERMINAL_PROMPT: '1', GIT_ALLOW_PROTOCOL: 'ssh', GIT_NO_LAZY_FETCH: '0' })
    expect(env).toMatchObject({ PATH: 'x', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' })
    // 남아 있으면 -c protocol.allow=never 보다 앞서는 변수
    expect(env.GIT_ALLOW_PROTOCOL).toBeUndefined()
    expect(env.GIT_DIR).toBeUndefined()
    expect(env.GIT_WORK_TREE).toBeUndefined()
    expect(env.GIT_INDEX_FILE).toBeUndefined()
  })

  it('저장소의 상태를 바꾸지 않습니다(색인과 HEAD 가 그대로)', async () => {
    const repo = gitRepo()
    const indexFile = join(repo.root, '.git', 'index')
    const before = { index: readdirSync(join(repo.root, '.git')).sort(), head: repo.git(['rev-parse', 'HEAD']).trim(), status: repo.git(['status', '--porcelain']) }
    const indexBefore = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))', indexFile], { encoding: 'utf8' }).stdout
    await ingestAll(ingest, repo.root)
    const indexAfter = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))', indexFile], { encoding: 'utf8' }).stdout
    expect(indexAfter).toBe(indexBefore)
    expect(readdirSync(join(repo.root, '.git')).sort()).toEqual(before.index)
    expect(repo.git(['rev-parse', 'HEAD']).trim()).toBe(before.head)
    expect(repo.git(['status', '--porcelain'])).toBe(before.status)
  })

  it('한글과 공백이 든 파일 이름을 그대로 받습니다', async () => {
    const repo = gitRepo()
    await ingestAll(ingest, repo.root)
    const files = expectedFixture('library-loans').files
    for (const path of ['docs/연체료 정책.md', 'docs/회원 등급 안내.md', 'legacy/공지 cp949.txt', 'notes/할 일.txt']) {
      const revision = await revisionOf(path)
      expect(revision.displayPath).toBe(path)
      expect(revision.sha256).toBe(files.find((file) => file.path === path)?.sha256)
    }
  })

  it("추적 중인데 지워진 파일은 '받지 않음(목록에 있지만 디스크에 없음)'으로 적습니다", async () => {
    const repo = gitRepo({ deleteTracked: true })
    const variant = loadExpected().gitVariants.deletedTracked
    const { receipt, scanned } = await ingestAll(ingest, repo.root)
    expect(summary(receipt.counts)).toEqual(variant.counts)
    expect(receipt.counts.notReceivedByReason).toEqual({ vanished: 1 })
    const entry = (await entriesOf(scanned.batchId)).find((row) => row.rel_path === GIT_DELETED_TRACKED_PATH)
    expect(entry).toMatchObject({ outcome: variant.outcome, reason: variant.reason, git_tracked: 1, item_id: null })
    expect(await t.store.db.selectFrom('item').select('id').where('display_path', '=', GIT_DELETED_TRACKED_PATH).execute()).toEqual([])
  })

  it('원격 주소를 저장할 때 user:token@ 부분을 지웁니다', async () => {
    const repo = gitRepo()
    const { source, scanned } = await ingestAll(ingest, repo.root)
    const row = await t.store.db.selectFrom('git_repo').selectAll().where('source_id', '=', source.sourceId).executeTakeFirstOrThrow()
    expect(row.remote_url).toBe(GIT_FIXTURE_REMOTE_CLEAN)
    expect(row.remote_url).not.toContain('EXAMPLEtoken')
    expect(row).toMatchObject({ rel_root: '', rel_root_key: '', name: 'library-loans', branch: repo.branch, head_commit: repo.head, last_commit_at: Date.parse(GIT_FIXTURE_DATE), base_branch: null, depth: null })
    const batch = await t.store.db.selectFrom('batch').selectAll().where('id', '=', scanned.batchId).executeTakeFirstOrThrow()
    expect(batch).toMatchObject({ git_branch: repo.branch, git_head: repo.head, scan_mode: 'git' })
    // 장부 어디에도 토큰이 남지 않습니다.
    const dump = JSON.stringify([await t.store.db.selectFrom('git_repo').selectAll().execute(), await t.store.db.selectFrom('batch').selectAll().execute(), await t.store.db.selectFrom('source').selectAll().execute()])
    expect(dump).not.toContain('EXAMPLEtoken')
  })

  it('원격 주소 정리 규칙', () => {
    expect(sanitizeRemoteUrl('https://reader:EXAMPLEtoken@git.library.example/library/loans.git')).toBe('https://git.library.example/library/loans.git')
    expect(sanitizeRemoteUrl('https://EXAMPLEtoken@git.library.example/library/loans.git')).toBe('https://git.library.example/library/loans.git')
    expect(sanitizeRemoteUrl('ssh://reader:EXAMPLEpass@git.library.example/library/loans.git')).toBe('ssh://git.library.example/library/loans.git')
    expect(sanitizeRemoteUrl('ssh://git@git.library.example/library/loans.git')).toBe('ssh://git@git.library.example/library/loans.git')
    expect(sanitizeRemoteUrl('git@git.library.example:library/loans.git')).toBe('git@git.library.example:library/loans.git')
    expect(sanitizeRemoteUrl('https://git.library.example/library/loans.git\n')).toBe('https://git.library.example/library/loans.git')
    expect(providerOf(null)).toBe('local')
    expect(providerOf('https://github.com/library/loans.git')).toBe('github')
    expect(providerOf('git@gitlab.com:library/loans.git')).toBe('gitlab')
    expect(providerOf('https://git.library.example/library/loans.git')).toBeNull()
  })

  it('색인과 나무 목록을 NUL 단위로 읽습니다(공백·한글 경로)', () => {
    const index = parseIndex(Buffer.from('100644 78981922613b2afb6025042ff6bd878ac1994e85 0\tdocs/연체료 정책.md\x00160000 18bc87d34dcb443017b7a2b252c4fe18f11694b0 0\tvendor lib\x00'))
    expect(index.get('docs/연체료 정책.md')).toEqual({ mode: '100644', blobId: '78981922613b2afb6025042ff6bd878ac1994e85', stage: 0 })
    expect(index.get('vendor lib')?.mode).toBe('160000')
    const tree = parseTree(Buffer.from('100644 blob 78981922613b2afb6025042ff6bd878ac1994e85\tdocs/연체료 정책.md\x00160000 commit 18bc87d34dcb443017b7a2b252c4fe18f11694b0\tvendor lib\x00'))
    expect([...tree.entries()]).toEqual([['docs/연체료 정책.md', '78981922613b2afb6025042ff6bd878ac1994e85']])
  })
})

describe('저장소를 git 목록으로 훑기', () => {
  const expected = expectedMode('library-loans', 'git')

  it('저장소는 종류 code · 기본 보관 방식 위치만 기억으로 등록됩니다', async () => {
    const repo = gitRepo()
    const source = unwrap(await ingest.registerSource(t.scope, { path: repo.root }))
    expect(source).toMatchObject({ created: true, kind: expected.sourceKind, method: 'drop', storage: expected.storage })
  })

  it('훑은 줄이 기대값과 같고 .gitignore 에 걸린 파일은 훑기에 나오지 않습니다(.git 줄도 없음)', async () => {
    const repo = gitRepo()
    const { receipt, scanned } = await ingestAll(ingest, repo.root)
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => ({ path: row.rel_path, pathKey: row.path_key, isDir: row.is_dir === 1, outcome: row.outcome, reason: row.reason }))).toEqual(expected.entries)
    expect(summary(receipt.counts)).toEqual(expected.counts)
    expect(receipt.counts.excludedByReason).toEqual(expected.excludedByReason)
    expect(receipt.counts.scanned).toBe(receipt.counts.received + receipt.counts.alreadyHad + receipt.counts.excluded + receipt.counts.notReceived)

    const ignored = expectedFixture('library-loans').files.filter((file) => file.git === 'ignored').map((file) => file.path)
    expect(ignored.length).toBeGreaterThan(0)
    const scannedPaths = new Set(rows.map((row) => row.rel_path))
    for (const path of ignored) expect([path, scannedPaths.has(path)]).toEqual([path, false])
    expect(rows.some((row) => row.rel_path === '.git' || row.rel_path.startsWith('.git/'))).toBe(false)
  })

  it('추적 중인 build 폴더의 파일은 받고, 추적하지 않는 out 폴더의 파일은 빌드 폴더 규칙으로 제외합니다', async () => {
    const repo = gitRepo()
    const { scanned } = await ingestAll(ingest, repo.root)
    const rows = await entriesOf(scanned.batchId)
    expect(rows.find((row) => row.rel_path === 'build/release-notes.md')).toMatchObject({ outcome: 'received', git_tracked: 1 })
    expect(rows.find((row) => row.rel_path === 'out/report-draft.txt')).toMatchObject({ outcome: 'excluded', reason: 'build-dir', git_tracked: 0, is_dir: 0 })
  })

  it('위치만 기억: 보관소에 복사하지 않고, 판마다 다시 얻는 길(절대 경로, 깨끗하면 커밋 + 저장소 안 경로)을 적습니다', async () => {
    const repo = gitRepo()
    const { receipt, source } = await ingestAll(ingest, repo.root)
    expect(storedBlobs()).toEqual([])
    const blobs = await t.store.db.selectFrom('blob').selectAll().execute()
    expect(blobs).toHaveLength(expected.blobs)
    expect(new Set(blobs.map((blob) => blob.storage))).toEqual(new Set(['referenced']))
    expect(receipt.referenced).toBe(expected.counts.received)
    expect(receipt.blobsCreated).toBe(expected.blobs)

    const clean = await revisionOf('docs/연체료 정책.md')
    expect(clean).toMatchObject({ storage: 'referenced', git_tracked: 1, git_commit: repo.head, git_path: 'docs/연체료 정책.md', recoverable: 1 })
    expect(clean.git_blob_id).toMatch(/^[0-9a-f]{40}$/)
    expect(clean.origin_abs_path).toBe(`${source.rootPath}/docs/연체료 정책.md`)
    expect(clean.repoId).toMatch(/^repo_/)

    // 추적하지 않는 파일: 커밋으로 되살릴 수 없으므로 '되살릴 수 없음' 표시만 둡니다(복사하지 않음).
    const untracked = await revisionOf('notes/할 일.txt')
    expect(untracked).toMatchObject({ storage: 'referenced', git_tracked: 0, git_blob_id: null, git_commit: null, git_path: null, recoverable: 0 })
    expect(untracked.origin_abs_path).toBe(`${source.rootPath}/notes/할 일.txt`)
    expect(receipt.unrecoverable).toBe(1)
  })

  it('고쳐진 추적 파일과, 올려 두기만 하고 커밋하지 않은 파일은 커밋으로 되살릴 수 없다고 적습니다', async () => {
    const repo = gitRepo()
    writeFileSync(join(repo.root, 'README.md'), '# 도서관 대출 관리 시스템\n\n고친 내용: 예약 대기열 안내를 더했습니다.\n')
    writeFileSync(join(repo.root, 'docs', '예약 안내.md'), '# 예약 안내\n\n예약한 책은 3일 동안 보관합니다.\n')
    repo.git(['add', '--', 'docs/예약 안내.md'])
    const { receipt } = await ingestAll(ingest, repo.root)

    expect(await revisionOf('README.md')).toMatchObject({ git_tracked: 1, git_commit: null, git_path: null, recoverable: 0 })
    const staged = await revisionOf('docs/예약 안내.md')
    expect(staged).toMatchObject({ git_tracked: 1, git_commit: null, git_path: null, recoverable: 0 })
    expect(staged.git_blob_id).toMatch(/^[0-9a-f]{40}$/)
    expect(await revisionOf('docs/연체료 정책.md')).toMatchObject({ git_commit: repo.head, recoverable: 1 })
    // 되살릴 수 없는 판: 고친 README, 올려만 둔 파일, 추적하지 않는 notes/할 일.txt
    expect(receipt.unrecoverable).toBe(3)
  })

  it('다시 넣으면 전부 이미 있음이고, 그 사이 커밋된 파일은 같은 판이 되살릴 수 있음으로 바뀝니다', async () => {
    const repo = gitRepo()
    const first = await ingestAll(ingest, repo.root)
    const before = await revisionOf('notes/할 일.txt')
    expect(before.recoverable).toBe(0)

    repo.git(['add', '--', 'notes/할 일.txt'])
    repo.git(['commit', '--quiet', '--no-gpg-sign', '-m', '할 일 메모를 올림'])
    const newHead = repo.git(['rev-parse', 'HEAD']).trim()
    expect(newHead).not.toBe(repo.head)

    t.clock.tick(60_000)
    const second = await ingestAll(ingest, repo.root)
    expect(second.source.sourceId).toBe(first.source.sourceId)
    expect(summary(second.receipt.counts)).toEqual(expected.reingest)
    expect(second.receipt.unrecoverable).toBe(0)
    const after = await revisionOf('notes/할 일.txt')
    expect(after.id).toBe(before.id)
    expect(after).toMatchObject({ git_tracked: 1, git_commit: newHead, git_path: 'notes/할 일.txt', recoverable: 1 })
    // 이미 되살릴 수 있던 판의 커밋은 그대로 둡니다(그 커밋에 그 내용이 들어 있습니다).
    expect(await revisionOf('docs/연체료 정책.md')).toMatchObject({ git_commit: repo.head, recoverable: 1 })
    const repoRow = await t.store.db.selectFrom('git_repo').selectAll().executeTakeFirstOrThrow()
    expect(repoRow.head_commit).toBe(newHead)
    expect(await t.store.db.selectFrom('git_repo').select('id').execute()).toHaveLength(1)
  })

  it('위치만 기억하던 내용이 복사로 들어오면 blob 을 copied 로 올리고 판을 되살릴 수 있음으로 고칩니다', async () => {
    const repo = gitRepo()
    await ingestAll(ingest, repo.root)
    expect(storedBlobs()).toEqual([])

    const copied = await ingestAll(ingest, repo.root, {}, { storage: 'copy' })
    expect(summary(copied.receipt.counts)).toEqual(expected.reingest)
    expect(storedBlobs()).toHaveLength(expected.blobs)
    const blobs = await t.store.db.selectFrom('blob').selectAll().execute()
    expect(new Set(blobs.map((blob) => blob.storage))).toEqual(new Set(['copied']))
    expect(copied.receipt).toMatchObject({ referenced: 0, unrecoverable: 0 })
    expect(await revisionOf('notes/할 일.txt')).toMatchObject({ storage: 'copied', recoverable: 1 })

    // 반대로는 내리지 않습니다: 다시 위치만 기억으로 넣어도 copied 가 남습니다.
    await ingestAll(ingest, repo.root, {}, { storage: 'reference', rehash: true })
    expect(new Set((await t.store.db.selectFrom('blob').select('storage').execute()).map((blob) => blob.storage))).toEqual(new Set(['copied']))
    expect(storedBlobs()).toHaveLength(expected.blobs)
  })

  it('저장소를 나중에 인식해도 자료 ID 가 바뀌지 않습니다(폴더 걷기로 먼저 받은 뒤 git 목록으로)', async () => {
    const repo = gitRepo()
    const walked = await ingestAll(ingest, repo.root, {}, { mode: 'walk' })
    expect(walked.scanned.scanMode).toBe('walk')
    expect((await entriesOf(walked.scanned.batchId)).find((row) => row.rel_path === '.git')).toMatchObject({ is_dir: 1, outcome: 'excluded', reason: 'vcs-dir' })
    const before = new Map((await t.store.db.selectFrom('item').select(['item_key', 'id', 'repo_id']).execute()).map((row) => [row.item_key, row]))
    expect([...before.values()].every((row) => row.repo_id === null)).toBe(true)
    expect(await t.store.db.selectFrom('git_repo').select('id').execute()).toEqual([])

    const listed = await ingestAll(ingest, repo.root)
    expect(listed.scanned.scanMode).toBe('git')
    const after = await t.store.db.selectFrom('item').select(['item_key', 'id', 'repo_id']).execute()
    for (const row of after) {
      const was = before.get(row.item_key)
      if (was !== undefined) expect([row.item_key, row.id]).toEqual([row.item_key, was.id])
    }
    const repoRow = await t.store.db.selectFrom('git_repo').select('id').executeTakeFirstOrThrow()
    expect(after.find((row) => row.item_key === 'readme.md')?.repo_id).toBe(repoRow.id)
  })
})

describe('git 의 목록이 수집 경로 밖을 가리켜도 밖의 파일을 받지 않습니다', () => {
  const SECRET_TEXT = '바깥 비밀 문서: 금고열쇠위치 지하서고\n'

  /** 저장소 하나와 그 옆의 바깥 폴더(받으면 안 되는 파일)를 만듭니다 */
  function repoWithOutside(): { base: string; repo: string; outside: string } {
    const base = tempDir('ragdb-ingest-escape-')
    const repo = join(base, 'loans')
    const outside = join(base, 'outside')
    mkdirSync(repo, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret-outside.txt'), SECRET_TEXT)
    rawGit(repo, ['init', '--quiet', '--initial-branch=main'])
    writeFileSync(join(repo, '대출 안내.md'), '# 대출 안내\n\n대출 기간은 14일입니다.\n')
    rawGit(repo, ['add', '--', '대출 안내.md'])
    rawGit(repo, ['commit', '--quiet', '--no-gpg-sign', '-m', '첫 커밋'])
    return { base, repo, outside }
  }

  async function outsideLeaks(): Promise<unknown[]> {
    const secretSha = createHash('sha256').update(SECRET_TEXT).digest('hex')
    return [
      await t.store.db.selectFrom('item_revision').select(['id', 'origin_abs_path']).where('sha256', '=', secretSha).execute(),
      await t.store.db.selectFrom('blob').select('sha256').where('sha256', '=', secretSha).execute(),
      await t.store.db.selectFrom('item').select('display_path').where('display_path', 'like', '%secret-outside%').execute(),
    ].flat()
  }

  it('경로 검사: 밖을 가리킬 수 있는 모양은 받지 않습니다', () => {
    expect(safeRelParts('docs/연체료 정책.md')).toEqual(['docs', '연체료 정책.md'])
    expect(safeRelParts('..foo/.bar/a..b')).toEqual(['..foo', '.bar', 'a..b'])
    for (const bad of ['', '../x', 'a/../x', 'a/./x', './x', '/x', 'a//x', 'a/', 'a\\x', '..\\x', 'a\0b']) expect([bad, safeRelParts(bad)]).toEqual([bad, null])
    if (process.platform === 'win32') for (const bad of ['C:/x', 'c:x', 'a/b:stream']) expect([bad, safeRelParts(bad)]).toEqual([bad, null])
    const root = tempDir('ragdb-ingest-safe-')
    expect(resolveInside(root, 'docs/a.md')).toBe(join(root, 'docs', 'a.md'))
    expect(resolveInside(root, '../outside/a.md')).toBeNull()
    expect(resolveInside(root, 'docs/../../outside/a.md')).toBeNull()
  })

  it("색인(.git/index)에 '../' 가 든 경로가 있어도 저장소 밖의 파일을 받지 않습니다", async () => {
    const { repo } = repoWithOutside()
    // git 은 '../' 가 든 경로를 올려 주지 않으므로, 길이가 같은 다른 이름으로 올린 뒤 색인 파일의 글자를 바꿉니다.
    const placeholder = '--/outside/secret-outside.txt'
    const escaped = '../outside/secret-outside.txt'
    mkdirSync(join(repo, '--', 'outside'), { recursive: true })
    writeFileSync(join(repo, '--', 'outside', 'secret-outside.txt'), SECRET_TEXT)
    rawGit(repo, ['add', '--', placeholder])
    rmSync(join(repo, '--'), { recursive: true, force: true })
    const indexFile = join(repo, '.git', 'index')
    const data = readFileSync(indexFile)
    const body = Buffer.from(data.subarray(0, data.length - 20))
    const at = body.indexOf(Buffer.from(placeholder))
    expect(at).toBeGreaterThan(0)
    Buffer.from(escaped).copy(body, at)
    writeFileSync(indexFile, Buffer.concat([body, createHash('sha1').update(body).digest()]))
    // 바꾼 색인을 git 이 그대로 읽는지 확인합니다(함정이 살아 있음).
    expect(rawGit(repo, ['ls-files', '-z']).split('\0')).toContain(escaped)

    const { scanned, receipt } = await ingestAll(ingest, repo)
    expect(scanned.scanMode).toBe('git')
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => [row.rel_path, row.outcome, row.reason])).toEqual([
      [escaped, 'not_received', 'unreadable'],
      ['대출 안내.md', 'received', null],
    ])
    expect(receipt.counts).toMatchObject({ scanned: 2, received: 1, notReceived: 1 })
    expect(await outsideLeaks()).toEqual([])
  })

  it("장부의 줄에 '../' 가 든 경로가 적혀 있어도 받기가 그 파일을 읽지 않습니다", async () => {
    const { repo } = repoWithOutside()
    const source = unwrap(await ingest.registerSource(t.scope, { path: repo }))
    const scanned = unwrap(await ingest.scan(t.scope, source.sourceId, {}))
    // 훑은 뒤 받기 전에 줄의 경로가 바뀐 경우를 흉내 냅니다(장부의 값을 그대로 믿지 않는지).
    await t.store.db.updateTable('batch_entry').set({ rel_path: '../outside/secret-outside.txt' }).where('batch_id', '=', scanned.batchId).where('rel_path', '=', '대출 안내.md').execute()
    for (;;) if (unwrap(await ingest.receive(t.scope, scanned.batchId)).remaining === 0) break
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => [row.outcome, row.reason, row.item_id])).toEqual([['not_received', 'unreadable', null]])
    expect(await outsideLeaks()).toEqual([])
    expect(await t.store.db.selectFrom('item').select('id').execute()).toEqual([])
  })

  it('저장소 안의 정션(링크 폴더)은 git 방식에서도 따라가지 않습니다', async () => {
    const { repo, outside } = repoWithOutside()
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', '반납 안내.md'), '# 반납 안내\n')
    makeJunction(outside, join(repo, 'link-out'))
    makeJunction(outside, join(repo, 'docs', '바깥'))

    const { scanned, receipt } = await ingestAll(ingest, repo)
    expect(scanned.scanMode).toBe('git')
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => [row.rel_path, row.is_dir, row.outcome, row.reason])).toEqual([
      ['docs/바깥', 1, 'not_received', 'link'],
      ['docs/반납 안내.md', 0, 'received', null],
      ['link-out', 1, 'not_received', 'link'],
      ['대출 안내.md', 0, 'received', null],
    ])
    expect(receipt.counts.notReceivedByReason).toEqual({ link: 2 })
    expect(await outsideLeaks()).toEqual([])
    // 정션을 지울 때 가리키는 폴더의 내용이 지워지지 않게 정션부터 풉니다.
    rmSync(join(repo, 'link-out'), { recursive: false, force: true })
    rmSync(join(repo, 'docs', '바깥'), { recursive: false, force: true })
  })
})

describe('git 이 실패하면 폴더 걷기로 물러섭니다', () => {
  it('git 실행 파일이 없으면 폴더 걷기로 받고, 물러선 까닭을 묶음에 적습니다', async () => {
    const repo = gitRepo()
    const noGit = createIngest({ store: t.store, blobStore, clock: t.clock, ids: t.ids, gitBinary: 'ragdb-git-not-installed' })
    const { scanned, receipt } = await ingestAll(noGit, repo.root)
    expect(scanned.scanMode).toBe('walk')
    expect(scanned.repos).toBe(0)
    const rows = await entriesOf(scanned.batchId)
    expect(rows.find((row) => row.rel_path === '.git')).toMatchObject({ is_dir: 1, outcome: 'excluded', reason: 'vcs-dir' })
    expect(rows.some((row) => row.rel_path.startsWith('.git/'))).toBe(false)
    expect(receipt.counts.received).toBeGreaterThan(0)
    expect(receipt.counts.scanned).toBe(receipt.counts.received + receipt.counts.alreadyHad + receipt.counts.excluded + receipt.counts.notReceived)
    const batch = await t.store.db.selectFrom('batch').select('options_json').where('id', '=', scanned.batchId).executeTakeFirstOrThrow()
    const options = JSON.parse(batch.options_json ?? '{}') as { fallbacks: Array<{ relRoot: string; reason: string }> }
    expect(options.fallbacks).toHaveLength(1)
    expect(options.fallbacks[0]?.relRoot).toBe('')
  })

  it('깨진 저장소(.git 이 저장소가 아님)도 폴더 걷기로 받습니다', async () => {
    const dir = join(tempDir('ragdb-ingest-broken-'), 'broken-repo')
    mkdirSync(join(dir, '.git'), { recursive: true })
    writeFileSync(join(dir, '.git', 'HEAD'), '저장소가 아닙니다\n')
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs', '대출 안내.md'), '# 대출 안내\n\n대출 기간은 14일입니다.\n')
    const { scanned, receipt } = await ingestAll(ingest, dir)
    expect(scanned.scanMode).toBe('walk')
    expect(receipt.counts).toMatchObject({ scanned: 2, received: 1, excluded: 1 })
    expect(receipt.counts.excludedByReason).toEqual({ 'vcs-dir': 1 })
  })

  /** 대출 창구 저장소(지어낸 것): .git 은 있지만 git 이 읽지 못합니다. 안에 하위 저장소 하나 */
  function brokenLoanDesk(): string {
    const parent = tempDir('ragdb-ingest-walked-')
    const dir = join(parent, 'loan-desk')
    const put = (rel: string, text: string): void => {
      const abs = join(dir, ...rel.split('/'))
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, text)
    }
    put('.git/HEAD', '저장소가 아닙니다\n')
    put('__tests__/a.yaml', 'overdue: true\n')
    put('base/b.py', 'LOAN_DAYS = 14\n')
    put('docs/overdue-policy.md', '# 연체료 정책\n\n하루 100원입니다.\n')
    put('.editorconfig', 'root = true\n')
    put('tsconfig.json', '{ "compilerOptions": { "strict": true } }\n')
    put('tools/label-printer/.git/HEAD', '저장소가 아닙니다\n')
    put('tools/label-printer/print.py', 'print("청구기호 라벨")\n')
    return parent
  }

  it('git 이 물러서도 .git 이 있던 폴더는 저장소로 적습니다(하위 저장소는 가장 가까운 것). 파일은 직접 읽어 받습니다', async () => {
    const parent = brokenLoanDesk()
    const { source, scanned, receipt } = await ingestAll(ingest, parent)
    // 훑는 방식과 git 목록으로 읽은 저장소 수는 전과 같습니다.
    expect(scanned).toMatchObject({ scanMode: 'walk', repos: 0 })
    expect(receipt.counts).toMatchObject({ received: 6, notReceived: 0 })

    const repos = await t.store.db.selectFrom('git_repo').selectAll().where('source_id', '=', source.sourceId).orderBy('rel_root_key').execute()
    expect(repos.map((repo) => [repo.rel_root, repo.name, repo.branch, repo.head_commit, repo.remote_url])).toEqual([
      ['loan-desk', 'loan-desk', null, null, null],
      ['loan-desk/tools/label-printer', 'label-printer', null, null, null],
    ])
    const items = await t.store.db.selectFrom('item').select(['display_path', 'repo_id']).orderBy('display_path').execute()
    expect(items.map((row) => [row.display_path, row.repo_id])).toEqual([
      ['loan-desk/.editorconfig', repos[0]?.id],
      ['loan-desk/__tests__/a.yaml', repos[0]?.id],
      ['loan-desk/base/b.py', repos[0]?.id],
      ['loan-desk/docs/overdue-policy.md', repos[0]?.id],
      ['loan-desk/tools/label-printer/print.py', repos[1]?.id],
      ['loan-desk/tsconfig.json', repos[0]?.id],
    ])
    // git 으로 되살릴 길이 없으므로 '위치만 기억'으로 낮추지 않습니다(묶음의 보관 방식 그대로).
    const revisions = await t.store.db.selectFrom('item_revision').select(['storage', 'recoverable', 'git_tracked', 'git_commit']).execute()
    expect(new Set(revisions.map((row) => JSON.stringify(row)))).toEqual(new Set([JSON.stringify({ storage: 'copied', recoverable: 1, git_tracked: null, git_commit: null })]))
    // 이 저장소들에는 읽기 명령조차 한 번(목록)씩만 시도했습니다 — 물러선 뒤 git 을 더 부르지 않습니다.
    expect(ingest.gitCalls().length).toBe(2)

    // 다시 받아도 같은 저장소 줄을 쓰고, 달라진 것이 없으면 다시 읽지 않습니다.
    const again = await ingestAll(ingest, parent)
    expect(again.receipt.counts).toMatchObject({ received: 0, alreadyHad: 6 })
    expect(await t.store.db.selectFrom('git_repo').select('id').execute()).toHaveLength(2)
  })

  it('폴더 걷기로 이미 받은 자료는 .git 줄을 근거로 저장소 표시를 메웁니다(두 번 불러도 같은 결과)', async () => {
    const parent = brokenLoanDesk()
    writeFileSync(join(parent, '메모.md'), '반납함 점검\n')
    const { source } = await ingestAll(ingest, parent, {}, { mode: 'walk' })
    expect((await t.store.db.selectFrom('item').select('repo_id').execute()).every((row) => row.repo_id === null)).toBe(true)

    const deps = { store: t.store, clock: t.clock, ids: t.ids }
    expect(await adoptWalkedRepos(deps, t.scope)).toEqual({ repos: 2, items: 6 })
    const repos = await t.store.db.selectFrom('git_repo').select(['id', 'rel_root', 'name']).where('source_id', '=', source.sourceId).orderBy('rel_root_key').execute()
    expect(repos.map((repo) => [repo.rel_root, repo.name])).toEqual([
      ['loan-desk', 'loan-desk'],
      ['loan-desk/tools/label-printer', 'label-printer'],
    ])
    const items = new Map((await t.store.db.selectFrom('item').select(['display_path', 'repo_id']).execute()).map((row) => [row.display_path, row.repo_id]))
    expect(items.get('loan-desk/base/b.py')).toBe(repos[0]?.id)
    expect(items.get('loan-desk/tools/label-printer/print.py')).toBe(repos[1]?.id)
    // 저장소 밖의 파일은 그대로
    expect(items.get('메모.md')).toBeNull()

    expect(await adoptWalkedRepos(deps, t.scope)).toEqual({ repos: 0, items: 0 })
  })

  it('git 으로 읽어 둔 저장소가 다음 훑기에서 걸어서 들어와도 가지·커밋·원격 주소를 지우지 않습니다', async () => {
    const repo = gitRepo()
    const first = await ingestAll(ingest, repo.root)
    expect(first.scanned.scanMode).toBe('git')
    const before = await t.store.db.selectFrom('git_repo').select(['id', 'branch', 'head_commit', 'remote_url', 'last_commit_at']).execute()
    expect(before).toHaveLength(1)
    expect(before[0]?.branch).not.toBeNull()
    expect(before[0]?.head_commit).not.toBeNull()

    // 다음 훑기에서는 git 을 쓰지 못합니다(폴더 걷기로 물러섬).
    const noGit = createIngest({ store: t.store, blobStore, clock: t.clock, ids: t.ids, gitBinary: 'ragdb-git-not-installed' })
    const scanned = unwrap(await noGit.scan(t.scope, first.source.sourceId, { scopePath: first.source.scopePath }))
    expect(scanned.scanMode).toBe('walk')
    expect(await t.store.db.selectFrom('git_repo').select(['id', 'branch', 'head_commit', 'remote_url', 'last_commit_at']).execute()).toEqual(before)
  })

  it('.git 줄 찾기는 묶음의 색인을 탑니다(batch_entry 를 통째로 훑지 않음)', async () => {
    const parent = brokenLoanDesk()
    const { scanned } = await ingestAll(ingest, parent, {}, { mode: 'walk' })
    const query = vcsMarkQuery(t.store.db, [scanned.batchId]).compile()
    expect((await t.store.db.executeQuery(query)).rows.map((row) => row.path_key).sort()).toEqual(['loan-desk/.git', 'loan-desk/tools/label-printer/.git'])
    const plan = await t.store.db.executeQuery<{ detail: string }>(CompiledQuery.raw(`explain query plan ${query.sql}`, [...query.parameters]))
    const details = plan.rows.map((row) => row.detail).join(' | ')
    expect(details).toContain('batch_entry_outcome')
    expect(details).not.toMatch(/SCAN batch_entry/)
  })

  it('git 방식을 직접 골랐는데 쓸 수 없으면 실패로 돌려줍니다(묶음을 만들지 않음)', async () => {
    const dir = tempDir('ragdb-ingest-nogit-')
    writeFileSync(join(dir, '메모.md'), '반납함 점검\n')
    const source = unwrap(await ingest.registerSource(t.scope, { path: dir }))
    const scanned = await ingest.scan(t.scope, source.sourceId, { mode: 'git' })
    expect(scanned.status === 'failed' && scanned.error.kind).toBe('external')
    expect(await t.store.db.selectFrom('batch').select('id').execute()).toEqual([])
  })
})

describe('저장소 여러 개가 든 부모 폴더', () => {
  it('걷다가 만난 .git 은 저장소로 등록하고 그 안은 그 저장소의 git 목록으로 훑습니다', async () => {
    const parent = createParentFolderFixture()
    cleanups.push(parent.cleanup)
    const { source, scanned, receipt } = await ingestAll(ingest, parent.root)
    expect(source).toMatchObject({ kind: 'folder', storage: 'copied' })
    expect(scanned).toMatchObject({ scanMode: 'mixed', repos: 2 })

    const repos = await t.store.db.selectFrom('git_repo').selectAll().where('source_id', '=', source.sourceId).orderBy('rel_root_key').execute()
    expect(repos.map((repo) => ({ relRoot: repo.rel_root, head: repo.head_commit, name: repo.name }))).toEqual([
      { relRoot: 'repos/library-loans', head: parent.repos[0]?.head, name: 'library-loans' },
      { relRoot: 'repos/tools', head: parent.repos[1]?.head, name: 'tools' },
    ])

    // 저장소 안의 줄은 그 저장소의 git 목록과 같습니다(경로 앞에 저장소의 자리가 붙음).
    const rows = await entriesOf(scanned.batchId)
    const expectedGit = expectedMode('library-loans', 'git')
    const inLoans = rows.filter((row) => row.rel_path.startsWith('repos/library-loans/'))
    expect(inLoans.map((row) => ({ path: row.rel_path.slice('repos/library-loans/'.length), outcome: row.outcome, reason: row.reason }))).toEqual(
      expectedGit.entries.map((entry) => ({ path: entry.path, outcome: entry.outcome, reason: entry.reason })),
    )
    expect(new Set(inLoans.map((row) => row.repo_id))).toEqual(new Set([repos[0]?.id]))
    expect(rows.some((row) => row.rel_path.endsWith('/.git') || row.rel_path.includes('/.git/'))).toBe(false)
    expect(rows.filter((row) => row.rel_path.startsWith('repos/tools/')).map((row) => [row.rel_path, row.outcome, row.git_tracked])).toEqual([
      ['repos/tools/check_return_box.py', 'received', 1],
      ['repos/tools/README.md', 'received', 1],
    ])
    expect(receipt.counts.scanned).toBe(receipt.counts.received + receipt.counts.alreadyHad + receipt.counts.excluded + receipt.counts.notReceived)

    // 자료에는 저장소가 적히고, 저장소 밖의 파일은 비어 있습니다. 가지와 커밋은 저장소별로 git_repo 에 있습니다.
    const loanItem = await revisionOf('repos/library-loans/docs/연체료 정책.md')
    expect(loanItem).toMatchObject({ repoId: repos[0]?.id, git_commit: parent.repos[0]?.head, git_path: 'docs/연체료 정책.md' })
    const plain = await revisionOf('library-docs/메모/반납 안내.md')
    expect(plain).toMatchObject({ repoId: null, git_tracked: null, git_commit: null })
    const batch = await t.store.db.selectFrom('batch').selectAll().where('id', '=', scanned.batchId).executeTakeFirstOrThrow()
    expect(batch).toMatchObject({ git_branch: null, git_head: null, scan_mode: 'mixed' })
  })

  it('보관 방식을 고르지 않으면 저장소 안의 파일은 위치만 기억하고 저장소 밖의 파일은 복사합니다', async () => {
    const parent = createParentFolderFixture()
    cleanups.push(parent.cleanup)
    await ingestAll(ingest, parent.root)
    expect(await revisionOf('repos/library-loans/README.md')).toMatchObject({ storage: 'referenced', recoverable: 1 })
    expect(await revisionOf('repos/tools/README.md')).toMatchObject({ storage: 'referenced', recoverable: 1 })
    const plain = await revisionOf('library-docs/메모/반납 안내.md')
    expect(plain).toMatchObject({ storage: 'copied', recoverable: 1, origin_abs_path: null })
    expect(unwrap(await blobStore.has(t.scope, plain.sha256))).toBe(true)
    const referenced = await revisionOf('repos/tools/check_return_box.py')
    expect(unwrap(await blobStore.has(t.scope, referenced.sha256))).toBe(false)
  })

  it('복사를 직접 고르면 저장소 안의 파일도 복사합니다', async () => {
    const parent = createParentFolderFixture()
    cleanups.push(parent.cleanup)
    const { receipt } = await ingestAll(ingest, parent.root, {}, { storage: 'copy' })
    expect(receipt.referenced).toBe(0)
    const copied = await revisionOf('repos/tools/check_return_box.py')
    expect(copied).toMatchObject({ storage: 'copied', recoverable: 1 })
    expect(unwrap(await blobStore.has(t.scope, copied.sha256))).toBe(true)
  })

  it('하위 모듈(gitlink)은 받지 않고, 저장소 안의 다른 저장소는 따로 등록해 그 목록으로 훑습니다', async () => {
    const base = tempDir('ragdb-ingest-nested-')
    const outer = join(base, 'outer')
    const inner = join(outer, 'tools', 'inner')
    mkdirSync(inner, { recursive: true })
    rawGit(outer, ['init', '--quiet', '--initial-branch=main'])
    writeFileSync(join(outer, '대출 안내.md'), '# 대출 안내\n')
    rawGit(outer, ['add', '--', '대출 안내.md'])
    rawGit(outer, ['commit', '--quiet', '--no-gpg-sign', '-m', '바깥 저장소'])
    rawGit(inner, ['init', '--quiet', '--initial-branch=main'])
    writeFileSync(join(inner, '반납함 점검.md'), '# 반납함 점검\n')
    writeFileSync(join(inner, '메모.txt'), '추적하지 않는 메모\n')
    rawGit(inner, ['add', '--', '반납함 점검.md'])
    rawGit(inner, ['commit', '--quiet', '--no-gpg-sign', '-m', '안쪽 저장소'])
    const innerHead = rawGit(inner, ['rev-parse', 'HEAD']).trim()
    // 하위 모듈 줄(gitlink)을 색인에 직접 넣습니다. 디스크에는 빈 폴더만 있습니다.
    rawGit(outer, ['update-index', '--add', '--cacheinfo', `160000,${innerHead},libs/shared`])
    mkdirSync(join(outer, 'libs', 'shared'), { recursive: true })

    const { scanned, receipt } = await ingestAll(ingest, outer)
    expect(scanned).toMatchObject({ scanMode: 'git', repos: 2 })
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => [row.rel_path, row.is_dir, row.outcome, row.reason, row.git_tracked])).toEqual([
      ['libs/shared', 1, 'not_received', 'submodule', 1],
      ['tools/inner/메모.txt', 0, 'received', null, 0],
      ['tools/inner/반납함 점검.md', 0, 'received', null, 1],
      ['대출 안내.md', 0, 'received', null, 1],
    ])
    expect(receipt.counts.notReceivedByReason).toEqual({ submodule: 1 })
    const repos = await t.store.db.selectFrom('git_repo').select(['rel_root', 'head_commit']).orderBy('rel_root_key').execute()
    expect(repos).toEqual([
      { rel_root: '', head_commit: rawGit(outer, ['rev-parse', 'HEAD']).trim() },
      { rel_root: 'tools/inner', head_commit: innerHead },
    ])
    expect(await revisionOf('tools/inner/반납함 점검.md')).toMatchObject({ git_commit: innerHead, git_path: '반납함 점검.md', recoverable: 1 })
  })

  it('긴 경로(260자 초과)가 든 저장소도 git 목록으로 받습니다', async () => {
    const base = tempDir('ragdb-ingest-longrepo-')
    const root = join(base, 'long-repo')
    const parts = ['긴 경로']
    for (let depth = 1; depth <= 9; depth += 1) parts.push(`${String(depth).padStart(2, '0')}-도서관-대출-관리-시스템-운영-자료-보관-폴더-깊이-${depth}`)
    const relDir = parts.join('/')
    mkdirSync(join(root, ...parts), { recursive: true })
    writeFileSync(join(root, ...parts, '연체료 계산 예시.txt'), '3일 늦으면 300원입니다.\n')
    const relPath = `${relDir}/연체료 계산 예시.txt`
    expect(relPath.length).toBeGreaterThan(260)
    rawGit(root, ['init', '--quiet', '--initial-branch=main'])
    rawGit(root, ['add', '--', relPath])
    rawGit(root, ['commit', '--quiet', '--no-gpg-sign', '-m', '긴 경로'])

    const { scanned, receipt } = await ingestAll(ingest, root)
    expect(scanned.scanMode).toBe('git')
    expect(receipt.counts).toMatchObject({ scanned: 1, received: 1, notReceived: 0 })
    expect(await revisionOf(relPath)).toMatchObject({ git_tracked: 1, recoverable: 1 })
    rmSync(root, { recursive: true, force: true })
  })
})
