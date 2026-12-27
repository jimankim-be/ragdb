/** GET /api/questions, /api/suggestions, /api/rules, /api/assumptions — 원본: web/src/api/coordinator.ts */
import type { Assumption, QuestionCard, Rule, Suggestion } from '../web-model.ts'

export interface QuestionInbox {
  questions: QuestionCard[]
  total: number
  mandatory: number
  answered: number
}

export interface SuggestionList {
  suggestions: Suggestion[]
  total: number
  hiddenWithoutEmbedding: number
}

export interface Rulebook {
  rules: Rule[]
  totals: { rules: number; defaults: number; fromAnswers: number; byUser: number }
}

export interface AssumptionList {
  assumptions: Assumption[]
  totals: { lines: number; highImpact: number }
}

/** 아직 없는 기능의 빈 응답 */
export const EMPTY_QUESTION_INBOX: QuestionInbox = { questions: [], total: 0, mandatory: 0, answered: 0 }
export const EMPTY_SUGGESTION_LIST: SuggestionList = { suggestions: [], total: 0, hiddenWithoutEmbedding: 0 }
export const EMPTY_ASSUMPTION_LIST: AssumptionList = { assumptions: [], totals: { lines: 0, highImpact: 0 } }
