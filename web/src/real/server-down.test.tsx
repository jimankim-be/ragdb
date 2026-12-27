import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import { isServerDown, realErrorText } from './api/errors'
import { home, status } from './test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from './test/render'

/** 서버에 닿지 못하는 세 경우 */
const DOWN: Array<{ name: string; handler: RequestHandler; notJson: boolean }> = [
  {
    name: '프록시가 내는 본문 없는 502',
    handler: http.all(apiAt('/*'), () => new HttpResponse(null, { status: 502, headers: { 'Content-Type': 'text/plain' } })),
    notJson: false,
  },
  {
    name: 'fetch 자체가 실패',
    handler: http.all(apiAt('/*'), () => HttpResponse.error()),
    notJson: false,
  },
  {
    name: 'JSON 이 아닌 200 응답(개발 서버의 index.html)',
    handler: http.all(apiAt('/*'), () => HttpResponse.html('<!doctype html><title>화면</title>')),
    notJson: true,
  },
]

function expectNoDeveloperWords() {
  const text = document.body.textContent ?? ''
  expect(text).not.toContain('가짜 서버')
  expect(text).not.toContain('VITE_USE_MOCKS')
}

describe('서버에 닿지 못할 때', () => {
  it.each(DOWN)('$name: 띠를 보이고 홈에 0 을 값처럼 보이지 않는다', async ({ handler, notJson }) => {
    renderRealApp('/', [handler])
    const notice = await page.findByTestId('server-down')
    expect(notice).toHaveTextContent('이 PC의 서버에 닿지 못했습니다.')
    expect(notice).toHaveTextContent('npm run serve:web')
    if (notJson) expect(notice).toHaveTextContent('화면을 npm run dev:real 로 띄웠는지 확인해 주세요.')
    else expect(notice).not.toHaveTextContent('npm run dev:real')

    expect(page.getByTestId('real-connection')).toHaveTextContent('서버에 닿지 못했습니다')
    const view = await page.findByTestId('real-home')
    expect(await within(view).findByRole('alert')).toHaveTextContent('이 PC의 서버에 닿지 못했습니다.')
    expect(within(view).queryByTestId('home-raw-total')).not.toBeInTheDocument()
    expect(view.textContent ?? '').not.toMatch(/\d+건/)
    expect(page.getByTestId('real-top-status')).toBeEmptyDOMElement()
    expectNoDeveloperWords()
  })

  it.each(DOWN)('$name: 자료 목록·수집 경로·찾기도 빈 목록 대신 오류를 보인다', async ({ handler }) => {
    const items = renderRealApp('/organize/items', [handler])
    const list = await page.findByTestId('real-items')
    expect(await within(list).findByRole('alert')).toBeInTheDocument()
    expect(within(list).queryByTestId('items-empty')).not.toBeInTheDocument()
    expect(within(list).queryByTestId('items-total')).not.toBeInTheDocument()
    expectNoDeveloperWords()
    items.unmount()

    const sources = renderRealApp('/ingest/sources', [handler])
    const view = await page.findByTestId('real-sources')
    expect(await within(view).findByRole('alert')).toBeInTheDocument()
    expect(view).not.toHaveTextContent('아직 등록된 수집 경로가 없습니다.')
    expectNoDeveloperWords()
    sources.unmount()

    renderRealApp('/search?q=x', [handler])
    const search = await page.findByTestId('real-search')
    expect(await within(search).findByRole('alert')).toBeInTheDocument()
    expect(within(search).queryByTestId('search-empty')).not.toBeInTheDocument()
    expectNoDeveloperWords()
  })

  it('앞서 받아 둔 값이 있어도 서버가 꺼지면 연결됨 표시를 내리고 띠를 보인다', async () => {
    let up = true
    renderRealApp('/', [
      http.get(apiAt('/v1/status'), () =>
        up ? HttpResponse.json(status()) : new HttpResponse(null, { status: 502 }),
      ),
      getJson('/home', home()),
    ])
    await waitFor(() => expect(page.getByTestId('real-connection')).toHaveTextContent('이 PC의 서버에 연결됨'))
    expect(page.queryByTestId('server-down')).not.toBeInTheDocument()

    up = false
    expect(await page.findByTestId('server-down')).toBeInTheDocument()
    expect(page.getByTestId('real-connection')).toHaveTextContent('서버에 닿지 못했습니다')

    // 다시 띄우면 돌아온다.
    up = true
    await waitFor(() => expect(page.queryByTestId('server-down')).not.toBeInTheDocument())
    expect(page.getByTestId('real-connection')).toHaveTextContent('이 PC의 서버에 연결됨')
  })

  it('서버가 요청을 거절(403)한 것은 닿지 못한 것과 다르게 알린다', async () => {
    renderRealApp('/', [http.all(apiAt('/*'), () => fail(403, '허용하지 않은 출처입니다'))])
    await waitFor(() => expect(page.getByTestId('real-connection')).toHaveTextContent('서버가 요청을 받지 않았습니다'))
    expect(page.queryByTestId('server-down')).not.toBeInTheDocument()
    const alert = await within(await page.findByTestId('real-home')).findByRole('alert')
    expect(alert).toHaveTextContent('허용하지 않은 출처입니다')
    expect(alert).toHaveTextContent('npm run serve:web')
  })
})

describe('isServerDown · realErrorText', () => {
  it('서버 자신이 낸 500({ message })은 닿지 못한 것이 아니다', () => {
    const own = new ApiError(500, 'u', '요청이 실패했습니다', 'git 을 쓸 수 없습니다')
    expect(isServerDown(own)).toBe(false)
    expect(realErrorText(own)).toBe('git 을 쓸 수 없습니다')
  })

  it('본문 없는 502, fetch 실패, JSON 이 아닌 200 은 닿지 못한 것이다', () => {
    expect(isServerDown(new ApiError(502, 'u', 'x'))).toBe(true)
    expect(isServerDown(new TypeError('Failed to fetch'))).toBe(true)
    const notJson = new ApiError(200, 'u', 'JSON 이 아닌 응답을 받았습니다. 가짜 서버(VITE_USE_MOCKS)가 꺼져 있는지 확인하세요.')
    expect(isServerDown(notJson)).toBe(true)
    expect(realErrorText(notJson)).not.toContain('가짜 서버')
    expect(realErrorText(notJson)).not.toContain('VITE_USE_MOCKS')
    expect(isServerDown(new ApiError(404, 'u', 'x', '없음'))).toBe(false)
    expect(isServerDown(null)).toBe(false)
  })

  it('까닭 없는 400 대 오류도 개발자용 문장 대신 상태 번호를 적는다', () => {
    expect(realErrorText(new ApiError(404, 'u', '요청이 실패했습니다 (404 GET /x)'))).toBe(
      '요청이 실패했습니다(상태 번호 404).',
    )
  })
})
