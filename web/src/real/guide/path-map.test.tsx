import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { HomeOverview } from '@/api/home'
import { HIDDEN, SOURCE_ID, home, status } from '../test/fixtures'
import { datasetList, egressList, egressRow, emptyHome, forget, remember } from '../test/guide-fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'
import { FIRST_GUIDE, readGuide } from './memory'
import { LLM_FREE, MAP, NEEDS_DATA, PLACES, PLACE_DONE } from './text'

/** 홈 + ④ · ⑤의 서버 값. 몇 번 물었는지 센다 */
function server(data: HomeOverview, facts: { datasets?: number | 'fail'; egress?: ReturnType<typeof egressList> | 'fail' } = {}) {
  const asked = { datasets: 0, egress: [] as string[] }
  const handlers: RequestHandler[] = [
    getJson('/v1/status', status()),
    getJson('/home', data),
    http.get(apiAt('/v1/datasets'), () => {
      asked.datasets += 1
      return facts.datasets === 'fail' ? fail(500, '데이터세트를 읽지 못했습니다') : HttpResponse.json(datasetList(facts.datasets ?? 0))
    }),
    http.get(apiAt('/v1/egress'), ({ request }) => {
      asked.egress.push(new URL(request.url).search)
      return facts.egress === 'fail' ? fail(500, '전송 기록을 읽지 못했습니다') : HttpResponse.json(facts.egress ?? egressList())
    }),
  ]
  return { asked, handlers }
}

const places = (guide: HTMLElement) => within(guide).getAllByTestId('guide-place')
const stateOf = (guide: HTMLElement) => places(guide).map((cell) => cell.getAttribute('data-state'))

describe('홈의 길 지도', () => {
  beforeEach(() => forget())

  it('빈 홈: 다섯 곳을 펼쳐 보이고, 지금 할 하나(자료 넣기)만 주된 단추 모양이다. 체크는 하나도 없다', async () => {
    const { asked, handlers } = server(emptyHome())
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    expect(guide).toHaveAttribute('data-view', 'open')
    expect(within(guide).getByRole('heading', { level: 2 })).toHaveTextContent(MAP.title)
    expect(guide).toHaveTextContent('아래 다섯 곳을 차례로 지나면 내 Claude가 내 자료로 답하게 됩니다.')

    const cells = places(guide)
    expect(cells.map((cell) => cell.getAttribute('data-place'))).toEqual(['add', 'search', 'organize', 'dataset', 'claude'])
    expect(stateOf(guide)).toEqual(['now', 'closed', 'closed', 'closed', 'closed'])
    PLACES.forEach((place, index) => {
      expect(cells[index]).toHaveTextContent(place.name)
      expect(cells[index]).toHaveTextContent(place.effect)
    })
    expect(cells[0]).toHaveTextContent('① 자료 넣기')
    expect(cells[0]).toHaveTextContent(MAP.now)
    expect(cells[0]).toHaveTextContent(LLM_FREE)
    expect(cells[0]).toHaveAttribute('aria-current', 'step')

    // 지금 할 하나: 주된 단추 모양의 링크는 화면에 하나뿐이다.
    const primary = within(guide).getAllByTestId('guide-primary')
    expect(primary).toHaveLength(1)
    expect(primary[0]).toHaveTextContent('자료 넣기')
    expect(primary[0]).toHaveAttribute('href', '/ingest/drop')
    expect(cells[0]).toContainElement(primary[0]!)

    // ②~⑤는 흐리게 적지만 막지 않는다(링크가 살아 있다).
    for (const cell of cells.slice(1)) expect(cell).toHaveTextContent(NEEDS_DATA)
    expect(within(cells[1]!).getByRole('link', { name: '찾아보기' })).toHaveAttribute('href', '/search')
    expect(within(cells[2]!).getByRole('link', { name: '카테고리 보기' })).toHaveAttribute('href', '/categories')
    expect(within(cells[2]!).getByRole('link', { name: '질문함 열기' })).toHaveAttribute('href', '/organize/coordinator')
    expect(within(cells[3]!).getByRole('link', { name: '데이터세트 만들기' })).toHaveAttribute('href', '/datasets/compose')
    expect(within(cells[4]!).getByRole('link', { name: '붙이는 방법 보기' })).toHaveAttribute('href', '/connect/claude')

    expect(within(guide).queryAllByTestId('guide-check')).toHaveLength(0)
    expect(guide).not.toHaveTextContent('✓')
    // 칸 안에는 단추가 없다. 단추는 '길 지도 없이 쓰기' 하나다(이름이 제목 · 알림의 '길 지도'와 같다).
    expect(MAP.skip).toBe('길 지도 없이 쓰기')
    expect(within(guide).getAllByRole('button').map((button) => button.textContent)).toEqual([MAP.skip])
    // 길 지도의 단추가 '다음 할 일'의 하나이므로 그 구역은 그리지 않는다.
    expect(page.queryByTestId('home-next')).not.toBeInTheDocument()
    expect(page.queryByTestId('guide-bring-back')).not.toBeInTheDocument()
    // 걸리는 시간은 어림하지 않는다.
    expect(guide.textContent ?? '').not.toMatch(/분쯤|[0-9]/)
    expect(guide.textContent ?? '').not.toContain(HIDDEN.effort)
    // 자료가 없으면 ④ · ⑤를 서버에 묻지 않는다.
    expect(asked).toEqual({ datasets: 0, egress: [] })
  })

  it("'길 지도 없이 쓰기'는 되묻지 않고 치우고, 다시 열어도 치운 채이며, 홈 맨 아래에서 다시 꺼낸다", async () => {
    const { handlers } = server(emptyHome())
    const first = renderRealApp('/', handlers)
    fireEvent.click(within(await page.findByTestId('home-guide')).getByRole('button', { name: MAP.skip }))

    expect(page.queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(page.queryByRole('dialog')).not.toBeInTheDocument()
    expect(page.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(page.getByTestId('guide-notice')).toHaveTextContent(MAP.dismissed)
    // 누른 단추가 사라져도 글쇠 초점을 잃지 않는다: 알림 한 줄로 옮기고, 화면 읽개가 읽게 한다.
    expect(page.getByTestId('guide-notice')).toHaveAttribute('role', 'status')
    await waitFor(() => expect(document.activeElement).toBe(page.getByTestId('guide-notice')))
    // 길 지도가 없으면 서버의 다음 할 일이 그대로 나온다.
    expect(within(page.getByTestId('home-next')).getByRole('link', { name: '첫 폴더 넣기' })).toHaveAttribute('href', '/ingest/drop')
    expect(readGuide().view).toBe('off')

    // 다시 열면 치운 채이고, 치웠다는 한 줄은 그 화면에서만 보였다.
    first.unmount()
    renderRealApp('/', handlers)
    const back = await page.findByTestId('guide-bring-back')
    expect(page.queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(page.queryByTestId('guide-notice')).not.toBeInTheDocument()
    // 홈 맨 아래: 최근 활동 다음이다.
    expect(page.getByTestId('home-activity').compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(within(back).getByRole('button', { name: MAP.bringBack }))
    const guide = await page.findByTestId('home-guide')
    expect(guide).toHaveAttribute('data-view', 'open')
    expect(places(guide)).toHaveLength(5)
    await waitFor(() => expect(document.activeElement).toBe(guide))
    expect(page.queryByTestId('guide-bring-back')).not.toBeInTheDocument()
    expect(page.queryByTestId('home-next')).not.toBeInTheDocument()
    expect(readGuide().view).toBe('open')
  })

  it('자료가 생기면 한 줄로 접힌다: 켜진 수는 한글로, 다음 한 곳과 그 단추 하나', async () => {
    const { asked, handlers } = server(home())
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    expect(guide).toHaveAttribute('data-view', 'line')
    const line = await within(guide).findByTestId('guide-line')
    expect(line).toHaveTextContent('다섯 곳 가운데 한 곳 · 다음은 ② 찾아보기 — 하면 받은 글에서 낱말이 든 자리를 바로 찾습니다')
    // 한 줄 모습에 들어가는 글이므로 곳마다의 '하면' 줄은 짧게 둔다(가장 긴 것도 다른 곳의 길이를 크게 넘지 않는다).
    for (const place of PLACES) expect(place.effect.length).toBeLessThanOrEqual(30)
    const primary = within(guide).getByTestId('guide-primary')
    expect(primary).toHaveTextContent('찾아보기')
    expect(primary).toHaveAttribute('href', '/search')
    expect(within(guide).queryAllByTestId('guide-place')).toHaveLength(0)

    const dots = within(guide).getByTestId('guide-dots')
    expect(dots).toHaveAttribute('aria-hidden', 'true')
    expect([...dots.children].map((dot) => dot.getAttribute('data-on'))).toEqual(['true', 'false', 'false', 'false', 'false'])
    // 서버가 센 수가 아니므로 아라비아 숫자를 쓰지 않는다.
    expect(guide.textContent ?? '').not.toMatch(/[0-9]/)
    expect(within(guide).queryByTestId('guide-unknown')).not.toBeInTheDocument()
    expect(within(guide).getAllByRole('button').map((button) => button.textContent)).toEqual([MAP.open, MAP.dismiss])
    expect(asked.datasets).toBe(1)
    expect(asked.egress).toEqual(['?limit=200'])
  })

  it('체크는 실제 값과 이 브라우저의 기억으로만 켜진다: 찾아봄 · 카테고리를 봄 · 데이터세트 하나 → 네 곳, 다음은 ⑤', async () => {
    remember({ searched: true, categoriesSeen: true })
    const { handlers } = server(home(), { datasets: 1 })
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    const line = await within(guide).findByTestId('guide-line')
    expect(line).toHaveTextContent('다섯 곳 가운데 네 곳 · 다음은 ⑤ 내 Claude에 붙이기')
    expect(within(guide).getByTestId('guide-primary')).toHaveTextContent('붙이는 방법 보기')
    expect(within(guide).getByTestId('guide-primary')).toHaveAttribute('href', '/connect/claude')
    expect([...within(guide).getByTestId('guide-dots').children].map((dot) => dot.getAttribute('data-on'))).toEqual(['true', 'true', 'true', 'true', 'false'])
    // 붙이는 화면을 열거나 복사한 것만으로는 ⑤가 켜지지 않는다 — 읽어 간 기록이 있어야 한다.
    expect(readGuide().claudeSeen).toBe(false)
  })

  it('④가 먼저 켜져도 점의 차례는 곳의 차례이고, 다음은 꺼진 첫 곳이다', async () => {
    const { handlers } = server(home(), { datasets: 1 })
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    expect(await within(guide).findByTestId('guide-line')).toHaveTextContent('다섯 곳 가운데 두 곳 · 다음은 ② 찾아보기')
    expect([...within(guide).getByTestId('guide-dots').children].map((dot) => dot.getAttribute('data-on'))).toEqual(['true', 'false', 'false', 'true', 'false'])
  })

  it('다섯 곳이 모두 켜지면 한 줄로 알리고, 다음부터는 길 지도도 ④ · ⑤ 조회도 없다', async () => {
    remember({ searched: true, answered: true })
    const all = server(home(), { datasets: 1, egress: egressList([egressRow()]) })
    const first = renderRealApp('/', all.handlers)
    expect(await page.findByTestId('guide-notice')).toHaveTextContent(MAP.allDone)
    expect(page.queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(page.getByTestId('guide-bring-back')).toBeInTheDocument()
    await waitFor(() => expect(readGuide()).toMatchObject({ completed: true, claudeSeen: true }))

    first.unmount()
    const again = server(home(), { datasets: 1, egress: egressList([egressRow()]) })
    renderRealApp('/', again.handlers)
    await page.findByTestId('home-raw-total')
    expect(page.queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(page.queryByTestId('guide-notice')).not.toBeInTheDocument()
    expect(page.getByTestId('guide-bring-back')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(again.asked).toEqual({ datasets: 0, egress: [] })

    // 다시 꺼내면 다섯 칸이 모두 켜진 채로 보이고, '지금' 칸은 없다.
    fireEvent.click(page.getByRole('button', { name: MAP.bringBack }))
    const guide = await page.findByTestId('home-guide')
    await waitFor(() => expect(stateOf(guide)).toEqual(['done', 'done', 'done', 'done', 'done']))
    expect(within(guide).queryByTestId('guide-primary')).not.toBeInTheDocument()
    expect(within(places(guide)[4]!).getByRole('link', { name: MAP.claudeLink })).toHaveAttribute('href', '/outbox')
  })

  it('④ · ⑤를 받지 못하면 켜지 않고, 오류 띠 없이 확인하지 못했다고만 적는다', async () => {
    const { handlers } = server(home(), { datasets: 'fail', egress: 'fail' })
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    expect(await within(guide).findByTestId('guide-unknown')).toHaveTextContent('④와 ⑤는 지금 확인하지 못했습니다')
    expect(within(guide).getByTestId('guide-line')).toHaveTextContent('다섯 곳 가운데 한 곳 · 다음은 ② 찾아보기')
    expect(within(page.getByTestId('real-home')).queryByRole('alert')).not.toBeInTheDocument()
    expect(guide).not.toHaveTextContent('읽지 못했습니다')
  })

  it('치운 상태에서는 ④ · ⑤를 묻지 않는다', async () => {
    remember({ view: 'off' })
    const { asked, handlers } = server(home(), { datasets: 1 })
    renderRealApp('/', handlers)
    await page.findByTestId('home-raw-total')
    expect(page.queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(page.getByTestId('guide-bring-back')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(asked).toEqual({ datasets: 0, egress: [] })
  })

  it('펼치면 켜진 칸에 어디서 안 것인지 적혀 있고, 접으면 한 줄로 돌아간다', async () => {
    remember({ searched: true })
    const { handlers } = server(home(), { datasets: 1, egress: egressList([egressRow({ channel: 'llm' })], 450) })
    renderRealApp('/', handlers)
    const line = await page.findByTestId('home-guide')
    await within(line).findByTestId('guide-line')
    fireEvent.click(within(line).getByRole('button', { name: MAP.open }))

    const guide = await page.findByTestId('home-guide')
    expect(guide).toHaveAttribute('data-view', 'open')
    // 펼치기 단추는 사라졌다. 초점은 길 지도 구역에 있다.
    await waitFor(() => expect(document.activeElement).toBe(guide))
    expect(stateOf(guide)).toEqual(['done', 'done', 'now', 'done', 'next'])
    const cells = places(guide)
    const check = (index: number) => within(cells[index]!).getByTestId('guide-check')
    expect(check(0)).toHaveTextContent(`✓ ${PLACE_DONE.add}`)
    expect(check(0)).toHaveAttribute('data-source', 'server')
    expect(check(1)).toHaveTextContent(`✓ ${PLACE_DONE.search}`)
    expect(check(1)).toHaveAttribute('data-source', 'browser')
    expect(check(3)).toHaveTextContent(`✓ ${PLACE_DONE.dataset}`)
    expect(within(cells[2]!).queryByTestId('guide-check')).not.toBeInTheDocument()
    expect(within(cells[2]!).getByTestId('guide-primary')).toHaveTextContent('카테고리 보기')
    expect(within(guide).getAllByTestId('guide-primary')).toHaveLength(1)
    expect(guide).toHaveTextContent(MAP.browserNote)
    // 전송 기록의 첫 쪽 밖에 줄이 더 있으면 ⑤는 '안 했다'가 아니라 확인하지 못한 것이다.
    expect(within(guide).getByTestId('guide-unknown')).toHaveTextContent('⑤는 지금 확인하지 못했습니다')
    expect(within(guide).getAllByRole('button').map((button) => button.textContent)).toEqual([MAP.fold, MAP.dismiss])
    expect(guide.textContent ?? '').not.toMatch(/[0-9]/)

    fireEvent.click(within(guide).getByRole('button', { name: MAP.fold }))
    await waitFor(() => expect(page.getByTestId('home-guide')).toHaveAttribute('data-view', 'line'))
    expect(readGuide().view).toBe('line')
    // 접기 단추도 사라졌다. 초점은 한 줄이 된 길 지도 구역에 있다.
    await waitFor(() => expect(document.activeElement).toBe(page.getByTestId('home-guide')))
    // 치우면 알림 한 줄로 간다.
    fireEvent.click(within(page.getByTestId('home-guide')).getByRole('button', { name: MAP.dismiss }))
    await waitFor(() => expect(document.activeElement).toBe(page.getByTestId('guide-notice')))
  })

  it("받은 자료가 0건이면 수집 경로가 남아 있어도 지난 표시('다 지남' 포함)를 쓰지 않는다: 길 지도가 펼쳐져 다시 나온다", async () => {
    remember({ searched: true, categoriesSeen: true, answered: true, claudeSeen: true, completed: true, anchor: SOURCE_ID })
    // 묶음을 모두 되돌린 홈: 수집 경로는 있고 자료는 0건.
    const reverted = home({
      funnel: { ...home().funnel, raw: 0, read: 0, readFailed: 0 },
      raw: { ...home().raw, total: 0, sources: home().raw.sources.map((source) => ({ ...source, raw: 0 })) },
      attention: [],
    })
    const { asked, handlers } = server(reverted, { datasets: 1, egress: egressList([egressRow()]) })
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    expect(guide).toHaveAttribute('data-view', 'open')
    expect(stateOf(guide)).toEqual(['now', 'closed', 'closed', 'closed', 'closed'])
    expect(within(guide).queryAllByTestId('guide-check')).toHaveLength(0)
    expect(within(guide).getByTestId('guide-primary')).toHaveAttribute('href', '/ingest/drop')
    expect(page.queryByTestId('guide-notice')).not.toBeInTheDocument()
    await waitFor(() => expect(readGuide()).toEqual({ ...FIRST_GUIDE, anchor: SOURCE_ID }))
    expect(asked).toEqual({ datasets: 0, egress: [] })
  })

  it('표시를 적을 때의 수집 경로가 지금 홈에 없으면(다른 데이터 폴더) 지난 표시를 쓰지 않는다', async () => {
    remember({ searched: true, categoriesSeen: true, answered: true, claudeSeen: true, completed: true, anchor: 'src_99elsewhere' })
    const { handlers } = server(home())
    renderRealApp('/', handlers)
    // '다 지남'이 따라왔다면 길 지도가 숨었을 것이다.
    const guide = await page.findByTestId('home-guide')
    expect(await within(guide).findByTestId('guide-line')).toHaveTextContent('다섯 곳 가운데 한 곳 · 다음은 ② 찾아보기')
    expect([...within(guide).getByTestId('guide-dots').children].map((dot) => dot.getAttribute('data-on'))).toEqual(['true', 'false', 'false', 'false', 'false'])
    expect(page.queryByTestId('guide-notice')).not.toBeInTheDocument()
    await waitFor(() => expect(readGuide()).toEqual({ ...FIRST_GUIDE, anchor: SOURCE_ID }))
  })

  it('같은 수집 경로가 그대로 있으면 표시는 남는다(홈을 거치지 않고 적힌 표시도)', async () => {
    remember({ searched: true })
    const first = renderRealApp('/', server(home()).handlers)
    expect(await within(await page.findByTestId('home-guide')).findByTestId('guide-line')).toHaveTextContent('다섯 곳 가운데 두 곳 · 다음은 ③ 정리 확인')
    await waitFor(() => expect(readGuide()).toEqual({ ...FIRST_GUIDE, searched: true, anchor: SOURCE_ID }))
    first.unmount()
    renderRealApp('/', server(home()).handlers)
    expect(await within(await page.findByTestId('home-guide')).findByTestId('guide-line')).toHaveTextContent('다섯 곳 가운데 두 곳 · 다음은 ③ 정리 확인')
  })

  it('자료도 수집 경로도 없는 홈을 보면 지난 표시를 지운다(치웠는지는 남긴다)', async () => {
    remember({ view: 'line', searched: true, categoriesSeen: true, answered: true, claudeSeen: true, completed: true })
    const { handlers } = server(emptyHome())
    renderRealApp('/', handlers)
    const guide = await page.findByTestId('home-guide')
    await waitFor(() => expect(readGuide()).toEqual({ ...FIRST_GUIDE, view: 'line' }))
    // 한 줄 모습이어도 켜진 것이 없으면 수를 적지 않고 다음 한 곳만 적는다.
    expect(guide).toHaveAttribute('data-view', 'line')
    expect(within(guide).getByTestId('guide-line')).toHaveTextContent('다음은 ① 자료 넣기')
    expect(within(guide).getByTestId('guide-line')).not.toHaveTextContent('가운데')
    expect(within(guide).getByTestId('guide-primary')).toHaveAttribute('href', '/ingest/drop')
  })

  it("길 지도가 보이는 동안에는 '다음 할 일' 구역을 그리지 않고(다음을 말하는 곳은 하나), 치우면 나온다", async () => {
    const more = home({
      nextAction: { text: '다른 폴더나 저장소 넣기', effectText: '', effortText: HIDDEN.effort, goto: '/ingest/sources' },
      attention: [],
    })
    const first = renderRealApp('/', server(more).handlers)
    const guide = await page.findByTestId('home-guide')
    await within(guide).findByTestId('guide-line')
    expect(page.queryByTestId('home-next')).not.toBeInTheDocument()
    fireEvent.click(within(guide).getByRole('button', { name: MAP.dismiss }))
    expect(await page.findByTestId('home-next')).toHaveTextContent('다른 폴더나 저장소 넣기')
    expect(page.getByTestId('guide-notice')).toHaveTextContent(MAP.dismissed)
    first.unmount()
  })

  it("읽기 실패가 있을 때: 길 지도가 '다음'을 말하고, 읽기 실패는 '살펴볼 것'에 그대로 있다", async () => {
    // 서버의 다음 할 일은 '읽기 실패 4건 살펴보기'다. 길 지도의 '다음은 ② 찾아보기'와 나란히 두지 않는다.
    const first = renderRealApp('/', server(home()).handlers)
    const view = await page.findByTestId('real-home')
    const guide = await within(view).findByTestId('home-guide')
    expect(await within(guide).findByTestId('guide-line')).toHaveTextContent('다음은 ② 찾아보기')
    expect(within(view).queryByTestId('home-next')).not.toBeInTheDocument()
    expect(view).not.toHaveTextContent('다음 할 일')
    expect(within(within(view).getByTestId('home-attention')).getByRole('link', { name: '읽기 실패 4건' })).toHaveAttribute('href', '/organize/items?state=failed')

    // 길 지도를 치우면 서버의 다음 할 일이 전처럼 나온다.
    fireEvent.click(within(guide).getByRole('button', { name: MAP.dismiss }))
    expect(within(await within(view).findByTestId('home-next')).getByRole('link', { name: '읽기 실패 4건 살펴보기' })).toBeInTheDocument()
    first.unmount()
  })

  it("받는 중인 묶음이 있을 때: '다음 할 일'은 그리지 않고, 도는 일은 '돌고 있는 작업'에 그대로 있다", async () => {
    const running = {
      job: { label: '묶음 #1 받는 중', done: 5, total: 18, percent: 28 },
      nextAction: { text: '받기와 읽어 내기가 끝날 때까지 기다리기', effectText: '끝나면 영수증과 읽기 결과가 채워집니다', effortText: HIDDEN.effort, goto: '/ingest/drop' },
      attention: [],
    }
    // 첫 받기 도중: 수집 경로는 있고 받은 자료는 아직 0건이다. 길 지도는 펼쳐진 채 ①이 지금이다.
    const firstReceive = home({
      ...running,
      funnel: { ...home().funnel, raw: 0, read: 0, readFailed: 0 },
      raw: { ...home().raw, total: 0, sources: home().raw.sources.map((source) => ({ ...source, raw: 0 })) },
    })
    const first = renderRealApp('/', server(firstReceive).handlers)
    const view = await page.findByTestId('real-home')
    expect(await within(view).findByTestId('home-guide')).toHaveAttribute('data-view', 'open')
    expect(within(view).queryByTestId('home-next')).not.toBeInTheDocument()
    expect(view).not.toHaveTextContent('기다리기')
    expect(within(view).getByTestId('home-job')).toHaveTextContent('묶음 #1 받는 중 — 5 / 18')
    first.unmount()

    // 자료가 있는 채 또 받는 중: 한 줄 모습이고, 마찬가지다.
    forget()
    renderRealApp('/', server(home(running)).handlers)
    const again = await page.findByTestId('real-home')
    await within(await within(again).findByTestId('home-guide')).findByTestId('guide-line')
    expect(within(again).queryByTestId('home-next')).not.toBeInTheDocument()
    expect(within(again).getByTestId('home-job')).toHaveTextContent('묶음 #1 받는 중')
  })

  it('홈을 받지 못하면 길 지도를 그리지 않는다', async () => {
    renderRealApp('/', [getJson('/v1/status', status()), http.get(apiAt('/home'), () => fail(500, '홈을 읽지 못했습니다'))])
    const view = await page.findByTestId('real-home')
    expect(await within(view).findByRole('alert')).toHaveTextContent('홈을 읽지 못했습니다')
    expect(within(view).queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(within(view).queryByTestId('guide-bring-back')).not.toBeInTheDocument()
  })

  it('왼쪽 메뉴의 묶음 이름 앞에 길 지도와 같은 번호가 붙는다(기록에는 없다)', async () => {
    renderRealApp('/', server(emptyHome()).handlers)
    const menu = await page.findByTestId('real-menu')
    for (const label of ['① 넣기', '② 찾기·보기', '③ 정리', '④ RAG 준비', '⑤ 연결·설정', '내 PC', '기록']) {
      expect(within(menu).getByText(label, { selector: 'p' })).toBeInTheDocument()
    }
    // 메뉴 줄(링크)의 이름은 그대로다.
    expect(within(menu).getByRole('link', { name: '넣기' })).toHaveAttribute('href', '/ingest/drop')
  })
})
