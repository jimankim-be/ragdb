/**
 * @ragdb/blobstore — 내용 해시 보관소(파일). BlobStore 포트의 구현입니다.
 *
 * 지키는 것
 *   - 경로는 core 의 blobPath(home, workspaceId, sha256) — blobs/<workspace_id>/sha256/ab/cd/<해시>
 *   - 넣기: 임시 파일(home.tmpDir)에 쓰며 해시 계산 → 디스크에 내려쓰기 → 복사본에서 해시 다시 계산 → 이름 바꾸기.
 *     이름 바꾸기가 EPERM·EBUSY·EACCES 로 실패하면 짧게 다시 시도합니다.
 *   - 한 번 넣은 파일은 고치지 않습니다. 같은 해시가 이미 있으면 건드리지 않고 created: false 를 돌려줍니다.
 *   - blob 표의 줄은 여기서 적지 않습니다(수집이 자기 쓰기 트랜잭션에서 적습니다). 이 꾸러미는 장부를 모릅니다.
 *
 * 실패는 예외가 아니라 결과(PortResult)로 돌려줍니다. 넣기의 실패에는 어느 쪽 탓인지 detail.side 를 붙입니다:
 *   'source'  읽을 파일 쪽(없음, 잠김, 읽는 중 바뀜) — 부른 쪽은 그 파일만 '받지 않음'으로 적으면 됩니다
 *   'store'   보관소 쪽(디스크가 참, 임시 폴더를 못 씀) — 그 파일의 탓이 아니므로 받기 전체를 멈춰야 합니다
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  blobPath,
  failed,
  ok,
  type BlobPutOptions,
  type BlobPutResult,
  type BlobStore,
  type DataHome,
  type ErrorKind,
  type Failed,
  type FileDigest,
  type PartInfo,
  type PortResult,
  type Scope,
} from '@ragdb/core'

export const PART: PartInfo = { name: 'blobstore', label: '원본 보관소', implemented: true }

export interface BlobStoreDeps {
  home: DataHome
  /**
   * 임시 파일을 이름 바꾸기 전에 디스크에 내려쓸지(fsync). 기본 true.
   * 끄면 빨라지지만 전원이 나가면 장부에는 있고 파일은 덜 쓰인 원본이 생길 수 있습니다.
   */
  fsync?: boolean
  /** 이름 바꾸기를 다시 시도할 때 쉬는 시간(밀리초). 시험에서 줄입니다 */
  renameRetryDelaysMs?: readonly number[]
  /** 이름 바꾸기 함수. 시험에서 EPERM·EBUSY 를 흉내 낼 때만 줍니다(기본은 node:fs/promises 의 rename) */
  rename?: (from: string, to: string) => Promise<void>
}

/** 이름 바꾸기 재시도 사이의 쉬는 시간. 합쳐서 1.5초쯤 기다립니다 */
export const DEFAULT_RENAME_RETRY_DELAYS_MS: readonly number[] = [20, 40, 80, 160, 320, 640]

/** readBytes 의 기본 상한(64MB). 넘으면 too_large */
export const DEFAULT_READ_MAX_BYTES = 64 * 1024 * 1024

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const SHA256_HEX = /^[0-9a-f]{64}$/
const WORKSPACE_ID = /^ws_[0-9a-z_]+$/

type Side = 'source' | 'store'

function codeOf(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' ? code : ''
}

/** 파일 시스템 오류를 결과로 바꿉니다. 없는 파일은 not_found, 그 밖은 io */
function fsFailure(error: unknown, what: string, side: Side | null): Failed {
  const code = codeOf(error)
  const kind: ErrorKind = code === 'ENOENT' || code === 'ENOTDIR' ? 'not_found' : 'io'
  const message = `${what}: ${error instanceof Error ? error.message : String(error)}`
  return failed(kind, message, side === null ? { code } : { code, side })
}

class StoreSideError extends Error {
  readonly original: unknown
  constructor(original: unknown) {
    super('보관소 쪽 오류')
    this.original = original
  }
}

async function digestOf(absPath: string): Promise<FileDigest> {
  const hash = createHash('sha256')
  let sizeBytes = 0
  for await (const chunk of createReadStream(absPath) as AsyncIterable<Buffer>) {
    hash.update(chunk)
    sizeBytes += chunk.length
  }
  return { sha256: hash.digest('hex'), sizeBytes }
}

export function createBlobStore(deps: BlobStoreDeps): BlobStore {
  const { home } = deps
  const fsync = deps.fsync ?? true
  const retryDelays = deps.renameRetryDelaysMs ?? DEFAULT_RENAME_RETRY_DELAYS_MS
  const renameFile = deps.rename ?? rename

  /** 보관소 안의 자리. 작업 공간 ID 나 해시의 모양이 틀리면 null(경로를 벗어나지 못하게) */
  function locate(scope: Scope, sha256: string): string | null {
    if (!WORKSPACE_ID.test(scope.workspaceId) || !SHA256_HEX.test(sha256)) return null
    return blobPath(home, scope.workspaceId, sha256)
  }

  function badKey(scope: Scope, sha256: string): Failed {
    return failed('invalid_input', `작업 공간 ID 나 해시의 모양이 틀립니다: ${scope.workspaceId} / ${sha256}`)
  }

  function tempPath(): string {
    return join(home.tmpDir, `blob-${process.pid}-${randomUUID()}.part`)
  }

  async function discard(tmp: string): Promise<void> {
    await rm(tmp, { force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined)
  }

  /** 임시 파일을 제자리로 옮깁니다. 이미 있으면 임시 파일을 버리고 false */
  async function moveIntoPlace(tmp: string, dest: string): Promise<boolean> {
    if (existsSync(dest)) {
      await discard(tmp)
      return false
    }
    await mkdir(dirname(dest), { recursive: true })
    for (let attempt = 0; ; attempt += 1) {
      try {
        await renameFile(tmp, dest)
        return true
      } catch (error) {
        // 그 사이 다른 쪽이 같은 내용을 넣었으면 그것을 그대로 씁니다(내용이 같으므로 결과도 같습니다).
        if (existsSync(dest)) {
          await discard(tmp)
          return false
        }
        const delay = retryDelays[attempt]
        if (delay === undefined || !RETRY_CODES.has(codeOf(error))) throw error
        await sleep(delay)
      }
    }
  }

  async function hashFile(absPath: string): Promise<PortResult<FileDigest>> {
    try {
      return ok(await digestOf(absPath))
    } catch (error) {
      return fsFailure(error, '파일을 읽지 못했습니다', 'source')
    }
  }

  async function existing(dest: string, sha256: string): Promise<BlobPutResult> {
    const info = await stat(dest)
    return { sha256, sizeBytes: info.size, created: false, path: dest }
  }

  async function putFile(scope: Scope, absPath: string, options: BlobPutOptions = {}): Promise<PortResult<BlobPutResult>> {
    if (!WORKSPACE_ID.test(scope.workspaceId)) return badKey(scope, options.expectedSha256 ?? '')
    const expected = options.expectedSha256
    if (expected !== undefined) {
      if (!SHA256_HEX.test(expected)) return badKey(scope, expected)
      // 해시를 미리 알고 그 내용이 이미 있으면 복사하지 않습니다.
      const known = blobPath(home, scope.workspaceId, expected)
      if (existsSync(known)) {
        try {
          return ok(await existing(known, expected))
        } catch (error) {
          return fsFailure(error, '보관소의 파일을 읽지 못했습니다', 'store')
        }
      }
    }

    const tmp = tempPath()
    try {
      await mkdir(home.tmpDir, { recursive: true })
    } catch (error) {
      return fsFailure(error, '임시 폴더를 만들지 못했습니다', 'store')
    }

    let copied: FileDigest
    try {
      const out = await open(tmp, 'wx').catch((error: unknown) => {
        throw new StoreSideError(error)
      })
      try {
        const hash = createHash('sha256')
        let sizeBytes = 0
        for await (const chunk of createReadStream(absPath) as AsyncIterable<Buffer>) {
          hash.update(chunk)
          sizeBytes += chunk.length
          await out.write(chunk).catch((error: unknown) => {
            throw new StoreSideError(error)
          })
        }
        if (fsync) {
          await out.sync().catch((error: unknown) => {
            throw new StoreSideError(error)
          })
        }
        copied = { sha256: hash.digest('hex'), sizeBytes }
      } finally {
        await out.close().catch(() => undefined)
      }
    } catch (error) {
      await discard(tmp)
      if (error instanceof StoreSideError) return fsFailure(error.original, '보관소의 임시 파일에 쓰지 못했습니다', 'store')
      return fsFailure(error, '파일을 읽지 못했습니다', 'source')
    }

    if (expected !== undefined && copied.sha256 !== expected) {
      await discard(tmp)
      return failed('conflict', '읽는 중에 파일이 바뀌었습니다(미리 계산한 해시와 복사본의 해시가 다릅니다)', { side: 'source' })
    }

    // 복사본에서 해시를 다시 계산해 맞는지 봅니다.
    try {
      const reread = await digestOf(tmp)
      if (reread.sha256 !== copied.sha256 || reread.sizeBytes !== copied.sizeBytes) {
        await discard(tmp)
        return failed('io', '복사본의 해시가 읽으며 계산한 해시와 다릅니다', { side: 'store' })
      }
    } catch (error) {
      await discard(tmp)
      return fsFailure(error, '복사본을 다시 읽지 못했습니다', 'store')
    }

    const dest = blobPath(home, scope.workspaceId, copied.sha256)
    try {
      const created = await moveIntoPlace(tmp, dest)
      return ok({ ...copied, created, path: dest })
    } catch (error) {
      await discard(tmp)
      return fsFailure(error, '보관소로 옮기지 못했습니다', 'store')
    }
  }

  async function putBytes(scope: Scope, bytes: Uint8Array): Promise<PortResult<BlobPutResult>> {
    if (!WORKSPACE_ID.test(scope.workspaceId)) return badKey(scope, '')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const dest = blobPath(home, scope.workspaceId, sha256)
    const tmp = tempPath()
    try {
      if (existsSync(dest)) return ok({ sha256, sizeBytes: bytes.byteLength, created: false, path: dest })
      await mkdir(home.tmpDir, { recursive: true })
      const out = await open(tmp, 'wx')
      try {
        await out.writeFile(bytes)
        if (fsync) await out.sync()
      } finally {
        await out.close().catch(() => undefined)
      }
      const reread = await digestOf(tmp)
      if (reread.sha256 !== sha256) {
        await discard(tmp)
        return failed('io', '복사본의 해시가 넣은 바이트의 해시와 다릅니다', { side: 'store' })
      }
      const created = await moveIntoPlace(tmp, dest)
      return ok({ sha256, sizeBytes: bytes.byteLength, created, path: dest })
    } catch (error) {
      await discard(tmp)
      return fsFailure(error, '보관소에 쓰지 못했습니다', 'store')
    }
  }

  async function has(scope: Scope, sha256: string): Promise<PortResult<boolean>> {
    const dest = locate(scope, sha256)
    if (dest === null) return badKey(scope, sha256)
    return ok(existsSync(dest))
  }

  async function pathOf(scope: Scope, sha256: string): Promise<PortResult<string>> {
    const dest = locate(scope, sha256)
    if (dest === null) return badKey(scope, sha256)
    if (!existsSync(dest)) return failed('not_found', `보관소에 없는 원본입니다: ${sha256}`)
    return ok(dest)
  }

  async function openRead(scope: Scope, sha256: string): Promise<PortResult<Readable>> {
    const found = await pathOf(scope, sha256)
    if (found.status !== 'ok') return found
    return ok(createReadStream(found.value))
  }

  async function readBytes(scope: Scope, sha256: string, options: { maxBytes?: number } = {}): Promise<PortResult<Uint8Array>> {
    const found = await pathOf(scope, sha256)
    if (found.status !== 'ok') return found
    const maxBytes = options.maxBytes ?? DEFAULT_READ_MAX_BYTES
    try {
      const info = await stat(found.value)
      if (info.size > maxBytes) return failed('too_large', `원본이 상한(${maxBytes}바이트)보다 큽니다: ${info.size}바이트`, { sizeBytes: info.size, maxBytes })
      const data = await readFile(found.value)
      return ok(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    } catch (error) {
      return fsFailure(error, '보관소의 파일을 읽지 못했습니다', 'store')
    }
  }

  return { hashFile, putFile, putBytes, has, pathOf, openRead, readBytes }
}
