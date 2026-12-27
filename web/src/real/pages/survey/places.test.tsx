import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { batchList, status } from '../../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'
import {
  DOCS_DIR,
  DOWNLOADS,
  SURVEY_ID,
  dirsDocs,
  dirsRoot,
  places,
  surveyRunning,
} from '../../test/survey-fixtures'
import { fakeWalk, placeOf } from '../../test/walk-fixtures'
import { MULTI } from '../../guide/text'
import { WALK_MAX_ROWS, clearWalk, markRowSent, readWalk, setRowClosed, setRowSurvey, startWalk } from './walk-memory'

// 이 브라우저에 적힌 살펴보기 묶음이 시험 사이에 남지 않게 한다.
beforeEach(() => clearWalk())

/** 살펴보기 시작 요청을 받아 본문을 모은다 */
function startHandler(bodies: unknown[], answer: () => Response = () => HttpResponse.json(surveyRunning)) {
  return http.post(apiAt('/v1/surveys'), async ({ request }) => {
    bodies.push(await request.json())
    return answer()
  })
}

/** 폴더 탐색 요청: 경로가 없으면 뿌리, 있으면 '자료' 폴더의 답 */
function dirsHandler(bodies: unknown[]) {
  return http.post(apiAt('/v1/fs/dirs'), async ({ request }) => {
    const body = (await request.json()) as { path?: string }
    bodies.push(body)
    return HttpResponse.json(body.path === undefined ? dirsRoot : dirsDocs)
  })
}

function open(extra: RequestHandler[] = []) {
  return renderRealApp('/ingest/drop', [
    getJson('/v1/status', status()),
    getJson('/batches', batchList([])),
    getJson('/v1/places', places),
    getJson(`/v1/surveys/${SURVEY_ID}`, surveyRunning),
    ...extra,
  ])
}

describe('넣기 — 이 PC에서 찾은 곳', () => {
  it('찾은 곳을 줄마다 개수·위치·살펴보기 단추와 함께 보이고, 무엇을 봤는지 밝힌다', async () => {
    open()
    const list = await page.findByTestId('places-list')
    const rows = within(list).getAllByTestId('place-row')
    expect(rows.map((row) => row.getAttribute('data-place-key'))).toEqual(['downloads', 'desktop-onedrive', 'src_01example'])
    expect(rows.map((row) => row.getAttribute('data-place-kind'))).toEqual(['downloads', 'desktop', 'source'])

    const downloads = rows[0]!
    expect(downloads).toHaveTextContent('다운로드')
    expect(downloads).toHaveTextContent(DOWNLOADS)
    const count = within(downloads).getByTestId('place-count')
    expect(count).toHaveAttribute('data-value', '24')
    expect(count).toHaveTextContent('맨 위 층에 폴더 3 · 파일 21')
    expect(within(downloads).getByTestId('place-survey')).toHaveTextContent('살펴보기')
    expect(within(downloads).queryByTestId('place-last-survey')).not.toBeInTheDocument()

    expect(rows[1]).toHaveTextContent('OneDrive에 있음')

    const added = rows[2]!
    expect(added).toHaveTextContent('도서관 운영문서')
    const last = within(added).getByTestId('place-last-survey')
    expect(within(last).getByRole('link', { name: '둔 것 4개 보기' })).toHaveAttribute(
      'href',
      '/ingest/surveys/svy_01example?view=left',
    )
    expect(within(added).getByTestId('place-survey')).toHaveTextContent('다시 살펴보기')

    expect(page.getByTestId('places-note')).toHaveTextContent('폴더의 이름과 개수만 봤고 아무것도 받지 않았습니다.')
    expect(page.getByText('자주 쌓이는 곳')).toBeInTheDocument()
    expect(page.getByText('이미 넣은 곳')).toBeInTheDocument()
  })

  it('살펴보기를 누르면 그 위치를 본문으로 보내고, 주소에는 살펴보기 번호만 남는다', async () => {
    const bodies: unknown[] = []
    const { router } = open([startHandler(bodies)])
    const list = await page.findByTestId('places-list')
    fireEvent.click(within(list).getAllByTestId('place-survey')[0]!)
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/surveys/${SURVEY_ID}`))
    expect(bodies).toEqual([{ path: DOWNLOADS }])
    expect(router.state.location.pathname + router.state.location.search).not.toContain('Downloads')
    expect(await page.findByTestId('survey-progress')).toHaveAttribute('data-status', 'running')
  })

  it('살펴보기를 시작하지 못하면 서버의 문장을 보이고 그 화면에 머문다', async () => {
    const { router } = open([startHandler([], () => fail(409, '살펴보기는 한 번에 2개까지 돌릴 수 있습니다'))])
    const list = await page.findByTestId('places-list')
    fireEvent.click(within(list).getAllByTestId('place-survey')[0]!)
    expect(await page.findByRole('alert')).toHaveTextContent('살펴보기는 한 번에 2개까지 돌릴 수 있습니다')
    expect(router.state.location.pathname).toBe('/ingest/drop')
  })

  it('찾은 곳을 받지 못하면 빈 목록이 아니라 오류를 보이고, 다른 길은 그대로 쓸 수 있다', async () => {
    renderRealApp('/ingest/drop', [
      getJson('/v1/status', status()),
      getJson('/batches', batchList([])),
      http.get(apiAt('/v1/places'), () => fail(500, '찾지 못했습니다')),
    ])
    const view = await page.findByTestId('real-places')
    expect(await within(view).findByRole('alert')).toHaveTextContent('찾지 못했습니다')
    expect(within(view).queryByTestId('places-list')).not.toBeInTheDocument()
    expect(within(view).getByTestId('browse-open')).toBeEnabled()
    expect(within(view).getByTestId('path-box')).toBeInTheDocument()
  })
})

describe('넣기 — 다른 곳 고르기(화면 안의 폴더 탐색기)', () => {
  it('드라이브 목록에서 시작해 폴더로 내려가고, 고른 폴더를 살펴본다', async () => {
    const asked: unknown[] = []
    const started: unknown[] = []
    const { router } = open([dirsHandler(asked), startHandler(started)])
    await page.findByTestId('places-list')
    expect(page.queryByTestId('browse-panel')).not.toBeInTheDocument()
    fireEvent.click(page.getByTestId('browse-open'))

    const panel = await page.findByTestId('browse-panel')
    const drive = await within(panel).findByTestId('browse-dir')
    expect(asked).toEqual([{}])
    expect(drive).toHaveAttribute('data-name', 'C:')
    expect(within(panel).getByTestId('browse-current')).toHaveTextContent('이 PC')
    // 뿌리 목록에서는 살펴볼 수 없다
    expect(within(panel).getByTestId('browse-survey')).toBeDisabled()
    expect(within(panel).getByTestId('browse-quick')).toHaveTextContent('다운로드')

    fireEvent.click(drive)
    await waitFor(() => expect(within(panel).getByTestId('browse-current')).toHaveTextContent(DOCS_DIR))
    expect(asked).toEqual([{}, { path: 'C:\\' }])
    expect(within(panel).getAllByTestId('browse-crumb').map((crumb) => crumb.textContent)).toEqual([
      '이 PC',
      'C:',
      'sandbox',
      '자료',
    ])
    const dirs = within(panel).getAllByTestId('browse-dir')
    expect(dirs.map((dir) => dir.getAttribute('data-name'))).toEqual(['library-kiosk', '도서관 운영문서', '옛 자료 바로가기'])
    expect(dirs[0]).toHaveTextContent('저장소')
    expect(dirs[1]).toHaveTextContent('이미 넣음')
    // 바로가기(링크)는 들어가지 않는다
    expect(dirs[2]).toBeDisabled()

    fireEvent.click(within(panel).getByTestId('browse-survey'))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/surveys/${SURVEY_ID}`))
    expect(started).toEqual([{ path: DOCS_DIR }])
  })

  it('마디와 빠른 위치로 옮겨 가고, 닫을 수 있다', async () => {
    const asked: unknown[] = []
    open([dirsHandler(asked)])
    fireEvent.click(await page.findByTestId('browse-open'))
    const panel = await page.findByTestId('browse-panel')
    fireEvent.click(await within(panel).findByTestId('browse-quick'))
    await waitFor(() => expect(asked).toEqual([{}, { path: DOWNLOADS }]))
    await waitFor(() => expect(within(panel).getAllByTestId('browse-crumb')).toHaveLength(4))
    fireEvent.click(within(panel).getAllByTestId('browse-crumb')[2]!)
    await waitFor(() => expect(asked).toEqual([{}, { path: DOWNLOADS }, { path: 'C:\\sandbox' }]))
    fireEvent.click(within(panel).getByTestId('browse-close'))
    expect(page.queryByTestId('browse-panel')).not.toBeInTheDocument()
  })

  it('읽을 수 없는 폴더는 서버의 문장을 보이고 살펴보기를 잠근다', async () => {
    open([http.post(apiAt('/v1/fs/dirs'), () => fail(400, '이 폴더는 열 수 없습니다'))])
    fireEvent.click(await page.findByTestId('browse-open'))
    const error = await page.findByTestId('browse-error')
    expect(error).toHaveTextContent('이 폴더는 열 수 없습니다')
    expect(page.getByTestId('browse-survey')).toBeDisabled()
  })
})

describe('넣기 — 경로를 직접 적기(살펴보기)', () => {
  async function typePath(value: string) {
    const box = await page.findByTestId('path-box')
    fireEvent.change(within(box).getByTestId('path-input'), { target: { value } })
    return box
  }

  it('붙여 넣은 위치의 따옴표를 지우고 살펴보기를 시작한다', async () => {
    const bodies: unknown[] = []
    const { router } = open([startHandler(bodies)])
    const box = await typePath(`  "${DOCS_DIR}" `)
    fireEvent.click(within(box).getByTestId('path-survey'))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/surveys/${SURVEY_ID}`))
    expect(bodies).toEqual([{ path: DOCS_DIR }])
  })

  it('네트워크 위치와 드라이브 전체는 요청을 보내지 않고 안내한다', async () => {
    const bodies: unknown[] = []
    open([startHandler(bodies)])
    let box = await typePath('\\\\server.example\\share')
    fireEvent.click(within(box).getByTestId('path-survey'))
    expect(await within(box).findByRole('alert', { hidden: true })).toHaveTextContent('네트워크 위치')
    box = await typePath('D:\\')
    fireEvent.click(within(box).getByTestId('path-survey'))
    await waitFor(() =>
      expect(within(box).getByRole('alert', { hidden: true })).toHaveTextContent('드라이브 전체는 살펴보지 않습니다'),
    )
    expect(bodies).toHaveLength(0)
  })

  it('파일의 위치면 서버의 문장과 함께 파일 하나를 넣는 길을 알려 준다', async () => {
    open([startHandler([], () => fail(400, '폴더만 살펴봅니다'))])
    const box = await typePath(`${DOCS_DIR}\\연체료 규정.docx`)
    fireEvent.click(within(box).getByTestId('path-survey'))
    const alert = await within(box).findByRole('alert', { hidden: true })
    expect(alert).toHaveTextContent('폴더만 살펴봅니다')
    expect(alert).toHaveTextContent("파일 하나는 아래의 '살펴보지 않고 바로 넣기'로 넣습니다.")
    expect(within(box).getByTestId('path-preview')).toBeEnabled()
  })

  it('위치가 비었으면 두 단추 모두 눌리지 않는다', async () => {
    open()
    const box = await typePath('  ""  ')
    expect(within(box).getByTestId('path-survey')).toBeDisabled()
    expect(within(box).getByTestId('path-preview')).toBeDisabled()
  })
})

describe('넣기 — 여러 곳을 체크해 한 번에 살펴보기', () => {
  it("'자주 쌓이는 곳'은 미리 체크돼 있고 '이미 넣은 곳'은 아니다. 단추 하나와 읽기만 한다는 문장이 있다", async () => {
    open()
    const list = await page.findByTestId('places-list')
    const checks = within(list).getAllByTestId('place-check')
    expect(checks.map((check) => (check as HTMLInputElement).checked)).toEqual([true, true, false])
    expect(checks[0]).toHaveAccessibleName('다운로드 살펴볼 곳에 넣기')
    const start = page.getByTestId('places-start')
    expect(start).toBeEnabled()
    expect(start).toHaveTextContent('2곳 살펴보기 →')
    expect(start).toHaveAttribute('data-count', '2')
    expect(page.getByTestId('places-readonly')).toHaveTextContent('살펴보기는 읽기만 합니다. 받기 전까지는 아무것도 바뀌지 않습니다.')
    expect(page.queryByTestId('places-start-why')).not.toBeInTheDocument()
    expect(page.queryByTestId('places-start-queue')).not.toBeInTheDocument()
    expect(page.queryByTestId('walk-resume')).not.toBeInTheDocument()

    // 셋째도 체크하면 한 번에 2곳씩이라는 말이 붙는다.
    fireEvent.click(checks[2]!)
    expect(start).toHaveTextContent('3곳 살펴보기 →')
    expect(page.getByTestId('places-start-queue')).toHaveTextContent(MULTI.startQueue)
  })

  it('아무것도 체크하지 않으면 단추가 꺼지고 까닭을 적는다', async () => {
    const bodies: unknown[] = []
    open([startHandler(bodies)])
    const list = await page.findByTestId('places-list')
    for (const check of within(list).getAllByTestId('place-check').slice(0, 2)) fireEvent.click(check)
    const start = page.getByTestId('places-start')
    expect(start).toBeDisabled()
    expect(start).toHaveTextContent(/^살펴보기 →$/)
    expect(page.getByTestId('places-start-why')).toHaveTextContent('살펴볼 곳을 하나 이상 체크해 주세요.')
    fireEvent.click(start)
    expect(readWalk()).toBeNull()
    expect(bodies).toHaveLength(0)
    // 줄마다의 단추는 그대로 쓸 수 있다.
    expect(within(list).getAllByTestId('place-survey')[0]).toBeEnabled()
  })

  it('단추를 누르면 여러 곳 살펴보기 화면으로 가고, 시작 요청은 그 화면이 곳마다 한 번씩 본문으로 보낸다', async () => {
    const fake = fakeWalk()
    const { router } = renderRealApp('/ingest/drop', fake.handlers)
    await page.findByTestId('places-list')
    fireEvent.click(page.getByTestId('places-start'))
    // 넣기 화면에서는 요청을 보내지 않았다(묶음만 적었다).
    expect(fake.starts).toHaveLength(0)
    expect(readWalk()!.rows.map((row) => row.key)).toEqual(['downloads', 'desktop-onedrive'])
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/surveys'))
    expect(router.state.location.search).toBe('')
    await page.findByTestId('real-survey-group')
    await waitFor(() => expect(fake.starts).toHaveLength(2))
    expect(fake.starts).toEqual([{ path: placeOf('downloads').path }, { path: placeOf('desktop-onedrive').path }])
    await waitFor(() =>
      expect(page.getAllByTestId('group-row').map((row) => row.getAttribute('data-state'))).toEqual(['running', 'running']),
    )
    expect(fake.starts).toHaveLength(2)
  })

  it('한 곳만 체크해도 같은 화면(줄 하나)으로 간다', async () => {
    const fake = fakeWalk()
    const { router } = renderRealApp('/ingest/drop', fake.handlers)
    const list = await page.findByTestId('places-list')
    fireEvent.click(within(list).getAllByTestId('place-check')[1]!)
    expect(page.getByTestId('places-start')).toHaveTextContent('1곳 살펴보기 →')
    fireEvent.click(page.getByTestId('places-start'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/surveys'))
    await waitFor(() => expect(page.getAllByTestId('group-row')).toHaveLength(1))
    await waitFor(() => expect(fake.starts).toEqual([{ path: placeOf('downloads').path }]))
  })

  it('살펴보던 묶음이 있으면 이어 보는 줄이 보인다(서버에 묻지 않고 기억만 본다)', async () => {
    startWalk(['downloads', 'desktop-onedrive', 'src_01example'])
    open()
    const resume = await page.findByTestId('walk-resume')
    expect(resume).toHaveAttribute('data-count', '3')
    expect(resume).toHaveTextContent('살펴보던 곳이 3곳 있습니다.')
    expect(within(resume).getByRole('link', { name: '이어 보기' })).toHaveAttribute('href', '/ingest/surveys')
  })

  it('살펴보던 묶음이 있을 때 새로 살펴보기는 한 번 묻고, 그만두면 묶음이 그대로 남는다', async () => {
    const fake = fakeWalk()
    startWalk(['downloads', 'desktop-onedrive'])
    setRowSurvey('downloads', 'svy_11example')
    const before = readWalk()
    const { router } = renderRealApp('/ingest/drop', fake.handlers)
    await page.findByTestId('places-list')
    const start = page.getByTestId('places-start')
    // 이어 보기가 첫 단추이고, 새로 살펴보기는 한 단계 내려가 있다.
    expect(start.getAttribute('data-variant') ?? start.className).toMatch(/outline|border/)
    expect(page.queryByTestId('places-restart')).not.toBeInTheDocument()
    fireEvent.click(start)
    // 묻기만 했다: 묶음은 그대로이고 화면도 그대로다.
    const ask = page.getByTestId('places-restart')
    expect(ask).toHaveTextContent(MULTI.restartAsk('2'))
    expect(ask).toHaveTextContent('[직접 고르기]에서 고른 것은 지워집니다')
    expect(readWalk()).toEqual(before)
    expect(router.state.location.pathname).toBe('/ingest/drop')
    expect(start).toBeDisabled()

    fireEvent.click(page.getByTestId('places-restart-no'))
    expect(page.queryByTestId('places-restart')).not.toBeInTheDocument()
    expect(readWalk()).toEqual(before)
    expect(start).toBeEnabled()

    // 다시 눌러 '새로 살펴보기'를 고르면 새 묶음으로 간다.
    fireEvent.click(start)
    fireEvent.click(page.getByTestId('places-restart-yes'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/surveys'))
    // 앞 묶음에서 번호가 있던 곳까지 두 곳 모두 새로 시작한다(덮어썼다).
    await waitFor(() => expect(fake.starts).toHaveLength(2))
    expect(fake.starts).toEqual([{ path: placeOf('downloads').path }, { path: placeOf('desktop-onedrive').path }])
  })

  it('받기를 모두 보낸 묶음은 이어 볼 것으로 적지 않고, 새로 살펴보기도 묻지 않는다', async () => {
    startWalk(['downloads', 'desktop-onedrive'])
    markRowSent('downloads')
    const fake = fakeWalk()
    const { router } = renderRealApp('/ingest/drop', fake.handlers)
    await page.findByTestId('places-list')
    // 한 곳이 남았으면 남은 수만 적는다.
    expect(page.getByTestId('walk-resume')).toHaveAttribute('data-count', '1')
    expect(page.getByTestId('walk-resume')).toHaveTextContent('살펴보던 곳이 1곳 있습니다.')
    act(() => markRowSent('desktop-onedrive'))
    await waitFor(() => expect(page.queryByTestId('walk-resume')).not.toBeInTheDocument())
    fireEvent.click(page.getByTestId('places-start'))
    expect(page.queryByTestId('places-restart')).not.toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/surveys'))
  })

  it('받기를 보낸 곳과 받을 것이 없어 마무리한 곳뿐인 묶음도 이어 볼 것으로 적지 않고, 새로 살펴보기도 묻지 않는다', async () => {
    startWalk(['downloads', 'desktop-onedrive', 'src_01example'])
    markRowSent('downloads')
    setRowClosed('desktop-onedrive', true)
    const fake = fakeWalk()
    const { router } = renderRealApp('/ingest/drop', fake.handlers)
    await page.findByTestId('places-list')
    // 할 것이 남은 곳(보내지도 마무리하지도 않은 곳)만 센다.
    expect(page.getByTestId('walk-resume')).toHaveAttribute('data-count', '1')
    act(() => setRowClosed('src_01example', true))
    await waitFor(() => expect(page.queryByTestId('walk-resume')).not.toBeInTheDocument())
    // 이어 볼 것이 없으면 '~곳 살펴보기 →'가 다시 첫 단추(채운 단추)다.
    const start = page.getByTestId('places-start')
    expect(start.getAttribute('data-variant') ?? start.className).not.toMatch(/outline/)
    // 넣기는 살펴보기를 조회하지 않는다(기억만 본다).
    expect(fake.gets).toHaveLength(0)
    fireEvent.click(start)
    expect(page.queryByTestId('places-restart')).not.toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/surveys'))
  })

  it('한 번에 살펴볼 수 있는 수를 넘겨 체크하면 말없이 자르지 않고 단추를 끄고 까닭을 적는다', async () => {
    const many = Array.from({ length: WALK_MAX_ROWS + 1 }, (_, index) => ({
      ...places.places[0]!,
      key: `many-${index}`,
      label: `자료실 ${index + 1}`,
      path: `${DOCS_DIR}\\자료실-${index + 1}`,
    }))
    renderRealApp('/ingest/drop', [
      getJson('/v1/status', status()),
      getJson('/batches', batchList([])),
      getJson('/v1/places', { ...places, places: many }),
    ])
    const list = await page.findByTestId('places-list')
    const start = page.getByTestId('places-start')
    expect(start).toHaveAttribute('data-count', String(WALK_MAX_ROWS + 1))
    expect(start).toBeDisabled()
    expect(page.getByTestId('places-start-many')).toHaveTextContent(`한 번에 ${WALK_MAX_ROWS}곳까지 살펴볼 수 있습니다. 체크를 줄여 주세요.`)
    fireEvent.click(start)
    expect(readWalk()).toBeNull()
    // 하나를 끄면 한도에 들어와 단추가 켜진다. 곳 이름을 눌러도 체크가 바뀐다.
    fireEvent.click(within(list).getByText('자료실 1'))
    expect(start).toBeEnabled()
    expect(start).toHaveTextContent(`${WALK_MAX_ROWS}곳 살펴보기 →`)
    expect(page.queryByTestId('places-start-many')).not.toBeInTheDocument()
  })

  it('찾은 곳이 없거나 목록을 받지 못하면 단추를 그리지 않는다', async () => {
    renderRealApp('/ingest/drop', [
      getJson('/v1/status', status()),
      getJson('/batches', batchList([])),
      getJson('/v1/places', { places: [], note: '찾은 곳이 없습니다.' }),
    ])
    await page.findByTestId('places-note')
    expect(page.queryByTestId('places-start')).not.toBeInTheDocument()
    expect(page.queryByTestId('places-readonly')).not.toBeInTheDocument()
  })
})
