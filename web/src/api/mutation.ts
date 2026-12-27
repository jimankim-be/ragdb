import { useMutation, useQueryClient } from '@tanstack/react-query'
import { refetchEverything } from '@/app/query-client'

/**
 * 상태를 바꾸는 요청(POST 등)의 훅을 만드는 공용 도우미.
 *
 * 요청이 성공하면 받아 둔 조회를 모두 다시 받는다(refetchEverything — 받는 중이던 요청은 취소하고 다시 받는다). 답 하나가 질문함, 위쪽 띠의 배지,
 * 규칙집, 활동 기록을 한꺼번에 바꾸므로 "무엇이 바뀌었는지"를 훅마다 따지지 않는다.
 *
 * 본보기: src/api/answers.ts 의 useAnswerQuestion.
 */
export function useApiMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await refetchEverything(client)
    },
  })
}
