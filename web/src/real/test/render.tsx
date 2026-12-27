import { render } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { server } from '@/test/server'
import type { Polling } from '../constants'
import { RealProviders } from '../providers'
import { createRealQueryClient } from '../query-client'
import { realRoutes } from '../routes'
import { batchList, home, sourceList, status } from './fixtures'

/** 시험에서는 다시 묻는 간격을 줄인다 */
export const FAST_POLLING: Polling = { statusMinMs: 20, statusMaxMs: 40, idleMs: 60, batchMs: 40 }

/** 주소 앞의 '*' 는 어떤 서버 주소에도 맞는다는 뜻이다 */
export function apiAt(path: string): string {
  return `*/api${path}`
}

/** JSON 응답을 주는 GET 처리기 */
export function getJson(path: string, body: unknown): RequestHandler {
  return http.get(apiAt(path), () => HttpResponse.json(body as Record<string, unknown>))
}

/** 서버의 실패 응답({ message }) */
export function fail(status: number, message: string) {
  return HttpResponse.json({ message }, { status })
}

/** 틀이 늘 부르는 요청의 기본 응답(돌고 있는 묶음 없음) */
export function quietServer(): RequestHandler[] {
  return [getJson('/v1/status', status())]
}

/** 화면이 흔히 부르는 조회의 본보기 응답 */
export function basics(): RequestHandler[] {
  return [
    ...quietServer(),
    getJson('/home', home()),
    getJson('/sources', sourceList()),
    getJson('/batches', batchList()),
  ]
}

/**
 * 앱 전체(틀 + 화면)를 주어진 주소에서 그린다.
 *
 * 그리기 전에 '시험이 응답을 주지 않은 요청은 500' 막이를 먼저 깔고, 시험이 준 처리기를 그 위에 얹는다
 * (MSW 는 나중에 얹은 것이 먼저 답한다). 응답을 주는 것을 잊은 요청이 어느 주소인지 화면의 오류로 드러난다.
 * 되돌리기는 src/test/setup.ts 의 server.resetHandlers() 가 한다.
 *
 * RouterProvider 는 'react-router' 에서 가져온다('react-router/dom' 의 것을 쓰면 시험에서 라우터 문맥이 갈린다).
 */
export function renderRealApp(path = '/', handlers: RequestHandler[] = quietServer(), polling: Polling = FAST_POLLING) {
  server.use(
    http.all(apiAt('/*'), ({ request }) =>
      HttpResponse.json(
        { message: `시험이 응답을 주지 않은 요청입니다: ${request.method} ${new URL(request.url).pathname}` },
        { status: 500 },
      ),
    ),
  )
  if (handlers.length > 0) server.use(...handlers)

  const router = createMemoryRouter(realRoutes, { initialEntries: [path] })
  const queryClient = createRealQueryClient()
  const view = render(
    <RealProviders client={queryClient} polling={polling}>
      <RouterProvider router={router} />
    </RealProviders>,
  )
  return { ...view, router, queryClient }
}
