import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'

/**
 * 저장소 목록과 자료에 딸린 것(/api/v1/repos, /api/v1/items/:id/extras).
 * 형식의 원본은 service/packages/contract/src/v1/repos.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export interface RepoRow {
  id: string
  /** 폴더 이름 */
  name: string
  /** 저장소를 가리는 이름. 같은 이름이 또 있을 때만 수집 경로 안의 길이 붙는다. 없는 서버의 응답이면 name 을 쓴다 */
  label?: string
  sourceId: string
  sourceName: string
  /** 저장소의 자리(이 PC 의 경로) */
  location: string
  /** 원격 주소(암호·토큰을 지운 것). 없으면 null */
  remoteUrl: string | null
  provider: string | null
  /** 마지막으로 훑었을 때의 가지 */
  branch: string | null
  headCommit: string | null
  lastCommitAt: string | null
  /** 이 저장소에서 받아 원본에 있는 파일 수. 어느 프로젝트를 보든 같다 */
  fileCount: number
  /** 그 가운데 지금 보는 프로젝트에 이어진 수 */
  projectFileCount?: number
  /** 마지막으로 훑은 때 */
  seenAt: string
}

export interface RepoListResponse {
  repos: RepoRow[]
}

export interface FileCommitRow {
  hash: string
  at: string | null
  author: string
  subject: string
}

export interface ItemExtras {
  itemId: string
  /** 저장소 안의 파일이면 최근 커밋. 아니면 null */
  history: {
    repoId: string
    repoName: string
    branch: string | null
    path: string | null
    commits: FileCommitRow[]
    /** 커밋을 읽지 못한 까닭(읽었으면 null) */
    note: string | null
  } | null
  /** 바로가기 파일이면 가리키는 주소(찾지 못했으면 url 이 null) */
  shortcut: { url: string | null } | null
  /** 압축 파일에서 꺼낸 자료면 그 압축 파일 */
  archiveParent: { itemId: string; path: string; innerPath: string } | null
  /** 압축 파일이면 거기서 꺼낸 자료 */
  archiveMembers: { total: number; rows: Array<{ itemId: string; innerPath: string; vanished: boolean }> } | null
}

export const repoKeys = {
  list: ['real', 'repos'] as const,
  extras: (itemId: string) => ['real', 'item-extras', itemId] as const,
}

export function fetchRepos(): Promise<RepoListResponse> {
  return api.get<RepoListResponse>('/v1/repos')
}

export function fetchItemExtras(itemId: string): Promise<ItemExtras> {
  return api.get<ItemExtras>(`/v1/items/${encodeURIComponent(itemId)}/extras`)
}

export function useRepos() {
  return useQuery({ queryKey: repoKeys.list, queryFn: fetchRepos })
}

export function useItemExtras(itemId: string) {
  return useQuery({ queryKey: repoKeys.extras(itemId), queryFn: () => fetchItemExtras(itemId), enabled: itemId !== '', retry: false })
}
