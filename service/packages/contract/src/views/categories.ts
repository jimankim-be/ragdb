/** GET /api/categories, /api/categories/:categoryId — 원본: web/src/api/categories.ts */
import type { Category, CategoryGroup, CategoryStage, CountLine, ItemListRow, UnclassifiedReason } from '../web-model.ts'

export interface CategoryView extends Category {
  displayName: string
  displayPath: string
  stage: CategoryStage
  count: number
  /** 가짜 서버 전용 칸(mockListRows) */
  listRows: number
}

export interface CategoryTree {
  groups: CategoryGroup[]
  categories: CategoryView[]
  totals: { confirmed: number; candidates: number; repos: number; classified: number }
  unclassified: { count: number; lines: CountLine<UnclassifiedReason>[] }
  hiddenCandidates: number
}

export interface CategoryDetail {
  category: CategoryView
  sampleRows: ItemListRow[]
}
