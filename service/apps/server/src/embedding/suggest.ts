/**
 * 가까운 글로 하는 짐작 — 자리 없는 자료의 카테고리와, 갈래 없는 문서의 갈래. 장부를 읽기만 합니다. 저장하지도 확정하지도 않습니다.
 *
 * 규칙(v1.NEAR_VOTE): 눈에 띄게 가까운 글 8개까지 보고, 3개 이상이면서 6할 이상이 같은 자리일 때만 냅니다.
 *   - 근거는 이미 자리가 정해진 자료뿐입니다. 짐작도, 분류기가 가정으로 붙인 자리도 근거가 되지 않습니다. 가까운 글은 부른 쪽이 그 가운데서 찾아 줍니다.
 *   - 사람이 뗀 자리와 '아님'이라 한 갈래는 내용이 같은 사본에도 권하지 않습니다. '늘 자리 없이 둔다'고 답한 꼴의 자료에는 카테고리를 권하지 않습니다.
 *   - 같은 내용의 사본은 한 표입니다.
 *   - 문서의 갈래는 정해 둔 갈래가 둘 이상일 때만 권합니다.
 *   - 권하지 않는 자리(저장소 카테고리, 받은 자료, 그 밖의 문서)도 표로는 셉니다. 그래야 그쪽에 더 가까운 자료에 다른 자리를 권하지 않습니다.
 *
 * 찾기 일꾼 안에서 돕니다(finder-entry.ts).
 */
import { v1, type ProductProjectId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { bodyVisibleItems, type Database } from '@ragdb/store'
import type { Kysely } from 'kysely'
import { loadClassifyRules, wordRuleMatches } from '../classify/engine.ts'
import { readProjectDocs, tallyDocs } from '../projects/docs/read.ts'
import type { ItemRef, NearKind, NearPlace } from './finder-protocol.ts'

export interface NearDoc {
  sha256: string
  similarity: number
}

/** shas 마다 among 가운데 눈에 띄게 가까운 글(자기는 빼고, 가까운 차례로 NEAR_VOTE.of 개까지). 벡터가 없는 글은 답에 없습니다 */
export type Nearest = (shas: Iterable<string>, among: Iterable<string>) => Promise<Map<string, NearDoc[]>>

/** 글 하나가 놓인 자리와, 그 자리에 둔 자료 */
type Places<K extends string> = ReadonlyMap<string, ReadonlyMap<K, string>>

export interface Vote<K extends string> {
  place: K
  votes: number
  of: number
  voters: ItemRef[]
}

/** 가까운 글이 모인 자리. 근거가 모자라거나 allowed 가 아니라 하면 null. 표가 같으면 더 가까운 글이 든 쪽입니다 */
export function voteOf<K extends string>(near: readonly NearDoc[], places: Places<K>, allowed: (place: K) => boolean): Vote<K> | null {
  const { votes: least, share } = v1.NEAR_VOTE
  const voters = new Map<K, ItemRef[]>()
  for (const { sha256 } of near) {
    for (const [place, itemId] of places.get(sha256) ?? []) voters.set(place, [...(voters.get(place) ?? []), { itemId, sha256 }])
  }
  let best: Vote<K> | null = null
  for (const [place, list] of voters) {
    if (list.length < least || list.length < near.length * share || !allowed(place)) continue
    if (best === null || list.length > best.votes) best = { place, votes: list.length, of: near.length, voters: list }
  }
  return best
}

function putPlace<K extends string>(places: Map<string, Map<K, string>>, sha256: string, place: K, itemId: string): void {
  const have = places.get(sha256) ?? new Map<K, string>()
  if (!have.has(place)) have.set(place, itemId)
  places.set(sha256, have)
}

const VOTERS_SHOWN = 3

/** '늘 자리 없이 둔다'고 답한 규칙에 걸린 자료인가. signature 는 분류기가 그 자료에 적어 둔 꼴입니다 */
async function keptUnplaced(db: Kysely<Database>, scope: Scope): Promise<(item: { signature: string | null; path: string }) => boolean> {
  const matches = (await loadClassifyRules(db, scope)).filter((rule) => rule.spec.action.type === 'unplaced').map((rule) => rule.spec.match)
  return ({ signature, path }) => matches.some((match) => (match.type === 'signature' && match.value === signature) || (match.type === 'word' && wordRuleMatches(match.value, path)))
}

/** '아직 자리 없음'의 앞 limit 개. 차례는 그 목록(classify/service.ts 의 categoryItems)과 같습니다 */
export async function guessCategories(db: Kysely<Database>, scope: Scope, limit: number, nearest: Nearest): Promise<NearPlace[]> {
  const listed = await bodyVisibleItems(db, scope)
    .innerJoin('classify_state as cs', 'cs.item_id', 'i.id')
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.id', 'r.sha256', 'i.display_path as path', 'cs.signature'])
    .where('cs.workspace_id', '=', scope.workspaceId)
    .where('cs.status', '=', 'unplaced')
    .orderBy('i.display_path')
    .orderBy('i.id')
    .limit(limit)
    .execute()
  const keep = await keptUnplaced(db, scope)
  const unplaced = listed.filter((item) => !keep(item))
  if (unplaced.length === 0) return []

  const placed = await bodyVisibleItems(db, scope)
    .innerJoin('item_category as ic', 'ic.item_id', 'i.id')
    .innerJoin('category as c', 'c.id', 'ic.category_id')
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.id', 'r.sha256', 'c.id as category', 'c.name', 'c.kind'])
    .where('ic.workspace_id', '=', scope.workspaceId)
    .where('ic.status', '=', 'active')
    .where('ic.confidence', '=', 'confirmed')
    .where('c.deleted_at', 'is', null)
    .orderBy('i.display_path')
    .orderBy('i.id')
    .execute()
  const places = new Map<string, Map<string, string>>()
  const topics = new Map<string, string>()
  for (const row of placed) {
    putPlace(places, row.sha256, row.category as string, row.id)
    if (row.kind === 'topic') topics.set(row.category, row.name)
  }
  const detached = await db
    .selectFrom('item_category as ic')
    .innerJoin('item as i', 'i.id', 'ic.item_id')
    .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['ic.item_id', 'ic.category_id', 'r.sha256'])
    .where('ic.workspace_id', '=', scope.workspaceId)
    .where('ic.status', '=', 'removed')
    .execute()
  const removed = new Set(detached.flatMap((row) => [`${row.item_id}|${row.category_id}`, `${row.sha256}|${row.category_id}`]))

  const near = await nearest(unplaced.map((row) => row.sha256), places.keys())
  return unplaced.flatMap((item): NearPlace[] => {
    const vote = voteOf(near.get(item.sha256) ?? [], places, (category) => topics.has(category) && !removed.has(`${item.id}|${category}`) && !removed.has(`${item.sha256}|${category}`))
    if (vote === null) return []
    return [{ itemId: item.id, sha256: item.sha256, categoryId: vote.place, name: topics.get(vote.place) as string, votes: vote.votes, of: vote.of, nearest: vote.voters.slice(0, VOTERS_SHOWN) }]
  })
}

/** 단서도 LLM 의 제안도 없는 문서(tallyDocs 의 rest)를 가까운 문서의 갈래로. scope 는 프로젝트가 든 범위이고, 기본 프로젝트면 빈 목록입니다 */
export async function guessKinds(db: Kysely<Database>, scope: Scope, nearest: Nearest): Promise<NearKind[]> {
  const read = await readProjectDocs(db, scope, 'all')
  if (read === null) return []
  const wanted = tallyDocs(read).rest.filter((doc) => doc.bodyVisible && !doc.vanished)
  const kinds = new Map<string, v1.DocKindValue>()
  // 바깥에서 받았는지가 의심스러운 것은 근거로 쓰지 않습니다.
  for (const doc of read.docs) if (doc.kind !== null && doc.bodyVisible && doc.doubt === null) kinds.set(doc.itemId, doc.kind)
  // 정해 둔 갈래가 하나뿐이면 견줄 것이 없어, 가깝지 않은 글까지 그 갈래로 몰립니다.
  if (wanted.length === 0 || new Set(kinds.values()).size < 2) return []

  const shaOf = new Map((await bodyVisibleItems(db, scope).innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').select(['i.id', 'r.sha256']).execute()).map((row) => [row.id as string, row.sha256]))
  const places = new Map<string, Map<v1.DocKindValue, string>>()
  for (const [itemId, kind] of kinds) {
    const sha256 = shaOf.get(itemId)
    if (sha256 !== undefined) putPlace(places, sha256, kind, itemId)
  }
  const answers = await db.selectFrom('project_doc_kind').select(['item_id', 'kind']).where('workspace_id', '=', scope.workspaceId).where('project_id', '=', scope.projectId as ProductProjectId).where('state', '=', 'no').execute()
  const refused = new Set(answers.flatMap((row) => [`${row.item_id}|${row.kind}`, `${shaOf.get(row.item_id)}|${row.kind}`]))

  const near = await nearest(wanted.flatMap((doc) => shaOf.get(doc.itemId) ?? []), places.keys())
  const groups = new Map<v1.DocKindKey, ItemRef[]>()
  for (const { itemId } of wanted) {
    const sha256 = shaOf.get(itemId)
    if (sha256 === undefined) continue
    // '받은 자료'는 글의 뜻이 아니라 어디서 왔는가로 정합니다.
    const vote = voteOf(near.get(sha256) ?? [], places, (kind) => kind !== v1.DOC_KIND_OTHER && kind !== 'received' && !refused.has(`${itemId}|${kind}`) && !refused.has(`${sha256}|${kind}`))
    if (vote === null) continue
    const kind = vote.place as v1.DocKindKey
    groups.set(kind, [...(groups.get(kind) ?? []), { itemId, sha256 }])
  }
  return [...groups].map(([kind, docs]) => ({ kind, docs })).sort((a, b) => b.docs.length - a.docs.length || (a.kind < b.kind ? -1 : 1))
}
