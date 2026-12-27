import { useEffect } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'

/**
 * 오래된 문서와 어긋남 찾기(/api/v1/drift).
 * 형식의 원본은 service/packages/contract/src/v1/drift.ts 의 zod 스키마이고, 여기 것은 손으로 옮긴 사본이다.
 */

export type DriftKind = 'file' | 'function' | 'class' | 'api' | 'config' | 'env'
/** sure: 틀렸다고 볼 근거가 있는 것 · unsure: 찾지 못했을 뿐인 것 · ignored: 무시한 것 */
export type DriftShow = 'sure' | 'unsure' | 'ignored'

export const DRIFT_KIND_LABEL: Record<DriftKind, string> = {
  file: '파일 경로',
  function: '함수 이름',
  class: '클래스 이름',
  api: 'API 주소',
  config: '설정 키',
  env: '환경 변수',
}

export interface DriftFinding {
  seq: number
  kind: DriftKind
  /** 문서에 적힌 모양 */
  name: string
  /** 견줄 때 쓴 모양(무시하기 요청에 그대로 돌려보낸다) */
  nameKey: string
  /** 문서의 읽어 낸 글에서 몇 번째 줄인가 */
  line: number
  lineText: string | null
  /** gone = 전에는 코드에 있었는데 없어짐 · absent = 받은 코드에서 본 적이 없음 */
  status: 'gone' | 'absent'
  confidence: 'high' | 'medium' | 'low'
  /** 틀렸다고 볼 근거가 있음. false 면 찾지 못했을 뿐이다 */
  sure: boolean
  evidence: string
  lastSeen: { itemId: string; path: string; line: number | null; goneAt: string | null } | null
  suggestion: string | null
  decidedBy: string
  ignored: 'doc' | 'all' | null
}

export interface DriftStale {
  docAt: string
  /** commit = 그 파일의 마지막 커밋 · mtime = 파일을 고친 시각 */
  docBasis: string
  codeAt: string
  codeBasis: string
  codeItemId: string | null
  codePath: string | null
  gapDays: number
  /** 문서에 적힌 이름의 정의가 실제로 바뀐 것을 봄. false 면 그 파일이 나중에 바뀌었다는 것뿐이다 */
  sure: boolean
  ignored: boolean
}

export interface DriftDoc {
  itemId: string
  fileName: string
  path: string
  sourceName: string
  repoName: string | null
  mentions: number
  present: number
  open: number
  ignored: number
  sure: number
  unsure: number
  findings: DriftFinding[]
  findingsTotal: number
  stale: DriftStale | null
}

export interface DriftResponse {
  state: { codeFiles: number; names: number; docs: number; pending: number; staleGapDays: number }
  summary: {
    docs: number
    findings: number
    high: number
    stale: number
    ignored: number
    /** 확실한 것의 수 · 확인하지 못한 이름의 수 */
    sure: number
    unsure: number
    /** 확실한 것(이름이나 '오래됐을 수 있음')이 있는 문서 · 확인하지 못한 이름이 있는 문서 */
    sureDocs: number
    unsureDocs: number
    /** stale 가운데 확실한 것 */
    sureStale: number
  }
  total: number
  docs: DriftDoc[]
}

export interface DriftSyncResponse {
  code: number
  docs: number
  resolved: number
  pending: number
}

export interface DriftIgnoreBody {
  /** 문서의 자료 ID. null 이면 모든 문서에서 */
  itemId: string | null
  kind: DriftKind | 'stale'
  nameKey: string
  name: string
  ignored: boolean
}

export const driftKeys = {
  all: ['real', 'drift'] as const,
  list: (show: DriftShow) => ['real', 'drift', show] as const,
}

export function useDrift(show: DriftShow) {
  return useQuery({
    queryKey: driftKeys.list(show),
    queryFn: () => api.get<DriftResponse>(`/v1/drift?show=${show}`),
    placeholderData: keepPreviousData,
  })
}

/**
 * 아직 살피지 않은 자료가 있으면 남은 것이 없을 때까지 살핀다(서버는 한 번에 몇 초만 하고 남은 수를 답한다).
 * 화면을 열면 저절로 돈다 — 누를 단추가 없다. 나아가지 못하면 멈춘다.
 */
export function useDriftAutoSync(pending: number | undefined) {
  const client = useQueryClient()
  const sync = useMutation({
    mutationFn: async (): Promise<DriftSyncResponse> => {
      for (;;) {
        const part = await api.post<DriftSyncResponse>('/v1/drift/sync', {})
        if (part.pending === 0 || part.code + part.docs + part.resolved === 0) return part
        void client.invalidateQueries({ queryKey: driftKeys.all })
      }
    },
    onSettled: () => void client.invalidateQueries({ queryKey: driftKeys.all }),
  })
  const { mutate, isPending, isIdle } = sync
  useEffect(() => {
    // 한 화면에서 한 번만 스스로 시작한다(실패하거나 나아가지 못해 멈춘 뒤에 되풀이하지 않는다).
    if (pending !== undefined && pending > 0 && isIdle) mutate()
  }, [pending, isIdle, mutate])
  return { running: isPending, error: sync.error }
}

export function useDriftIgnore() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: DriftIgnoreBody) => api.post<{ changed: boolean }>('/v1/drift/ignore', body),
    onSettled: () => void client.invalidateQueries({ queryKey: driftKeys.all }),
  })
}
