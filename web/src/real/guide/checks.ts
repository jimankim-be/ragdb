import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import { accessKeys, type EgressList } from '../api/access'
import { datasetKeys, type DatasetListResponse } from '../api/datasets'
import { markGuide, type GuideMemory } from './memory'
import { PLACES, PLACE_DONE, type PlaceKey } from './text'

/** 전송 기록에서 한 번에 보는 줄 수(서버가 주는 가장 큰 쪽) */
export const EGRESS_WINDOW = 200
/** 길 지도의 서버 값은 이 시간 안에는 다시 묻지 않는다 */
const FACTS_STALE_MS = 60_000

export interface PlaceState {
  key: PlaceKey
  done: boolean
  /** 체크를 어디서 알았는가. 꺼져 있으면 null */
  source: 'server' | 'browser' | null
  doneText: string | null
}

export interface GuideStates {
  places: PlaceState[]
  /** 차례대로 보아 꺼진 첫 곳. 다 켜졌으면 null */
  nowKey: PlaceKey | null
  doneCount: number
  /** 꺼져 있지만 '안 했다'가 아니라 '확인하지 못했다'인 곳 */
  unknown: PlaceKey[]
}

export interface GuideInput {
  /** 받은 자료 수(GET /api/home 의 raw.total) */
  rawTotal: number
  memory: GuideMemory
  /** GET /api/v1/datasets 의 답. 받지 못했으면 undefined */
  datasets: Pick<DatasetListResponse, 'datasets'> | undefined
  /** GET /api/v1/egress 의 첫 쪽. 받지 못했으면 undefined */
  egress: Pick<EgressList, 'total' | 'rows'> | undefined
}

const off = (key: PlaceKey): PlaceState => ({ key, done: false, source: null, doneText: null })
const on = (key: PlaceKey, source: 'server' | 'browser', doneText: string): PlaceState => ({ key, done: true, source, doneText })

/** 전송 기록의 첫 쪽에 내 Claude(MCP)로 실제로 나간 줄이 있는가. 거절된 줄과 다른 길(LLM · 내보내기)은 치지 않는다 */
export function hasMcpRead(egress: Pick<EgressList, 'rows'> | undefined): boolean {
  return egress !== undefined && egress.rows.some((row) => row.channel === 'mcp' && row.outcome === 'sent')
}

/**
 * 다섯 곳의 체크. 미리 채우는 칸은 없다.
 * 자료가 0건이면 ②~⑤는 기억과 상관없이 꺼진 것으로 본다(다른 데이터 폴더의 기억이 따라오지 않게).
 */
export function placeStates({ rawTotal, memory, datasets, egress }: GuideInput): GuideStates {
  const has = rawTotal >= 1
  const unknown: PlaceKey[] = []

  const add = has ? on('add', 'server', PLACE_DONE.add) : off('add')
  const search = has && memory.searched ? on('search', 'browser', PLACE_DONE.search) : off('search')
  const organize = !has
    ? off('organize')
    : memory.answered
      ? on('organize', 'browser', PLACE_DONE.organizeAnswered)
      : memory.categoriesSeen
        ? on('organize', 'browser', PLACE_DONE.organizeSeen)
        : off('organize')

  let dataset = off('dataset')
  let claude = off('claude')
  if (has) {
    if (datasets === undefined) unknown.push('dataset')
    else if (datasets.datasets.length >= 1) dataset = on('dataset', 'server', PLACE_DONE.dataset)

    if (hasMcpRead(egress)) claude = on('claude', 'server', PLACE_DONE.claude)
    else if (memory.claudeSeen) claude = on('claude', 'browser', PLACE_DONE.claudeRemembered)
    // 첫 쪽에 없다는 것만 안다: 기록을 받지 못했거나, 첫 쪽 밖에 줄이 더 있다.
    else if (egress === undefined || egress.total > egress.rows.length) unknown.push('claude')
  }

  const places = [add, search, organize, dataset, claude]
  return {
    places,
    nowKey: PLACES.find((place) => !places.some((state) => state.key === place.key && state.done))?.key ?? null,
    doneCount: places.filter((state) => state.done).length,
    unknown,
  }
}

/**
 * ④와 ⑤의 서버 값. enabled 가 참일 때만 묻는다(길 지도를 치웠거나 다 지났으면 묻지 않는다).
 * 기존 useDatasets · useEgress 와 같은 열쇠를 쓰되, 켜고 끌 수 있어야 해서 여기서 따로 부른다.
 * 실패하면 값이 undefined 로 남고, 오류 띠는 그리지 않는다.
 */
export function useGuideFacts(enabled: boolean) {
  const datasets = useQuery({
    queryKey: datasetKeys.list,
    queryFn: () => api.get<DatasetListResponse>('/v1/datasets'),
    enabled,
    staleTime: FACTS_STALE_MS,
  })
  const egress = useQuery({
    queryKey: accessKeys.egress(EGRESS_WINDOW),
    queryFn: () => api.get<EgressList>(`/v1/egress?limit=${EGRESS_WINDOW}`),
    enabled,
    staleTime: FACTS_STALE_MS,
  })

  // 한 번 본 사실은 이 브라우저에 적어 둔다(다른 줄이 쌓여 첫 쪽에서 밀려나도 꺼지지 않게).
  const seen = enabled && egress.isSuccess && hasMcpRead(egress.data)
  useEffect(() => {
    if (seen) markGuide('claudeSeen')
  }, [seen])

  return {
    datasets: enabled && datasets.isSuccess ? datasets.data : undefined,
    egress: enabled && egress.isSuccess ? egress.data : undefined,
    /** 아직 첫 답을 기다리는 중 */
    loading: enabled && (datasets.isPending || egress.isPending),
  }
}
