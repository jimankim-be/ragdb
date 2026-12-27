/**
 * 폴더 걷기로 받기(시험 자료 library-docs · library-loans, 기대값은 fixtures/expected.json).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBlobStore } from '@ragdb/blobstore'
import { views, type BatchId } from '@ragdb/contract'
import { entryCountsBalanced } from '@ragdb/contract/views'
import { unwrap, type BlobStore, type IngestOptions, type IngestReceipt, type RegisteredSource, type RegisterSourceInput, type ScanResult } from '@ragdb/core'
import { createTempDir, expectedFixture, expectedMode, fixturePath, fixtureSpec, openTestStore, writeFixtureTree, type TempDir, type TestStore } from '@ragdb/testkit'
import { createIngest, PART, type IngestService } from './index.ts'
import { activityLine } from './ledger.ts'

let t: TestStore
let blobStore: BlobStore
let ingest: IngestService
const temps: TempDir[] = []

beforeEach(async () => {
  t = await openTestStore()
  blobStore = createBlobStore({ home: t.home })
  ingest = createIngest({ store: t.store, blobStore, clock: t.clock, ids: t.ids })
})

afterEach(async () => {
  await t.cleanup()
  for (const temp of temps.splice(0)) temp.cleanup()
})

function tempDir(prefix: string): string {
  const temp = createTempDir(prefix)
  temps.push(temp)
  return temp.path
}

interface Ingested {
  source: RegisteredSource
  scanned: ScanResult
  receipt: IngestReceipt
}

async function ingestAll(service: IngestService, path: string, register: Partial<RegisterSourceInput> = {}, options: IngestOptions = {}, limit?: number): Promise<Ingested> {
  const source = unwrap(await service.registerSource(t.scope, { path, ...register }))
  const scanned = unwrap(await service.scan(t.scope, source.sourceId, { scopePath: source.scopePath, ...options }))
  for (;;) {
    const received = unwrap(await service.receive(t.scope, scanned.batchId, limit === undefined ? undefined : { limit }))
    if (received.remaining === 0) break
  }
  return { source, scanned, receipt: unwrap(await service.receipt(t.scope, scanned.batchId)) }
}

/** 보관소(blobs/<작업 공간>/sha256) 아래의 파일 이름(= 해시) */
function storedBlobs(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else out.push(entry.name)
    }
  }
  walk(join(t.home.blobsDir, t.scope.workspaceId, 'sha256'))
  return out.sort()
}

async function entriesOf(batchId: BatchId) {
  return t.store.db.selectFrom('batch_entry').selectAll().where('batch_id', '=', batchId).orderBy('path_key').execute()
}

/** 지금 판이 같은 blob 을 가리키는 자료가 둘 이상인 묶음(저장하지 않고 계산합니다) */
async function duplicateGroups(): Promise<string[][]> {
  const rows = await t.store.db
    .selectFrom('item as i')
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.display_path as path', 'r.sha256 as sha256'])
    .where('i.workspace_id', '=', t.scope.workspaceId)
    .execute()
  const bySha = new Map<string, string[]>()
  for (const row of rows) bySha.set(row.sha256, [...(bySha.get(row.sha256) ?? []), row.path])
  return [...bySha.values()].filter((paths) => paths.length > 1).map((paths) => paths.sort())
}

async function count(table: 'item' | 'item_revision' | 'blob' | 'batch_entry' | 'project_item' | 'activity'): Promise<number> {
  const row = await t.store.db.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
  return Number(row.n)
}

describe('문서 폴더(library-docs)를 복사 방식으로 받기', () => {
  const expected = expectedMode('library-docs', 'walk')

  it('구현됨으로 표시돼 있습니다', () => {
    expect(PART).toMatchObject({ name: 'ingest', implemented: true })
  })

  it('던져 넣은 폴더는 종류 folder · 기본 보관 방식 복사로 등록됩니다', async () => {
    const source = unwrap(await ingest.registerSource(t.scope, { path: fixturePath('library-docs') }))
    expect(source).toMatchObject({ created: true, kind: expected.sourceKind, method: 'drop', storage: expected.storage, name: 'library-docs', scopePath: null })
  })

  it('보관소(blobs/…/sha256) 아래 파일 수가 기대값의 고유 내용 수와 같고, 파일 이름이 그 내용의 해시입니다', async () => {
    const { receipt } = await ingestAll(ingest, fixturePath('library-docs'))
    const stored = storedBlobs()
    expect(stored).toHaveLength(expected.blobs)
    const receivedPaths = new Set(expected.entries.filter((entry) => entry.outcome === 'received').map((entry) => entry.path))
    const wanted = [...new Set(expectedFixture('library-docs').files.filter((file) => receivedPaths.has(file.path)).map((file) => file.sha256))].sort()
    expect(stored).toEqual(wanted)
    expect(receipt.blobsCreated).toBe(expected.blobs)
    expect(await count('blob')).toBe(expected.blobs)
    // 복사본의 내용이 원본과 같습니다(하나를 골라 바이트로 견줍니다).
    const sample = expectedFixture('library-docs').files.find((file) => file.path === '메모/반납 안내.md')
    if (sample === undefined) throw new Error('시험 자료에 메모/반납 안내.md 가 없습니다')
    const blobFile = unwrap(await blobStore.pathOf(t.scope, sample.sha256))
    expect(readFileSync(blobFile).equals(readFileSync(fixturePath('library-docs', '메모', '반납 안내.md')))).toBe(true)
  })

  it("batch_entry 의 합이 '훑음 = 받음 + 이미 있음 + 제외 + 받지 않음'을 만족하고 칸별·사유별 건수가 기대값과 같습니다", async () => {
    const { receipt, scanned } = await ingestAll(ingest, fixturePath('library-docs'))
    const counts = receipt.counts
    expect(counts.pending).toBe(0)
    expect(counts.scanned).toBe(counts.received + counts.alreadyHad + counts.excluded + counts.notReceived)
    expect(entryCountsBalanced(counts)).toBe(true)
    expect({ scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }).toEqual(expected.counts)
    expect(counts.excludedByReason).toEqual(expected.excludedByReason)
    expect(counts.notReceivedByReason).toEqual(expected.notReceivedByReason)
    expect(scanned.scanMode).toBe('walk')
    expect(await count('batch_entry')).toBe(expected.counts.scanned)
  })

  it('훑은 줄 하나하나(경로, 경로 열쇠, 폴더 여부, 칸, 사유)가 기대값과 같습니다', async () => {
    const { scanned } = await ingestAll(ingest, fixturePath('library-docs'))
    const rows = (await entriesOf(scanned.batchId)).map((row) => ({ path: row.rel_path, pathKey: row.path_key, isDir: row.is_dir === 1, outcome: row.outcome, reason: row.reason }))
    expect(rows).toEqual(expected.entries)
  })

  it('자료 건수 · blob 수 · 중복 묶음이 기대값과 같습니다(내용이 같은 파일 2개 → 자료 2건, blob 1개, 중복 묶음 1개)', async () => {
    const { receipt } = await ingestAll(ingest, fixturePath('library-docs'))
    expect(await count('item')).toBe(expected.items)
    expect(await count('item_revision')).toBe(expected.items)
    expect(receipt.newItems).toBe(expected.items)
    const groups = await duplicateGroups()
    expect(groups).toHaveLength(expected.duplicateGroups)
    expect(groups).toEqual(expected.duplicates)
    expect(receipt.blobsReused).toBe(expected.items - expected.blobs)
  })

  it('받은 자료는 고정 ID(itm_ + 소문자 ULID)를 얻고 기본 프로젝트에 묶음을 근거로 연결됩니다', async () => {
    const { scanned } = await ingestAll(ingest, fixturePath('library-docs'))
    const items = await t.store.db.selectFrom('item').selectAll().execute()
    for (const item of items) {
      expect(item.id).toMatch(/^itm_[0-9a-z]{26}$/)
      expect(item).toMatchObject({ key_kind: 'path', owner_member_id: t.scope.memberId, visibility: 'private', first_batch_id: scanned.batchId, vanished_at: null })
      expect(item.current_revision_id).not.toBeNull()
    }
    const links = await t.store.db.selectFrom('project_item').selectAll().execute()
    expect(links).toHaveLength(items.length)
    for (const link of links) expect(link).toMatchObject({ project_id: t.scope.projectId, status: 'included', link_kind: 'batch', link_ref_id: scanned.batchId, linked_by_member_id: t.scope.memberId })
  })

  it('상대 경로가 260자를 넘는 파일과 이름이 NFD 인 파일도 받습니다(경로 열쇠는 NFC 로 접음)', async () => {
    await ingestAll(ingest, fixturePath('library-docs'))
    const files = expectedFixture('library-docs').files
    const long = files.find((file) => file.pathLength > 260)
    const nfd = files.find((file) => file.nameForm === 'NFD')
    if (long === undefined || nfd === undefined) throw new Error('시험 자료에 긴 경로나 NFD 이름이 없습니다')
    const longItem = await t.store.db.selectFrom('item').selectAll().where('item_key', '=', long.pathKey).executeTakeFirstOrThrow()
    expect(longItem.display_path).toBe(long.path)
    const nfdItem = await t.store.db.selectFrom('item').selectAll().where('item_key', '=', nfd.pathKey).executeTakeFirstOrThrow()
    expect(nfdItem.display_path).toBe(nfd.path)
    expect(nfdItem.item_key).toBe(nfd.path.normalize('NFC').toLowerCase())
    expect(nfdItem.item_key).not.toBe(nfd.path.toLowerCase())
  })

  it('자료 종류를 파일 이름으로 정합니다', async () => {
    await ingestAll(ingest, fixturePath('library-docs'))
    const kinds = new Map((await t.store.db.selectFrom('item').select(['display_path', 'kind']).execute()).map((row) => [row.display_path, row.kind]))
    expect(kinds.get('규정/연체료 규정.docx')).toBe('document/docx')
    expect(kinds.get('규정/대출 규정.pdf')).toBe('document/pdf')
    expect(kinds.get('규정/예약 안내.hwpx')).toBe('document/hwp')
    expect(kinds.get('통계/2026 대출 통계.xlsx')).toBe('document/xlsx')
    expect(kinds.get('발표/도서관 이용 안내.pptx')).toBe('document/pptx')
    expect(kinds.get('메모/반납 안내.md')).toBe('document/markdown')
    expect(kinds.get('보관/2025 자료.zip')).toBe('document/zip')
    expect(kinds.get('그림/열람실 안내.png')).toBe('document/image')
    expect(kinds.get('설정/backup.conf')).toBe('code/config')
  })

  it('활동 기록의 묶음 줄은 화면 영수증과 같은 뜻으로 셉니다(다시 받은 묶음의 받음이 0 이 되지 않습니다)', () => {
    // 다시 받은 묶음: 장부로는 받음 0 + 이미 있음 18 + 제외 3 + 받지 않음 0
    const counts = { scanned: 21, received: 0, alreadyHad: 18, excluded: 3, notReceived: 0, pending: 0, excludedByReason: {}, notReceivedByReason: {} }
    const receipt = views.toBatchReceipt(counts)
    expect(activityLine(counts)).toBe('훑음 21 · 받지 않음 3 · 받음 18(새로 받았거나 바뀐 것 0 · 이미 있던 것 18)')
    expect(activityLine(counts)).toContain(`받지 않음 ${receipt.notReceived} · 받음 ${receipt.received}(`)
  })

  it('받기가 끝나면 묶음이 읽기 걸음으로 넘어가고 활동 기록 한 줄이 남습니다', async () => {
    const { scanned, receipt, source } = await ingestAll(ingest, fixturePath('library-docs'))
    const batch = await t.store.db.selectFrom('batch').selectAll().where('id', '=', scanned.batchId).executeTakeFirstOrThrow()
    expect(batch).toMatchObject({ no: 1, status: 'reading', storage: 'copied', scan_mode: 'walk', actor_type: 'member', actor_member_id: t.scope.memberId, scope_path: null, label: 'library-docs/ 폴더' })
    const activities = await t.store.db.selectFrom('activity').selectAll().execute()
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({ kind: 'ingest', actor_type: 'member', actor_member_id: t.scope.memberId, batch_id: scanned.batchId, item_count: receipt.counts.received, outbound: 0 })
    // 화면 영수증의 뜻으로 적습니다: 받지 않음 = 제외 + 받지 않음, 받음 = 받음 + 이미 있음
    expect(activities[0]?.text).toBe(
      `묶음 #1 library-docs/ 폴더: 훑음 ${expected.counts.scanned} · 받지 않음 ${expected.counts.excluded + expected.counts.notReceived} · 받음 ${expected.counts.received}(새로 받았거나 바뀐 것 ${expected.counts.received} · 이미 있던 것 0)`,
    )
    expect(JSON.parse(activities[0]?.refs_json ?? '{}')).toEqual({ batchId: scanned.batchId })
    const sourceRow = await t.store.db.selectFrom('source').selectAll().where('id', '=', source.sourceId).executeTakeFirstOrThrow()
    expect(sourceRow.status).toBe('ok')
    expect(sourceRow.last_received_at).toBe(t.clock.now())
    // 끝난 묶음에 받기를 다시 불러도 아무 일도 없습니다(활동 기록이 겹치지 않음).
    expect(unwrap(await ingest.receive(t.scope, scanned.batchId))).toEqual({ batchId: scanned.batchId, processed: 0, remaining: 0 })
    expect(await count('activity')).toBe(1)
  })
})

describe('같은 폴더를 다시 받기', () => {
  const expected = expectedMode('library-docs', 'walk')

  it("새 blob 이 0개이고 받은 것이 전부 '이미 있음'입니다(같은 수집 경로, 같은 자료 ID)", async () => {
    const first = await ingestAll(ingest, fixturePath('library-docs'))
    const blobsBefore = storedBlobs()
    const itemsBefore = (await t.store.db.selectFrom('item').select(['id', 'item_key']).orderBy('item_key').execute()).map((row) => `${row.item_key}=${row.id}`)

    t.clock.tick(60_000)
    const second = await ingestAll(ingest, fixturePath('library-docs'))
    expect(second.source).toMatchObject({ sourceId: first.source.sourceId, created: false })
    expect(second.scanned.batchNo).toBe(2)
    const counts = second.receipt.counts
    expect({ scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }).toEqual(expected.reingest)
    expect(counts.received).toBe(0)
    expect(counts.alreadyHad).toBe(expected.items)
    expect(second.receipt).toMatchObject({ blobsCreated: 0, newItems: 0, newRevisions: 0, vanished: 0 })
    expect(storedBlobs()).toEqual(blobsBefore)
    expect(await count('blob')).toBe(expected.blobs)
    expect(await count('item')).toBe(expected.items)
    expect(await count('item_revision')).toBe(expected.items)
    const itemsAfter = (await t.store.db.selectFrom('item').select(['id', 'item_key']).orderBy('item_key').execute()).map((row) => `${row.item_key}=${row.id}`)
    expect(itemsAfter).toEqual(itemsBefore)
  })

  it('크기와 고친 시각이 지금 판과 같으면 파일을 다시 읽지 않고, rehash 를 주면 다시 읽습니다', async () => {
    await ingestAll(ingest, fixturePath('library-docs'))
    let puts = 0
    const counting: BlobStore = { ...blobStore, putFile: (...args) => ((puts += 1), blobStore.putFile(...args)) }
    const again = createIngest({ store: t.store, blobStore: counting, clock: t.clock, ids: t.ids })

    const skipped = await ingestAll(again, fixturePath('library-docs'))
    expect(skipped.receipt.counts.alreadyHad).toBe(expected.items)
    expect(puts).toBe(0)

    const rehashed = await ingestAll(again, fixturePath('library-docs'), {}, { rehash: true })
    expect(rehashed.receipt.counts.alreadyHad).toBe(expected.items)
    expect(rehashed.receipt.counts.received).toBe(0)
    expect(puts).toBe(expected.items)
    expect(await count('item_revision')).toBe(expected.items)
  })
})

describe('내용이 바뀐 파일', () => {
  it('파일 하나의 내용을 바꾼 뒤 다시 받으면 같은 자료 ID 에 item_revision 이 한 줄 늘어납니다', async () => {
    const dir = join(tempDir('ragdb-ingest-changed-'), 'library-docs')
    writeFixtureTree(fixtureSpec('library-docs'), dir)
    const expected = expectedMode('library-docs', 'walk')
    await ingestAll(ingest, dir)
    const before = await t.store.db.selectFrom('item').selectAll().where('item_key', '=', '메모/반납 안내.md').executeTakeFirstOrThrow()
    const revisionsBefore = await count('item_revision')

    t.clock.tick(60_000)
    writeFileSync(join(dir, '메모', '반납 안내.md'), '# 반납 안내\n\n- 반납은 어느 분관에서나 할 수 있습니다.\n- 늦으면 연체료가 붙습니다.\n')
    const second = await ingestAll(ingest, dir)

    const counts = second.receipt.counts
    expect(counts.received).toBe(1)
    expect(counts.alreadyHad).toBe(expected.items - 1)
    expect(second.receipt).toMatchObject({ newItems: 0, newRevisions: 1, blobsCreated: 1 })
    expect(await count('item')).toBe(expected.items)
    expect(await count('item_revision')).toBe(revisionsBefore + 1)

    const after = await t.store.db.selectFrom('item').selectAll().where('item_key', '=', '메모/반납 안내.md').executeTakeFirstOrThrow()
    expect(after.id).toBe(before.id)
    expect(after.current_revision_id).not.toBe(before.current_revision_id)
    expect(after.received_at).toBe(before.received_at)
    const revisions = await t.store.db.selectFrom('item_revision').selectAll().where('item_id', '=', before.id).orderBy('seq').execute()
    expect(revisions.map((revision) => revision.seq)).toEqual([1, 2])
    expect(revisions[0]?.id).toBe(before.current_revision_id)
    expect(revisions[1]?.id).toBe(after.current_revision_id)
    expect(revisions[1]?.sha256).not.toBe(revisions[0]?.sha256)
    expect(revisions[1]?.batch_id).toBe(second.scanned.batchId)
    // 영수증의 재료: 그 줄에 결과 자료 · 새 판 · 이전 판이 적힙니다.
    const entry = await t.store.db.selectFrom('batch_entry').selectAll().where('batch_id', '=', second.scanned.batchId).where('path_key', '=', '메모/반납 안내.md').executeTakeFirstOrThrow()
    expect(entry).toMatchObject({ outcome: 'received', item_id: before.id, revision_id: after.current_revision_id, prev_revision_id: before.current_revision_id, blob_reused: 0 })
    // 옛 판의 원본도 보관소에 그대로 있습니다(원본은 고치지 않습니다).
    expect(unwrap(await blobStore.has(t.scope, revisions[0]?.sha256 ?? ''))).toBe(true)
    expect(unwrap(await blobStore.has(t.scope, revisions[1]?.sha256 ?? ''))).toBe(true)
  })
})

describe('소스 폴더(library-loans)를 폴더 걷기로 받기', () => {
  const expected = expectedMode('library-loans', 'walk')

  it('제외 사유별 건수가 기대값과 같습니다(node_modules, 빌드 폴더, .env, 0바이트, 잠금 파일, 임시 파일, .gitignore)', async () => {
    const { receipt, scanned } = await ingestAll(ingest, fixturePath('library-loans'))
    const counts = receipt.counts
    expect({ scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }).toEqual(expected.counts)
    expect(counts.excludedByReason).toEqual(expected.excludedByReason)
    expect(counts.excludedByReason).toMatchObject({ 'dependency-dir': 1, 'build-dir': 3, 'secret-file': 2, 'empty-file': 1 })
    expect(counts.scanned).toBe(counts.received + counts.alreadyHad + counts.excluded + counts.notReceived)
    const rows = (await entriesOf(scanned.batchId)).map((row) => ({ path: row.rel_path, pathKey: row.path_key, isDir: row.is_dir === 1, outcome: row.outcome, reason: row.reason }))
    expect(rows).toEqual(expected.entries)
    expect(storedBlobs()).toHaveLength(expected.blobs)
    expect(await duplicateGroups()).toEqual(expected.duplicates)
  })

  it('제외된 폴더는 폴더 줄 하나로 적히고 그 안의 파일은 자료가 되지 않습니다', async () => {
    const { scanned } = await ingestAll(ingest, fixturePath('library-loans'))
    const rows = await entriesOf(scanned.batchId)
    const nodeModules = rows.find((row) => row.rel_path === 'node_modules')
    expect(nodeModules).toMatchObject({ is_dir: 1, outcome: 'excluded', reason: 'dependency-dir' })
    expect(nodeModules?.rule_id).toMatch(/^rule_/)
    expect(rows.some((row) => row.rel_path.startsWith('node_modules/'))).toBe(false)
    expect(rows.find((row) => row.rel_path === 'coverage')).toMatchObject({ is_dir: 1, outcome: 'excluded', reason: 'gitignore' })
    const paths = (await t.store.db.selectFrom('item').select('display_path').execute()).map((row) => row.display_path)
    expect(paths.some((path) => /^(node_modules|dist|build|out|coverage)\//.test(path))).toBe(false)
  })

  it('이름 규칙에 걸린 비밀 값 파일(.env, *.key)은 받지 않고 영수증의 제외 사유로 목록에 보입니다. .env.example 은 받습니다', async () => {
    const { scanned } = await ingestAll(ingest, fixturePath('library-loans'))
    const rows = await entriesOf(scanned.batchId)
    expect(rows.find((row) => row.rel_path === '.env')).toMatchObject({ outcome: 'excluded', reason: 'secret-file', item_id: null, sha256: null })
    expect(rows.find((row) => row.rel_path === 'config/local.key')).toMatchObject({ outcome: 'excluded', reason: 'secret-file', item_id: null })
    expect(rows.find((row) => row.rel_path === '.env.example')).toMatchObject({ outcome: 'received' })
    // 제외한 파일의 내용은 보관소에 없습니다.
    const envHash = expectedFixture('library-loans').files.find((file) => file.path === '.env')?.sha256 ?? ''
    expect(unwrap(await blobStore.has(t.scope, envHash))).toBe(false)
  })
})

describe('받는 도중 끊겼다가 다시 돌리기', () => {
  const expected = expectedMode('library-docs', 'walk')

  async function expectCleanLedger(batchId: BatchId): Promise<void> {
    const receipt = unwrap(await ingest.receipt(t.scope, batchId))
    const counts = receipt.counts
    expect({ scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }).toEqual(expected.counts)
    expect(counts.pending).toBe(0)
    expect(await count('item')).toBe(expected.items)
    expect(await count('item_revision')).toBe(expected.items)
    expect(await count('blob')).toBe(expected.blobs)
    expect(await count('project_item')).toBe(expected.items)
    expect(await count('batch_entry')).toBe(expected.counts.scanned)
    expect(await count('activity')).toBe(1)
    expect(storedBlobs()).toHaveLength(expected.blobs)
    // 겹친 줄이 없습니다: 자료의 열쇠, 판의 (자료, 순번), blob 의 해시가 모두 하나씩입니다.
    const keys = (await t.store.db.selectFrom('item').select('item_key').execute()).map((row) => row.item_key)
    expect(new Set(keys).size).toBe(keys.length)
    const revisionItems = (await t.store.db.selectFrom('item_revision').select('item_id').execute()).map((row) => row.item_id)
    expect(new Set(revisionItems).size).toBe(revisionItems.length)
    expect(existsSync(t.home.tmpDir) ? readdirSync(t.home.tmpDir).filter((name) => name.endsWith('.part')) : []).toEqual([])
  }

  it('보관소가 예외를 던져 끊긴 뒤 다시 돌리면 겹친 줄 없이 끝납니다', async () => {
    let puts = 0
    const breaking: BlobStore = {
      ...blobStore,
      putFile: (...args) => {
        puts += 1
        if (puts === 7) throw new Error('받는 도중 끊김(시험)')
        return blobStore.putFile(...args)
      },
    }
    const flaky = createIngest({ store: t.store, blobStore: breaking, clock: t.clock, ids: t.ids })
    const source = unwrap(await flaky.registerSource(t.scope, { path: fixturePath('library-docs') }))
    const scanned = unwrap(await flaky.scan(t.scope, source.sourceId))

    const first = await flaky.receive(t.scope, scanned.batchId, { limit: 5 })
    expect(first).toMatchObject({ status: 'ok', value: { processed: 5 } })
    const broken = await flaky.receive(t.scope, scanned.batchId, { limit: 5 })
    expect(broken.status).toBe('failed')
    const midway = unwrap(await flaky.receipt(t.scope, scanned.batchId))
    expect(midway.counts.pending).toBeGreaterThan(0)
    expect(midway.counts.received).toBe(5)

    // 다시 돌립니다(같은 묶음, 남은 줄부터).
    for (;;) {
      const received = unwrap(await flaky.receive(t.scope, scanned.batchId, { limit: 5 }))
      if (received.remaining === 0) break
    }
    await expectCleanLedger(scanned.batchId)
  })

  it('파일을 복사한 뒤 장부에 적기 전에 끊겨도(쓰기 트랜잭션 예외) 다시 돌리면 겹친 줄 없이 끝납니다', async () => {
    const source = unwrap(await ingest.registerSource(t.scope, { path: fixturePath('library-docs') }))
    const scanned = unwrap(await ingest.scan(t.scope, source.sourceId))
    unwrap(await ingest.receive(t.scope, scanned.batchId, { limit: 4 }))

    // 장부 쓰기가 한 번 실패하는 저장소로 받기를 부릅니다. 파일은 이미 보관소에 들어간 뒤입니다.
    let failNext = true
    const breakingStore = {
      ...t.store,
      write: ((fn, options) => {
        if (failNext) {
          failNext = false
          return t.store.write(async (trx) => {
            await fn(trx)
            throw new Error('장부에 적는 도중 끊김(시험)')
          }, options)
        }
        return t.store.write(fn, options)
      }) as typeof t.store.write,
    }
    const flaky = createIngest({ store: breakingStore, blobStore, clock: t.clock, ids: t.ids })
    const broken = await flaky.receive(t.scope, scanned.batchId, { limit: 6 })
    expect(broken.status).toBe('failed')
    // 되돌려졌으므로 장부에는 앞의 4줄만 있고, 보관소에는 파일이 먼저 들어가 있습니다.
    expect(unwrap(await ingest.receipt(t.scope, scanned.batchId)).counts.received).toBe(4)
    expect(await count('item')).toBe(4)
    expect(storedBlobs().length).toBeGreaterThan(await count('blob'))

    for (;;) {
      const received = unwrap(await ingest.receive(t.scope, scanned.batchId, { limit: 6 }))
      if (received.remaining === 0) break
    }
    await expectCleanLedger(scanned.batchId)
  })

  it('한 줄씩 받아도, 한꺼번에 받아도 결과가 같습니다', async () => {
    const one = await ingestAll(ingest, fixturePath('library-docs'), {}, {}, 1)
    expect(one.receipt.counts).toMatchObject(expected.counts)
    await expectCleanLedger(one.scanned.batchId)
  })
})
