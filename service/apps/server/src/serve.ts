/**
 * 서버 띄우기 — 127.0.0.1 에만 묶습니다. 기본 포트 5273.
 * 시험은 이 파일을 쓰지 않고 buildApp + inject 로 합니다(포트를 열지 않습니다).
 */
import type { FastifyInstance } from 'fastify'
import { buildApp, type BuildAppOptions } from './app.ts'
import { createEmbedResumer } from './embedding/resume.ts'
import { DEFAULT_HOST, DEFAULT_PORT, type Services } from './main.ts'

export interface ServeOptions extends BuildAppOptions {
  port?: number
}

export interface RunningServer {
  app: FastifyInstance
  /** 예: http://127.0.0.1:5273 */
  url: string
  port: number
  close(): Promise<void>
}

export async function serve(services: Services, options: ServeOptions = {}): Promise<RunningServer> {
  const port = options.port ?? DEFAULT_PORT
  const app = await buildApp(services, { ...options, port })
  // 남은 벡터 계산은 서버가 떠 있는 동안 저절로 이어 합니다(명령줄은 하지 않습니다).
  const resumer = createEmbedResumer(services)
  app.addHook('onClose', () => resumer.stop())
  // 묶는 주소는 고정입니다. 바깥에서 들어오는 연결을 받지 않습니다.
  await app.listen({ host: DEFAULT_HOST, port })
  resumer.start()
  // 포트를 0 으로 주면 운영체제가 빈 포트를 고릅니다(시험용). 실제로 묶인 포트를 읽습니다.
  const address = app.server.address()
  const boundPort = typeof address === 'object' && address !== null ? address.port : port
  return {
    app,
    url: `http://${DEFAULT_HOST}:${boundPort}`,
    port: boundPort,
    close: () => app.close(),
  }
}
