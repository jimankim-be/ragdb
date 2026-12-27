import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTempHome, type TempHome } from '@ragdb/store/testing'
import { buildApp } from './app.ts'
import { assembleServices, DEFAULT_WORKER_ASSEMBLY, PARTS, type Services } from './main.ts'
import { loadWorkerAssembly, noHandlerOutcome } from '@ragdb/core'

let temp: TempHome
let services: Services

beforeEach(async () => {
  temp = await createTempHome('ragdb-server-')
  services = await assembleServices({ home: temp.home, init: true })
})

afterEach(async () => {
  await services.close()
  await temp.cleanup()
})

describe('조립 지점', () => {
  it('장부가 없으면 init 없이 열지 않습니다', async () => {
    const empty = await createTempHome('ragdb-server-empty-')
    try {
      await expect(assembleServices({ home: empty.home })).rejects.toMatchObject({ kind: 'not_found' })
    } finally {
      await empty.cleanup()
    }
  })

  it('부품 여섯 개를 조립하고 구현 여부를 알립니다', () => {
    expect(services.parts.map((part) => part.name)).toEqual(['blobstore', 'ingest', 'jobs', 'extract', 'search', 'queries'])
    expect(PARTS).toBe(services.parts)
  })

  it('포트를 열지 않고 요청을 받습니다: 없는 주소는 404 와 { message }', async () => {
    const app = await buildApp(services)
    try {
      const response = await app.inject({ method: 'GET', url: '/api/none?x=1' })
      expect(response.statusCode).toBe(404)
      expect(response.headers['content-type']).toContain('application/json')
      expect(response.json()).toEqual({ message: '없는 주소입니다: GET /api/none' })
    } finally {
      await app.close()
    }
  })

  it('일꾼 조립 모듈을 경로로 불러 조립합니다(흐름의 걸음마다 처리기가 있습니다)', async () => {
    const scope = { workspaceId: services.firstRun!.workspaceId, projectId: services.firstRun!.projectId, memberId: services.firstRun!.ownerId, role: 'owner' as const }
    const assembly = await loadWorkerAssembly(DEFAULT_WORKER_ASSEMBLY, { homeRoot: temp.root, scope, workerId: 'w1' })
    expect(Object.keys(assembly.handlers)).toEqual(['receive_files', 'extract_blob', 'index_text', 'finish_batch', 'expand_archive', 'expand_mail', 'drift_sync', 'doc_kind_sync', 'embed_sync', 'text_sig_sync'])
    expect(noHandlerOutcome('extract_blob')).toEqual({ status: 'blocked', reason: '처리기가 없는 작업 종류입니다: extract_blob', needs: 'handler:extract_blob' })
    await assembly.close()
  })
})
