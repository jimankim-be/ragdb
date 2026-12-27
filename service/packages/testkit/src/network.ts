/**
 * 네트워크 막기 — '읽는 동안 네트워크 요청이 없다' 시험에 씁니다.
 *
 *     const net = blockNetwork()
 *     try { ...읽기... } finally { net.restore() }
 *     expect(net.attempts).toEqual([])
 *
 * 막는 것: 전역 fetch, http·https 의 request·get, net 소켓의 TCP 연결.
 * 막힌 호출은 예외를 던지고 attempts 에 적힙니다. 같은 프로세스 안에서만 듣습니다(일꾼 스레드는 따로 불러야 합니다).
 */
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'

export interface NetworkBlock {
  /** 막힌 시도(어느 길로, 어디로) */
  attempts: string[]
  restore(): void
}

export class NetworkBlockedError extends Error {
  constructor(what: string) {
    super(`네트워크 요청이 막혀 있습니다: ${what}`)
    this.name = 'NetworkBlockedError'
  }
}

function describe(target: unknown): string {
  if (typeof target === 'string') return target
  if (target instanceof URL) return target.href
  if (typeof target === 'object' && target !== null) {
    const t = target as { url?: string; href?: string; host?: string; hostname?: string; port?: number | string; path?: string }
    return t.url ?? t.href ?? `${t.hostname ?? t.host ?? '?'}:${t.port ?? ''}${t.path ?? ''}`
  }
  return String(target)
}

export function blockNetwork(): NetworkBlock {
  const attempts: string[] = []
  const deny = (via: string, target: unknown): never => {
    const what = `${via} ${describe(target)}`
    attempts.push(what)
    throw new NetworkBlockedError(what)
  }

  const original = {
    fetch: globalThis.fetch,
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
    connect: net.Socket.prototype.connect,
  }

  globalThis.fetch = ((input: unknown) => deny('fetch', input)) as typeof fetch
  http.request = ((target: unknown) => deny('http.request', target)) as typeof http.request
  http.get = ((target: unknown) => deny('http.get', target)) as typeof http.get
  https.request = ((target: unknown) => deny('https.request', target)) as typeof https.request
  https.get = ((target: unknown) => deny('https.get', target)) as typeof https.get
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = args[0]
    // 이름 붙은 파이프(프로세스 사이 통신)는 네트워크가 아니므로 둡니다.
    if (typeof first === 'object' && first !== null && typeof (first as { path?: unknown }).path === 'string') {
      return (original.connect as (...a: unknown[]) => net.Socket).apply(this, args)
    }
    return deny('net.connect', typeof first === 'number' ? { port: first, host: args[1] } : first)
  } as typeof net.Socket.prototype.connect
  syncBuiltinESMExports()

  let restored = false
  return {
    attempts,
    restore(): void {
      if (restored) return
      restored = true
      globalThis.fetch = original.fetch
      http.request = original.httpRequest
      http.get = original.httpGet
      https.request = original.httpsRequest
      https.get = original.httpsGet
      net.Socket.prototype.connect = original.connect
      syncBuiltinESMExports()
    },
  }
}
