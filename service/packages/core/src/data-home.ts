/**
 * 데이터 폴더.
 *
 *   뿌리        환경 변수 RAGDB_HOME, 없으면 <사용자 홈>/.ragdb
 *   장부        workspace.db (WAL)
 *   낱말 색인   search.db
 *   원본        blobs/<workspace_id>/sha256/ab/cd/<해시>
 *   읽어 낸 글  derived/<workspace_id>/text/<해시 앞 2자>/<해시>.<처리기>@<판>.<설정 해시 앞 8자>.md
 *
 * 이 모듈은 경로만 계산합니다. 폴더를 만들지 않습니다(만드는 것은 `ragdb init` 과 각 구현).
 */
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface DataHome {
  /** 뿌리의 절대 경로 */
  root: string
  /** 뿌리를 어디서 정했나 */
  from: 'env' | 'default' | 'explicit'
  workspaceDb: string
  searchDb: string
  blobsDir: string
  derivedDir: string
  logsDir: string
  tmpDir: string
}

export const HOME_ENV = 'RAGDB_HOME'
export const DEFAULT_HOME_DIRNAME = '.ragdb'

const SHA256_HEX = /^[0-9a-f]{64}$/

function layout(root: string, from: DataHome['from']): DataHome {
  return {
    root,
    from,
    workspaceDb: join(root, 'workspace.db'),
    searchDb: join(root, 'search.db'),
    blobsDir: join(root, 'blobs'),
    derivedDir: join(root, 'derived'),
    logsDir: join(root, 'logs'),
    tmpDir: join(root, 'tmp'),
  }
}

/** 환경 변수에서 데이터 폴더를 정합니다. 시험에서는 env 에 임시 폴더를 넣어 줍니다 */
export function resolveDataHome(env: Record<string, string | undefined> = process.env): DataHome {
  const fromEnv = env[HOME_ENV]?.trim()
  if (fromEnv !== undefined && fromEnv !== '') return layout(resolve(fromEnv), 'env')
  return layout(join(homedir(), DEFAULT_HOME_DIRNAME), 'default')
}

/** 경로를 직접 주어 데이터 폴더를 정합니다 */
export function dataHomeAt(root: string): DataHome {
  return layout(resolve(root), 'explicit')
}

function assertSha256(sha256: string): void {
  if (!SHA256_HEX.test(sha256)) throw new Error(`sha256 해시(소문자 16진수 64자)가 아닙니다: ${sha256}`)
}

/** 보관소의 키. 객체 저장소로 옮길 때도 그대로 씁니다: <workspace_id>/sha256/<해시> */
export function blobKey(workspaceId: string, sha256: string): string {
  assertSha256(sha256)
  return `${workspaceId}/sha256/${sha256}`
}

/** 원본의 파일 경로: blobs/<workspace_id>/sha256/ab/cd/<해시> */
export function blobPath(home: DataHome, workspaceId: string, sha256: string): string {
  assertSha256(sha256)
  return join(home.blobsDir, workspaceId, 'sha256', sha256.slice(0, 2), sha256.slice(2, 4), sha256)
}

export interface DerivedTextKey {
  workspaceId: string
  /** 원본의 내용 해시 */
  sha256: string
  /** 처리기 이름(영문 소문자·숫자·줄표) */
  processor: string
  /** 처리기 판 */
  processorVersion: string
  /** 설정 해시(16진수). 앞 8자만 파일 이름에 씁니다 */
  configHash: string
}

const SAFE_NAME = /^[0-9a-z][0-9a-z._-]*$/

/** 읽어 낸 글의 상대 경로(뿌리 기준, 구분자 /). derivation.output_path 에 이 값을 적습니다 */
export function derivedTextRelPath(key: DerivedTextKey): string {
  assertSha256(key.sha256)
  if (!SAFE_NAME.test(key.processor)) throw new Error(`처리기 이름에 쓸 수 없는 글자가 있습니다: ${key.processor}`)
  if (!SAFE_NAME.test(key.processorVersion)) throw new Error(`처리기 판에 쓸 수 없는 글자가 있습니다: ${key.processorVersion}`)
  if (!/^[0-9a-f]{8,}$/.test(key.configHash)) throw new Error(`설정 해시(16진수 8자 이상)가 아닙니다: ${key.configHash}`)
  const name = `${key.sha256}.${key.processor}@${key.processorVersion}.${key.configHash.slice(0, 8)}.md`
  return `derived/${key.workspaceId}/text/${key.sha256.slice(0, 2)}/${name}`
}

/** 읽어 낸 글의 절대 경로 */
export function derivedTextPath(home: DataHome, key: DerivedTextKey): string {
  return join(home.root, ...derivedTextRelPath(key).split('/'))
}
