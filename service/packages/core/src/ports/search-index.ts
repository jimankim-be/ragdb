/**
 * SearchIndex 포트 — 낱말 색인(search.db, FTS5)과 검색.
 *
 * 색인 단위는 (단위 ID, 종류, 부모 자료 판)입니다. 종류는 '자료 판 전체' 하나입니다.
 * 색인 전에 글·제목·경로·질의를 모두 NFC 로 정규화합니다.
 * '비밀 의심' 자료는 색인에 넣지 않습니다. 다른 작업 공간·다른 프로젝트의 자료가 결과에 나오면 안 됩니다.
 * 검색 결과는 색인 시점뿐 아니라 조회 시점에도 장부의 표시로 한 번 더 거릅니다
 * (store 의 bodyVisibleItems · filterBodyVisibleItemIds 만 씁니다. 자료 표를 직접 읽지 않습니다).
 * 색인 상태는 derivation 의 종류 'fts' 한 줄로 적습니다(unit_id = 단위 ID).
 * 구현: packages/search.
 */
import type { ItemId, RevisionId, SourceId } from '@ragdb/contract'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

/** 색인 단위의 종류. 조각 단위 색인이 생기면 값이 늘어납니다 */
export const INDEX_UNIT_KINDS = ['revision'] as const
export type IndexUnitKind = (typeof INDEX_UNIT_KINDS)[number]

export interface IndexUnit {
  /** 단위 ID. 종류가 revision 이면 자료 판 ID 와 같습니다 */
  unitId: string
  unitKind: IndexUnitKind
  /** 부모 자료 판 */
  revisionId: RevisionId
  itemId: ItemId
  sourceId: SourceId
  title: string
  /** 수집 경로 안에서의 길(원래 모양) */
  path: string
  /** 읽어 낸 글 */
  text: string
}

export interface SearchRequest {
  q: string
  limit?: number
  offset?: number
}

export interface SearchSnippet {
  /** 원문 발췌 */
  text: string
  /** 발췌 안에서 맞은 자리 [시작, 끝) */
  matches: Array<[number, number]>
  /** 읽어 낸 글 전체에서 이 발췌가 시작하는 글자 위치(0부터, UTF-16 단위) */
  start: number
  /** 발췌가 시작하는 줄 번호(1부터) */
  line: number
}

export interface SearchHit {
  unitId: string
  unitKind: IndexUnitKind
  itemId: ItemId
  revisionId: RevisionId
  sourceId: SourceId
  title: string
  path: string
  score: number
  snippets: SearchSnippet[]
}

export interface SearchResult {
  total: number
  hits: SearchHit[]
}

export interface IndexStatus {
  /** 색인에 든 단위 수 */
  units: number
  /** 장부에는 읽어 낸 글이 있는데 색인에 없는 단위 수 */
  missing: number
  /** 색인에는 있는데 장부에서 지금 판이 아닌 단위 수 */
  stale: number
}

export interface SearchIndex {
  /** 단위 하나를 넣습니다(같은 단위 ID 가 있으면 바꿉니다) */
  indexUnit(scope: Scope, unit: IndexUnit): Promise<PortResult<{ indexed: boolean }>>
  /** 자료 판 하나를 장부와 읽어 낸 글에서 찾아 색인합니다(흐름의 index_text 걸음이 부릅니다) */
  indexRevision(scope: Scope, revisionId: RevisionId): Promise<PortResult<{ indexed: boolean; skipped: string | null }>>
  removeUnits(scope: Scope, selector: { itemId?: ItemId; revisionId?: RevisionId; unitIds?: string[] }): Promise<PortResult<{ removed: number }>>
  /** 같은 조건이면 같은 순서를 냅니다(점수가 같으면 ID 로 가름) */
  search(scope: Scope, request: SearchRequest): Promise<PortResult<SearchResult>>
  /** 장부와 대조합니다(켤 때, ingest 가 일꾼을 돌리기 전, reindex 때) */
  status(scope: Scope): Promise<PortResult<IndexStatus>>
  /**
   * 빠진 단위만 채웁니다: 장부에는 읽어 낸 글이 있는데 색인에 없는 단위를 넣습니다. 아무것도 지우지 않으므로
   * 다른 프로세스가 색인하는 중에도 돌릴 수 있습니다(status 가 missing > 0 일 때 켤 때와 ingest 전에 부릅니다).
   * unreadable 은 읽어 낸 글의 파일을 가져오지 못해 넣지 못한 단위 수입니다(장부의 fts 줄에 failed 로 적습니다).
   */
  repair(scope: Scope): Promise<PortResult<{ indexed: number; unreadable: number }>>
  /** 장부와 derived 에서 색인을 다시 만듭니다. search.db 를 지운 뒤에도 됩니다 */
  reindex(scope: Scope): Promise<PortResult<{ units: number; removed: number }>>
}
