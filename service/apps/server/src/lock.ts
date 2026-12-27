/**
 * 로컬 서버 잠금 — 이 PC의 다른 프로그램이 서버를 함부로 부르지 못하게 합니다.
 *
 *   열쇠      처음 띄울 때 무작위로 만들어 데이터 폴더의 `access-key` 파일에 둡니다(장부에는 넣지 않습니다).
 *             다음에 띄울 때는 그 파일의 것을 그대로 씁니다. 파일을 지우면 새 열쇠가 생기고 앞의 쿠키는 못 쓰게 됩니다.
 *   여는 법   `ragdb serve` 가 적어 주는 주소 `…/api/v1/unlock?key=<열쇠>` 를 브라우저로 한 번 엽니다.
 *             열쇠가 맞으면 쿠키를 심고 `/` 로 넘깁니다. 화면에서 열쇠를 붙여 넣어도 됩니다(POST /api/v1/unlock).
 *   그 뒤     `/api/` 아래의 모든 요청은 쿠키가 있어야 합니다. 없으면 401 과 { message }.
 *             명령줄·시험처럼 쿠키를 못 쓰는 쪽은 `Authorization: Bearer <열쇠>` 를 보냅니다.
 *
 * 쿠키의 값은 열쇠 자체가 아니라 열쇠로 만든 값(HMAC)입니다. HttpOnly · SameSite=Strict 로 심습니다.
 * 쿠키는 포트를 가리지 않으므로(127.0.0.1 의 모든 포트가 함께 씀) 화면 개발 서버(5174, /api 를 넘겨 줌)에서도 같은 쿠키로 됩니다.
 * 그래서 같은 PC의 다른 포트에 뜬 화면이 쿠키를 실어 부르는 것은 security.ts 의 Origin 검사가 막습니다 — 두 검사는 함께 있어야 합니다.
 *
 * 잠금은 `buildApp(…, { lock: { key } })` 로 켭니다. `ragdb serve` 는 늘 켭니다(끄는 선택은 없습니다).
 * 포트를 열지 않는 시험(inject)은 주지 않으면 잠금 없이 돕니다.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { DataHome } from '@ragdb/core'

export const ACCESS_KEY_FILE = 'access-key'
export const UNLOCK_PATH = '/api/v1/unlock'
export const LOCK_STATE_PATH = '/api/v1/lock'
export const LOCKED_MESSAGE = '잠겨 있습니다. 서버를 띄운 창에 나온 주소(열쇠가 든 주소)로 한 번 열어 주세요.'

const KEY_PATTERN = /^[0-9a-f]{64}$/
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365

export interface LockOptions {
  /** 16진수 64자 */
  key: string
}

export interface AccessKey {
  key: string
  /** 이번에 새로 만들었는지 */
  created: boolean
  path: string
}

/** 데이터 폴더의 열쇠를 읽습니다. 없거나 모양이 틀리면 새로 만듭니다 */
export function loadOrCreateAccessKey(home: DataHome): AccessKey {
  const path = join(home.root, ACCESS_KEY_FILE)
  if (existsSync(path)) {
    const text = readFileSync(path, 'utf8').trim()
    if (KEY_PATTERN.test(text)) return { key: text, created: false, path }
  }
  mkdirSync(home.root, { recursive: true })
  const key = randomBytes(32).toString('hex')
  writeFileSync(path, `${key}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(path, 0o600)
  } catch {
    // Windows 에서는 뜻이 없습니다(파일은 사용자 폴더의 권한을 따릅니다).
  }
  return { key, created: true, path }
}

/** 있는 열쇠를 읽기만 합니다(없으면 null). 시험과 끝단 스크립트가 씁니다 */
export function readAccessKey(home: DataHome): string | null {
  const path = join(home.root, ACCESS_KEY_FILE)
  if (!existsSync(path)) return null
  const text = readFileSync(path, 'utf8').trim()
  return KEY_PATTERN.test(text) ? text : null
}

/** 쿠키에 싣는 값: 열쇠로 만든 값(열쇠 자체가 아님) */
export function sessionTokenOf(key: string): string {
  return createHmac('sha256', Buffer.from(key, 'hex')).update('ragdb-cookie-v1').digest('hex')
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

function cookieValue(header: string | undefined, name: string): string | null {
  if (header === undefined) return null
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at < 0) continue
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

function pathOf(request: FastifyRequest): string {
  return request.url.split('?')[0] ?? request.url
}

export function unlockUrl(base: string, key: string): string {
  return `${base.replace(/\/+$/, '')}${UNLOCK_PATH}?key=${key}`
}

/**
 * 잠금을 붙입니다. registerSecurity 뒤에 부릅니다(Host·Origin 검사가 먼저 돕니다).
 * lock 이 없으면 잠금 없이 상태 요청만 답합니다.
 */
export async function registerLock(app: FastifyInstance, lock: LockOptions | undefined): Promise<void> {
  if (lock === undefined) {
    app.get(LOCK_STATE_PATH, async () => ({ enabled: false, unlocked: true }))
    return
  }
  if (!KEY_PATTERN.test(lock.key)) throw new Error('잠금 열쇠의 모양이 올바르지 않습니다(16진수 64자).')
  const token = sessionTokenOf(lock.key)

  // 쿠키 이름에 포트를 넣습니다 — 같은 PC에 데이터 폴더가 다른 서버를 둘 띄워도 서로의 쿠키를 덮지 않게.
  const cookieName = (): string => {
    const address = app.server.address()
    return typeof address === 'object' && address !== null && address.port > 0 ? `ragdb_access_${address.port}` : 'ragdb_access'
  }
  const setCookie = (reply: FastifyReply): void => {
    void reply.header('Set-Cookie', `${cookieName()}=${token}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict`)
  }
  const isUnlocked = (request: FastifyRequest): boolean => {
    const cookie = cookieValue(request.headers.cookie, cookieName())
    if (cookie !== null && sameText(cookie, token)) return true
    const auth = request.headers.authorization
    if (typeof auth === 'string' && auth.startsWith('Bearer ') && sameText(auth.slice(7).trim(), lock.key)) return true
    return false
  }

  app.addHook('onRequest', async (request, reply) => {
    const path = pathOf(request)
    if (!path.startsWith('/api/') && path !== '/api') return undefined
    if (path === UNLOCK_PATH || path === LOCK_STATE_PATH) return undefined
    if (isUnlocked(request)) return undefined
    return reply.code(401).type('application/json; charset=utf-8').send({ message: LOCKED_MESSAGE })
  })

  app.get(LOCK_STATE_PATH, async (request, reply) => {
    void reply.header('Cache-Control', 'no-store')
    return { enabled: true, unlocked: isUnlocked(request) }
  })

  // 열쇠가 든 주소로 열기: 쿠키를 심고 화면으로 넘깁니다(주소 창과 방문 기록에 열쇠가 남는 시간을 줄입니다).
  app.get(UNLOCK_PATH, async (request, reply) => {
    const key = (request.query as Record<string, unknown> | null)?.key
    void reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    if (typeof key !== 'string' || !sameText(key, lock.key)) {
      return reply.code(401).type('application/json; charset=utf-8').send({ message: '열쇠가 맞지 않습니다. 서버를 띄운 창에 나온 주소를 그대로 열어 주세요.' })
    }
    setCookie(reply)
    return reply.code(302).header('Location', '/').type('application/json; charset=utf-8').send({ ok: true })
  })

  // 화면에서 열쇠를 붙여 넣기
  app.post(UNLOCK_PATH, async (request, reply) => {
    const key = (request.body as Record<string, unknown> | null | undefined)?.key
    void reply.header('Cache-Control', 'no-store')
    if (typeof key !== 'string' || !sameText(key.trim(), lock.key)) {
      return reply.code(401).type('application/json; charset=utf-8').send({ message: '열쇠가 맞지 않습니다.' })
    }
    setCookie(reply)
    return { ok: true }
  })
}
