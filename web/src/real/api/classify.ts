import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { homeKeys } from '@/api/home'
import { itemKeys } from '@/api/items'
import { toQueryString } from '@/api/query'
import type { ProjectTypeKey } from './project-docs'

/**
 * 분류 — 카테고리, 프로젝트, 질문함, 정리 대상이 아닐 수 있는 것.
 * 형식의 원본은 service/packages/contract/src/v1/classify.ts 이고, 여기 것은 손으로 옮긴 사본이다.
 */

export interface ClassifyEvidence {
  /** rule · repo · folder · name · title · words · answer · manual */
  type: string
  text: string
}

export interface ClassifyCategory {
  id: string
  name: string
  kind: 'topic' | 'repo'
  stage: 'candidate' | 'confirmed'
  count: number
  assumed: number
  basis: string | null
  keywords: string[]
}

export interface ClassifyOverview {
  project: { id: string; name: string; isDefault: boolean }
  categories: ClassifyCategory[]
  totals: { items: number; placed: number; unplaced: number; asked: number; aside: number; pending: number }
  openQuestions: number
}

export interface ClassifyCandidate {
  categoryId: string | null
  name: string
  signals: ClassifyEvidence[]
}

export interface ClassifyItemRow {
  itemId: string
  fileName: string
  path: string
  sourceName: string
  confidence: 'confirmed' | 'assumed' | null
  origin: string | null
  byMe: boolean
  evidence: ClassifyEvidence[]
  candidates: ClassifyCandidate[]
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
  /** placed · unplaced · asked · aside · pending */
  status: string
  asideKind: string | null
  asideLabel: string | null
  categories: {
    id: string
    name: string
    kind: 'topic' | 'repo'
    confidence: 'confirmed' | 'assumed'
    origin: string
    byMe: boolean
    evidence: ClassifyEvidence[]
    ruleId: string | null
  }[]
  candidates: ClassifyCandidate[]
  projects: { id: string; name: string; included: boolean }[]
}

export interface ClassifyChange {
  changed: number
  placed: number
  unplaced: number
  asked: number
}

export interface ClassifyQuestion {
  id: string
  status: string
  basis: 'name' | 'word'
  word: string
  suggestedName: string
  count: number
  samples: { itemId: string; fileName: string; path: string }[]
}

export interface ClassifyQuestionsResponse {
  todayLimit: number
  answeredToday: number
  questions: ClassifyQuestion[]
}

export type AnswerAction = 'create' | 'existing' | 'unplaced' | 'later'

export interface AnswerQuestionBody {
  action: AnswerAction
  name?: string
  categoryId?: string
  remember?: boolean
}

export interface AnswerQuestionResponse {
  questionId: string
  action: AnswerAction
  categoryId: string | null
  categoryName: string | null
  applied: number
  remembered: boolean
  remaining: number
}

export type AsideKind = 'installer' | 'partial' | 'temp' | 'archive' | 'capture' | 'media'

export interface AsideGroup {
  kind: AsideKind
  label: string
  why: string
  count: number
  bytes: number
  decision: 'undecided' | 'excluded' | 'kept'
  remembered: boolean
  samples: { itemId: string; fileName: string; path: string; bytes: number }[]
}

export interface ClassifyRuleRow {
  id: string
  name: string
  origin: string
  createdAt: string
}

export interface WordRuleResponse {
  matched: number
  samples: { itemId: string; fileName: string; path: string }[]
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
  currentId: string
  projects: ProjectRow[]
}

// ───────────────────────────── 지금 보는 프로젝트 ─────────────────────────────

const PROJECT_STORAGE_KEY = 'ragdb.real.project'

/** 요청에 실어 보낼 프로젝트. null 이면 싣지 않는다(서버가 기본 프로젝트로 본다) */
let activeProjectId: string | null = null
let headerInstalled = false

/** 한 번의 호출 동안만 쓰는 범위. undefined 면 고른 프로젝트를 따른다 */
let scopeOverride: string | null | undefined

/**
 * send 안에서 **곧바로** 나가는 요청 하나를 주어진 프로젝트 범위로 보낸다(null 은 기본 프로젝트).
 * api.get/post 는 await 를 만나기 전에 fetch 를 부르므로, 덮어쓴 값은 이 호출에만 닿는다.
 * send 안에서 요청을 둘 이상 차례로 보내면 둘째부터는 닿지 않는다 — 요청마다 inProject 로 감싼다.
 * 받은 응답은 범위가 다른 값이므로 함께 쓰는 조회 열쇠에 담지 않는다(시작하기의 틀만 쓴다 — starter/).
 */
export function inProject<T>(projectId: string | null, send: () => Promise<T>): Promise<T> {
  const before = scopeOverride
  scopeOverride = projectId
  try {
    return send()
  } finally {
    scopeOverride = before
  }
}

/** 저장해 둔 고른 프로젝트(이 브라우저). 서버의 목록으로 확인하기 전에는 요청에 싣지 않는다 */
export function storedProjectId(): string | null {
  try {
    return window.localStorage.getItem(PROJECT_STORAGE_KEY)
  } catch {
    return null
  }
}

/** 고른 프로젝트를 정한다. null 은 기본 프로젝트 */
export function setActiveProject(id: string | null): void {
  activeProjectId = id
  try {
    if (id === null) window.localStorage.removeItem(PROJECT_STORAGE_KEY)
    else window.localStorage.setItem(PROJECT_STORAGE_KEY, id)
  } catch {
    // 저장하지 못해도 이번 화면에서는 고른 대로 보인다.
  }
}

export function getActiveProject(): string | null {
  return activeProjectId
}

function isOwnApi(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.origin)
    const base = import.meta.env.VITE_API_BASE_URL?.trim()
    const sameServer = parsed.origin === window.location.origin || (base !== undefined && base !== '' && url.startsWith(base))
    return sameServer && parsed.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

/**
 * 이 앱의 서버(/api)로 가는 요청에 고른 프로젝트(X-Project)를 싣는다. 한 번만 깐다.
 * 화면의 요청 함수(@/api/client)는 서버와 맞춘 계약의 일부라 고치지 않고, 여기서 fetch 를 감싼다.
 */
export function installProjectHeader(): void {
  if (headerInstalled) return
  headerInstalled = true
  const original = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const id = scopeOverride !== undefined ? scopeOverride : activeProjectId
    if (id === null) return original(input, init)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!isOwnApi(url)) return original(input, init)
    const headers = new Headers(init?.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined))
    headers.set('X-Project', id)
    return original(input, { ...init, headers })
  }
}

// ───────────────────────────── 조회 ─────────────────────────────

export const classifyKeys = {
  all: ['real', 'classify'] as const,
  overview: ['real', 'classify', 'overview'] as const,
  items: (categoryId: string, limit: number) => ['real', 'classify', 'items', categoryId, limit] as const,
  item: (itemId: string) => ['real', 'classify', 'item', itemId] as const,
  questions: ['real', 'classify', 'questions'] as const,
  aside: ['real', 'classify', 'aside'] as const,
  rules: ['real', 'classify', 'rules'] as const,
  projects: ['real', 'classify', 'projects'] as const,
}

export function useClassifyOverview() {
  return useQuery({ queryKey: classifyKeys.overview, queryFn: () => api.get<ClassifyOverview>('/v1/categories') })
}

export function useCategoryItems(categoryId: string, limit: number) {
  return useQuery({
    queryKey: classifyKeys.items(categoryId, limit),
    queryFn: () =>
      api.get<ClassifyItemsResponse>(`/v1/categories/${encodeURIComponent(categoryId)}/items${toQueryString({ limit })}`),
    placeholderData: keepPreviousData,
  })
}

export function useItemClassification(itemId: string) {
  return useQuery({
    queryKey: classifyKeys.item(itemId),
    queryFn: () => api.get<ItemClassification>(`/v1/items/${encodeURIComponent(itemId)}/classification`),
  })
}

export function useClassifyQuestions() {
  return useQuery({
    queryKey: classifyKeys.questions,
    queryFn: () => api.get<ClassifyQuestionsResponse>('/v1/classify/questions'),
  })
}

export function useAside() {
  return useQuery({ queryKey: classifyKeys.aside, queryFn: () => api.get<{ groups: AsideGroup[] }>('/v1/classify/aside') })
}

export function useClassifyRules() {
  return useQuery({
    queryKey: classifyKeys.rules,
    queryFn: () => api.get<{ rules: ClassifyRuleRow[] }>('/v1/classify/rules'),
  })
}

export function useProjects() {
  return useQuery({ queryKey: classifyKeys.projects, queryFn: () => api.get<ProjectsResponse>('/v1/projects') })
}

/** 보는 프로젝트를 바꾼다. null 은 기본 프로젝트. 모든 조회가 달라지므로 전부 낡게 한다 */
export function useSwitchProject() {
  const client = useQueryClient()
  return (id: string | null) => {
    setActiveProject(id)
    void client.invalidateQueries()
  }
}

// ───────────────────────────── 바꾸기 ─────────────────────────────

/** 분류가 바뀌면 카테고리 화면뿐 아니라 자료 목록·홈·찾기도 달라질 수 있다(빼기) */
function useRefresh() {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: classifyKeys.all })
    void client.invalidateQueries({ queryKey: itemKeys.all })
    void client.invalidateQueries({ queryKey: homeKeys.all })
    void client.invalidateQueries({ queryKey: ['real', 'search'] })
  }
}

function useChange<TBody, TResult>(send: (body: TBody) => Promise<TResult>) {
  const refresh = useRefresh()
  return useMutation({ mutationFn: send, onSettled: refresh })
}

export const useClassifyRun = () => useChange<void, ClassifyChange>(() => api.post<ClassifyChange>('/v1/classify/run', {}))

export const useCreateCategory = () =>
  useChange((body: { name: string }) => api.post<ClassifyCategory>('/v1/categories', body))

export const useUpdateCategory = () =>
  useChange((input: { id: string; name?: string; confirm?: boolean }) => {
    const { id, ...body } = input
    return api.patch<ClassifyCategory>(`/v1/categories/${encodeURIComponent(id)}`, body)
  })

export const useMergeCategory = () =>
  useChange((input: { id: string; into: string }) =>
    api.post<ClassifyCategory>(`/v1/categories/${encodeURIComponent(input.id)}/merge`, { into: input.into }),
  )

export const useRemoveCategory = () =>
  useChange((id: string) => api.delete<ClassifyChange>(`/v1/categories/${encodeURIComponent(id)}`))

export const useAssign = () =>
  useChange((body: { itemIds: string[]; add?: string[]; remove?: string[] }) =>
    api.post<ClassifyChange>('/v1/classify/assign', body),
  )

export const useConfirm = () =>
  useChange((body: { itemIds: string[]; categoryId: string; verdict: 'yes' | 'no' }) =>
    api.post<ClassifyChange>('/v1/classify/confirm', body),
  )

export const useAnswerQuestion = () =>
  useChange((input: { id: string; body: AnswerQuestionBody }) =>
    api.post<AnswerQuestionResponse>(`/v1/classify/questions/${encodeURIComponent(input.id)}/answer`, input.body),
  )

export const useUndoAnswer = () =>
  useChange((id: string) => api.post<ClassifyChange>(`/v1/classify/questions/${encodeURIComponent(id)}/undo`, {}))

export const useAsideDecide = () =>
  useChange((body: { kind: AsideKind; decision: 'exclude' | 'keep' | 'reset'; remember?: boolean }) =>
    api.post<ClassifyChange>('/v1/classify/aside', body),
  )

export const useWordRule = () =>
  useChange((body: { categoryId: string; word: string; dryRun: boolean }) =>
    api.post<WordRuleResponse>('/v1/classify/rules', body),
  )

export const useDeleteRule = () =>
  useChange((id: string) => api.delete<ClassifyChange>(`/v1/classify/rules/${encodeURIComponent(id)}`))

export const useCreateProject = () => useChange((body: { name: string; /** 없으면 저장소가 있는지로 서버가 정한다 */ type?: ProjectTypeKey }) => api.post<ProjectRow>('/v1/projects', body))

export const useProjectItems = () =>
  useChange((input: { projectId: string; action: 'link' | 'unlink'; itemIds?: string[]; categoryId?: string }) => {
    const { projectId, ...body } = input
    return api.post<{ projectId: string; action: string; changed: number }>(
      `/v1/projects/${encodeURIComponent(projectId)}/items`,
      body,
    )
  })
