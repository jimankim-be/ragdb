/**
 * 파일을 한 번 흘려 읽어 받기에 필요한 것을 한꺼번에 계산합니다.
 *
 *   sha256        내용 해시(원본의 이름)
 *   gitBlobId     git 이 이 내용에 매기는 blob ID(`blob <크기>\0<내용>` 의 해시). 커밋에 든 것과 견주어 '깨끗한지' 봅니다
 *   head          앞머리 바이트(비밀 값 모양 찾기와 종류 판별에 씁니다)
 *
 * 읽는 동안 파일이 바뀌었는지는 읽기 전후의 크기·고친 시각과 실제로 읽은 바이트 수로 봅니다.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { findSecrets, findSecretsInBytes, SECRET_SCAN_LIMIT_BYTES, type SecretFinding } from '@ragdb/core'

export interface FileFacts {
  sha256: string
  sizeBytes: number
  mtimeMs: number
  /** git blob ID. 계산하지 않았으면 null */
  gitBlobId: string | null
  head: Buffer
}

export interface DigestOptions {
  /** git blob ID 를 계산할 해시 방식. 저장소의 ID 길이로 정합니다(40자 sha1, 64자 sha256). null 이면 계산하지 않음 */
  gitAlgo: 'sha1' | 'sha256' | null
}

/** 읽는 동안 파일이 바뀐 것을 알릴 때 던집니다 */
export class ChangedWhileReading extends Error {}

/** 보통 파일이 아니게 됐을 때(그 사이 링크나 폴더로 바뀜) */
export class NotARegularFile extends Error {}

export function gitAlgoOf(blobId: string | null | undefined): 'sha1' | 'sha256' | null {
  if (blobId == null) return null
  if (blobId.length === 40) return 'sha1'
  if (blobId.length === 64) return 'sha256'
  return null
}

export async function digestFile(absPath: string, options: DigestOptions): Promise<FileFacts> {
  const before = await lstat(absPath)
  if (!before.isFile()) throw new NotARegularFile(absPath)
  const sha = createHash('sha256')
  const git = options.gitAlgo === null ? null : createHash(options.gitAlgo).update(`blob ${before.size}\0`)
  const headParts: Buffer[] = []
  let headBytes = 0
  let read = 0
  for await (const chunk of createReadStream(absPath) as AsyncIterable<Buffer>) {
    sha.update(chunk)
    git?.update(chunk)
    read += chunk.length
    if (headBytes < SECRET_SCAN_LIMIT_BYTES) {
      const part = chunk.length > SECRET_SCAN_LIMIT_BYTES - headBytes ? chunk.subarray(0, SECRET_SCAN_LIMIT_BYTES - headBytes) : chunk
      headParts.push(part)
      headBytes += part.length
    }
  }
  const after = await lstat(absPath)
  if (read !== before.size || after.size !== before.size || Math.trunc(after.mtimeMs) !== Math.trunc(before.mtimeMs)) {
    throw new ChangedWhileReading(absPath)
  }
  return {
    sha256: sha.digest('hex'),
    sizeBytes: read,
    mtimeMs: Math.trunc(before.mtimeMs),
    gitBlobId: git === null ? null : git.digest('hex'),
    head: Buffer.concat(headParts),
  }
}

/**
 * 앞머리에서 비밀 값의 확실한 모양을 찾습니다(core 의 규칙 한 벌).
 * UTF-16 으로 적힌 글(BOM 이 있는 것)은 글자로 풀어서 한 번 더 봅니다 — 바이트만 보면 글자 사이의 0 때문에 찾지 못합니다.
 */
export function secretFindingsOf(head: Buffer): SecretFinding[] {
  const found = new Map<string, SecretFinding>()
  const add = (findings: SecretFinding[]): void => {
    for (const finding of findings) {
      const have = found.get(finding.ruleId)
      if (have === undefined || finding.count > have.count) found.set(finding.ruleId, finding)
    }
  }
  add(findSecretsInBytes(head))
  if (head.length >= 2) {
    const little = head[0] === 0xff && head[1] === 0xfe
    const big = head[0] === 0xfe && head[1] === 0xff
    if (little || big) {
      const even = head.length - (head.length % 2)
      const body = Buffer.from(head.subarray(2, even))
      if (big) body.swap16()
      add(findSecrets(body.toString('utf16le')))
    }
  }
  return [...found.values()].sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0))
}
