/**
 * 적힌 이름과 찾아 둔 코드의 자리로 이음의 까닭을 정합니다(순수 함수).
 * 틀린 자리를 읽히느니 적지 않습니다. 확실(SURE_WHY)은 가리키는 자리가 하나로 정해질 때만 붙입니다.
 */
import type { ItemId } from '@ragdb/contract'
import { toPathKey } from '@ragdb/core'
import { baseOf } from '../../drift/code-text.ts'
import { isOrdinaryFile } from '../../drift/known.ts'
import type { Mention } from '../../drift/mentions.ts'
import { isGenericPart, matchRoute, partsOf } from '../../drift/routes.ts'
import type { LinkWhy } from './types.ts'

/** 자리를 모두 적는 윗선. 넘으면 적지 않습니다 */
export const PLACES_MAX = 5

export interface CodeFile {
  itemId: ItemId
  sourceId: string
  repoId: string | null
  /** 수집 경로에서 본 경로의 열쇠(toPathKey) */
  key: string
  path: string
  kind: string
  sha256: string
}
export interface CodeRepo {
  id: string
  /** 폴더 이름의 열쇠 */
  name: string
  label: string
  /** 수집 경로에서 본 뿌리의 열쇠. 뿌리가 저장소면 '' */
  root: string
  older: boolean
}
export interface DocPlace {
  itemId: ItemId
  sourceId: string
  repoId: string | null
  key: string
}
/** 등록한 주소 하나. methods 가 비면 모름 */
export interface RouteRow {
  file: CodeFile
  key: string
  parts: readonly string[]
  methods: readonly string[]
}
/** 이름의 정의가 있는 파일. line 은 정의가 하나일 때만 */
export interface DefinedIn {
  file: CodeFile
  line: number | null
}
export interface Judged<T> {
  why: LinkWhy
  at: T[]
}

const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures?|testing|testkit)\/|[._-](?:test|spec|cy)\.\w+$|(?:^|\/)(?:test_|conftest)[^/]*$/i
/** 가짜 서버의 폴더 */
const MOCK_PATH = /(?:^|\/)(?:mocks?|__mocks__|fakes?|stubs?|fixtures?)\//i
const MOCK_WORDS = /(?<![a-z0-9])(?:mocks?|msw|fixtures?)(?![a-z0-9])|가짜 ?(?:서버|데이터|응답|자료)|모의 ?서버/i
const TEST_CLASS = /[a-z0-9]Tests?\.(?:java|kt|cs)$/
const SIDE_PATH = /(?:^|\/)(?:test[-_]?data|mocks?|__mocks__|samples?|examples?|deploy|deployments?|checks?)\//i

export const isTestFile = (file: Pick<CodeFile, 'path' | 'kind'>): boolean => file.kind === 'code/test' || TEST_PATH.test(file.path) || TEST_CLASS.test(file.path)
/** 이름만 보고 이 파일이라 하기 어려운 것 */
const isDoubtful = (file: CodeFile): boolean => isOrdinaryFile(baseOf(file.path)) || isTestFile(file) || SIDE_PATH.test(file.path)

/** 문서의 경로 · 제목의 길 · 줄이 가짜 서버를 말하나 */
export const tellsMock = (text: string): boolean => MOCK_WORDS.test(text)

/** 우연히 겹치기 어려운 이름: 6자 이상이고 두 낱말 넘게 이은 것 */
export const isDistinctName = (name: string): boolean => name.length >= 6 && (/[a-z0-9][A-Z]/.test(name) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(name))

const isAway = (doc: DocPlace, file: CodeFile): boolean => doc.repoId !== null && file.repoId !== doc.repoId

/** 저장소 안의 문서는 자기 저장소에서 찾고, 거기 없을 때만 밖에서 찾습니다 */
function nearFirst<T>(doc: DocPlace, rows: readonly T[], fileOf: (row: T) => CodeFile, find: (rows: readonly T[]) => T[]): T[] {
  if (doc.repoId === null) return find(rows)
  const own = find(rows.filter((row) => !isAway(doc, fileOf(row))))
  return own.length > 0 ? own : find(rows.filter((row) => isAway(doc, fileOf(row))))
}

// ───────────────────────────── 파일 ─────────────────────────────

function resolveFrom(dir: string, path: string): string | null {
  const out = dir === '' ? [] : dir.split('/')
  for (const part of path.split('/')) {
    if (part === '..') {
      if (out.length === 0) return null
      out.pop()
    } else if (part !== '.' && part !== '') out.push(part)
  }
  return out.join('/')
}

const folderOf = (key: string): string => key.slice(0, Math.max(0, key.lastIndexOf('/')))
const inRepo = (file: CodeFile, repo: CodeRepo): string | null => (repo.root === '' ? file.key : file.key.startsWith(`${repo.root}/`) ? file.key.slice(repo.root.length + 1) : null)

/** 적힌 경로가 이 파일을 그대로 가리키나: 문서의 폴더에서, 또는 저장소의 뿌리에서 */
function pointsAt(doc: DocPlace, raw: string, file: CodeFile, repos: readonly CodeRepo[]): boolean {
  if (file.sourceId === doc.sourceId && resolveFrom(folderOf(doc.key), raw) === file.key) return true
  // './' 와 '../' 로 적은 것은 문서의 폴더에서만 풉니다.
  const repo = repos.find((one) => one.id === file.repoId)
  if (/^\.{1,2}\//.test(raw) || repo === undefined) return false
  const inside = inRepo(file, repo)
  if (doc.repoId !== null) return doc.repoId === repo.id && inside === raw
  if (repos.length === 1 && inside === raw) return true
  const cut = raw.indexOf('/')
  return raw.slice(0, cut) === repo.name && inside === raw.slice(cut + 1) && repos.filter((one) => one.name === repo.name).length === 1
}

/** files 에는 이름이 같은 코드 파일이 모두 들어 있어야 합니다 */
export function judgeFile(doc: DocPlace, one: Pick<Mention, 'name' | 'key'>, files: readonly CodeFile[], repos: readonly CodeRepo[]): Judged<CodeFile> | null {
  if (one.key.endsWith('/')) return null
  const raw = one.name.replace(/\\/g, '/').normalize('NFC').toLowerCase()
  const key = toPathKey(one.key)
  const base = baseOf(key)
  const same = files.filter((file) => baseOf(file.key) === base && file.itemId !== doc.itemId)

  if (!raw.includes('/')) {
    const at = nearFirst(doc, same, (file) => file, (rows) => [...rows])
    const first = at[0]
    if (first === undefined || at.length > PLACES_MAX) return null
    if (at.length > 1) return isOrdinaryFile(base) ? null : { why: 'many', at }
    if (isAway(doc, first)) return isDoubtful(first) ? null : { why: 'other-repo', at }
    return { why: isDoubtful(first) ? 'name-only' : 'file-name', at }
  }

  let exact = false
  const at = nearFirst(doc, same, (file) => file, (rows) => {
    const found = rows.filter((file) => pointsAt(doc, raw, file, repos))
    exact = found.length > 0
    return exact ? found : rows.filter((file) => file.key === key || file.key.endsWith(`/${key}`))
  })
  const first = at[0]
  if (first === undefined || at.length > PLACES_MAX || (!exact && !key.includes('/') && isOrdinaryFile(base))) return null
  if (at.length > 1) return { why: 'many', at }
  return { why: isAway(doc, first) ? 'other-repo' : exact ? 'path' : 'path-end', at }
}

// ───────────────────────────── 주소 ─────────────────────────────

export const methodOf = (name: string): string | null => /^([A-Z]+) /.exec(name)?.[1] ?? null
export const takesMethod = (row: Pick<RouteRow, 'methods'>, method: string | null): boolean => method === null || row.methods.length === 0 || row.methods.includes(method)

/** same: 같은 주소(어디에나 있는 머리 /api · /v1 만 다를 수 있음) · end: 앞머리를 다른 곳에서 붙이는 것으로 보임 */
function matchOf(parts: readonly string[], row: RouteRow, prefixes: ReadonlyArray<readonly string[]>): 'same' | 'end' | null {
  if (!row.parts.some((part) => part !== ':' && !isGenericPart(part))) return null
  if (matchRoute(parts, row.parts, []) === 'exact') return 'same'
  const extra = parts.slice(0, Math.max(0, parts.length - row.parts.length))
  if (matchRoute(parts, row.parts, prefixes) === 'exact') return extra.length > 0 && extra.every(isGenericPart) ? 'same' : 'end'
  return extra.length > 0 && extra.every(isGenericPart) && matchRoute(parts.slice(extra.length), row.parts, []) === 'exact' ? 'end' : null
}

/**
 * rows 는 볼 수 있는 등록 모두. here 는 같은 절에서 확실로 이은 파일.
 * at 에는 파일마다 한 줄이고, 한 파일에 맞는 등록이 둘 이상이면 methods 를 비웁니다(줄을 정할 수 없음).
 * mocked: 가짜 서버를 말하는 글. 가짜 서버의 등록은 꼴이 여러 가지라 못 알아보고 진짜 서버의 것 하나만 보일 수 있습니다.
 */
export function judgeApi(doc: DocPlace, one: Pick<Mention, 'name' | 'key'>, rows: readonly RouteRow[], prefixesOf: (repoId: string | null) => ReadonlyArray<readonly string[]>, here: ReadonlySet<ItemId>, mocked = false): Judged<RouteRow> | null {
  const parts = partsOf(one.key)
  const method = methodOf(one.name)
  const graded = rows.filter((row) => takesMethod(row, method)).map((row) => ({ row, how: matchOf(parts, row, prefixesOf(row.file.repoId)) }))
  const found = nearFirst(doc, graded, ({ row }) => row.file, (some) => {
    const same = some.filter((had) => had.how === 'same')
    return same.length > 0 ? same : some.filter((had) => had.how === 'end')
  })
  const byFile = new Map<ItemId, RouteRow>()
  for (const { row } of found) byFile.set(row.file.itemId, byFile.has(row.file.itemId) ? { ...row, methods: [] } : row)
  const at = [...byFile.values()]
  const first = at[0]
  if (first === undefined || at.length > PLACES_MAX) return null
  // 저장소 밖 문서의 짧은 주소는 바깥 서비스의 것일 수 있습니다.
  if (doc.repoId === null && !one.name.toLowerCase().includes('/api/') && !at.some((row) => here.has(row.file.itemId))) return null
  if (at.length > 1) return { why: 'many', at }
  if (isAway(doc, first.file)) return { why: 'other-repo', at }
  return { why: found[0]?.how === 'end' ? 'path-end' : method === null || (mocked && !MOCK_PATH.test(first.file.path)) ? 'name-only' : 'api', at }
}

// ───────────────────────────── 이름 ─────────────────────────────

/** here: 같은 절에서 확실로 이은 파일 가운데 정의가 있는 것. maybe: 같은 절에서 아마로 이은 파일 가운데 정의가 있는 것 */
export function judgeHere(here: readonly DefinedIn[], maybe: readonly DefinedIn[] = []): Judged<DefinedIn> | null {
  const at = [...here, ...maybe]
  if (here.length === 0 || at.length > PLACES_MAX) return null
  return { why: at.length === 1 ? 'name-in-file' : 'many', at }
}

/** found: 같은 절의 파일에서 찾지 못한 이름의 정의가 있는 파일 모두 */
export function judgeName(doc: DocPlace, name: string, found: readonly DefinedIn[]): Judged<DefinedIn> | null {
  if (!isDistinctName(name)) return null
  const at = nearFirst(doc, found.filter((one) => !isTestFile(one.file)), (one) => one.file, (rows) => [...rows])
  const first = at[0]
  if (first === undefined || at.length > PLACES_MAX) return null
  return { why: at.length > 1 ? 'many' : isAway(doc, first.file) ? 'other-repo' : 'name-only', at }
}

/** 'LoanService.cancelLoan' 처럼 클래스와 함께 적은 이름이면 그 클래스. 소문자로 시작하는 앞의 말은 변수일 수 있어 보지 않습니다 */
export function ownerOf(line: string, name: string): string | null {
  for (const chain of line.slice(0, 2000).matchAll(/(?<![\w$])[A-Za-z_$][\w$]*(?:(?:\.|#|::)[A-Za-z_$][\w$]*)+/g)) {
    const parts = chain[0].split(/\.|#|::/)
    const owner = parts[parts.indexOf(name, 1) - 1]
    if (parts.indexOf(name, 1) > 0 && owner !== undefined && /^[A-Z]/.test(owner) && /[a-z]/.test(owner)) return owner
  }
  return null
}
