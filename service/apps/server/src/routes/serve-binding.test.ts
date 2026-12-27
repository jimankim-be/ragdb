/**
 * 서버가 127.0.0.1 에만 묶이는지 — 이 시험만 실제로 포트를 엽니다(운영체제가 고른 빈 포트, 끝나면 닫음).
 * 묶인 주소를 직접 읽고, 실제 연결로 Host 검사가 묶인 포트를 아는지 봅니다.
 */
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTempHome, type TempHome } from '@ragdb/testkit'
import { assembleServices, DEFAULT_HOST, DEFAULT_PORT, type Services } from '../main.ts'
import { serve, type RunningServer } from '../serve.ts'

let temp: TempHome
let services: Services
let running: RunningServer

beforeAll(async () => {
  temp = await createTempHome('ragdb-serve-')
  services = await assembleServices({ home: temp.home, init: true })
  running = await serve(services, { port: 0 })
})

afterAll(async () => {
  await running.close()
  await services.close()
  await temp.cleanup()
})

/** Host 머리글을 마음대로 적어 요청합니다(fetch 는 Host 를 바꿀 수 없습니다) */
function call(path: string, host: string): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: running.port, path, method: 'GET', headers: { host } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('서버 띄우기', () => {
  it('기본 주소는 127.0.0.1, 기본 포트는 5273 입니다', () => {
    expect(DEFAULT_HOST).toBe('127.0.0.1')
    expect(DEFAULT_PORT).toBe(5273)
  })

  it('127.0.0.1 에만 묶입니다(묶인 주소 확인)', () => {
    const address = running.app.server.address() as AddressInfo
    expect(address.address).toBe('127.0.0.1')
    expect(address.family).toBe('IPv4')
    expect(address.port).toBe(running.port)
    expect(running.url).toBe(`http://127.0.0.1:${running.port}`)
    // 묶인 주소는 하나뿐입니다.
    expect(running.app.addresses().map((entry) => (typeof entry === 'string' ? entry : entry.address))).toEqual(['127.0.0.1'])
  })

  it('실제 연결에서도 조회 요청이 JSON 으로 답하고, 틀린 Host 와 다른 포트의 Host 는 거절됩니다', async () => {
    const good = await call('/api/summary', `127.0.0.1:${running.port}`)
    expect(good.status).toBe(200)
    expect(good.type).toContain('application/json')
    expect(JSON.parse(good.body)).toMatchObject({ scene: 'empty', counts: { sources: 0, rawItems: 0 } })

    for (const host of ['library.example', `library.example:${running.port}`, `127.0.0.1:${running.port + 1}`]) {
      const refused = await call('/api/summary', host)
      expect(refused.status).toBe(403)
      expect(refused.type).toContain('application/json')
      expect(Object.keys(JSON.parse(refused.body) as object)).toEqual(['message'])
    }
  })
})
