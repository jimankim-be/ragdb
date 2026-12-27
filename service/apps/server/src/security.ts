/**
 * 로컬 서버의 안전 장치.
 *
 * 서버는 127.0.0.1 에만 묶입니다(serve.ts). 그래도 같은 PC 의 브라우저가 다른 사이트를 열어 둔 채로
 * 이 서버에 요청을 보낼 수 있으므로, 요청마다 아래를 봅니다. 로그인은 없습니다.
 *
 *   1. Host 머리글      이름이 127.0.0.1 또는 localhost 여야 합니다. 서버가 묶인 포트를 알면(듣고 있으면 실제 포트) 포트도 같아야 합니다.
 *                       다른 이름으로 이 주소를 가리키게 만든 요청(DNS 바꿔치기)을 막습니다.                → 403
 *   2. Origin 머리글    있으면 이 서버 자신(http://<Host>)이거나 허용한 출처(allowedOrigins)여야 합니다.
 *                       다른 사이트의 화면이 보낸 요청을 막습니다. 없는 요청(명령줄, 같은 출처의 GET)은 받습니다. → 403
 *                       Origin 이 없어도 브라우저가 '다른 사이트에서 옴'(Sec-Fetch-Site: cross-site)이라고 알리면 막습니다.
 *   3. 쓰기 요청의 본문  POST·PUT·PATCH·DELETE 에 본문이 있으면 Content-Type 이 application/json 이어야 합니다.
 *                       (다른 사이트의 양식이 사전 확인 없이 보낼 수 있는 형식 — text/plain, 양식 — 을 받지 않습니다) → 400
 *
 * 거절도 application/json 과 { message } 로 냅니다.
 * 허용한 출처에는 CORS 머리글을 붙이고 사전 확인(OPTIONS) 요청에 답합니다. 허용한 출처가 없으면 CORS 머리글을 내지 않습니다.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { RagdbError } from '@ragdb/core'
import type { BuildAppOptions } from './app.ts'
import type { Services } from './main.ts'

/** 받는 Host 이름. 서버가 127.0.0.1 에만 묶이므로 IPv6 주소([::1])로는 닿지 않습니다 */
export const ALLOWED_HOST_NAMES: readonly string[] = ['127.0.0.1', 'localhost']

const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
const CORS_HEADERS = 'Content-Type, Accept, X-Workspace, X-Project'

export interface HostParts {
  name: string
  /** 포트가 적혀 있지 않으면 null */
  port: number | null
}

/** Host 머리글을 이름과 포트로 나눕니다. 모양이 틀리면 null */
export function parseHost(value: string | undefined): HostParts | null {
  if (value === undefined) return null
  const text = value.trim().toLowerCase()
  const match = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(text)
  if (match === null) return null
  const port = match[2] === undefined ? null : Number(match[2])
  if (port !== null && (port < 1 || port > 65535)) return null
  return { name: match[1] as string, port }
}

/** Host 가 이 서버를 가리키는지. boundPort 가 양수면 포트도 같아야 합니다 */
export function isAllowedHost(value: string | undefined, boundPort: number | undefined): boolean {
  const host = parseHost(value)
  if (host === null || !ALLOWED_HOST_NAMES.includes(host.name)) return false
  if (boundPort === undefined || boundPort <= 0) return true
  // 포트를 적지 않은 Host 는 http 의 기본 포트(80)입니다.
  return (host.port ?? 80) === boundPort
}

/** 출처 글자를 비교할 수 있게 고릅니다(소문자, 끝의 `/` 없음). 출처 모양이 아니면 null */
export function normalizeOrigin(value: string): string | null {
  const text = value.trim().toLowerCase().replace(/\/+$/, '')
  return /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(text) || /^https?:\/\/\[[0-9a-f:]+\](:\d{1,5})?$/.test(text) ? text : null
}

function reject(reply: FastifyReply, status: 400 | 403, message: string): FastifyReply {
  return reply.code(status).type('application/json; charset=utf-8').send({ message })
}

function hasBody(request: FastifyRequest): boolean {
  if (request.headers['transfer-encoding'] !== undefined) return true
  const length = request.headers['content-length']
  return length !== undefined && Number(length) > 0
}

function isJsonContentType(value: string | undefined): boolean {
  if (value === undefined) return false
  const type = (value.split(';')[0] ?? '').trim().toLowerCase()
  return type === 'application/json'
}

/** JSON 본문에 넣을 수 없는 이름(원형을 건드리는 이름) */
function reviver(key: string, value: unknown): unknown {
  if (key === '__proto__') throw new SyntaxError('__proto__')
  return value
}

export async function registerSecurity(app: FastifyInstance, _services: Services, options: BuildAppOptions): Promise<void> {
  const allowedOrigins = new Set<string>()
  for (const origin of options.allowedOrigins ?? []) {
    const normalized = normalizeOrigin(origin)
    // 모양이 틀린 출처는 조용히 넘기지 않고 켤 때 알립니다(오타로 검사가 풀리거나 막히지 않게).
    if (normalized === null) throw new RagdbError('invalid_input', `허용할 출처의 모양이 올바르지 않습니다(예: http://localhost:5174): ${origin}`)
    allowedOrigins.add(normalized)
  }
  // 묶인 포트: 실제로 듣고 있으면 그 포트(포트를 0 으로 주어 운영체제가 고른 경우 포함), 아니면 알려 준 포트.
  // 듣지 않는 앱(시험의 inject)에 포트를 알려 주지 않았으면 이름만 봅니다.
  const boundPortOf = (): number | undefined => {
    const address = app.server.address()
    if (typeof address === 'object' && address !== null && address.port > 0) return address.port
    return options.port
  }

  // 본문은 JSON 만 받습니다. fastify 가 기본으로 받는 text/plain 을 뺍니다.
  app.removeContentTypeParser('text/plain')
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8')
    if (text.trim() === '') {
      done(null, undefined)
      return
    }
    try {
      done(null, JSON.parse(text, reviver))
    } catch {
      done(new RagdbError('invalid_input', '요청 본문이 올바른 JSON 이 아닙니다.'))
    }
  })

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('X-Content-Type-Options', 'nosniff')

    // 1. Host
    if (!isAllowedHost(request.headers.host, boundPortOf())) {
      return reject(reply, 403, '이 서버는 이 PC 안에서 127.0.0.1 또는 localhost 주소로만 받습니다(Host 머리글이 다릅니다).')
    }

    // 2. Origin
    const rawOrigin = request.headers.origin
    let corsOrigin: string | null = null
    if (rawOrigin !== undefined) {
      const origin = normalizeOrigin(rawOrigin)
      const self = `http://${(request.headers.host as string).trim().toLowerCase()}`
      if (origin === null || (origin !== self && !allowedOrigins.has(origin))) {
        return reject(reply, 403, '허용하지 않은 출처에서 온 요청입니다(Origin 머리글).')
      }
      if (origin !== self) corsOrigin = rawOrigin.trim()
    } else if (request.headers['sec-fetch-site'] === 'cross-site') {
      return reject(reply, 403, '다른 사이트에서 온 요청입니다(Sec-Fetch-Site 머리글).')
    }

    if (corsOrigin !== null) {
      void reply.header('Access-Control-Allow-Origin', corsOrigin).header('Vary', 'Origin')
      // 사전 확인 요청에는 여기서 답합니다(쿠키나 인증 머리글을 쓰지 않으므로 Allow-Credentials 는 내지 않습니다).
      if (request.method === 'OPTIONS' && request.headers['access-control-request-method'] !== undefined) {
        return reply
          .header('Access-Control-Allow-Methods', CORS_METHODS)
          .header('Access-Control-Allow-Headers', CORS_HEADERS)
          .header('Access-Control-Max-Age', '600')
          .code(200)
          .type('application/json; charset=utf-8')
          .send({ ok: true })
      }
    }

    // 3. 쓰기 요청의 본문은 JSON 만
    if (WRITE_METHODS.has(request.method) && hasBody(request) && !isJsonContentType(request.headers['content-type'])) {
      return reject(reply, 400, '쓰기 요청의 본문은 JSON 만 받습니다(Content-Type: application/json).')
    }
    return undefined
  })
}
