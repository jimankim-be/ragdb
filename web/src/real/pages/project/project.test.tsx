import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getActiveProject, setActiveProject } from '../../api/classify'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { readProjectNo, readStarter, resetStarterForTest, saveDraft } from '../../starter/memory'
import { STARTER } from '../../starter/text'
import { quietServer, renderRealApp } from '../../test/render'
import {
  BASE_PROJECT,
  BUNDLE_ASK,
  BUNDLE_LIKELY,
  BUNDLE_SURE,
  INBOX_LIKELY,
  INBOX_SURE,
  OTHER_PROJECT,
  REPO_API,
  REPO_WEB,
  SOURCE_DOCS,
  type FakeOptions,
} from '../../test/starter-fixtures'
import { fakeProjectServer } from './project-fixtures'

/** 「프로젝트」 화면 — 목록과 프로젝트 하나. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const T = PROJECTS
const H = OVERVIEW.head
const OTHER_NAME = '반납 안내 개편'
const RUN = 'run000000001'

/** 「반납 안내 개편」에 loan-web 저장소(12)와 폴더(7)를 틀로, 흩어진 것 둘을 틀로, 하나를 직접 이어 둔 서버 */
function linkedServer(options: FakeOptions = {}) {
  const fake = fakeProjectServer({ scattered: true, ...options })
  const set = new Set<string>()
  const how = new Map<string, { via: string; run: string | null }>()
  for (const item of fake.items) {
    if (item.repoId === REPO_WEB || item.sourceId === SOURCE_DOCS) {
      set.add(item.id)
      how.set(item.id, { via: 'frame', run: RUN })
    }
  }
  for (const id of INBOX_SURE) {
    set.add(id)
    how.set(id, { via: 'scattered', run: RUN })
  }
  // 직접 이은 것 하나(표시 없음 = manual).
  set.add('itm_inbox_00005')
  fake.links.set(OTHER_PROJECT, set)
  fake.marks.set(OTHER_PROJECT, how)
  return fake
}

function open(path: string, fake = fakeProjectServer()) {
  const view = renderRealApp(path, [...quietServer(), ...fake.handlers])
  return { fake, ...view }
}

const section = (id: string) => page.findByTestId(id)

beforeEach(() => {
  resetStarterForTest()
})

afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('메뉴와 목록', () => {
  it('메뉴 ③ 정리의 「질문함」 다음 줄에 「프로젝트」가 있고, 프로젝트 하나를 볼 때도 켜져 있다', async () => {
    open(`/organize/projects/${OTHER_PROJECT}`)
    const menu = await page.findByTestId('real-menu')
    const links = within(menu).getAllByRole('link')
    const at = links.findIndex((link) => link.textContent === T.menu)
    expect(at).toBeGreaterThan(0)
    expect(links[at - 1]).toHaveTextContent('질문함')
    expect(links[at]?.getAttribute('href')).toBe('/organize/projects')
    await waitFor(() => expect(links[at]).toHaveAttribute('aria-current', 'page'))
    // 메뉴의 앞자리와 묶음 이름은 그대로다.
    expect(links[0]).toHaveTextContent('홈')
    expect(links[1]?.textContent).toBe(STARTER.menu)
    expect(within(menu).getAllByTestId('real-menu-group').map((group) => group.textContent)).toEqual(['① 넣기', '② 찾기·보기', '③ 정리', '④ RAG 준비', '⑤ 연결·설정', '내 PC', '기록'])
  })

  it('주소 둘이 그려진다 — 목록과 프로젝트 하나', async () => {
    const first = open('/organize/projects')
    expect(await page.findByTestId('real-projects')).toBeInTheDocument()
    expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(T.list.title)
    first.unmount()
    open(`/organize/projects/${OTHER_PROJECT}`)
    await waitFor(() => expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(OTHER_NAME))
    expect(page.getByTestId('real-project')).toBeInTheDocument()
  })

  it('프로젝트마다 자료 수와 저장소 수를 서버가 센 값으로 보이고, 여는 것만으로는 읽기만 나간다', async () => {
    const { fake } = open('/organize/projects', linkedServer())
    const table = await page.findByTestId('project-table')
    const rows = await within(table).findAllByTestId('project-row')
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([BASE_PROJECT, OTHER_PROJECT])
    expect(rows[0]).toHaveTextContent(T.list.base)
    expect(rows[0]).toHaveTextContent('474')
    expect([...rows[1]!.querySelectorAll('th, td')].slice(0, 3).map((cell) => cell.textContent)).toEqual([OTHER_NAME, '22', '1'])
    expect(within(rows[1]!).getByRole('link', { name: T.list.openLabel(OTHER_NAME) }).getAttribute('href')).toBe(`/organize/projects/${OTHER_PROJECT}`)
    expect(page.getByTestId('projects-to-starter').getAttribute('href')).toBe('/starters/project')
    expect(page.queryByText(T.list.onlyBase)).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('만든 프로젝트가 없으면 틀로 만들 수 있다고 알린다', async () => {
    open('/organize/projects', fakeProjectServer({ otherProject: false }))
    await page.findByTestId('project-table')
    expect(await page.findByText(T.list.onlyBase)).toBeInTheDocument()
  })
})

describe('프로젝트 하나', () => {
  it('묶인 것을 보인다 — 수, 어떻게 들어왔는지, 저장소, 저장소 밖 자료. 자료 탭과 저장소 탭을 여는 것만으로는 읽기만 나가고 흩어진 것을 찾지도 않는다', async () => {
    const { fake, router } = open(`/organize/projects/${OTHER_PROJECT}/items`, linkedServer())
    await waitFor(() => expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(OTHER_NAME))
    const screen = page.getByTestId('real-project')
    expect(within(screen).getByTestId('project-counts')).toHaveTextContent(T.page.counts('22', '1', '10'))
    expect(within(screen).getByRole('link', { name: H.crumb }).getAttribute('href')).toBe('/organize/projects')

    const how = await section('project-how')
    expect(within(how).getAllByRole('listitem').map((line) => line.textContent)).toEqual([T.how.frame('19'), T.how.scattered('2'), T.how.manual('1')])
    expect(how).toHaveTextContent(T.how.note)

    const items = await section('project-items')
    await waitFor(() => expect(within(items).getAllByTestId('project-item')).toHaveLength(10))
    expect(within(items).getByRole('button', { name: T.items.filterAll('10') })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(items).getByRole('button', { name: T.items.filterScattered('2') }))
    await waitFor(() => expect(within(items).getAllByTestId('project-item').map((row) => row.getAttribute('data-id'))).toEqual(INBOX_SURE))
    expect(within(items).getAllByTestId('project-item')[0]).toHaveTextContent(T.items.linkScattered)
    fireEvent.click(within(items).getByRole('button', { name: T.items.filterManual }))
    await waitFor(() => expect(within(items).getAllByTestId('project-item').map((row) => row.getAttribute('data-id'))).toEqual(['itm_inbox_00005']))

    await act(() => router.navigate(`/organize/projects/${OTHER_PROJECT}/repos`))
    const repos = await section('project-repos')
    const repo = within(repos).getByTestId('project-repo')
    expect(repo).toHaveAttribute('data-id', REPO_WEB)
    expect(repo).toHaveTextContent('loan-web')
    const sheet = within(repos).getByTestId('project-repo-sheet')
    expect(sheet).toHaveTextContent(T.repos.line('12', '12'))
    expect(sheet).toHaveTextContent(T.repos.whole)

    // 보는 프로젝트는 그대로 기본 프로젝트다: 바꾸는 단추가 있고, 누르기 전에는 바뀌지 않는다.
    expect(getActiveProject()).toBeNull()
    expect(within(screen).getByRole('button', { name: T.page.switch(OTHER_NAME) })).toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
    expect(fake.scatters()).toHaveLength(0)
    // 저장소 밖 자료의 목록은 그 프로젝트의 길로 묻는다.
    const lists = fake.calls.filter((call) => call.path === `/v1/projects/${OTHER_PROJECT}/items`)
    expect(lists.every((call) => call.method === 'GET' && call.search.includes('where=outside'))).toBe(true)
  })

  it('단추를 눌러야 위쪽 띠의 프로젝트가 바뀌고 자료 목록으로 간다', async () => {
    const { router } = open(`/organize/projects/${OTHER_PROJECT}`, linkedServer())
    fireEvent.click(await page.findByRole('button', { name: T.page.switch(OTHER_NAME) }))
    expect(getActiveProject()).toBe(OTHER_PROJECT)
    await waitFor(() => expect(router.state.location.pathname).not.toContain('/organize/projects'))
  })

  it('저장소째 빼기: 무엇이 빠지는지 먼저 묻고, 「빼기」를 눌러야 요청 하나가 나간다', async () => {
    const { fake, router } = open(`/organize/projects/${OTHER_PROJECT}/repos`, linkedServer())
    const repos = await section('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    const ask = within(repos).getByTestId('project-repo-ask')
    expect(ask).toHaveTextContent(T.repos.ask('loan-web', '12'))
    expect(fake.writes()).toHaveLength(0)
    fireEvent.click(within(ask).getByRole('button', { name: T.confirm.yes }))
    expect(await within(repos).findByTestId('project-repo-done')).toHaveTextContent(T.repos.done('loan-web', '12'))
    expect(fake.writes().map((call) => [call.method, call.path, call.body])).toEqual([['POST', `/v1/projects/${OTHER_PROJECT}/items`, { action: 'unlink', repoId: REPO_WEB }]])
    // 수를 다시 받았다. 자료는 지워지지 않았다.
    await waitFor(() => expect(page.getByTestId('project-counts')).toHaveTextContent('저장소 0 ·'))
    expect(await within(repos).findByText(T.repos.none)).toBeInTheDocument()
    expect(fake.items.filter((item) => item.repoId === REPO_WEB)).toHaveLength(12)
    await act(() => router.navigate(`/organize/projects/${OTHER_PROJECT}/items`))
    expect(await section('project-how')).toHaveTextContent(T.how.excluded('12'))
  })

  it('저장소 밖 자료를 골라 뺀다 — 묻고, 고른 id 만 보낸다. 그만두면 아무것도 나가지 않는다', async () => {
    const { fake } = open(`/organize/projects/${OTHER_PROJECT}/items`, linkedServer())
    const items = await section('project-items')
    fireEvent.click(await within(items).findByRole('checkbox', { name: T.items.check('loan-api_배포절차.md') }))
    fireEvent.click(within(items).getByRole('checkbox', { name: T.items.check('점심 차림표.txt') }))
    fireEvent.click(within(items).getByTestId('project-items-unlink'))
    const ask = within(items).getByTestId('project-items-ask')
    expect(ask).toHaveTextContent(T.items.ask('2'))
    fireEvent.click(within(ask).getByRole('button', { name: T.confirm.no }))
    expect(fake.writes()).toHaveLength(0)

    fireEvent.click(within(items).getByTestId('project-items-unlink'))
    fireEvent.click(within(within(items).getByTestId('project-items-ask')).getByRole('button', { name: T.confirm.yes }))
    expect(await within(items).findByTestId('project-items-done')).toHaveTextContent(T.items.done('2'))
    expect(fake.writes().map((call) => call.body)).toEqual([{ action: 'unlink', itemIds: ['itm_inbox_00001', 'itm_inbox_00005'] }])
    await waitFor(() => expect(within(items).getAllByTestId('project-item')).toHaveLength(8))
    expect(fake.links.get(OTHER_PROJECT)?.size).toBe(20)
  })

  it('흩어진 것 다시 찾기: 눌러야 찾고, 확실만 미리 체크하고, 고른 것을 눌러야 잇는다. 뺀 것과 이미 이은 것은 다시 올리지 않는다', async () => {
    const fake = linkedServer()
    // loan-api 저장소가 묶여 있어야 단서가 나온다.
    const set = fake.links.get(OTHER_PROJECT)!
    for (const item of fake.items) if (item.repoId === REPO_API) set.add(item.id)
    // 확실 묶음의 하나는 이미 이었고(위), 하나는 전에 뺐다.
    set.delete(INBOX_SURE[1]!)
    fake.excluded.set(OTHER_PROJECT, new Set([INBOX_SURE[1]!]))
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)

    const again = await section('project-again')
    expect(again).toHaveTextContent(T.again.lead)
    expect(fake.scatters()).toHaveLength(0)
    fireEvent.click(within(again).getByTestId('project-again-go'))
    const result = await within(again).findByTestId('project-again-result')
    // 찾는 요청에는 프로젝트 id 만 실린다(이름 · 뼈대 id 없음).
    expect(fake.scatters().map((call) => [call.method, call.path, call.search])).toEqual([['GET', '/v1/scattered', `?projectId=${OTHER_PROJECT}`]])
    const bundles = within(result).getAllByTestId('starter-bundle')
    // 확실 묶음(둘 다 이었거나 뺀 것)은 나오지 않는다.
    expect(bundles.map((line) => [line.getAttribute('data-key'), line.getAttribute('data-answer')])).toEqual([
      [BUNDLE_LIKELY, 'none'],
      [BUNDLE_ASK, 'none'],
    ])
    expect(within(result).queryByTestId('project-again-link')).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)

    fireEvent.click(within(bundles[0]!).getByRole('button', { name: /^이 프로젝트 것/ }))
    fireEvent.click(within(result).getByTestId('project-again-link'))
    expect(await within(again).findByTestId('project-again-linked')).toHaveTextContent(T.again.linked('1'))
    // 틀의 실행 표시 없이, 흩어진 것이라는 표시로 잇는다.
    expect(fake.writes().map((call) => call.body)).toEqual([{ action: 'link', itemIds: INBOX_LIKELY, via: 'scattered' }])
    expect(fake.marks.get(OTHER_PROJECT)?.get(INBOX_LIKELY[0]!)).toEqual({ via: 'scattered', run: null })
    expect(within(again).queryByTestId('project-again-result')).not.toBeInTheDocument()
    // 고른 것은 브라우저 기억에 적지 않는다.
    expect(readStarter().draft).toBeNull()
  })

  it('다시 찾아도 나오는 것이 없으면 그렇게 적는다(틀의 "넘어가면 됩니다"라는 말을 쓰지 않는다)', async () => {
    const { fake } = open(`/organize/projects/${OTHER_PROJECT}/items`, linkedServer())
    const again = await section('project-again')
    fireEvent.click(within(again).getByTestId('project-again-go'))
    expect(await within(again).findByTestId('project-again-empty')).toHaveTextContent(T.again.empty)
    expect(again).not.toHaveTextContent('넘어가면')
    expect(within(again).queryByTestId('project-again-link')).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('다른 화면에서 자료를 뺀 뒤 돌아오면 옛 수를 잠깐도 보이지 않는다(받는 중으로 시작한다)', async () => {
    const fake = linkedServer()
    const first = open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    await waitFor(() => expect(page.getByTestId('project-counts')).toHaveTextContent(T.page.counts('22', '1', '10')))
    // 같은 앱 안에서 목록으로 갔다가(화면을 떠남) 그 사이 서버에서 자료가 모두 빠졌다.
    await act(() => first.router.navigate('/organize/projects'))
    await page.findByTestId('real-projects')
    fake.links.set(OTHER_PROJECT, new Set())
    await act(() => first.router.navigate(`/organize/projects/${OTHER_PROJECT}/items`))
    // 돌아온 첫 그림에 옛 수가 없다.
    expect(page.queryByTestId('project-counts')).not.toBeInTheDocument()
    expect(page.queryByTestId('project-remove-not-empty')).not.toBeInTheDocument()
    await waitFor(() => expect(page.getByTestId('project-counts')).toHaveTextContent(T.page.counts('0', '0', '0')))
    expect(within(page.getByTestId('project-remove')).getByRole('button', { name: T.remove.open })).toBeInTheDocument()
  })

  it('이름 바꾸기: 같은 이름이 있으면 알리고, 되면 제목이 바뀐다', async () => {
    const fake = linkedServer()
    fake.projects.push({ id: 'prj_third', name: '연체 알림 정리', isDefault: false, createdAt: '2026-12-11T00:00:00.000Z' })
    open(`/organize/projects/${OTHER_PROJECT}`, fake)
    fireEvent.click(await page.findByRole('button', { name: T.rename.open }))
    const box = page.getByRole('textbox', { name: T.rename.label })
    expect(box).toHaveValue(OTHER_NAME)
    fireEvent.change(box, { target: { value: '연체 알림 정리' } })
    fireEvent.click(page.getByRole('button', { name: T.rename.save }))
    expect(await page.findByTestId('project-rename-clash')).toHaveTextContent(T.rename.clash('연체 알림 정리'))

    fireEvent.change(page.getByRole('textbox', { name: T.rename.label }), { target: { value: '반납 안내 문구' } })
    fireEvent.click(page.getByRole('button', { name: T.rename.save }))
    expect(await page.findByText(T.rename.done)).toBeInTheDocument()
    await waitFor(() => expect(page.getByRole('heading', { level: 1 })).toHaveTextContent('반납 안내 문구'))
    expect(fake.writes().map((call) => [call.method, call.path])).toEqual([
      ['PATCH', `/v1/projects/${OTHER_PROJECT}`],
      ['PATCH', `/v1/projects/${OTHER_PROJECT}`],
    ])
  })

  it('자료가 이어진 프로젝트는 모두 빼고 지운다: 몇 개를 빼는지 묻고, 누르면 기본 프로젝트로 바꾼 뒤 빼기와 지우기가 차례로 나간다', async () => {
    setActiveProject(OTHER_PROJECT)
    const { fake } = open(`/organize/projects/${OTHER_PROJECT}/items`, linkedServer())
    const remove = await section('project-remove')
    expect(within(remove).getByTestId('project-remove-not-empty')).toHaveTextContent(T.remove.notEmpty('22'))
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.openAll }))
    const ask = within(remove).getByTestId('project-remove-ask')
    expect(within(ask).getAllByRole('listitem').map((line) => line.textContent)).toEqual(T.remove.askAll(OTHER_NAME, '22'))
    expect(fake.writes()).toHaveLength(0)
    const before = fake.items.length
    fireEvent.click(within(ask).getByRole('button', { name: T.remove.yes }))
    expect(await page.findByTestId('project-deleted')).toHaveTextContent(T.list.deleted(OTHER_NAME))
    expect(fake.writes().map((call) => [call.method, call.path, call.body, call.project])).toEqual([
      ['POST', `/v1/projects/${OTHER_PROJECT}/items`, { action: 'unlink', all: true }, null],
      ['DELETE', `/v1/projects/${OTHER_PROJECT}`, null, null],
    ])
    expect(fake.items).toHaveLength(before)
  })

  it('모두 뺀 뒤 지우기가 거절되면, 이미 뺀 수를 숨기지 않는다', async () => {
    const fake = linkedServer()
    fake.hooks.failDelete = () => true
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const remove = await section('project-remove')
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.openAll }))
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.yes }))
    expect(await within(remove).findByTestId('project-remove-refused')).toHaveTextContent(T.remove.emptied('22'))
  })

  it('빈 프로젝트 지우기: 묻고, 보던 프로젝트면 먼저 기본으로 바꾸고, 지운 뒤 목록에서 알린다. 그 프로젝트의 기억도 지운다', async () => {
    const fake = fakeProjectServer()
    setActiveProject(OTHER_PROJECT)
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_WEB] })
    const { router } = open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const remove = await section('project-remove')
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.open }))
    const ask = within(remove).getByTestId('project-remove-ask')
    expect(within(ask).getAllByRole('listitem').map((line) => line.textContent)).toEqual(T.remove.ask(OTHER_NAME))
    expect(fake.writes()).toHaveLength(0)

    fireEvent.click(within(ask).getByRole('button', { name: T.remove.yes }))
    expect(await page.findByTestId('project-deleted')).toHaveTextContent(T.list.deleted(OTHER_NAME))
    expect(router.state.location.pathname).toBe('/organize/projects')
    const sent = fake.writes()
    expect(sent.map((call) => [call.method, call.path])).toEqual([['DELETE', `/v1/projects/${OTHER_PROJECT}`]])
    // 지우는 요청에도, 그 뒤의 요청에도 지운 프로젝트의 id 가 실리지 않았다.
    expect(sent[0]?.project).toBeNull()
    const after = fake.calls.slice(fake.calls.indexOf(sent[0]!))
    expect(after.every((call) => call.project === null)).toBe(true)
    expect(getActiveProject()).toBeNull()
    expect(fake.projects.map((row) => row.id)).toEqual([BASE_PROJECT])
    expect(readStarter().draft).toBeNull()
    expect(within(await page.findByTestId('project-table')).getAllByTestId('project-row')).toHaveLength(1)
  })

  it('지우기를 서버가 거절하면(그 사이 자료가 이어짐) 그렇게 알리고 프로젝트는 남는다', async () => {
    const fake = fakeProjectServer()
    fake.hooks.failDelete = () => true
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const remove = await section('project-remove')
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.open }))
    fireEvent.click(within(within(remove).getByTestId('project-remove-ask')).getByRole('button', { name: T.remove.yes }))
    const refused = await within(remove).findByTestId('project-remove-refused')
    expect(refused).toHaveTextContent(T.remove.refused)
    expect(refused).toHaveTextContent('자료가 이어진 프로젝트는 지울 수 없습니다')
    expect(fake.projects.some((row) => row.id === OTHER_PROJECT)).toBe(true)
  })

  it('기본 프로젝트는 이름 바꾸기 · 빼기 · 다시 찾기 · 지우기가 없다', async () => {
    const { fake } = open(`/organize/projects/${BASE_PROJECT}/items`, linkedServer())
    await waitFor(() => expect(page.getByTestId('real-project')).toHaveTextContent(T.page.baseNote))
    const screen = page.getByTestId('real-project')
    await within(await section('project-items')).findAllByTestId('project-item')
    expect(within(screen).queryByTestId('project-rename')).not.toBeInTheDocument()
    expect(within(screen).queryByTestId('project-again')).not.toBeInTheDocument()
    expect(within(screen).queryByTestId('project-remove')).not.toBeInTheDocument()
    expect(within(screen).queryByRole('button', { name: /빼기/ })).not.toBeInTheDocument()
    expect(within(screen).queryAllByRole('checkbox')).toHaveLength(0)
    expect(fake.writes()).toHaveLength(0)
  })

  it('없는 프로젝트의 주소는 그렇게 알리고 목록으로 가는 길을 준다', async () => {
    open('/organize/projects/prj_nobody')
    expect(await page.findByTestId('project-not-found')).toHaveTextContent(T.page.notFound)
    expect(page.getByRole('link', { name: T.page.back }).getAttribute('href')).toBe('/organize/projects')
  })
})

describe('「시작하기」에서 오는 길', () => {
  it('선반의 끝낸 줄에서 「프로젝트」 화면으로 갈 수 있다', async () => {
    const fake = linkedServer()
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_WEB], done: { repoIds: [REPO_WEB], sourceIds: [] }, linked: 12, run: RUN })
    open('/starters', fake)
    const draft = await page.findByTestId('starter-draft')
    await waitFor(() => expect(draft).toHaveTextContent(OTHER_NAME))
    fireEvent.click(within(draft).getByRole('button', { name: STARTER.shelf.setAside }))
    const list = await page.findByTestId('starter-done-list')
    expect(within(list).getByRole('link', { name: STARTER.shelf.doneProject }).getAttribute('href')).toBe(`/organize/projects/${OTHER_PROJECT}`)
    await act(async () => {})
  })
})

describe('검토 뒤에 고친 것', () => {
  it('저장소째 뺀 뒤에는 그 프로젝트의 하다 만 틀이 그 저장소를 이미 이은 것으로 적어 두지 않는다', async () => {
    const fake = linkedServer()
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_WEB, REPO_API], done: { repoIds: [REPO_WEB], sourceIds: [] }, linked: 12, run: RUN, scatterDone: true })
    open(`/organize/projects/${OTHER_PROJECT}/repos`, fake)
    const repos = await section('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    fireEvent.click(within(within(repos).getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    await within(repos).findByTestId('project-repo-done')
    // 틀로 돌아와 묶으면 그 저장소도 다시 잇는다(건너뛰지 않는다).
    expect(readStarter().draft).toMatchObject({ projectId: OTHER_PROJECT, repoIds: [REPO_WEB, REPO_API], done: { repoIds: [], sourceIds: [] }, scatterDone: false })
  })

  it('다른 프로젝트의 하다 만 틀은 건드리지 않는다', async () => {
    const fake = linkedServer()
    saveDraft({ step: 'bind', projectId: 'prj_third', tried: true, repoIds: [REPO_WEB], done: { repoIds: [REPO_WEB], sourceIds: [] }, linked: 12, run: RUN })
    open(`/organize/projects/${OTHER_PROJECT}/repos`, fake)
    const repos = await section('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    fireEvent.click(within(within(repos).getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    await within(repos).findByTestId('project-repo-done')
    expect(readStarter().draft?.done).toEqual({ repoIds: [REPO_WEB], sourceIds: [] })
  })

  it('빼기 물음은 뺀 자료가 다시 찾기에 올라오지 않는다는 것을 누르기 전에 말한다', async () => {
    open(`/organize/projects/${OTHER_PROJECT}/repos`, linkedServer())
    const repos = await section('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    expect(within(repos).getByTestId('project-repo-ask')).toHaveTextContent("'흩어진 것 다시 찾기'에 다시 올라오지 않습니다")
    expect(T.items.ask('2')).toContain("'흩어진 것 다시 찾기'에 다시 올라오지 않습니다")
  })

  it('단추가 사라지는 자리에서 초점이 문서 맨 위로 떨어지지 않는다: 물음 상자 → (그만두기) 여는 단추 → (빼기) 결과 줄', async () => {
    const { router } = open(`/organize/projects/${OTHER_PROJECT}/repos`, linkedServer())
    const repos = await section('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    const ask = within(repos).getByTestId('project-repo-ask')
    expect(document.activeElement).toBe(ask)
    fireEvent.click(within(ask).getByRole('button', { name: T.confirm.no }))
    expect(document.activeElement).toBe(within(repos).getByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    fireEvent.click(within(repos).getByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    fireEvent.click(within(within(repos).getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    const done = await within(repos).findByTestId('project-repo-done')
    expect(document.activeElement).toBe(done)

    await act(() => router.navigate(`/organize/projects/${OTHER_PROJECT}/items`))
    // 다시 찾기: 찾은 뒤에는 결과 상자, 닫으면 여는 단추.
    const again = await section('project-again')
    fireEvent.click(within(again).getByTestId('project-again-go'))
    const result = await within(again).findByTestId('project-again-result')
    expect(document.activeElement).toBe(result)
    fireEvent.click(within(result).getByRole('button', { name: T.again.close }))
    expect(document.activeElement).toBe(within(again).getByTestId('project-again-go'))
  })

  it('[아님]이라 한 묶음은 다시 찾아도 미리 체크되지 않는다(이 브라우저가 프로젝트마다 열쇠만 기억한다)', async () => {
    const fake = linkedServer()
    const set = fake.links.get(OTHER_PROJECT)!
    for (const item of fake.items) if (item.repoId === REPO_API) set.add(item.id)
    for (const id of INBOX_SURE) set.delete(id)
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const again = await section('project-again')
    fireEvent.click(within(again).getByTestId('project-again-go'))
    let result = await within(again).findByTestId('project-again-result')
    const sure = () => within(result).getAllByTestId('starter-bundle').find((line) => line.getAttribute('data-key') === BUNDLE_SURE)!
    expect(sure().getAttribute('data-answer')).toBe('yes')
    fireEvent.click(within(sure()).getByRole('button', { name: /^아님/ }))
    expect(sure().getAttribute('data-answer')).toBe('no')
    expect(readProjectNo(OTHER_PROJECT)).toEqual([BUNDLE_SURE])
    fireEvent.click(within(result).getByRole('button', { name: T.again.close }))
    fireEvent.click(within(again).getByTestId('project-again-go'))
    result = await within(again).findByTestId('project-again-result')
    expect(sure().getAttribute('data-answer')).toBe('no')
    expect(within(result).queryByTestId('project-again-link')).not.toBeInTheDocument()
    // [아님]을 풀면 기억에서도 빠진다. 다른 프로젝트의 것은 섞이지 않는다.
    fireEvent.click(within(sure()).getByRole('button', { name: /^아님/ }))
    expect(readProjectNo(OTHER_PROJECT)).toEqual([])
    expect(fake.writes()).toHaveLength(0)
  })

  it('이어진 저장소도 문서도 없는 프로젝트에서 다시 찾으면 까닭을 제 말로 적는다(뼈대라는 낱말을 쓰지 않는다)', async () => {
    const fake = fakeProjectServer({ otherProject: true, scattered: true })
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const again = await section('project-again')
    fireEvent.click(within(again).getByTestId('project-again-go'))
    expect(await within(again).findByTestId('project-again-no-frame')).toHaveTextContent(T.again.noFrame)
    expect(again).not.toHaveTextContent('뼈대')
    expect(within(again).queryByTestId('project-again-empty')).not.toBeInTheDocument()
  })

  it('보던 프로젝트의 지우기가 거절되면 위쪽 띠의 프로젝트를 돌려놓고 그렇게 알린다', async () => {
    const fake = fakeProjectServer()
    fake.hooks.failDelete = () => true
    setActiveProject(OTHER_PROJECT)
    open(`/organize/projects/${OTHER_PROJECT}/items`, fake)
    const remove = await section('project-remove')
    fireEvent.click(within(remove).getByRole('button', { name: T.remove.open }))
    expect(document.activeElement).toBe(within(remove).getByTestId('project-remove-ask'))
    fireEvent.click(within(within(remove).getByTestId('project-remove-ask')).getByRole('button', { name: T.remove.yes }))
    const refused = await within(remove).findByTestId('project-remove-refused')
    expect(refused).toHaveTextContent(T.remove.switchedBack(OTHER_NAME))
    expect(getActiveProject()).toBe(OTHER_PROJECT)
    expect(fake.projects.some((row) => row.id === OTHER_PROJECT)).toBe(true)
  })

  it('이름 바꾸기: 거절된 뒤 칸을 고치면 같은 이름 알림이 사라진다(새로 친 이름이 이미 있다고 말하지 않는다)', async () => {
    const fake = linkedServer()
    fake.projects.push({ id: 'prj_third', name: '연체 알림 정리', isDefault: false, createdAt: '2026-12-11T00:00:00.000Z' })
    open(`/organize/projects/${OTHER_PROJECT}`, fake)
    fireEvent.click(await page.findByRole('button', { name: T.rename.open }))
    fireEvent.change(page.getByRole('textbox', { name: T.rename.label }), { target: { value: '연체 알림 정리' } })
    fireEvent.click(page.getByRole('button', { name: T.rename.save }))
    await page.findByTestId('project-rename-clash')
    fireEvent.change(page.getByRole('textbox', { name: T.rename.label }), { target: { value: '반납 안내 문구' } })
    await waitFor(() => expect(page.queryByTestId('project-rename-clash')).not.toBeInTheDocument())
  })

  it("들어온 길의 이름에 '틀'을 싣지 않는다(이 화면의 다시 찾기로 이은 것도 같은 줄에 든다)", () => {
    for (const text of [T.how.frame('1'), T.how.scattered('1'), T.items.linkFrame, T.items.linkScattered]) expect(text).not.toContain('틀')
  })
})

describe('문장', () => {
  it('걸리는 시간의 어림과 옛 낱말을 적지 않는다', () => {
    const texts: string[] = []
    const walk = (value: unknown): void => {
      if (typeof value === 'string') texts.push(value)
      else if (typeof value === 'function') walk((value as (...args: string[]) => unknown)('가', '나', '다', '라'))
      else if (Array.isArray(value)) value.forEach(walk)
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk)
    }
    walk(PROJECTS)
    expect(texts.length).toBeGreaterThan(50)
    for (const text of texts) {
      expect(text).not.toMatch(/\d+\s*(분|초|시간)/)
      expect(text).not.toMatch(/약 |쯤|정도 걸/)
      expect(text).not.toContain('RAG화')
      expect(text).not.toContain('추천')
    }
  })
})
