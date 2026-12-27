import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DriftDoc } from '../../api/drift'
import { setActiveProject } from '../../api/classify'
import { OVERVIEW } from '../../project/overview-text'
import { PROJECTS } from '../../project/text'
import { resetStarterForTest } from '../../starter/memory'
import { status } from '../../test/fixtures'
import { apiAt, quietServer, renderRealApp } from '../../test/render'
import { OTHER_PROJECT, REPO_API, REPO_WEB, SOURCE_DOCS, driftRow } from '../../test/starter-fixtures'
import { fakeProjectServer } from './project-fixtures'

/** 만든 프로젝트에 더하기 · 마저 잇기 · 되돌리기, 그리고 많은 자료 다루기. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const T = PROJECTS
const O = OVERVIEW
const HERE = `/organize/projects/${OTHER_PROJECT}`

/** 저장소 둘(loan-api 20, loan-web 12)과 폴더(docs 개)를 모두 이어 둔 서버. rest 에 든 자료는 이어지지 않은 채 둔다 */
function server({ docs = 7, rest = [] as string[] } = {}) {
  const fake = fakeProjectServer({ apiItems: 20, docItems: docs })
  fake.links.set(OTHER_PROJECT, new Set(fake.items.filter((item) => !rest.includes(item.repoId ?? item.sourceId)).map((item) => item.id)))
  return fake
}

function open(path: string, fake: ReturnType<typeof server>) {
  return renderRealApp(path, [...quietServer(), ...fake.handlers])
}

const bodies = (fake: ReturnType<typeof server>) => fake.itemPosts().map((call) => call.body as Record<string, unknown>)

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('저장소 · 폴더 더하기', () => {
  it('저장소 더하기: 다 이어지지 않은 저장소만 고르게 하고, 고르기 전에는 아무것도 보내지 않으며, 이은 뒤 되돌릴 수 있다', async () => {
    const fake = server({ rest: [REPO_WEB] })
    setActiveProject(OTHER_PROJECT)
    open(`${HERE}/repos`, fake)
    fireEvent.click(await page.findByRole('button', { name: T.add.repo }))
    const rows = await page.findAllByTestId('project-add-row')
    expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([REPO_WEB])
    expect(rows[0]).toHaveTextContent(T.add.count('12'))
    expect(page.queryByTestId('project-add-go')).not.toBeInTheDocument()
    fireEvent.click(within(rows[0]!).getByRole('checkbox'))
    expect(fake.writes()).toHaveLength(0)
    fireEvent.click(page.getByTestId('project-add-go'))

    const done = await page.findByTestId('project-add-done')
    expect(done).toHaveTextContent(T.add.done('12'))
    expect(document.activeElement).toBe(done)
    const runId = bodies(fake)[0]!.runId
    expect(bodies(fake)).toEqual([{ action: 'link', repoId: REPO_WEB, via: 'frame', runId }])
    // 이 프로젝트를 보는 채로 보내면 이미 이어진 것만 고르게 된다. 기본 프로젝트 범위로 보낸다.
    expect(fake.itemPosts()[0]!.project).toBeNull()
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(2))

    fireEvent.click(page.getByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(page.getByTestId('project-add-done')).toHaveTextContent(T.undo.unlinked('12')))
    expect(bodies(fake)[1]).toEqual({ action: 'unlink', runId })
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(1))
  })

  it('전에 뺀 것이 든 저장소는 그 수를 누르기 전에 적는다', async () => {
    const fake = server({ rest: [REPO_WEB] })
    fake.excluded.set(OTHER_PROJECT, new Set(fake.items.filter((item) => item.repoId === REPO_WEB).slice(0, 5).map((item) => item.id)))
    open(`${HERE}/repos?add=repo`, fake)
    expect(await page.findByTestId('project-add-row')).toHaveTextContent(`${T.add.count('12')} · ${T.add.removed('5')}`)
  })

  it('원격 주소가 같은 저장소가 또 있으면 고르기 전에 알리고, 더 오래된 쪽을 가린다', async () => {
    const fake = server({ rest: [REPO_API, REPO_WEB] })
    const [api, web] = [fake.repos.find((one) => one.id === REPO_API)!, fake.repos.find((one) => one.id === REPO_WEB)!]
    Object.assign(web, { remoteUrl: 'git@git.library.example:loans/loan-api.git', lastCommitAt: '2020-01-01T00:00:00.000Z' })
    Object.assign(api, { remoteUrl: 'https://git.library.example/loans/loan-api.git', lastCommitAt: '2026-01-01T00:00:00.000Z' })
    open(`${HERE}/repos?add=repo`, fake)
    const rows = await page.findAllByTestId('project-add-row')
    const lineOf = (id: string) => within(rows.find((row) => row.dataset.id === id)!).getByTestId('project-add-copies').textContent
    expect(lineOf(REPO_API)).toBe(T.copies.same('loan-web'))
    expect(lineOf(REPO_WEB)).toBe(`${T.copies.same('loan-api')} · ${T.copies.older}`)
  })

  it('폴더 더하기: 폴더의 저장소 밖 자료를 통째로 잇는다. 도중에 실패하면 까닭을 보인다', async () => {
    const fake = server({ rest: [SOURCE_DOCS] })
    fake.hooks.failLink = (nth) => nth === 1
    open(`${HERE}/items?add=folder`, fake)
    fireEvent.click(within(await page.findByTestId('project-add-row')).getByRole('checkbox'))
    fireEvent.click(page.getByTestId('project-add-go'))
    expect(await page.findByRole('alert')).toBeInTheDocument()
    expect(page.queryByTestId('project-add-done')).not.toBeInTheDocument()
    fireEvent.click(await page.findByTestId('project-add-go'))
    expect(await page.findByTestId('project-add-done')).toHaveTextContent(T.add.done('7'))
    expect(await page.findByTestId('project-folder')).toHaveTextContent(T.folders.line('7', '7'))
  })
})

describe('새 파일 마저 잇기', () => {
  it('저장소 줄에 새 파일 수가 나오고, 마저 이으면 새 것만 이어지며 되돌릴 수 있다', async () => {
    const fake = server()
    const web = fake.items.filter((item) => item.repoId === REPO_WEB).slice(0, 3).map((item) => item.id)
    for (const id of web) {
      fake.links.get(OTHER_PROJECT)!.delete(id)
      fake.fresh.add(id)
    }
    open(`${HERE}/repos`, fake)
    // 저장소를 고르지 않아도 그 줄에서 바로 누른다. 새 파일이 없는 저장소에는 단추가 없다.
    const go = await page.findByRole('button', { name: T.fresh.goFor('loan-web', '3') })
    expect(page.getAllByTestId('project-fresh')).toHaveLength(1)
    fireEvent.click(go)
    expect(await page.findByTestId('project-fresh-done')).toHaveTextContent(T.add.done('3'))
    expect(bodies(fake)[0]).toEqual({ action: 'link', repoId: REPO_WEB, via: 'frame', only: 'fresh', runId: expect.any(String) })
    fireEvent.click(page.getByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(page.getByTestId('project-fresh-done')).toHaveTextContent(T.undo.unlinked('3')))
    // 되돌리면 다시 새 파일이다. 그 자리에서 또 이을 수 있다.
    expect(await page.findByRole('button', { name: T.fresh.goFor('loan-web', '3') })).toBeEnabled()
  })

  it('한눈에도 새 파일을 알리고 한 번에 잇는다. 새 파일이 있으면 손볼 것이 없다고 하지 않는다', async () => {
    const fake = server()
    const id = fake.items.find((item) => item.sourceId === SOURCE_DOCS)!.id
    fake.links.get(OTHER_PROJECT)!.delete(id)
    fake.fresh.add(id)
    open(HERE, fake)
    expect(await page.findByTestId('project-fresh')).toHaveTextContent(T.overview.fresh('1'))
    expect(page.queryByTestId('project-overview-none')).not.toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: T.fresh.go('1') }))
    expect(await page.findByTestId('project-overview-none')).toBeInTheDocument()
    expect(bodies(fake)).toEqual([{ action: 'link', only: 'fresh', via: 'frame', runId: expect.any(String) }])
  })
})

describe('빼기와 되돌리기', () => {
  it('저장소째 뺀 뒤 되돌리면 뺀 것만 다시 잇는다', async () => {
    const fake = server()
    open(`${HERE}/repos`, fake)
    fireEvent.click(await page.findByRole('button', { name: T.repos.unlinkLabel('loan-api') }))
    fireEvent.click(within(page.getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    expect(await page.findByTestId('project-repo-done')).toHaveTextContent(T.repos.done('loan-api', '20'))
    fireEvent.click(page.getByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(page.getByTestId('project-repo-done')).toHaveTextContent(T.undo.linked('20')))
    expect(bodies(fake)[1]).toEqual({ action: 'link', removedAt: expect.any(String) })
    expect(fake.links.get(OTHER_PROJECT)!.size).toBe(39)
  })

  it('전에 따로 뺀 파일은 저장소째 빼기를 되돌려도 뺀 채로 남는다', async () => {
    const fake = server()
    const early = fake.items.find((item) => item.repoId === REPO_API)!.id
    fake.links.get(OTHER_PROJECT)!.delete(early)
    fake.excluded.set(OTHER_PROJECT, new Set([early]))
    open(`${HERE}/repos`, fake)
    fireEvent.click(await page.findByRole('button', { name: T.repos.unlinkLabel('loan-api') }))
    fireEvent.click(within(page.getByTestId('project-repo-ask')).getByRole('button', { name: T.confirm.yes }))
    fireEvent.click(await page.findByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(page.getByTestId('project-repo-done')).toHaveTextContent(T.undo.linked('19')))
    expect(fake.links.get(OTHER_PROJECT)!.has(early)).toBe(false)
    expect([...fake.excluded.get(OTHER_PROJECT)!]).toEqual([early])
  })

  it('다른 일을 시작하면 앞의 결과 줄과 [되돌리기]가 사라진다', async () => {
    const fake = server()
    open(`${HERE}/items`, fake)
    fireEvent.click(within(await page.findByTestId('project-folder')).getByRole('button'))
    fireEvent.click(within(page.getByTestId('project-folder-ask')).getByRole('button', { name: T.confirm.yes }))
    expect(await page.findByTestId('project-folder-done')).toBeInTheDocument()
    fireEvent.click(page.getByRole('button', { name: T.add.folder }))
    expect(page.queryByTestId('project-folder-done')).not.toBeInTheDocument()
    expect(page.queryByRole('button', { name: T.undo.go })).not.toBeInTheDocument()
    fireEvent.click(within(await page.findByTestId('project-add-row')).getByRole('checkbox'))
    fireEvent.click(page.getByTestId('project-add-go'))
    expect(await page.findByTestId('project-add-done')).toBeInTheDocument()
    expect(page.getAllByRole('button', { name: T.undo.go })).toHaveLength(1)
  })

  it('폴더째 뺀다: 묻고, 그 폴더만 빠지고, 되돌릴 수 있다', async () => {
    const fake = server()
    open(`${HERE}/items`, fake)
    const folder = await page.findByTestId('project-folder')
    fireEvent.click(within(folder).getByRole('button'))
    expect(fake.writes()).toHaveLength(0)
    fireEvent.click(within(page.getByTestId('project-folder-ask')).getByRole('button', { name: T.confirm.yes }))
    expect(await page.findByTestId('project-folder-done')).toBeInTheDocument()
    expect(bodies(fake)).toEqual([{ action: 'unlink', sourceId: SOURCE_DOCS }])
    expect(fake.links.get(OTHER_PROJECT)!.size).toBe(32)
    fireEvent.click(page.getByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(fake.links.get(OTHER_PROJECT)!.size).toBe(39))
  })
})

describe('저장소 밖 자료가 많을 때', () => {
  it('쪽을 넘겨 200개 뒤의 것까지 보고, 한 쪽을 모두 골라 뺀다. 쪽을 넘기면 고른 것이 풀린다', async () => {
    const fake = server({ docs: 230 })
    open(`${HERE}/items`, fake)
    const items = await page.findByTestId('project-items')
    const all = await within(items).findByRole('checkbox', { name: T.items.checkAll('50') })
    fireEvent.click(all)
    expect(within(items).getByTestId('project-items-unlink')).toHaveTextContent(T.items.unlink('50'))
    for (const [from, to] of [['51', '100'], ['101', '150'], ['151', '200'], ['201', '230']] as const) {
      fireEvent.click(within(items).getByRole('button', { name: T.items.next }))
      expect(await within(items).findByText(T.items.range(from, to, '230'))).toBeInTheDocument()
      expect(within(items).queryByTestId('project-items-unlink')).not.toBeInTheDocument()
    }
    fireEvent.click(within(items).getByRole('checkbox', { name: T.items.checkAll('30') }))
    fireEvent.click(within(items).getByTestId('project-items-unlink'))
    fireEvent.click(within(items).getByRole('button', { name: T.confirm.yes }))
    expect(await within(items).findByTestId('project-items-done')).toHaveTextContent(T.items.done('30'))
    // 마지막 쪽이 비면 남은 마지막 쪽을 보인다.
    expect(await within(items).findByText(T.items.range('151', '200', '200'))).toBeInTheDocument()
    fireEvent.click(within(items).getByRole('button', { name: T.undo.go }))
    await waitFor(() => expect(fake.links.get(OTHER_PROJECT)!.size).toBe(262))
  })

  it('이름으로 찾아 바로 뺄 수 있고, 갈래를 바꾸면 앞의 결과 줄이 사라진다', async () => {
    const fake = server({ docs: 60 })
    fake.items.filter((item) => item.sourceId === SOURCE_DOCS)[55]!.name = '휴관일 안내.md'
    open(`${HERE}/items`, fake)
    const items = await page.findByTestId('project-items')
    fireEvent.change(await within(items).findByRole('searchbox'), { target: { value: '휴관일' } })
    fireEvent.click(within(items).getByRole('button', { name: T.items.findGo }))
    fireEvent.click(await within(items).findByRole('checkbox', { name: T.items.check('휴관일 안내.md') }))
    expect(within(items).getAllByTestId('project-item')).toHaveLength(1)
    // 이 프로젝트의 범위에서 찾는다.
    expect(fake.calls.filter((call) => call.search.includes('q=')).every((call) => call.project === OTHER_PROJECT)).toBe(true)
    fireEvent.click(within(items).getByTestId('project-items-unlink'))
    fireEvent.click(within(items).getByRole('button', { name: T.confirm.yes }))
    expect(await within(items).findByTestId('project-items-done')).toBeInTheDocument()
    fireEvent.click(within(items).getByRole('button', { name: T.items.filterFrame }))
    expect(within(items).queryByTestId('project-items-done')).not.toBeInTheDocument()
  })
})

describe('한눈에의 어긋남', () => {
  it('확실한 것은 까닭을 한 줄로, 확인하지 못한 이름은 수와 가는 길 한 줄로만 보인다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1, { first: { name: 'lateFeeRate', line: 12, status: 'absent', confidence: 'high' } })]
    fake.found.summary = { unsure: 47, unsureDocs: 9 }
    const evidence = '적힌 경로에는 없고, 같은 이름의 파일이 다른 곳에 있습니다(옮긴 것으로 보입니다).'
    fake.found.docs = [{ itemId: 'itm_drift_1', findings: [{ name: 'lateFeeRate', evidence }] } as unknown as DriftDoc]
    setActiveProject(OTHER_PROJECT)
    open(HERE, fake)
    const row = await page.findByTestId('project-drift-doc')
    await waitFor(() => expect(row).toHaveTextContent(`lateFeeRate — ${evidence}`))
    const line = await page.findByTestId('project-drift-unsure')
    expect(line).toHaveTextContent(T.overview.unsure('47'))
    expect(within(line).getByRole('link')).toHaveAttribute('href', '/organize/drift?show=unsure')
  })

  it('자세한 근거를 받지 못해도 어긋난 문서와 확인하지 못한 이름의 수는 보인다', async () => {
    const fake = server()
    fake.drift.rows = [driftRow(1)]
    fake.found.fail = true
    fake.found.summary = { unsure: 47 }
    open(HERE, fake)
    expect(await page.findByTestId('project-drift-unsure')).toHaveTextContent(T.overview.unsure('47'))
    expect(page.getByTestId('project-drift-doc')).toHaveTextContent(T.overview.gone)
  })

  it('[모두 보기]로 펼친 것은 문서를 보고 뒤로 와도 펼쳐져 있다', async () => {
    const fake = server()
    fake.drift.rows = Array.from({ length: 8 }, (_, index) => driftRow(index + 1))
    setActiveProject(OTHER_PROJECT)
    const { router } = open(HERE, fake)
    fireEvent.click(await page.findByRole('button', { name: O.table.foldLabel(O.table.drift, O.table.all) }))
    await waitFor(() => expect(page.getAllByTestId('project-drift-doc')).toHaveLength(8))
    fireEvent.click(within(page.getAllByTestId('project-drift-doc')[7]!).getByRole('link'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/organize/items/itm_drift_8'))
    await act(() => router.navigate(-1))
    await waitFor(() => expect(page.getAllByTestId('project-drift-doc')).toHaveLength(8))
  })

  it('이어진 코드가 없으면 견주기를 권하지 않고, 견줄 코드가 없다는 줄만 보인다', async () => {
    const fake = server({ rest: [REPO_API, REPO_WEB] })
    fake.drift.pending = 5
    open(HERE, fake)
    expect(await page.findByText(T.overview.noCode)).toBeInTheDocument()
    expect(page.queryByTestId('project-drift-pending')).not.toBeInTheDocument()
    expect(page.queryByRole('button', { name: T.overview.sync })).not.toBeInTheDocument()
  })
})

describe('받기가 묻는 사이에 끝났을 때', () => {
  it('돌던 묶음을 보지 못했어도, 마지막으로 끝난 묶음이 바뀌면 수를 다시 받는다', async () => {
    const fake = server({ rest: [REPO_WEB] })
    let last = { batchId: 'bat_1', finishedAt: '2026-12-25T01:00:00.000Z' }
    renderRealApp(`${HERE}/repos`, [...fake.handlers, http.get(apiAt('/v1/status'), () => HttpResponse.json({ ...status(), lastFinished: last }))])
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(1))
    for (const item of fake.items) if (item.repoId === REPO_WEB) fake.links.get(OTHER_PROJECT)!.add(item.id)
    last = { batchId: 'bat_2', finishedAt: '2026-12-25T02:00:00.000Z' }
    await waitFor(() => expect(page.getAllByTestId('project-repo')).toHaveLength(2))
  })
})
