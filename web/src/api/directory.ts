import { useQuery } from '@tanstack/react-query'
import type { Org, Person, Repo, WorkProject } from '@/model/world'
import { api } from './client'

/**
 * GET /api/directory — 이름 사전.
 * 자료, 질문, 규칙은 사람·거래처·일감·저장소를 ID 로 가리킨다. 화면은 이 사전에서 이름을 찾는다.
 * LLM·임베딩의 상태에 따라 달라지지 않는다.
 */
export interface Directory {
  people: Person[]
  orgs: Org[]
  /** 일감(자료의 "프로젝트" 면). 위쪽 띠의 프로젝트와 다른 것이다 */
  workProjects: WorkProject[]
  repos: Repo[]
}

export const directoryKeys = {
  all: ['directory'] as const,
}

export function fetchDirectory(): Promise<Directory> {
  return api.get<Directory>('/directory')
}

export function useDirectory() {
  // 거의 바뀌지 않는 값이라 따로 챙기지 않고 다른 조회와 함께 다시 받는다
  return useQuery({ queryKey: directoryKeys.all, queryFn: fetchDirectory, staleTime: Infinity })
}

/** ID 로 이름을 찾는 도우미. 사전에 없으면 ID 를 그대로 돌려준다 */
export function nameOf(directory: Directory | undefined, id: string | null | undefined): string {
  if (!id) return ''
  if (!directory) return id
  return (
    directory.people.find((person) => person.id === id)?.name ??
    directory.orgs.find((org) => org.id === id)?.name ??
    directory.workProjects.find((project) => project.id === id)?.name ??
    directory.repos.find((repo) => repo.id === id)?.name ??
    id
  )
}
