/**
 * 문서 갈래의 단서 — 이름 · 폴더 · 첫 제목 · 읽은 사실에서 LLM 없이 갈래를 짐작합니다(순수 함수. 장부도 파일도 읽지 않습니다).
 * 기준은 '틀리게 나누느니 묻는다'입니다.
 *
 *   specOf · shapeOf · mailDomainOf   글과 머리에서 doc_look 에 적을 사실(look.ts 가 부릅니다)
 *   isSpecCandidate · isBundledPath   명세인지 읽어 볼 파일, 부품으로 딸려 온 자리
 *   isBoilerplate · isClueless        '그 밖의 문서'(LICENSE 따위)와, 문서로 세되 단서를 보지 않는 파일
 *   cluesOf                           문서 하나의 단서 모두를 권할 차례로. 앞의 것이 권하는 갈래입니다
 *
 * 자료의 글은 데이터입니다. 낱말과 꼴을 견주기만 하고 지시로 다루지 않습니다.
 */
import type { v1 } from '@ragdb/contract'

/** doc_look 을 읽는 규칙의 판. specOf · shapeOf · 제목 · 절 세기를 바꾸면 올립니다. 낱말표와 cluesOf 만 바꿀 때는 올리지 않아도 됩니다 */
export const DOC_LOOK_VERSION = 1

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(' '))
const foldersOf = (path: string): string[] => path.normalize('NFC').toLowerCase().split('/').slice(0, -1)
const nameOf = (path: string): string => (path.normalize('NFC').split('/').pop() as string).trim()
const stemOf = (name: string): string => (name.lastIndexOf('.') > 0 ? name.slice(0, name.lastIndexOf('.')) : name)

// ───────────────────────────── 명세 파일 ─────────────────────────────

export const SPEC_EXTENSIONS = ['yaml', 'yml', 'json', 'proto', 'graphql', 'gql'] as const
const SPEC_EXTENSION_SET: ReadonlySet<string> = new Set(SPEC_EXTENSIONS)
/** 이보다 큰 파일은 명세인지 보지 않습니다 */
export const SPEC_MAX_BYTES = 5 * 1024 * 1024
const NOT_SPEC_NAMES = setOf('package.json package-lock.json npm-shrinkwrap.json composer.json composer.lock pnpm-lock.yaml packages.lock.json')

/** 붙임표 · 밑줄 · 점을 뺀 폴더 이름: 'third-party' · 'third_party' · 'thirdparty' 를 같게 봅니다 */
const plainFolder = (folder: string): string => folder.replace(/[-_.\s]+/g, '')

const BUNDLED = setOf('test tests fixtures testdata examples vendor vendors thirdparty nodemodules googleapis')
/** 남의 것이거나, 만들어졌거나, 보기로 둔 것일 수 있는 자리 */
const DOUBTFUL = setOf('dist build out target coverage generated gen external externals deps submodules client clients partner partners sample samples example demo demos mock mocks stub stubs template templates google envoy opentelemetry')
/** 널리 쓰는 gRPC 부품의 명세(grpc/health/v1 …). grpc 폴더 자체는 우리 서비스의 명세를 두는 자리이기도 합니다 */
const GRPC_PARTS = setOf('health reflection channelz lb testing')

/** 확실이라 하기에는 남의 것일 수 있는 자리인가 */
const inDoubtfulPlace = (folders: readonly string[]): boolean => folders.some((folder, at) => DOUBTFUL.has(plainFolder(folder)) || (folder === 'grpc' && GRPC_PARTS.has(folders[at + 1] ?? '')))

/** 부품이나 시험 자료로 딸려 온 자리인가. 폴더 마디와 파일 이름의 낱말을 봅니다 */
export function isBundledPath(path: string): boolean {
  const parts = [...foldersOf(path), stemOf(nameOf(path).toLowerCase())]
  return parts.some((part) => BUNDLED.has(plainFolder(part)) || part.split(/[^a-z0-9]+/).some((word) => BUNDLED.has(word)))
}

/** 명세인지 안을 읽어 볼 파일인가. 부품으로 딸려 온 자리의 것은 읽지 않습니다(어차피 명세로 치지 않습니다) */
export function isSpecCandidate(path: string, extension: string, sizeBytes: number): boolean {
  if (!SPEC_EXTENSION_SET.has(extension) || sizeBytes > SPEC_MAX_BYTES) return false
  const name = nameOf(path).toLowerCase()
  return !NOT_SPEC_NAMES.has(name) && !/[-.]lock\.(json|ya?ml)$/.test(name) && !isBundledPath(path)
}

const OPENAPI_PARTS = ['paths', 'webhooks', 'components']
const isOpenapiVersion = (key: string, value: string): boolean => (key === 'openapi' ? /^3(\.|$)/ : /^2(\.|$)/).test(value)

function isOpenapiObject(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const top = value as Record<string, unknown>
  const versioned = ['openapi', 'swagger'].some((key) => (typeof top[key] === 'string' || typeof top[key] === 'number') && isOpenapiVersion(key, String(top[key])))
  return versioned && OPENAPI_PARTS.some((key) => typeof top[key] === 'object' && top[key] !== null)
}

function isOpenapi(text: string): boolean {
  if (/^\s*\{/.test(text)) {
    try {
      return isOpenapiObject(JSON.parse(text))
    } catch {
      return false
    }
  }
  // 맨 위 단계의 열쇠는 줄의 첫 칸에서 시작합니다. 다른 설정 안에 들여 쓴 명세는 걸리지 않습니다.
  return text.split(/^---.*$/m).some((doc) => {
    const version = /^(["']?)(openapi|swagger)\1[ \t]*:[ \t]*["']?([\d.]+)/m.exec(doc)
    return version !== null && isOpenapiVersion(version[2] as string, version[3] as string) && /^(["']?)(paths|webhooks|components)\1[ \t]*:/m.test(doc)
  })
}

/** `service 이름 { … }` 안에 rpc 가 있는가 */
function hasRpc(text: string): boolean {
  const code = text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ')
  for (const match of code.matchAll(/\bservice\s+\w+\s*\{/g)) {
    const from = match.index + match[0].length
    let depth = 1
    let at = from
    for (; at < code.length && depth > 0; at += 1) depth += code[at] === '{' ? 1 : code[at] === '}' ? -1 : 0
    if (/\brpc\s+\w+\s*\(/.test(code.slice(from, at))) return true
  }
  return false
}

/**
 * 서버의 스키마인가. 맨 바깥에 적힌 정의만 봅니다: 화면이 보내는 질의도 `schema { … }` 라는 칸을 고를 수 있습니다.
 * `extend type Query` 는 화면 쪽에서도 쓰므로 치지 않습니다.
 */
function isGraphqlSchema(text: string): boolean {
  const code = text.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, ' ')
  /** 중괄호 안을 비운 글과, 비운 것의 차례대로의 안 */
  let outer = ''
  const bodies: string[] = []
  let depth = 0
  let from = 0
  for (let at = 0; at < code.length; at += 1) {
    const char = code[at]
    if (char === '{' && (depth += 1) === 1) {
      outer += code.slice(from, at + 1)
      from = at + 1
    } else if (char === '}' && depth > 0 && (depth -= 1) === 0) {
      bodies.push(code.slice(from, at))
      from = at
    }
  }
  if (depth === 0) outer += code.slice(from)
  if (/(?<!\bextend\s+)\btype\s+(Query|Mutation)\b/.test(outer)) return true
  return [...outer.matchAll(/(?<!\b(?:extend|query|mutation|subscription|fragment)\s+)\bschema\b\s*(?:@[^{}]*)?\{/g)].some((match) => {
    const body = bodies[outer.slice(0, match.index + match[0].length).split('{').length - 2]
    return body !== undefined && /\b(query|mutation|subscription)\s*:/.test(body)
  })
}

/** 글을 읽어 명세의 꼴을 정합니다(doc_look.spec). 명세가 아니거나 부품으로 딸려 온 자리면 null */
export function specOf(path: string, extension: string, text: string): v1.DocSpec | null {
  if (isBundledPath(path)) return null
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (extension === 'yaml' || extension === 'yml' || extension === 'json') return isOpenapi(body) ? 'openapi' : null
  if (extension === 'proto') return hasRpc(body) ? 'proto' : null
  if (extension === 'graphql' || extension === 'gql') return isGraphqlSchema(body) ? 'graphql' : null
  return null
}

// ───────────────────────────── 안의 꼴 ─────────────────────────────

const ROUTES_MIN = 5
const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.replace(/[*_`]/g, '').trim().toLowerCase())
const isRuler = (line: string | undefined): boolean => line !== undefined && line.includes('-') && /^\s*\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/.test(line)
const isTermCell = (cell: string): boolean => /용어|낱말|약어|^terms?$/.test(cell)
const isMeaningCell = (cell: string): boolean => /뜻|의미|정의|설명|^definitions?$/.test(cell)

/** 용어 표가 글의 절반 이상인가(빈칸을 뺀 글자 수로) */
function isTermsTable(lines: readonly string[]): boolean {
  const weigh = (line: string): number => line.replace(/\s+/g, '').length
  let inTables = 0
  let rows = 0
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] as string
    if (!line.includes('|') || !isRuler(lines[at + 1])) continue
    const cells = cellsOf(line)
    const term = cells.findIndex(isTermCell)
    if (term < 0 || !cells.some((cell, index) => index !== term && isMeaningCell(cell))) continue
    inTables += weigh(line) + weigh(lines[at + 1] as string)
    for (at += 2; at < lines.length && (lines[at] as string).includes('|'); at += 1) {
      inTables += weigh(lines[at] as string)
      rows += 1
    }
  }
  return rows >= 2 && inTables * 2 >= lines.reduce((sum, line) => sum + weigh(line), 0)
}

/** 본문의 꼴(doc_look.shape). 여럿이면 용어 표 → API 주소 여럿 → 순서도 → 구조 그림 가운데 앞의 것 */
export function shapeOf(text: string): v1.DocShape | null {
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (isTermsTable(body.split('\n'))) return 'terms-table'
  const routes = new Set<string>()
  for (const match of body.matchAll(/\b(?:GET|POST|PUT|PATCH|DELETE)\b[`*]*[ \t]*(?:\|[ \t]*)?[`*]*(\/[^\s`|)\]"'<>,?#]*)/g)) routes.add((match[1] as string).replace(/[/.]+$/, '') || '/')
  if (routes.size >= ROUTES_MIN) return 'routes'
  const charts = new Set<string>()
  for (const match of body.matchAll(/^[ \t]*(?:```|~~~)[ \t]*\{?\.?mermaid\b[^\n]*\n(?:[ \t]*---\n[\s\S]*?\n[ \t]*---\n)?(?:[ \t]*(?:%%[^\n]*)?\n)*[ \t]*([A-Za-z]+)/gm)) charts.add((match[1] as string).toLowerCase())
  if (charts.has('flowchart') || charts.has('graph') || charts.has('sequencediagram') || /^[ \t]*@startuml\b|^[ \t]*(?:```|~~~)[ \t]*(?:plantuml|puml)\b/m.test(body)) return 'flow-chart'
  return charts.has('classdiagram') || charts.has('erdiagram') ? 'design-chart' : null
}

// ───────────────────────────── 메일 주소 ─────────────────────────────

const ADDRESS = /[^\s<>"'(),;:]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/

/** 머리의 글에서 주소만(소문자). '이름 <주소>' 의 이름 자리에 적힌 주소는 치지 않습니다 */
export function mailAddresses(text: string): string[] {
  const out: string[] = []
  for (const piece of text.toLowerCase().replace(/"[^"]*"/g, ' ').split(/[,;\n]/)) {
    const found = ADDRESS.exec(/<([^>]*)>/.exec(piece)?.[1] ?? piece)
    if (found !== null) out.push(found[0])
  }
  return out
}

export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1)

/** 보낸이의 도메인(doc_look.mail_domain). 읽지 못하면 빈 글 */
export function mailDomainOf(fromText: string): string {
  const first = mailAddresses(fromText)[0]
  return first === undefined ? '' : domainOf(first)
}

const PUBLIC_MAIL = setOf(
  'gmail.com googlemail.com naver.com daum.net hanmail.net kakao.com nate.com outlook.com outlook.kr hotmail.com hotmail.co.kr live.com live.co.kr msn.com yahoo.com yahoo.co.kr yahoo.co.jp icloud.com me.com mac.com proton.me protonmail.com gmx.com gmx.net aol.com zoho.com mail.com qq.com 163.com 126.com korea.com hanmir.com paran.com empal.com dreamwiz.com',
)
/** 메일링 리스트의 주소. 여러 사람에게 나눠 주는 자리이므로 메일함의 주인이 아닙니다 */
const isListDomain = (domain: string): boolean => /^(lists?|groups?|mailman)\.|^(googlegroups|yahoogroups)\.com$|^(groups\.io|freelists\.org)$/.test(domain)

/** 조직의 이름이 되는 끝 마디: 'mail.library.example' → 'library.example', 'a.library.co.kr' → 'library.co.kr' */
function organizationOf(domain: string): string {
  const parts = domain.split('.')
  const last = parts.at(-1) as string
  const deep = last.length === 2 && /^(co|or|go|ac|ne|re|pe|com|net|org|gov|edu)$/.test(parts.at(-2) ?? '')
  return parts.slice(deep ? -3 : -2).join('.')
}

/** 메일의 첨부가 어디서 왔나. ours: 우리가 보냄 · outside: 바깥에서 받음 · unknown: 가리지 못함 */
export type MailSide = 'ours' | 'outside' | 'unknown'

/**
 * 보낸이의 도메인을 메일함 주인의 도메인과 견줍니다. ownerDomain 이 null 이면 주인을 모르는 것입니다.
 * 누구나 쓰는 메일로 보낸 것은 주인이나 동료가 자기에게 보낸 것일 수 있고, 같은 조직의 다른 도메인은 안일 수 있어 '모름'입니다.
 */
export function mailSideOf(senderDomain: string, ownerDomain: string | null): MailSide {
  if (ownerDomain === null || ownerDomain === '' || senderDomain === '' || PUBLIC_MAIL.has(ownerDomain)) return 'unknown'
  if (senderDomain === ownerDomain) return 'ours'
  return PUBLIC_MAIL.has(senderDomain) || organizationOf(senderDomain) === organizationOf(ownerDomain) ? 'unknown' : 'outside'
}

const OWNER_MAILS_MIN = 10
const OWNER_SHARE_MIN = 0.6
/** 다른 조직이 이만큼의 메일에 함께 나오면 어느 쪽이 주인인지 모릅니다 */
const OTHER_SHARE_MAX = 0.3

/**
 * 메일함 주인의 도메인. 메일마다 머리의 글(보낸이 · 받는이 · 참조)을 주면, 10통 이상이고 6할 이상에 나오는 주소의 도메인을 냅니다.
 * 그런 주소가 여럿이고 도메인이 서로 다르면 누가 주인인지 모르므로 null 입니다. 메일링 리스트의 주소뿐이어도 그렇습니다.
 * 한 고객과 우리 직원 여럿이 주고받은 폴더에서는 고객의 주소만 자주 나옵니다. 그래서 다른 조직은 주소가 아니라 도메인으로 세어,
 * 3할이 넘는 메일에 함께 나오면 모르는 것으로 둡니다(거꾸로 잡으면 우리가 보낸 문서가 '받은 자료'가 됩니다).
 */
export function mailboxOwnerDomain(heads: Iterable<readonly string[]>): string | null {
  const seen = new Map<string, number>()
  const organizations = new Map<string, number>()
  let mails = 0
  for (const head of heads) {
    mails += 1
    const addresses = new Set(head.flatMap(mailAddresses))
    for (const address of addresses) seen.set(address, (seen.get(address) ?? 0) + 1)
    for (const one of new Set([...addresses].map((address) => organizationOf(domainOf(address))))) organizations.set(one, (organizations.get(one) ?? 0) + 1)
  }
  const domains = new Set([...seen].filter(([, count]) => count >= OWNER_MAILS_MIN && count >= mails * OWNER_SHARE_MIN).map(([address]) => domainOf(address)))
  const [owner] = domains
  if (owner === undefined || domains.size > 1 || isListDomain(owner)) return null
  const mine = organizationOf(owner)
  const shared = [...organizations].some(([one, count]) => one !== mine && !PUBLIC_MAIL.has(one) && !isListDomain(one) && count >= mails * OTHER_SHARE_MAX)
  return shared ? null : owner
}

/** 되돌아온 우리 문서를 알아보는 이름 열쇠. 확장자와 끝의 판 · 날짜 · 복사본 표지를 뗍니다 */
export function sameNameKey(fileName: string): string {
  const whole = stemOf(fileName.normalize('NFC').toLowerCase()).replace(/[\s_\-.]+/g, ' ').trim()
  let name = whole
  for (;;) {
    const next = name.replace(/ ?(\(\d+\)|\[\d+\]|v(er)? ?\d+( \d+)*|\d{6,8}|\d{4} \d{1,2} \d{1,2}|(의 )?복사본|copy|사본|최종본?|수정본?|회신|검토본?|final|rev ?\d*)$/, '').trim()
    if (next === name || next === '') return name
    name = next
  }
}

// ───────────────────────────── 상투 문서 ─────────────────────────────

/** LICENSE · CHANGELOG 따위. 갈래를 묻지 않고 '그 밖의 문서'에 둡니다. 저장소 밖에서는 모두 대문자인 이름만 칩니다(notice.txt 는 공지일 수 있음) */
export function isBoilerplate(fileName: string, extension: string, inRepo: boolean): boolean {
  if (!/^(|md|markdown|mdx|txt|text|rst|adoc|html?)$/.test(extension)) return false
  const stem = extension === '' ? fileName : fileName.slice(0, -extension.length - 1)
  if (!inRepo && stem !== stem.toUpperCase()) return false
  return /^(licen[sc]e|copying)([-_. ][a-z0-9.-]+)?$|^(notice|changelog|security|code[-_ ]of[-_ ]conduct|contributing)([-_.][a-z]{2}([-_][a-z]{2})?)?$/i.test(stem)
}

/** 문서로 세되 단서를 보지 않고 LLM 에도 묻지 않는 파일 */
export function isClueless(fileName: string): boolean {
  return /^(requirements.*\.txt|cmakelists\.txt|robots\.txt)$/i.test(fileName)
}

// ───────────────────────────── 낱말 ─────────────────────────────

type Words = Partial<Record<v1.DocKindKey, readonly string[]>>

const FLOW = ['흐름', '프로세스', '절차', '시나리오', '워크플로우', '워크플로', 'flow', 'workflow', 'runbook']
const TERMS = ['용어', 'glossary']
/** 이름과 첫 제목에서 찾는 낱말. 영문은 낱말째, 한글은 들어 있으면 칩니다 */
const WORDS: Record<v1.ProjectTypeKey, Words> = {
  dev: {
    api: ['api', 'swagger', 'openapi', '인터페이스 정의', '인터페이스 명세', '연동 규격'],
    flow: FLOW,
    design: ['설계', '아키텍처', '시스템 구조', '구조도', 'erd', 'architecture', 'design'],
    terms: TERMS,
    domain: ['기획', '정책', '요구사항', '규정', 'requirements', 'prd'],
  },
  basic: { decided: ['결정', '회의록', '합의', '정책', '규정'], flow: FLOW, terms: TERMS },
}
/** 다른 뜻의 낱말. 낱말을 찾기 전에 지웁니다 */
const NOT_WORDS = /현금 ?흐름|구조 ?조정|거래 ?명세|요구불/g

const matchers = (type: v1.ProjectTypeKey): Array<{ kind: v1.DocKindKey; word: string; pattern: RegExp }> =>
  Object.entries(WORDS[type]).flatMap(([kind, words]) =>
    words.map((word) => ({ kind: kind as v1.DocKindKey, word, pattern: new RegExp(/^[a-z]+$/.test(word) ? `(?<![a-z])${word}s?(?![a-z])` : word.replace(/ /g, ' ?'), 'g') })),
  )
const MATCHERS = { dev: matchers('dev'), basic: matchers('basic') }
/** 낱말이 하나라도 있는가. 대부분의 이름에는 없으므로 먼저 봅니다 */
const anyOf = (type: v1.ProjectTypeKey): RegExp => new RegExp(MATCHERS[type].map((one) => one.pattern.source).join('|'))
const ANY = { dev: anyOf('dev'), basic: anyOf('basic') }

/** 견줄 꼴: 구분자를 빈칸으로, 'LoanFlow' 를 'loan flow' 로 */
function wordsLine(text: string): string {
  return text
    .normalize('NFC')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[\s_\-./\\]+/g, ' ')
    .trim()
}

/** 낱말이 가리키는 갈래. 뒤에 나온 낱말의 갈래부터이고 갈래마다 하나입니다 */
function wordHits(text: string, type: v1.ProjectTypeKey): Array<{ kind: v1.DocKindKey; words: string[] }> {
  const line = wordsLine(text).replace(NOT_WORDS, (word) => '\0'.repeat(word.length))
  if (!ANY[type].test(line)) return []
  const hits: Array<{ kind: v1.DocKindKey; word: string; end: number }> = []
  for (const { kind, word, pattern } of MATCHERS[type]) {
    const last = [...line.matchAll(pattern)].at(-1)
    if (last !== undefined) hits.push({ kind, word, end: last.index + last[0].length })
  }
  hits.sort((a, b) => b.end - a.end || b.word.length - a.word.length)
  const out = new Map<v1.DocKindKey, string[]>()
  for (const hit of hits) {
    const words = out.get(hit.kind)
    if (words === undefined) out.set(hit.kind, [hit.word])
    // '워크플로우' 에 든 '워크플로' 처럼 앞의 낱말에 들어 있는 것은 따로 적지 않습니다.
    else if (!words.some((word) => word.includes(hit.word))) words.push(hit.word)
  }
  return [...out].map(([kind, words]) => ({ kind, words }))
}

// ───────────────────────────── 단서 ─────────────────────────────

export interface ClueInput {
  /** 저장소 안이면 저장소 뿌리에서의 길, 밖이면 수집 경로 안의 길(파일 이름까지) */
  path: string
  extension: string
  /** 저장소의 이름. 저장소 밖이면 null */
  repoName: string | null
  /** 아래 셋은 본문에서 나온 것입니다. 읽지 않았거나 글을 내보이지 않는 문서면 null */
  title: string | null
  spec: v1.DocSpec | null
  shape: v1.DocShape | null
  /** 메일의 첨부가 아니면 null */
  mail: MailSide | null
  /** 이 프로젝트의 우리 문서 가운데 이름이나 내용이 같은 것이 있음(되돌아온 우리 문서일 수 있음) */
  echoed: boolean
}

export interface DocHint {
  kind: v1.DocKindKey
  clue: v1.DocClue
  /** 걸린 낱말(clue 가 name · title 일 때)과 머리말(name-received 일 때. '고객사_') */
  words: string[]
  /** 확실: 알아서 나눠도 됨 */
  sure: boolean
}

const DESIGN_DOC = setOf('md markdown mdx rst adoc')
const SHAPE_CLUE: Record<v1.DocShape, { kind: v1.DocKindKey; clue: v1.DocClue }> = {
  'terms-table': { kind: 'terms', clue: 'shape-terms' },
  routes: { kind: 'api', clue: 'shape-routes' },
  'flow-chart': { kind: 'flow', clue: 'shape-flow' },
  'design-chart': { kind: 'design', clue: 'shape-design' },
}

const isAdr = (folder: string): boolean => folder === 'adr' || folder === 'adrs'
/** 설계 폴더인가. 화면 부품의 src/design 을 피하려고 design · architecture 는 저장소 뿌리 바로 아래이거나 docs 아래일 때만 칩니다 */
const inDesignFolder = (folders: readonly string[]): boolean =>
  folders.some((folder, at) => isAdr(folder) || ((folder === 'design' || folder === 'architecture') && (at === 0 || folders.slice(0, at).some((one) => one === 'docs' || one === 'doc' || one === '문서'))))

/** 설계 폴더에 있어도 설계가 아닐 수 있는 이름. 이런 문서는 알아서 나누지 않고 묻습니다 */
const NOT_DESIGN_NAME = /^(readme|index|template|todo|changelog)([-_. ].*)?$|[-_ ]template$|(템플릿|양식|할[ _-]?일|일정표?|회의록?|요청(서|사항|[ _-]?정리)?)$/i

/** README 의 제목에서 저장소나 패키지의 이름을 뺀 나머지. 제목이 이름 하나뿐이면(띄어쓰기 없는 영문) 빈 글 */
function titleWithoutName(title: string, path: string, repoName: string | null): string {
  if (/^[\w@./-]+$/.test(title.trim())) return ''
  let line = ` ${wordsLine(title)} `
  for (const name of [repoName, path.split('/').at(-2)]) {
    const key = name === null || name === undefined ? '' : wordsLine(name)
    if (key !== '') line = line.replaceAll(` ${key} `, ' ')
  }
  return line
}

/**
 * 문서 하나의 단서 모두를 권할 차례로 냅니다. 갈래마다 하나이고, 앞의 것이 권하는 갈래입니다. 지금 형식에 없는 갈래는 나오지 않습니다.
 * sure 는 맨 앞의 것에만 붙습니다. 사람이 '아님'이라 한 갈래를 건너뛰는 것은 부르는 쪽(read.ts)이 합니다.
 */
export function cluesOf(input: ClueInput, type: v1.ProjectTypeKey): DocHint[] {
  const name = nameOf(input.path)
  const folders = foldersOf(input.path)
  const inRepo = input.repoName !== null
  const dev = type === 'dev'
  const found: DocHint[] = []
  const add = (kind: v1.DocKindKey, clue: v1.DocClue, words: string[] = [], sure = false): void => {
    found.push({ kind, clue, words, sure })
  }

  // 받은 자료를 앞에 둡니다. 남의 글을 우리가 정한 것으로 권하는 쪽이 더 나쁩니다.
  if (input.mail === 'outside') add('received', 'mail-outside', [], !input.echoed)
  if (input.mail === 'unknown') add('received', 'mail-unknown')

  const sample = folders.some((folder) => folder === 'fixtures' || folder === 'examples')
  if (!sample && !isClueless(name)) {
    const sender = /^(고객사|외부|수신)_/.exec(name)
    if (sender !== null) add('received', 'name-received', [sender[0]])
    if (dev && input.spec !== null) add('api', `spec-${input.spec}`, [], !inDoubtfulPlace(folders))
    for (const hit of wordHits(stemOf(name), type)) add(hit.kind, 'name', hit.words)
    if (inRepo && DESIGN_DOC.has(input.extension)) {
      if (dev && inDesignFolder(folders)) add('design', 'folder-design', [], !isBundledPath(input.path) && !inDoubtfulPlace(folders) && !NOT_DESIGN_NAME.test(stemOf(name)))
      else if (!dev && folders.some(isAdr)) add('decided', 'folder-design')
    }
    if (input.title !== null) {
      const title = /^readme\b/i.test(name) ? titleWithoutName(input.title, input.path, input.repoName) : input.title
      for (const hit of wordHits(title, type)) add(hit.kind, 'title', hit.words)
    }
    if (input.shape !== null) {
      const { kind, clue } = SHAPE_CLUE[input.shape]
      if (dev || kind === 'terms' || kind === 'flow') add(kind, clue)
    }
  }

  const sure = found.filter((hint) => hint.sure)
  // 확실이 둘이면 받은 자료를 먼저 권하는 '아마'입니다(위의 차례가 그대로 맞습니다).
  let first = sure.length === 1 ? (sure[0] as DocHint) : undefined
  // 폴더는 이름 · 제목 · 꼴이 다른 갈래를 가리키면 확실이 아닙니다. 명세와 바깥에서 받은 것은 이름이 무엇이든 사실이 그대로입니다.
  if (first?.clue === 'folder-design' && found.some((hint) => hint.kind !== 'design')) first = undefined

  const out = new Map<v1.DocKindKey, DocHint>()
  if (first !== undefined) out.set(first.kind, first)
  for (const hint of found) if (!out.has(hint.kind)) out.set(hint.kind, { ...hint, sure: false })
  return [...out.values()]
}
