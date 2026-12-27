/**
 * 경로를 살피다가 난 오류를 쉬운 말로 옮기기 — 오류 코드 → 실패 결과.
 * 권한 없는 폴더는 이 PC(Windows)에서 시험용으로 만들기 어려워 함수에 오류 코드를 직접 줍니다.
 * 없는 경로와 등록 뒤 사라진 폴더는 실제 임시 폴더로 봅니다.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBlobStore } from '@ragdb/blobstore'
import { httpStatusOf, unwrap } from '@ragdb/core'
import { createTempDir, openTestStore, type TempDir, type TestStore } from '@ragdb/testkit'
import { createIngest, isPermissionError, pathCheckFailure, rootCheckFailure, rootScanFailure, type IngestService } from './index.ts'

function fsError(code: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`${code}: operation failed, stat 'X:\\example\\closed'`)
  error.code = code
  return error
}

describe('오류 코드 → 실패 결과', () => {
  it('등록: EACCES·EPERM 은 400 과 쉬운 말, 없는 경로는 404, 그 밖은 500 과 오류 코드', () => {
    for (const code of ['EACCES', 'EPERM']) {
      const result = pathCheckFailure(fsError(code), 'X:\\example\\closed')
      expect(result.error).toEqual({ kind: 'invalid_input', message: '이 경로를 읽을 권한이 없습니다: X:\\example\\closed' })
      expect(httpStatusOf(result.error.kind)).toBe(400)
    }
    for (const code of ['ENOENT', 'ENOTDIR']) {
      const result = pathCheckFailure(fsError(code), 'X:\\example\\nope')
      expect(result.error).toEqual({ kind: 'not_found', message: '경로를 찾을 수 없습니다: X:\\example\\nope' })
      expect(httpStatusOf(result.error.kind)).toBe(404)
    }
    const other = pathCheckFailure(fsError('EIO'), 'X:\\example\\broken')
    expect(other.error).toEqual({ kind: 'io', message: '경로를 확인하지 못했습니다(EIO): X:\\example\\broken', detail: { code: 'EIO' } })
    expect(httpStatusOf(other.error.kind)).toBe(500)
    // Node 의 원문이 메시지에 섞이지 않습니다.
    expect(other.error.message).not.toContain('operation failed')
    // Node 가 파일 시스템에 묻기 전에 거절한 값(NUL 글자 등)은 넣은 값의 문제입니다: 400. 값을 되적지 않습니다.
    const invalid = pathCheckFailure(fsError('ERR_INVALID_ARG_VALUE'), 'X:\\example\\a\0b')
    expect(invalid.error).toEqual({ kind: 'invalid_input', message: '경로에 쓸 수 없는 글자가 있습니다' })
    expect(httpStatusOf(invalid.error.kind)).toBe(400)
    // 오류 코드가 없는 예외
    expect(pathCheckFailure(new Error('boom'), 'X:\\example\\x').error).toEqual({ kind: 'io', message: '경로를 확인하지 못했습니다(코드 없음): X:\\example\\x' })
  })

  it('미리 보기·받기의 뿌리: 권한 오류는 400, 뿌리가 안 보이면 404', () => {
    for (const code of ['EACCES', 'EPERM']) {
      expect(rootCheckFailure(fsError(code), 'X:/example/closed').error).toEqual({ kind: 'invalid_input', message: '이 폴더를 읽을 권한이 없습니다: X:/example/closed' })
      expect(rootScanFailure(fsError(code), 'X:/example/closed').error).toEqual({ kind: 'invalid_input', message: '이 폴더를 읽을 권한이 없습니다: X:/example/closed' })
    }
    expect(rootCheckFailure(fsError('ENOENT'), 'X:/example/gone').error).toEqual({ kind: 'not_found', message: '수집 경로의 뿌리를 찾을 수 없습니다: X:/example/gone' })
    // 훑다가 난 그 밖의 오류는 지금처럼 io(500)입니다.
    expect(rootScanFailure(fsError('EIO'), 'X:/example/broken').error.kind).toBe('io')
    expect(isPermissionError(fsError('EACCES'))).toBe(true)
    expect(isPermissionError(fsError('ENOENT'))).toBe(false)
    expect(isPermissionError(null)).toBe(false)
  })
})

describe('실제 폴더로', () => {
  let t: TestStore
  let ingest: IngestService
  let temp: TempDir

  beforeEach(async () => {
    t = await openTestStore()
    ingest = createIngest({ store: t.store, blobStore: createBlobStore({ home: t.home }), clock: t.clock, ids: t.ids })
    temp = createTempDir('ragdb-ingest-fserr-')
  })

  afterEach(async () => {
    await t.cleanup()
    temp.cleanup()
  })

  it('없는 경로의 등록은 not_found 이고 수집 경로를 만들지 않습니다', async () => {
    const missing = join(temp.path, 'nope')
    const result = await ingest.registerSource(t.scope, { path: missing })
    expect(result).toMatchObject({ status: 'failed', error: { kind: 'not_found', message: `경로를 찾을 수 없습니다: ${missing}` } })
    expect(await t.store.db.selectFrom('source').select('id').execute()).toEqual([])
  })

  it('등록 뒤 폴더가 사라지면 미리 보기와 훑기가 not_found 이고 묶음을 만들지 않습니다', async () => {
    const dir = join(temp.path, '운영 문서')
    mkdirSync(dir)
    writeFileSync(join(dir, '연체료 규정.md'), '# 연체료 규정\n')
    const source = unwrap(await ingest.registerSource(t.scope, { path: dir }))
    rmSync(dir, { recursive: true })

    const expected = { status: 'failed', error: { kind: 'not_found', message: `수집 경로의 뿌리를 찾을 수 없습니다: ${source.rootPath}` } }
    expect(await ingest.preview(t.scope, source.sourceId)).toMatchObject(expected)
    expect(await ingest.scan(t.scope, source.sourceId)).toMatchObject(expected)
    expect(await t.store.db.selectFrom('batch').select('id').execute()).toEqual([])
  })
})
