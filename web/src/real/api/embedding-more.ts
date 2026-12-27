import { useContext } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { toQueryString } from '@/api/query'
import { classifyKeys } from './classify'
import { embeddingKeys, type NearDuplicateGroup, type NearDuplicates } from './embedding'
import { PollingContext } from './hooks'
import { projectDocsKeys, type DocGroup, type DocKindKey } from './project-docs'
import { nullIfOldServer } from './projects'

/**
 * 준비 n/m, 글이 거의 같은 문서, 가까운 자료로 짐작한 자리와 갈래.
 * 형식의 원본은 service/packages/contract/src/v1/embedding-more.ts 이고, 여기 것은 손으로 옮긴 사본이다.
 * 조회의 data 가 null 이면 옛 서버이고, state 가 off 면 뜻으로 찾기가 꺼진 것이다. 둘 다 그 자리를 그리지 않는다.
 */

/** 아직 만들지 않은 글 = total − ready − failed */
export interface EmbeddingCoverage {
  state: 'ready' | 'off'
  ready: number
  total: number
  failed: number
}

/** 서버와 같은 값(화면이 글에 쓴다) */
export const NEAR_TEXT = { threshold: 0.8, minChars: 200 } as const

/** NearDuplicates 와 같은 칸이라 같은 목록 부품으로 그린다. similarity 는 글이 겹친 정도 */
export interface NearText extends NearDuplicates {
  state: 'ready'
  model: null
  groups: (NearDuplicateGroup & { decidedBy: 'text' })[]
  /** 글 total 개 가운데 견줄 준비를 마친 수. 0 이고 total 이 있으면 '거의 같은 글이 없음'이 아니다 */
  ready: number
  total: number
  /** 준비가 지금 돌고 있는가. 모자라고 돌지 않으면 start 를 한 번 부른다 */
  running: boolean
}

/** 자리 없는 자료 하나의 짐작. 가까운 자료 of 개 가운데 votes 개가 이 카테고리에 있다 */
export interface NearCategory {
  itemId: string
  categoryId: string
  name: string
  votes: number
  of: number
  /** 그 표를 준 자료의 파일 이름. 셋까지 */
  nearest: string[]
}

export interface NearCategories {
  state: 'ready' | 'off'
  items: NearCategory[]
}

/** 단서도 LLM 의 제안도 없는 문서만. DocsResponse.rest 의 일부라 따로 더하지 않는다 */
export interface NearDocs {
  state: 'ready' | 'off'
  groups: (DocGroup & { source: 'near'; kind: DocKindKey; clue: null; confidence: 'ask'; place: null })[]
}

export const embeddingMoreKeys = {
  coverage: (of: CoverageOf) => [...embeddingKeys.all, 'coverage', of] as const,
  nearText: ['real', 'near-text'] as const,
  /** 분류를 바꾸면 함께 다시 읽는다 */
  nearCategories: [...classifyKeys.all, 'near'] as const,
  nearDocs: (projectId: string) => [...projectDocsKeys.all(projectId), 'near'] as const,
}

export type CoverageOf = { project: string } | { dataset: string }

export function useEmbeddingCoverage(of: CoverageOf) {
  return useQuery({
    queryKey: embeddingMoreKeys.coverage(of),
    queryFn: () => nullIfOldServer(() => api.get<EmbeddingCoverage>(`/v1/embedding/coverage${toQueryString({ ...of })}`)),
    retry: false,
  })
}

/** 준비가 도는 동안에는 짧은 간격으로, 모자란데 돌지 않으면 느리게 다시 묻는다(차례와 차례 사이에는 잠깐 도는 작업이 없다) */
export function useNearText() {
  const polling = useContext(PollingContext)
  return useQuery({
    queryKey: embeddingMoreKeys.nearText,
    queryFn: () => nullIfOldServer(() => api.get<NearText>('/v1/near-text')),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data
      if (data == null) return false
      if (data.running) return polling.statusMinMs * 2
      return data.ready < data.total ? polling.idleMs : false
    },
  })
}

export function useStartNearText() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<{ started: boolean; pendingDocs: number }>('/v1/near-text/start', {}),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: embeddingMoreKeys.nearText })
    },
  })
}

export function useNearCategories(enabled: boolean) {
  return useQuery({
    queryKey: embeddingMoreKeys.nearCategories,
    queryFn: () => nullIfOldServer(() => api.get<NearCategories>('/v1/classify/near')),
    enabled,
    retry: false,
  })
}

export function useNearDocs(projectId: string, enabled = true) {
  return useQuery({
    queryKey: embeddingMoreKeys.nearDocs(projectId),
    queryFn: () => nullIfOldServer(() => api.get<NearDocs>(`/v1/projects/${encodeURIComponent(projectId)}/docs/near`)),
    enabled,
    retry: false,
  })
}
