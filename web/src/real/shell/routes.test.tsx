import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { SCREENS } from '@/screens/registry'
import { REAL_REDIRECTS, REAL_SCREENS, notYetMenuItems } from '../screens'
import {
  batch,
  itemDetail,
  itemList,
  preview,
  sourceDetail,
} from '../test/fixtures'
import { apiAt, basics, getJson, renderRealApp } from '../test/render'

function everything() {
  return [
    ...basics(),
    http.get(apiAt('/sources/:sourceId'), () => HttpResponse.json(sourceDetail())),
    http.get(apiAt('/batches/:batchId'), () => HttpResponse.json(batch())),
    http.get(apiAt('/items'), () => HttpResponse.json(itemList())),
    http.get(apiAt('/items/:itemId'), () => HttpResponse.json(itemDetail())),
    http.post(apiAt('/v1/sources/:sourceId/preview'), () => HttpResponse.json(preview)),
  ]
}

/** 개발용 도구와 아직 없는 기능의 배지가 화면에 나오지 않는지 */
function expectOnlyRealFrame() {
  expect(page.queryByTestId('demo-panel-trigger')).not.toBeInTheDocument()
  expect(page.queryByTestId('app-shell')).not.toBeInTheDocument()
  const text = document.body.textContent ?? ''
  expect(text).not.toContain('검토용')
  expect(text).not.toContain('화면 목록')
  expect(text).not.toContain('시연')
  // 질문·전송함 배지(위쪽 띠)
  const bar = page.getByTestId('real-top-bar')
  expect(bar).not.toHaveTextContent('전송함')
  expect(bar).not.toHaveTextContent('질문')
}

describe('화면의 주소', () => {
  const cases = SCREENS.flatMap((screen) => screen.examplePaths.map((path) => ({ id: screen.id, name: screen.name, path })))

  it.each(cases)('$id $path 가 실제 틀에서 그려진다', async ({ id, name, path }) => {
    const { unmount } = renderRealApp(path, everything())
    const main = await page.findByTestId('main')
    await waitFor(() => expect(within(main).getAllByRole('heading', { level: 1 })).toHaveLength(1))
    expect(page.getByTestId('real-top-bar')).toBeInTheDocument()
    expect(page.getByTestId('real-menu')).toBeInTheDocument()
    expect(page.queryByTestId('route-error')).not.toBeInTheDocument()

    if (REAL_SCREENS[id] !== undefined || REAL_REDIRECTS[id] !== undefined) {
      expect(within(main).queryByTestId('not-yet')).not.toBeInTheDocument()
      expect(main.querySelector('[data-testid^="real-"]')).not.toBeNull()
    } else {
      const notYet = within(main).getByTestId('not-yet')
      expect(within(notYet).getByRole('heading', { level: 1 })).toHaveTextContent(name)
    }
    expectOnlyRealFrame()
    unmount()
  })

  it('처음 시작(/start)은 넣기로 넘어간다', async () => {
    const { router } = renderRealApp('/start', basics())
    expect(await page.findByTestId('real-places')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingest/drop')
  })

  it('모르는 주소(/screens 등)는 없는 주소 안내를 보인다', async () => {
    const first = renderRealApp('/screens')
    expect(await page.findByTestId('not-found')).toBeInTheDocument()
    first.unmount()
    renderRealApp('/no/such/place')
    expect(await page.findByTestId('not-found')).toBeInTheDocument()
  })

  it('묶음 화면과 찾기 화면은 등록부에 없는 주소다', async () => {
    const first = renderRealApp('/ingest/batches/bat_x', [...basics(), getJson('/batches/bat_x', batch())])
    expect(await page.findByTestId('real-batch')).toBeInTheDocument()
    first.unmount()
    renderRealApp('/search')
    expect(await page.findByTestId('real-search')).toBeInTheDocument()
  })
})

describe("'아직 없음' 화면", () => {
  it('서버에 없는 기능: 까닭을 알리고 단추·입력 칸을 그리지 않는다', async () => {
    renderRealApp('/portal')
    const notYet = await page.findByTestId('not-yet')
    expect(notYet).toHaveAttribute('data-kind', 'server')
    expect(notYet).toHaveTextContent('아직 서버에 없는 기능입니다.')
    expect(notYet).toHaveTextContent('여기서 할 수 있는 일은 없습니다.')
    expect(within(notYet).queryAllByRole('button')).toHaveLength(0)
    expect(within(notYet).queryAllByRole('textbox')).toHaveLength(0)
    expect(notYet.querySelectorAll('input, select, textarea, button')).toHaveLength(0)
    // 숫자(표본 값)를 하나도 그리지 않는다.
    expect(notYet.textContent ?? '').not.toMatch(/\d/)
  })

  it('서버에 값은 있지만 화면을 만들지 않은 것: 다른 문장을 보인다', async () => {
    renderRealApp('/ingest/raw')
    const notYet = await page.findByTestId('not-yet')
    expect(notYet).toHaveAttribute('data-kind', 'screen')
    expect(notYet).toHaveTextContent('이 화면은 아직 만들지 않았습니다.')
    expect(notYet).toHaveTextContent('서버에는 값이 있지만 보여 줄 화면이 없습니다.')
    expect(notYet.querySelectorAll('input, select, textarea, button')).toHaveLength(0)
  })

  it('등록부의 개발자용 말(화면의 목적·폴더·근거)은 보이지 않는다', async () => {
    renderRealApp('/ingest/raw')
    const notYet = await page.findByTestId('not-yet')
    const screen = SCREENS.find((entry) => entry.path === '/ingest/raw')!
    expect(notYet).not.toHaveTextContent(screen.purpose)
    expect(notYet).not.toHaveTextContent(screen.folder)
  })
})

describe('메뉴와 위쪽 띠', () => {
  it('되는 화면만 위에 있고, 아직 없는 기능은 접힌 묶음에 모여 있다', async () => {
    renderRealApp('/', basics())
    const menu = await page.findByTestId('real-menu')
    for (const label of ['홈', '넣기', '둔 것', '수집 경로', '찾기', '자료 목록']) {
      expect(within(menu).getByRole('link', { name: label })).toBeInTheDocument()
    }
    const expected = notYetMenuItems()
    expect(expected.length).toBeGreaterThan(0)
    const toggle = within(menu).getByRole('button', { name: `아직 없는 기능 (${expected.length})` })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(menu).queryByTestId('real-menu-not-yet')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    const list = within(menu).getByTestId('real-menu-not-yet')
    const links = within(list).getAllByRole('link')
    expect(links).toHaveLength(expected.length)
    for (const link of links) expect(link).toHaveTextContent('아직 없음')
    expect(list).toHaveTextContent('원본 보관소')
    expect(list).toHaveTextContent('자료 지도')
  })

  it('「시작하기」는 홈 바로 다음에 번호 없이 있고, 누르면 틀의 선반이 열린다', async () => {
    const { router } = renderRealApp('/', basics())
    const menu = await page.findByTestId('real-menu')
    const links = within(menu).getAllByRole('link')
    expect(links[0]).toHaveTextContent('홈')
    expect(links[1]?.textContent).toBe('시작하기')
    expect(links[1]?.getAttribute('href')).toBe('/starters')
    // 묶음 이름은 일곱이다(번호가 붙는 다섯 + 번호 없는 「내 PC」 · 기록).
    expect(within(menu).getAllByTestId('real-menu-group').map((group) => group.textContent)).toEqual(['① 넣기', '② 찾기·보기', '③ 정리', '④ RAG 준비', '⑤ 연결·설정', '내 PC', '기록'])
    fireEvent.click(links[1]!)
    expect(await page.findByTestId('real-starters')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/starters')
  })

  it('아직 없는 기능의 메뉴 항목을 누르면 안내 화면이 열린다', async () => {
    renderRealApp('/', basics())
    const menu = await page.findByTestId('real-menu')
    fireEvent.click(within(menu).getByRole('button', { name: /아직 없는 기능/ }))
    fireEvent.click(within(menu).getByRole('link', { name: /설정/ }))
    expect(await page.findByTestId('not-yet')).toHaveTextContent('아직 서버에 없는 기능입니다.')
  })

  it('위쪽 띠: 연결 표시와 LLM·임베딩 상태를 서버 값으로 보이고, 아직 없는 기능의 단추는 없다', async () => {
    renderRealApp('/', basics())
    const bar = await page.findByTestId('real-top-bar')
    await waitFor(() => expect(page.getByTestId('real-connection')).toHaveTextContent('이 PC의 서버에 연결됨'))
    expect(bar).toHaveTextContent('LLM 연결 없음')
    expect(bar).toHaveTextContent('임베딩 없음')
    expect(within(bar).getByRole('textbox', { name: '본문에서 찾기' })).toBeInTheDocument()
    expect(bar).not.toHaveTextContent('새 프로젝트')
    expect(bar).not.toHaveTextContent('질문')
    expect(bar).not.toHaveTextContent('코디네이터')
    // 띠의 단추는 좁은 창의 「메뉴」와 밝기 둘뿐이다.
    expect(within(bar).getAllByRole('button')).toHaveLength(2)
  })

  it('메뉴의 묶음: 넣기 · 찾기 · 정리만 펴 두고, 접힌 묶음의 화면으로 가면 그 묶음을 편다', async () => {
    const { router } = renderRealApp('/', basics())
    const menu = await page.findByTestId('real-menu')
    const open = () => within(menu).getAllByTestId('real-menu-group').filter((group) => group.getAttribute('aria-expanded') === 'true').map((group) => group.textContent)
    expect(open()).toEqual(['① 넣기', '② 찾기·보기', '③ 정리'])
    expect(within(menu).queryByRole('link', { name: '활동 기록' })).not.toBeInTheDocument()
    await act(() => router.navigate('/activity'))
    expect(open()).toEqual(['① 넣기', '② 찾기·보기', '③ 정리', '기록'])
    expect(within(menu).getByRole('link', { name: '활동 기록' })).toHaveAttribute('aria-current', 'page')
    // 지금 화면이 든 묶음도 직접 접을 수 있다.
    fireEvent.click(within(menu).getByRole('button', { name: '기록' }))
    expect(open()).toEqual(['① 넣기', '② 찾기·보기', '③ 정리'])
  })

  it('좁은 창의 「메뉴」 단추는 메뉴를 펴고, Esc 나 화면을 옮기면 접는다', async () => {
    renderRealApp('/', basics())
    const menu = await page.findByTestId('real-menu')
    const button = within(page.getByTestId('real-top-bar')).getByRole('button', { name: '메뉴' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveAttribute('aria-controls', menu.id)
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    fireEvent.click(within(menu).getByRole('link', { name: '자료 목록' }))
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'))
  })

  it('밝기는 처음에 밝게이고, 바꾸면 이 브라우저에 남는다', async () => {
    renderRealApp('/', basics())
    const bar = await page.findByTestId('real-top-bar')
    expect(document.documentElement).not.toHaveClass('dark')
    fireEvent.click(within(bar).getByRole('button', { name: '어두운 화면으로' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('ragdb.real.theme')).toBe('dark')
    fireEvent.click(within(bar).getByRole('button', { name: '밝은 화면으로' }))
    expect(document.documentElement).not.toHaveClass('dark')
    localStorage.removeItem('ragdb.real.theme')
  })
})
