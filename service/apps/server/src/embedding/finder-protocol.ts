/**
 * finder(찾기 일꾼 스레드)와 주고받는 메시지의 꼴.
 *
 * 함수를 싣지 않습니다. 실패에는 코드만 싣고 글이나 경로를 싣지 않습니다.
 * 임베딩 요청은 일꾼이 보내지 않습니다 — 찾는 말의 벡터는 부른 쪽이 구해 줍니다.
 */
import type { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import type { ItemFilter, WorkspaceCounts } from './targets.ts'

/**
 * core 의 Scope 전부. memberId 를 빠뜨리지 않습니다 — visibleItems 는 '함께 보는 것이거나 내 것'으로 거르고,
 * 들어오는 자료는 모두 private 입니다. 조건을 빼면 여럿이 쓰는 판에서 남의 자료가 나옵니다.
 */
export interface ScopeWire {
  workspaceId: string
  projectId: string | null
  memberId: string
  role: string
}

export function toScopeWire(scope: Scope): ScopeWire {
  return { workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: scope.memberId, role: scope.role }
}

export function fromScopeWire(wire: ScopeWire): Scope {
  return { workspaceId: wire.workspaceId, projectId: wire.projectId, memberId: wire.memberId, role: wire.role } as Scope
}

/** 범위와 거르개로 캐시를 가르는 열쇠. 구성원만 다른 요청이 나눠 쓰지 않습니다 */
export function scopeKey(wire: ScopeWire, filter?: ItemFilter): string {
  return JSON.stringify([wire.workspaceId, wire.projectId, wire.memberId, wire.role, filter?.kinds ?? null, filter?.pathHas ?? null, filter?.itemIds ?? null])
}

/** 요청의 내용. setId 가 null 이면 세트가 없는 것으로 셉니다. now 는 부른 쪽 시계의 지금(못 만든 글을 다시 볼 때인지 가립니다) */
export type FinderCall =
  | { op: 'search'; scope: ScopeWire; setId: number; vector: Float32Array; limit: number; filter?: ItemFilter }
  | { op: 'similar'; scope: ScopeWire; setId: number; sha256: string; limit: number }
  | { op: 'near'; scope: ScopeWire; setId: number; threshold: number }
  /** 늘 작업 공간 전체 */
  | { op: 'counts'; scope: ScopeWire; setId: number | null; now: number }
  /** 부른 범위와 거르개. sha256s 를 주면 그 글만, recipe 를 주면 그 조건의 데이터세트에 실릴 글만 */
  | { op: 'coverage'; scope: ScopeWire; setId: number | null; now: number; filter?: ItemFilter; sha256s?: string[]; recipe?: v1.DatasetRecipe }
  /** 셈에 든 글 가운데 못 만든 글이나 다시 만들면 좋아질 글의 해시. 늘 작업 공간 전체 */
  | { op: 'pick'; scope: ScopeWire; setId: number; now: number; which: 'failed' | 'improvable' }
  /** 늘 작업 공간 전체 */
  | { op: 'gone'; scope: ScopeWire }
  /** '아직 자리 없음'의 앞 limit 개(그 목록의 차례)마다, 가까운 글이 모인 카테고리 */
  | { op: 'near-categories'; scope: ScopeWire; setId: number; limit: number }
  /** scope 의 프로젝트에서 단서도 제안도 없는 문서를, 가까운 문서가 모인 갈래로 */
  | { op: 'near-docs'; scope: ScopeWire; setId: number }
  /** 글의 겹침(text_sig). 세트가 없어도 됩니다 */
  | { op: 'near-text'; scope: ScopeWire; threshold: number }
  | { op: 'close' }

export type FinderOp = FinderCall['op']
export type FinderRequest = FinderCall & { id: number }

/** no-set 세트나 vectors.db 가 없음(죽은 것으로 세지 않습니다) · dims 벡터의 길이가 다름 · no-doc 그 글의 벡터가 없음(similar) */
export type FinderErrorCode = 'no-set' | 'dims' | 'no-doc' | 'internal'

/** 글 하나가 한 줄입니다 */
export interface FinderHit {
  sha256: string
  /** 이 글을 가진, 범위와 거르개에 맞는 첫 자료 */
  itemId: string
  /** 같은 내용의 다른 자료 수(itemId 는 빼고) */
  copies: number
  similarity: number
  line: number
  start: number
  /** 가장 가까운 조각의 앞부분. similar 는 글끼리 견주므로 빈 글입니다 */
  preview: string
}

export interface FinderHits {
  /** 견준 세트의 모델 */
  model: string
  hits: FinderHit[]
  /** 견준 글 */
  compared: number
  /** 문턱을 넘은 글 */
  total: number
}

export interface FinderNear {
  /** 견준 글 */
  docs: number
  /** 견준 세트의 모델 */
  model: string
  /** 후보가 너무 많아 멈췄는가. 이때 groups 는 멈출 때까지 찾은 것입니다 */
  capped: boolean
  groups: Array<{ members: Array<{ sha256: string; chars: number }>; min: number; max: number }>
}

export interface FinderNearText {
  /** 부른 범위의 대상 */
  total: number
  /** 그 가운데 서명을 마친 글(짧아서 견주지 않는 글도 듭니다) */
  ready: number
  /** 견준 글(짧은 글은 빼고) */
  docs: number
  capped: boolean
  /** min · max 는 묶음 안에서 가장 먼 짝과 가장 가까운 짝이 겹친 정도(0~1) */
  groups: FinderNear['groups']
}

/** 자료 하나와 그 글 */
export interface ItemRef {
  itemId: string
  sha256: string
}

/** 카테고리의 짐작 하나 */
export interface NearPlace extends ItemRef {
  categoryId: string
  name: string
  votes: number
  of: number
  /** 그 표를 준 자료. 가까운 차례로 셋까지 */
  nearest: ItemRef[]
}

/** 같은 갈래로 짐작한 문서. 차례는 문서의 차례 그대로입니다 */
export interface NearKind {
  kind: v1.DocKindKey
  docs: ItemRef[]
}

export interface Coverage {
  ready: number
  total: number
  failed: number
}

/** 요청마다의 답 */
export interface FinderValues {
  search: FinderHits
  similar: FinderHits
  near: FinderNear
  counts: WorkspaceCounts
  coverage: Coverage
  pick: string[]
  gone: string[]
  /** 근거가 모자란 자료의 줄은 없습니다 */
  'near-categories': NearPlace[]
  'near-docs': NearKind[]
  'near-text': FinderNearText
  close: null
}

export type FinderReply = { id: number; ok: true; value: FinderValues[FinderOp] } | { id: number; ok: false; code: FinderErrorCode }
