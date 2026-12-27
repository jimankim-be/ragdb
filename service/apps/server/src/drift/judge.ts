/**
 * 문서 하나의 판정 — 적힌 이름마다 '지금 코드에 있나'를 보고, 없으면 틀렸다고 볼 근거가 있는지를 가립니다.
 *
 * 확실함(high)은 근거가 있을 때만 붙입니다:
 *   전에 이 코드에 있던 이름 · 파일이 없어졌다 / 파일이 다른 폴더로 옮겨졌다 / 같은 폴더의 같은 종류 파일은 다 있는데 이것만 없다 /
 *   같은 주소가 다른 메서드로만 있다 / 같은 갈래의 주소는 있는데 이것만 없다 / 한 낱말만 살짝 다른 정의가 있다 /
 *   클래스는 있는데 그 메서드가 저장소 어디에도 없다.
 * 나머지는 '찾지 못함'일 뿐이라 low 로 둡니다(세기만 하고 앞에 내세우지 않습니다).
 * 견줄 까닭이 없는 것(라이브러리의 이름, .gitignore 에 걸리는 파일, 표준 환경 변수)은 unlinked 입니다.
 */
import type { ItemId, WorkspaceId } from '@ragdb/contract'
import { toIsoDateKst, toPathKey, type Scope, type SearchIndex } from '@ragdb/core'
import { searchWords } from '@ragdb/search'
import { num, numOrNull, type DocMentionTable, type MentionStatus, type Store } from '@ragdb/store'
import { extensionOf, lineOfName, lineOfSegment, withoutComments } from './code-text.ts'
import type { ApiRow, Evidence, FileRow, Group, World } from './evidence.ts'
import { isKnownName, isOrdinaryFile } from './known.ts'
import { looseKey } from './names.ts'
import { isGenericPart, matchRoute, partsOf } from './routes.ts'

const CHUNK = 300
const CODE_KIND = /^code\/(?:code|config|test)$/
const SEARCH_HITS = 20
const TEXT_CACHE = 60

export interface NameRow {
  kind: string
  name: string
  name_key: string
  item_id: ItemId
  line: number
  gone_at: number | null
}

export interface Verdict {
  status: MentionStatus
  confidence: 'high' | 'low' | null
  evidence: string | null
  refItemId: ItemId | null
  refLine: number | null
  refGoneAt: number | null
  suggestion: string | null
}

export interface JudgedDoc {
  id: ItemId
  repoId: string | null
  path: string
  sha256: string | null
}

const present = (refItemId: ItemId | null, refLine: number | null): Verdict => ({ status: 'present', confidence: null, evidence: null, refItemId, refLine, refGoneAt: null, suggestion: null })
const unjudged: Verdict = { status: 'unlinked', confidence: null, evidence: null, refItemId: null, refLine: null, refGoneAt: null, suggestion: null }
const unsure = (evidence: string, suggestion: string | null = null): Verdict => ({ status: 'absent', confidence: 'low', evidence, refItemId: null, refLine: null, refGoneAt: null, suggestion })
const sure = (evidence: string, suggestion: string | null = null, refItemId: ItemId | null = null, refLine: number | null = null): Verdict => ({ status: 'absent', confidence: 'high', evidence, refItemId, refLine, refGoneAt: null, suggestion })

const snake = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
/** 여러 낱말로 된, 우연히 겹치기 어려운 이름 */
const distinctive = (name: string): boolean => name.length >= 5 && (/[^_.]_[^_]/.test(name) || (/[a-z]/.test(name) && /[A-Z]/.test(name.slice(1))) || name.length >= 9 || /[./]/.test(name))

/** 앞으로 만들 것이거나 다른 곳의 것을 말하는 줄: 없는 것이 당연할 수 있어 확실하다고 하지 않습니다 */
const ELSEWHERE = /외부|업체|타사|다른\s*(?:시스템|저장소|팀|서비스|프로젝트)|별도(?:의)?\s*(?:시스템|저장소|서비스)|게이트웨이|라이브러리|프레임워크|서버에만|사내\s|플러그인|공급자|제공하는|third[- ]party|external|vendor|upstream/i
const CREATING = /만들(?:어|고|면|기|려면|\s*때|습니다|세요)|만듭니다|만든다|추가(?:하려면|하면|할\s*때|하세요|합니다|한다)|생성(?:합니다|한다|됩니다|된다|하세요|하면)|복사|새\s*(?:파일|화면|컴포넌트|모듈|페이지)|내려받|저장(?:합니다|됩니다|된다)|\b(?:create|add a|adding|copy|touch|cp|mv|generate[sd]?|output)\b|>\s*\S+$/i
/** 받는 사람마다 만들어 쓰는 파일 */
const LOCAL_FILE = /(?:^|[._-])(?:local|secrets?|credentials?|private|override|generated|gen)(?=[._-]|$)|\.(?:log|lock|min\.js|min\.css|example|sample|template|tmpl)$|^\.env/i

/** 이름을 낱말로: calcLateFee · calc_late_fee → [calc, late, fee] */
export const wordsOf = (name: string): string[] => snake(name).replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').split(/[_\-.$]+/).filter((word) => word !== '')

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min((row[j] as number) + 1, (next[j - 1] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length] as number
}

/** 낱말 하나가 '살짝' 다른가: 줄임(calc ↔ calculate) · 복수형 · 오타. 뜻이 반대인 짝(include ↔ exclude)은 앞머리가 달라 빠집니다 */
export function closeWords(a: string, b: string): boolean {
  if (a === b || /\d/.test(a + b)) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long === `${short}s` || long === `${short}es`) return short.length >= 3
  if (short.length >= 3 && long.length - short.length >= 2 && long.startsWith(short)) return /^(?:calc|calculate|calculation|config|configuration|init|initialize|auth|authenticate|authentication|info|information|param|parameter|msg|message|req|request|res|response|noti|notification|admin|administrator|repo|repository|desc|description|max|maximum|min|minimum|num|number|cat|category|doc|document|lib|library|temp|temporary|prev|previous|spec|specification|env|environment|exec|execute|gen|generate|gen|sync|synchronize|async|asynchronous|del|delete|avg|average|dir|directory|ref|reference|stat|statistics|val|value|validate|sub|subscription|perm|permission|org|organization|app|application|dev|development|prod|product|production|proc|process|eval|evaluate|impl|implementation|conn|connection|trans|transaction|dept|department|emp|employee|cust|customer|qty|quantity|amt|amount|addr|address|acct|account)$/.test(long)
  if (short.length < 5 || a.slice(0, 2) !== b.slice(0, 2)) return false
  return distance(a, b) <= (short.length >= 8 ? 2 : 1)
}

const broadKind = (kind: string): string => (kind === 'function' ? 'function' : kind === 'class' ? 'class' : kind === 'env' || kind === 'const' ? 'const' : kind)

/**
 * 이 클래스가 적히지 않은 메서드를 물려받거나 만들어 받을 수 있나. 상속은 클래스를 정의한 자리에서만 봅니다 — 바로 다음 줄의 함수 정의를
 * 상속으로 읽지 않습니다. line 은 1부터.
 */
export function mayInherit(path: string, lines: readonly string[], line: number): boolean {
  const from = lines.slice(line - 1, line + 5).join('\n')
  if (/\.pyi?$/i.test(path)) {
    if (/^\s*@(?!(?:dataclasses\.)?dataclass\b)/.test(lines[line - 2] ?? '')) return true
    return /^\s*class\s+\w+\s*(?:\[[^\]]*\]\s*)?\(\s*(?!\)|object\s*,?\s*\))/.test(from)
  }
  const above = lines.slice(Math.max(0, line - 8), line - 1).join('\n')
  const head = from.split('{')[0] as string
  return /\b(?:extends|implements|with)\b|\bclass\s+\w+\s*(?:\(\s*\w|:\s*\w)|@(?:Data|Getter|Setter|Builder|Value|Accessors|Delegate|SuperBuilder|With)\b/.test(`${above}\n${head}`) || /\)\s*:/.test(head)
}

export interface JudgeDeps {
  db: Store['db']
  search: SearchIndex
  world: World
  /** 작업 공간 전체를 보는 범위 */
  workspace: Scope
  textOf(sha256: string): Promise<string | null>
}

export interface Judge {
  judge(doc: JudgedDoc, mentions: readonly DocMentionTable[], names: ReadonlyMap<string, readonly NameRow[]>): Promise<Verdict[]>
  /** 주석을 걷은 글 */
  codeOf(file: FileRow): Promise<string | null>
}

/** judge 가 볼 이름 색인의 열쇠들 */
export function nameKeysOf(mentions: readonly DocMentionTable[]): Set<string> {
  const keys = new Set<string>()
  for (const one of mentions) {
    if (one.kind === 'file' || one.kind === 'api') continue
    keys.add(one.name_key)
    keys.add(looseKey(one.name))
    keys.add(snake(one.name))
    const getter = /^(?:get|set|is|has|with)([A-Z]\w*)$/.exec(one.name)
    if (getter !== null) keys.add((getter[1] as string).toLowerCase())
    if (one.kind === 'config') {
      const last = one.name.split('.').pop() as string
      keys.add(last.toLowerCase())
      keys.add(looseKey(last))
    }
  }
  return keys
}

export function createJudge(deps: JudgeDeps): Judge {
  const { db, search, world, workspace, textOf } = deps
  const ws: WorkspaceId = workspace.workspaceId
  const usage = new Map<string, { itemId: ItemId; line: number } | null>()
  const texts = new Map<string, string | null>()
  const similarOf = new Map<string, Promise<Map<string, NameRow[]>>>()
  const seenPaths = new Map<string, boolean>()

  async function codeOf(file: FileRow): Promise<string | null> {
    if (file.sha256 === null) return null
    const key = `${file.sha256}\n${extensionOf(file.path)}`
    const have = texts.get(key)
    if (have !== undefined) return have
    const text = await textOf(file.sha256)
    const code = text === null ? null : withoutComments(file.path, text.replace(/\r\n/g, '\n'))
    if (texts.size >= TEXT_CACHE) texts.delete(texts.keys().next().value as string)
    texts.set(key, code)
    return code
  }

  /** 낱말 색인에서 후보를 찾고, 주석을 걷은 글에 이름이 글자 그대로 있는지 다시 봅니다 */
  async function usedInCode(ev: Evidence, word: string, find: (code: string) => number | null, mark = 'name'): Promise<{ itemId: ItemId; line: number } | null> {
    const q = word.replace(/["*]/g, ' ').trim()
    if (q.length < 3) return null
    const key = `${ev.key}\n${mark}\n${q}`
    const cached = usage.get(key)
    if (cached !== undefined) return cached
    let found: { itemId: ItemId; line: number } | null = null
    const result = await searchWords(search, workspace, { q: `"${q}"`, limit: SEARCH_HITS, maxSnippets: 1, accept: (item) => CODE_KIND.test(item.kind) && ev.has(item.itemId) !== undefined })
    for (const hit of result.status === 'ok' ? result.value.hits : []) {
      const file = ev.has(hit.itemId)
      if (file === undefined || !CODE_KIND.test(file.kind) || file.vanishedAt !== null) continue
      const code = await codeOf(file)
      if (code === null || /^\s*["']?(?:openapi|swagger)["']?\s*:/m.test(code.slice(0, 2000))) continue
      const line = find(code)
      if (line === null) continue
      found = { itemId: file.id, line }
      break
    }
    usage.set(key, found)
    return found
  }

  /** 받기가 이 경로를 보았는데 넣지 않은 것인가(제외 규칙 · 너무 큼 · 비밀 의심). 최근 묶음 몇 개만 봅니다 */
  async function seenButNotReceived(sourceId: string, path: string): Promise<boolean> {
    const key = `${sourceId}\n${path}`
    const have = seenPaths.get(key)
    if (have !== undefined) return have
    const batches = await db.selectFrom('batch').select('id').where('source_id', '=', sourceId as never).where('workspace_id', '=', ws).orderBy('started_at', 'desc').limit(3).execute()
    const row = batches.length === 0 ? undefined : await db.selectFrom('batch_entry').select('id').where('batch_id', 'in', batches.map((one) => one.id)).where('path_key', '=', toPathKey(path)).limit(1).executeTakeFirst()
    seenPaths.set(key, row !== undefined)
    return row !== undefined
  }

  // ───────────────────────────── 파일 ─────────────────────────────

  function resolvePath(dir: string, path: string): string | null {
    const out = dir === '' ? [] : dir.split('/')
    for (const part of path.split('/')) {
      if (part === '..') {
        if (out.length === 0) return null
        out.pop()
      } else if (part !== '.' && part !== '') out.push(part)
    }
    return out.join('/')
  }

  async function judgeFile(doc: JudgedDoc, ev: Evidence, one: DocMentionTable, lineText: (line: number) => Promise<string>): Promise<Verdict> {
    const raw = one.name.replace(/\\/g, '/').toLowerCase()
    const isDir = one.name_key.endsWith('/')
    const key = one.name_key.replace(/\/+$/, '')
    const docPath = doc.path.replace(/\\/g, '/').toLowerCase()
    const docDir = docPath.includes('/') ? docPath.slice(0, docPath.lastIndexOf('/')) : ''
    const home = ev.own
    const root = home === null ? '' : home.root
    const targets = [...new Set([resolvePath(docDir, raw), resolvePath(root.replace(/\/$/, ''), key)].filter((path) => path !== null))]

    if (isDir) {
      for (const group of ev.groups) for (const [dir, exts] of group.dirs) if (targets.includes(dir) || dir === key || dir.endsWith(`/${key}`)) return present(exts.size === 0 ? null : (([...group.files.values()].find((file) => file.vanishedAt === null && file.lower.startsWith(`${dir}/`)) as FileRow | undefined)?.id ?? null), null)
      if (home !== null && (await world.ignored(home, `${root}${key}/`))) return unjudged
      for (const group of ev.groups) {
        const gone = [...group.files.values()].find((file) => file.vanishedAt !== null && (`/${file.lower}`.includes(`/${key}/`)))
        if (gone !== undefined && key.includes('/')) return { ...sure('이 폴더 아래의 파일이 모두 사라졌습니다.', null, gone.id), status: 'gone', refGoneAt: gone.vanishedAt }
      }
      return unsure('받은 자료에 이 폴더가 없습니다.')
    }

    const base = key.slice(key.lastIndexOf('/') + 1)
    const same = ev.groups.flatMap((group) => (group.byBase.get(base) ?? []).filter((file) => group.key !== '-' || ev.has(file.id) !== undefined))
    const matches = (file: FileRow): boolean => targets.includes(file.lower) || file.lower === key || file.lower.endsWith(`/${key}`)
    const hit = same.find((file) => file.vanishedAt === null && targets.includes(file.lower)) ?? same.find((file) => file.vanishedAt === null && matches(file))
    if (hit !== undefined) return present(hit.id, null)
    if (LOCAL_FILE.test(base) || (home !== null && (await world.ignored(home, `${root}${key}`)))) return unjudged

    const live = same.filter((file) => file.vanishedAt === null)
    const suggestion = live.length === 0 ? null : `같은 이름의 파일: ${live.slice(0, 2).map((file) => file.path).join(', ')}`
    const gone = same.filter((file) => file.vanishedAt !== null && matches(file)).sort((a, b) => num(b.vanishedAt) - num(a.vanishedAt))[0]
    const goneFile = (): Verdict | null => {
      if (gone === undefined) return null
      if (!key.includes('/') && live.length > 0) return present((live[0] as FileRow).id, null)
      const when = gone.vanishedAt === null ? '' : `${toIsoDateKst(gone.vanishedAt)}에 `
      return { status: 'gone', confidence: 'high', evidence: `전에는 ${gone.path} 에 있었고, ${when}다시 받았을 때 없어졌습니다.`, refItemId: gone.id, refLine: null, refGoneAt: gone.vanishedAt, suggestion }
    }
    // 저장소 밖의 문서는 경로의 끝만 같은 남의 파일일 수 있습니다. 그 문서의 곁에 있는 폴더부터 보고, 그다음에 씁니다.
    const own = home !== null || (gone !== undefined && targets.includes(gone.lower) && gone.sourceId === ev.has(doc.id)?.sourceId)
    const lost = own ? goneFile() : null
    if (lost !== null) return lost
    const linked = /^\.{1,2}\//.test(raw)
    const text = await lineText(one.line)
    const doubtful = ELSEWHERE.test(text) || CREATING.test(text)
    const near = home !== null ? [home] : ev.groups
    const segments = key.split('/').slice(0, -1)

    // 같은 이름의 파일이 다른 폴더에 있음(폴더 이름 하나는 겹쳐야 합니다 — 남의 저장소의 경로일 수 있습니다)
    if (!isOrdinaryFile(base) && !ELSEWHERE.test(text) && (segments.length > 0 || linked)) {
      const moved = near.flatMap((group) => group.byBase.get(base) ?? []).filter((file) => file.vanishedAt === null && (linked || segments.some((part) => `/${file.lower.slice(root.length)}`.includes(`/${part}/`))))
      if (moved.length > 0 && moved.length <= 3) return sure('적힌 경로에는 없고, 같은 이름의 파일이 다른 곳에 있습니다(옮긴 것으로 보입니다).', suggestion, (moved[0] as FileRow).id)
    }
    // 그 폴더와 같은 종류의 파일은 있는데 이 파일만 없음
    if (segments.length > 0 && !doubtful && ev.groups.some((group) => group.hasCode)) {
      const ext = extensionOf(base)
      const dir = segments.join('/')
      for (const group of near) {
        const parents = targets.map((path) => path.slice(0, Math.max(0, path.lastIndexOf('/')))).filter((path) => path !== root.replace(/\/$/, '') && path !== '')
        const folder = [...group.dirs].find(([path, exts]) => exts.has(ext) && (parents.includes(path) || (segments.length >= 2 && path.endsWith(`/${dir}`))))
        if (folder === undefined) continue
        const path = `${folder[0]}/${base}`
        const sibling = [...group.files.values()].find((file) => file.vanishedAt === null && file.lower.startsWith(`${folder[0]}/`) && extensionOf(file.path) === ext && (home !== null || file.sourceId === ev.has(doc.id)?.sourceId))
        // 저장소 밖의 문서에게, 다른 수집 경로에 있는 같은 이름의 폴더는 곁이 아닙니다.
        if (sibling === undefined) continue
        if (await seenButNotReceived(sibling.sourceId, path)) return unjudged
        return sure(`${folder[0]}/ 폴더의 다른 .${ext} 파일은 받았는데 이 파일은 없습니다.`, suggestion, sibling.id)
      }
    }
    return goneFile() ?? unsure('받은 자료에 이 경로의 파일이 없습니다.', suggestion)
  }

  // ───────────────────────────── API 주소 ─────────────────────────────

  const mentionMethod = (name: string): string | null => /^([A-Z]+) /.exec(name)?.[1] ?? null

  interface ApiOutcome {
    verdict: Verdict | null
    /** 그대로 맞은 주소의 저장소 */
    group: Group | null
    weak: boolean
  }

  function matchApi(ev: Evidence, one: DocMentionTable): ApiOutcome {
    const parts = partsOf(one.name_key)
    const method = mentionMethod(one.name)
    let near: ApiRow | null = null
    let weak = false
    let value = false
    /** 문서가 든 저장소 안에서만 본 느슨한 맞음 */
    let ownLoose = false
    let gone: ApiRow | null = null
    const other: ApiRow[] = []
    let group: Group | null = null
    for (const candidate of ev.groups) {
      const index = world.api(candidate)
      const page = index.pages.get(one.name_key)
      if (page !== undefined && (method === null || method === 'GET') && ev.has(page.itemId) !== undefined) return { verdict: present(page.itemId, page.line), group: candidate, weak: false }
      if (method === null && index.prefixes.some((prefix) => prefix.length === parts.length && prefix.every((part, at) => part === parts[at]))) return { verdict: present(null, null), group: null, weak: false }
      const last = parts[parts.length - 1] ?? ''
      const rows = [...(index.byLast.get(last) ?? []), ...(last === ':' ? [] : (index.byLast.get(':') ?? [])), ...(last === '' ? [] : (index.byLast.get('') ?? []))]
      let best: ApiRow | null = null
      for (const row of rows) {
        if (ev.has(row.itemId) === undefined) continue
        const how = matchRoute(parts, row.parts, index.prefixes)
        if (how === null) continue
        if (row.goneAt !== null) {
          if (how === 'exact' && row.methods !== null && (gone === null || row.goneAt > (gone.goneAt ?? 0))) gone = row
          continue
        }
        // 메서드가 다르면 그 자리에 걸린 것이 아닙니다(GET /:slug 는 PUT /loans/1 을 받지 않습니다).
        const takes = method === null || row.methods === null || row.methods.length === 0 || row.methods.includes(method) || (method === 'HEAD' && row.methods.includes('GET'))
        if (how === 'weak' || how === 'value') {
          if (how === 'weak') weak ||= takes
          else value ||= takes
          if (candidate === ev.own) ownLoose ||= takes
        }
        else if (how === 'near') near ??= row
        else if (takes) {
          // 앞머리를 덜 붙인 것(더 길게 적힌 것)이 그 주소를 등록한 곳에 가깝습니다.
          if (best === null || (row.methods !== null && best.methods === null) || (row.methods !== null && row.parts.length > best.parts.length)) best = row
        } else {
          other.push(row)
          group ??= candidate
        }
      }
      if (best !== null) return { verdict: present(best.itemId, best.line), group: candidate, weak: false }
    }
    if (near !== null && other.length === 0) return { verdict: present(near.itemId, near.line), group: null, weak: false }
    if (other.length > 0) {
      const row = other[0] as ApiRow
      // 문서가 든 저장소가 이 주소를 다른 메서드로만 등록했으면, 남의 저장소의 느슨한 맞음('/:id' 하나짜리)은 그것을 흐리지 못합니다.
      const loose = ev.own !== null && group === ev.own ? ownLoose : weak || value
      if (near !== null || loose) return { verdict: null, group, weak: true }
      const methods = [...new Set(other.flatMap((one_) => one_.methods ?? []))].sort()
      return { verdict: sure(`이 주소는 ${methods.join(' · ')} 로만 등록되어 있습니다.`, `코드에 있는 것: ${methods.join(', ')} ${row.name.replace(/^[A-Z,]+ /, '')}`, row.itemId, row.line), group, weak: false }
    }
    if (gone !== null && !weak) return { verdict: goneName(ev, { kind: 'api', name: gone.name, name_key: gone.key, item_id: gone.itemId, line: gone.line, gone_at: gone.goneAt }, '이 주소가 있었지만'), group: null, weak: false }
    return { verdict: null, group: null, weak: weak || value }
  }

  function goneName(ev: Evidence, row: NameRow, what: string, suggestion: string | null = null): Verdict {
    const when = row.gone_at === null ? '' : `${toIsoDateKst(row.gone_at)}에 받은 판부터 `
    return {
      status: 'gone',
      confidence: 'high',
      evidence: `전에는 ${ev.has(row.item_id)?.path ?? ''} ${row.line}번째 줄에 ${what}, ${when}보이지 않습니다. 받은 코드의 다른 곳에서도 찾지 못했습니다.`,
      refItemId: row.item_id,
      refLine: row.line,
      refGoneAt: row.gone_at,
      suggestion,
    }
  }

  /** 주소의 갈래: 첫 '뜻 있는' 마디까지(/api/v1/loans/…/cancel → api/v1/loans). 없으면 null */
  function familyOf(parts: readonly string[]): string | null {
    const at = parts.findIndex((part) => part !== ':' && !isGenericPart(part))
    return at < 0 ? null : parts.slice(0, at + 1).join('/')
  }

  async function finishApi(ev: Evidence, one: DocMentionTable, outcomes: ReadonlyArray<{ mention: DocMentionTable; outcome: ApiOutcome }>, weak: boolean, lineText: (line: number) => Promise<string>): Promise<Verdict> {
    const parts = partsOf(one.name_key)
    const literals = parts.filter((part) => part !== ':' && !isGenericPart(part))
    if (literals.length === 0) return unjudged
    const openapi = ev.groups.map((group) => ({ group, row: world.api(group).openapi.get(one.name_key) })).find((found) => found.row !== undefined && ev.has(found.row.itemId) !== undefined)
    const note = openapi === undefined ? '받은 코드에서 이 주소를 등록한 곳을 찾지 못했습니다.' : `${ev.has((openapi.row as ApiRow).itemId)?.path ?? 'openapi 문서'}에는 적혀 있지만, 받은 코드에서 이 주소를 등록한 곳을 찾지 못했습니다.`
    if (weak || ELSEWHERE.test(await lineText(one.line))) return unsure(note)

    const found = outcomes.filter((entry) => entry.outcome.group !== null && entry.outcome.verdict?.status === 'present' && (ev.own === null || entry.outcome.group === ev.own))
    const family = familyOf(parts)
    const siblings = new Set(found.filter((entry) => familyOf(partsOf(entry.mention.name_key)) === family).map((entry) => entry.mention.name_key))
    const generic = parts.slice(0, parts.findIndex((part) => !isGenericPart(part)))
    const cousins = new Set(generic.length === 0 ? [] : found.filter((entry) => entry.mention.name_key.startsWith(`/${generic.join('/')}/`)).map((entry) => entry.mention.name_key))
    const missing = new Set(outcomes.filter((entry) => entry.outcome.verdict?.status !== 'present').map((entry) => entry.mention.name_key))
    const enough = siblings.size >= (ev.own === null ? 2 : 1) || (cousins.size >= 2 && cousins.size > missing.size)
    if (!enough || !(one.name.startsWith(`${mentionMethod(one.name) ?? ' '} `) || generic.length > 0)) return unsure(note)
    // 주소의 마지막 마디가 코드의 글자열에 있으면, 등록하는 꼴을 규칙이 못 알아봤을 수 있습니다.
    const last = literals[literals.length - 1] as string
    if ((await usedInCode(ev, last, (code) => lineOfSegment(code, last), 'segment')) !== null) return unsure(note)
    return sure(`${note} 이 문서에 적힌 같은 갈래의 다른 주소는 코드에 있습니다.`, null, (found.find((entry) => siblings.has(entry.mention.name_key)) ?? found[0])?.outcome.verdict?.refItemId ?? null)
  }

  // ───────────────────────────── 이름 ─────────────────────────────

  /** 저장소의 정의들을 '낱말 하나를 뺀 꼴'로 모아, 한 낱말만 다른 이름을 바로 찾습니다 */
  function similarIndex(group: Group): Promise<Map<string, NameRow[]>> {
    const have = similarOf.get(group.key)
    if (have !== undefined) return have
    const made = (async () => {
      const out = new Map<string, NameRow[]>()
      const ids = [...group.files.values()].filter((file) => file.vanishedAt === null && CODE_KIND.test(file.kind)).map((file) => file.id)
      for (let at = 0; at < ids.length; at += CHUNK) {
        const rows = await db
          .selectFrom('code_name')
          .select(['kind', 'name', 'name_key', 'item_id', 'line', 'gone_at'])
          .where('workspace_id', '=', ws)
          .where('item_id', 'in', ids.slice(at, at + CHUNK))
          .where('gone_at', 'is', null)
          .where('kind', 'in', ['function', 'class', 'table', 'const', 'env'])
          .execute()
        for (const row of rows) {
          const words = wordsOf(row.name)
          if (words.length < 2 || words.length > 8 || row.name.length < 9) continue
          for (const [index] of words.entries()) {
            const mark = `${broadKind(row.kind)} ${words.map((word, i) => (i === index ? '*' : word)).join(' ')}`
            const list = out.get(mark)
            const one = { ...row, gone_at: null }
            if (list === undefined) out.set(mark, [one])
            else if (list.length < 20 && !list.some((had) => had.name_key === row.name_key)) list.push(one)
          }
        }
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
      return out
    })()
    similarOf.set(group.key, made)
    return made
  }

  async function similarTo(ev: Evidence, one: DocMentionTable, mentioned: ReadonlySet<string>): Promise<NameRow | null> {
    const words = wordsOf(one.name)
    if (words.length < 2 || words.length > 8 || one.name.length < 9) return null
    const found = new Map<string, NameRow>()
    for (const group of ev.own !== null ? [ev.own] : ev.groups) {
      const index = await similarIndex(group)
      const kinds = one.kind === 'function' ? ['function', 'table', 'const'] : [broadKind(one.kind)]
      for (const kind of kinds) {
        for (const [at, word] of words.entries()) {
          for (const row of index.get(`${kind} ${words.map((part, i) => (i === at ? '*' : part)).join(' ')}`) ?? []) {
            if (ev.has(row.item_id) !== undefined && closeWords(word, wordsOf(row.name)[at] as string) && !mentioned.has(row.name_key)) found.set(row.name_key, row)
          }
        }
      }
    }
    return found.size === 1 ? ([...found.values()][0] as NameRow) : null
  }

  async function judgeName(ev: Evidence, one: DocMentionTable, names: ReadonlyMap<string, readonly NameRow[]>, mentioned: ReadonlySet<string>, lineText: (line: number) => Promise<string>): Promise<Verdict> {
    const inside = (key: string): NameRow[] => (names.get(key) ?? []).filter((row) => ev.has(row.item_id) !== undefined)
    const pick = (rows: readonly NameRow[]): NameRow | undefined => {
      const live = rows.filter((row) => row.gone_at === null && ev.has(row.item_id)?.vanishedAt === null)
      return live.find((row) => ev.own?.files.has(row.item_id)) ?? live[0]
    }
    let rows = inside(one.name_key)
    if (rows.length === 0 && one.kind === 'config') {
      // 앞머리를 줄여 적은 설정 열쇠(server.port ← app.server.port)
      const suffix = await db.selectFrom('code_name').select(['kind', 'name', 'name_key', 'item_id', 'line', 'gone_at']).where('workspace_id', '=', ws).where('kind', '=', 'config').where('name_key', 'like', `%.${one.name_key.replace(/[\\%_]/g, (ch) => `\\${ch}`)}`).limit(20).execute()
      rows = suffix.map((row) => ({ ...row, gone_at: numOrNull(row.gone_at) })).filter((row) => ev.has(row.item_id) !== undefined)
    }
    const live = pick(rows)
    if (live !== undefined) return present(live.item_id, live.line)
    // 글자까지 같은 이름이 있다가 없어졌으면, 다른 꼴의 이름(pickup_desk ↔ pickupDesk)이 남아 있다고 '있음'으로 치지 않습니다.
    const lostExact = rows.some((row) => row.name === one.name && (row.gone_at !== null || ev.has(row.item_id)?.vanishedAt !== null) && (ev.own === null || ev.own.files.has(row.item_id)))

    // 같은 것을 다른 꼴로 적은 것: 칸 이름의 loan_id ↔ loanId, getDueDate() ← dueDate
    const FIELD_KINDS = new Set(['const', 'table', 'config', 'env'])
    const variants = [looseKey(one.name), snake(one.name)].filter((key) => key !== one.name_key).flatMap(inside)
    // ORM 은 클래스 이름에서 표 이름을 짓습니다(LoanHistory → loan_history).
    const field = pick(variants.filter((row) => FIELD_KINDS.has(row.kind) || (row.kind === 'class' && one.name === one.name_key)))
    if (field !== undefined && !lostExact) return present(field.item_id, field.line)
    let otherForm = field
    const getter = /^(?:get|set|is|has|with)([A-Z]\w*)$/.exec(one.name)
    const property = getter === null ? undefined : pick(inside((getter[1] as string).toLowerCase()).filter((row) => FIELD_KINDS.has(row.kind)))
    if (property !== undefined) return present(property.item_id, property.line)
    if (one.kind === 'config') {
      const last = one.name.split('.').pop() as string
      const leaf = distinctive(last) ? pick([...inside(last.toLowerCase()), ...inside(looseKey(last))]) : undefined
      if (leaf !== undefined && !lostExact) return present(leaf.item_id, leaf.line)
      otherForm ??= leaf
    }

    const used = await usedInCode(ev, one.name, (code) => lineOfName(code, one.name))
    if (used !== null) return present(used.itemId, used.line)
    if (isKnownName(one.kind, one.name_key)) return unjudged

    if (lostExact && otherForm !== undefined) return unsure('전에 있던 이 이름은 없어졌고, 다른 꼴로 적은 이름만 있습니다.', `비슷한 이름: ${otherForm.name}`)

    const style = pick(variants)
    const styled = style === undefined ? null : `비슷한 이름: ${style.name}`
    const gone = rows.filter((row) => row.gone_at !== null || ev.has(row.item_id)?.vanishedAt !== null).sort((a, b) => num(b.gone_at) - num(a.gone_at))[0]
    const text = await lineText(one.line)
    const close = ELSEWHERE.test(text) ? null : await similarTo(ev, one, mentioned)
    const suggestion = close !== null ? `비슷한 이름: ${close.name}` : styled
    if (gone !== undefined && distinctive(one.name) && (one.kind === 'config') === (gone.kind === 'config') && (ev.own === null || ev.own.files.has(gone.item_id))) return goneName(ev, { ...gone, gone_at: gone.gone_at ?? ev.has(gone.item_id)?.vanishedAt ?? null }, '이 이름이 있었지만', suggestion)
    const note = '받은 코드에서 이 이름의 정의도, 이 이름이 적힌 곳도 찾지 못했습니다.'
    if (close !== null) return sure(`이 이름은 없고, 한 낱말만 다른 ${close.name} 이 ${ev.has(close.item_id)?.path ?? '코드'} ${close.line}번째 줄에 있습니다.`, suggestion, close.item_id, close.line)

    // LoanService.cancel(): 클래스는 있는데 그 메서드가 어디에도 없음
    if (one.kind === 'function' && ev.own !== null && !ELSEWHERE.test(text)) {
      const owner = new RegExp(`\\b([A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*)(?:\\.|#|::)${one.name.replace(/\$/g, '\\$')}(?![\\w$])`).exec(text)?.[1]
      const holders = owner === undefined ? [] : (names.get(owner.toLowerCase()) ?? []).filter((row) => row.kind === 'class' && row.gone_at === null && ev.own?.files.get(row.item_id)?.vanishedAt === null)
      const holder = holders.length === 1 ? (holders[0] as NameRow) : undefined
      const file = holder === undefined ? undefined : ev.has(holder.item_id)
      const code = file === undefined ? null : await codeOf(file)
      if (holder !== undefined && file !== undefined && code !== null) {
        if (!mayInherit(file.path, code.split('\n'), holder.line)) return sure(`${owner as string} 은 ${file.path} 에 있지만, 그 안에 ${one.name} 이 없습니다. 받은 코드의 다른 곳에도 없습니다.`, suggestion, holder.item_id, holder.line)
      }
    }
    return unsure(note, suggestion)
  }

  // ───────────────────────────── 문서 하나 ─────────────────────────────

  async function judge(doc: JudgedDoc, mentions: readonly DocMentionTable[], names: ReadonlyMap<string, readonly NameRow[]>): Promise<Verdict[]> {
    const ev = world.evidenceOf({ id: doc.id, repoId: doc.repoId })
    let lines: string[] | null = null
    const lineText = async (line: number): Promise<string> => {
      lines ??= ((doc.sha256 === null ? null : await textOf(doc.sha256)) ?? '').split(/\r?\n/)
      return lines[line - 1] ?? ''
    }
    const out = mentions.map((): Verdict | null => null)
    const api = mentions.map((mention, index) => ({ mention, index })).filter((one) => one.mention.kind === 'api').map((one) => ({ ...one, outcome: matchApi(ev, one.mention) }))
    for (const one of api) out[one.index] = one.outcome.verdict ?? (await finishApi(ev, one.mention, api, one.outcome.weak, lineText))
    const mentioned = new Set(mentions.map((one) => one.name_key))
    for (const [index, one] of mentions.entries()) {
      if (one.kind === 'file') out[index] = await judgeFile(doc, ev, one, lineText)
      else if (one.kind !== 'api') out[index] = await judgeName(ev, one, names, mentioned, lineText)
    }
    const verdicts = out as Verdict[]

    // 견줄 코드가 없거나 이어지는 이름이 하나도 없으면 판정하지 않습니다: 다른 것을 다루는 글일 수 있습니다.
    const code = ev.groups.some((group) => group.hasCode)
    const joined = verdicts.some((verdict, index) => verdict.status === 'present' && !((mentions[index] as DocMentionTable).kind === 'file' && /\.(?:md|mdx|txt|rst|pdf|docx)$|\/$/i.test((mentions[index] as DocMentionTable).name)))
    const linked = code && (joined || ev.own?.hasCode === true)
    return verdicts.map((verdict) => {
      if (verdict.status === 'present' || verdict.status === 'unlinked') return verdict
      if (!linked) return unjudged
      // 저장소 밖의 문서는, 이어지는 이름이 있을 때만 확실하다고 합니다.
      return verdict.confidence === 'high' && ev.own?.hasCode !== true && !joined ? { ...verdict, confidence: 'low' as const } : verdict
    })
  }

  return { judge, codeOf }
}
