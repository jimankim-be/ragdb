/**
 * BlobStore 포트 — 내용 해시 보관소(파일).
 *
 * 불변 조건: 원본은 내용 해시 이름으로 한 번만 저장하고 고치지 않습니다.
 * 이 포트는 파일만 다룹니다. blob 표의 줄은 수집(ingest)이 자기 쓰기 트랜잭션 안에서 적습니다.
 * 구현: packages/blobstore (경로는 core 의 blobPath 를 씁니다).
 */
import type { Readable } from 'node:stream'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface FileDigest {
  /** 소문자 16진수 64자 */
  sha256: string
  sizeBytes: number
}

export interface BlobPutResult extends FileDigest {
  /** true 면 이번에 새로 저장함. false 면 이미 있어 건너뜀(blob 재사용) */
  created: boolean
  /** 보관소 안의 절대 경로 */
  path: string
}

export interface BlobPutOptions {
  /** 미리 계산한 해시. 주면 복사한 뒤 복사본의 해시가 이것과 같은지 봅니다(다르면 conflict 실패 — 읽는 중 바뀐 파일) */
  expectedSha256?: string
}

export interface BlobStore {
  /** 파일을 흘려 읽어 해시를 계산합니다(복사하지 않음). '위치만 기억' 방식과 바뀜 확인에 씁니다 */
  hashFile(absPath: string): Promise<PortResult<FileDigest>>
  /**
   * 파일을 보관소로 복사합니다: 임시 파일에 쓰며 해시 계산 → 복사본에서 해시 다시 계산 → 이름 바꾸기.
   * EPERM·EBUSY 는 짧게 다시 시도합니다. 이미 같은 해시가 있으면 created: false.
   */
  putFile(scope: Scope, absPath: string, options?: BlobPutOptions): Promise<PortResult<BlobPutResult>>
  /** 메모리의 바이트를 넣습니다(작은 것, 시험용) */
  putBytes(scope: Scope, bytes: Uint8Array): Promise<PortResult<BlobPutResult>>
  has(scope: Scope, sha256: string): Promise<PortResult<boolean>>
  /** 보관소 안의 절대 경로. 없으면 not_found 실패 */
  pathOf(scope: Scope, sha256: string): Promise<PortResult<string>>
  openRead(scope: Scope, sha256: string): Promise<PortResult<Readable>>
  /** 통째로 읽습니다. maxBytes 를 넘으면 too_large 실패 */
  readBytes(scope: Scope, sha256: string, options?: { maxBytes?: number }): Promise<PortResult<Uint8Array>>
}
