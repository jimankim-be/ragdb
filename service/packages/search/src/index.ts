/**
 * @ragdb/search — 낱말 색인과 검색. SearchIndex 포트의 구현입니다.
 *
 *   tokenizer.ts   토큰화(NFC, 한글 2글자 조각, 식별자 분해, 소문자)
 *   query.ts       질의 변환(같은 토큰화, 구 검색, 앞부분 일치)
 *   words.ts       낱말마다 찾기(일부만 맞은 것까지, MCP 의 search_text)
 *   snippet.ts     원문에서 맞은 자리를 다시 찾아 발췌를 만듦(위치와 줄 번호)
 *   search-db.ts   search.db 의 표(search_unit, FTS5 search_fts)와 열기
 *   index.ts       포트 구현(이 파일)
 *
 * 지키는 것
 *   - search.db 의 모든 줄에 workspace_id 가 있고, 모든 질의에 작업 공간 조건을 겁니다.
 *   - 색인에 넣을 자료와 검색 결과는 store 의 조회 범위 조각(visibleItems · bodyVisibleItems)으로만 고릅니다.
 *     자료 표를 직접 읽지 않습니다. '비밀 의심' · 격리 · '정리 공간에서 뺌' 자료는 색인에 넣지 않습니다.
 *   - 프로젝트 조건은 색인에 두지 않습니다. 색인에서 후보를 뽑은 뒤 **조회 시점에** 장부로 거릅니다
 *     (bodyVisibleItems(scope) — 프로젝트 연결, 공개 범위, 비밀·격리 표시, 그리고 '지금 판인가').
 *   - 색인 상태는 derivation 의 종류 'fts' 한 줄입니다(input_key = 단위 ID).
 *   - 장부 쓰기는 store.write, search.db 쓰기는 그 파일의 write 만 씁니다. 두 파일은 한 트랜잭션이 아니므로
 *     search.db 를 먼저 쓰고 장부에 적습니다. 사이에 꺼지면 status 가 어긋남을 알려 주고 reindex 가 맞춥니다.
 *   - 읽기만 하는 부름(search · status)은 search.db 를 만들지 않습니다.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import type { IdFactory, ItemId, RevisionId, SourceId, WorkspaceId } from '@ragdb/contract'
import {
  INDEX_UNIT_KINDS,
  failed,
  failedFrom,
  ok,
  withProject,
  type Clock,
  type Closeable,
  type DataHome,
  type Extractor,
  type Failed,
  type IndexStatus,
  type IndexUnit,
  type PartInfo,
  type PortResult,
  type Scope,
  type SearchHit,
  type SearchIndex,
  type SearchRequest,
  type SearchResult,
  type SearchSnippet,
} from '@ragdb/core'
import { bodyVisibleItems, filterBodyVisibleItemIds, visibleItems, type Database, type Store } from '@ragdb/store'
import { sql, type Kysely, type Transaction } from 'kysely'
import { parseQuery, type QueryTerm } from './query.ts'
import { firstScore, parseWords, rerankPool, selectCandidates, textBoost, wordWeights, type RankedCandidate, type WordCandidate, type WordSearchHit, type WordSearchRequest, type WordSearchResult } from './words.ts'
import { FTS_TOKENIZE, SEARCH_SCHEMA_VERSION, deleteUnitRows, isCorruptError, openSearchDb, optimizeFts, type SearchDatabase, type SearchHandle } from './search-db.ts'
import { buildSnippets } from './snippet.ts'
import { MAX_TERM_LENGTH, TOKENIZER_VERSION, normalizeText, toIndexStream } from './tokenizer.ts'

export { parseQuery, type ParsedQuery, type QueryPhrase, type QueryTerm } from './query.ts'
export { buildSnippets, MAX_SNIPPETS, MAX_SNIPPET_CHARS } from './snippet.ts'
export { normalizeText, scanTokens, toIndexStream, tokenize, type Token, type TokenKind } from './tokenizer.ts'
export { FTS_TOKENIZE, SEARCH_SCHEMA_VERSION } from './search-db.ts'

export const PART: PartInfo = { name: 'search', label: '낱말 색인과 검색', implemented: true }

/** derivation 에 적는 처리기 이름과 판 */
export const FTS_PROCESSOR = 'fts5-bigram'
export const FTS_PROCESSOR_VERSION = '1'
/** 본문이 이보다 길면 앞부분만 색인합니다(search_unit.truncated 에 표시) */
export const MAX_INDEX_CHARS = 4_000_000
/** 색인의 모양을 정하는 설정. 하나라도 바뀌면 해시가 달라지고, 그 전에 색인한 단위는 status 에서 '낡음'으로 셉니다 */
export const FTS_CONFIG = {
  schema: SEARCH_SCHEMA_VERSION,
  tokenizer: TOKENIZER_VERSION,
  ftsTokenize: FTS_TOKENIZE,
  maxTermLength: MAX_TERM_LENGTH,
  maxIndexChars: MAX_INDEX_CHARS,
  columns: ['title', 'path', 'body'],
} as const
export const FTS_CONFIG_HASH = createHash('sha256').update(JSON.stringify(FTS_CONFIG)).digest('hex').slice(0, 16)

/** 순위의 열 가중치(bm25): 제목 · 경로 · 본문 */
export const RANK_WEIGHTS = { title: 4, path: 2, body: 1 } as const
export const DEFAULT_SEARCH_LIMIT = 20
export const MAX_SEARCH_LIMIT = 200

/** indexRevision 이 색인하지 않고 넘어간 까닭 */
export const INDEX_SKIP_REASONS = ['not-visible', 'not-current', 'secret-suspect', 'quarantined', 'sensitivity-excluded', 'no-text', 'metadata-only'] as const
export type IndexSkipReason = (typeof INDEX_SKIP_REASONS)[number]

export interface SearchIndexDeps {
  store: Store
  home: DataHome
  /** 읽어 낸 글을 가져올 때 씁니다(readText) */
  extractor: Extractor
  clock: Clock
  ids: IdFactory
}

const LEDGER_CHUNK = 500
const REINDEX_CHUNK = 200
/** 장부에서 색인할 단위를 한 번에 읽어 오는 수(자료 ID 순으로 이어 읽습니다) */
const TARGET_PAGE = 5000

type LedgerDb = Kysely<Database> | Transaction<Database>

/** 장부에서 고른 '색인해야 할 단위'(자료의 지금 판) */
interface LedgerTarget {
  itemId: ItemId
  revisionId: RevisionId
  sourceId: SourceId
  sha256: string
  path: string
  fileName: string
}

interface PreparedUnit {
  unit: IndexUnit
  titleStream: string
  pathStream: string
  bodyStream: string
  chars: number
  tokens: number
  truncated: 0 | 1
}

interface DerivationEntry {
  unitId: string
  unitKind: string
  revisionId: RevisionId
  chars: number | null
  status: 'done' | 'failed'
  detail: string | null
}

function prepareUnit(unit: IndexUnit): PreparedUnit {
  const text = normalizeText(unit.text)
  const truncated = text.length > MAX_INDEX_CHARS
  const body = toIndexStream(truncated ? text.slice(0, MAX_INDEX_CHARS) : text)
  return {
    unit,
    titleStream: toIndexStream(unit.title).stream,
    pathStream: toIndexStream(unit.path).stream,
    bodyStream: body.stream,
    chars: truncated ? MAX_INDEX_CHARS : text.length,
    tokens: body.tokens,
    truncated: truncated ? 1 : 0,
  }
}

function chunksOf<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let at = 0; at < values.length; at += size) chunks.push(values.slice(at, at + size))
  return chunks
}

/**
 * 읽어 낸 글이 있는 원본 해시들(derivation 의 종류 text, 상태 done, '파일 정보만'은 뺌).
 * 자료마다 따로 묻지 않고 한 번에 읽습니다(자료마다 물으면 자료 수의 제곱으로 느려집니다).
 */
async function readableHashes(db: LedgerDb, ws: WorkspaceId): Promise<Set<string>> {
  const rows = await db
    .selectFrom('derivation as d')
    .select('d.input_key')
    .where('d.workspace_id', '=', ws)
    .where('d.kind', '=', 'text')
    .where('d.status', '=', 'done')
    .where('d.output_path', 'is not', null)
    .where((eb) => eb.or([eb('d.method', 'is', null), eb('d.method', '!=', 'metadata-only')]))
    .execute()
  return new Set(rows.map((row) => row.input_key))
}

/**
 * 이 작업 공간에서 색인해야 할 단위: 본문을 내보여도 되는 자료의 지금 판 가운데 읽어 낸 글이 있는 것(readable 에 든 것).
 * 자료 ID 순으로 after 다음부터 장부의 자료 limit 건을 보고 고릅니다. last 는 이번에 본 마지막 자료(더 없으면 null)입니다.
 */
async function expectedTargets(db: LedgerDb, wsScope: Scope, readable: ReadonlySet<string>, after: ItemId | null, limit: number): Promise<{ targets: LedgerTarget[]; last: ItemId | null }> {
  let query = bodyVisibleItems(db, wsScope)
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.id as itemId', 'r.id as revisionId', 'i.source_id as sourceId', 'r.sha256 as sha256', 'i.display_path as path', 'i.file_name as fileName'])
    .orderBy('i.id')
    .limit(limit)
  if (after !== null) query = query.where('i.id', '>', after)
  const rows = await query.execute()
  return { targets: rows.filter((row) => readable.has(row.sha256)), last: rows.length < limit ? null : (rows[rows.length - 1] as LedgerTarget).itemId }
}

/** 단위의 색인 상태를 장부(derivation, 종류 fts)에 적습니다. 같은 단위의 다른 설정 줄은 지웁니다 */
async function recordDerivation(trx: Transaction<Database>, ws: WorkspaceId, entry: DerivationEntry, now: number, ids: IdFactory): Promise<void> {
  const rows = await trx
    .selectFrom('derivation')
    .select(['id', 'processor', 'processor_version', 'config_hash'])
    .where('workspace_id', '=', ws)
    .where('kind', '=', 'fts')
    .where('input_key', '=', entry.unitId)
    .execute()
  const same = rows.find((row) => row.processor === FTS_PROCESSOR && row.processor_version === FTS_PROCESSOR_VERSION && row.config_hash === FTS_CONFIG_HASH)
  const others = rows.filter((row) => row !== same).map((row) => row.id)
  if (others.length > 0) await trx.deleteFrom('derivation').where('workspace_id', '=', ws).where('id', 'in', others).execute()
  if (same !== undefined) {
    await trx
      .updateTable('derivation')
      .set({ unit_kind: entry.unitKind, revision_id: entry.revisionId, status: entry.status, failure_reason: null, failure_detail: entry.detail, chars: entry.chars, updated_at: now })
      .where('id', '=', same.id)
      .execute()
    return
  }
  await trx
    .insertInto('derivation')
    .values({
      id: ids.newId('derivation'),
      workspace_id: ws,
      kind: 'fts',
      input_key: entry.unitId,
      unit_kind: entry.unitKind,
      revision_id: entry.revisionId,
      processor: FTS_PROCESSOR,
      processor_version: FTS_PROCESSOR_VERSION,
      config_hash: FTS_CONFIG_HASH,
      grade: 'none',
      status: entry.status,
      failure_reason: null,
      failure_detail: entry.detail,
      quality: null,
      method: null,
      chars: entry.chars,
      pages: null,
      output_path: null,
      created_at: now,
      updated_at: now,
    })
    .execute()
}

async function deleteDerivations(trx: Transaction<Database>, ws: WorkspaceId, unitIds: readonly string[]): Promise<void> {
  for (const chunk of chunksOf(unitIds, LEDGER_CHUNK)) {
    await trx.deleteFrom('derivation').where('workspace_id', '=', ws).where('kind', '=', 'fts').where('input_key', 'in', chunk).execute()
  }
}

/** 단위 하나를 search.db 에 넣습니다(같은 단위와, 같은 자료의 다른 판 단위는 지웁니다). 지운 다른 판 단위의 ID 를 돌려줍니다 */
async function writeUnit(trx: Transaction<SearchDatabase>, ws: WorkspaceId, prepared: PreparedUnit, now: number): Promise<string[]> {
  const { unit } = prepared
  const old = await trx
    .selectFrom('search_unit')
    .select(['id', 'unit_id', 'revision_id'])
    .where('workspace_id', '=', ws)
    .where((eb) => eb.or([eb('unit_id', '=', unit.unitId), eb('item_id', '=', unit.itemId)]))
    .execute()
  const drop = old.filter((row) => row.unit_id === unit.unitId || row.revision_id !== unit.revisionId)
  await deleteUnitRows(
    trx,
    drop.map((row) => row.id),
  )
  const inserted = await trx
    .insertInto('search_unit')
    .values({
      workspace_id: ws,
      unit_id: unit.unitId,
      unit_kind: unit.unitKind,
      revision_id: unit.revisionId,
      item_id: unit.itemId,
      source_id: unit.sourceId,
      title: unit.title,
      path: unit.path,
      chars: prepared.chars,
      tokens: prepared.tokens,
      truncated: prepared.truncated,
      config_hash: FTS_CONFIG_HASH,
      indexed_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow()
  await sql`
    insert into search_fts (rowid, title, path, body, workspace_id)
    values (${inserted.id}, ${prepared.titleStream}, ${prepared.pathStream}, ${prepared.bodyStream}, ${ws})
  `.execute(trx)
  return drop.filter((row) => row.unit_id !== unit.unitId).map((row) => row.unit_id)
}

function corruptResult(home: DataHome): Failed {
  return failed('corrupt', `낱말 색인(${home.searchDb})이 손상됐습니다. \`ragdb reindex\` 로 다시 만듭니다.`)
}

export type { WordCount, WordSearchHit, WordSearchItem, WordSearchRequest, WordSearchResult } from './words.ts'

/** 낱말마다 찾기(words.ts). 포트(SearchIndex)에는 없고 이 구현에만 있습니다 */
export interface WordSearch {
  searchWords(scope: Scope, request: WordSearchRequest): Promise<PortResult<WordSearchResult>>
}

/** 낱말마다 찾습니다. 그 기능이 없는 구현(시험용 대역)이면 보통 검색의 결과를 같은 모양으로 돌려줍니다 */
export async function searchWords(index: SearchIndex, scope: Scope, request: WordSearchRequest): Promise<PortResult<WordSearchResult>> {
  if ('searchWords' in index) return (index as SearchIndex & WordSearch).searchWords(scope, request)
  const found = await index.search(scope, { q: request.q, limit: request.limit, offset: request.offset })
  if (found.status !== 'ok') return found
  return ok({ total: found.value.total, full: found.value.total, words: [], hits: found.value.hits.map((hit) => ({ ...hit, matched: [] })) })
}

export function createSearchIndex(deps: SearchIndexDeps): SearchIndex & Closeable & WordSearch {
  const { store, home, extractor, clock, ids } = deps
  let handle: SearchHandle | null = null
  let gate: Promise<unknown> = Promise.resolve()

  /** search.db 연결. create 가 false 이고 파일이 없으면 null (만들지 않습니다) */
  function current(create: boolean): Promise<SearchHandle | null> {
    const next = gate.then(async () => {
      // 파일이 밖에서 지워졌으면 쥐고 있던 연결을 놓고 다시 엽니다.
      if (handle !== null && !existsSync(home.searchDb)) {
        const gone = handle
        handle = null
        await gone.close()
      }
      if (handle === null) handle = await openSearchDb(home.searchDb, { create })
      return handle
    })
    gate = next.catch(() => {})
    return next
  }

  async function closeHandle(): Promise<void> {
    const next = gate.then(async () => {
      const open = handle
      handle = null
      if (open !== null) await open.close()
    })
    gate = next.catch(() => {})
    await next
  }

  /** 예외를 결과로 바꿉니다. 색인 파일이 손상된 경우는 다시 만드는 법을 알립니다 */
  async function guarded<T>(run: () => Promise<PortResult<T>>): Promise<PortResult<T>> {
    try {
      return await run()
    } catch (error) {
      if (isCorruptError(error)) return corruptResult(home)
      return failedFrom(error)
    }
  }

  /** 준비한 단위들을 search.db 에 넣고 장부에 적습니다 */
  async function writePrepared(ws: WorkspaceId, prepared: readonly PreparedUnit[], extra: readonly DerivationEntry[] = []): Promise<void> {
    const now = clock.now()
    const replaced: string[] = []
    if (prepared.length > 0) {
      const db = (await current(true)) as SearchHandle
      await db.write(async (trx) => {
        replaced.length = 0
        for (const unit of prepared) replaced.push(...(await writeUnit(trx, ws, unit, now)))
      })
    }
    if (prepared.length === 0 && extra.length === 0) return
    await store.write(async (trx) => {
      await deleteDerivations(trx, ws, replaced)
      for (const { unit, chars } of prepared) {
        await recordDerivation(trx, ws, { unitId: unit.unitId, unitKind: unit.unitKind, revisionId: unit.revisionId, chars, status: 'done', detail: null }, now, ids)
      }
      for (const entry of extra) await recordDerivation(trx, ws, entry, now, ids)
    })
  }

  /** 고른 단위를 search.db 와 장부에서 지웁니다. 주어진 조건을 모두 만족하는 단위만 지웁니다 */
  async function removeWhere(ws: WorkspaceId, selector: { itemId?: ItemId; revisionId?: RevisionId; unitIds?: readonly string[] }): Promise<number> {
    const { itemId, revisionId, unitIds } = selector
    let removed = 0
    const db = await current(false)
    if (db !== null) {
      removed = await db.write(async (trx) => {
        const rows: number[] = []
        for (const chunk of unitIds === undefined ? [null] : chunksOf(unitIds, LEDGER_CHUNK)) {
          let query = trx.selectFrom('search_unit').select('id').where('workspace_id', '=', ws)
          if (itemId !== undefined) query = query.where('item_id', '=', itemId)
          if (revisionId !== undefined) query = query.where('revision_id', '=', revisionId)
          if (chunk !== null) query = query.where('unit_id', 'in', chunk)
          for (const row of await query.execute()) rows.push(row.id)
        }
        await deleteUnitRows(trx, rows)
        return rows.length
      })
    }
    await store.write(async (trx) => {
      for (const chunk of unitIds === undefined ? [null] : chunksOf(unitIds, LEDGER_CHUNK)) {
        let query = trx.deleteFrom('derivation').where('workspace_id', '=', ws).where('kind', '=', 'fts')
        if (itemId !== undefined) {
          query = query.where('revision_id', 'in', (eb) => eb.selectFrom('item_revision as ir').select('ir.id').where('ir.workspace_id', '=', ws).where('ir.item_id', '=', itemId))
        }
        if (revisionId !== undefined) query = query.where('revision_id', '=', revisionId)
        if (chunk !== null) query = query.where('input_key', 'in', chunk)
        await query.execute()
      }
    })
    return removed
  }

  async function indexUnit(scope: Scope, unit: IndexUnit): Promise<PortResult<{ indexed: boolean }>> {
    if (!INDEX_UNIT_KINDS.includes(unit.unitKind)) return failed('invalid_input', `모르는 색인 단위 종류입니다: ${String(unit.unitKind)}`)
    if (unit.unitId === '' || (unit.unitKind === 'revision' && unit.unitId !== unit.revisionId)) {
      return failed('invalid_input', '종류가 revision 인 색인 단위의 ID 는 자료 판 ID 와 같아야 합니다.')
    }
    const ws = scope.workspaceId
    // 색인해도 되는 자료인지 장부에서 확인합니다(비밀 의심 · 격리 · 뺀 자료 · 지운 자료 · 지금 판이 아닌 판은 넣지 않습니다).
    const item = await bodyVisibleItems(store.db, withProject(scope, null)).select(['i.id', 'i.current_revision_id']).where('i.id', '=', unit.itemId).executeTakeFirst()
    if (item === undefined) {
      await removeWhere(ws, { itemId: unit.itemId })
      return ok({ indexed: false })
    }
    if (item.current_revision_id !== unit.revisionId) {
      await removeWhere(ws, { revisionId: unit.revisionId })
      return ok({ indexed: false })
    }
    await writePrepared(ws, [prepareUnit(unit)])
    return ok({ indexed: true })
  }

  async function indexRevision(scope: Scope, revisionId: RevisionId): Promise<PortResult<{ indexed: boolean; skipped: string | null }>> {
    const ws = scope.workspaceId
    const wsScope = withProject(scope, null)
    const revision = await store.db.selectFrom('item_revision').select(['id', 'item_id', 'sha256']).where('workspace_id', '=', ws).where('id', '=', revisionId).executeTakeFirst()
    if (revision === undefined) return failed('not_found', `자료 판을 찾지 못했습니다: ${revisionId}`)

    const skip = async (reason: IndexSkipReason): Promise<PortResult<{ indexed: boolean; skipped: string | null }>> => {
      await removeWhere(ws, { revisionId })
      return ok({ indexed: false, skipped: reason })
    }
    const item = await visibleItems(store.db, wsScope)
      .select(['i.id', 'i.source_id', 'i.display_path', 'i.file_name', 'i.current_revision_id', 'i.secret_suspect', 'i.quarantine_reason', 'i.sensitivity_decision'])
      .where('i.id', '=', revision.item_id)
      .executeTakeFirst()
    if (item === undefined) return skip('not-visible')
    if (item.current_revision_id !== revisionId) return skip('not-current')
    // 까닭의 이름은 여기서 붙이지만, 넣어도 되는지의 판정은 store 의 조각이 합니다.
    const allowed = await filterBodyVisibleItemIds(store.db, wsScope, [item.id])
    if (!allowed.has(item.id)) {
      if (item.secret_suspect === 1) return skip('secret-suspect')
      if (item.quarantine_reason !== null) return skip('quarantined')
      if (item.sensitivity_decision === 'exclude') return skip('sensitivity-excluded')
      return skip('not-visible')
    }

    const read = await extractor.readText(scope, revision.sha256)
    if (read.status === 'blocked') return read
    if (read.status === 'failed') return read.error.kind === 'not_found' ? skip('no-text') : read
    const derivation = await store.db.selectFrom('derivation').select('method').where('workspace_id', '=', ws).where('id', '=', read.value.derivationId).executeTakeFirst()
    if (derivation?.method === 'metadata-only') return skip('metadata-only')

    const unit: IndexUnit = {
      unitId: revisionId,
      unitKind: 'revision',
      revisionId,
      itemId: item.id,
      sourceId: item.source_id,
      title: item.file_name,
      path: item.display_path,
      text: read.value.text,
    }
    await writePrepared(ws, [prepareUnit(unit)])
    return ok({ indexed: true, skipped: null })
  }

  async function search(scope: Scope, request: SearchRequest): Promise<PortResult<SearchResult>> {
    const limit = request.limit ?? DEFAULT_SEARCH_LIMIT
    const offset = request.offset ?? 0
    if (typeof request.q !== 'string') return failed('invalid_input', '찾을 낱말(q)이 글자열이 아닙니다.')
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) return failed('invalid_input', `limit 은 1 이상 ${MAX_SEARCH_LIMIT} 이하의 정수입니다.`)
    if (!Number.isInteger(offset) || offset < 0) return failed('invalid_input', 'offset 은 0 이상의 정수입니다.')

    const parsed = parseQuery(request.q)
    const empty: SearchResult = { total: 0, hits: [] }
    if (parsed.match === null) return ok(empty)
    const db = await current(false)
    if (db === null) return ok(empty)
    const ws = scope.workspaceId

    // 1. 색인에서 후보를 뽑습니다(작업 공간 조건은 두 표 모두에 겁니다).
    const candidates = await sql<{ id: number; unit_id: string; item_id: ItemId; revision_id: RevisionId; score: number }>`
      select u.id as id, u.unit_id as unit_id, u.item_id as item_id, u.revision_id as revision_id,
             -bm25(search_fts, ${sql.lit(RANK_WEIGHTS.title)}, ${sql.lit(RANK_WEIGHTS.path)}, ${sql.lit(RANK_WEIGHTS.body)}) as score
      from search_fts
      join search_unit as u on u.id = search_fts.rowid
      where search_fts match ${parsed.match}
        and search_fts.workspace_id = ${ws}
        and u.workspace_id = ${ws}
    `.execute(db.db)
    if (candidates.rows.length === 0) return ok(empty)

    // 2. 조회 시점에 장부로 거릅니다: 이 Scope 가 본문을 볼 수 있는 자료이고, 그 자료의 지금 판인 단위만 남깁니다.
    const currentOf = new Map<ItemId, { revisionId: RevisionId | null; sha256: string }>()
    for (const chunk of chunksOf([...new Set(candidates.rows.map((row) => row.item_id))], LEDGER_CHUNK)) {
      const rows = await bodyVisibleItems(store.db, scope)
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .select(['i.id as itemId', 'r.id as revisionId', 'r.sha256 as sha256'])
        .where('i.id', 'in', chunk)
        .execute()
      for (const row of rows) currentOf.set(row.itemId, { revisionId: row.revisionId, sha256: row.sha256 })
    }
    const visible = candidates.rows
      .filter((row) => currentOf.get(row.item_id)?.revisionId === row.revision_id)
      // 점수는 소수 여섯 자리로 맞춥니다(같은 조건이면 같은 순서가 나오도록).
      .map((row) => ({ ...row, score: Math.round(row.score * 1e6) / 1e6 }))
      .sort((a, b) => b.score - a.score || (a.unit_id < b.unit_id ? -1 : a.unit_id > b.unit_id ? 1 : 0))
    const page = visible.slice(offset, offset + limit)
    if (page.length === 0) return ok({ total: visible.length, hits: [] })

    // 3. 이번 쪽의 단위만 자세히 읽고 발췌를 붙입니다.
    const units = await db.db
      .selectFrom('search_unit')
      .select(['id', 'unit_kind', 'source_id', 'title', 'path'])
      .where('workspace_id', '=', ws)
      .where(
        'id',
        'in',
        page.map((row) => row.id),
      )
      .execute()
    const unitOf = new Map(units.map((unit) => [unit.id, unit]))
    const snippetCache = new Map<string, SearchSnippet[]>()
    const hits: SearchHit[] = []
    for (const row of page) {
      const unit = unitOf.get(row.id)
      const sha256 = currentOf.get(row.item_id)?.sha256
      if (unit === undefined || sha256 === undefined) continue
      let snippets = snippetCache.get(sha256)
      if (snippets === undefined) {
        snippets = await snippetsFor(scope, sha256, parsed.terms)
        snippetCache.set(sha256, snippets)
      }
      hits.push({ unitId: row.unit_id, unitKind: unit.unit_kind, itemId: row.item_id, revisionId: row.revision_id, sourceId: unit.source_id, title: unit.title, path: unit.path, score: row.score, snippets })
    }
    return ok({ total: visible.length, hits })
  }

  /** 읽어 낸 글에서 발췌를 만듭니다. 글을 가져오지 못하면 발췌 없이 둡니다(결과에서 빼지 않습니다) */
  async function snippetsFor(scope: Scope, sha256: string, terms: readonly QueryTerm[], maxSnippets?: number): Promise<SearchSnippet[]> {
    const read = await extractor.readText(scope, sha256)
    if (read.status !== 'ok') return []
    return buildSnippets(normalizeText(read.value.text), terms, maxSnippets)
  }

  async function wordSearch(scope: Scope, request: WordSearchRequest): Promise<PortResult<WordSearchResult>> {
    const limit = request.limit ?? DEFAULT_SEARCH_LIMIT
    const offset = request.offset ?? 0
    if (typeof request.q !== 'string') return failed('invalid_input', '찾을 낱말(q)이 글자열이 아닙니다.')
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) return failed('invalid_input', `limit 은 1 이상 ${MAX_SEARCH_LIMIT} 이하의 정수입니다.`)
    if (!Number.isInteger(offset) || offset < 0) return failed('invalid_input', 'offset 은 0 이상의 정수입니다.')

    const words = parseWords(request.q)
    const db = words.length === 0 ? null : await current(false)
    const none: WordSearchResult = { total: 0, full: 0, words: words.map(({ word, used }) => ({ word, used, hits: 0 })), hits: [] }
    if (db === null) return ok(none)
    const ws = scope.workspaceId

    // 1. 낱말마다 색인에서 뽑습니다.
    const found = new Map<number, WordCandidate>()
    for (const [index, word] of words.entries()) {
      const rows = await sql<{ id: number; unit_id: string; item_id: ItemId; revision_id: RevisionId; path: string; score: number }>`
        select u.id as id, u.unit_id as unit_id, u.item_id as item_id, u.revision_id as revision_id, u.path as path,
               -bm25(search_fts, ${sql.lit(RANK_WEIGHTS.title)}, ${sql.lit(RANK_WEIGHTS.path)}, ${sql.lit(RANK_WEIGHTS.body)}) as score
        from search_fts
        join search_unit as u on u.id = search_fts.rowid
        where search_fts match ${word.match}
          and search_fts.workspace_id = ${ws}
          and u.workspace_id = ${ws}
      `.execute(db.db)
      for (const row of rows.rows) {
        const one = found.get(row.id) ?? { id: row.id, unitId: row.unit_id, itemId: row.item_id, revisionId: row.revision_id, sha256: '', kind: '', path: row.path, matched: new Map<number, number>() }
        one.matched.set(index, row.score)
        found.set(row.id, one)
      }
    }

    // 2. 조회 시점에 장부로 거릅니다(search 와 같은 조건). 수도 거른 뒤에 셉니다: 범위 밖의 자료는 수로도 드러나지 않습니다.
    const ledger = new Map<string, { sha256: string; kind: string }>()
    for (const chunk of chunksOf([...new Set([...found.values()].map((one) => one.itemId as ItemId))], LEDGER_CHUNK)) {
      const rows = await bodyVisibleItems(store.db, scope)
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .select(['i.id as itemId', 'i.kind as kind', 'i.extension as extension', 'i.display_path as path', 'r.id as revisionId', 'r.sha256 as sha256'])
        .where('i.id', 'in', chunk)
        .execute()
      for (const row of rows) {
        if (request.accept !== undefined && !request.accept({ itemId: row.itemId, kind: row.kind, extension: row.extension, path: row.path })) continue
        ledger.set(`${row.itemId} ${row.revisionId}`, { sha256: row.sha256, kind: row.kind })
      }
    }
    const visible: WordCandidate[] = []
    for (const one of found.values()) {
      const known = ledger.get(`${one.itemId} ${one.revisionId}`)
      if (known !== undefined) visible.push({ ...one, ...known })
    }
    const counts = words.map((_, index) => visible.filter((one) => one.matched.has(index)).length)
    const wordCounts = words.map(({ word, used }, index) => ({ word, used, hits: counts[index] as number }))
    if (visible.length === 0) return ok(none)

    // 3. 순서: 색인의 점수로 먼저 매기고, 앞의 후보는 글을 읽어 다시 매깁니다. 다시 매길 후보는 쪽과 무관하게 정해져 쪽을 넘겨도 순서가 같습니다.
    const highest = words.map((_, index) => visible.reduce((max, one) => Math.max(max, one.matched.get(index) ?? 0), 0))
    for (const one of visible) for (const [index, score] of one.matched) one.matched.set(index, (highest[index] as number) > 0 ? score / (highest[index] as number) : 0)
    const weights = wordWeights(counts, visible.length)
    const { full, partial } = selectCandidates(visible, counts)
    const order = (a: RankedCandidate, b: RankedCandidate): number => b.score - a.score || (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0)
    const ranked = [...full, ...partial].map((one) => ({ ...one, score: Math.round(firstScore(one, weights) * 1e6) / 1e6 })).sort(order)
    const pool = rerankPool(ranked)
    for (const one of pool) {
      const read = await extractor.readText(scope, one.sha256)
      if (read.status === 'ok') one.score = Math.round(one.score * textBoost(normalizeText(read.value.text), one, words, weights) * 1e6) / 1e6
    }
    // 낱말이 한둘이면 모두 맞은 것이 늘 앞에 옵니다.
    const strict = words.length <= 2
    ranked.sort((a, b) => (strict ? b.matched.size - a.matched.size : 0) || order(a, b))

    // 4. 이번 쪽만 자세히 읽습니다.
    const page = ranked.slice(offset, offset + limit)
    const hits: WordSearchHit[] = []
    if (page.length > 0) {
      const units = await db.db.selectFrom('search_unit').select(['id', 'unit_kind', 'source_id', 'title']).where('workspace_id', '=', ws).where('id', 'in', page.map((one) => one.id)).execute()
      const unitOf = new Map(units.map((unit) => [unit.id, unit]))
      const terms = words.map((word) => word.term)
      for (const one of page) {
        const unit = unitOf.get(one.id)
        if (unit === undefined) continue
        hits.push({
          unitId: one.unitId,
          unitKind: unit.unit_kind,
          itemId: one.itemId as ItemId,
          revisionId: one.revisionId as RevisionId,
          sourceId: unit.source_id,
          title: unit.title,
          path: one.path,
          score: one.score,
          snippets: await snippetsFor(scope, one.sha256, terms, request.maxSnippets),
          matched: words.filter((_, index) => one.matched.has(index)).map((word) => word.used),
        })
      }
    }
    return ok({ total: ranked.length, full: full.length, words: wordCounts, hits })
  }

  async function status(scope: Scope): Promise<PortResult<IndexStatus>> {
    const ws = scope.workspaceId
    const wsScope = withProject(scope, null)
    const expected = new Set<string>()
    const readable = await readableHashes(store.db, ws)
    for (let after: ItemId | null = null; ; ) {
      const page = await expectedTargets(store.db, wsScope, readable, after, TARGET_PAGE)
      for (const target of page.targets) expected.add(target.revisionId)
      if (page.last === null) break
      after = page.last
    }
    const db = await current(false)
    const rows = db === null ? [] : await db.db.selectFrom('search_unit').select(['unit_id', 'config_hash']).where('workspace_id', '=', ws).execute()
    const present = new Set<string>()
    let stale = 0
    for (const row of rows) {
      present.add(row.unit_id)
      // 장부에서 더는 색인할 단위가 아니거나(지금 판이 아님, 비밀 의심 등), 옛 설정으로 색인한 단위
      if (!expected.has(row.unit_id) || row.config_hash !== FTS_CONFIG_HASH) stale += 1
    }
    let missing = 0
    for (const unitId of expected) if (!present.has(unitId)) missing += 1
    return ok({ units: rows.length, missing, stale })
  }

  /** 빠진 단위만 채웁니다(지우지 않습니다). 읽어 낸 글을 가져오지 못한 단위는 장부의 fts 줄에 failed 로 적습니다 */
  async function repair(scope: Scope): Promise<PortResult<{ indexed: number; unreadable: number }>> {
    const ws = scope.workspaceId
    const wsScope = withProject(scope, null)
    const existing = await current(false)
    const present = new Set<string>()
    if (existing !== null) {
      for (const row of await existing.db.selectFrom('search_unit').select('unit_id').where('workspace_id', '=', ws).execute()) present.add(row.unit_id)
    }
    let indexed = 0
    let unreadableCount = 0
    const readable = await readableHashes(store.db, ws)
    for (let after: ItemId | null = null; ; ) {
      const page = await expectedTargets(store.db, wsScope, readable, after, TARGET_PAGE)
      const absent = page.targets.filter((target) => !present.has(target.revisionId))
      for (const targets of chunksOf(absent, REINDEX_CHUNK)) {
        const prepared: PreparedUnit[] = []
        const unreadable: DerivationEntry[] = []
        for (const target of targets) {
          const read = await extractor.readText(scope, target.sha256)
          if (read.status === 'blocked') return read
          if (read.status === 'failed') {
            unreadable.push({ unitId: target.revisionId, unitKind: 'revision', revisionId: target.revisionId, chars: null, status: 'failed', detail: `읽어 낸 글을 가져오지 못했습니다(${read.error.kind})` })
            continue
          }
          prepared.push(prepareUnit({ unitId: target.revisionId, unitKind: 'revision', revisionId: target.revisionId, itemId: target.itemId, sourceId: target.sourceId, title: target.fileName, path: target.path, text: read.value.text }))
        }
        await writePrepared(ws, prepared, unreadable)
        indexed += prepared.length
        unreadableCount += unreadable.length
      }
      if (page.last === null) break
      after = page.last
    }
    return ok({ indexed, unreadable: unreadableCount })
  }

  async function reindex(scope: Scope): Promise<PortResult<{ units: number; removed: number }>> {
    try {
      return await rebuild(scope)
    } catch (error) {
      if (!isCorruptError(error)) throw error
      // 손상된 색인 파일은 지우고 처음부터 다시 만듭니다(색인은 다시 만들 수 있는 파생물입니다).
      await closeHandle()
      for (const suffix of ['', '-wal', '-shm']) await rm(`${home.searchDb}${suffix}`, { force: true, maxRetries: 10, retryDelay: 100 })
      return rebuild(scope)
    }
  }

  async function rebuild(scope: Scope): Promise<PortResult<{ units: number; removed: number }>> {
    const ws = scope.workspaceId
    const wsScope = withProject(scope, null)
    const db = (await current(true)) as SearchHandle

    const kept = new Set<string>()
    let units = 0
    const readable = await readableHashes(store.db, ws)
    for (let after: ItemId | null = null; ; ) {
      const page = await expectedTargets(store.db, wsScope, readable, after, TARGET_PAGE)
      for (const targets of chunksOf(page.targets, REINDEX_CHUNK)) {
        const prepared: PreparedUnit[] = []
        const unreadable: DerivationEntry[] = []
        for (const target of targets) {
          const read = await extractor.readText(scope, target.sha256)
          if (read.status === 'blocked') return read
          if (read.status === 'failed') {
            // 장부에는 읽어 낸 글이 있다고 적혀 있는데 가져오지 못한 단위: 색인하지 못했음을 장부에 드러냅니다.
            unreadable.push({ unitId: target.revisionId, unitKind: 'revision', revisionId: target.revisionId, chars: null, status: 'failed', detail: `읽어 낸 글을 가져오지 못했습니다(${read.error.kind})` })
            continue
          }
          prepared.push(prepareUnit({ unitId: target.revisionId, unitKind: 'revision', revisionId: target.revisionId, itemId: target.itemId, sourceId: target.sourceId, title: target.fileName, path: target.path, text: read.value.text }))
        }
        await writePrepared(ws, prepared, unreadable)
        for (const { unit } of prepared) kept.add(unit.unitId)
        for (const entry of unreadable) kept.add(`failed:${entry.unitId}`)
        units += prepared.length
      }
      if (page.last === null) break
      after = page.last
    }

    // 장부에 없는 단위(지금 판이 아님, 비밀 의심, 지운 자료 등)를 색인에서 지웁니다.
    const indexed = await db.db.selectFrom('search_unit').select(['id', 'unit_id']).where('workspace_id', '=', ws).execute()
    const extra = indexed.filter((row) => !kept.has(row.unit_id))
    for (const chunk of chunksOf(extra, LEDGER_CHUNK)) {
      await db.write((trx) =>
        deleteUnitRows(
          trx,
          chunk.map((row) => row.id),
        ),
      )
    }
    // 장부의 fts 줄도 색인에 남은 단위(와 이번에 실패로 적은 단위)만 남깁니다.
    await store.write(async (trx) => {
      const recorded = await trx.selectFrom('derivation').select(['id', 'input_key']).where('workspace_id', '=', ws).where('kind', '=', 'fts').execute()
      const orphan = recorded.filter((row) => !kept.has(row.input_key) && !kept.has(`failed:${row.input_key}`)).map((row) => row.id)
      for (const chunk of chunksOf(orphan, LEDGER_CHUNK)) await trx.deleteFrom('derivation').where('workspace_id', '=', ws).where('id', 'in', chunk).execute()
    })
    await optimizeFts(db)
    return ok({ units, removed: extra.length })
  }

  return {
    indexUnit: (scope, unit) => guarded(() => indexUnit(scope, unit)),
    indexRevision: (scope, revisionId) => guarded(() => indexRevision(scope, revisionId)),
    removeUnits: (scope, selector) =>
      guarded(async () => {
        if (selector.itemId === undefined && selector.revisionId === undefined && selector.unitIds === undefined) {
          return failed('invalid_input', '지울 단위를 고르는 조건(itemId · revisionId · unitIds)이 하나는 있어야 합니다.')
        }
        return ok({ removed: await removeWhere(scope.workspaceId, selector) })
      }),
    search: (scope, request) => guarded(() => search(scope, request)),
    searchWords: (scope, request) => guarded(() => wordSearch(scope, request)),
    status: (scope) => guarded(() => status(scope)),
    repair: (scope) => guarded(() => repair(scope)),
    reindex: (scope) => guarded(() => reindex(scope)),
    close: closeHandle,
  }
}
