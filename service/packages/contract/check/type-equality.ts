/**
 * 형식 동등 단언 — 서버 쪽에 다시 적은 응답 형식(src/views)이 화면의 훅 파일(사본: web-snapshot/api)의 형식과 같은가.
 *
 * 여기서 단언을 거는 요청:
 *   summary · home · items(목록·상세) · duplicates · sources(목록·상세) · batches · activity
 * 그 밖의 요청(구성원, 설정, 카테고리, 코디네이터, LLM, 데이터세트, 이름 사전)은 type-equality.more.ts 에 따로 둡니다.
 *
 * 한 줄이 한 쌍입니다. 형식이 달라지면 그 줄에서 형식 오류가 납니다(`Type 'false' does not satisfy the constraint 'true'`).
 * 가져오기의 `@views/*` 와 `@web-api/*` 는 tsconfig 의 paths 로 풀립니다 — 살아 있는 web 과 견줄 때(tsconfig.live.json)와
 * 일부러 바꾼 views 로 실패를 확인하는 시험이 같은 파일을 다른 자리에 대고 쓰기 위해서입니다.
 */
import type * as viewsActivity from '@views/activity.ts'
import type * as viewsHome from '@views/home.ts'
import type * as viewsItems from '@views/items.ts'
import type * as viewsSources from '@views/sources.ts'
import type * as viewsSummary from '@views/summary.ts'
import type * as webActivity from '@web-api/activity.ts'
import type * as webHome from '@web-api/home.ts'
import type * as webItems from '@web-api/items.ts'
import type * as webSources from '@web-api/sources.ts'
import type * as webSummary from '@web-api/summary.ts'
import type { Batch } from '@/model/source.ts'
import type { Expect, Same } from './type-assert.ts'

export type SummaryAssertions = [
  Expect<Same<viewsSummary.Summary, webSummary.Summary>>,
  Expect<Same<viewsSummary.SummaryProject, webSummary.SummaryProject>>,
  Expect<Same<viewsSummary.SummaryCounts, webSummary.SummaryCounts>>,
  Expect<Same<viewsSummary.SummaryJob, webSummary.SummaryJob>>,
]

export type HomeAssertions = [
  Expect<Same<viewsHome.HomeOverview, webHome.HomeOverview>>,
  Expect<Same<viewsHome.HomeRaw, webHome.HomeRaw>>,
  Expect<Same<viewsHome.HomeWaiting, webHome.HomeWaiting>>,
  Expect<Same<viewsHome.HomeQuestions, webHome.HomeQuestions>>,
  Expect<Same<viewsHome.HomeDataset, webHome.HomeDataset>>,
]

export type ItemsAssertions = [
  Expect<Same<viewsItems.ItemStateFilter, webItems.ItemStateFilter>>,
  Expect<Same<viewsItems.ItemSort, webItems.ItemSort>>,
  Expect<Same<viewsItems.ItemListQuery, webItems.ItemListQuery>>,
  Expect<Same<viewsItems.ItemFacets, webItems.ItemFacets>>,
  Expect<Same<viewsItems.ItemListResponse, webItems.ItemListResponse>>,
  Expect<Same<viewsItems.ItemDetail, webItems.ItemDetail>>,
]

export type DuplicatesAssertions = [Expect<Same<viewsItems.DuplicatesResponse, webItems.DuplicatesResponse>>]

export type SourcesAssertions = [
  Expect<Same<viewsSources.SourceView, webSources.SourceView>>,
  Expect<Same<viewsSources.SourceList, webSources.SourceList>>,
  Expect<Same<viewsSources.SourceDetail, webSources.SourceDetail>>,
]

export type BatchesAssertions = [
  Expect<Same<viewsSources.BatchList, webSources.BatchList>>,
  // GET /api/batches/:batchId 의 응답은 화면 형식의 Batch 그대로입니다(훅: fetchBatch → Promise<Batch>).
  Expect<Same<viewsSources.BatchDetail, Batch>>,
]

export type ActivityAssertions = [
  Expect<Same<viewsActivity.ActivityQuery, webActivity.ActivityQuery>>,
  Expect<Same<viewsActivity.ActivityList, webActivity.ActivityList>>,
]
