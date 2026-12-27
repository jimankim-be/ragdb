import { describe, expect, it } from 'vitest'
import viteConfigSource from '../../vite.config.ts?raw'
import { realServer } from '../../vite.real-server'

/**
 * 실제 모드 화면 개발 서버(5174)의 안전 설정.
 */
describe('실제 모드 개발 서버의 설정', () => {
  it('이 PC(127.0.0.1)의 5174 에만 뜨고, 포트가 차 있으면 다른 포트로 옮겨 가지 않는다', () => {
    const server = realServer({})
    expect(server.host).toBe('127.0.0.1')
    expect(server.port).toBe(5174)
    expect(server.strictPort).toBe(true)
  })

  it('/api 만 이 PC의 서버(127.0.0.1)로 넘긴다. 포트는 RAGDB_API_PORT, 없으면 5273', () => {
    expect(realServer({}).proxy).toEqual({ '/api': { target: 'http://127.0.0.1:5273', changeOrigin: true } })
    expect(realServer({ RAGDB_API_PORT: '5277' }).proxy['/api'].target).toBe('http://127.0.0.1:5277')
    for (const bad of ['', 'abc', '0', '70000', '5273.5', 'evil.example:80']) {
      expect(() => realServer({ RAGDB_API_PORT: bad }), bad).toThrow('RAGDB_API_PORT 의 값이 올바르지 않습니다')
    }
  })

  it('안전 장치를 푸는 칸을 두지 않는다: cors 는 끄고, allowedHosts·머리글 고치기·그 밖의 칸이 없다', () => {
    const server: Record<string, unknown> = { ...realServer({}) }
    expect(server.cors).toBe(false)
    expect(Object.keys(server).sort()).toEqual(['cors', 'host', 'port', 'proxy', 'strictPort'])
    const proxy = realServer({}).proxy
    expect(Object.keys(proxy)).toEqual(['/api'])
    // 프록시에서 Origin·Sec-Fetch-* 를 지우거나 바꾸는 칸(headers, configure, rewrite, bypass)이 없다.
    expect(Object.keys(proxy['/api']).sort()).toEqual(['changeOrigin', 'target'])
  })

  it('vite.config.ts 는 실제 모드에서만 이 설정을 쓰고, server·preview 칸을 따로 적지 않는다', () => {
    expect(viteConfigSource).toContain("...(mode === 'real' ? { server: realServer(process.env) } : {})")
    expect(viteConfigSource.match(/\bserver\s*:/g)).toHaveLength(1)
    for (const word of ['allowedHosts', 'cors', 'host:', 'preview:', '0.0.0.0']) {
      expect(viteConfigSource, word).not.toContain(word)
    }
  })
})
