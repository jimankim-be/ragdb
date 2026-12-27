import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setActiveProject } from '../../api/classify'
import type { ProjectRepoNames, ProjectRepoNamesResponse, ProjectRepoRow, ProjectReposResponse, ProjectSiblingRepo } from '../../api/projects'
import { REPOS, dayOf, shortPlace } from '../../project/repos-text'
import { PROJECTS } from '../../project/text'
import { resetStarterForTest } from '../../starter/memory'
import { batchList, status, statusBatch } from '../../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'

/** 저장소 탭의 표 · 표 아래의 한 장 · 오른쪽 칸. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const ID = 'prj_loan'
const HERE = `/organize/projects/${ID}/repos`
const NONE: ProjectRepoNames = { total: 0, inDocs: 0, missing: 0, rows: [] }

function row(n: number, over: Partial<ProjectRepoRow> = {}): ProjectRepoRow {
  return {
    id: `repo_${n}`,
    name: `loan-${n}`,
    label: `loan-${n}`,
    sourceName: 'work',
    location: `D:/work/loan-${n}`,
    remoteUrl: `https://git.library.example/loans/loan-${n}.git`,
    provider: null,
    branch: 'main',
    headCommit: null,
    lastCommitAt: '2026-12-20T01:00:00.000Z',
    seenAt: '2026-12-26T01:00:00.000Z',
    files: 10,
    vanished: 0,
    fresh: 0,
    languages: [],
    manifests: [],
    folders: [],
    readme: null,
    apis: 0,
    driftDocs: 0,
    docs: 0,
    source: { id: 'src_work', scope: `loan-${n}` },
    copies: [],
    ...over,
  }
}

function open(rows: ProjectRepoRow[], options: { path?: string; base?: boolean; more?: Partial<ProjectReposResponse>; names?: Partial<ProjectRepoNamesResponse> | null; handlers?: RequestHandler[] } = {}) {
  const sent: { path: string; project: string | null; body: unknown }[] = []
  const note = async (request: Request) => sent.push({ path: new URL(request.url).pathname.replace(/^\/api/, ''), project: request.headers.get('x-project'), body: await request.json() })
  const project = { id: ID, name: '대출 API 개편', isDefault: options.base === true, createdAt: '2026-12-01T00:00:00.000Z', items: rows.length * 10, repos: rows.length }
  const view = renderRealApp(options.path ?? HERE, [
    ...(options.handlers ?? []),
    getJson('/v1/status', status()),
    getJson('/v1/projects', { projects: [project] }),
    getJson(`/v1/projects/${ID}`, {
      project,
      byLink: { frame: rows.length * 10, scattered: 0, manual: 0, batch: 0, rule: 0, other: 0 },
      outside: 0,
      excluded: 0,
      repos: rows.map((one) => ({ id: one.id, name: one.name, items: 10, total: 10 })),
      reposTruncated: false,
    }),
    getJson(`/v1/projects/${ID}/repos`, { projectId: ID, repos: rows, truncated: false, pending: false, siblings: { total: 0, rows: [] }, ...options.more }),
    getJson(`/v1/projects/${ID}/contents`, { projectId: ID, fresh: { files: 0, repos: 0, folders: 0 }, repos: [], folders: [], truncated: false }),
    http.get(apiAt(`/v1/projects/${ID}/repos/:repoId/names`), ({ params }) =>
      options.names === null ? fail(404, '없는 주소입니다') : HttpResponse.json({ projectId: ID, repoId: String(params.repoId), state: 'ready', apis: NONE, envs: NONE, ...options.names }),
    ),
    http.post(apiAt(`/v1/projects/${ID}/items`), async ({ request }) => {
      await note(request)
      return HttpResponse.json({ projectId: ID, action: 'link', matched: 7, changed: 7, removedAt: null })
    }),
    http.post(apiAt('/v1/sources/:id/receive'), async ({ request }) => {
      await note(request)
      return HttpResponse.json({ batchId: 'bat_9', batchNo: 9 })
    }),
    getJson('/batches', batchList()),
  ])
  return { ...view, sent }
}

const sheet = () => page.findByTestId('project-repo-sheet')
const nameButton = (name: string) => page.findByRole('button', { name })
const seven = (mark: 'yes' | 'no' | 'unsure') =>
  Array.from({ length: 7 }, (_, n) => ({ name: `GET /loans/${n}`, itemId: `itm_${n}`, path: 'src/loan.ts', line: n + 1, inDocs: mark }))

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('고르기와 주소', () => {
  it('고르면 저장소 번호가 주소에 남고 뒤로 가기에 쌓이지 않는다. 저장소 더하기를 열고 닫아도 고른 것이 남는다', async () => {
    const { router } = open([row(1), row(2)])
    fireEvent.click(await nameButton('loan-2'))
    await waitFor(() => expect(router.state.location.search).toBe('?repo=repo_2'))
    expect(router.state.historyAction).toBe('REPLACE')
    fireEvent.click(page.getByRole('button', { name: PROJECTS.add.repo }))
    await waitFor(() => expect(router.state.location.search).toBe('?repo=repo_2&add=repo'))
    expect(page.getByTestId('project-add-panel')).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: PROJECTS.add.repo }))
    await waitFor(() => expect(router.state.location.search).toBe('?repo=repo_2'))
    // 펼침 안의 [닫기]는 초점을 머리의 단추로 돌려준다.
    fireEvent.click(page.getByRole('button', { name: PROJECTS.add.repo }))
    fireEvent.click(await page.findByRole('button', { name: PROJECTS.add.close }))
    await waitFor(() => expect(page.queryByTestId('project-add-panel')).not.toBeInTheDocument())
    expect(document.activeElement).toBe(page.getByRole('button', { name: PROJECTS.add.repo }))
    expect(await sheet()).toHaveAttribute('data-id', 'repo_2')
  })

  it('주소의 저장소를 처음부터 고른다. 없는 번호면 첫 줄을 보이고 주소는 두며, 고르지 않으면 주소에 아무것도 적지 않는다', async () => {
    const first = open([row(1), row(2)], { path: `${HERE}?repo=repo_2` })
    expect(await sheet()).toHaveAttribute('data-id', 'repo_2')
    first.unmount()
    const second = open([row(1), row(2)], { path: `${HERE}?repo=repo_gone` })
    expect(await sheet()).toHaveAttribute('data-id', 'repo_1')
    expect(second.router.state.location.search).toBe('?repo=repo_gone')
    second.unmount()
    const third = open([row(1), row(2)])
    expect(await sheet()).toHaveAttribute('data-id', 'repo_1')
    expect(third.router.state.location.search).toBe('')
  })

  it('이름에서 위아래 · Home · End 로 옮겨 가고, 줄의 빈 곳을 눌러도 고른다', async () => {
    open([row(1), row(2), row(3)])
    const [one, two, three] = [await nameButton('loan-1'), await nameButton('loan-2'), await nameButton('loan-3')]
    one.focus()
    fireEvent.keyDown(one, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(two)
    fireEvent.keyDown(two, { key: 'End' })
    expect(document.activeElement).toBe(three)
    fireEvent.keyDown(three, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(three)
    // 옮기는 것만으로는 고르지 않는다.
    expect(await sheet()).toHaveAttribute('data-id', 'repo_1')
    fireEvent.click(within(page.getAllByTestId('project-repo')[2]!).getByText('D:\\work\\loan-3'))
    expect(await sheet()).toHaveAttribute('data-id', 'repo_3')
    expect(three).toHaveAttribute('aria-current', 'true')
  })
})

describe('표', () => {
  it('견주기가 남았으면 지금까지의 수라고 적는다. 끝났으면 적지 않는다', async () => {
    const view = open([row(1)], { more: { pending: true } })
    expect(await page.findByText(REPOS.pending)).toBeInTheDocument()
    view.unmount()
    open([row(1)])
    expect(await page.findByText(REPOS.note)).toBeInTheDocument()
    expect(page.queryByText(REPOS.pending)).not.toBeInTheDocument()
  })

  it('긴 경로는 가운데를 줄이고, 표의 날짜에는 시각을 뺀다', () => {
    expect(shortPlace('D:/work/loan-api')).toBe('D:\\work\\loan-api')
    expect(shortPlace('/home/loan-api')).toBe('/home/loan-api')
    const short = shortPlace('D:/work/library/circulation/services/loan-api')
    expect(short).toHaveLength(34)
    expect(short.startsWith('D:\\work\\')).toBe(true)
    expect(short.endsWith('\\services\\loan-api')).toBe(true)
    expect(dayOf('2025년 3월 4일 10:02')).toBe('2025년 3월 4일')
  })
})

describe('한 장', () => {
  it('API 주소는 있음 · 없음 · 가리지 못함으로 나눠 적고, 다섯까지 보이고 펼친다', async () => {
    open([row(1, { apis: 9 })], { names: { apis: { total: 9, inDocs: 1, missing: 7, rows: seven('no') } } })
    const names = await page.findByTestId('project-repo-names')
    expect(names).toHaveTextContent(`9개 — ${REPOS.inDocs('1')} · ${REPOS.missing('7')} · ${REPOS.unsure('1')}`)
    expect(within(names).getAllByRole('listitem')).toHaveLength(5)
    fireEvent.click(within(names).getByRole('button', { name: REPOS.moreLabel(PROJECTS.repos.apis, '2') }))
    expect(within(names).getAllByRole('listitem')).toHaveLength(7)
    expect(names).toHaveTextContent(REPOS.cut('7'))
    // 환경 변수는 없으므로 줄이 없다.
    expect(await sheet()).not.toHaveTextContent(REPOS.envs)
  })

  it('다 견주기 전에는 수만 적고 문서에 없다고 하지 않는다', async () => {
    open([row(1, { apis: 7 })], { names: { state: 'pending', apis: { total: 7, inDocs: 0, missing: 0, rows: seven('unsure') } } })
    const names = await page.findByTestId('project-repo-names')
    expect(names).toHaveTextContent('7개')
    for (const text of [REPOS.mark.no, REPOS.mark.yes, REPOS.mark.unsure]) expect(names).not.toHaveTextContent(text)
  })

  it('이름 조회를 모르는 서버면 수만, 실패하면 까닭을 보인다', async () => {
    const view = open([row(1, { apis: 3 })], { names: null })
    await waitFor(() => expect(page.getByTestId('project-repo-sheet')).toHaveTextContent('API 주소3개'))
    expect(page.queryByTestId('project-repo-names-failed')).not.toBeInTheDocument()
    view.unmount()
    open([row(1, { apis: 3 })], { handlers: [http.get(apiAt(`/v1/projects/${ID}/repos/:repoId/names`), () => fail(409, '지금은 셀 수 없습니다'))] })
    expect(await page.findByTestId('project-repo-names-failed')).toHaveTextContent('지금은 셀 수 없습니다')
  })

  it('다른 벌이 더 새것이면 알린다', async () => {
    open([row(1, { copies: [{ id: 'repo_9', label: 'old/loan-1', location: 'D:/old/loan-1', lastCommitAt: '2026-12-24T01:00:00.000Z', linked: false }] })])
    const copies = await page.findByTestId('project-repo-copies')
    expect(copies).toHaveTextContent('D:\\old\\loan-1')
    expect(copies).toHaveTextContent(PROJECTS.copies.older)
  })
})

describe('다시 받기', () => {
  it('이 저장소의 자리만 이 프로젝트로 받고, 받는 동안에는 단추 대신 묶음으로 가는 링크를 보인다', async () => {
    let moving = false
    const { sent } = open([row(1)], {
      handlers: [http.get(apiAt('/v1/status'), () => HttpResponse.json(status(moving ? [statusBatch({ batchId: 'bat_9', sourceId: 'src_work' })] : [])))],
    })
    const go = await page.findByRole('button', { name: REPOS.againLabel('loan-1') })
    expect(sent).toHaveLength(0)
    moving = true
    fireEvent.click(go)
    expect(await page.findByRole('link', { name: REPOS.toBatch })).toHaveAttribute('href', expect.stringContaining('bat_9'))
    expect(document.activeElement).toHaveTextContent(REPOS.receiving)
    expect(sent).toEqual([{ path: '/v1/sources/src_work/receive', project: ID, body: { scope: 'loan-1' } }])
  })

  it('수집 경로의 뿌리면 자리를 싣지 않고, 막히면 까닭을 그대로 보인다', async () => {
    const bodies: unknown[] = []
    open([row(1, { source: { id: 'src_work', scope: null } })], {
      handlers: [
        http.post(apiAt('/v1/sources/:id/receive'), async ({ request }) => {
          bodies.push(await request.json())
          return fail(409, '이미 받는 중입니다(묶음 3)')
        }),
      ],
    })
    fireEvent.click(await page.findByRole('button', { name: REPOS.againLabel('loan-1') }))
    expect(await page.findByText('이미 받는 중입니다(묶음 3)')).toBeInTheDocument()
    expect(bodies).toEqual([{}])
  })

  it('다시 받을 곳을 모르면 단추가 없다', async () => {
    open([row(1, { source: undefined })])
    await page.findByText(REPOS.seen)
    expect(page.queryByTestId('project-repo-again')).not.toBeInTheDocument()
  })
})

describe('같은 그룹의 저장소', () => {
  const sibling = (n: number): ProjectSiblingRepo => ({ id: `repo_s${n}`, label: `fee-${n}`, location: `D:/work/fee-${n}`, group: 'git.library.example/loans', lastCommitAt: null, files: 7 })

  it('이으면 통째로 잇고 결과와 되돌리기를 보인다. 되돌리면 이번에 이은 것만 뺀다', async () => {
    const { sent } = open([row(1)], { more: { siblings: { total: 1, rows: [sibling(1)] } } })
    expect(await page.findByRole('heading', { name: REPOS.siblings('1') })).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: REPOS.linkLabel('fee-1') }))
    expect(await page.findByTestId('project-sibling-done')).toHaveTextContent(REPOS.linked('fee-1', '7'))
    expect(sent[0]!.body).toEqual({ action: 'link', repoId: 'repo_s1', via: 'frame', runId: expect.any(String) })
    fireEvent.click(page.getByRole('button', { name: PROJECTS.undo.go }))
    await waitFor(() => expect(page.getByTestId('project-sibling-done')).toHaveTextContent(PROJECTS.undo.unlinked('7')))
    expect(sent[1]!.body).toEqual({ action: 'unlink', runId: (sent[0]!.body as { runId: string }).runId })
  })

  it('다섯까지 보이고 펼친다. 서버가 자른 것은 어디서 고르는지 적는다', async () => {
    open([row(1)], { more: { siblings: { total: 60, rows: Array.from({ length: 50 }, (_, n) => sibling(n)) } } })
    expect(await page.findAllByTestId('project-sibling')).toHaveLength(5)
    fireEvent.click(page.getByRole('button', { name: REPOS.more('45') }))
    expect(page.getAllByTestId('project-sibling')).toHaveLength(50)
    expect(page.getByText(REPOS.siblingsCut('50'))).toBeInTheDocument()
  })

  it('없거나, 그 칸이 없거나, 기본 프로젝트면 그리지 않는다', async () => {
    for (const options of [{}, { more: { siblings: undefined } }, { base: true, more: { siblings: { total: 1, rows: [sibling(1)] } } }]) {
      const view = open([row(1)], options)
      await page.findByText(REPOS.seen)
      expect(page.queryByTestId('project-siblings')).not.toBeInTheDocument()
      view.unmount()
    }
  })
})
