/**
 * 분류기 — 받은 자료에 카테고리를 알아서 붙입니다(LLM 없이, 규칙과 단서만으로).
 *
 * 자료마다 값싼 단서부터 차례로 대고, 정해지면 멈춥니다:
 *   0. 사람이 붙였거나 확인한 것      건드리지 않습니다.
 *   1. 정리 대상이 아닐 수 있는 것    설치 파일·받다 만 파일·임시 파일·압축·화면 캡처·영상 → 따로 묶어 둡니다(aside). 결정이 '둠'이면 아래로 내려갑니다.
 *                                     저장소 안은 보지 않지만, 저장소 표시가 생기기 전에 사람이 정해 둔 것(빼기·두기)은 그대로 둡니다
 *   2. 내가 답해 둔 규칙              rule 표의 kind 'classify' → 확정.
 *                                     낱말 질문에 '늘 이렇게'로 답해 붙은 줄은, 그 규칙이 살아 있고 자료가 그대로면 지금 묶음이 생기지 않아도 둡니다
 *   3. 저장소                         저장소 안의 파일은 그 저장소의 카테고리 → 확정. 여기서 멈춥니다(안의 폴더 이름으로 주제를 만들지 않고, 묻지도 않습니다)
 *   4. 있는 카테고리와 견주기          폴더 이름 · 파일 이름 · 제목 · 본문에 자주 나오는 낱말. 단서가 둘 이상이면 확정, 하나면 가정.
 *                                     자동으로 만든 후보에는 폴더 단서를 '가장 가까운 뜻 있는 폴더'가 같을 때만 칩니다
 *   5. 폴더 이름으로 후보 만들기       뜻이 있는 폴더에 자료가 2개 이상이면 후보 카테고리를 만들고 가정으로 붙입니다.
 *                                     흔한 코드 폴더 이름(src · tests · lib …)과 밑줄로 시작하는 폴더는 뜻 있는 폴더로 보지 않고,
 *                                     점으로 시작하는 폴더(.github · .svn) 안은 통째로 보지 않습니다.
 *                                     그 자리(길)의 자료 가운데 소스 코드가 더 많은 폴더는 후보로 삼지 않습니다(이름이 같은 다른 자리의 문서 폴더는 그대로)
 *   6. 같은 꼴의 묶음                 파일 이름의 첫 낱말이나 자주 나오는 낱말이 같은 자료가 3개 이상이면 질문함에 한 건으로 묻습니다.
 *                                     소스 코드 · 설정 파일 · 점 파일 · 점 폴더 안의 파일 · 소스 코드가 더 많은 폴더의 자료는 묻지 않습니다
 *   7. 그 밖                          아직 자리 없음(unplaced)
 *
 * 맨 앞에서, git 목록을 쓰지 못해 '그냥 폴더'로 들어온 저장소(.git 이 있던 폴더)의 자료에 저장소 표시를 메웁니다(ingest 의 adoptWalkedRepos).
 * 맨 끝에서, 자료가 하나도 남지 않은 손대지 않은 자동 후보와 겹친 저장소 카테고리의 빈 벌을 지웁니다.
 *
 * 돌릴 때마다 작업 공간 전체를 다시 계산하고 달라진 줄만 적습니다(같은 입력에 같은 결과).
 * 자료마다 후보와 단서를 classify_state.candidates_json 에 남깁니다(detector 'rule'). LLM 보강은 detector 를 달리해 얹으면 됩니다.
 * 원본과 보관소의 파일은 건드리지 않습니다. 고치는 것은 장부의 줄뿐입니다.
 */
import type { CategoryId, IdFactory, ItemId, QuestionId, RepoId, RevisionId, RuleId } from '@ragdb/contract'
import { withProject, type Clock, type Extractor, type Scope } from '@ragdb/core'
import { adoptWalkedRepos } from '@ragdb/ingest'
import { visibleItems, type CategoryTable, type ClassifyStateTable, type ItemCategoryTable, type Store } from '@ragdb/store'
import {
  asideKindOf,
  categoryTerms,
  CLASSIFY_ENGINE_VERSION,
  folderHint,
  inToolArea,
  itemSignals,
  keyOf,
  matchCategory,
  signalScore,
  signatureOf,
  textFeatures,
  type AsideKind,
  type CategoryTerms,
  type FolderHint,
  type Signal,
  type TextFeatures,
} from './signals.ts'

export const CLASSIFY_RULE_KIND = 'classify'
/** 폴더 이름으로 후보 카테고리를 만드는 데 필요한 자료 수 */
export const MIN_FOLDER_BUNDLE = 2
/** 같은 꼴의 묶음으로 물어보는 데 필요한 자료 수 */
export const MIN_ASK_BUNDLE = 3
const CHUNK = 400
/** 묻지 않는 확장자 — 설정·자료 꼴(낱말이 주제를 말해 주지 않습니다) */
const NO_ASK_EXT: ReadonlySet<string> = new Set('json yaml yml toml ini cfg conf env lock xml properties'.split(' '))

/**
 * 종류는 소스 코드로 잡히지만(받기의 item-kind) 사람이 읽으려고 둔 글일 때가 많은 확장자 — 저장해 둔 HTML 안내문, 분석 노트북.
 * 이런 파일은 코드 폴더를 가릴 때 코드로 세지 않고, 이름이 같은 꼴이면 묻습니다.
 */
const READING_EXT: ReadonlySet<string> = new Set('html htm ipynb'.split(' '))

/** 종류가 소스 코드 쪽인가(code/code · code/config · code/test …) */
export function isCodeKind(kind: string): boolean {
  return kind.startsWith('code/')
}

/** 소스 코드로 셀 자료인가 — 종류가 코드 쪽이고, 읽을거리 확장자(html · ipynb)가 아닌 것 */
export function isSourceLike(item: { kind: string; extension: string }): boolean {
  return isCodeKind(item.kind) && !READING_EXT.has(item.extension.toLowerCase())
}

/** 질문(6번 걸음)의 대상이 될 수 있는 자료인가 — 소스 코드, 점 파일, 점 폴더 안의 파일, 설정·자료 꼴의 파일은 묻지 않습니다 */
export function isAskable(item: { kind: string; fileName: string; extension: string; displayPath: string }): boolean {
  return !isSourceLike(item) && !item.fileName.startsWith('.') && !NO_ASK_EXT.has(item.extension.toLowerCase()) && !inToolArea(item.displayPath)
}

/** 손대지 않은 자동 줄인가 — 분류기가 만들고 사람이 이름·낱말을 고치지 않은 것 */
function isUntouchedAuto(row: CategoryTable): boolean {
  return row.origin === 'auto' && row.created_by === null && row.updated_at === row.created_at && row.keywords_json === '[]' && row.deleted_at === null
}

export interface Evidence {
  /** rule · repo · folder · name · title · words · answer · manual */
  type: string
  text: string
}

export interface Candidate {
  categoryId: CategoryId | null
  name: string
  signals: Evidence[]
  /** 찾은 주체. 규칙·단서는 'rule' */
  detector: string
}

/** rule.spec_json (kind 'classify') */
export interface ClassifyRuleSpec {
  v: 1
  match:
    | { type: 'signature'; value: string }
    /** 파일 이름이나 폴더 이름에 이 낱말이 있음(value 는 견줄 꼴) */
    | { type: 'word'; value: string; show: string }
    | { type: 'aside-kind'; value: AsideKind }
  action: { type: 'category'; categoryId: CategoryId } | { type: 'unplaced' } | { type: 'aside'; decision: 'excluded' | 'kept' }
}

export interface LoadedRule {
  id: RuleId
  name: string
  spec: ClassifyRuleSpec
}

export interface RunSummary {
  items: number
  placed: number
  assumed: number
  unplaced: number
  asked: number
  aside: number
  newCategories: number
  openQuestions: number
  /** 이번에 달라진 자료 수 */
  changed: number
}

export interface ClassifierDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
  ids: IdFactory
}

export function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export function chunksOf<T>(values: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** 카테고리와 질문의 ID. 발급기의 ULID 를 빌려 접두어만 바꿉니다(화면의 접두어 cat_ · q_) */
export function newCategoryId(ids: IdFactory): CategoryId {
  return `cat_${ids.newId('rule').slice('rule_'.length)}` as CategoryId
}
export function newQuestionId(ids: IdFactory): QuestionId {
  return `q_${ids.newId('rule').slice('rule_'.length)}` as QuestionId
}

export async function loadClassifyRules(db: Store['db'], scope: Pick<Scope, 'workspaceId'>): Promise<LoadedRule[]> {
  const rows = await db
    .selectFrom('rule')
    .select(['id', 'name', 'spec_json'])
    .where('workspace_id', '=', scope.workspaceId)
    .where('kind', '=', CLASSIFY_RULE_KIND)
    .where('enabled', '=', 1)
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  const out: LoadedRule[] = []
  for (const row of rows) {
    const spec = parseJson<ClassifyRuleSpec | null>(row.spec_json, null)
    if (spec !== null && spec.v === 1) out.push({ id: row.id, name: row.name, spec })
  }
  return out
}

interface ItemRow {
  id: ItemId
  sourceId: string
  displayPath: string
  fileName: string
  extension: string
  kind: string
  repoId: RepoId | null
  revisionId: RevisionId | null
  sha256: string | null
  bodyVisible: boolean
}

interface Attach {
  categoryId: CategoryId
  confidence: 'confirmed' | 'assumed'
  origin: 'rule' | 'auto'
  evidence: Evidence[]
  refId: string | null
}

interface Decision {
  status: ClassifyStateTable['status']
  asideKind: AsideKind | null
  asideDecision: 'excluded' | 'kept' | null
  /** 규칙이 이번에 '뺌'으로 정했으면 그 규칙(프로젝트에서 빼는 일을 함께 합니다) */
  excludeByRule: RuleId | null
  signature: string | null
  candidates: Candidate[]
  attach: Attach | null
  /** 사람이 붙였거나 확인한 자료 — 줄을 건드리지 않습니다 */
  locked: boolean
}

/** 낱말 규칙이 이 자료에 걸리는가(파일 이름이나 폴더 이름에 그 낱말) */
export function wordRuleMatches(value: string, displayPath: string): boolean {
  return value !== '' && keyOf(displayPath).includes(value)
}

export function createClassifier(deps: ClassifierDeps) {
  const { store, extractor, clock, ids } = deps
  let running: Promise<unknown> = Promise.resolve()

  async function runOnce(scopeIn: Scope): Promise<RunSummary> {
    const scope = withProject(scopeIn, null)
    const ws = scope.workspaceId
    const db = store.db

    // ── 저장소 표시 메우기(.git 이 있던 폴더에서 '그냥 폴더'로 들어온 자료) ──
    await adoptWalkedRepos({ store, clock, ids }, scope)

    // ── 읽기 ──
    const rawItems = await visibleItems(db, scope)
      .leftJoin('item_revision as r', 'r.id', 'i.current_revision_id')
      .select(['i.id', 'i.source_id', 'i.display_path', 'i.file_name', 'i.extension', 'i.kind', 'i.repo_id', 'i.current_revision_id', 'i.secret_suspect', 'i.quarantine_reason', 'i.sensitivity_decision', 'r.sha256'])
      .orderBy('i.id')
      .execute()
    const items: ItemRow[] = rawItems.map((row) => ({
      id: row.id,
      sourceId: row.source_id,
      displayPath: row.display_path,
      fileName: row.file_name,
      extension: row.extension,
      kind: row.kind,
      repoId: row.repo_id,
      revisionId: row.current_revision_id,
      sha256: row.sha256,
      bodyVisible: row.secret_suspect === 0 && row.quarantine_reason === null && row.sensitivity_decision !== 'exclude',
    }))

    const allCategories = await db.selectFrom('category').selectAll().where('workspace_id', '=', ws).orderBy('created_at').orderBy('id').execute()
    const liveCategories = allCategories.filter((row) => row.deleted_at === null)
    const dismissedKeys = new Set(allCategories.filter((row) => row.deleted_at !== null && row.kind === 'topic').map((row) => row.name_key))
    const linksByItem = new Map<ItemId, ItemCategoryTable[]>()
    for (const row of await db.selectFrom('item_category').selectAll().where('workspace_id', '=', ws).execute()) {
      const list = linksByItem.get(row.item_id)
      if (list === undefined) linksByItem.set(row.item_id, [row])
      else list.push(row)
    }
    // 사람 손이 닿은 카테고리: 사람이 만들었거나 이름·낱말을 고쳤거나, 사람이 붙인·확인한·뗀 줄이 있는 것
    const humanTouched = new Set<CategoryId>()
    for (const row of liveCategories) if (!isUntouchedAuto(row)) humanTouched.add(row.id)
    for (const list of linksByItem.values()) for (const row of list) if (row.status !== 'active' || row.origin === 'manual' || row.origin === 'answer' || row.decided_by_member_id !== null) humanTouched.add(row.category_id)
    // 저장소 하나에 카테고리가 여러 벌이면(옛 판에서 겹쳐 생김) 사람 손이 닿은 것, 없으면 가장 먼저 만든 것을 씁니다.
    const repoCategory = new Map<RepoId, CategoryId>()
    for (const row of liveCategories) {
      if (row.kind !== 'repo' || row.repo_id === null) continue
      const have = repoCategory.get(row.repo_id)
      if (have === undefined || (!humanTouched.has(have) && humanTouched.has(row.id))) repoCategory.set(row.repo_id, row.id)
    }
    // 폴더(가장 가까운 뜻 있는 폴더)의 자리(수집 경로 + 길)마다 저장소 밖 자료를 세어, 소스 코드가 더 많은 자리를 가려 둡니다.
    // 그런 폴더의 이름은 주제가 아니라 코드의 자리입니다(rbac · upstream 처럼 목록에 없는 이름도 여기서 걸립니다).
    // 이름이 아니라 자리로 가립니다 — 다른 곳에 같은 이름의 코드 폴더가 들어와도 문서 폴더의 주제는 그대로입니다.
    // 자료만 보고 정하므로 몇 번을 돌려도 같은 답이 나옵니다.
    const hintByItem = new Map<ItemId, FolderHint | null>()
    const placeOf = (item: ItemRow, hint: FolderHint): string => `${item.sourceId}\n${hint.path.normalize('NFC').toLowerCase()}`
    const folderMix = new Map<string, { key: string; all: number; code: number }>()
    for (const item of items) {
      if (item.repoId !== null) continue
      const hint = folderHint(item.displayPath)
      hintByItem.set(item.id, hint)
      if (hint === null) continue
      const place = placeOf(item, hint)
      const mix = folderMix.get(place) ?? { key: hint.key, all: 0, code: 0 }
      mix.all += 1
      if (isSourceLike(item)) mix.code += 1
      folderMix.set(place, mix)
    }
    const codeHeavy = new Set<string>()
    /** 폴더 이름(견줄 꼴)마다, 코드 자리가 아닌 곳에 든 저장소 밖 자료 수 */
    const folderDocs = new Map<string, number>()
    for (const [place, mix] of folderMix) {
      if (mix.code * 2 > mix.all) codeHeavy.add(place)
      else folderDocs.set(mix.key, (folderDocs.get(mix.key) ?? 0) + mix.all)
    }
    /** 이 자료의 뜻 있는 폴더가 소스 코드가 더 많은 자리인가 */
    const inCodeFolder = (item: ItemRow): boolean => {
      const hint = hintByItem.get(item.id) ?? null
      return hint !== null && codeHeavy.has(placeOf(item, hint))
    }
    // 이름이 같은 주제가 여러 벌이면(옛 판에서 겹쳐 생김) 사람 손이 닿은 것, 없으면 가장 먼저 만든 것을 씁니다.
    const topicByKey = new Map<string, CategoryId>()
    for (const row of liveCategories) {
      if (row.kind !== 'topic') continue
      const have = topicByKey.get(row.name_key)
      if (have === undefined || (!humanTouched.has(have) && humanTouched.has(row.id))) topicByKey.set(row.name_key, row.id)
    }
    /**
     * 지금 규칙으로는 생기지 않을 손대지 않은 자동 후보 — 견주지 않습니다(자료가 남지 않아 끝에서 지워집니다).
     *   - 이름이 뜻 있는 폴더 이름이 아님(코드 관례 이름, 점·밑줄로 시작)
     *   - 그 이름의 폴더 가운데 코드 자리가 아닌 곳에 저장소 밖 자료가 후보를 만들 만큼(MIN_FOLDER_BUNDLE) 없음 —
     *     소스 코드가 더 많은 폴더의 이름이거나, 저장소 안의 폴더 이름에서 온 후보가 다른 문서의 본문 낱말 하나로 살아남지 않게
     *   - 같은 이름의 다른 벌이 쓰임
     */
    const outdatedCandidate = (row: CategoryTable): boolean => {
      if (row.kind !== 'topic' || row.stage !== 'candidate' || !isUntouchedAuto(row) || humanTouched.has(row.id)) return false
      if (topicByKey.get(row.name_key) !== row.id) return true
      if (parseJson<{ type?: string } | null>(row.basis_json, null)?.type !== 'folder') return false
      return folderHint(`${row.name}/x`)?.key !== row.name_key || (folderDocs.get(row.name_key) ?? 0) < MIN_FOLDER_BUNDLE
    }
    const topicTerms: { category: CategoryTable; terms: CategoryTerms }[] = liveCategories
      .filter((row) => row.kind === 'topic' && !outdatedCandidate(row))
      // 자동으로 만든 후보(사람이 확인하지 않음)는 폴더 단서를 가장 가까운 뜻 있는 폴더로만 봅니다.
      .map((category) => ({ category, terms: categoryTerms(category.name, parseJson<string[]>(category.keywords_json, []), category.origin === 'auto' && category.stage === 'candidate') }))
    const liveById = new Map(liveCategories.map((row) => [row.id, row]))
    const repos = new Map((await db.selectFrom('git_repo').select(['id', 'name']).where('workspace_id', '=', ws).execute()).map((row) => [row.id, row.name]))

    const stateByItem = new Map<ItemId, ClassifyStateTable>()
    for (const row of await db.selectFrom('classify_state').selectAll().where('workspace_id', '=', ws).execute()) stateByItem.set(row.item_id, row)

    const rules = await loadClassifyRules(db, scope)
    const asideRules = new Map<AsideKind, LoadedRule>()
    const signatureRules = new Map<string, LoadedRule>()
    const wordRules: LoadedRule[] = []
    /** 낱말 질문에 '늘 이렇게'로 답해 둔 규칙(signature 'word:…' → 카테고리) — 이미 붙인 줄을 지키는 데 씁니다 */
    const wordAnswerRules = new Map<string, LoadedRule>()
    for (const rule of rules) {
      if (rule.spec.match.type === 'aside-kind') asideRules.set(rule.spec.match.value, rule)
      else if (rule.spec.match.type === 'signature') {
        signatureRules.set(rule.spec.match.value, rule)
        if (rule.spec.match.value.startsWith('word:') && rule.spec.action.type === 'category') wordAnswerRules.set(rule.id, rule)
      } else wordRules.push(rule)
    }

    const questions = await db.selectFrom('classify_question').selectAll().where('workspace_id', '=', ws).execute()
    const questionBySignature = new Map(questions.map((row) => [row.signature, row]))

    // ── 읽어 낸 글의 단서(판이 같으면 장부에 적어 둔 것을 씁니다) ──
    const featureCache = new Map<ItemId, TextFeatures | null>()
    const freshFeatures = new Set<ItemId>()
    async function featuresOf(item: ItemRow): Promise<TextFeatures | null> {
      if (featureCache.has(item.id)) return featureCache.get(item.id) ?? null
      let features: TextFeatures | null = null
      const state = stateByItem.get(item.id)
      if (!item.bodyVisible || item.sha256 === null) {
        features = null
      } else if (state !== undefined && state.revision_id === item.revisionId && state.engine_version === CLASSIFY_ENGINE_VERSION && state.features_json !== null) {
        features = parseJson<TextFeatures | null>(state.features_json, null)
      } else {
        const read = await extractor.readText(scope, item.sha256)
        features = read.status === 'ok' ? textFeatures(read.value.text) : { title: null, words: [] }
        freshFeatures.add(item.id)
      }
      featureCache.set(item.id, features)
      return features
    }

    // ── 자료마다 정하기 ──
    const decisions = new Map<ItemId, Decision>()
    const newCategories: CategoryTable[] = []
    const now = clock.now()
    const folderBundles = new Map<string, { show: string; items: ItemRow[] }>()
    /** 자료마다 사람이 '아님'으로 뗀 카테고리 */
    const removedByItem = new Map<ItemId, Set<CategoryId>>()
    let pendingName: ItemRow[] = []

    const blank = (over: Partial<Decision>): Decision => ({ status: 'unplaced', asideKind: null, asideDecision: null, excludeByRule: null, signature: null, candidates: [], attach: null, locked: false, ...over })

    function ensureRepoCategory(repoId: RepoId): CategoryId {
      const have = repoCategory.get(repoId)
      if (have !== undefined) return have
      const name = repos.get(repoId) ?? '저장소'
      const row: CategoryTable = { id: newCategoryId(ids), workspace_id: ws, kind: 'repo', stage: 'confirmed', name, name_key: keyOf(name), keywords_json: '[]', repo_id: repoId, origin: 'auto', basis_json: JSON.stringify({ type: 'repo', value: name }), merged_into_id: null, created_by: null, created_at: now, updated_at: now, deleted_at: null }
      newCategories.push(row)
      liveById.set(row.id, row)
      repoCategory.set(repoId, row.id)
      return row.id
    }

    for (const item of items) {
      const links = linksByItem.get(item.id) ?? []
      const removed = new Set(links.filter((row) => row.status === 'removed').map((row) => row.category_id))
      const human = links.some((row) => row.status === 'active' && liveById.has(row.category_id) && (row.origin === 'manual' || row.origin === 'answer' || row.decided_by_member_id !== null))
      const prior = stateByItem.get(item.id)
      if (removed.size > 0) removedByItem.set(item.id, removed)

      // 1. 정리 대상이 아닐 수 있는 것
      // 저장소 안은 보지 않습니다. 다만 저장소 표시가 나중에 메워진 자료에 사람이 이미 정해 둔 것(빼기·두기)이 있으면 그 갈래를 그대로 둡니다 —
      // 지우면 프로젝트에서 빠진 채로 목록에서 사라져 되돌릴 길이 없어집니다. 되돌리면(결정이 비면) 다음부터 저장소 자료로 봅니다.
      const decidedAside = item.repoId !== null && prior !== undefined && prior.aside_kind !== null && prior.aside_decision !== null
      const asideKind = asideKindOf({ fileName: item.fileName, extension: item.extension, inRepo: item.repoId !== null && !decidedAside })
      let asideDecision: Decision['asideDecision'] = null
      let excludeByRule: RuleId | null = null
      if (asideKind !== null) {
        if (prior !== undefined && prior.aside_kind === asideKind && prior.aside_decision !== null) asideDecision = prior.aside_decision
        else {
          const rule = asideRules.get(asideKind)
          if (rule !== undefined && rule.spec.action.type === 'aside') {
            asideDecision = rule.spec.action.decision
            if (asideDecision === 'excluded') excludeByRule = rule.id
          }
        }
      }
      const aside = { asideKind, asideDecision, excludeByRule }

      // 0. 사람이 붙였거나 확인한 것
      if (human) {
        decisions.set(item.id, blank({ ...aside, status: 'placed', locked: true }))
        continue
      }
      if (asideKind !== null && asideDecision !== 'kept') {
        decisions.set(item.id, blank({ ...aside, status: 'aside' }))
        continue
      }

      const shape = signatureOf(item.fileName)

      // 2. 내가 답해 둔 규칙
      let ruled: Decision | null = null
      const bySignature = shape === null ? undefined : signatureRules.get(shape.signature)
      const hits = [...(bySignature === undefined ? [] : [bySignature]), ...wordRules.filter((rule) => rule.spec.match.type === 'word' && wordRuleMatches(rule.spec.match.value, item.displayPath))]
      for (const rule of hits) {
        const action = rule.spec.action
        if (action.type === 'unplaced') {
          ruled = blank({ ...aside, status: 'unplaced', signature: shape?.signature ?? null })
          break
        }
        if (action.type === 'category' && liveById.has(action.categoryId) && !removed.has(action.categoryId)) {
          const text = `내가 답해 둔 규칙: ${rule.name}`
          ruled = blank({ ...aside, status: 'placed', signature: shape?.signature ?? null, attach: { categoryId: action.categoryId, confidence: 'confirmed', origin: 'rule', evidence: [{ type: 'rule', text }], refId: rule.id }, candidates: [{ categoryId: action.categoryId, name: liveById.get(action.categoryId)?.name ?? '', signals: [{ type: 'rule', text }], detector: 'rule' }] })
          break
        }
      }
      // 낱말 질문에 '늘 이렇게'로 답해 붙은 줄: 그 규칙이 켜져 있고 자료가 그때 그대로면 둡니다.
      // 낱말 묶음은 돌릴 때마다 다시 만들어져(6번 걸음), 불용어가 늘거나 묶음이 줄면 답이 말없이 사라질 수 있습니다.
      if (ruled === null && wordAnswerRules.size > 0 && prior !== undefined && prior.revision_id === item.revisionId) {
        for (const row of links) {
          if (row.status !== 'active' || row.origin !== 'rule' || row.decided_by_member_id !== null || row.ref_id === null) continue
          const rule = wordAnswerRules.get(row.ref_id as RuleId)
          if (rule === undefined || rule.spec.action.type !== 'category' || rule.spec.action.categoryId !== row.category_id || !liveById.has(row.category_id)) continue
          ruled = blank({ ...aside, status: 'placed', signature: rule.spec.match.value, attach: { categoryId: row.category_id, confidence: 'confirmed', origin: 'rule', evidence: [{ type: 'rule', text: `내가 답해 둔 규칙: ${rule.name}` }], refId: rule.id } })
          break
        }
      }
      if (ruled !== null) {
        decisions.set(item.id, ruled)
        continue
      }

      // 3. 저장소 — 저장소 한 자리에 놓고 멈춥니다. 안의 폴더 이름은 후보도 질문도 만들지 않습니다.
      if (item.repoId !== null) {
        const categoryId = ensureRepoCategory(item.repoId)
        if (!removed.has(categoryId)) {
          const name = liveById.get(categoryId)?.name ?? ''
          const text = `저장소 '${name}' 안의 파일`
          decisions.set(item.id, blank({ ...aside, status: 'placed', attach: { categoryId, confidence: 'confirmed', origin: 'auto', evidence: [{ type: 'repo', text }], refId: null }, candidates: [{ categoryId, name, signals: [{ type: 'repo', text }], detector: 'rule' }] }))
          continue
        }
      }
      // 사람이 '이 저장소 아님'으로 뗀 저장소 자료는 4번까지만 봅니다(5·6번으로 보내지 않습니다).
      const repoDetached = item.repoId !== null

      // 4. 있는 카테고리와 견주기 — 이름과 폴더를 먼저 보고, 그것만으로 확정이 안 되면 글을 봅니다
      const usable = topicTerms.filter((entry) => !removed.has(entry.category.id))
      // 소스 코드가 더 많은 자리의 자료는 자동 후보에 폴더 단서로 끌려가지 않습니다(이름이 같은 다른 자리의 문서 폴더에서 온 후보).
      const codePlace = item.repoId === null && inCodeFolder(item)
      const rank = (features: TextFeatures | null): { category: CategoryTable; signals: Signal[] }[] => {
        const signals = itemSignals(item.displayPath, item.fileName, features)
        if (codePlace) signals.hintKey = null
        return usable
          .map((entry) => ({ category: entry.category, signals: matchCategory(signals, entry.terms) }))
          .filter((entry) => entry.signals.length > 0)
          .sort((a, b) => signalScore(b.signals) - signalScore(a.signals))
      }
      let ranked = usable.length === 0 ? [] : rank(null)
      if (usable.length > 0 && (ranked[0]?.signals.length ?? 0) < 2) ranked = rank(await featuresOf(item))
      const candidates: Candidate[] = ranked.slice(0, 3).map((entry) => ({ categoryId: entry.category.id, name: entry.category.name, signals: entry.signals, detector: 'rule' }))
      const best = ranked[0]
      if (best !== undefined) {
        decisions.set(item.id, blank({ ...aside, status: 'placed', signature: shape?.signature ?? null, candidates, attach: { categoryId: best.category.id, confidence: best.signals.length >= 2 ? 'confirmed' : 'assumed', origin: 'auto', evidence: best.signals, refId: null } }))
        continue
      }

      // 5·6 은 묶음을 봐야 해서 뒤에서 정합니다
      decisions.set(item.id, blank({ ...aside, signature: shape?.signature ?? null }))
      if (repoDetached) continue
      // 소스 코드가 더 많은 자리: 후보를 만들지 않고, 묻지도 않고 '아직 자리 없음'에 둡니다.
      if (codePlace) continue
      const folder = hintByItem.get(item.id) ?? null
      // 이 폴더의 주제를 사람이 이 자료에서 뗐으면('아님') 같은 이름으로 다시 묶지 않습니다(이름·낱말 묶음으로는 물을 수 있습니다).
      const sameName = folder === null ? undefined : topicByKey.get(folder.key)
      const detached = sameName !== undefined && removed.has(sameName)
      if (folder !== null && !dismissedKeys.has(folder.key) && !detached) {
        const bundle = folderBundles.get(folder.key)
        if (bundle === undefined) folderBundles.set(folder.key, { show: folder.show, items: [item] })
        else bundle.items.push(item)
      } else pendingName.push(item)
    }

    // 5. 폴더 이름으로 후보 카테고리 만들기
    for (const [key, bundle] of folderBundles) {
      if (bundle.items.length < MIN_FOLDER_BUNDLE) {
        pendingName.push(...bundle.items)
        continue
      }
      const row: CategoryTable = { id: newCategoryId(ids), workspace_id: ws, kind: 'topic', stage: 'candidate', name: bundle.show, name_key: key, keywords_json: '[]', repo_id: null, origin: 'auto', basis_json: JSON.stringify({ type: 'folder', value: bundle.show }), merged_into_id: null, created_by: null, created_at: now, updated_at: now, deleted_at: null }
      newCategories.push(row)
      // 다음에 돌릴 때(4번 걸음)와 같은 결과가 나오게, 새 카테고리에 닿는 단서를 같은 방법으로 셉니다.
      const terms = categoryTerms(row.name, [], true)
      for (const item of bundle.items) {
        let signals = matchCategory(itemSignals(item.displayPath, item.fileName, null), terms)
        if (signals.length < 2) signals = matchCategory(itemSignals(item.displayPath, item.fileName, await featuresOf(item)), terms)
        if (signals.length === 0) signals = [{ type: 'folder', text: `폴더 이름에 '${bundle.show}'` }]
        const decision = decisions.get(item.id) as Decision
        decision.status = 'placed'
        decision.attach = { categoryId: row.id, confidence: signals.length >= 2 ? 'confirmed' : 'assumed', origin: 'auto', evidence: signals, refId: null }
        decision.candidates = [{ categoryId: row.id, name: row.name, signals, detector: 'rule' }]
      }
    }
    // 소스 코드 · 점 파일 · 점 폴더 안의 파일 · 설정 파일은 6번 걸음 전체에서 뺍니다('아직 자리 없음'에 남습니다).
    pendingName = pendingName.filter(isAskable).sort((a, b) => (a.id < b.id ? -1 : 1))

    // 6. 같은 꼴의 묶음 → 질문
    interface Ask {
      signature: string
      basis: 'name' | 'word'
      word: string
      items: ItemRow[]
    }
    const asks = new Map<string, Ask>()
    const byShape = new Map<string, Ask>()
    for (const item of pendingName) {
      const shape = signatureOf(item.fileName)
      if (shape === null) continue
      const ask = byShape.get(shape.signature)
      if (ask === undefined) byShape.set(shape.signature, { signature: shape.signature, basis: 'name', word: shape.word, items: [item] })
      else ask.items.push(item)
    }
    const pendingWord: ItemRow[] = []
    const inNameAsk = new Set<ItemId>()
    for (const ask of byShape.values()) {
      if (ask.items.length < MIN_ASK_BUNDLE) continue
      asks.set(ask.signature, ask)
      for (const item of ask.items) inNameAsk.add(item.id)
    }
    for (const item of pendingName) if (!inNameAsk.has(item.id)) pendingWord.push(item)

    const wordCount = new Map<string, number>()
    const wordsOfItem = new Map<ItemId, string[]>()
    for (const item of pendingWord) {
      const words = (await featuresOf(item))?.words ?? []
      wordsOfItem.set(item.id, words)
      for (const word of words) wordCount.set(word, (wordCount.get(word) ?? 0) + 1)
    }
    const byWord = new Map<string, Ask>()
    for (const item of pendingWord) {
      let pick: string | null = null
      for (const word of wordsOfItem.get(item.id) ?? []) {
        const count = wordCount.get(word) ?? 0
        if (count < MIN_ASK_BUNDLE) continue
        if (pick === null || count > (wordCount.get(pick) ?? 0) || (count === wordCount.get(pick) && word < pick)) pick = word
      }
      if (pick === null) continue
      const signature = `word:${pick}`
      const ask = byWord.get(signature)
      if (ask === undefined) byWord.set(signature, { signature, basis: 'word', word: pick, items: [item] })
      else ask.items.push(item)
    }
    for (const ask of byWord.values()) if (ask.items.length >= MIN_ASK_BUNDLE && signatureRules.get(ask.signature) === undefined) asks.set(ask.signature, ask)
    // 낱말 묶음에 답해 둔 규칙(이 꼴은 이 카테고리 / 묻지 않기)
    for (const ask of byWord.values()) {
      const rule = signatureRules.get(ask.signature)
      if (rule === undefined) continue
      for (const item of ask.items) {
        const decision = decisions.get(item.id) as Decision
        decision.signature = ask.signature
        const action = rule.spec.action
        if (action.type === 'category' && liveById.has(action.categoryId)) {
          const text = `내가 답해 둔 규칙: ${rule.name}`
          decision.status = 'placed'
          decision.attach = { categoryId: action.categoryId, confidence: 'confirmed', origin: 'rule', evidence: [{ type: 'rule', text }], refId: rule.id }
        }
      }
    }

    const questionWrites: { ask: Ask; existing: (typeof questions)[number] | undefined }[] = []
    for (const ask of asks.values()) {
      const existing = questionBySignature.get(ask.signature)
      // 이미 답한 꼴(이번만 적용)은 다시 묻지 않습니다. 새로 들어온 같은 꼴은 '아직 자리 없음'에 둡니다.
      const answered = existing !== undefined && existing.status === 'answered'
      for (const item of ask.items) {
        const decision = decisions.get(item.id) as Decision
        decision.signature = ask.signature
        decision.status = answered ? 'unplaced' : 'asked'
        decision.candidates = [{ categoryId: null, name: ask.word, signals: [{ type: ask.basis === 'name' ? 'name' : 'words', text: ask.basis === 'name' ? `파일 이름이 '${ask.word}'(으)로 시작` : `본문에 자주 나오는 낱말 '${ask.word}'` }], detector: 'rule' }]
      }
      if (!answered) questionWrites.push({ ask, existing })
    }
    const liveSignatures = new Set(questionWrites.map((entry) => entry.ask.signature))
    const staleQuestions = questions.filter((row) => row.status !== 'answered' && !liveSignatures.has(row.signature))

    // ── 적기(달라진 것만) ──
    let changed = 0
    const summary: RunSummary = { items: items.length, placed: 0, assumed: 0, unplaced: 0, asked: 0, aside: 0, newCategories: newCategories.length, openQuestions: 0, changed: 0 }

    if (newCategories.length > 0) {
      // 넣기 직전에 같은 저장소 · 같은 이름의 살아 있는 줄을 다시 찾습니다. 읽은 뒤에 다른 분류기(다른 프로세스의 일꾼)가
      // 먼저 넣었으면 그것을 씁니다 — 저장소 카테고리가 여러 벌 생기지 않게.
      const remap = new Map<CategoryId, CategoryId>()
      await store.write(async (trx) => {
        remap.clear()
        for (const row of newCategories) {
          const base = trx.selectFrom('category').select('id').where('workspace_id', '=', ws).where('deleted_at', 'is', null).where('kind', '=', row.kind)
          const have = await (row.kind === 'repo' ? base.where('repo_id', '=', row.repo_id) : base.where('name_key', '=', row.name_key)).orderBy('created_at').orderBy('id').executeTakeFirst()
          if (have !== undefined) remap.set(row.id, have.id)
          else await trx.insertInto('category').values(row).execute()
        }
      })
      if (remap.size > 0) {
        for (const [itemId, decision] of decisions) {
          const to = decision.attach === null ? undefined : remap.get(decision.attach.categoryId)
          if (decision.attach !== null && to !== undefined) {
            // 이미 있던 줄이 이 자료에서 사람이 뗀 카테고리면 붙이지 않습니다(줄 없이 '자리 잡음'으로만 적히지 않게).
            if (removedByItem.get(itemId)?.has(to) === true) {
              decision.attach = null
              decision.status = 'unplaced'
              decision.candidates = []
              continue
            }
            decision.attach.categoryId = to
          }
          for (const candidate of decision.candidates) {
            const mapped = candidate.categoryId === null ? undefined : remap.get(candidate.categoryId)
            if (mapped !== undefined) candidate.categoryId = mapped
          }
        }
        summary.newCategories -= remap.size
      }
    }

    await store.write(async (trx) => {
      for (const { ask, existing } of questionWrites) {
        const suggestion = JSON.stringify({ name: ask.word, basis: ask.basis, word: ask.word })
        if (existing === undefined) {
          await trx
            .insertInto('classify_question')
            .values({ id: newQuestionId(ids), workspace_id: ws, kind: 'place', signature: ask.signature, status: 'open', suggestion_json: suggestion, item_count: ask.items.length, answer_json: null, created_at: now, updated_at: now, answered_at: null, answered_by_member_id: null })
            .onConflict((oc) => oc.columns(['workspace_id', 'kind', 'signature']).doUpdateSet({ item_count: ask.items.length, updated_at: now }))
            .execute()
        } else if (existing.item_count !== ask.items.length) {
          await trx.updateTable('classify_question').set({ item_count: ask.items.length, updated_at: now }).where('id', '=', existing.id).execute()
        }
      }
      for (const row of staleQuestions) await trx.deleteFrom('classify_question').where('id', '=', row.id).where('status', '!=', 'answered').execute()
    })
    summary.openQuestions = questionWrites.filter((entry) => entry.existing?.status !== 'later').length

    for (const part of chunksOf(items)) {
      await store.write(async (trx) => {
        for (const item of part) {
          const decision = decisions.get(item.id) as Decision
          const links = linksByItem.get(item.id) ?? []
          const prior = stateByItem.get(item.id)
          let touched = false

          if (!decision.locked) {
            // 분류기가 붙인 줄(사람이 확인하지 않은 rule · auto)만 고칩니다.
            const own = links.filter((row) => row.status === 'active' && (row.origin === 'rule' || row.origin === 'auto') && row.decided_by_member_id === null)
            const want = decision.attach
            for (const row of own) {
              if (want !== null && row.category_id === want.categoryId) continue
              await trx.deleteFrom('item_category').where('item_id', '=', item.id).where('category_id', '=', row.category_id).where('status', '=', 'active').where('decided_by_member_id', 'is', null).execute()
              touched = true
            }
            if (want !== null) {
              const have = own.find((row) => row.category_id === want.categoryId)
              const evidence = JSON.stringify(want.evidence)
              if (have === undefined) {
                await trx
                  .insertInto('item_category')
                  .values({ workspace_id: ws, item_id: item.id, category_id: want.categoryId, status: 'active', origin: want.origin, confidence: want.confidence, evidence_json: evidence, ref_id: want.refId, decided_by_member_id: null, created_at: now, updated_at: now })
                  .onConflict((oc) => oc.columns(['item_id', 'category_id']).doNothing())
                  .execute()
                touched = true
              } else if (have.confidence !== want.confidence || have.origin !== want.origin || have.evidence_json !== evidence || have.ref_id !== want.refId) {
                await trx.updateTable('item_category').set({ confidence: want.confidence, origin: want.origin, evidence_json: evidence, ref_id: want.refId, updated_at: now }).where('item_id', '=', item.id).where('category_id', '=', want.categoryId).execute()
                touched = true
              }
            }
          }

          if (decision.excludeByRule !== null) {
            await trx.updateTable('project_item').set({ status: 'excluded', excluded_rule_id: decision.excludeByRule, excluded_at: now }).where('workspace_id', '=', ws).where('item_id', '=', item.id).where('status', '=', 'included').execute()
          }

          // 옛 판이 뽑은 낱말은 남기지 않습니다(판 번호가 같을 때만 이어 씁니다).
          const features = freshFeatures.has(item.id) ? JSON.stringify(featureCache.get(item.id) ?? null) : prior !== undefined && prior.revision_id === item.revisionId && prior.engine_version === CLASSIFY_ENGINE_VERSION ? prior.features_json : null
          const candidates = JSON.stringify(decision.locked && prior !== undefined ? parseJson<Candidate[]>(prior.candidates_json, []) : decision.candidates)
          const next = { revision_id: item.revisionId, engine_version: CLASSIFY_ENGINE_VERSION, status: decision.status, aside_kind: decision.asideKind, aside_decision: decision.asideDecision, signature: decision.signature, candidates_json: candidates, features_json: features }
          if (prior === undefined) {
            await trx
              .insertInto('classify_state')
              .values({ workspace_id: ws, item_id: item.id, ...next, classified_at: now })
              .onConflict((oc) => oc.columns(['item_id']).doUpdateSet({ ...next, classified_at: now }))
              .execute()
            touched = true
          } else if (
            prior.revision_id !== next.revision_id ||
            prior.engine_version !== next.engine_version ||
            prior.status !== next.status ||
            prior.aside_kind !== next.aside_kind ||
            prior.aside_decision !== next.aside_decision ||
            prior.signature !== next.signature ||
            prior.candidates_json !== next.candidates_json ||
            prior.features_json !== next.features_json
          ) {
            await trx.updateTable('classify_state').set({ ...next, classified_at: now }).where('item_id', '=', item.id).execute()
            touched = true
          }
          if (touched) changed += 1

          if (decision.status === 'placed') {
            summary.placed += 1
            if (decision.attach?.confidence === 'assumed') summary.assumed += 1
          } else summary[decision.status] += 1
        }
      })
    }
    // ── 정리: 자료가 하나도 남지 않은 손대지 않은 자동 줄(주제 후보, 겹친 저장소 카테고리의 빈 벌)을 지웁니다 ──
    // deleted_at 을 찍지 않고 행을 지웁니다. 찍으면 그 이름이 '사람이 지운 이름'으로 남아 문서 폴더에서도 다시는 후보가 되지 않습니다.
    // 이번 실행이 읽은 줄만 봅니다(그 사이 다른 분류기가 새로 만든 줄은 건드리지 않습니다).
    const inUse = new Set<CategoryId>()
    for (const decision of decisions.values()) if (decision.attach !== null) inUse.add(decision.attach.categoryId)
    // 꺼 둔 규칙이 가리키는 카테고리도 남깁니다(다시 켜면 쓰입니다).
    for (const row of await db.selectFrom('rule').select('spec_json').where('workspace_id', '=', ws).where('kind', '=', CLASSIFY_RULE_KIND).execute()) {
      const spec = parseJson<ClassifyRuleSpec | null>(row.spec_json, null)
      if (spec !== null && spec.action?.type === 'category') inUse.add(spec.action.categoryId)
    }
    for (const row of allCategories) if (row.merged_into_id !== null) inUse.add(row.merged_into_id as CategoryId)
    const chosenRepo = new Set(repoCategory.values())
    const sweep = liveCategories.filter((row) => {
      if (!isUntouchedAuto(row) || humanTouched.has(row.id) || inUse.has(row.id)) return false
      if (row.kind === 'topic') return row.stage === 'candidate'
      // 저장소 카테고리는 겹친 벌만 지웁니다(고른 한 벌은 자료가 없어도 남깁니다 — 프로젝트를 바꾸면 다시 쓰입니다).
      return row.kind === 'repo' && !chosenRepo.has(row.id)
    })
    for (const part of chunksOf(sweep)) {
      await store.write(async (trx) => {
        for (const row of part) {
          // 남은 줄이 분류기가 붙인 줄(보이지 않게 된 자료의 것)뿐일 때만 지웁니다. 사람의 줄이 하나라도 있으면 그대로 둡니다.
          const human = await trx
            .selectFrom('item_category')
            .select('item_id')
            .where('category_id', '=', row.id)
            .where((eb) => eb.or([eb('status', '!=', 'active'), eb('origin', 'not in', ['rule', 'auto']), eb('decided_by_member_id', 'is not', null)]))
            .limit(1)
            .executeTakeFirst()
          if (human !== undefined) continue
          // 그 사이 사람이 고쳤으면(이름·낱말·확인) 두고, 규칙이나 합친 줄이 가리키게 됐어도 둡니다.
          const fresh = await trx.selectFrom('category').selectAll().where('id', '=', row.id).executeTakeFirst()
          if (fresh === undefined || !isUntouchedAuto(fresh) || fresh.stage !== row.stage) continue
          const pointed = await trx.selectFrom('category').select('id').where('workspace_id', '=', ws).where('merged_into_id', '=', row.id).limit(1).executeTakeFirst()
          if (pointed !== undefined) continue
          await trx.deleteFrom('item_category').where('category_id', '=', row.id).execute()
          await trx.deleteFrom('category').where('id', '=', row.id).where('workspace_id', '=', ws).execute()
        }
      })
    }

    summary.changed = changed
    return summary
  }

  return {
    /** 작업 공간 전체를 다시 분류합니다. 같은 프로세스 안에서는 한 번에 하나만 돕니다 */
    run(scope: Scope): Promise<RunSummary> {
      const next = running.then(
        () => runOnce(scope),
        () => runOnce(scope),
      )
      running = next.catch(() => undefined)
      return next
    },
  }
}

export type Classifier = ReturnType<typeof createClassifier>
