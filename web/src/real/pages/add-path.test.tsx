import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { SOURCE_ID, batchList, preview, registered, sourceDetail, status } from '../test/fixtures'
import { places } from '../test/survey-fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'

const PATH = 'C:\\sandbox\\library-docs'

/** 등록 요청을 받아 본문을 모으는 처리기 */
function registerHandler(bodies: unknown[], answer: () => Response = () => HttpResponse.json(registered)) {
  return http.post(apiAt('/v1/sources'), async ({ request }) => {
    bodies.push(await request.json())
    return answer()
  })
}

function page3(extra: Parameters<typeof renderRealApp>[1] = []) {
  return renderRealApp('/ingest/drop', [
    getJson('/v1/status', status()),
    getJson('/batches', batchList([])),
    getJson('/v1/places', places),
    getJson(`/sources/${SOURCE_ID}`, sourceDetail()),
    http.post(apiAt('/v1/sources/:sourceId/preview'), () => HttpResponse.json(preview)),
    ...extra,
  ])
}

/** 접힌 '경로를 직접 적기' 상자. jsdom 은 접힌 details 안도 그대로 찾는다 */
async function typePath(value: string) {
  const form = await page.findByTestId('path-box')
  fireEvent.change(within(form).getByTestId('path-input'), { target: { value } })
  return form
}

const PREVIEW = '살펴보지 않고 바로 미리 보기'

describe('넣기 — 경로를 직접 적기(살펴보지 않고 바로 미리 보기)', () => {
  it('경로 칸은 접혀 있고, 찾은 곳 목록보다 뒤에 온다', async () => {
    page3()
    const view = await page.findByTestId('real-places')
    expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('넣기')
    const box = within(view).getByTestId('path-box')
    expect(box.tagName).toBe('DETAILS')
    expect(box).not.toHaveAttribute('open')
    expect(within(box).getByText('경로를 직접 적기')).toBeInTheDocument()
    const list = await within(view).findByTestId('places-list')
    expect(list.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await waitFor(() => expect(view).toHaveTextContent('아직 넣은 것이 없습니다.'))
  })

  it('위치가 비었으면 단추가 눌리지 않는다', async () => {
    const bodies: unknown[] = []
    page3([registerHandler(bodies)])
    const form = await typePath('   ')
    expect(within(form).getByRole('button', { name: PREVIEW, hidden: true })).toBeDisabled()
    await typePath('""')
    expect(within(form).getByRole('button', { name: PREVIEW, hidden: true })).toBeDisabled()
    expect(bodies).toHaveLength(0)
  })

  it('양끝의 따옴표와 공백을 지우고 { path } 만 보낸 뒤 미리 보기 주소로 간다', async () => {
    const bodies: unknown[] = []
    const { router } = page3([registerHandler(bodies)])
    const form = await typePath(`  "${PATH}"  `)
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))

    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/sources/${SOURCE_ID}/preview`))
    expect(bodies).toEqual([{ path: PATH }])
    expect(router.state.location.search).toBe('')
    // 경로는 주소에 넣지 않는다.
    expect(router.state.location.pathname + router.state.location.search).not.toContain('library-docs')
    expect(await page.findByTestId('real-preview')).toBeInTheDocument()
  })

  it('종류와 이름을 고르면 그 칸만 더해진다', async () => {
    const bodies: unknown[] = []
    const { router } = page3([registerHandler(bodies)])
    const form = await typePath(PATH)
    fireEvent.click(within(form).getByRole('radio', { name: 'git 저장소', hidden: true }))
    fireEvent.change(within(form).getByLabelText('이름(선택)'), { target: { value: '  도서관 문서 ' } })
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    await waitFor(() => expect(router.state.location.pathname).toContain('/preview'))
    expect(bodies).toEqual([{ path: PATH, kind: 'git', name: '도서관 문서' }])
  })

  it('파일 하나를 넣었으면 범위를, 이미 등록된 위치면 다시 받기 표시를 주소에 붙인다', async () => {
    const bodies: unknown[] = []
    const { router } = page3([
      registerHandler(bodies, () =>
        HttpResponse.json({ ...registered, created: false, scope: '규정/연체료 규정.docx' }),
      ),
    ])
    const form = await typePath(`${PATH}\\규정\\연체료 규정.docx`)
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    await waitFor(() => expect(router.state.location.pathname).toContain('/preview'))
    const search = new URLSearchParams(router.state.location.search)
    expect(search.get('scope')).toBe('규정/연체료 규정.docx')
    expect(search.get('again')).toBe('1')
    expect(await page.findByTestId('preview-again')).toHaveTextContent('이 수집 경로 전체(안의 저장소 모두)를 훑어')
    expect(page.getByTestId('preview-source')).not.toHaveTextContent('기능은 아직')
  })

  it('네트워크 위치는 요청을 보내지 않고 안내한다', async () => {
    const bodies: unknown[] = []
    page3([registerHandler(bodies)])
    for (const value of ['\\\\server.example\\share\\docs', '//server.example/share']) {
      const form = await typePath(value)
      fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
      const alert = await within(form).findByRole('alert', { hidden: true })
      expect(alert).toHaveTextContent('네트워크 위치(\\\\서버\\공유)는 아직 화면에서 넣을 수 없습니다.')
      expect(alert).toHaveTextContent('이 PC에 연결된 드라이브 안의 폴더 위치를 넣어 주세요.')
    }
    expect(bodies).toHaveLength(0)
  })

  it('드라이브 뿌리를 넣으면 경고 줄을 보이지만 막지는 않는다', async () => {
    page3()
    for (const value of ['C:\\', 'D:', 'e:/']) {
      const form = await typePath(value)
      expect(within(form).getByTestId('drive-root-warning')).toHaveTextContent('드라이브 전체를 훑습니다.')
      expect(within(form).getByRole('button', { name: PREVIEW, hidden: true })).toBeEnabled()
    }
    const form = await typePath(PATH)
    expect(within(form).queryByTestId('drive-root-warning')).not.toBeInTheDocument()
  })

  it('전체 위치가 아닌 값(400): 서버의 문장과 도움말을 보인다', async () => {
    const message = '요청 본문의 값이 올바르지 않습니다: path 는 이 PC 의 절대 경로여야 합니다'
    page3([registerHandler([], () => fail(400, message))])
    const form = await typePath('자료\\문서')
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    const alert = await within(form).findByRole('alert', { hidden: true })
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveTextContent('드라이브 글자부터 적은 전체 위치를 넣어 주세요. 예: D:\\자료\\운영문서')
  })

  it('전체 위치를 넣었는데 400: 권한이라고 단정하지 않고, 까닭은 서버의 문장에 있다고 알린다', async () => {
    const message = `폴더나 파일이 아닙니다: ${PATH}`
    page3([registerHandler([], () => fail(400, message))])
    const form = await typePath(PATH)
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    const alert = await within(form).findByRole('alert', { hidden: true })
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveTextContent('까닭은 위 문장에 있습니다. 위 문장이 읽을 권한 이야기일 때만:')
    expect(alert).not.toHaveTextContent('읽을 권한 문제라면')
    expect(alert).not.toHaveTextContent('드라이브 글자부터')
  })

  it('위치가 빈 채로 Enter 로 보내도 요청이 나가지 않는다', async () => {
    const bodies: unknown[] = []
    page3([registerHandler(bodies)])
    const view = await typePath('   ')
    fireEvent.submit(view.querySelector('form')!)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(bodies).toHaveLength(0)
    expect(within(view).queryByRole('alert', { hidden: true })).not.toBeInTheDocument()
  })

  it('같은 순간에 두 번 보내도 등록 요청은 한 번만 나가고, 새로 등록한 것으로(다시 받기 표시 없이) 넘어간다', async () => {
    const bodies: unknown[] = []
    let asked = 0
    const { router } = page3([
      // 서버처럼: 같은 위치의 둘째 등록은 created false 로 답한다.
      registerHandler(bodies, () => {
        asked += 1
        return HttpResponse.json({ ...registered, created: asked === 1 })
      }),
    ])
    const view = await typePath(PATH)
    const button = within(view).getByTestId('path-preview')
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(router.state.location.pathname).toContain('/preview'))
    expect(bodies).toEqual([{ path: PATH }])
    expect(router.state.location.search).toBe('')
  })

  it('등록 요청을 보내는 동안에는 단추가 잠기고, Enter 로 한 번 더 보내도 나가지 않는다', async () => {
    const bodies: unknown[] = []
    const { router } = page3([
      http.post(apiAt('/v1/sources'), async ({ request }) => {
        bodies.push(await request.json())
        await delay(300)
        return HttpResponse.json(registered)
      }),
    ])
    const view = await typePath(PATH)
    fireEvent.click(within(view).getByRole('button', { name: PREVIEW, hidden: true }))
    const busy = await within(view).findByRole('button', { name: '위치를 확인하는 중…', hidden: true })
    expect(busy).toBeDisabled()
    fireEvent.submit(view.querySelector('form')!)
    await waitFor(() => expect(router.state.location.pathname).toContain('/preview'))
    expect(bodies).toHaveLength(1)
  })

  it('없는 위치(404): 서버의 문장과 도움말을 보인다', async () => {
    const message = `경로를 찾을 수 없습니다: ${PATH}\\nope`
    page3([registerHandler([], () => fail(404, message))])
    const form = await typePath(`${PATH}\\nope`)
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    const alert = await within(form).findByRole('alert', { hidden: true })
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveTextContent('글자가 틀리지 않았는지, 드라이브가 연결돼 있는지 확인해 주세요.')
  })

  it('서버가 화면의 요청을 거절(403): 서버를 띄운 방법을 확인하라고 알린다', async () => {
    page3([registerHandler([], () => fail(403, '허용하지 않은 출처입니다'))])
    const form = await typePath(PATH)
    fireEvent.click(within(form).getByRole('button', { name: PREVIEW, hidden: true }))
    const alert = await within(form).findByRole('alert', { hidden: true })
    expect(alert).toHaveTextContent('허용하지 않은 출처입니다')
    expect(alert).toHaveTextContent('npm run serve:web')
  })

  it("'받는 중'과 '최근에 넣은 것'을 서버 값으로 보인다", async () => {
    const { statusBatch, batch } = await import('../test/fixtures')
    renderRealApp('/ingest/drop', [
      getJson('/v1/status', status([statusBatch({ batchNo: 3 })])),
      getJson('/batches', batchList([batch({ no: 2, label: 'library-loans/' })])),
    ])
    const running = await page.findByTestId('add-running')
    expect(running).toHaveTextContent('묶음 #3')
    const recent = await page.findByTestId('add-recent')
    await waitFor(() => expect(recent).toHaveTextContent('묶음 #2 · library-loans/'))
    expect(recent).toHaveTextContent('받음 18')
  })
})
