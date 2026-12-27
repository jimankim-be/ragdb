/**
 * /api/v1 — 분류: 카테고리, 프로젝트, 규칙으로 알아서 분류, 질문함(LLM 없이).
 *
 *   GET    /api/v1/categories                    카테고리별 자료 수, 아직 자리 없는 것·물어볼 것·정리 대상이 아닐 수 있는 것의 수
 *   POST   /api/v1/categories                    만들기
 *   PATCH  /api/v1/categories/:id                이름 바꾸기 · 후보를 확정으로
 *   POST   /api/v1/categories/:id/merge          다른 카테고리에 합치기
 *   DELETE /api/v1/categories/:id                없애기(자료는 지워지지 않고 자리만 잃습니다)
 *   GET    /api/v1/categories/:id/items          그 카테고리의 자료와 붙인 까닭. :id 가 'unplaced' 면 아직 자리 없는 자료
 *   GET    /api/v1/items/:id/classification      자료 하나의 카테고리·까닭·후보·든 프로젝트
 *   POST   /api/v1/classify/assign               고른 자료에 카테고리를 붙이거나 뗌(사람이 직접)
 *   POST   /api/v1/classify/confirm              가정으로 붙은 것에 맞음/아님
 *   POST   /api/v1/classify/run                  작업 공간 전체를 다시 분류
 *   GET    /api/v1/classify/questions            질문함(같은 꼴의 묶음마다 한 건)
 *   POST   /api/v1/classify/questions/:id/answer 답하기 · POST …/undo 답 되돌리기
 *   GET    /api/v1/classify/aside                정리 대상이 아닐 수 있는 것(설치 파일·임시 파일·압축·화면 캡처 등)의 묶음
 *   POST   /api/v1/classify/aside                묶음을 빼거나(exclude) 자료로 두거나(keep) 결정을 되돌림(reset)
 *   GET    /api/v1/classify/rules                분류 규칙 · POST 낱말 규칙 만들기(dryRun 이면 걸리는 자료만 봄) · DELETE …/:id
 *   GET    /api/v1/projects                      프로젝트 목록(자료 수 · 저장소 수) · POST 만들기 · PATCH …/:id 이름 바꾸기
 *   GET    /api/v1/projects/:id                  프로젝트 하나: 들어온 길별 수 · 저장소 · 뺀 수
 *   DELETE /api/v1/projects/:id                  빈 프로젝트 지우기(기본 프로젝트와 자료가 이어진 프로젝트는 거절)
 *   GET    /api/v1/projects/:id/items            그 프로젝트에 이어진 자료(들어온 길 · 저장소 안팎으로 거름)
 *   POST   /api/v1/projects/:id/items            자료(고른 것 · 카테고리 · 저장소 · 수집 경로의 저장소 밖 자료 전부)를 프로젝트에 잇거나 뺌
 *   GET    /api/v1/scattered                     흩어진 것 찾기(읽기만): 뼈대에서 단서를 뽑아 기본 프로젝트의 저장소 밖 자료를 묶음으로
 *   GET    /api/v1/scattered/items               그 묶음 하나의 자료 줄(읽기만)
 *
 * 받는 값은 zod 스키마로 검사합니다. 응답은 아래 형식(interface)입니다.
 */
import { z } from 'zod'
import { PROJECT_TYPE_KEYS } from './project-docs.ts'

const itemId = z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다')
const categoryId = z.string().regex(/^cat_[0-9a-z_]+$/, 'cat_ 로 시작하는 ID 여야 합니다')
const projectId = z.string().regex(/^prj_[0-9a-z_]+$/, 'prj_ 로 시작하는 ID 여야 합니다')
const nameText = z.string().trim().min(1).max(80)
const itemIds = z.array(itemId).min(1).max(2000)
const repoId = z.string().regex(/^repo_[0-9a-z_]+$/, 'repo_ 로 시작하는 ID 여야 합니다')
const sourceId = z.string().regex(/^src_[0-9a-z_]+$/, 'src_ 로 시작하는 ID 여야 합니다')
/** 틀의 실행 하나를 가리키는 표시. 화면이 짓는다(영문 소문자 · 숫자 12자). 뜻이 있는 글을 싣지 않는다 */
const runId = z.string().regex(/^[a-z0-9]{12}$/, '실행 표시는 영문 소문자와 숫자 12자여야 합니다')
const bundleKey = z.string().regex(/^b_[0-9a-f]{16}$/, 'b_ 로 시작하는 묶음 열쇠여야 합니다')
/** 주소에 싣는 id 목록: 쉼표로 이은 글 */
const idList = (one: z.ZodString, max: number) =>
  z
    .string()
    .min(1)
    .transform((text) => text.split(','))
    .pipe(z.array(one).min(1).max(max))

export const CLASSIFY_ASIDE_KINDS = ['installer', 'partial', 'temp', 'archive', 'capture', 'media'] as const

export const CategoryIdParam = z.object({ id: categoryId }).strict()
export const CategoryItemsParam = z.object({ id: z.union([categoryId, z.literal('unplaced')]) }).strict()
export const ProjectIdParam = z.object({ id: projectId }).strict()
export const ClassifyItemParam = z.object({ id: itemId }).strict()
export const QuestionIdParam = z.object({ id: z.string().regex(/^q_[0-9a-z_]+$/, 'q_ 로 시작하는 ID 여야 합니다') }).strict()
export const ClassifyRuleIdParam = z.object({ id: z.string().regex(/^rule_[0-9a-z_]+$/, 'rule_ 로 시작하는 ID 여야 합니다') }).strict()

export const CreateCategoryBody = z.object({ name: nameText }).strict()
export const UpdateCategoryBody = z.object({ name: nameText.optional(), confirm: z.boolean().optional() }).strict()
export const MergeCategoryBody = z.object({ into: categoryId }).strict()
export const CategoryItemsQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) }).strict()

export const AssignBody = z.object({ itemIds, add: z.array(categoryId).max(20).default([]), remove: z.array(categoryId).max(20).default([]) }).strict()
export const ConfirmBody = z.object({ itemIds, categoryId, verdict: z.enum(['yes', 'no']) }).strict()

export const AnswerQuestionBody = z
  .object({
    /** create: 새 카테고리로 · existing: 있는 카테고리로 · unplaced: 자리 없이 둠 · later: 나중에 */
    action: z.enum(['create', 'existing', 'unplaced', 'later']),
    name: nameText.optional(),
    categoryId: categoryId.optional(),
    /** 앞으로 이 꼴은 묻지 않고 이렇게 하기(규칙으로 남김). 기본 true */
    remember: z.boolean().default(true),
  })
  .strict()

export const AsideDecideBody = z.object({ kind: z.enum(CLASSIFY_ASIDE_KINDS), decision: z.enum(['exclude', 'keep', 'reset']), remember: z.boolean().default(false) }).strict()

export const WordRuleBody = z.object({ categoryId, word: z.string().trim().min(2).max(40), dryRun: z.boolean().default(false) }).strict()

/** type 을 주지 않으면 저장소가 있는지로 형식을 정합니다 */
export const CreateProjectBody = z.object({ name: nameText, type: z.enum(PROJECT_TYPE_KEYS).optional() }).strict()
export const UpdateProjectBody = z.object({ name: nameText }).strict()
/** 이음에 남기는 "무엇으로 이어졌는지". manual: 사람이 고름 · frame: 틀의 뼈대 · scattered: 틀의 흩어진 것 */
export const PROJECT_LINK_VIAS = ['manual', 'frame', 'scattered'] as const
export const SCATTER_CONFIDENCES = ['sure', 'likely', 'ask'] as const
export const SCATTER_CLUE_KINDS = ['copy', 'ticket', 'repo', 'folder', 'name', 'words'] as const
/** 통째로 잇기에서 고를 것. fresh: 이은 뒤 새로 받은 것 · unlinked: 이은 적도 뺀 적도 없는 것 모두 · removed: 사용자가 뺀 것 */
export const PROJECT_LINK_ONLY = ['fresh', 'unlinked', 'removed'] as const
/** 화면이 줄을 거를 때 쓰는 들어온 길. other: 이 판이 모르는 값 */
export const PROJECT_LINK_FILTERS = ['all', 'frame', 'scattered', 'manual', 'batch', 'rule', 'other'] as const

/** 찾기의 윗선(서비스 상수와 같은 값. 화면이 문장에 쓴다) */
export const SCATTER_LIMITS = { repoIds: 200, sourceIds: 50, candidates: 50_000, frameFiles: 20_000, frameDocs: 5_000, bundles: 20, bundleItems: 200, clues: 40, dropped: 20 } as const

const scatterFrame = {
  /** 이미 있는 프로젝트. 뼈대를 주지 않으면 이 프로젝트에 묶인 것이 뼈대다. 주면 "이미 이어졌거나 뺀 것은 내지 않는" 데만 쓴다 */
  projectId: projectId.optional(),
  repoIds: idList(repoId, SCATTER_LIMITS.repoIds).optional(),
  sourceIds: idList(sourceId, SCATTER_LIMITS.sourceIds).optional(),
  /** 아직 만들지 않은 프로젝트의 이름(단서로만 쓰고 적어 두지 않는다). projectId 가 있으면 서버가 장부의 이름을 쓴다 */
  name: nameText.optional(),
}
const hasFrame = (q: { projectId?: unknown; repoIds?: unknown; sourceIds?: unknown }): boolean => q.projectId !== undefined || q.repoIds !== undefined || q.sourceIds !== undefined

export const ScatteredQuery = z.object(scatterFrame).strict().refine(hasFrame, 'projectId · repoIds · sourceIds 가운데 하나는 있어야 합니다')
export const ScatteredItemsQuery = z
  .object({ ...scatterFrame, bundle: bundleKey })
  .strict()
  .refine(hasFrame, 'projectId · repoIds · sourceIds 가운데 하나는 있어야 합니다')

export const ProjectListItemsQuery = z
  .object({
    link: z.enum(PROJECT_LINK_FILTERS).default('all'),
    /** all: 모두 · outside: 저장소 밖 · repo: 저장소 안 */
    where: z.enum(['all', 'outside', 'repo']).default('all'),
    repoId: repoId.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()

export const ProjectItemsBody = z
  .object({
    action: z.enum(['link', 'unlink']),
    itemIds: itemIds.optional(),
    categoryId: categoryId.optional(),
    /** 그 저장소의 자료 전부 */
    repoId: repoId.optional(),
    /** 그 수집 경로의 **저장소 밖** 자료 전부 */
    sourceId: sourceId.optional(),
    /** link 일 때만. repoId · sourceId 의 자료 가운데 이것만(없으면 뺀 것까지 전부). fresh 는 고르개 없이 주면 프로젝트의 새 파일 모두 */
    only: z.enum(PROJECT_LINK_ONLY).optional(),
    /** unlink 일 때만. 이 프로젝트에 이어진 자료 모두 */
    all: z.literal(true).optional(),
    /** link 일 때만. 없으면 manual */
    via: z.enum(PROJECT_LINK_VIAS).optional(),
    /** link: via 가 frame · scattered 일 때 이음에 적는다. unlink: 고르개 없이 이것만 주면 그 실행이 이은 것을 모두 뺀다 */
    runId: runId.optional(),
    /** link 일 때만, 이것 하나만. 앞의 빼기가 돌려준 removedAt — 그 빼기로 빠진 자료만 빼기 전 그대로 되돌린다 */
    removedAt: z.string().max(40).refine((text) => !Number.isNaN(Date.parse(text)), '시각이 아닙니다').optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const picks = [body.itemIds, body.categoryId, body.repoId, body.sourceId, body.all].filter((one) => one !== undefined).length
    const fail = (message: string): void => {
      ctx.addIssue({ code: 'custom', message })
    }
    if (body.removedAt !== undefined) {
      if (body.action !== 'link' || picks !== 0 || body.only !== undefined || body.via !== undefined || body.runId !== undefined) fail('removedAt 은 잇기(link)에 하나만 줍니다')
    } else if (body.action === 'link') {
      if (body.all !== undefined) fail('all 은 빼기(unlink)에만 줍니다')
      if (picks !== 1 && !(picks === 0 && body.only === 'fresh')) fail('itemIds · categoryId · repoId · sourceId 가운데 하나만 줍니다')
      if (body.only !== undefined && (body.itemIds !== undefined || body.categoryId !== undefined)) fail('only 는 repoId · sourceId 와 함께 줍니다')
      if (body.runId !== undefined && (body.via === undefined || body.via === 'manual')) fail('runId 는 via 가 frame 이나 scattered 일 때만 줍니다')
    } else {
      if (body.only !== undefined) fail('only 는 잇기(link)에만 줍니다')
      if (body.via !== undefined) fail('via 는 잇기(link)에만 줍니다')
      if (body.runId !== undefined ? picks !== 0 : picks !== 1) fail('빼기는 고르개 하나만 주거나, runId 하나만 줍니다')
    }
  })

// ───────────────────────────── 응답 ─────────────────────────────

/** 붙인 까닭 한 줄. type: rule(내가 답해 둔 규칙) · repo · folder · name · title · words · answer · manual */
export interface ClassifyEvidence {
  type: string
  text: string
}

export interface ClassifyCategory {
  id: string
  name: string
  /** topic: 주제 · repo: 저장소 하나가 통째로 */
  kind: 'topic' | 'repo'
  /** candidate: 알아서 만든 후보 · confirmed: 확정 */
  stage: 'candidate' | 'confirmed'
  /** 지금 보는 프로젝트에서 이 카테고리에 든 자료 수 */
  count: number
  /** 그 가운데 가정으로 붙은 것(맞음/아님을 고를 수 있음) */
  assumed: number
  /** 왜 생겼는지 한 줄(알아서 만든 것만). 예: "폴더 '규정'에서" */
  basis: string | null
  keywords: string[]
}

export interface ClassifyOverview {
  project: { id: string; name: string; isDefault: boolean }
  categories: ClassifyCategory[]
  totals: {
    /** 지금 보는 프로젝트의 자료 수 */
    items: number
    placed: number
    unplaced: number
    /** 질문함에서 답을 기다리는 자료 수 */
    asked: number
    /** 정리 대상이 아닐 수 있는 것 가운데 결정 전인 수 */
    aside: number
    /** 아직 분류기가 보지 않은 자료 수(0 이 아니면 화면이 다시 분류를 부릅니다) */
    pending: number
  }
  /** 답을 기다리는 질문 수 */
  openQuestions: number
}

export interface ClassifyItemRow {
  itemId: string
  fileName: string
  /** 수집 경로 안에서의 길 */
  path: string
  sourceName: string
  /** unplaced 목록에서는 null */
  confidence: 'confirmed' | 'assumed' | null
  /** rule · auto · answer · manual */
  origin: string | null
  /** 사람이 붙였거나 확인했는가 */
  byMe: boolean
  evidence: ClassifyEvidence[]
  /** 아직 자리 없는 자료의 후보(가까운 카테고리) */
  candidates: { categoryId: string | null; name: string; signals: ClassifyEvidence[] }[]
}

export interface ClassifyItemsResponse {
  category: ClassifyCategory | null
  total: number
  limit: number
  offset: number
  rows: ClassifyItemRow[]
}

export interface ItemClassification {
  itemId: string
  /** placed · unplaced · asked · aside · pending(아직 보지 않음) */
  status: string
  asideKind: string | null
  asideLabel: string | null
  categories: { id: string; name: string; kind: 'topic' | 'repo'; confidence: 'confirmed' | 'assumed'; origin: string; byMe: boolean; evidence: ClassifyEvidence[]; ruleId: string | null }[]
  candidates: { categoryId: string | null; name: string; signals: ClassifyEvidence[] }[]
  projects: { id: string; name: string; included: boolean }[]
}

export interface ClassifyChange {
  changed: number
  /** 다시 분류한 뒤의 요약 */
  placed: number
  unplaced: number
  asked: number
}

export interface ClassifyRunResponse {
  items: number
  placed: number
  assumed: number
  unplaced: number
  asked: number
  aside: number
  newCategories: number
  openQuestions: number
  changed: number
}

export interface ClassifyQuestion {
  id: string
  /** open · later */
  status: string
  /** name: 파일 이름의 첫 낱말이 같음 · word: 본문에 자주 나오는 낱말이 같음 */
  basis: 'name' | 'word'
  word: string
  /** 제안하는 카테고리 이름 */
  suggestedName: string
  /** 지금 보는 프로젝트에서 이 꼴의 자료 수 */
  count: number
  samples: { itemId: string; fileName: string; path: string }[]
}

export interface ClassifyQuestionsResponse {
  /** 한 번에 내보이는 수(하루 몫) */
  todayLimit: number
  /** 오늘 이미 답한 수 */
  answeredToday: number
  questions: ClassifyQuestion[]
}

export interface AnswerQuestionResponse {
  questionId: string
  action: 'create' | 'existing' | 'unplaced' | 'later'
  categoryId: string | null
  categoryName: string | null
  /** 이 답으로 자리가 정해진 자료 수 */
  applied: number
  /** 규칙으로 남겼는가 */
  remembered: boolean
  /** 남은 질문 수 */
  remaining: number
}

export interface AsideGroup {
  kind: (typeof CLASSIFY_ASIDE_KINDS)[number]
  label: string
  why: string
  count: number
  bytes: number
  /** undecided: 결정 전 · excluded: 뺌 · kept: 자료로 둠 */
  decision: 'undecided' | 'excluded' | 'kept'
  /** 앞으로도 이렇게 하기로 한 규칙이 있는가 */
  remembered: boolean
  samples: { itemId: string; fileName: string; path: string; bytes: number }[]
}

export interface AsideResponse {
  groups: AsideGroup[]
}

export interface ClassifyRuleRow {
  id: string
  name: string
  /** answer: 질문의 답에서 · user: 직접 만듦 */
  origin: string
  createdAt: string
}

export interface ClassifyRulesResponse {
  rules: ClassifyRuleRow[]
}

export interface WordRuleResponse {
  /** 이 규칙에 걸리는 자료 수 */
  matched: number
  samples: { itemId: string; fileName: string; path: string }[]
  /** dryRun 이 아니면 만든 규칙 */
  ruleId: string | null
}

export interface ProjectRow {
  id: string
  name: string
  isDefault: boolean
  /** 이 프로젝트에 이어진 자료 수 */
  items: number
  /** 이어진 자료가 하나라도 있는 저장소 수 */
  repos: number
  createdAt: string
}

export interface ProjectsResponse {
  /** 요청의 X-Project(없으면 기본 프로젝트) */
  currentId: string
  projects: ProjectRow[]
}

export interface ProjectItemsResponse {
  projectId: string
  action: 'link' | 'unlink'
  /** 고르개에 든 자료 수(볼 수 있는 것만). runId 로 빼면 그 실행이 이은 채 남아 있던 줄 수(그 줄은 '뺌'으로 남지 않고 없어진다 — 틀의 되돌리기) */
  matched: number
  /** 그 가운데 실제로 바뀐 수 */
  changed: number
  /** 빼기가 '뺌'으로 남긴 것이 있으면 그 시각. 되돌리려면 {action:'link', removedAt} 으로 보낸다. 없으면 null */
  removedAt: string | null
}

export interface ProjectDeleteResponse {
  projectId: string
  deleted: true
  /** 함께 지운 이음 줄(모두 '뺌' 상태였던 것) */
  clearedLinks: number
}

export interface ProjectDetail {
  project: ProjectRow
  /** 들어온 길별 자료 수(이어진 것만). 합은 project.items 와 같다 */
  byLink: { frame: number; scattered: number; manual: number; batch: number; rule: number; other: number }
  /** 저장소 밖 자료 수 */
  outside: number
  /** 이 프로젝트에서 뺀 자료 수(다시 찾을 때 올리지 않는다) */
  excluded: number
  /** 자료가 이어진 저장소(이어진 수가 많은 순, 200개까지). items: 이 프로젝트에 이어진 수 · total: 기본 프로젝트에서 그 저장소의 자료 수 */
  repos: { id: string; name: string; items: number; total: number }[]
  reposTruncated: boolean
}

export interface ProjectItemRow {
  itemId: string
  fileName: string
  /** 수집 경로 안에서의 길 */
  path: string
  sourceName: string
  repoId: string | null
  repoName: string | null
  /** frame · scattered · manual · batch · rule · other */
  link: string
  linkedAt: string
}

export interface ProjectItemsListResponse {
  projectId: string
  total: number
  limit: number
  offset: number
  rows: ProjectItemRow[]
}

export type ScatterConfidence = (typeof SCATTER_CONFIDENCES)[number]
export type ScatterClueKind = (typeof SCATTER_CLUE_KINDS)[number]

export interface ScatterClue {
  kind: ScatterClueKind
  /** 보이는 글: 저장소 이름, 'LOAN-숫자', 낱말, 폴더 이름. words 는 견준 낱말 가운데 몇 개('한도 · 연장 · …'), copy 는 빈 글 */
  text: string
  /** 어디서 뽑았나. repo: 저장소 이름 · remote: 원격 주소의 그룹 · project: 프로젝트 이름 · docs: 뼈대의 문서와 뼈대로 고른 수집 경로의 이름 */
  from: 'repo' | 'remote' | 'project' | 'docs'
  /** 고유한 단서인가(하나만 닿아도 확실) */
  strong: boolean
  /** 이 단서가 닿은 자료 수 */
  matched: number
  /** 이 줄에 든 낱개 수. words: 견준 낱말 수 · copy: 견준 내용(지문) 수 · 그 밖은 1 */
  count: number
}

export interface ScatterSample {
  itemId: string
  fileName: string
  /** 읽어 낸 글의 첫 줄. 없으면 null */
  title: string | null
  /** 수집 경로 안에서의 길 */
  path: string
  sourceId: string
  sourceName: string
}

export interface ScatterBundle {
  key: string
  confidence: ScatterConfidence
  /** 이 묶음을 묶은 단서(자료마다 가장 센 단서) */
  clue: { kind: ScatterClueKind; text: string }
  /** 묶음의 자료에 함께 닿은 다른 종류의 단서 */
  more: ScatterClueKind[]
  /** ask 일 때의 까닭. other-project: 다른 프로젝트에 이미 이어짐 · weak: 단서가 짧거나 흐림 */
  askReason: 'other-project' | 'weak' | null
  /** 이 묶음의 자료 수(잘리기 전) */
  count: number
  /** itemIds 가 count 보다 적은가 */
  truncated: boolean
  /** 이 묶음의 자료 id(이름 순, SCATTER_LIMITS.bundleItems 까지) */
  itemIds: string[]
  /** 있는 곳(많은 순, 3곳까지) */
  places: { sourceId: string; sourceName: string; count: number }[]
  /** 이미 이어진 다른 프로젝트(기본 프로젝트는 넣지 않는다) */
  otherProjects: { id: string; name: string; count: number }[]
  samples: ScatterSample[]
}

export interface ScatteredResponse {
  /** 단서를 뽑은 뼈대. docs 는 저장소 밖 문서 수 */
  frame: { repos: number; sources: number; docs: number }
  clues: ScatterClue[]
  /** 쓰지 않은 단서. common: 흔한 낱말 · frequent: 너무 많은 자료에 닿음 */
  dropped: { text: string; why: 'common' | 'frequent' }[]
  /** 살핀 후보(기본 프로젝트의 저장소 밖 자료) 수. truncated 면 윗선에서 잘렸다 */
  scanned: { candidates: number; truncated: boolean }
  /** 걸린 자료 수(묶음이 잘리기 전) */
  total: { items: number; sure: number; likely: number; ask: number }
  bundles: ScatterBundle[]
  /** 윗선 때문에 내지 않은 묶음 */
  hidden: { bundles: number; items: number }
}

export interface ScatterItemRow extends ScatterSample {
  confidence: ScatterConfidence
  /** 이 자료에 닿은 단서 모두 */
  clues: { kind: ScatterClueKind; text: string }[]
  otherProjects: { id: string; name: string }[]
}

export interface ScatteredItemsResponse {
  bundle: ScatterBundle
  /** bundle.itemIds 와 같은 차례 · 같은 수 */
  rows: ScatterItemRow[]
}
