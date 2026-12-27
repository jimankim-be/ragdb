/**
 * guide/api/routes.md — 등록된 HTTP 요청 전체.
 *
 * 앱을 실제로 조립해 fastify 의 onRoute 로 요청을 받습니다. buildApp 은 fastify 를 안에서 만들므로
 * fastify 가 알리는 'fastify.initialization' 채널에서 갈고리를 겁니다. 등록한 파일과 줄은 그때의 부름 자취(stack)에서 읽습니다.
 * 하는 일은 요청 이름이 적힌 주석에서만 옮깁니다. 없으면 비웁니다.
 */
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assembleServices, buildApp } from '@ragdb/server'
import type { FastifyInstance } from 'fastify'
import { byText, GENERATED_NOTE, head, readText, row } from './repo.ts'
import { isProductCode } from './code.ts'
import { segmentsOf, type RouteRef } from './refs.ts'
import { inTempHome } from './temp-home.ts'

export interface Route extends RouteRef {
  /** 등록한 줄(1부터). 주석과 스키마를 찾는 데만 쓰고 문서에는 적지 않습니다 */
  line: number
}

const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** 부름 자취에서 서버 소스의 첫 자리 */
export function registeredAt(stack: string): { file: string; line: number } | null {
  const found = /[\\/]service[\\/](apps[\\/]server[\\/]src[\\/][^:()]+\.ts):(\d+):\d+/.exec(stack)
  return found === null ? null : { file: `service/${(found[1] as string).replace(/\\/g, '/')}`, line: Number(found[2]) }
}

export async function collectRoutes(): Promise<Route[]> {
  const routes: Route[] = []
  const onInit = (message: unknown): void => {
    ;(message as { fastify: FastifyInstance }).fastify.addHook('onRoute', (options) => {
      const saved = Error.stackTraceLimit
      Error.stackTraceLimit = 50
      const at = registeredAt(new Error().stack ?? '')
      Error.stackTraceLimit = saved
      if (at === null) throw new Error(`요청을 등록한 파일을 찾지 못했습니다: ${String(options.method)} ${options.url}`)
      for (const method of [options.method].flat()) if (VERBS.includes(method)) routes.push({ method, url: options.url, ...at })
    })
  }
  return inTempHome(async (home) => {
    // 화면을 내는 요청(/ 와 /*)도 등록되게 빈 화면 폴더를 줍니다.
    const webDir = join(home, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '')
    const services = await assembleServices({ env: { RAGDB_HOME: join(home, 'data') }, init: true })
    subscribe('fastify.initialization', onInit)
    try {
      const app = await buildApp(services, { lock: { key: '0'.repeat(64) }, webDir, disk: { listDrives: async () => [] } })
      await app.ready()
      await app.close()
    } finally {
      unsubscribe('fastify.initialization', onInit)
      await services.close()
    }
    if (routes.length === 0) throw new Error('등록된 요청을 하나도 받지 못했습니다(fastify.initialization 채널을 확인합니다).')
    return routes.sort((a, b) => byText(a.url, b.url) || VERBS.indexOf(a.method) - VERBS.indexOf(b.method))
  })
}

// ───────────────────────────── 주석에서 읽는 '하는 일' ─────────────────────────────

const keyOf = (method: string, url: string): string => `${method} /${segmentsOf(url).join('/')}`

/**
 * 머리말의 요청 표와 `/** 설명  GET /api/… *\/` 꼴의 주석을 읽습니다.
 *
 *   GET  /api/v1/x        하는 일            다음 줄이 더 들여 쓰여 있으면 이어지는 글
 *   POST /api/v1/x/pause · resume   하는 일   같은 자리의 다른 주소
 *   GET  /api/v1/x        하는 일 · POST 만들기 · DELETE …/:id 지우기
 */
export function describedIn(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const put = (method: string, url: string, what: string): void => {
    const key = keyOf(method, url)
    if (what !== '' && !out.has(key)) out.set(key, what)
  }
  const verbs = VERBS.join('|')
  const line = new RegExp(`^ \\*( +)(${verbs}) +(/api/\\S+)((?: · (?!\\?)[a-z-]+(?= ))*)(?: · \\?\\S+)* +(\\S.*)$`)
  const lines = text.split('\n')
  for (let at = 0; at < lines.length; at += 1) {
    const found = line.exec(lines[at] as string)
    if (found === null) {
      const single = new RegExp(`^/\\*\\* (?:(.+?) {2,}(${verbs}) (/api/\\S+)|(${verbs}) (/api/\\S+) — (?!원본)(.+?))\\s*(?:\\(본문 .*\\) )?\\*/$`).exec(lines[at] as string)
      if (single?.[1] !== undefined) put(single[2] as string, single[3] as string, single[1])
      else if (single?.[6] !== undefined) put(single[4] as string, single[5] as string, single[6])
      continue
    }
    const [, indent, method, url, others, first] = found as unknown as [string, string, string, string, string, string]
    let what = first.trim()
    const deeper = new RegExp(`^ \\* {${indent.length + 6},}(?!(?:${verbs}) )(\\S.*)$`)
    for (let next = deeper.exec(lines[at + 1] ?? ''); next !== null; next = deeper.exec(lines[at + 1] ?? '')) {
      what += ` ${(next[1] as string).trim()}`
      at += 1
    }
    const [own, ...more] = what.split(new RegExp(` · (?=(?:${verbs}) )`))
    put(method, url, (own as string).trim())
    const parent = url.slice(0, url.lastIndexOf('/'))
    for (const other of others.split(' · ').filter((one) => one !== '')) put(method, `${parent}/${other}`, (own as string).trim())
    for (const one of more) {
      const part = new RegExp(`^(${verbs}) (?:…(/\\S+)\\s*)?(.*)$`).exec(one)
      if (part === null) continue
      const [, verb, tail, said] = part as unknown as [string, string, string | undefined, string]
      // '…/undo' 는 끝 마디를 바꾼 것일 수도, 뒤에 붙인 것일 수도 있습니다. 둘 다 적어 두고 등록된 쪽만 쓰입니다.
      for (const base of tail === undefined ? [url] : [`${url}${tail}`, `${parent}${tail}`]) put(verb, base, said.trim())
    }
  }
  return out
}

const RULE = /^\s*\/\/ ─+ (.+?) ─+$/

/** 등록한 줄 바로 위의 주석, 없으면 그 줄이 든 구역의 제목 */
export function commentAbove(lines: readonly string[], line: number): string {
  const above = lines[line - 2] ?? ''
  const said = /^\s*\/\/ (.+)$/.exec(above)?.[1] ?? /^\s*\/\*\* (.+?) \*\/$/.exec(above)?.[1]
  if (said !== undefined && !RULE.test(above) && !/^\s*\/\/ /.test(lines[line - 3] ?? '')) return said
  for (let at = line - 2; at >= 0; at -= 1) {
    const title = RULE.exec(lines[at] as string)?.[1]
    if (title !== undefined) return `(구역) ${title}`
  }
  return ''
}

/** 등록한 줄부터 그 처리 함수가 끝날 때까지(다음 등록이나 구역의 앞) */
function handlerText(lines: readonly string[], line: number): string {
  let end = line
  while (end < lines.length && !/^\s*app\.(?:get|post|put|patch|delete|route)\b/.test(lines[end] as string) && !RULE.test(lines[end] as string)) end += 1
  return lines.slice(line - 1, end).join('\n')
}

/** 받는 값(parseInput)과 내는 값(응답의 형식)의 스키마 */
export function schemasIn(handler: string): { input: string[]; output: string[] } {
  const names = (pattern: RegExp): string[] => [...new Set([...handler.matchAll(pattern)].map((found) => found[1] as string))]
  return { input: names(/\bparseInput\(\s*(v1\.\w+)/g), output: names(/\bPromise<((?:v1|views)\.\w+)(?:\s*\|[^>]*)?>/g).slice(0, 1) }
}

// ───────────────────────────── 화면에서 부르는 파일 ─────────────────────────────

const METHOD_OF: Record<string, string> = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE' }

/** open 자리의 괄호(또는 꺾쇠)가 닫히는 자리. 글자열 안은 건너뜁니다 */
function closing(text: string, open: number, pair: '()' | '<>' | '{}', stopAtComma = false): number {
  let depth = 0
  for (let at = open; at < text.length; at += 1) {
    const char = text[at] as string
    if (pair !== '<>' && (char === "'" || char === '`')) {
      at = text.indexOf(char, at + 1)
      if (at < 0) return -1
    } else if (pair === '<>' ? char === '<' : '([{'.includes(char)) depth += 1
    else if (pair === '<>' ? char === '>' && text[at - 1] !== '=' : ')]}'.includes(char)) {
      depth -= 1
      if (depth === 0) return at
    } else if (stopAtComma && char === ',' && depth === 1) return at
  }
  return -1
}

/** 주소를 짓는 글을 마디가 ':' 인 주소로. 앞에 빗금이 없는 끼움은 조회 조건이라 거기서 자릅니다 */
function plainUrl(template: string, helpers: ReadonlyMap<string, string>): string {
  let out = ''
  for (let at = 0; at < template.length; at += 1) {
    if (!template.startsWith('${', at)) {
      out += template[at] as string
      continue
    }
    const end = closing(template, at + 1, '{}')
    const helper = helpers.get(/^(\w+)\(/.exec(template.slice(at + 2, end))?.[1] ?? '')
    if (helper !== undefined) out += helper
    else if (out.endsWith('/')) out += ':'
    else break
    at = end
  }
  return out.split('?')[0] as string
}

/** 화면 파일 하나가 부르는 요청: `api.get<…>('/v1/…')` 의 첫 인자에 적힌 주소들 */
export function callsIn(text: string): Array<{ method: string; path: string }> {
  const helpers = new Map<string, string>()
  for (const found of text.matchAll(/^const (\w+) = \([^)]*\)(?:: \w+)? => `([^`]*)`/gm)) helpers.set(found[1] as string, plainUrl(found[2] as string, helpers))
  const out: Array<{ method: string; path: string }> = []
  for (const found of text.matchAll(/\bapi\.(get|post|put|patch|delete)(?=[<(])/g)) {
    let open = (found.index as number) + found[0].length
    if (text[open] === '<') open = closing(text, open, '<>') + 1
    if (text[open] !== '(') continue
    const end = closing(text, open, '()', true)
    const arg = end < 0 ? '' : text.slice(open + 1, end)
    const paths = [...arg.matchAll(/'(\/[^']*)'|`([^`]*)`/g)].map((one) => plainUrl((one[1] ?? one[2]) as string, helpers))
    const helper = helpers.get(/^\s*(\w+)\(/.exec(arg)?.[1] ?? '')
    if (paths.length === 0 && helper !== undefined) paths.push(helper)
    for (const path of paths) if (path.startsWith('/')) out.push({ method: METHOD_OF[found[1] as string] as string, path: `/api${path}` })
  }
  return out
}

/** 화면의 부름을 등록된 요청에 맞춥니다. 끼운 값이 정해진 글자의 자리에 오면(`embedding/${action}`) 그 글자가 같은 파일에 적혀 있을 때만 잇습니다 */
export function matchCall(call: { method: string; path: string }, text: string, routes: readonly RouteRef[]): RouteRef[] {
  const want = segmentsOf(call.path)
  const same = routes.filter((route) => route.method === call.method && segmentsOf(route.url).length === want.length)
  const exact = same.filter((route) => segmentsOf(route.url).every((part, at) => part === want[at]))
  if (exact.length > 0) return exact
  return same.filter((route) => segmentsOf(route.url).every((part, at) => part === want[at] || (want[at] === ':' && text.includes(`'${part}'`))))
}

function webCallers(files: readonly string[], routes: readonly Route[]): Map<Route, string[]> {
  const out = new Map<Route, string[]>()
  for (const file of files) {
    if (!file.startsWith('web/src/') || !isProductCode(file)) continue
    const text = readText(file)
    for (const call of callsIn(text)) {
      for (const route of matchCall(call, text, routes) as Route[]) {
        const known = out.get(route) ?? []
        if (!known.includes(file)) out.set(route, [...known, file])
      }
    }
  }
  return out
}

// ───────────────────────────── 글 ─────────────────────────────

/** 머리말의 첫 문장. '/api/v1 — 분류: …' 이면 줄표 뒤, 아니면 줄표 앞 */
export function areaTitle(text: string): string {
  const first = (/^\/\*\*\n \* (.+)$/m.exec(text)?.[1] ?? '').split(/\. (?=\S)/)[0] as string
  const [before, ...after] = first.split(' — ')
  return (before?.startsWith('/') === true ? after.join(' — ') : (before ?? '')).replace(/\.$/, '').replace(/ 의 원본.*$/, '')
}

const code = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(', ')

export function renderRoutes(routes: readonly Route[], files: readonly string[]): string {
  const said = new Map<string, string>()
  for (const file of files) {
    if (!/^service\/(?:packages\/contract\/src\/(?:v1|views)|apps\/server\/src\/routes)\//.test(file) || !isProductCode(file)) continue
    for (const [key, what] of describedIn(readText(file))) if (!said.has(key)) said.set(key, what)
  }
  const callers = webCallers(files, routes)
  const areas = [...new Set(routes.map((route) => route.file))].sort(byText)
  const parts = [
    '# HTTP 요청 목록',
    '> 읽을 때: 어떤 요청이 있는지, 그 요청을 어느 파일이 받고 화면의 어디서 부르는지 찾을 때',
    GENERATED_NOTE,
    `서버를 조립해 얻은 요청 ${routes.length}개입니다. 요청의 약속과 추적하는 법은 \`guide/api/overview.md\`에 있습니다.`,
    [
      '- 하는 일: 코드의 주석에서 옮긴 것입니다. `(구역)`은 그 요청만의 주석이 없어 코드의 구역 제목을 적은 것이고, 빈 칸은 주석이 없는 것입니다.',
      '- 받는 값, 내는 값: `v1.`은 `service/packages/contract/src/v1/`, `views.`는 `service/packages/contract/src/views/`의 이름입니다. 처리 함수가 바로 검사하는 것만 적었습니다. 함께 쓰는 도우미가 검사하는 것(주소의 `:id` 등)은 빠질 수 있습니다.',
      '- 화면: `api.get` 같은 부름에서 찾은 파일입니다. 비어 있어도 다른 방법으로 부를 수 있습니다.',
    ].join('\n'),
  ]
  for (const file of areas) {
    const text = readText(file)
    const lines = text.split('\n')
    const rows = routes
      .filter((route) => route.file === file)
      .map((route) => {
        const { input, output } = schemasIn(handlerText(lines, route.line))
        return row(`\`${route.method} ${route.url}\``, said.get(keyOf(route.method, route.url)) ?? commentAbove(lines, route.line), `\`${file}\``, code(input), code(output), code(callers.get(route) ?? []))
      })
    parts.push(`## ${areaTitle(text)}`, [head('요청', '하는 일', '등록한 파일', '받는 값', '내는 값', '화면'), ...rows].join('\n'))
  }
  return `${parts.join('\n\n')}\n`
}
