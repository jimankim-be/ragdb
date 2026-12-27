import { useQuery } from '@tanstack/react-query'
import type { QuestionIntensity, QuestionIntensityLevel, QuestionKind } from '@/model/coordinator'
import { api } from './client'

/**
 * 설정 — 사용자가 고르는 기본값 가운데 제품 정의가 있는 것.
 * 코디네이터의 질문 강도가 있다(기본 '조용히': 하루 3개만 묻고 나머지는 추천안으로 가정).
 */

/** 질문 강도 구역 */
export interface QuestionIntensitySetting {
  /** 지금 고른 단계 */
  current: QuestionIntensity
  /** 제품의 처음 값 */
  defaultLevel: QuestionIntensity
  /** 지금 단계의 하루 한도. null 이면 제한 없음 */
  dailyLimit: number | null
  /** 고를 수 있는 단계 전부(조용히 / 보통 / 꼼꼼히). 화면은 이 순서대로 그린다 */
  levels: QuestionIntensityLevel[]
  /** 한도와 무관하게 반드시 묻는 질문(민감정보, 삭제, 전송 …). 단계를 어떻게 두어도 줄지 않는다 */
  alwaysAsked: Array<{ key: string; label: string; kinds: QuestionKind[]; why: string }>
}

/** GET /api/settings */
export interface Settings {
  questions: QuestionIntensitySetting
}

export const settingsKeys = {
  all: ['settings'] as const,
}

export function fetchSettings(): Promise<Settings> {
  return api.get<Settings>('/settings')
}

export function useSettings() {
  return useQuery({ queryKey: settingsKeys.all, queryFn: fetchSettings })
}
