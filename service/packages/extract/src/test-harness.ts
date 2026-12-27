/**
 * 이 꾸러미의 시험이 같이 쓰는 작은 도우미. 제품 코드가 아닙니다(index.ts 가 내보내지 않습니다).
 * 시험 도우미 꾸러미(@ragdb/testkit)는 가져오지 않습니다 — 그것은 .test.ts 파일만 가져올 수 있습니다.
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { blocked, failed, ok, type BlobStore, type ExtractInput, type PortResult } from '@ragdb/core'
import type { ExtractProcessor, ProcessorInput, ProcessorOutput } from './processors/types.ts'

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function bytesOf(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'utf8'))
}

/** 파일을 쓰고, 그것을 읽으라는 입력을 돌려줍니다 */
export async function writeSource(dir: string, relPath: string, bytes: Uint8Array): Promise<ExtractInput & { absPath: string }> {
  const absPath = join(dir, ...relPath.split('/'))
  await mkdir(dirname(absPath), { recursive: true })
  await writeFile(absPath, bytes)
  return { sha256: sha256Hex(bytes), fileName: relPath.split('/').pop() as string, sizeBytes: bytes.length, absPath }
}

export interface FakeBlobStore extends BlobStore {
  /** 해시 → 절대 경로 */
  paths: Map<string, string>
  pathOfCalls: number
}

/** 보관소 대역: 해시로 경로만 찾아 줍니다. mode 'blocked' 면 아직 구현되지 않은 보관소처럼 굽니다 */
export function fakeBlobStore(mode: 'ready' | 'blocked' = 'ready'): FakeBlobStore {
  const paths = new Map<string, string>()
  const unused = async (): Promise<PortResult<never>> => blocked('시험 대역: 쓰지 않는 함수', 'implementation:blobstore')
  const fake: FakeBlobStore = {
    paths,
    pathOfCalls: 0,
    hashFile: unused,
    putFile: unused,
    putBytes: unused,
    has: async (_scope, sha256) => ok(paths.has(sha256)),
    async pathOf(_scope, sha256) {
      fake.pathOfCalls += 1
      if (mode === 'blocked') return blocked('blobstore: 아직 구현되지 않음', 'implementation:blobstore')
      const path = paths.get(sha256)
      return path === undefined ? failed('not_found', `보관소에 없는 해시입니다: ${sha256}`) : ok(path)
    },
    openRead: unused,
    readBytes: unused,
  }
  return fake
}

export interface CountingProcessor extends ExtractProcessor {
  calls: ProcessorInput[]
}

/** 불린 횟수를 세는 처리기. 기본은 바이트를 UTF-8 글로 그대로 옮깁니다 */
export function countingProcessor(options: { name?: string; version?: string; formats?: string[]; read?: (input: ProcessorInput) => Promise<ProcessorOutput> } = {}): CountingProcessor {
  const calls: ProcessorInput[] = []
  return {
    calls,
    info: { name: options.name ?? 'counting', version: options.version ?? '1', formats: options.formats ?? ['text', 'markdown', 'code'], grade: 'none' },
    maxBytes: (limits) => limits.textMaxBytes,
    config: (limits) => ({ textMaxBytes: limits.textMaxBytes }),
    async read(input) {
      calls.push(input)
      if (options.read !== undefined) return options.read(input)
      return { text: Buffer.from(input.bytes).toString('utf8'), method: 'text', pages: null }
    },
  }
}
