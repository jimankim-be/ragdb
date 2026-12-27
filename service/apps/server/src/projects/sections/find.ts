/**
 * 이음의 후보를 장부에서 찾습니다. 읽기만 합니다.
 * 모든 질의는 bodyVisibleItems 에서 시작하고 이 프로젝트의, 원본에 있는 자료만 봅니다. 찾은 것은 기억하지 않으므로 격리나 프로젝트의 이음이 바뀌면 바로 달라집니다.
 * 기억하는 것은 코드의 내용에서만 나오는 것(sha + 경로 → 정의와 주소의 줄)뿐입니다.
 */
import type { ItemId } from '@ragdb/contract'
import { toPathKey, type Extractor, type Scope } from '@ragdb/core'
import { bodyVisibleItems, num, numOrNull, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { repoLabels } from '../../classify/contents.ts'
import { withoutComments } from '../../drift/code-text.ts'
import { DOC_EXTENSIONS, DOC_KINDS } from '../../drift/drift.ts'
import { apiKey, DRIFT_SCAN_VERSION, extractCodeNames } from '../../drift/names.ts'
import { extractRoutes, partsOf, PREFIX_KEY, storedRoute } from '../../drift/routes.ts'
import { olderCopies, remoteKeyOf } from '../repo-links.ts'
import type { CodeFile, CodeRepo, RouteRow } from './rules.ts'
import type { DocRef, SectionDeps } from './types.ts'

type Db = Store['db']

const CODE_KINDS = ['code/code', 'code/config', 'code/test'] as const
/** 시험 폴더에 있어 코드로 분류된 문서 */
export const DOC_FILE = /\.(?:md|markdown|mdx|rst|adoc|pdf|docx?|hwpx?|pptx?|xls[xm]?)$/i
const CHUNK = 300
/** 같은 이름의 후보 파일이 이보다 많으면 열어 보지 않고 적지 않습니다 */
export const CANDIDATES_MAX = 20
const TEXT_MAX_CHARS = 2 * 1024 * 1024
const LINE_MAX = 500
/** 이름이 이보다 많은 줄에 나오면 정의의 줄을 정하지 않습니다 */
const WORD_LINES_MAX = 300
const MEMO_MAX = 5000

/** 사람이 만든 프로젝트의 범위인가. 기본 프로젝트와 전체에는 이음이 없습니다 */
export async function isMadeProject(db: Db, scope: Scope): Promise<boolean> {
  if (scope.projectId === null) return false
  const row = await db.selectFrom('project').select('is_default').where('id', '=', scope.projectId).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
  return row !== undefined && num(row.is_default) === 0
}

/** 이 프로젝트의 코드 파일(지금 판) */
const codeItems = (db: Db, scope: Scope) =>
  bodyVisibleItems(db, scope)
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
    .where('i.vanished_at', 'is', null)
    .where('i.key_kind', '=', 'path')
    .where('i.kind', 'in', CODE_KINDS)

const FILE_COLUMNS = ['i.id', 'i.source_id', 'i.repo_id', 'i.display_path', 'i.kind', 'r.sha256'] as const
interface FileColumns {
  id: ItemId
  source_id: string
  repo_id: string | null
  display_path: string
  kind: string
  sha256: string
}
const fileOf = (row: FileColumns): CodeFile => ({ itemId: row.id, sourceId: row.source_id, repoId: row.repo_id, key: toPathKey(row.display_path), path: row.display_path, kind: row.kind, sha256: row.sha256 })

/** 이 프로젝트에 볼 수 있는 자료가 있는 저장소. 이름표는 화면의 것과 같게, 받아 둔 저장소 모두에서 짓습니다 */
export async function projectRepos(db: Db, scope: Scope): Promise<CodeRepo[]> {
  const inRepo = (within: Scope) => bodyVisibleItems(db, within).select('i.id').where(sql<boolean>`i.repo_id = g.id`).where('i.vanished_at', 'is', null)
  const rows = await db
    .selectFrom('git_repo as g')
    .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
    .select(['g.id', 'g.name', 'g.rel_root', 'g.remote_url', 'g.last_commit_at', 's.name as source_name', (eb) => eb.exists(inRepo(scope)).as('linked')])
    .where('g.workspace_id', '=', scope.workspaceId)
    .where((eb) => eb.exists(inRepo({ ...scope, projectId: null })))
    .execute()
  const labels = repoLabels(rows.map((row) => ({ id: row.id, name: row.name, sourceName: row.source_name, relRoot: row.rel_root })))
  const linked = rows.filter((row) => num(row.linked as unknown as number) === 1)
  const older = olderCopies(linked.map((row) => ({ id: row.id, label: '', name: row.name, location: '', remoteUrl: row.remote_url, remoteKey: remoteKeyOf(row.remote_url), lastCommitAt: numOrNull(row.last_commit_at), files: 0, linked: true })))
  return linked.map((row) => ({ id: row.id, name: toPathKey(row.name), label: labels.get(row.id) ?? row.name, root: toPathKey(row.rel_root).replace(/^\.$/, ''), older: older.has(row.id) }))
}

async function filesNamed(db: Db, scope: Scope, bases: Iterable<string>): Promise<CodeFile[]> {
  const names = [...new Set([...bases].flatMap((base) => [base.normalize('NFC'), base.normalize('NFD')]))]
  const out = new Map<ItemId, CodeFile>()
  for (let at = 0; at < names.length; at += CHUNK) {
    const rows = await codeItems(db, scope).select(FILE_COLUMNS).where(sql<string>`lower(i.file_name)`, 'in', names.slice(at, at + CHUNK)).execute()
    for (const row of rows) if (!DOC_FILE.test(row.display_path)) out.set(row.id, fileOf(row))
  }
  return [...out.values()]
}

export async function codeFile(db: Db, scope: Scope, itemId: ItemId): Promise<CodeFile | null> {
  const row = await codeItems(db, scope).select(FILE_COLUMNS).where('i.id', '=', itemId).executeTakeFirst()
  return row === undefined || DOC_FILE.test(row.display_path) ? null : fileOf(row)
}

export interface NamedIn {
  file: CodeFile
  /** 색인만으로 정의임을 아는가. 상수로 적힌 것은 칸 이름일 수 있고, 앞의 판에서 뽑은 것은 줄이 다를 수 있어 코드를 열어 봅니다 */
  known: boolean
  /** known 이고 정의가 한 줄일 때 */
  line: number | null
}

const NAME_KINDS = ['function', 'class', 'table', 'const'] as const
const NAMES_CHUNK = 100
const NAME_ROWS_MAX = 4000

/** 대소문자까지 같은 이름이 있는 파일. 이름마다 한 번씩 묻지 않고 모아서 묻습니다. 어디에나 있는 이름은 null */
export async function filesDefining(db: Db, scope: Scope, names: readonly string[]): Promise<Map<string, NamedIn[] | null>> {
  const out = new Map<string, NamedIn[] | null>()
  const read = async (part: readonly string[]): Promise<void> => {
    const rows = await codeItems(db, scope)
      .innerJoin('code_name as c', (join) => join.onRef('c.item_id', '=', 'i.id').onRef('c.workspace_id', '=', 'i.workspace_id'))
      .select([...FILE_COLUMNS, 'c.name', 'c.kind as name_kind', 'c.line', (eb) => eb('c.revision_id', '=', eb.ref('i.current_revision_id')).as('current')])
      .where('c.workspace_id', '=', scope.workspaceId)
      .where('c.name_key', 'in', [...new Set(part.map((name) => name.toLowerCase()))])
      .where('c.name', 'in', part)
      .where('c.kind', 'in', NAME_KINDS)
      .where('c.gone_at', 'is', null)
      .limit(NAME_ROWS_MAX)
      .execute()
    if (rows.length === NAME_ROWS_MAX) {
      if (part.length === 1) out.set(part[0] as string, null)
      else for (const half of [part.slice(0, part.length >> 1), part.slice(part.length >> 1)]) await read(half)
      return
    }
    const byName = new Map(part.map((name) => [name, new Map<ItemId, NamedIn>()]))
    for (const row of rows) {
      const files = byName.get(row.name) as Map<ItemId, NamedIn>
      const have = files.get(row.id)
      const known = row.name_kind !== 'const' && num(row.current as unknown as number) === 1
      if (have === undefined) files.set(row.id, { file: fileOf(row), known, line: known ? num(row.line) : null })
      else if (known) files.set(row.id, { ...have, known, line: have.known ? null : num(row.line) })
    }
    for (const [name, files] of byName) out.set(name, [...files.values()])
  }
  const all = [...new Set(names)]
  for (let at = 0; at < all.length; at += NAMES_CHUNK) await read(all.slice(at, at + NAMES_CHUNK))
  return out
}

interface RouteName {
  itemId: ItemId
  key: string
  parts: readonly string[]
  /** 등록한 주소의 메서드. 앞머리면 null */
  methods: readonly string[] | null
}
export interface Routes {
  /** 마지막 마디로 보아 이 주소(열쇠)와 맞을 수 있는 등록 */
  rowsFor(key: string): readonly RouteRow[]
  prefixesOf(repoId: string | null): ReadonlyArray<readonly string[]>
}

/** 등록한 주소와 앞머리의 이름. 어느 자료의 것이든 뽑으므로 그대로 내지 않고, 자료를 codeItems 로 다시 고릅니다 */
async function routeNames(db: Db, scope: Scope): Promise<RouteName[]> {
  const out: RouteName[] = []
  for (const [kind, from, to] of [['api', '/', '0'], ['config', PREFIX_KEY, `${PREFIX_KEY.slice(0, -1)};`]] as const) {
    const rows = await db.selectFrom('code_name').select(['item_id', 'name', 'name_key']).where('workspace_id', '=', scope.workspaceId).where('kind', '=', kind).where('name_key', '>=', from).where('name_key', '<', to).where('gone_at', 'is', null).execute()
    for (const row of rows) {
      if (kind === 'config') out.push({ itemId: row.item_id, key: row.name_key, parts: partsOf(row.name_key.slice(PREFIX_KEY.length)), methods: null })
      else {
        const { parts, methods } = storedRoute(row.name, row.name_key)
        if (methods !== null) out.push({ itemId: row.item_id, key: row.name_key, parts, methods })
      }
    }
  }
  return out
}

export interface Finder {
  /** 파일 이름(소문자)이 bases 에 드는 코드 파일 */
  files(bases: ReadonlySet<string>): Promise<CodeFile[]>
  /** 문서에 적힌 주소(열쇠)들과 맞을 수 있는, 이 프로젝트의 등록 */
  routes(keys: readonly string[]): Promise<Routes>
}

/** 한 번의 읽기 동안 씁니다. 문서 여럿을 볼 때 같은 질의를 되풀이하지 않습니다 */
export function createFinder(db: Db, scope: Scope): Finder {
  const files = new Map<string, Promise<CodeFile[]>>()
  let names: Promise<RouteName[]> | null = null
  return {
    files(bases) {
      const key = [...bases].sort().join('\n')
      const made = files.get(key) ?? (bases.size === 0 ? Promise.resolve([]) : filesNamed(db, scope, bases))
      files.set(key, made)
      return made
    },
    async routes(keys) {
      const lasts = new Set([':', ...keys.map((key) => partsOf(key).at(-1))])
      const near = (await (names ??= routeNames(db, scope))).filter((one) => one.methods === null || lasts.has(one.parts.at(-1)))
      const ids = [...new Set(near.map((one) => one.itemId))]
      const seen = new Map<ItemId, CodeFile>()
      for (let at = 0; at < ids.length; at += CHUNK) for (const row of await codeItems(db, scope).select(FILE_COLUMNS).where('i.id', 'in', ids.slice(at, at + CHUNK)).execute()) seen.set(row.id, fileOf(row))
      // 주소마다 등록을 모두 훑지 않게 마지막 마디로 묶어 둡니다.
      const rows = new Map<string | undefined, RouteRow[]>()
      const prefixes = new Map<string | null, Array<readonly string[]>>()
      for (const { itemId, key, parts, methods } of near) {
        const file = seen.get(itemId)
        if (file === undefined) continue
        if (methods !== null) {
          const last = parts.at(-1)
          const had = rows.get(last)
          if (had === undefined) rows.set(last, [{ file, key, parts, methods }])
          else had.push({ file, key, parts, methods })
        } else prefixes.set(file.repoId, [...(prefixes.get(file.repoId) ?? []), parts])
      }
      const rowsFor = (key: string): readonly RouteRow[] => {
        const last = partsOf(key).at(-1)
        return [...(rows.get(last) ?? []), ...(last === ':' ? [] : (rows.get(':') ?? []))]
      }
      return { rowsFor, prefixesOf: (repoId) => prefixes.get(repoId) ?? [] }
    },
  }
}

/** 이 코드 파일을 가리킨다고 어긋남이 적어 둔 문서. 첫 자리 하나만 적혀 있어 빠진 문서가 있을 수 있습니다 */
export async function docsNaming(deps: Pick<SectionDeps, 'store' | 'extractor'>, scope: Scope, itemId: ItemId, max: number): Promise<DocRef[]> {
  const db = deps.store.db
  const rows = await bodyVisibleItems(db, scope)
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.display_path', 'i.extension', 'i.source_id', 'i.repo_id', 'r.id as revision_id', 'r.sha256'])
    .where('i.vanished_at', 'is', null)
    .where('i.kind', 'in', DOC_KINDS)
    .where('i.extension', 'in', DOC_EXTENSIONS)
    .where('i.id', 'in', db.selectFrom('doc_mention').select('item_id').where('workspace_id', '=', scope.workspaceId).where('ref_item_id', '=', itemId))
    .orderBy('i.display_path')
    .orderBy('i.id')
    .limit(max)
    .execute()
  const out: DocRef[] = []
  for (const row of rows) {
    const read = await deps.extractor.readText(scope, row.sha256)
    if (read.status === 'ok') out.push({ itemId: row.id, revisionId: row.revision_id, path: row.display_path, extension: row.extension, sourceId: row.source_id, repoId: row.repo_id, text: read.value.text })
  }
  return out
}

/**
 * 이음에 빠진 것이 있을 수 있나: 아직 받지 않았거나 읽지 않았거나 이름을 뽑지 않은 코드가 있거나, 이 문서를 아직 견주지 않았음.
 * drift 의 pending 은 프로젝트의 모든 문서까지 세어 자료 1만 건에서 0.1초가 넘으므로, 읽을 때마다는 이것만 봅니다.
 */
export async function isUnsettled(db: Db, scope: Scope, docId: ItemId): Promise<boolean> {
  const unscanned = (within: Scope, role: 'code' | 'resolve') =>
    bodyVisibleItems(db, within)
      .leftJoin('drift_scan as ds', (join) => join.onRef('ds.item_id', '=', 'i.id').onRef('ds.workspace_id', '=', 'i.workspace_id').on('ds.role', '=', role))
      .select('i.id')
      .where((eb) => eb.or([eb('ds.item_id', 'is', null), eb('ds.revision_id', '!=', eb.ref('i.current_revision_id')), eb('ds.version', '!=', DRIFT_SCAN_VERSION)]))
  if ((await unscanned(scope, 'resolve').where('i.id', '=', docId).executeTakeFirst()) !== undefined) return true
  const working = db.selectFrom('job as j').where('j.workspace_id', '=', scope.workspaceId).where('j.status', 'in', ['queued', 'leased'])
  // 받는 중이면 이 문서가 말하는 코드가 아직 자료로도 없을 수 있습니다.
  const receiving = await working
    .innerJoin('batch as b', (join) => join.onRef('b.id', '=', 'j.batch_id').onRef('b.workspace_id', '=', 'j.workspace_id'))
    .select('j.id')
    .where('j.kind', '=', 'receive_files')
    .where((eb) => eb.exists(bodyVisibleItems(db, scope).select('i.id').where(sql<boolean>`i.source_id = b.source_id`)))
    .limit(1)
    .executeTakeFirst()
  if (receiving !== undefined) return true
  const reading = (await working.select('j.id').where('j.kind', '=', 'extract_blob').limit(1).executeTakeFirst()) !== undefined
  // 대개 하나도 없습니다. 자료마다 프로젝트에 이었는지부터 보면 다섯 배 느려, 작업 공간에서 먼저 고르고 남은 것만 이 프로젝트의 것인지 봅니다.
  const waiting = await unscanned({ ...scope, projectId: null }, 'code').where('i.vanished_at', 'is', null).where('i.kind', 'in', CODE_KINDS).execute()
  for (let at = 0; at < waiting.length; at += CHUNK) {
    const row = await codeItems(db, scope)
      .select('i.id')
      .where('i.id', 'in', waiting.slice(at, at + CHUNK).map((one) => one.id))
      .where((eb) => {
        // '+' 는 상태의 색인을 고르지 못하게 합니다(drift.ts 의 needing 과 같음).
        const text = eb.selectFrom('derivation as d').select('d.id').where('d.workspace_id', '=', scope.workspaceId).where('d.kind', '=', 'text').whereRef('d.input_key', '=', 'r.sha256')
        const read = eb.exists(text.where(sql`+d.status`, '=', 'done').where(sql`+d.output_path`, 'is not', null))
        // 읽지 못했거나 읽지 않기로 한 파일은 기다려도 이름이 나오지 않습니다. 끝난 줄이 없는 것은 읽는 일이 남아 있을 때만 기다립니다.
        return reading ? eb.or([read, eb.not(eb.exists(text.where(sql`+d.status`, 'in', ['done', 'failed', 'unrecoverable'])))]) : read
      })
      .limit(1)
      .executeTakeFirst()
    if (row !== undefined) return true
  }
  return false
}

// ───────────────────────────── 코드의 글 ─────────────────────────────

/** 정의가 없으면 count 0. line 은 정의가 하나일 때만 */
interface Defined {
  count: number
  line: number | null
}
export interface RouteAt {
  key: string
  methods: readonly string[]
  line: number
}

const definedMemo = new Map<string, Defined>()
const routesMemo = new Map<string, readonly RouteAt[]>()
function keep<T>(memo: Map<string, T>, key: string, value: T, max: number): T {
  if (memo.size >= max) memo.delete(memo.keys().next().value as string)
  memo.set(key, value)
  return value
}

const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\w$]/.test(char)
function hasWord(line: string, name: string): boolean {
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + 1)) if (!isWordChar(line[at - 1]) && !isWordChar(line[at + name.length])) return true
  return false
}
const UPPER = /^[A-Z][A-Z0-9_]*$/
/** 정의의 줄인가. 칸 이름과 속성도 const 로 뽑히므로, 내보낸 이름과 대문자 상수만 정의로 봅니다 */
function definesOn(path: string, line: string, name: string): boolean {
  for (const one of extractCodeNames(path, line)) {
    if (one.name !== name) continue
    if (one.kind === 'function' || one.kind === 'class' || one.kind === 'table') return true
    if (one.kind === 'const' && (/\bexport\s+(?:const|let|var)\s/.test(line) || (UPPER.test(name) && /\b(?:const|let|var|val|final)\s|^[A-Z]/.test(line)))) return true
  }
  return false
}

export interface CodeReader {
  /** 이 파일의 지금 글에서 이름의 정의. 읽지 못하면 count 0 */
  defined(file: CodeFile, name: string): Promise<Defined>
  /** 이 파일이 등록한 주소. 같은 주소라도 등록한 줄마다 하나씩 */
  routes(file: CodeFile): Promise<readonly RouteAt[]>
}

/** 한 번의 읽기 동안 씁니다 */
export function createCodeReader(extractor: Pick<Extractor, 'readText'>, scope: Scope): CodeReader {
  const texts = new Map<string, Promise<string | null>>()
  const textOf = (file: CodeFile): Promise<string | null> => {
    const have = texts.get(file.sha256)
    if (have !== undefined) return have
    const made = extractor.readText(scope, file.sha256).then((read) => (read.status !== 'ok' || read.value.text.length > TEXT_MAX_CHARS ? null : read.value.text.replace(/\r\n?/g, '\n')))
    texts.set(file.sha256, made)
    return made
  }
  const codes = new Map<string, readonly string[]>()
  const codeOf = async (file: CodeFile): Promise<readonly string[] | null> => {
    const key = `${file.sha256}\n${file.path}`
    const have = codes.get(key)
    if (have !== undefined) return have
    const text = await textOf(file)
    if (text === null) return null
    const lines = withoutComments(file.path, text).split('\n')
    codes.set(key, lines)
    return lines
  }
  return {
    async defined(file, name) {
      const key = `${file.sha256}\n${file.path}\n${name}`
      const have = definedMemo.get(key)
      if (have !== undefined) return have
      const lines = await codeOf(file)
      if (lines === null) return { count: 0, line: null }
      let words = 0
      let count = 0
      let first: number | null = null
      for (const [index, line] of lines.entries()) {
        if (line.length > LINE_MAX || !hasWord(line, name)) continue
        words += 1
        if (words > WORD_LINES_MAX) break
        if (!definesOn(file.path, line, name)) continue
        count += 1
        first ??= index + 1
      }
      return keep(definedMemo, key, { count, line: count === 1 && words <= WORD_LINES_MAX ? first : null }, MEMO_MAX)
    },
    async routes(file) {
      const key = `${file.sha256}\n${file.path}`
      const have = routesMemo.get(key)
      if (have !== undefined) return have
      const lines = await codeOf(file)
      if (lines === null) return []
      const found = extractRoutes(file.path, lines).routes.flatMap(({ path, methods, line }) => (methods === null ? [] : [{ key: apiKey(path), methods, line }]))
      return keep(routesMemo, key, found, MEMO_MAX / 10)
    },
  }
}

