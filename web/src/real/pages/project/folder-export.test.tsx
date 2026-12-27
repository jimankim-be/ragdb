import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setActiveProject } from '../../api/classify'
import type { DirsResponse } from '../../api/survey'
import { FOLDER as T } from '../../project/folder-text'
import { resetStarterForTest } from '../../starter/memory'
import { apiAt, quietServer, renderRealApp } from '../../test/render'
import { BASE_PROJECT, OTHER_PROJECT } from '../../test/starter-fixtures'
import { DOCS_DIR, dirsDocs, dirsRoot } from '../../test/survey-fixtures'
import { BESIDE, LAST, MAIL, TALK, WORK, folderHandlers, folderPlan, folderState, type FolderState } from './folder-fixtures'
import { fakeProjectServer } from './project-fixtures'

/** 프로젝트를 폴더로 받기: 자리 고르기 → 살펴본 것 보기 → 받기 → 결과. 값은 모두 지어낸 것이다(도서관 대출 업무) */

/** 고르기 판이 넘기는 꼴. 구분자는 / 로 맞춘다 */
const PICKED_DIR = 'C:/sandbox/자료'
const HERE = `/organize/projects/${OTHER_PROJECT}/connect`

/** 붙잡아 두었다가 풀 수 있는 약속 */
function gate() {
  let release = () => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  return { wait, release }
}

function open(state: FolderState, prepare: (fake: ReturnType<typeof fakeProjectServer>) => void = () => {}, docsWait: Promise<void> | null = null) {
  const fake = fakeProjectServer()
  prepare(fake)
  const dirs = http.post(apiAt('/v1/fs/dirs'), async ({ request }) => {
    const { path } = (await request.json()) as { path?: string }
    const drive: DirsResponse = { ...dirsDocs, path: 'C:\\', parent: null, crumbs: dirsDocs.crumbs.slice(0, 2), canSurvey: false, dirs: [{ name: '자료', path: DOCS_DIR, marks: [], enterable: true }] }
    if (path === DOCS_DIR) await docsWait
    return HttpResponse.json(path === undefined ? dirsRoot : path === DOCS_DIR ? dirsDocs : drive)
  })
  renderRealApp(HERE, [...quietServer(), ...folderHandlers(state), dirs, ...fake.handlers])
  return fake
}

const section = () => page.findByTestId('project-folder')
const place = (dir: string) => page.findByRole('button', { name: new RegExp(`^${dir} `) })
const receiveButton = () => page.findByTestId('folder-receive')

/** 자리를 고르고, 살펴본 답이 와서 받을 수 있을 때까지 */
async function choose(dir = WORK) {
  fireEvent.click(await place(dir))
  await waitFor(async () => expect(await receiveButton()).not.toHaveAttribute('aria-disabled'))
}

async function receive() {
  fireEvent.click(await receiveButton())
  return page.findByTestId('folder-result')
}

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('자리 고르기와 살펴보기', () => {
  it('들어오면 권하는 자리만 있고, 고르기 전에는 살펴보지도 받지도 않는다', async () => {
    const state = folderState({ plan: folderPlan({ places: [{ dir: BESIDE, why: 'beside', repos: 0 }], blocked: { dir: WORK, message: 'D:/work와 그 안의 폴더에는 받을 수 없습니다.' } }) })
    const fake = open(state)
    expect(await place(BESIDE)).toHaveAttribute('aria-pressed', 'false')
    const area = await section()
    expect(within(area).getByRole('button', { name: T.other })).toBeInTheDocument()
    expect(within(area).getByTestId('folder-blocked')).toHaveTextContent('저장소들의 윗 폴더 D:/work: D:/work와 그 안의 폴더에는 받을 수 없습니다.')
    expect(page.queryByTestId('folder-receive')).not.toBeInTheDocument()
    expect(state.checks).toHaveLength(0)
    expect(state.writes).toHaveLength(0)
    expect(fake.writes()).toHaveLength(0)
  })

  it('맨 위의 글 단추가 구역의 제목으로 데려간다', async () => {
    open(folderState())
    fireEvent.click(await page.findByRole('button', { name: T.jump }))
    expect(document.activeElement).toBe(page.getByRole('heading', { name: T.title }))
  })

  it('자리를 누르면 무엇이 생기고 지도가 어디까지 닿는지 보인다. 아직 쓰지 않는다', async () => {
    const state = folderState({ check: () => ({ otherRepos: 1, removes: 2, exists: false }) })
    open(state)
    await choose()
    expect(state.checks).toEqual([{ dir: WORK, picked: [] }])
    const tree = page.getByTestId('folder-tree')
    for (const text of ['CLAUDE.md', 'AGENTS.md', 'guide/', T.guide('34'), T.repos('3'), '.gitignore', 'loan-api/, loan-web/']) expect(tree).toHaveTextContent(text)
    const preview = page.getByTestId('folder-preview')
    for (const text of [T.reached('loan-api, loan-web'), T.unreached('notice-sender'), T.otherRepos('1'), T.removes('2'), T.makes]) expect(preview).toHaveTextContent(text)
    expect(page.getByTestId('folder-left')).toHaveTextContent(T.left.held('3'))
    expect(await receiveButton()).toHaveTextContent(T.receive)
    expect(state.writes).toHaveLength(0)
  })

  it('살펴보기가 막히면 까닭만 보이고 받는 단추가 없다. 다른 자리를 고르면 사라진다', async () => {
    const state = folderState({
      plan: folderPlan({ places: [{ dir: WORK, why: 'parent', repos: 2 }, { dir: BESIDE, why: 'beside', repos: 0 }] }),
      check: ({ dir }) => (dir === WORK ? { refuse: '이 폴더에는 이미 guide 폴더가 있습니다.' } : {}),
    })
    open(state)
    fireEvent.click(await place(WORK))
    expect(await page.findByRole('alert')).toHaveTextContent('이 폴더에는 이미 guide 폴더가 있습니다.')
    expect(page.queryByTestId('folder-receive')).not.toBeInTheDocument()
    // 폴더를 손본 뒤 같은 자리를 다시 누르면 다시 살펴본다
    fireEvent.click(await place(WORK))
    await waitFor(() => expect(state.checks).toHaveLength(2))
    await choose(BESIDE)
    expect(page.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('지난번 폴더는 골라진 채 열리고 단추가 다시 받기다. 남은 옛 문서를 알린다', async () => {
    const state = folderState({
      plan: folderPlan({ places: [{ dir: LAST, why: 'last', repos: 0 }], last: { dir: LAST, at: '2026-12-26T01:00:00.000Z', picked: [TALK, 'itm_waiting01'], heldThere: 2 } }),
      check: () => ({ again: true }),
    })
    open(state)
    const notice = await page.findByTestId('folder-held-there')
    expect(notice).toHaveTextContent(`지난번 폴더(${LAST})`)
    expect(notice).toHaveTextContent('2개 남아 있습니다. 다시 받으면 지웁니다.')
    expect(await place(LAST)).toHaveAttribute('aria-pressed', 'true')
    expect(await receiveButton()).toHaveTextContent(T.again)
    expect(await page.findByText(T.againNote)).toBeInTheDocument()
    // 잠깐 읽지 못하는 문서는 목록에 없다. 그 번호를 빼고 보내면 폴더의 파일이 지워진다
    expect(state.checks[0]).toEqual({ dir: LAST, picked: [TALK, 'itm_waiting01'] })
    expect(page.getByTestId('folder-left')).toHaveTextContent(T.left.picked('2', '1'))
    expect(page.getByRole('checkbox', { name: /대출 규정 회의록/, hidden: true })).toBeChecked()
    await receive()
    expect(state.writes).toEqual([{ dir: LAST, picked: [TALK, 'itm_waiting01'] }])
  })

  it('지난번 폴더에 더는 받을 수 없으면 어느 폴더인지와 직접 지우라는 말을 한다', async () => {
    open(folderState({ plan: folderPlan({ last: { dir: LAST, at: '2026-12-26T01:00:00.000Z', picked: [], heldThere: 2 } }) }))
    const notice = await page.findByTestId('folder-held-there')
    expect(notice).toHaveTextContent(LAST)
    expect(notice).toHaveTextContent('직접 지워 주세요')
    expect(notice).not.toHaveTextContent('다시 받으면 지웁니다')
  })

  it('다른 폴더를 고르면 앞 폴더에서 살펴본 것과 받은 결과가 사라진다', async () => {
    const state = folderState({ plan: folderPlan({ places: [{ dir: WORK, why: 'parent', repos: 2 }, { dir: BESIDE, why: 'beside', repos: 0 }] }) })
    open(state)
    await choose()
    await receive()
    const held = gate()
    state.checkWait = held.wait
    fireEvent.click(await place(BESIDE))
    await waitFor(() => expect(state.checks.at(-1)?.dir).toBe(BESIDE))
    for (const id of ['folder-result', 'folder-preview', 'folder-receive']) expect(page.queryByTestId(id)).not.toBeInTheDocument()
    held.release()
    expect(await page.findByTestId('folder-preview')).toHaveTextContent(BESIDE)
    expect(page.queryByTestId('folder-result')).not.toBeInTheDocument()
  })

  it('체크를 바꿔 다시 살펴보는 동안에는 받지 못하고, 까닭이 단추 곁에 보인다', async () => {
    const state = folderState()
    open(state)
    await choose()
    const held = gate()
    state.checkWait = held.wait
    fireEvent.click(page.getByRole('checkbox', { name: /회의록/, hidden: true }))
    await waitFor(() => expect(state.checks).toHaveLength(2))
    const button = await receiveButton()
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(within(button.parentElement!).getByRole('status')).toHaveTextContent(T.checking)
    fireEvent.click(button)
    held.release()
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
    expect(within(button.parentElement!).getByRole('status')).toBeEmptyDOMElement()
    expect(state.writes).toHaveLength(0)
  })

  it('덮지 않을 파일은 만들 것에 적지 않는다. 열려 있는 파일은 받기 전에도 맞는 말로 알린다', async () => {
    const kept = [{ path: 'repos.md', why: 'locked' as const, behind: false }]
    open(folderState({ check: () => ({ kept, keptTotal: 1 }) }))
    await choose()
    expect(page.getByTestId('folder-tree')).not.toHaveTextContent('repos.md')
    const list = page.getByTestId('folder-kept')
    expect(list).toHaveTextContent('repos.md')
    expect(list).toHaveTextContent('다른 프로그램이 열고 있는 파일')
    expect(list).not.toHaveTextContent('못했습니다')
  })

  it('고를 것만 있으면 고르기 전에는 살펴보지 않고, 펼친 목록과 할 일을 보인다', async () => {
    const state = folderState({ plan: folderPlan({ docs: 0, repos: 0, held: 0, places: [{ dir: BESIDE, why: 'beside', repos: 0 }] }) })
    open(state)
    const button = await place(BESIDE)
    expect(page.getByTestId('folder-left')).toHaveAttribute('open')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(page.getByTestId('folder-pick-first')).toHaveTextContent('넣을 것을 고르면 받을 수 있습니다.')
    expect(page.queryByText(T.checking)).not.toBeInTheDocument()
    expect(state.checks).toHaveLength(0)

    fireEvent.click(page.getByRole('checkbox', { name: /회의록/ }))
    await waitFor(async () => expect(await receiveButton()).not.toHaveAttribute('aria-disabled'))
    expect(state.checks).toEqual([{ dir: BESIDE, picked: [TALK] }])
    expect(page.queryByTestId('folder-pick-first')).not.toBeInTheDocument()
    expect(page.getByTestId('folder-left')).toHaveAttribute('open')

    fireEvent.click(page.getByRole('checkbox', { name: /회의록/ }))
    expect(page.getByTestId('folder-pick-first')).toBeInTheDocument()
    expect(page.queryByTestId('folder-receive')).not.toBeInTheDocument()
    expect(state.checks).toHaveLength(1)
  })

  it('고를 것만 있어도 지난번 폴더는 살펴본다. 지울 옛 파일이 있을 수 있다', async () => {
    const state = folderState({
      plan: folderPlan({ docs: 0, repos: 0, places: [{ dir: LAST, why: 'last', repos: 0 }], last: { dir: LAST, at: '2026-12-26T01:00:00.000Z', picked: [], heldThere: 0 } }),
      check: () => ({ again: true, docs: 0, repos: [], removes: 2 }),
    })
    open(state)
    expect(await page.findByTestId('folder-preview')).toHaveTextContent(T.removes('2'))
    expect(state.checks).toEqual([{ dir: LAST, picked: [] }])
    expect(page.queryByTestId('folder-pick-first')).not.toBeInTheDocument()
  })
})

describe('받기와 결과', () => {
  it('받으면 폴더와 0이 아닌 수, 붙일 명령을 보인다', async () => {
    const state = folderState({ result: { written: 41, same: 3, removed: 0, outside: ['E:/repos/notice-sender'] } })
    open(state)
    await choose()
    await receive()
    expect(state.writes).toEqual([{ dir: WORK, picked: [] }])
    const done = page.getByTestId('folder-done')
    expect(done).toHaveTextContent(`${T.result.done} ${T.result.written('41')} · ${T.result.same('3')}`)
    expect(done).not.toHaveTextContent(T.result.removed('0'))
    expect(page.getByTestId('folder-result-dir')).toHaveTextContent(WORK)
    expect(page.getByTestId('folder-command').textContent).toBe('cd "D:/work"\nclaude --add-dir "E:/repos/notice-sender"')
    expect(page.queryByTestId('folder-kept')).not.toBeInTheDocument()
    expect(page.queryByTestId('folder-silenced')).not.toBeInTheDocument()
    expect(page.queryByTestId('folder-paste')).not.toBeInTheDocument()
    expect(await receiveButton()).toHaveTextContent(T.again)
  })

  it('받고 나면 자리를 다시 물어, 방금 받은 곳이 골라진 채 지난번 자리로 보인다', async () => {
    const state = folderState()
    open(state)
    await choose()
    const { plans } = state
    state.plan = folderPlan({ places: [{ dir: WORK, why: 'last', repos: 2 }], last: { dir: WORK, at: '2026-12-27T03:00:00.000Z', picked: [], heldThere: 0 } })
    await receive()
    await waitFor(async () => expect(await place(WORK)).toHaveTextContent(T.placeWhy.last()))
    expect(state.plans).toBe(plans + 1)
    expect(await place(WORK)).toHaveAttribute('aria-pressed', 'true')
    expect(page.getByTestId('folder-result')).toBeInTheDocument()
  })

  it('메일 · 통화 · 회의는 모두 꺼져 있고, 고른 것만 나간다. 결과를 본 뒤 고르기를 바꾸면 다시 살펴본다', async () => {
    const state = folderState()
    open(state)
    await choose()
    const boxes = within(page.getByTestId('folder-choose')).getAllByRole('checkbox', { hidden: true })
    expect(boxes).toHaveLength(2)
    for (const box of boxes) expect(box).not.toBeChecked()
    fireEvent.click(boxes[0]!)
    await waitFor(() => expect(state.checks.at(-1)).toEqual({ dir: WORK, picked: [MAIL] }))
    await waitFor(async () => expect(await receiveButton()).not.toHaveAttribute('aria-disabled'))
    await receive()
    expect(state.writes).toEqual([{ dir: WORK, picked: [MAIL] }])
    fireEvent.click(page.getByRole('checkbox', { name: /회의록/, hidden: true }))
    expect(page.queryByTestId('folder-result')).not.toBeInTheDocument()
    await waitFor(() => expect(state.checks.at(-1)).toEqual({ dir: WORK, picked: [MAIL, TALK] }))
  })

  it('받는 중에는 두 번 눌러도 한 번만 나가고 자리와 고르기가 막힌다', async () => {
    let finish = () => {}
    const state = folderState({ wait: new Promise<void>((resolve) => (finish = resolve)) })
    open(state)
    await choose()
    const button = await receiveButton()
    // 다시 그리기 전에 잇달아 누른 것
    act(() => {
      button.click()
      button.click()
    })
    expect(await page.findByText(T.receivingNote)).toBeInTheDocument()
    expect(button).toHaveTextContent(T.receiving)
    fireEvent.click(button)
    expect(await place(WORK)).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByRole('button', { name: T.other })).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('folder-choose')).toBeDisabled()
    finish()
    await page.findByTestId('folder-result')
    expect(state.writes).toHaveLength(1)
  })

  it('받기가 실패하면 고른 것을 그대로 두고, 다시 누르면 이어진다', async () => {
    const state = folderState({ result: { refuse: '다른 써 내기가 돌고 있습니다.' } })
    open(state)
    await choose()
    fireEvent.click(await receiveButton())
    expect(await page.findByRole('alert')).toHaveTextContent('다른 써 내기가 돌고 있습니다.')
    expect(await place(WORK)).toHaveAttribute('aria-pressed', 'true')
    state.result = {}
    await receive()
    expect(state.writes).toHaveLength(2)
    expect(page.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('덮지 않은 파일은 까닭마다 묶이고 직접 지울 것이 맨 위다. 뺀 문서와 다 보지 못한 이음도 알린다', async () => {
    const state = folderState({
      result: {
        kept: [
          { path: 'guide/design/연체료 안내.md', why: 'edited', behind: true },
          { path: 'repos.md', why: 'foreign', behind: false },
          { path: 'guide/etc/옛 규정.md', why: 'held', behind: false },
        ],
        keptTotal: 5,
        newlyHeld: 2,
        links: { sure: 1, maybe: 0, unfinished: 12 },
      },
    })
    open(state)
    await choose()
    const result = await receive()
    const kept = within(result).getByTestId('folder-kept')
    expect([...kept.querySelectorAll('[data-why]')].map((one) => one.getAttribute('data-why'))).toEqual(['held', 'behind', 'foreign'])
    expect(kept.querySelector('[data-why="held"]')).toHaveTextContent('guide/etc/옛 규정.md')
    expect(kept).toHaveTextContent(T.kept.more('2'))
    expect(result).toHaveTextContent(T.result.newlyHeld('2'))
    expect(result).toHaveTextContent(T.result.unfinished('12'))
  })

  it('AGENTS.md가 읽히지 않게 되는 자리는 받기 전과 뒤에 같은 글로 알린다', async () => {
    const silenced = [{ at: 'loan-web', mine: true }, { at: '', mine: false }]
    open(folderState({ check: () => ({ silenced }), result: { silenced } }))
    await choose()
    const before = page.getByTestId('folder-silenced').textContent
    expect(before).toContain(T.silenced.repos('loan-web'))
    expect(before).toContain(T.silenced.self)
    expect(page.getByTestId('folder-silenced-line').textContent).toBe('@AGENTS.md')
    const result = await receive()
    expect(page.getAllByTestId('folder-silenced')).toHaveLength(1)
    expect(within(result).getByTestId('folder-silenced').textContent).toBe(before)
  })

  it('전부터 있던 CLAUDE.md가 있으면 닿는 저장소 대신 할 일을 알리고, 결과의 맨 앞에 붙일 글을 준다', async () => {
    const snippet = '<!-- ragdb:map 시작 -->\n# 도서관 대출 관리 — 지도\n<!-- ragdb:map 끝 -->'
    open(folderState({ check: () => ({ map: 'foreign', kept: [{ path: 'CLAUDE.md', why: 'foreign', behind: false }], keptTotal: 1 }), result: { map: 'foreign', snippet } }))
    await choose()
    expect(page.getByTestId('folder-foreign')).toHaveTextContent(T.foreignMap)
    expect(page.queryByTestId('folder-reach')).not.toBeInTheDocument()
    expect(page.queryByTestId('folder-kept')).not.toBeInTheDocument()
    expect(page.getByTestId('folder-tree')).not.toHaveTextContent('AGENTS.md')
    const result = await receive()
    expect(result.firstElementChild).toBe(page.getByTestId('folder-paste'))
    expect(page.getByTestId('folder-paste')).toHaveTextContent(T.result.paste('D:/work/CLAUDE.md'))
    expect(page.getByTestId('folder-snippet').textContent).toBe(snippet)
    expect(page.getByTestId('folder-done')).toHaveTextContent(T.result.doneDocs)
  })
})

describe('폴더 고르기', () => {
  it('드라이브 층에서는 고를 수 없고, 내려가서 새 이름을 적으면 그 자리를 살펴본다', async () => {
    const state = folderState()
    open(state)
    const other = await page.findByRole('button', { name: T.other })
    fireEvent.click(other)
    const pick = await page.findByTestId('folder-pick')
    fireEvent.click(await within(pick).findByRole('button', { name: 'C:' }))
    // 앞의 층(드라이브)이 보이는 동안에도 고르는 단추는 없다
    expect(within(pick).queryByRole('button', { name: T.pick.use })).not.toBeInTheDocument()
    fireEvent.click(await within(pick).findByRole('button', { name: '자료' }))
    await waitFor(() => expect(within(pick).getByTestId('folder-pick-target')).toHaveTextContent(PICKED_DIR))
    expect(document.activeElement).toBe(within(pick).getByRole('navigation', { name: T.pick.crumbs }))
    expect(within(pick).getByRole('button', { name: /옛 자료 바로가기/ })).toBeDisabled()

    const name = within(pick).getByLabelText(T.pick.name)
    const use = within(pick).getByRole('button', { name: T.pick.use })
    fireEvent.change(name, { target: { value: 'loan/guide' } })
    expect(within(pick).getByRole('alert')).toHaveTextContent(T.pick.badName)
    fireEvent.click(use)
    expect(state.checks).toHaveLength(0)

    fireEvent.change(name, { target: { value: 'loan-guide' } })
    fireEvent.click(use)
    await waitFor(() => expect(state.checks).toEqual([{ dir: `${PICKED_DIR}/loan-guide`, picked: [] }]))
    expect(page.queryByTestId('folder-pick')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(other)
    expect(page.getByTestId('folder-chosen')).toHaveTextContent(`${PICKED_DIR}/loan-guide`)
    expect(state.writes).toHaveLength(0)
  })

  it('골라서 받은 폴더는 글자가 조금 달라도 지난번 자리와 같은 곳이다', async () => {
    const state = folderState()
    open(state)
    fireEvent.click(await page.findByRole('button', { name: T.other }))
    const pick = await page.findByTestId('folder-pick')
    fireEvent.click(await within(pick).findByRole('button', { name: 'C:' }))
    fireEvent.click(await within(pick).findByRole('button', { name: '자료' }))
    await waitFor(() => expect(within(pick).getByTestId('folder-pick-target')).toHaveTextContent(PICKED_DIR))
    fireEvent.change(within(pick).getByLabelText(T.pick.name), { target: { value: 'Loan-guide' } })
    fireEvent.click(within(pick).getByRole('button', { name: T.pick.use }))
    await waitFor(async () => expect(await receiveButton()).not.toHaveAttribute('aria-disabled'))
    const real = `${PICKED_DIR}/loan-guide`
    state.plan = folderPlan({ places: [{ dir: real, why: 'last', repos: 0 }], last: { dir: real, at: '2026-12-27T03:00:00.000Z', picked: [], heldThere: 0 } })
    await receive()
    expect(await place(real)).toHaveAttribute('aria-pressed', 'true')
    expect(page.queryByTestId('folder-chosen')).not.toBeInTheDocument()
  })

  it('다른 층을 불러오는 동안에는 앞의 폴더가 골라지지 않는다', async () => {
    const held = gate()
    const state = folderState()
    open(state, undefined, held.wait)
    fireEvent.click(await page.findByRole('button', { name: T.other }))
    const pick = await page.findByTestId('folder-pick')
    fireEvent.click(await within(pick).findByRole('button', { name: 'C:' }))
    fireEvent.click(await within(pick).findByRole('button', { name: '자료' }))
    const use = within(pick).getByRole('button', { name: T.pick.use })
    await waitFor(() => expect(use).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(use)
    held.release()
    await waitFor(() => expect(use).not.toHaveAttribute('aria-disabled'))
    expect(pick).toBeInTheDocument()
    expect(state.checks).toHaveLength(0)
  })
})

describe('구역이 보이는 때', () => {
  it('이 기능이 없는 옛 서버면 구역도 글 단추도 없다', async () => {
    const fake = fakeProjectServer()
    renderRealApp(HERE, [...quietServer(), ...fake.handlers])
    await page.findByTestId('project-guide')
    await waitFor(() => expect(page.queryByTestId('project-folder')).not.toBeInTheDocument())
    expect(page.queryByRole('button', { name: T.jump })).not.toBeInTheDocument()
  })

  it('기본 프로젝트에서는 묻지 않는다', async () => {
    const state = folderState()
    const fake = fakeProjectServer()
    renderRealApp(`/organize/projects/${BASE_PROJECT}/connect`, [...quietServer(), ...folderHandlers(state), ...fake.handlers])
    await page.findByTestId('project-connect-base')
    expect(page.queryByTestId('project-folder')).not.toBeInTheDocument()
    expect(state.plans).toBe(0)
  })

  it('붙이기 조회가 실패해도 구역은 남는다', async () => {
    open(folderState(), (fake) => (fake.hooks.failConnect = () => true))
    expect(await page.findByText('붙이는 글을 만들지 못했습니다')).toBeInTheDocument()
    expect(await place(WORK)).toBeInTheDocument()
  })

  it('받을 자리 조회가 실패하면 까닭은 이 구역에만 보인다', async () => {
    const fake = fakeProjectServer()
    renderRealApp(HERE, [...quietServer(), http.get(apiAt('/v1/projects/:id/folder'), () => HttpResponse.json({ message: '자리를 읽지 못했습니다' }, { status: 503 })), ...fake.handlers])
    expect(await within(await section()).findByRole('alert')).toHaveTextContent('자리를 읽지 못했습니다')
    expect(await page.findByTestId('project-guide')).toBeInTheDocument()
  })

  it('받을 것이 없으면 한 줄만 있다', async () => {
    open(folderState({ plan: folderPlan({ docs: 0, repos: 0, choose: [], chooseTotal: 0, places: [] }) }))
    expect(await page.findByText(T.empty)).toBeInTheDocument()
    expect(within(await section()).queryByRole('button')).not.toBeInTheDocument()
  })
})
