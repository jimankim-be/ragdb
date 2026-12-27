import { QueryClient } from '@tanstack/react-query'

/**
 * 받아 둔 조회를 모두 다시 받는다 — 상태를 바꾸는 요청이 성공했을 때 쓴다.
 *
 * invalidateQueries() 만 부르면 안 된다. **처음 받는 중인 조회**(아직 받은 값이 없는 조회)는 다시 받지 않고
 * 가던 요청을 그대로 기다리는데(@tanstack/query-core 의 Query.fetch: "이미 값이 있을 때만 가던 요청을 취소한다"),
 * 그 요청은 바뀌기 전의 상태로 만든 응답을 들고 온다. 화면을 열자마자 무언가를 바꾸면 바꾸기 전의 숫자가 그대로 남는다.
 * 그래서 가던 요청을 먼저 취소하고 나서 다시 받게 한다.
 */
export async function refetchEverything(client: QueryClient): Promise<void> {
  await client.cancelQueries()
  await client.invalidateQueries()
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: false,
      },
    },
  })
}
