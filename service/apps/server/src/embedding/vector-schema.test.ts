/**
 * vectors.db 의 판 올리기 — 옛 파일을 열어도 벡터가 그대로이고, 도중에 끊기거나 모르는 판이면 아무것도 지우지 않습니다.
 */
import { once } from 'node:events'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WORKER_EXEC_ARGV } from '@ragdb/core'
import { openDatabase, type SqliteHandle } from '@ragdb/store'
import { createTempDir, type TempDir } from '@ragdb/testkit'
import { sql } from 'kysely'
import { prefixesFor, prefixMark } from './prefix.ts'
import { seedVectorSet, writeOldVectorFile } from './vector-schema.fixture.ts'
import {
  decodeRetry,
  decodeTrying,
  encodeRetry,
  encodeTrying,
  ensureVectorSchema,
  isLocalSet,
  metaKey,
  modelKeyOf,
  orphanModelKeys,
  parseModelKey,
  readMeta,
  readSets,
  VectorSchemaError,
  vectorSchemaState,
  writeMeta,
  type VectorDatabase,
} from './vector-schema.ts'

const WS = 'ws_library'
const BGE = 'ollama:bge-m3:c800-80'
const GEMMA = 'ollama:embeddinggemma:300m:c800-80'
const ARCTIC = 'ollama:snowflake-arctic-embed2:c800-80'
const API = 'openai:embed.library.example:embed-small:c800-80'

let temp: TempDir
let file: string
const opened: Array<SqliteHandle<VectorDatabase>> = []

beforeEach(() => {
  temp = createTempDir('ragdb-vec-schema-')
  file = join(temp.path, 'vectors.db')
})
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.close()
  temp.cleanup()
})

function open(options: { readonly?: boolean } = {}): SqliteHandle<VectorDatabase> {
  const handle = openDatabase<VectorDatabase>(file, options)
  opened.push(handle)
  return handle
}

const vec = (...values: number[]): Float32Array => Float32Array.from(values)
const rowsOf = async (handle: SqliteHandle<VectorDatabase>) => (await sql`select id, doc_id, workspace_id, model_key, seq, line, start, preview, hex(vector) as v from vec_chunk order by id`.execute(handle.db)).rows
const userVersion = async (handle: SqliteHandle<VectorDatabase>): Promise<number> => (await sql<{ user_version: number }>`pragma user_version`.execute(handle.db)).rows[0]?.user_version ?? -1
const names = async (handle: SqliteHandle<VectorDatabase>): Promise<string[]> => (await sql<{ name: string }>`select name from sqlite_master where name not like 'sqlite_%' order by name`.execute(handle.db)).rows.map((row) => row.name)
const columns = async (handle: SqliteHandle<VectorDatabase>, table: string) => (await sql`select name, type, "notnull", dflt_value, pk from pragma_table_info(${table}) order by cid`.execute(handle.db)).rows

describe('판 올리기', () => {
  it('새 파일과 옛 파일을 올린 것의 꼴이 같고, user_version 은 1 로 남습니다', async () => {
    const fresh = open()
    expect(await vectorSchemaState(fresh.db)).toBe('new')
    expect(await ensureVectorSchema(fresh)).toEqual({ from: 'new' })
    expect(await ensureVectorSchema(fresh)).toEqual({ from: 'ready' })
    const tables = ['vec_doc', 'vec_chunk', 'vec_meta', 'vec_set', 'vec_fail', 'vec_part', 'text_sig']
    const shape = { names: await names(fresh), columns: await Promise.all(tables.map((table) => columns(fresh, table))), version: await userVersion(fresh) }

    file = join(temp.path, 'old.db')
    await writeOldVectorFile(file, WS, { [BGE]: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    const old = open()
    expect(await vectorSchemaState(old.db)).toBe('old')
    expect(await ensureVectorSchema(old)).toEqual({ from: 'old' })
    expect({ names: await names(old), columns: await Promise.all(tables.map((table) => columns(old, table))), version: await userVersion(old) }).toEqual(shape)
    expect([shape.version, await readMeta(old.db, 'schema')]).toEqual([1, '2'])
  })

  it('옛 줄과 벡터의 바이트가 그대로이고, model_key 마다 세트가 생기며, 지금 설정의 것이 build 이자 search 가 됩니다', async () => {
    await writeOldVectorFile(file, WS, {
      [BGE]: [
        { sha256: 'a', vectors: [vec(0.6, 0.8), vec(1, 0)] },
        { sha256: 'b', vectors: [vec(0, 1)] },
        { sha256: 'blank', vectors: [] },
      ],
      [GEMMA]: [{ sha256: 'a', vectors: [vec(1, 0, 0)] }],
      [ARCTIC]: [{ sha256: 'a', vectors: [vec(1, 0)] }],
      [API]: [{ sha256: 'a', vectors: [vec(0, 1)] }],
    })
    const handle = open()
    const before = await rowsOf(handle)
    await ensureVectorSchema(handle, { current: new Map([[WS, BGE]]) })
    expect(await rowsOf(handle)).toEqual(before)
    expect(before).toHaveLength(6)

    const docs = await handle.db.selectFrom('vec_doc').select(['sha256', 'rev', 'skipped', 'rule']).where('model_key', '=', BGE).orderBy('sha256').execute()
    expect(docs).toEqual([
      { sha256: 'a', rev: 0, skipped: 0, rule: 1 },
      { sha256: 'b', rev: 0, skipped: 0, rule: 1 },
    ])
    // 조각이 없던 글은 '못 만든 글'이 됩니다.
    expect(await handle.db.selectFrom('vec_fail').selectAll().execute()).toEqual([{ workspace_id: WS, model_key: BGE, sha256: 'blank', reason: 'empty', code: null, times: 1, at: 1_000, retry_at: null }])

    const sets = await readSets(handle.db, WS)
    expect(sets.search).toMatchObject({ modelKey: BGE, provider: 'ollama', host: null, model: 'bge-m3', dims: 2, digest: null, queryPrefix: '', docPrefix: '' })
    expect(sets.build).toEqual(sets.search)
    const all = await handle.db.selectFrom('vec_set').select(['model_key', 'host', 'model', 'dims', 'query_prefix', 'doc_prefix']).orderBy('model_key').execute()
    expect(all).toEqual([
      { model_key: BGE, host: null, model: 'bge-m3', dims: 2, query_prefix: '', doc_prefix: '' },
      // 문서 앞말 없이 만든 옛 벡터에는 질문에도 앞말을 붙이지 않습니다.
      { model_key: GEMMA, host: null, model: 'embeddinggemma:300m', dims: 3, query_prefix: '', doc_prefix: '' },
      // 문서 앞말이 없는 모델은 벡터를 그대로 쓰고 질문 앞말만 채웁니다.
      { model_key: ARCTIC, host: null, model: 'snowflake-arctic-embed2', dims: 2, query_prefix: 'query: ', doc_prefix: '' },
      { model_key: API, host: 'embed.library.example', model: 'embed-small', dims: 2, query_prefix: '', doc_prefix: '' },
    ])
    expect(await readSets(handle.db, 'ws_other')).toEqual({ search: null, build: null })
  })

  it('지금 설정과 맞는 세트가 없으면 아무것도 가리키지 않습니다', async () => {
    await writeOldVectorFile(file, WS, { [BGE]: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    const handle = open()
    await ensureVectorSchema(handle, { current: new Map([[WS, API]]) })
    expect(await readSets(handle.db, WS)).toEqual({ search: null, build: null })
    expect(await orphanModelKeys(handle.db)).toEqual([])
  })

  it('여러 스레드가 함께 열어도 한 번만 올라갑니다', async () => {
    for (const kind of ['old', 'new'] as const) {
      file = join(temp.path, `${kind}.db`)
      if (kind === 'old') await writeOldVectorFile(file, WS, { [BGE]: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
      const workers = [1, 2, 3].map(() => new Worker(new URL('./vector-schema.worker-fixture.ts', import.meta.url), { execArgv: [...WORKER_EXEC_ARGV], workerData: { file } }))
      await Promise.all(workers.map((worker) => once(worker, 'message')))
      const exits = workers.map((worker) => once(worker, 'exit'))
      const answers = workers.map((worker) => once(worker, 'message'))
      for (const worker of workers) worker.postMessage('go')
      expect((await Promise.all(answers)).flat()).toEqual(['ready', 'ready', 'ready'])
      await Promise.all(exits)
      expect(await open().db.selectFrom('vec_set').select('model_key').execute()).toEqual(kind === 'old' ? [{ model_key: BGE }] : [])
    }
  })

  it('올리는 도중에 끊기면 옛 꼴로 남고, 다시 열면 올라갑니다', async () => {
    await writeOldVectorFile(file, WS, { [BGE]: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    const handle = open()
    const before = await names(handle)
    // 거래의 끝에서 끊깁니다.
    const cut: Pick<typeof handle, 'db' | 'write'> = {
      db: handle.db,
      write: (fn, options) =>
        handle.write(async (trx) => {
          await fn(trx)
          throw new Error('끊김')
        }, options),
    }
    await expect(ensureVectorSchema(cut)).rejects.toThrow('끊김')
    expect([await vectorSchemaState(handle.db), await names(handle), (await columns(handle, 'vec_doc')).length]).toEqual(['old', before, 9])
    expect(await ensureVectorSchema(handle)).toEqual({ from: 'old' })
    expect(await rowsOf(handle)).toHaveLength(1)
  })

  it('모르는 판이면 지우지 않고 오류를 냅니다', async () => {
    const handle = open()
    await ensureVectorSchema(handle)
    await seedVectorSet(handle, { workspaceId: WS, docs: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    await writeMeta(handle.db, 'schema', '99')
    await expect(ensureVectorSchema(handle)).rejects.toBeInstanceOf(VectorSchemaError)
    expect(await rowsOf(handle)).toHaveLength(1)
    await writeMeta(handle.db, 'schema', '2')
    await sql`pragma user_version = 7`.execute(handle.db)
    await expect(ensureVectorSchema(handle)).rejects.toBeInstanceOf(VectorSchemaError)
    // 표가 있는데 판이 0 인 것도 새 파일로 보지 않습니다.
    await sql`pragma user_version = 0`.execute(handle.db)
    await expect(ensureVectorSchema(handle)).rejects.toBeInstanceOf(VectorSchemaError)
    expect(await rowsOf(handle)).toHaveLength(1)
  })

  it('읽기 전용 연결로 판을 봅니다', async () => {
    await writeOldVectorFile(file, WS, { [BGE]: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    expect(await vectorSchemaState(open({ readonly: true }).db)).toBe('old')
    await ensureVectorSchema(open())
    expect(await vectorSchemaState(open({ readonly: true }).db)).toBe('ready')
  })
})

describe('판 번호(gen)', () => {
  it('글을 넣고 지울 때마다 오르고, 같은 id 를 다시 쓴 줄도 rev 로 구별됩니다', async () => {
    const handle = open()
    await ensureVectorSchema(handle)
    await seedVectorSet(handle, { workspaceId: WS, docs: [{ sha256: 'a', vectors: [vec(1, 0)] }, { sha256: 'b', vectors: [vec(0, 1)] }] })
    const last = async () => handle.db.selectFrom('vec_doc').select(['id', 'rev']).orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow()
    const before = await last()
    expect([await readMeta(handle.db, 'gen'), before.rev]).toEqual(['2', 2])
    await handle.db.deleteFrom('vec_doc').where('id', '=', before.id).execute()
    expect(await readMeta(handle.db, 'gen')).toBe('3')
    // rev 와 rule 을 모르는 옛 코드의 넣기
    await sql`insert into vec_doc (workspace_id, sha256, model_key, dims, chunks, chars, truncated, embedded_at) values (${WS}, 'c', ${BGE}, 2, 1, 10, 0, 1)`.execute(handle.db)
    expect(await last()).toEqual({ id: before.id, rev: 4 })
    expect(await handle.db.selectFrom('vec_doc').select('rule').where('sha256', '=', 'c').executeTakeFirst()).toEqual({ rule: 1 })
  })

  it('vec_set 에 없는 줄의 열쇠를 찾습니다(지우다 끊긴 것)', async () => {
    const handle = open()
    await ensureVectorSchema(handle)
    const set = await seedVectorSet(handle, { workspaceId: WS, docs: [{ sha256: 'a', vectors: [vec(1, 0)] }] })
    await handle.db.deleteFrom('vec_set').where('id', '=', set.id).execute()
    expect(await orphanModelKeys(handle.db)).toEqual([{ workspaceId: WS, modelKey: set.modelKey }])
    // 가리키던 세트가 없어지면 null 입니다.
    expect(await readSets(handle.db, WS)).toEqual({ search: null, build: null })
  })
})

describe('열쇠와 표시', () => {
  it('model_key 를 짓고 읽습니다', () => {
    for (const [identity, key] of [
      [{ provider: 'ollama', host: null, model: 'qwen3-embedding:0.6b' }, 'ollama:qwen3-embedding:0.6b:c800-80'],
      [{ provider: 'openai', host: '127.0.0.1:1234', model: 'demo-embed:v2' }, 'openai:127.0.0.1:1234:demo-embed:v2:c800-80'],
      [{ provider: 'openai', host: '[::1]:1234', model: 'demo-embed' }, 'openai:[::1]:1234:demo-embed:c800-80'],
      [{ provider: 'openai', host: 'embed.library.example', model: 'embed-small' }, API],
      [{ provider: 'fake', host: null, model: 'hash-ngram-v1' }, 'fake:hash-ngram-v1:c800-80'],
    ] as const) {
      expect(modelKeyOf(identity)).toBe(key)
      expect(parseModelKey(key)).toEqual(identity)
    }
    const gemma = { provider: 'ollama', host: null, model: 'embeddinggemma:300m' }
    const marked = modelKeyOf(gemma, { docPrefix: prefixesFor(gemma.model).doc, digest: `sha256:${'ab'.repeat(32)}` })
    expect(marked).toBe(`${GEMMA}:p-${prefixMark('title: none | text: ')}:d-abababababab`)
    expect(parseModelKey(marked)).toEqual(gemma)
    expect(parseModelKey('무엇인지 모름')).toEqual({ provider: 'unknown', host: null, model: '무엇인지 모름' })
  })

  it('이 PC 의 세트와 바깥의 세트를 가릅니다', () => {
    expect(isLocalSet(parseModelKey(BGE))).toBe(true)
    expect(isLocalSet(parseModelKey('openai:127.0.0.1:1234:demo-embed:c800-80'))).toBe(true)
    expect(isLocalSet(parseModelKey('openai:[::1]:1234:demo-embed:c800-80'))).toBe(true)
    expect(isLocalSet(parseModelKey(API))).toBe(false)
    expect(isLocalSet(parseModelKey('무엇인지 모름'))).toBe(false)
  })

  it('다시 해 볼 때와 해 보던 글을 적고 읽습니다', async () => {
    const handle = open()
    await ensureVectorSchema(handle)
    await writeMeta(handle.db, metaKey.retry(WS), encodeRetry({ at: 5_000, times: 1, code: 'busy' }))
    await writeMeta(handle.db, metaKey.retry(WS), encodeRetry({ at: 9_000, times: 2, code: 'model-missing' }))
    expect(decodeRetry(await readMeta(handle.db, metaKey.retry(WS)))).toEqual({ at: 9_000, times: 2, code: 'model-missing' })
    await writeMeta(handle.db, metaKey.retry(WS), null)
    expect(decodeRetry(await readMeta(handle.db, metaKey.retry(WS)))).toBeNull()
    expect(decodeTrying(encodeTrying({ sha256: 'abc', times: 3 }))).toEqual({ sha256: 'abc', times: 3 })
    expect([decodeTrying('이상한 값'), decodeRetry('1,2')]).toEqual([null, null])
  })

  it('앞말은 태그와 앞의 길을 떼고 찾고, 모르는 모델에는 없습니다', () => {
    expect(prefixesFor('nomic-embed-text:latest')).toEqual({ query: 'search_query: ', doc: 'search_document: ' })
    expect(prefixesFor('nomic-embed-text-v2-moe').doc).toBe('search_document: ')
    expect(prefixesFor('demo/multilingual-e5-large').query).toBe('query: ')
    expect(prefixesFor('bge-m3:latest')).toEqual({ query: '', doc: '' })
    expect(prefixesFor('embed-small')).toEqual({ query: '', doc: '' })
  })
})
