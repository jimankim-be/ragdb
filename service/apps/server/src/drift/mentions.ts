/**
 * 문서에 적힌 이름 뽑기 — 문서의 읽어 낸 글에서 '코드의 이름처럼 생긴 것'을 줄 번호와 함께 뽑습니다(정규식 수준).
 *
 *   file       경로처럼 생긴 것(src/loan/fee.ts · docs/ · 코드 표시 안의 config.yaml)
 *   api        'GET /loans/{id}' 와 '/api/…'
 *   env        대문자와 밑줄로 된 이름(LOAN_DB_URL)
 *   function   코드 표시 안의 이름과 name() 꼴, 밑줄로 이은 이름(late_fee_rule)
 *   class      코드 표시 안의 대문자로 시작하는 이름, …Service · …Controller 같은 꼴
 *   config     코드 표시 안의 점으로 이은 이름(server.port)
 *
 * 코드 표시(백틱, ``` 블록) 안에 적혔는지를 함께 남깁니다 — 안에 적힌 것이 코드의 이름일 가능성이 더 큽니다.
 * 코드 블록 안에서는 경로 · API 주소 · 대문자 이름만 뽑습니다(예시 코드의 낱말을 다 이름으로 치면 헛짚는 것이 많습니다).
 * 같은 이름이 여러 번 나오면 처음 나온 줄만 남깁니다.
 *
 * 지금의 코드를 말하지 않는 줄은 읽지 않습니다: 없앤 것 · 앞으로 할 것 · 취소선, '변경 이력'이나 '계획' 같은 절,
 * 그리고 이름 짓기 본보기(PascalCase.tsx · FooPage). 문서 전체가 그런 글이면(변경 이력 · 회의록 · 계획) 통째로 건너뜁니다.
 */
import type { MentionKind } from '@ragdb/store'
import { isOutputPath } from './known.ts'
import { apiKey, identKey } from './names.ts'

export interface Mention {
  kind: MentionKind
  name: string
  key: string
  line: number
  inCode: boolean
}

const LINE_MAX = 2000
export const MENTIONS_MAX = 400

/** 경로로 볼 확장자(코드 · 설정 · 문서) */
const KNOWN_EXT = new Set([
  'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'kt', 'kts', 'scala', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'rb', 'php', 'swift', 'dart', 'lua', 'sql', 'sh', 'bash',
  'ps1', 'bat', 'cmd', 'html', 'htm', 'css', 'scss', 'less', 'vue', 'svelte', 'graphql', 'proto', 'tf', 'gradle', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties',
  'xml', 'env', 'lock', 'md', 'mdx', 'txt', 'rst', 'csv', 'ipynb', 'ex', 'exs', 'erl', 'clj', 'hs', 'groovy', 'cmake', 'mk', 'example', 'sample', 'tmpl', 'template',
])

const CLASS_SUFFIX = /(?:Service|Controller|Repository|Manager|Handler|Client|Provider|Factory|Config|Utils?|Helper|Dto|DTO|Entity|Model|Api|API|Exception|Error|Component|Module|Store|Hook|Router|Middleware|Adapter|Mapper|Validator|Scheduler|Worker|Job|Queue|Listener|Resolver|Gateway|Processor|Builder|Parser|Writer|Reader|Loader|Policy|Rule|Request|Response)$/

/** 흔해서 코드의 이름으로 보지 않는 대문자 낱말 */
const COMMON_UPPER = new Set(['UTF_8', 'ISO_8601', 'CONTENT_TYPE', 'NOT_FOUND', 'TODO_LIST', 'READ_ME'])

// 폴더와 파일의 이름에는 한글이 올 수 있습니다. Next.js 의 [id] · (group) 도 폴더 이름입니다.
const SEG = '[\\w@.\\-\\[\\]()+가-힣]'
const FILE_PATH = new RegExp(`(?<![\\w@/.:$}~가-힣\\\\\\-])((?:\\.{1,2}/)*(?:${SEG}+/)+[\\w@.\\-+가-힣]+\\.[A-Za-z][A-Za-z0-9]{0,7})(?![\\w/\\-])`, 'g')
const DIR_PATH = new RegExp(`^(?:\\.{1,2}/)*(?:${SEG}+/)+$`)
const BARE_FILE = /^[\w@.\-+가-힣]+\.([A-Za-z][A-Za-z0-9]{0,7})$/
/** 마크다운 링크의 상대 경로: [설계서](./설계서.md#3장) */
const LINK = /\]\((?!https?:|mailto:|#|\/)<?([^)\s>#?]+)(?:[#?][^)\s>]*)?>?(?:\s+"[^"]*")?\)/g
/** '/loans/{id}' 처럼 메서드 없이 코드 표시 안에 적힌 주소. 변수 자리가 있거나 두 마디 이상일 때만 주소로 봅니다 */
const API_ROOTED = /^\/(?:[A-Za-z0-9_\-.:]+|\{[\w:]+\}|<[\w:]+>|\[[\w.]+\])(?:\/(?:[A-Za-z0-9_\-.:]+|\{[\w:]+\}|<[\w:]+>|\[[\w.]+\]))*\/?$/
/** 주소처럼 보이지만 서버의 폴더인 것 */
const SYSTEM_ROOT = /^\/(?:etc|var|usr|opt|home|root|tmp|bin|sbin|lib|dev|proc|sys|mnt|srv|data|app|workspace|Users|Library|Applications|c|d)(?:\/|$)/

/** 파일 이름이 아니라 제품이나 코드인 것: Node.js · Next.js · res.json · console.log */
const PRODUCT_JS = /^(?:node|next|vue|nuxt|react|express|three|d3|chart|moment|day|socket|ember|backbone|alpine|angular|nest|koa|deno|bun|p5|solid|svelte|require|video|discord|electron|pdf|tensorflow|babylon|ace|monaco|highlight|prism|handlebars|mustache|underscore|lodash|jquery|zepto|knockout|meteor|sails|adonis|strapi|gatsby|vite|rollup|webpack|parcel|gulp|grunt)\.js$/i
const CODE_CALL_LIKE = /^(?:res|req|request|response|resp|console|json|this|self|ctx|app|router|window|document|process|module|exports|os|sys|fs|path|math|object|array|string|data|result|err|error|event|e|props|state|user|item|row|obj|fmt|log|logger)\.(?:json|text|html|env|c|h|log|conf|cfg|example|lock|cmd|sample|template|sh|rs|go|cs|md|txt)$/i
/** 이름 짓기 본보기와 자리만 잡은 이름 */
const PLACEHOLDER = /^(?:use)?(?:Foo|Bar|Baz|Qux|Xxx+|Yyy+|Zzz+|Hoge|Some|My|Your|Sample|Dummy)(?=[A-Z_.\-/]|$)|(?:^|[a-z_\-/.])(?:Xxx+|xxx+|XXX+|YYY+|ZZZ+)|^(?:PascalCase|camelCase|kebab-case|snake_case|UPPER_SNAKE_CASE|SCREAMING_SNAKE_CASE|YourClass|your_|my_|foo|bar|baz)/
const BRANCH_DIR = /^(?:feature|feat|fix|bugfix|hotfix|release|chore|refactor|docs?|test|perf|ci|build|style)\//

/** 문서 전체가 지난 일이나 앞으로의 일을 적은 글인가(파일 이름이나 첫 제목으로 봅니다) */
const PAST_OR_PLAN = /변경\s*(?:이력|내역|사항|기록|로그)|수정\s*(?:이력|내역)|개정\s*이력|릴리[스즈]\s*(?:노트|기록|이력)|회의록|(?:주간|월간|일일|정례|킥오프|기획|개발|팀|째\s*주)\s*회의|회의\s*(?:메모|기록|정리)|미팅|회고|장애\s*(?:보고|기록)|업무\s*일지|작업\s*(?:일지|기록)|로드맵|백로그|할\s*일\s*(?:목록|정리)?$|향후|(?:상반기|하반기|개발|추진|이관|마이그레이션|개선|전환|사업|분기|연간|월간|주간|내년|올해)\s*계획|계획(?:서|안)$|제안서?$|기획(?:안|서)$/
const PAST_OR_PLAN_EN = /(?:^|[\s_\-.])(?:changelog|release[\s_-]?notes?|meetings?|minutes|retro(?:spective)?|postmortem|roadmap|backlog|todos?|proposals?|rfc|adr)(?:$|[\s_\-.\d])|(?:^|[\s_\-.])plans?$/i
const PAST_OR_PLAN_STEMS = new Set(['changes', 'history', 'license', 'licence', 'notice', 'authors', 'copying', 'releases', 'contributors', 'credits', 'security'])
const PAST_OR_PLAN_DIR = /(?:^|\/)(?:adrs?|decisions|rfcs?|meetings?|minutes|postmortems?|proposals?|archived?|회의록?|회고|계획)\//i
/** 그 절이 지난 일이나 앞으로의 일을 적은 곳인가 */
const PAST_OR_PLAN_HEADING = /향후|앞으로|(?:^|\s)계획|예정|로드맵|백로그|할\s*일|TODO|미구현|(?:삭제|제거|폐기|변경)된|없앤|없앰|지운\s*것|\b(?:removed|deprecated|roadmap|changelog|future|planned|upcoming|next steps|not implemented)\b/i
/** 지금의 코드를 말하지 않는 줄 */
const NOT_NOW = /없앴|없앰|지웠|(?:삭제|제거|폐기|폐지)\s*(?:했|됨|되었|됐|하였|예정|하기로|완료)|더\s*이상\s*(?:쓰지|사용하지|없)|(?:이제|지금은)\s*(?:없|쓰지|사용하지)|(?:할|될|만들|추가|도입|구현|지원|적용|개발|변경)\s*예정|예정(?:이다|입니다|임|이며|\s*[)\].]|\s*$)|아직\s*(?:없|안|만들지|구현|지원)|미구현|미정|구현\s*전|(?:추가할|더할|새로\s*만들|도입할|바꿀)\s*(?:것|계획|생각)|새로\s*만든다|하기로\s*(?:함|했|한다)|만들기로|계획(?:이다|입니다|임|중)|검토\s*(?:중|예정)|추후|TODO|FIXME|\bWIP\b|\bdeprecated\b|\bremoved\b|\bplanned\b|\bno longer\b|\bnot yet\b|\bcoming soon\b|\bto be (?:added|removed|implemented)\b|예전|옛날|과거에|이전에는|기존에는|(?:으로|로)\s*(?:바꿨|바뀌었|변경됨|변경했|대체됨|대체했)/i
/** 본보기를 드는 줄: 이런 줄의 파일 · 함수 · 클래스는 지어낸 것일 때가 많습니다 */
const EXAMPLE_LINE = /처럼\s*(?:짓|만들|적|씁|쓴|이름|시작)|이름\s*(?:짓|규칙|은\s)|명명\s*규칙|예\s*[):：]|예시|예를\s*들|가령|e\.g\.|for example|naming/i
const API_WITH_METHOD = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[A-Za-z0-9_\-/:{}.<>[\]]*)/g
const API_BARE = /(?<![\w.:/\\-])(\/api\/[A-Za-z0-9_\-/:{}<>[\]]+)/g
const UPPER_SNAKE = /(?<![\w$.-])([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?![\w-])/g
const CALL = /(?<![\w$.])((?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*)\(\)/g
const SNAKE = /(?<![\w$./{-])([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![\w(/.-])/g
const CAMEL_CLASS = /(?<![\w$./-])([A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+)(?![\w(])/g
const IDENT = /^[A-Za-z_$][\w$]*$/
const DOTTED = /^[A-Za-z_$][\w$-]*(?:\.[A-Za-z_$][\w$-]*)+$/

function extOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** 주소(https://…)나 도메인으로 시작하는 것은 경로가 아닙니다 */
function looksLikeHost(path: string): boolean {
  const head = path.replace(/^\.{1,2}\//, '').split('/')[0] ?? ''
  return !head.startsWith('.') && /\.(com|net|org|io|kr|dev|example|co|ai|app|gov|edu)$/i.test(head)
}

function mixedCase(name: string): boolean {
  return /[a-z]/.test(name) && /[A-Z]/.test(name.slice(1))
}

/** 괄호로 감싼 경로에서 짝이 없는 앞 괄호를 뗍니다: '(src/a.ts' → 'src/a.ts' */
function trimPath(path: string): string {
  let out = path
  while (/^[([]/.test(out) && !/^\([^)]*\)|^\[[^\]]*\]/.test(out)) out = out.slice(1)
  return out
}

/** 바뀐 내역 · 회의록 · 계획처럼, 지금 코드에 없는 이름이 적혀 있는 것이 당연한 문서인가 */
export function isPastOrPlan(path: string, text: string): boolean {
  const slashed = path.replace(/\\/g, '/')
  const file = slashed.slice(slashed.lastIndexOf('/') + 1)
  const stem = file.replace(/\.[A-Za-z0-9]+$/, '')
  if (PAST_OR_PLAN_STEMS.has(stem.toLowerCase()) || PAST_OR_PLAN_DIR.test(slashed) || PAST_OR_PLAN.test(stem.replace(/[_-]/g, ' ')) || PAST_OR_PLAN_EN.test(stem)) return true
  if (/^(?:readme|index)/i.test(stem)) return false
  const title = /^\s{0,3}#\s+(.+)$/m.exec(text.slice(0, 2000))?.[1] ?? ''
  return PAST_OR_PLAN.test(title.trim()) || PAST_OR_PLAN_EN.test(title.trim())
}

export function fileKey(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^(\.\.\/)+/, '').toLowerCase()
}

/** 문서의 글에서 이름을 뽑습니다 */
export function extractMentions(text: string): Mention[] {
  const out: Mention[] = []
  const seen = new Set<string>()
  let exampleLine = false
  const add = (kind: MentionKind, name: string, key: string, line: number, inCode: boolean): void => {
    if (kind !== 'api' && kind !== 'env' && (exampleLine || PLACEHOLDER.test(name.slice(name.lastIndexOf('/', name.length - 2) + 1)))) return
    if (kind === 'file' && isOutputPath(key)) return
    if (out.length >= MENTIONS_MAX || name.length < 3 || name.length > 200) return
    // 함수와 클래스는 같은 이름이면 한 번만(둘 다 '식별자'로 견줍니다)
    const method = kind === 'api' ? (/^[A-Z]+(?= )/.exec(name)?.[0] ?? '') : ''
    const mark = `${kind === 'class' ? 'function' : kind}\n${key}\n${method}`
    if (seen.has(mark)) return
    // 메서드 없이 또 적힌 주소는 앞에 적힌 것과 같은 말입니다.
    if (kind === 'api') {
      if (method === '' && [...seen].some((one) => one.startsWith(`api\n${key}\n`))) return
    }
    seen.add(mark)
    out.push({ kind, name, key, line, inCode })
  }

  /** 메서드 없이 적힌 주소. 표의 다른 칸에 메서드가 하나 적혀 있으면 그 메서드로 봅니다 */
  let rowMethod = ''
  const addPath = (kind: 'api', path: string, key: string, line: number, inCode: boolean): void => add(kind, rowMethod === '' ? path : `${rowMethod} ${path}`, key, line, inCode)

  /** 어디에 적혔든 뽑는 것: 경로 · API 주소 · 대문자 이름 */
  const shapes = (part: string, line: number, inCode: boolean): void => {
    for (const found of part.matchAll(FILE_PATH)) {
      const path = trimPath(found[1] as string)
      const before = part.slice(Math.max(0, (found.index ?? 0) - 3), found.index ?? 0)
      if (before.endsWith('://') || looksLikeHost(path) || !KNOWN_EXT.has(extOf(path)) || BRANCH_DIR.test(path) && !path.includes('.')) continue
      add('file', path, fileKey(path), line, inCode)
    }
    for (const found of part.matchAll(API_WITH_METHOD)) {
      const path = found[2] as string
      if (path.length > 1 && !path.includes('...')) add('api', `${found[1] as string} ${path}`, apiKey(path), line, inCode)
    }
    for (const found of part.matchAll(API_BARE)) if (!(found[1] as string).endsWith('/')) addPath('api', found[1] as string, apiKey(found[1] as string), line, inCode)
    for (const found of part.matchAll(UPPER_SNAKE)) {
      const name = found[1] as string
      if (name.length >= 5 && !COMMON_UPPER.has(name)) add('env', name, identKey(name), line, inCode)
    }
  }

  /** 코드 표시(백틱) 하나의 안 */
  const span = (raw: string, line: number): void => {
    const token = raw.trim().replace(/^[$>]\s+/, '')
    if (token === '' || token.length > 200) return
    shapes(token, line, true)
    if (/\s/.test(token)) return
    if (token.startsWith('/')) {
      const parts = token.split('/').filter((part) => part !== '')
      const dynamic = parts.some((part) => /^[:{<[]/.test(part))
      if (API_ROOTED.test(token) && !SYSTEM_ROOT.test(token) && (!token.startsWith('/api/') || token.endsWith('/')) && (dynamic || (parts.length >= 1 && !KNOWN_EXT.has(extOf(token))))) addPath('api', token, apiKey(token), line, true)
      return
    }
    if (DIR_PATH.test(token)) {
      if (!looksLikeHost(token) && !BRANCH_DIR.test(token)) add('file', token, fileKey(token), line, true)
      return
    }
    const bare = BARE_FILE.exec(token)
    if (bare !== null && KNOWN_EXT.has((bare[1] as string).toLowerCase()) && !token.includes('/')) {
      if (PRODUCT_JS.test(token) || CODE_CALL_LIKE.test(token) || looksLikeHost(token)) return
      add('file', token, fileKey(token), line, true)
      return
    }
    const call = /^((?:[A-Za-z_$][\w$]*\.)*)([A-Za-z_$][\w$]*)\([^()]*\)$/.exec(token)
    if (call !== null) {
      const owner = (call[1] as string).replace(/\.$/, '').split('.').pop() ?? ''
      if (owner !== '' && /^[A-Z]/.test(owner) && mixedCase(owner)) add('class', owner, identKey(owner), line, true)
      const name = call[2] as string
      if (name.length >= 3 && !/^[a-z]+\.$/.test(call[1] as string) || mixedCase(name) || name.includes('_')) add('function', name, identKey(name), line, true)
      return
    }
    if (IDENT.test(token)) {
      if (/^[A-Z][A-Z0-9_]*$/.test(token)) return // 대문자 이름은 shapes 가 뽑았습니다
      if (token.length >= 4 && (mixedCase(token) || token.includes('_'))) add(/^[A-Z]/.test(token) ? 'class' : 'function', token, identKey(token), line, true)
      return
    }
    if (DOTTED.test(token) && !KNOWN_EXT.has(extOf(token))) {
      const parts = token.split('.')
      const last = parts[parts.length - 1] as string
      // Class.method 꼴이면 클래스와 함수로, 소문자로만 이은 것은 설정 열쇠로 봅니다.
      if (/^[A-Z]/.test(parts[0] as string) && mixedCase(parts[0] as string)) {
        add('class', parts[0] as string, identKey(parts[0] as string), line, true)
        if (last.length >= 4 && (mixedCase(last) || last.includes('_'))) add('function', last, identKey(last), line, true)
      } else add('config', token, token.toLowerCase(), line, true)
    }
  }

  /** 코드 표시 밖의 글: 이름() 꼴, 밑줄로 이은 이름, …Service 같은 클래스 이름 */
  const prose = (part: string, line: number): void => {
    for (const found of part.matchAll(CALL)) {
      const name = ((found[1] as string).split('.').pop() ?? '') as string
      if ((name.length >= 3 && !/^[a-z]+\.[a-z]+$/.test(found[1] as string)) || mixedCase(name) || name.includes('_')) add('function', name, identKey(name), line, false)
    }
    for (const found of part.matchAll(SNAKE)) {
      const name = found[1] as string
      if (name.length >= 8) add('function', name, identKey(name), line, false)
    }
    for (const found of part.matchAll(CAMEL_CLASS)) {
      const name = found[1] as string
      if (CLASS_SUFFIX.test(name) && name.length >= 8) add('class', name, identKey(name), line, false)
    }
  }

  let fenced = false
  /** 지난 일 · 앞으로의 일을 적은 절의 제목 깊이. 같은 깊이나 얕은 제목이 나오면 끝납니다 */
  let skipping = 0
  const lines = text.replace(/<!--[\s\S]*?-->/g, (hidden) => hidden.replace(/[^\n]/g, ' ')).split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    if (out.length >= MENTIONS_MAX) break
    const no = index + 1
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced
      continue
    }
    if (raw.length > LINE_MAX || raw.trim() === '') continue
    if (!fenced) {
      const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(raw)
      if (heading !== null) {
        const depth = (heading[1] as string).length
        if (skipping === 0 || depth <= skipping) skipping = depth > 1 && PAST_OR_PLAN_HEADING.test(heading[2] as string) ? depth : 0
      }
    }
    if (skipping > 0 || NOT_NOW.test(raw)) continue
    exampleLine = !fenced && EXAMPLE_LINE.test(raw)
    const methods = raw.trimStart().startsWith('|') ? [...raw.matchAll(/\|\s*`?(GET|POST|PUT|PATCH|DELETE)`?\s*(?=\|)/g)] : []
    rowMethod = methods.length === 1 ? (methods[0]?.[1] as string) : ''
    if (fenced) {
      shapes(raw, no, true)
      continue
    }
    // 백틱 안과 밖을 가릅니다.
    const now = raw.replace(/~~[^~]*~~/g, (struck) => ' '.repeat(struck.length))
    // 링크는 본보기를 드는 줄에 있어도 실제 파일을 가리킵니다.
    const example = exampleLine
    exampleLine = false
    for (const found of now.matchAll(LINK)) {
      let path = found[1] as string
      try {
        path = decodeURIComponent(path)
      } catch {
        // 풀 수 없으면 적힌 그대로 봅니다.
      }
      if (KNOWN_EXT.has(extOf(path)) && !looksLikeHost(path)) add('file', path.startsWith('.') ? path : `./${path}`, fileKey(path), no, false)
    }
    exampleLine = example
    // 표에서 메서드의 옆 칸에 그냥 적힌 주소
    if (rowMethod !== '') for (const found of now.matchAll(/\|\s*(\/[^\s|`]+)\s*(?=\|)/g)) if (API_ROOTED.test(found[1] as string)) addPath('api', found[1] as string, apiKey(found[1] as string), no, false)
    let outside = ''
    let at = 0
    for (const found of now.matchAll(/`([^`\n]+)`/g)) {
      outside += `${now.slice(at, found.index ?? 0)} `
      at = (found.index ?? 0) + found[0].length
      span(found[1] as string, no)
    }
    outside += now.slice(at)
    // 링크의 주소는 위에서 읽었습니다.
    outside = outside.replace(/\]\([^)]*\)/g, '] ')
    shapes(outside, no, false)
    prose(outside, no)
  }
  return out
}
