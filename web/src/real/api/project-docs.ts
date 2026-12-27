import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { api } from '@/api/client'
import { nullIfOldServer, projectKeys } from './projects'

/**
 * 프로젝트의 형식과 문서 갈래.
 * 형식의 원본은 service/packages/contract/src/v1/project-docs.ts 이고, 여기 것은 손으로 옮긴 사본이다(어긋나도 잡아 주는 검사가 없다).
 * 주소에 프로젝트 번호가 있어 위쪽 띠에서 고른 프로젝트와 상관없다. 기본 프로젝트에서는 부르지 않는다(409).
 */

export type ProjectTypeKey = 'dev' | 'basic'
export type DocKindKey = 'design' | 'flow' | 'api' | 'terms' | 'domain' | 'decided' | 'received'
/** other: 갈래 두지 않음(그 밖의 문서) */
export type DocKindValue = DocKindKey | 'other'

/** 서버의 표와 같은 값. 이름은 원래 이름이고, 프로젝트에서 고친 이름은 DocsSpace.kinds 에 있다 */
export const PROJECT_TYPES: Record<ProjectTypeKey, { label: string; kinds: readonly { key: DocKindKey; label: string; required: boolean }[] }> = {
  dev: {
    label: '개발',
    kinds: [
      { key: 'design', label: '설계', required: false },
      { key: 'flow', label: '워크플로우', required: false },
      { key: 'api', label: 'API 명세', required: true },
      { key: 'terms', label: '용어', required: true },
      { key: 'domain', label: '업무 · 도메인', required: false },
      { key: 'received', label: '받은 자료', required: false },
    ],
  },
  basic: {
    label: '기본',
    kinds: [
      { key: 'decided', label: '정한 것', required: false },
      { key: 'flow', label: '절차', required: false },
      { key: 'terms', label: '용어', required: false },
      { key: 'received', label: '받은 자료', required: false },
    ],
  },
}

export const DOC_KIND_NAME_MAX = 20
/** 서버의 윗선과 같은 값(화면이 문장에 쓴다) */
export const DOC_LIMITS = { items: 500, groups: 20, folders: 20, samples: 3, listPage: 50, listMax: 500, askItems: 40, askSubjects: 20 } as const

export type DocClue =
  | 'spec-openapi'
  | 'spec-proto'
  | 'spec-graphql'
  | 'folder-design'
  | 'mail-outside'
  | 'mail-unknown'
  | 'name'
  | 'title'
  | 'name-received'
  | 'shape-terms'
  | 'shape-flow'
  | 'shape-design'
  | 'shape-routes'
  | 'pick'
  | 'llm'

export interface DocPlace {
  repo: string | null
  /** 저장소 밖일 때 수집 경로의 이름. 저장소 안이면 null */
  source: string | null
  /** 맨 위면 빈 글 */
  folder: string
}

export interface DocsSpace {
  type: ProjectTypeKey
  /** rule: 저장소가 있는지로 정함 · member: 사용자가 고름 */
  typeBy: 'rule' | 'member'
  /** 저장소가 있는데 저절로 정한 기본 형식에 머물러 있음 */
  suggestDev: boolean
  /** 확실한 것도 묻기 */
  askAll: boolean
  /** 화면의 차례 */
  kinds: { key: DocKindKey; label: string; original: string; required: boolean; notNeeded: boolean }[]
}

/** clue: 같은 까닭의 문서 · llm: 내 Claude 의 제안 · near: 가까운 문서로 짐작(embedding-more.ts 의 useNearDocs 에만. clue 가 null) · folder: 단서 없는 문서를 폴더로 묶은 것(kind · clue 가 null) */
export interface DocGroup {
  /** ?group= 에 그대로 싣는다 */
  key: string
  source: 'clue' | 'llm' | 'near' | 'folder'
  kind: DocKindKey | null
  clue: DocClue | null
  /** starter/scatter.ts 의 순수 함수가 쓰는 값. 미리 체크하는 것은 sure 뿐이고 llm · near · folder 는 늘 ask 다 */
  confidence: 'sure' | 'likely' | 'ask'
  /** 걸린 낱말(이름 · 첫 제목일 때) */
  words: string[]
  place: DocPlace | null
  /** 자르지 않은 수 */
  count: number
  /** 앞의 500개까지. 답할 때 이 번호를 그대로 보낸다 */
  itemIds: string[]
  /** 파일 이름 셋까지 */
  samples: string[]
}

/** total = kinds 의 합 + other + none. folder 묶음은 rest 를 나눠 보인 것이라 따로 더하지 않는다 */
export interface DocsResponse {
  projectId: string
  space: DocsSpace
  total: number
  none: number
  /** 그 밖의 문서 */
  other: number
  /** 남은 파일 수(읽을 것 + 나눌 것) */
  reading: number
  /** 남은 것이 있는데 맡은 일이 없음. 다시 묻기를 멈추고 [이어서 읽기]를 보인다 */
  stalled: boolean
  /** 저장소의 고친 날을 받는 중. reading 이 0 이 된 뒤에도 참일 수 있고, 그동안 문서 줄의 changedAt 이 더 채워진다 */
  dating: boolean
  kinds: { key: DocKindKey; count: number }[]
  groups: DocGroup[]
  rest: { count: number; askable: number; subjects: { subject: string; items: number }[] }
  auto: { count: number; undone: number; lastAt: string | null }
}

export type DocsListKind = DocKindValue | 'all' | 'none'

export interface DocRow {
  itemId: string
  fileName: string
  place: DocPlace
  /** 첫 제목. 없거나 글을 내보이지 않는 문서면 null */
  title: string | null
  kind: DocKindValue | null
  by: 'rule' | 'member' | null
  clue: DocClue | null
  suggestion: { kind: DocKindKey; clue: DocClue; words: string[] } | null
  /** 셀 수 없는 꼴이면 null('—') */
  sections: number | null
  /** 모르면 null('—') */
  changedAt: string | null
  vanished: boolean
  stale: { open: number; days: number | null } | null
}

export interface DocsListResponse {
  total: number
  rows: DocRow[]
}

/** kept: 나눈 그대로 · undone: 되돌림 · member: 그 뒤에 사람이 정함(단추 없음) */
export type DocAutoState = 'kept' | 'undone' | 'member'

export interface DocAutoRow {
  itemId: string
  fileName: string
  place: DocPlace
  kind: DocKindKey
  clue: DocClue
  at: string
  state: DocAutoState
  now: DocKindValue | null
}

export interface DocsAutoResponse {
  total: number
  /** kept 인 수. [모두 되돌리기]의 수 */
  count: number
  undone: number
  rows: DocAutoRow[]
}

/** 바뀐 것이 없으면 changeId 가 null 이다 */
export interface DocsChange {
  changeId: string | null
  changed: number
}

/** waiting: 묶음이 답을 기다림 · gone: 있던 문서가 원본에서 사라짐 · unsorted: 갈래를 정하지 않은 문서 안에 있을 수 있음 · none: 없음 */
export type DocEmptyWhy = 'waiting' | 'gone' | 'unsorted' | 'none'

/** 한눈에의 docs 칸 */
export interface OverviewDocs {
  total: number
  type: ProjectTypeKey
  kinds: { key: DocKindKey; label: string; count: number }[]
  none: number
  other: number
  reading: number
  stalled: boolean
  /** 답을 기다리는 묶음의 수와 거기 든 문서 수 */
  groups: { count: number; docs: number }
  auto: { count: number; lastAt: string | null }
  empty: { kind: DocKindKey; label: string; why: DocEmptyWhy; waiting: number; unsorted: number }[]
}

export interface UpdateSpaceBody {
  type?: ProjectTypeKey
  askAll?: boolean
  /** null 이면 원래 이름으로 */
  names?: Partial<Record<DocKindKey, string | null>>
  notNeeded?: Partial<Record<DocKindKey, boolean>>
}

// ───────────────────────────── 조회 ─────────────────────────────

/** 읽는 동안 다시 묻는 사이 */
const READING_REFETCH_MS = 10_000
/** 다 읽고 고친 날만 받는 동안. 대개 몇 초면 끝난다 */
const DATING_REFETCH_MS = 3_000

const docsPath = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}/docs`

export interface DocsListInput {
  kind: DocsListKind
  group?: string
  q?: string
  limit?: number
  offset?: number
}

/** projectKeys.one 아래에 둔다 — 프로젝트의 자료가 바뀌거나 받기가 끝나면 함께 낡는다 */
export const projectDocsKeys = {
  all: (projectId: string) => [...projectKeys.one(projectId), 'docs'] as const,
  summary: (projectId: string) => [...projectKeys.one(projectId), 'docs', 'summary'] as const,
  list: (projectId: string, input: DocsListInput) => [...projectKeys.one(projectId), 'docs', 'list', input] as const,
  auto: (projectId: string, offset: number) => [...projectKeys.one(projectId), 'docs', 'auto', offset] as const,
}

/** 갈래마다의 수와 고를 묶음. 옛 서버면 data 가 null 이다 */
export function useProjectDocs(projectId: string, enabled = true) {
  return useQuery({
    queryKey: projectDocsKeys.summary(projectId),
    enabled,
    queryFn: () => nullIfOldServer(() => api.get<DocsResponse>(docsPath(projectId))),
    gcTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data
      if (data == null) return false
      if (data.reading > 0 && !data.stalled) return READING_REFETCH_MS
      return data.dating ? DATING_REFETCH_MS : false
    },
  })
}

function listQuery(input: DocsListInput): string {
  const params = new URLSearchParams({ kind: input.kind })
  if (input.group !== undefined) params.set('group', input.group)
  if (input.q !== undefined && input.q.trim() !== '') params.set('q', input.q.trim())
  if (input.limit !== undefined) params.set('limit', String(input.limit))
  if (input.offset !== undefined) params.set('offset', String(input.offset))
  return params.toString()
}

/** 문서 줄. 묶음을 펼칠 때도 이것을 쓴다(group 을 주고 limit 은 DOC_LIMITS.items) */
export function useProjectDocsList(projectId: string, input: DocsListInput, enabled = true) {
  return useQuery({
    queryKey: projectDocsKeys.list(projectId, input),
    enabled,
    queryFn: () => api.get<DocsListResponse>(`${docsPath(projectId)}/list?${listQuery(input)}`),
    placeholderData: keepPreviousData,
    gcTime: 0,
  })
}

export const AUTO_PAGE = 50

/** 한 일 보기 */
export function useProjectDocsAuto(projectId: string, offset: number, enabled = true) {
  return useQuery({
    queryKey: projectDocsKeys.auto(projectId, offset),
    enabled,
    queryFn: () => api.get<DocsAutoResponse>(`${docsPath(projectId)}/auto?limit=${AUTO_PAGE}&offset=${offset}`),
    placeholderData: keepPreviousData,
    gcTime: 0,
  })
}

// ───────────────────────────── 바꾸기 ─────────────────────────────

/** 갈래가 바뀌면 문서 탭 · 한눈에 · 홈의 줄 · 안내문이 함께 달라진다. 흩어진 것 찾기는 느리고 갈래와 상관없어 뺀다 */
function useDocsChange<Input, Output>(projectId: string, send: (input: Input) => Promise<Output>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: send,
    onSettled: () => client.invalidateQueries({ queryKey: projectKeys.every, predicate: (query) => (query.queryKey[3] === projectId || query.queryKey[3] === 'todo') && query.queryKey.at(-1) !== 'scattered' }),
  })
}

/** 맞음 · 하나씩 바꾸기 · 고른 것 모두. kind 가 null 이면 갈래 없음으로, other 면 갈래 두지 않음 */
export function useSetDocKind(projectId: string) {
  return useDocsChange(projectId, (body: { itemIds: string[]; kind: DocKindValue | null; clue?: DocClue }) => api.post<DocsChange>(`${docsPath(projectId)}/kind`, body))
}

/** 묶음 여러 개를 한 번에 나누기. 묶음마다 요청이 하나이고, 안 된 것이 있어도 나머지는 보낸다. 다시 읽는 것은 다 보낸 뒤 한 번이다 */
export function useSetDocKinds(projectId: string) {
  return useDocsChange(projectId, async (groups: readonly { key: string; itemIds: string[]; kind: DocKindValue; clue?: DocClue }[]) => {
    const done: { key: string; change: DocsChange }[] = []
    const failed: { key: string; error: unknown }[] = []
    for (const { key, ...body } of groups) {
      try {
        done.push({ key, change: await api.post<DocsChange>(`${docsPath(projectId)}/kind`, body) })
      } catch (error) {
        failed.push({ key, error })
      }
    }
    return { done, failed }
  })
}

/** 아님 */
export function useRefuseDocKind(projectId: string) {
  return useDocsChange(projectId, (body: { itemIds: string[]; kind: DocKindKey; clue?: DocClue }) => api.post<DocsChange>(`${docsPath(projectId)}/refuse`, body))
}

/** 방금 한 일 되돌리기. 여럿이면(묶음 여러 개를 한 번에 나눴을 때) 뒤의 것부터 차례로 보낸다. 되돌린 문서 수를 답한다 */
export function useUndoDocs(projectId: string) {
  return useDocsChange(projectId, async (changeIds: readonly string[]) => {
    let changed = 0
    for (const changeId of [...changeIds].reverse()) changed += (await api.post<{ changed: number }>(`${docsPath(projectId)}/undo`, { changeId })).changed
    return { changed }
  })
}

/** 알아서 나눈 것을 되돌리기 · 다시 나누기. itemIds 가 없으면 모두. askAll 은 undo 와 함께만(앞으로도 묻기) */
export function useDocsAutoChange(projectId: string) {
  return useDocsChange(projectId, (body: { action: 'undo' | 'redo'; itemIds?: string[]; askAll?: true }) => api.post<DocsChange>(`${docsPath(projectId)}/auto`, body))
}

/** 멈춘 읽기를 잇는다 */
export function useDocsSync(projectId: string) {
  return useDocsChange(projectId, () => api.post<{ started: boolean; reading: number }>(`${docsPath(projectId)}/sync`, {}))
}

/** 형식 · 이름 · 확실한 것도 묻기 · 필요 없음. 한눈에의 [필요 없음]도 이것을 쓴다 */
export function useProjectSpaceChange(projectId: string) {
  return useDocsChange(projectId, (body: UpdateSpaceBody) => api.patch<DocsSpace>(`/v1/projects/${encodeURIComponent(projectId)}/space`, body))
}
