import { useQuery } from '@tanstack/react-query'
import type { Category, CategoryGroup, CategoryStage } from '@/model/category'
import type { CountLine } from '@/model/common'
import type { CategoryId } from '@/model/ids'
import type { ItemListRow, UnclassifiedReason } from '@/model/item'
import { api } from './client'

/**
 * 카테고리 나무와 카테고리 하나.
 *
 * 카테고리(Category)에 지금의 모습을 덮어쓴 것이다:
 *   stage  지금의 단계(후보, 확정)
 *   count  지금 있는 자료에서 센 건수
 * 이름은 LLM 스위치에 따라 다르므로 displayName 을 쓴다(후보 '사무실 임대' ↔ '임대차·보증금').
 */
export interface CategoryView extends Category {
  /** 화면에 보일 이름 */
  displayName: string
  /** 묶음 머리까지 붙인 길. 예: '고객사/도담상사' */
  displayPath: string
  /** 지금의 단계 */
  stage: CategoryStage
  /** 지금 있는 자료에서 센 건수 */
  count: number
  /** 목록에 실제로 있는 줄 수(목록을 끝까지 넘겨 볼 수 있는 건수) */
  listRows: number
}

/** GET /api/categories */
export interface CategoryTree {
  groups: CategoryGroup[]
  /** 확정된 주제 → 후보 → 저장소 순서. 임베딩이 꺼져 있으면 내용 기준 후보는 빠져 있다 */
  categories: CategoryView[]
  totals: {
    confirmed: number
    candidates: number
    repos: number
    /** 카테고리에 든 자료(후보에 묶인 것은 아직 미분류라 세지 않는다) */
    classified: number
  }
  /** 미분류 칸 */
  unclassified: { count: number; lines: CountLine<UnclassifiedReason>[] }
  /** 임베딩이 꺼져 있어 보이지 않는 후보의 수 */
  hiddenCandidates: number
}

/** GET /api/categories/:categoryId */
export interface CategoryDetail {
  category: CategoryView
  /** 이 카테고리의 자료 가운데 최근 것 몇 줄(대표 자료가 먼저) */
  sampleRows: ItemListRow[]
}

export const categoryKeys = {
  all: ['categories'] as const,
  tree: ['categories', 'tree'] as const,
  detail: (categoryId: CategoryId | string) => ['categories', 'detail', categoryId] as const,
}

export function fetchCategories(): Promise<CategoryTree> {
  return api.get<CategoryTree>('/categories')
}

export function fetchCategory(categoryId: CategoryId | string): Promise<CategoryDetail> {
  return api.get<CategoryDetail>(`/categories/${encodeURIComponent(categoryId)}`)
}

export function useCategories() {
  return useQuery({ queryKey: categoryKeys.tree, queryFn: fetchCategories })
}

export function useCategory(categoryId: CategoryId | string | undefined) {
  return useQuery({
    queryKey: categoryKeys.detail(categoryId ?? ''),
    queryFn: () => fetchCategory(categoryId ?? ''),
    enabled: categoryId !== undefined && categoryId !== '',
  })
}
