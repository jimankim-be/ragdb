import { setupServer } from 'msw/node'

/** 시험(vitest)에서 요청을 가로채는 가짜 서버. 처리기는 비어 있고, 응답은 시험마다 server.use(...) 로 준다. */
export const server = setupServer()
