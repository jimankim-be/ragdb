import { act, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LlmResult } from '../../api/llm'
import { setActiveProject } from '../../api/classify'
import { DOCS, clueText, groupText, placeLine } from '../../project/docs-text'
import { PROJECTS } from '../../project/text'
import { resetStarterForTest } from '../../starter/memory'
import { quietServer, renderRealApp } from '../../test/render'
import { BASE_PROJECT, OTHER_PROJECT } from '../../test/starter-fixtures'
import { fakeDocsServer, sampleDocs } from './docs-fixtures'

/** 「프로젝트 › 문서」 탭. 값은 모두 지어낸 것이다(도서관 대출 업무) */

const T = DOCS
const HERE = `/organize/projects/${OTHER_PROJECT}/docs`
type Fake = ReturnType<typeof fakeDocsServer>

function open(path = HERE, fake = fakeDocsServer()) {
  return { fake, ...renderRealApp(path, [...quietServer(), ...fake.handlers]) }
}
const sent = (fake: Fake, tail: string) => fake.calls.filter((call) => call.method !== 'GET' && call.path.endsWith(tail)).map((call) => call.body)
const groups = async () => {
  await page.findAllByTestId('docs-group')
  return page.getAllByTestId('docs-group')
}
const groupRow = (key: string) => page.getAllByTestId('docs-group').find((row) => row.dataset.group === key)!
const button = (box: HTMLElement, name: string) => within(box).getByRole('button', { name })
const docRow = (id: string) => page.getAllByTestId('docs-row').find((row) => row.dataset.id === id)!

beforeEach(() => resetStarterForTest())
afterEach(() => {
  resetStarterForTest()
  setActiveProject(null)
})

describe('왼쪽 목록과 주소', () => {
  it('갈래마다 수를 보이고, 0인 갈래도 보이며, 고르면 주소에 열쇠만 남는다', async () => {
    const { router } = open()
    const nav = await page.findByTestId('docs-nav')
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
      `${T.all}11`, '설계1', '워크플로우1', 'API 명세1', '용어0', '업무 · 도메인0', '받은 자료0', `${T.none}7`, `${T.other}1`,
    ])
    expect(within(nav).getByRole('link', { name: /모든 문서/ })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(within(nav).getByRole('link', { name: /워크플로우/ }))
    expect(router.state.location.search).toBe('?kind=flow')
    await waitFor(() => expect(page.getAllByTestId('docs-row')).toHaveLength(1))
    // 한 갈래에서는 그 갈래로 보이는 묶음만 보인다.
    expect((await groups()).map((row) => row.dataset.group)).toEqual(['name:flow'])
  })

  it('지금 형식에 없는 갈래의 주소는 모든 문서를 보인다', async () => {
    open(`${HERE}?kind=decided`)
    expect(within(await page.findByTestId('docs-nav')).getByRole('link', { name: /모든 문서/ })).toHaveAttribute('aria-current', 'page')
  })

  it('기본 프로젝트에는 문서 탭이 없고, 주소로 와도 한눈에를 보인다', async () => {
    const { router, fake } = open(`/organize/projects/${BASE_PROJECT}/docs`)
    const tabs = await page.findByTestId('project-tabs')
    expect(within(tabs).queryByRole('link', { name: new RegExp(`^${PROJECTS.tabs.docs}`) })).toBeNull()
    expect(router.state.location.pathname).toBe(`/organize/projects/${BASE_PROJECT}`)
    expect(fake.calls.filter((call) => call.path.includes('/docs'))).toHaveLength(0)
  })

  it('화면을 여는 것만으로는 바꾸는 요청이 나가지 않는다', async () => {
    const { fake } = open()
    await groups()
    await page.findAllByTestId('docs-row')
    expect(fake.calls.filter((call) => call.method !== 'GET')).toHaveLength(0)
  })
})

describe('묶음 표', () => {
  it('묶음마다 까닭 · 개수 · 갈래 · 파일 이름을 보이고, 아마인 것은 체크하지 않는다', async () => {
    open()
    const [flow, terms, folder] = await groups()
    expect(flow).toHaveTextContent("이름에 '흐름' · '절차'가 든 문서")
    expect(flow).toHaveTextContent('대출-흐름.md · 반납-절차.md · 예약-절차.docx')
    expect(flow).toHaveTextContent('워크플로우아마')
    expect(terms).toHaveTextContent('용어아마')
    expect(within(folder!).queryByRole('button', { name: T.groups.no })).toBeNull()
    expect(page.getByTestId('docs-groups')).toHaveTextContent(T.groups.title('4'))
    for (const row of [flow!, terms!]) expect(within(row).getByRole('checkbox')).not.toBeChecked()
    expect(page.queryByTestId('docs-split')).toBeNull()
    expect(page.getByTestId('docs-rest')).toHaveTextContent(T.rest.line('3', '2'))
  })

  it('[맞음]은 본 번호만 보내고, 결과 줄에서 되돌리면 묶음이 다시 나온다. 초점은 다음 줄로 간다', async () => {
    const { fake } = open()
    await groups()
    fireEvent.click(button(groupRow('name:flow'), T.groups.yes))
    const done = await page.findByTestId('docs-groups-done')
    expect(sent(fake, '/docs/kind')).toEqual([{ itemIds: ['d_f1', 'd_f2', 'd_f3'], kind: 'flow', clue: 'name' }])
    expect(done).toHaveTextContent('3개를 워크플로우로 나눴습니다')
    await waitFor(() => expect(page.getAllByTestId('docs-group')).toHaveLength(2))
    await waitFor(() => expect(document.activeElement).toBe(groupRow('shape:terms')))
    fireEvent.click(page.getByRole('button', { name: PROJECTS.undo.go }))
    await waitFor(() => expect(page.getAllByTestId('docs-group')).toHaveLength(3))
    expect(sent(fake, '/docs/undo')).toEqual([{ changeId: 'chg_1' }])
    expect(page.getByTestId('docs-groups-done')).toHaveTextContent(T.groups.undone('3'))
  })

  it('펼쳐서 몇 개를 풀면 남은 것만 답한다', async () => {
    const { fake } = open()
    await groups()
    fireEvent.click(button(groupRow('name:flow'), "이름에 '흐름' · '절차'가 든 문서"))
    const panel = await page.findByTestId('docs-group-items')
    const item = await within(panel).findByRole('checkbox', { name: T.groups.checkItem('반납-절차.md') })
    expect(item).toBeChecked()
    fireEvent.click(item)
    fireEvent.click(button(groupRow('name:flow'), T.groups.noSome('2')))
    await page.findByTestId('docs-groups-done')
    expect(sent(fake, '/docs/refuse')).toEqual([{ itemIds: ['d_f1', 'd_f3'], kind: 'flow', clue: 'name' }])
    expect(page.getByTestId('docs-groups-done')).toHaveTextContent('2개는 워크플로우가 아니라고 적었습니다')
  })

  it('500개를 넘는 묶음은 앞의 500개에만 답한다고 단추에 적는다', async () => {
    const sample = sampleDocs()
    sample.docs = Array.from({ length: 512 }, (_, index) => ({ id: `d_${index}`, name: `절차-${index}.md`, group: 'name:flow' }))
    const { fake } = open(HERE, fakeDocsServer({}, sample))
    const [flow] = await groups()
    fireEvent.click(button(flow!, T.groups.yesFirst('500')))
    await page.findByTestId('docs-groups-done')
    expect((sent(fake, '/docs/kind')[0] as { itemIds: string[] }).itemIds).toHaveLength(500)
  })

  it('폴더 묶음은 갈래를 고른 뒤에 나눈다', async () => {
    const { fake } = open()
    await groups()
    const row = () => groupRow('folder:ab12')
    expect(within(row()).getAllByRole('button')).toHaveLength(1)
    fireEvent.change(within(row()).getByRole('combobox'), { target: { value: 'domain' } })
    fireEvent.click(button(row(), T.groups.split('2')))
    await page.findByTestId('docs-groups-done')
    expect(sent(fake, '/docs/kind')).toEqual([{ itemIds: ['d_o1', 'd_o2'], kind: 'domain' }])
    // 마지막 줄에 답했으므로 초점은 결과 줄이다.
    expect(document.activeElement).toBe(page.getByTestId('docs-groups-done'))
  })

  it('확실한 묶음만 미리 체크하고, 여럿을 한 번에 나누면 묶음마다 요청 하나, 결과 줄 하나다. 안 된 것은 체크를 남긴다', async () => {
    const sample = sampleDocs()
    sample.groups[0]!.confidence = 'sure'
    const fake = fakeDocsServer({}, sample)
    fake.state.space.askAll = true
    open(HERE, fake)
    await groups()
    expect(within(groupRow('name:flow')).getByRole('checkbox')).toBeChecked()
    expect(page.getByTestId('docs-split')).toHaveTextContent(T.groups.checked('3'))
    fireEvent.click(within(groupRow('shape:terms')).getByRole('checkbox'))
    fake.state.fail = (path, body) => (path.endsWith('/docs/kind') && (body as { kind: string }).kind === 'terms' ? { status: 503, message: '지금은 바꿀 수 없습니다' } : null)
    fireEvent.click(page.getByTestId('docs-split'))
    const done = await page.findByTestId('docs-groups-done')
    expect(done).toHaveTextContent(T.groups.donePart('3', '1'))
    expect(page.getByText('지금은 바꿀 수 없습니다')).toBeInTheDocument()
    expect(sent(fake, '/docs/kind')).toHaveLength(2)
    await waitFor(() => expect(page.getAllByTestId('docs-group')).toHaveLength(2))
    expect(within(groupRow('shape:terms')).getByRole('checkbox')).toBeChecked()
  })

  it('다섯을 넘는 묶음은 접고, 접힌 묶음의 체크는 나누지 않는다', async () => {
    const sample = sampleDocs()
    sample.groups = Array.from({ length: 7 }, (_, index) => ({ ...sample.groups[0]!, key: `g:${index}`, confidence: 'sure' as const }))
    sample.docs = sample.groups.map((one, index) => ({ id: `d_${index}`, name: `절차-${index}.md`, group: one.key }))
    open(HERE, fakeDocsServer({}, sample))
    expect(await groups()).toHaveLength(5)
    expect(page.getByTestId('docs-split')).toHaveTextContent(T.groups.checked('5'))
    fireEvent.click(page.getByRole('button', { name: T.groups.more('2') }))
    expect(page.getAllByTestId('docs-group')).toHaveLength(7)
    expect(page.getByTestId('docs-split')).toHaveTextContent(T.groups.checked('7'))
  })

  it('답이 실패하면 까닭을 그 줄에 적고 묶음은 남는다', async () => {
    const fake = fakeDocsServer()
    fake.state.fail = (path) => (path.endsWith('/docs/refuse') ? { status: 503, message: '지금은 바꿀 수 없습니다' } : null)
    open(HERE, fake)
    await groups()
    fireEvent.click(button(groupRow('name:flow'), T.groups.no))
    expect(await page.findByText('지금은 바꿀 수 없습니다')).toBeInTheDocument()
    expect(page.queryByTestId('docs-groups-done')).toBeNull()
    expect(page.getAllByTestId('docs-group')).toHaveLength(3)
    expect(document.activeElement).toBe(groupRow('name:flow'))
  })
})

describe('가까운 문서로 짐작한 묶음', () => {
  const near = (key: 'design' | 'flow', itemIds: string[], samples: string[]) =>
    ({ key: `near:${key}`, source: 'near' as const, kind: key, clue: null, confidence: 'ask' as const, words: [], place: null, count: itemIds.length, itemIds, samples })
  const withGuess = () => {
    const fake = fakeDocsServer()
    fake.state.near = { state: 'ready', groups: [near('design', ['d_o1', 'd_x1'], ['메모 1.md', '정리.docx'])] }
    return fake
  }

  it('단서 다음, 폴더 앞에 체크하지 않은 채로 오고, 폴더 묶음에서는 그 문서를 뺀다. 제목의 수에는 들지 않는다', async () => {
    open(HERE, withGuess())
    await waitFor(() => expect(groupRow('near:design')).toBeDefined())
    expect(page.getAllByTestId('docs-group').map((row) => row.dataset.group)).toEqual(['name:flow', 'shape:terms', 'near:design', 'folder:ab12'])
    expect(groupRow('near:design')).toHaveTextContent('설계로 보이는 문서')
    expect(groupRow('near:design')).toHaveTextContent('가까운 문서를 보고 짐작')
    expect(within(groupRow('near:design')).getByRole('checkbox')).not.toBeChecked()
    expect(within(groupRow('folder:ab12')).getByTestId('docs-group-samples').textContent).toBe('메모 2.md')
    expect(page.getByRole('heading', { name: T.groups.title('4') })).toBeInTheDocument()
    expect(page.getByTestId('docs-rest')).toHaveTextContent('남은 3개는 파일 이름과 내용으로는 갈래를 알 수 없습니다. 이 가운데 2개는 위에 가까운 문서를 보고 짐작해 두었습니다. 1개는 위에 폴더끼리 묶었습니다.')
  })

  it('[맞음]은 있는 요청으로 본 번호만 보내고, 답한 묶음은 사라진다', async () => {
    const { fake } = open(HERE, withGuess())
    await waitFor(() => expect(groupRow('near:design')).toBeDefined())
    expect(sent(fake, '/docs/kind')).toEqual([])
    fireEvent.click(within(groupRow('near:design')).getByRole('button', { name: new RegExp(`^${T.groups.yes}`) }))
    await waitFor(() => expect(sent(fake, '/docs/kind')).toEqual([{ itemIds: ['d_o1', 'd_x1'], kind: 'design' }]))
    await waitFor(() => expect(groupRow('near:design')).toBeUndefined())
  })

  it('옛 서버면 지금처럼 보이고, 실패하면 표는 두고 다시 찾게 한다', async () => {
    const old = fakeDocsServer()
    old.state.near = null
    const first = open(HERE, old)
    expect(await groups()).toHaveLength(3)
    await waitFor(() => expect(old.calls.some((call) => call.path.endsWith('/docs/near'))).toBe(true))
    expect(page.queryByTestId('docs-near-failed')).toBeNull()
    first.unmount()

    const fake = withGuess()
    fake.state.fail = (path) => (path.endsWith('/docs/near') ? { status: 500, message: '글을 견주지 못했습니다.' } : null)
    open(HERE, fake)
    const failed = await page.findByTestId('docs-near-failed')
    expect(failed).toHaveTextContent('글을 견주지 못했습니다.')
    expect(page.getAllByTestId('docs-group')).toHaveLength(3)
    fake.state.fail = () => null
    fireEvent.click(button(failed, T.groups.nearRetry))
    await waitFor(() => expect(groupRow('near:design')).toBeDefined())
  })

  it('다 읽기 전에는 묻지 않는다', async () => {
    const fake = withGuess()
    fake.state.over = { reading: 3, stalled: true }
    open(HERE, fake)
    await groups()
    expect(fake.calls.filter((call) => call.path.endsWith('/docs/near'))).toEqual([])
  })
})

describe('키보드', () => {
  it('표 밖에서 누른 1은 첫 줄로 초점만 옮기고, 줄에서 누르면 답한다. 누르고 있는 것은 듣지 않는다', async () => {
    const { fake } = open()
    await groups()
    fireEvent.keyDown(document.body, { key: '1' })
    expect(document.activeElement).toBe(groupRow('name:flow'))
    expect(sent(fake, '/docs/kind')).toHaveLength(0)
    fireEvent.keyDown(groupRow('name:flow'), { key: '1', repeat: true })
    fireEvent.keyDown(groupRow('name:flow'), { key: '1', ctrlKey: true })
    await act(async () => {})
    expect(sent(fake, '/docs/kind')).toHaveLength(0)
    // 보내는 중에 또 눌러도 한 번만 나간다.
    fireEvent.keyDown(groupRow('name:flow'), { key: '1' })
    fireEvent.keyDown(groupRow('name:flow'), { key: '1' })
    fireEvent.keyDown(groupRow('shape:terms'), { key: '2' })
    await page.findByTestId('docs-groups-done')
    expect(sent(fake, '/docs/kind')).toHaveLength(1)
    expect(sent(fake, '/docs/refuse')).toHaveLength(0)
    await waitFor(() => expect(document.activeElement).toBe(groupRow('shape:terms')))
    fireEvent.keyDown(groupRow('shape:terms'), { key: '2' })
    await waitFor(() => expect(sent(fake, '/docs/refuse')).toHaveLength(1))
  })

  it('위아래로 옮기고, 빈칸은 체크, Enter 는 펼치기다. 탭이 멈추는 줄은 하나다', async () => {
    open()
    await groups()
    groupRow('name:flow').focus()
    fireEvent.keyDown(groupRow('name:flow'), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(groupRow('shape:terms'))
    expect(page.getAllByTestId('docs-group').map((row) => row.tabIndex)).toEqual([-1, 0, -1])
    fireEvent.keyDown(groupRow('shape:terms'), { key: ' ' })
    expect(within(groupRow('shape:terms')).getByRole('checkbox')).toBeChecked()
    fireEvent.keyDown(groupRow('shape:terms'), { key: 'Enter' })
    expect(await page.findByTestId('docs-group-items')).toBeInTheDocument()
  })

  it('입력 칸과 고르기 상자에서는 듣지 않는다', async () => {
    const { fake } = open()
    await groups()
    await page.findAllByTestId('docs-row')
    for (const box of [page.getByRole('searchbox', { name: T.table.find }), within(groupRow('folder:ab12')).getByRole('combobox'), within(docRow('d_f1')).getByRole('combobox')]) {
      box.focus()
      fireEvent.keyDown(box, { key: '1' })
      expect(document.activeElement).toBe(box)
    }
    await act(async () => {})
    expect(sent(fake, '/docs/kind')).toHaveLength(0)
  })
})

describe('문서 표', () => {
  it('있는 곳 · 절 · 고친 날 · 낡은 것과 알아서 나눈 까닭을 보이고, 모르는 것은 — 로 적는다', async () => {
    open()
    await page.findAllByTestId('docs-row')
    const renew = docRow('d_renew')
    expect(renew).toHaveTextContent('loan-api › docs')
    expect(renew).toHaveTextContent('12월 18일')
    expect(renew).toHaveTextContent('코드와 다를 수 있음 2곳 · 코드가 120일 뒤에 바뀜')
    expect(docRow('d_spec')).toHaveTextContent('알아서 나눔 — openapi나 swagger 명세 파일')
    expect(within(docRow('d_spec')).getAllByText('—')).toHaveLength(2)
  })

  it('하나를 바꾸면 되돌릴 수 있고, 실패하면 앞의 값으로 돌아가고 까닭을 그 줄에 적는다', async () => {
    const { fake } = open()
    await page.findAllByTestId('docs-row')
    await page.findByTestId('docs-nav')
    const box = () => within(docRow('d_x1')).getByRole<HTMLSelectElement>('combobox')
    fireEvent.change(box(), { target: { value: 'other' } })
    expect(await page.findByTestId('docs-table-done')).toHaveTextContent(T.groups.doneOther('1'))
    expect(sent(fake, '/docs/kind')).toEqual([{ itemIds: ['d_x1'], kind: 'other' }])
    fake.state.fail = (path) => (path.endsWith('/docs/kind') ? { status: 503, message: '지금은 바꿀 수 없습니다' } : null)
    fireEvent.change(box(), { target: { value: 'terms' } })
    expect(await within(docRow('d_x1')).findByText('지금은 바꿀 수 없습니다')).toBeInTheDocument()
    expect(box().value).toBe('other')
  })

  it('닫힌 상자에서 화살표로 지나가는 갈래는 보내지 않고, Enter 를 눌러야 바꾼다', async () => {
    const { fake } = open()
    await page.findAllByTestId('docs-row')
    const box = () => within(docRow('d_x1')).getByRole<HTMLSelectElement>('combobox')
    for (const value of ['other', 'received', 'domain']) {
      fireEvent.keyDown(box(), { key: 'ArrowUp' })
      fireEvent.change(box(), { target: { value } })
    }
    expect(box().value).toBe('domain')
    expect(sent(fake, '/docs/kind')).toHaveLength(0)
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(sent(fake, '/docs/kind')).toEqual([{ itemIds: ['d_x1'], kind: 'domain' }]))
  })

  it('여럿을 골라 한 번에 옮긴다', async () => {
    const { fake } = open(`${HERE}?kind=none`)
    await page.findAllByTestId('docs-row')
    fireEvent.click(await page.findByRole('checkbox', { name: T.table.checkAll }))
    const move = page.getByTestId('docs-move')
    expect(move).toHaveTextContent(T.table.moveHead('7'))
    expect(within(move).queryByRole('button')).toBeNull()
    fireEvent.change(within(move).getByRole('combobox'), { target: { value: 'domain' } })
    fireEvent.click(button(move, T.table.move))
    expect(await page.findByTestId('docs-table-done')).toHaveTextContent('7개를 업무 · 도메인으로 나눴습니다')
    expect((sent(fake, '/docs/kind')[0] as { itemIds: string[] }).itemIds).toHaveLength(7)
    expect(await page.findByTestId('docs-table-empty')).toHaveTextContent(T.table.emptyNone)
    expect(document.activeElement).toBe(page.getByTestId('docs-table-done'))
  })

  it('이름으로 찾고, 50개를 넘으면 쪽을 나눈다', async () => {
    const sample = sampleDocs()
    sample.docs = Array.from({ length: 60 }, (_, index) => ({ id: `d_${index}`, name: `회의-${index}.md` }))
    const { fake } = open(HERE, fakeDocsServer({}, sample))
    expect(await page.findAllByTestId('docs-row')).toHaveLength(50)
    fireEvent.click(button(page.getByTestId('docs-pages'), T.table.next))
    await waitFor(() => expect(page.getAllByTestId('docs-row')).toHaveLength(10))
    expect(page.getByTestId('docs-pages')).toHaveTextContent(T.table.range('51', '60', '60'))
    fireEvent.change(page.getByRole('searchbox', { name: T.table.find }), { target: { value: '회의-59' } })
    fireEvent.click(button(page.getByTestId('docs-table'), T.table.findGo))
    await waitFor(() => expect(page.getAllByTestId('docs-row')).toHaveLength(1))
    expect(fake.calls.at(-1)?.search).toContain('offset=0')
  })
})

describe('형식 보기', () => {
  it('형식을 바꾸고, 이름을 고치고 비워 되돌리며, 필요 없음과 확실한 것도 묻기를 켠다', async () => {
    const { fake } = open()
    const openIt = await page.findByRole('button', { name: T.type.open })
    fireEvent.click(openIt)
    const box = page.getByTestId('docs-type')
    const name = () => within(box).getByRole('textbox', { name: T.type.nameLabel('워크플로우') })
    fireEvent.change(name(), { target: { value: '업무 흐름' } })
    fireEvent.click(button(box, T.type.saveLabel('워크플로우')))
    expect(await within(page.getByTestId('docs-nav')).findByRole('link', { name: /업무 흐름/ })).toBeInTheDocument()
    fireEvent.change(name(), { target: { value: ' ' } })
    fireEvent.click(button(box, T.type.saveLabel('워크플로우')))
    expect(await within(page.getByTestId('docs-nav')).findByRole('link', { name: /워크플로우/ })).toBeInTheDocument()
    fireEvent.click(within(box).getByRole('checkbox', { name: T.type.notNeededLabel('용어') }))
    await waitFor(() => expect(within(box).getByRole('checkbox', { name: T.type.notNeededLabel('용어') })).toBeChecked())
    fireEvent.click(within(box).getByRole('switch', { name: T.type.askAll }))
    await waitFor(() => expect(within(box).getByRole('switch', { name: T.type.askAll })).toBeChecked())
    fireEvent.click(within(box).getByRole('radio', { name: /^기본/ }))
    expect(await within(page.getByTestId('docs-nav')).findByRole('link', { name: /정한 것/ })).toBeInTheDocument()
    expect(sent(fake, '/space')).toEqual([{ names: { flow: '업무 흐름' } }, { names: { flow: null } }, { notNeeded: { terms: true } }, { askAll: true }, { type: 'basic' }])
    fireEvent.click(button(box, T.type.close))
    expect(document.activeElement).toBe(openIt)
  })

  it('거절된 이름의 까닭을 보이고, 친 글은 남긴다', async () => {
    const fake = fakeDocsServer()
    fake.state.fail = (path) => (path.endsWith('/space') ? { status: 400, message: '요청 본문의 값이 올바르지 않습니다: names: 다른 갈래가 쓰는 이름입니다: 설계' } : null)
    open(HERE, fake)
    fireEvent.click(await page.findByRole('button', { name: T.type.open }))
    const box = page.getByTestId('docs-type')
    const name = within(box).getByRole<HTMLInputElement>('textbox', { name: T.type.nameLabel('용어') })
    fireEvent.change(name, { target: { value: '설계' } })
    fireEvent.click(button(box, T.type.saveLabel('용어')))
    expect(await within(box).findByText(T.type.nameTaken)).toBeInTheDocument()
    expect(box).not.toHaveTextContent('names')
    expect(name.value).toBe('설계')
  })

  it('저장소가 있는데 기본 형식이면 개발 형식을 권한다', async () => {
    const fake = fakeDocsServer()
    Object.assign(fake.state.space, { type: 'basic', suggestDev: true })
    open(HERE, fake)
    fireEvent.click(await page.findByRole('button', { name: T.type.suggestGo }))
    await waitFor(() => expect(page.queryByTestId('docs-suggest-dev')).toBeNull())
    expect(sent(fake, '/space')).toEqual([{ type: 'dev' }])
  })
})

describe('한 일 보기', () => {
  it('하나를 되돌리고 다시 나눈다. 사람이 정한 줄에는 단추가 없다', async () => {
    const sample = sampleDocs()
    sample.docs[1] = { ...sample.docs[1]!, auto: 'member', kind: 'terms' }
    const { fake } = open(HERE, fakeDocsServer({}, sample))
    fireEvent.click(within(await page.findByTestId('docs-auto-line')).getByRole('link', { name: T.toAuto }))
    const box = await page.findByTestId('docs-auto')
    expect(await within(box).findByRole('heading', { name: T.auto.title('1') })).toBeInTheDocument()
    const rows = within(box).getAllByTestId('docs-auto-row')
    expect(rows[1]).toHaveTextContent(T.auto.now('용어'))
    expect(within(rows[1]!).queryByRole('button', { name: /되돌리기|다시 나누기/ })).toBeNull()
    fireEvent.click(button(box, T.auto.undoLabel('openapi.yaml')))
    const redo = await within(box).findByRole('button', { name: T.auto.redoLabel('openapi.yaml') })
    expect(rows[0]).toHaveTextContent(T.auto.undone)
    fireEvent.click(redo)
    await within(box).findByRole('button', { name: T.auto.undoLabel('openapi.yaml') })
    expect(sent(fake, '/docs/auto')).toEqual([{ action: 'undo', itemIds: ['d_spec'] }, { action: 'redo', itemIds: ['d_spec'] }])
  })

  it('모두 되돌리기는 한 번 묻고, 앞으로도 묻기를 함께 보내며, 결과에서 되돌릴 수 있다', async () => {
    const { fake } = open(`${HERE}?view=auto`)
    const box = await page.findByTestId('docs-auto')
    fireEvent.click(await within(box).findByRole('button', { name: T.auto.all }))
    const ask = page.getByTestId('docs-auto-ask')
    expect(ask).toHaveTextContent(T.auto.ask('2'))
    expect(sent(fake, '/docs/auto')).toHaveLength(0)
    fireEvent.click(within(ask).getByRole('checkbox', { name: T.auto.askAll }))
    fireEvent.click(button(ask, T.auto.all))
    const done = await page.findByTestId('docs-auto-done')
    expect(done).toHaveTextContent(T.auto.done('2', true))
    expect(sent(fake, '/docs/auto')).toEqual([{ action: 'undo', askAll: true }])
    // 방금 켠 '앞으로도 묻기'도 함께 끈다.
    const back = within(box).getByRole('button', { name: PROJECTS.undo.go })
    back.focus()
    fireEvent.click(back)
    expect(await within(box).findByRole('heading', { name: T.auto.title('2') })).toBeInTheDocument()
    await waitFor(() => expect(page.getByTestId('docs-auto-done')).toHaveTextContent(T.auto.redoneAskOff('2')))
    expect(fake.state.space.askAll).toBe(false)
    expect(document.activeElement).toBe(page.getByTestId('docs-auto-done'))
  })

  it('전부터 켜져 있던 묻기는 되돌려도 그대로다', async () => {
    const fake = fakeDocsServer()
    fake.state.space.askAll = true
    open(`${HERE}?view=auto`, fake)
    const box = await page.findByTestId('docs-auto')
    await page.findByTestId('docs-nav')
    fireEvent.click(await within(box).findByRole('button', { name: T.auto.all }))
    const ask = page.getByTestId('docs-auto-ask')
    fireEvent.click(within(ask).getByRole('checkbox', { name: T.auto.askAll }))
    fireEvent.click(button(ask, T.auto.all))
    await page.findByTestId('docs-auto-done')
    fireEvent.click(within(box).getByRole('button', { name: PROJECTS.undo.go }))
    await waitFor(() => expect(page.getByTestId('docs-auto-done')).toHaveTextContent(T.auto.redone('2')))
    expect(sent(fake, '/space')).toHaveLength(0)
    expect(fake.state.space.askAll).toBe(true)
  })
})

describe('누른 뒤의 초점', () => {
  it('이름을 저장하거나 스위치를 눌러도 그 자리에 남고, 막힌 [저장]을 또 누른 것은 듣지 않는다', async () => {
    const { fake } = open()
    fireEvent.click(await page.findByRole('button', { name: T.type.open }))
    const box = page.getByTestId('docs-type')
    const save = button(box, T.type.saveLabel('워크플로우'))
    fireEvent.change(within(box).getByRole('textbox', { name: T.type.nameLabel('워크플로우') }), { target: { value: '업무 흐름' } })
    save.focus()
    fireEvent.click(save)
    await within(page.getByTestId('docs-nav')).findByRole('link', { name: /업무 흐름/ })
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'))
    expect(document.activeElement).toBe(save)
    fireEvent.click(save)
    const ask = within(box).getByRole('switch', { name: T.type.askAll })
    ask.focus()
    fireEvent.click(ask)
    await waitFor(() => expect(ask).toBeChecked())
    expect(document.activeElement).toBe(ask)
    await act(async () => {})
    expect(sent(fake, '/space')).toEqual([{ names: { flow: '업무 흐름' } }, { askAll: true }])
  })

  it('이어서 읽기를 누르면 읽는 중이라는 줄로, 개발 형식으로 바꾸면 형식 보기로 옮긴다', async () => {
    const fake = fakeDocsServer()
    fake.state.over = { reading: 120, stalled: true }
    Object.assign(fake.state.space, { type: 'basic', suggestDev: true })
    open(HERE, fake)
    const box = await page.findByTestId('docs-reading')
    const resume = button(box, T.resume)
    resume.focus()
    fireEvent.click(resume)
    await waitFor(() => expect(document.activeElement).toBe(within(box).getByRole('status')))
    const dev = page.getByRole('button', { name: T.type.suggestGo })
    dev.focus()
    fireEvent.click(dev)
    await waitFor(() => expect(document.activeElement).toBe(page.getByRole('button', { name: T.type.open })))
  })

  it('마지막 쪽으로 넘겨도 [다음]에 남는다', async () => {
    const sample = sampleDocs()
    sample.docs = Array.from({ length: 60 }, (_, index) => ({ id: `d_${index}`, name: `회의-${index}.md` }))
    const { fake } = open(HERE, fakeDocsServer({}, sample))
    await page.findAllByTestId('docs-row')
    const next = button(page.getByTestId('docs-pages'), T.table.next)
    next.focus()
    fireEvent.click(next)
    await waitFor(() => expect(page.getAllByTestId('docs-row')).toHaveLength(10))
    expect(document.activeElement).toBe(next)
    const asked = fake.calls.length
    fireEvent.click(next)
    await act(async () => {})
    expect(fake.calls).toHaveLength(asked)
  })
})

describe('있는 곳과 까닭의 글', () => {
  it('저장소에 들지 않은 문서는 수집 경로의 이름으로 어디 있는지 적는다', async () => {
    open()
    await page.findAllByTestId('docs-row')
    expect(docRow('d_f3')).toHaveTextContent('대출 자료 › 대출 개편')
    expect(docRow('d_x1')).toHaveTextContent('대출 자료')
    expect(placeLine({ repo: null, source: null, folder: 'f17' })).toBe('f17')
  })

  it('폴더 묶음은 맨 위 폴더여도 이름이 있고, 경로가 다르면 이름도 다르다', () => {
    const { space } = { space: { type: 'dev', typeBy: 'rule', suggestDev: false, askAll: false, kinds: [] } as Parameters<typeof groupText>[1] }
    const what = (place: { repo: string | null; source: string | null; folder: string }) =>
      groupText({ key: 'folder:a', source: 'folder', kind: null, clue: null, confidence: 'ask', words: [], place, count: 2, itemIds: [], samples: [] }, space, '내 Claude').what
    expect(what({ repo: null, source: '대출 자료', folder: '' })).toBe('대출 자료 바로 아래의 문서')
    expect(what({ repo: null, source: '옛 자료', folder: '' })).toBe('옛 자료 바로 아래의 문서')
    expect(what({ repo: null, source: '옛 자료', folder: '회의' })).toBe('옛 자료 › 회의 폴더의 문서')
    expect(what({ repo: 'loan-web', source: null, folder: '' })).toBe('loan-web 바로 아래의 문서')
    expect(what({ repo: null, source: null, folder: '' })).toBe('맨 위 폴더의 문서')
  })

  it('영문 낱말 뒤에도 조사를 하나만 적고, 받은 자료는 걸린 머리말을 적는다', () => {
    expect(clueText('name', ['api'])).toBe("이름에 'api'가 든 문서")
    expect(clueText('name', ['흐름', 'design'])).toBe("이름에 '흐름' · 'design'이 든 문서")
    expect(clueText('name-received', ['고객사_'])).toBe("이름이 '고객사_'로 시작하는 문서")
  })

  it('폴더 묶음만 있으면 갈래를 고를 문서라고 세지 않는다', async () => {
    const sample = sampleDocs()
    sample.docs = sample.docs.filter((doc) => doc.group === undefined || doc.group === 'folder:ab12')
    open(HERE, fakeDocsServer({}, sample))
    await groups()
    expect(page.getByTestId('docs-groups')).toHaveTextContent(T.groups.titleFolders('2'))
    expect(page.getByTestId('docs-rest')).toHaveTextContent(T.rest.line('3', '2'))
  })
})

describe('때마다', () => {
  it('늘 그 밖의 문서인 것에는 갈래 없음을 고르게 하지 않는다', async () => {
    open()
    await page.findAllByTestId('docs-row')
    await page.findByTestId('docs-nav')
    const options = (id: string) => within(docRow(id)).getAllByRole('option').map((option) => option.textContent)
    expect(options('d_lic')).not.toContain(T.none)
    expect(options('d_x1')).toContain(T.none)
  })

  it('고친 날이 나중에 채워지면 화면을 다시 열지 않아도 보인다', async () => {
    const fake = fakeDocsServer()
    fake.state.over = { dating: true }
    open(HERE, fake)
    await page.findAllByTestId('docs-row')
    await page.findByTestId('docs-nav')
    expect(docRow('d_f1')).not.toHaveTextContent('12월 20일')
    fake.state.docs = fake.state.docs.map((doc) => ({ ...doc, changedAt: '2026-12-20T03:00:00.000Z' }))
    fake.state.over = { dating: false }
    await waitFor(() => expect(docRow('d_f1')).toHaveTextContent('12월 20일'), { timeout: 4_500 })
    // 다 받았으면 더 묻지 않는다.
    const asked = fake.calls.length
    await new Promise((resolve) => setTimeout(resolve, 3_300))
    expect(fake.calls).toHaveLength(asked)
  })

  it('문서 0에 읽을 것이 남았으면 문서가 없다고 하지 않는다', async () => {
    const fake = fakeDocsServer({}, { docs: [], groups: [] })
    fake.state.over = { reading: 3 }
    open(HERE, fake)
    expect(await page.findByTestId('docs-reading')).toHaveTextContent(T.reading('3'))
    await waitFor(() => expect(fake.calls.some((call) => call.path.endsWith('/docs/list'))).toBe(true))
    await act(async () => {})
    expect(page.getByTestId('docs-table')).not.toHaveTextContent('불러오는 중')
    expect(page.queryByText(T.empty)).toBeNull()
  })

  it('문서가 없으면 폴더 더하기만 보인다', async () => {
    open(HERE, fakeDocsServer({}, { docs: [], groups: [] }))
    const box = await page.findByTestId('docs-empty')
    expect(within(box).getByRole('link', { name: T.addFolder })).toHaveAttribute('href', `/organize/projects/${OTHER_PROJECT}/items?add=folder`)
    expect(page.queryByTestId('docs-nav')).toBeNull()
    expect(page.queryByTestId('docs-table')).toBeNull()
  })

  it('읽는 중이면 남은 수를 적고 알 수 없다고 하지 않는다. 멈췄으면 이어서 읽는다', async () => {
    const fake = fakeDocsServer()
    fake.state.over = { reading: 120, stalled: true }
    open(HERE, fake)
    const box = await page.findByTestId('docs-reading')
    expect(box).toHaveTextContent(T.stalled('120'))
    expect(page.queryByTestId('docs-rest')).toBeNull()
    fireEvent.click(button(box, T.resume))
    await waitFor(() => expect(box).toHaveTextContent(T.reading('120')))
    expect(within(box).queryByRole('button')).toBeNull()
    expect(sent(fake, '/docs/sync')).toEqual([{}])
  })

  it('고른 갈래가 비었으면 모든 문서로 가는 길을 보인다', async () => {
    open(`${HERE}?kind=domain`)
    const box = await page.findByTestId('docs-table-empty')
    expect(box).toHaveTextContent('업무 · 도메인으로 나눈 문서가 없습니다')
    expect(within(box).getByRole('link', { name: T.table.toAll })).toHaveAttribute('href', HERE)
    expect(page.queryByTestId('docs-group')).toBeNull()
  })

  it('왼쪽과 표는 따로 실패하고, 다시 시도할 수 있다', async () => {
    const fake = fakeDocsServer()
    fake.state.fail = (path) => (path.endsWith('/docs') ? { status: 503, message: '수를 읽지 못했습니다' } : null)
    const first = open(HERE, fake)
    expect(await page.findByText('수를 읽지 못했습니다')).toBeInTheDocument()
    expect(await page.findAllByTestId('docs-row')).toHaveLength(11)
    expect(page.queryByTestId('docs-nav')).toBeNull()
    fake.state.fail = () => null
    fireEvent.click(page.getByRole('button', { name: T.retry }))
    expect(await page.findByTestId('docs-nav')).toBeInTheDocument()
    first.unmount()
    fake.state.fail = (path) => (path.includes('/docs/list') ? { status: 503, message: '문서를 읽지 못했습니다' } : null)
    open(HERE, fake)
    expect(await page.findByText('문서를 읽지 못했습니다')).toBeInTheDocument()
    expect(page.getByTestId('docs-nav')).toBeInTheDocument()
    expect(page.queryByTestId('docs-table-empty')).toBeNull()
  })
})

describe('내 Claude에 묻기', () => {
  const answer = (subject: string, kinds: { itemId: string; kind: 'domain' | null }[]): LlmResult => ({
    id: `llm_${subject}`,
    kind: 'doc-kind',
    subject,
    suggestion: { action: null, name: null, categoryId: null, description: null, summary: null, sentence: null, docKinds: kinds, reason: '이름' },
    confidence: 'medium',
    decidedBy: 'llm',
    provider: 'anthropic',
    model: 'claude-opus-5-6',
    inputTokens: 1,
    outputTokens: 1,
    at: '2026-12-27T03:00:00.000Z',
    stale: false,
  })

  it('연결이 없으면 단추도 안내도 없다', async () => {
    open()
    await page.findByTestId('docs-rest')
    await act(async () => {})
    expect(page.queryByTestId('docs-ask')).toBeNull()
    expect(page.queryByTestId('llm-need')).toBeNull()
  })

  it('승인해야 보내고, 대상을 하나씩 차례로 보내며, 제안의 수를 알린다', async () => {
    const fake = fakeDocsServer()
    fake.state.llm.connected = true
    fake.state.over = { rest: { count: 90, askable: 90, subjects: [{ subject: 's1', items: 40 }, { subject: 's2', items: 5 }] } }
    fake.state.llm.answer = (subject) => ({ results: [answer(subject, [{ itemId: 'd_x1', kind: 'domain' }, { itemId: 'd_o1', kind: null }])] })
    open(HERE, fake)
    const ask = await page.findByTestId('docs-ask-go')
    expect(ask).toHaveTextContent(T.rest.ask('내 Claude', '45'))
    expect(page.getByTestId('docs-ask')).toHaveTextContent(T.rest.cut('45'))
    fireEvent.click(ask)
    const box = await page.findByTestId('llm-approve')
    expect(box).toHaveTextContent('문서 45개를 2번에 나누어 보냅니다')
    expect(within(box).getByTestId('llm-parts')).toHaveTextContent('정리.docx')
    expect(document.activeElement).toBe(box)
    expect(sent(fake, '/llm/run')).toHaveLength(0)
    fireEvent.click(within(box).getByTestId('llm-send'))
    expect(await page.findByTestId('docs-ask-done')).toHaveTextContent(T.rest.got('2', '43'))
    expect(sent(fake, '/llm/run')).toEqual(['s1', 's2'].map((subject) => ({ kind: 'doc-kind', subjects: [subject], approved: true, remember: false })))
    // 제안만으로는 갈래가 바뀌지 않는다.
    expect(sent(fake, '/docs/kind')).toHaveLength(0)
  })

  it('제안 묶음이 접힌 자리에 들어가면 표를 펼쳐 보인다', async () => {
    const sample = sampleDocs()
    const base = sample.groups[0]!
    sample.groups = Array.from({ length: 6 }, (_, index) => ({ ...base, key: `g:${index}` }))
    sample.docs = [...sample.groups.map((one, index) => ({ id: `d_${index}`, name: `절차-${index}.md`, group: one.key })), { id: 'd_x1', name: '정리.docx' }]
    const fake = fakeDocsServer({}, sample)
    fake.state.llm.connected = true
    fake.state.llm.standing = true
    fake.state.llm.answer = (subject) => {
      fake.state.groups = [...fake.state.groups, { ...base, key: 'llm:domain', source: 'llm', kind: 'domain', clue: 'llm', confidence: 'ask', words: [] }]
      fake.state.docs = fake.state.docs.map((doc) => (doc.id === 'd_x1' ? { ...doc, group: 'llm:domain' } : doc))
      return { results: [answer(subject, [{ itemId: 'd_x1', kind: 'domain' }])] }
    }
    open(HERE, fake)
    expect(await groups()).toHaveLength(5)
    fireEvent.click(await page.findByTestId('docs-ask-go'))
    await page.findByTestId('docs-ask-done')
    expect(groupRow('llm:domain')).toHaveTextContent('업무 · 도메인으로 보이는 문서')
  })

  it('[그만]을 누르면 다음 것을 보내지 않고, 하나가 실패해도 거듭 보내지 않는다', async () => {
    const fake = fakeDocsServer()
    fake.state.llm.connected = true
    fake.state.llm.standing = true
    fake.state.over = { rest: { count: 80, askable: 80, subjects: [{ subject: 's1', items: 40 }, { subject: 's2', items: 40 }] } }
    fake.state.llm.answer = (subject) => {
      fireEvent.click(page.getByRole('button', { name: T.rest.stop }))
      return { results: [answer(subject, [{ itemId: 'd_x1', kind: 'domain' }])] }
    }
    open(HERE, fake)
    fireEvent.click(await page.findByTestId('docs-ask-go'))
    await page.findByTestId('docs-ask-done')
    expect(sent(fake, '/llm/run')).toHaveLength(1)
    fake.state.llm.answer = (subject) => ({ failed: [{ subject, title: '', reason: '요금이 모자랍니다.' }] })
    fireEvent.click(page.getByTestId('docs-ask-go'))
    await waitFor(() => expect(page.getByTestId('docs-ask-done')).toHaveTextContent('요금이 모자랍니다.'))
    expect(sent(fake, '/llm/run')).toHaveLength(2)
  })
})
