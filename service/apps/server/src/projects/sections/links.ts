/**
 * 문서의 절과 코드를 잇습니다. 읽기만 하고, 후보는 bodyVisibleItems 에서 시작합니다. 결과는 기억하지 않습니다.
 *   split.ts 절과 적힌 이름 → find.ts 후보 → rules.ts 확실 · 아마
 */
import type { ItemId } from '@ragdb/contract'
import { toPathKey, type Scope } from '@ragdb/core'
import { baseOf } from '../../drift/code-text.ts'
import { extractMentions, isPastOrPlan, type Mention } from '../../drift/mentions.ts'
import { isKnownName } from '../../drift/known.ts'
import { CANDIDATES_MAX, codeFile, createCodeReader, createFinder, DOC_FILE, docsNaming, filesDefining, isMadeProject, projectRepos, type CodeReader, type Finder, type NamedIn, type Routes } from './find.ts'
import { isDistinctName, judgeApi, judgeFile, judgeHere, judgeName, methodOf, ownerOf, takesMethod, tellsMock, type CodeFile, type CodeRepo, type DefinedIn, type DocPlace } from './rules.ts'
import { isFileRoute } from './definition.ts'
import { cutSections, mentionsIn, type CutSection } from './split.ts'
import { SURE_WHY, type CodePlace, type DocRef, type LinkedSection, type LinkWhy, type Section, type SectionDeps, type SectionLink } from './types.ts'

/** 한 번에 이름으로 찾는 수 */
const NAMES_MAX = 400
const DOCS_MAX = 8

interface Named {
  cut: CutSection
  mentions: Mention[]
  /** 시간이 모자라 이름을 뽑지 못함 */
  skipped?: true
}
const isName = (one: Mention): one is Mention & { kind: 'function' | 'class' } => one.kind === 'function' || one.kind === 'class'
/** 이름 하나만으로 찾아볼 만한가 */
const isSearched = (one: Mention): boolean => isName(one) && isDistinctName(one.name) && !isKnownName(one.kind, one.key)
const sectionOf = ({ title, trail, level, from, to, bodyKey }: CutSection): Section => ({ title, trail, level, from, to, bodyKey })

async function linkSections(deps: SectionDeps, scope: Scope, doc: DocRef, named: readonly Named[], repos: readonly CodeRepo[], finder: Finder, deadline: number): Promise<LinkedSection[]> {
  const db = deps.store.db
  const place: DocPlace = { itemId: doc.itemId, sourceId: doc.sourceId, repoId: doc.repoId, key: toPathKey(doc.path) }
  const all = named.flatMap((one) => one.mentions)
  const bases = new Set(all.filter((one) => one.kind === 'file' && !one.key.endsWith('/')).map((one) => baseOf(toPathKey(one.key))))
  const files = await finder.files(bases)
  const apis = all.filter((one) => one.kind === 'api')
  const routes = apis.length === 0 ? null : await finder.routes(apis.map((one) => one.key))
  const code = createCodeReader(deps.extractor, scope)
  const docLines = doc.text.split(/\r?\n/)
  const repoOf = new Map(repos.map((one) => [one.id, one]))
  const found = new Map<string, Promise<DefinedIn[]>>()
  let candidates: ReturnType<typeof filesDefining> | null = null

  const placesOf = (at: ReadonlyArray<{ file: CodeFile; line: number | null }>): CodePlace[] =>
    at
      .map(({ file, line }) => ({ itemId: file.itemId, repoLabel: repoOf.get(file.repoId ?? '')?.label ?? null, path: file.path, line, olderCopy: repoOf.get(file.repoId ?? '')?.older ?? false }))
      .sort((a, b) => Number(a.olderCopy) - Number(b.olderCopy) || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.itemId < b.itemId ? -1 : 1))
  const linkOf = (one: Mention, kind: SectionLink['kind'], why: LinkWhy, at: ReadonlyArray<{ file: CodeFile; line: number | null }>, isFound = at[0]?.line !== null): SectionLink => {
    return { kind, name: one.name, nameKey: one.key, line: one.line, why, at: placesOf(at), traceable: kind !== 'file' && SURE_WHY.has(why) && isFound }
  }
  const lineOf = (one: Mention): string => docLines[one.line - 1] ?? ''
  /** 문서의 줄 → 그 줄에 적힌 코드 파일의 이름. 뽑아 둔 이름은 절마다 처음 적힌 것뿐이라 줄을 다시 봅니다 */
  const written = new Map<number, string[]>()
  const filesOn = (one: Mention): string[] => {
    const have = written.get(one.line) ?? extractMentions(lineOf(one)).flatMap((had) => (had.kind !== 'file' || had.key.endsWith('/') || DOC_FILE.test(had.key) ? [] : [baseOf(toPathKey(had.key))]))
    written.set(one.line, have)
    return have
  }
  const isLate = (): boolean => deps.clock.now() > deadline

  const out: LinkedSection[] = []
  for (const { cut, mentions, skipped } of named) {
    if (skipped === true || isLate()) {
      out.push({ ...sectionOf(cut), links: [], notes: [], skipped: true })
      continue
    }
    const links: SectionLink[] = []
    let isCut = false
    /** 이 절에서 확실로 이은 파일 */
    const here = new Map<ItemId, CodeFile>()
    /** 이 절에서 아마로 이은 파일 */
    const maybe = new Map<ItemId, CodeFile>()
    for (const one of mentions) {
      if (one.kind !== 'file') continue
      const judged = judgeFile(place, one, files, repos)
      if (judged === null) continue
      const only = judged.at.length === 1 ? (judged.at[0] as CodeFile) : null
      const sure = only !== null && SURE_WHY.has(judged.why)
      // './late.ts' 와 'late.ts' 처럼 같은 파일을 두 번 적은 것은 하나만, 확실한 쪽으로 남깁니다.
      if (!sure) for (const file of judged.at) maybe.set(file.itemId, file)
      const had = only === null ? -1 : links.findIndex((link) => link.at.length === 1 && link.at[0]?.itemId === only.itemId)
      if (had >= 0 && (!sure || SURE_WHY.has((links[had] as SectionLink).why))) continue
      if (had >= 0) links.splice(had, 1)
      if (sure) here.set(only.itemId, only)
      links.push(linkOf(one, 'file', judged.why, judged.at.map((file) => ({ file, line: null }))))
    }
    for (const id of here.keys()) maybe.delete(id)
    for (const one of mentions) {
      if (one.kind === 'file') continue
      if (isLate()) {
        isCut = true
        break
      }
      if (one.kind === 'api' && routes !== null) {
        const link = await linkApi(one, new Set(here.keys()), routes, tellsMock(`${doc.path}\n${cut.trail}\n${lineOf(one)}`))
        if (link !== null) links.push(link)
      } else if (isName(one)) {
        const link = await linkName(one, [...here.values()], [...maybe.values()])
        if (link !== null) links.push(link)
      }
    }
    links.sort((a, b) => a.line - b.line)
    out.push({ ...sectionOf(cut), links, notes: [], ...(isCut ? { skipped: true as const } : {}) })
  }
  return out

  async function linkApi(one: Mention, here: ReadonlySet<ItemId>, { rowsFor, prefixesOf }: Routes, mocked: boolean): Promise<SectionLink | null> {
    const judged = judgeApi(place, one, rowsFor(one.key), prefixesOf, here, mocked)
    if (judged === null) return null
    const at: Array<{ file: CodeFile; line: number | null }> = []
    for (const row of judged.at) {
      // 색인은 앞의 판의 것일 수 있어, 지금 글에서 다시 봅니다.
      const now = (await code.routes(row.file)).filter((route) => route.key === row.key && takesMethod(route, methodOf(one.name)))
      const first = now[0]
      if (first === undefined) return null
      // 메서드마다 줄이 다르면 이 메서드의 줄을 적습니다. 한 줄이 여러 메서드를 등록했거나 등록이 여럿이면 줄을 정하지 않습니다.
      const isOne = row.methods.length > 0 && now.every((route) => route.line === first.line) && first.methods.length === 1
      at.push({ file: row.file, line: isOne ? first.line : null })
    }
    const only = at[0]
    // 파일의 자리가 주소인 것은 등록한 줄이 없어도 메서드 이름의 함수로 정의를 찾습니다(definition.ts).
    return linkOf(one, 'api', judged.why, at, only !== undefined && (only.line !== null || isFileRoute(only.file.path)))
  }

  async function linkName(one: Mention & { kind: 'function' | 'class' }, here: readonly CodeFile[], maybe: readonly CodeFile[]): Promise<SectionLink | null> {
    const owner = ownerOf(lineOf(one), one.name)
    const within = (some: readonly CodeFile[]): Promise<DefinedIn[]> => definedIn(code, some.map((file) => ({ file, known: false, line: null })), one.name, owner)
    const inHere = await within(here)
    const near = judgeHere(inHere, inHere.length === 0 ? [] : await within(maybe))
    if (near !== null) {
      // 이름이 적힌 줄에 다른 파일만 적혀 있으면, 앞줄의 파일에 있는 이름은 우연히 같은 것일 수 있습니다.
      const beside = near.why === 'name-in-file' ? filesOn(one) : []
      const isBeside = beside.length > 0 && !beside.includes(baseOf((near.at[0] as DefinedIn).file.key))
      return linkOf(one, one.kind, isBeside ? 'name-only' : near.why, near.at)
    }
    if (inHere.length > 0 || !isSearched(one)) return null
    const key = `${owner ?? ''}\n${one.name}`
    if (!found.has(key)) {
      found.set(key, searched(one.name, owner))
    }
    const far = judgeName(place, one.name, (await found.get(key)) ?? [])
    return far === null ? null : linkOf(one, one.kind, far.why, far.at)
  }

  /** 자기 저장소에 후보가 있으면 거기서만. 후보가 너무 많으면 열지 않고 빈 목록 */
  async function searched(name: string, owner: string | null): Promise<DefinedIn[]> {
    candidates ??= filesDefining(db, scope, all.filter(isSearched).slice(0, NAMES_MAX).map((one) => one.name))
    const every = (await candidates).get(name) ?? []
    const own = doc.repoId === null ? [] : every.filter((one) => one.file.repoId === doc.repoId)
    if (own.length > CANDIDATES_MAX) return []
    const defined = await definedIn(code, own, name, owner)
    return defined.length > 0 || every.length > CANDIDATES_MAX ? defined : definedIn(code, every, name, owner)
  }
}

/** files 가운데 이 이름의 정의가 있는 것. 클래스와 함께 적힌 이름이면 그 클래스가 있는 파일만 */
async function definedIn(code: CodeReader, files: readonly NamedIn[], name: string, owner: string | null): Promise<DefinedIn[]> {
  const out: DefinedIn[] = []
  for (const { file, known, line: at } of files) {
    const { count, line } = known ? { count: 1, line: at } : await code.defined(file, name)
    if (count === 0) continue
    if (owner !== null && baseOf(file.path).replace(/\..*$/, '') !== owner.toLowerCase() && (await code.defined(file, owner)).count === 0) continue
    out.push({ file, line })
  }
  return out
}

/**
 * range(1부터, 양 끝 포함)에 걸친 절과 그 절이 말하는 코드. notes 는 빈 목록입니다. 바뀐 내역 · 계획 문서와 기본 프로젝트에서는 빈 목록.
 * deps.clock 이 deadline(밀리초)을 넘기면 남은 절을 보지 않고 skipped 로 돌려줍니다.
 */
export async function linksOfDoc(deps: SectionDeps, scope: Scope, doc: DocRef, range: { from: number; to: number }, deadline = Number.POSITIVE_INFINITY): Promise<LinkedSection[]> {
  if (isPastOrPlan(doc.path, doc.text) || !(await isMadeProject(deps.store.db, scope))) return []
  const named = cutSections(doc.extension, doc.text)
    .filter((cut) => cut.from <= range.to && cut.to >= range.from)
    .map((cut): Named => (deps.clock.now() > deadline ? { cut, mentions: [], skipped: true } : { cut, mentions: mentionsIn(cut) }))
  if (named.every((one) => one.mentions.length === 0 && one.skipped !== true)) return named.map(({ cut }) => ({ ...sectionOf(cut), links: [], notes: [] }))
  return linkSections(deps, scope, doc, named, await projectRepos(deps.store.db, scope), createFinder(deps.store.db, scope), deadline)
}

export interface CodeSection {
  itemId: ItemId
  /** item.display_path 그대로 */
  path: string
  section: Section
}

/** 이 코드 파일을 확실로 말하는 문서의 절. max 개까지, deps.clock 이 deadline(밀리초)을 넘기면 그때까지 찾은 것만. 어긋남이 이 파일을 가리킨다고 적어 둔 문서만 보므로 이것이 전부는 아닙니다 */
export async function sectionsOfCode(deps: SectionDeps, scope: Scope, codeItemId: ItemId, max: number, deadline = Number.POSITIVE_INFINITY): Promise<CodeSection[]> {
  const db = deps.store.db
  if (max < 1 || !(await isMadeProject(db, scope))) return []
  const file = await codeFile(db, scope, codeItemId)
  if (file === null) return []
  const base = baseOf(file.key)
  const out: CodeSection[] = []
  const finder = createFinder(db, scope)
  let repos: CodeRepo[] | null = null
  for (const doc of await docsNaming(deps, scope, codeItemId, DOCS_MAX)) {
    if (deps.clock.now() > deadline) break
    if (isPastOrPlan(doc.path, doc.text)) continue
    // 이름은 같은 절에 파일이 적혀 있을 때만 확실하므로, 이 파일의 이름과 주소만 봅니다.
    const named = cutSections(doc.extension, doc.text)
      .map((cut) => ({ cut, mentions: mentionsIn(cut).filter((one) => one.kind === 'api' || (one.kind === 'file' && baseOf(toPathKey(one.key)) === base)) }))
      .filter((one) => one.mentions.length > 0)
    if (named.length === 0) continue
    repos ??= await projectRepos(db, scope)
    for (const { links, notes: _notes, skipped: _skipped, ...section } of await linkSections(deps, scope, doc, named, repos, finder, deadline)) {
      if (!links.some((link) => SURE_WHY.has(link.why) && link.at[0]?.itemId === codeItemId)) continue
      out.push({ itemId: doc.itemId, path: doc.path, section })
      if (out.length >= max) return out
    }
  }
  return out
}
