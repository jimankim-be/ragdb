import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { nullIfOldServer, projectKeys } from './projects'

/**
 * 프로젝트를 폴더로 받기.
 * 형식의 원본은 service/packages/contract/src/v1/project-folder.ts 이고, 여기 것은 손으로 옮긴 사본이다(어긋나도 잡아 주는 검사가 없다).
 * 조회와 살펴보기는 폴더를 보기만 한다. 쓰는 것은 useReceiveFolder 하나다.
 */

export type FolderPlaceWhy = 'last' | 'parent' | 'beside'
export type FolderKeptWhy = 'held' | 'locked' | 'edited' | 'foreign' | 'gone'
/** 고른 폴더의 CLAUDE.md. foreign 이면 우리 구역이 없어, 글을 붙이기 전에는 지도가 읽히지 않는다 */
export type FolderMapState = 'new' | 'ours' | 'edited' | 'foreign'

export interface FolderChoice {
  itemId: string
  name: string
  path: string
  why: 'mail' | 'talk'
}

export interface FolderPlace {
  dir: string
  why: FolderPlaceWhy
  repos: number
}

export interface ProjectFolderPlan {
  projectId: string
  docs: number
  repos: number
  /** 비밀 의심 · 격리 · 정리에서 뺀 문서를 합친 수 */
  held: number
  /** 하나씩 골라야 들어가는 것. 200개까지 */
  choose: FolderChoice[]
  chooseTotal: number
  places: FolderPlace[]
  blocked: { dir: string; message: string } | null
  last: { dir: string; at: string; picked: string[]; /** 지금은 내보내지 않는데 그 폴더에 남은 문서 */ heldThere: number } | null
}

export interface ProjectFolderBody {
  dir: string
  picked: string[]
}

export interface FolderKept {
  path: string
  why: FolderKeptWhy
  /** 새 내용이 있는데 덮지 않았다 */
  behind: boolean
}

export interface FolderReach {
  label: string
  /** 이 폴더에서의 상대 경로. 밖이면 null */
  at: string | null
}

export interface FolderSilenced {
  /** 빈 글이면 고른 폴더 자신 */
  at: string
  mine: boolean
}

export interface FolderLeft {
  noText: number
  unread: number
  failed: number
  large: number
  secret: number
  over: number
  unpicked: number
  boilerplate: number
}

export interface ProjectFolderCheck {
  dir: string
  exists: boolean
  /** 전에 이 프로젝트를 받은 폴더 */
  again: boolean
  map: FolderMapState
  docs: number
  left: FolderLeft
  kept: FolderKept[]
  keptTotal: number
  removes: number
  repos: FolderReach[]
  silenced: FolderSilenced[]
  /** 바로 아래의 git 저장소 가운데 이 프로젝트의 것이 아닌 수 */
  otherRepos: number
}

export interface ProjectFolderResult {
  dir: string
  at: string
  map: FolderMapState
  written: number
  same: number
  removed: number
  docs: number
  links: { sure: number; maybe: number; unfinished: number }
  left: FolderLeft
  /** 받으면서 새로 뺀 통화 · 회의 문서(left.unpicked 에도 셈) */
  newlyHeld: number
  kept: FolderKept[]
  keptTotal: number
  repos: FolderReach[]
  silenced: FolderSilenced[]
  /** 폴더 밖에 있는 저장소의 절대 경로 */
  outside: string[]
  /** 전부터 있던 CLAUDE.md 에 붙일 글 */
  snippet: string | null
}

const pathOf = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}/folder`

const folderKeys = {
  all: (projectId: string) => [...projectKeys.one(projectId), 'folder'] as const,
  check: (projectId: string, dir: string, picked: readonly string[]) => [...projectKeys.one(projectId), 'folder', 'check', dir, picked] as const,
}

/** 권하는 자리와 고를 것. null 이면 옛 서버라 이 기능이 없다 */
export function useFolderPlan(projectId: string) {
  return useQuery({
    queryKey: folderKeys.all(projectId),
    queryFn: () => nullIfOldServer(() => api.get<ProjectFolderPlan>(pathOf(projectId))),
    gcTime: 0,
  })
}

/** 그 폴더에 받으면 어떻게 되나. picked 는 정렬해서 준다. 체크만 바뀐 동안에는 앞의 답을 보이고, 폴더가 바뀌면 버린다 */
export function useFolderCheck(projectId: string, dir: string | null, picked: readonly string[]) {
  return useQuery({
    queryKey: folderKeys.check(projectId, dir ?? '', picked),
    enabled: dir !== null,
    queryFn: () => api.post<ProjectFolderCheck>(`${pathOf(projectId)}/check`, { dir, picked }),
    placeholderData: (before, query) => (query?.queryKey.at(-2) === dir ? before : undefined),
    retry: false,
    gcTime: 0,
  })
}

/** 폴더에 쓴다 */
export function useReceiveFolder(projectId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: ProjectFolderBody) => api.post<ProjectFolderResult>(pathOf(projectId), body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: folderKeys.all(projectId) })
    },
  })
}
