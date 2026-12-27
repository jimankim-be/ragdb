/**
 * API 주소 뽑기와 견주기(정규식 수준).
 *
 *   extractRoutes   코드 파일 하나에서: 등록한 주소(메서드와 함께) · 그냥 적힌 주소 · 앞머리(prefix) · openapi 문서의 주소.
 *                   한 파일 안에서 합칠 수 있는 앞머리(APIRouter(prefix=…), 클래스의 @RequestMapping, @Controller)는 합쳐서 냅니다.
 *   matchRoute      문서의 주소와 등록한 주소를 마디마다 견줍니다. 파일이 갈린 앞머리(include_router · app.use)는
 *                   저장소에서 뽑은 앞머리들을 이어 붙여 설명되는지로 봅니다.
 *
 * 장부에 적는 모양(code_name.name): 등록한 주소는 'GET,POST /loans/{id}'(메서드를 모르면 'ANY /loans'), 그냥 적힌 것은 '/api/loans'.
 * 앞머리와 openapi 의 주소, 화면의 길은 종류 config 에 'prefix:' · 'openapi:' · 'page:' 로 시작하는 열쇠로 적습니다(설정 열쇠와 겹치지 않습니다).
 */
import { baseOf, extensionOf } from './code-text.ts'

export const PREFIX_KEY = 'prefix:'
export const OPENAPI_KEY = 'openapi:'
export const PAGE_KEY = 'page:'

export interface RouteFact {
  path: string
  line: number
  /** 등록한 주소의 메서드. 비면 모름. 등록이 아니라 그냥 적힌 주소면 null */
  methods: string[] | null
}
export interface RouteFacts {
  routes: RouteFact[]
  prefixes: Array<{ path: string; line: number }>
  /** 화면의 길(path: '/loans') */
  pages: Array<{ path: string; line: number }>
  openapi: Array<{ path: string; line: number; methods: string[] }>
}

/** API 주소를 견줄 모양으로: 소문자, 물음표 뒤와 끝 빗금을 떼고, 변수 자리(:id · {id} · <id> · [id] · $id)를 ':' 하나로 */
export function apiKey(path: string): string {
  let text = path.trim().split(/[?#]/)[0] ?? ''
  if (!text.startsWith('/')) text = `/${text}`
  const parts = text
    .split('/')
    .filter((part, index) => index === 0 || part !== '')
    .map((part) => (/^(:|\{|<|\[|\$)/.test(part) || /^\*+$/.test(part) ? ':' : part.toLowerCase()))
  const joined = parts.join('/')
  return joined === '' ? '/' : joined
}

const VERBS = 'get|post|put|patch|delete|head|options|all|any'
const ROUTER_NAME = /^(?:app|application|router|routes?|server|fastify|r|e|g|rg|mux|api|blueprint|bp|group|v\d+|[\w$]*(?:Router|Routes|Group|Blueprint|_router|_routes|_group|_bp))$/i
/** 이 이름에 메서드를 부르면 등록이 거의 분명한 것(api · r · e 는 요청을 보내는 쪽일 수도 있어 파일의 글을 함께 봅니다) */
const SURE_ROUTER = /^(?:app|application|router|server|fastify|mux|blueprint|bp|[\w$]*(?:Router|Blueprint|_router))$/i
const SERVER_TEXT = /\b(?:express|fastify|koa|hono|restify|gin|echo|fiber|chi|gorilla|flask|fastapi|APIRouter|Router\(\)|bottle|sanic|starlette|actix|axum|slim|ktor)\b/i
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs|e2e)\/|[._-](?:test|spec|cy)\.\w+$|Tests?\.(?:java|kt|cs)$|(?:^|\/)test_[^/]*$/

const verbOf = (text: string): string[] => (/^(?:all|any)$/i.test(text) ? [] : [text.toUpperCase()])
const joinPath = (head: string, tail: string): string => {
  const joined = `/${head}/${tail}`.replace(/\/{2,}/g, '/')
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined
}
const literalsIn = (text: string): string[] => [...text.matchAll(/["']([^"']*)["']/g)].map((found) => found[1] as string)

/** 괄호를 여는 줄부터 닫힐 때까지(많아야 max 줄) 이은 글 */
function callText(lines: readonly string[], index: number, max = 8): string {
  let text = ''
  for (let at = index; at < Math.min(lines.length, index + max); at += 1) {
    text += `${lines[at] as string} `
    const opened = (text.match(/\(/g) ?? []).length
    if (opened > 0 && opened <= (text.match(/\)/g) ?? []).length) break
  }
  return text.length > 1500 ? text.slice(0, 1500) : text
}

/** 어노테이션의 주소 값들. 상수만 적혀 있으면 null */
function annotationPaths(args: string): string[] | null {
  const kept = args.replace(/\b(?:produces|consumes|params|headers|name|method)\s*=\s*(?:\{[^}]*\}|"[^"]*"|[\w.]+)/g, '')
  const found = literalsIn(kept)
  if (found.length > 0) return found
  return /[A-Za-z_]/.test(kept.replace(/\b(?:value|path)\s*=/g, '')) ? null : ['']
}

/** 이 줄 아래의 정의가 클래스인가(어노테이션과 빈 줄은 건너뜁니다) */
function annotatesClass(lines: readonly string[], index: number): boolean {
  let depth = 0
  for (let at = index; at < Math.min(lines.length, index + 15); at += 1) {
    const line = (lines[at] as string).trim()
    const begins = depth
    depth += (line.match(/\(/g) ?? []).length - (line.match(/\)/g) ?? []).length
    if (at === index || begins > 0 || line === '' || line.startsWith('@') || line.startsWith('[')) continue
    return /\b(?:class|interface|object|record)\s+\w/.test(line)
  }
  return false
}

/** Next.js 처럼 파일의 자리가 주소인 것 */
function fileRoute(path: string, text: string): RouteFact | null {
  const app = /(?:^|\/)app\/((?:.+\/)?)route\.(?:ts|js|tsx|jsx)$/.exec(path)
  if (app !== null) {
    const parts = (app[1] as string).split('/').filter((part) => part !== '' && !/^\(.*\)$/.test(part) && !part.startsWith('@'))
    const methods = [...text.matchAll(/\bexport\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((found) => found[1] as string)
    return { path: `/${parts.join('/')}`, line: 1, methods }
  }
  const pages = /(?:^|\/)pages\/(api\/.+)\.(?:ts|js)$/.exec(path)
  return pages === null ? null : { path: `/${(pages[1] as string).replace(/\/index$/, '')}`, line: 1, methods: [] }
}

/** lines 는 주석을 걷은 줄들입니다 */
export function extractRoutes(path: string, lines: readonly string[]): RouteFacts {
  const out: RouteFacts = { routes: [], prefixes: [], pages: [], openapi: [] }
  const text = lines.join('\n')
  const ext = extensionOf(path)
  const testing = TEST_PATH.test(path)
  const serving = !testing && SERVER_TEXT.test(text)
  const client = /@FeignClient\b/.test(text)
  const clean = (value: string): boolean => !value.includes('://') && !value.includes('${') && !/\s/.test(value) && value.length <= 200
  const route = (value: string, line: number, methods: string[] | null): void => {
    if (clean(value)) out.routes.push({ path: value.startsWith('/') ? value : `/${value}`, line, methods: testing || client ? null : methods })
  }
  const prefix = (value: string, line: number): void => {
    if (clean(value) && value.split('/').some((part) => /^[A-Za-z]/.test(part))) out.prefixes.push({ path: value.startsWith('/') ? value : `/${value}`, line })
  }

  if (ext === 'yaml' || ext === 'yml' || (ext === 'json' && /(?:openapi|swagger)/i.test(baseOf(path)))) {
    if (/^\s*["']?(?:openapi|swagger)["']?\s*:/m.test(text)) {
      let current: { path: string; line: number; methods: string[] } | null = null
      for (const [index, line] of lines.entries()) {
        const head = /^\s{1,8}['"]?(\/[\w\-/{}:.]*)['"]?\s*:/.exec(line)
        if (head !== null) out.openapi.push((current = { path: head[1] as string, line: index + 1, methods: [] }))
        const verb = /^\s+["']?(get|post|put|patch|delete)["']?\s*:/.exec(line)
        if (verb !== null && head === null) current?.methods.push((verb[1] as string).toUpperCase())
      }
      return out
    }
  }
  if (/^(?:yaml|yml|properties|toml)$/.test(ext)) {
    for (const [index, line] of lines.entries()) {
      const found = /(?:context-path|contextPath|base-path|basePath|root-path|prefix)["']?\s*[:=]\s*["']?(\/[\w\-/]+)/.exec(line)
      if (found !== null) prefix(found[1] as string, index + 1)
    }
    return out
  }
  if (['json', 'md', 'txt', 'lock', 'css', 'scss', 'sql'].includes(ext)) return out

  const byFile = testing ? null : fileRoute(path, text)
  if (byFile !== null) out.routes.push(byFile)

  /** 파이썬 라우터 변수 → 앞머리. 상수라서 모르면 null */
  const heads = new Map<string, string | null>()
  /** 지금 클래스의 앞머리. null 이면 앞머리가 있는데 값을 모름 */
  let classHead: string | null = ''
  let controller = ''
  const nest = text.includes('@nestjs')

  for (const [index, line] of lines.entries()) {
    if (line.length > 500 || line.trim() === '') continue
    const no = index + 1
    const named = /\bclass\s+(\w+)/.exec(line)
    if (named !== null) controller = named[1] as string

    // ── 파이썬
    if (ext === 'py') {
      const made = /^\s*(\w+)\s*(?::\s*\w+\s*)?=\s*(?:\w+\.)*(?:APIRouter|Blueprint)\s*\(/.exec(line)
      if (made !== null) {
        const args = callText(lines, index)
        const literal = /\b(?:url_)?prefix\s*=\s*f?["']([^"']*)["']/.exec(args)
        heads.set(made[1] as string, literal !== null ? (literal[1] as string) : /\bprefix\s*=/.test(args) ? null : '')
        if (literal !== null) continue
      }
      const deco = /^\s*@(\w+)(?:\.\w+)*?\.(route|api_route|get|post|put|patch|delete|head|options)\s*\(/.exec(line)
      if (deco !== null) {
        const args = callText(lines, index).slice(deco[0].length)
        const given = /^\s*(?:path\s*=\s*)?r?["']([^"']*)["']/.exec(args)
        if (given !== null) {
          const listed = /\bmethods\s*=\s*[[({]([^\])}]*)/.exec(args)
          const verb = deco[2] as string
          const methods = listed !== null ? literalsIn(listed[1] as string).map((one) => one.toUpperCase()) : verb === 'route' ? ['GET'] : verb === 'api_route' ? [] : [verb.toUpperCase()]
          route(joinPath(heads.get(deco[1] as string) ?? '', given[1] as string), no, methods)
        }
        continue
      }
      const django = /^\s*(?:re_)?path\s*\(\s*["']([^"'^$\\]*)["']\s*,\s*(include\b)?/.exec(line)
      if (django !== null) {
        if (django[2] !== undefined) prefix(django[1] as string, no)
        else route(django[1] as string, no, [])
        continue
      }
    }

    // ── Spring(Java · Kotlin)
    if (ext === 'java' || ext === 'kt') {
      const mapping = /@(Get|Post|Put|Patch|Delete|Request)Mapping\b/.exec(line)
      if (mapping !== null) {
        const rest = callText(lines, index).slice(mapping.index + mapping[0].length)
        const args = /^\s*\(((?:[^()]|\([^()]*\))*)\)/.exec(rest)?.[1] ?? ''
        const values = annotationPaths(args)
        if (mapping[1] === 'Request' && annotatesClass(lines, index)) {
          classHead = values === null ? null : (values[0] as string)
          if (classHead !== null) prefix(classHead, no)
        }
        else {
          const methods = mapping[1] === 'Request' ? [...args.matchAll(/RequestMethod\.(\w+)|\b(GET|POST|PUT|PATCH|DELETE)\b/g)].map((found) => (found[1] ?? found[2]) as string) : [(mapping[1] as string).toUpperCase()]
          for (const value of values ?? []) route(joinPath(classHead ?? '', value), no, [...new Set(methods)])
        }
      }
    }

    // ── NestJS · ASP.NET
    if (nest) {
      const head = /@Controller\s*\(\s*(?:["'`]([^"'`]*)["'`])?/.exec(line)
      if (head !== null) classHead = head[1] ?? ''
      const verb = /@(Get|Post|Put|Patch|Delete|All)\s*\(\s*(?:["'`]([^"'`]*)["'`])?/.exec(line)
      if (verb !== null) route(joinPath(classHead ?? '', verb[2] ?? ''), no, verbOf(verb[1] as string))
    }
    if (ext === 'cs') {
      const head = /\[Route\s*\(\s*"([^"]*)"/.exec(line)
      if (head !== null) {
        const next = lines.slice(index + 1, index + 6).map((one) => /\bclass\s+(\w+)/.exec(one)?.[1]).find((one) => one !== undefined)
        if (next !== undefined) classHead = (head[1] as string).replace(/\[controller\]/i, next.replace(/Controller$/, ''))
      }
      const verb = /\[Http(Get|Post|Put|Patch|Delete)\s*(?:\(\s*"([^"]*)")?/.exec(line) ?? /\.Map(Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]*)"/.exec(line)
      if (verb !== null) route(joinPath(verb[0].startsWith('.') ? '' : (classHead ?? ''), (verb[2] ?? '').replace(/\{(\w+):[^}]*\}/g, '{$1}')), no, verbOf(verb[1] as string))
      void controller
    }

    // ── 라우터.메서드('/길', 처리기) — JS · TS · Go · PHP
    const joined = /[({]\s*$/.test(line) ? `${line} ${lines[index + 1]?.trim() ?? ''}` : line
    for (const found of joined.matchAll(new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\s*(?:\\.|::|->)\\s*(${VERBS})\\s*\\(\\s*(["'\`])([^"'\`\\s]*)\\3\\s*(,?)`, 'gi'))) {
      if (ext === 'py' || !ROUTER_NAME.test(found[1] as string) || found[5] !== ',' || (!serving && !SURE_ROUTER.test(found[1] as string))) continue
      route(found[4] as string, no, verbOf(found[2] as string))
    }
    const chain = /\.route\s*\(\s*(["'`])([^"'`\s]+)\1\s*\)(.*)$/.exec(line)
    if (chain !== null && ext !== 'py') {
      let rest = chain[3] as string
      for (let at = index + 1; at < Math.min(lines.length, index + 30) && /^\s*(?:\.|[)}\]])/.test(lines[at] as string); at += 1) rest += ` ${lines[at] as string}`
      route(chain[2] as string, no, [...new Set([...rest.matchAll(new RegExp(`\\.(${VERBS})\\s*\\(`, 'gi'))].flatMap((found) => verbOf(found[1] as string)))])
    }
    const handle = /\bHandle(?:Func)?\s*\(\s*"(?:(GET|POST|PUT|PATCH|DELETE)\s+)?(\/[^"\s]*)"/.exec(line)
    if (handle !== null) {
      const listed = /\.Methods\s*\(([^)]*)\)/.exec(line)
      route(handle[2] as string, no, handle[1] !== undefined ? [handle[1]] : listed !== null ? literalsIn((listed[1] as string)).map((one) => one.toUpperCase()) : [])
    }
    const object = /\bmethod\s*:\s*\[?\s*['"](GET|POST|PUT|PATCH|DELETE)['"][^,]*,\s*(?:url|path)\s*:\s*['"`]([^'"`\s]+)['"`]/.exec(line)
    if (object !== null) route(object[2] as string, no, serving ? [object[1] as string] : null)
    if (ext === 'kt' || ext === 'rb') {
      const block = /^\s*(get|post|put|patch|delete)\s*\(?\s*["'](\/[^"']*)["']/.exec(line)
      if (block !== null) route(block[2] as string, no, verbOf(block[1] as string))
    }

    // ── 앞머리
    for (const found of line.matchAll(/\.(?:use|register|mount|route|Route|group|Group|prefix|setGlobalPrefix|PathPrefix|basePath)\s*\(\s*["'`]([^"'`\s]+)["'`]/g)) prefix(found[1] as string, no)
    for (const found of line.matchAll(/(?:prefix|base|path|root|url)\w*["']?\s*(?::\s*[A-Za-z_][\w.<>| ]*)?\s*[:=]\s*["'`](\/[\w\-/.]*)["'`]/gi)) prefix(found[1] as string, no)
    const constant = /=\s*(?:[\w.]+\s*\+\s*)?["'`](\/[\w\-/]+)["'`]\s*[;,]?\s*$/.exec(line)
    if (constant !== null) prefix(constant[1] as string, no)

    // ── 그냥 적힌 주소: '/api/…' 글자열(이 줄의 앞머리로 적은 것은 빼고)과 화면의 길
    for (const found of line.matchAll(/["'`](\/api\/[A-Za-z0-9_\-/:{}.<>$[\]]*)/g)) {
      if (clean(found[1] as string) && !out.prefixes.some((one) => one.line === no && one.path === found[1])) out.routes.push({ path: found[1] as string, line: no, methods: null })
    }
    for (const found of line.matchAll(/\bpath\s*[:=]\s*\{?\s*["'`](\/[\w\-/:*]*)["'`]/g)) out.pages.push({ path: found[1] as string, line: no })
  }
  return out
}

// ───────────────────────────── 견주기 ─────────────────────────────

export interface StoredRoute {
  /** 견줄 모양의 마디들 */
  parts: string[]
  /** 등록한 주소의 메서드. 비면 모름. 그냥 적힌 주소면 null */
  methods: string[] | null
}

export const partsOf = (key: string): string[] => key.split('/').filter((part) => part !== '')

/** 장부의 이름('GET,POST /loans' · 'ANY /loans' · '/api/loans')을 풉니다 */
export function storedRoute(name: string, key: string): StoredRoute {
  const found = /^([A-Z]+(?:,[A-Z]+)*) \//.exec(name)
  return { parts: partsOf(key), methods: found === null ? null : found[1] === 'ANY' ? [] : (found[1] as string).split(',') }
}
export const routeName = (path: string, methods: readonly string[]): string => `${methods.length === 0 ? 'ANY' : [...methods].sort().join(',')} ${path}`

/** 코드의 변수 자리에는 문서의 어떤 마디든 맞습니다(/loans/17 ↔ /loans/{id}) */
const samePart = (doc: string, code: string): boolean => code === ':' || doc === code
const samePartsAt = (doc: readonly string[], code: readonly string[], from: number): boolean => code.every((part, at) => samePart(doc[from + at] as string, part))
/** 어느 저장소에나 있는 머리: /api · /v1 */
export const isGenericPart = (part: string): boolean => /^(?:api|apis|rest|v\d+(?:\.\d+)?)$/.test(part)

/** 앞머리 몇 개를 이어 붙여 head 가 되나 */
export function explainedBy(head: readonly string[], prefixes: ReadonlyArray<readonly string[]>): boolean {
  const reached = new Set([0])
  for (let at = 0; at < head.length; at += 1) {
    if (!reached.has(at)) continue
    for (const one of prefixes) if (one.length > 0 && at + one.length <= head.length && samePartsAt(head, one, at)) reached.add(at + one.length)
  }
  return reached.has(head.length)
}

/** 변수 자리에 넣은 값이 아니라 길의 낱말로 보이는 마디(cancel · overdue). 17 · M-1001 은 값입니다 */
const isWord = (part: string): boolean => /^[a-z][a-z_-]{2,}$/.test(part)

/**
 * exact  같은 주소(앞머리까지 설명됨)
 * near   마디가 넉넉히 맞지만 앞머리를 설명하지 못함
 * value  문서의 낱말이 코드의 변수 자리에 맞았음(/loans/overdue ↔ /loans/{id}) — 있다고도 없다고도 하지 않습니다
 * weak   뒷부분만 우연히 맞았을 수 있음 — 역시 어느 쪽으로도 말하지 않습니다
 */
export function matchRoute(doc: readonly string[], code: readonly string[], prefixes: ReadonlyArray<readonly string[]>): 'exact' | 'near' | 'value' | 'weak' | null {
  const literal = (parts: readonly string[]): number => parts.filter((part) => part !== ':' && !isGenericPart(part)).length
  if (doc.length >= code.length) {
    const from = doc.length - code.length
    if (!samePartsAt(doc, code, from)) return null
    const guessed = code.some((part, at) => part === ':' && isWord(doc[from + at] as string))
    const head = doc.slice(0, from)
    if (head.length === 0 ? doc.some((part, at) => part !== ':' && part === code[at]) : explainedBy(head, prefixes)) return guessed ? 'value' : 'exact'
    if (head.length === 0 || code.length === 0 || (guessed && literal(code) === 0)) return null
    return guessed ? 'value' : literal(code) >= 2 ? 'near' : 'weak'
  }
  const from = code.length - doc.length
  if (!samePartsAt(doc, code.slice(from), 0) || !doc.some((part, at) => !isGenericPart(part) && part !== ':' && part === code[from + at])) return null
  if (doc.some((part, at) => code[from + at] === ':' && isWord(part))) return 'value'
  const head = code.slice(0, from)
  return head.every(isGenericPart) || explainedBy(head, prefixes) ? 'exact' : 'near'
}
