import { useQuery } from '@tanstack/react-query'
import type { SceneId } from '@/demo/state'
import type { Assumption, QuestionCard, Rule, Suggestion } from '@/model/coordinator'
import type { DialogueScript } from '@/model/dialogue'
import type { DialogueId } from '@/model/ids'
import { api } from './client'

/**
 * 코디네이터가 건네는 것 — 질문함, 제안, 규칙집, 가정, 대화 대본.
 *
 * 질문의 선택지와 제안의 단추에는 "고르면 생기는 일"(effects)이 함께 들어 있다.
 * 여기 있는 것은 읽기뿐이다. 질문에 답하는 요청은 answers.ts 에 있다.
 */

/** GET /api/questions — 질문함 */
export interface QuestionInbox {
  /** 열려 있는 질문. 우선순위가 큰 것이 위 */
  questions: QuestionCard[]
  total: number
  /** 반드시 묻는 질문의 수(질문 강도와 상관없이 늘 묻는다) */
  mandatory: number
  /** 지금까지 답한 질문의 수 */
  answered: number
}

/** GET /api/suggestions — 제안(답하지 않아도 되는 것) */
export interface SuggestionList {
  suggestions: Suggestion[]
  total: number
  /** 임베딩이 꺼져 있어 보이지 않는 제안의 수 */
  hiddenWithoutEmbedding: number
}

/** GET /api/rules — 규칙집 */
export interface Rulebook {
  /** 내용까지 있는 규칙 */
  rules: Rule[]
  /** 화면에 보일 전체 수 */
  totals: { rules: number; defaults: number; fromAnswers: number; byUser: number }
}

/** GET /api/assumptions — 가정 탭 */
export interface AssumptionList {
  assumptions: Assumption[]
  /** 화면에 보일 전체 줄 수와 영향이 큰 줄 수 */
  totals: { lines: number; highImpact: number }
}

/** 대화 대본 한 줄(목록용). 단계의 내용은 대본 하나를 받아야 온다 */
export interface DialogueSummary {
  id: DialogueId
  no: number
  title: string
  summary: string
  flow: DialogueScript['flow']
  scenes: SceneId[]
  needsLlm: boolean
  stepCount: number
  /** 지금 장면과 스위치에서 띄울 수 있는가 */
  available: boolean
  /** 띄울 수 없으면 그 까닭(한 줄) */
  unavailableReason: string | null
}

/** GET /api/dialogues */
export interface DialogueList {
  dialogues: DialogueSummary[]
}

export const coordinatorKeys = {
  all: ['coordinator'] as const,
  questions: ['coordinator', 'questions'] as const,
  suggestions: ['coordinator', 'suggestions'] as const,
  rules: ['coordinator', 'rules'] as const,
  assumptions: ['coordinator', 'assumptions'] as const,
  dialogues: ['coordinator', 'dialogues'] as const,
  dialogue: (dialogueId: DialogueId | string) => ['coordinator', 'dialogues', dialogueId] as const,
}

export function fetchQuestions(): Promise<QuestionInbox> {
  return api.get<QuestionInbox>('/questions')
}

export function fetchSuggestions(): Promise<SuggestionList> {
  return api.get<SuggestionList>('/suggestions')
}

export function fetchRules(): Promise<Rulebook> {
  return api.get<Rulebook>('/rules')
}

export function fetchAssumptions(): Promise<AssumptionList> {
  return api.get<AssumptionList>('/assumptions')
}

export function fetchDialogues(): Promise<DialogueList> {
  return api.get<DialogueList>('/dialogues')
}

export function fetchDialogue(dialogueId: DialogueId | string): Promise<DialogueScript> {
  return api.get<DialogueScript>(`/dialogues/${encodeURIComponent(dialogueId)}`)
}

export function useQuestions() {
  return useQuery({ queryKey: coordinatorKeys.questions, queryFn: fetchQuestions })
}

export function useSuggestions() {
  return useQuery({ queryKey: coordinatorKeys.suggestions, queryFn: fetchSuggestions })
}

export function useRules() {
  return useQuery({ queryKey: coordinatorKeys.rules, queryFn: fetchRules })
}

export function useAssumptions() {
  return useQuery({ queryKey: coordinatorKeys.assumptions, queryFn: fetchAssumptions })
}

export function useDialogues() {
  return useQuery({ queryKey: coordinatorKeys.dialogues, queryFn: fetchDialogues })
}

export function useDialogue(dialogueId: DialogueId | string | undefined) {
  return useQuery({
    queryKey: coordinatorKeys.dialogue(dialogueId ?? ''),
    queryFn: () => fetchDialogue(dialogueId ?? ''),
    enabled: dialogueId !== undefined && dialogueId !== '',
  })
}
