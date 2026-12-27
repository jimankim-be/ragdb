/**
 * vectors.db 의 꼴과 판 올리기.
 *
 * `pragma user_version` 은 늘 1 입니다. 옛 코드는 1 이 아니면 표를 지우고 다시 만들기 때문에, 올리면 옛 판으로 되돌아갔을 때
 * 벡터가 모두 사라집니다. 진짜 판은 vec_meta 의 'schema' 에 적습니다.
 *
 *   새 파일(user_version 0, 표 없음)      새 꼴로 만듭니다
 *   user_version 1, vec_meta 없음        표 · 열 · 트리거를 더하기만 합니다. vec_chunk 는 건드리지 않습니다
 *   schema 2                             그대로
 *   그 밖                                 지우지 않고 VectorSchemaError. 뜻으로 찾기만 쉽니다
 *
 * 올리기는 거래 하나(begin immediate)입니다. 중간에 끊기면 옛 꼴 그대로 남고, 다른 프로세스가 먼저 올렸으면 그대로 둡니다.
 */
import type { v1 } from '@ragdb/contract'
import { RagdbError } from '@ragdb/core'
import { openSharedDatabase, type SqliteHandle } from '@ragdb/store'
import { sql, type Generated, type Kysely, type Transaction } from 'kysely'
import type { ChunkSettings } from '../export/chunking.ts'
import { NO_PREFIX, prefixesFor, prefixMark } from './prefix.ts'
import { isLoopbackHost } from './providers.ts'

export const VECTOR_USER_VERSION = 1
export const VECTOR_SCHEMA = '2'

/** 조각 설정. 바꾸면 벡터를 다시 계산합니다(model_key 에 들어 있습니다) */
export const EMBED_CHUNK: ChunkSettings = { maxChars: 800, overlapChars: 80 }
/** 글 하나에서 벡터를 만드는 조각 수의 한도(넘으면 앞부분만) */
export const MAX_CHUNKS_PER_DOC = 300
/** 조각 규칙(vec_doc.rule). 새로 만드는 줄은 RULE_NOW */
export const RULE_REDO = 0
export const RULE_OLD = 1
export const RULE_NOW = 2

// ───────────────────────────── 표 ─────────────────────────────

export interface VecMetaTable {
  key: string
  value: string
}

export interface VecDocTable {
  id: Generated<number>
  workspace_id: string
  sha256: string
  model_key: string
  dims: number
  chunks: number
  chars: number
  truncated: 0 | 1
  embedded_at: number
  /** 이 줄이 들어온 때의 gen. 트리거가 적습니다 */
  rev: Generated<number>
  /** 빠진 조각 수 */
  skipped: Generated<number>
  /** RULE_REDO · RULE_OLD · RULE_NOW. 적지 않으면 RULE_OLD 입니다 */
  rule: Generated<number>
}

export interface VecChunkTable {
  id: Generated<number>
  doc_id: number
  workspace_id: string
  model_key: string
  seq: number
  line: number
  start: number
  preview: string
  vector: Buffer
}

export interface VecSetTable {
  id: Generated<number>
  workspace_id: string
  model_key: string
  provider: string
  host: string | null
  model: string
  digest: string | null
  dims: number | null
  query_prefix: string
  doc_prefix: string
  probe: Buffer | null
  created_at: number
  completed_at: number | null
}

export interface VecFailTable {
  workspace_id: string
  model_key: string
  sha256: string
  reason: v1.EmbeddingFailReason
  code: string | null
  times: number
  at: number
  /** null 이면 저절로 다시 하지 않습니다 */
  retry_at: number | null
}

export interface VecPartTable {
  set_id: number
  sha256: string
  seq: number
  text_hash: string
  /** null 이면 뺀 조각 */
  vector: Buffer | null
}

export interface TextSigTable {
  workspace_id: string
  sha256: string
  version: number
  chars: number
  sig: Buffer | null
  at: number
}

export interface VectorDatabase {
  vec_meta: VecMetaTable
  vec_doc: VecDocTable
  vec_chunk: VecChunkTable
  vec_set: VecSetTable
  vec_fail: VecFailTable
  vec_part: VecPartTable
  text_sig: TextSigTable
}

export type VectorDb = Kysely<VectorDatabase> | Transaction<VectorDatabase>

/** 옛 판(schema 가 없던 때)의 표. 새 파일도 여기서 시작해 UPGRADE 를 지납니다 — 꼴이 둘로 갈리지 않게 */
const BASE: readonly string[] = [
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
]

const UPGRADE: readonly string[] = [
  'create table vec_meta (key text primary key, value text not null) without rowid',
  'alter table vec_doc add column rev integer not null default 0',
  'alter table vec_doc add column skipped integer not null default 0',
  'alter table vec_doc add column rule integer not null default 1',
  `create table vec_set (
    id integer primary key,
    workspace_id text not null,
    model_key text not null,
    provider text not null,
    host text,
    model text not null,
    digest text,
    dims integer,
    query_prefix text not null default '',
    doc_prefix text not null default '',
    probe blob,
    created_at integer not null,
    completed_at integer,
    unique (workspace_id, model_key)
  )`,
  `create table vec_fail (
    workspace_id text not null,
    model_key text not null,
    sha256 text not null,
    reason text not null,
    code text,
    times integer not null,
    at integer not null,
    retry_at integer,
    primary key (workspace_id, model_key, sha256)
  ) without rowid`,
  `create table vec_part (
    set_id integer not null,
    sha256 text not null,
    seq integer not null,
    text_hash text not null,
    vector blob,
    primary key (set_id, sha256, seq)
  ) without rowid`,
  `create table text_sig (
    workspace_id text not null,
    sha256 text not null,
    version integer not null,
    chars integer not null,
    sig blob,
    at integer not null,
    primary key (workspace_id, sha256)
  ) without rowid`,
  "insert into vec_meta (key, value) values ('gen', '0')",
  // 판 번호를 코드가 아니라 트리거가 올립니다. 쓰는 자리가 여럿이고 옛 코드가 쓸 수도 있습니다.
  `create trigger vec_doc_add after insert on vec_doc begin
    update vec_meta set value = cast(value as integer) + 1 where key = 'gen';
    update vec_doc set rev = (select cast(value as integer) from vec_meta where key = 'gen') where id = new.id;
  end`,
  `create trigger vec_doc_gone after delete on vec_doc begin
    update vec_meta set value = cast(value as integer) + 1 where key = 'gen';
  end`,
]

// ───────────────────────────── 판 ─────────────────────────────

/** 모르는 판의 vectors.db. 파일은 그대로 둡니다 */
export class VectorSchemaError extends RagdbError {
  constructor() {
    super('conflict', '벡터 파일(vectors.db)이 이 프로그램이 모르는 판입니다. 파일은 그대로 두었습니다. 더 새로운 판의 프로그램으로 열어 주세요.')
    this.name = 'VectorSchemaError'
  }
}

/** new 새 파일 · old 올리기 전 · ready 지금 꼴 · unknown 모르는 판 */
export type VectorSchemaState = 'new' | 'old' | 'ready' | 'unknown'

/** 파일을 바꾸지 않고 판만 봅니다. 읽기 전용 연결(finder)은 'ready' 일 때만 읽습니다 */
export async function vectorSchemaState(db: VectorDb): Promise<VectorSchemaState> {
  // 한 문장으로 읽습니다. 나눠 읽으면 그 사이에 다른 프로세스가 올린 것이 뒤섞여 보입니다.
  const seen = (
    await sql<{ version: number; doc: number; meta: number }>`
      select (select user_version from pragma_user_version) as version,
             exists (select 1 from sqlite_master where type = 'table' and name = 'vec_doc') as doc,
             exists (select 1 from sqlite_master where type = 'table' and name = 'vec_meta') as meta
    `.execute(db)
  ).rows[0]
  if (seen === undefined) return 'unknown'
  if (Number(seen.version) === 0) return Number(seen.doc) === 0 && Number(seen.meta) === 0 ? 'new' : 'unknown'
  if (Number(seen.version) !== VECTOR_USER_VERSION || Number(seen.doc) === 0) return 'unknown'
  if (Number(seen.meta) === 0) return 'old'
  return (await readMeta(db, 'schema')) === VECTOR_SCHEMA ? 'ready' : 'unknown'
}

export interface EnsureVectorSchemaOptions {
  /**
   * 작업 공간마다 지금 설정의 model_key(modelKeyOf 에 docPrefix 를 주지 않은 것). 옛 파일을 올릴 때 이것과 맞는 세트가
   * build 이자 search 가 됩니다. 장부를 거래 안에서 읽지 않게 부르기 전에 구해 줍니다.
   */
  current?: ReadonlyMap<string, string>
}

/** 꼴을 맞춥니다(없으면 만들고, 옛것이면 올립니다). 모르는 판이면 VectorSchemaError */
export async function ensureVectorSchema(handle: Pick<SqliteHandle<VectorDatabase>, 'db' | 'write'>, options: EnsureVectorSchemaOptions = {}): Promise<{ from: VectorSchemaState }> {
  if ((await vectorSchemaState(handle.db)) === 'ready') {
    await adoptStrayRows(handle, options.current ?? new Map())
    return { from: 'ready' }
  }
  return handle.write(async (trx) => {
    // 잠금을 잡은 뒤 다시 봅니다. 다른 프로세스가 먼저 올렸을 수 있습니다.
    const from = await vectorSchemaState(trx)
    if (from === 'ready') return { from }
    if (from === 'unknown') throw new VectorSchemaError()
    if (from === 'new') for (const statement of BASE) await sql.raw(statement).execute(trx)
    for (const statement of UPGRADE) await sql.raw(statement).execute(trx)
    if (from === 'old') await adoptOldRows(trx, options.current ?? new Map())
    await writeMeta(trx, 'schema', VECTOR_SCHEMA)
    await sql.raw(`pragma user_version = ${VECTOR_USER_VERSION}`).execute(trx)
    return { from }
  })
}

/** vectors.db 를 쓰기로 열고 꼴을 맞춥니다(없으면 만듭니다) */
export async function openVectorFile(filePath: string, options: EnsureVectorSchemaOptions = {}): Promise<SqliteHandle<VectorDatabase>> {
  const handle = await openSharedDatabase<VectorDatabase>(filePath)
  try {
    // 지운 글의 앞부분이 파일의 빈자리에 남지 않게 합니다(비밀 의심이 된 글, 지운 자료).
    await sql.raw('pragma secure_delete = on').execute(handle.db)
    await ensureVectorSchema(handle, options)
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}

/** 옛 줄 이어받기: model_key 마다 세트를 만들고, 조각이 없는 글은 '못 만든 글'로 옮깁니다 */
async function adoptOldRows(trx: Transaction<VectorDatabase>, current: ReadonlyMap<string, string>, only?: { workspaceId: string; modelKey: string }): Promise<void> {
  const groups = await trx
    .selectFrom('vec_doc')
    .$if(only !== undefined, (query) => query.where('workspace_id', '=', only?.workspaceId ?? '').where('model_key', '=', only?.modelKey ?? ''))
    .select((eb) => ['workspace_id', 'model_key', eb.fn.min<number>('embedded_at').as('first'), eb.fn.max<number>('dims').as('dims')])
    .groupBy(['workspace_id', 'model_key'])
    .orderBy('workspace_id')
    .orderBy('model_key')
    .execute()
  for (const group of groups) {
    const identity = parseModelKey(group.model_key)
    const wanted = prefixesFor(identity.model)
    // 문서 앞말이 있는 모델의 옛 벡터는 앞말 없이 만든 것입니다. 질문에도 붙이지 않아야 서로 맞습니다.
    const prefixes = wanted.doc === '' ? wanted : NO_PREFIX
    const set = await trx
      .insertInto('vec_set')
      .values({
        id: await nextSetId(trx),
        workspace_id: group.workspace_id,
        model_key: group.model_key,
        provider: identity.provider,
        host: identity.host,
        model: identity.model,
        digest: null,
        dims: Number(group.dims) > 0 ? Number(group.dims) : null,
        query_prefix: prefixes.query,
        doc_prefix: prefixes.doc,
        probe: null,
        created_at: Number(group.first),
        completed_at: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
    // 이미 가리키는 세트가 있으면 설정에 맞추는 것(align)이 고릅니다.
    if (current.get(group.workspace_id) === group.model_key && (await readMeta(trx, metaKey.build(group.workspace_id))) === null) {
      await writeMeta(trx, metaKey.build(group.workspace_id), String(set.id))
      await writeMeta(trx, metaKey.search(group.workspace_id), String(set.id))
    }
  }
  await sql`
    insert or ignore into vec_fail (workspace_id, model_key, sha256, reason, code, times, at, retry_at)
    select workspace_id, model_key, sha256, 'empty', null, 1, embedded_at, null from vec_doc where chunks = 0
  `.execute(trx)
  await trx.deleteFrom('vec_doc').where('chunks', '=', 0).execute()
}

/**
 * 이미 올린 파일을 옛 판의 프로그램이 열어 만든 벡터를 이어받습니다. 옛 판은 vec_set 을 모르므로 그 줄은 세트 없이 남고,
 * 그대로 두면 지우다 만 것으로 보고 지웁니다. 지금 설정의 모델 것만 받고, 우리가 버린 세트의 줄(dropped 표시)은 받지 않습니다.
 */
async function adoptStrayRows(handle: Pick<SqliteHandle<VectorDatabase>, 'db' | 'write'>, current: ReadonlyMap<string, string>): Promise<void> {
  const isStray = async (db: VectorDb, workspaceId: string, modelKey: string): Promise<boolean> =>
    (await db.selectFrom('vec_doc').select('id').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey).limit(1).executeTakeFirst()) !== undefined &&
    (await db.selectFrom('vec_set').select('id').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey).executeTakeFirst()) === undefined &&
    (await readMeta(db, metaKey.dropped(workspaceId, modelKey))) === null
  for (const [workspaceId, modelKey] of current) {
    if (!(await isStray(handle.db, workspaceId, modelKey))) continue
    await handle.write(async (trx) => {
      if (await isStray(trx, workspaceId, modelKey)) await adoptOldRows(trx, current, { workspaceId, modelKey })
    })
  }
}

// ───────────────────────────── vec_meta ─────────────────────────────

/** vec_meta 의 열쇠. 'schema' · 'gen' · 'set-id' 말고는 작업 공간마다 하나씩입니다 */
export const metaKey = {
  /** 있으면 멈춘 것 */
  paused: (workspaceId: string): string => `paused:${workspaceId}`,
  /** encodeRetry */
  retry: (workspaceId: string): string => `retry:${workspaceId}`,
  /** 만드는 세트의 id */
  build: (workspaceId: string): string => `build:${workspaceId}`,
  /** 찾는 세트의 id */
  search: (workspaceId: string): string => `search:${workspaceId}`,
  /** 줄인 묶음 크기와 그 뒤로 잘된 차례(encodeBatch) */
  batch: (workspaceId: string): string => `batch:${workspaceId}`,
  /** encodeTrying */
  trying: (workspaceId: string): string => `trying:${workspaceId}`,
  /** 계산하는 곳의 오류로 차례를 잇달아 막은 글과 그 횟수(encodeTrying 의 꼴) */
  stall: (workspaceId: string): string => `stall:${workspaceId}`,
  /** 버린 세트의 열쇠. 글의 줄을 다 지우면 없앱니다. 이것이 없는 줄은 옛 판이 만든 것입니다 */
  dropped: (workspaceId: string, modelKey: string): string => `dropped:${workspaceId}:${modelKey}`,
  /** 지금까지 쓴 가장 큰 세트 번호(작업 공간과 상관없이 하나). 지운 세트의 번호를 다시 쓰면 늦게 온 답이 새 세트의 것으로 보입니다 */
  lastSet: 'set-id',
}

export async function readMeta(db: VectorDb, key: string): Promise<string | null> {
  return (await db.selectFrom('vec_meta').select('value').where('key', '=', key).executeTakeFirst())?.value ?? null
}

/** value 가 null 이면 지웁니다 */
export async function writeMeta(db: VectorDb, key: string, value: string | null): Promise<void> {
  if (value === null) {
    await db.deleteFrom('vec_meta').where('key', '=', key).execute()
    return
  }
  await db
    .insertInto('vec_meta')
    .values({ key, value })
    .onConflict((oc) => oc.column('key').doUpdateSet({ value }))
    .execute()
}

/** 새 세트의 번호. 지운 세트의 번호를 다시 쓰지 않습니다 */
export async function nextSetId(trx: Transaction<VectorDatabase>): Promise<number> {
  const max = await trx.selectFrom('vec_set').select((eb) => eb.fn.max<number | null>('id').as('id')).executeTakeFirst()
  const id = Math.max(Number(max?.id ?? 0), Number((await readMeta(trx, metaKey.lastSet)) ?? 0)) + 1
  await writeMeta(trx, metaKey.lastSet, String(id))
  return id
}

export interface RetryMark {
  /** 다시 해 볼 시각 */
  at: number
  /** 잇달아 안 된 횟수 */
  times: number
  code: v1.EmbedErrorCode
}

export function encodeRetry(mark: RetryMark): string {
  return `${mark.at},${mark.times},${mark.code}`
}

export function decodeRetry(value: string | null): RetryMark | null {
  const found = value === null ? null : /^(\d+),(\d+),([a-z-]+)$/.exec(value)
  return found === null ? null : { at: Number(found[1]), times: Number(found[2]), code: found[3] as v1.EmbedErrorCode }
}

export interface TryingMark {
  sha256: string
  times: number
}

export function encodeTrying(mark: TryingMark): string {
  return `${mark.sha256},${mark.times}`
}

export function decodeTrying(value: string | null): TryingMark | null {
  const found = value === null ? null : /^([^,]+),(\d+)$/.exec(value)
  return found === null ? null : { sha256: found[1] as string, times: Number(found[2]) }
}

export interface BatchMark {
  /** 한 번에 보낼 조각 */
  size: number
  /** 이 크기로 잇달아 잘된 차례 */
  good: number
}

export function encodeBatch(mark: BatchMark): string {
  return mark.good === 0 ? String(mark.size) : `${mark.size},${mark.good}`
}

export function decodeBatch(value: string | null): BatchMark | null {
  const found = value === null ? null : /^([1-9]\d*)(?:,(\d+))?$/.exec(value)
  return found === null ? null : { size: Number(found[1]), good: Number(found[2] ?? 0) }
}

// ───────────────────────────── 세트 ─────────────────────────────

/** 벡터 한 벌의 정체(vec_set 한 줄) */
export interface SetInfo {
  id: number
  workspaceId: string
  modelKey: string
  provider: string
  host: string | null
  model: string
  digest: string | null
  dims: number | null
  queryPrefix: string
  docPrefix: string
  completedAt: number | null
}

export interface SetPair {
  /** 찾는 세트 */
  search: SetInfo | null
  /** 만드는 세트. 갈아타는 중이 아니면 search 와 같습니다 */
  build: SetInfo | null
}

function toSetInfo(row: { [K in keyof VecSetTable]: K extends 'id' ? number : VecSetTable[K] }): SetInfo {
  return {
    id: Number(row.id),
    workspaceId: row.workspace_id,
    modelKey: row.model_key,
    provider: row.provider,
    host: row.host,
    model: row.model,
    digest: row.digest,
    dims: row.dims === null ? null : Number(row.dims),
    queryPrefix: row.query_prefix,
    docPrefix: row.doc_prefix,
    completedAt: row.completed_at === null ? null : Number(row.completed_at),
  }
}

/** 세트 하나. 지워졌거나 다른 작업 공간의 것이면 null */
export async function readSet(db: VectorDb, workspaceId: string, setId: number): Promise<SetInfo | null> {
  const row = await db.selectFrom('vec_set').selectAll().where('id', '=', setId).where('workspace_id', '=', workspaceId).executeTakeFirst()
  return row === undefined ? null : toSetInfo(row)
}

/** 만드는 세트와 찾는 세트 */
export async function readSets(db: VectorDb, workspaceId: string): Promise<SetPair> {
  const rows = await db
    .selectFrom('vec_set as s')
    .innerJoin('vec_meta as m', (join) => join.on((eb) => eb('m.value', '=', sql<string>`cast(s.id as text)`)))
    .selectAll('s')
    .select('m.key')
    .where('s.workspace_id', '=', workspaceId)
    .where('m.key', 'in', [metaKey.build(workspaceId), metaKey.search(workspaceId)])
    .execute()
  const at = (key: string): SetInfo | null => {
    const row = rows.find((one) => one.key === key)
    return row === undefined ? null : toSetInfo(row)
  }
  return { search: at(metaKey.search(workspaceId)), build: at(metaKey.build(workspaceId)) }
}

/** 이 PC 안에서 계산한 세트인가(글이 밖으로 나가지 않았는가) */
export function isLocalSet(set: Pick<SetInfo, 'provider' | 'host'>): boolean {
  if (set.provider === 'ollama' || set.provider === 'fake') return true
  return set.host !== null && isLoopbackHost(set.host.replace(/:\d+$/, ''))
}

/** vec_set 에 없는 줄의 model_key. 지우다 끊긴 것이므로 마저 지웁니다 */
export async function orphanModelKeys(db: VectorDb): Promise<Array<{ workspaceId: string; modelKey: string }>> {
  const rows = await db
    .selectFrom('vec_doc as d')
    .select(['d.workspace_id', 'd.model_key'])
    .distinct()
    .where((eb) => eb.not(eb.exists(eb.selectFrom('vec_set as s').select('s.id').whereRef('s.workspace_id', '=', 'd.workspace_id').whereRef('s.model_key', '=', 'd.model_key'))))
    .execute()
  return rows.map((row) => ({ workspaceId: row.workspace_id, modelKey: row.model_key }))
}

// ───────────────────────────── model_key ─────────────────────────────

const CHUNK_KEY = `c${EMBED_CHUNK.maxChars}-${EMBED_CHUNK.overlapChars}`

export interface ModelIdentity {
  provider: string
  /** openai 갈래의 호스트(포트 포함). 그 밖에는 null */
  host: string | null
  model: string
}

/**
 * 벡터 한 벌의 열쇠: `ollama:bge-m3:c800-80`, `openai:<호스트>:<모델>:c800-80`. 옛 코드가 쓰던 꼴 그대로입니다.
 * 문서 앞말이 있으면 `:p-<여덟 글자>`, 이름은 같은데 모델이 바뀐 것을 가르려면 `:d-<digest 열두 글자>` 가 뒤에 붙습니다.
 */
export function modelKeyOf(identity: ModelIdentity, marks: { docPrefix?: string; digest?: string } = {}): string {
  const base = [identity.provider, ...(identity.host === null ? [] : [identity.host]), identity.model, CHUNK_KEY].join(':')
  const prefix = marks.docPrefix === undefined || marks.docPrefix === '' ? '' : `:p-${prefixMark(marks.docPrefix)}`
  const digest = marks.digest === undefined ? '' : `:d-${marks.digest.replace(/^sha256:/, '').slice(0, 12)}`
  return `${base}${prefix}${digest}`
}

/** 열쇠에서 어디의 무슨 모델인지 읽습니다. 모르는 꼴이면 provider 'unknown' 에 열쇠를 통째로 둡니다(던지지 않습니다) */
export function parseModelKey(modelKey: string): ModelIdentity {
  const found = /^(ollama|openai|fake):(.+?):c\d+-\d+(?::p-[^:]+)?(?::d-[^:]+)?$/.exec(modelKey)
  if (found === null) return { provider: 'unknown', host: null, model: modelKey }
  const [, provider, rest] = found as unknown as [string, string, string]
  if (provider !== 'openai') return { provider, host: null, model: rest }
  const parts = /^((?:\[[^\]]+\]|[^:]+)(?::\d{1,5})?):(.+)$/.exec(rest)
  return parts === null ? { provider, host: null, model: rest } : { provider, host: parts[1] as string, model: parts[2] as string }
}
