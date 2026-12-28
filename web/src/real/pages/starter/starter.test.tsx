import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import { getActiveProject, setActiveProject } from '../../api/classify'
import { STARTER_MAX_REPOS, STARTER_STORAGE_KEY, clearDraft, readProjectNo, readStarter, resetStarterForTest, saveDraft, scatterIds } from '../../starter/memory'
import { PROJECTS } from '../../project/text'
import { DONE } from '../../starter/done-text'
import { FRAME } from '../../starter/frame-text'
import { STARTER, josa } from '../../starter/text'
import { apiAt, fail, quietServer, renderRealApp } from '../../test/render'
import {
  BUNDLE_ASK,
  BUNDLE_LIKELY,
  BUNDLE_SURE,
  INBOX_LIKELY,
  INBOX_SURE,
  NEW_NAME,
  OTHER_PROJECT,
  REPO_API,
  REPO_EMPTY,
  REPO_WEB,
  SOURCE_DOCS,
  fakeStarterServer,
  type FakeLinkBody,
  type FakeOptions,
} from '../../test/starter-fixtures'
import { overviewDocs } from '../project/project-fixtures'

/** 「시작하기」 — 선반과 틀 '프로젝트 만들기'. 값은 모두 지어낸 것이다(도서관 대출 업무) */

function open(path: string, options: FakeOptions = {}, fake = fakeStarterServer(options)) {
  const view = renderRealApp(path, [...quietServer(), ...fake.handlers])
  return { fake, ...view }
}

const repoBox = (name: string) => page.findByRole('checkbox', { name: STARTER.frame2.checkRepo(name) })
const sourceBox = (name: string) => page.findByRole('checkbox', { name: STARTER.frame2.checkSource(name) })

async function typeName(name = NEW_NAME) {
  fireEvent.change(await page.findByRole('textbox', { name: STARTER.name.label }), { target: { value: name } })
  fireEvent.click(page.getByRole('button', { name: STARTER.name.next }))
}

/** 준 것만 체크된 채로 만든다(이름이 닿아 미리 체크된 것은 푼다) */
async function pickOnly(repos: string[], sources: string[] = []) {
  for (const name of repos) if (!((await repoBox(name)) as HTMLInputElement).checked) fireEvent.click(await repoBox(name))
  await waitFor(() => expect(page.queryByText('불러오는 중…')).not.toBeInTheDocument())
  const want = [...repos.map((name) => STARTER.frame2.checkRepo(name)), ...sources.map((name) => STARTER.frame2.checkSource(name))]
  for (const box of within(page.getByTestId('starter-frame')).getAllByRole<HTMLInputElement>('checkbox')) {
    if (!box.disabled && box.checked !== want.includes(box.getAttribute('aria-label') ?? '')) fireEvent.click(box)
  }
}

const countsLine = (repos: string, docs: string) => `${DONE.repos}${repos}${DONE.docs}${docs}`

/** 이름을 넣고, 저장소와 폴더를 고르고, 걸음 3(흩어진 것 찾기)의 답이 온 데까지 간다 */
async function toScatter(repos: string[] = ['loan-api'], sources: string[] = []) {
  await typeName()
  await pickOnly(repos, sources)
  fireEvent.click(page.getByRole('button', { name: FRAME.next }))
  await page.findByTestId('starter-scatter-next')
  return page.getByTestId('starter-scatter')
}

/** 걸음 3에서 「다음」을 눌러 묶기 전 확인 화면으로 간다(걸음 3에서 체크된 것은 그대로 들고 간다) */
async function scatterNext() {
  fireEvent.click(await page.findByTestId('starter-scatter-next'))
  return page.findByTestId('starter-summary')
}

/** 이름을 넣고, 저장소와 폴더를 고르고, 걸음 3을 지나 묶기 전 확인 화면까지 간다 */
async function toBind(repos: string[] = ['loan-api'], sources: string[] = []) {
  await toScatter(repos, sources)
  return scatterNext()
}

const bundleLine = (key: string) => page.getByTestId('starter-scatter').querySelector<HTMLElement>(`[data-testid="starter-bundle"][data-key="${key}"]`)!
const linkBody = (call: { body: unknown }) => call.body as FakeLinkBody
const headLine = () => page.getByTestId('starter-head-line')

afterEach(() => {
  // 전역 값을 남기면 다음 시험의 요청에 X-Project 가 샌다.
  resetStarterForTest()
  setActiveProject(null)
})

describe('메뉴의 「시작하기」', () => {
  it('홈 바로 아래에 번호 없이 있고, 틀 안에서도 켜져 있다. 메뉴의 묶음 이름은 그대로 여섯이다', async () => {
    open('/starters/project')
    const menu = await page.findByTestId('real-menu')
    const links = within(menu).getAllByRole('link')
    expect(links[0]).toHaveTextContent('홈')
    expect(links[1]).toHaveTextContent(STARTER.menu)
    expect(links[1]?.textContent).toBe('시작하기')
    expect(links[1]?.getAttribute('href')).toBe('/starters')
    await waitFor(() => expect(links[1]).toHaveAttribute('aria-current', 'page'))
    expect(links[0]).not.toHaveAttribute('aria-current')
    expect(within(menu).getAllByTestId('real-menu-group').map((group) => group.textContent)).toEqual(['① 넣기', '② 찾기·보기', '③ 정리', '④ RAG 준비', '⑤ 연결·설정', '내 PC', '기록'])
  })
})

describe('선반', () => {
  it('틀 카드는 하나이고, 무엇을 하는지 · 엮는 기능 · 묻는 것을 적는다. 곧 생길 틀은 누를 수 없는 글 한 줄이다', async () => {
    const { fake } = open('/starters')
    const shelf = await page.findByTestId('real-starters')
    expect(within(shelf).getByRole('heading', { level: 1 })).toHaveTextContent(STARTER.shelf.title)
    expect(shelf.querySelectorAll('[data-testid^="starter-card-"]')).toHaveLength(1)
    const card = within(shelf).getByTestId('starter-card-project')
    expect(card).toHaveTextContent(STARTER.card.title)
    expect(card).toHaveTextContent(STARTER.card.what)
    expect([...card.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(['묻는 것', '엮는 기능', '끝나면'])
    expect(card).toHaveTextContent('세 가지 — 이름, 저장소와 폴더, 흩어진 것 가운데 이 프로젝트 것')
    expect(card).toHaveTextContent('프로젝트 만들기 · 자료를 프로젝트에 잇기 · 흩어진 것 찾기')
    // 걸음 3이 생겼으므로 '곧 생긴다'는 말은 카드에 없다.
    expect(card).not.toHaveTextContent('곧 생깁니다')
    expect(within(card).getByRole('link', { name: STARTER.card.start }).getAttribute('href')).toBe('/starters/project')

    const soon = within(shelf).getByTestId('starter-soon')
    expect(soon).toHaveTextContent(STARTER.shelf.soonLine)
    expect(soon.querySelectorAll('a, button, input')).toHaveLength(0)
    expect(soon.tagName).toBe('P')

    expect(within(shelf).queryByTestId('starter-draft')).not.toBeInTheDocument()
    expect(within(shelf).queryByTestId('starter-done-list')).not.toBeInTheDocument()
    await waitFor(() => expect(fake.calls.length).toBeGreaterThan(0))
    expect(fake.writes()).toHaveLength(0)
  })

  it('받은 자료가 하나도 없으면 「시작」 대신 넣기로 가는 길을 보인다', async () => {
    open('/starters', { noRepos: true, docItems: 0 })
    const need = await page.findByTestId('starter-need-data')
    expect(need).toHaveTextContent(STARTER.card.needData)
    expect(within(need).getByRole('link', { name: STARTER.card.toAdd }).getAttribute('href')).toBe('/ingest/drop')
    expect(page.queryByRole('link', { name: STARTER.card.start })).not.toBeInTheDocument()
  })
})

describe('걸음 1 · 이름', () => {
  it('칸은 비어 있고, 빈 값과 같은 이름에서는 다음으로 가지 못한다. 80자까지만 들어간다', async () => {
    const { fake } = open('/starters/project', { otherProject: true })
    const input = await page.findByRole('textbox', { name: STARTER.name.label })
    expect(input).toHaveValue('')
    expect(input).not.toHaveAttribute('placeholder')
    expect(input).toHaveAttribute('maxlength', '80')
    const next = page.getByRole('button', { name: STARTER.name.next })
    expect(next).toBeDisabled()
    expect(page.getByTestId('real-starter-project')).toHaveTextContent(STARTER.frame.promise)

    fireEvent.change(input, { target: { value: '   ' } })
    expect(next).toBeDisabled()

    // 프로젝트 목록을 받은 뒤에는 같은 이름을 미리 막는다(서버처럼 글자 그대로 견준다).
    await page.findByTestId('project-picker')
    fireEvent.change(input, { target: { value: ' 반납 안내 개편 ' } })
    const clash = await page.findByRole('alert')
    expect(clash).toHaveTextContent(STARTER.name.clash('반납 안내 개편'))
    // 이미 있는 그 프로젝트로 갈 수 있다.
    expect(within(clash).getByRole('link', { name: STARTER.name.openTaken })).toHaveAttribute('href', '/organize/projects/prj_other')
    expect(next).toBeDisabled()

    fireEvent.change(input, { target: { value: '반납 안내 개편 2' } })
    expect(page.queryByRole('alert')).not.toBeInTheDocument()
    expect(next).toBeEnabled()
    fireEvent.click(next)
    expect(await page.findByTestId('starter-frame')).toBeInTheDocument()
    expect(readStarter().draft).toMatchObject({ step: 'frame', name: '반납 안내 개편 2', projectId: null })
    expect(fake.writes()).toHaveLength(0)
  })

  it('형식은 한 줄로만 알리고, [바꾸기]를 누르면 고른다. 고른 것은 초안에 남아 다시 들어와도 보인다', async () => {
    const { fake } = open('/starters/project')
    expect(await page.findByTestId('starter-type')).toHaveTextContent(STARTER.name.typeLine)
    fireEvent.click(page.getByRole('button', { name: STARTER.name.typeChangeLabel }))
    const type = page.getByRole('combobox', { name: STARTER.name.type })
    expect(type).toHaveFocus()
    expect(type).toHaveValue('')
    expect(within(type).getAllByRole('option').map((one) => one.textContent)).toEqual(['알아서', '개발', '기본'])
    fireEvent.change(type, { target: { value: 'basic' } })
    await toBind(['loan-api'])
    expect(readStarter().draft?.type).toBe('basic')
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.creates().map((call) => call.body)).toEqual([{ name: NEW_NAME, type: 'basic' }])
  })

  it('전에 고른 형식이 있으면 펼친 채로 보인다', async () => {
    saveDraft({ step: 'name', name: NEW_NAME, type: 'dev' })
    open('/starters/project')
    expect(await page.findByRole('combobox', { name: STARTER.name.type })).toHaveValue('dev')
    expect(page.getByRole('textbox', { name: STARTER.name.label })).toHaveFocus()
  })

  it('걸음 띠는 네 칸이고 셋째 칸도 지나가는 걸음이다("(곧)"이 아니다). 칸은 링크도 단추도 아니다', async () => {
    open('/starters/project')
    const band = await page.findByTestId('starter-steps')
    const cells = within(band).getAllByRole('listitem')
    expect(cells.map((cell) => cell.getAttribute('data-state'))).toEqual(['now', 'plain', 'plain', 'plain'])
    expect(cells[0]).toHaveAttribute('aria-current', 'step')
    expect(cells[0]).toHaveTextContent('1 · 이름')
    expect(cells[2]?.textContent).toBe('→3 · 흩어진 것 찾기')
    expect(band.textContent).not.toContain('(곧)')
    // 목록 항목에는 뜻이 없는 속성을 붙이지 않는다. 띠의 이름도 '네 걸음'이라고 하지 않는다.
    expect(cells[2]).not.toHaveAttribute('aria-disabled')
    expect(band).toHaveAccessibleName(STARTER.frame.bandLabel)
    expect(STARTER.frame.bandLabel).not.toContain('네 걸음')
    expect(cells[3]).toHaveTextContent('4 · 묶기')
    expect(band.querySelectorAll('a, button')).toHaveLength(0)
    expect(band.textContent).not.toMatch(/[①②③④⑤]/)

    await typeName()
    await page.findByTestId('starter-frame')
    const after = within(page.getByTestId('starter-steps')).getAllByRole('listitem')
    expect(after.map((cell) => cell.getAttribute('data-state'))).toEqual(['done', 'now', 'plain', 'plain'])
    expect(after[0]).toHaveTextContent(`1 · 이름 — ${NEW_NAME}`)
    expect(after[3]).toHaveTextContent('4 · 묶기')

    // 걸음 3에서는 셋째 칸이 지금이고, 묶기에서는 마친 칸이 되어 답이 붙는다.
    fireEvent.click(await repoBox('loan-web'))
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    await page.findByTestId('starter-scatter-next')
    const third = within(page.getByTestId('starter-steps')).getAllByRole('listitem')
    expect(third.map((cell) => cell.getAttribute('data-state'))).toEqual(['done', 'done', 'now', 'plain'])
    expect(third[2]).toHaveAttribute('aria-current', 'step')
    await scatterNext()
    const fourth = within(page.getByTestId('starter-steps')).getAllByRole('listitem')
    expect(fourth.map((cell) => cell.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'now'])
    expect(fourth[2]).toHaveTextContent(`3 · 흩어진 것 찾기 — ${FRAME.bandScatterNone}`)
  })
})

describe('걸음 2 · 뼈대', () => {
  it('이름이 같은 저장소는 안의 길까지 붙인 이름으로 가리고, 원격 주소가 같은 옛 사본을 알린다', async () => {
    const fake = fakeStarterServer()
    const [api, web] = [fake.repos.find((one) => one.id === REPO_API)!, fake.repos.find((one) => one.id === REPO_WEB)!]
    Object.assign(api, { label: 'work/loan-api' })
    Object.assign(web, { name: 'loan-api', label: 'old/loan-api', remoteUrl: api.remoteUrl })
    open('/starters/project', {}, fake)
    await typeName()
    const now = (await repoBox('work/loan-api')).closest('tr')!
    const old = (await repoBox('old/loan-api')).closest('tr')!
    expect(within(now).getByTestId('starter-repo-copies').textContent).toBe(PROJECTS.copies.same('old/loan-api'))
    expect(within(old).getByTestId('starter-repo-copies').textContent).toBe(`${PROJECTS.copies.same('work/loan-api')} · ${PROJECTS.copies.older}`)
  })

  it('받은 저장소와 폴더가 서버가 센 수와 함께 나오고, 이름이 닿는 것만 미리 체크된다', async () => {
    open('/starters/project')
    await typeName()
    const repos = await page.findByTestId('starter-repos')
    await waitFor(() => expect(repos).toHaveTextContent('450'))
    expect(repos).toHaveTextContent(`${FRAME.reposGroup} · ${FRAME.groupCount('0', '3', true)}`)
    const rows = within(repos).getAllByTestId('starter-repo')
    // 마지막 커밋이 새것부터, 커밋이 없는 것은 뒤.
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([REPO_API, REPO_WEB, REPO_EMPTY])
    expect(rows[0]).toHaveTextContent('loan-api')
    expect(rows[0]).toHaveTextContent('C:\\sandbox\\work\\loan-api')
    expect(rows[1]).toHaveTextContent('12')
    expect(rows[2]).toHaveTextContent(FRAME.whyEmpty)
    expect(within(rows[2]!).getByRole('checkbox')).toBeDisabled()

    const sources = page.getByTestId('starter-sources')
    const sourceRows = within(sources).getAllByTestId('starter-source')
    expect(sourceRows.map((row) => row.getAttribute('data-id'))).toEqual([SOURCE_DOCS])
    expect(sourceRows[0]).toHaveTextContent('대출 문서')
    expect(sourceRows[0]).toHaveTextContent('7')

    // 이름 「대출 API 개편」에서 남는 낱말은 '대출'뿐이다. 그 말이 이름에 든 폴더만 미리 체크되고 까닭이 붙는다.
    await waitFor(() => expect(within(sourceRows[0]!).getByRole('checkbox')).toBeChecked())
    expect(sourceRows[0]).toHaveTextContent(FRAME.whyWords('대출'))
    for (const box of within(repos).getAllByRole('checkbox')) expect(box).not.toBeChecked()
    expect(readStarter().draft?.touched).toBe(false)
    fireEvent.click(await sourceBox('대출 문서'))
    const next = page.getByRole('button', { name: FRAME.next })
    expect(next).toBeDisabled()
    expect(page.getByTestId('starter-none')).toHaveTextContent(STARTER.frame2.none)
    expect(page.getByTestId('starter-picked')).toHaveTextContent(FRAME.picked('0', null, '0', '0'))

    fireEvent.click(await repoBox('loan-api'))
    fireEvent.click(await sourceBox('대출 문서'))
    expect(page.getByTestId('starter-picked')).toHaveTextContent(FRAME.picked('1', null, '1', '457'))
    expect(next).toBeEnabled()
    expect(page.queryByTestId('starter-none')).not.toBeInTheDocument()
    // 기억에는 id 만 적힌다.
    expect(readStarter().draft).toMatchObject({ repoIds: [REPO_API], sourceIds: [SOURCE_DOCS] })

    fireEvent.click(await repoBox('loan-api'))
    expect(page.getByTestId('starter-picked')).toHaveTextContent(FRAME.picked('0', null, '1', '7'))
  })

  it('받은 저장소가 없으면 그렇게 적고 폴더 줄은 그대로 보인다. 자료가 아예 없으면 넣기로 가는 길만 보인다', async () => {
    const first = open('/starters/project', { noRepos: true })
    await typeName()
    expect(await page.findByTestId('starter-no-repos')).toHaveTextContent(STARTER.frame2.noRepos)
    expect(await page.findByTestId('starter-sources')).toHaveTextContent('대출 문서')
    expect(page.queryByTestId('starter-repos')).not.toBeInTheDocument()
    first.unmount()
    resetStarterForTest()

    open('/starters/project', { noRepos: true, docItems: 0 })
    await typeName()
    const empty = await page.findByTestId('starter-frame-empty')
    expect(empty).toHaveTextContent(STARTER.frame2.empty)
    expect(within(empty).getByRole('link', { name: STARTER.card.toAdd }).getAttribute('href')).toBe('/ingest/drop')
    expect(page.queryByRole('button', { name: FRAME.next })).not.toBeInTheDocument()
  })

  it('걸음을 넘기면 초점이 그 걸음의 머리글로 간다', async () => {
    open('/starters/project')
    await typeName()
    const frameHead = await page.findByRole('heading', { level: 2, name: STARTER.frame2.title })
    await waitFor(() => expect(document.activeElement).toBe(frameHead))
    fireEvent.click(await repoBox('loan-web'))
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    const scatterHead = await page.findByRole('heading', { level: 2, name: STARTER.scatter.title })
    await waitFor(() => expect(document.activeElement).toBe(scatterHead))
    fireEvent.click(await page.findByTestId('starter-scatter-next'))
    const bindHead = await page.findByRole('heading', { level: 2, name: STARTER.bind.title })
    await waitFor(() => expect(document.activeElement).toBe(bindHead))
    // 묶기에서 걸음 3으로 돌아갈 수 있다.
    fireEvent.click(page.getByRole('button', { name: STARTER.bind.backScatter }))
    await waitFor(() => expect(document.activeElement).toBe(page.getByRole('heading', { level: 2, name: STARTER.scatter.title })))
    fireEvent.click(await page.findByTestId('starter-scatter-next'))
    await page.findByRole('heading', { level: 2, name: STARTER.bind.title })
    // 이름으로 돌아가면 이름 칸이 초점을 받는다.
    fireEvent.click(page.getByRole('button', { name: STARTER.bind.back }))
    fireEvent.click(await page.findByRole('button', { name: FRAME.back }))
    await waitFor(() => expect(document.activeElement).toBe(page.getByRole('textbox', { name: STARTER.name.label })))
  })

  it('체크 상자의 설명에 자료 수 · 꺼진 까닭 · 위치가 이어진다', async () => {
    open('/starters/project')
    await typeName()
    const api = await repoBox('loan-api')
    await waitFor(() => expect(api).toHaveAccessibleDescription(expect.stringContaining('450')))
    expect(api).toHaveAccessibleDescription(expect.stringContaining('C:\\sandbox\\work\\loan-api'))
    expect(await repoBox('loan-archive')).toHaveAccessibleDescription(expect.stringContaining(FRAME.whyEmpty))
    expect(await sourceBox('대출 문서')).toHaveAccessibleDescription(`${FRAME.received} 7 ${FRAME.whyWords('대출')}`)
  })

  it('범위의 주의는 기본 말고 다른 프로젝트가 있을 때만 보인다', async () => {
    const first = open('/starters/project')
    await typeName()
    await repoBox('loan-api')
    await page.findByTestId('project-picker')
    expect(page.getByTestId('starter-frame')).not.toHaveTextContent(FRAME.scopeNote)
    first.unmount()
    resetStarterForTest()

    open('/starters/project', { otherProject: true })
    await typeName()
    await waitFor(() => expect(page.getByTestId('starter-frame')).toHaveTextContent(FRAME.scopeNote))
  })

  it('기억이 담는 수만큼 고르면 더 고르지 못하고 까닭이 보인다', async () => {
    const ids = Array.from({ length: STARTER_MAX_REPOS }, (_, index) => `repo_extra${String(index + 1).padStart(3, '0')}`)
    saveDraft({ step: 'frame', name: NEW_NAME, repoIds: ids })
    open('/starters/project', { extraRepos: STARTER_MAX_REPOS })
    const api = await repoBox('loan-api')
    await waitFor(() => expect(api).toBeDisabled())
    expect(page.getByTestId('starter-max')).toHaveTextContent(STARTER.frame2.maxPicks('200', '50'))
    // 하나를 빼면 다시 고를 수 있다.
    fireEvent.click(await repoBox('loan-extra-001'))
    expect(api).toBeEnabled()
    expect(page.queryByTestId('starter-max')).not.toBeInTheDocument()
    fireEvent.click(api)
    expect(readStarter().draft?.repoIds).toContain(REPO_API)
  })

  it('전에 고른 것 가운데 이제 목록에 없는 것은 빼고 알린다', async () => {
    saveDraft({ step: 'frame', name: NEW_NAME, repoIds: ['repo_gone', REPO_API] })
    open('/starters/project')
    expect(await repoBox('loan-api')).toBeChecked()
    await waitFor(() => expect(page.getByTestId('real-starter-project')).toHaveTextContent(STARTER.frame2.picksDropped('1')))
    expect(readStarter().draft?.repoIds).toEqual([REPO_API])
  })
})

describe('걸음 4 · 묶기', () => {
  it('묶기를 누르기 전에는 서버를 바꾸는 요청을 하나도 보내지 않는다', async () => {
    // 가짜 서버의 처리기에 닿은 것만이 아니라, 이 시험 동안 나간 모든 요청을 센다.
    const sent: string[] = []
    const seen = ({ request }: { request: Request }) => sent.push(`${request.method} ${new URL(request.url).pathname}`)
    server.events.on('request:start', seen)
    const { fake } = open('/starters', { scattered: true, otherProject: true })
    fireEvent.click(await page.findByRole('link', { name: STARTER.card.start }))
    await toScatter(['loan-api', 'loan-web'], ['대출 문서'])

    // 걸음 3: 찾고, 묶음을 열고, [이 프로젝트 것] · [아님] 을 누르고, 낱개를 체크한다 — 그래도 서버는 바뀌지 않는다.
    await waitFor(() => expect(bundleLine(BUNDLE_SURE)).toHaveAttribute('data-answer', 'yes'))
    fireEvent.click(within(bundleLine(BUNDLE_SURE)).getByTestId('starter-bundle-open'))
    const first = await within(bundleLine(BUNDLE_SURE)).findByRole('checkbox', { name: STARTER.scatter.itemCheck('loan-api_배포절차.md') })
    fireEvent.click(first)
    fireEvent.click(within(bundleLine(BUNDLE_LIKELY)).getByRole('button', { name: /^이 프로젝트 것/ }))
    fireEvent.click(within(bundleLine(BUNDLE_ASK)).getByRole('button', { name: /^아님/ }))
    expect(fake.scatters().map((call) => call.path)).toEqual(['/v1/scattered', '/v1/scattered/items'])
    expect(fake.scatters().every((call) => call.method === 'GET')).toBe(true)
    expect([...fake.links.values()].every((set) => set.size === 0)).toBe(true)
    const summary = await scatterNext()

    await waitFor(() => expect(summary).toHaveTextContent(STARTER.bind.summary(NEW_NAME, '2', '1', '469')))
    expect(summary).toHaveTextContent('프로젝트 「대출 API 개편」을 만들고, 저장소 2개와 폴더 1곳의 자료 469개를 잇습니다.')
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterLine('2'))
    const assure = within(page.getByTestId('starter-assure')).getAllByRole('listitem')
    expect(assure.map((line) => line.textContent)).toEqual([...STARTER.bind.assure])
    // 지우는 길이 생겼다: '지우는 길이 아직 없다'고 말하지 않고, 되돌리기는 이 틀이 이은 것만이라고 말한다.
    expect(assure[3]).toHaveTextContent('이 틀이 이은 자료만 다시 뺄 수 있습니다')
    expect(assure[3]).toHaveTextContent('비어 있으면 「프로젝트」 화면에서 지울 수 있습니다')
    expect(page.getByTestId('starter-assure')).not.toHaveTextContent('지우는 길이 아직 없어')
    expect(page.getByTestId('starter-bind-list')).toHaveTextContent('저장소 · loan-api · 자료 450개')
    expect(page.getByTestId('starter-bind-list')).toHaveTextContent(`${STARTER.bind.listScattered} · 2개`)
    expect(page.getByTestId('starter-go')).toHaveTextContent(STARTER.bind.go)

    // 선반 → 이름 → 뼈대 → 흩어진 것 찾기 → 확인: 나간 요청은 모두 GET 이다.
    expect(fake.calls.length).toBeGreaterThan(5)
    expect(fake.calls.filter((call) => call.method !== 'GET')).toEqual([])
    expect(fake.writes()).toHaveLength(0)
    expect(fake.projects.map((row) => row.name)).toEqual(['기본 프로젝트', '반납 안내 개편'])
    expect([...fake.links.values()].every((set) => set.size === 0)).toBe(true)
    // 고른 것은 이 브라우저의 기억에만 있다.
    expect(scatterIds(readStarter().draft?.scatter ?? null).sort()).toEqual(['itm_inbox_00002', 'itm_inbox_00003'])
    server.events.removeListener('request:start', seen)
    expect(sent.length).toBeGreaterThanOrEqual(fake.calls.length)
    expect(sent.filter((line) => !line.startsWith('GET '))).toEqual([])
  })

  it('누르면 프로젝트를 만들고 자료를 잇는다. 연달아 두 번 눌러도 한 번만 한다. 끝 화면의 수는 서버가 센 값이다', async () => {
    const { fake, router } = open('/starters/project')
    await toBind(['loan-api'], ['대출 문서'])
    const go = page.getByTestId('starter-go')
    // 화면이 다시 그려져 단추가 사라지기 전에 들어온 누름까지 막는지 본다(한 번에 세 번 누른다).
    act(() => {
      go.click()
      go.click()
      go.click()
    })
    fireEvent.click(go)

    const done = await page.findByTestId('starter-done')
    expect(headLine()).toHaveTextContent('프로젝트 「대출 API 개편」을 만들고 묶었습니다')
    expect(router.state.location.pathname + router.state.location.search).toBe('/starters/project?done=prj_new1')

    // 만들기는 한 번, 그 뒤에 잇기.
    expect(fake.creates()).toHaveLength(1)
    const writes = fake.writes()
    expect(writes.map((call) => call.path)).toEqual(['/v1/projects', '/v1/projects/prj_new1/items', '/v1/projects/prj_new1/items'])
    // 줄 하나에 요청 하나: 저장소째, 폴더째. 자료 id 를 모아 싣지 않고, 틀의 뼈대라는 표시와 실행 표시를 남긴다.
    const run = readStarter().done[0]?.run
    expect(run).toMatch(/^[a-z0-9]{12}$/)
    expect(writes.slice(1).map((call) => call.body)).toEqual([
      { action: 'link', repoId: REPO_API, via: 'frame', runId: run },
      { action: 'link', sourceId: SOURCE_DOCS, via: 'frame', runId: run },
    ])
    expect(writes.slice(1).every((call) => call.project === null)).toBe(true)
    expect(fake.calls.filter((call) => call.path === '/v1/library/items' && call.search.includes('pageSize=200'))).toEqual([])
    expect(fake.links.get('prj_new1')?.size).toBe(457)

    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('1', '7')))
    expect(within(done).queryByTestId('starter-differs')).not.toBeInTheDocument()
    expect(within(done).getByTestId('starter-linked')).toHaveTextContent(DONE.linked('457'))
    // 코드와 문서가 모두 있으므로 견주기의 줄만 있다. 받은 저장소가 없으면 받기의 줄은 없다.
    expect(await within(done).findByTestId('starter-did-drift')).toHaveTextContent(DONE.driftNone)
    expect(within(done).queryByTestId('starter-did-receive')).not.toBeInTheDocument()
    // 이제 할 수 있는 것의 첫 줄은 이 프로젝트만 붙이기다.
    const next = within(within(done).getByTestId('starter-next')).getAllByRole('link')
    expect(next.map((link) => link.getAttribute('href'))).toEqual([
      '/organize/projects/prj_new1/connect',
      '/organize/projects/prj_new1/repos?add=repo',
      '/organize/projects/prj_new1/items?add=folder',
      '/organize/projects/prj_new1/items',
    ])
    // 누른 단추가 사라졌으므로 초점은 결과 줄에 있다.
    expect(document.activeElement).toBe(headLine())
    const band = within(within(done).getByTestId('starter-steps')).getAllByRole('listitem')
    expect(band.map((cell) => cell.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'done'])
    // 끝 화면에서 「프로젝트」 화면으로 가는 길이 있다.
    expect(within(done).getByRole('link', { name: DONE.open }).getAttribute('href')).toBe('/organize/projects/prj_new1')
    expect(within(done).queryByTestId('starter-did-scatter')).not.toBeInTheDocument()

    // 기억: 초안은 끝낸 줄이 되고, 이름과 자료 id 는 남지 않는다.
    expect(readStarter().draft).toBeNull()
    expect(readStarter().done[0]).toMatchObject({ projectId: 'prj_new1', repoIds: [REPO_API], sourceIds: [SOURCE_DOCS], linked: 457, expected: 457 })
    const raw = window.localStorage.getItem('ragdb.real.starter.project') ?? ''
    expect(raw).not.toContain(NEW_NAME)
    expect(raw).not.toContain('itm_')

    // 고르개 목록에 새 프로젝트가 나오지만, 보는 프로젝트는 바꾸지 않았다.
    const picker = within(page.getByTestId('project-picker')).getByRole('combobox')
    await waitFor(() => expect(picker).toHaveTextContent(`${NEW_NAME} (457)`))
    expect(getActiveProject()).toBeNull()
  })

  it('도중에 실패하면 한 데까지를 보이고, 이어서 묶으면 만들기 없이 남은 줄만 잇는다', async () => {
    const { fake } = open('/starters/project')
    // 둘째 잇기 요청(loan-web 줄)이 실패한다.
    fake.hooks.failLink = (nth) => nth === 2
    await toBind(['loan-api', 'loan-web'])
    fireEvent.click(page.getByTestId('starter-go'))

    const partial = await page.findByTestId('starter-partial')
    expect(partial).toHaveTextContent(STARTER.partial.lead)
    expect(within(partial).getByTestId('starter-sofar')).toHaveTextContent(STARTER.partial.sofar('1', '2', '450'))
    expect(within(partial).getByRole('alert')).toHaveTextContent('서버가 요청을 처리하지 못했습니다')
    const rows = within(partial).getAllByTestId('starter-run-row')
    expect(rows.map((row) => row.getAttribute('data-state'))).toEqual(['done', 'failed'])
    expect(rows[1]).toHaveTextContent(STARTER.run.rowFailed)
    expect(partial).toHaveTextContent(STARTER.partial.note)
    expect(page.getByTestId('real-starter-project')).toHaveTextContent(STARTER.frame.afterCreate)
    expect(readStarter().draft).toMatchObject({ projectId: 'prj_new1', name: null, tried: true, done: { repoIds: [REPO_API], sourceIds: [] }, linked: 450 })
    // 도중에 실패한 화면에서도 위쪽 띠의 프로젝트 고르개가 서버의 수(450)를 보인다(낡은 0 이 아니다).
    await waitFor(() => expect(within(page.getByTestId('project-picker')).getByRole('combobox')).toHaveTextContent(`${NEW_NAME} (450)`))

    fake.hooks.failLink = () => false
    const before = fake.calls.length
    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.resume }))
    const done = await page.findByTestId('starter-done')
    const after = fake.calls.slice(before)
    expect(fake.creates()).toHaveLength(1)
    expect(after.filter((call) => call.method === 'POST').map((call) => linkBody(call).repoId)).toEqual([REPO_WEB])
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('2', '0')))
    expect(readStarter().done[0]).toMatchObject({ linked: 462, repoIds: [REPO_API, REPO_WEB] })
  })

  it('도중에 멈춘 데서 한 데까지 되돌릴 수 있다 — 프로젝트는 남고, 다시 이을 수 있다', async () => {
    const { fake } = open('/starters/project')
    fake.hooks.failLink = (nth) => nth === 2
    await toBind(['loan-api', 'loan-web'])
    fireEvent.click(page.getByTestId('starter-go'))
    const partial = await page.findByTestId('starter-partial')
    fake.hooks.failLink = () => false

    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.undo }))
    const ask = await page.findByTestId('starter-undo-ask')
    expect(within(ask).getAllByRole('listitem')).toHaveLength(STARTER.undo.askRun(NEW_NAME).length)
    fireEvent.click(within(ask).getByRole('button', { name: STARTER.undo.yes }))

    expect(await page.findByTestId('starter-undone')).toHaveTextContent(STARTER.undo.done('450', NEW_NAME))
    expect(fake.links.get('prj_new1')?.size).toBe(0)
    expect(fake.projects.some((row) => row.id === 'prj_new1')).toBe(true)
    expect(fake.calls.some((call) => call.method === 'DELETE')).toBe(false)
    expect(readStarter().draft).toMatchObject({ projectId: 'prj_new1', done: { repoIds: [], sourceIds: [] }, linked: 0 })
    expect(page.getByTestId('starter-go')).toHaveTextContent(STARTER.bind.goLinkOnly)
    expect(page.getByTestId('starter-summary')).toHaveTextContent(STARTER.bind.summaryLinkOnly(NEW_NAME, '2', null, '462'))
  })

  it('되돌리기가 도중에 끊기면 기억의 이은 줄을 비워, 이어서 묶을 때 빠진 것을 다시 잇는다', async () => {
    const { fake } = open('/starters/project')
    // 잇기 3번째(폴더 줄)가 실패해 도중 화면으로 간다.
    fake.hooks.failLink = (nth) => nth === 3
    await toBind(['loan-api', 'loan-web'], ['대출 문서'])
    fireEvent.click(page.getByTestId('starter-go'))
    const partial = await page.findByTestId('starter-partial')
    expect(document.activeElement).toBe(partial)
    expect(readStarter().draft).toMatchObject({ done: { repoIds: [REPO_API, REPO_WEB] }, linked: 462 })
    // 실행 표시가 없는 옛 초안이라고 하자(걸음 3이 생기기 전에 잇다 만 것): 되돌리기가 줄마다 요청을 보낸다.
    act(() => saveDraft({ run: null }))

    // 되돌리기: loan-api 는 빠지고, loan-web 을 빼는 요청이 실패한다.
    fake.hooks.failLink = (_nth, body) => body.action === 'unlink' && body.repoId === REPO_WEB
    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.undo }))
    fireEvent.click(within(await page.findByTestId('starter-undo-ask')).getByRole('button', { name: STARTER.undo.yes }))
    await waitFor(() => expect(page.getByTestId('starter-undo-ask')).toHaveTextContent(STARTER.undo.failed))
    expect(fake.links.get('prj_new1')?.size).toBe(12)
    // 어느 줄이 빠졌는지 모르므로 이은 줄을 모두 비우고, 뺀 수만큼 줄였다.
    expect(readStarter().draft).toMatchObject({ projectId: 'prj_new1', done: { repoIds: [], sourceIds: [] }, linked: 12 })
    expect(page.getByTestId('starter-sofar')).toHaveTextContent(STARTER.partial.sofar('0', '3', '12'))

    fake.hooks.failLink = () => false
    fireEvent.click(within(page.getByTestId('starter-undo-ask')).getByRole('button', { name: STARTER.undo.no }))
    fireEvent.click(page.getByRole('button', { name: STARTER.partial.resume }))
    const done = await page.findByTestId('starter-done')
    // 서버에 이어진 것 = 고른 것 전부, 기억의 수 = 서버가 새로 이었다고 답한 수의 합.
    expect(fake.links.get('prj_new1')?.size).toBe(469)
    expect(readStarter().done[0]).toMatchObject({ repoIds: [REPO_API, REPO_WEB], sourceIds: [SOURCE_DOCS], linked: 469, expected: 469 })
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('2', '7')))
    expect(within(done).queryByTestId('starter-differs')).not.toBeInTheDocument()
  })

  it('실행 표시로 되돌리다 실패하면(요청 하나) 빠진 것이 없으므로 기억의 이은 줄을 그대로 둔다', async () => {
    const { fake } = open('/starters/project')
    fake.hooks.failLink = (nth) => nth === 3
    await toBind(['loan-api', 'loan-web'], ['대출 문서'])
    fireEvent.click(page.getByTestId('starter-go'))
    const partial = await page.findByTestId('starter-partial')

    fake.hooks.failLink = (_nth, body) => body.action === 'unlink'
    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.undo }))
    const ask = await page.findByTestId('starter-undo-ask')
    // 실행 표시가 있으면 '이 틀이 이은 것만'이라고 묻는다.
    expect(within(ask).getAllByRole('listitem').map((line) => line.textContent)).toEqual(STARTER.undo.askRun(NEW_NAME))
    fireEvent.click(within(ask).getByRole('button', { name: STARTER.undo.yes }))
    await waitFor(() => expect(page.getByTestId('starter-undo-ask')).toHaveTextContent(STARTER.undo.failed))
    const unlinks = fake.itemPosts().filter((call) => linkBody(call).action === 'unlink')
    expect(unlinks.map((call) => call.body)).toEqual([{ action: 'unlink', runId: readStarter().draft?.run }])
    expect(fake.links.get('prj_new1')?.size).toBe(462)
    expect(readStarter().draft).toMatchObject({ done: { repoIds: [REPO_API, REPO_WEB], sourceIds: [] }, linked: 462 })
    expect(page.getByTestId('starter-sofar')).toHaveTextContent(STARTER.partial.sofar('2', '3', '462'))
  })

  it('도중 화면은 그 뒤에 저장소 조회가 실패해도 사라지지 않는다', async () => {
    const { fake } = open('/starters/project')
    fake.hooks.failLink = (nth) => nth === 2
    await toBind(['loan-api', 'loan-web'])
    fireEvent.click(page.getByTestId('starter-go'))
    const partial = await page.findByTestId('starter-partial')

    // 서버가 잠깐 안 된다: 저장소 · 자료 조회와 빼기가 모두 실패한다.
    let failedReads = 0
    const down = () => {
      failedReads += 1
      return fail(503, '잠시 뒤에 다시 해 주세요')
    }
    server.use(http.get(apiAt('/v1/repos'), down), http.get(apiAt('/v1/library/items'), down))
    fake.hooks.failLink = (_nth, body) => body.action === 'unlink'
    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.undo }))
    fireEvent.click(within(await page.findByTestId('starter-undo-ask')).getByRole('button', { name: STARTER.undo.yes }))
    await waitFor(() => expect(page.getByTestId('starter-undo-ask')).toHaveTextContent(STARTER.undo.failed))
    // 되돌리기 뒤에 다시 받는 조회(저장소 · 수 둘)까지 실패하기를 기다린다. 되돌리기는 이제 자료를 모으지 않는다.
    await waitFor(() => expect(failedReads).toBeGreaterThanOrEqual(3))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(page.getByTestId('starter-partial')).toBeInTheDocument()
    expect(page.getByTestId('starter-sofar')).toHaveTextContent(STARTER.partial.sofar('1', '2', '450'))
    expect(page.getByRole('button', { name: STARTER.partial.resume })).toBeInTheDocument()
    expect(page.getByTestId('starter-undo-ask')).toBeInTheDocument()
  })

  it('2,000개가 넘는 흩어진 줄에서 멈추면 이미 이은 묶음의 수가 기억에 남고, 이어 하면 합이 맞는다', async () => {
    // 저장소 · 폴더 줄은 이제 요청 하나라 묶음이 없다. 2,000개씩 나눠 보내는 것은 흩어진 데서 고른 자료뿐이다.
    const fake = fakeStarterServer({ docItems: 3000 })
    const docIds = fake.items.filter((item) => item.id.startsWith('itm_doc_')).map((item) => item.id)
    fake.hooks.shapeScatter = (response) => ({
      ...response,
      total: { items: docIds.length, sure: docIds.length, likely: 0, ask: 0 },
      bundles: [
        {
          key: BUNDLE_SURE,
          confidence: 'sure',
          clue: { kind: 'repo', text: 'loan-web' },
          more: [],
          askReason: null,
          count: docIds.length,
          truncated: false,
          itemIds: docIds,
          places: [{ sourceId: SOURCE_DOCS, sourceName: '대출 문서', count: docIds.length }],
          otherProjects: [],
          samples: [],
        },
      ],
    })
    open('/starters/project', {}, fake)
    await toBind(['loan-web'])
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterLine('3,000'))
    // 흩어진 줄의 첫 묶음(2,000개)의 잇기 요청이 서버에 닿은 때 「멈추기」를 누른다(첫 요청은 저장소 줄이다).
    fake.hooks.failLink = (nth) => {
      if (nth === 2) fireEvent.click(page.getByRole('button', { name: STARTER.run.stop }))
      return false
    }
    fireEvent.click(page.getByTestId('starter-go'))
    const partial = await page.findByTestId('starter-partial', undefined, { timeout: 5000 })
    expect(fake.links.get('prj_new1')?.size).toBe(2012)
    expect(within(partial).getByTestId('starter-sofar')).toHaveTextContent(STARTER.partial.sofar('1', '2', '2,012'))
    expect(readStarter().draft).toMatchObject({ done: { repoIds: [REPO_WEB] }, scatterDone: false, linked: 2012 })

    fake.hooks.failLink = () => false
    fireEvent.click(within(partial).getByRole('button', { name: STARTER.partial.resume }))
    await page.findByTestId('starter-done', undefined, { timeout: 5000 })
    expect(fake.links.get('prj_new1')?.size).toBe(3012)
    expect(readStarter().done[0]).toMatchObject({ linked: 3012, scattered: 3000 })
    // 이어 할 때 저장소 줄은 다시 보내지 않고, 흩어진 것은 전부 다시 보냈다(서버는 이미 이어진 것을 세지 않는다).
    expect(fake.itemPosts().map((call) => linkBody(call).itemIds?.length ?? linkBody(call).repoId)).toEqual([REPO_WEB, 2000, 2000, 1000])
  })

  it('만들기 요청이 나가 있는 사이 초안이 다른 것이 됐으면, 뒤늦은 답을 그 초안에 붙이지 않고 잇지도 않는다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    fake.hooks.failCreate = () => {
      // 사용자가 그 사이 하다 만 것을 버리고 다른 이름으로 새로 시작했다고 하자.
      clearDraft()
      saveDraft({ step: 'frame', name: '연체 알림 정리' })
      return null
    }
    fireEvent.click(page.getByTestId('starter-go'))
    await waitFor(() => expect(fake.creates()).toHaveLength(1))
    await page.findByTestId('starter-frame')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(readStarter().draft).toMatchObject({ name: '연체 알림 정리', projectId: null, tried: false, linked: 0 })
    expect(fake.itemPosts()).toHaveLength(0)
    expect(readStarter().done).toHaveLength(0)
  })

  it('서버가 만들기를 거절했으면(바뀐 것이 없음이 확실하면) "누른 적이 있다"는 표시를 남기지 않는다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    fake.hooks.failCreate = () => 'reject'
    fireEvent.click(page.getByTestId('starter-go'))
    expect(await page.findByTestId('starter-create-failed')).toHaveTextContent(STARTER.partial.nothing)
    expect(readStarter().draft).toMatchObject({ projectId: null, tried: false })
  })

  it('고른 흩어진 자료가 묶는 사이 사라졌으면, 고른 수가 아니라 서버가 새로 이었다고 답한 수를 적는다', async () => {
    // 저장소와 폴더는 통째로 요청 하나로 묶으므로 자료 id 를 모으지 않는다. 그래서
    // 고른 때와 묶는 때 사이에 자료가 바뀌는 경우는 흩어진 데서 고른 id 에만 남아 있다.
    const { fake } = open('/starters/project', { scattered: true })
    await toBind(['loan-api'])
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterLine('2'))
    // 확인 화면을 보는 사이 고른 자료 하나가 사라졌다(넣기가 돌고 있는 것처럼).
    fake.items.splice(fake.items.findIndex((item) => item.id === INBOX_SURE[0]), 1)
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    expect(fake.itemPosts().map((call) => linkBody(call).via)).toEqual(['frame', 'scattered'])
    expect(fake.links.get('prj_new1')?.size).toBe(451)
    expect(within(done).getByTestId('starter-did-scatter')).toHaveTextContent(DONE.scatterLinked('2', '1'))
    expect(within(done).getByTestId('starter-linked')).toHaveTextContent(DONE.linked('451'))
    expect(readStarter().done[0]).toMatchObject({ linked: 451, scattered: 2, scatterLinked: 1, expected: 452 })
    // 센 수(452)와 서버의 수(451)가 다르다는 것도 감추지 않는다.
    await waitFor(() => expect(within(done).getByTestId('starter-differs')).toHaveTextContent(STARTER.done.differs('452', '451')))
  })

  it('만들기의 답을 받지 못해 확인도 못 했으면 그렇게 적고, 다시 누르면 같은 이름의 빈 프로젝트에 이을지 묻는다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    let lost = false
    fake.hooks.failCreate = () => {
      lost = true
      return 'lost'
    }
    fake.hooks.failProjects = () => lost
    fireEvent.click(page.getByTestId('starter-go'))
    const failed = await page.findByTestId('starter-create-failed')
    expect(failed).toHaveTextContent(STARTER.partial.createUnknown)
    expect(readStarter().draft).toMatchObject({ projectId: null, tried: true, name: NEW_NAME })

    lost = false
    fake.hooks.failCreate = () => null
    fireEvent.click(page.getByTestId('starter-go'))
    const ask = await page.findByTestId('starter-clash-ask')
    expect(ask).toHaveTextContent(STARTER.clash.ask(NEW_NAME))
    expect(ask).toHaveAccessibleName(STARTER.clash.title)
    // 묻기만 했다 — 아직 아무것도 잇지 않았다.
    expect(fake.itemPosts()).toHaveLength(0)

    fireEvent.click(within(ask).getByRole('button', { name: STARTER.clash.adopt }))
    await page.findByTestId('starter-done')
    expect(fake.creates()).toHaveLength(1)
    expect(fake.links.get('prj_new1')?.size).toBe(12)
    expect(fake.projects.filter((row) => row.name === NEW_NAME)).toHaveLength(1)
  })

  it('묶을 때 같은 이름이 생겨 있었으면(처음 누른 것이면) 이름 걸음으로 돌아가 알린다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    // 확인 화면을 보는 사이 다른 곳에서 같은 이름의 프로젝트가 생겼다.
    fake.projects.push({ id: 'prj_else', name: NEW_NAME, isDefault: false, createdAt: '2026-12-25T03:00:00.000Z' })
    fireEvent.click(page.getByTestId('starter-go'))
    expect(await page.findByTestId('starter-name-clash')).toHaveTextContent(STARTER.name.clash(NEW_NAME))
    expect(fake.writes()).toHaveLength(0)
    expect(readStarter().draft).toMatchObject({ step: 'name', projectId: null })
  })
})

describe('하다 만 것', () => {
  it('걸음 도중에 나가도 고른 것이 남아 이어 할 수 있고, 버리면 없어진다', async () => {
    const first = open('/starters/project')
    await typeName()
    fireEvent.click(await repoBox('loan-web'))
    await waitFor(() => expect(readStarter().draft?.repoIds).toEqual([REPO_WEB]))
    first.unmount()

    const second = open('/starters')
    const draft = await page.findByTestId('starter-draft')
    expect(draft).toHaveTextContent(STARTER.shelf.draft(NEW_NAME, '뼈대'))
    expect(draft).toHaveTextContent('아직 아무것도 바뀌지 않았습니다')
    // 주된 「이어서」는 하다 만 것 상자 하나뿐이다(틀 카드에는 「시작」도 「이어서」도 없다).
    expect(page.getAllByRole('link', { name: STARTER.shelf.resume })).toHaveLength(1)
    expect(page.queryByTestId('starter-start')).not.toBeInTheDocument()
    fireEvent.click(within(draft).getByRole('link', { name: STARTER.shelf.resume }))
    expect(await repoBox('loan-web')).toBeChecked()
    expect(await repoBox('loan-api')).not.toBeChecked()
    expect(within(page.getByTestId('starter-steps')).getAllByRole('listitem')[0]).toHaveTextContent(`1 · 이름 — ${NEW_NAME}`)

    fireEvent.click(page.getByRole('link', { name: STARTER.frame.later }))
    const again = await page.findByTestId('starter-draft')
    fireEvent.click(within(again).getByRole('button', { name: STARTER.shelf.discard }))
    expect(await page.findByTestId('starter-discarded')).toHaveTextContent(STARTER.shelf.discarded)
    expect(page.queryByTestId('starter-draft')).not.toBeInTheDocument()
    expect(readStarter().draft).toBeNull()
    expect(second.fake.writes()).toHaveLength(0)
    expect(first.fake.writes()).toHaveLength(0)
  })

  it('프로젝트를 만든 뒤의 하다 만 것은 버리기가 없고, 이어 가면 이미 이은 줄은 잠겨 있다', async () => {
    const fake = fakeStarterServer({ otherProject: true })
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_API, REPO_WEB], done: { repoIds: [REPO_API], sourceIds: [] }, linked: 450 })
    open('/starters', {}, fake)
    const draft = await page.findByTestId('starter-draft')
    await waitFor(() => expect(draft).toHaveTextContent(STARTER.shelf.draftMade('반납 안내 개편')))
    expect(within(draft).queryByRole('button', { name: STARTER.shelf.discard })).not.toBeInTheDocument()
    expect(page.queryByRole('button', { name: STARTER.shelf.restart })).not.toBeInTheDocument()

    fireEvent.click(within(draft).getByRole('link', { name: STARTER.shelf.resume }))
    const summary = await page.findByTestId('starter-summary')
    await waitFor(() => expect(summary).toHaveTextContent(STARTER.bind.summaryLinkOnly('반납 안내 개편', '2', null, '462')))
    expect(page.getByTestId('starter-go')).toHaveTextContent(STARTER.bind.goLinkOnly)
    expect(page.getByTestId('starter-bind-list')).toHaveTextContent(STARTER.frame2.alreadyLinked)

    fireEvent.click(page.getByRole('button', { name: STARTER.bind.back }))
    const linked = await repoBox('loan-api')
    expect(linked).toBeChecked()
    expect(linked).toBeDisabled()
    expect(page.queryByRole('button', { name: FRAME.back })).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('만든 뒤의 하다 만 것으로 다시 들어와도 한 데까지 되돌릴 수 있다', async () => {
    const fake = fakeStarterServer({ otherProject: true })
    // 앞서 loan-api 까지 잇다 끊겼고, 그 뒤 화면을 떠났다 돌아왔다.
    fake.links.set(OTHER_PROJECT, new Set(fake.items.filter((item) => item.repoId === REPO_API).map((item) => item.id)))
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_API, REPO_WEB], done: { repoIds: [REPO_API], sourceIds: [] }, linked: 450 })
    open('/starters/project', {}, fake)
    await page.findByTestId('starter-summary')
    expect(page.queryByTestId('starter-partial')).not.toBeInTheDocument()

    fireEvent.click(page.getByRole('button', { name: STARTER.partial.undo }))
    const ask = await page.findByTestId('starter-undo-ask')
    expect(document.activeElement).toBe(ask)
    expect(fake.writes()).toHaveLength(0)
    fireEvent.click(within(ask).getByRole('button', { name: STARTER.undo.yes }))
    expect(await page.findByTestId('starter-undone')).toHaveTextContent(STARTER.undo.done('450', '반납 안내 개편'))
    expect(fake.links.get(OTHER_PROJECT)?.size).toBe(0)
    expect(readStarter().draft).toMatchObject({ projectId: OTHER_PROJECT, done: { repoIds: [], sourceIds: [] }, linked: 0 })
    // 이은 줄이 없으면 되돌리기를 그리지 않는다.
    expect(page.queryByRole('button', { name: STARTER.partial.undo })).not.toBeInTheDocument()
  })

  it('만든 뒤의 하다 만 것은 선반에서 내려놓을 수 있다 — 서버는 바꾸지 않고, 이은 줄은 끝낸 것으로 옮겨 되돌리기가 남는다', async () => {
    const fake = fakeStarterServer({ otherProject: true })
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_API, REPO_WEB], done: { repoIds: [REPO_API], sourceIds: [] }, linked: 450 })
    open('/starters', {}, fake)
    const draft = await page.findByTestId('starter-draft')
    await waitFor(() => expect(draft).toHaveTextContent(STARTER.shelf.draftMade('반납 안내 개편')))
    fireEvent.click(within(draft).getByRole('button', { name: STARTER.shelf.setAside }))

    expect(await page.findByTestId('starter-discarded')).toHaveTextContent(STARTER.shelf.setAsideKept('반납 안내 개편'))
    expect(page.queryByTestId('starter-draft')).not.toBeInTheDocument()
    expect(readStarter().draft).toBeNull()
    expect(readStarter().done[0]).toMatchObject({ projectId: OTHER_PROJECT, repoIds: [REPO_API], sourceIds: [], linked: 450, expected: 0 })
    expect(fake.writes()).toHaveLength(0)
    // 이제 이 틀로 다른 프로젝트를 시작할 수 있다.
    expect(page.getByRole('link', { name: STARTER.card.start })).toBeInTheDocument()
    expect(within(page.getByTestId('starter-done-list')).getByRole('link', { name: STARTER.shelf.doneOpen }).getAttribute('href')).toBe(
      `/starters/project?done=${OTHER_PROJECT}`,
    )
  })

  it('이은 줄이 없는 만든 뒤의 하다 만 것을 내려놓으면 기억만 지운다', async () => {
    saveDraft({ step: 'bind', projectId: OTHER_PROJECT, tried: true, repoIds: [REPO_WEB] })
    const { fake } = open('/starters', { otherProject: true })
    const draft = await page.findByTestId('starter-draft')
    await waitFor(() => expect(draft).toHaveTextContent('반납 안내 개편'))
    fireEvent.click(within(draft).getByRole('button', { name: STARTER.shelf.setAside }))
    expect(await page.findByTestId('starter-discarded')).toHaveTextContent(STARTER.shelf.setAsideDone('반납 안내 개편'))
    expect(readStarter()).toMatchObject({ draft: null, done: [] })
    expect(fake.writes()).toHaveLength(0)
  })

  it('묶기를 눌렀지만 만들어졌는지 확인하지 못한 하다 만 것에는 "바뀐 것이 없다"고 적지 않는다', async () => {
    saveDraft({ step: 'bind', name: NEW_NAME, tried: true, repoIds: [REPO_WEB] })
    open('/starters')
    const draft = await page.findByTestId('starter-draft')
    expect(draft).toHaveTextContent(STARTER.shelf.draftTried(NEW_NAME))
    expect(draft).not.toHaveTextContent('아직 아무것도 바뀌지 않았습니다')
    expect(page.queryByRole('button', { name: STARTER.shelf.restart })).not.toBeInTheDocument()

    fireEvent.click(within(draft).getByRole('button', { name: STARTER.shelf.discard }))
    const note = await page.findByTestId('starter-discarded')
    expect(note).toHaveTextContent(STARTER.shelf.discardedTried)
    expect(note).not.toHaveTextContent('바뀐 것은 없습니다')
    expect(note).toHaveTextContent('빈 프로젝트가 만들어져 남아 있을 수 있습니다')
  })

  it('남길 것이 아직 없으면 "하다 만 것으로 두기"라고 약속하지 않는다', async () => {
    open('/starters/project')
    fireEvent.change(await page.findByRole('textbox', { name: STARTER.name.label }), { target: { value: NEW_NAME } })
    expect(page.queryByRole('link', { name: STARTER.frame.later })).not.toBeInTheDocument()
    fireEvent.click(page.getByRole('link', { name: STARTER.frame.toShelf }))
    await page.findByTestId('real-starters')
    expect(page.queryByTestId('starter-draft')).not.toBeInTheDocument()
  })

  it('기억하던 프로젝트가 서버에 없으면 그 기억을 지우고 알린다', async () => {
    saveDraft({ step: 'bind', projectId: 'prj_gone', repoIds: [REPO_API] })
    open('/starters')
    await waitFor(() => expect(page.getByTestId('real-starters')).toHaveTextContent(STARTER.frame.projectGone))
    expect(page.queryByTestId('starter-draft')).not.toBeInTheDocument()
    expect(readStarter().draft).toBeNull()
  })
})

describe('다른 프로젝트를 보고 있을 때', () => {
  it('틀은 기본 프로젝트의 자료에서 고르고, 끝나도 위쪽 띠의 프로젝트를 바꾸지 않는다', async () => {
    setActiveProject(OTHER_PROJECT)
    const { fake } = open('/starters/project', { otherProject: true })
    await waitFor(() =>
      expect(page.getByTestId('real-starter-project')).toHaveTextContent(STARTER.frame.otherProject('반납 안내 개편', '기본 프로젝트')),
    )
    await toBind(['loan-web'])
    // 다른 프로젝트(자료 0개)를 보고 있어도 기본 프로젝트의 저장소와 수가 보였다.
    const reads = fake.calls.filter((call) => call.path === '/v1/repos' || call.path === '/v1/library/items')
    expect(reads.length).toBeGreaterThan(2)
    expect(reads.every((call) => call.project === null)).toBe(true)
    // 감싸지 않은 요청에는 고른 프로젝트가 그대로 실린다.
    expect(fake.calls.filter((call) => call.path === '/v1/projects').every((call) => call.project === OTHER_PROJECT)).toBe(true)

    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    expect(getActiveProject()).toBe(OTHER_PROJECT)
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('1', '0')))
    // 끝 화면의 수는 새 프로젝트 범위로 물었다.
    expect(fake.calls.some((call) => call.path === '/v1/library/items' && call.project === 'prj_new1')).toBe(true)
    expect(within(page.getByTestId('project-picker')).getByRole('combobox')).toHaveValue(OTHER_PROJECT)
  })
})

describe('검토 뒤에 고친 것 — 되돌린 뒤 다시 잇기', () => {
  it('끝 화면에서 되돌린 뒤 「같은 것을 다시 잇기」를 누르면 흩어진 데서 골랐던 것도 걸음 3에 다시 올라오고, 묶으면 돌아온다', async () => {
    const { fake } = open('/starters/project', { scattered: true })
    await toBind(['loan-api'])
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    expect(fake.links.get('prj_new1')?.size).toBe(452)
    expect(done).toBeInTheDocument()
    const undo = page.getByTestId('real-starter-project')
    fireEvent.click(within(undo).getByRole('button', { name: DONE.undoAll }))
    fireEvent.click(within(await within(undo).findByTestId('starter-undo-ask')).getByRole('button', { name: STARTER.undo.yes }))
    await within(undo).findByTestId('starter-undone')
    expect(fake.links.get('prj_new1')?.size).toBe(0)
    // 되돌리기는 '뺌'으로 남기지 않는다.
    expect(fake.excluded.get('prj_new1')?.size ?? 0).toBe(0)

    fireEvent.click(within(undo).getByRole('button', { name: STARTER.undo.relink }))
    await page.findByTestId('starter-scatter-next')
    await waitFor(() => expect(bundleLine(BUNDLE_SURE)).not.toBeNull())
    expect(bundleLine(BUNDLE_SURE).getAttribute('data-answer')).toBe('yes')
    await scatterNext()
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.links.get('prj_new1')?.size).toBe(452)
    expect(STARTER.undo.askRun(NEW_NAME).join(' ')).toContain('「흩어진 것 찾기」 걸음에 다시 올라옵니다')
  })

  it('걸음 3에서 [아님]이라 한 묶음은 끝낸 뒤 「프로젝트」 화면의 다시 찾기에도 넘어간다', async () => {
    open('/starters/project', { scattered: true })
    await toScatter(['loan-api'])
    await waitFor(() => expect(bundleLine(BUNDLE_SURE)).not.toBeNull())
    fireEvent.click(within(bundleLine(BUNDLE_SURE)).getByRole('button', { name: /^아님/ }))
    await scatterNext()
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(readProjectNo('prj_new1')).toEqual([BUNDLE_SURE])
  })

  it('자주 나오는 낱말로 걸린 묶음은 어떤 낱말인지 적는다', async () => {
    const fake = fakeStarterServer({ scattered: true })
    fake.hooks.shapeScatter = (response) => ({
      ...response,
      clues: response.clues.map((clue) => (clue.kind === 'words' ? { ...clue, text: '한도 · 연장 · 반납예정일' } : clue)),
      bundles: response.bundles.map((bundle) => (bundle.key === BUNDLE_ASK ? { ...bundle, clue: { kind: 'words' as const, text: '한도 · 연장 · 반납예정일' } } : bundle)),
    })
    open('/starters/project', {}, fake)
    const scatter = await toScatter(['loan-api'])
    await waitFor(() => expect(bundleLine(BUNDLE_ASK)).not.toBeNull())
    expect(bundleLine(BUNDLE_ASK)).toHaveTextContent(STARTER.scatter.whyWords('한도 · 연장 · 반납예정일'))
    expect(within(scatter).getByTestId('starter-clues')).toHaveTextContent('한도 · 연장 · 반납예정일')
    // 낱말은 브라우저 기억에 적지 않는다.
    expect(window.localStorage.getItem(STARTER_STORAGE_KEY) ?? '').not.toContain('한도')
  })
})

describe('끝 화면', () => {
  async function finish(options: FakeOptions = {}) {
    const view = open('/starters/project', options)
    await toBind(['loan-api'])
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    return { ...view, done }
  }

  it('문서를 갈래로 나눈 결과 한 줄: 코드와 견줄 것이 없어도 보이고, 문서가 없으면 없다', async () => {
    const fake = fakeStarterServer()
    fake.hooks.docs = () => overviewDocs()
    const first = open('/starters/project', {}, fake)
    await toBind(['loan-api'])
    fireEvent.click(page.getByTestId('starter-go'))
    const row = await page.findByTestId('starter-did-docs')
    expect(row).toHaveTextContent('문서를 갈래로 나누기개발 형식 · 확실한 233개를 나눔 · 고를 묶음 4개문서 보기')
    expect(within(row).getByRole('link')).toHaveAttribute('href', '/organize/projects/prj_new1/docs')
    expect(page.queryByTestId('starter-did-drift')).not.toBeInTheDocument()
    first.unmount()

    fake.hooks.docs = () => overviewDocs({ reading: 120 })
    const second = open('/starters/project?done=prj_new1', {}, fake)
    expect(await page.findByTestId('starter-did-docs')).toHaveTextContent(DONE.docReading('120'))
    second.unmount()

    fake.hooks.docs = () => overviewDocs({ total: 0, none: 0 })
    open('/starters/project?done=prj_new1', {}, fake)
    await page.findByTestId('starter-counts')
    await waitFor(() => expect(fake.calls.filter((call) => call.path.endsWith('/overview')).length).toBeGreaterThan(2))
    expect(page.queryByTestId('starter-did')).not.toBeInTheDocument()
  })

  it('표와 발표 자료도 문서로 센다', async () => {
    const fake = fakeStarterServer()
    const api = fake.items.filter((item) => item.repoId === 'repo_loanapi')
    for (const [index, group] of (['document', 'sheet', 'slides'] as const).entries()) Object.assign(api[index]!, { group })
    renderRealApp('/starters/project', [...quietServer(), ...fake.handlers])
    await toBind(['loan-api'])
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('1', '3')))
  })

  it('끝나도 위쪽 띠의 프로젝트는 바뀌지 않고, 「프로젝트 열기」로 그 프로젝트에 간다', async () => {
    const { router, done } = await finish()
    fireEvent.click(within(done).getByRole('link', { name: DONE.open }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/organize/projects/prj_new1'))
    expect(getActiveProject()).toBeNull()
  })

  it('되돌리기: 무엇이 빠지고 무엇이 남는지 먼저 적고, 「빼기」를 눌러야 뺀다. 프로젝트는 지우지 않는다', async () => {
    const { fake, done } = await finish()
    const undo = page.getByTestId('real-starter-project')
    const before = fake.writes().length
    fireEvent.click(within(undo).getByRole('button', { name: DONE.undoAll }))
    const ask = await within(undo).findByTestId('starter-undo-ask')
    expect(within(ask).getAllByRole('listitem').map((line) => line.textContent)).toEqual(STARTER.undo.askRun(NEW_NAME))
    expect(ask).toHaveTextContent('프로젝트 자체는 남습니다')
    // 묻기만 했다.
    expect(fake.writes()).toHaveLength(before)

    fireEvent.click(within(ask).getByRole('button', { name: STARTER.undo.yes }))
    expect(await within(undo).findByTestId('starter-undone')).toHaveTextContent(STARTER.undo.done('450', NEW_NAME))
    const sent = fake.writes().slice(before)
    // 요청 하나: 이 틀의 실행 표시로 뺀다(자료 id 를 모으는 조회도 없다).
    expect(sent.map((call) => call.body)).toEqual([{ action: 'unlink', runId: readStarter().done[0]?.run }])
    expect(sent[0]?.path).toBe('/v1/projects/prj_new1/items')
    expect(fake.calls.some((call) => call.method === 'DELETE')).toBe(false)
    expect(fake.projects.some((row) => row.id === 'prj_new1')).toBe(true)
    expect(fake.links.get('prj_new1')?.size).toBe(0)

    expect(headLine()).toHaveTextContent(STARTER.done.titleUndone(NEW_NAME))
    // 되돌린 뒤: 띠는 '묶기'를 마친 것으로 그리지 않고, 빈 '이제 할 수 있는 것' 상자도 없다. 초점은 결과 줄에 있다.
    expect(within(within(done).getByTestId('starter-steps')).getAllByRole('listitem').map((cell) => cell.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'plain'])
    expect(within(done).getByRole('link', { name: STARTER.undo.toProject }).getAttribute('href')).toBe('/organize/projects/prj_new1')
    expect(within(done).queryByTestId('starter-did')).not.toBeInTheDocument()
    expect(within(done).queryByTestId('starter-next')).not.toBeInTheDocument()
    expect(within(done).getByRole('link', { name: STARTER.done.toShelf })).toBeInTheDocument()
    expect(document.activeElement).toBe(within(undo).getByTestId('starter-undone'))
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(countsLine('0', '0')))
    expect(readStarter().done[0]).toMatchObject({ unlinked: 450 })
    expect(within(undo).queryByRole('button', { name: DONE.undoAll })).not.toBeInTheDocument()

    // 하다 만 다른 것이 있으면 단추가 말없이 사라지지 않고 까닭을 적는다.
    act(() => saveDraft({ step: 'name', name: '연체 알림 정리' }))
    expect(within(undo).queryByRole('button', { name: STARTER.undo.relink })).not.toBeInTheDocument()
    expect(undo).toHaveTextContent(STARTER.undo.relinkBlocked)
    act(() => clearDraft())
    expect(undo).not.toHaveTextContent(STARTER.undo.relinkBlocked)

    // 같은 것을 다시 이을 수 있다(만들기는 건너뛴다).
    // 되살린 것은 걸음 3부터다(흩어진 것은 다시 찾는다). 「다음」을 눌러 확인 화면으로 간다.
    fireEvent.click(within(undo).getByRole('button', { name: STARTER.undo.relink }))
    const summary = await scatterNext()
    await waitFor(() => expect(summary).toHaveTextContent(STARTER.bind.summaryLinkOnly(NEW_NAME, '1', null, '450')))
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.creates()).toHaveLength(1)
    expect(fake.links.get('prj_new1')?.size).toBe(450)
  })

  it('고를 때 센 수와 서버의 수가 다르면 감추지 않고 적는다', async () => {
    const fake = fakeStarterServer()
    open('/starters/project', {}, fake)
    await toBind(['loan-web'])
    // 묶는 사이 그 프로젝트에 다른 길로 자료가 더 이어졌다고 하자: 잇기 응답 뒤에 하나를 더 잇는다.
    fake.hooks.failLink = () => {
      queueMicrotask(() => fake.links.get('prj_new1')?.add('itm_doc_00001'))
      return false
    }
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    await waitFor(() => expect(within(done).getByTestId('starter-differs')).toHaveTextContent(STARTER.done.differs('12', '13')))
  })

  it('최근에 끝낸 것이 선반에 남고, 기록이 없는 끝 화면 주소는 그렇게 알린다', async () => {
    const first = await finish()
    fireEvent.click(within(first.done).getByRole('link', { name: STARTER.done.toShelf }))
    const list = await page.findByTestId('starter-done-list')
    await waitFor(() => expect(list).toHaveTextContent(`프로젝트 만들기 · 「${NEW_NAME}」`))
    expect(list).toHaveTextContent('새로 이은 것 450개')
    expect(list).toHaveTextContent(STARTER.shelf.browserNote)
    expect(within(list).getByRole('link', { name: STARTER.shelf.doneOpen }).getAttribute('href')).toBe('/starters/project?done=prj_new1')
    first.unmount()

    open('/starters/project?done=prj_nobody')
    const unknown = await page.findByTestId('starter-done-unknown')
    expect(unknown).toHaveTextContent(STARTER.done.unknown)
    expect(within(unknown).getByRole('link', { name: STARTER.done.toShelf }).getAttribute('href')).toBe('/starters')
  })
})

describe('걸음 3 — 흩어진 것 찾기', () => {
  it("단서와 묶음을 보이고 '확실'만 미리 체크한다. 고른 것은 묶을 때 틀의 흩어진 것으로 이어지고, 끝 화면이 그 수를 적는다", async () => {
    const { fake } = open('/starters/project', { scattered: true })
    const scatter = await toScatter(['loan-api'])
    expect(within(scatter).getByTestId('starter-clues')).toHaveTextContent('loan-api')
    const bundles = within(scatter).getAllByTestId('starter-bundle')
    expect(bundles.map((line) => [line.getAttribute('data-key'), line.getAttribute('data-confidence')])).toEqual([
      [BUNDLE_SURE, 'sure'],
      [BUNDLE_LIKELY, 'likely'],
      [BUNDLE_ASK, 'ask'],
    ])
    await waitFor(() => expect(bundles.map((line) => line.getAttribute('data-answer'))).toEqual(['yes', 'none', 'none']))
    expect(within(bundles[0]!).getByRole('button', { name: /^이 프로젝트 것/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(bundles[1]!).getByRole('button', { name: /^이 프로젝트 것/ })).toHaveAttribute('aria-pressed', 'false')
    expect(within(scatter).getByTestId('starter-scatter-picked')).toHaveTextContent(STARTER.scatter.picked('2', '2', '0'))

    fireEvent.click(within(bundles[1]!).getByRole('button', { name: /^이 프로젝트 것/ }))
    fireEvent.click(within(bundles[2]!).getByRole('button', { name: /^아님/ }))
    expect(within(scatter).getByTestId('starter-scatter-picked')).toHaveTextContent(STARTER.scatter.picked('3', '2', '1'))
    expect(bundleLine(BUNDLE_ASK)).toHaveAttribute('data-answer', 'no')
    expect(readStarter().draft?.scatter).toMatchObject({ no: [BUNDLE_ASK], seen: [BUNDLE_SURE, BUNDLE_LIKELY, BUNDLE_ASK] })
    expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual([...INBOX_SURE, ...INBOX_LIKELY])

    await scatterNext()
    expect(within(page.getByTestId('starter-steps')).getAllByRole('listitem')[2]).toHaveTextContent(`3 · 흩어진 것 찾기 — ${STARTER.frame.pickedScatter('3')}`)
    expect(fake.writes()).toHaveLength(0)
    fireEvent.click(page.getByTestId('starter-go'))
    const done = await page.findByTestId('starter-done')
    const run = readStarter().done[0]?.run
    expect(fake.itemPosts().map((call) => call.body)).toEqual([
      { action: 'link', repoId: REPO_API, via: 'frame', runId: run },
      { action: 'link', itemIds: [...INBOX_SURE, ...INBOX_LIKELY], via: 'scattered', runId: run },
    ])
    await waitFor(() => expect(within(done).getByTestId('starter-counts')).toHaveTextContent(`${DONE.scattered}3`))
    expect(within(done).getByTestId('starter-linked')).toHaveTextContent(DONE.linked('453'))
    expect(within(done).queryByTestId('starter-did-scatter')).not.toBeInTheDocument()
    expect(readStarter().done[0]).toMatchObject({ linked: 453, expected: 453, scattered: 3, scatterLinked: 3 })
    // 끝낸 줄에는 고른 자료 id 도 묶음 열쇠도 남지 않는다.
    const raw = window.localStorage.getItem('ragdb.real.starter.project') ?? ''
    expect(raw).not.toContain('itm_')
    expect(raw).not.toContain('b_0')

    // 되돌리기 하나로 저장소째 이은 것과 흩어진 데서 이은 것이 함께 빠진다.
    fireEvent.click(page.getByRole('button', { name: DONE.undoAll }))
    fireEvent.click(within(await page.findByTestId('starter-undo-ask')).getByRole('button', { name: STARTER.undo.yes }))
    expect(await page.findByTestId('starter-undone')).toHaveTextContent(STARTER.undo.done('453', NEW_NAME))
    expect(fake.links.get('prj_new1')?.size).toBe(0)
  })

  it('묶음을 열면 낱개를 받아(읽기만) 하나씩 고를 수 있고, 한 번에 하나만 열린다', async () => {
    const { fake } = open('/starters/project', { scattered: true })
    await toScatter(['loan-api'])
    const sure = bundleLine(BUNDLE_SURE)
    const opener = within(sure).getByTestId('starter-bundle-open')
    expect(opener).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(opener)
    expect(opener).toHaveAttribute('aria-expanded', 'true')
    const first = await within(sure).findByRole('checkbox', { name: STARTER.scatter.itemCheck('loan-api_배포절차.md') })
    expect(first).toBeChecked()
    fireEvent.click(first)
    expect(first).not.toBeChecked()
    expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual(['itm_inbox_00002'])
    expect(within(sure).getByTestId('starter-bundle-part')).toHaveTextContent(STARTER.scatter.openCount('1', '2'))

    // 다른 묶음을 열면 앞의 것은 닫힌다(찾기를 통째로 다시 계산하는 조회라 하나씩 연다).
    fireEvent.click(within(bundleLine(BUNDLE_LIKELY)).getByTestId('starter-bundle-open'))
    await within(bundleLine(BUNDLE_LIKELY)).findByRole('checkbox', { name: STARTER.scatter.itemCheck('대출개편-회의록.md') })
    expect(within(bundleLine(BUNDLE_SURE)).getByTestId('starter-bundle-open')).toHaveAttribute('aria-expanded', 'false')
    expect(fake.scatters().map((call) => `${call.method} ${call.path}`)).toEqual(['GET /v1/scattered', 'GET /v1/scattered/items', 'GET /v1/scattered/items'])
    // 찾는 요청에는 뼈대의 id 와 새 프로젝트의 이름만 실린다(기본 프로젝트 범위).
    const query = new URLSearchParams(fake.scatters()[0]!.search)
    expect([...query.keys()].sort()).toEqual(['name', 'repoIds'])
    expect(query.get('repoIds')).toBe(REPO_API)
    expect(query.get('name')).toBe(NEW_NAME)
    expect(fake.scatters().every((call) => call.project === null)).toBe(true)
    expect(fake.writes()).toHaveLength(0)
  })

  it('찾은 것이 없으면 그렇게 적고 저절로 넘기지 않는다. 띠의 셋째 칸은 "고른 것 없음"이 된다', async () => {
    const { fake } = open('/starters/project')
    const scatter = await toScatter(['loan-web'])
    expect(within(scatter).getByTestId('starter-scatter-empty')).toHaveTextContent(STARTER.scatter.empty)
    expect(scatter).toHaveTextContent(STARTER.scatter.emptyNote)
    expect(readStarter().draft?.step).toBe('scatter')
    const summary = await scatterNext()
    expect(summary).toBeInTheDocument()
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterNone)
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    // 흩어진 것을 고르지 않았으면 잇는 요청은 저장소 줄 하나뿐이다.
    expect(fake.itemPosts()).toHaveLength(1)
  })

  it('찾기가 실패해도 막히지 않는다 — 다시 찾거나, 뼈대로 돌아가거나, 고르지 않고 넘어갈 수 있다', async () => {
    const fake = fakeStarterServer({ scattered: true })
    fake.hooks.failScatter = () => true
    open('/starters/project', {}, fake)
    await typeName()
    await pickOnly(['loan-api'])
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    const failed = await page.findByTestId('starter-scatter-failed')
    expect(failed).toHaveTextContent(STARTER.scatter.failed)
    expect(within(failed).getByRole('alert')).toHaveTextContent('잠시 뒤에 다시 해 주세요')

    // 다시 찾기: 이번에는 된다.
    fake.hooks.failScatter = () => false
    const step = page.getByTestId('starter-scatter')
    expect(within(step).getByRole('button', { name: STARTER.scatter.back })).toBeInTheDocument()
    expect(within(step).getByTestId('starter-scatter-skip')).toBeInTheDocument()
    fireEvent.click(within(step).getByRole('button', { name: STARTER.scatter.again }))
    await waitFor(() => expect(bundleLine(BUNDLE_SURE)).toHaveAttribute('data-answer', 'yes'))

    // 고르지 않고 넘어가기: 미리 체크된 것도 들고 가지 않는다.
    fireEvent.click(page.getByTestId('starter-scatter-skip'))
    await page.findByTestId('starter-summary')
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterNone)
    expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual([])
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.itemPosts().map((call) => linkBody(call).via)).toEqual(['frame'])
    expect(fake.links.get('prj_new1')?.size).toBe(450)
  })

  it('다시 들어왔을 때 이제 나오지 않는 것은 고른 것에서 빼고 그 수를 알린다', async () => {
    const first = open('/starters/project', { scattered: true })
    await toScatter(['loan-api'])
    await waitFor(() => expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual(INBOX_SURE))
    first.unmount()

    // 그 사이 고른 자료 하나가 없어졌다.
    const fake = fakeStarterServer({ scattered: true })
    fake.items.splice(fake.items.findIndex((item) => item.id === INBOX_SURE[1]), 1)
    open('/starters/project', {}, fake)
    await page.findByTestId('starter-scatter-next')
    expect(await page.findByTestId('starter-scatter-dropped')).toHaveTextContent(STARTER.scatter.pickedDropped('1'))
    expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual([INBOX_SURE[0]])
    expect(fake.writes()).toHaveLength(0)
  })

  it('화면을 새로 열어도 고른 것과 아니라고 한 것이 남아 있고, 저절로 묶이지 않는다', async () => {
    const first = open('/starters/project', { scattered: true })
    await toScatter(['loan-api'])
    await waitFor(() => expect(bundleLine(BUNDLE_SURE)).toHaveAttribute('data-answer', 'yes'))
    // 확실 묶음의 체크를 풀고, 아마 묶음을 고르고, 물어봐야 함은 아니라고 한다.
    fireEvent.click(within(bundleLine(BUNDLE_SURE)).getByRole('button', { name: /^이 프로젝트 것/ }))
    fireEvent.click(within(bundleLine(BUNDLE_LIKELY)).getByRole('button', { name: /^이 프로젝트 것/ }))
    fireEvent.click(within(bundleLine(BUNDLE_ASK)).getByRole('button', { name: /^아님/ }))
    first.unmount()

    const second = open('/starters/project', { scattered: true })
    await page.findByTestId('starter-scatter-next')
    await waitFor(() => expect(bundleLine(BUNDLE_LIKELY)).toHaveAttribute('data-answer', 'yes'))
    // 체크를 푼 확실 묶음은 다시 체크되지 않는다(이미 본 묶음이다).
    expect(bundleLine(BUNDLE_SURE)).toHaveAttribute('data-answer', 'none')
    expect(bundleLine(BUNDLE_ASK)).toHaveAttribute('data-answer', 'no')
    expect(page.queryByTestId('starter-scatter-dropped')).not.toBeInTheDocument()
    expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual(INBOX_LIKELY)
    expect(first.fake.writes()).toHaveLength(0)
    expect(second.fake.writes()).toHaveLength(0)
  })

  it('잘린 것은 감추지 않는다 — 묶음 안의 잘림, 보이지 않는 묶음, 살핀 자료의 윗선', async () => {
    const fake = fakeStarterServer({ scattered: true })
    fake.hooks.shapeScatter = (response) => ({
      ...response,
      scanned: { candidates: 30000, truncated: true },
      hidden: { bundles: 4, items: 37 },
      bundles: response.bundles.map((bundle) => (bundle.key === BUNDLE_SURE ? { ...bundle, count: 260, truncated: true } : bundle)),
    })
    open('/starters/project', {}, fake)
    const scatter = await toScatter(['loan-api'])
    expect(bundleLine(BUNDLE_SURE)).toHaveTextContent(STARTER.scatter.bundleCut('260', '2'))
    expect(scatter).toHaveTextContent(STARTER.scatter.bundlesCut('3', '4', '37'))
    expect(scatter).toHaveTextContent(STARTER.scatter.scanCut('30,000'))
    // 잘린 묶음에서도 고를 수 있는 것은 답에 온 id 뿐이다.
    await waitFor(() => expect(scatterIds(readStarter().draft?.scatter ?? null)).toEqual(INBOX_SURE))
  })

  it('이미 다른 프로젝트에 이어진 것은 "물어봐야 함"으로 나오고, 이 프로젝트에 이미 이은 것은 다시 나오지 않는다', async () => {
    const fake = fakeStarterServer({ scattered: true, otherProject: true })
    fake.links.set(OTHER_PROJECT, new Set(['itm_inbox_00004']))
    open('/starters/project', {}, fake)
    await toScatter(['loan-api'])
    expect(within(bundleLine(BUNDLE_ASK)).getByTestId('starter-bundle-ask')).toHaveTextContent('반납 안내 개편')
    expect(bundleLine(BUNDLE_ASK)).toHaveAttribute('data-answer', 'none')
  })

  it('걸음 3이 생기기 전의 기억(v:1, 새 칸 없음)으로 들어와도 깨지지 않고, 묶기 전에는 바꾸는 요청이 없다', async () => {
    window.localStorage.setItem(
      'ragdb.real.starter.project',
      JSON.stringify({
        v: 1,
        draft: { at: Date.now(), step: 'bind', name: NEW_NAME, tried: false, projectId: null, repoIds: [REPO_WEB], sourceIds: [], done: { repoIds: [], sourceIds: [] }, linked: 0 },
        done: [],
      }),
    )
    const { fake } = open('/starters/project', { scattered: true })
    // 옛 초안은 묶기 걸음에 있었다: 그대로 묶기 전 확인 화면이 뜨고, 흩어진 것은 고른 것이 없다.
    const summary = await page.findByTestId('starter-summary')
    await waitFor(() => expect(summary).toHaveTextContent(STARTER.bind.summary(NEW_NAME, '1', null, '12')))
    expect(page.getByTestId('starter-summary-scatter')).toHaveTextContent(STARTER.bind.scatterNone)
    expect(fake.writes()).toHaveLength(0)
    // 걸음 3으로 돌아가 볼 수 있다.
    fireEvent.click(page.getByRole('button', { name: STARTER.bind.backScatter }))
    await page.findByTestId('starter-scatter-next')
    expect(fake.writes()).toHaveLength(0)
    await scatterNext()
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.links.get('prj_new1')?.size).toBe(12)
    expect(readStarter().done[0]?.run).toMatch(/^[a-z0-9]{12}$/)
  })

  it('두 번 눌러도 한 번이다 — 걸음 3에서 고른 것이 있어도 만들기 하나, 줄마다 잇기 하나', async () => {
    const { fake } = open('/starters/project', { scattered: true })
    await toBind(['loan-api'])
    const go = page.getByTestId('starter-go')
    fireEvent.click(go)
    fireEvent.click(go)
    await page.findByTestId('starter-done')
    expect(fake.creates()).toHaveLength(1)
    expect(fake.itemPosts()).toHaveLength(2)
    expect(fake.links.get('prj_new1')?.size).toBe(452)
  })
})

describe('아직 받지 않은 저장소', () => {
  const surveyBox = (name: string) => page.findByRole('checkbox', { name: FRAME.checkSurvey(name) })
  const showAll = async () => fireEvent.click(await page.findByTestId('starter-show-all'))

  it('이름이 닿아도 미리 체크하지 않고, 닿지 않는 것은 접어 둔다. 커밋과 파일 수는 지어내지 않는다', async () => {
    const { fake } = open('/starters/project', { survey: ['loan-poc', 'room-booking'] })
    await typeName('loan 개편')
    expect(await surveyBox('loan-poc')).not.toBeChecked()
    await waitFor(async () => expect(await repoBox('loan-api')).toBeChecked())
    expect(await repoBox('loan-web')).toBeChecked()
    // 받은 파일이 없는 저장소는 닿아도 체크하지 않는다.
    expect(await repoBox('loan-archive')).not.toBeChecked()
    expect(await sourceBox('대출 문서')).not.toBeChecked()
    const group = page.getByTestId('starter-survey-repos')
    expect(group).toHaveTextContent(`${FRAME.surveyGroup} · ${FRAME.groupCount('1', '2', true)}`)
    expect(within(group).getByTestId('starter-survey-repo')).toHaveTextContent('——이름에 loan · 묶을 때 받음')
    await showAll()
    expect(await surveyBox('room-booking')).not.toBeChecked()
    expect(fake.writes()).toHaveLength(0)
  })

  it('더 새것을 받아 둔 옛 사본은 닿아도 프로그램이 고르지 않는다. 체크를 푼 줄은 접히지 않는다', async () => {
    const fake = fakeStarterServer({ extraRepos: 6 })
    // loan-extra-001 은 loan-api 의 옛 사본이다.
    fake.repos.find((row) => row.id === 'repo_extra001')!.remoteUrl = 'git@git.library.example:loans/loan-api.git'
    open('/starters/project', {}, fake)
    await typeName('loan 개편')
    await waitFor(async () => expect(await repoBox('loan-api')).toBeChecked())
    const old = await repoBox('loan-extra-001')
    expect(old).not.toBeChecked()
    expect(old.closest('tr')).toHaveTextContent(PROJECTS.copies.older)
    fireEvent.click(await repoBox('loan-web'))
    fireEvent.click(await page.findByTestId('starter-pick-reached'))
    expect(await repoBox('loan-web')).toBeChecked()
    expect(old).not.toBeChecked()
    // 모두 풀면 단서가 없어져도, 방금 푼 줄은 그 자리에 남아 다시 고를 수 있다.
    fireEvent.click(await repoBox('loan-web'))
    expect(await repoBox('loan-web')).not.toBeChecked()
  })

  it('손댄 뒤에는 이름을 고치고 돌아와도 체크를 바꾸지 않는다. 손대지 않았으면 다시 셈한다', async () => {
    open('/starters/project')
    await typeName('loan 개편')
    await waitFor(async () => expect(await repoBox('loan-api')).toBeChecked())
    fireEvent.click(page.getByRole('button', { name: FRAME.back }))
    await typeName('대출 개편')
    await waitFor(async () => expect(await sourceBox('대출 문서')).toBeChecked())
    expect(await repoBox('loan-api')).not.toBeChecked()
    fireEvent.click(await sourceBox('대출 문서'))
    fireEvent.click(page.getByRole('button', { name: FRAME.back }))
    await typeName('loan 개편')
    expect(await repoBox('loan-api')).not.toBeChecked()
    expect(readStarter().draft).toMatchObject({ repoIds: [], sourceIds: [], touched: true })
  })

  it('첫 저장소를 고르면 닿는 것이 위로 올라오되 체크되지 않고, 「닿는 N개 고르기」로 고른다. 닿는 것이 없으면 그렇게 적는다', async () => {
    open('/starters/project', { extraRepos: 6, survey: ['loan-poc'] })
    await typeName('연체 개편')
    expect(await page.findByTestId('starter-none-reached')).toHaveTextContent(FRAME.noneReached)
    expect(page.queryByTestId('starter-repo')).not.toBeInTheDocument()
    // 같은 일을 하는 단추를 둘 두지 않는다.
    expect(page.queryByTestId('starter-show-all')).not.toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: FRAME.showAll }))
    fireEvent.click(await repoBox('loan-web'))
    // loan-web 말고 loan-api 와 loan-extra 여섯이 닿는다. 빈 저장소와 받지 않은 저장소는 세지 않는다.
    const pick = page.getByTestId('starter-pick-reached')
    expect(pick).toHaveTextContent(FRAME.pickReached('7'))
    expect(await repoBox('loan-api')).not.toBeChecked()
    expect(page.getByTestId('starter-repos')).toHaveTextContent('이름에 loan · 같은 그룹 loans')
    fireEvent.click(pick)
    expect(document.activeElement).toBe(page.getByTestId('starter-picked'))
    expect(readStarter().draft?.repoIds).toHaveLength(8)
    expect(readStarter().draft?.take).toEqual([])
    expect(await surveyBox('loan-poc')).not.toBeChecked()
    expect(page.queryByTestId('starter-pick-reached')).not.toBeInTheDocument()
  })

  it('묶기를 누른 뒤에 받기를 시작하고, 끝 화면이 받는 중 · 실패 · 시작하지 못한 것을 보인다. 기억에는 번호만 적는다', async () => {
    const { fake, router, unmount } = open('/starters/project', { survey: ['loan-poc', 'loan-old', 'loan-gone'] })
    fake.hooks.skipReceive = (name) => (name === 'loan-gone' ? '폴더를 찾지 못했습니다' : null)
    await typeName('loan 개편')
    await pickOnly(['loan-api'])
    for (const name of ['loan-poc', 'loan-old', 'loan-gone']) fireEvent.click(await surveyBox(name))
    expect(page.getByTestId('starter-picked')).toHaveTextContent(FRAME.picked('1', '3', '0', '450'))
    expect(window.localStorage.getItem(STARTER_STORAGE_KEY)).not.toMatch(/loan-poc|sandbox/)
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    await scatterNext()
    expect(page.getByTestId('starter-summary-take')).toHaveTextContent(FRAME.bindTake('3'))
    expect(fake.writes()).toHaveLength(0)

    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(fake.writes().map((call) => call.path)).toEqual(['/v1/projects', '/v1/projects/prj_new1/items', '/v1/projects/prj_new1/receive'])
    const row = await page.findByTestId('starter-did-receive')
    await waitFor(() => expect(row).toHaveTextContent(DONE.receiving('2', '0', '6')))
    expect(row).toHaveTextContent(DONE.receiveSkipped('1', 'loan-gone: 폴더를 찾지 못했습니다'))
    expect(page.getByTestId('starter-linked')).toHaveTextContent(DONE.growing)
    expect(window.localStorage.getItem(STARTER_STORAGE_KEY)).not.toContain('loan-')
    Object.assign(fake.receives[0]!, { state: 'done', unread: 3281 })
    Object.assign(fake.receives[1]!, { state: 'failed', message: '도중에 멈췄습니다' })
    await waitFor(() => expect(row).toHaveTextContent(DONE.received('1')), { timeout: 5000 })
    expect(row).toHaveTextContent(DONE.receiveFailed('1', 'loan-old: 도중에 멈췄습니다'))
    expect(row).toHaveTextContent(DONE.receiveUnread('3,281', 'loan-poc'))
    expect(within(row).getByRole('link', { name: DONE.toBatch })).toHaveAttribute('href', '/ingest/batches/bat_take2')
    expect(within(row).getByRole('link', { name: DONE.toDrop })).toHaveAttribute('href', '/ingest/drop')

    // 새로 고치면 까닭은 모르지만 이름은 살펴본 목록에서 다시 찾는다. 목록에서도 없어졌으면 다시 살펴보라고 적는다.
    const at = `${router.state.location.pathname}${router.state.location.search}`
    unmount()
    const again = open(at, {}, fake)
    await waitFor(async () => expect(await page.findByTestId('starter-did-receive')).toHaveTextContent(`loan-gone — ${DONE.skipAgain}`))
    again.unmount()
    const kept = fake.surveyRepos.splice(0)
    const gone = open(at, {}, fake)
    await waitFor(async () => expect(await page.findByTestId('starter-did-receive')).toHaveTextContent(DONE.skipGone))
    gone.unmount()
    fake.surveyRepos.push(...kept)
    open(at, {}, fake)
    await page.findByTestId('starter-did-receive')

    // 되돌리기는 빼기까지이고 받은 자료를 지우지 않는다고 먼저 적는다. 다시 이으면 같은 실행으로 다시 보낸다.
    fireEvent.click(page.getByRole('button', { name: DONE.undoTaken }))
    expect(await page.findByTestId('starter-undo-ask')).toHaveTextContent(FRAME.undoTaken('2'))
    fireEvent.click(page.getByRole('button', { name: STARTER.undo.yes }))
    expect(await page.findByTestId('starter-undone')).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: STARTER.undo.relink }))
    await scatterNext()
    expect(page.getByTestId('starter-summary-take')).toHaveTextContent(FRAME.bindRetake('2'))
  }, 15_000)

  it('받을 저장소만 골라도 묶을 수 있다. 흩어진 것은 묻지 않고 넘어간다', async () => {
    const { fake } = open('/starters/project', { noRepos: true, docItems: 0, survey: ['loan-poc'] })
    await typeName('loan 개편')
    fireEvent.click(await surveyBox('loan-poc'))
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    expect(await page.findByTestId('starter-scatter-no-frame')).toHaveTextContent(FRAME.scatterNoFrame)
    const summary = await scatterNext()
    expect(summary).toHaveTextContent(FRAME.bindTakeOnly('loan 개편', false))
    fireEvent.click(page.getByTestId('starter-go'))
    expect(await page.findByTestId('starter-did-receive')).toBeInTheDocument()
    expect(fake.scatters()).toHaveLength(0)
  })

  it('받기를 시작하지 못하면 한 데까지를 보이고, 다시 누르면 이어 한다', async () => {
    const { fake } = open('/starters/project', { survey: ['loan-poc'] })
    fake.hooks.failReceive = () => true
    await typeName('loan 개편')
    await pickOnly(['loan-api'])
    fireEvent.click(await surveyBox('loan-poc'))
    fireEvent.click(page.getByRole('button', { name: FRAME.next }))
    await scatterNext()
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-partial')
    fake.hooks.failReceive = () => false
    fireEvent.click(page.getByTestId('starter-go'))
    expect(await page.findByTestId('starter-done')).toBeInTheDocument()
    expect(fake.receives).toHaveLength(1)
    expect(fake.creates()).toHaveLength(1)
  })

  it('다시 살펴봐서 줄이 바뀌면 고른 것에서 빼고 다시 골라 달라고 적는다', async () => {
    saveDraft({ step: 'frame', name: 'loan 개편', repoIds: [REPO_API], take: [{ surveyId: 'svy_old', seq: 4 }] })
    open('/starters/project', { survey: ['loan-poc'] })
    expect(await page.findByTestId('starter-take-lost')).toHaveTextContent(FRAME.takeLost('1'))
    await waitFor(() => expect(readStarter().draft?.take).toEqual([]))
    expect(readStarter().draft?.repoIds).toEqual([REPO_API])
  })

  it('다른 폴더 살펴보기: 이 틀을 떠나지 않고 폴더를 고르고, 끝나면 묶음이 새로 나온다. 고른 것은 그대로다', async () => {
    const fake = fakeStarterServer()
    let status = 'running'
    const state = () => ({
      surveyId: 'svy_0001', status, place: { label: 'old', path: 'C:/sandbox/old', kind: 'picked', cloud: null },
      progress: { files: 12, folders: 3, current: null, step: 'walking' }, error: null, startedAt: '2026-12-26T01:00:00.000Z', finishedAt: null, result: null,
    })
    const dir = (name: string, path: string) => ({ name, path, marks: [], enterable: true })
    const { router } = renderRealApp('/starters/project', [
      ...quietServer(),
      ...fake.handlers,
      http.post(apiAt('/v1/fs/dirs'), async ({ request }) => {
        const { path } = (await request.json()) as { path?: string }
        return HttpResponse.json(
          path === undefined
            ? { path: null, parent: null, crumbs: [{ label: '이 PC', path: null }], dirs: [dir('old', 'C:/sandbox/old')], truncated: false, quick: [], canSurvey: false }
            : { path, parent: null, crumbs: [{ label: '이 PC', path: null }, { label: 'old', path }], dirs: [], truncated: false, quick: [], canSurvey: true },
        )
      }),
      http.post(apiAt('/v1/surveys'), () => HttpResponse.json(state())),
      http.get(apiAt('/v1/surveys/svy_0001'), () => HttpResponse.json(state())),
    ])
    await typeName('loan 개편')
    await pickOnly(['loan-web'])
    fireEvent.click(page.getByTestId('starter-survey-open'))
    fireEvent.click(await page.findByRole('button', { name: 'old' }))
    await waitFor(() => expect(page.getByTestId('starter-survey-go')).toBeEnabled())
    fireEvent.click(page.getByTestId('starter-survey-go'))
    expect(await page.findByTestId('starter-survey-running')).toHaveTextContent(FRAME.survey.running('12', '3'))
    fake.surveyRepos.push({ surveyId: 'svy_0001', seq: 1, name: 'loan-poc', location: 'C:/sandbox/old/loan-poc', surveyedAt: '2026-12-26T01:00:00.000Z' })
    status = 'done'
    expect(await page.findByTestId('starter-survey-done', {}, { timeout: 5000 })).toHaveTextContent(FRAME.survey.done('1'))
    expect(await surveyBox('loan-poc')).not.toBeChecked()
    expect(router.state.location.pathname).toBe('/starters/project')
    expect(readStarter().draft).toMatchObject({ name: 'loan 개편', repoIds: [REPO_WEB] })
  }, 15_000)
})

describe('작은 것', () => {
  it('머리 줄: 묶기를 눌렀지만 만들어졌는지 확인하지 못한 화면에서는 "아무것도 바뀌지 않는다"고 약속하지 않는다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    expect(headLine()).toHaveTextContent(FRAME.headLine(NEW_NAME))
    let lost = false
    fake.hooks.failCreate = () => {
      lost = true
      return 'lost'
    }
    fake.hooks.failProjects = () => lost
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-create-failed')
    expect(headLine()).toHaveTextContent(STARTER.frame.afterTry)
    expect(headLine()).not.toHaveTextContent('바뀌지 않습니다')

    // 다시 눌러 같은 이름의 빈 프로젝트에 이을지 묻는 화면에서도 같다.
    lost = false
    fake.hooks.failCreate = () => null
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-clash-ask')
    expect(headLine()).toHaveTextContent(STARTER.frame.afterTry)
  })

  it('머리 줄: 서버가 만들기를 거절했으면(바뀐 것이 없음이 확실하면) 처음의 약속 그대로다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-web'])
    fake.hooks.failCreate = () => 'reject'
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-create-failed')
    expect(headLine()).toHaveTextContent(FRAME.headLine(NEW_NAME))
  })

  it('멈춘 뒤에도 위쪽 띠의 프로젝트 고르개가 서버의 수를 보인다', async () => {
    const { fake } = open('/starters/project')
    await toBind(['loan-api', 'loan-web'])
    // 첫 줄의 잇기가 서버에 닿은 때 「멈추기」를 누른다.
    fake.hooks.failLink = (nth) => {
      if (nth === 1) fireEvent.click(page.getByRole('button', { name: STARTER.run.stop }))
      return false
    }
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-partial')
    await waitFor(() => expect(within(page.getByTestId('project-picker')).getByRole('combobox')).toHaveTextContent(`${NEW_NAME} (450)`))
  })

  it('끝 화면의 머리 줄은 초점을 받아도 테두리를 그리지 않는다', async () => {
    open('/starters/project')
    await toBind(['loan-web'])
    fireEvent.click(page.getByTestId('starter-go'))
    await page.findByTestId('starter-done')
    expect(document.activeElement).toBe(headLine())
    expect(headLine().className.split(' ')).toContain('outline-none')
  })
})

describe('문장', () => {
  it('이름 뒤의 조사를 받침에 맞춰 고른다', () => {
    expect(josa('대출 API 개편', '을')).toBe('을')
    expect(josa('대출 관리', '을')).toBe('를')
    expect(josa('대출 관리', '은')).toBe('는')
    expect(josa('반납 안내 개편', '로')).toBe('으로')
    expect(josa('연체 알림 메일', '로')).toBe('로')
    expect(josa('대출 관리', '로')).toBe('로')
    expect(josa('개편 2', '을')).toBe('를')
    expect(josa('개편 3', '로')).toBe('으로')
    expect(josa('개편 7', '로')).toBe('로')
    // 한글도 숫자도 아니면 고르지 못하므로 둘을 함께 적는다.
    expect(josa('loan-api', '을')).toBe('을(를)')
    expect(STARTER.done.title('대출 관리')).toBe('프로젝트 「대출 관리」를 묶었습니다')
    expect(STARTER.undo.done('3', '대출 관리')).toBe('3개를 뺐습니다. 프로젝트 「대출 관리」는 남아 있습니다.')
    expect(STARTER.frame.otherProject('반납 안내 개편', '기본 프로젝트')).toContain('「반납 안내 개편」을 보고 있지만')
  })

  it('걸리는 시간의 어림과 옛 낱말을 적지 않는다', () => {
    const texts: string[] = []
    const walk = (value: unknown): void => {
      if (typeof value === 'string') texts.push(value)
      else if (typeof value === 'function') walk((value as (...args: string[]) => unknown)('가', '나', '다', '라'))
      else if (Array.isArray(value)) value.forEach(walk)
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk)
    }
    walk(STARTER)
    walk(DONE)
    walk(FRAME)
    expect(texts.length).toBeGreaterThan(80)
    for (const text of texts) {
      expect(text).not.toMatch(/\d+\s*(분|초|시간)/)
      expect(text).not.toMatch(/약 |쯤|정도 걸/)
      expect(text).not.toContain('RAG화')
      expect(text).not.toContain('추천')
    }
  })
})
