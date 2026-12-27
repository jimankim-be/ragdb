/**
 * Seek — 찾기와 셈의 손잡이. 라우트 · MCP · 명령줄 · 계산의 상태 · 이어 하기가 모두 이것을 부릅니다.
 *
 * 예상할 수 있는 실패는 던지지 않습니다. 찾기는 { ok: false, code } 를, 셈은 null(세지 못함 — 0 이 아닙니다)을 냅니다.
 * 자료의 이름과 경로는 내보내기 직전에 bodyVisibleItems 로 다시 봅니다(itemsBySha). 셈한 뒤에 가려졌을 수 있습니다.
 *
 * 셈은 모두 finder(일꾼 스레드)가 합니다. 일꾼은 첫 부름 때 뜨고 쉬면 내려갑니다.
 */
import { existsSync } from 'node:fs'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { v1 } from '@ragdb/contract'
import type { Clock, DataHome, Scope } from '@ragdb/core'
import { bodyVisibleItems, type Store } from '@ragdb/store'
import { createFinder, type Finder, type FinderAnswer } from './finder.ts'
import { toScopeWire, type Coverage, type FinderErrorCode, type FinderHits, type FinderNear, type ItemRef, type NearKind, type NearPlace } from './finder-protocol.ts'
import { acceptOf, type ItemFilter, type WorkspaceCounts } from './targets.ts'
import type { SetPair } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

/** 찾는 말의 벡터와, 그것을 계산한 세트. 짝지어 다닙니다 — 따로 물으면 그사이 갈아탄 세트의 글과 견주게 됩니다 */
export interface QueryVector {
  vector: Float32Array
  setId: number
}

/** 찾는 말이 온 곳. 바깥 API 면 screen 이 아닌 것은 넓은 승인(v1.QUERY_APPROVALS 의 everywhere)이 있어야 나갑니다 */
export type QueryFrom = 'screen' | 'mcp' | 'cli'

/** embedding.queryVector 의 답 */
export type QueryVectorResult = ({ ok: true } & QueryVector) | { ok: false; reason: v1.FallbackReason }

export interface SeekItem {
  itemId: string
  revisionId: string
  sourceId: string
  title: string
  path: string
  kind: string
  sha256: string
}

export interface SeekHit extends SeekItem {
  /** 같은 내용의 다른 자료 수(자기는 빼고) */
  copies: number
  similarity: number
  /** 가장 가까운 조각. similar 는 null */
  snippet: { text: string; start: number; line: number } | null
}

/** no-set 이면 부른 쪽이 벡터부터 한 번만 다시 구합니다 · finder 일꾼이 죽었거나 늦음 */
export type SeekErrorCode = Exclude<FinderErrorCode, 'internal'> | 'finder'
export type SeekFailure = { ok: false; code: SeekErrorCode }

export type SeekResult =
  | {
      ok: true
      /** 견준 세트의 모델 */
      model: string
      hits: SeekHit[]
      /** 견준 글 */
      compared: number
      /** 눈에 띄게 가까운 글 */
      total: number
    }
  | SeekFailure

export interface NearGroup {
  min: number
  max: number
  /** 볼 수 있는 자료만. 서로 다른 글이 둘 이상입니다 */
  members: Array<SeekItem & { chars: number }>
}

export type NearResult = { ok: true; model: string; docs: number; capped: boolean; groups: NearGroup[] } | SeekFailure

export type NearTextResult = { ok: true; total: number; ready: number; docs: number; capped: boolean; groups: NearGroup[] } | SeekFailure

/** 이 자료를 가까운 글이 모인 자리에 두자는 짐작. 저장하지 않습니다 */
export interface NearCategory extends Pick<NearPlace, 'itemId' | 'categoryId' | 'name' | 'votes' | 'of'> {
  /** 그 표를 준 자료의 파일 이름 */
  nearest: string[]
}

export type NearCategoriesResult = { ok: true; rows: NearCategory[] } | SeekFailure

export type NearKindsResult = { ok: true; kinds: Array<{ kind: NearKind['kind']; docs: SeekItem[] }> } | SeekFailure

export interface Seek {
  search(scope: Scope, query: QueryVector, options: { limit: number; filter?: ItemFilter }): Promise<SeekResult>
  /** 찾는 세트에서. 그 글의 벡터가 없으면 'no-doc' */
  similar(scope: Scope, sha256: string, limit: number): Promise<SeekResult>
  near(scope: Scope, threshold: number): Promise<NearResult>
  /** 글의 겹침으로. 임베딩이 꺼져 있어도 됩니다 */
  nearText(scope: Scope, threshold: number): Promise<NearTextResult>
  /** 자리 없는 자료마다 가까운 글이 모인 카테고리. 근거가 모자라면 그 자료의 줄이 없습니다. 찾는 세트로 */
  nearCategories(scope: Scope, limit: number): Promise<NearCategoriesResult>
  /** scope 의 프로젝트에서 갈래 없는 문서를 가까운 문서의 갈래로. 찾는 세트로 */
  nearKinds(scope: Scope): Promise<NearKindsResult>
  /** 늘 작업 공간 전체, 만드는 세트로. 세지 못했으면 null. 저절로 되풀이하는 부름은 quiet 로 합니다(일꾼이 쉬면 내려가게) */
  counts(scope: Scope, options?: { quiet?: boolean }): Promise<WorkspaceCounts | null>
  /**
   * 부른 범위(거르개를 주면 거기에 맞는 글만), 찾는 세트로(없으면 만드는 세트). 세지 못했으면 null. recipe 를 주면 그 데이터세트에 실릴 글로 셉니다.
   * 세트가 없으면 null 이지만, unset 을 주면 아무것도 만들지 않은 것으로 셉니다
   */
  coverage(scope: Scope, options?: { filter?: ItemFilter; sha256s?: string[]; recipe?: v1.DatasetRecipe; unset?: boolean }): Promise<Coverage | null>
  /** 이 세트가 못 만든 글, 또는 다시 만들면 좋아질 글의 sha. 늘 작업 공간 전체. 보지 못했으면 null */
  pick(scope: Scope, setId: number, which: 'failed' | 'improvable'): Promise<string[] | null>
  /** 지울 글의 sha(targets.ts 의 goneShas). vectors.db 가 없으면 빈 목록, 보지 못했으면 null. 늘 quiet 입니다 */
  gone(scope: Scope): Promise<string[] | null>
  close(): Promise<void>
}

export interface SeekDeps {
  home: DataHome
  store: Store
  clock: Clock
  /** 지금의 세트 짝. vectors.db 가 없으면 만들지 않고 { search: null, build: null } */
  sets(scope: Scope): Promise<SetPair>
  /** 시험이 바꿔 끼웁니다. close() 가 함께 닫습니다 */
  finder?: Finder
}

/** 한 번에 묻는 해시. 부른 스레드를 오래 붙들지 않게 사이사이 자리를 내줍니다 */
const SHA_CHUNK = 50

/** 이 범위가 본문을 볼 수 있고 거르개에 맞는 자료 가운데 지금 판의 해시가 shas 에 든 것. 경로 · ID 순서 */
export async function itemsBySha(db: Store['db'], scope: Scope, shas: readonly string[], filter?: ItemFilter): Promise<Map<string, SeekItem[]>> {
  const accept = acceptOf(filter)
  const found = new Map<string, SeekItem[]>()
  for (let at = 0; at < shas.length; at += SHA_CHUNK) {
    if (at > 0) await nextTurn()
    const rows = await bodyVisibleItems(db, scope)
      .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
      .select(['i.id', 'i.source_id', 'i.display_path', 'i.file_name', 'i.kind', 'i.extension', 'r.id as revision_id', 'r.sha256'])
      // 해시에서 자료로 갑니다. 조인의 조건만 주면 해시가 하나여도 작업 공간의 자료를 모두 훑는 길을 고르기도 합니다(자료 2만에서 22ms).
      .where('i.id', 'in', (eb) => eb.selectFrom('item_revision as have').select('have.item_id').where('have.workspace_id', '=', scope.workspaceId).where('have.sha256', 'in', shas.slice(at, at + SHA_CHUNK)))
      .where('r.workspace_id', '=', scope.workspaceId)
      .where('r.sha256', 'in', shas.slice(at, at + SHA_CHUNK))
      .orderBy('i.display_path')
      .orderBy('i.id')
      .execute()
    for (const row of rows) {
      if (!accept({ itemId: row.id, kind: row.kind, extension: row.extension, path: row.display_path })) continue
      const list = found.get(row.sha256) ?? []
      list.push({ itemId: row.id, revisionId: row.revision_id, sourceId: row.source_id, title: row.file_name, path: row.display_path, kind: row.kind, sha256: row.sha256 })
      found.set(row.sha256, list)
    }
  }
  return found
}

export function createSeek(deps: SeekDeps): Seek {
  const { home, store, clock } = deps
  const filePath = vectorDbPath(home)
  const finder = deps.finder ?? createFinder({ homeRoot: home.root })

  async function setsOf(scope: Scope): Promise<SetPair | null> {
    try {
      return await deps.sets(scope)
    } catch {
      return null
    }
  }

  const refused = (code: FinderErrorCode | 'finder'): SeekFailure => ({ ok: false, code: code === 'internal' ? 'finder' : code })

  /** 일꾼이 셈한 뒤에 가려진 자료를 뺍니다. 자료의 이름은 여기서 읽은 것만 냅니다 */
  async function hitsOf(scope: Scope, answer: FinderAnswer<'search' | 'similar'>, withSnippet: boolean, filter?: ItemFilter): Promise<SeekResult> {
    if (!answer.ok) return refused(answer.code)
    const { model, hits, compared, total }: FinderHits = answer.value
    const items = await itemsBySha(store.db, scope, hits.map((hit) => hit.sha256), filter)
    const kept: SeekHit[] = []
    for (const hit of hits) {
      const copies = items.get(hit.sha256) ?? []
      const item = copies.find((one) => one.itemId === hit.itemId) ?? copies[0]
      if (item === undefined) continue
      kept.push({ ...item, copies: copies.length - 1, similarity: hit.similarity, snippet: withSnippet ? { text: hit.preview, start: hit.start, line: Math.max(1, hit.line) } : null })
    }
    return { ok: true, model, hits: kept, compared, total: total - (hits.length - kept.length) }
  }

  /** 볼 수 있는 자료로 옮긴 묶음. 볼 수 있는 글이 둘 이상일 때만 묶음입니다 */
  async function nearGroupsOf(scope: Scope, found: FinderNear['groups']): Promise<NearGroup[]> {
    const items = await itemsBySha(store.db, scope, found.flatMap((group) => group.members.map((member) => member.sha256)))
    const groups: NearGroup[] = []
    for (const { min, max, members } of found) {
      const seen = members.filter((member) => items.has(member.sha256))
      if (seen.length >= 2) groups.push({ min, max, members: seen.flatMap((member) => (items.get(member.sha256) as SeekItem[]).map((item) => ({ ...item, chars: member.chars }))) })
    }
    return groups
  }

  /** 자료 번호마다, 지금도 본문을 볼 수 있는 자료 */
  async function itemsByRef(scope: Scope, refs: readonly ItemRef[]): Promise<Map<string, SeekItem>> {
    const items = await itemsBySha(store.db, scope, [...new Set(refs.map((one) => one.sha256))])
    return new Map([...items.values()].flat().map((item) => [item.itemId, item]))
  }

  return {
    async search(scope, query, options) {
      // slice 는 벡터가 큰 버퍼의 한 조각일 때 버퍼째 건너가지 않게 합니다.
      const answer = await finder.ask({ op: 'search', scope: toScopeWire(scope), setId: query.setId, vector: query.vector.slice(), limit: options.limit, ...(options.filter === undefined ? {} : { filter: options.filter }) })
      return hitsOf(scope, answer, true, options.filter)
    },

    async similar(scope, sha256, limit) {
      const sets = await setsOf(scope)
      if (sets === null) return refused('finder')
      if (sets.search === null) return refused('no-set')
      return hitsOf(scope, await finder.ask({ op: 'similar', scope: toScopeWire(scope), setId: sets.search.id, sha256, limit }), false)
    },

    async near(scope, threshold) {
      const sets = await setsOf(scope)
      if (sets === null) return refused('finder')
      if (sets.search === null) return refused('no-set')
      const answer = await finder.ask({ op: 'near', scope: toScopeWire(scope), setId: sets.search.id, threshold })
      if (!answer.ok) return refused(answer.code)
      const found: FinderNear = answer.value
      return { ok: true, model: found.model, docs: found.docs, capped: found.capped, groups: await nearGroupsOf(scope, found.groups) }
    },

    async nearText(scope, threshold) {
      const answer = await finder.ask({ op: 'near-text', scope: toScopeWire(scope), threshold })
      if (!answer.ok) return refused(answer.code)
      const { total, ready, docs, capped, groups } = answer.value
      return { ok: true, total, ready, docs, capped, groups: await nearGroupsOf(scope, groups) }
    },

    async nearCategories(scope, limit) {
      const sets = await setsOf(scope)
      if (sets === null) return refused('finder')
      if (sets.search === null) return refused('no-set')
      const answer = await finder.ask({ op: 'near-categories', scope: toScopeWire(scope), setId: sets.search.id, limit })
      if (!answer.ok) return refused(answer.code)
      const seen = await itemsByRef(scope, answer.value.flatMap((row) => [row, ...row.nearest]))
      return {
        ok: true,
        rows: answer.value.flatMap(({ itemId, categoryId, name, votes, of, nearest }) =>
          seen.has(itemId) ? [{ itemId, categoryId, name, votes, of, nearest: nearest.flatMap((one) => seen.get(one.itemId)?.title ?? []) }] : [],
        ),
      }
    },

    async nearKinds(scope) {
      const sets = await setsOf(scope)
      if (sets === null) return refused('finder')
      if (sets.search === null) return refused('no-set')
      const answer = await finder.ask({ op: 'near-docs', scope: toScopeWire(scope), setId: sets.search.id })
      if (!answer.ok) return refused(answer.code)
      const seen = await itemsByRef(scope, answer.value.flatMap((group) => group.docs))
      return { ok: true, kinds: answer.value.map(({ kind, docs }) => ({ kind, docs: docs.flatMap((one) => seen.get(one.itemId) ?? []) })).filter((group) => group.docs.length > 0) }
    },

    async counts(scope, options = {}) {
      const sets = await setsOf(scope)
      if (sets === null) return null
      const answer = await finder.ask({ op: 'counts', scope: toScopeWire(scope), setId: sets.build?.id ?? null, now: clock.now() }, options)
      return answer.ok ? answer.value : null
    },

    async coverage(scope, options = {}) {
      const sets = await setsOf(scope)
      const set = sets?.search ?? sets?.build ?? null
      if (sets === null || (set === null && options.unset !== true)) return null
      const { filter, sha256s, recipe } = options
      const answer = await finder.ask({ op: 'coverage', scope: toScopeWire(scope), setId: set?.id ?? null, now: clock.now(), ...(filter === undefined ? {} : { filter }), ...(sha256s === undefined ? {} : { sha256s }), ...(recipe === undefined ? {} : { recipe }) })
      return answer.ok ? answer.value : null
    },

    async pick(scope, setId, which) {
      const answer = await finder.ask({ op: 'pick', scope: toScopeWire(scope), setId, now: clock.now(), which })
      return answer.ok ? answer.value : null
    },

    async gone(scope) {
      if (!existsSync(filePath)) return []
      const answer = await finder.ask({ op: 'gone', scope: toScopeWire(scope) }, { quiet: true })
      return answer.ok ? answer.value : null
    },

    close: () => finder.close(),
  }
}
