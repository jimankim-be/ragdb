/**
 * 섞어 찾기 — 낱말과 뜻을 함께 찾아 순위를 합치고, 뜻이 안 되면 낱말로 물러납니다.
 * 라우트가 쓰고, 뒤에 MCP 와 명령줄이 같은 것을 씁니다.
 *
 *   낱말    searchWords(낱말마다 찾기). 문장을 넣어도 낱말 쪽이 비지 않습니다
 *   뜻      찾는 말의 벡터(밖으로 나가는 연결이면 관문을 거침) → finder 가 볼 수 있는 글 안에서 순위를 매김
 *   합치기   RRF: 점수 = Σ 1 / (60 + 순위). 각 쪽에서 50건. 같은 내용의 자료는 한 줄이고 나머지는 수로만 적습니다
 *
 * 뜻이 안 되면 던지지 않고 낱말 결과와 까닭(fallback)을 냅니다. 던지는 것은 낱말로도 찾지 못했을 때뿐입니다.
 */
import type { ItemId, v1 } from '@ragdb/contract'
import { RagdbError, type Scope, type SearchIndex } from '@ragdb/core'
import { MAX_SEARCH_LIMIT, searchWords, type WordSearchHit } from '@ragdb/search'
import { bodyVisibleItems, type Store } from '@ragdb/store'
import type { Coverage } from './finder-protocol.ts'
import { itemsBySha, type QueryFrom, type QueryVectorResult, type Seek, type SeekErrorCode, type SeekHit } from './seek.ts'
import { acceptOf, type ItemFilter } from './targets.ts'

export type BlendMode = 'words' | v1.SemanticMode

export interface BlendDeps {
  store: Store
  /** 낱말 쪽은 @ragdb/search 의 searchWords(index, …)로 찾습니다 */
  index: SearchIndex
  embedding: {
    seek: Seek
    queryVector(scope: Scope, q: string, from: QueryFrom): Promise<QueryVectorResult>
  }
}

export interface BlendRequest {
  q: string
  /** 찾는 말이 온 곳. 바깥 API 로 나가도 되는지를 가릅니다 */
  from: QueryFrom
  mode: BlendMode
  limit: number
  offset: number
  filter?: ItemFilter
}

/** 응답의 한 줄에 글의 해시를 더한 것 */
export type BlendedRow = v1.SemanticSearchRow & {
  sha256: string
  /** 뜻이 가장 가까운 조각의 앞부분. 낱말도 맞은 줄은 snippets 가 낱말 쪽의 것이라 여기에만 있습니다. 뜻으로 맞지 않았으면 null */
  chunk: SeekHit['snippet']
}

export interface BlendResult {
  rows: BlendedRow[]
  /** 넘겨 볼 수 있는 줄 수. 낱말로만 찾았으면 사본을 합치기 전의 수가 섞인 어림입니다 */
  total: number
  /** 이번에 실제로 쓴 쪽 */
  used: Array<'words' | 'meaning'>
  /** 뜻으로 찾지 못한 까닭. 뜻을 썼거나 mode 가 words 면 null */
  fallback: v1.FallbackReason | null
  /** 부른 범위에서 거르개에 맞는 글과, 그 가운데 뜻으로 견줄 수 있는 글. 견주지 못했으면 null */
  coverage: Coverage | null
  /** 견준 벡터의 모델. 뜻을 쓰지 못했으면 null */
  model: string | null
}

const RRF_K = 60
/** 섞을 때 각 쪽에서 보는 수. 쪽을 넘겨도 순서가 같게 늘 같은 수를 봅니다 */
const POOL = 50

const gain = (rank: number): number => 1 / (RRF_K + rank)

// ───────────────────────────── 낱말 ─────────────────────────────

interface WordRow {
  hit: WordSearchHit
  kind: string
  sha256: string
}

/** 내용마다 한 줄로 합친 낱말 결과의 앞 need 줄(있는 만큼) */
async function wordRows(deps: BlendDeps, scope: Scope, request: BlendRequest, need: number): Promise<{ rows: WordRow[]; total: number }> {
  const rows = new Map<string, WordRow>()
  let folded = 0
  let total = 0
  for (let offset = 0; rows.size < need; ) {
    const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(POOL, need - rows.size))
    const found = await searchWords(deps.index, scope, { q: request.q, limit, offset, ...(request.filter === undefined ? {} : { accept: acceptOf(request.filter) }) })
    if (found.status === 'blocked') throw new RagdbError('conflict', `지금은 찾을 수 없습니다: ${found.reason}`)
    if (found.status === 'failed') throw new RagdbError(found.error.kind, found.error.message)
    const { hits } = found.value
    total = found.value.total
    // 색인이 낸 결과를 지금의 장부로 한 번 더 거릅니다.
    const known =
      hits.length === 0
        ? []
        : await bodyVisibleItems(deps.store.db, scope)
            .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
            .select(['i.id', 'i.kind', 'r.sha256'])
            .where('i.id', 'in', hits.map((hit) => hit.itemId as ItemId))
            .execute()
    const knownOf = new Map<string, { kind: string; sha256: string }>(known.map((row) => [row.id, row]))
    for (const hit of hits) {
      const item = knownOf.get(hit.itemId)
      if (item === undefined || rows.has(item.sha256)) folded += 1
      else rows.set(item.sha256, { hit, kind: item.kind, sha256: item.sha256 })
    }
    offset += limit
    if (offset >= total) break
  }
  return { rows: [...rows.values()], total: Math.max(rows.size, total - folded) }
}

// ───────────────────────────── 뜻 ─────────────────────────────

type Meaning = { ok: true; model: string; hits: SeekHit[]; total: number; coverage: Coverage | null } | { ok: false; reason: v1.FallbackReason; coverage: Coverage | null }

const REASON_OF: Record<SeekErrorCode, v1.FallbackReason> = { 'no-set': 'no-vectors', dims: 'model-changed', 'no-doc': 'no-vectors', finder: 'finder' }

async function findMeaning(deps: BlendDeps, scope: Scope, request: BlendRequest): Promise<Meaning> {
  const { embedding } = deps
  const filter = request.filter === undefined ? {} : { filter: request.filter }
  const no = (reason: v1.FallbackReason): Meaning => ({ ok: false, reason, coverage: null })
  try {
    // 벡터를 구하는 사이에 그 세트가 지워졌으면 처음부터 한 번만 다시 합니다.
    for (let attempt = 0; ; attempt += 1) {
      const query = await embedding.queryVector(scope, request.q, request.from)
      if (!query.ok) return no(query.reason)
      const [found, coverage] = await Promise.all([embedding.seek.search(scope, query, { limit: POOL, ...filter }), embedding.seek.coverage(scope, filter)])
      if (found.ok) {
        // 글은 있는데 견줄 벡터가 하나도 없으면 뜻으로 찾은 것이 아닙니다.
        if (found.compared === 0 && coverage !== null && coverage.ready === 0 && coverage.total > 0) return { ok: false, reason: 'no-vectors', coverage }
        return { ok: true, model: found.model, hits: found.hits, total: found.total, coverage }
      }
      if (found.code !== 'no-set' || attempt > 0) return no(REASON_OF[found.code])
    }
  } catch {
    return no('finder')
  }
}

// ───────────────────────────── 섞기 ─────────────────────────────

const snippetsOf = (hit: WordSearchHit): v1.SemanticSearchRow['snippets'] => hit.snippets.map((snippet) => ({ text: snippet.text, matches: snippet.matches, start: snippet.start, line: snippet.line }))

function fromMeaning(hit: SeekHit, rank: number, score: number): BlendedRow {
  return {
    itemId: hit.itemId,
    revisionId: hit.revisionId,
    sourceId: hit.sourceId,
    title: hit.title,
    path: hit.path,
    kind: hit.kind,
    score,
    snippets: hit.snippet === null || hit.snippet.text === '' ? [] : [{ text: hit.snippet.text, matches: [], start: hit.snippet.start, line: hit.snippet.line }],
    matched: ['meaning'],
    similarity: Math.max(0, Math.min(1, hit.similarity)),
    wordRank: null,
    meaningRank: rank,
    copies: hit.copies,
    sha256: hit.sha256,
    chunk: hit.snippet,
  }
}

function fromWords({ hit, kind, sha256 }: WordRow, rank: number): BlendedRow {
  return {
    itemId: hit.itemId,
    revisionId: hit.revisionId,
    sourceId: hit.sourceId,
    title: hit.title,
    path: hit.path,
    kind,
    score: gain(rank),
    snippets: snippetsOf(hit),
    matched: ['words'],
    similarity: null,
    wordRank: rank,
    meaningRank: null,
    copies: 0,
    sha256,
    chunk: null,
  }
}

/** 두 쪽에 다 나온 줄. 보이는 자료와 발췌는 낱말 쪽의 것입니다 — 낱말이 맞은 자리가 읽기 쉽습니다 */
function both(words: BlendedRow, meaning: BlendedRow): BlendedRow {
  return {
    ...words,
    score: words.score + meaning.score,
    snippets: words.snippets.length > 0 ? words.snippets : meaning.snippets,
    matched: ['words', 'meaning'],
    similarity: meaning.similarity,
    meaningRank: meaning.meaningRank,
    copies: meaning.copies,
    chunk: meaning.chunk,
  }
}

export async function findBlended(deps: BlendDeps, scope: Scope, request: BlendRequest): Promise<BlendResult> {
  const { mode, limit, offset } = request
  const end = offset + limit
  /** 낱말로만 찾은 줄의 사본 수를 채웁니다(뜻 쪽은 이미 세었습니다) */
  const withCopies = async (rows: BlendedRow[]): Promise<BlendedRow[]> => {
    const unknown = rows.filter((row) => row.meaningRank === null).map((row) => row.sha256)
    const items = await itemsBySha(deps.store.db, scope, unknown, request.filter)
    return rows.map((row) => (row.meaningRank === null ? { ...row, copies: Math.max(0, (items.get(row.sha256)?.length ?? 1) - 1) } : row))
  }
  const wordsOnly = async (fallback: v1.FallbackReason | null, coverage: Coverage | null, have?: { rows: WordRow[]; total: number }): Promise<BlendResult> => {
    const words = have !== undefined && (have.rows.length >= end || have.rows.length >= have.total) ? have : await wordRows(deps, scope, request, end)
    const rows = words.rows.map((row, index) => fromWords(row, index + 1)).slice(offset, end)
    return { rows: await withCopies(rows), total: words.total, used: ['words'], fallback, coverage, model: null }
  }

  if (mode === 'words') return wordsOnly(null, null)
  if (mode === 'meaning') {
    const meaning = await findMeaning(deps, scope, request)
    if (!meaning.ok) return wordsOnly(meaning.reason, meaning.coverage)
    const rows = meaning.hits.map((hit, index) => fromMeaning(hit, index + 1, hit.similarity))
    return { rows: rows.slice(offset, end), total: rows.length, used: ['meaning'], fallback: null, coverage: meaning.coverage, model: meaning.model }
  }

  // 두 쪽을 함께 시작합니다. 낱말 쪽이 실패해도 뜻으로 찾은 것은 냅니다.
  const [meaning, words] = await Promise.all([
    findMeaning(deps, scope, request),
    wordRows(deps, scope, request, POOL).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
  ])
  if (!meaning.ok) {
    if (!words.ok) throw words.error
    return wordsOnly(meaning.reason, meaning.coverage, words.value)
  }
  const merged = new Map(meaning.hits.map((hit, index) => [hit.sha256, fromMeaning(hit, index + 1, gain(index + 1))]))
  for (const [index, row] of (words.ok ? words.value.rows : []).slice(0, POOL).entries()) {
    const mine = fromWords(row, index + 1)
    const known = merged.get(row.sha256)
    merged.set(row.sha256, known === undefined ? mine : both(mine, known))
  }
  const last = Number.POSITIVE_INFINITY
  const ordered = [...merged.values()].sort((a, b) => b.score - a.score || (a.wordRank ?? last) - (b.wordRank ?? last) || (a.itemId < b.itemId ? -1 : 1))
  return { rows: await withCopies(ordered.slice(offset, end)), total: ordered.length, used: words.ok ? ['words', 'meaning'] : ['meaning'], fallback: null, coverage: meaning.coverage, model: meaning.model }
}
