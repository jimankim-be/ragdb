/**
 * 코드 한 판에서 이름 하나의 정의를 찾아, 다른 판의 것과 견줄 표지를 만듭니다(순수 함수. 문법을 풀지 않는 어림).
 *
 * 정의의 구간은 그 줄부터 몸통이 닫히는 줄까지입니다: 들여쓰기가 더 깊은 줄과, 같은 깊이에서 괄호로 시작하는 줄을 잇습니다.
 * 견줄 때 주석 · 빈칸 · 줄바꿈 · 줄 끝의 ';' · 닫는 괄호 앞의 ',' · 따옴표의 종류 · 맨 앞의 export · 화살표 함수의 인자 하나를 감싼 괄호는 걷습니다.
 * 클래스와 인터페이스는 머리(메서드와 칸의 줄)만 봅니다. 메서드의 몸통이 바뀐 것은 말하지 않습니다.
 */
import { createHash } from 'node:crypto'
import { withoutComments } from '../../drift/code-text.ts'
import { apiKey, extractCodeNames } from '../../drift/names.ts'
import { extractRoutes, type RouteFact } from '../../drift/routes.ts'

const SPAN_LINES = 400
const LINE_MAX = 500
/** 이름이 적힌 줄이 이보다 많으면 정의를 가리지 않습니다 */
const CANDIDATES_MAX = 500

type NameKind = 'function' | 'class' | 'table' | 'const'
const ORDER: Record<'function' | 'class', readonly NameKind[]> = {
  function: ['function', 'class', 'table', 'const'],
  class: ['class', 'table', 'function', 'const'],
}

export interface CodeText {
  path: string
  /** 주석을 걷은 줄들 */
  lines: readonly string[]
  /** 등록한 주소. 처음 물을 때 읽습니다 */
  routes?: RouteFact[]
}

/** 찾을 것. 문서의 이음에서 만들고, 옛 판에서는 지금 판의 Definition.same 으로 찾습니다 */
export type Wanted =
  | { by: 'name'; name: string; kinds: readonly NameKind[]; line: number | null }
  | { by: 'route'; key: string; method: string | null; line: number | null }

export interface Definition {
  line: number
  /** 정의의 글이 같은지 견주는 표지 */
  key: string
  /** 한 파일에 같은 이름의 정의가 둘 이상 있음. 어느 것인지 몰라 견주지 않습니다 */
  dup: boolean
  /** 다른 판에서 같은 것을 찾을 때 */
  same: Wanted
}

export const codeText = (path: string, text: string): CodeText => ({ path, lines: withoutComments(path, text.replace(/\r\n?/g, '\n')).split('\n') })

/** line 은 이음이 적은 코드의 줄(모르면 null) */
export function wantedOf(kind: 'function' | 'class' | 'api', name: string, nameKey: string, line: number | null): Wanted {
  return kind === 'api' ? { by: 'route', key: nameKey, method: /^([A-Z]+) /.exec(name)?.[1] ?? null, line } : { by: 'name', name, kinds: ORDER[kind], line }
}

const NEXT_APP = /(?:^|\/)app\/(?:.+\/)?route\.[jt]sx?$/
/** 파일의 자리가 주소인 것(Next.js). 등록한 줄이 없어 메서드 이름의 함수로 정의를 찾습니다 */
export const isFileRoute = (path: string): boolean => NEXT_APP.test(path)

/** 정의가 없으면 null */
export function definitionOf(code: CodeText, wanted: Wanted): Definition | null {
  return wanted.by === 'name' ? namedDefinition(code, wanted) : routeDefinition(code, wanted)
}

function namedDefinition(code: CodeText, wanted: Extract<Wanted, { by: 'name' }>): Definition | null {
  const { name, kinds } = wanted
  const linesOf = new Map<NameKind, number[]>()
  let candidates = 0
  for (const [index, line] of code.lines.entries()) {
    if (line.length > LINE_MAX || !hasWord(line, name)) continue
    candidates += 1
    if (candidates > CANDIDATES_MAX) return null
    for (const one of extractCodeNames(code.path, line)) {
      const kind = one.kind as NameKind
      if (one.name === name && kinds.includes(kind)) linesOf.set(kind, [...(linesOf.get(kind) ?? []), index + 1])
    }
  }
  const at = wanted.line
  const kind = kinds.find((one) => at !== null && linesOf.get(one)?.includes(at)) ?? kinds.find((one) => linesOf.has(one))
  if (kind === undefined) return null
  const found = linesOf.get(kind) as number[]
  const line = at !== null && found.includes(at) ? at : (found[0] as number)
  // 한 줄이 두 종류로 읽히면(export const f = () => …) 옛 판에서는 그 가운데 있는 것으로 찾습니다.
  const alike = kinds.filter((one) => linesOf.get(one)?.includes(line))
  return { line, key: keyOf(spanOf(code, line, kind === 'class')), dup: found.length > 1, same: { by: 'name', name, kinds: alike, line: null } }
}

function routeDefinition(code: CodeText, wanted: Extract<Wanted, { by: 'route' }>): Definition | null {
  code.routes ??= extractRoutes(code.path, code.lines).routes.filter((one) => one.methods !== null)
  const { method } = wanted
  const takes = (one: RouteFact): boolean => method === null || one.methods?.length === 0 || one.methods?.includes(method) === true
  const found = code.routes.filter((one) => takes(one) && (wanted.line === null ? apiKey(one.path) === wanted.key : one.line === wanted.line))
  const route = found[0]
  if (route === undefined) return null
  const key = apiKey(route.path)
  const same: Wanted = { by: 'route', key, method, line: null }
  if (isFileRoute(code.path)) {
    const handler = method === null ? null : namedDefinition(code, { by: 'name', name: method, kinds: ORDER.function, line: null })
    return handler === null ? null : { ...handler, same }
  }
  if (/(?:^|\/)pages\/api\/.+\.[jt]s$/.test(code.path)) return null
  const lines = new Set(code.routes.filter((one) => takes(one) && apiKey(one.path) === key).map((one) => one.line))
  return { line: route.line, key: keyOf(spanOf(code, route.line, false)), dup: lines.size > 1, same }
}

const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\w$]/.test(char)

function hasWord(line: string, name: string): boolean {
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + 1)) if (!isWordChar(line[at - 1]) && !isWordChar(line[at + name.length])) return true
  return false
}

const indentOf = (line: string): number => line.length - line.trimStart().length
/** 아래의 정의에 붙는 줄: @GetMapping("/loans") · [HttpGet("/loans")]. 같은 줄에서 몸통이 열리면 아닙니다 */
const isLead = (line: string): boolean => /^\s*[@[]/.test(line) && !/[{}]\s*$/.test(line)

/** 역따옴표가 여러 줄 글자열인 언어 */
const TEMPLATE_CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|go)$/i

/** 이 줄이 끝날 때 역따옴표 글자열이 열려 있나. 따옴표와 정규식의 안은 건너뜁니다(문법을 풀지 않는 어림) */
function opensTemplate(line: string, open: boolean): boolean {
  if (!line.includes('`')) return open
  /** 이 줄에서 더는 닫히지 않는 글자. 긴 줄을 되풀이해 훑지 않게 적어 둡니다 */
  const unclosed = new Set<string>()
  let isOpen = open
  let before = ''
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] as string
    if (char === '\\') at += 1
    else if (char === '`') isOpen = !isOpen
    else if (!isOpen && !unclosed.has(char) && (char === '"' || char === "'" || (char === '/' && /[(=,:[!&|?{};]|^$/.test(before)))) {
      let end = at + 1
      while (end < line.length && line[end] !== char) end += line[end] === '\\' ? 2 : 1
      if (end < line.length) at = end
      else unclosed.add(char)
    }
    if (char !== ' ') before = char
  }
  return isOpen
}

function spanOf(code: CodeText, line: number, headOnly: boolean): string[] {
  // 끝내 닫히지 않으면 역따옴표를 잘못 읽은 것이라, 들여쓰기만으로 다시 봅니다.
  return (TEMPLATE_CODE.test(code.path) ? cutSpan(code.lines, line, headOnly, true) : null) ?? (cutSpan(code.lines, line, headOnly, false) as string[])
}

function cutSpan(lines: readonly string[], line: number, headOnly: boolean, withTemplates: boolean): string[] | null {
  const first = lines[line - 1] as string
  const base = indentOf(first)
  const out = [first]
  const most = headOnly ? Infinity : SPAN_LINES
  let inner = Infinity
  let lead = isLead(first)
  let open = withTemplates && opensTemplate(first, false)
  for (let at = line; at < lines.length && out.length < most; at += 1) {
    const one = lines[at] as string
    if (one.trim() === '') continue
    // 여러 줄 글자열의 안은 들여쓰기로 끝을 보지 않습니다.
    if (open) {
      open = opensTemplate(one, true)
      if (!headOnly) out.push(one)
      continue
    }
    const indent = indentOf(one)
    if (indent < base) break
    if (indent === base && !/^\s*[)\]}{]/.test(one)) {
      if (!lead) break
      lead = isLead(one)
    }
    if (indent > base) inner = Math.min(inner, indent)
    out.push(one)
    open = withTemplates && opensTemplate(one, false)
  }
  if (open && out.length < most) return null
  return headOnly ? out.filter((one) => indentOf(one) <= inner).slice(0, SPAN_LINES) : out
}

function keyOf(span: readonly string[]): string {
  const text = span
    .join(' ')
    .replace(/["`]/g, "'")
    .replace(/[;\s]+/g, ' ')
    .replace(/ ?([^\p{L}\p{N}_ ]) ?/gu, '$1')
    .replace(/,(?=[)\]}])/g, '')
    .trim()
    .replace(/^export (?:default )?/, '')
    .replace(/(?<=[\p{L}\p{N}_])\(([\p{L}\p{N}_$]{1,100})\)=>/gu, ' $1=>')
    .replace(/\(([\p{L}\p{N}_$]{1,100})\)=>/gu, '$1=>')
  let end = text.length
  while (text[end - 1] === ',' || text[end - 1] === ' ') end -= 1
  return createHash('sha256').update(text.slice(0, end)).digest('hex').slice(0, 16)
}
