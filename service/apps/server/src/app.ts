/**
 * HTTP 앱 조립 — fastify 를 만들고 안전 장치와 요청을 붙입니다. 포트를 열지 않습니다(여는 것은 serve.ts).
 * 시험은 `app.inject(...)` 로 합니다.
 *
 * 전송 약속(화면 계약): 모든 요청은 /api 아래, 성공은 항상 application/json 본문(204 를 쓰지 않음),
 * 실패는 404·400·409 와 { message }.
 *
 * 요청은 routes/index.ts 의 registerRoutes, 안전 장치(Host·Origin 검사, 쓰기 요청은 JSON 본문만)는
 * security.ts 의 registerSecurity 가 붙입니다.
 */
import fastify, { type FastifyInstance } from 'fastify'
import { httpStatusOf, RagdbError } from '@ragdb/core'
import type { Services } from './main.ts'
import { registerRoutes } from './routes/index.ts'
import { registerSecurity } from './security.ts'
import { registerLock, type LockOptions } from './lock.ts'
import type { DiskOverrides } from './routes/v1/disk.ts'
import { registerStatic } from './static.ts'

export interface BuildAppOptions {
  /** 잠금(lock.ts). 주면 /api 아래의 요청은 쿠키(또는 Bearer 열쇠)가 있어야 합니다. `ragdb serve` 는 늘 줍니다 */
  lock?: LockOptions
  /** 화면 빌드 결과물의 폴더(static.ts). 주면 / 에서 화면을 냅니다 */
  webDir?: string
  /** 요청 기록(fastify 에 든 기록기). 기본은 끔 */
  logger?: boolean
  /** 허용할 화면의 출처(개발 중의 web 개발 서버 등). 기본은 없음 */
  allowedOrigins?: string[]
  /** 서버가 묶일 포트. Host 검사에 씁니다 */
  port?: number
  /** 디스크 정리의 바꿔 끼울 값(시험 · 재기용): 드라이브 목록 · 윗선 · 이 프로그램의 것. 보통은 주지 않습니다 */
  disk?: DiskOverrides
}

export async function buildApp(services: Services, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = fastify({ logger: options.logger === true ? { level: 'info' } : false })

  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).type('application/json').send({ message: `없는 주소입니다: ${request.method} ${request.url.split('?')[0]}` })
  })

  app.setErrorHandler((error: unknown, _request, reply) => {
    if (error instanceof RagdbError) {
      void reply.code(httpStatusOf(error.kind)).send({ message: error.message })
      return
    }
    const status = (error as { statusCode?: number }).statusCode
    const message = error instanceof Error ? error.message : String(error)
    if (typeof status === 'number' && status >= 400 && status < 500) {
      void reply.code(status === 404 || status === 409 ? status : 400).send({ message })
      return
    }
    app.log.error(error)
    void reply.code(500).send({ message: '서버 안에서 오류가 났습니다.' })
  })

  await registerSecurity(app, services, options)
  // 잠금은 Host·Origin 검사 뒤, 요청 처리 앞에 붙습니다.
  await registerLock(app, options.lock)
  await registerRoutes(app, services, options)
  if (options.webDir !== undefined) await registerStatic(app, { dir: options.webDir })
  return app
}
