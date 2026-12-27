/** GET /api/settings — 원본: web/src/api/settings.ts */
import type { QuestionIntensity, QuestionIntensityLevel, QuestionKind } from '../web-model.ts'

export interface QuestionIntensitySetting {
  current: QuestionIntensity
  defaultLevel: QuestionIntensity
  /** 지금 단계의 하루 한도. null 이면 제한 없음 */
  dailyLimit: number | null
  levels: QuestionIntensityLevel[]
  alwaysAsked: Array<{ key: string; label: string; kinds: QuestionKind[]; why: string }>
}

export interface Settings {
  questions: QuestionIntensitySetting
}
