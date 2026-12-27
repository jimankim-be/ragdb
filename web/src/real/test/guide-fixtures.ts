import type { HomeOverview } from '@/api/home'
import type { EgressList, EgressRow } from '../api/access'
import type { ClassifyCategory, ClassifyOverview } from '../api/classify'
import { DEFAULT_CHUNK, EMPTY_RECIPE, type DatasetListResponse } from '../api/datasets'
import { HIDDEN, home } from './fixtures'
import { FIRST_GUIDE, GUIDE_STORAGE_KEY, type GuideMemory } from '../guide/memory'

/**
 * 길잡이 시험의 본보기 값. 모두 가상의 '도서관 대출 관리' 자료다.
 * 이 파일은 시험만 쓴다.
 */

/** 이 브라우저에 적혀 있는 것처럼 꾸민다 */
export function remember(over: Partial<GuideMemory> = {}): void {
  window.localStorage.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ ...FIRST_GUIDE, ...over }))
}

export function forget(): void {
  window.localStorage.removeItem(GUIDE_STORAGE_KEY)
}

/** 자료도 수집 경로도 없는 홈. 서버는 '첫 자료 넣기'를 다음 할 일로 적어 보낸다 */
export function emptyHome(over: Partial<HomeOverview> = {}): HomeOverview {
  return home({
    funnel: { ...home().funnel, raw: 0, read: 0, readFailed: 0, pendingClassify: 0 },
    raw: { total: 0, sourceCount: 0, sources: [] },
    waiting: { total: 0, pendingRead: 0, pendingClassify: 0, unclassified: 0 },
    activity: [],
    activityTotal: 0,
    attention: [],
    nextAction: { text: '첫 자료 던져 넣기', effectText: '폴더 하나만 넣어도 정리가 시작됩니다', effortText: HIDDEN.effort, goto: '/start' },
    ...over,
  })
}

export function datasetList(count: number): DatasetListResponse {
  return {
    datasets: Array.from({ length: count }, (_, index) => ({
      id: `ds_0${index + 1}example`,
      name: '대출 규정 모음',
      note: '',
      recipe: EMPTY_RECIPE,
      recipeText: [],
      chunk: DEFAULT_CHUNK,
      createdAt: '2026-12-25T10:20:00+09:00',
      updatedAt: '2026-12-25T10:20:00+09:00',
      items: 6,
      usable: 6,
      verdict: 'ready' as const,
      lastExport: null,
    })),
    totalItems: 18,
  }
}

export function egressRow(over: Partial<EgressRow> = {}): EgressRow {
  return {
    id: 'egr_01example',
    at: '2026-12-25T10:30:00+09:00',
    channel: 'mcp',
    destination: '내 Claude',
    action: 'search',
    outcome: 'sent',
    reason: null,
    summary: '연체료 규정을 찾아 읽음',
    itemCount: 1,
    itemIds: [],
    chars: 120,
    ...over,
  }
}

export function egressList(rows: EgressRow[] = [], total = rows.length): EgressList {
  return { total, sent: rows.filter((row) => row.outcome === 'sent').length, refused: 0, chars: 0, limit: 200, offset: 0, rows }
}

export function category(index: number, count: number): ClassifyCategory {
  return { id: `cat_0${index}example`, name: `대출 주제 ${index}`, kind: 'topic', stage: 'confirmed', count, assumed: 0, basis: null, keywords: [] }
}

export function overview(over: { pending?: number; openQuestions?: number; filled?: number; empty?: number; items?: number } = {}): ClassifyOverview {
  const filled = over.filled ?? 9
  const empty = over.empty ?? 2
  return {
    project: { id: 'prj_example', name: '기본 프로젝트', isDefault: true },
    categories: [
      ...Array.from({ length: filled }, (_, index) => category(index + 1, 2)),
      ...Array.from({ length: empty }, (_, index) => category(filled + index + 1, 0)),
    ],
    totals: { items: over.items ?? 18, placed: 12, unplaced: 2, asked: 4, aside: 0, pending: over.pending ?? 0 },
    openQuestions: over.openQuestions ?? 0,
  }
}
