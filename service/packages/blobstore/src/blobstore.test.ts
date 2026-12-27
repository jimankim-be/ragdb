import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blobPath, type BlobStore, type Scope } from '@ragdb/core'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { createBlobStore, PART } from './index.ts'

const scope: Scope = { workspaceId: 'ws_blobstoretest01', projectId: null, memberId: 'mem_blobstoretest01', role: 'owner' }
const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

let temp: TempHome
let work: TempDir
let blobs: BlobStore

beforeEach(async () => {
  temp = await createTempHome('ragdb-blobstore-')
  work = createTempDir('ragdb-blobstore-src-')
  blobs = createBlobStore({ home: temp.home })
})

afterEach(async () => {
  work.cleanup()
  await temp.cleanup()
})

function source(name: string, text: string): string {
  const path = join(work.path, name)
  writeFileSync(path, text)
  return path
}

/** 보관소 아래의 파일을 모두 셉니다 */
function storedFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else out.push(join(dir, entry.name))
    }
  }
  walk(temp.home.blobsDir)
  return out
}

describe('원본 보관소', () => {
  it('구현됨으로 표시돼 있습니다', () => {
    expect(PART).toMatchObject({ name: 'blobstore', implemented: true })
  })

  it('파일을 넣으면 내용 해시 이름으로 blobs/<작업 공간>/sha256/ab/cd/<해시> 에 들어갑니다', async () => {
    const text = '연체료는 하루에 100원입니다.\n'
    const put = await blobs.putFile(scope, source('연체료 정책.md', text))
    expect(put.status).toBe('ok')
    if (put.status !== 'ok') return
    const hash = sha(text)
    expect(put.value).toMatchObject({ sha256: hash, sizeBytes: Buffer.byteLength(text), created: true })
    expect(put.value.path).toBe(blobPath(temp.home, scope.workspaceId, hash))
    expect(put.value.path.endsWith(['sha256', hash.slice(0, 2), hash.slice(2, 4), hash].join(sep))).toBe(true)
    expect(readFileSync(put.value.path, 'utf8')).toBe(text)
  })

  it('같은 내용을 다시 넣으면 건너뛰고(created: false) 있던 파일을 건드리지 않습니다', async () => {
    const text = '회원 등급 안내\n'
    const first = await blobs.putFile(scope, source('a.txt', text))
    expect(first.status === 'ok' && first.value.created).toBe(true)
    if (first.status !== 'ok') return
    const before = statSync(first.value.path)

    const second = await blobs.putFile(scope, source('b.txt', text))
    expect(second.status === 'ok' && second.value.created).toBe(false)
    const third = await blobs.putFile(scope, source('c.txt', text), { expectedSha256: sha(text) })
    expect(third.status === 'ok' && third.value.created).toBe(false)
    const fourth = await blobs.putBytes(scope, Buffer.from(text))
    expect(fourth.status === 'ok' && fourth.value.created).toBe(false)

    const after = statSync(first.value.path)
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.size).toBe(before.size)
    expect(storedFiles()).toHaveLength(1)
  })

  it('넣은 뒤 임시 폴더에 남는 파일이 없습니다', async () => {
    await blobs.putFile(scope, source('a.txt', '대출'))
    await blobs.putFile(scope, source('b.txt', '대출'))
    await blobs.putBytes(scope, Buffer.from('반납'))
    expect(existsSync(temp.home.tmpDir) ? readdirSync(temp.home.tmpDir) : []).toEqual([])
  })

  it('미리 계산한 해시와 복사본의 해시가 다르면(읽는 중 바뀐 파일) conflict 로 실패하고 아무것도 남기지 않습니다', async () => {
    const path = source('바뀐 파일.txt', '예약 대기열 처음 내용')
    const wrong = sha('예약 대기열 다른 내용')
    const put = await blobs.putFile(scope, path, { expectedSha256: wrong })
    expect(put.status).toBe('failed')
    if (put.status !== 'failed') return
    expect(put.error.kind).toBe('conflict')
    expect(put.error.detail).toMatchObject({ side: 'source' })
    expect(storedFiles()).toEqual([])
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })

  it('없는 파일을 넣으면 not_found 실패(읽을 파일 쪽)로 돌려주고 예외를 던지지 않습니다', async () => {
    const put = await blobs.putFile(scope, join(work.path, '없는 파일.txt'))
    expect(put.status).toBe('failed')
    if (put.status !== 'failed') return
    expect(put.error.kind).toBe('not_found')
    expect(put.error.detail).toMatchObject({ side: 'source', code: 'ENOENT' })
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })

  it('보관소 자리를 만들 수 없으면 io 실패(보관소 쪽)로 돌려줍니다', async () => {
    // blobs 자리에 폴더가 아니라 파일이 있어 하위 폴더를 만들 수 없는 경우
    writeFileSync(temp.home.blobsDir, '폴더가 아닙니다')
    const put = await blobs.putFile(scope, source('a.txt', '반납 안내'))
    expect(put.status).toBe('failed')
    if (put.status !== 'failed') return
    expect(put.error.detail).toMatchObject({ side: 'store' })
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })

  it('해시만 계산할 수 있습니다(복사하지 않음)', async () => {
    const text = '회원증을 잃어버리면 안내 데스크에서 다시 발급합니다.\n'
    const digest = await blobs.hashFile(source('회원 안내.txt', text))
    expect(digest).toEqual({ status: 'ok', value: { sha256: sha(text), sizeBytes: Buffer.byteLength(text) } })
    expect(storedFiles()).toEqual([])
    const missing = await blobs.hashFile(join(work.path, '없음.txt'))
    expect(missing.status === 'failed' && missing.error.kind).toBe('not_found')
  })

  it('큰 파일도 흘려 읽어 넣습니다(여러 조각)', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024 + 17, 'late_fee_rule ')
    const path = join(work.path, 'big.bin')
    writeFileSync(path, big)
    const put = await blobs.putFile(scope, path, { expectedSha256: sha(big) })
    expect(put.status).toBe('ok')
    if (put.status !== 'ok') return
    expect(put.value).toMatchObject({ sha256: sha(big), sizeBytes: big.length, created: true })
    expect(sha(readFileSync(put.value.path))).toBe(sha(big))
  })

  it('has · pathOf · openRead · readBytes 로 다시 읽습니다', async () => {
    const text = '예약한 책은 3일 동안 보관합니다.\n'
    const hash = sha(text)
    expect(await blobs.has(scope, hash)).toEqual({ status: 'ok', value: false })
    const missing = await blobs.pathOf(scope, hash)
    expect(missing.status === 'failed' && missing.error.kind).toBe('not_found')
    const noStream = await blobs.openRead(scope, hash)
    expect(noStream.status === 'failed' && noStream.error.kind).toBe('not_found')

    const put = await blobs.putBytes(scope, Buffer.from(text))
    expect(put.status === 'ok' && put.value.created).toBe(true)
    expect(await blobs.has(scope, hash)).toEqual({ status: 'ok', value: true })
    expect(await blobs.pathOf(scope, hash)).toEqual({ status: 'ok', value: blobPath(temp.home, scope.workspaceId, hash) })

    const bytes = await blobs.readBytes(scope, hash)
    expect(bytes.status === 'ok' && Buffer.from(bytes.value).toString('utf8')).toBe(text)

    const stream = await blobs.openRead(scope, hash)
    expect(stream.status).toBe('ok')
    if (stream.status !== 'ok') return
    const chunks: Buffer[] = []
    for await (const chunk of stream.value as AsyncIterable<Buffer>) chunks.push(chunk)
    expect(Buffer.concat(chunks).toString('utf8')).toBe(text)
  })

  it('readBytes 는 상한을 넘으면 too_large 로 실패합니다', async () => {
    const put = await blobs.putBytes(scope, Buffer.from('연체료 합계 12300'))
    if (put.status !== 'ok') throw new Error('넣기 실패')
    const tooBig = await blobs.readBytes(scope, put.value.sha256, { maxBytes: 4 })
    expect(tooBig.status === 'failed' && tooBig.error.kind).toBe('too_large')
  })

  it('작업 공간마다 자리가 다릅니다(같은 내용도 따로 저장)', async () => {
    const other: Scope = { ...scope, workspaceId: 'ws_blobstoretest02' }
    const a = await blobs.putBytes(scope, Buffer.from('대출'))
    const b = await blobs.putBytes(other, Buffer.from('대출'))
    expect(a.status === 'ok' && a.value.created).toBe(true)
    expect(b.status === 'ok' && b.value.created).toBe(true)
    expect(storedFiles()).toHaveLength(2)
  })

  it('작업 공간 ID 나 해시의 모양이 틀리면 invalid_input 으로 거절합니다(경로를 벗어나지 못하게)', async () => {
    const evil: Scope = { ...scope, workspaceId: '../밖' as Scope['workspaceId'] }
    const put = await blobs.putBytes(evil, Buffer.from('대출'))
    expect(put.status === 'failed' && put.error.kind).toBe('invalid_input')
    const putFile = await blobs.putFile(evil, source('a.txt', '대출'))
    expect(putFile.status === 'failed' && putFile.error.kind).toBe('invalid_input')
    const has = await blobs.has(scope, '../../etc')
    expect(has.status === 'failed' && has.error.kind).toBe('invalid_input')
    const path = await blobs.pathOf(scope, 'ABCDEF')
    expect(path.status === 'failed' && path.error.kind).toBe('invalid_input')
    expect(storedFiles()).toEqual([])
  })

  it('이름 바꾸기가 EBUSY·EPERM 으로 막히면 짧게 다시 시도하고, 풀리면 넣습니다', async () => {
    const text = '무인 반납함은 24시간 엽니다.\n'
    let calls = 0
    const flaky = createBlobStore({
      home: temp.home,
      renameRetryDelaysMs: [5, 5, 5],
      rename: async (from, to) => {
        calls += 1
        if (calls <= 2) throw Object.assign(new Error('잠김(시험)'), { code: calls === 1 ? 'EBUSY' : 'EPERM' })
        renameSync(from, to)
      },
    })
    const put = await flaky.putFile(scope, source('a.txt', text))
    expect(put.status === 'ok' && put.value.created).toBe(true)
    expect(calls).toBe(3)
    expect(storedFiles()).toHaveLength(1)
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })

  it('다시 시도해도 계속 막히면 io 실패(보관소 쪽)로 돌려주고 임시 파일을 치웁니다', async () => {
    let calls = 0
    const stuck = createBlobStore({
      home: temp.home,
      renameRetryDelaysMs: [5, 5],
      rename: async () => {
        calls += 1
        throw Object.assign(new Error('잠김(시험)'), { code: 'EPERM' })
      },
    })
    const put = await stuck.putFile(scope, source('a.txt', '반납 안내'))
    expect(put.status).toBe('failed')
    if (put.status !== 'failed') return
    expect(put.error.kind).toBe('io')
    expect(put.error.detail).toMatchObject({ side: 'store', code: 'EPERM' })
    expect(calls).toBe(3)
    expect(storedFiles()).toEqual([])
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })

  it('다시 시도 대상이 아닌 오류는 바로 실패로 돌려줍니다', async () => {
    let calls = 0
    const broken = createBlobStore({
      home: temp.home,
      renameRetryDelaysMs: [5, 5],
      rename: async () => {
        calls += 1
        throw Object.assign(new Error('디스크가 참(시험)'), { code: 'ENOSPC' })
      },
    })
    const put = await broken.putBytes(scope, Buffer.from('반납 안내'))
    expect(put.status === 'failed' && put.error.detail).toMatchObject({ side: 'store', code: 'ENOSPC' })
    expect(calls).toBe(1)
  })

  it('넣는 사이에 다른 쪽이 같은 내용을 먼저 넣었으면 그 파일을 그대로 씁니다(created: false)', async () => {
    const text = '예약은 한 사람에 3권까지입니다.\n'
    const dest = blobPath(temp.home, scope.workspaceId, sha(text))
    const raced = createBlobStore({
      home: temp.home,
      rename: async () => {
        // 이름을 바꾸려는 순간 다른 쪽이 먼저 넣은 상황
        mkdirSync(join(dest, '..'), { recursive: true })
        writeFileSync(dest, text)
        throw Object.assign(new Error('이미 있음(시험)'), { code: 'EPERM' })
      },
    })
    const put = await raced.putFile(scope, source('a.txt', text))
    expect(put.status === 'ok' && put.value.created).toBe(false)
    expect(storedFiles()).toHaveLength(1)
    expect(readdirSync(temp.home.tmpDir)).toEqual([])
  })
})
