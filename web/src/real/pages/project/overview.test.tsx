import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActiveProject } from '../../api/classify'
import type { ProjectMissing } from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { resetStarterForTest } from '../../starter/memory'
import { home, status } from '../../test/fixtures'
import { getJson, quietServer, renderRealApp } from '../../test/render'
import { BASE_PROJECT, OTHER_PROJECT, REPO_API, REPO_WEB, SOURCE_DOCS, driftRow } from '../../test/starter-fixtures'
import { fakeProjectServer, overviewDocs } from './project-fixtures'

/** 프로젝트 화면의 머리, 「한눈에」의 표와 오른쪽 칸, 홈의 프로젝트 줄. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const T = PROJECTS
const O = OVERVIEW
const HERE = `/organize/projects/${OTHER_PROJECT}`
const AT = '2026-12-26T01:20:00.000Z'

function server(options: { scattered?: boolean } = {}) {
  const fake = fakeProjectServer({ apiItems: 20, ...options })
  fake.links.set(OTHER_PROJECT, new Set(fake.items.filter((item) => item.repoId === REPO_API || item.repoId === REPO_WEB || item.sourceId === SOURCE_DOCS).map((item) => item.id)))
  return fake
}
const open = (path: string, fake = server()) => ({ fake, ...renderRealApp(path, [...quietServer(), ...fake.handlers]) })
const asked = (fake: ReturnType<typeof server>, tail: string) => fake.calls.filter((call) => call.path === `/v1/projects/${OTHER_PROJECT}${tail}`)
const missing = (over: Partial<ProjectMissing>): ProjectMissing => ({ state: 'ready', total: over.rows?.length ?? 0, rows: [], ...over })

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('머리', () => {
  it('프로젝트 › 이름, 수 한 줄과 받은 때, 단추 둘. 탭을 옮겨도 같은 수다', async () => {
    const fake = server()
    fake.space.over = { counts: { repos: 5, docs: 340, code: 1225, other: 0 }, receivedAt: AT }
    open(`${HERE}/connect`, fake)
    const line = `${O.head.counts('5', '340', '1,225', null)}${O.head.received(formatWhen(AT))}`
    await waitFor(() => expect(page.getByTestId('project-counts').textContent).toBe(line))
    expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(/^반납 안내 개편$/)
    expect(within(page.getByTestId('real-project')).getByRole('link', { name: '프로젝트' })).toHaveAttribute('href', '/organize/projects')
    expect(page.getByRole('button', { name: T.rename.open })).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: O.head.find }))
    expect(await page.findByTestId('project-tab-items')).toBeVisible()
    await waitFor(() => expect(fake.scatters()).toHaveLength(1))
    expect(fake.writes()).toHaveLength(0)
  })

  it('이 프로젝트를 보고 있으면 바꾸라는 줄이 없고, 아니면 탭 아래에 한 줄 있다', async () => {
    setActiveProject(OTHER_PROJECT)
    const first = open(HERE)
    await page.findByTestId('project-tabs')
    expect(page.queryByTestId('project-away')).not.toBeInTheDocument()
    first.unmount()
    setActiveProject(null)
    open(HERE)
    const away = await page.findByTestId('project-away')
    expect(page.getByTestId('project-tabs').compareDocumentPosition(away) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('조회 실패', () => {
  it('까닭과 [다시 불러오기]를 보이고, 누르면 다시 받는다', async () => {
    const fake = server()
    fake.hooks.failOverview = () => true
    open(HERE, fake)
    const failed = await page.findByTestId('project-overview-failed', {}, { timeout: 8000 })
    fake.hooks.failOverview = () => false
    fireEvent.click(within(failed).getByRole('button', { name: O.retry }))
    await waitFor(() => expect(page.queryByTestId('project-overview-failed')).not.toBeInTheDocument())
    expect(await page.findByTestId('project-side')).toBeInTheDocument()
  }, 15_000)
})

describe('빠진 것', () => {
  it('셋까지 보이고 나머지는 펼친다. 목록은 누를 때만 묻는다', async () => {
    const fake = server()
    fake.space.over = {
      missing: missing({
        rows: [
          { kind: 'apis', count: 6, name: 'GET /loans/overdue', repoId: null },
          { kind: 'repo', count: 1, name: 'loan-web', repoId: REPO_WEB },
          { kind: 'repo', count: 1, name: 'loan-api', repoId: REPO_API },
          { kind: 'envs', count: 1, name: 'LOAN_DB_URL', repoId: null },
        ],
      }),
    }
    fake.space.lists = { apis: { total: 6, truncated: true, rows: [{ name: 'GET /loans/overdue', repoId: REPO_API, repoLabel: 'loan-api', itemId: 'itm_api_00001', path: 'app/loans.py', line: 31 }] } }
    open(HERE, fake)
    const box = await page.findByTestId('project-missing')
    expect(within(box).getByRole('rowheader')).toHaveTextContent('빠진 것 · 4')
    const rows = within(box).getAllByTestId('project-missing-row')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('문서에 없는 API 주소 6개코드에는 있음 — GET /loans/overdue 외 5')
    expect(rows[1]).toHaveTextContent('loan-web — 말하는 문서가 없음')
    expect(within(rows[1]!).getByRole('link')).toHaveAttribute('href', `${HERE}/repos?repo=${REPO_WEB}`)
    expect(asked(fake, '/missing')).toHaveLength(0)

    fireEvent.click(within(rows[0]!).getByRole('button'))
    const item = await within(box).findByTestId('project-missing-item')
    expect(item).toHaveTextContent('GET /loans/overdueloan-apiapp/loans.py:31')
    expect(box).toHaveTextContent(O.missing.cut('1'))
    expect(asked(fake, '/missing').map((call) => call.search)).toEqual(['?kind=apis'])

    fireEvent.click(within(box).getByRole('button', { name: O.table.foldLabel(O.table.missing, O.table.all) }))
    expect(within(box).getAllByTestId('project-missing-row')[3]).toHaveTextContent('문서에 없는 환경 변수 1개코드에는 있음 — LOAN_DB_URL')
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('주소를 적은 문서가 없으면 한 줄로 적고, 목록이 실패하면 없다고 하지 않고 까닭을 보인다', async () => {
    const fake = server()
    fake.space.over = { missing: missing({ rows: [{ kind: 'apis-none', count: 24, name: 'GET /loans', repoId: null }] }) }
    open(HERE, fake)
    const row = await page.findByTestId('project-missing-row')
    expect(row).toHaveTextContent(`${O.missing.apisNone}${O.missing.apisNoneWhy('24')}`)
    fireEvent.click(within(row).getByRole('button'))
    expect(await page.findByText('빠진 것을 읽지 못했습니다')).toBeInTheDocument()
    expect(page.queryByText(O.missing.listNone)).not.toBeInTheDocument()
  })

  it('견주기가 남았으면 수를 말하지 않고, 손볼 것이 없다고도 하지 않는다', async () => {
    const fake = server()
    fake.drift.pending = 3
    fake.space.over = { missing: missing({ state: 'pending' }) }
    open(HERE, fake)
    const box = await page.findByTestId('project-missing')
    expect(box).toHaveTextContent(O.missing.pending)
    expect(within(box).getByRole('rowheader').textContent).toBe('빠진 것')
    await waitFor(() => expect(page.queryByText(T.overview.finding)).not.toBeInTheDocument())
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
  })
})

describe('다음 할 일', () => {
  it('할 일 표의 첫 줄 하나를 크게 꺼낸다. 빠진 것이면 단추가 표의 그 줄을 펴고 그리로 초점을 옮긴다', async () => {
    const fake = server()
    fake.space.over = { missing: missing({ total: 2, rows: [{ kind: 'apis', count: 6, name: 'GET /loans/overdue', repoId: null }] }) }
    fake.space.lists = { apis: { total: 1, truncated: false, rows: [{ name: 'GET /loans/overdue', repoId: REPO_API, repoLabel: 'loan-api', itemId: 'itm_api_00001', path: 'app/loans.py', line: 31 }] } }
    open(HERE, fake)
    const next = await page.findByTestId('project-next')
    const first = within(await page.findByTestId('project-missing')).getAllByTestId('project-missing-row')[0]!
    expect(next).toHaveTextContent('다음 할 일 · 빠진 것 2 가운데 먼저')
    expect(next).toHaveTextContent('문서에 없는 API 주소 6개')
    fireEvent.click(within(next).getByRole('button', { name: O.next.label(O.missing.list) }))
    const toggle = within(first).getByRole('button')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveFocus()
    expect(await page.findByTestId('project-missing-item')).toBeInTheDocument()
    expect(fake.writes()).toHaveLength(0)
  })

  it('낡은 것이 있으면 그것이 먼저다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1)]
    open(HERE, fake)
    const next = await page.findByTestId('project-next')
    await waitFor(() => expect(next).toHaveTextContent('대출-흐름-1.md'))
    expect(next).not.toHaveTextContent('API 주소')
  })
})

describe('낡은 것의 자리', () => {
  it('절 제목이 있으면 문서 › 절로 적고 줄 번호를 빼며, 이름이 같은 문서만 경로로 가린다', async () => {
    const fake = server()
    const first = { name: 'lateFeeRate', line: 12, status: 'gone', confidence: 'high', section: '3. 연체료 계산' } as const
    fake.drift.rows = [driftRow(1, { first }), driftRow(2, { fileName: 'README.md', path: 'a/README.md' }), driftRow(3, { fileName: 'README.md', path: 'b/README.md' })]
    open(HERE, fake)
    const rows = await page.findAllByTestId('project-drift-doc')
    expect(rows[0]).toHaveTextContent('대출-흐름-1.md › 3. 연체료 계산lateFeeRate — ')
    expect(rows[0]).not.toHaveTextContent('docs/')
    expect(rows[0]).not.toHaveTextContent('번째 줄')
    expect(rows[1]).toHaveTextContent('loan-web · a/README.md')
    expect(rows[1]).toHaveTextContent('12번째 줄')
  })
})

describe('할 일이 없을 때와 오른쪽 칸', () => {
  it('마지막으로 견준 때와 [다시 견주기]를 보이고, 누르면 이 프로젝트만 한 번 견준다', async () => {
    const fake = server()
    fake.space.over = { checkedAt: AT, missing: missing({}), counts: { repos: 2, docs: 7, code: 32, other: 0 } }
    fake.hooks.sync = () => ({ code: 0, docs: 0, resolved: 0, pending: 0 })
    open(HERE, fake)
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(page.queryByTestId('project-todo')).not.toBeInTheDocument()
    expect(page.getByTestId('project-checked')).toHaveTextContent(O.foot.checked(formatWhen(AT)))
    fireEvent.click(page.getByRole('button', { name: O.foot.again }))
    expect(await page.findByTestId('project-drift-synced')).toHaveFocus()
    expect(fake.writes().map((call) => [call.path, call.project])).toEqual([['/v1/drift/sync', OTHER_PROJECT]])
  })

  it('내주는 수 · 빠진 수 · 읽어 간 때를 적고, 답에 없는 칸은 줄을 그리지 않는다', async () => {
    const fake = server()
    fake.space.over = { given: { docs: 300, code: 1200, other: 48 }, held: 17, vanished: 0, lastRead: { at: AT } }
    const first = open(HERE, fake)
    const side = await page.findByTestId('project-side')
    expect(side).toHaveTextContent('내주는 자료1,548')
    expect(side).toHaveTextContent('빠진 자료17 — 비밀 값 의심 · 격리')
    expect(side).toHaveTextContent(formatWhen(AT))
    expect(side).not.toHaveTextContent(O.side.vanished)
    first.unmount()
    fake.space.over = { lastRead: null }
    open(HERE, fake)
    const next = await page.findByTestId('project-side')
    expect(next).toHaveTextContent(O.side.readNone)
    expect(next).not.toHaveTextContent(O.side.given)
  })

  it('기본 프로젝트는 빠진 것을 세지 않고, 전체를 붙이는 곳으로 잇는다', async () => {
    const fake = server()
    fake.space.over = { missing: null }
    open(`/organize/projects/${BASE_PROJECT}`, fake)
    const side = await page.findByTestId('project-side')
    expect(within(side).getByRole('link')).toHaveAttribute('href', '/connect/claude')
    expect(page.queryByTestId('project-missing')).not.toBeInTheDocument()
    expect(page.queryByRole('button', { name: O.head.find })).not.toBeInTheDocument()
  })
})

describe('문서 갈래', () => {
  it('채워진 정도: 갈래마다 이름과 수가 그 갈래로 가는 링크이고, 막대는 낭독기에 숨긴다. 갈래 없음은 묶음으로 잇는다', async () => {
    const fake = server()
    fake.space.over = { docs: overviewDocs() }
    open(HERE, fake)
    const box = await page.findByTestId('project-filled')
    expect(within(box).getByRole('heading')).toHaveTextContent('채워진 정도 문서 340')
    const kinds = within(box).getAllByTestId('project-filled-kind')
    expect(kinds.map((one) => one.textContent)).toEqual(['설계 42', '워크플로우 31', 'API 명세 18', '용어 4', '업무 · 도메인 77', '받은 자료 61'])
    expect(within(box).getByRole('link', { name: '용어 4' })).toHaveAttribute('href', `${HERE}/docs?kind=terms`)
    expect(kinds.map((one) => one.querySelector<HTMLElement>('[aria-hidden="true"] > span')?.style.width)[4]).toBe('100%')
    expect(within(box).getByTestId('project-filled-none')).toHaveTextContent('갈래 없음 107 · 묶음 4개에 답하기')
    expect(within(box).getByRole('link', { name: O.docs.groups('4') })).toHaveAttribute('href', `${HERE}/docs?kind=none`)
    // 오른쪽 칸의 맨 위다.
    expect(within(page.getByTestId('project-side')).getAllByRole('heading')[0]).toHaveTextContent(O.docs.title)
    const auto = page.getByTestId('project-docs-auto')
    expect(auto.textContent).toMatch(/^알아서 해 둔 것 — 갈래가 확실한 문서 233개를 나눔 · 12월 27일한 일 보기$/)
    expect(within(auto).getByRole('link')).toHaveAttribute('href', `${HERE}/docs?view=auto`)
    expect(fake.writes()).toHaveLength(0)
  })

  it('고를 묶음만 남았으면 손볼 것이 없다고 하지 않고, 묶음도 없으면 그렇게 말한다. 한 것이 없으면 알아서 해 둔 줄이 없다', async () => {
    const fake = server()
    const auto = { count: 0, lastAt: null }
    fake.space.over = { docs: overviewDocs({ auto }) }
    const first = open(HERE, fake)
    expect(await page.findByTestId('project-overview-groups')).toHaveTextContent(O.docs.left('63'))
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    expect(page.queryByTestId('project-docs-auto')).not.toBeInTheDocument()
    first.unmount()
    fake.space.over = { docs: overviewDocs({ auto, none: 0, groups: { count: 0, docs: 0 } }) }
    open(HERE, fake)
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(page.queryByTestId('project-filled-none')).not.toBeInTheDocument()
  })

  it('읽는 중이면 남은 수를 적고 손볼 것이 없다고 하지 않는다. 멈췄으면 이어 읽으러 가는 길을 준다', async () => {
    const fake = server()
    fake.space.over = { docs: overviewDocs({ reading: 120, groups: { count: 0, docs: 0 } }) }
    const first = open(HERE, fake)
    expect(await page.findByTestId('project-filled')).toHaveTextContent('읽는 중 — 남은 것 120')
    await waitFor(() => expect(page.queryByText(T.overview.finding)).not.toBeInTheDocument())
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    first.unmount()
    fake.space.over = { docs: overviewDocs({ reading: 120, stalled: true }) }
    open(HERE, fake)
    const box = await page.findByTestId('project-filled')
    expect(box).toHaveTextContent(O.docs.stalled('120'))
    expect(within(box).getByRole('link', { name: O.docs.resume })).toHaveAttribute('href', `${HERE}/docs`)
  })

  it('읽는 동안 10초마다 다시 묻고, 멈췄으면 묻지 않는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const fake = server()
      fake.space.over = { docs: overviewDocs({ reading: 120 }) }
      open(HERE, fake)
      await page.findByTestId('project-filled')
      const before = asked(fake, '/overview').length
      fake.space.over = { docs: overviewDocs({ reading: 7, stalled: true }) }
      await vi.advanceTimersByTimeAsync(10_500)
      await waitFor(() => expect(page.getByTestId('project-filled')).toHaveTextContent(O.docs.stalled('7')))
      expect(asked(fake, '/overview')).toHaveLength(before + 1)
      await vi.advanceTimersByTimeAsync(25_000)
      expect(asked(fake, '/overview')).toHaveLength(before + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('빈 갈래는 까닭마다 다른 말과 길을 주고, 빠진 것의 수와 접기에 함께 센다', async () => {
    const fake = server()
    const api = { kind: 'api', label: 'API 명세', why: 'unsorted', waiting: 0, unsorted: 107 } as const
    fake.space.over = {
      missing: missing({ rows: [{ kind: 'repo', count: 1, name: 'loan-web', repoId: REPO_WEB }, { kind: 'envs', count: 1, name: 'LOAN_DB_URL', repoId: null }] }),
      docs: overviewDocs({ empty: [api, { kind: 'terms', label: '낱말집', why: 'waiting', waiting: 3, unsorted: 0 }] }),
    }
    open(HERE, fake)
    const box = await page.findByTestId('project-missing')
    expect(within(box).getByRole('rowheader')).toHaveTextContent('빠진 것 · 4')
    expect(within(box).getAllByTestId('project-missing-row')).toHaveLength(2)
    expect(within(box).getAllByTestId('project-empty-kind')).toHaveLength(1)
    fireEvent.click(within(box).getByRole('button', { name: O.table.foldLabel(O.table.missing, O.table.all) }))
    const rows = within(box).getAllByTestId('project-empty-kind')
    expect(rows[0]).toHaveTextContent('API 명세로 나눈 문서가 없음갈래를 정하지 않은 문서 107개 가운데 있을 수 있습니다문서 고르기')
    expect(within(rows[0]!).getByRole('link')).toHaveAttribute('href', `${HERE}/docs?kind=none`)
    // 이 프로젝트에서 고친 이름으로 적는다.
    expect(rows[1]).toHaveTextContent('낱말집 문서가 없음낱말집으로 보이는 문서 3개가 있음묶음에 답하기')
    expect(within(rows[1]!).getByRole('link')).toHaveAttribute('href', `${HERE}/docs?kind=terms`)
    expect(within(box).queryByText(O.empty.notNeeded)).not.toBeInTheDocument()
  })

  it('견주기가 남았으면 빈 갈래와 함께 그렇게 적고 수를 말하지 않는다. 코드가 없어도 빈 갈래는 보인다', async () => {
    const fake = server()
    const empty = [{ kind: 'terms', label: '용어', why: 'gone', waiting: 0, unsorted: 0 }] as const
    fake.space.over = { missing: missing({ state: 'pending' }), docs: overviewDocs({ empty: [...empty] }) }
    const first = open(HERE, fake)
    const box = await page.findByTestId('project-missing')
    expect(within(box).getByRole('rowheader').textContent).toBe('빠진 것')
    expect(box).toHaveTextContent(O.missing.pending)
    expect(within(box).getByTestId('project-empty-kind')).toHaveTextContent(`용어 문서가 없음${O.empty.goneWhy}`)
    first.unmount()
    fake.space.over = { missing: missing({ state: 'no-code' }), docs: overviewDocs({ empty: [...empty] }) }
    open(HERE, fake)
    expect(within(await page.findByTestId('project-missing')).getByRole('rowheader')).toHaveTextContent('빠진 것 · 1')
  })

  it('[필요 없음]을 누르면 줄이 사라지고 결과로 초점이 가며, 되돌리면 다시 나온다', async () => {
    const fake = server()
    fake.space.over = { missing: missing({}), docs: overviewDocs({ empty: [{ kind: 'terms', label: '용어', why: 'none', waiting: 0, unsorted: 0 }] }) }
    open(HERE, fake)
    const row = await page.findByTestId('project-empty-kind')
    expect(row).toHaveTextContent('내 Claude가 낱말의 뜻을 짐작하게 됩니다')
    expect(within(row).getByRole('link')).toHaveAttribute('href', `${HERE}/docs`)
    fireEvent.click(within(row).getByRole('button', { name: O.missing.label('용어 문서가 없음', O.empty.notNeeded) }))
    const did = await page.findByTestId('project-not-needed-done')
    expect(did).toHaveTextContent(O.empty.did('용어'))
    expect(did).toHaveFocus()
    await waitFor(() => expect(page.queryByTestId('project-empty-kind')).not.toBeInTheDocument())
    fireEvent.click(page.getByRole('button', { name: T.undo.go }))
    expect(await page.findByTestId('project-empty-kind')).toBeInTheDocument()
    expect(page.getByTestId('project-not-needed-done')).toHaveTextContent(O.empty.undone('용어'))
    expect(fake.writes().map((call) => [call.method, call.path, call.body])).toEqual([
      ['PATCH', `/v1/projects/${OTHER_PROJECT}/space`, { notNeeded: { terms: true } }],
      ['PATCH', `/v1/projects/${OTHER_PROJECT}/space`, { notNeeded: { terms: false } }],
    ])
  })

  it('[필요 없음]이 실패하면 줄이 남고 까닭을 보인다', async () => {
    const fake = server()
    fake.space.failSpace = true
    fake.space.over = { docs: overviewDocs({ empty: [{ kind: 'terms', label: '용어', why: 'none', waiting: 0, unsorted: 0 }] }) }
    open(HERE, fake)
    fireEvent.click(within(await page.findByTestId('project-empty-kind')).getByRole('button'))
    expect(await page.findByText('형식을 고치지 못했습니다')).toBeInTheDocument()
    expect(page.getByTestId('project-empty-kind')).toBeInTheDocument()
    expect(page.queryByTestId('project-not-needed-done')).not.toBeInTheDocument()
  })

  it('기본 프로젝트(null)와 옛 서버(칸 없음)에는 갈래에 관한 것이 하나도 없다', async () => {
    const fake = server()
    const first = open(HERE, fake)
    await page.findByTestId('project-side')
    expect(page.queryByTestId('project-filled')).not.toBeInTheDocument()
    first.unmount()
    fake.space.over = { docs: null, missing: null }
    open(`/organize/projects/${BASE_PROJECT}`, fake)
    await page.findByTestId('project-side')
    for (const id of ['project-filled', 'project-docs-auto', 'project-missing']) expect(page.queryByTestId(id)).not.toBeInTheDocument()
  })
})

describe('홈의 프로젝트 줄', () => {
  const at = (body: unknown) => renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', home()), getJson('/v1/projects/todo', body)])
  const rows = (box: HTMLElement) => within(box).getAllByTestId('home-project').map((row) => [...row.children].map((cell) => cell.textContent))

  it('모르는 수는 0 이 아니라 –로 적고, 다섯을 넘으면 목록으로 잇는다', async () => {
    at({ rows: [{ projectId: OTHER_PROJECT, name: '반납 안내 개편', drift: 7, missing: 3, fresh: 14 }, { projectId: 'prj_third', name: '연체 알림 정리', drift: 0, missing: null, fresh: 2 }], total: 4 })
    const box = await page.findByTestId('home-projects')
    expect(rows(box)).toEqual([['반납 안내 개편', '7', '3', '14'], ['연체 알림 정리', '0', '–견주지 않음', '2']])
    expect(within(box).getByRole('link', { name: '반납 안내 개편' })).toHaveAttribute('href', HERE)
    expect(within(box).getByRole('link', { name: O.home.more('2') })).toHaveAttribute('href', '/organize/projects')
  })

  it('빈 갈래를 빠진 것에 더하고, 견준 수를 몰라도 빈 갈래는 적는다', async () => {
    at({ rows: [{ projectId: OTHER_PROJECT, name: '반납 안내 개편', drift: 0, missing: 3, fresh: 0, emptyKinds: 1 }, { projectId: 'prj_third', name: '연체 알림 정리', drift: 0, missing: null, fresh: 0, emptyKinds: 2 }], total: 2 })
    const box = await page.findByTestId('home-projects')
    expect(rows(box)).toEqual([['반납 안내 개편', '0', '4', '0'], ['연체 알림 정리', '0', '2', '0']])
  })

  it('줄이 없으면 구역을 그리지 않는다', async () => {
    at({ rows: [], total: 0 })
    await page.findByTestId('home-raw')
    expect(page.queryByTestId('home-projects')).not.toBeInTheDocument()
  })
})
