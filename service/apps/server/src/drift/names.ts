/**
 * 저장소 이름 색인 — 코드 파일의 글에서 이름을 뽑습니다(정규식 수준. 문법을 풀지 않습니다).
 *
 *   function   함수·메서드의 정의          class   클래스·인터페이스·형·구조체
 *   table      SQL 의 표·뷰                const   상수, 내보낸 이름, enum 의 값, 클래스·형·표의 칸(필드)
 *   api        경로 등록(app.get('/x') · @GetMapping("/x"))과 '/api/…' 글자열(routes.ts). 등록한 것은 메서드를 앞에 적습니다
 *   env        환경 변수 읽기(process.env.X · os.environ['X'] · ${X} · .env.example 의 X=)
 *   config     설정 파일(json · yaml · toml · ini · properties)의 열쇠(점으로 이은 길),
 *              그리고 API 의 앞머리('prefix:/api/v1'), openapi 문서의 주소('openapi:/loans'), 화면의 길('page:/loans')
 *
 * 주석은 걷고 봅니다(code-text.ts) — 주석에만 적힌 이름은 코드에 있는 것이 아닙니다.
 *
 * 값은 뽑지 않습니다 — 이름만입니다(환경 변수의 값, 설정의 값은 장부에 가지 않습니다).
 * 놓치는 정의가 있어도 됩니다: 문서의 이름이 여기에 없으면 낱말 색인으로 한 번 더 찾습니다(drift.ts).
 */
import type { CodeNameKind } from '@ragdb/store'
import { baseOf, extensionOf, withoutComments } from './code-text.ts'
import { apiKey, extractRoutes, OPENAPI_KEY, PAGE_KEY, PREFIX_KEY, routeName } from './routes.ts'

export { apiKey }

export interface CodeName {
  kind: CodeNameKind
  name: string
  key: string
  line: number
}

/** 이름을 뽑는 규칙의 판. 규칙을 바꾸면 올립니다(코드와 문서를 다시 살핍니다) */
export const DRIFT_SCAN_VERSION = 2

const LINE_MAX = 500
const NAMES_MAX = 3000
const CONFIG_KEYS_MAX = 400
const CONFIG_DEPTH = 8

const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor', 'else', 'do', 'try', 'new', 'typeof', 'await', 'async', 'super', 'this', 'import', 'export', 'default',
  'class', 'const', 'let', 'var', 'in', 'of', 'with', 'yield', 'delete', 'throw', 'case', 'get', 'set', 'static', 'public', 'private', 'protected', 'void', 'int', 'string', 'bool',
])

export function identKey(name: string): string {
  return name.toLowerCase()
}

/** 밑줄·대소문자를 걷은 모양(비슷한 이름을 찾을 때) */
export function looseKey(name: string): string {
  return name.toLowerCase().replace(/[_\-.$]/g, '')
}

interface Rule {
  kind: CodeNameKind
  pattern: RegExp
}

// 줄마다 대어 보는 규칙. 어느 언어의 것이든 모두 대어 봅니다(남는 이름은 해가 없습니다 — '있다'고 볼 이름이 늘 뿐입니다).
const DEFINITIONS: readonly Rule[] = [
  { kind: 'function', pattern: /\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*[(<]/g },
  { kind: 'function', pattern: /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=>]+)?=>/g },
  { kind: 'function', pattern: /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/g },
  { kind: 'function', pattern: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/g },
  { kind: 'function', pattern: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[([]/g },
  { kind: 'function', pattern: /\b(?:fun|fn|func|sub)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*[(<]/g },
  { kind: 'function', pattern: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/g },
  { kind: 'function', pattern: /^(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{/g },
  // 클래스 안의 메서드(JS · TS)
  { kind: 'function', pattern: /^\s+(?:(?:public|private|protected|static|async|readonly|override|abstract)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\([^)]*\)\s*(?::\s*[^{;=]+)?\{\s*$/g },
  // 접근 제한자가 붙은 메서드(Java · C# · Kotlin)
  { kind: 'function', pattern: /^\s+(?:(?:public|private|protected|internal|static|final|abstract|synchronized|override|virtual|async|suspend|open)\s+)+(?:[\w<>[\],.?]+\s+)+([A-Za-z_]\w*)\s*\(/g },
  { kind: 'class', pattern: /\b(?:class|interface|enum|record|struct|trait|object|module|protocol)\s+([A-Za-z_$][\w$]*)/g },
  { kind: 'class', pattern: /\btype\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*(?:=|struct\b|interface\b)/g },
  { kind: 'table', pattern: /\bcreate\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:table|view|materialized\s+view)\s+(?:if\s+not\s+exists\s+)?[`"[]?([A-Za-z_][\w.]*)/gi },
  { kind: 'const', pattern: /\b(?:export\s+)?(?:const|static\s+final\s+\w+|final\s+\w+|val|var|let)\s+([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g },
  { kind: 'const', pattern: /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*(?::[^=]+)?=(?!=)/g },
  { kind: 'const', pattern: /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g },
]

/** 칸(필드)과 속성의 정의. 확장자를 보고 댑니다. 낱말 하나짜리 이름(id · name)은 문서의 글과 구분되지 않아 넣지 않습니다 */
const FIELDS: ReadonlyArray<{ ext: RegExp; pattern: RegExp }> = [
  { ext: /^(?:java|cs)$/, pattern: /^\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:private|protected|public|internal|static|final|volatile|transient|readonly)\s+)*(?:[A-Z][\w.]*(?:<[^;=()]*>)?|int|long|boolean|bool|double|float|decimal|char|byte|short|string)(?:\[\]|\?)?\s+([A-Za-z_]\w*)\s*(?:=|;|\{\s*get\b)/ },
  // 몸통이 없는 메서드(인터페이스 · 추상)
  { ext: /^(?:java|cs)$/, pattern: /^\s+(?!return\b|throw\b|new\b|else\b)(?:[\w.]+(?:<[^;=()]*>)?(?:\[\])?\s+)+([A-Za-z_]\w*)\s*\([^()]*\)\s*(?:throws\s[^;{]*)?;/ },
  { ext: /^(?:kt|kts|scala|swift)$/, pattern: /\b(?:val|var|let)\s+([a-z]\w*)\s*[:=]/ },
  { ext: /^pyi?$/, pattern: /^\s+([A-Za-z_]\w*)\s*:\s*[A-Za-z"'][^#]*$/ },
  { ext: /^pyi?$/, pattern: /^\s+([A-Za-z_]\w*)\s*=\s*(?:\w+\.)*(?:Column|mapped_column|relationship|Field|\w+Field|ForeignKey)\(/ },
  { ext: /^pyi?$/, pattern: /^\s+([A-Z][A-Z0-9_]+)\s*=(?!=)/ },
  { ext: /^(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|graphql|proto)$/, pattern: /^\s+(?:readonly\s+)?['"]?([A-Za-z_$][\w$]*)['"]?\??\s*:\s*\S/ },
  { ext: /^prisma$/, pattern: /^\s+([A-Za-z_]\w*)\s+[A-Z]\w*[?[\]]*/ },
  { ext: /^go$/, pattern: /^\s+([A-Z]\w*)\s+[\w.*[\]{}]+(?:\s+`[^`]*`)?\s*$/ },
  { ext: /^rs$/, pattern: /^\s+(?:pub\s+)?([a-z_]\w*)\s*:\s*\S/ },
  { ext: /^sql$/, pattern: /^\s*(?:add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?)?[`"[]?([A-Za-z_]\w*)[`"\]]?\s+(?:big|small|tiny|medium)?(?:int\w*|serial|varchar\w*|nvarchar\w*|char|text|\w+text|numeric|decimal|number|bool\w*|date\w*|time\w*|json\w*|uuid|float|double|real|blob|bytea|enum|bit)\b/i },
]
/** 문서에서 이름으로 알아볼 수 있는 모양: 밑줄이 있거나 대소문자가 섞임 */
const nameLike = (name: string): boolean => name.length >= 4 && (/[^_]_[^_]/.test(name) || (/[a-z]/.test(name) && /[A-Z]/.test(name.slice(1))))

const ENVS: readonly RegExp[] = [
  /\bprocess\.env\.([A-Za-z_]\w*)/g,
  /\bprocess\.env\[\s*['"`]([A-Za-z_]\w*)['"`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Za-z_]\w*)/g,
  /\bos\.environ(?:\.get)?\s*[[(]\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bos\.getenv\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bos\.(?:Getenv|LookupEnv)\(\s*"([A-Za-z_]\w*)"/g,
  /\bSystem\.getenv\(\s*"([A-Za-z_]\w*)"/g,
  /\bEnvironment\.GetEnvironmentVariable\(\s*"([A-Za-z_]\w*)"/g,
  /\b(?:env|getenv|env::var)\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bENV\[\s*['"]([A-Za-z_]\w*)['"]\s*\]/g,
  /\$\{([A-Z][A-Z0-9_]{2,})(?::?[-=?+][^}]*)?\}/g,
]

/** 이름을 뽑지 않는 파일(잠금 파일, 줄인 파일, 지도 파일) */
export function isSkippedCodeFile(path: string): boolean {
  const base = baseOf(path)
  return /(^|[-.])lock(\.json|\.yaml|\.yml)?$/.test(base) || base.endsWith('.lock') || /\.min\.(js|css)$/.test(base) || base.endsWith('.map') || base === 'package-lock.json' || base === 'pnpm-lock.yaml' || base === 'yarn.lock'
}

function configKeysOfJson(text: string): Array<{ key: string; leaf: string }> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return []
  }
  const out: Array<{ key: string; leaf: string }> = []
  const walk = (value: unknown, prefix: string, depth: number): void => {
    if (out.length >= CONFIG_KEYS_MAX || depth > CONFIG_DEPTH || typeof value !== 'object' || value === null || Array.isArray(value)) return
    for (const [leaf, child] of Object.entries(value as Record<string, unknown>)) {
      if (out.length >= CONFIG_KEYS_MAX) return
      if (!/^[A-Za-z_@$][\w.\-/@$]{0,80}$/.test(leaf)) continue
      const key = prefix === '' ? leaf : `${prefix}.${leaf}`
      out.push({ key, leaf })
      walk(child, key, depth + 1)
    }
  }
  walk(parsed, '', 1)
  return out
}

function configNames(ext: string, base: string, lines: readonly string[], text: string): CodeName[] {
  const out: CodeName[] = []
  const add = (key: string, line: number): void => {
    if (out.length < CONFIG_KEYS_MAX) out.push({ kind: 'config', name: key, key: key.toLowerCase(), line })
  }
  if (ext === 'json' || ext === 'jsonc' || ext === 'json5') {
    if (text.length > 512 * 1024) return out
    const lineOf = new Map<string, number>()
    for (const [index, line] of lines.entries()) {
      const found = /^\s*"([^"]+)"\s*:/.exec(line)
      if (found !== null && !lineOf.has(found[1] as string)) lineOf.set(found[1] as string, index + 1)
    }
    for (const { key, leaf } of configKeysOfJson(text)) add(key, lineOf.get(leaf) ?? 1)
    return out
  }
  if (ext === 'yaml' || ext === 'yml') {
    const stack: Array<{ indent: number; key: string }> = []
    for (const [index, raw] of lines.entries()) {
      if (raw.length > LINE_MAX) continue
      const found = /^(\s*)(?:-\s+)?([A-Za-z_][\w.\-/]*)\s*:(?:\s|$)/.exec(raw)
      if (found === null) continue
      const indent = (found[1] as string).length
      while (stack.length > 0 && (stack[stack.length - 1] as { indent: number }).indent >= indent) stack.pop()
      if (stack.length >= CONFIG_DEPTH) continue
      const key = [...stack.map((one) => one.key), found[2] as string].join('.')
      stack.push({ indent, key: found[2] as string })
      add(key, index + 1)
    }
    return out
  }
  if (ext === 'toml' || ext === 'ini' || ext === 'cfg' || ext === 'conf' || ext === 'properties' || base === '.editorconfig') {
    let section = ''
    for (const [index, raw] of lines.entries()) {
      if (raw.length > LINE_MAX) continue
      const head = /^\s*\[+\s*([A-Za-z_][\w.-]*)\s*\]+/.exec(raw)
      if (head !== null) {
        section = head[1] as string
        add(section, index + 1)
        continue
      }
      const found = /^\s*([A-Za-z_][\w.-]*)\s*[=:]/.exec(raw)
      if (found !== null) add(section === '' ? (found[1] as string) : `${section}.${found[1] as string}`, index + 1)
    }
  }
  return out
}

/** 코드 파일 하나의 글에서 이름을 뽑습니다. path 는 구분자 '/' 의 경로(확장자와 파일 이름만 봅니다) */
export function extractCodeNames(path: string, text: string): CodeName[] {
  if (isSkippedCodeFile(path)) return []
  const ext = extensionOf(path)
  const base = baseOf(path)
  const lines = text.split(/\r?\n/)
  const code = withoutComments(path, lines.join('\n')).split('\n')
  const seen = new Set<string>()
  const out: CodeName[] = []
  const add = (kind: CodeNameKind, name: string, key: string, line: number): void => {
    const mark = `${kind}\n${key}`
    if (name === '' || name.length > 200 || seen.has(mark) || out.length >= NAMES_MAX) return
    seen.add(mark)
    out.push({ kind, name, key, line })
  }

  const envFile = base.startsWith('.env') || ext === 'env'
  const dockerfile = base === 'dockerfile' || base.startsWith('dockerfile.') || ext === 'dockerfile'
  const fields = FIELDS.filter((one) => one.ext.test(ext))
  /** enum 의 안: 여는 줄부터 값의 줄이 끝날 때까지 */
  let inEnum = 0
  const enumValues = (part: string, no: number): void => {
    for (const found of part.matchAll(/(?:^|[,{])\s*([A-Z][A-Za-z0-9_]*)\s*(?=[(,;=}{]|$)/g)) add('const', found[1] as string, identKey(found[1] as string), no)
  }
  for (const [index, line] of code.entries()) {
    if (line.length > LINE_MAX || line.trim() === '') continue
    const no = index + 1
    // 환경 변수 본보기 파일(.env.example)의 줄은 정의가 아니라 환경 변수입니다.
    for (const rule of envFile ? [] : DEFINITIONS) {
      rule.pattern.lastIndex = 0
      for (let found = rule.pattern.exec(line); found !== null; found = rule.pattern.exec(line)) {
        const name = found[1] as string
        if (!KEYWORDS.has(name) && name.length >= 2) add(rule.kind, name, identKey(name), no)
        if (found[0] === '') rule.pattern.lastIndex += 1
      }
    }
    for (const one of fields) {
      const found = one.pattern.exec(line)
      if (found !== null && nameLike(found[1] as string) && !KEYWORDS.has(found[1] as string)) add('const', found[1] as string, identKey(found[1] as string), no)
    }
    if (inEnum > 0) {
      enumValues(line, no)
      inEnum = /[;}]\s*$/.test(line) && !/\),?\s*$/.test(line) ? 0 : inEnum - 1
    } else if (ext !== 'py' && ext !== 'sql') {
      const begun = /\benum\s+(?:class\s+)?\w+[^{]*(\{.*)$/.exec(line)
      if (begun !== null) {
        enumValues(begun[1] as string, no)
        inEnum = (begun[1] as string).includes('}') ? 0 : 400
      }
    }
    const table = /__tablename__\s*=\s*["'](\w+)["']|@Table\s*\([^)]*\bname\s*=\s*"(\w+)"|\bdb_table\s*=\s*["'](\w+)["']/.exec(line)
    if (table !== null) {
      const name = (table[1] ?? table[2] ?? table[3]) as string
      add('table', name, identKey(name), no)
    }
    for (const pattern of ENVS) {
      pattern.lastIndex = 0
      for (let found = pattern.exec(line); found !== null; found = pattern.exec(line)) add('env', found[1] as string, identKey(found[1] as string), no)
    }
    if (envFile) {
      const found = /^\s*(?:export\s+)?#?\s*([A-Za-z_]\w*)\s*=/.exec(lines[index] ?? '')
      if (found !== null) add('env', found[1] as string, identKey(found[1] as string), no)
    }
    if (dockerfile) {
      const found = /^\s*(?:ENV|ARG)\s+([A-Za-z_]\w*)/.exec(line)
      if (found !== null) add('env', found[1] as string, identKey(found[1] as string), no)
    }
  }

  const facts = extractRoutes(path, code)
  // 같은 주소를 여러 메서드로 등록한 것은 한 줄로 모읍니다. 메서드를 모르는 등록이 섞이면 모르는 것으로 둡니다.
  const routes = new Map<string, { path: string; line: number; methods: Set<string> | null; unknown: boolean }>()
  for (const route of facts.routes) {
    const key = apiKey(route.path)
    const have = routes.get(key) ?? { path: route.path, line: route.line, methods: null, unknown: false }
    if (route.methods !== null) {
      if (have.methods === null) Object.assign(have, { path: route.path, line: route.line, methods: new Set<string>() })
      if (route.methods.length === 0) have.unknown = true
      for (const method of route.methods) (have.methods as unknown as Set<string>).add(method)
    }
    routes.set(key, have)
  }
  for (const [key, route] of routes) add('api', route.methods === null ? route.path : routeName(route.path, route.unknown ? [] : [...route.methods]), key, route.line)
  for (const one of facts.prefixes) add('config', PREFIX_KEY + one.path, PREFIX_KEY + apiKey(one.path), one.line)
  for (const one of facts.pages) add('config', PAGE_KEY + one.path, PAGE_KEY + apiKey(one.path), one.line)
  for (const one of facts.openapi) add('config', OPENAPI_KEY + one.path, OPENAPI_KEY + apiKey(one.path), one.line)
  for (const one of prefixedEnvs(ext, code)) add('env', one.name, identKey(one.name), one.line)
  for (const name of configNames(ext, base, lines, text)) {
    add(name.kind, name.name, name.key, name.line)
    // Spring 은 설정 열쇠를 환경 변수로도 받습니다(loan.max-days → LOAN_MAXDAYS · LOAN_MAX_DAYS).
    if (/^(?:application|bootstrap)[\w-]*\.(?:ya?ml|properties)$/.test(base) && name.name.includes('.')) {
      const upper = name.name.replace(/\./g, '_').toUpperCase()
      for (const env of new Set([upper.replace(/-/g, ''), upper.replace(/-/g, '_')])) add('env', env, identKey(env), name.line)
    }
  }
  return out
}

/** pydantic 의 설정 클래스: 앞머리(env_prefix)와 칸 이름을 이은 환경 변수 */
function prefixedEnvs(ext: string, code: readonly string[]): Array<{ name: string; line: number }> {
  if (ext !== 'py') return []
  const out: Array<{ name: string; line: number }> = []
  for (const [index, line] of code.entries()) {
    if (!/^class\s+\w+\([^)]*Settings\b/.test(line)) continue
    const fields: Array<{ name: string; line: number }> = []
    let prefix = ''
    for (let at = index + 1; at < code.length && !/^\S/.test(code[at] as string); at += 1) {
      const found = /\benv_prefix\s*=\s*["']([^"']*)["']/.exec(code[at] as string)
      if (found !== null) prefix = found[1] as string
      const field = /^\s+([a-z]\w*)\s*:\s*\w/.exec(code[at] as string)
      if (field !== null) fields.push({ name: field[1] as string, line: at + 1 })
    }
    for (const one of fields) out.push({ name: `${prefix}${one.name}`.toUpperCase(), line: one.line })
  }
  return out
}
