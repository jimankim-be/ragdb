import { QueryClient } from '@tanstack/react-query'

/** 조회 설정. 실패한 요청을 스스로 다시 보내지 않는다(오류를 바로 보인다) */
export function createRealQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: false },
      mutations: { retry: false },
    },
  })
}
