import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { failed, ok, type Extractor, type Ingest, type JobHandler, type LeasedJob, type SearchIndex } from '@ragdb/core'
import { openTestStore, type TestStore } from '@ragdb/testkit'
import { createPipelineHandlers } from './pipeline.ts'

let t: TestStore

beforeEach(async () => {
  t = await openTestStore()
})

afterEach(async () => {
  await t.cleanup()
})

describe('읽기 걸음(extract_blob)', () => {
  it('색인이 안 되면 같은 묶음의 index_text 로 다시 시도합니다(묶음이 없으면 명령줄 받기가 그 작업을 남긴 채 끝납니다)', async () => {
    const { item, revision } = await t.seed.item({ path: '안내/연체 안내.md', content: '연체료 안내' })
    const extractor = {
      extractBlob: async () => ok({ status: 'done', method: 'text', outputPath: 'x', failure: null, reused: false, chars: 6 }),
      readText: async () => ok({ text: '연체료 안내', derivationId: 'drv_x', outputPath: 'x' }),
    } as unknown as Extractor
    const search = { indexRevision: async () => failed('internal', 'database is locked'), removeUnits: async () => ok({ removed: 0 }) } as unknown as SearchIndex
    const handlers = createPipelineHandlers({ store: t.store, ingest: {} as Ingest, extractor, search, clock: t.clock })
    const job = { kind: 'extract_blob', batchId: item.first_batch_id, attempt: 1, payload: { sha256: revision.sha256, fileName: '연체 안내.md', sizeBytes: 16, itemId: item.id, revisionId: revision.id } } as unknown as LeasedJob
    const outcome = await handlers.extract_blob?.({ scope: t.scope } as unknown as Parameters<JobHandler>[0], job)
    expect(outcome).toMatchObject({ status: 'done', next: [{ kind: 'index_text', batchId: item.first_batch_id, payload: { revisionId: revision.id } }] })
  })
})
