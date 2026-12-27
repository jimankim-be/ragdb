/**
 * '빠진 것' — 코드에는 있는데 이 프로젝트의 문서에 없는 것. 읽기만 하고 장부에 쓰지 않습니다.
 * 기준은 '틀린 알림을 내느니 말하지 않는다'입니다.
 *
 *   주소        코드가 등록한 것만. 문서의 어느 주소와도 닿지 않을 때만 '없음'(no)이고, 비슷한 것이 있으면 unsure
 *   환경 변수    코드의 글에서 정말 환경 변수를 읽는 것을 확인한 것만
 *   저장소       그 저장소 안의 문서도, 그 파일을 가리키는 문서도, 이름을 적은 문서도 없는 것
 *
 * 한눈에의 수 · 목록(/missing) · 저장소 한 장(/names)이 모두 projectNames 하나의 결과를 셉니다. 그래서 세 수가 어긋나지 않습니다.
 * 자료는 모두 bodyVisibleItems 에서 시작합니다. 비밀 의심 · 격리 자료의 이름은 코드 쪽에도 문서 쪽에도 들지 않습니다.
 */
import type { v1 } from '@ragdb/contract'
import type { Extractor, Scope } from '@ragdb/core'
import { bodyVisibleItems, num, visibleItems, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { isCommonWord, splitWords } from '../classify/signals.ts'
import { baseOf, extensionOf, withoutComments } from '../drift/code-text.ts'
import { DOC_EXTENSIONS, DOC_KINDS } from '../drift/drift.ts'
import { isKnownName } from '../drift/known.ts'
import { isGenericPart, matchRoute, OPENAPI_KEY, partsOf, PREFIX_KEY, storedRoute } from '../drift/routes.ts'
import { plainLine } from '../plain-line.ts'
import { createDocTexts, repoKey, type DocTexts } from './doc-text.ts'
import { pathInRepo } from './repo-facts.ts'
import { allPlaces, inProject, olderCopies, repoPlaces, type RepoPlace } from './repo-links.ts'

/** 문서가 주소를 하나도 적지 않았을 때, 등록한 주소가 이보다 적으면 그 말도 하지 않습니다 */
const APIS_NONE_MIN = 5
const LIST_MAX = 200
const SHEET_MAX = 100
const OVERVIEW_ROWS_MAX = 20
const NAME_MAX = 160
const READ_AT_ONCE = 16

export interface CodeNameAt {
  key: string
  name: string
  itemId: string
  /** 저장소 안에서의 길(저장소 밖이면 수집 경로 안의 길) */
  path: string
  line: number
  repoId: string | null
  inDocs: v1.NameInDocs
}

export interface ProjectNames {
  state: v1.ProjectMissingState
  /** 저장소마다 이름 하나에 한 줄. 저장소 → 파일 → 줄 차례 */
  apis: CodeNameAt[]
  envs: CodeNameAt[]
  /** 문서가 주소를 하나도 적지 않음(이때 apis 의 no 를 한 줄로 셉니다) */
  apisNone: boolean
  /** 말하는 문서가 없는 저장소 */
  silent: Array<{ id: string; label: string }>
  /** 저장소 ID → 말하는 문서 수 */
  docsOf: Map<string, number>
  places: RepoPlace[]
}

export interface MissingDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  /** 읽어서 뽑아 둔 것. 부를 때마다 다시 읽지 않도록 라우트가 하나를 만들어 쥡니다 */
  memo?: NamesMemo
}

export interface NamesMemo {
  docTexts: DocTexts
  /** 코드의 글(지문)에서 확인한 환경 변수 */
  envFiles: Map<string, ReadonlySet<string>>
  /** 홈의 답. 장부가 그대로면 다시 세지 않습니다(열쇠: 작업 공간 · 구성원) */
  todo: Map<string, { stamp: string; value: v1.ProjectTodoResponse }>
}
export const createNamesMemo = (extractor: Pick<Extractor, 'readText'>): NamesMemo => ({ docTexts: createDocTexts(extractor), envFiles: new Map(), todo: new Map() })

// ───────────────────────────── 세지 않는 것 ─────────────────────────────

/** 시험이나 본보기로 띄우는 서버 */
const MOCK_PATH = /(?:^|\/)(?:__\w+__|mocks?|msw|fixtures?|stubs?|fakes?|examples?|samples?|demos?|stories|storybook|cypress|playground|benchmarks?|e2e|testdata|testing)\//i
const PLUMBING = /^(?:health(?:z|check)?|health[-_]check|ready|readyz|readiness|live|livez|liveness|metrics|ping|favicon\.ico|robots\.txt|docs|redoc|openapi\.(?:json|ya?ml)|swagger(?:\.json|-ui(?:\.html)?|-resources)?|api-docs|actuator|static|assets|public)$/

/** 사람에게 알릴 주소인가: 뿌리와 상태 확인 · 문서 화면 · 정적 파일의 주소는 아닙니다 */
export function isCountedRoute(key: string): boolean {
  const parts = partsOf(key).filter((part) => !isGenericPart(part))
  return parts.length > 0 && !PLUMBING.test(parts[0] as string)
}

/** 어느 도구나 쓰는 환경 변수(소문자) */
const COMMON_ENV = /^(?:path|home|user|username|tmp|temp|tmpdir|shell|pwd|lang|tz|ci|debug|port|host|hostname|mode|dev|prod|ssr|base_url|term|editor|log_level|node_env|node_options|model_config|npm_.*|github_.*|gitlab_.*|ci_.*|runner_.*|vercel(?:_.*)?|next_runtime|pythonpath|k_service|kubernetes_.*|pg(?:host|port|user|database|password)|userprofile|appdata|localappdata|programfiles|programdata|systemroot|windir|comspec|homedrive|homepath|xdg_.*|columns|lines|no_color|force_color|display|virtual_env|pager|logname|java_home)$/
/** 본보기 파일과 컨테이너 구성: 여기에 있으면 적어 둔 곳이 있는 것입니다 */
const ENV_LISTED = /^(?:\.env(?:\..*)?|.*\.env|env\.(?:example|sample|template)|(?:docker-)?compose[\w.-]*\.ya?ml|(?:.*\.)?dockerfile(?:\..*)?)$/i
/** 배포 구성: 여기에 값을 적어 둔 환경 변수도 적어 둔 곳이 있는 것입니다 */
const DEPLOY_FILE = /(?:^|\/)(?:k8s|kubernetes|helm|charts?|deploy(?:ment)?s?|manifests?)\/.*\.(?:ya?ml|tpl)$/i
const LISTED_FILES_MAX = 300
/** 셸의 제 변수와 CI 의 변수가 섞이는 파일 */
const ENV_NOISY = /(?:^|\/)(?:\.github|\.gitlab|\.circleci)\/|(?:^|\/)(?:\.gitlab-ci[\w.-]*|azure-pipelines|bitbucket-pipelines|cloudbuild)\.ya?ml$|(?:^|\/)jenkinsfile$|\.(?:sh|bash|zsh|ps1|psm1|bat|cmd|mk|tf|tpl)$|(?:^|\/)makefile$/i
/** ${이름}이 환경 변수인 파일. 코드 파일의 ${이름}은 글자열 안에 넣은 상수입니다 */
const PLACEHOLDER_EXT = new Set(['yaml', 'yml', 'properties', 'toml', 'conf'])

/** 이 글이 정말 읽는 환경 변수만. keys 는 이름 색인이 이 파일에서 뽑은 것(소문자) */
export function envsRead(path: string, text: string, keys: Iterable<string>): Set<string> {
  const out = new Set<string>()
  const ext = extensionOf(path)
  const code = withoutComments(path, text)
  // process.env.X · os.environ.get("X") · getenv("X") · System.getenv("X") · env::var("X") · ENV["X"]
  const access = PLACEHOLDER_EXT.has(ext) ? /\$\{([a-z_]\w*)[}:]/gi : /(?:env|environ|getenv|LookupEnv|EnvironmentVariable)(?:\.get|::var|::var_os)?\W{1,4}([a-z_]\w*)/gi
  const seen = new Set([...code.matchAll(access)].map((found) => (found[1] as string).toLowerCase()))
  const settings = ext === 'py' && /\bSettings\b/.test(code) ? [...code.matchAll(/^\s+([a-z]\w*)\s*:\s*\w/gm)].map((found) => (found[1] as string).toLowerCase()) : []
  for (const key of keys) {
    // 뒤엣것은 pydantic 의 설정 클래스: 앞머리와 칸 이름을 이은 것
    if (seen.has(key) || settings.some((field) => key === field || key.endsWith(`_${field}`))) out.add(key)
  }
  return out
}

// ───────────────────────────── 저장소 이름 ─────────────────────────────

const REPO_WORDS = new Set('web api app apps server client admin test tests doc docs demo sample example common util utils core base lib libs service services front frontend back backend mobile ios android data tool tools script scripts infra gateway platform main project work'.split(' '))

/** 이 이름이 글에 없다고 말할 수 있나: 짧거나, 낱말 하나이거나, 흔한 낱말뿐이면 글에서 찾아도 못 찾아도 알 수 없습니다 */
export function tellableRepo(name: string): boolean {
  const key = repoKey(name)
  const words = splitWords(name).map((word) => word.toLowerCase())
  if (/[가-힣]/.test(key)) return key.length >= 4
  return key.length >= 6 && words.length >= 2 && words.some((word) => /^[a-z]{3,}$/.test(word) && !REPO_WORDS.has(word) && !isCommonWord(word))
}

/** 저장소를 부르는 이름: 폴더 이름과 원격의 마지막 마디 */
function namesOf(place: RepoPlace): string[] {
  const remote = place.remoteKey === null ? null : place.remoteKey.slice(place.remoteKey.lastIndexOf('/') + 1)
  return [...new Set([place.name.normalize('NFC').toLowerCase(), ...(remote === null ? [] : [remote])])]
}

/** 사용 허락 · 만든 이처럼 저장소를 말하는 글이 아닌 것 */
const LEGAL = /^(?:licen[sc]e|notice|authors|copying|contributors|credits|copyright|third[-_ ]?party.*)(?:[-_.].*)?$/i
/** 이름으로 보아 주소를 적었을 문서. 이런 문서의 글을 읽지 못했으면 주소가 없다고 말하지 않습니다 */
const API_DOC = /api|명세|인터페이스|연동|swagger|openapi|endpoint/i

/**
 * 어긋남은 보지 않지만 이름이 적혀 있을 수 있는 자료: 표(csv · xlsx)와 html. API 명세를 표로 둔 곳이 많습니다.
 * 여기에 적힌 것을 '문서에 없음'이라고 하면 틀리므로 글을 읽습니다. 어긋남의 판정(DOC_KINDS)은 넓히지 않습니다.
 */
const SIDE_EXTENSIONS = new Set(['xlsx', 'xlsm', 'csv', 'tsv', 'html', 'htm'])
/** 글을 꺼내지 못하는 옛 형식과, 이 PC 에 글이 없는 바로 가기. 이름이 API 문서 같으면 '가리지 못함'으로 둡니다 */
const OPAQUE_EXTENSIONS = new Set(['doc', 'xls', 'ppt', 'gdoc', 'gsheet', 'gslides', 'zip', '7z', 'rar'])
/** 이보다 큰 표와 html 은 명세가 아니라 데이터로 보고 읽지 않습니다(이름이 API 문서 같으면 읽습니다) */
const SIDE_BYTES_MAX = 2 * 1024 * 1024
/** 화면이 문서로 세는 종류인가. 저장소 안의 csv 와 html 은 문서로 세지 않습니다 */
const countsAsDoc = (kind: string): boolean => kind.startsWith('document/') || kind === 'code/doc'

// ───────────────────────────── 견주기 ─────────────────────────────

/** 문서의 주소를 '뒤에서 몇째 마디가 무엇인가'로 찾습니다. 모든 짝을 견주지 않게 합니다 */
function routeIndex(docs: Iterable<readonly string[]>): (code: readonly string[]) => ReadonlyArray<readonly string[]> {
  const at = new Map<string, Array<readonly string[]>>()
  for (const parts of docs) {
    for (let back = 0; back < Math.min(parts.length, 8); back += 1) {
      const key = `${back}/${parts[parts.length - 1 - back] as string}`
      const have = at.get(key)
      if (have === undefined) at.set(key, [parts])
      else have.push(parts)
    }
  }
  return (code) => {
    const back = code.length - 1 - code.findLastIndex((part) => part !== ':')
    return back >= code.length ? [] : (at.get(`${back}/${code[code.length - 1 - back] as string}`) ?? [])
  }
}

interface NameRow {
  kind: string
  name: string
  name_key: string
  line: number
  id: string
}

/** 프로젝트마다 다시 읽지 않아도 되는 것. 홈이 여러 프로젝트를 셀 때 한 번만 읽어 나눠 씁니다 */
export interface WorkspaceNames {
  places: RepoPlace[]
  rows: NameRow[]
  mentions: Array<{ item_id: string; kind: string; name_key: string; ref_item_id: string | null }>
}

/** 작업 공간의 이름을 색인의 갈래로 한 번에 읽습니다. 볼 수 있는 자료인지는 가리지 않았으므로 projectNames 밖으로 내지 않습니다 */
export async function loadWorkspaceNames(db: Store['db'], scope: Scope): Promise<WorkspaceNames> {
  const ws = scope.workspaceId
  const rows: NameRow[] = []
  const collect = (found: ReadonlyArray<{ kind: string; name: string; name_key: string; line: number; item_id: string }>): void => {
    for (const row of found) rows.push({ kind: row.kind, name: row.name, name_key: row.name_key, line: num(row.line), id: row.item_id })
  }
  const rangeOf = (head: string) => ({ from: head, to: `${head.slice(0, -1)};` })
  const base = () => db.selectFrom('code_name').select(['kind', 'name', 'name_key', 'line', 'item_id']).where('workspace_id', '=', ws).where('gone_at', 'is', null)
  collect(await base().where('name_key', '>=', '/').where('name_key', '<', '0').where(sql`+kind`, '=', 'api').execute())
  for (const { from, to } of [rangeOf(OPENAPI_KEY), rangeOf(PREFIX_KEY)]) collect(await base().where('name_key', '>=', from).where('name_key', '<', to).where(sql`+kind`, '=', 'config').execute())
  collect(await base().where('kind', '=', 'env').execute())
  const mentions = await db
    .selectFrom('doc_mention')
    .select(['item_id', 'kind', 'name_key', 'ref_item_id'])
    .where('workspace_id', '=', ws)
    .where((eb) => eb.or([eb('kind', '=', 'api'), eb('ref_item_id', 'is not', null)]))
    .execute()
  return { places: await allPlaces(db, scope), rows, mentions }
}

export async function projectNames(deps: MissingDeps, scope: Scope, pending: number, shared?: WorkspaceNames): Promise<ProjectNames> {
  const db = deps.store.db
  const ws = scope.workspaceId
  const memo = deps.memo ?? createNamesMemo(deps.extractor)
  const whole = shared ?? (await loadWorkspaceNames(db, scope))
  const places = await repoPlaces(db, scope, whole.places)
  const placeOf = new Map(places.map((place) => [place.id, place]))
  const relRoot = new Map((await db.selectFrom('git_repo').select(['id', 'rel_root']).where('workspace_id', '=', ws).execute()).map((row) => [row.id as string, row.rel_root]))

  // ── 범위의 자료: 한 번에 읽어 둡니다
  const items = await bodyVisibleItems(db, scope)
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.repo_id', 'i.display_path', 'i.file_name', 'i.extension', 'i.kind', 'r.sha256', 'r.size_bytes'])
    .where('i.vanished_at', 'is', null)
    .where('i.id', 'in', inProject(db, scope))
    .execute()
  const itemOf = new Map(items.map((item) => [item.id as string, item]))
  const docKinds = new Set<string>(DOC_KINDS)
  const docs = items.filter((item) => docKinds.has(item.kind) && DOC_EXTENSIONS.includes(item.extension))
  const side = items.filter((item) => SIDE_EXTENSIONS.has(item.extension) && (num(item.size_bytes) <= SIDE_BYTES_MAX || API_DOC.test(item.file_name)))
  const written = [...docs, ...side.filter((item) => countsAsDoc(item.kind))]
  const hasCode = items.some((item) => item.kind === 'code/code')

  // ── 코드의 이름과 openapi 의 주소. 이 범위에서 글을 내줄 수 있는 자료의 것만 남깁니다
  const rows = whole.rows.filter((row) => itemOf.has(row.id))
  const prefixes = new Map<string, string[][]>()
  const openapi: string[][] = []
  for (const row of rows) {
    if (row.kind !== 'config') continue
    const parts = partsOf(row.name_key.slice(row.name_key.indexOf('/')))
    if (row.name_key.startsWith(OPENAPI_KEY)) openapi.push(parts)
    else {
      const repo = itemOf.get(row.id)?.repo_id ?? '-'
      const have = prefixes.get(repo)
      if (have === undefined) prefixes.set(repo, [parts])
      else have.push(parts)
    }
  }

  // ── 문서에 적힌 것
  const nameKeys = new Map(places.flatMap((place) => namesOf(place).map((name) => [name, repoKey(name)] as const)).filter(([, key]) => key !== ''))
  const texts = await memo.docTexts.of(scope, [...docs, ...side].map((doc) => ({ id: doc.id, path: doc.display_path, sha256: doc.sha256 })), nameKeys)
  const docIds = new Set<string>(docs.map((doc) => doc.id))
  const said = new Map<string, string[]>()
  const about = new Map<string, Set<string>>()
  const speak = (repoId: string, docId: string): void => {
    about.set(repoId, (about.get(repoId) ?? new Set()).add(docId))
  }
  for (const row of whole.mentions) {
    if (!docIds.has(row.item_id)) continue
    if (row.kind === 'api') said.set(row.name_key, partsOf(row.name_key))
    const ref = row.ref_item_id === null ? undefined : itemOf.get(row.ref_item_id)
    if (ref !== undefined && ref.repo_id !== null) speak(ref.repo_id, row.item_id)
  }

  const state: v1.ProjectMissingState = pending > 0 ? 'pending' : !hasCode ? 'no-code' : written.length === 0 && openapi.length === 0 ? 'no-docs' : 'ready'
  const older = olderCopies(places)

  // ── 저장소를 말하는 문서
  const linked = places.filter((place) => place.linked)
  const near = new Set<string>()
  const strictOf = new Map<string, string[]>()
  for (const [docId, text] of texts) {
    for (const key of text.nearRepos) near.add(key)
    if (!countsAsDoc(itemOf.get(docId)?.kind ?? '')) continue
    for (const key of text.repos) strictOf.set(key, [...(strictOf.get(key) ?? []), docId])
  }
  for (const doc of written) if (doc.repo_id !== null && !LEGAL.test(doc.file_name)) speak(doc.repo_id, doc.id)
  for (const place of linked) {
    if (!tellableRepo(place.name)) continue
    for (const name of namesOf(place)) for (const docId of strictOf.get(repoKey(name)) ?? []) speak(place.id, docId)
  }
  // 글을 내주지 않는 README 도 README 입니다. 있다는 것만 보고 이름과 수는 내지 않습니다.
  const hiddenDocs = new Set(
    (await visibleItems(db, scope).select('i.repo_id').distinct().where('i.id', 'in', inProject(db, scope)).where('i.repo_id', 'is not', null).where('i.vanished_at', 'is', null).where('i.kind', 'in', [...DOC_KINDS, 'document/xlsx']).where('i.extension', 'in', [...DOC_EXTENSIONS, 'xlsx', 'xlsm', 'csv', 'tsv', 'doc', 'xls', 'ppt']).where((eb) => eb.not(eb('i.file_name', 'like', 'LICENSE%'))).execute()).map((row) => row.repo_id as string),
  )
  const live = new Set(items.map((item) => item.repo_id as string | null))
  const silent =
    state !== 'ready' || written.length === 0
      ? []
      : linked
          .filter((place) => live.has(place.id) && !older.has(place.id) && (about.get(place.id)?.size ?? 0) === 0 && !hiddenDocs.has(place.id) && tellableRepo(place.name) && !namesOf(place).some((name) => near.has(repoKey(name))))
          .map((place) => ({ id: place.id, label: place.label }))
          .sort((a, b) => a.label.localeCompare(b.label, 'ko') || (a.id < b.id ? -1 : 1))

  // ── 주소와 환경 변수: 저장소마다 이름 하나에 한 줄, 가장 앞의 것
  const placed = (row: NameRow): Omit<CodeNameAt, 'inDocs'> => {
    const item = itemOf.get(row.id) as (typeof items)[number]
    return { key: row.name_key, name: row.name, itemId: row.id, path: item.repo_id === null ? item.display_path : pathInRepo(item.display_path, relRoot.get(item.repo_id) ?? ''), line: row.line, repoId: item.repo_id }
  }
  const labelOf = (repoId: string | null): string => (repoId === null ? '\uffff' : (placeOf.get(repoId)?.label ?? repoId))
  const order = (a: Omit<CodeNameAt, 'inDocs'>, b: Omit<CodeNameAt, 'inDocs'>): number => {
    if (a.repoId !== b.repoId) return labelOf(a.repoId).localeCompare(labelOf(b.repoId), 'ko') || ((a.repoId ?? '') < (b.repoId ?? '') ? -1 : 1)
    return a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || (a.key < b.key ? -1 : 1)
  }
  const firstOfEach = (found: Array<Omit<CodeNameAt, 'inDocs'>>): Array<Omit<CodeNameAt, 'inDocs'>> => {
    const seen = new Set<string>()
    return found.sort(order).filter((one) => {
      const mark = `${one.repoId ?? '-'}\n${one.key}`
      return seen.has(mark) ? false : seen.add(mark) !== undefined
    })
  }
  const fromCode = rows.filter((row) => itemOf.get(row.id)?.kind !== 'code/test').map((row) => ({ row, at: placed(row) })).filter((one) => !MOCK_PATH.test(one.at.path))

  const read = [...texts.values()].filter((text) => !text.past)
  const docRoutes = new Map([...said, ...openapi.map((parts) => [`/${parts.join('/')}`, parts] as const)])
  const lookup = routeIndex(docRoutes.values())
  const loose = routeIndex(new Map(read.flatMap((text) => text.paths.map((parts) => [parts.join('/'), parts] as const))).values())
  const maybe = routeIndex(read.flatMap((text) => text.joined))
  const trees = read.flatMap((text) => text.trees)
  const sideIds = new Set<string>(side.filter((item) => !API_DOC.test(item.file_name)).map((item) => item.id))
  const cut = [...texts].some(([id, text]) => !text.past && text.cut && !sideIds.has(id))
  const unread = cut || [...docs, ...side, ...items.filter((item) => OPAQUE_EXTENSIONS.has(item.extension))].some((doc) => !texts.has(doc.id) && API_DOC.test(doc.file_name))
  const judgeRoute = (one: Omit<CodeNameAt, 'inDocs'>): v1.NameInDocs => {
    const code = partsOf(one.key)
    // 낱말이 없는 주소('/:id')는 어느 자원의 것인지 몰라 견줄 수 없습니다.
    if (!code.some((part) => part !== ':' && !isGenericPart(part))) return 'unsure'
    const heads = prefixes.get(one.repoId ?? '-') ?? []
    if (trees.some((tree) => startsWithin(code, tree))) return 'unsure'
    let touched = false
    for (const doc of [...lookup(code), ...loose(code)]) {
      const how = matchRoute(doc, code, heads)
      if (how === 'exact') return 'yes'
      touched ||= how !== null
    }
    touched ||= maybe(code).some((doc) => matchRoute(doc, code, heads) !== null)
    return touched || unread || (one.repoId !== null && older.has(one.repoId)) ? 'unsure' : 'no'
  }
  let apis = firstOfEach(fromCode.filter(({ row }) => row.kind === 'api' && storedRoute(row.name, row.name_key).methods !== null && isCountedRoute(row.name_key)).map(({ at }) => at)).map((one): CodeNameAt => ({ ...one, inDocs: state === 'ready' ? judgeRoute(one) : 'unsure' }))
  // 표나 html 명세가 주소를 적었으면, 맞은 것이 없어도 '적은 문서가 없음'은 아닙니다.
  const sideRoutes = side.some((item) => !sideIds.has(item.id) && (texts.get(item.id)?.paths.length ?? 0) > 0)
  const apisNone = state === 'ready' && docRoutes.size === 0 && !sideRoutes && !apis.some((one) => one.inDocs === 'yes')
  if (apisNone && new Set(apis.filter((one) => one.inDocs === 'no').map((one) => one.key)).size < APIS_NONE_MIN) apis = apis.map((one) => ({ ...one, inDocs: 'unsure' }))

  const words = new Set(read.flatMap((text) => [...text.words]))
  const heads = [...new Set(read.flatMap((text) => text.heads))]
  const listed = new Set(rows.filter((row) => row.kind === 'env' && ENV_LISTED.test(itemOf.get(row.id)?.file_name ?? '')).map((row) => row.name_key))
  for (const key of await namesInFiles(deps.extractor, memo.envFiles, scope, items.filter((item) => ENV_LISTED.test(item.file_name) || DEPLOY_FILE.test(item.display_path)).slice(0, LISTED_FILES_MAX).map((item) => item.sha256))) listed.add(key)
  const wanted = fromCode.filter(({ row, at }) => row.kind === 'env' && !COMMON_ENV.test(row.name_key) && !isKnownName('env', row.name_key) && !ENV_LISTED.test(baseOf(at.path)) && !ENV_NOISY.test(at.path))
  const readEnvs = await confirmEnvs(deps.extractor, memo.envFiles, scope, wanted.map(({ row }) => ({ key: row.name_key, path: itemOf.get(row.id)?.display_path ?? '', sha256: itemOf.get(row.id)?.sha256 ?? '' })))
  let envs = firstOfEach(wanted.filter(({ row }) => readEnvs.get(itemOf.get(row.id)?.sha256 ?? '')?.has(row.name_key) === true).map(({ at }) => at)).map((one): CodeNameAt => {
    if (state !== 'ready') return { ...one, inDocs: 'unsure' }
    if (words.has(one.key)) return { ...one, inDocs: 'yes' }
    return { ...one, inDocs: cut || listed.has(one.key) || heads.some((head) => one.key.startsWith(head)) || (one.repoId !== null && older.has(one.repoId)) ? 'unsure' : 'no' }
  })
  // 문서가 이 프로젝트의 환경 변수를 하나도 적지 않으면 줄을 내지 않습니다.
  if (!envs.some((one) => one.inDocs === 'yes')) envs = envs.map((one) => ({ ...one, inDocs: 'unsure' }))

  return { state, apis, envs, apisNone, silent, docsOf: new Map([...about].map(([id, set]) => [id, set.size])), places }
}

/** tree('/api/admin' 의 마디)가 code 의 앞에 있는가. /api · /v1 같은 머리는 어느 쪽에 있든 뗍니다 */
function startsWithin(code: readonly string[], tree: readonly string[]): boolean {
  const plain = (parts: readonly string[]): readonly string[] => parts.slice(Math.max(0, parts.findIndex((part) => !isGenericPart(part))))
  const [inner, outer] = [plain(code), plain(tree)]
  return outer.length > 0 && !isGenericPart(outer[0] as string) && outer.length <= inner.length && outer.every((part, at) => part === inner[at])
}

/** 구성 파일(.env.example · compose · 배포 yaml)에 적힌 대문자 이름(소문자로) */
async function namesInFiles(extractor: Pick<Extractor, 'readText'>, seen: NamesMemo['envFiles'], scope: Scope, files: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const sha256 of new Set(files)) {
    let have = seen.get(`listed:${sha256}`)
    if (have === undefined) {
      const read = await extractor.readText(scope, sha256)
      if (read.status !== 'ok') continue
      have = new Set([...read.value.text.slice(0, 512 * 1024).matchAll(/\b[A-Z][A-Z0-9_]{2,}\b/g)].map((found) => found[0].toLowerCase()))
      seen.set(`listed:${sha256}`, have)
    }
    for (const key of have) out.add(key)
  }
  return out
}

/** 코드 파일의 글을 읽어 정말 읽는 환경 변수만 남깁니다(지문 → 이름들) */
async function confirmEnvs(extractor: Pick<Extractor, 'readText'>, envFiles: NamesMemo['envFiles'], scope: Scope, wanted: ReadonlyArray<{ key: string; path: string; sha256: string }>): Promise<Map<string, ReadonlySet<string>>> {
  const files = new Map<string, { path: string; keys: Set<string> }>()
  for (const one of wanted) {
    const file = files.get(one.sha256) ?? { path: one.path, keys: new Set<string>() }
    file.keys.add(one.key)
    files.set(one.sha256, file)
  }
  const out = new Map<string, ReadonlySet<string>>()
  const left = [...files].filter(([sha256]) => {
    const have = envFiles.get(sha256)
    if (have !== undefined) out.set(sha256, have)
    return have === undefined
  })
  for (let at = 0; at < left.length; at += READ_AT_ONCE) {
    await Promise.all(
      left.slice(at, at + READ_AT_ONCE).map(async ([sha256, file]) => {
        const read = await extractor.readText(scope, sha256)
        if (read.status !== 'ok') return
        const found = envsRead(file.path, read.value.text, file.keys)
        out.set(sha256, found)
        if (envFiles.size > 20_000) envFiles.clear()
        envFiles.set(sha256, found)
      }),
    )
  }
  return out
}

// ───────────────────────────── 내보이는 모양 ─────────────────────────────

/** 'GET,POST /loans' 는 그대로, 메서드를 모르는 'ANY /loans' 는 주소만 */
const shownName = (name: string): string => plainLine(name.replace(/^ANY /, ''), NAME_MAX)

/** 어느 문서에도 없는 이름. 여러 저장소에 같은 것이 있으면 하나로 */
function absent(rows: readonly CodeNameAt[]): CodeNameAt[] {
  const seen = new Set<string>()
  return rows.filter((one) => one.inDocs === 'no' && !seen.has(one.key) && seen.add(one.key) !== undefined)
}

export function missingSummary(names: ProjectNames): NonNullable<v1.ProjectOverviewResponse['missing']> {
  if (names.state !== 'ready') return { state: names.state, total: 0, rows: [] }
  const rows: NonNullable<v1.ProjectOverviewResponse['missing']>['rows'] = []
  const apis = absent(names.apis)
  const envs = absent(names.envs)
  if (apis.length > 0) rows.push({ kind: names.apisNone ? 'apis-none' : 'apis', count: apis.length, name: shownName((apis[0] as CodeNameAt).name), repoId: null })
  for (const repo of names.silent) rows.push({ kind: 'repo', count: 1, name: plainLine(repo.label, NAME_MAX), repoId: repo.id })
  if (envs.length > 0) rows.push({ kind: 'envs', count: envs.length, name: shownName((envs[0] as CodeNameAt).name), repoId: null })
  return { state: 'ready', total: rows.length, rows: rows.slice(0, OVERVIEW_ROWS_MAX) }
}

/** 'API 명세 문서가 없음'을 말해도 되는가: 코드가 등록한 주소가 있고, 같은 뜻의 apis-none 줄이 없을 때만 */
export function needsApiDoc(names: ProjectNames): boolean {
  return names.apis.length > 0 && !missingSummary(names).rows.some((row) => row.kind === 'apis-none')
}

export function missingList(names: ProjectNames, kind: v1.ProjectMissingQuery['kind']): Omit<v1.ProjectMissingResponse, 'projectId'> {
  const labels = new Map(names.places.map((place) => [place.id, place.label]))
  const all: v1.ProjectMissingResponse['rows'] =
    names.state !== 'ready'
      ? []
      : kind === 'repos'
        ? names.silent.map((repo) => ({ name: plainLine(repo.label, NAME_MAX), repoId: repo.id, repoLabel: repo.label, itemId: null, path: null, line: null }))
        : absent(kind === 'apis' ? names.apis : names.envs).map((one) => ({ name: shownName(one.name), repoId: one.repoId, repoLabel: one.repoId === null ? null : (labels.get(one.repoId) ?? null), itemId: one.itemId, path: one.path, line: one.line }))
  return { kind, state: names.state, total: all.length, rows: all.slice(0, LIST_MAX), truncated: all.length > LIST_MAX }
}

const RANK: Record<v1.NameInDocs, number> = { no: 0, unsure: 1, yes: 2 }

export function repoNames(names: ProjectNames, repoId: string): Omit<v1.ProjectRepoNamesResponse, 'projectId' | 'repoId'> {
  const sheet = (rows: readonly CodeNameAt[]): v1.ProjectRepoNamesResponse['apis'] => {
    const mine = rows.filter((one) => one.repoId === repoId)
    return {
      total: mine.length,
      inDocs: mine.filter((one) => one.inDocs === 'yes').length,
      missing: mine.filter((one) => one.inDocs === 'no').length,
      rows: [...mine].sort((a, b) => RANK[a.inDocs] - RANK[b.inDocs]).slice(0, SHEET_MAX).map((one) => ({ name: shownName(one.name), itemId: one.itemId, path: one.path, line: one.line, inDocs: one.inDocs })),
    }
  }
  return { state: names.state, apis: sheet(names.apis), envs: sheet(names.envs) }
}
