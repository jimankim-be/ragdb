/**
 * 문서에 역따옴표로 적힌 것을 가려내고 코드의 자리를 찾는 규칙(순수 함수). 디스크를 보지 않습니다.
 *
 *   mentionsOf   문서의 줄마다 역따옴표 안의 글(코드 블록 안은 보지 않습니다)
 *   classify     경로 · API 주소 · 이름 · 그 밖(명령, 환경 변수, 예시)
 *   resolveRef   코드의 자리와 확실함
 *   missingLinks 문서끼리의 상대 링크 가운데 가리키는 것이 없는 것
 *
 * 확실: 경로가 있거나, 정의(또는 등록한 파일)가 한 곳뿐입니다.
 * 아마: 여러 곳이거나, 흔한 낱말이라 다른 뜻일 수 있습니다.
 * 못 찾은 경로와 API 주소는 missing 으로 냅니다. 못 찾은 이름은 코드 이름이 아닐 수 있어 넘어갑니다.
 */
import { byText } from './repo.ts'

export interface Mention {
  /** 문서의 줄 번호(1부터) */
  line: number
  section: string
  text: string
}

export interface RouteRef {
  method: string
  url: string
  file: string
}

/** 이름 하나의 정의가 있는 자리 */
export interface Definition {
  file: string
  exported: boolean
  /** 함수인가. 소문자 낱말 하나는 내보낸 함수일 때만 이름으로 봅니다 */
  callable: boolean
}

export interface CodeIndex {
  /** 저장소의 파일(뿌리에서의 경로). 만들 생성물도 들어 있습니다 */
  files: ReadonlySet<string>
  dirs: ReadonlySet<string>
  /** .gitignore 가 빼 두는 자리(빌드 결과 등). 저장소에 없는 것이 맞습니다 */
  ignored: readonly string[]
  definitions: ReadonlyMap<string, readonly Definition[]>
  /** 표 이름 → 표 형식이 있는 파일 */
  tables: ReadonlyMap<string, string>
  /** MCP 도구 이름 → 파일 */
  tools: ReadonlyMap<string, string>
  routes: readonly RouteRef[]
}

export type RefKind = 'path' | 'api' | 'name' | 'other'
export type Resolved = { status: 'found'; places: string[]; more: number; sure: boolean; why: string } | { status: 'missing' } | { status: 'skip' }

export const MAX_PLACES = 5
const FOUND_EXTENSIONS = /\.(?:ts|tsx|mts|mjs|cjs|js|jsx|json|md|css|html|yml|yaml|sql)$/
const VERBS = 'GET|POST|PUT|PATCH|DELETE'
const SKIP: Resolved = { status: 'skip' }

/** 가리키는 자리를 점검할 문서: guide/ 의 손으로 쓴 문서는 guide.ts 가 따로 고릅니다 */
export const isCheckedDoc = (path: string): boolean => /^(?:(?:service\/|web\/)?(?:CLAUDE|AGENTS)\.md|(?:\.claude|docs\/workflows)\/.+\.md)$/.test(path)

const CODE_SPAN = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g

/** 코드 블록(그림 포함) 밖의 줄. number 는 1부터 */
function proseLines(markdown: string): Array<{ line: string; number: number }> {
  const out: Array<{ line: string; number: number }> = []
  let fence: string | null = null
  markdown.split('\n').forEach((line, index) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark !== undefined) {
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
      return
    }
    if (fence === null) out.push({ line, number: index + 1 })
  })
  return out
}

export function mentionsOf(markdown: string): Mention[] {
  const out: Mention[] = []
  let section = ''
  for (const { line, number } of proseLines(markdown)) {
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line)?.[1]
    if (heading !== undefined) section = heading.replace(/`/g, '')
    const seen = new Set<string>()
    for (const found of line.matchAll(CODE_SPAN)) {
      const text = (found[2] as string).trim()
      if (text === '' || seen.has(text)) continue
      seen.add(text)
      out.push({ line: number, section, text })
    }
  }
  return out
}

const topOf = (path: string): string => path.split('/')[0] as string

/** 문서가 있는 폴더, 뿌리, service, web 의 차례로 상대 경로의 바탕이 됩니다 */
function basesOf(doc: string): string[] {
  const own = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/')) : ''
  return [...new Set(['', own, 'service', 'web'])]
}

function join(base: string, path: string): string | null {
  const parts = base === '' ? [] : base.split('/')
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

const cleanPath = (text: string): string => text.replace(/#.*$/, '').replace(/:\d+(?:-\d+)?$/, '').replace(/\/+$/, '')

export function classify(text: string, doc: string, index: Pick<CodeIndex, 'dirs'>): RefKind {
  if (new RegExp(`^(?:${VERBS})(?:\\s*[,·]\\s*(?:${VERBS}))*\\s+/\\S*$`).test(text) || /^\/api\/\S+$/.test(text)) return 'api'
  if (/^\.{1,2}\//.test(text)) return 'path'
  if (text.includes('/') && !text.startsWith('/') && !text.includes('://') && !text.includes('\\')) {
    const top = topOf(text)
    // 뿌리의 폴더로 시작하면 경로로 봅니다. service · web 안의 폴더로 시작하는 것은 빈칸이 없을 때만 봅니다(명령이나 예시 글이 섞이지 않게).
    if (index.dirs.has(top)) return 'path'
    return !/\s/.test(text) && basesOf(doc).some((base) => base !== '' && index.dirs.has(`${base}/${top}`)) ? 'path' : 'other'
  }
  if (!/[\s/\\]/.test(text) && /^[\w.@-]+\.\w+$/.test(text) && FOUND_EXTENSIONS.test(text)) return 'path'
  return /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(.*\))?$/.test(text) ? 'name' : 'other'
}

// ───────────────────────────── 경로 ─────────────────────────────

/** `<이름>` · `*` · `NNNN` · `{a,b}` 가 든 경로는 꼴입니다. 맞는 것이 하나라도 있으면 됩니다 */
function patternOf(path: string): RegExp | null {
  if (!/[<*{…]|(?<![A-Z])N{2,}(?![A-Z])/.test(path)) return null
  const source = path
    .split(/(<[^>]*>|\*\*\/?|\*|…|\{[^}]*\}|(?<![A-Z])N{2,}(?![A-Z]))/)
    .map((part) => {
      if (/^<|^\*$/.test(part)) return '[^/]+'
      if (part.startsWith('**') || part === '…') return '.*'
      if (/^N{2,}$/.test(part)) return '\\d+'
      if (part.startsWith('{')) return part.includes(',') ? `(?:${part.slice(1, -1).split(',').map((one) => escape(one.trim())).join('|')})` : '[^/]+'
      return escape(part)
    })
    .join('')
  return new RegExp(`^${source}$`)
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function resolvePath(text: string, doc: string, index: CodeIndex): Resolved {
  const path = cleanPath(text)
  const own = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/')) : ''
  // 파일 이름만 적은 것은 뿌리와 문서 옆에서만 바로 찾습니다. service 와 web 에 같은 이름이 있을 수 있습니다.
  const bases = /^\.{1,2}\//.test(path) ? [own] : text.includes('/') ? basesOf(doc) : ['', own]
  const candidates = bases.map((base) => join(base, path)).filter((one): one is string => one !== null && one !== '')
  for (const one of candidates) {
    if (index.files.has(one)) return at([one], true, '경로가 있음')
    if (index.dirs.has(one)) return at([`${one}/`], true, '폴더가 있음')
    const pattern = patternOf(one)
    if (pattern === null) continue
    const matches = [...index.files, ...index.dirs].filter((file) => pattern.test(file)).sort(byText)
    // 자리만 알리는 꼴이라 맞는 파일을 늘어놓지 않고 그 폴더를 적습니다.
    if (matches.length > 0) return at([`${one.slice(0, one.search(/[<*{…]|N{2,}/)).replace(/[^/]*$/, '') || './'}`], true, `이 꼴의 파일이 있음(${matches.length}곳)`)
  }
  if (candidates.some((one) => index.ignored.some((skip) => one === skip || one.startsWith(`${skip}/`)))) return SKIP
  if (!text.includes('/')) {
    // 파일 이름만 적은 것. 없으면 예시 이름일 수 있어 넘어갑니다.
    const same = [...index.files].filter((file) => file.endsWith(`/${path}`) && !isSample(file)).sort(byText)
    if (same.length === 0) return SKIP
    return at(same, same.length === 1, same.length === 1 ? '이름이 같은 파일이 한 곳' : '이름이 같은 파일이 여러 곳')
  }
  return { status: 'missing' }
}

/** 이름으로 찾을 때 보지 않는 자리: 시험 자료와 화면 형식의 사본 */
export const isSample = (file: string): boolean => /^service\/(?:fixtures|eval)\/|\/web-snapshot\//.test(file)

function at(places: readonly string[], sure: boolean, why: string): Resolved {
  return { status: 'found', places: places.slice(0, MAX_PLACES), more: Math.max(0, places.length - MAX_PLACES), sure, why }
}

// ───────────────────────────── API 주소 ─────────────────────────────

/** 주소를 마디로. 변수 자리(:id · {id} · <id> · ${id})는 ':' 하나로 */
export function segmentsOf(url: string): string[] {
  return (url.split(/[?#]/)[0] as string)
    .split('/')
    .filter((part) => part !== '')
    .map((part) => (/^(?::|\{|<|\$\{)/.test(part) ? ':' : part))
}

const isRest = (part: string | undefined): boolean => part === '*' || part === '**' || part === '…' || part === '...'

function resolveApi(text: string, index: CodeIndex): Resolved {
  const parsed = /^((?:[A-Z]+[\s,·]+)*)(\/\S*)$/.exec(text)
  if (parsed === null) return SKIP
  const methods = (parsed[1] as string).split(/[\s,·]+/).filter((one) => one !== '')
  const want = segmentsOf(parsed[2] as string)
  const rest = isRest(want.at(-1))
  if (rest) want.pop()
  const exact: RouteRef[] = []
  const under: RouteRef[] = []
  for (const route of index.routes) {
    if (methods.length > 0 && !methods.includes(route.method)) continue
    const have = segmentsOf(route.url)
    if (have.length < want.length || !want.every((part, nth) => part === have[nth])) continue
    if (have.length === want.length) exact.push(route)
    else under.push(route)
  }
  // 메서드를 여럿 적었으면 모두 있어야 합니다.
  const hits = rest ? [...exact, ...under] : exact
  if (methods.some((method) => !hits.some((route) => route.method === method))) return { status: 'missing' }
  if (hits.length > 0) return registered(hits, true)
  // 메서드 없이 앞부분만 적은 것(`/api/v1/disk/cleanup`)
  return methods.length === 0 && under.length > 0 ? registered(under, false) : { status: 'missing' }
}

function registered(routes: readonly RouteRef[], exact: boolean): Resolved {
  const files = [...new Set(routes.map((route) => route.file))].sort(byText)
  if (files.length === 1) return at(files, exact, exact ? '이 주소를 등록한 파일' : '이 주소로 시작하는 요청을 등록한 파일')
  if (files.length <= MAX_PLACES) return at(files, false, '이 주소 아래를 등록한 파일이 여러 곳')
  // 넓은 주소는 파일을 늘어놓지 않고 함께 든 폴더를 적습니다.
  let shared = files[0] as string
  for (const file of files) while (!file.startsWith(shared)) shared = shared.slice(0, shared.lastIndexOf('/', shared.length - 2) + 1)
  return at([shared], false, `등록한 파일이 ${files.length}곳(guide/api/routes.md)`)
}

// ───────────────────────────── 이름 ─────────────────────────────

function resolveName(text: string, lineFiles: readonly string[], index: CodeIndex): Resolved {
  const called = text.includes('(')
  let name = text.replace(/\(.*$/, '')
  let within: RegExp | null = null
  const scoped = /^(v1|views)\.(.+)$/.exec(name)
  if (scoped !== null) {
    within = new RegExp(`^service/packages/contract/src/${scoped[1]}/`)
    name = scoped[2] as string
  }
  // `Store.write` 처럼 형식의 칸을 적은 것은 형식의 자리로 잇습니다.
  if (name.includes('.')) {
    if (!/^[A-Z]/.test(name)) return SKIP
    name = name.split('.')[0] as string
  }

  const plain = /^[a-z]+$/.test(name)
  if (!called && within === null) {
    const table = index.tables.get(name)
    if (table !== undefined) return at([table], !plain, plain ? '표의 이름과 같은 낱말' : '표의 형식이 있는 파일')
    const tool = index.tools.get(name)
    if (tool !== undefined) return at([tool], true, 'MCP 도구의 정의')
  }

  let all = index.definitions.get(name) ?? []
  if (within !== null) all = all.filter((one) => (within as RegExp).test(one.file))
  if (plain && !called) all = all.filter((one) => one.callable && one.exported)
  const exported = all.filter((one) => one.exported)
  const files = [...new Set((exported.length > 0 ? exported : all).map((one) => one.file))].sort(byText)
  if (files.length === 0) return SKIP
  if (files.length > 1) {
    const named = files.filter((file) => lineFiles.some((place) => file === place || (place.endsWith('/') && file.startsWith(place))))
    if (named.length === 1) return at(named, true, '같은 줄에 적힌 자리에 정의가 있음')
    return plain && files.length > MAX_PLACES ? SKIP : at(files, false, '정의가 여러 곳')
  }
  return plain && !called ? at(files, false, '함수의 이름과 같은 낱말') : at(files, true, '정의가 한 곳')
}

/** lineFiles 는 같은 줄에 적힌 경로가 가리키는 자리. 정의가 여럿일 때 하나를 고르는 데 씁니다 */
export function resolveRef(text: string, doc: string, index: CodeIndex, lineFiles: readonly string[] = []): Resolved {
  switch (classify(text, doc, index)) {
    case 'path':
      return resolvePath(text, doc, index)
    case 'api':
      return resolveApi(text, index)
    case 'name':
      return resolveName(text, lineFiles, index)
    default:
      return SKIP
  }
}

export interface DocLink extends Mention {
  places: string[]
  more: number
  sure: boolean
  why: string
}

export interface DocRefs {
  links: DocLink[]
  missing: Mention[]
}

export function refsOf(markdown: string, doc: string, index: CodeIndex): DocRefs {
  const mentions = mentionsOf(markdown)
  const lineFiles = new Map<number, string[]>()
  for (const one of mentions) {
    if (classify(one.text, doc, index) !== 'path') continue
    const place = resolveRef(one.text, doc, index)
    if (place.status === 'found') lineFiles.set(one.line, [...(lineFiles.get(one.line) ?? []), ...place.places])
  }
  const out: DocRefs = { links: [], missing: [] }
  for (const one of mentions) {
    const place = resolveRef(one.text, doc, index, lineFiles.get(one.line))
    if (place.status === 'missing') out.missing.push(one)
    if (place.status === 'found') out.links.push({ ...one, places: place.places, more: place.more, sure: place.sure, why: place.why })
  }
  return out
}

/**
 * `[글](자리)` 가운데 저장소에 없는 것을 가리키는 것. 문서가 있는 폴더에서 찾고, `/`로 시작하면 뿌리에서 찾습니다.
 * 바깥 주소와 같은 문서 안의 `#절`은 보지 않습니다. 다른 문서의 `#절`은 그 문서가 있는지만 봅니다.
 */
export function missingLinks(markdown: string, doc: string, index: Pick<CodeIndex, 'files' | 'dirs'>): Mention[] {
  const own = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/')) : ''
  const out: Mention[] = []
  for (const { line, number } of proseLines(markdown)) {
    for (const found of line.replace(CODE_SPAN, '').matchAll(/\]\(\s*(?:<([^>]*)>|((?:[^()\s]|\([^()\s]*\))+))/g)) {
      const text = (found[1] ?? found[2]) as string
      const path = decoded(text.replace(/[?#].*$/, ''))
      if (path === '' || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(text)) continue
      const place = join(path.startsWith('/') ? '' : own, path)
      // 뿌리 자신('')은 있는 것으로 봅니다.
      if (place === null || (place !== '' && !index.files.has(place) && !index.dirs.has(place))) out.push({ line: number, section: '', text })
    }
  }
  return out
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** 글에 적힌 `npm run <이름>` 가운데 그런 스크립트가 없는 것 */
export function missingScripts(markdown: string, scripts: ReadonlySet<string>): Mention[] {
  const out: Mention[] = []
  markdown.split('\n').forEach((line, index) => {
    for (const found of line.matchAll(/\bnpm run ([a-z][\w:-]*)/g)) if (!scripts.has(found[1] as string)) out.push({ line: index + 1, section: '', text: found[0] })
  })
  return out
}
