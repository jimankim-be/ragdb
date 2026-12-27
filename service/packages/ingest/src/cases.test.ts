/**
 * 자료의 정체성, 보관 방식, 파일 시스템, 비밀 값의 경우들.
 * 폴더는 시험마다 임시 폴더에 만듭니다(지어낸 도서관 자료).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBlobStore } from '@ragdb/blobstore'
import { DEFAULT_COPY_LIMIT_BYTES, type BatchId } from '@ragdb/contract'
import { unwrap, type BlobStore, type IngestOptions, type IngestReceipt, type RegisteredSource, type RegisterSourceInput, type ScanResult } from '@ragdb/core'
import { createTempDir, encodeUtf16Le, expectedMode, fixturePath, fixtureSpec, makeJunction, openTestStore, writeFixtureTree, type TempDir, type TestStore } from '@ragdb/testkit'
import { createIngest, type IngestService } from './index.ts'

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

/** 작은 도서관 폴더: 파일 셋(둘은 내용이 다르고, 하나는 하위 폴더에 있음) */
function smallLibrary(name = 'library-notes'): string {
  const dir = join(tempDir('ragdb-ingest-cases-'), name)
  mkdirSync(join(dir, '규정'), { recursive: true })
  writeFileSync(join(dir, '대출 안내.md'), '# 대출 안내\n\n대출 기간은 14일입니다.\n')
  writeFileSync(join(dir, '반납 안내.md'), '# 반납 안내\n\n반납은 어느 분관에서나 할 수 있습니다.\n')
  writeFileSync(join(dir, '규정', '연체료 규정.md'), '# 연체료 규정\n\n연체료는 하루에 100원입니다.\n')
  return dir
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
  walk(join(t.home.blobsDir, t.scope.workspaceId, 'sha256'))
  return out.sort()
}

async function entriesOf(batchId: BatchId) {
  return t.store.db.selectFrom('batch_entry').selectAll().where('batch_id', '=', batchId).orderBy('path_key').execute()
}

async function itemOf(sourceId: string, path: string) {
  return t.store.db
    .selectFrom('item as i')
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .selectAll('i')
    .select(['r.sha256 as sha256', 'r.storage as storage', 'r.recoverable as recoverable', 'r.origin_abs_path as originAbsPath', 'r.secret_findings_json as findings'])
    .where('i.source_id', '=', sourceId as RegisteredSource['sourceId'])
    .where('i.display_path', '=', path)
    .executeTakeFirstOrThrow()
}

async function count(table: 'item' | 'item_revision' | 'blob' | 'batch' | 'batch_entry' | 'source' | 'activity' | 'git_repo'): Promise<number> {
  const row = await t.store.db.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
  return Number(row.n)
}

function fiveNumbers(counts: IngestReceipt['counts']) {
  return { scanned: counts.scanned, received: counts.received, alreadyHad: counts.alreadyHad, excluded: counts.excluded, notReceived: counts.notReceived }
}

describe('자료의 정체성', () => {
  it('다른 절대 경로의 사본을 넣으면 새 수집 경로 · 새 자료이고, blob 은 새로 저장되지 않습니다(칸은 받음, blob 재사용은 따로)', async () => {
    const original = smallLibrary()
    const first = await ingestAll(ingest, original)
    const blobsBefore = storedBlobs()
    expect(blobsBefore).toHaveLength(3)

    // 같은 내용을 다른 자리에 한 벌 더 둡니다.
    const copy = join(tempDir('ragdb-ingest-copy-'), 'library-notes')
    mkdirSync(join(copy, '규정'), { recursive: true })
    writeFileSync(join(copy, '대출 안내.md'), '# 대출 안내\n\n대출 기간은 14일입니다.\n')
    writeFileSync(join(copy, '반납 안내.md'), '# 반납 안내\n\n반납은 어느 분관에서나 할 수 있습니다.\n')
    writeFileSync(join(copy, '규정', '연체료 규정.md'), '# 연체료 규정\n\n연체료는 하루에 100원입니다.\n')
    const second = await ingestAll(ingest, copy)

    expect(second.source.created).toBe(true)
    expect(second.source.sourceId).not.toBe(first.source.sourceId)
    expect(await count('source')).toBe(2)
    expect(fiveNumbers(second.receipt.counts)).toEqual({ scanned: 3, received: 3, alreadyHad: 0, excluded: 0, notReceived: 0 })
    expect(second.receipt).toMatchObject({ newItems: 3, newRevisions: 3, blobsCreated: 0, blobsReused: 3 })
    expect(storedBlobs()).toEqual(blobsBefore)
    expect(await count('blob')).toBe(3)
    expect(await count('item')).toBe(6)
    for (const row of await entriesOf(second.scanned.batchId)) expect(row).toMatchObject({ outcome: 'received', blob_reused: 1 })

    // 두 수집 경로의 같은 상대 경로는 서로 다른 자료이고, 지금 판이 같은 blob 을 가리킵니다(중복 묶음).
    const a = await itemOf(first.source.sourceId, '대출 안내.md')
    const b = await itemOf(second.source.sourceId, '대출 안내.md')
    expect(a.id).not.toBe(b.id)
    expect(a.item_key).toBe(b.item_key)
    expect(a.sha256).toBe(b.sha256)
  })

  it('같은 뿌리 경로는 적는 모양(대소문자, 구분자, 끝의 구분자)이 달라도 같은 수집 경로입니다', async () => {
    const dir = smallLibrary()
    const first = unwrap(await ingest.registerSource(t.scope, { path: dir }))
    const second = unwrap(await ingest.registerSource(t.scope, { path: `${dir.replace(/\\/g, '/')}/` }))
    const third = unwrap(await ingest.registerSource(t.scope, { path: join(dir, '규정', '..') }))
    expect(second).toMatchObject({ sourceId: first.sourceId, created: false })
    expect(third).toMatchObject({ sourceId: first.sourceId, created: false })
    if (process.platform === 'win32') {
      const upper = unwrap(await ingest.registerSource(t.scope, { path: dir.toUpperCase() }))
      expect(upper).toMatchObject({ sourceId: first.sourceId, created: false })
    }
    expect(await count('source')).toBe(1)
  })

  it("사라진 파일은 자료를 지우지 않고 '원본에서 사라짐'으로 적고, 다시 나타나면 표시를 풉니다", async () => {
    const dir = smallLibrary()
    const first = await ingestAll(ingest, dir)
    const before = await itemOf(first.source.sourceId, '반납 안내.md')
    expect(before.vanished_at).toBeNull()

    renameSync(join(dir, '반납 안내.md'), join(dir, '..', '반납 안내 (옮김).md'))
    t.clock.tick(60_000)
    const second = await ingestAll(ingest, dir)
    expect(fiveNumbers(second.receipt.counts)).toEqual({ scanned: 2, received: 0, alreadyHad: 2, excluded: 0, notReceived: 0 })
    expect(second.receipt.vanished).toBe(1)
    const gone = await itemOf(first.source.sourceId, '반납 안내.md')
    expect(gone.id).toBe(before.id)
    expect(gone.vanished_at).toBe(t.clock.now())
    expect(gone.vanished_batch_id).toBe(second.scanned.batchId)
    expect(gone.deleted_at).toBeNull()
    expect(await count('item')).toBe(3)
    expect(await count('item_revision')).toBe(3)
    // 복사해 둔 원본은 그대로 있습니다.
    expect(unwrap(await blobStore.has(t.scope, gone.sha256))).toBe(true)

    renameSync(join(dir, '..', '반납 안내 (옮김).md'), join(dir, '반납 안내.md'))
    t.clock.tick(60_000)
    const third = await ingestAll(ingest, dir)
    expect(fiveNumbers(third.receipt.counts)).toEqual({ scanned: 3, received: 0, alreadyHad: 3, excluded: 0, notReceived: 0 })
    const back = await itemOf(first.source.sourceId, '반납 안내.md')
    expect(back).toMatchObject({ id: before.id, vanished_at: null, vanished_batch_id: null, current_revision_id: before.current_revision_id })
  })

  it('파일 하나를 넣으면 부모 폴더 수집 경로 + 그 파일만의 범위가 되고, 범위 밖의 자료를 사라짐으로 적지 않습니다', async () => {
    const dir = smallLibrary()
    const whole = await ingestAll(ingest, dir)
    // 범위 밖의 파일을 지워 둡니다. 파일 하나만 다시 넣는 묶음은 이것을 건드리면 안 됩니다.
    rmSync(join(dir, '반납 안내.md'))
    writeFileSync(join(dir, '대출 안내.md'), '# 대출 안내\n\n대출 기간은 21일로 늘었습니다.\n')

    t.clock.tick(60_000)
    const one = await ingestAll(ingest, join(dir, '대출 안내.md'))
    expect(one.source).toMatchObject({ sourceId: whole.source.sourceId, created: false, scopePath: '대출 안내.md' })
    expect(fiveNumbers(one.receipt.counts)).toEqual({ scanned: 1, received: 1, alreadyHad: 0, excluded: 0, notReceived: 0 })
    expect(one.receipt).toMatchObject({ newItems: 0, newRevisions: 1, vanished: 0 })
    const batch = await t.store.db.selectFrom('batch').selectAll().where('id', '=', one.scanned.batchId).executeTakeFirstOrThrow()
    expect(batch).toMatchObject({ scope_path: '대출 안내.md', scope_key: '대출 안내.md', label: '대출 안내.md 파일' })
    expect((await itemOf(whole.source.sourceId, '반납 안내.md')).vanished_at).toBeNull()

    // 전체를 다시 훑으면 그때 사라짐으로 적습니다.
    t.clock.tick(60_000)
    const again = await ingestAll(ingest, dir)
    expect(again.receipt.vanished).toBe(1)
    expect((await itemOf(whole.source.sourceId, '반납 안내.md')).vanished_at).toBe(t.clock.now())
  })

  it('처음 넣는 파일 하나도 받습니다(그 파일 하나만 가리키는 수집 경로가 되고, 범위 없이 다시 훑어도 옆의 파일을 받지 않습니다)', async () => {
    const dir = smallLibrary()
    const one = await ingestAll(ingest, join(dir, '규정', '연체료 규정.md'))
    expect(one.source).toMatchObject({ created: true, name: '연체료 규정.md', scopePath: '연체료 규정.md', kind: 'folder', storage: 'copied' })
    expect(fiveNumbers(one.receipt.counts)).toEqual({ scanned: 1, received: 1, alreadyHad: 0, excluded: 0, notReceived: 0 })
    expect(await count('item')).toBe(1)
    // 범위를 주지 않은 훑기(화면의 '다시 받기')도 그 파일만 봅니다.
    const again = await ingest.scan(t.scope, one.source.sourceId)
    expect(again.status === 'ok' && again.value.scanned).toBe(1)
    // 같은 파일을 다시 넣으면 같은 수집 경로입니다.
    const same = await ingest.registerSource(t.scope, { path: join(dir, '규정', '연체료 규정.md') })
    expect(same.status === 'ok' && [same.value.created, same.value.sourceId]).toEqual([false, one.source.sourceId])
  })

  it('없는 경로, 다른 작업 공간의 수집 경로·묶음은 not_found 로 돌려줍니다(예외 없음)', async () => {
    const missing = await ingest.registerSource(t.scope, { path: join(tempDir('ragdb-ingest-missing-'), '없는 폴더') })
    expect(missing.status === 'failed' && missing.error.kind).toBe('not_found')

    const { source, scanned } = await ingestAll(ingest, smallLibrary())
    const other = { ...t.scope, workspaceId: 'ws_other' as typeof t.scope.workspaceId }
    for (const result of [await ingest.scan(other, source.sourceId), await ingest.preview(other, source.sourceId), await ingest.receive(other, scanned.batchId), await ingest.receipt(other, scanned.batchId)]) {
      expect(result.status === 'failed' && result.error.kind).toBe('not_found')
    }
    expect(await count('batch')).toBe(1)
  })
})

describe('보관 방식', () => {
  it('동기화 폴더(--kind sync)는 위치만 기억이 기본이고, 다시 얻는 길(절대 경로)과 되살릴 수 없음 표시를 적습니다', async () => {
    const dir = smallLibrary('동기화 자료')
    const { source, receipt } = await ingestAll(ingest, dir, { kind: 'sync' })
    expect(source).toMatchObject({ kind: 'drive', method: 'sync-folder', storage: 'referenced' })
    expect(storedBlobs()).toEqual([])
    expect(receipt).toMatchObject({ referenced: 3, unrecoverable: 3, blobsCreated: 3 })
    const item = await itemOf(source.sourceId, '규정/연체료 규정.md')
    expect(item).toMatchObject({ storage: 'referenced', recoverable: 0, originAbsPath: `${source.rootPath}/규정/연체료 규정.md` })
    expect(new Set((await t.store.db.selectFrom('blob').select('storage').execute()).map((row) => row.storage))).toEqual(new Set(['referenced']))
  })

  it('수집 경로의 기본값을 --storage 로 바꿀 수 있습니다(폴더를 위치만 기억으로, 동기화 폴더를 복사로)', async () => {
    const folder = await ingestAll(ingest, smallLibrary('폴더 자료'), { storage: 'reference' }, { storage: 'reference' })
    expect(folder.source).toMatchObject({ kind: 'folder', storage: 'referenced' })
    expect(folder.receipt.referenced).toBe(3)
    expect(storedBlobs()).toEqual([])

    const synced = await ingestAll(ingest, smallLibrary('동기화 자료'), { kind: 'sync', storage: 'copy' }, { storage: 'copy' })
    expect(synced.source).toMatchObject({ kind: 'drive', storage: 'copied' })
    expect(synced.receipt.referenced).toBe(0)
    // 내용이 같은 파일이므로 앞에서 위치만 기억하던 blob 이 copied 로 올라갑니다.
    expect(storedBlobs()).toHaveLength(3)
    expect(new Set((await t.store.db.selectFrom('blob').select('storage').execute()).map((row) => row.storage))).toEqual(new Set(['copied']))
    expect(await itemOf(folder.source.sourceId, '대출 안내.md')).toMatchObject({ recoverable: 1 })
  })

  it('복사 방식에서도 상한을 넘는 파일은 위치만 기억으로 받습니다(기본 상한은 200MB)', async () => {
    expect(DEFAULT_COPY_LIMIT_BYTES).toBe(200 * 1024 * 1024)
    const dir = smallLibrary()
    writeFileSync(join(dir, '대출 통계 원자료.csv'), `회원,대출\n${'member_grade,3\n'.repeat(200)}`)
    const { source, receipt, scanned } = await ingestAll(ingest, dir, {}, { copyLimitBytes: 1024 })
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 4, received: 4, alreadyHad: 0, excluded: 0, notReceived: 0 })
    expect(receipt.referenced).toBe(1)
    const big = await itemOf(source.sourceId, '대출 통계 원자료.csv')
    expect(big).toMatchObject({ storage: 'referenced', recoverable: 0, originAbsPath: `${source.rootPath}/대출 통계 원자료.csv` })
    expect(unwrap(await blobStore.has(t.scope, big.sha256))).toBe(false)
    const small = await itemOf(source.sourceId, '대출 안내.md')
    expect(small).toMatchObject({ storage: 'copied', recoverable: 1, originAbsPath: null })
    expect(storedBlobs()).toHaveLength(3)
    expect((await entriesOf(scanned.batchId)).find((row) => row.rel_path === '대출 통계 원자료.csv')).toMatchObject({ outcome: 'received', storage: 'referenced' })
  })

  it('위치만 기억한 파일의 내용이 바뀌면 같은 자료에 새 판이 생기고, 옛 판은 되살릴 수 없음으로 남습니다', async () => {
    const dir = smallLibrary('동기화 자료')
    const first = await ingestAll(ingest, dir, { kind: 'sync' })
    const before = await itemOf(first.source.sourceId, '대출 안내.md')
    writeFileSync(join(dir, '대출 안내.md'), '# 대출 안내\n\n대출 기간은 21일로 늘었습니다.\n')
    t.clock.tick(60_000)
    const second = await ingestAll(ingest, dir)
    expect(second.receipt).toMatchObject({ newItems: 0, newRevisions: 1 })
    const revisions = await t.store.db.selectFrom('item_revision').selectAll().where('item_id', '=', before.id).orderBy('seq').execute()
    expect(revisions.map((row) => [row.seq, row.storage, row.recoverable])).toEqual([
      [1, 'referenced', 0],
      [2, 'referenced', 0],
    ])
    expect(revisions[0]?.sha256).toBe(before.sha256)
  })
})

describe('파일 시스템', () => {
  it('정션(폴더 링크)은 따라가지 않고 받지 않음(사유: link)으로 적습니다', async () => {
    const dir = smallLibrary()
    const outside = join(tempDir('ragdb-ingest-outside-'), '바깥 자료')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, '회원 명단.txt'), '링크 너머의 파일입니다. 받으면 안 됩니다.\n')
    makeJunction(outside, join(dir, '바깥으로 가는 링크'))

    const { source, receipt, scanned } = await ingestAll(ingest, dir)
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 4, received: 3, alreadyHad: 0, excluded: 0, notReceived: 1 })
    expect(receipt.counts.notReceivedByReason).toEqual({ link: 1 })
    const rows = await entriesOf(scanned.batchId)
    expect(rows.find((row) => row.rel_path === '바깥으로 가는 링크')).toMatchObject({ is_dir: 1, outcome: 'not_received', reason: 'link', item_id: null })
    expect(rows.some((row) => row.rel_path.startsWith('바깥으로 가는 링크/'))).toBe(false)
    const paths = (await t.store.db.selectFrom('item').select('display_path').where('source_id', '=', source.sourceId).execute()).map((row) => row.display_path)
    expect(paths.some((path) => path.includes('회원 명단'))).toBe(false)
    // 미리보기에도 같은 사유로 보입니다.
    const preview = unwrap(await ingest.preview(t.scope, source.sourceId))
    expect(preview.skipped.find((line) => line.key === 'link')).toMatchObject({ count: 1 })
  })

  it('파일 심볼릭 링크도 따라가지 않습니다(이 PC에서 만들 권한이 있을 때)', async (context) => {
    const dir = smallLibrary()
    try {
      symlinkSync(join(dir, '대출 안내.md'), join(dir, '대출 안내 (링크).md'), 'file')
    } catch (error) {
      // Windows 에서 개발자 모드나 관리자 권한이 없으면 파일 심볼릭 링크를 만들 수 없습니다. 그때는 이 시험만 건너뜁니다(정션 시험은 늘 돕니다).
      context.skip(`파일 심볼릭 링크를 만들 수 없습니다: ${(error as NodeJS.ErrnoException).code ?? String(error)}`)
      return
    }
    const { receipt, scanned } = await ingestAll(ingest, dir)
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 4, received: 3, alreadyHad: 0, excluded: 0, notReceived: 1 })
    expect((await entriesOf(scanned.batchId)).find((row) => row.rel_path === '대출 안내 (링크).md')).toMatchObject({ is_dir: 0, outcome: 'not_received', reason: 'link' })
  })

  it('읽는 중 바뀐 파일(해시 불일치)은 한 번 다시 시도해 받습니다', async () => {
    const dir = smallLibrary()
    const target = join(dir, '대출 안내.md')
    let changes = 0
    const racing: BlobStore = {
      ...blobStore,
      putFile: (scope, absPath, options) => {
        // 해시를 계산한 뒤 복사하기 전에 파일이 한 번 바뀝니다.
        if (absPath === target && changes === 0) {
          changes += 1
          appendFileSync(target, '\n덧붙임: 예약한 책은 3일 동안 보관합니다.\n')
        }
        return blobStore.putFile(scope, absPath, options)
      },
    }
    const service = createIngest({ store: t.store, blobStore: racing, clock: t.clock, ids: t.ids })
    const { source, receipt } = await ingestAll(service, dir)
    expect(changes).toBe(1)
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 3, received: 3, alreadyHad: 0, excluded: 0, notReceived: 0 })
    // 받은 판은 바뀐 뒤의 내용이고, 보관소의 복사본도 그 내용입니다.
    const item = await itemOf(source.sourceId, '대출 안내.md')
    const stored = unwrap(await blobStore.readBytes(t.scope, item.sha256))
    expect(Buffer.from(stored).toString('utf8')).toContain('덧붙임: 예약한 책은 3일 동안 보관합니다.')
    expect(storedBlobs()).toHaveLength(3)
  })

  it('다시 시도해도 또 바뀌면 받지 않음(사유: changed-while-reading)으로 적고 나머지는 받습니다', async () => {
    const dir = smallLibrary()
    const target = join(dir, '대출 안내.md')
    let changes = 0
    const racing: BlobStore = {
      ...blobStore,
      putFile: (scope, absPath, options) => {
        if (absPath === target) {
          changes += 1
          appendFileSync(target, `\n덧붙임 ${changes}\n`)
        }
        return blobStore.putFile(scope, absPath, options)
      },
    }
    const service = createIngest({ store: t.store, blobStore: racing, clock: t.clock, ids: t.ids })
    const { source, receipt, scanned } = await ingestAll(service, dir)
    expect(changes).toBe(2)
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 3, received: 2, alreadyHad: 0, excluded: 0, notReceived: 1 })
    expect(receipt.counts.notReceivedByReason).toEqual({ 'changed-while-reading': 1 })
    expect((await entriesOf(scanned.batchId)).find((row) => row.rel_path === '대출 안내.md')).toMatchObject({ outcome: 'not_received', reason: 'changed-while-reading', item_id: null, sha256: null })
    expect(await t.store.db.selectFrom('item').select('id').where('source_id', '=', source.sourceId).where('display_path', '=', '대출 안내.md').execute()).toEqual([])
    // 덜 복사된 것이 보관소나 임시 폴더에 남지 않습니다.
    expect(storedBlobs()).toHaveLength(2)
    expect(readdirSync(t.home.tmpDir).filter((name) => name.endsWith('.part'))).toEqual([])
  })

  it('훑은 뒤 받기 전에 지워진 파일은 받지 않음(사유: vanished)으로 적습니다', async () => {
    const dir = smallLibrary()
    const source = unwrap(await ingest.registerSource(t.scope, { path: dir }))
    const scanned = unwrap(await ingest.scan(t.scope, source.sourceId))
    expect(scanned.pending).toBe(3)
    rmSync(join(dir, '반납 안내.md'))
    unwrap(await ingest.receive(t.scope, scanned.batchId))
    const receipt = unwrap(await ingest.receipt(t.scope, scanned.batchId))
    expect(fiveNumbers(receipt.counts)).toEqual({ scanned: 3, received: 2, alreadyHad: 0, excluded: 0, notReceived: 1 })
    expect(receipt.counts.notReceivedByReason).toEqual({ vanished: 1 })
  })
})

describe('비밀 값', () => {
  it("내용에 PEM 개인 키 머리글이 든 파일은 원본을 보관하되 자료에 '비밀 의심'과 격리 상태를 적습니다", async () => {
    const expected = expectedMode('library-docs', 'walk')
    const { source, receipt } = await ingestAll(ingest, fixturePath('library-docs'))
    expect(receipt.secretSuspects).toBe(expected.secretSuspects.length)
    const suspects = await t.store.db.selectFrom('item').selectAll().where('secret_suspect', '=', 1).execute()
    expect(suspects.map((item) => item.display_path).sort()).toEqual(expected.secretSuspects)
    for (const item of suspects) expect(item).toMatchObject({ sensitivity_decision: 'pending', quarantine_reason: 'secret', quarantined_at: t.clock.now() })

    const suspect = await itemOf(source.sourceId, expected.secretSuspects[0] as string)
    // 원본은 보관합니다(색인과 발췌에서 빼는 것은 store 의 조회 범위 계층과 검색이 이 표시를 보고 합니다).
    expect(unwrap(await blobStore.has(t.scope, suspect.sha256))).toBe(true)
    const findings = JSON.parse(suspect.findings ?? '[]') as Array<{ ruleId: string; count: number }>
    expect(findings.length).toBeGreaterThan(0)
    // 판정 결과에는 규칙 이름과 건수만 있고 값 자체는 적지 않습니다.
    expect(JSON.stringify(findings)).not.toContain('PRIVATE KEY')

    const clean = await t.store.db.selectFrom('item').selectAll().where('secret_suspect', '=', 0).execute()
    expect(clean).toHaveLength(expected.items - expected.secretSuspects.length)
    for (const item of clean) expect(item).toMatchObject({ sensitivity_decision: null, quarantine_reason: null, quarantined_at: null })
  })

  it('소스 폴더에서도 같은 판정을 합니다(이름 규칙에 걸린 파일은 받지 않고, 내용에 키가 든 설정 파일은 비밀 의심)', async () => {
    const expected = expectedMode('library-loans', 'walk')
    const { receipt } = await ingestAll(ingest, fixturePath('library-loans'))
    expect(receipt.secretSuspects).toBe(expected.secretSuspects.length)
    const suspects = await t.store.db.selectFrom('item').select('display_path').where('secret_suspect', '=', 1).execute()
    expect(suspects.map((item) => item.display_path).sort()).toEqual(expected.secretSuspects)
    expect(receipt.counts.excludedByReason['secret-file']).toBe(expected.excludedByReason['secret-file'])
  })

  it('비밀 값을 지운 내용으로 다시 받으면 표시를 풀고, 다시 들어오면 다시 적습니다', async () => {
    const dir = join(tempDir('ragdb-ingest-secret-'), 'library-docs')
    writeFixtureTree(fixtureSpec('library-docs'), dir)
    const expected = expectedMode('library-docs', 'walk')
    const path = expected.secretSuspects[0] as string
    const original = readFileSync(fixturePath('library-docs', ...path.split('/')))
    const { source } = await ingestAll(ingest, dir)
    const before = await itemOf(source.sourceId, path)
    expect(before.secret_suspect).toBe(1)

    writeFileSync(join(dir, ...path.split('/')), '# 백업 설정\nbackup_dir = /srv/library/backup\nkeep_days = 14\n')
    t.clock.tick(60_000)
    const second = await ingestAll(ingest, dir)
    expect(second.receipt).toMatchObject({ newRevisions: 1, secretSuspects: 0 })
    const cleaned = await itemOf(source.sourceId, path)
    expect(cleaned).toMatchObject({ id: before.id, secret_suspect: 0, quarantine_reason: null, quarantined_at: null, sensitivity_decision: null, findings: null })

    writeFileSync(join(dir, ...path.split('/')), original)
    t.clock.tick(60_000)
    const third = await ingestAll(ingest, dir)
    expect(third.receipt.secretSuspects).toBe(1)
    expect(await itemOf(source.sourceId, path)).toMatchObject({ id: before.id, secret_suspect: 1, quarantine_reason: 'secret', sensitivity_decision: 'pending' })
  })

  it('UTF-16 으로 적힌 파일 안의 키 머리글도 찾습니다(BOM 이 있을 때)', async () => {
    const dir = smallLibrary()
    const body = '# 서명 설정\n-----BEGIN RSA PRIVATE KEY-----\nEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE\n-----END RSA PRIVATE KEY-----\n'
    writeFileSync(join(dir, '서명 설정 utf16.conf'), encodeUtf16Le(body))
    const { source, receipt } = await ingestAll(ingest, dir)
    expect(receipt.secretSuspects).toBe(1)
    expect(await itemOf(source.sourceId, '서명 설정 utf16.conf')).toMatchObject({ secret_suspect: 1, quarantine_reason: 'secret' })
    expect(await itemOf(source.sourceId, '대출 안내.md')).toMatchObject({ secret_suspect: 0 })
  })
})

describe('같은 묶음의 받기를 겹쳐 불러도 한 번만 적습니다', () => {
  it('receive 를 동시에 두 번 부르면 자료·판·활동 기록이 한 번만 적히고, 적은 줄 수의 합이 줄 수와 같습니다', async () => {
    const dir = smallLibrary()
    // 내용이 같은 파일 하나를 더 둡니다(자료 4건, 내용 3가지).
    writeFileSync(join(dir, '규정', '대출 안내 사본.md'), '# 대출 안내\n\n대출 기간은 14일입니다.\n')
    const source = unwrap(await ingest.registerSource(t.scope, { path: dir }))
    const scanned = unwrap(await ingest.scan(t.scope, source.sourceId, {}))
    expect(scanned.scanned).toBe(4)

    // 두 부름이 같은 '대기' 줄을 함께 준비합니다. 적는 것은 먼저 들어간 쪽 하나뿐이어야 합니다.
    const [a, b] = await Promise.all([ingest.receive(t.scope, scanned.batchId), ingest.receive(t.scope, scanned.batchId)])
    const first = unwrap(a)
    const second = unwrap(b)
    expect(first.processed + second.processed).toBe(4)
    expect([first.remaining, second.remaining]).toEqual([0, 0])

    expect(await count('item')).toBe(4)
    expect(await count('item_revision')).toBe(4)
    expect(await count('blob')).toBe(3)
    expect(await count('activity')).toBe(1)
    const rows = await entriesOf(scanned.batchId)
    expect(rows.map((row) => row.outcome)).toEqual(['received', 'received', 'received', 'received'])
    expect(new Set(rows.map((row) => row.item_id)).size).toBe(4)
    expect(fiveNumbers(unwrap(await ingest.receipt(t.scope, scanned.batchId)).counts)).toEqual({ scanned: 4, received: 4, alreadyHad: 0, excluded: 0, notReceived: 0 })

    // 끝난 묶음을 한 번 더 불러도 달라지지 않습니다.
    expect(unwrap(await ingest.receive(t.scope, scanned.batchId))).toMatchObject({ processed: 0, remaining: 0 })
    expect(await count('item_revision')).toBe(4)
    expect(await count('activity')).toBe(1)
  })
})

describe('범위 미리보기', () => {
  it('전체 · 받을 것 · 빼는 것의 사유별 건수가 실제로 받은 결과와 같고, 장부에 아무것도 적지 않습니다', async () => {
    const expected = expectedMode('library-loans', 'walk')
    const source = unwrap(await ingest.registerSource(t.scope, { path: fixturePath('library-loans') }))
    const preview = unwrap(await ingest.preview(t.scope, source.sourceId, { mode: 'walk' }))
    expect(preview).toMatchObject({ sourceId: source.sourceId, scanMode: 'walk', repos: 0 })
    expect(preview.total.count).toBe(expected.counts.scanned)
    expect(preview.receive.count).toBe(expected.counts.received)
    expect(Object.fromEntries(preview.skipped.map((line) => [line.key, line.count]))).toEqual({ ...expected.excludedByReason, ...expected.notReceivedByReason })
    expect(preview.receive.bytes).toBeGreaterThan(0)
    expect(preview.total.bytes).toBeGreaterThanOrEqual(preview.receive.bytes)
    // 복사 방식의 빈 작업 공간: 늘어나는 용량의 윗값은 받을 것의 용량과 같습니다.
    expect(preview.extraBytes).toBe(preview.receive.bytes)
    // 0바이트 파일은 크기를 아는 줄이라 용량이 0 으로, 폴더 줄이 든 사유는 모름(null)으로 나옵니다.
    expect(preview.skipped.find((line) => line.key === 'empty-file')).toMatchObject({ bytes: 0 })
    expect(preview.skipped.find((line) => line.key === 'dependency-dir')).toMatchObject({ bytes: null })

    for (const table of ['batch', 'batch_entry', 'item', 'blob', 'activity'] as const) expect([table, await count(table)]).toEqual([table, 0])
    expect(storedBlobs()).toEqual([])
  })

  it('한 번 받은 뒤의 미리보기는 늘어나는 용량이 0 이고, 위치만 기억 방식이면 처음부터 0 입니다', async () => {
    const dir = smallLibrary()
    const { source } = await ingestAll(ingest, dir)
    const again = unwrap(await ingest.preview(t.scope, source.sourceId))
    expect(again.receive.count).toBe(3)
    expect(again.extraBytes).toBe(0)

    const other = unwrap(await ingest.registerSource(t.scope, { path: smallLibrary('동기화 자료'), kind: 'sync' }))
    const referenced = unwrap(await ingest.preview(t.scope, other.sourceId))
    expect(referenced.receive.count).toBe(3)
    expect(referenced.extraBytes).toBe(0)
  })
})
