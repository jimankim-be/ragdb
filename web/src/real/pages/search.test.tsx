import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { ITEM_ID, itemDetail, searchResult, sourceList, status } from '../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'

function searchHandlers(urls: URL[], answer: (url: URL) => Response = () => HttpResponse.json(searchResult())) {
  return [
    getJson('/v1/status', status()),
    getJson('/sources', sourceList()),
    http.get(apiAt('/v1/search'), ({ request }) => {
      const url = new URL(request.url)
      urls.push(url)
      return answer(url)
    }),
  ]
}

describe('찾기', () => {
  it('낱말이 비었으면 요청하지 않고 안내만 보인다', async () => {
    const urls: URL[] = []
    renderRealApp('/search', searchHandlers(urls))
    const view = await page.findByTestId('real-search')
    expect(within(view).getByTestId('search-idle')).toBeInTheDocument()
    // 뜻으로 찾기가 꺼져 있으면(상태를 받지 못한 것도 꺼짐으로 본다) 방식 고르기를 그리지 않고 켜는 곳만 알린다.
    expect(view).toHaveTextContent('뜻이 가까운 글까지 찾으려면 뜻으로 찾기를 켜세요')
    expect(within(view).queryByTestId('search-modes')).toBeNull()
    expect(view).toHaveTextContent('비밀 값으로 의심되는 자료는 결과에 나오지 않습니다.')
    fireEvent.change(within(view).getByRole('textbox', { name: '찾을 낱말' }), { target: { value: '   ' } })
    fireEvent.click(within(view).getByRole('button', { name: '찾기' }))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(urls).toHaveLength(0)
  })

  it('맞은 자리를 mark 로 감싸고, 줄 번호와 그 줄로 가는 링크를 보인다', async () => {
    const urls: URL[] = []
    renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, searchHandlers(urls))
    const view = await page.findByTestId('real-search')
    expect(await within(view).findByTestId('search-total')).toHaveTextContent("'연체료' — 6건")
    expect(urls[0]?.searchParams.get('q')).toBe('연체료')
    expect(urls[0]?.searchParams.get('limit')).toBe('20')
    expect(urls[0]?.searchParams.get('offset')).toBe('0')

    const rows = within(view).getByTestId('search-rows')
    const marks = rows.querySelectorAll('mark')
    expect(marks).toHaveLength(2)
    marks.forEach((mark) => expect(mark).toHaveTextContent('연체료'))
    expect(rows).toHaveTextContent('1번째 줄# 연체료 규정')
    expect(rows).toHaveTextContent('3번째 줄반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.')
    expect(within(rows).getByRole('link', { name: '연체료 규정.docx' })).toHaveAttribute(
      'href',
      `/organize/items/${ITEM_ID}`,
    )
    expect(within(rows).getByRole('link', { name: /3번째 줄/ })).toHaveAttribute(
      'href',
      `/organize/items/${ITEM_ID}?line=3`,
    )
    await waitFor(() => expect(rows).toHaveTextContent('library-docs › 규정/연체료 규정.docx'))
    expect(rows).toHaveTextContent('워드 문서')
    // 점수는 보이지 않는다.
    expect(view).not.toHaveTextContent('0.000002')
  })

  it('발췌를 누르면 자료 상세의 그 줄로 간다', async () => {
    const { router } = renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, [
      ...searchHandlers([]),
      getJson(`/items/${ITEM_ID}`, itemDetail()),
    ])
    fireEvent.click(await page.findByRole('link', { name: /3번째 줄/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/organize/items/${ITEM_ID}`))
    expect(router.state.location.search).toBe('?line=3')
    const lines = await page.findByTestId('item-lines')
    const hit = lines.querySelector('[data-marked="true"]')
    expect(hit).toHaveAttribute('data-line', '3')
    expect(hit).toHaveTextContent('반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.')
  })

  it('자료의 글은 글자 그대로 그린다(HTML 로 풀지 않는다)', async () => {
    const nasty = searchResult({
      rows: [
        {
          ...searchResult().rows[0]!,
          title: '<b>굵게</b>',
          snippets: [{ text: '<img src=x onerror=alert(1)> 연체료', matches: [[29, 32]], start: 0, line: 1 }],
        },
      ],
    })
    renderRealApp('/search?q=x', searchHandlers([], () => HttpResponse.json(nasty)))
    const rows = await page.findByTestId('search-rows')
    expect(rows.querySelector('img')).toBeNull()
    expect(rows.querySelector('b')).toBeNull()
    expect(rows).toHaveTextContent('<img src=x onerror=alert(1)> 연체료')
    expect(rows.querySelector('mark')).toHaveTextContent('연체료')
  })

  it('겹치거나 범위를 벗어난 맞은 자리는 건너뛴다', async () => {
    const odd = searchResult({
      rows: [
        {
          ...searchResult().rows[0]!,
          snippets: [{ text: '가나다라마', matches: [[1, 3], [2, 4], [4, 99], [-1, 2]] as [number, number][], start: 0, line: 2 }],
        },
      ],
    })
    renderRealApp('/search?q=x', searchHandlers([], () => HttpResponse.json(odd)))
    const rows = await page.findByTestId('search-rows')
    const marks = rows.querySelectorAll('mark')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toHaveTextContent('나다')
    expect(rows).toHaveTextContent('가나다라마')
  })

  it('제목·경로만 맞은 줄은 그렇게 적는다', async () => {
    const titleOnly = searchResult({ total: 1, rows: [{ ...searchResult().rows[0]!, snippets: [] }] })
    renderRealApp('/search?q=x', searchHandlers([], () => HttpResponse.json(titleOnly)))
    expect(await page.findByTestId('search-rows')).toHaveTextContent('제목이나 경로에서 맞았습니다.')
  })

  it('쪽을 넘기면 offset 이 20씩 늘고, 마지막 쪽에서는 다음이 눌리지 않는다', async () => {
    const urls: URL[] = []
    const { router } = renderRealApp(
      '/search?q=x',
      searchHandlers(urls, (url) =>
        HttpResponse.json(searchResult({ q: 'x', total: 21, offset: Number(url.searchParams.get('offset')) })),
      ),
    )
    const pager = await page.findByTestId('search-pager')
    expect(within(pager).getByRole('button', { name: '이전' })).toBeDisabled()
    fireEvent.click(within(pager).getByRole('button', { name: '다음' }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('offset')).toBe('20'))
    expect(router.state.location.search).toBe('?q=x&page=2')
    await waitFor(() => expect(page.getByTestId('search-pager')).toHaveTextContent('2 / 2쪽'))
    expect(within(page.getByTestId('search-pager')).getByRole('button', { name: '다음' })).toBeDisabled()
    expect(within(page.getByTestId('search-pager')).getByRole('button', { name: '이전' })).toBeEnabled()
  })

  it('찾은 것이 없으면 없다고 알리고, 400 은 서버의 문장을 그대로 보인다', async () => {
    const first = renderRealApp(
      '/search?q=없는말',
      searchHandlers([], () => HttpResponse.json(searchResult({ q: '없는말', total: 0, rows: [] }))),
    )
    expect(await page.findByTestId('search-empty')).toHaveTextContent("'없는말'(으)로 찾은 것이 없습니다.")
    first.unmount()

    const message = '검색 조건의 값이 올바르지 않습니다: q: 200자 이하여야 합니다'
    renderRealApp('/search?q=x', searchHandlers([], () => fail(400, message)))
    const view = await page.findByTestId('real-search')
    expect(await within(view).findByRole('alert')).toHaveTextContent(message)
    expect(within(view).queryByTestId('search-total')).not.toBeInTheDocument()
  })

  it('위쪽 띠의 찾기 입력에서 Enter 를 누르면 찾기 화면으로 간다', async () => {
    const urls: URL[] = []
    const { router } = renderRealApp('/ingest/sources', searchHandlers(urls))
    const bar = await page.findByTestId('real-top-bar')
    const input = within(bar).getByRole('textbox', { name: '본문에서 찾기' })
    expect(input).toHaveAttribute('placeholder', '본문의 낱말로 찾기')
    fireEvent.change(input, { target: { value: ' 연체료 ' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'))
    expect(new URLSearchParams(router.state.location.search).get('q')).toBe('연체료')
    expect(await page.findByTestId('search-total')).toBeInTheDocument()
    expect(within(page.getByTestId('real-search')).getByRole('textbox', { name: '찾을 낱말' })).toHaveValue('연체료')
    expect(urls.at(-1)?.searchParams.get('q')).toBe('연체료')
  })
})
