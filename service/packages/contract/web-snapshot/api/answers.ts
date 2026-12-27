import type { Activity } from '@/model/activity'
import type { QuestionCard, StateEffect } from '@/model/coordinator'
import type { QuestionId } from '@/model/ids'
import { api } from './client'
import { useApiMutation } from './mutation'

/**
 * 질문에 답하기 — **상태를 바꾸는 요청의 본보기**.
 *
 * 승인·수락·되돌리기 같은 요청을 만들 때 이 파일을 본으로 삼는다.
 *   1. 요청과 응답의 형식, fetch 함수, 훅을 한 파일에 둔다. 훅은 useApiMutation 으로 만든다.
 *   2. 서버는 선택지에 딸린 "고르면 생기는 일"(effects)을 반영한다.
 *   3. 화면은 응답으로 그 자리의 글(afterText)만 보이고, 바뀐 숫자는 다시 받아진 조회에서 읽는다.
 */

/** POST /api/questions/:questionId/answer 의 요청 */
export type AnswerRequest =
  /** 선택지 하나를 고른다 */
  | { optionId: string }
  /** '알아서 정해': 추천안을 적용하고 질문을 '맡김'으로 닫는다. allowDelegate 인 질문만 */
  | { delegate: true }

export interface AnswerResult {
  /** 답이 반영된 뒤의 질문(status 가 answered 또는 delegated) */
  question: QuestionCard
  /** 적용된 선택지 */
  optionId: string
  /** 카드 아래에 보일 한 줄. 예: "앞으로 견적 파일은 고객사 이름이 있으면 …" */
  afterText: string | null
  /** 반영된 상태 변화 */
  applied: StateEffect[]
  /** 활동 기록에 덧붙은 줄 */
  logged: Activity[]
  /** 답한 뒤 질문함에 남은 질문 수 */
  openQuestions: number
}

export function answerQuestion(questionId: QuestionId | string, request: AnswerRequest): Promise<AnswerResult> {
  return api.post<AnswerResult>(`/questions/${encodeURIComponent(questionId)}/answer`, request)
}

/**
 * 질문에 답하는 훅.
 *   const answer = useAnswerQuestion()
 *   answer.mutate({ questionId: 'q_quote_grouping', optionId: 'by-client' })
 * 성공하면 모든 조회가 다시 받아진다(질문함, 배지, 규칙집, 활동 기록이 함께 바뀐다).
 */
export function useAnswerQuestion() {
  return useApiMutation(({ questionId, ...request }: AnswerRequest & { questionId: QuestionId | string }) =>
    answerQuestion(questionId, request as AnswerRequest),
  )
}
