/**
 * 끝에서 끝까지(명령줄 도구): 넣기 → 받기 → 읽기 → 색인 → 목록 → 검색.
 *
 * 명령줄 도구를 프로세스 안에서 부릅니다(runCli). 일꾼 스레드는 실제로 뜹니다. 포트를 열지 않습니다.
 * 데이터 폴더와 고쳐 쓰는 시험 자료는 운영체제 임시 폴더에 만들고 끝나면 지웁니다.
 */
import { existsSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXIT, runCli, type CliIo } from '@ragdb/cli'
import { openStore } from '@ragdb/store'
import {
  createGitRepoFixture,
  createParentFolderFixture,
  createTempDir,
  createTempHome,
  expectedFixture,
  expectedMode,
  fixturePath,
  fixtureSpec,
  hasGit,
  loadExpected,
  writeFixtureTree,
  type FixtureName,
  type ScanModeName,
  type TempDir,
  type TempHome,
} from '@ragdb/testkit'

let temp: TempHome
let out: string[]
let err: string[]
let io: CliIo
const cleanups: Array<() => void> = []

beforeEach(async () => {
  temp = await createTempHome('ragdb-e2e-')
  out = []
  err = []
  io = { env: temp.env, out: (line) => out.push(line), err: (line) => err.push(line) }
  expect(await runCli(['init'], io)).toBe(EXIT.ok)
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  await temp.cleanup()
})

/** 막힘(끝 번호 3)이면 '아직 구현되지 않음'이라는 까닭으로 시험을 떨어뜨립니다 */
function expectDone(code: number, step: string): void {
  if (code === EXIT.blocked) throw new Error(`${step}: ${err.join(' / ')}`)
  expect([step, code, err.join(' / ')]).toEqual([step, EXIT.ok, ''])
}

/** 명령 하나를 돌리고 그 명령이 적은 줄만 돌려줍니다 */
async function cli(...argv: string[]): Promise<string> {
  out.length = 0
  expectDone(await runCli(argv, io), argv.join(' '))
  return out.join('\n')
}

function receiptLine(counts: { scanned: number; received: number; alreadyHad: number; excluded: number; notReceived: number }): string {
  return `훑음 ${counts.scanned} = 받음 ${counts.received} + 이미 있음 ${counts.alreadyHad} + 제외 ${counts.excluded} + 받지 않음 ${counts.notReceived}`
}

/** 보관소(blobs)에 든 원본 파일 수 */
function blobFileCount(): number {
  let count = 0
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else count += 1
    }
  }
  walk(temp.home.blobsDir)
  return count
}

/** `ragdb items` 의 줄을 경로 → 자료 ID 로 읽습니다 */
function itemIdsByPath(listing: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of listing.split('\n')) {
    const match = /^(itm_[0-9a-z]+) {2}\S+ {2}(.+)$/.exec(line)
    if (match !== null) map.set(match[2] as string, match[1] as string)
  }
  return map
}

/** `ragdb search` 의 결과 줄에서 경로만 뽑습니다 */
function hitPaths(listing: string): string[] {
  return listing
    .split('\n')
    .map((line) => /^itm_[0-9a-z]+ {2}(.+)$/.exec(line)?.[1])
    .filter((path): path is string => path !== undefined)
}

async function expectSearchCases(fixture: FixtureName, mode: ScanModeName): Promise<void> {
  const cases = loadExpected().search.filter((one) => one.fixture === fixture && one.mode === mode)
  expect(cases.length).toBeGreaterThan(0)
  for (const search of cases) {
    const paths = hitPaths(await cli('search', search.q, '--limit', '100'))
    for (const path of search.mustHit) expect([search.q, path, paths.includes(path)]).toEqual([search.q, path, true])
    for (const path of search.mustNotHit) expect([search.q, path, paths.includes(path)]).toEqual([search.q, path, false])
  }
}

function tempDir(prefix: string): TempDir {
  const dir = createTempDir(prefix)
  cleanups.push(() => dir.cleanup())
  return dir
}

describe('문서 폴더를 넣고 찾기', () => {
  it('library-docs 를 넣으면 영수증의 칸별 건수가 기대값과 같고, 원본이 보관소에 쌓이고, 목록에 보이고, 본문 낱말로 찾아집니다', async () => {
    const expected = expectedMode('library-docs', 'walk')
    const ingested = await cli('ingest', fixturePath('library-docs'))
    expect(ingested).toContain(receiptLine(expected.afterExpand.counts))
    expect(ingested).toContain('(walk)')

    // 던져 넣은 폴더는 복사: 보관소의 원본 수 = 서로 다른 내용의 수
    expect(blobFileCount()).toBe(expected.afterExpand.blobs)

    // 자료 목록
    const listing = await cli('items', '--limit', '500')
    expect(listing).toContain(`자료 ${expected.afterExpand.items}건`)
    const ids = itemIdsByPath(listing)
    for (const entry of expected.entries.filter((one) => one.outcome === 'received')) expect([entry.path, ids.has(entry.path)]).toEqual([entry.path, true])
    // zip 안의 파일도 자료로 보입니다(흐름의 풀기 걸음).
    for (const path of expected.afterExpand.members) expect([path, ids.has(path)]).toEqual([path, true])
    // 제목·파일 이름·경로 일치(본문 검색이 아님)
    const byName = itemIdsByPath(await cli('items', '--q', '연체료'))
    expect([...byName.keys()].sort()).toEqual(expected.entries.filter((one) => one.outcome === 'received' && one.path.includes('연체료')).map((one) => one.path).sort())

    // 읽기 결과: 글을 읽어 낸 자료 수와 색인에 든 자료 수
    const files = expectedFixture('library-docs').files.filter((file) => ids.has(file.path))
    // zip 에서 꺼낸 파일(글 파일)도 색인에 듭니다.
    expect(ingested).toContain(`색인: 낱말 색인에 든 자료 ${files.filter((file) => file.indexed).length + expected.afterExpand.members.length}`)

    await expectSearchCases('library-docs', 'walk')

    // 묶음이 닫혔고 남은 작업이 없습니다
    const store = await openStore(temp.home)
    try {
      const batches = await store.db.selectFrom('batch').select(['status', 'finished_at']).execute()
      expect(batches.map((batch) => batch.status)).toEqual(['done'])
      expect(batches[0]?.finished_at).not.toBeNull()
      const open = await store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased', 'failed', 'blocked']).execute()
      expect(open).toEqual([])
    } finally {
      await store.close()
    }
  })

  it('같은 폴더를 한 번 더 넣으면 받은 것이 모두 이미 있음으로 가고 원본이 늘지 않습니다', async () => {
    const expected = expectedMode('library-docs', 'walk')
    await cli('ingest', fixturePath('library-docs'))
    const blobs = blobFileCount()
    const again = await cli('ingest', fixturePath('library-docs'))
    expect(again).toContain('(이미 있음)')
    expect(again).toContain(receiptLine(expected.afterExpand.reingest))
    expect(blobFileCount()).toBe(blobs)
    expect(await cli('items', '--limit', '500')).toContain(`자료 ${expected.afterExpand.items}건`)
    await expectSearchCases('library-docs', 'walk')
  })

  it("'비밀 의심' 자료는 목록에는 보이지만 본문 검색에 나오지 않습니다", async () => {
    const expected = expectedMode('library-loans', 'walk')
    const ingested = await cli('ingest', fixturePath('library-loans'))
    expect(ingested).toContain(receiptLine(expected.counts))
    expect(ingested).toContain(`비밀 의심 ${expected.secretSuspects.length}`)
    expect(blobFileCount()).toBe(expected.blobs)

    const ids = itemIdsByPath(await cli('items', '--limit', '500'))
    for (const path of expected.secretSuspects) expect([path, ids.has(path)]).toEqual([path, true])
    // config/signing.conf 의 본문에만 있는 낱말
    expect(await cli('search', 'signer')).toContain("'signer' — 0건")
    await expectSearchCases('library-loans', 'walk')

    const store = await openStore(temp.home)
    try {
      const suspects = await store.db.selectFrom('item').select(['display_path', 'current_revision_id']).where('secret_suspect', '=', 1).execute()
      expect(suspects.map((row) => row.display_path)).toEqual(expected.secretSuspects)
      const indexed = await store.db.selectFrom('derivation').select('id').where('kind', '=', 'fts').where('input_key', 'in', suspects.map((row) => row.current_revision_id as string)).execute()
      expect(indexed).toEqual([])
    } finally {
      await store.close()
    }
  })
})

describe('파일을 고친 뒤 다시 넣기', () => {
  it('같은 자료 ID 에 새 판이 생기고, 검색 결과가 새 내용을 따라갑니다', async () => {
    const dir = tempDir('ragdb-e2e-edit-')
    writeFixtureTree(fixtureSpec('library-docs'), dir.path, { only: (path) => path.startsWith('메모/') })
    const first = await cli('ingest', dir.path)
    const received = Number(/받음 (\d+)/.exec(first)?.[1])
    expect(received).toBeGreaterThan(2)
    const before = itemIdsByPath(await cli('items'))
    const target = '메모/반납 안내.md'
    expect(before.has(target)).toBe(true)
    expect(hitPaths(await cli('search', '무인반납기'))).toEqual([])
    expect(hitPaths(await cli('search', '연체료'))).toContain(target)

    // 내용을 바꿉니다: 새 낱말을 넣고 '연체료'를 뺍니다.
    const abs = join(dir.path, ...target.split('/'))
    writeFileSync(abs, '# 반납 안내\n\n- 무인반납기는 1층 로비에 있습니다.\n- 상호대차 도서는 안내 데스크에 반납합니다.\n')
    const later = new Date(statSync(abs).mtimeMs + 60_000)
    utimesSync(abs, later, later)

    const second = await cli('ingest', dir.path)
    expect(second).toContain(`훑음 ${received} = 받음 1 + 이미 있음 ${received - 1} + 제외 0 + 받지 않음 0`)
    const after = itemIdsByPath(await cli('items'))
    expect(after.get(target)).toBe(before.get(target))
    expect(after.size).toBe(before.size)

    expect(hitPaths(await cli('search', '무인반납기'))).toEqual([target])
    expect(hitPaths(await cli('search', '상호대차'))).toEqual([target])
    expect(hitPaths(await cli('search', '연체료'))).not.toContain(target)

    const store = await openStore(temp.home)
    try {
      const revisions = await store.db.selectFrom('item_revision').select(['seq', 'sha256']).where('item_id', '=', before.get(target) as never).orderBy('seq').execute()
      expect(revisions.map((row) => row.seq)).toEqual([1, 2])
      expect(revisions[0]?.sha256).not.toBe(revisions[1]?.sha256)
    } finally {
      await store.close()
    }
  })

  it('파일 하나만 넣으면 부모 폴더 수집 경로에 그 파일만의 범위로 받고, 다른 자료를 사라짐으로 적지 않습니다', async () => {
    const dir = tempDir('ragdb-e2e-one-')
    writeFixtureTree(fixtureSpec('library-docs'), dir.path, { only: (path) => path.startsWith('메모/') })
    const folder = join(dir.path, '메모')
    const first = await cli('ingest', folder)
    const sourceId = /수집 경로 (src_[0-9a-z]+)/.exec(first)?.[1]
    const before = itemIdsByPath(await cli('items'))
    expect(before.size).toBeGreaterThan(2)

    const one = await cli('ingest', join(folder, '반납 안내.md'))
    expect(one).toContain(`수집 경로 ${sourceId} (이미 있음)`)
    expect(one).toContain('훑음 1 = 받음 0 + 이미 있음 1 + 제외 0 + 받지 않음 0')
    expect(one).not.toContain('원본에서 사라짐')
    expect(itemIdsByPath(await cli('items'))).toEqual(before)
    const store = await openStore(temp.home)
    try {
      expect(await store.db.selectFrom('item').select('id').where('vanished_at', 'is not', null).execute()).toEqual([])
    } finally {
      await store.close()
    }
  })
})

describe('낱말 색인을 지우고 다시 만들기', () => {
  it('search.db 를 지운 뒤 ragdb reindex 를 돌리면 같은 검색 결과가 나옵니다', async () => {
    await cli('ingest', fixturePath('library-docs'))
    const terms = ['연체료', '예약', '회원', '반납']
    const before: string[] = []
    for (const term of terms) before.push(await cli('search', term, '--limit', '100'))

    for (const suffix of ['', '-wal', '-shm']) rmSync(`${temp.home.searchDb}${suffix}`, { force: true })
    expect(existsSync(temp.home.searchDb)).toBe(false)
    expect(await cli('search', '연체료')).toContain("'연체료' — 0건")

    const expected = expectedFixture('library-docs').files.filter((file) => file.indexed && expectedMode('library-docs', 'walk').entries.some((entry) => entry.path === file.path && entry.outcome === 'received'))
    // zip 에서 꺼낸 파일(글 파일)도 다시 색인합니다.
    expect(await cli('reindex')).toContain(`단위 ${expected.length + expectedMode('library-docs', 'walk').afterExpand.members.length}개`)
    const after: string[] = []
    for (const term of terms) after.push(await cli('search', term, '--limit', '100'))
    expect(after).toEqual(before)
  })
})

describe.skipIf(!hasGit())('git 저장소 넣기', () => {
  it('저장소는 git 목록으로 훑고 위치만 기억합니다(보관소에 복사하지 않음). 저장소의 설정은 실행되지 않습니다', async () => {
    const repo = createGitRepoFixture({ fsmonitorTrap: true })
    cleanups.push(() => repo.cleanup())
    const expected = expectedMode('library-loans', 'git')

    const ingested = await cli('ingest', repo.root)
    expect(ingested).toContain(receiptLine(expected.counts))
    expect(ingested).toContain('(git')
    expect(ingested).toContain(`위치만 기억 ${expected.counts.received}`)
    expect(blobFileCount()).toBe(0)
    expect(repo.trapMarker !== null && existsSync(repo.trapMarker)).toBe(false)

    expect(await cli('items', '--limit', '500')).toContain(`자료 ${expected.items}건`)
    await expectSearchCases('library-loans', 'git')

    const again = await cli('ingest', repo.root)
    expect(again).toContain(receiptLine(expected.reingest))

    const store = await openStore(temp.home)
    try {
      const repos = await store.db.selectFrom('git_repo').select(['head_commit', 'branch', 'remote_url']).execute()
      expect(repos).toHaveLength(1)
      expect(repos[0]?.head_commit).toBe(repo.head)
      expect(repos[0]?.remote_url ?? '').not.toContain('EXAMPLEtoken')
      const sources = await store.db.selectFrom('source').select(['kind', 'storage_default']).execute()
      expect(sources).toEqual([{ kind: expected.sourceKind, storage_default: expected.storage }])
    } finally {
      await store.close()
    }
  })

  it('저장소 여러 개가 든 부모 폴더: 저장소 안은 위치만 기억, 저장소 밖의 파일만 복사합니다', async () => {
    const parent = createParentFolderFixture()
    cleanups.push(() => parent.cleanup())
    const ingested = await cli('ingest', parent.root)
    expect(ingested).toContain(`저장소 ${parent.repos.length}개`)

    const store = await openStore(temp.home)
    try {
      const repos = await store.db.selectFrom('git_repo').select(['rel_root', 'head_commit']).orderBy('rel_root').execute()
      expect(repos.map((row) => ({ relRoot: row.rel_root, head: row.head_commit }))).toEqual([...parent.repos].sort((a, b) => a.relRoot.localeCompare(b.relRoot)))
      const revisions = await store.db
        .selectFrom('item as i')
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .select(['i.repo_id', 'r.storage', 'r.sha256'])
        .execute()
      const inRepo = revisions.filter((row) => row.repo_id !== null)
      const outside = revisions.filter((row) => row.repo_id === null)
      expect(inRepo.length).toBeGreaterThan(0)
      expect(outside.length).toBeGreaterThan(0)
      expect([...new Set(inRepo.map((row) => row.storage))]).toEqual(['referenced'])
      expect([...new Set(outside.map((row) => row.storage))]).toEqual(['copied'])
      // 보관소에는 저장소 밖 파일의 내용만 있습니다
      expect(blobFileCount()).toBe(new Set(outside.map((row) => row.sha256)).size)
    } finally {
      await store.close()
    }
    // 저장소 안의 코드와 저장소 밖의 메모가 모두 찾아집니다
    expect(hitPaths(await cli('search', 'check_return_box'))).toContain('repos/tools/check_return_box.py')
    expect(hitPaths(await cli('search', 'LoanCancelService', '--limit', '100'))).toContain('repos/library-loans/src/loan/LoanCancelService.ts')
    expect(hitPaths(await cli('search', '반납', '--limit', '100'))).toContain('library-docs/메모/반납 안내.md')
  })
})
