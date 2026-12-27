/**
 * 문서 어긋남 찾기 — 받은 코드의 이름 색인을 만들고, 문서에 적힌 이름을 그것과 견줍니다. LLM 을 쓰지 않습니다.
 *
 *   sync(scope, { budgetMs })   장부와 맞춥니다. 한 번에 정해진 시간만 일하고 남은 수를 돌려줍니다(여러 번 불러 끝냅니다).
 *     1. 코드 파일의 새 판에서 이름을 뽑아 code_name 에 적습니다. 새 판에서 사라진 이름은 gone_at 을 적어 남깁니다.
 *     2. 문서의 새 판에서 적힌 이름을 뽑아 doc_mention 에 적습니다.
 *     3. 문서마다 적힌 이름을 견줍니다(judge.ts). 견줄 코드는 고른 프로젝트와 상관없이 그 문서의 자리로 정합니다(evidence.ts).
 *        present  지금 코드에 있음
 *        gone     전에는 있었는데 없어짐 — '코드에서 마지막으로 보인 곳'을 함께 적습니다
 *        absent   받은 코드에서 찾지 못함
 *        unlinked 견줄 코드가 없거나, 받은 코드의 이름이 아닌 것(라이브러리 · 커밋하지 않는 파일)이라 판정하지 않음
 *        틀렸다고 볼 근거가 있으면 확신 high, 찾지 못했을 뿐이면 low 입니다. 앞에 내세우는 것은 high 뿐입니다(sure).
 *        코드가 바뀌면 그 이름을 적은 문서만 다시 견줍니다.
 *     4. 문서의 날짜와, 문서가 가리키는 코드 파일의 마지막 변경 날짜를 견줍니다(doc_stale).
 *        문서에 적힌 이름의 정의가 실제로 바뀐 것을 본 때만 확실하다고 합니다. 여러 일에 쓰는 설정 파일(package.json)은 보지 않습니다.
 *        저장소 안의 파일은 그 파일의 마지막 커밋 날짜(수집 꾸러미의 읽기 명령), 그 밖은 파일을 고친 시각입니다.
 *   list(scope, { show })       문서별 어긋남 후보와 '오래됐을 수 있음'.
 *   digest(scope, { itemId })   그 범위의 문서마다 어긋남만 짧게(프로젝트 공간과 MCP 가 씁니다). 글을 읽지 않고, 범위 밖의 사실은 가립니다.
 *   digestRepos(scope)          digest 에 나올 문서를 저장소마다 세기만 합니다.
 *   ignore(scope, …)            이름 하나를 문서 하나에서, 또는 모든 문서에서 무시합니다(되돌릴 수 있음).
 *
 * 판정에는 근거(evidence) · 확신 정도(confidence) · 누가 정했나(decided_by: 'rule')를 남깁니다. 나중에 LLM 이 애매한 것만
 * 다시 볼 때 같은 칸을 고쳐 씁니다. 본문을 볼 수 없는 자료(격리)는 코드로도 문서로도 살피지 않습니다.
 * 원본도 보관소도 고치지 않습니다 — 장부의 파생 표만 씁니다.
 */
import { createHash } from 'node:crypto'
import type { ItemId, RevisionId } from '@ragdb/contract'
import { withProject, type Clock, type Extractor, type Scope, type SearchIndex } from '@ragdb/core'
import type { RepoReader } from '@ragdb/ingest'
import { bodyVisibleItems, filterBodyVisibleItemIds, num, numOrNull, visibleItems, type DocMentionTable, type MentionKind, type MentionStatus, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { plainLine } from '../plain-line.ts'
import { baseOf, withoutComments } from './code-text.ts'
import { breathe, loadWorld } from './evidence.ts'
import { createJudge, nameKeysOf, type Judge, type NameRow, type Verdict } from './judge.ts'
import { isSharedConfig } from './known.ts'
import { extractMentions, isPastOrPlan } from './mentions.ts'
import { DRIFT_SCAN_VERSION, extractCodeNames } from './names.ts'
import { isGenericPart, partsOf, PREFIX_KEY } from './routes.ts'

/** 코드가 문서보다 이만큼(일) 뒤면 '오래됐을 수 있음' */
export const STALE_GAP_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
const CODE_KINDS = ['code/code', 'code/config', 'code/test'] as const
export const DOC_KINDS = ['code/doc', 'document/markdown', 'document/text', 'document/pdf', 'document/docx', 'document/hwp', 'document/pptx'] as const
export const DOC_EXTENSIONS = ['md', 'markdown', 'mdx', 'txt', 'rst', 'adoc', 'pdf', 'docx', 'hwp', 'hwpx', 'pptx', '']
const TEXT_MAX_CHARS = 2 * 1024 * 1024
const ROUND = 40
const DATES_MAX = 20_000
/** doc_stale.input_key 끝의 표시: 정의가 바뀐 것을 보지는 못한 '오래됨' */
const UNSURE_STALE = /\?$/
const CHUNK = 300
const EPOCH_ID = '*'
const ALL_DOCS = '*'
const LIST_DOCS_MAX = 100
const FINDINGS_PER_DOC = 60
const DIGEST_NAME_MAX = 120
const CONFIDENCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }
const rankOf = (confidence: string | null): number => CONFIDENCE_RANK[confidence ?? 'low'] ?? 2

export interface DriftDeps {
  store: Store
  extractor: Extractor
  search: SearchIndex
  clock: Clock
  /** 저장소 안 파일의 마지막 커밋 날짜를 읽습니다. 없으면 파일을 고친 시각만 씁니다 */
  repoReader?: RepoReader
}

export interface DriftSyncResult {
  /** 이번에 살핀 코드 파일 · 문서 · 견준 문서의 수 */
  code: number
  docs: number
  resolved: number
  /** 아직 남은 것 */
  pending: number
}

export interface DriftFinding {
  seq: number
  kind: MentionKind
  name: string
  nameKey: string
  line: number
  lineText: string | null
  status: 'gone' | 'absent'
  confidence: 'high' | 'medium' | 'low'
  /** 틀렸다고 볼 근거가 있음. false 면 찾지 못했을 뿐입니다 */
  sure: boolean
  evidence: string
  lastSeen: { itemId: string; path: string; line: number | null; goneAt: number | null } | null
  suggestion: string | null
  decidedBy: string
  ignored: 'doc' | 'all' | null
}

export interface DriftDoc {
  itemId: string
  fileName: string
  path: string
  sourceName: string
  repoName: string | null
  mentions: number
  present: number
  open: number
  /** open 가운데 확실한 것 · 확인 안 된 것 */
  sure: number
  unsure: number
  ignored: number
  findings: DriftFinding[]
  findingsTotal: number
  stale: { docAt: number; docBasis: string; codeAt: number; codeBasis: string; codeItemId: string | null; codePath: string | null; gapDays: number; sure: boolean; ignored: boolean } | null
}

export interface DriftList {
  state: { codeFiles: number; names: number; docs: number; pending: number; staleGapDays: number }
  summary: { docs: number; findings: number; high: number; stale: number; ignored: number; sure: number; unsure: number; sureDocs: number; unsureDocs: number; sureStale: number }
  total: number
  docs: DriftDoc[]
}

export interface DriftDigestFinding {
  kind: MentionKind
  /** 한 줄로 만들고 120자로 자른 모양 */
  name: string
  line: number
  status: 'gone' | 'absent'
  confidence: 'high' | 'medium' | 'low'
}

export interface DriftDigestRow {
  itemId: string
  repoId: string | null
  /** 확실한 것의 수(findings 의 길이). high 와 같습니다 */
  open: number
  high: number
  /** 90일이 안 되거나, 이름의 정의가 바뀐 것을 보지 못했거나, 무시했거나, 가리키는 코드가 이 범위 밖이면 null */
  staleDays: number | null
  /** 확실한 것만. 줄 차례 */
  findings: DriftDigestFinding[]
}

export interface DriftDigest {
  /** 자르지 않은 수. 확실한 것(근거가 있는 어긋남과 '오래됨')만 셉니다 */
  docs: number
  findings: number
  high: number
  stale: number
  /** 찾지 못했을 뿐인 이름의 수와, 그런 이름이 있는 문서의 수(rows 에 있는 문서도 셉니다) */
  unsure: number
  unsureDocs: number
  /** 확실한 것이 있는 모든 문서. 차례: high → open → staleDays → 경로 */
  rows: DriftDigestRow[]
}

/** open = 무시하지 않은 것 모두 · sure = 그 가운데 확실한 것만 · unsure = 확인 안 된 것만 · ignored = 무시한 것 */
export type DriftShow = 'open' | 'sure' | 'unsure' | 'ignored'

export interface Drift {
  sync(scope: Scope, options?: { budgetMs?: number }): Promise<DriftSyncResult>
  pending(scope: Scope): Promise<number>
  list(scope: Scope, query?: { show?: DriftShow }): Promise<DriftList>
  digest(scope: Scope, options?: { itemId?: string }): Promise<DriftDigest>
  /** 저장소 ID → digest 에 나오는 그 저장소의 문서 수. 찾은 것을 읽거나 차례를 정하지 않아 digest 보다 빠릅니다 */
  digestRepos(scope: Scope): Promise<Map<string, number>>
  /** 이 작업 공간에서 견주기를 맡은 다른 작업: running = 지금 돌고 있음 · queued = 곧 돌 차례 · none = 없음(한참 뒤로 미뤄 둔 것은 세지 않습니다) */
  strand(scope: Scope, exceptJobId: string | null): Promise<'running' | 'queued' | 'none'>
  ignore(scope: Scope, input: { itemId: string | null; kind: string; nameKey: string; name: string; ignored: boolean }): Promise<{ changed: boolean }>
}

function chunks<T>(values: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** API 주소 두 개가 같은 길을 가리키나: 같거나, 한쪽이 다른 쪽의 뒷부분(앞에 붙는 공통 머리 /api/v1 을 한쪽만 적은 경우) */
export function sameApi(a: string, b: string): boolean {
  if (a === b) return true
  const [long, short] = a.length >= b.length ? [a, b] : [b, a]
  // 짧은 쪽에 글자로 된 마디가 하나는 있어야 합니다('/' · '/:' 은 무엇과도 맞아 버립니다).
  if (!short.split('/').some((part) => part.length >= 2 && part !== ':')) return false
  return long.endsWith(short)
}

/** 주소에서 뜻 있는 낱말(변수 자리와 api · v1 을 뺀 것) */
const wordsInPath = (key: string): string[] => partsOf(key).filter((part) => part !== ':' && !isGenericPart(part))

export function createDrift(deps: DriftDeps): Drift {
  const { store, extractor, search, clock, repoReader } = deps
  const db = store.db

  // ───────────────────────────── 살필 것 고르기 ─────────────────────────────

  /** 읽어 낸 글이 있는, 지금 볼 수 있는 자료 가운데 role 의 살피기가 필요한 것 */
  function needing(scope: Scope, role: 'code' | 'doc') {
    const ws = scope.workspaceId
    let query = bodyVisibleItems(db, scope)
      .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .leftJoin('drift_scan as ds', (join) => join.onRef('ds.item_id', '=', 'i.id').onRef('ds.workspace_id', '=', 'i.workspace_id').on('ds.role', '=', role))
      .where('i.vanished_at', 'is', null)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('derivation as d')
            .select('d.id')
            .where('d.workspace_id', '=', ws)
            .where('d.kind', '=', 'text')
            // '+' 는 이 조건으로 색인을 고르지 못하게 합니다: 통계가 없는 장부에서 SQLite 가 (kind, status) 색인을 골라
            // 자료마다 읽어 낸 글 전부를 훑었습니다(1만 건이면 몇 분). 글의 지문(input_key)으로 찾는 것이 맞습니다.
            .where(sql`+d.status`, '=', 'done')
            .where(sql`+d.output_path`, 'is not', null)
            .whereRef('d.input_key', '=', 'r.sha256'),
        ),
      )
      .where((eb) => eb.or([eb('ds.item_id', 'is', null), eb('ds.revision_id', '!=', eb.ref('i.current_revision_id')), eb('ds.version', '!=', DRIFT_SCAN_VERSION)]))
    if (role === 'code') query = query.where('i.kind', 'in', CODE_KINDS)
    else query = query.where('i.kind', 'in', DOC_KINDS).where('i.extension', 'in', DOC_EXTENSIONS)
    return query
  }

  async function epochOf(scope: Scope): Promise<number> {
    const row = await db.selectFrom('drift_scan').select('scanned_at').where('workspace_id', '=', scope.workspaceId).where('item_id', '=', EPOCH_ID).where('role', '=', 'epoch').executeTakeFirst()
    return row === undefined ? 0 : num(row.scanned_at)
  }

  interface ProjectChange {
    projectId: string
    at: number
    /** 코드가 든 저장소가 둘 이상이라, 저장소 안의 문서도 견줄 코드가 달라집니다 */
    many: boolean
  }

  /** 마지막 견주기 뒤에 든 자료가 바뀐, 사람이 만든 프로젝트. 함께 견줄 코드가 달라졌으니 그 프로젝트의 문서를 다시 견줍니다 */
  async function projectChanges(scope: Scope): Promise<ProjectChange[]> {
    const ws = scope.workspaceId
    const first = await db.selectFrom('drift_scan').select((eb) => eb.fn.min('scanned_at').as('at')).where('workspace_id', '=', ws).where('role', '=', 'resolve').executeTakeFirst()
    const oldest = numOrNull(first?.at ?? null)
    if (oldest === null) return []
    const rows = await db
      .selectFrom('project_item as pi')
      .innerJoin('project as p', (join) => join.onRef('p.id', '=', 'pi.project_id').onRef('p.workspace_id', '=', 'pi.workspace_id'))
      .select(['pi.project_id', (eb) => eb.fn.max('pi.linked_at').as('linked'), (eb) => eb.fn.max('pi.excluded_at').as('excluded')])
      .where('pi.workspace_id', '=', ws)
      .where('p.is_default', '=', 0)
      .groupBy('pi.project_id')
      .execute()
    const out: ProjectChange[] = []
    for (const row of rows) {
      const at = Math.max(numOrNull(row.linked) ?? 0, numOrNull(row.excluded) ?? 0)
      if (at <= oldest) continue
      const repos = await db
        .selectFrom('project_item as pi')
        .innerJoin('item as i', 'i.id', 'pi.item_id')
        .select((eb) => eb.fn.coalesce('i.repo_id', sql<string>`'-'`).as('repo'))
        .distinct()
        .where('pi.workspace_id', '=', ws)
        .where('pi.project_id', '=', row.project_id)
        .where('i.kind', 'in', CODE_KINDS)
        .limit(2)
        .execute()
      out.push({ projectId: row.project_id, at, many: repos.length > 1 })
    }
    return out
  }

  /** 적힌 이름을 뽑았지만 아직 견주지 않았거나, 그 뒤에 견줄 코드가 바뀐 문서 */
  async function needingResolve(scope: Scope) {
    const epoch = await epochOf(scope)
    const changes = await projectChanges(scope)
    return { query: resolveQuery(scope, epoch, changes) }
  }

  function resolveQuery(scope: Scope, epoch: number, changes: readonly ProjectChange[]) {
    return bodyVisibleItems(db, scope)
      .innerJoin('drift_scan as dd', (join) => join.onRef('dd.item_id', '=', 'i.id').onRef('dd.workspace_id', '=', 'i.workspace_id').on('dd.role', '=', 'doc'))
      .leftJoin('drift_scan as dr', (join) => join.onRef('dr.item_id', '=', 'i.id').onRef('dr.workspace_id', '=', 'i.workspace_id').on('dr.role', '=', 'resolve'))
      .where('i.vanished_at', 'is', null)
      .whereRef('dd.revision_id', '=', 'i.current_revision_id')
      .where((eb) => eb.or([eb('dr.item_id', 'is', null), eb('dr.revision_id', '!=', eb.ref('dd.revision_id')), eb('dr.scanned_at', '<', epoch), ...changes.map((change) => eb.and([
        eb('dr.scanned_at', '<', change.at),
        ...(change.many ? [] : [eb('i.repo_id', 'is', null)]),
        eb.exists(eb.selectFrom('doc_mention as dm').select('dm.seq').whereRef('dm.item_id', '=', 'i.id').whereRef('dm.workspace_id', '=', 'i.workspace_id')),
        eb.exists(eb.selectFrom('project_item as mp').select('mp.item_id').whereRef('mp.item_id', '=', 'i.id').where('mp.project_id', '=', change.projectId as never)),
      ]))]))
  }

  async function pending(scope: Scope): Promise<number> {
    const code = await needing(scope, 'code').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    const docs = await needing(scope, 'doc').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    const resolve = await (await needingResolve(scope)).query.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst()
    return num(code?.n) + num(docs?.n) + num(resolve?.n) + (await withdrawn(scope)).length
  }

  /** 이름을 뽑아 두었는데 그 뒤로 사라졌거나 물린(묶음 되돌리기) 자료. 정리하기 전에는 옛 판정이 남아 있습니다 */
  async function withdrawn(scope: Scope): Promise<Array<{ itemId: ItemId; role: string; vanishedAt: number | null; deletedAt: number | null }>> {
    let query = db
      .selectFrom('drift_scan as ds')
      .innerJoin('item as i', (join) => join.onRef('i.id', '=', 'ds.item_id').onRef('i.workspace_id', '=', 'ds.workspace_id'))
      .select(['i.id', 'ds.role', 'i.vanished_at', 'i.deleted_at'])
      .where('ds.workspace_id', '=', scope.workspaceId)
      .where('ds.role', 'in', ['code', 'doc'])
      .where((eb) => eb.or([eb('i.vanished_at', 'is not', null), eb('i.deleted_at', 'is not', null)]))
    const projectId = scope.projectId
    if (projectId !== null) query = query.where((eb) => eb.exists(eb.selectFrom('project_item as pi').select('pi.item_id').whereRef('pi.item_id', '=', 'i.id').where('pi.project_id', '=', projectId).where('pi.status', '=', 'included')))
    return (await query.execute()).map((row) => ({ itemId: row.id, role: row.role, vanishedAt: numOrNull(row.vanished_at), deletedAt: numOrNull(row.deleted_at) }))
  }

  // ───────────────────────────── 다시 견줄 문서 고르기 ─────────────────────────────

  /** 문서에 적힌 이름을 거꾸로 찾는 표. 바뀐 코드 파일 하나가 어느 문서의 판정을 바꿀 수 있는지 봅니다 */
  interface Watch {
    stamp: string
    byRef: Map<string, Set<string>>
    /** 지금 '있음'이 아닌 이름(여러 꼴) → 문서 */
    open: Map<string, Set<string>>
    /** 지금 '있음'이 아닌 파일 이름 · 폴더 → 문서 */
    openFiles: Map<string, Set<string>>
    /** 주소의 낱말 → 그 낱말이 든 주소를 적은 문서. 열쇠 '' 는 주소를 적은 문서 모두 */
    api: Map<string, Set<string>>
  }

  async function watchOf(scope: Scope, have: Watch | null): Promise<Watch> {
    const ws = scope.workspaceId
    const last = await db.selectFrom('drift_scan').select((eb) => [eb.fn.max('scanned_at').as('at'), eb.fn.countAll<number>().as('n')]).where('workspace_id', '=', ws).where('role', 'in', ['doc', 'resolve']).executeTakeFirst()
    const stamp = `${num(last?.at ?? 0)}:${num(last?.n)}`
    if (have !== null && have.stamp === stamp) return have
    const watch: Watch = { stamp, byRef: new Map(), open: new Map(), openFiles: new Map(), api: new Map() }
    const put = (map: Map<string, Set<string>>, key: string, doc: string): void => {
      const set = map.get(key)
      if (set === undefined) map.set(key, new Set([doc]))
      else set.add(doc)
    }
    const rows = await db.selectFrom('doc_mention').select(['item_id', 'kind', 'name', 'name_key', 'status', 'ref_item_id']).where('workspace_id', '=', ws).execute()
    for (const row of rows) {
      if (row.ref_item_id !== null) put(watch.byRef, row.ref_item_id, row.item_id)
      if (row.kind === 'api') for (const part of ['', ...wordsInPath(row.name_key)]) put(watch.api, part, row.item_id)
      else if (row.status !== 'present') {
        if (row.kind === 'file') for (const part of row.name_key.endsWith('/') ? row.name_key.split('/').filter((one) => one !== '').slice(-1) : [row.name_key.slice(row.name_key.lastIndexOf('/') + 1)]) put(watch.openFiles, part, row.item_id)
        else for (const key of nameKeysOf([row as DocMentionTable])) put(watch.open, key, row.item_id)
      }
    }
    return watch
  }

  /** 이 문서들의 견주기를 '아직'으로 되돌립니다 */
  async function forgetResolve(trx: Store['db'], scope: Scope, docs: Iterable<string>): Promise<void> {
    for (const part of chunks([...new Set(docs)])) await trx.deleteFrom('drift_scan').where('workspace_id', '=', scope.workspaceId).where('role', '=', 'resolve').where('item_id', 'in', part).execute()
  }

  /** 새로 나타난 파일의 이름이나 폴더를 적어 둔 문서 */
  function waitingFor(watch: Watch, path: string): string[] {
    return path.replace(/\\/g, '/').toLowerCase().split('/').flatMap((part) => [...(watch.openFiles.get(part) ?? [])])
  }

  async function textOf(scope: Scope, sha256: string): Promise<string | null> {
    const read = await extractor.readText(scope, sha256)
    if (read.status !== 'ok') return null
    return read.value.text.length > TEXT_MAX_CHARS ? read.value.text.slice(0, TEXT_MAX_CHARS) : read.value.text
  }

  async function markScan(trx: Store['db'], scope: Scope, itemId: string, revisionId: string, role: 'code' | 'doc' | 'resolve' | 'epoch', at: number): Promise<void> {
    const ws = scope.workspaceId
    const have = await trx.selectFrom('drift_scan').select('item_id').where('workspace_id', '=', ws).where('item_id', '=', itemId).where('role', '=', role).executeTakeFirst()
    if (have === undefined) await trx.insertInto('drift_scan').values({ workspace_id: ws, item_id: itemId, revision_id: revisionId, role, version: DRIFT_SCAN_VERSION, scanned_at: at }).execute()
    else await trx.updateTable('drift_scan').set({ revision_id: revisionId, version: DRIFT_SCAN_VERSION, scanned_at: at }).where('workspace_id', '=', ws).where('item_id', '=', itemId).where('role', '=', role).execute()
  }

  // ───────────────────────────── 1. 코드의 이름 ─────────────────────────────

  async function scanCode(scope: Scope, item: { id: ItemId; revisionId: RevisionId; path: string; sha256: string }, watch: Watch): Promise<void> {
    const ws = scope.workspaceId
    const text = await textOf(scope, item.sha256)
    const names = text === null ? [] : extractCodeNames(item.path, text)
    const words = text === null || watch.open.size === 0 ? new Set<string>() : new Set(withoutComments(item.path, text).match(/[A-Za-z_$][\w$]{2,}/g)?.map((word) => word.toLowerCase()))
    await store.write(async (trx) => {
      const now = clock.now()
      const scanned = await trx.selectFrom('drift_scan').select('version').where('workspace_id', '=', ws).where('item_id', '=', item.id).where('role', '=', 'code').executeTakeFirst()
      // 이름을 뽑는 규칙이 바뀌어 다시 살피는 것이면, 이번에 안 나온 이름은 코드에서 없어진 것이 아니라 규칙이 달라진 것입니다.
      const rulesChanged = scanned !== undefined && num(scanned.version) !== DRIFT_SCAN_VERSION
      const existing = await trx.selectFrom('code_name').select(['kind', 'name', 'name_key', 'gone_at']).where('workspace_id', '=', ws).where('item_id', '=', item.id).execute()
      const had = new Map(existing.map((row) => [`${row.kind}\n${row.name_key}`, row.gone_at === null]))
      const kept = new Set<string>()
      const touched = new Set<string>()
      /** 바뀐 주소를 적었을 문서를 고를 낱말. '' 면 어느 주소든 달라질 수 있음(앞머리 · 낱말 없는 주소) */
      const apiWords = new Set<string>()
      const touch = (kind: string, key: string): void => {
        touched.add(key)
        if (kind === 'config' && key.startsWith(PREFIX_KEY)) apiWords.add('')
        else if (kind === 'api' || (kind === 'config' && /^(?:openapi|page):/.test(key))) apiWords.add(wordsInPath(key.slice(key.indexOf('/'))).pop() ?? '')
      }
      const before = new Map(existing.map((row) => [`${row.kind}\n${row.name_key}`, row.name]))
      for (const one of names) {
        const mark = `${one.kind}\n${one.key}`
        kept.add(mark)
        const live = had.get(mark)
        if (live === undefined) {
          await trx.insertInto('code_name').values({ workspace_id: ws, item_id: item.id, revision_id: item.revisionId, kind: one.kind, name: one.name, name_key: one.key, line: one.line, seen_at: now, gone_at: null }).execute()
          touch(one.kind, one.key)
        } else {
          await trx.updateTable('code_name').set({ revision_id: item.revisionId, name: one.name, line: one.line, seen_at: now, gone_at: null }).where('workspace_id', '=', ws).where('item_id', '=', item.id).where('kind', '=', one.kind).where('name_key', '=', one.key).execute()
          if (!live || (one.kind === 'api' && before.get(mark) !== one.name)) touch(one.kind, one.key)
        }
      }
      for (const row of existing) {
        if (row.gone_at !== null || kept.has(`${row.kind}\n${row.name_key}`)) continue
        if (rulesChanged) await trx.deleteFrom('code_name').where('workspace_id', '=', ws).where('item_id', '=', item.id).where('kind', '=', row.kind).where('name_key', '=', row.name_key).execute()
        else await trx.updateTable('code_name').set({ gone_at: now }).where('workspace_id', '=', ws).where('item_id', '=', item.id).where('kind', '=', row.kind).where('name_key', '=', row.name_key).execute()
        touch(row.kind, row.name_key)
      }
      await markScan(trx, scope, item.id, item.revisionId, 'code', now)
      // 이 파일로 판정이 바뀔 수 있는 문서만 다시 견줍니다: 이 파일을 근거로 삼은 문서, 여기에 새로 나온 이름을 '찾지 못함'으로 둔 문서,
      // 주소가 바뀌었으면 주소를 적은 문서. 색인에 들지 않은 이름도 글의 낱말로 봅니다.
      const docs = new Set(watch.byRef.get(item.id) ?? [])
      for (const key of [...touched, ...words]) for (const doc of watch.open.get(key) ?? []) docs.add(doc)
      for (const word of apiWords) for (const doc of watch.api.get(word) ?? []) docs.add(doc)
      if (scanned === undefined || baseOf(item.path) === '.gitignore') for (const doc of baseOf(item.path) === '.gitignore' ? [...watch.openFiles.values()].flatMap((set) => [...set]) : waitingFor(watch, item.path)) docs.add(doc)
      await forgetResolve(trx, scope, docs)
    })
  }

  /** 사라졌거나 물린 코드 파일의 이름을 '없어짐'으로, 사라진 문서의 줄을 지웁니다 */
  async function sweepGone(scope: Scope): Promise<void> {
    const ws = scope.workspaceId
    const gone = await withdrawn(scope)
    if (gone.length === 0) return
    const watch = await watchOf(scope, null)
    for (const part of chunks(gone, 100)) {
      await store.write(async (trx) => {
        const now = clock.now()
        const docs = new Set<string>()
        for (const row of part) {
          for (const doc of watch.byRef.get(row.itemId) ?? []) docs.add(doc)
          if (row.role === 'code') {
            await trx.updateTable('code_name').set({ gone_at: row.vanishedAt ?? row.deletedAt ?? now }).where('workspace_id', '=', ws).where('item_id', '=', row.itemId).where('gone_at', 'is', null).execute()
            await trx.deleteFrom('drift_scan').where('workspace_id', '=', ws).where('item_id', '=', row.itemId).where('role', '=', 'code').execute()
          } else {
            await trx.deleteFrom('doc_mention').where('workspace_id', '=', ws).where('item_id', '=', row.itemId).execute()
            await trx.deleteFrom('doc_stale').where('workspace_id', '=', ws).where('item_id', '=', row.itemId).execute()
            await trx.deleteFrom('drift_scan').where('workspace_id', '=', ws).where('item_id', '=', row.itemId).where('role', 'in', ['doc', 'resolve']).execute()
          }
        }
        await forgetResolve(trx, scope, docs)
      })
      await breathe()
    }
  }

  // ───────────────────────────── 2. 문서에 적힌 이름 ─────────────────────────────

  async function scanDoc(scope: Scope, item: { id: ItemId; revisionId: RevisionId; path: string; sha256: string }, watch: Watch): Promise<void> {
    const ws = scope.workspaceId
    const text = await textOf(scope, item.sha256)
    const mentions = text === null || isPastOrPlan(item.path, text) ? [] : extractMentions(text)
    await store.write(async (trx) => {
      const now = clock.now()
      await trx.deleteFrom('doc_mention').where('workspace_id', '=', ws).where('item_id', '=', item.id).execute()
      for (let at = 0; at < mentions.length; at += 50) {
        await trx
          .insertInto('doc_mention')
          .values(
            mentions.slice(at, at + 50).map((one, index) => ({
              workspace_id: ws,
              item_id: item.id,
              revision_id: item.revisionId,
              seq: at + index,
              kind: one.kind,
              name: one.name,
              name_key: one.key,
              line: one.line,
              in_code: one.inCode ? (1 as const) : (0 as const),
              status: 'unlinked' as MentionStatus,
              confidence: null,
              evidence: null,
              ref_item_id: null,
              ref_line: null,
              ref_gone_at: null,
              suggestion: null,
              decided_by: 'rule',
              resolved_at: 0,
            })),
          )
          .execute()
      }
      const fresh = (await trx.selectFrom('drift_scan').select('item_id').where('workspace_id', '=', ws).where('item_id', '=', item.id).where('role', '=', 'doc').executeTakeFirst()) === undefined
      await markScan(trx, scope, item.id, item.revisionId, 'doc', now)
      if (fresh) await forgetResolve(trx, scope, waitingFor(watch, item.path))
      await trx.deleteFrom('drift_scan').where('workspace_id', '=', ws).where('item_id', '=', item.id).where('role', '=', 'resolve').execute()
    })
  }

  // ───────────────────────────── 3. 견주기 ─────────────────────────────

  interface ResolveDoc {
    id: ItemId
    revisionId: RevisionId
    repoId: string | null
    path: string
    sha256: string | null
  }

  /** 견주는 한 번(sync 한 번) 동안 쓰는 것: 근거와 판정 */
  interface Memo {
    judge: Judge
    at: number
  }

  async function openMemo(scope: Scope): Promise<Memo> {
    const workspace = withProject(scope, null)
    const at = clock.now()
    const read = (sha256: string): Promise<string | null> => textOf(workspace, sha256)
    const world = await loadWorld(db, workspace, read)
    return { at, judge: createJudge({ db, search, world, workspace, textOf: read }) }
  }

  async function mentionsOf(scope: Scope, ids: readonly ItemId[]): Promise<Map<ItemId, DocMentionTable[]>> {
    const out = new Map<ItemId, DocMentionTable[]>()
    for (const part of chunks(ids)) {
      const rows = await db.selectFrom('doc_mention').selectAll().where('workspace_id', '=', scope.workspaceId).where('item_id', 'in', part).orderBy('item_id').orderBy('seq').execute()
      for (const row of rows) {
        const have = out.get(row.item_id)
        if (have === undefined) out.set(row.item_id, [row])
        else have.push(row)
      }
    }
    return out
  }

  async function namesFor(scope: Scope, mentions: readonly DocMentionTable[]): Promise<Map<string, NameRow[]>> {
    const names = new Map<string, NameRow[]>()
    for (const part of chunks([...nameKeysOf(mentions)])) {
      const rows = await db.selectFrom('code_name').select(['kind', 'name', 'name_key', 'item_id', 'line', 'gone_at']).where('workspace_id', '=', scope.workspaceId).where('kind', '!=', 'api').where('name_key', 'in', part).execute()
      for (const row of rows) {
        const one = { ...row, gone_at: numOrNull(row.gone_at) }
        const have = names.get(row.name_key)
        if (have === undefined) names.set(row.name_key, [one])
        else have.push(one)
      }
    }
    return names
  }

  /** 견주는 사이에 다른 줄기가 코드를 새로 살폈나. 그랬으면 들고 있는 근거가 낡았습니다 */
  async function movedOn(scope: Scope, memo: Memo): Promise<boolean> {
    return (await db.selectFrom('drift_scan').select('item_id').where('workspace_id', '=', scope.workspaceId).where('role', '=', 'code').where('scanned_at', '>', memo.at).limit(1).executeTakeFirst()) !== undefined
  }

  async function resolveDoc(scope: Scope, memo: Memo, doc: ResolveDoc, rows: readonly DocMentionTable[], names: ReadonlyMap<string, readonly NameRow[]>): Promise<void> {
    const ws = scope.workspaceId
    const verdicts = await memo.judge.judge(doc, rows, names)
    const stale = await staleOf(scope, doc, rows, verdicts)
    await store.write(async (trx) => {
      const now = clock.now()
      for (const [index, row] of rows.entries()) {
        const verdict = verdicts[index] as Verdict
        await trx
          .updateTable('doc_mention')
          .set({
            status: verdict.status,
            confidence: verdict.confidence,
            evidence: verdict.evidence,
            ref_item_id: verdict.refItemId,
            ref_line: verdict.refLine,
            ref_gone_at: verdict.refGoneAt,
            suggestion: verdict.suggestion,
            decided_by: 'rule',
            resolved_at: now,
          })
          .where('workspace_id', '=', ws)
          .where('item_id', '=', doc.id)
          .where('revision_id', '=', doc.revisionId)
          .where('seq', '=', row.seq)
          .execute()
      }
      if (stale !== 'keep') {
        await trx.deleteFrom('doc_stale').where('workspace_id', '=', ws).where('item_id', '=', doc.id).execute()
        if (stale !== null) await trx.insertInto('doc_stale').values({ workspace_id: ws, item_id: doc.id, computed_at: now, ...stale }).execute()
      }
      await markScan(trx, scope, doc.id, doc.revisionId, 'resolve', now)
    })
  }

  // ───────────────────────────── 4. 오래됐을 수 있음 ─────────────────────────────

  /** 읽어 둔 날짜. 열쇠는 자료와 판이라, 판이 그대로면 git 을 다시 부르지 않습니다 */
  const dates = new Map<string, { at: number; basis: string } | null>()

  async function dateOf(scope: Scope, itemId: ItemId, revisionId: string | null): Promise<{ at: number; basis: string } | null> {
    const key = `${itemId}\n${revisionId ?? ''}`
    const have = dates.get(key)
    if (have !== undefined) return have
    const date = await readDate(scope, itemId)
    if (dates.size >= DATES_MAX) dates.delete(dates.keys().next().value as string)
    dates.set(key, date)
    return date
  }

  /** 자료 하나의 날짜: 저장소 안의 파일이면 마지막 커밋, 아니면 파일을 고친 시각 */
  async function readDate(scope: Scope, itemId: ItemId): Promise<{ at: number; basis: string } | null> {
    if (repoReader !== undefined) {
      const history = await repoReader.fileHistory(scope, itemId)
      const at = history.status === 'ok' ? (history.value.commits[0]?.at ?? 0) : 0
      if (at > 0) return { at, basis: 'commit' }
    }
    const row = await db
      .selectFrom('item as i')
      .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select('r.mtime_ms')
      .where('i.workspace_id', '=', scope.workspaceId)
      .where('i.id', '=', itemId)
      .executeTakeFirst()
    const at = numOrNull(row?.mtime_ms)
    return at === null || at <= 0 ? null : { at, basis: 'mtime' }
  }

  type StaleRow = { doc_at: number; doc_basis: string; code_at: number; code_basis: string; code_item_id: ItemId; gap_days: number; input_key: string }

  /**
   * 'keep' = 재료가 같아 그대로 둠 · null = 견줄 코드가 없음.
   * 문서에 적힌 이름의 정의가 받아 둔 옛 판과 지금 판에서 다른 것을 본 때만 확실한 것입니다. 파일이 다른 까닭으로 커밋됐을 뿐일 수
   * 있으면 input_key 끝에 '?' 를 붙여 둡니다(UNSURE_STALE).
   */
  async function staleOf(scope: Scope, doc: ResolveDoc, rows: readonly DocMentionTable[], verdicts: readonly Verdict[]): Promise<StaleRow | null | 'keep'> {
    const named = new Map<ItemId, string[]>()
    for (const [index, verdict] of verdicts.entries()) {
      const mention = rows[index] as DocMentionTable
      if (verdict.status !== 'present' || verdict.refItemId === null || verdict.refItemId === doc.id) continue
      // 문서가 다른 문서나 폴더를 가리킨 것은 빼고, 코드 파일만 견줍니다.
      if (mention.kind === 'file' && /\.(md|mdx|txt|rst|pdf|docx)$|\/$/i.test(mention.name)) continue
      named.set(verdict.refItemId, [...(named.get(verdict.refItemId) ?? []), ...(mention.kind === 'file' ? [] : [mention.name_key])])
    }
    const all = named.size === 0 ? [] : (await Promise.all(chunks([...named.keys()]).map((part) => db.selectFrom('item as i').leftJoin('item_revision as r', 'r.id', 'i.current_revision_id').select(['i.id', 'i.current_revision_id', 'i.display_path', 'i.file_name', 'r.sha256']).where('i.workspace_id', '=', scope.workspaceId).where('i.id', 'in', part).execute()))).flat()
    const refs = all
      .filter((row) => !isSharedConfig(row.file_name.toLowerCase()))
      .sort((a, b) => (named.get(b.id) ?? []).length - (named.get(a.id) ?? []).length || (a.id < b.id ? -1 : 1))
      .slice(0, 5)
    if (refs.length === 0) return null
    const inputKey = createHash('sha256').update([`v${DRIFT_SCAN_VERSION}`, doc.revisionId, ...refs.map((row) => `${row.id}:${row.current_revision_id ?? ''}:${(named.get(row.id) ?? []).join(',')}`).sort()].join('\n')).digest('hex').slice(0, 16)
    const have = await db.selectFrom('doc_stale').select('input_key').where('workspace_id', '=', scope.workspaceId).where('item_id', '=', doc.id).executeTakeFirst()
    if (have?.input_key?.replace(UNSURE_STALE, '') === inputKey) return 'keep'
    // 커밋 날짜는 파일마다 git 을 한 번씩 부릅니다. 이 문서에 드는 것(많아야 여섯)은 함께 읽어 둡니다.
    const [docDate] = await Promise.all([dateOf(scope, doc.id, doc.revisionId), ...refs.map((ref) => dateOf(scope, ref.id, ref.current_revision_id))])
    if (docDate === undefined || docDate === null) return null
    let newest: { at: number; basis: string; itemId: ItemId } | null = null
    let changed: { at: number; basis: string; itemId: ItemId } | null = null
    for (const ref of refs) {
      const date = await dateOf(scope, ref.id, ref.current_revision_id)
      if (date === null) continue
      if (newest === null || date.at > newest.at) newest = { ...date, itemId: ref.id }
      if (date.at - docDate.at >= STALE_GAP_DAYS * DAY_MS && (changed === null || date.at > changed.at) && (await definitionChanged(scope, ref, named.get(ref.id) ?? []))) changed = { ...date, itemId: ref.id }
    }
    const code = changed ?? newest
    if (code === null) return null
    return { doc_at: docDate.at, doc_basis: docDate.basis, code_at: code.at, code_basis: code.basis, code_item_id: code.itemId, gap_days: Math.max(0, Math.floor((code.at - docDate.at) / DAY_MS)), input_key: changed === null ? `${inputKey}?` : inputKey }
  }

  /** 문서에 적힌 이름의 정의(그 줄부터 다음 정의 앞까지)가, 문서를 쓴 뒤에 받은 옛 판과 지금 판에서 다른가. 주석과 빈칸은 보지 않습니다 */
  async function definitionChanged(scope: Scope, ref: { id: ItemId; current_revision_id: string | null; display_path: string; sha256: string | null }, keys: readonly string[]): Promise<boolean> {
    if (keys.length === 0 || ref.sha256 === null) return false
    const older = await db.selectFrom('item_revision').select(['id', 'sha256']).where('workspace_id', '=', scope.workspaceId).where('item_id', '=', ref.id).where('id', '!=', (ref.current_revision_id ?? '') as RevisionId).orderBy('id').limit(20).execute()
    if (older.length === 0) return false
    const blocksOf = async (sha256: string): Promise<Map<string, string> | null> => {
      const text = await textOf(scope, sha256)
      if (text === null) return null
      const lines = withoutComments(ref.display_path, text.replace(/\r\n/g, '\n')).split('\n')
      const names = extractCodeNames(ref.display_path, text).filter((one) => one.kind === 'function' || one.kind === 'class' || one.kind === 'const' || one.kind === 'api' || one.kind === 'table')
      const starts = [...new Set(names.map((one) => one.line))].sort((a, b) => a - b)
      const out = new Map<string, string>()
      for (const one of names) {
        if (!keys.includes(one.key)) continue
        const next = starts.find((line) => line > one.line) ?? lines.length + 1
        out.set(`${one.kind}\n${one.key}`, lines.slice(one.line - 1, Math.min(next - 1, one.line + 60)).join('\n').replace(/\s+/g, ' ').trim())
      }
      return out
    }
    const now = await blocksOf(ref.sha256)
    if (now === null || now.size === 0) return false
    for (const row of older) {
      const then = await blocksOf(row.sha256)
      if (then !== null) for (const [mark, block] of now) if (then.has(mark) && then.get(mark) !== block) return true
    }
    return false
  }

  // ───────────────────────────── sync ─────────────────────────────

  async function sync(scope: Scope, options: { budgetMs?: number } = {}): Promise<DriftSyncResult> {
    const deadline = Date.now() + (options.budgetMs ?? 5000)
    const out: DriftSyncResult = { code: 0, docs: 0, resolved: 0, pending: 0 }
    // 코드는 늘 작업 공간 전체를 살핍니다: 고른 프로젝트의 것만 살피고 견주면, 받아 두고 아직 안 살핀 코드의 이름을 '없음'으로 적게 됩니다.
    const workspace = withProject(scope, null)
    await sweepGone(workspace)
    let watch: Watch | null = null

    for (; Date.now() < deadline; ) {
      const rows = await needing(workspace, 'code').select(['i.id', 'i.current_revision_id as revisionId', 'i.display_path as path', 'r.sha256']).limit(ROUND).execute()
      if (rows.length === 0) break
      watch = await watchOf(workspace, watch)
      for (const row of rows) {
        await scanCode(workspace, { id: row.id, revisionId: row.revisionId as RevisionId, path: row.path, sha256: row.sha256 }, watch)
        out.code += 1
        await breathe()
        if (Date.now() >= deadline) break
      }
    }
    for (; Date.now() < deadline; ) {
      const rows = await needing(scope, 'doc').select(['i.id', 'i.current_revision_id as revisionId', 'i.display_path as path', 'r.sha256']).limit(ROUND).execute()
      if (rows.length === 0) break
      watch = await watchOf(workspace, watch)
      for (const row of rows) {
        await scanDoc(scope, { id: row.id, revisionId: row.revisionId as RevisionId, path: row.path, sha256: row.sha256 }, watch)
        out.docs += 1
        await breathe()
        if (Date.now() >= deadline) break
      }
    }
    // 코드를 다 살핀 뒤에만 견줍니다(살피는 중에 견주면 아직 뽑지 않은 이름을 '없음'으로 적게 됩니다).
    const codeLeft = await needing(workspace, 'code').select('i.id').limit(1).execute()
    if (codeLeft.length === 0) {
      let memo: Memo | null = null
      rounds: for (; Date.now() < deadline; ) {
        const rows = await (await needingResolve(scope)).query.leftJoin('item_revision as r', 'r.id', 'dd.revision_id' as never).select(['i.id', 'dd.revision_id as revisionId', 'i.repo_id as repoId', 'i.display_path as path', 'r.sha256']).orderBy('i.repo_id').orderBy('i.id').limit(ROUND).execute()
        if (rows.length === 0) break
        const mentions = await mentionsOf(scope, rows.map((row) => row.id))
        let names: Map<string, NameRow[]> | null = null
        for (const row of rows) {
          if (memo === null || (await movedOn(scope, memo))) {
            memo = await openMemo(scope)
            names = null
          }
          names ??= await namesFor(scope, [...mentions.values()].flat())
          await resolveDoc(scope, memo, { id: row.id, revisionId: row.revisionId as RevisionId, repoId: row.repoId, path: row.path, sha256: row.sha256 }, mentions.get(row.id) ?? [], names)
          out.resolved += 1
          await breathe()
          // 남은 시간은 문서마다 봅니다. 한 묶음(40건)을 다 하고 보면 정해 둔 시간을 크게 넘길 수 있습니다.
          if (Date.now() >= deadline) break rounds
        }
      }
    }
    // 많이 받은 뒤에는 SQLite 의 통계가 낡아 느린 길을 고를 수 있습니다. 표가 크게 달라졌을 때만, 조금만 훑어 고칩니다.
    if (out.code + out.docs >= ROUND) store.optimize()
    out.pending = await pending(scope)
    return out
  }

  // ───────────────────────────── 목록 ─────────────────────────────

  /** 무엇을 무시했고 언제 '오래됐을 수 있음'인가 — list 와 digest 가 함께 쓰는 판정 */
  async function loadJudge(scope: Scope): Promise<{ ignoredOf(itemId: string, kind: string, key: string): 'doc' | 'all' | null; staleOf(itemId: string, gapDays: number | null): 'open' | 'ignored' | null }> {
    const ignores = await db.selectFrom('drift_ignore').select(['doc_item_id', 'kind', 'name_key']).where('workspace_id', '=', scope.workspaceId).execute()
    const ignoreSet = new Set(ignores.map((row) => `${row.doc_item_id}\n${row.kind}\n${row.name_key}`))
    const ignoredOf = (itemId: string, kind: string, key: string): 'doc' | 'all' | null => (ignoreSet.has(`${itemId}\n${kind}\n${key}`) ? 'doc' : ignoreSet.has(`${ALL_DOCS}\n${kind}\n${key}`) ? 'all' : null)
    return {
      ignoredOf,
      staleOf: (itemId, gapDays) => (gapDays === null || gapDays < STALE_GAP_DAYS ? null : ignoredOf(itemId, 'stale', '-') === null ? 'open' : 'ignored'),
    }
  }

  async function list(scope: Scope, query: { show?: DriftShow } = {}): Promise<DriftList> {
    const ws = scope.workspaceId
    const show = query.show ?? 'open'
    const { ignoredOf, staleOf: staleStateOf } = await loadJudge(scope)

    const found = await db.selectFrom('doc_mention').selectAll().where('workspace_id', '=', ws).where('status', 'in', ['gone', 'absent']).orderBy('item_id').orderBy('line').orderBy('seq').execute()
    const staleRows = await db.selectFrom('doc_stale').selectAll().where('workspace_id', '=', ws).where('gap_days', '>=', STALE_GAP_DAYS).execute()
    const byDoc = new Map<string, DocMentionTable[]>()
    for (const row of found) byDoc.set(row.item_id, [...(byDoc.get(row.item_id) ?? []), row])
    const staleByDoc = new Map(staleRows.map((row) => [row.item_id as string, row]))

    const candidates = [...new Set([...byDoc.keys(), ...staleByDoc.keys()])] as ItemId[]
    const visible = await filterBodyVisibleItemIds(db, scope, candidates)
    const info = new Map<string, { fileName: string; path: string; sourceName: string; repoName: string | null; sha256: string | null; vanished: boolean }>()
    for (const part of chunks([...visible])) {
      const rows = await db
        .selectFrom('item as i')
        .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'i.source_id').onRef('s.workspace_id', '=', 'i.workspace_id'))
        .leftJoin('git_repo as g', (join) => join.onRef('g.id', '=', 'i.repo_id').onRef('g.workspace_id', '=', 'i.workspace_id'))
        .leftJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
        .select(['i.id', 'i.file_name', 'i.display_path', 's.name as source_name', 'g.name as repo_name', 'r.sha256', 'i.vanished_at'])
        .where('i.workspace_id', '=', ws)
        .where('i.id', 'in', part)
        .execute()
      for (const row of rows) info.set(row.id, { fileName: row.file_name, path: row.display_path, sourceName: row.source_name, repoName: row.repo_name, sha256: row.sha256, vanished: row.vanished_at !== null })
    }
    const totals = new Map<string, { mentions: number; present: number }>()
    for (const part of chunks([...visible])) {
      const rows = await db.selectFrom('doc_mention').select(['item_id', 'status', (eb) => eb.fn.countAll<number>().as('n')]).where('workspace_id', '=', ws).where('item_id', 'in', part).groupBy(['item_id', 'status']).execute()
      for (const row of rows) {
        const sum = totals.get(row.item_id) ?? { mentions: 0, present: 0 }
        sum.mentions += num(row.n)
        if (row.status === 'present') sum.present += num(row.n)
        totals.set(row.item_id, sum)
      }
    }

    const summary = { docs: 0, findings: 0, high: 0, stale: 0, ignored: 0, sure: 0, unsure: 0, sureDocs: 0, unsureDocs: 0, sureStale: 0 }
    const isSure = (row: DocMentionTable): boolean => row.confidence === 'high'
    const docs: DriftDoc[] = []
    for (const itemId of candidates) {
      const about = info.get(itemId)
      if (about === undefined || about.vanished) continue
      const rows = byDoc.get(itemId) ?? []
      const marked = rows.map((row) => ({ row, ignored: ignoredOf(itemId, row.kind, row.name_key) }))
      const open = marked.filter((one) => one.ignored === null)
      const ignored = marked.length - open.length
      const staleRow = staleByDoc.get(itemId)
      const staleIgnored = staleRow !== undefined && staleStateOf(itemId, numOrNull(staleRow.gap_days)) === 'ignored'
      summary.ignored += ignored + (staleIgnored ? 1 : 0)
      if (open.length > 0 || (staleRow !== undefined && !staleIgnored)) summary.docs += 1
      summary.findings += open.length
      const sure = open.filter((one) => isSure(one.row)).length
      const staleSure = staleRow !== undefined && !UNSURE_STALE.test(staleRow.input_key ?? '')
      summary.high += sure
      summary.sure += sure
      summary.unsure += open.length - sure
      if (sure > 0 || (staleSure && !staleIgnored)) summary.sureDocs += 1
      if (open.length > sure) summary.unsureDocs += 1
      if (staleSure && !staleIgnored) summary.sureStale += 1
      if (staleRow !== undefined && !staleIgnored) summary.stale += 1

      const chosen = show === 'ignored' ? marked.filter((one) => one.ignored !== null) : show === 'open' ? open : open.filter((one) => isSure(one.row) === (show === 'sure'))
      const staleShown = staleRow !== undefined && (show === 'ignored' ? staleIgnored : !staleIgnored && (show === 'open' || staleSure === (show === 'sure')))
      if (chosen.length === 0 && !staleShown) continue
      const total = totals.get(itemId) ?? { mentions: 0, present: 0 }
      chosen.sort((a, b) => rankOf(a.row.confidence) - rankOf(b.row.confidence) || a.row.line - b.row.line)
      docs.push({
        itemId,
        fileName: about.fileName,
        path: about.path,
        sourceName: about.sourceName,
        repoName: about.repoName,
        mentions: total.mentions,
        present: total.present,
        open: open.length,
        sure,
        unsure: open.length - sure,
        ignored,
        findingsTotal: chosen.length,
        findings: chosen.slice(0, FINDINGS_PER_DOC).map(({ row, ignored: mark }) => ({
          seq: row.seq,
          kind: row.kind,
          name: row.name,
          nameKey: row.name_key,
          line: row.line,
          lineText: null,
          status: row.status === 'gone' ? 'gone' : 'absent',
          confidence: row.confidence === 'high' || row.confidence === 'medium' ? row.confidence : 'low',
          sure: isSure(row),
          evidence: row.evidence ?? '',
          lastSeen: row.status !== 'gone' || row.ref_item_id === null ? null : { itemId: row.ref_item_id, path: '', line: row.ref_line, goneAt: numOrNull(row.ref_gone_at) },
          suggestion: row.suggestion,
          decidedBy: row.decided_by,
          ignored: mark,
        })),
        stale:
          staleRow === undefined || !staleShown || staleRow.doc_at === null || staleRow.code_at === null
            ? null
            : { docAt: num(staleRow.doc_at), docBasis: staleRow.doc_basis ?? 'mtime', codeAt: num(staleRow.code_at), codeBasis: staleRow.code_basis ?? 'mtime', codeItemId: staleRow.code_item_id, codePath: null, gapDays: num(staleRow.gap_days), sure: staleSure, ignored: staleIgnored },
      })
    }
    // 확실한 것이 많은 문서부터, 그다음 확실한 '오래됨', 그다음 후보가 많은 문서
    docs.sort((a, b) => b.sure - a.sure || Number(b.stale?.sure ?? false) - Number(a.stale?.sure ?? false) || b.findingsTotal - a.findingsTotal || (b.stale?.gapDays ?? 0) - (a.stale?.gapDays ?? 0) || (a.path < b.path ? -1 : 1))
    const total = docs.length
    const page = docs.slice(0, LIST_DOCS_MAX)

    // 마지막으로 보인 곳의 경로와, 문서의 그 줄(본문을 볼 수 있는 문서만 여기까지 왔습니다)
    const refIds = new Set<string>()
    for (const doc of page) {
      for (const one of doc.findings) if (one.lastSeen !== null) refIds.add(one.lastSeen.itemId)
      if (doc.stale?.codeItemId) refIds.add(doc.stale.codeItemId)
    }
    const refPath = new Map<string, string>()
    for (const part of chunks([...refIds] as ItemId[])) {
      const rows = await visibleItems(db, scope).select(['i.id', 'i.display_path']).where('i.id', 'in', part).execute()
      for (const row of rows) refPath.set(row.id, row.display_path)
    }
    for (const doc of page) {
      const sha = info.get(doc.itemId)?.sha256 ?? null
      const text = sha === null || doc.findings.length === 0 ? null : await textOf(scope, sha)
      const lines = text === null ? null : text.split(/\r?\n/)
      for (const one of doc.findings) {
        if (lines !== null) one.lineText = (lines[one.line - 1] ?? '').trim().slice(0, 240)
        if (one.lastSeen !== null) {
          const path = refPath.get(one.lastSeen.itemId)
          if (path === undefined) one.lastSeen = null
          else one.lastSeen.path = path
        }
      }
      if (doc.stale !== null && doc.stale.codeItemId !== null) doc.stale.codePath = refPath.get(doc.stale.codeItemId) ?? null
    }

    // 고른 프로젝트가 있으면 그 프로젝트의 것만 셉니다.
    const countOf = async (table: 'code_name' | 'drift_scan', role?: 'code' | 'doc'): Promise<number> => {
      let counting = db.selectFrom(`${table} as t` as 'drift_scan as t').select((eb) => eb.fn.countAll<number>().as('n')).where('t.workspace_id', '=', ws)
      if (table === 'code_name') counting = counting.where('t.gone_at' as never, 'is', null as never)
      if (role !== undefined) counting = counting.where('t.role', '=', role)
      const projectId = scope.projectId
      if (projectId !== null) counting = counting.where((eb) => eb.exists(eb.selectFrom('project_item as pi').select('pi.item_id').whereRef('pi.item_id', '=', 't.item_id').where('pi.workspace_id', '=', ws).where('pi.project_id', '=', projectId).where('pi.status', '=', 'included')))
      return num((await counting.executeTakeFirst())?.n)
    }
    return {
      state: { codeFiles: await countOf('drift_scan', 'code'), names: await countOf('code_name'), docs: await countOf('drift_scan', 'doc'), pending: await pending(scope), staleGapDays: STALE_GAP_DAYS },
      summary,
      total,
      docs: page,
    }
  }

  // ───────────────────────────── 범위 하나의 간추림 ─────────────────────────────

  function docsInScope(scope: Scope, itemId?: string) {
    const base = bodyVisibleItems(db, scope).where('i.vanished_at', 'is', null)
    return itemId === undefined ? base : base.where('i.id', '=', itemId as ItemId)
  }

  /**
   * 문서의 지금 판에 적힌 이름. 문서 하나만 볼 때는 status 를 질의에 걸지 않습니다: 걸면 SQLite 가 status 색인으로
   * 작업 공간의 줄을 모두 훑습니다(문서 하나에 0.1초). 그래서 부르는 쪽에서 status 를 한 번 더 거릅니다.
   */
  function mentionsInScope(scope: Scope, statuses: readonly MentionStatus[], itemId?: string) {
    const query = docsInScope(scope, itemId).innerJoin('doc_mention as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id').onRef('m.revision_id', '=', 'i.current_revision_id'))
    return itemId === undefined ? query.where('m.status', 'in', statuses) : query
  }

  /** doc_stale 에는 판 번호가 없으므로, 견주기(resolve)가 문서의 지금 판으로 끝난 것만 냅니다 */
  function stalesInScope(scope: Scope, itemId?: string) {
    return docsInScope(scope, itemId)
      .innerJoin('doc_stale as t', (join) => join.onRef('t.item_id', '=', 'i.id').onRef('t.workspace_id', '=', 'i.workspace_id'))
      .innerJoin('drift_scan as dr', (join) => join.onRef('dr.item_id', '=', 'i.id').onRef('dr.workspace_id', '=', 'i.workspace_id').on('dr.role', '=', 'resolve').onRef('dr.revision_id', '=', 'i.current_revision_id'))
      .select(['i.id', 'i.repo_id', 'i.display_path', 't.gap_days', 't.code_item_id'])
      .where('t.gap_days', '>=', STALE_GAP_DAYS)
      .where((eb) => eb.or([eb('t.input_key', 'is', null), eb('t.input_key', 'not like', '%?')]))
      .execute()
  }

  /** ids 가운데 이 범위에서 내줄 수 있는 것. 많으면 나눠 묻는 것보다 범위의 ID 를 한 번에 읽는 쪽이 빠릅니다 */
  async function bodyVisibleAmong(scope: Scope, ids: ReadonlySet<ItemId>): Promise<Set<ItemId>> {
    if (ids.size <= CHUNK) return filterBodyVisibleItemIds(db, scope, [...ids])
    const rows = await bodyVisibleItems(db, scope).select('i.id').execute()
    return new Set(rows.map((row) => row.id).filter((id) => ids.has(id)))
  }

  /** 저장소 밖의 문서 가운데, 이 범위의 코드에 지금 있는 이름을 하나라도 적은 것 */
  async function linkedInScope(scope: Scope, itemId?: string): Promise<Set<string>> {
    const presents = (
      await mentionsInScope(scope, ['present'], itemId).select(['i.id', 'm.kind', 'm.name_key', 'm.status', 'm.ref_item_id']).where('i.repo_id', 'is', null).execute()
    ).filter((row) => row.status === 'present')
    const refs = new Set<ItemId>()
    for (const row of presents) if (row.ref_item_id !== null) refs.add(row.ref_item_id)
    const known = await bodyVisibleAmong(scope, refs)
    const linked = new Set<string>()
    for (const row of presents) if (row.ref_item_id !== null && known.has(row.ref_item_id)) linked.add(row.id)

    // 같은 이름이 안과 밖에 다 있으면 판정은 밖의 것을 가리킬 수 있습니다. 안에도 있는지 이름 색인에서 봅니다.
    const markOf = (kind: string, key: string): string => `${kind === 'api' ? 'api' : 'name'}\n${key}`
    const unsure = presents.filter((row) => row.kind !== 'file' && !linked.has(row.id))
    const holders = new Map<string, Set<ItemId>>()
    for (const part of chunks([...new Set(unsure.map((row) => row.name_key))])) {
      const rows = await db.selectFrom('code_name').select(['kind', 'name_key', 'item_id']).where('workspace_id', '=', scope.workspaceId).where('gone_at', 'is', null).where('name_key', 'in', part).execute()
      for (const row of rows) {
        const mark = markOf(row.kind, row.name_key)
        holders.set(mark, (holders.get(mark) ?? new Set()).add(row.item_id))
      }
    }
    const inside = await bodyVisibleAmong(scope, new Set([...holders.values()].flatMap((ids) => [...ids])))
    for (const row of unsure) if ([...(holders.get(markOf(row.kind, row.name_key)) ?? [])].some((id) => inside.has(id))) linked.add(row.id)
    return linked
  }

  async function digestRepos(scope: Scope): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    for (const row of (await digest(scope)).rows) if (row.repoId !== null) out.set(row.repoId, (out.get(row.repoId) ?? 0) + 1)
    return out
  }

  /**
   * 이 범위(프로젝트)의 문서마다 어긋남만 짧게 냅니다. 글 · evidence · 저장된 경로는 읽지 않고, 아무것도 쓰지 않습니다.
   * 이름은 확실한 것(근거가 있는 것)만 내고, 찾지 못했을 뿐인 것은 수만 냅니다.
   * 판정의 근거는 이 범위 밖에 있을 수 있어, 범위 밖의 사실이 드러나는 것은 여기서 가립니다:
   *   이름     근거가 된 파일이 이 범위에서 내줄 수 있는 자료가 아니면 '확인 안 된 이름'으로 셉니다(밖에 그 이름이 있었다는 것도 드러나지 않습니다).
   *   stale    가리키는 코드 파일이 이 범위에서 내줄 수 있는 자료일 때만 냅니다.
   *   저장소 밖의 문서   이 범위의 코드에 지금 있는 이름을 하나도 적지 않았으면 이름을 내지 않습니다(resolveRound 의 linked 를 범위 안에서 다시 봅니다).
   * 문서의 지금 판으로 견준 결과만 냅니다. 새로 받고 아직 견주지 않은 문서는 나오지 않고 pending 에 셉니다.
   */
  async function digest(scope: Scope, options: { itemId?: string } = {}): Promise<DriftDigest> {
    const { ignoredOf, staleOf: staleStateOf } = await loadJudge(scope)
    const mentions = (
      await mentionsInScope(scope, ['gone', 'absent'], options.itemId)
        .select(['i.id', 'i.repo_id', 'i.display_path', 'm.seq', 'm.kind', 'm.name', 'm.name_key', 'm.line', 'm.status', 'm.confidence', 'm.ref_item_id'])
        .execute()
    ).filter((row) => row.status === 'gone' || row.status === 'absent')
    const stales = await stalesInScope(scope, options.itemId)

    const refs = new Set<ItemId>()
    for (const row of mentions) if (row.confidence === 'high' && row.ref_item_id !== null) refs.add(row.ref_item_id)
    for (const row of stales) if (row.code_item_id !== null) refs.add(row.code_item_id as ItemId)
    const known = await bodyVisibleAmong(scope, refs)
    const linked = mentions.some((row) => row.repo_id === null) ? await linkedInScope(scope, options.itemId) : new Set<string>()

    interface Draft extends DriftDigestRow {
      path: string
      /** 이 문서의 '확인 안 된 이름' 수 */
      unsure: number
      marks: Array<DriftDigestFinding & { seq: number }>
    }
    const byDoc = new Map<string, Draft>()
    const draftOf = (row: { id: ItemId; repo_id: string | null; display_path: string }): Draft => {
      const have = byDoc.get(row.id)
      if (have !== undefined) return have
      const fresh: Draft = { itemId: row.id, repoId: row.repo_id, open: 0, high: 0, unsure: 0, staleDays: null, findings: [], path: row.display_path, marks: [] }
      byDoc.set(row.id, fresh)
      return fresh
    }
    for (const row of mentions) {
      if (row.repo_id === null && !linked.has(row.id)) continue
      if (ignoredOf(row.id, row.kind, row.name_key) !== null) continue
      const draft = draftOf(row)
      if (row.confidence !== 'high' || row.ref_item_id === null || !known.has(row.ref_item_id)) draft.unsure += 1
      else draft.marks.push({ kind: row.kind, name: plainLine(row.name, DIGEST_NAME_MAX), line: num(row.line), status: row.status === 'gone' ? 'gone' : 'absent', confidence: 'high', seq: num(row.seq) })
    }
    for (const row of stales) {
      const gapDays = numOrNull(row.gap_days)
      if (row.code_item_id === null || !known.has(row.code_item_id as ItemId) || staleStateOf(row.id, gapDays) !== 'open') continue
      draftOf(row).staleDays = gapDays
    }

    const everything = [...byDoc.values()]
    const drafts = everything.filter((draft) => draft.marks.length > 0 || draft.staleDays !== null)
    for (const draft of drafts) {
      draft.marks.sort((a, b) => a.line - b.line || a.seq - b.seq)
      draft.open = draft.marks.length
      draft.high = draft.marks.length
    }
    drafts.sort((a, b) => b.high - a.high || b.open - a.open || (b.staleDays ?? -1) - (a.staleDays ?? -1) || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.itemId < b.itemId ? -1 : 1))
    const rows = drafts.map(({ path: _path, unsure: _unsure, marks, ...row }): DriftDigestRow => ({ ...row, findings: marks.map(({ seq: _seq, ...one }) => one) }))
    return {
      docs: rows.length,
      findings: rows.reduce((sum, row) => sum + row.open, 0),
      high: rows.reduce((sum, row) => sum + row.high, 0),
      stale: rows.filter((row) => row.staleDays !== null).length,
      unsure: everything.reduce((sum, draft) => sum + draft.unsure, 0),
      unsureDocs: everything.filter((draft) => draft.unsure > 0).length,
      rows,
    }
  }

  async function strand(scope: Scope, exceptJobId: string | null): Promise<'running' | 'queued' | 'none'> {
    const now = clock.now()
    const rows = await db.selectFrom('job').select(['id', 'status', 'run_after']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', 'drift_sync').where('status', 'in', ['leased', 'queued']).execute()
    const others = rows.filter((row) => row.id !== exceptJobId && (row.status === 'leased' || num(row.run_after) <= now))
    return others.some((row) => row.status === 'leased') ? 'running' : others.length > 0 ? 'queued' : 'none'
  }

  async function ignore(scope: Scope, input: { itemId: string | null; kind: string; nameKey: string; name: string; ignored: boolean }): Promise<{ changed: boolean }> {
    const ws = scope.workspaceId
    const target = input.itemId ?? ALL_DOCS
    return store.write(async (trx) => {
      const have = await trx.selectFrom('drift_ignore').select('name_key').where('workspace_id', '=', ws).where('doc_item_id', '=', target).where('kind', '=', input.kind).where('name_key', '=', input.nameKey).executeTakeFirst()
      if (input.ignored) {
        if (have !== undefined) return { changed: false }
        await trx.insertInto('drift_ignore').values({ workspace_id: ws, doc_item_id: target, kind: input.kind, name_key: input.nameKey, name: input.name.slice(0, 200), created_at: clock.now() }).execute()
        return { changed: true }
      }
      // 되돌리기: 이 문서의 것과 '모든 문서'의 것 가운데 가리킨 쪽을 지웁니다.
      if (have === undefined) return { changed: false }
      await trx.deleteFrom('drift_ignore').where('workspace_id', '=', ws).where('doc_item_id', '=', target).where('kind', '=', input.kind).where('name_key', '=', input.nameKey).execute()
      return { changed: true }
    })
  }

  return { sync, pending, list, digest, digestRepos, strand, ignore }
}
