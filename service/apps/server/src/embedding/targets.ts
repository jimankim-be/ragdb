/**
 * '대상'과 '남은 글' — 계산 · 셈 · 승인의 양 · 이어 하기 · 준비 n/m 이 함께 쓰는 조건 하나.
 *
 *   대상       본문을 내보여도 되고, 읽기를 마쳤고, 글자가 1자 이상인 지금 판. export/rows.ts 가 'text' 로 보는 것과 같습니다.
 *              같은 내용(sha256)은 한 번만 셉니다.
 *   남은 글     대상 − 만드는 세트에 있는 글 − 못 만든 글(다시 해 볼 때가 정해지지 않았거나 오지 않은 것)
 *   못 만든 글   대상이면서 벡터가 없고, 남은 글도 아닌 것. 그래서 늘 대상 = 만든 글 + 남은 글 + 못 만든 글
 *
 * 조건이 둘로 갈리면 이어 하기가 할 일 없는 작업을 되풀이해 넣습니다. 여기 말고 다른 곳에 쓰지 않습니다.
 */
import type { v1 } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { bodyItemBase, readStatusSql, typeGroupOf } from '@ragdb/queries'
import { bodyVisibleItems, type Database } from '@ragdb/store'
import type { Kysely } from 'kysely'
import { estimateChunks } from '../export/chunking.ts'
import { EMBED_CHUNK, MAX_CHUNKS_PER_DOC, RULE_OLD, RULE_REDO, type SetInfo, type VectorDb } from './vector-schema.ts'

type LedgerDb = Kysely<Database>

// ───────────────────────────── 거르개 ─────────────────────────────

/** 순위를 매기기 전에 거는 거르개. 일꾼 스레드로 건너가므로 함수가 아니라 값입니다 */
export interface ItemFilter {
  /** 종류 묶음(@ragdb/queries 의 typeGroupOf). search_text 의 kind 거르개와 같은 갈래입니다 */
  kinds?: v1.TypeGroup[]
  /** 경로에 이 글이 들었는가(대소문자와 \ / 를 가리지 않음) */
  pathHas?: string
  itemIds?: string[]
}

export interface FilterableItem {
  itemId: string
  kind: string
  extension: string
  path: string
}

const plainPath = (text: string): string => text.normalize('NFC').toLowerCase().replaceAll('\\', '/')

/** 낱말 찾기(searchWords 의 accept)와 뜻으로 찾기가 함께 쓰는 거르개 */
export function acceptOf(filter: ItemFilter | undefined): (item: FilterableItem) => boolean {
  if (filter === undefined) return () => true
  const kinds = filter.kinds === undefined ? null : new Set(filter.kinds)
  const wanted = filter.pathHas === undefined ? null : plainPath(filter.pathHas)
  const ids = filter.itemIds === undefined ? null : new Set(filter.itemIds)
  return (item) =>
    (kinds === null || kinds.has(typeGroupOf(item.kind, item.extension))) && (wanted === null || plainPath(item.path).includes(wanted)) && (ids === null || ids.has(item.itemId))
}

// ───────────────────────────── 대상 ─────────────────────────────

export interface TargetDoc {
  sha256: string
  /** 첫 자료의 파일 이름 */
  title: string
  chars: number
  /** 이 글을 가진, 범위와 거르개에 맞는 자료. 수집 경로의 이름 · 경로 · ID 순서 */
  itemIds: string[]
}

/** 이 범위의 대상. 계산과 셈은 workspaceScope(scope) 를 줍니다 */
export async function targetDocs(db: LedgerDb, scope: Scope, filter?: ItemFilter): Promise<Map<string, TargetDoc>> {
  const rows = await bodyItemBase(db, scope)
    .innerJoin('source as s', 's.id', 'i.source_id')
    .select(['i.id', 'i.file_name', 'i.display_path', 'i.extension', 'i.kind', 'r.sha256', 'd.chars'])
    .where(readStatusSql, '=', 'read')
    .where('d.quality', 'is not', null)
    .where((eb) => eb.or([eb('d.method', 'is', null), eb('d.method', '!=', 'metadata-only')]))
    .where('d.chars', '>', 0)
    .orderBy('s.name')
    .orderBy('i.display_path')
    .orderBy('i.id')
    .execute()
  const accept = acceptOf(filter)
  const docs = new Map<string, TargetDoc>()
  for (const row of rows) {
    if (!accept({ itemId: row.id, kind: row.kind, extension: row.extension, path: row.display_path })) continue
    const doc = docs.get(row.sha256)
    if (doc === undefined) docs.set(row.sha256, { sha256: row.sha256, title: row.file_name, chars: Number(row.chars), itemIds: [row.id] })
    else doc.itemIds.push(row.id)
  }
  return docs
}

/** 프로젝트를 보지 않는 범위(구성원은 그대로) */
export function workspaceScope(scope: Scope): Scope {
  return withProject(scope, null)
}

/**
 * 지울 글: known 가운데, 그 글을 지금 판으로 가진 자료가 모두 없어졌거나 가려진(비밀 의심 · 격리 · 제외) 것. 늘 작업 공간 전체로 봅니다.
 * '대상이 아님'보다 좁습니다 — 읽는 중이거나 읽기에 실패한 글은 넣지 않습니다. 다시 읽는 사이에 지우면 같은 글이 또 나갑니다.
 */
export async function goneShas(db: LedgerDb, scope: Scope, known: Iterable<string>): Promise<string[]> {
  const rows = await bodyVisibleItems(db, workspaceScope(scope)).innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').select('r.sha256').distinct().execute()
  const alive = new Set(rows.map((row) => row.sha256))
  return [...new Set(known)].filter((sha) => !alive.has(sha))
}

/** vectors.db 가 아는 이 작업 공간의 글 전부(모든 세트의 벡터 · 만들다 만 조각 · 못 만든 글 · 서명) */
export async function knownShas(vectors: VectorDb, workspaceId: string): Promise<Set<string>> {
  const rows = await vectors
    .selectFrom('vec_doc')
    .select('sha256')
    .where('workspace_id', '=', workspaceId)
    .union(vectors.selectFrom('vec_fail').select('sha256').where('workspace_id', '=', workspaceId))
    .union(vectors.selectFrom('text_sig').select('sha256').where('workspace_id', '=', workspaceId))
    .union(vectors.selectFrom('vec_part as p').innerJoin('vec_set as s', 's.id', 'p.set_id').select('p.sha256').where('s.workspace_id', '=', workspaceId))
    .execute()
  return new Set(rows.map((row) => row.sha256))
}

// ───────────────────────────── 세트의 지금 ─────────────────────────────

export interface SetDoc {
  chunks: number
  chars: number
  truncated: boolean
  skipped: number
  rule: number
}

export interface SetFail {
  reason: v1.EmbeddingFailReason
  code: string | null
  times: number
  at: number
  retryAt: number | null
}

/** 세트 하나에 만들어진 글과 못 만든 글 */
export interface SetState {
  docs: Map<string, SetDoc>
  fails: Map<string, SetFail>
}

export async function loadSetState(vectors: VectorDb, set: Pick<SetInfo, 'workspaceId' | 'modelKey'>): Promise<SetState> {
  const docs = await vectors
    .selectFrom('vec_doc')
    .select(['sha256', 'chunks', 'chars', 'truncated', 'skipped', 'rule'])
    .where('workspace_id', '=', set.workspaceId)
    .where('model_key', '=', set.modelKey)
    .execute()
  return {
    docs: new Map(docs.map((row) => [row.sha256, { chunks: Number(row.chunks), chars: Number(row.chars), truncated: row.truncated === 1, skipped: Number(row.skipped), rule: Number(row.rule) }])),
    fails: await loadFails(vectors, set),
  }
}

/** 세트 하나의 못 만든 글. shas 를 주면 그 글만 */
export async function loadFails(vectors: VectorDb, set: Pick<SetInfo, 'workspaceId' | 'modelKey'>, shas?: readonly string[]): Promise<Map<string, SetFail>> {
  const rows = await vectors
    .selectFrom('vec_fail')
    .selectAll()
    .where('workspace_id', '=', set.workspaceId)
    .where('model_key', '=', set.modelKey)
    .$if(shas !== undefined, (query) => query.where('sha256', 'in', shas ?? []))
    .execute()
  return new Map(rows.map((row) => [row.sha256, { reason: row.reason, code: row.code, times: Number(row.times), at: Number(row.at), retryAt: row.retry_at === null ? null : Number(row.retry_at) }]))
}

// ───────────────────────────── 가르기 ─────────────────────────────

/** 대상을 가른 것. 순서는 받은 순서 그대로입니다 */
export interface SortedDocs {
  embedded: string[]
  /** 먼저 계산할 글 */
  pending: string[]
  failed: string[]
  /** 다시 만들라는 표시(rule = 0)가 있는 글. 남은 글 다음에 계산하고, 바꿔 쓸 때까지 옛 벡터를 씁니다. embedded 에도 들어 있습니다 */
  redo: string[]
  /** 다시 만들면 더 좋아질 글(옛 규칙으로 만들어 긴 조각이 잘린 것). embedded 에도 들어 있습니다 */
  improvable: string[]
}

/** 못 만든 글로 남겨 둘 때인가. 다시 해 볼 시각이 왔으면 아닙니다 */
function holds(fail: SetFail | undefined, now: number): boolean {
  return fail !== undefined && (fail.retryAt === null || fail.retryAt > now)
}

export function sortTargets(shas: Iterable<string>, state: SetState | null, now: number): SortedDocs {
  const out: SortedDocs = { embedded: [], pending: [], failed: [], redo: [], improvable: [] }
  for (const sha of shas) {
    const doc = state?.docs.get(sha)
    const fail = state?.fails.get(sha)
    if (doc === undefined) {
      ;(holds(fail, now) ? out.failed : out.pending).push(sha)
      continue
    }
    out.embedded.push(sha)
    // 다시 만들다 실패한 글은 옛 벡터를 그대로 쓰고 되풀이하지 않습니다.
    if (doc.rule === RULE_REDO && !holds(fail, now)) out.redo.push(sha)
    else if (doc.rule === RULE_OLD && !doc.truncated && doc.chars > doc.chunks * EMBED_CHUNK.maxChars && fail === undefined) out.improvable.push(sha)
  }
  return out
}

/** 작업 공간 전체의 셈. target = embedded + pending + failed */
export interface WorkspaceCounts {
  target: number
  embedded: number
  pending: number
  failed: number
  redo: number
  improvable: number
  /** 한도(MAX_CHUNKS_PER_DOC)까지 앞부분만 만든 글 */
  truncated: number
  /** 몇 대목이 빠진 글 */
  skipped: number
  /** 만들어진 조각 */
  chunks: number
  /** 대상의 글자 수와, 대상을 모두 만들 때의 조각 수(어림) */
  chars: number
  chunksEstimate: number
}

export function countTargets(docs: ReadonlyMap<string, TargetDoc>, state: SetState | null, now: number): WorkspaceCounts {
  const sorted = sortTargets(docs.keys(), state, now)
  const made = sorted.embedded.map((sha) => state?.docs.get(sha) as SetDoc)
  let chars = 0
  let chunksEstimate = 0
  for (const doc of docs.values()) {
    chars += doc.chars
    chunksEstimate += Math.min(MAX_CHUNKS_PER_DOC, estimateChunks(doc.chars, EMBED_CHUNK))
  }
  return {
    target: docs.size,
    embedded: sorted.embedded.length,
    pending: sorted.pending.length,
    failed: sorted.failed.length,
    redo: sorted.redo.length,
    improvable: sorted.improvable.length,
    truncated: made.filter((doc) => doc.truncated).length,
    skipped: made.filter((doc) => doc.skipped > 0).length,
    chunks: made.reduce((sum, doc) => sum + doc.chunks, 0),
    chars,
    chunksEstimate,
  }
}
