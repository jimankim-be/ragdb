/**
 * @ragdb/queries — 요약·홈·목록·상세 등 조회 계산.
 *
 *   createItemQueries({ store, clock })   ItemQueries 포트(명령줄 `ragdb items` 가 쓰는 목록 하나)
 *   createQueries({ store, clock })       서버의 routes 가 직접 부르는 조회 전부
 *
 * 약속
 *   - 모든 함수의 첫 인자는 Scope 이고, 모든 질의에 workspace_id 조건이 있습니다.
 *   - 자료 조회는 store 의 visibleItems(scope) 에서 시작합니다(base.ts 의 itemBase). 자료 표를 직접 읽지 않습니다.
 *   - 숫자는 저장해 두지 않고 장부를 세어 냅니다. 쓰기는 하지 않습니다.
 *   - 응답 겉모양은 @ragdb/contract 의 views, 가짜 서버 전용 칸은 mock-fields 한 곳에서 채웁니다.
 *   - 소유자·'누가' 칸은 상수가 아니라 표의 값을 읽습니다.
 */
import type { ItemId, ItemKind, views } from '@ragdb/contract'
import { failedFrom, ok, type Clock, type ItemQueries, type PartInfo, type Scope } from '@ragdb/core'
import { bodyVisibleItems, type Store } from '@ragdb/store'
import { listActivity } from './activity.ts'
import type { QueryContext } from './base.ts'
import { getItem, type ItemDetailOptions } from './detail.ts'
import { listDuplicates, listItems } from './items.ts'
import { getHome, getSummary } from './overview.ts'
import { batchSteps, type BatchSteps } from './progress.ts'
import { getBatch, getSource, listBatches, listRunningBatches, listSources, sourceExists, type RunningBatch } from './sources.ts'
import { emptyCategoryTree, getLlmStatus, getMembers, getRulebook, getSettings } from './workspace.ts'

export const PART: PartInfo = { name: 'queries', label: '조회 계산', implemented: true }

export interface QueriesDeps {
  store: Store
  clock: Clock
}

export interface Queries {
  summary(scope: Scope): Promise<views.Summary>
  home(scope: Scope): Promise<views.HomeOverview>
  sources(scope: Scope): Promise<views.SourceList>
  /** 없거나 뗀 수집 경로면 null */
  source(scope: Scope, sourceId: string): Promise<views.SourceDetail | null>
  batches(scope: Scope): Promise<views.BatchList>
  /** 없는 묶음이면 null */
  batch(scope: Scope, batchId: string): Promise<views.BatchDetail | null>
  items(scope: Scope, query?: views.ItemListQuery): Promise<views.ItemListResponse>
  /** 없거나 이 Scope 가 볼 수 없는 자료면 null */
  item(scope: Scope, itemId: string, options?: ItemDetailOptions): Promise<views.ItemDetail | null>
  duplicates(scope: Scope): Promise<views.DuplicatesResponse>
  activity(scope: Scope, query?: views.ActivityQuery): Promise<views.ActivityList>
  rules(scope: Scope): Promise<views.Rulebook>
  members(scope: Scope): Promise<views.MemberList>
  settings(scope: Scope): Promise<views.Settings>
  llm(scope: Scope): Promise<views.LlmStatus>
  categories(scope: Scope): Promise<views.CategoryTree>
  /** 떼지 않은 수집 경로가 이 작업 공간에 있는지(v1 요청이 포트를 부르기 전에 404 를 가르는 데 씁니다) */
  sourceExists(scope: Scope, sourceId: string): Promise<boolean>
  /** 아직 끝나지 않은 묶음과 진행(GET /api/v1/status 의 재료) */
  runningBatches(scope: Scope): Promise<RunningBatch[]>
  /** 묶음마다 받기·읽기·색인 걸음의 진행과 합친 퍼센트(GET /api/v1/status 의 steps·percent) */
  batchSteps(scope: Scope, batchIds: readonly string[]): Promise<Map<string, BatchSteps>>
  /**
   * 자료 ID → 자료 종류. 본문을 내보여도 되는 자료만 돌려줍니다(검색 결과에 종류를 붙이면서 한 번 더 거르는 데 씁니다).
   */
  bodyVisibleKinds(scope: Scope, itemIds: readonly string[]): Promise<Map<ItemId, ItemKind>>
}

const ID_CHUNK = 500

export function createQueries(deps: QueriesDeps): Queries {
  const ctx: QueryContext = { db: deps.store.db, clock: deps.clock }
  return {
    summary: (scope) => getSummary(ctx, scope),
    home: (scope) => getHome(ctx, scope),
    sources: (scope) => listSources(ctx, scope),
    source: (scope, sourceId) => getSource(ctx, scope, sourceId),
    batches: (scope) => listBatches(ctx, scope),
    batch: (scope, batchId) => getBatch(ctx, scope, batchId),
    items: (scope, query) => listItems(ctx, scope, query),
    item: (scope, itemId, options) => getItem(ctx, scope, itemId, options),
    duplicates: (scope) => listDuplicates(ctx, scope),
    activity: (scope, query) => listActivity(ctx, scope, query),
    rules: (scope) => getRulebook(ctx, scope),
    members: (scope) => getMembers(ctx, scope),
    settings: (scope) => getSettings(ctx, scope),
    llm: (scope) => getLlmStatus(ctx, scope),
    categories: async () => emptyCategoryTree(),
    sourceExists: (scope, sourceId) => sourceExists(ctx.db, scope, sourceId),
    runningBatches: (scope) => listRunningBatches(ctx, scope),
    batchSteps: (scope, batchIds) => batchSteps(ctx, scope, batchIds as never),
    async bodyVisibleKinds(scope, itemIds) {
      const kinds = new Map<ItemId, ItemKind>()
      const ids = [...new Set(itemIds)] as ItemId[]
      for (let at = 0; at < ids.length; at += ID_CHUNK) {
        const rows = await bodyVisibleItems(ctx.db, scope)
          .select(['i.id', 'i.kind'])
          .where('i.id', 'in', ids.slice(at, at + ID_CHUNK))
          .execute()
        for (const row of rows) kinds.set(row.id, row.kind)
      }
      return kinds
    },
  }
}

/** ItemQueries 포트. 예상할 수 있는 실패를 예외로 던지지 않고 결과로 돌려줍니다 */
export function createItemQueries(deps: QueriesDeps): ItemQueries {
  const queries = createQueries(deps)
  return {
    async listItems(scope, query) {
      try {
        return ok(await queries.items(scope, query))
      } catch (error) {
        return failedFrom(error)
      }
    },
  }
}

export type { ItemDetailOptions } from './detail.ts'
export type { JobView, RunningBatch, StatusCounts } from './sources.ts'
export type { BatchSteps, StepCount } from './progress.ts'
export { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from './items.ts'
export { HOME_ACTIVITY_LINES } from './overview.ts'
export { ACTIVITY_TABS } from './activity.ts'
export { QUESTION_INTENSITY_SETTING_KEY } from './workspace.ts'
export { createLibraryQueries, getFeatures, type FeatureFacts, type LibraryQueries } from './library/index.ts'
// 써 내기·데이터세트(apps/server)가 같은 바탕 조회와 종류 묶음을 씁니다.
export { bodyItemBase, itemBase, readStatusSql, quarantineSql } from './base.ts'
export { typeGroupOf } from './library/groups.ts'
