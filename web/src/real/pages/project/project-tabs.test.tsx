import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getActiveProject, setActiveProject } from '../../api/classify'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { resetStarterForTest, saveProjectNo } from '../../starter/memory'
import { status, statusBatch } from '../../test/fixtures'
import { apiAt, getJson, quietServer, renderRealApp } from '../../test/render'
import {
  BASE_PROJECT,
  BUNDLE_ASK,
  BUNDLE_LIKELY,
  BUNDLE_SURE,
  GUIDE,
  OTHER_PROJECT,
  REPO_API,
  REPO_WEB,
  SOURCE_DOCS,
  driftRow,
} from '../../test/starter-fixtures'
import { fakeProjectServer } from './project-fixtures'

/** 「프로젝트」 하나의 탭 다섯. 문서 탭은 docs-tab.test.tsx 가 본다. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const T = PROJECTS
const O = OVERVIEW
const group = (name: string, n: number) => O.table.group(name, String(n))
const ALL = O.table.foldLabel(O.table.drift, O.table.all)
const HERE = `/organize/projects/${OTHER_PROJECT}`

/** 「반납 안내 개편」에 저장소 둘(loan-api 20, loan-web 12)과 폴더(7)를 이어 둔 서버. scattered 면 흩어진 것이 확실 2 · 아마 1 나온다 */
function server(options: { scattered?: boolean } = {}) {
  const fake = fakeProjectServer({ apiItems: 20, ...options })
  fake.links.set(OTHER_PROJECT, new Set(fake.items.filter((item) => item.repoId === REPO_API || item.repoId === REPO_WEB || item.sourceId === SOURCE_DOCS).map((item) => item.id)))
  return fake
}

function open(path: string, fake = server()) {
  return { fake, ...renderRealApp(path, [...quietServer(), ...fake.handlers]) }
}

const calls = (fake: ReturnType<typeof server>, tail: string) => fake.calls.filter((call) => call.path === `/v1/projects/${OTHER_PROJECT}${tail}`)

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('탭과 주소', () => {
  it('탭 다섯이 주소를 갖고, 탭을 옮겨도 화면을 새로 그리지 않는다(프로젝트 요약을 다시 묻지 않는다)', async () => {
    const { fake, router } = open(HERE)
    const tabs = await page.findByTestId('project-tabs')
    // 문서의 수는 한눈에의 답이 온 뒤에 적힌다.
    await waitFor(() => expect(within(tabs).getByRole('link', { name: /^문서/ }).textContent).toMatch(/^문서 \d/))
    expect(within(tabs).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [T.tabs.overview, HERE],
      [expect.stringMatching(/^문서 \d+$/), `${HERE}/docs`],
      [`${T.tabs.repos} 2`, `${HERE}/repos`],
      [`${T.tabs.items} 39`, `${HERE}/items`],
      [T.tabs.connect, `${HERE}/connect`],
    ])
    expect(await page.findByTestId('project-tab-overview')).toBeInTheDocument()
    const asked = calls(fake, '').length
    for (const [name, id] of [[/^저장소/, 'project-repos'], [/^자료/, 'project-tab-items'], [T.tabs.connect, 'project-tab-connect'], [T.tabs.overview, 'project-tab-overview']] as const) {
      fireEvent.click(within(page.getByTestId('project-tabs')).getByRole('link', { name }))
      // 요약이 남아 있으므로 곧바로 그려진다.
      expect(await page.findByTestId(id)).toBeInTheDocument()
      expect(page.getByTestId('project-tabs')).toBe(tabs)
      expect(within(tabs).getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    }
    expect(router.state.location.pathname).toBe(HERE)
    expect(calls(fake, '')).toHaveLength(asked)
    expect(fake.writes()).toHaveLength(0)
  })

  it('모르는 탭은 한눈에로 넘기고, 뒤로 가기에 남기지 않는다', async () => {
    const { router } = open(`${HERE}/nowhere`)
    expect(await page.findByTestId('project-tab-overview')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(HERE)
    expect(router.state.historyAction).toBe('REPLACE')
  })

  it.each(['', '/repos', '/items', '/connect'])('프로젝트를 바꾸는 단추는 어느 탭에서나 있고, 머리의 단추는 저장소 탭에서만 저장소 더하기다(%s)', async (tail) => {
    open(`${HERE}${tail}`)
    const repos = tail === '/repos'
    expect(await page.findByRole('button', { name: repos ? T.add.repo : T.rename.open })).toBeInTheDocument()
    expect(page.queryByRole('button', { name: repos ? T.rename.open : T.add.repo })).not.toBeInTheDocument()
    expect(page.getByRole('button', { name: T.page.switch('반납 안내 개편') })).toBeInTheDocument()
  })
})

describe('한눈에', () => {
  it('코드와 다를 수 있는 문서를 셋까지 보이고 [모두 보기]로 그 자리에서 펼친다', async () => {
    const fake = server()
    fake.drift.rows = [
      driftRow(1, { open: 3 }),
      driftRow(2, { first: { name: 'POST /loans/{id}/renew', line: 40, status: 'absent', confidence: 'medium' } }),
      driftRow(3, { open: 0, high: 0, first: null, staleDays: 124 }),
      driftRow(4),
    ]
    open(HERE, fake)
    const box = await page.findByTestId('project-drift')
    expect(within(box).getByRole('rowheader')).toHaveTextContent(group(O.table.drift, 4))
    expect(box).toHaveTextContent(O.table.rest('1'))
    const rows = within(box).getAllByTestId('project-drift-doc')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('12번째 줄 lateFeeRate — 전에는 코드에 있었는데 지금은 없음 · 그 밖에 2곳')
    expect(rows[1]).toHaveTextContent('40번째 줄 POST /loans/{id}/renew — 코드에서 찾지 못함')
    expect(rows[2]).toHaveTextContent(T.overview.stale('124'))
    fireEvent.click(within(box).getByRole('button', { name: ALL }))
    expect(within(box).getAllByTestId('project-drift-doc')).toHaveLength(4)
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
  })

  it('50개를 넘으면 앞의 것만 보인다고 적는다', async () => {
    const fake = server()
    fake.drift.rows = Array.from({ length: 53 }, (_, index) => driftRow(index + 1))
    const { router } = open(HERE, fake)
    const box = await page.findByTestId('project-drift')
    expect(within(box).getByRole('rowheader')).toHaveTextContent(group(O.table.drift, 53))
    fireEvent.click(within(box).getByRole('button', { name: ALL }))
    expect(box).toHaveTextContent(T.overview.cut('53', '50'))
    // 나머지를 볼 길. 이 프로젝트를 보고 있지 않으면 바꿔서 간다.
    const cut = within(box).getByTestId('project-drift-cut')
    expect(cut).toHaveTextContent(T.overview.toDriftNote)
    fireEvent.click(within(cut).getByRole('button', { name: T.overview.toDriftSwitch }))
    expect(getActiveProject()).toBe(OTHER_PROJECT)
    await waitFor(() => expect(router.state.location.pathname).toBe('/organize/drift'))
  })

  it('50개를 넘고 이 프로젝트를 보고 있으면 「문서 어긋남」으로 가는 링크다. 넘지 않으면 없다', async () => {
    const fake = server()
    fake.drift.rows = Array.from({ length: 53 }, (_, index) => driftRow(index + 1))
    setActiveProject(OTHER_PROJECT)
    const first = open(HERE, fake)
    fireEvent.click(await page.findByRole('button', { name: ALL }))
    expect(page.getByRole('link', { name: T.overview.toDrift }).getAttribute('href')).toBe('/organize/drift')
    first.unmount()
    fake.drift.rows = fake.drift.rows.slice(0, 50)
    open(HERE, fake)
    fireEvent.click(await page.findByRole('button', { name: ALL }))
    expect(page.queryByTestId('project-drift-cut')).not.toBeInTheDocument()
  })

  it('둘 다 답을 받았고 남은 것이 없을 때만 손볼 것이 없다고 적는다', async () => {
    const { fake } = open(HERE)
    expect(await page.findByTestId('project-overview-none')).toHaveTextContent(T.overview.none)
    expect(page.queryByTestId('project-found')).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('한눈에 조회가 실패하면 없다고 하지 않고, 흩어진 것 묶음과 탭은 남는다', async () => {
    const fake = server({ scattered: true })
    fake.hooks.failOverview = () => true
    open(HERE, fake)
    expect(await page.findByText('한눈에를 만들지 못했습니다')).toBeInTheDocument()
    expect(await page.findByTestId('project-found')).toBeInTheDocument()
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    expect(page.getByTestId('project-tabs')).toBeInTheDocument()
  })

  it('흩어진 것 찾기가 실패해도 어긋난 문서는 보이고, 없다고 하지 않는다', async () => {
    const fake = server()
    fake.hooks.failScatter = () => true
    fake.drift.rows = [driftRow(1)]
    const first = open(HERE, fake)
    expect(await page.findByTestId('project-found-failed')).toHaveTextContent(T.overview.findFailed)
    expect(await page.findByTestId('project-drift')).toBeInTheDocument()
    first.unmount()
    fake.drift.rows = []
    open(HERE, fake)
    await page.findByTestId('project-found-failed')
    await waitFor(() => expect(calls(fake, '/overview')).toHaveLength(2))
    await act(async () => {})
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
  })

  it('이 프로젝트 것으로 보이는 자료: 확실 · 아마만 세고 [아님]은 빼며, 탭을 오가도 한 번만 묻는다', async () => {
    const { fake } = open(HERE, server({ scattered: true }))
    const found = await page.findByTestId('project-found')
    expect(found).toHaveTextContent(T.overview.scattered('3'))
    expect(within(page.getByTestId('project-new')).getByRole('rowheader')).toHaveTextContent(group(O.table.fresh, 3))
    expect(found).toHaveTextContent(T.overview.scatteredWhy('2', '1'))
    const tabs = page.getByTestId('project-tabs')
    fireEvent.click(within(tabs).getByRole('link', { name: T.tabs.connect }))
    await page.findByTestId('project-guide')
    // 그 사이 [아님]이라 한 묶음은 수에서 빠진다. '물어볼 것'은 처음부터 세지 않으므로 더 빼지 않는다.
    saveProjectNo(OTHER_PROJECT, [BUNDLE_SURE, BUNDLE_ASK])
    fireEvent.click(within(tabs).getByRole('link', { name: T.tabs.overview }))
    expect(await page.findByTestId('project-found')).toHaveTextContent(T.overview.scatteredWhy(null, '1'))
    expect(fake.scatters()).toHaveLength(1)
    // 위쪽 띠에서 무엇을 보든 같은 범위로 묻는다.
    expect(fake.scatters()[0]?.project).toBeNull()
  })

  it('모두 [아님]이면 손볼 것이 없다', async () => {
    saveProjectNo(OTHER_PROJECT, [BUNDLE_SURE, BUNDLE_LIKELY])
    open(HERE, server({ scattered: true }))
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(page.queryByTestId('project-found')).not.toBeInTheDocument()
  })

  it('[묶음으로 보기]는 자료 탭으로 가서 바로 찾고 초점을 결과로 옮긴다. 이동 상태는 남기지 않는다', async () => {
    const { fake, router } = open(HERE, server({ scattered: true }))
    fireEvent.click(await page.findByRole('link', { name: T.overview.bundles }))
    const result = await page.findByTestId('project-again-result')
    expect(document.activeElement).toBe(result)
    expect(router.state.location.pathname).toBe(`${HERE}/items`)
    expect(router.state.location.state).toBeNull()
    expect(fake.scatters()).toHaveLength(2)
    expect(fake.writes()).toHaveLength(0)
  })

  it('견주기가 남아 있으면 그렇게 적고, 눌러야 이어서 견준다. 다른 프로젝트를 보고 있어도 요청마다 이 프로젝트의 범위로 보낸다', async () => {
    const fake = server()
    fake.projects.push({ id: 'prj_third', name: '연체 알림 정리', isDefault: false, createdAt: '2026-12-11T00:00:00.000Z' })
    fake.drift.pending = 9
    const answers = [
      { code: 4, docs: 0, resolved: 0, pending: 5 },
      { code: 0, docs: 3, resolved: 2, pending: 0 },
    ]
    fake.hooks.sync = () => {
      const part = answers.shift() ?? null
      if (part !== null) fake.drift.pending = part.pending
      return part
    }
    setActiveProject('prj_third')
    open(HERE, fake)
    const box = await page.findByTestId('project-drift-pending')
    expect(box).toHaveTextContent(T.overview.pending('9'))
    await waitFor(() => expect(fake.scatters()).toHaveLength(1))
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)

    fireEvent.click(within(box).getByRole('button', { name: T.overview.sync }))
    const synced = await page.findByTestId('project-drift-synced')
    expect(document.activeElement).toBe(synced)
    expect(fake.writes().map((call) => [call.path, call.project])).toEqual([
      ['/v1/drift/sync', OTHER_PROJECT],
      ['/v1/drift/sync', OTHER_PROJECT],
    ])
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(getActiveProject()).toBe('prj_third')
    // 견준 뒤에 흩어진 것을 다시 찾지 않는다.
    expect(fake.scatters()).toHaveLength(1)
  })

  it('견줄 것이 남은 동안에는 스스로 다시 묻고, 뒤에서 끝나면 수가 바뀐다. 남은 것이 없으면 다시 묻지 않는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const fake = server()
      fake.drift.pending = 9
      open(HERE, fake)
      expect(await page.findByTestId('project-drift-pending')).toHaveTextContent(T.overview.pending('9'))
      fake.drift.pending = 0
      fake.drift.rows = [driftRow(1)]
      await act(() => vi.advanceTimersByTimeAsync(11_000))
      expect(await page.findByTestId('project-drift')).toHaveTextContent(group(O.table.drift, 1))
      expect(page.queryByTestId('project-drift-pending')).not.toBeInTheDocument()
      const asked = calls(fake, '/overview').length
      await act(() => vi.advanceTimersByTimeAsync(30_000))
      expect(calls(fake, '/overview')).toHaveLength(asked)
      expect(fake.writes()).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('나아가지 못하면 멈추고, 실패하면 까닭을 보인다', async () => {
    const fake = server()
    fake.drift.pending = 4
    fake.hooks.sync = () => ({ code: 0, docs: 0, resolved: 0, pending: 4 })
    open(HERE, fake)
    const box = await page.findByTestId('project-drift-pending')
    fireEvent.click(within(box).getByRole('button', { name: T.overview.sync }))
    expect(await within(box).findByText(T.overview.stuck)).toBeInTheDocument()
    expect(fake.writes()).toHaveLength(1)
    fake.hooks.sync = () => null
    fireEvent.click(within(box).getByRole('button', { name: T.overview.sync }))
    expect(await page.findByText('견주지 못했습니다')).toBeInTheDocument()
    expect(page.queryByTestId('project-drift-synced')).not.toBeInTheDocument()
  })

  it('이어서 견주는 중에 다른 탭에 다녀와도 도는 중으로 보이고, 되풀이는 하나다', async () => {
    const fake = server()
    fake.drift.pending = 120
    // 답을 붙잡아 둔다: 시험이 풀어 줄 때까지 둘째 요청이 끝나지 않는다.
    const gate = { nth: 0, open: () => {} }
    const held = new Promise<void>((resolve) => (gate.open = resolve))
    const slow = http.post(apiAt('/v1/drift/sync'), async () => {
      gate.nth += 1
      if (gate.nth === 1) return HttpResponse.json({ code: 40, docs: 0, resolved: 0, pending: 80 })
      await held
      fake.drift.pending = 0
      return HttpResponse.json({ code: 0, docs: 60, resolved: 20, pending: 0 })
    })
    renderRealApp(HERE, [slow, ...quietServer(), ...fake.handlers])
    fireEvent.click(await page.findByRole('button', { name: T.overview.sync }))
    expect(await page.findByText(T.overview.syncing('40', '80'))).toBeInTheDocument()
    const tabs = page.getByTestId('project-tabs')
    fireEvent.click(within(tabs).getByRole('link', { name: new RegExp(`^${T.tabs.repos}`) }))
    await page.findByTestId('project-repos')
    fireEvent.click(within(tabs).getByRole('link', { name: T.tabs.overview }))
    expect(await page.findByText(T.overview.syncing('40', '80'))).toBeInTheDocument()
    expect(page.getByRole('button', { name: T.overview.sync })).toBeDisabled()
    gate.open()
    expect(await page.findByTestId('project-drift-synced')).toBeInTheDocument()
    expect(gate.nth).toBe(2)
  })

  it('빈 프로젝트는 자료를 이을 곳을 알린다', async () => {
    // 느린 찾기를 기다리지 않고 곧바로, 새 프로젝트가 아니라 **이 프로젝트에** 더하는 곳으로 보낸다.
    open(HERE, fakeProjectServer())
    const empty = await page.findByTestId('project-overview-empty')
    expect(within(empty).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [T.add.repo, `${HERE}/repos?add=repo`],
      [T.add.folder, `${HERE}/items?add=folder`],
    ])
    fireEvent.click(within(empty).getByRole('link', { name: T.add.repo }))
    expect(await page.findAllByTestId('project-add-row')).toHaveLength(2)
  })

  it('기본 프로젝트에서는 흩어진 것을 찾지 않는다', async () => {
    const { fake } = open(`/organize/projects/${BASE_PROJECT}`)
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(fake.scatters()).toHaveLength(0)
  })
})

describe('받기가 끝났을 때', () => {
  it('돌던 묶음이 끝나면 열어 둔 프로젝트의 수와 저장소 줄을 다시 받는다. 흩어진 것은 다시 찾지 않는다', async () => {
    const fake = server({ scattered: true })
    const linked = fake.links.get(OTHER_PROJECT)!
    const web = fake.items.filter((item) => item.repoId === REPO_WEB).map((item) => item.id)
    for (const id of web) linked.delete(id)
    let busy = true
    const { router } = renderRealApp(HERE, [...fake.handlers, http.get(apiAt('/v1/status'), () => HttpResponse.json(status(busy ? [statusBatch()] : [])))])
    await page.findByTestId('project-found')
    await act(() => router.navigate(`${HERE}/repos`))
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(1))
    for (const id of web) linked.add(id)
    busy = false
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(2))
    expect(within(page.getByTestId('project-tabs')).getByRole('link', { name: new RegExp(`^${T.tabs.repos}`) })).toHaveTextContent(`${T.tabs.repos} 2`)
    await waitFor(() => expect(page.getAllByTestId('project-repo')[1]).toHaveTextContent('TypeScript'))
    expect(fake.scatters()).toHaveLength(1)
    expect(fake.writes()).toHaveLength(0)
  })
})

describe('자료 탭에서 고른 것', () => {
  it('다른 탭에 다녀와도 체크와 찾은 결과가 남고, [묶음으로 보기]로 와도 다시 찾아 지우지 않는다', async () => {
    const { fake } = open(`${HERE}/items`, server({ scattered: true }))
    const rows = await page.findAllByTestId('project-item')
    fireEvent.click(within(rows[0]!).getByRole('checkbox'))
    fireEvent.click(within(rows[1]!).getByRole('checkbox'))
    fireEvent.click(page.getByTestId('project-again-go'))
    const result = await page.findByTestId('project-again-result')
    const sure = () => within(page.getByTestId('project-again-result')).getAllByTestId('starter-bundle').find((line) => line.getAttribute('data-key') === BUNDLE_SURE)!
    // 미리 체크된 '확실' 묶음을 푼다(다시 찾으면 되살아나는 것으로 가린다).
    fireEvent.click(within(sure()).getAllByRole('button').find((one) => one.getAttribute('aria-pressed') === 'true')!)
    expect(sure().getAttribute('data-answer')).not.toBe('yes')
    const answer = sure().getAttribute('data-answer')
    expect(fake.scatters()).toHaveLength(1)

    const tabs = page.getByTestId('project-tabs')
    fireEvent.click(within(tabs).getByRole('link', { name: new RegExp(`^${T.tabs.repos}`) }))
    await page.findByTestId('project-repos')
    expect(page.getByTestId('project-tab-items')).not.toBeVisible()
    fireEvent.click(within(tabs).getByRole('link', { name: T.tabs.overview }))
    fireEvent.click(await page.findByRole('link', { name: T.overview.bundles }))
    expect(page.getByTestId('project-tab-items')).toBeVisible()
    expect(page.getAllByTestId('project-item').filter((row) => within(row).getByRole<HTMLInputElement>('checkbox').checked)).toHaveLength(2)
    await waitFor(() => expect(document.activeElement).toBe(result))
    expect(sure().getAttribute('data-answer')).toBe(answer)
    // 자료 탭의 한 번과 한눈에의 한 번뿐이다.
    expect(fake.scatters()).toHaveLength(2)
    expect(fake.writes()).toHaveLength(0)

    // 닫은 뒤에 다시 [묶음으로 보기]로 오면 그때는 찾는다.
    fireEvent.click(within(result).getByRole('button', { name: T.again.close }))
    fireEvent.click(within(tabs).getByRole('link', { name: T.tabs.overview }))
    fireEvent.click(await page.findByRole('link', { name: T.overview.bundles }))
    await page.findByTestId('project-again-result')
    expect(fake.scatters()).toHaveLength(3)
  })
})

describe('자료로 가는 길', () => {
  it('이 프로젝트를 보고 있으면 그냥 링크다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1), driftRow(2, { first: null, staleDays: 100 })]
    setActiveProject(OTHER_PROJECT)
    const { router } = open(HERE, fake)
    const box = await page.findByTestId('project-drift')
    expect(within(box).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/organize/items/itm_drift_1?line=12', '/organize/items/itm_drift_2'])
    expect(box).not.toHaveTextContent(O.head.away)
    await act(() => router.navigate(`${HERE}/repos`))
    expect((await page.findByRole('link', { name: T.repos.files })).getAttribute('href')).toBe(`/organize/items?repoId=${REPO_API}`)
  })

  it('다른 프로젝트를 보고 있으면 바꾼다고 적은 단추이고, 눌러야 바뀐 뒤 옮겨 간다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1)]
    const { router } = open(HERE, fake)
    const box = await page.findByTestId('project-drift')
    expect(within(box).queryAllByRole('link')).toHaveLength(0)
    // 바꾸면 무엇이 달라지는지는 화면 위에 한 번만 적는다.
    expect(page.getAllByText(O.head.away)).toHaveLength(1)
    expect(box).not.toHaveTextContent(O.head.away)
    expect(getActiveProject()).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: T.overview.seeLabel('대출-흐름-1.md', O.table.seeSwitch) }))
    expect(getActiveProject()).toBe(OTHER_PROJECT)
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/organize/items/itm_drift_1?line=12'))
  })

  it('위쪽 띠에서 프로젝트를 바꾸면 답이 같아도 링크가 단추로 바뀐다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1)]
    setActiveProject(OTHER_PROJECT)
    open(HERE, fake)
    const box = await page.findByTestId('project-drift')
    expect(within(box).getAllByRole('link')).toHaveLength(1)
    fireEvent.change(await page.findByRole('combobox', { name: '프로젝트 고르기' }), { target: { value: BASE_PROJECT } })
    await waitFor(() => expect(within(page.getByTestId('project-drift')).queryAllByRole('link')).toHaveLength(0))
  })
})

describe('저장소', () => {
  it('표와 고른 저장소 한 장을 보인다', async () => {
    open(`${HERE}/repos`)
    const repos = await page.findByTestId('project-repos')
    await within(repos).findByText('loan-api 은 도서관 대출 업무의 저장소입니다.')
    const rows = within(repos).getAllByTestId('project-repo')
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([REPO_API, REPO_WEB])
    expect([...rows[1]!.querySelectorAll('td')].map((cell) => cell.textContent).filter((_, index) => index !== 2)).toEqual(['loan-web', 'C:\\sandbox\\work\\loan-web', 'TypeScript', '12', '3', '—', '2'])
    const name = within(rows[1]!).getByRole('button', { name: 'loan-web' })
    fireEvent.click(name)
    expect(name).toHaveAttribute('aria-current', 'true')
    const sheet = within(repos).getByTestId('project-repo-sheet')
    expect(sheet).toHaveAttribute('data-id', REPO_WEB)
    // 한 장은 표의 줄 사이가 아니라 표 아래에 있다.
    expect(within(repos).getByRole('table')).not.toContainElement(sheet)
    for (const text of ['C:\\sandbox\\work\\loan-web', 'https://git.library.example/loans/loan-web.git', 'main', '01234567', 'package.json', 'src 10', '3개', T.repos.whole]) expect(sheet).toHaveTextContent(text)
  })

  it('이름이 같은 저장소가 둘이면 서버가 준, 길이 붙은 이름으로 가린다. 빼기 물음도 그 이름으로 묻는다', async () => {
    const fake = server()
    fake.repos.find((one) => one.id === REPO_WEB)!.name = 'loan-api'
    fake.facts.set(REPO_API, { label: 'loan-api (work/loan-api)' })
    fake.facts.set(REPO_WEB, { label: 'loan-api (old/loan-api)' })
    open(`${HERE}/repos`, fake)
    fireEvent.click(await page.findByRole('button', { name: 'loan-api (old/loan-api)' }))
    expect(page.getByRole('button', { name: 'loan-api (work/loan-api)' })).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: T.repos.unlinkLabel('loan-api (old/loan-api)') }))
    expect(page.getByTestId('project-repo-ask')).toHaveTextContent(T.repos.ask('loan-api (old/loan-api)', '12'))
  })

  it('고르면 한 장과 누른 이름을 창 안으로 부른다. 처음 열 때는 밀지 않는다', async () => {
    const seen: (string | null)[] = []
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      if (this.closest('[data-testid="project-repos"]') !== null) seen.push(this.getAttribute('data-id') ?? this.textContent)
    })
    try {
      open(`${HERE}/repos`)
      const repos = await page.findByTestId('project-repos')
      await within(repos).findByText('loan-api 은 도서관 대출 업무의 저장소입니다.')
      expect(seen).toEqual([])
      fireEvent.click(within(repos).getByRole('button', { name: 'loan-web' }))
      expect(seen).toEqual([REPO_WEB, 'loan-web'])
    } finally {
      spy.mockRestore()
    }
  })

  it('빼면 그 자리의 다음 저장소를 이어서 보이고, 결과 줄은 그 한 장에 적히며 초점을 받는다', async () => {
    open(`${HERE}/repos`)
    const repos = await page.findByTestId('project-repos')
    fireEvent.click(await within(repos).findByRole('button', { name: T.repos.unlinkLabel('loan-api') }))
    fireEvent.click(within(within(repos).getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    const done = await within(repos).findByTestId('project-repo-done')
    expect(done).toHaveTextContent(T.repos.done('loan-api', '20'))
    await waitFor(() => expect(within(repos).getAllByTestId('project-repo')).toHaveLength(1))
    const sheet = within(repos).getByTestId('project-repo-sheet')
    expect(sheet).toHaveAttribute('data-id', REPO_WEB)
    expect(sheet).toContainElement(done)
    expect(document.activeElement).toBe(done)
  })

  it('저장소 조회가 실패하면 그렇게 적고, 이름 · 수 · 빼기는 남는다', async () => {
    const fake = server()
    fake.hooks.failRepos = () => true
    open(`${HERE}/repos`, fake)
    expect(await page.findByTestId('project-repos-failed')).toHaveTextContent(T.repos.failed)
    const repos = page.getByTestId('project-repos')
    expect(within(repos).getAllByTestId('project-repo').map((row) => row.textContent)).toEqual(['loan-api20', 'loan-web12'])
    fireEvent.click(within(repos).getByRole('button', { name: 'loan-web' }))
    fireEvent.click(within(repos).getByRole('button', { name: T.repos.unlinkLabel('loan-web') }))
    fireEvent.click(within(within(repos).getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    expect(await within(repos).findByTestId('project-repo-done')).toHaveTextContent(T.repos.done('loan-web', '12'))
    expect(fake.writes().map((call) => call.body)).toEqual([{ action: 'unlink', repoId: REPO_WEB }])
  })

  it('빼기 물음의 수는 저장소 조회의 파일 수가 아니라 프로젝트 요약의 수다(사라진 자료도 빠진다). 다른 저장소를 고르면 물음이 닫히고 초점은 그 이름에 남는다', async () => {
    const fake = server()
    const { router } = open(`${HERE}/repos`, fake)
    const repos = await page.findByTestId('project-repos')
    await within(repos).findByText('loan-api 은 도서관 대출 업무의 저장소입니다.')
    // 저장소 조회의 답만 줄어든 때를 흉내 낸다(요약은 앞에 받은 20).
    fake.links.get(OTHER_PROJECT)!.delete('itm_api_00001')
    await act(() => router.navigate(`${HERE}/connect`))
    await page.findByTestId('project-guide')
    await act(() => router.navigate(`${HERE}/repos`))
    await waitFor(() => expect(page.getAllByTestId('project-repo')[0]).toHaveTextContent('19'))
    fireEvent.click(page.getByRole('button', { name: T.repos.unlinkLabel('loan-api') }))
    expect(page.getByTestId('project-repo-ask')).toHaveTextContent(T.repos.ask('loan-api', '20'))
    const other = page.getByRole('button', { name: 'loan-web' })
    other.focus()
    fireEvent.click(other)
    expect(page.queryByTestId('project-repo-ask')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(other)
    expect(fake.writes()).toHaveLength(0)
  })
})

describe('내 Claude에 붙이기', () => {
  it('범위, 명령, 접힌 설정, 안내문을 보이고 명령을 복사한다', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      const { fake } = open(`${HERE}/connect`)
      expect(await page.findByTestId('project-connect-scope')).toHaveTextContent(`${T.connect.given('36')} ${T.connect.held('3')}`)
      const tab = page.getByTestId('project-tab-connect')
      expect(tab).toHaveTextContent(T.connect.whole)
      const command = `claude mcp add ragdb-loan-other1 -- node ragdb.mjs mcp --project ${OTHER_PROJECT}`
      expect(page.getByTestId('project-copy-code').textContent).toBe(command)
      expect(page.getByTestId('project-connect-desktop')).not.toHaveAttribute('open')
      expect(page.getByTestId('project-copy-desktop')).toHaveTextContent('--project')
      expect(page.getByTestId('project-guide').textContent).toBe(GUIDE)
      fireEvent.click(within(tab).getAllByRole('button', { name: '복사' })[0]!)
      expect(await within(tab).findByText('복사했습니다.')).toBeInTheDocument()
      expect(writeText).toHaveBeenCalledWith(command)
      expect(fake.writes()).toHaveLength(0)
    } finally {
      Reflect.deleteProperty(window.navigator, 'clipboard')
    }
  })

  it('조회가 실패하면 까닭을 보이고 0건이라고 하지 않는다', async () => {
    const fake = server()
    fake.hooks.failConnect = () => true
    open(`${HERE}/connect`, fake)
    expect(await page.findByText('붙이는 글을 만들지 못했습니다')).toBeInTheDocument()
    expect(page.queryByTestId('project-connect-scope')).not.toBeInTheDocument()
  })

  it('기본 프로젝트는 전체를 붙이는 화면으로 가는 줄만 두고 묻지 않는다', async () => {
    const { fake } = open(`/organize/projects/${BASE_PROJECT}/connect`)
    const line = await page.findByTestId('project-connect-base')
    expect(within(line).getByRole('link').getAttribute('href')).toBe('/connect/claude')
    expect(fake.calls.some((call) => call.path.endsWith('/connect'))).toBe(false)
  })

  it('전체를 붙이는 화면에 프로젝트 하나만 붙이는 길이 있다', async () => {
    renderRealApp('/connect/claude', [...quietServer(), getJson('/v1/mcp/setup', { name: 'ragdb', command: 'node', args: ['mcp'], env: {}, dataHome: 'D:/data/ragdb.example', claudeCode: 'claude mcp add ragdb', json: '{}', tools: [] })])
    const line = await page.findByTestId('connect-one-project')
    expect(within(line).getByRole('link').getAttribute('href')).toBe('/organize/projects')
  })
})
