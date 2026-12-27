/**
 * 자료 카드와 면 거르기 · 같은 내용 묶음 · 버전 묶음 추정 · 계보 — /api/v1/library 의 조회 계산.
 *
 *   createLibraryQueries({ store, clock })
 *     .items(scope, query)        면마다 건수가 붙은 자료 목록
 *     .duplicates(scope, limit)   같은 내용의 자료 묶음 + 버전 묶음 추정
 *     .lineage(scope, itemId)     자료 하나의 계보. 볼 수 없는 자료면 null
 *
 * 약속(다른 조회와 같습니다): 자료는 itemBase(= store 의 visibleItems)에서만 읽고, 숫자는 저장하지 않고 세며, 쓰지 않습니다.
 *
 * 목록은 조건에 맞는 자료의 가벼운 줄(열 몇 개)을 한 번에 읽어 메모리에서 거르고 셉니다. 면 하나의 건수를
 * '그 면만 빼고 나머지 조건을 건' 자료에서 세려면 면마다 질의가 따로 필요한데, 한 번 읽어 세는 쪽이 단순하고
 * 자료 수만 건까지는 충분히 빠릅니다(버전 묶음 추정도 이름 전체가 필요합니다). 수십만 건이 되면 SQL 집계로 옮깁니다.
 */
import { duplicateGroupIdOf, entryReasonLabel, v1, type BatchId, type ItemId, type RepoId, type SourceId } from '@ragdb/contract'
import type { Clock, Scope } from '@ragdb/core'
import { toIsoDateKst } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { dateOf, dateTimeOf, itemBase, needleOf, num, quarantineSql, readStatusSql, type Db } from '../base.ts'
import { sizeBucketOf, typeGroupLabel, typeGroupOf } from './groups.ts'
import { guessChains, type ChainCandidate, type ChainGuess } from './versions.ts'

export { typeGroupOf, sizeBucketOf } from './groups.ts'
export { guessChains, parseName, chainIdOf } from './versions.ts'
export { getFeatures, type FeatureFacts } from './features.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/** 내용 해시의 짧은 표기(앞 12자) */
function shortHash(sha256: string): string {
  return sha256.slice(0, 12)
}

/** 목록·묶음·계보가 함께 쓰는 가벼운 줄 */
interface Light extends ChainCandidate {
  id: ItemId
  sourceId: SourceId
  repoId: RepoId | null
  path: string
  pathKey: string
  kind: string
  group: v1.TypeGroup
  sizeBytes: number
  storage: string
  batchId: BatchId
  read: v1.ReadState
  readFailure: string | null
  secretSuspect: boolean
  vanished: boolean
}

async function loadLight(db: Db, scope: Scope): Promise<Light[]> {
  const rows = await itemBase(db, scope)
    .select([
      'i.id',
      'i.source_id',
      'i.repo_id',
      'i.display_path',
      'i.item_key',
      'i.file_name',
      'i.extension',
      'i.kind',
      'i.received_at',
      'i.vanished_at',
      'r.sha256',
      'r.size_bytes',
      'r.mtime_ms',
      'r.storage',
      'r.batch_id',
      'd.method',
      'd.failure_reason',
      readStatusSql.as('read_status'),
      quarantineSql.as('quarantine'),
    ])
    .execute()
  return rows.map((row) => {
    const slash = row.item_key.lastIndexOf('/')
    const mtime = row.mtime_ms === null ? null : num(row.mtime_ms)
    return {
      id: row.id,
      sourceId: row.source_id,
      repoId: row.repo_id,
      path: row.display_path,
      pathKey: row.item_key,
      fileName: row.file_name,
      extension: row.extension,
      folderKey: `${row.source_id}\u0000${slash < 0 ? '' : row.item_key.slice(0, slash)}`,
      kind: row.kind,
      group: typeGroupOf(row.kind, row.extension),
      sha256: row.sha256,
      sizeBytes: num(row.size_bytes),
      mtimeMs: mtime,
      receivedAt: num(row.received_at),
      storage: row.storage,
      batchId: row.batch_id,
      read: row.read_status === 'read' && row.method === 'metadata-only' ? 'info-only' : row.read_status,
      readFailure: row.read_status === 'failed' ? row.failure_reason : null,
      secretSuspect: row.quarantine === 'secret',
      vanished: row.vanished_at !== null,
      inRepo: row.repo_id !== null,
    }
  })
}

async function namesOf(db: Db, scope: Scope): Promise<{ source: Map<string, string>; repo: Map<string, string> }> {
  const sources = await db.selectFrom('source').select(['id', 'name']).where('workspace_id', '=', scope.workspaceId).execute()
  const repos = await db.selectFrom('git_repo').select(['id', 'name']).where('workspace_id', '=', scope.workspaceId).execute()
  return { source: new Map(sources.map((row) => [row.id, row.name])), repo: new Map(repos.map((row) => [row.id, row.name])) }
}

function listOf(value: string | undefined): Set<string> | null {
  if (value === undefined) return null
  const values = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return values.length === 0 ? null : new Set(values)
}

type FacetKey = 'group' | 'kind' | 'ext' | 'source' | 'repo' | 'read' | 'size' | 'date'

interface DateRange {
  key: string
  from: number
  to: number
}

/** 한국 날짜로 그 해가 시작하는 시각(UTC 밀리초) */
function yearStartKst(year: number): number {
  return Date.UTC(year, 0, 1) - 9 * 60 * 60 * 1000
}

function yearOf(ms: number): number {
  return Number(toIsoDateKst(ms).slice(0, 4))
}

function dateTest(key: string | undefined, now: number): ((light: Light) => boolean) | null {
  if (key === undefined) return null
  if (key === 'none') return (light) => light.mtimeMs === null
  const days = key === 'd7' ? 7 : key === 'd30' ? 30 : key === 'd365' ? 365 : null
  if (days !== null) return (light) => light.mtimeMs !== null && light.mtimeMs >= now - days * DAY_MS
  const year = Number(key.slice(1))
  const range: DateRange = { key, from: yearStartKst(year), to: yearStartKst(year + 1) }
  return (light) => light.mtimeMs !== null && light.mtimeMs >= range.from && light.mtimeMs < range.to
}

function count<K extends string>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function linesOf(map: Map<string, number>, label: (key: string) => string, order?: readonly string[]): v1.FacetLine[] {
  const lines = [...map.entries()].map(([key, n]) => ({ key, label: label(key), count: n }))
  if (order !== undefined) return lines.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  return lines.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
}

const EXT_FACET_LIMIT = 40

function placeOf(light: Light, sourceNames: Map<string, string>): v1.LibraryPlace {
  return {
    itemId: light.id,
    name: light.fileName,
    path: light.path,
    sourceId: light.sourceId,
    sourceName: sourceNames.get(light.sourceId) ?? light.sourceId,
    sizeBytes: light.sizeBytes,
    modifiedAt: dateOf(light.mtimeMs),
    receivedAt: dateTimeOf(light.receivedAt),
    storage: light.storage,
  }
}

function chainOut(chain: ChainGuess<Light>, sourceNames: Map<string, string>): v1.VersionChainGuess {
  return {
    id: chain.id,
    title: chain.title,
    extension: chain.extension,
    decidedBy: 'rule',
    confidence: chain.confidence,
    basis: chain.basis,
    cautions: chain.cautions,
    members: chain.members.map((member) => ({
      ...placeOf(member.item, sourceNames),
      marks: member.marks.map((mark) => mark.label),
      sameAsPrevious: member.sameAsPrevious,
      latestCandidate: member.latestCandidate,
    })),
  }
}

function sameContentCounts(all: readonly Light[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const light of all) count(counts, light.sha256)
  return counts
}

export async function listLibraryItems(db: Db, clock: Clock, scope: Scope, query: v1.LibraryItemsQuery): Promise<v1.LibraryItemsResponse> {
  const all = await loadLight(db, scope)
  const names = await namesOf(db, scope)
  const now = clock.now()
  const shaCounts = sameContentCounts(all)
  const chains = guessChains(all)
  const chainOfItem = new Map<string, string>()
  for (const chain of chains) for (const member of chain.members) chainOfItem.set(member.item.id, chain.id)

  // ── 면이 아닌 조건(늘 겁니다)
  const words = query.q === undefined ? [] : needleOf(query.q).split(/\s+/).filter((word) => word !== '')
  let pool = all
  if (words.length > 0) pool = pool.filter((light) => words.every((word) => light.pathKey.includes(word)))
  if (query.dup === '1') pool = pool.filter((light) => (shaCounts.get(light.sha256) ?? 0) > 1)
  if (query.chain !== undefined) pool = pool.filter((light) => (query.chain === '1' ? chainOfItem.has(light.id) : chainOfItem.get(light.id) === query.chain))
  if (query.secret === '1') pool = pool.filter((light) => light.secretSuspect)
  if (query.batchId !== undefined) pool = pool.filter((light) => light.batchId === query.batchId)

  // ── 면 조건
  const picked: Record<Exclude<FacetKey, 'date'>, Set<string> | null> = {
    group: listOf(query.group),
    kind: listOf(query.kind),
    ext: listOf(query.ext),
    source: listOf(query.sourceId),
    repo: listOf(query.repoId),
    read: listOf(query.read),
    size: listOf(query.size),
  }
  const byDate = dateTest(query.date, now)
  const tests: Record<FacetKey, (light: Light) => boolean> = {
    group: (light) => picked.group === null || picked.group.has(light.group),
    kind: (light) => picked.kind === null || picked.kind.has(light.kind),
    ext: (light) => picked.ext === null || picked.ext.has(light.extension === '' ? 'none' : light.extension),
    source: (light) => picked.source === null || picked.source.has(light.sourceId),
    repo: (light) => picked.repo === null || picked.repo.has(light.repoId ?? 'none'),
    read: (light) => picked.read === null || picked.read.has(light.read),
    size: (light) => picked.size === null || picked.size.has(sizeBucketOf(light.sizeBytes)),
    date: (light) => byDate === null || byDate(light),
  }
  const facetKeys = Object.keys(tests) as FacetKey[]
  const tally: Record<FacetKey, Map<string, number>> = {
    group: new Map(),
    kind: new Map(),
    ext: new Map(),
    source: new Map(),
    repo: new Map(),
    read: new Map(),
    size: new Map(),
    date: new Map(),
  }
  const matched: Light[] = []
  const flags = { dup: 0, chain: 0, secret: 0 }
  let totalBytes = 0
  const hasRepo = all.some((light) => light.repoId !== null)

  for (const light of pool) {
    // 어긋난 면이 하나도 없으면 모든 면에 세고, 딱 하나만 어긋났으면 그 면에만 셉니다(그 면만 빼고 건 건수).
    let missed: FacetKey | null = null
    let misses = 0
    for (const key of facetKeys) {
      if (!tests[key](light)) {
        misses += 1
        missed = key
        if (misses > 1) break
      }
    }
    if (misses > 1) continue
    const into = (key: FacetKey): boolean => misses === 0 || missed === key
    if (into('group')) count(tally.group, light.group)
    if (into('kind')) count(tally.kind, light.kind)
    if (into('ext')) count(tally.ext, light.extension === '' ? 'none' : light.extension)
    if (into('source')) count(tally.source, light.sourceId)
    if (into('repo') && hasRepo) count(tally.repo, light.repoId ?? 'none')
    if (into('read')) count(tally.read, light.read)
    if (into('size')) count(tally.size, sizeBucketOf(light.sizeBytes))
    if (into('date')) {
      if (light.mtimeMs === null) count(tally.date, 'none')
      else {
        count(tally.date, `y${yearOf(light.mtimeMs)}`)
        if (light.mtimeMs >= now - 7 * DAY_MS) count(tally.date, 'd7')
        if (light.mtimeMs >= now - 30 * DAY_MS) count(tally.date, 'd30')
        if (light.mtimeMs >= now - 365 * DAY_MS) count(tally.date, 'd365')
      }
    }
    if (misses === 0) {
      matched.push(light)
      totalBytes += light.sizeBytes
      if ((shaCounts.get(light.sha256) ?? 0) > 1) flags.dup += 1
      if (chainOfItem.has(light.id)) flags.chain += 1
      if (light.secretSuspect) flags.secret += 1
    }
  }

  // ── 정렬(같으면 늘 ID 순)
  const byId = (a: Light, b: Light): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const missingLast = (a: Light, b: Light): number => (a.mtimeMs === null ? 1 : 0) - (b.mtimeMs === null ? 1 : 0)
  const sorters: Record<v1.LibrarySort, (a: Light, b: Light) => number> = {
    'received-desc': (a, b) => b.receivedAt - a.receivedAt || byId(a, b),
    'modified-desc': (a, b) => missingLast(a, b) || (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || byId(a, b),
    'modified-asc': (a, b) => missingLast(a, b) || (a.mtimeMs ?? 0) - (b.mtimeMs ?? 0) || byId(a, b),
    'size-desc': (a, b) => b.sizeBytes - a.sizeBytes || byId(a, b),
    'size-asc': (a, b) => a.sizeBytes - b.sizeBytes || byId(a, b),
    name: (a, b) => a.fileName.localeCompare(b.fileName, 'ko') || byId(a, b),
  }
  matched.sort(sorters[query.sort])

  const total = matched.length
  const pageSize = query.pageSize
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)))
  const rows: v1.LibraryRow[] = matched.slice((page - 1) * pageSize, page * pageSize).map((light) => ({
    id: light.id,
    name: light.fileName,
    path: light.path,
    sourceId: light.sourceId,
    sourceName: names.source.get(light.sourceId) ?? light.sourceId,
    repoId: light.repoId,
    kind: light.kind,
    group: light.group,
    groupLabel: typeGroupLabel(light.group),
    extension: light.extension,
    sizeBytes: light.sizeBytes,
    modifiedAt: dateOf(light.mtimeMs),
    receivedAt: dateTimeOf(light.receivedAt),
    read: light.read,
    readFailure: light.readFailure,
    storage: light.storage,
    secretSuspect: light.secretSuspect,
    vanished: light.vanished,
    sameContentCount: shaCounts.get(light.sha256) ?? 1,
    chainId: chainOfItem.get(light.id) ?? null,
    batchId: light.batchId,
  }))

  // 날짜 면: 최근 며칠(있는 것만) → 해(새것부터) → 날짜 없음
  const dateLabel = (key: string): string =>
    key === 'd7' ? '최근 7일' : key === 'd30' ? '최근 30일' : key === 'd365' ? '최근 1년' : key === 'none' ? '날짜 모름' : `${key.slice(1)}년`
  const dateRank = (key: string): number => (key === 'd7' ? 0 : key === 'd30' ? 1 : key === 'd365' ? 2 : key === 'none' ? 99_999 : 10_000 - Number(key.slice(1)) + 3)
  const dateLines = [...tally.date.entries()].map(([key, n]) => ({ key, label: dateLabel(key), count: n })).sort((a, b) => dateRank(a.key) - dateRank(b.key))

  const extLines = linesOf(tally.ext, (key) => (key === 'none' ? '확장자 없음' : `.${key}`))
  return {
    rows,
    total,
    all: all.length,
    totalBytes,
    page,
    pageSize,
    sort: query.sort,
    facets: {
      group: linesOf(tally.group, (key) => typeGroupLabel(key as v1.TypeGroup)),
      kind: linesOf(tally.kind, (key) => key),
      // 고른 확장자는 상한 밖이어도 남깁니다.
      ext: extLines.filter((line, index) => index < EXT_FACET_LIMIT || picked.ext?.has(line.key) === true),
      source: linesOf(tally.source, (key) => names.source.get(key) ?? key),
      repo: linesOf(tally.repo, (key) => (key === 'none' ? '저장소 밖' : (names.repo.get(key) ?? key))),
      read: linesOf(tally.read, (key) => v1.READ_STATE_LABEL[key as v1.ReadState] ?? key, v1.READ_STATES),
      size: linesOf(tally.size, (key) => v1.SIZE_BUCKET_LABEL[key as v1.SizeBucket] ?? key, v1.SIZE_BUCKETS),
      date: dateLines,
      flags,
    },
  }
}

export async function listLibraryDuplicates(db: Db, scope: Scope, limit: number): Promise<v1.LibraryDuplicatesResponse> {
  const all = await loadLight(db, scope)
  const names = await namesOf(db, scope)

  const bySha = new Map<string, Light[]>()
  for (const light of all) {
    const group = bySha.get(light.sha256)
    if (group === undefined) bySha.set(light.sha256, [light])
    else group.push(light)
  }
  const groups: v1.IdenticalGroup[] = []
  let totalItems = 0
  let extraBytes = 0
  for (const [sha256, members] of bySha) {
    if (members.length < 2) continue
    members.sort((a, b) => a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : 1))
    const size = (members[0] as Light).sizeBytes
    const extra = size * (members.length - 1)
    totalItems += members.length
    extraBytes += extra
    groups.push({
      id: duplicateGroupIdOf(sha256),
      hash: shortHash(sha256),
      sizeBytes: size,
      count: members.length,
      extraBytes: extra,
      places: members.map((member) => placeOf(member, names.source)),
    })
  }
  // 줄일 수 있는 용량이 큰 묶음부터
  groups.sort((a, b) => b.extraBytes - a.extraBytes || b.count - a.count || (a.id < b.id ? -1 : 1))

  const chains = guessChains(all)
  return {
    identical: { groups: groups.slice(0, limit), totalGroups: groups.length, totalItems, extraBytes },
    chains: {
      groups: chains.slice(0, limit).map((chain) => chainOut(chain, names.source)),
      totalGroups: chains.length,
      totalItems: chains.reduce((sum, chain) => sum + chain.members.length, 0),
    },
    limit,
  }
}

const DERIVATION_KIND_LABEL: Record<string, string> = { text: '읽어 낸 글', fts: '낱말 색인' }
const DERIVATION_STATUS_LABEL: Record<string, string> = {
  pending: '아직 만들지 않음',
  done: '만들어짐',
  failed: '실패',
  stale: '다시 만들어야 함',
  unrecoverable: '원본이 바뀌거나 사라져 다시 만들 수 없음',
}
const OUTCOME_LABEL: Record<string, string> = {
  pending: '기다리는 중',
  received: '받음',
  already_had: '이미 있음(바뀌지 않음)',
  excluded: '제외',
  not_received: '받지 못함',
}

export async function getItemLineage(db: Db, scope: Scope, itemId: string): Promise<v1.ItemLineage | null> {
  const all = await loadLight(db, scope)
  const self = all.find((light) => light.id === itemId)
  if (self === undefined) return null
  const names = await namesOf(db, scope)
  const ws = scope.workspaceId

  const item = await db
    .selectFrom('item')
    .select(['id', 'source_id', 'repo_id', 'first_batch_id', 'received_at', 'vanished_at', 'current_revision_id'])
    .where('workspace_id', '=', ws)
    .where('id', '=', self.id)
    .executeTakeFirstOrThrow()
  const source = await db.selectFrom('source').select(['id', 'name', 'kind', 'root_path']).where('workspace_id', '=', ws).where('id', '=', item.source_id).executeTakeFirst()
  const repo =
    item.repo_id === null
      ? undefined
      : await db.selectFrom('git_repo').select(['id', 'name', 'branch']).where('workspace_id', '=', ws).where('id', '=', item.repo_id).executeTakeFirst()

  const revisions = await db.selectFrom('item_revision').selectAll().where('workspace_id', '=', ws).where('item_id', '=', self.id).orderBy('seq', 'desc').execute()
  const entries = await db
    .selectFrom('batch_entry')
    .select(['batch_id', 'outcome', 'reason', 'seq'])
    .where('workspace_id', '=', ws)
    .where('item_id', '=', self.id)
    .execute()

  const batchIds = [...new Set<BatchId>([item.first_batch_id, ...revisions.map((revision) => revision.batch_id), ...entries.map((entry) => entry.batch_id)])]
  const batches =
    batchIds.length === 0
      ? []
      : await db.selectFrom('batch').select(['id', 'no', 'label', 'started_at']).where('workspace_id', '=', ws).where('id', 'in', batchIds).execute()
  const batchOf = new Map(batches.map((batch) => [batch.id, batch]))

  const shas = [...new Set(revisions.map((revision) => revision.sha256))]
  const revisionIds = revisions.map((revision) => revision.id)
  const derivations =
    revisions.length === 0
      ? []
      : await db
          .selectFrom('derivation')
          .selectAll()
          .where('workspace_id', '=', ws)
          .where((eb) => eb.or([eb.and([eb('kind', '=', 'text'), eb('input_key', 'in', shas)]), eb('revision_id', 'in', revisionIds)]))
          .orderBy('created_at')
          .orderBy('id')
          .execute()

  const derivationOut = (row: (typeof derivations)[number]): v1.LineageDerivation => ({
    kind: row.kind,
    kindLabel: DERIVATION_KIND_LABEL[row.kind] ?? row.kind,
    processor: row.processor,
    processorVersion: row.processor_version,
    grade: row.grade,
    status: row.status,
    statusLabel: DERIVATION_STATUS_LABEL[row.status] ?? row.status,
    failureReason: row.failure_reason,
    failureDetail: row.failure_detail,
    quality: row.quality,
    method: row.method,
    chars: row.chars,
    pages: row.pages,
    outputPath: row.output_path,
    createdAt: dateTimeOf(num(row.created_at)),
    updatedAt: dateTimeOf(num(row.updated_at)),
  })

  const current = revisions.find((revision) => revision.id === item.current_revision_id)
  const chain = guessChains(all).find((guess) => guess.members.some((member) => member.item.id === self.id))

  // 묶음 줄: 훑기 기록(batch_entry)이 있으면 그것을, 없는 묶음(판만 남은 것)은 판에서 채웁니다.
  const batchLines: v1.LineageBatchLine[] = []
  const seenBatch = new Set<string>()
  for (const entry of entries) {
    const batch = batchOf.get(entry.batch_id)
    if (batch === undefined || seenBatch.has(batch.id)) continue
    seenBatch.add(batch.id)
    batchLines.push({
      batchId: batch.id,
      batchNo: batch.no,
      label: batch.label,
      startedAt: dateTimeOf(num(batch.started_at)),
      outcome: entry.outcome,
      outcomeLabel: OUTCOME_LABEL[entry.outcome] ?? entry.outcome,
      reason: entry.reason,
      reasonLabel: entry.reason === null ? null : entryReasonLabel(entry.reason),
    })
  }
  for (const revision of revisions) {
    const batch = batchOf.get(revision.batch_id)
    if (batch === undefined || seenBatch.has(batch.id)) continue
    seenBatch.add(batch.id)
    batchLines.push({
      batchId: batch.id,
      batchNo: batch.no,
      label: batch.label,
      startedAt: dateTimeOf(num(batch.started_at)),
      outcome: 'received',
      outcomeLabel: revision.seq === 1 ? '받음(첫 판)' : `받음(${revision.seq}번째 판)`,
      reason: null,
      reasonLabel: null,
    })
  }
  batchLines.sort((a, b) => b.batchNo - a.batchNo)

  return {
    itemId: self.id,
    name: self.fileName,
    origin: {
      sourceId: item.source_id,
      sourceName: source?.name ?? item.source_id,
      sourceKind: source?.kind ?? '',
      rootPath: source?.root_path ?? null,
      path: self.path,
      originPath: current?.origin_abs_path ?? null,
      repo: repo === undefined ? null : { id: repo.id, name: repo.name, branch: repo.branch },
      firstBatchId: item.first_batch_id,
      firstBatchNo: batchOf.get(item.first_batch_id)?.no ?? null,
      receivedAt: dateTimeOf(num(item.received_at)),
      vanishedAt: item.vanished_at === null ? null : dateTimeOf(num(item.vanished_at)),
    },
    revisions: revisions.map((revision, index) => {
      const older = revisions[index + 1]
      return {
        revisionId: revision.id,
        seq: revision.seq,
        current: revision.id === item.current_revision_id,
        hash: shortHash(revision.sha256),
        sizeBytes: num(revision.size_bytes),
        modifiedAt: dateOf(revision.mtime_ms === null ? null : num(revision.mtime_ms)),
        seenAt: dateTimeOf(num(revision.seen_at)),
        batchId: revision.batch_id,
        batchNo: batchOf.get(revision.batch_id)?.no ?? null,
        storage: revision.storage,
        recoverable: revision.recoverable === 1,
        gitCommit: revision.git_commit,
        sizeDelta: older === undefined ? null : num(revision.size_bytes) - num(older.size_bytes),
        derivations: derivations.filter((row) => (row.kind === 'text' && row.input_key === revision.sha256) || row.revision_id === revision.id).map(derivationOut),
      }
    }),
    batches: batchLines,
    sameContent: all
      .filter((light) => light.sha256 === self.sha256 && light.id !== self.id)
      .sort((a, b) => a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : 1))
      .map((light) => placeOf(light, names.source)),
    chain: chain === undefined ? null : chainOut(chain, names.source),
  }
}

export interface LibraryQueries {
  items(scope: Scope, query: v1.LibraryItemsQuery): Promise<v1.LibraryItemsResponse>
  duplicates(scope: Scope, limit: number): Promise<v1.LibraryDuplicatesResponse>
  /** 없거나 이 Scope 가 볼 수 없는 자료면 null */
  lineage(scope: Scope, itemId: string): Promise<v1.ItemLineage | null>
}

export function createLibraryQueries(deps: { store: Store; clock: Clock }): LibraryQueries {
  const db = deps.store.db
  return {
    items: (scope, query) => listLibraryItems(db, deps.clock, scope, query),
    duplicates: (scope, limit) => listLibraryDuplicates(db, scope, limit),
    lineage: (scope, itemId) => getItemLineage(db, scope, itemId),
  }
}
