import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import type { McpSetup } from './access'
import { classifyKeys, inProject, type ProjectRow } from './classify'
import { driftKeys, type DriftResponse, type DriftSyncResponse } from './drift'
import { fetchLibraryItems } from './library'
import type { OverviewDocs } from './project-docs'

/**
 * 프로젝트 하나(묶인 것 · 들어온 길 · 빼기 · 지우기)와 흩어진 것 찾기.
 * 형식의 원본은 service/packages/contract/src/v1/classify.ts 와 projects.ts(한눈에 · 저장소 · 붙이기)이고, 여기 것은 손으로 옮긴 사본이다.
 *
 * 찾기(GET /v1/scattered · …/items)는 **읽기만** 한다 — 서버의 장부를 바꾸지 않는다.
 * 잇기 · 빼기 · 지우기는 사용자가 단추를 눌렀을 때만 나간다.
 */

export type ProjectLinkVia = 'manual' | 'frame' | 'scattered'
export type ProjectLinkFilter = 'all' | 'frame' | 'scattered' | 'manual' | 'batch' | 'rule' | 'other'
export type ScatterConfidence = 'sure' | 'likely' | 'ask'
export type ScatterClueKind = 'copy' | 'ticket' | 'repo' | 'folder' | 'name' | 'words'

/** 서버의 윗선과 같은 값(화면이 문장에 쓴다) */
export const SCATTER_LIMITS = { repoIds: 200, sourceIds: 50, bundles: 20, bundleItems: 200 } as const

export interface ProjectItemsResponse {
  projectId: string
  action: 'link' | 'unlink'
  /** 고르개에 든 자료 수(볼 수 있는 것만). runId 로 빼면 그 실행이 이은 채 남아 있던 줄 수 */
  matched: number
  /** 그 가운데 실제로 바뀐 수 */
  changed: number
  /** 이번에 뺀 때. 되돌릴 때 restoreLinks 로 그대로 돌려보낸다. 잇기 · 실행으로 빼기 · 바뀐 것이 없을 때는 null */
  removedAt: string | null
}

export interface ProjectDeleteResponse {
  projectId: string
  deleted: true
  clearedLinks: number
}

export interface ProjectDetail {
  project: ProjectRow
  /** 들어온 길별 자료 수(이어진 것만). 합은 project.items 와 같다 */
  byLink: { frame: number; scattered: number; manual: number; batch: number; rule: number; other: number }
  /** 저장소 밖 자료 수 */
  outside: number
  /** 이 프로젝트에서 뺀 자료 수 */
  excluded: number
  repos: { id: string; name: string; items: number; total: number }[]
  reposTruncated: boolean
}

export interface ProjectItemRow {
  itemId: string
  fileName: string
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

export interface ScatterClue {
  kind: ScatterClueKind
  /** 보이는 글. copy 와 words 는 빈 글 */
  text: string
  from: 'repo' | 'remote' | 'project' | 'docs'
  strong: boolean
  matched: number
  /** 이 줄에 든 낱개 수. words: 견준 낱말 수 · copy: 견준 내용 수 · 그 밖은 1 */
  count: number
}

export interface ScatterSample {
  itemId: string
  fileName: string
  title: string | null
  path: string
  sourceId: string
  sourceName: string
}

export interface ScatterBundle {
  key: string
  confidence: ScatterConfidence
  clue: { kind: ScatterClueKind; text: string }
  more: ScatterClueKind[]
  askReason: 'other-project' | 'weak' | null
  /** 이 묶음의 자료 수(잘리기 전) */
  count: number
  truncated: boolean
  itemIds: string[]
  places: { sourceId: string; sourceName: string; count: number }[]
  otherProjects: { id: string; name: string; count: number }[]
  samples: ScatterSample[]
}

export interface ScatteredResponse {
  frame: { repos: number; sources: number; docs: number }
  clues: ScatterClue[]
  dropped: { text: string; why: 'common' | 'frequent' }[]
  scanned: { candidates: number; truncated: boolean }
  total: { items: number; sure: number; likely: number; ask: number }
  bundles: ScatterBundle[]
  hidden: { bundles: number; items: number }
}

export interface ScatterItemRow extends ScatterSample {
  confidence: ScatterConfidence
  clues: { kind: ScatterClueKind; text: string }[]
  otherProjects: { id: string; name: string }[]
}

export interface ScatteredItemsResponse {
  bundle: ScatterBundle
  rows: ScatterItemRow[]
}

export interface ProjectDriftRow {
  itemId: string
  fileName: string
  path: string
  repoName: string | null
  open: number
  high: number
  /** 확신이 가장 높고 줄이 가장 앞인 것. '오래됐을 수 있음'만 있으면 null */
  first: {
    name: string
    line: number
    status: 'gone' | 'absent'
    confidence: 'high' | 'medium' | 'low'
    /** 그 줄이 든 절의 제목. 옛 서버는 싣지 않는다 */
    section?: string | null
  } | null
  staleDays: number | null
}

export interface ProjectOverviewResponse {
  projectId: string
  counts: { repos: number; docs: number; code: number; other: number }
  /** 원본에서 사라진 것 · 비밀 의심과 격리로 내주지 않는 것 · 내주는 것. 옛 서버는 싣지 않는다 */
  vanished?: number
  held?: number
  given?: { docs: number; code: number; other: number }
  /** 이은 저장소 · 폴더에 새로 받았지만 이 프로젝트에 이어지지 않은 파일 수와, 그런 저장소 · 폴더 수. 옛 서버는 싣지 않는다 */
  fresh?: { files: number; repos: number; folders: number }
  drift: {
    /** 코드 · 문서 · 견주기에서 남은 걸음의 합(문서 수가 아니다) */
    pending: number
    /** docs · findings · high · stale 은 자르지 않은 수 */
    docs: number
    findings: number
    high: number
    stale: number
    /** 코드에서 확인하지 못한 이름의 수와, 그런 이름이 있는 문서 수 */
    unsure: number
    unsureDocs: number
    rows: ProjectDriftRow[]
    truncated: boolean
  }
  /** 아래 넷은 옛 서버가 싣지 않는다 — 없으면 그 줄을 그리지 않는다(0 이나 '없음'으로 보이지 않는다) */
  /** 마지막으로 견준 때. 견준 적이 없으면 null */
  checkedAt?: string | null
  /** 이어진 자료의 저장소 · 폴더를 마지막으로 받은 때 */
  receivedAt?: string | null
  /** 기본 프로젝트는 세지 않아 null 이다 */
  missing?: ProjectMissing | null
  /** 이 프로젝트만 붙인 Claude 가 마지막으로 읽어 간 때. 전체를 붙여 읽은 것은 들지 않는다 */
  lastRead?: { at: string } | null
  /** 문서 갈래. 기본 프로젝트는 null, 옛 서버는 싣지 않는다 */
  docs?: OverviewDocs | null
}

/** apis: 문서에 없는 주소 count 개 · apis-none: 주소를 적은 문서가 없음 · repo: 말하는 문서가 없는 저장소 하나 · envs: 문서에 없는 환경 변수 count 개 */
export type ProjectMissingKind = 'apis' | 'apis-none' | 'repo' | 'envs'
/** pending 이면 견주기가 남아 단정하지 않는다(rows 가 비어 있다) */
export type ProjectMissingState = 'pending' | 'no-code' | 'no-docs' | 'ready'

export interface ProjectMissingRow {
  kind: ProjectMissingKind
  count: number
  /** 본보기 이름 하나(주소 · 환경 변수 · 저장소의 label) */
  name: string
  /** kind 가 repo 일 때만 */
  repoId: string | null
}

export interface ProjectMissing {
  state: ProjectMissingState
  /** 자르지 않은 줄 수 */
  total: number
  rows: ProjectMissingRow[]
}

/** '빠진 것' 한 줄이 무엇을 셌는지의 목록 */
export type ProjectMissingList = 'apis' | 'envs' | 'repos'

export interface ProjectMissingResponse {
  projectId: string
  kind: ProjectMissingList
  state: ProjectMissingState
  /** 자르지 않은 수. 한눈에의 count 와 같다 */
  total: number
  /** 200개까지. repos 는 itemId · path · line 이 null */
  rows: { name: string; repoId: string | null; repoLabel: string | null; itemId: string | null; path: string | null; line: number | null }[]
  truncated: boolean
}

/** yes: 문서에 있음 · no: 어느 문서에도 없음 · unsure: 어느 쪽으로도 말하지 않음 */
export type NameInDocs = 'yes' | 'no' | 'unsure'

export interface ProjectRepoNames {
  total: number
  inDocs: number
  missing: number
  /** 문서에 없는 것부터 100개까지 */
  rows: { name: string; itemId: string; path: string; line: number | null; inDocs: NameInDocs }[]
}

export interface ProjectRepoNamesResponse {
  projectId: string
  repoId: string
  /** ready 가 아니면 있음 / 없음을 말하지 않는다 */
  state: ProjectMissingState
  apis: ProjectRepoNames
  envs: ProjectRepoNames
}

export interface ProjectTodoRow {
  projectId: string
  name: string
  /** 낡은 것: 코드와 다를 수 있는 문서 수 */
  drift: number
  /** 빠진 것. 견주기가 남았거나 견줄 것이 없으면 null(0 으로 보이지 않는다) */
  missing: number | null
  /** 새로 들어온 것: 새 파일 수만(흩어진 것은 세지 않는다) */
  fresh: number
  /** 하나는 있어야 하는데 빈 갈래의 수. missing 과 더해 보인다. 옛 서버는 싣지 않는다 */
  emptyKinds?: number
}

export interface ProjectTodoResponse {
  /** 많은 다섯 */
  rows: ProjectTodoRow[]
  total: number
}

export interface ProjectRepoRow {
  id: string
  name: string
  /** 저장소를 가리는 이름. 같은 이름이 또 있을 때만 수집 경로 안의 길이 붙는다. 옛 서버는 싣지 않는다 */
  label?: string
  sourceName: string
  location: string
  remoteUrl: string | null
  provider: string | null
  branch: string | null
  headCommit: string | null
  lastCommitAt: string | null
  seenAt: string
  /** 이 프로젝트에 이어졌고 원본에 있는 파일. ProjectDetail 의 items 는 사라진 것도 센다 */
  files: number
  /** 이어졌지만 원본에서 사라진 파일 수. 옛 서버는 싣지 않는다 */
  vanished?: number
  /** 통째로 이은 뒤에 새로 받았지만 이어지지 않은 파일 수. 옛 서버는 싣지 않는다 */
  fresh?: number
  languages: { name: string; files: number }[]
  manifests: string[]
  folders: { path: string; files: number }[]
  readme: { itemId: string; excerpt: string } | null
  apis: number
  driftDocs: number
  /** 아래 셋은 옛 서버가 싣지 않는다 */
  /** 이 프로젝트의 문서 가운데 이 저장소를 말하는 것의 수 */
  docs?: number
  /** 다시 받기(receiveSource)에 쓰는 수집 경로와 그 안의 자리. scope 가 null 이면 싣지 않고 보낸다 */
  source?: { id: string; scope: string | null }
  /** 원격 주소가 같은 다른 벌 */
  copies?: { id: string; label: string; location: string; lastCommitAt: string | null; linked: boolean }[]
}

/** 원격 그룹이 같은데 이 프로젝트에 이어지지 않은 받아 둔 저장소 */
export interface ProjectSiblingRepo {
  id: string
  label: string
  location: string
  group: string
  lastCommitAt: string | null
  files: number
}

export interface ProjectReposResponse {
  projectId: string
  repos: ProjectRepoRow[]
  truncated: boolean
  /** 견주기가 남았는가. 참이면 docs · driftDocs 는 지금까지의 수다. 옛 서버는 싣지 않는다 */
  pending?: boolean
  /** 옛 서버는 싣지 않는다 */
  siblings?: { total: number; rows: ProjectSiblingRepo[] }
}

/** 더하고 뺄 것 하나의 수. total = linked + removed + unlinked(원본에 있는 것만) */
export interface ProjectContentCounts {
  /** all: 이을 것이 남지 않음 · part: 일부만 이어짐 · none: 이어진 것이 없음 */
  state: 'all' | 'part' | 'none'
  total: number
  linked: number
  /** 이어졌지만 원본에서 사라진 것(total 에 들지 않는다) */
  vanished: number
  /** 사용자가 이 프로젝트에서 뺀 것. 통째로 다시 이으면 되살아난다 */
  removed: number
  /** 이은 적도 뺀 적도 없는 것(fresh 를 포함한다) */
  unlinked: number
  /** 통째로 이은 뒤에 새로 받은 것 */
  fresh: number
}

export interface ProjectContentRepo extends ProjectContentCounts {
  id: string
  name: string
  label: string
  sourceName: string
  location: string
  /** 원격 주소(암호 · 토큰을 지운 것) */
  remoteUrl: string | null
  branch: string | null
  lastCommitAt: string | null
}

/** 수집 경로 하나의 저장소 밖 자료 */
export interface ProjectContentFolder extends ProjectContentCounts {
  id: string
  label: string
  location: string
}

export interface ProjectContentsResponse {
  projectId: string
  fresh: { files: number; repos: number; folders: number }
  /** 받아 둔 저장소 모두(이어지지 않은 것 포함) */
  repos: ProjectContentRepo[]
  folders: ProjectContentFolder[]
  truncated: boolean
}

export interface ProjectConnectResponse {
  projectId: string
  mcp: McpSetup
  /** 이어진 자료 / 내주는 자료 / 비밀 의심 · 격리 · 뺀 것 */
  scope: { total: number; given: number; held: number }
  guide: string
}

// ───────────────────────────── 찾기(읽기만) ─────────────────────────────

/** 찾기의 뼈대. 주소에는 id 와(아직 만들지 않았으면) 프로젝트 이름만 싣는다 */
export interface ScatterFrame {
  projectId?: string | null
  repoIds?: readonly string[]
  sourceIds?: readonly string[]
  /** 아직 만들지 않은 프로젝트의 이름. projectId 가 있으면 싣지 않는다(서버가 장부의 이름을 쓴다) */
  name?: string | null
}

/**
 * 뼈대를 조회 글로 만든다. id 는 정렬해 쉼표로 잇는다(같은 뼈대면 같은 글 — 조회 열쇠로도 쓴다).
 * id 는 주소에 그대로 실어도 되는 글자뿐이라 쉼표를 %2C 로 바꾸지 않는다(주소가 길어지지 않게).
 */
export function scatterQuery(frame: ScatterFrame): string {
  const safe = (ids: readonly string[]) => [...ids].filter((id) => /^[A-Za-z0-9_-]+$/.test(id)).sort()
  const parts: string[] = []
  const repoIds = safe(frame.repoIds ?? [])
  const sourceIds = safe(frame.sourceIds ?? [])
  if (repoIds.length > 0) parts.push(`repoIds=${repoIds.join(',')}`)
  if (sourceIds.length > 0) parts.push(`sourceIds=${sourceIds.join(',')}`)
  if (frame.projectId) parts.push(`projectId=${encodeURIComponent(frame.projectId)}`)
  else if (frame.name) parts.push(`name=${encodeURIComponent(frame.name)}`)
  return parts.join('&')
}

/** 흩어진 것 찾기. 위쪽 띠에서 무엇을 보든 같은 답이 나오게 기본 프로젝트 범위로 묻는다. GET 하나 */
export function fetchScattered(query: string): Promise<ScatteredResponse> {
  return inProject(null, () => api.get<ScatteredResponse>(`/v1/scattered?${query}`))
}

/** 묶음 하나의 자료 줄. GET 하나(서버가 찾기를 통째로 다시 하므로, 묶음은 하나씩 연다) */
export function fetchScatteredItems(query: string, bundle: string): Promise<ScatteredItemsResponse> {
  return inProject(null, () => api.get<ScatteredItemsResponse>(`/v1/scattered/items?${query}&bundle=${encodeURIComponent(bundle)}`))
}

// ───────────────────────────── 프로젝트 하나 ─────────────────────────────

export const projectKeys = {
  // classifyKeys.all 아래에 둔다 — 분류나 프로젝트가 바뀔 때 함께 낡는다.
  every: [...classifyKeys.all, 'project'] as const,
  one: (projectId: string) => [...classifyKeys.all, 'project', projectId] as const,
  detail: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'detail'] as const,
  overview: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'overview'] as const,
  repos: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'repos'] as const,
  connect: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'connect'] as const,
  scattered: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'scattered'] as const,
  contents: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'contents'] as const,
  missing: (projectId: string, kind: ProjectMissingList) => [...classifyKeys.all, 'project', projectId, 'missing', kind] as const,
  repoNames: (projectId: string, repoId: string) => [...classifyKeys.all, 'project', projectId, 'repo-names', repoId] as const,
  /** 홈의 줄. every 아래에 있어 프로젝트가 바뀌거나 받기가 끝나면 함께 낡는다 */
  todo: [...classifyKeys.all, 'project', 'todo'] as const,
  drift: (projectId: string) => [...classifyKeys.all, 'project', projectId, 'drift'] as const,
  items: (projectId: string, link: ProjectLinkFilter, name: string, page: number) => [...classifyKeys.all, 'project', projectId, 'items', link, name, page] as const,
}

/**
 * 프로젝트 조회를 낡게 한다.
 * projectId 가 없으면 어느 프로젝트든(받기가 끝난 뒤). 흩어진 것 찾기는 느려서 여기서는 뺀다 — 받기가 모두 끝났을 때 api/hooks.ts 가 따로 낡게 한다.
 */
export function refreshProjectFacts(client: QueryClient, projectId?: string): Promise<void> {
  return client.invalidateQueries({
    queryKey: projectId === undefined ? projectKeys.every : projectKeys.one(projectId),
    predicate: (query) => query.queryKey.at(-1) !== 'scattered',
  })
}

const pathOf = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}`

/**
 * 새로 생긴 조회를 아직 모르는 서버(400 · 404)면 null. 화면은 그 자리를 그리지 않는다.
 * 고른 것이 없어졌을 때의 404 도 null 이 된다 — 그때는 그 화면의 본 조회가 알린다.
 */
export async function nullIfOldServer<T>(send: () => Promise<T>): Promise<T | null> {
  try {
    return await send()
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) return null
    throw error
  }
}

/** 프로젝트 하나의 요약. 주소에 id 가 있어 위쪽 띠의 프로젝트와 상관없다 */
export function useProjectDetail(projectId: string) {
  // gcTime 0: 화면을 떠나면 답을 버린다. 다른 화면에서 자료를 빼고 돌아왔을 때 옛 수(와 '지울 수 없습니다')가 잠깐 보이지 않게 한다.
  return useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => api.get<ProjectDetail>(pathOf(projectId)), retry: false, gcTime: 0 })
}

/** 더하고 뺄 저장소 · 폴더. 이어지지 않은 것도 함께 온다 */
export function useProjectContents(projectId: string, enabled = true) {
  return useQuery({ queryKey: projectKeys.contents(projectId), enabled, queryFn: () => api.get<ProjectContentsResponse>(`${pathOf(projectId)}/contents`), gcTime: 0 })
}

/**
 * 「한눈에」의 까닭 한 줄과 '확인하지 못한 이름'의 수. 「문서 어긋남」의 첫 화면과 같은 조회라 수도 같다.
 * 무엇을 보고 있든 이 프로젝트의 범위로 묻는다.
 */
export function useProjectDrift(projectId: string, { enabled, pending }: { enabled: boolean; pending: boolean }) {
  return useQuery({
    enabled,
    queryKey: projectKeys.drift(projectId),
    queryFn: () => inProject(projectId, () => api.get<DriftResponse>('/v1/drift?show=sure')),
    gcTime: 0,
    refetchInterval: pending ? PENDING_REFETCH_MS : false,
  })
}

/** 견줄 것이나 읽을 문서가 남은 동안 「한눈에」를 다시 묻는 사이. 자료를 받은 뒤의 견주기와 문서 읽기는 서버가 뒤에서 하므로, 묻지 않으면 끝난 것을 모른다 */
const PENDING_REFETCH_MS = 10_000

/** 「한눈에」의 어긋남과 수. gcTime 0 은 useProjectDetail 과 같은 까닭이다(다른 화면에서 고치고 오면 옛 수가 보이지 않게) */
export function useProjectOverview(projectId: string) {
  return useQuery({
    queryKey: projectKeys.overview(projectId),
    queryFn: () => api.get<ProjectOverviewResponse>(`${pathOf(projectId)}/overview`),
    gcTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data
      const reading = data?.docs != null && data.docs.reading > 0 && !data.docs.stalled
      return (data?.drift.pending ?? 0) > 0 || reading ? PENDING_REFETCH_MS : false
    },
  })
}

export function useProjectRepos(projectId: string) {
  return useQuery({ queryKey: projectKeys.repos(projectId), queryFn: () => api.get<ProjectReposResponse>(`${pathOf(projectId)}/repos`), gcTime: 0 })
}

/** '빠진 것' 한 줄을 눌렀을 때만 묻는다(enabled) */
export function useProjectMissing(projectId: string, kind: ProjectMissingList, enabled: boolean) {
  return useQuery({
    queryKey: projectKeys.missing(projectId, kind),
    enabled,
    queryFn: () => api.get<ProjectMissingResponse>(`${pathOf(projectId)}/missing?kind=${kind}`),
    gcTime: 0,
  })
}

/** 저장소 한 장의 API 주소 · 환경 변수. 고른 저장소가 있을 때만 묻는다. 옛 서버면 data 가 null 이다 */
export function useProjectRepoNames(projectId: string, repoId: string | null) {
  return useQuery({
    queryKey: projectKeys.repoNames(projectId, repoId ?? ''),
    enabled: repoId !== null,
    queryFn: () => nullIfOldServer(() => api.get<ProjectRepoNamesResponse>(`${pathOf(projectId)}/repos/${encodeURIComponent(repoId ?? '')}/names`)),
    gcTime: 0,
  })
}

/** 홈의 할 일 줄. 홈의 조회와 따로 불러 늦어도 홈을 막지 않는다. 옛 서버면 data 가 null 이다(줄을 그리지 않는다) */
export function useProjectTodo() {
  return useQuery({ queryKey: projectKeys.todo, queryFn: () => nullIfOldServer(() => api.get<ProjectTodoResponse>('/v1/projects/todo')), staleTime: 60_000 })
}

export function useProjectConnect(projectId: string) {
  return useQuery({ queryKey: projectKeys.connect(projectId), queryFn: () => api.get<ProjectConnectResponse>(`${pathOf(projectId)}/connect`), gcTime: 0 })
}

/**
 * 「한눈에」의 '이 프로젝트 것으로 보이는 자료'. 자료가 많으면 느린 조회라 화면에 들어올 때 한 번, 그리고 받기가 끝났을 때만 묻는다.
 * 탭보다 위(프로젝트 화면)에서 부른다 — 탭을 오가도 답이 남고, 화면을 떠나면 버린다.
 */
export function useProjectScattered(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: projectKeys.scattered(projectId),
    enabled,
    queryFn: () => fetchScattered(scatterQuery({ projectId })),
    staleTime: Infinity,
    gcTime: 0,
  })
}

/**
 * 이어서 견주기 — 누를 때만 돈다. 서버는 한 번에 몇 초만 하고 남은 수를 답하므로 되풀이해 보낸다.
 * 보고 있는 프로젝트와 상관없이 이 프로젝트의 범위로 보낸다(그러지 않으면 여기의 남은 수가 줄지 않는다).
 * 탭보다 위(프로젝트 화면)에서 부른다 — 도는 중에 탭을 오가도 도는 중으로 보이고, 두 번 돌지 않는다.
 */
export function useProjectDriftSync(projectId: string) {
  const client = useQueryClient()
  const [left, setLeft] = useState<number | null>(null)
  /** 이번에 살핀 것의 수(코드 · 문서 · 견주기의 걸음) */
  const [checked, setChecked] = useState(0)
  const sync = useMutation({
    mutationFn: async (): Promise<DriftSyncResponse> => {
      for (;;) {
        const part = await inProject(projectId, () => api.post<DriftSyncResponse>('/v1/drift/sync', {}))
        const moved = part.code + part.docs + part.resolved
        if (part.pending === 0 || moved === 0) return part
        setChecked((now) => now + moved)
        setLeft(part.pending)
      }
    },
    // 흩어진 것 찾기는 견주기와 상관없고 느리므로 다시 묻지 않는다.
    onSettled: async () => {
      await Promise.all([
        refreshProjectFacts(client, projectId),
        client.invalidateQueries({ queryKey: driftKeys.all }),
      ])
      setLeft(null)
      setChecked(0)
    },
  })
  return { ...sync, left, checked }
}

/** 저장소 밖 자료의 한 쪽 */
export const LINKED_PAGE = 50

/** 화면에 보일 줄. link 는 이름으로 찾았을 때 모른다(null) */
export interface LinkedItemRow {
  itemId: string
  fileName: string
  path: string
  sourceName: string
  link: string | null
}

async function fetchLinkedItems(projectId: string, link: ProjectLinkFilter, name: string, page: number): Promise<{ total: number; rows: LinkedItemRow[] }> {
  if (name === '') return api.get<ProjectItemsListResponse>(`${pathOf(projectId)}/items?where=outside&link=${link}&limit=${LINKED_PAGE}&offset=${(page - 1) * LINKED_PAGE}`)
  // 이름으로 찾기는 자료 목록의 조회를 이 프로젝트의 범위로 쓴다.
  const found = await inProject(projectId, () => fetchLibraryItems({ q: name, repoId: 'none', sort: 'name', page, pageSize: LINKED_PAGE }))
  return { total: found.total, rows: found.rows.map((row) => ({ itemId: row.id, fileName: row.name, path: row.path, sourceName: row.sourceName, link: null })) }
}

/** 그 프로젝트에 이어진 저장소 밖 자료(이름 순) 한 쪽. name 을 주면 들어온 길과 상관없이 이름과 경로로 찾는다 */
export function useProjectLinkedItems(projectId: string, link: ProjectLinkFilter, name: string, page: number) {
  return useQuery({
    queryKey: projectKeys.items(projectId, link, name, page),
    queryFn: () => fetchLinkedItems(projectId, link, name, page),
    placeholderData: keepPreviousData,
    gcTime: 0,
  })
}

/** 프로젝트의 자료 수가 달라지면 고르개 · 자료 목록 · 홈 · 찾기의 수가 모두 달라진다 */
function useRefreshAll() {
  const client = useQueryClient()
  return () => void client.invalidateQueries()
}

export function useRenameProject() {
  const refresh = useRefreshAll()
  return useMutation({
    mutationFn: (input: { projectId: string; name: string }) => api.patch<ProjectRow>(pathOf(input.projectId), { name: input.name }),
    onSuccess: refresh,
  })
}

export function useDeleteProject() {
  return useMutation({ mutationFn: (projectId: string) => api.delete<ProjectDeleteResponse>(pathOf(projectId)) })
}

export type UnlinkPick = { repoId: string } | { sourceId: string } | { itemIds: string[] } | { runId: string } | { all: true }

/** 빼기 — 저장소째 · 폴더째 · 고른 것 · 실행 하나가 이은 것 · 이어진 것 모두. 요청 하나 */
export function unlinkFrom(projectId: string, pick: UnlinkPick): Promise<ProjectItemsResponse> {
  return api.post<ProjectItemsResponse>(`${pathOf(projectId)}/items`, { action: 'unlink', ...pick })
}

export function useUnlinkFromProject() {
  const refresh = useRefreshAll()
  return useMutation({
    mutationFn: (input: { projectId: string; pick: UnlinkPick }) => unlinkFrom(input.projectId, input.pick),
    onSettled: refresh,
  })
}

/**
 * 통째로 잇기 — 저장소 하나, 또는 수집 경로의 저장소 밖 자료. 요청 하나.
 * 서버는 요청의 프로젝트 범위에서 고르므로, 화면이 센 수(기본 프로젝트 범위)와 같게 기본 프로젝트 범위로 보낸다.
 */
export function linkWhole(
  projectId: string,
  pick: { repoId: string } | { sourceId: string },
  /** only: fresh 는 이은 뒤 새로 받은 것만. 없으면 뺀 것까지 전부 */
  mark: { via: ProjectLinkVia; runId?: string; only?: 'fresh' },
): Promise<ProjectItemsResponse> {
  return inProject(null, () => api.post<ProjectItemsResponse>(`${pathOf(projectId)}/items`, { action: 'link', ...pick, ...mark }))
}

/** 빼기 하나를 되돌린다. 그때 빠진 것만, 이었던 길 그대로 돌아온다(전에 따로 뺀 것은 그대로 남는다) */
export function restoreLinks(projectId: string, removedAt: string): Promise<ProjectItemsResponse> {
  return api.post<ProjectItemsResponse>(`${pathOf(projectId)}/items`, { action: 'link', removedAt })
}

/** 이은 저장소 · 폴더에 새로 받은 파일을 모두 잇는다. 요청 하나 */
export function linkFresh(projectId: string, runId: string): Promise<ProjectItemsResponse> {
  return inProject(null, () => api.post<ProjectItemsResponse>(`${pathOf(projectId)}/items`, { action: 'link', only: 'fresh', via: 'frame', runId }))
}

/** 서버 약속: 잇기의 itemIds 는 2,000 까지 */
export const LINK_CHUNK = 2000

/** 자료 id 로 잇기(2,000개까지). itemIds 로 보내면 서버는 작업 공간 기준으로 잇는다(무엇을 보고 있든 같다) */
export function linkItems(projectId: string, itemIds: string[], mark: { via: ProjectLinkVia; runId?: string }): Promise<ProjectItemsResponse> {
  return api.post<ProjectItemsResponse>(`${pathOf(projectId)}/items`, { action: 'link', itemIds, ...mark })
}
