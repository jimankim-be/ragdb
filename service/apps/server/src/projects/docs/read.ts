/**
 * 프로젝트의 문서와 그 갈래를 읽는 한 곳. 읽기만 하고 장부에 쓰지 않습니다. 본문도 읽지 않습니다.
 *
 *   isProjectDoc     문서인가. 한눈에 · 안내문의 수와 문서 탭의 수가 이 함수 하나에서 나옵니다
 *   readDocsSpace    프로젝트의 형식(줄이 없으면 처음 값). 기본 프로젝트면 null — 갈래가 없습니다
 *   readProjectDocs  문서마다의 갈래와, 정하지 않은 것의 단서
 *   tallyDocs        갈래마다의 수, 고를 묶음, 단서 없음, 빈 갈래
 *
 * 화면은 visibleItems 로, 안내문 · MCP · LLM 은 bodyVisibleItems(사라지지 않은 것)로 부릅니다. 어느 쪽으로 불러도 문서 하나의 갈래와 단서는 같습니다.
 * '아마'는 장부에 적지 않고 여기서 셈하므로, 규칙을 고치면 바로 바뀝니다.
 */
import { createHash } from 'node:crypto'
import { v1, type ItemId, type ItemKind, type RepoId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { typeGroupOf } from '@ragdb/queries'
import { bodyVisibleItems, filterBodyVisibleItemIds, num, numOrNull, visibleItems, type ProjectDocKindTable, type Store, type VisibleItemsQuery } from '@ragdb/store'
import { sql } from 'kysely'
import { repoLabels } from '../../classify/contents.ts'
import { pathInRepo } from '../repo-facts.ts'
import { inProject } from '../repo-links.ts'
import { cluesOf, DOC_LOOK_VERSION, isBoilerplate, isBundledPath, isClueless, isSpecCandidate, mailboxOwnerDomain, mailSideOf, sameNameKey, SPEC_EXTENSIONS, type DocHint } from './clues.ts'

type Db = Store['db']

// ───────────────────────────── 문서인가 ─────────────────────────────

/** 이름이나 폴더에 spec 이 들어 받을 때 시험 코드로 분류된 문서를 되찾는 확장자 */
const RESCUED_EXTENSIONS = ['md', 'markdown', 'mdx', 'rst', 'adoc', 'pdf', 'doc', 'docx', 'hwp', 'hwpx', 'ppt', 'pptx', 'xls', 'xlsx', 'xlsm']
const RESCUED: ReadonlySet<string> = new Set(RESCUED_EXTENSIONS)
const TEST_FOLDERS: ReadonlySet<string> = new Set(['test', 'tests', '__tests__', 'e2e', 'fixtures', 'testdata', 'examples'])
const SPECS: ReadonlySet<string> = new Set(SPEC_EXTENSIONS)

/**
 * 이 자료를 프로젝트의 문서로 세는가. kind · extension 은 item 의 것, path 는 item.display_path 그대로, spec 은 doc_look 의 것(줄이 없으면 null)입니다.
 * 기본 프로젝트의 수에는 쓰지 않습니다.
 */
export function isProjectDoc(kind: string, extension: string, path: string, spec: v1.DocSpec | null): boolean {
  const group = typeGroupOf(kind, extension)
  if (group === 'document' || group === 'sheet' || group === 'slides') return true
  if (spec !== null && SPECS.has(extension) && !isBundledPath(path)) return true
  return kind === 'code/test' && RESCUED.has(extension) && !path.toLowerCase().split('/').slice(0, -1).some((folder) => TEST_FOLDERS.has(folder))
}

const CODE_KINDS = ['code/code', 'code/config', 'code/test'] as const
/** 문서이거나 명세 후보일 수 있는 것으로 좁힙니다. isProjectDoc 보다 넓어야 합니다 */
export const maybeDocKinds = (query: VisibleItemsQuery): VisibleItemsQuery =>
  query.where('i.kind', 'not like', 'mail/%' as ItemKind).where((eb) => eb.or([eb('i.kind', 'not in', CODE_KINDS), eb('i.extension', 'in', [...RESCUED_EXTENSIONS, ...SPEC_EXTENSIONS])]))
const maybeDocs = (db: Db, scope: Scope, query: VisibleItemsQuery): VisibleItemsQuery => maybeDocKinds(query).where('i.id', 'in', inProject(db, scope))

// ───────────────────────────── 형식 ─────────────────────────────

/** project_space.kinds_json 의 꼴 */
export type SpaceKinds = Partial<Record<v1.DocKindKey, { name?: string; notNeeded?: boolean }>>

/** 읽지 못하는 글이면 고친 것이 없는 것으로 봅니다 */
export function parseSpaceKinds(json: string): SpaceKinds {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return {}
  }
  if (typeof value !== 'object' || value === null) return {}
  const out: SpaceKinds = {}
  for (const key of v1.DOC_KIND_KEYS) {
    const one = (value as Record<string, unknown>)[key]
    if (typeof one !== 'object' || one === null) continue
    const { name, notNeeded } = one as { name?: unknown; notNeeded?: unknown }
    out[key] = { ...(typeof name === 'string' && name.trim() !== '' ? { name } : {}), ...(notNeeded === true ? { notNeeded: true } : {}) }
  }
  return out
}

/** 이 프로젝트의 지금 형식. 프로젝트가 없는 범위이거나, 이 작업 공간에 없거나, 기본 프로젝트면 null */
export async function readDocsSpace(db: Db, scope: Scope): Promise<v1.DocsSpace | null> {
  const projectId = scope.projectId
  if (projectId === null) return null
  const project = await db.selectFrom('project').select('is_default').where('id', '=', projectId).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
  if (project === undefined || project.is_default === 1) return null
  const row = await db.selectFrom('project_space').selectAll().where('project_id', '=', projectId).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()

  let type = row?.type
  let suggestDev = false
  if (row === undefined || (row.type === 'basic' && row.type_by === 'rule')) {
    const repo = await visibleItems(db, scope).select('i.id').where('i.repo_id', 'is not', null).where('i.id', 'in', inProject(db, scope)).limit(1).executeTakeFirst()
    if (type === undefined) {
      const answered = repo === undefined ? undefined : await db.selectFrom('project_doc_kind').select('item_id').where('project_id', '=', projectId).where('decided_by', '=', 'member').limit(1).executeTakeFirst()
      type = repo !== undefined && answered === undefined ? 'dev' : 'basic'
    }
    suggestDev = type === 'basic' && repo !== undefined
  }
  const kinds = parseSpaceKinds(row?.kinds_json ?? '{}')
  return {
    type: type as v1.ProjectTypeKey,
    typeBy: row?.type_by ?? 'rule',
    suggestDev,
    askAll: row?.ask_all === 1,
    kinds: v1.PROJECT_TYPES[type as v1.ProjectTypeKey].kinds.map((def) => ({ key: def.key, label: kinds[def.key]?.name ?? def.label, original: def.label, required: def.required, notNeeded: kinds[def.key]?.notNeeded === true })),
  }
}

// ───────────────────────────── 문서 ─────────────────────────────

/** doc_look 의 줄이 지금 판을 지금 규칙으로 읽은 것인가. 읽는 걸음(look.ts)이 같은 것을 써야 '읽는 중'이 끝납니다 */
export function isFreshLook(lookRevisionId: string | null, lookVersion: number | null, currentRevisionId: string | null): boolean {
  return lookRevisionId !== null && lookRevisionId === currentRevisionId && lookVersion === DOC_LOOK_VERSION
}

export interface ProjectDoc {
  itemId: ItemId
  fileName: string
  /** item.display_path */
  path: string
  extension: string
  /** item.kind */
  itemKind: string
  sourceId: string
  repoId: string | null
  place: v1.DocPlace
  /** 원본에서 사라짐 */
  vanished: boolean
  /** 글을 내보여도 되는 문서(bodyVisibleItems). 거짓이면 title 은 늘 null 입니다 */
  bodyVisible: boolean
  /** 아직 읽지 않았거나 지금 판을 읽지 않음. 글을 내보이지 않는 문서는 읽지 않으므로 늘 거짓입니다 */
  unread: boolean
  /** 첫 제목. 자료에서 온 글이므로 안내문 · MCP · LLM 에 실을 때는 plainLine 을 거칩니다 */
  title: string | null
  sections: number | null
  spec: v1.DocSpec | null
  /** 저장소 안이면 마지막 커밋, 밖이면 파일을 고친 때(밀리초). 모르면 null */
  changedAt: number | null
  /** 고친 날을 저장소의 지금 HEAD 에서 아직 묻지 않음. look.ts 의 undatedRepos 와 같은 뜻입니다 */
  undated: boolean
  /** 정한 갈래 가운데 지금 형식의 것, 또는 other(사람이 갈래를 두지 않기로 했거나 상투 문서). null 이면 갈래 없음 */
  kind: v1.DocKindValue | null
  /**
   * 바깥에서 받은 것이 확실해 알아서 나눴지만 지금 다시 보면 확실하지 않음(나눈 뒤에 메일이나 저장소가 더 들어옴). 줄은 거두지 않고, LLM 에게 확실하다고 하지 않습니다.
   *   echoed  이름이나 내용이 같은 우리 문서가 있음    sender  보낸 쪽이 바깥인지 가리지 못함
   */
  doubt: 'echoed' | 'sender' | null
  /** 갈래를 정한 쪽. 상투 문서와 갈래 없음이면 null */
  by: 'rule' | 'member' | null
  clue: v1.DocClue | null
  /** 갈래 없음일 때 권하는 갈래. sure 여도 정해진 것이 아닙니다 */
  suggestion: DocHint | null
  /** 곧 알아서 나눌 문서. 나누는 걸음은 이것이 참인 문서에 suggestion 의 kind 와 clue 를 그대로 적습니다 */
  ready: boolean
  /** 받아들이지 않은 LLM 의 제안. 단서가 있거나 '아님'이라 한 갈래면 null */
  proposal: v1.DocKindKey | null
  /** LLM 이 이미 답함(가릴 수 없다는 답도) */
  asked: boolean
  /** 알아서 나눈 적이 있으면 그 줄('한 일 보기'). now 는 state 가 member 일 때의 지금 갈래 */
  auto: { kind: v1.DocKindKey; clue: v1.DocClue; at: number; state: v1.DocAutoState; now: v1.DocKindValue | null } | null
}

export interface ProjectDocs {
  space: v1.DocsSpace
  /** 경로 차례 */
  docs: ProjectDoc[]
  /** 명세인지 아직 읽어 보지 않은 파일 수. 문서로 드러나기 전이라 docs 에 없습니다 */
  unreadSpecs: number
}

type KindRow = Pick<ProjectDocKindTable, 'item_id' | 'kind' | 'state' | 'decided_by' | 'clue' | 'auto_at'>

/** 이보다 적으면 번호로 찾습니다(read_item 이 문서 하나를 볼 때) */
const FEW = 500

/** 자료마다 LLM 의 마지막 답. 형식을 바꾸면 그 형식으로 물은 답만 봅니다 */
async function llmAnswers(db: Db, scope: Scope, type: v1.ProjectTypeKey): Promise<Map<string, v1.DocKindKey | null>> {
  const prefix = `${scope.projectId}/${type}/`
  const rows = await db.selectFrom('llm_result').select(['subject', 'result_json']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', 'doc-kind').orderBy('created_at').orderBy('id').execute()
  const out = new Map<string, v1.DocKindKey | null>()
  for (const row of rows) {
    if (!row.subject.startsWith(prefix)) continue
    let value: unknown
    try {
      value = JSON.parse(row.result_json)
    } catch {
      continue
    }
    const parsed = v1.LlmSuggestion.safeParse(value)
    if (parsed.success) for (const one of parsed.data.docKinds ?? []) out.set(one.itemId, one.kind)
  }
  return out
}

interface OwnRow {
  source_id: string
  repo_id: string | null
  file_name: string
  sha256: string | null
  mail_domain: string | null
}

/** 메일함 주인을 다시 찾지 않으려고 둡니다. 그 수집 경로에서 보이는 메일이 달라지면 버립니다 */
const ownerCache = new WeakMap<object, Map<string, { stamp: string; domain: string | null }>>()

/** 수집 경로마다 메일함 주인의 도메인(모르면 null) */
async function mailOwners(db: Db, scope: Scope, sourceIds: Iterable<string>): Promise<Map<string, string | null>> {
  const ids = [...sourceIds]
  if (ids.length === 0) return new Map()
  const mailsIn = (sources: readonly string[]) =>
    visibleItems(db, withProject(scope, null))
      .innerJoin('mail_message as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id'))
      .where('i.source_id', 'in', sources as never)
  // 수만 보면, 하나가 빠지고 다른 하나가 들어온 것을 알지 못합니다. 줄 번호의 합과 마지막으로 적은 때를 함께 봅니다.
  const stamps = new Map(
    (
      await mailsIn(ids)
        .select(['i.source_id', (eb) => eb.fn.countAll<number>().as('n'), sql<number>`sum(m.rowid)`.as('rows'), (eb) => eb.fn.max('m.updated_at').as('at')])
        .groupBy('i.source_id')
        .execute()
    ).map((row) => [row.source_id as string, `${row.n}/${row.rows}/${row.at}`]),
  )
  let cache = ownerCache.get(db)
  if (cache === undefined) ownerCache.set(db, (cache = new Map()))
  const out = new Map<string, string | null>()
  for (const sourceId of ids) {
    const stamp = stamps.get(sourceId) ?? ''
    const key = `${scope.workspaceId}|${scope.memberId}|${sourceId}`
    let known = cache.get(key)
    if (known === undefined || known.stamp !== stamp) {
      const heads = await mailsIn([sourceId]).select(['m.from_text', 'm.to_text', 'm.cc_text']).execute()
      known = { stamp, domain: mailboxOwnerDomain(heads.map((row) => [row.from_text, row.to_text, row.cc_text])) }
      cache.set(key, known)
    }
    out.set(sourceId, known.domain)
  }
  return out
}

/** 우리 문서를 가릴 줄 모두. 문서 몇 개만 읽을 때 씁니다 */
const ownRows = (db: Db, scope: Scope): Promise<OwnRow[]> =>
  maybeDocs(db, scope, visibleItems(db, scope))
    .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .leftJoin('doc_look as l', (join) => join.onRef('l.item_id', '=', 'i.id').onRef('l.workspace_id', '=', 'i.workspace_id'))
    .select(['i.source_id', 'i.repo_id', 'i.file_name', 'r.sha256', 'l.mail_domain'])
    .where((eb) => eb.or([eb('i.repo_id', 'is not', null), eb('l.mail_domain', 'is not', null)]))
    .execute()

/**
 * 이 프로젝트의 우리 문서(저장소 안의 것과 우리가 보낸 첨부)의 이름과 내용. 바깥에서 받은 첨부가 되돌아온 우리 문서인지 봅니다.
 * 부른 쪽의 질의와 상관없이 늘 visibleItems 로 봅니다. 그래야 화면과 안내문의 답이 같습니다.
 */
function ownDocuments(rows: readonly OwnRow[], owners: ReadonlyMap<string, string | null>): { names: Set<string>; contents: Set<string> } {
  const names = new Set<string>()
  const contents = new Set<string>()
  for (const row of rows) {
    if (row.mail_domain === null ? row.repo_id === null : mailSideOf(row.mail_domain, owners.get(row.source_id) ?? null) !== 'ours') continue
    names.add(sameNameKey(row.file_name))
    if (row.sha256 !== null) contents.add(row.sha256)
  }
  return { names, contents }
}

/** 이 범위에 이어진 저장소. 이름표는 저장소 탭(repoFacts)과 같습니다 */
async function linkedRepos(db: Db, scope: Scope): Promise<Map<string, { name: string; label: string; relRoot: string; head: string | null }>> {
  const rows = await db
    .selectFrom('git_repo as g')
    .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
    .select(['g.id', 'g.name', 'g.rel_root', 'g.head_commit', 's.name as source_name'])
    .where('g.workspace_id', '=', scope.workspaceId)
    // 저장소마다 이어진 자료를 하나 찾으면 그칩니다. 자료를 모두 훑어 저장소를 추리지 않습니다.
    .where((eb) => eb.exists(visibleItems(db, scope).select('i.id').where('i.repo_id', '=', sql.ref<RepoId>('g.id'))))
    .execute()
  const labels = repoLabels(rows.map((row) => ({ id: row.id, name: row.name, sourceName: row.source_name, relRoot: row.rel_root })))
  return new Map(rows.map((row) => [row.id as string, { name: row.name, label: labels.get(row.id) ?? row.name, relRoot: row.rel_root, head: row.head_commit }]))
}

/**
 * 이 프로젝트의 문서와 갈래. scope 는 프로젝트가 든 범위, query 는 같은 scope 로 만든 visibleItems 나 bodyVisibleItems 입니다(더 좁혀도 됩니다).
 * 기본 프로젝트면 null 입니다.
 *
 * 프로젝트 전체를 볼 때는 query 대신 'all'(보이는 것 모두)이나 'given'(글을 내보이고 사라지지 않은 것)을 줍니다. 답은 같고, 우리 문서를 찾으려고 장부를 한 번 더 훑지 않습니다.
 */
export async function readProjectDocs(db: Db, scope: Scope, query: VisibleItemsQuery | 'all' | 'given'): Promise<ProjectDocs | null> {
  const space = await readDocsSpace(db, scope)
  if (space === null || scope.projectId === null) return null

  const isWhole = typeof query === 'string'
  const every = await maybeDocs(db, scope, isWhole ? visibleItems(db, scope) : query)
    .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .leftJoin('doc_look as l', (join) => join.onRef('l.item_id', '=', 'i.id').onRef('l.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.source_id', 'i.repo_id', 'i.display_path', 'i.file_name', 'i.extension', 'i.kind', 'i.vanished_at', 'i.current_revision_id', 'r.sha256', 'r.size_bytes', 'r.mtime_ms'])
    .select(['l.revision_id as look_revision', 'l.version as look_version', 'l.title', 'l.sections', 'l.spec', 'l.shape', 'l.mail_domain', 'l.committed_at', 'l.dated_head'])
    .execute()
  // 글을 내보여도 되는가는 store 의 규칙 하나로만 정합니다. 열을 여기서 다시 견주지 않습니다.
  const body: ReadonlySet<string> =
    every.length <= FEW
      ? await filterBodyVisibleItemIds(db, scope, every.map((row) => row.id))
      : new Set((await maybeDocs(db, scope, bodyVisibleItems(db, scope)).select('i.id').execute()).map((row) => row.id as string))
  const rows = query === 'given' ? every.filter((row) => row.vanished_at === null && body.has(row.id)) : every
  const isUnread = (row: (typeof rows)[number]): boolean => body.has(row.id) && row.current_revision_id !== null && !isFreshLook(row.look_revision, row.look_version, row.current_revision_id)

  const picked: typeof rows = []
  let unreadSpecs = 0
  for (const row of rows) {
    if (isProjectDoc(row.kind, row.extension, row.display_path, row.spec)) picked.push(row)
    else if (isUnread(row) && isSpecCandidate(row.display_path, row.extension, num(row.size_bytes ?? 0))) unreadSpecs += 1
  }
  if (picked.length === 0) return { space, docs: [], unreadSpecs }

  const repos = await linkedRepos(db, scope)
  const sources = picked.every((row) => row.repo_id !== null) ? new Map<string, string>() : new Map((await db.selectFrom('source').select(['id', 'name']).where('workspace_id', '=', scope.workspaceId).execute()).map((row) => [row.id as string, row.name]))
  const decided = new Map<string, KindRow[]>()
  for (const row of await db.selectFrom('project_doc_kind').select(['item_id', 'kind', 'state', 'decided_by', 'clue', 'auto_at']).where('project_id', '=', scope.projectId).execute()) {
    const have = decided.get(row.item_id)
    if (have === undefined) decided.set(row.item_id, [row])
    else have.push(row)
  }
  const answers = await llmAnswers(db, scope, space.type)
  const attached = picked.filter((row) => row.mail_domain !== null && body.has(row.id))
  const owners = attached.length === 0 ? new Map<string, string | null>() : await mailOwners(db, scope, new Set(attached.map((row) => row.source_id as string)))
  const sideOf = (row: (typeof rows)[number]) => (row.mail_domain === null || !body.has(row.id) ? null : mailSideOf(row.mail_domain, owners.get(row.source_id) ?? null))
  let own: ReturnType<typeof ownDocuments> | null = null
  if (attached.some((row) => sideOf(row) === 'outside')) {
    const mine = isWhole ? every : await ownRows(db, scope)
    // 격리된 첨부만 있는 수집 경로의 주인도 압니다. 위에서 찾은 것은 다시 묻지 않습니다.
    const more = new Set(mine.flatMap((row) => (row.mail_domain === null || owners.has(row.source_id) ? [] : [row.source_id as string])))
    own = ownDocuments(mine, more.size === 0 ? owners : new Map([...owners, ...(await mailOwners(db, scope, more))]))
  }

  const inType = new Set<string>(space.kinds.map((kind) => kind.key))
  const docs = picked.map((row): ProjectDoc => {
    const repo = row.repo_id === null ? undefined : repos.get(row.repo_id)
    const path = repo === undefined ? row.display_path : pathInRepo(row.display_path, repo.relRoot)
    const bodyVisible = body.has(row.id)
    const unread = isUnread(row)
    const title = bodyVisible ? row.title : null
    const lines = decided.get(row.id) ?? []
    const yes = lines.find((line) => line.state === 'yes')
    const shown = yes !== undefined && (yes.kind === v1.DOC_KIND_OTHER || inType.has(yes.kind)) ? yes : undefined
    const plain = shown === undefined && isBoilerplate(row.file_name, row.extension, row.repo_id !== null)
    const kind = shown?.kind ?? (plain ? v1.DOC_KIND_OTHER : null)

    // 다른 형식의 갈래로 정해 둔 문서도 사람이나 프로그램이 이미 답한 것이라 알아서 나누지 않습니다.
    const touched = yes !== undefined || lines.some((line) => line.decided_by === 'member')
    const refused = new Set(lines.filter((line) => line.state === 'no').map((line) => line.kind as string))
    const side = sideOf(row)
    const echoed = side !== null && own !== null && (own.names.has(sameNameKey(row.file_name)) || (row.sha256 !== null && own.contents.has(row.sha256)))
    const byMail = shown?.decided_by === 'rule' && shown.clue === 'mail-outside'
    const hint =
      kind !== null
        ? undefined
        : cluesOf(
            {
              path,
              extension: row.extension,
              repoName: row.repo_id === null ? null : (repo?.name ?? ''),
              title,
              spec: bodyVisible ? row.spec : null,
              shape: bodyVisible ? row.shape : null,
              mail: side,
              echoed,
            },
            space.type,
          ).find((one) => !refused.has(one.kind))
    // 읽기 전에는 제목과 꼴을 모르므로(또는 앞 판의 것이므로) 확실이라 하지 않습니다.
    const suggestion = hint === undefined ? null : { ...hint, sure: hint.sure && !touched && !unread }
    const answer = kind === null && !isClueless(row.file_name) ? answers.get(row.id) : undefined
    const autoRow = lines.filter((line) => line.auto_at !== null && inType.has(line.kind)).sort((a, b) => num(b.auto_at) - num(a.auto_at))[0]

    return {
      itemId: row.id,
      fileName: row.file_name,
      path: row.display_path,
      extension: row.extension,
      itemKind: row.kind,
      sourceId: row.source_id,
      repoId: row.repo_id,
      place: { repo: repo?.label ?? null, source: row.repo_id === null ? (sources.get(row.source_id) ?? null) : null, folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '' },
      vanished: row.vanished_at !== null,
      bodyVisible,
      unread,
      title,
      sections: numOrNull(row.sections),
      spec: row.spec,
      changedAt: numOrNull(row.repo_id === null ? row.mtime_ms : row.committed_at),
      undated: repo !== undefined && row.look_revision !== null && (row.dated_head === null || (repo.head !== null && row.dated_head !== repo.head)),
      kind,
      doubt: !byMail || side === null || (side === 'outside' && !echoed) ? null : side === 'outside' ? 'echoed' : 'sender',
      by: shown?.decided_by ?? null,
      clue: shown?.clue ?? null,
      suggestion,
      ready: suggestion !== null && suggestion.sure && !space.askAll,
      proposal: answer === undefined || answer === null || suggestion !== null || refused.has(answer) || !inType.has(answer) ? null : answer,
      asked: answers.has(row.id),
      auto:
        autoRow === undefined
          ? null
          : {
              kind: autoRow.kind as v1.DocKindKey,
              clue: autoRow.clue,
              at: num(autoRow.auto_at),
              // 다른 형식의 갈래로 정한 것도 사람이 그 뒤에 정한 것입니다. 그때 now 는 null 입니다.
              ...(yes === undefined ? { state: 'undone', now: null } : yes === autoRow && yes.decided_by === 'rule' ? { state: 'kept', now: null } : { state: 'member', now: shown?.kind ?? null }),
            },
    }
  })
  docs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.itemId < b.itemId ? -1 : 1))
  return { space, docs, unreadSpecs }
}

// ───────────────────────────── 셈 ─────────────────────────────

/** 고를 묶음 하나. docs 는 자르지 않은 것이고 차례는 문서의 차례 그대로입니다 */
export interface DocBundle {
  key: string
  source: v1.DocGroup['source']
  kind: v1.DocKindKey | null
  clue: v1.DocClue | null
  confidence: v1.DocGroup['confidence']
  words: string[]
  place: v1.DocPlace | null
  docs: ProjectDoc[]
}

export interface DocsTally {
  total: number
  /** 지금 형식의 갈래 모두(0 인 것도). 화면의 차례 */
  kinds: Array<{ key: v1.DocKindKey; label: string; count: number }>
  none: number
  other: number
  /** 아직 읽지 않은 문서와 명세 후보, 확실하지만 아직 나누지 않은 문서 */
  reading: number
  /** 단서 묶음(확실 → 아마)과 LLM 의 제안 묶음. 자르지 않은 것입니다 */
  groups: DocBundle[]
  /** 단서도 제안도 없는 문서 */
  rest: ProjectDoc[]
  /** rest 를 폴더로 묶은 것. 하나뿐인 폴더는 묶지 않습니다. 자르지 않은 것입니다 */
  folders: DocBundle[]
  /** rest 가운데 LLM 에 물을 수 있고 아직 묻지 않은 것. 자료 번호의 차례 */
  askable: ProjectDoc[]
  /** 알아서 나눈 것: 그대로인 수, 되돌린 수, 그대로인 것 가운데 마지막으로 나눈 때 */
  auto: { count: number; undone: number; lastAt: string | null }
  empty: v1.OverviewDocs['empty']
}

const WORDS_MAX = 4
const CONFIDENCE_RANK = { sure: 0, likely: 1, ask: 2 } as const

/** 갈래마다의 수와 묶음. needsApi 는 이 프로젝트의 코드가 등록한 API 주소가 있고 apis-none 줄이 없을 때만 참으로 줍니다(빈 API 명세를 말해도 되는 때) */
export function tallyDocs(read: ProjectDocs, options: { needsApi?: boolean } = {}): DocsTally {
  const { space, docs } = read
  const counts = new Map<string, number>()
  const groups = new Map<string, DocBundle>()
  const folders = new Map<string, DocBundle>()
  const rest: ProjectDoc[] = []
  let reading = read.unreadSpecs
  let none = 0
  let undone = 0
  let kept = 0
  let lastAt: number | null = null
  const put = (into: Map<string, DocBundle>, bundle: Omit<DocBundle, 'docs' | 'words'>, doc: ProjectDoc): void => {
    const have = into.get(bundle.key)
    if (have === undefined) into.set(bundle.key, { ...bundle, words: [], docs: [doc] })
    else have.docs.push(doc)
  }

  for (const doc of docs) {
    if (doc.auto?.state === 'undone') undone += 1
    if (doc.auto?.state === 'kept') {
      kept += 1
      lastAt = Math.max(lastAt ?? 0, doc.auto.at)
    }
    if (doc.unread || doc.ready) reading += 1
    if (doc.kind !== null) {
      counts.set(doc.kind, (counts.get(doc.kind) ?? 0) + 1)
      continue
    }
    none += 1
    // 읽는 중인 것은 단서가 더 나올 수 있어 묶음에도 '단서 없음'에도 올리지 않습니다.
    if (doc.unread || doc.ready) continue
    if (doc.suggestion !== null) {
      const { kind, clue, sure } = doc.suggestion
      const confidence = sure ? 'sure' : 'likely'
      put(groups, { key: `clue:${confidence}:${clue}:${kind}`, source: 'clue', kind, clue, confidence, place: null }, doc)
    } else if (doc.proposal !== null) put(groups, { key: `llm:${doc.proposal}`, source: 'llm', kind: doc.proposal, clue: 'llm', confidence: 'ask', place: null }, doc)
    else {
      rest.push(doc)
      const where = createHash('sha256').update(`${doc.sourceId}\n${doc.path.slice(0, doc.path.length - doc.fileName.length)}`).digest('hex').slice(0, 16)
      put(folders, { key: `folder:${where}`, source: 'folder', kind: null, clue: null, confidence: 'ask', place: doc.place }, doc)
    }
  }

  const bySize = (a: DocBundle, b: DocBundle): number => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || b.docs.length - a.docs.length || (a.key < b.key ? -1 : 1)
  const bundles = [...groups.values()].sort(bySize)
  for (const bundle of bundles) {
    const words = new Map<string, number>()
    for (const doc of bundle.docs) for (const word of doc.suggestion?.words ?? []) words.set(word, (words.get(word) ?? 0) + 1)
    bundle.words = [...words].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, WORDS_MAX).map(([word]) => word)
  }

  const empty: DocsTally['empty'] = []
  if (docs.length > 0 && reading === 0) {
    const unsortedLeft = docs.some((doc) => doc.kind === null && !doc.vanished)
    for (const kind of space.kinds) {
      if (!kind.required || kind.notNeeded || (kind.key === 'api' && options.needsApi !== true)) continue
      const mine = docs.filter((doc) => doc.kind === kind.key)
      if (mine.some((doc) => !doc.vanished)) continue
      // 사라진 문서만 든 묶음은 답해도 갈래가 차지 않습니다.
      const waitingDocs = bundles.filter((bundle) => bundle.kind === kind.key).flatMap((bundle) => bundle.docs)
      const waiting = waitingDocs.some((doc) => !doc.vanished) ? waitingDocs.length : 0
      empty.push({ kind: kind.key, label: kind.label, why: waiting > 0 ? 'waiting' : mine.length > 0 ? 'gone' : unsortedLeft ? 'unsorted' : 'none', waiting, unsorted: unsortedLeft ? none : 0 })
    }
  }

  return {
    total: docs.length,
    kinds: space.kinds.map((kind) => ({ key: kind.key, label: kind.label, count: counts.get(kind.key) ?? 0 })),
    none,
    other: counts.get(v1.DOC_KIND_OTHER) ?? 0,
    reading,
    groups: bundles,
    rest,
    folders: [...folders.values()].filter((bundle) => bundle.docs.length > 1).sort(bySize),
    askable: rest.filter((doc) => doc.bodyVisible && !doc.vanished && !doc.asked && !isClueless(doc.fileName)).sort((a, b) => (a.itemId < b.itemId ? -1 : 1)),
    auto: { count: kept, undone, lastAt: lastAt === null ? null : new Date(lastAt).toISOString() },
    empty,
  }
}

/** 응답의 groups: 단서 · 제안 묶음 20개, 그 뒤에 폴더 묶음 20개까지 */
export function docGroupsOf(tally: Pick<DocsTally, 'groups' | 'folders'>): v1.DocGroup[] {
  return [...tally.groups.slice(0, v1.DOC_LIMITS.groups), ...tally.folders.slice(0, v1.DOC_LIMITS.folders)].map(({ docs, ...bundle }) => ({
    ...bundle,
    count: docs.length,
    itemIds: docs.slice(0, v1.DOC_LIMITS.items).map((doc) => doc.itemId),
    samples: [...new Set(docs.map((doc) => doc.fileName))].slice(0, v1.DOC_LIMITS.samples),
  }))
}
