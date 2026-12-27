/**
 * 격리 구역 — 비밀 값·민감정보 검사의 결과를 장부에 적고, 사용자의 결정을 받아 자료의 상태를 정합니다.
 *
 *   screenContent  (일꾼) 읽어 낸 글 하나를 규칙으로 검사해 content_finding 에 적고, 그 내용을 지금 판으로 가진 자료의 상태를 다시 정합니다.
 *   decide         (서버) 자료 여럿에 결정을 내립니다: keep = 괜찮음(검색에 넣음) · mask = 계속 가림 · pending = 결정을 되돌림.
 *   setRuleOff     (서버) 수집 경로에서 규칙 하나를 끄거나 다시 켭니다.
 *   list           (서버) 격리 구역 화면의 목록.
 *   rescan         (서버) 이 기능이 생기기 전에 받은 자료(또는 규칙이 바뀐 뒤)를 다시 검사합니다.
 *
 * 자료의 상태(item 의 secret_suspect · quarantine_reason · sensitivity_decision)는 저장한 사실에서 **계산한 값**입니다:
 *   걸린 규칙 = (그 내용의 content_finding 가운데 기준을 넘은 것 ∪ 받을 때 원본 바이트에서 찾은 비밀 값) − 그 수집 경로에서 꺼 둔 규칙
 *   - 걸린 규칙이 없으면 격리하지 않습니다.
 *   - 마지막 결정이 지금 걸린 규칙을 모두 덮으면 그 결정을 따릅니다(keep → 풀림, mask → 격리 유지).
 *   - 아니면 '결정 전'으로 격리합니다. 그래서 다시 받아도 결정이 남고, 내용이 바뀌어 **새 종류**가 걸리면 다시 묻습니다.
 * 낱말 색인과 본문 발췌는 store 의 bodyVisibleItems 가 이 세 칸으로 거릅니다(여기서 따로 막지 않습니다).
 * 원본과 보관소의 파일은 건드리지 않습니다. 고치는 것은 장부의 줄과 낱말 색인뿐입니다.
 */
import type { ItemId, QuarantineReason, RevisionId, SensitivityDecision, SourceId } from '@ragdb/contract'
import {
  RagdbError,
  screeningRuleInfo,
  screeningRuleOf,
  SCREENING_RULES,
  SCREENING_RULES_VERSION,
  screenText,
  type Clock,
  type Extractor,
  type Scope,
  type ScreeningFinding,
  type ScreeningSample,
  type SearchIndex,
  type SecretFinding,
} from '@ragdb/core'
import { num, visibleItems, type ContentFindingTable, type Database, type Store } from '@ragdb/store'
import type { Transaction } from 'kysely'

const CHUNK = 400
const RULE_DETECTOR = 'rule'
/** 목록 한 번에 읽는 자료 수의 상한 */
const LIST_SCAN_LIMIT = 5000

export interface QuarantineDeps {
  store: Store
  extractor: Extractor
  search: SearchIndex
  clock: Clock
}

type Trx = Transaction<Database>

function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

function chunksOf<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** 상태를 정하는 데 쓰는 자료의 칸 */
interface ItemState {
  id: ItemId
  source_id: SourceId
  current_revision_id: RevisionId | null
  secret_suspect: 0 | 1
  sensitivity_decision: SensitivityDecision | null
  quarantine_reason: QuarantineReason | null
  quarantined_at: number | null
}

const ITEM_STATE_COLUMNS = ['id', 'source_id', 'current_revision_id', 'secret_suspect', 'sensitivity_decision', 'quarantine_reason', 'quarantined_at'] as const

interface LatestDecision {
  seq: number
  decision: 'keep' | 'mask' | 'pending'
  rules: string[]
  decidedAt: number
}

/** 자료 하나에 지금 걸린 규칙 하나 */
interface ActiveFinding {
  ruleId: string
  kind: 'secret' | 'sensitive'
  count: number
  distinct: number
  confidence: string
  samples: ScreeningSample[]
}

interface Context {
  /** 자료 ID → 지금 걸린 규칙(꺼 둔 규칙은 빠져 있습니다) */
  active: Map<ItemId, ActiveFinding[]>
  latest: Map<ItemId, LatestDecision>
  sha: Map<ItemId, string>
}

function isBlocked(state: Pick<ItemState, 'secret_suspect' | 'quarantine_reason'>): boolean {
  return state.secret_suspect === 1 || state.quarantine_reason !== null
}

/** 이 기능이 정하는 격리 사유인가(다른 사유는 건드리지 않습니다) */
function isOwnReason(reason: QuarantineReason | null): boolean {
  return reason === null || reason === 'secret' || reason === 'sensitive'
}

async function loadContext(trx: Trx | Store['db'], ws: Scope['workspaceId'], items: readonly ItemState[]): Promise<Context> {
  const context: Context = { active: new Map(), latest: new Map(), sha: new Map() }
  if (items.length === 0) return context

  const revisions = new Map<string, { sha256: string; secret_findings_json: string | null }>()
  const revisionIds = items.map((item) => item.current_revision_id).filter((id): id is RevisionId => id !== null)
  for (const part of chunksOf(revisionIds, CHUNK)) {
    const rows = await trx.selectFrom('item_revision').select(['id', 'sha256', 'secret_findings_json']).where('workspace_id', '=', ws).where('id', 'in', part).execute()
    for (const row of rows) revisions.set(row.id, row)
  }

  const findings = new Map<string, ContentFindingTable[]>()
  const shas = [...new Set([...revisions.values()].map((row) => row.sha256))]
  for (const part of chunksOf(shas, CHUNK)) {
    const rows = await trx.selectFrom('content_finding').selectAll().where('workspace_id', '=', ws).where('sha256', 'in', part).where('active', '=', 1).execute()
    for (const row of rows) findings.set(row.sha256, [...(findings.get(row.sha256) ?? []), row])
  }

  const off = new Set<string>()
  const sourceIds = [...new Set(items.map((item) => item.source_id))]
  for (const part of chunksOf(sourceIds, CHUNK)) {
    const rows = await trx.selectFrom('source_rule_off').select(['source_id', 'rule_id']).where('workspace_id', '=', ws).where('source_id', 'in', part).execute()
    for (const row of rows) off.add(`${row.source_id}\n${row.rule_id}`)
  }

  for (const part of chunksOf(items.map((item) => item.id), CHUNK)) {
    const rows = await trx.selectFrom('quarantine_decision').select(['item_id', 'seq', 'decision', 'rule_ids_json', 'decided_at']).where('workspace_id', '=', ws).where('item_id', 'in', part).orderBy('seq').execute()
    for (const row of rows) context.latest.set(row.item_id, { seq: row.seq, decision: row.decision, rules: parseJson<string[]>(row.rule_ids_json, []), decidedAt: num(row.decided_at) })
  }

  for (const item of items) {
    const revision = item.current_revision_id === null ? undefined : revisions.get(item.current_revision_id)
    if (revision === undefined) {
      context.active.set(item.id, [])
      continue
    }
    context.sha.set(item.id, revision.sha256)
    const byRule = new Map<string, ActiveFinding>()
    for (const row of findings.get(revision.sha256) ?? []) {
      // 같은 규칙을 여러 주체가 찾았으면 규칙 검사의 것을 씁니다.
      if (byRule.has(row.rule_id) && row.detector !== RULE_DETECTOR) continue
      byRule.set(row.rule_id, { ruleId: row.rule_id, kind: row.kind, count: row.hit_count, distinct: row.distinct_count, confidence: row.confidence, samples: parseJson<ScreeningSample[]>(row.samples_json, []) })
    }
    // 받을 때 원본 바이트에서 찾은 비밀 값(글을 읽지 못한 자료는 이것만 있습니다).
    for (const raw of parseJson<SecretFinding[]>(revision.secret_findings_json, [])) {
      if (!byRule.has(raw.ruleId)) byRule.set(raw.ruleId, { ruleId: raw.ruleId, kind: 'secret', count: raw.count, distinct: raw.count, confidence: 'high', samples: [] })
    }
    context.active.set(item.id, [...byRule.values()].filter((finding) => !off.has(`${item.source_id}\n${finding.ruleId}`)))
  }
  return context
}

interface Target {
  secret_suspect: 0 | 1
  sensitivity_decision: SensitivityDecision | null
  quarantine_reason: QuarantineReason | null
}

function targetOf(item: ItemState, active: readonly ActiveFinding[], latest: LatestDecision | undefined): Target {
  const own = isOwnReason(item.quarantine_reason)
  if (active.length === 0) return { secret_suspect: 0, sensitivity_decision: null, quarantine_reason: own ? null : item.quarantine_reason }
  const hasSecret = active.some((finding) => finding.kind === 'secret')
  const reason: QuarantineReason = own ? (hasSecret ? 'secret' : 'sensitive') : (item.quarantine_reason as QuarantineReason)
  const covered = latest !== undefined && latest.decision !== 'pending' && active.every((finding) => latest.rules.includes(finding.ruleId))
  if (covered && latest.decision === 'keep') return { secret_suspect: 0, sensitivity_decision: 'keep', quarantine_reason: own ? null : item.quarantine_reason }
  return { secret_suspect: hasSecret ? 1 : 0, sensitivity_decision: covered ? 'mask' : 'pending', quarantine_reason: reason }
}

export interface AppliedChange {
  /** 본문을 내보여도 되게 된 자료(낱말 색인에 넣을 것) */
  released: Array<{ itemId: ItemId; revisionId: RevisionId | null }>
  /** 새로 가려진 자료(낱말 색인에서 뺄 것) */
  blocked: ItemId[]
  /** 계산한 뒤 가려져 있는 자료 수 */
  held: number
}

/** 자료들의 상태를 사실에서 다시 계산해 적습니다. 사용자가 '정리 공간에서 뺌'으로 둔 자료는 건드리지 않습니다 */
async function applyStates(trx: Trx, ws: Scope['workspaceId'], items: readonly ItemState[], context: Context, now: number): Promise<AppliedChange> {
  const change: AppliedChange = { released: [], blocked: [], held: 0 }
  for (const item of items) {
    if (item.sensitivity_decision === 'exclude') continue
    const target = targetOf(item, context.active.get(item.id) ?? [], context.latest.get(item.id))
    if (isBlocked(target)) change.held += 1
    const same = target.secret_suspect === item.secret_suspect && target.sensitivity_decision === item.sensitivity_decision && target.quarantine_reason === item.quarantine_reason
    if (same) continue
    await trx
      .updateTable('item')
      .set({ ...target, quarantined_at: target.quarantine_reason === null ? null : (item.quarantined_at ?? now), updated_at: now })
      .where('workspace_id', '=', ws)
      .where('id', '=', item.id)
      .execute()
    if (isBlocked(item) && !isBlocked(target)) change.released.push({ itemId: item.id, revisionId: item.current_revision_id })
    if (!isBlocked(item) && isBlocked(target)) change.blocked.push(item.id)
  }
  return change
}

// ───────────────────────────── 화면에 내는 모양 ─────────────────────────────

export type QuarantineState = 'pending' | 'masked' | 'kept'

export interface QuarantineFindingView {
  ruleId: string
  label: string
  type: string | null
  kind: 'secret' | 'sensitive'
  count: number
  distinct: number
  confidence: string
  samples: ScreeningSample[]
}

export interface QuarantineRowView {
  itemId: ItemId
  fileName: string
  path: string
  sourceId: SourceId
  sourceName: string
  state: QuarantineState
  /** 결정한 때(밀리초). 결정 전이면 null */
  decidedAt: number | null
  /** 격리 구역에 들어온 때(밀리초) */
  quarantinedAt: number | null
  findings: QuarantineFindingView[]
}

export interface QuarantineListView {
  counts: Record<QuarantineState, number>
  /** 고른 상태 안에서 규칙별 자료 수 */
  rules: Array<{ ruleId: string; label: string; kind: 'secret' | 'sensitive'; items: number }>
  /** 고른 상태 안에서 수집 경로별 자료 수 */
  sources: Array<{ sourceId: SourceId; name: string; items: number }>
  /** 가려져 있는 자료(결정 전 + 계속 가림)의 수집 경로 × 규칙. onlyThis = 그 규칙만 끄면 풀리는 자료 수 */
  ruleSources: Array<{ sourceId: SourceId; ruleId: string; items: number; onlyThis: number }>
  /** 꺼 둔 규칙 */
  rulesOff: Array<{ sourceId: SourceId; sourceName: string; ruleId: string; label: string; offAt: number }>
  /** 아직 지금 규칙으로 검사하지 않은 내용의 수(읽어 낸 글이 있는 것만) */
  unscreened: number
  total: number
  rows: QuarantineRowView[]
}

export interface QuarantineListQuery {
  state: QuarantineState
  sourceId?: string
  ruleId?: string
  limit: number
  offset: number
}

export interface DecideResult {
  /** 결정을 적은 자료 수 */
  changed: number
  /** 건너뛴 자료 수(보이지 않거나, 걸린 것이 없거나, 되돌릴 결정이 없음) */
  skipped: number
  /** 낱말 색인에 넣은 자료 수 */
  indexed: number
  /** 낱말 색인에서 뺀 자료 수 */
  unindexed: number
}

export interface RuleOffResult {
  sourceId: SourceId
  ruleId: string
  off: boolean
  /** 풀려서 검색에 들어간 자료 수 */
  released: number
  /** 다시 가려진 자료 수 */
  requarantined: number
}

export interface RescanResult {
  /** 이번에 검사한 내용 수 */
  checked: number
  /** 이번에 새로 가려진 자료 수 */
  quarantined: number
  /** 아직 남은 내용 수 */
  remaining: number
}

export interface Quarantine {
  /** 돌려주는 값: 이 내용을 지금 판으로 가진 자료 가운데 가려져 있는 수 */
  screenContent(scope: Scope, sha256: string, options?: { markUnreadable?: boolean }): Promise<{ held: number; blocked: number }>
  decide(scope: Scope, itemIds: readonly string[], decision: 'keep' | 'mask' | 'pending'): Promise<DecideResult>
  setRuleOff(scope: Scope, sourceId: string, ruleId: string, off: boolean): Promise<RuleOffResult>
  list(scope: Scope, query: QuarantineListQuery): Promise<QuarantineListView>
  rescan(scope: Scope, options?: { budgetMs?: number }): Promise<RescanResult>
}

export function createQuarantine(deps: QuarantineDeps): Quarantine {
  const { store, extractor, search, clock } = deps

  /** 장부를 고친 뒤 낱말 색인을 맞춥니다 */
  async function syncIndex(scope: Scope, change: AppliedChange): Promise<{ indexed: number; unindexed: number }> {
    let indexed = 0
    for (const row of change.released) {
      if (row.revisionId === null) continue
      const result = await search.indexRevision(scope, row.revisionId)
      if (result.status === 'ok' && result.value.indexed) indexed += 1
    }
    for (const itemId of change.blocked) await search.removeUnits(scope, { itemId })
    return { indexed, unindexed: change.blocked.length }
  }

  /** 이 내용(sha256)을 지금 판으로 가진 자료 */
  async function currentItemsOf(trx: Trx, ws: Scope['workspaceId'], sha256: string): Promise<{ items: ItemState[]; revisions: Array<{ id: RevisionId; secret_findings_json: string | null }> }> {
    const revisions = await trx.selectFrom('item_revision').select(['id', 'secret_findings_json']).where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
    const items: ItemState[] = []
    for (const part of chunksOf(revisions.map((row) => row.id), CHUNK)) {
      items.push(...(await trx.selectFrom('item').select(ITEM_STATE_COLUMNS).where('workspace_id', '=', ws).where('current_revision_id', 'in', part).where('deleted_at', 'is', null).execute()))
    }
    return { items, revisions }
  }

  async function screenContent(scope: Scope, sha256: string, options: { markUnreadable?: boolean } = {}): Promise<{ held: number; blocked: number }> {
    const ws = scope.workspaceId
    const screened = await store.db.selectFrom('content_screening').select('rules_version').where('workspace_id', '=', ws).where('sha256', '=', sha256).executeTakeFirst()
    let found: ScreeningFinding[] | null = null
    let mark = false
    if (screened?.rules_version !== SCREENING_RULES_VERSION) {
      const read = await extractor.readText(scope, sha256)
      if (read.status === 'ok') {
        found = screenText(read.value.text)
        mark = true
      } else if (options.markUnreadable === true) {
        mark = true
      }
    }

    const change = await store.write(async (trx) => {
      const now = clock.now()
      if (found !== null) {
        await trx.deleteFrom('content_finding').where('workspace_id', '=', ws).where('sha256', '=', sha256).where('detector', '=', RULE_DETECTOR).execute()
        for (const finding of found) {
          await trx
            .insertInto('content_finding')
            .values({
              workspace_id: ws,
              sha256,
              detector: RULE_DETECTOR,
              rule_id: finding.ruleId,
              type: finding.type,
              kind: finding.kind,
              hit_count: finding.count,
              distinct_count: finding.distinct,
              active: finding.active ? 1 : 0,
              confidence: finding.confidence,
              samples_json: JSON.stringify(finding.samples),
              note: null,
              created_at: now,
            })
            .execute()
        }
      }
      if (mark) {
        await trx.deleteFrom('content_screening').where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
        await trx.insertInto('content_screening').values({ workspace_id: ws, sha256, rules_version: SCREENING_RULES_VERSION, screened_at: now }).execute()
      }

      const { items, revisions } = await currentItemsOf(trx, ws, sha256)
      // 비밀 값의 건수는 자료 판에도 적어 둡니다(자료 상세와 영수증의 '비밀 의심'이 이 칸을 봅니다). 이미 있으면 두고, 없을 때만 채웁니다.
      const secrets: SecretFinding[] = (found ?? []).flatMap((finding) => (finding.kind === 'secret' && (finding.type === 'password' || finding.type === 'api-key' || finding.type === 'token') ? [{ ruleId: finding.ruleId, type: finding.type, count: finding.count }] : []))
      if (secrets.length > 0) {
        const currentIds = new Set(items.map((item) => item.current_revision_id))
        for (const revision of revisions) {
          if (revision.secret_findings_json !== null || !currentIds.has(revision.id)) continue
          await trx.updateTable('item_revision').set({ secret_findings_json: JSON.stringify(secrets) }).where('workspace_id', '=', ws).where('id', '=', revision.id).execute()
        }
      }
      return applyStates(trx, ws, items, await loadContext(trx, ws, items), now)
    })
    // 이미 색인에 들어가 있었다면 뺍니다. 풀린 자료는 부른 쪽(읽기·색인 걸음)이 바로 뒤에 색인합니다.
    for (const itemId of change.blocked) await search.removeUnits(scope, { itemId })
    return { held: change.held, blocked: change.blocked.length }
  }

  async function decide(scope: Scope, itemIds: readonly string[], decision: 'keep' | 'mask' | 'pending'): Promise<DecideResult> {
    const ws = scope.workspaceId
    const ids = [...new Set(itemIds)] as ItemId[]
    const outcome = await store.write(async (trx) => {
      const now = clock.now()
      const items: ItemState[] = []
      for (const part of chunksOf(ids, CHUNK)) {
        items.push(...(await visibleItems(trx, scope).select(ITEM_STATE_COLUMNS.map((column) => `i.${column}` as const)).where('i.id', 'in', part).execute()))
      }
      const context = await loadContext(trx, ws, items)
      const decided: ItemState[] = []
      for (const item of items) {
        const active = context.active.get(item.id) ?? []
        const latest = context.latest.get(item.id)
        if (item.sensitivity_decision === 'exclude') continue
        // 걸린 것이 없는 자료에는 내릴 결정이 없고, 결정한 적 없는 자료는 되돌릴 것이 없습니다.
        if (decision === 'pending' ? latest === undefined || latest.decision === 'pending' : active.length === 0) continue
        const seq = (latest?.seq ?? 0) + 1
        const rules = decision === 'pending' ? [] : active.map((finding) => finding.ruleId)
        await trx
          .insertInto('quarantine_decision')
          .values({ workspace_id: ws, item_id: item.id, seq, decision, rule_ids_json: JSON.stringify(rules), revision_id: item.current_revision_id, decided_by_member_id: scope.memberId, decided_at: now })
          .execute()
        context.latest.set(item.id, { seq, decision, rules, decidedAt: now })
        decided.push(item)
      }
      return { decided: decided.length, change: await applyStates(trx, ws, decided, context, now) }
    })
    const synced = await syncIndex(scope, outcome.change)
    return { changed: outcome.decided, skipped: ids.length - outcome.decided, ...synced }
  }

  async function setRuleOff(scope: Scope, sourceIdText: string, ruleId: string, off: boolean): Promise<RuleOffResult> {
    const ws = scope.workspaceId
    const sourceId = sourceIdText as SourceId
    if (screeningRuleOf(ruleId) === undefined) throw new RagdbError('invalid_input', `모르는 규칙입니다: ${ruleId}`)
    const change = await store.write(async (trx) => {
      const now = clock.now()
      const source = await trx.selectFrom('source').select('id').where('workspace_id', '=', ws).where('id', '=', sourceId).executeTakeFirst()
      if (source === undefined) throw new RagdbError('not_found', `수집 경로를 찾지 못했습니다: ${sourceId}`)
      await trx.deleteFrom('source_rule_off').where('workspace_id', '=', ws).where('source_id', '=', sourceId).where('rule_id', '=', ruleId).execute()
      if (off) await trx.insertInto('source_rule_off').values({ workspace_id: ws, source_id: sourceId, rule_id: ruleId, off_by_member_id: scope.memberId, off_at: now }).execute()

      // 이 수집 경로에서 무엇이든 걸린 적이 있는 자료를 다시 계산합니다.
      const items: ItemState[] = await trx
        .selectFrom('item as i')
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .select(ITEM_STATE_COLUMNS.map((column) => `i.${column}` as const))
        .where('i.workspace_id', '=', ws)
        .where('i.source_id', '=', sourceId)
        .where('i.deleted_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb('r.secret_findings_json', 'is not', null),
            eb.exists(eb.selectFrom('content_finding as f').select('f.rule_id').where('f.workspace_id', '=', ws).whereRef('f.sha256', '=', 'r.sha256').where('f.active', '=', 1)),
          ]),
        )
        .execute()
      return applyStates(trx, ws, items, await loadContext(trx, ws, items), now)
    })
    await syncIndex(scope, change)
    return { sourceId, ruleId, off, released: change.released.length, requarantined: change.blocked.length }
  }

  async function unscreenedShas(scope: Scope, limit: number | null): Promise<string[]> {
    let query = store.db
      .selectFrom('item as i')
      .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
      .innerJoin('derivation as d', (join) => join.onRef('d.input_key', '=', 'r.sha256').on('d.workspace_id', '=', scope.workspaceId).on('d.kind', '=', 'text').on('d.status', '=', 'done').on('d.output_path', 'is not', null))
      .leftJoin('content_screening as cs', (join) => join.onRef('cs.sha256', '=', 'r.sha256').on('cs.workspace_id', '=', scope.workspaceId))
      .select('r.sha256')
      .distinct()
      .where('i.workspace_id', '=', scope.workspaceId)
      .where('i.deleted_at', 'is', null)
      .where((eb) => eb.or([eb('cs.sha256', 'is', null), eb('cs.rules_version', '!=', SCREENING_RULES_VERSION)]))
    if (limit !== null) query = query.limit(limit)
    return (await query.execute()).map((row) => row.sha256)
  }

  async function rescan(scope: Scope, options: { budgetMs?: number } = {}): Promise<RescanResult> {
    const budgetMs = options.budgetMs ?? 8000
    const startedAt = Date.now()
    let checked = 0
    let quarantined = 0
    for (;;) {
      const shas = await unscreenedShas(scope, 200)
      if (shas.length === 0) return { checked, quarantined, remaining: 0 }
      for (const sha256 of shas) {
        quarantined += (await screenContent(scope, sha256, { markUnreadable: true })).blocked
        checked += 1
        if (Date.now() - startedAt >= budgetMs) return { checked, quarantined, remaining: (await unscreenedShas(scope, null)).length }
      }
    }
  }

  async function list(scope: Scope, query: QuarantineListQuery): Promise<QuarantineListView> {
    const ws = scope.workspaceId
    const db = store.db
    const records = await visibleItems(db, scope)
      .innerJoin('source as s', 's.id', 'i.source_id')
      .select([...ITEM_STATE_COLUMNS.map((column) => `i.${column}` as const), 'i.file_name', 'i.display_path', 's.name as source_name'])
      .where((eb) => eb.or([eb('i.secret_suspect', '=', 1), eb('i.quarantine_reason', 'in', ['secret', 'sensitive']), eb('i.sensitivity_decision', 'in', ['keep', 'mask'])]))
      .orderBy('s.name')
      .orderBy('i.display_path')
      .orderBy('i.id')
      .limit(LIST_SCAN_LIMIT)
      .execute()
    const context = await loadContext(db, ws, records)

    // 내용이 바뀌어 더는 걸린 것이 없는데 격리 표시가 남은 자료(새 내용의 글을 읽지 못해 검사 걸음을 지나지 않은 경우)는
    // 여기서 상태를 다시 계산해 풉니다. 목록에 '걸린 것 없음' 줄이 남지 않게 합니다.
    const stale = records.filter((record) => record.sensitivity_decision !== 'exclude' && isOwnReason(record.quarantine_reason) && (context.active.get(record.id) ?? []).length === 0)
    if (stale.length > 0) {
      const change = await store.write(async (trx) => applyStates(trx, ws, stale, await loadContext(trx, ws, stale), clock.now()))
      await syncIndex(scope, change)
    }
    const staleIds = new Set(stale.map((record) => record.id))

    const all: QuarantineRowView[] = records.filter((record) => !staleIds.has(record.id)).map((record) => {
      const state: QuarantineState = record.sensitivity_decision === 'keep' ? 'kept' : record.sensitivity_decision === 'mask' ? 'masked' : 'pending'
      const latest = context.latest.get(record.id)
      return {
        itemId: record.id,
        fileName: record.file_name,
        path: record.display_path,
        sourceId: record.source_id,
        sourceName: record.source_name,
        state,
        decidedAt: state === 'pending' || latest === undefined ? null : latest.decidedAt,
        quarantinedAt: record.quarantined_at === null ? null : num(record.quarantined_at),
        findings: (context.active.get(record.id) ?? []).map((finding) => {
          const info = screeningRuleInfo(finding.ruleId)
          return { ruleId: finding.ruleId, label: info.label, type: info.type, kind: finding.kind, count: finding.count, distinct: finding.distinct, confidence: finding.confidence, samples: finding.samples }
        }),
      }
    })

    const counts: Record<QuarantineState, number> = { pending: 0, masked: 0, kept: 0 }
    for (const row of all) counts[row.state] += 1

    const inState = all.filter((row) => row.state === query.state)
    const ruleCount = new Map<string, number>()
    const sourceCount = new Map<SourceId, { name: string; items: number }>()
    for (const row of inState) {
      for (const finding of row.findings) ruleCount.set(finding.ruleId, (ruleCount.get(finding.ruleId) ?? 0) + 1)
      sourceCount.set(row.sourceId, { name: row.sourceName, items: (sourceCount.get(row.sourceId)?.items ?? 0) + 1 })
    }
    const ruleOrder = new Map(SCREENING_RULES.map((rule, index) => [rule.id, index]))

    const pairs = new Map<string, { sourceId: SourceId; ruleId: string; items: number; onlyThis: number }>()
    for (const row of all) {
      if (row.state === 'kept') continue
      for (const finding of row.findings) {
        const key = `${row.sourceId}\n${finding.ruleId}`
        const pair = pairs.get(key) ?? { sourceId: row.sourceId, ruleId: finding.ruleId, items: 0, onlyThis: 0 }
        pair.items += 1
        if (row.findings.length === 1) pair.onlyThis += 1
        pairs.set(key, pair)
      }
    }

    const offRows = await db
      .selectFrom('source_rule_off as o')
      .innerJoin('source as s', 's.id', 'o.source_id')
      .select(['o.source_id', 'o.rule_id', 'o.off_at', 's.name'])
      .where('o.workspace_id', '=', ws)
      .orderBy('s.name')
      .orderBy('o.rule_id')
      .execute()

    const filtered = inState.filter((row) => (query.sourceId === undefined || row.sourceId === query.sourceId) && (query.ruleId === undefined || row.findings.some((finding) => finding.ruleId === query.ruleId)))
    return {
      counts,
      rules: [...ruleCount.entries()]
        .map(([ruleId, items]) => ({ ruleId, label: screeningRuleInfo(ruleId).label, kind: screeningRuleInfo(ruleId).kind, items }))
        .sort((a, b) => (ruleOrder.get(a.ruleId) ?? 999) - (ruleOrder.get(b.ruleId) ?? 999)),
      sources: [...sourceCount.entries()].map(([sourceId, value]) => ({ sourceId, name: value.name, items: value.items })),
      ruleSources: [...pairs.values()],
      rulesOff: offRows.map((row) => ({ sourceId: row.source_id, sourceName: row.name, ruleId: row.rule_id, label: screeningRuleInfo(row.rule_id).label, offAt: num(row.off_at) })),
      unscreened: (await unscreenedShas(scope, null)).length,
      total: filtered.length,
      rows: filtered.slice(query.offset, query.offset + query.limit),
    }
  }

  return { screenContent, decide, setRuleOff, list, rescan }
}
