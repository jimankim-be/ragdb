import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { server } from '@/test/server'
import { inProject, installProjectHeader, setActiveProject } from '../api/classify'
import { apiAt } from '../test/render'

/**
 * inProject — 요청 하나의 프로젝트 범위. 전역 값을 동기 구간에서만 덮어쓰는 약속을 못 박는다.
 * @/api/client 가 await 뒤에 fetch 를 부르게 바뀌면 이 시험이 먼저 깨진다.
 */
describe('inProject', () => {
  const seen: Array<{ path: string; project: string | null }> = []

  beforeEach(() => {
    installProjectHeader()
    seen.length = 0
    server.use(
      http.get(apiAt('/v1/echo/:name'), ({ request, params }) => {
        seen.push({ path: String(params.name), project: request.headers.get('x-project') })
        return HttpResponse.json({ ok: true })
      }),
    )
  })

  afterEach(() => {
    setActiveProject(null)
  })

  it('기본 프로젝트 범위로 보낸 요청에는 X-Project 가 없고, 바로 이어 보낸 보통 요청에는 고른 프로젝트가 실린다', async () => {
    setActiveProject('prj_a')
    const scoped = inProject(null, () => api.get('/v1/echo/scoped'))
    const plain = api.get('/v1/echo/plain')
    await Promise.all([scoped, plain])
    expect(seen.find((one) => one.path === 'scoped')?.project).toBeNull()
    expect(seen.find((one) => one.path === 'plain')?.project).toBe('prj_a')
  })

  it('다른 프로젝트 범위로 보내면 그 프로젝트가 실린다(고른 것이 없어도)', async () => {
    await inProject('prj_b', () => api.get('/v1/echo/b'))
    await api.get('/v1/echo/after')
    expect(seen).toEqual([
      { path: 'b', project: 'prj_b' },
      { path: 'after', project: null },
    ])
  })

  it('둘을 함께 보내도 서로 섞이지 않는다', async () => {
    setActiveProject('prj_a')
    await Promise.all([
      inProject('prj_b', () => api.get('/v1/echo/one')),
      inProject(null, () => api.get('/v1/echo/two')),
      inProject('prj_c', () => api.get('/v1/echo/three')),
      api.get('/v1/echo/four'),
    ])
    const of = (path: string) => seen.find((one) => one.path === path)?.project
    expect(of('one')).toBe('prj_b')
    expect(of('two')).toBeNull()
    expect(of('three')).toBe('prj_c')
    expect(of('four')).toBe('prj_a')
  })

  it('보내는 함수가 던져도 덮어쓴 값이 되돌아간다', async () => {
    setActiveProject('prj_a')
    expect(() =>
      inProject('prj_b', () => {
        throw new Error('보내지 못함')
      }),
    ).toThrow('보내지 못함')
    await api.get('/v1/echo/after-throw')
    expect(seen).toEqual([{ path: 'after-throw', project: 'prj_a' }])
  })

  it('한 번 감싼 안에서 차례로 보낸 둘째 요청에는 닿지 않는다(요청마다 감싸야 한다)', async () => {
    setActiveProject('prj_a')
    await inProject('prj_b', async () => {
      await api.get('/v1/echo/first')
      await api.get('/v1/echo/second')
    })
    expect(seen).toEqual([
      { path: 'first', project: 'prj_b' },
      { path: 'second', project: 'prj_a' },
    ])
  })
})
