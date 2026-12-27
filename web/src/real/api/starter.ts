import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import { classifyKeys } from './classify'
import { nullIfOldServer } from './projects'
import { surveyKeys } from './survey'

/**
 * 틀 '프로젝트 만들기'가 쓰는 것: 이 PC 에 있고 아직 받지 않은 저장소와, 묶으면서 받기.
 * 형식의 원본은 service/packages/contract/src/v1/starter.ts 이고, 여기 것은 손으로 옮긴 사본이다.
 *
 * 되돌리기는 api/projects.ts 의 unlinkFrom(projectId, { runId }) 하나다 — 서버가 그 실행이 받은 묶음의 이음도 함께 뺀다.
 * 받을 저장소는 살펴보기의 번호와 줄 번호로만 가리킨다(경로와 이름은 주소에도 브라우저 기억에도 싣지 않는다).
 */
export interface SurveyRepoRef {
  surveyId: string
  seq: number
}

export interface SurveyRepoRow extends SurveyRepoRef {
  name: string
  location: string
  /** 살펴본 때. 커밋 · 파일 수는 받기 전에는 모른다 */
  surveyedAt: string
}

export interface SurveyReposResponse {
  /** 끝난 살펴보기의 수. 0 이면 살펴본 적이 없다 */
  surveys: number
  repos: SurveyRepoRow[]
  truncated: boolean
}

export interface ProjectReceiveResponse {
  projectId: string
  batches: (SurveyRepoRef & { batchId: string; batchNo: number; sourceId: string; label: string })[]
  /** 시작하지 못한 것. 이름을 모르면 label 이 null */
  skipped: (SurveyRepoRef & { label: string | null; message: string })[]
}

/** surveyId 와 seq 는 고른 줄이다. 고른 것 가운데 여기에 없는 것이 시작하지 못한 것 */
export interface ProjectReceiveRow extends SurveyRepoRef {
  batchId: string
  batchNo: number
  sourceId: string
  label: string
  state: 'receiving' | 'done' | 'failed'
  received: number
  /** 훑기가 끝나기 전에는 null */
  total: number | null
  /** 읽지 못한 파일 수. state 가 done 이어도 0보다 클 수 있다 */
  unread: number
  message: string | null
  /** 되돌려서, 받아도 이 프로젝트에 이어지지 않는다 */
  undone: boolean
}

export interface ProjectReceivesResponse {
  projectId: string
  rows: ProjectReceiveRow[]
}

const RECEIVES_REFETCH_MS = 3_000

export const starterKeys = {
  // 살펴보기가 끝나거나 받기로 넘기면 함께 낡도록 surveyKeys.all 아래에 둔다.
  surveyRepos: [...surveyKeys.all, 'repos'] as const,
  // projectKeys.one(projectId) 아래와 같은 자리다.
  receives: (projectId: string, runId: string) => [...classifyKeys.all, 'project', projectId, 'receives', runId] as const,
}

const pathOf = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}`

/** 이 PC 에 있고 아직 받지 않은 저장소. 옛 서버면 data 가 null 이다(그 묶음을 그리지 않는다) */
export function useSurveyRepos() {
  return useQuery({ queryKey: starterKeys.surveyRepos, queryFn: () => nullIfOldServer(() => api.get<SurveyReposResponse>('/v1/surveys/repos')), staleTime: 0 })
}

/** 묶으면서 받기. 프로젝트를 만든 뒤에만 부른다. 같은 runId 로 다시 보내도 안전하다. repos 는 20개까지 */
export function receiveIntoProject(projectId: string, runId: string, repos: readonly SurveyRepoRef[]): Promise<ProjectReceiveResponse> {
  return api.post<ProjectReceiveResponse>(`${pathOf(projectId)}/receive`, { runId, repos: repos.map(({ surveyId, seq }) => ({ surveyId, seq })) })
}

/** 그 실행이 시작한 받기의 지금. 받는 중인 것이 있는 동안만 되풀이해 묻는다. 옛 서버면 data 가 null 이다 */
export function useProjectReceives(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: starterKeys.receives(projectId, runId ?? ''),
    enabled: runId !== null,
    queryFn: () => nullIfOldServer(() => api.get<ProjectReceivesResponse>(`${pathOf(projectId)}/receives?runId=${encodeURIComponent(runId ?? '')}`)),
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.rows.some((row) => row.state === 'receiving') === true ? RECEIVES_REFETCH_MS : false),
  })
}
