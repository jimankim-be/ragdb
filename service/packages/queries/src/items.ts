/**
 * 자료 목록(GET /api/items)과 완전 동일 중복(GET /api/duplicates).
 *
 * 목록의 q 는 경로 일치입니다(제목 = 파일 이름, 파일 이름은 경로의 마지막 마디라 경로 열쇠 하나에 대면 셋을 모두 봅니다).
 * 낱말 색인에 기대지 않습니다(본문 검색은 /api/v1/search).
 *
 * 완전 동일 중복 = 지금 판이 같은 blob 을 가리키는 자료들의 묶음. 저장하지 않고 계산합니다.
 * 묶음은 이 Scope 가 볼 수 있는 자료 안에서만 만듭니다(다른 프로젝트나 남의 개인 자료가 묶음에 드러나지 않게).
 */
import {
  duplicateGroupIdOf,
  mockAvailable,
  type BatchId,
  type CountLine,
  type DuplicateGroup,
  type ItemId,
  type RawKind,
  type ReadStatus,
  type RepoId,
  type SourceId,
  type views,
} from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { visibleItems } from '@ragdb/store'
import { sql } from 'kysely'
import {
  escapeLike,
  itemBase,
  mtimeDaySql,
  needleOf,
  num,
  quarantineSql,
  rawKindSql,
  readStatusSql,
  type Db,
  type ItemBaseQuery,
  type QueryContext,
} from './base.ts'
import { selectRowColumns, toListRow } from './rows.ts'

export const DEFAULT_PAGE_SIZE = 50
export const MAX_PAGE_SIZE = 200

const KIND_ORDER: readonly RawKind[] = ['mail', 'document', 'code']
const KIND_LABEL: Record<RawKind, string> = { mail: '메일', document: '문서', code: '소스코드' }

const STATE_ORDER: readonly views.ItemStateFilter[] = ['classified', 'unclassified', 'failed', 'excluded', 'waiting']
const STATE_LABEL: Record<views.ItemStateFilter, string> = {
  classified: '분류됨',
  unclassified: '미분류',
  failed: '읽기 실패',
  excluded: '정리에서 뺌',
  waiting: '아직 처리 전',
}

/** 읽어 내기 상태 → 면 필터의 처리 상태. 분류 걸음이 없어 읽은 자료도 '아직 처리 전'입니다 */
export function stateOfReadStatus(readStatus: ReadStatus): views.ItemStateFilter {
  if (readStatus === 'failed') return 'failed'
  if (readStatus === 'excluded') return 'excluded'
  return 'waiting'
}

const DUPLICATE_GROUP_ID = /^dup_([0-9a-f]{24})$/
const ID_CHUNK = 500

/** 이 Scope 가 볼 수 있는 자료 가운데 지금 판의 내용이 둘 이상 겹치는 해시(하위 질의) */
function duplicateShaQuery(db: Db, scope: Scope) {
  return visibleItems(db, scope)
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select('r.sha256')
    .groupBy('r.sha256')
    .having((eb) => eb.fn.countAll(), '>', 1)
}

/** 주어진 해시 가운데 중복 묶음을 이루는 것 */
export async function duplicateShasAmong(db: Db, scope: Scope, shas: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>()
  const unique = [...new Set(shas)]
  for (let at = 0; at < unique.length; at += ID_CHUNK) {
    const rows = await duplicateShaQuery(db, scope)
      .where('r.sha256', 'in', unique.slice(at, at + ID_CHUNK))
      .execute()
    for (const row of rows) found.add(row.sha256)
  }
  return found
}

function positiveInt(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

/** 조건을 겁니다. 이 조회가 다루지 않는 기능(카테고리, 분류, 데이터세트, 일감, 버전 사슬)의 조건은 맞는 자료가 없습니다 */
function applyFilters(base: ItemBaseQuery, db: Db, scope: Scope, query: views.ItemListQuery): ItemBaseQuery {
  let qb = base
  let impossible = false

  const needle = query.q === undefined ? '' : needleOf(query.q)
  if (needle !== '') {
    const pattern = `%${escapeLike(needle)}%`
    qb = qb.where(sql<boolean>`${sql.ref('i.item_key')} like ${pattern} escape '!'`)
  }
  if (query.kind !== undefined) qb = qb.where(rawKindSql, '=', query.kind)
  if (query.sourceId !== undefined) qb = qb.where('i.source_id', '=', query.sourceId as SourceId)
  if (query.repoId !== undefined) qb = qb.where('i.repo_id', '=', query.repoId as RepoId)
  if (query.batchId !== undefined) qb = qb.where('r.batch_id', '=', query.batchId as BatchId)

  if (query.state !== undefined) {
    if (query.state === 'failed' || query.state === 'excluded') qb = qb.where(readStatusSql, '=', query.state)
    else if (query.state === 'waiting') qb = qb.where(readStatusSql, 'in', ['read', 'pending'])
    else impossible = true
  }
  if (query.quarantine !== undefined) {
    qb = query.quarantine === 'any' ? qb.where(quarantineSql, 'is not', null) : qb.where(quarantineSql, '=', query.quarantine)
  }
  if (query.duplicateGroup !== undefined) {
    const prefix = DUPLICATE_GROUP_ID.exec(query.duplicateGroup)?.[1]
    if (prefix === undefined) impossible = true
    else {
      qb = qb
        .where(sql<boolean>`${sql.ref('r.sha256')} like ${`${prefix}%`}`)
        .where('r.sha256', 'in', duplicateShaQuery(db, scope))
    }
  }

  // 카테고리가 없는 것('none')은 지금 모든 자료가 해당합니다. 그 밖의 카테고리는 아직 없습니다.
  if (query.categoryId !== undefined && query.categoryId !== 'none') impossible = true
  if (query.candidateId !== undefined) impossible = true
  // 분류 상태는 분류가 끝난 자료에만 뜻이 있습니다(화면 계약). 분류 걸음이 아직 없습니다.
  if (query.classification !== undefined) impossible = true
  if (query.datasetId !== undefined) impossible = true
  // 이 projectId 는 일감(WorkProjectId)입니다. 제품의 프로젝트는 요청의 X-Project 로 정합니다.
  if (query.projectId !== undefined) impossible = true
  if (query.versionChain !== undefined) impossible = true

  return impossible ? qb.where(sql<boolean>`1 = 0`) : qb
}

function applySort(qb: ItemBaseQuery, sort: views.ItemSort): ItemBaseQuery {
  // 같은 조건이면 같은 순서: 마지막은 늘 ID 입니다. 날짜가 없는 자료는 늘 맨 뒤.
  const dateMissing = sql<number>`case when ${sql.ref('r.mtime_ms')} is null then 1 else 0 end`
  switch (sort) {
    case 'date-asc':
      return qb.orderBy(dateMissing).orderBy(mtimeDaySql, 'asc').orderBy('i.id')
    case 'received-desc':
      return qb.orderBy('i.received_at', 'desc').orderBy('i.id')
    case 'title':
      return qb.orderBy('i.file_name').orderBy('i.id')
    default:
      return qb.orderBy(dateMissing).orderBy(mtimeDaySql, 'desc').orderBy('i.id')
  }
}

function linesIn<K extends string>(counts: Map<K, number>, order: readonly K[], labels: Record<K, string>): CountLine<K>[] {
  return order.filter((key) => (counts.get(key) ?? 0) > 0).map((key) => ({ key, label: labels[key], count: counts.get(key) ?? 0 }))
}

export async function listItems(ctx: QueryContext, scope: Scope, query: views.ItemListQuery = {}): Promise<views.ItemListResponse> {
  const { db } = ctx
  const filtered = applyFilters(itemBase(db, scope), db, scope, query)

  // 조건에 맞는 자료 전체를 한 번에 셉니다(전체 건수와 면별 건수가 같은 질의에서 나옵니다).
  const tallies = await filtered
    .select((eb) => ['i.source_id', rawKindSql.as('raw_kind'), readStatusSql.as('read_status'), eb.fn.countAll().as('n')])
    .groupBy(['i.source_id', rawKindSql, readStatusSql])
    .execute()

  let total = 0
  const byKind = new Map<RawKind, number>()
  const byState = new Map<views.ItemStateFilter, number>()
  const bySource = new Map<SourceId, number>()
  for (const tally of tallies) {
    const count = num(tally.n)
    total += count
    byKind.set(tally.raw_kind, (byKind.get(tally.raw_kind) ?? 0) + count)
    const state = stateOfReadStatus(tally.read_status)
    byState.set(state, (byState.get(state) ?? 0) + count)
    bySource.set(tally.source_id, (bySource.get(tally.source_id) ?? 0) + count)
  }

  const sourceNames = new Map<SourceId, string>()
  if (bySource.size > 0) {
    const sources = await db
      .selectFrom('source')
      .select(['id', 'name'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('id', 'in', [...bySource.keys()])
      .execute()
    for (const source of sources) sourceNames.set(source.id, source.name)
  }

  const pageSize = Math.min(positiveInt(query.pageSize) ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(positiveInt(query.page) ?? 1, lastPage)

  const records = await selectRowColumns(applySort(filtered, query.sort ?? 'date-desc'))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .execute()
  const duplicateShas = await duplicateShasAmong(db, scope, records.map((record) => record.sha256))

  return {
    rows: records.map((record) => toListRow(record, duplicateShas)),
    total,
    available: mockAvailable(total),
    page,
    pageSize,
    facets: {
      kind: linesIn(byKind, KIND_ORDER, KIND_LABEL),
      state: linesIn(byState, STATE_ORDER, STATE_LABEL),
      // 분류가 끝난 자료가 아직 없습니다.
      classification: [],
      source: [...bySource.entries()]
        .map(([key, count]) => ({ key: key as string, label: sourceNames.get(key) ?? key, count }))
        .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    },
  }
}

export interface DuplicateMember {
  itemId: ItemId
  fileName: string
  receivedAt: number
}

/** 중복 묶음 하나를 화면 모양으로. members 는 받은 순서(같으면 ID 순)여야 합니다 */
export function toDuplicateGroup(sha256: string, members: readonly DuplicateMember[]): DuplicateGroup {
  const first = members[0]
  return {
    id: duplicateGroupIdOf(sha256),
    tier: 'identical',
    capability: 'none',
    itemIds: members.map((member) => member.itemId),
    // 먼저 받은 것을 대표로 둡니다.
    representativeId: first === undefined ? null : first.itemId,
    similarity: null,
    // 내용이 완전히 같으면 묻지 않고 '같은 것'입니다.
    decision: 'same',
    text: first === undefined ? '' : `내용이 같은 자료 ${members.length}건 — ${first.fileName}`,
  }
}

export async function listDuplicates(ctx: QueryContext, scope: Scope): Promise<views.DuplicatesResponse> {
  const { db } = ctx
  const rows = await visibleItems(db, scope)
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.id', 'i.file_name', 'i.received_at', 'r.sha256'])
    .where('r.sha256', 'in', duplicateShaQuery(db, scope))
    .orderBy('r.sha256')
    .orderBy('i.received_at')
    .orderBy('i.id')
    .execute()

  const bySha = new Map<string, DuplicateMember[]>()
  for (const row of rows) {
    const members = bySha.get(row.sha256) ?? []
    members.push({ itemId: row.id, fileName: row.file_name, receivedAt: row.received_at })
    bySha.set(row.sha256, members)
  }
  const groups = [...bySha.entries()]
    .map(([sha256, members]) => ({ at: members[0]?.receivedAt ?? 0, group: toDuplicateGroup(sha256, members) }))
    .sort((a, b) => a.at - b.at || (a.group.id < b.group.id ? -1 : a.group.id > b.group.id ? 1 : 0))
    .map((entry) => entry.group)

  return {
    groups,
    // 버전 사슬을 찾는 걸음이 아직 없습니다.
    chains: [],
    totals: {
      identicalGroups: groups.length,
      identicalItems: rows.length,
      nearGroups: 0,
      semanticGroups: 0,
      versionChains: 0,
      chainsWithoutCanonical: 0,
    },
  }
}
