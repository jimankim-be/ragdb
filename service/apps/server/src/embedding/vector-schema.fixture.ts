/**
 * 시험용 vectors.db. 시험만 가져옵니다.
 *
 *   writeOldVectorFile   판을 올리기 전의 코드가 만들던 파일. 아래 문장은 그때의 코드에서 굳혀 둔 것이라 고치지 않습니다.
 *   seedVectorSet        지금 꼴의 세트 하나와 그 글들. build 와 search 도 가리키게 할 수 있습니다.
 */
import type { v1 } from '@ragdb/contract'
import { openDatabase, type SqliteHandle } from '@ragdb/store'
import { sql } from 'kysely'
import { metaKey, modelKeyOf, parseModelKey, readSet, RULE_NOW, writeMeta, type SetInfo, type VectorDatabase } from './vector-schema.ts'

const OLD_DDL = [
  `create table vec_doc (
        id integer primary key,
        workspace_id text not null,
        sha256 text not null,
        model_key text not null,
        dims integer not null,
        chunks integer not null,
        chars integer not null,
        truncated integer not null,
        embedded_at integer not null
      )`,
  'create unique index vec_doc_uq on vec_doc (workspace_id, model_key, sha256)',
  `create table vec_chunk (
        id integer primary key,
        doc_id integer not null,
        workspace_id text not null,
        model_key text not null,
        seq integer not null,
        line integer not null,
        start integer not null,
        preview text not null,
        vector blob not null
      )`,
  'create index vec_chunk_doc on vec_chunk (workspace_id, model_key, doc_id, seq)',
  'pragma user_version = 1',
]

export interface FixtureDoc {
  sha256: string
  /** 조각의 벡터. 빈 배열이면 조각이 없는 글 */
  vectors: Float32Array[]
  chars?: number
  truncated?: boolean
}

const bytesOf = (vector: Float32Array): Buffer => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)

async function insertDoc(handle: SqliteHandle<VectorDatabase>, workspaceId: string, modelKey: string, doc: FixtureDoc, extra: { rule?: number; skipped?: number }): Promise<void> {
  await handle.write(async (trx) => {
    const row = await trx
      .insertInto('vec_doc')
      .values({ workspace_id: workspaceId, sha256: doc.sha256, model_key: modelKey, dims: doc.vectors[0]?.length ?? 0, chunks: doc.vectors.length, chars: doc.chars ?? 100, truncated: doc.truncated === true ? 1 : 0, embedded_at: 1_000, ...extra })
      .returning('id')
      .executeTakeFirstOrThrow()
    for (const [seq, vector] of doc.vectors.entries()) {
      await trx.insertInto('vec_chunk').values({ doc_id: row.id, workspace_id: workspaceId, model_key: modelKey, seq, line: seq + 1, start: seq * 100, preview: `연체 안내 ${seq}`, vector: bytesOf(vector) }).execute()
    }
  })
}

export async function writeOldVectorFile(filePath: string, workspaceId: string, sets: Record<string, FixtureDoc[]>): Promise<void> {
  const handle = openDatabase<VectorDatabase>(filePath)
  try {
    for (const statement of OLD_DDL) await sql.raw(statement).execute(handle.db)
    for (const [modelKey, docs] of Object.entries(sets)) for (const doc of docs) await insertDoc(handle, workspaceId, modelKey, doc, {})
  } finally {
    await handle.close()
  }
}

export interface SeedSetInput {
  workspaceId: string
  /** 기본 fake:hash-ngram-v1 의 열쇠 */
  modelKey?: string
  docs: Array<FixtureDoc & { rule?: number; skipped?: number }>
  fails?: Array<{ sha256: string; reason: v1.EmbeddingFailReason; retryAt?: number | null }>
  /** 가리키게 할 것. 기본은 둘 다 */
  as?: Array<'build' | 'search'>
}

/** handle 은 ensureVectorSchema 를 지난 연결입니다 */
export async function seedVectorSet(handle: SqliteHandle<VectorDatabase>, input: SeedSetInput): Promise<SetInfo> {
  const modelKey = input.modelKey ?? modelKeyOf({ provider: 'fake', host: null, model: 'hash-ngram-v1' })
  const { workspaceId } = input
  const id = await handle.write(async (trx) => {
    const row = await trx
      .insertInto('vec_set')
      .values({ workspace_id: workspaceId, model_key: modelKey, ...parseModelKey(modelKey), digest: null, dims: input.docs[0]?.vectors[0]?.length ?? null, query_prefix: '', doc_prefix: '', probe: null, created_at: 1_000, completed_at: null })
      .returning('id')
      .executeTakeFirstOrThrow()
    for (const name of input.as ?? (['build', 'search'] as const)) await writeMeta(trx, metaKey[name](workspaceId), String(row.id))
    for (const fail of input.fails ?? []) {
      await trx.insertInto('vec_fail').values({ workspace_id: workspaceId, model_key: modelKey, sha256: fail.sha256, reason: fail.reason, code: null, times: 1, at: 1_000, retry_at: fail.retryAt ?? null }).execute()
    }
    return row.id
  })
  for (const { rule, skipped, ...doc } of input.docs) await insertDoc(handle, workspaceId, modelKey, doc, { rule: rule ?? RULE_NOW, skipped: skipped ?? 0 })
  return (await readSet(handle.db, workspaceId, id)) as SetInfo
}
