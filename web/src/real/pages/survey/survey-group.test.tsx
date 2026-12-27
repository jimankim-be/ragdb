import { act, cleanup, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_REPOS_PER_RECEIVE, type SurveyState } from '../../api/survey'
import { MULTI } from '../../guide/text'
import { fail, renderRealApp } from '../../test/render'
import { bundlesWith } from '../../test/survey-fixtures'
import {
  SMALL,
  WALK_ID,
  doneAt,
  failedAt,
  fakeWalk,
  handOver,
  placeOf,
  receivedOne,
  runningAt,
  seedWalk,
  type FakeWalk,
  type WalkKey,
} from '../../test/walk-fixtures'
import { clearWalk, markRowSent, openCountOf, readWalk, setRowClosed, setRowSurvey } from './walk-memory'

const A = WALK_ID.downloads
const B = WALK_ID['desktop-onedrive']
const C = WALK_ID.src_01example

function open(fake: FakeWalk) {
  return renderRealApp('/ingest/surveys', fake.handlers)
}

const view = () => page.getByTestId('real-survey-group')
const rowOf = (key: WalkKey) => page.getAllByTestId('group-row').find((row) => row.getAttribute('data-place-key') === key)!
const stateOf = (key: WalkKey) => rowOf(key).getAttribute('data-state')
const phase = () => view().getAttribute('data-phase')
const numbers = (element: HTMLElement, names: string[]) => names.map((name) => Number(element.getAttribute(`data-${name}`)))
const startedPaths = (fake: FakeWalk) => fake.starts.map((body) => body.path)

/** 두 곳을 다 살펴본 묶음: 다운로드 31 = 9 + 22, 바탕 화면 12 = 4 + 8 */
function twoDone() {
  const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL) })
  seedWalk([
    ['downloads', A],
    ['desktop-onedrive', B],
  ])
  return fake
}

/** 손으로 풀어 주는 답 */
function gate() {
  let release: (response: Response) => void = () => undefined
  const wait = new Promise<Response>((resolve) => {
    release = resolve
  })
  return { wait, release }
}

beforeEach(() => clearWalk())

describe('여러 곳 살펴보기 — 묶음이 없을 때', () => {
  it('서버에 묻지 않고 넣기로 가는 길만 보인다', async () => {
    const fake = fakeWalk()
    open(fake)
    const empty = await page.findByTestId('group-empty')
    expect(empty).toHaveTextContent(MULTI.empty)
    expect(empty).not.toHaveTextContent(MULTI.allGone)
    expect(within(empty).getByRole('link', { name: MULTI.emptyAction })).toHaveAttribute('href', '/ingest/drop')
    expect(phase()).toBe('empty')
    expect(fake.starts).toHaveLength(0)
    expect(fake.gets).toHaveLength(0)
  })
})

describe('여러 곳 살펴보기 — 걸음 ② 살펴보는 중', () => {
  it('세 곳: 한 번에 2곳만 시작하고, 한 곳이 끝나면 기다리던 곳을 시작한다. 시작 요청은 곳마다 한 번', async () => {
    const fake = fakeWalk()
    seedWalk([
      ['downloads', null],
      ['desktop-onedrive', null],
      ['src_01example', null],
    ])
    const { router } = open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('running'))
    expect(stateOf('downloads')).toBe('running')
    expect(stateOf('src_01example')).toBe('queued')
    expect(rowOf('src_01example')).toHaveTextContent(MULTI.rowQueued)
    expect(startedPaths(fake)).toEqual([placeOf('downloads').path, placeOf('desktop-onedrive').path])
    expect(phase()).toBe('looking')
    const progress = page.getByTestId('group-progress')
    expect(numbers(progress, ['done', 'total'])).toEqual([0, 3])
    expect(view()).toHaveTextContent(MULTI.lookReadOnly)
    expect(view()).toHaveTextContent(MULTI.lookLeave)
    // 주소에는 경로도 살펴보기 번호도 없다.
    expect(router.state.location.pathname + router.state.location.search).toBe('/ingest/surveys')

    // 잠깐 기다려도 셋째는 시작되지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(fake.starts).toHaveLength(2)

    fake.states[A] = doneAt('downloads')
    await waitFor(() => expect(stateOf('src_01example')).toBe('running'))
    expect(startedPaths(fake)).toEqual([placeOf('downloads').path, placeOf('desktop-onedrive').path, placeOf('src_01example').path])
    expect(numbers(page.getByTestId('group-progress'), ['done', 'total'])).toEqual([1, 3])
    // 끝난 줄은 줄 차례를 바꾸지 않고 그 자리에서 셈을 보인다.
    expect(page.getAllByTestId('group-row').map((row) => row.getAttribute('data-place-key'))).toEqual(['downloads', 'desktop-onedrive', 'src_01example'])
    expect(within(rowOf('downloads')).getByTestId('group-row-sum')).toHaveTextContent('31개 — 받을 만한 것 9 · 두는 것 22')
    // 기억에는 번호만 적힌다.
    expect(readWalk()!.rows.map((row) => row.surveyId)).toEqual([A, B, C])
  })

  it('시작이 409 면 실패가 아니라 기다림이고, 자리가 나면 저절로 시작한다', async () => {
    const fake = fakeWalk()
    let blocked = true
    fake.onStart = () => (blocked ? fail(409, '살펴보기는 한 번에 2개까지 돌릴 수 있습니다') : null)
    seedWalk([['downloads', null]])
    open(fake)
    await waitFor(() => expect(stateOf('downloads')).toBe('blocked'))
    const row = rowOf('downloads')
    expect(row).toHaveTextContent(MULTI.rowBlocked)
    expect(within(row).queryByRole('alert')).not.toBeInTheDocument()
    expect(row).not.toHaveTextContent('2개까지')
    expect(phase()).toBe('looking')
    blocked = false
    await waitFor(() => expect(stateOf('downloads')).toBe('running'))
  })

  it('시작하지 못한 곳(409 가 아닌 오류)은 까닭과 [다시]를 보이고, 다음 곳은 그대로 시작한다', async () => {
    const fake = fakeWalk()
    let broken = true
    fake.onStart = (key) => (key === 'downloads' && broken ? fail(400, '읽을 수 없는 폴더입니다') : null)
    seedWalk([
      ['downloads', null],
      ['desktop-onedrive', null],
    ])
    open(fake)
    await waitFor(() => expect(stateOf('downloads')).toBe('start-failed'))
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('running'))
    const row = rowOf('downloads')
    expect(row).toHaveTextContent(MULTI.rowStartFailed)
    expect(within(row).getByRole('alert')).toHaveTextContent('읽을 수 없는 폴더입니다')
    // 저절로 다시 보내지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(startedPaths(fake).filter((path) => path === placeOf('downloads').path)).toHaveLength(1)
    broken = false
    fireEvent.click(within(row).getByTestId('group-row-again'))
    await waitFor(() => expect(stateOf('downloads')).toBe('running'))
  })

  it('도는 줄은 지금까지 센 수를 보이고, [그만 살펴보기]는 그 곳만 멈춘다', async () => {
    const fake = fakeWalk({ [A]: runningAt('downloads', { files: 6120, folders: 212, step: 'walking' }), [B]: doneAt('desktop-onedrive', SMALL) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    const count = await page.findByTestId('group-row-count')
    expect(numbers(count, ['value', 'folders'])).toEqual([6120, 212])
    expect(count).toHaveTextContent('폴더를 훑는 중 · 지금까지 파일 6,120 · 폴더 212')
    expect(within(rowOf('downloads')).queryByTestId('group-row-remove')).not.toBeInTheDocument()
    fireEvent.click(within(rowOf('downloads')).getByTestId('group-row-cancel'))
    await waitFor(() => expect(stateOf('downloads')).toBe('canceled'))
    expect(fake.cancels).toEqual([A])
    expect(rowOf('downloads')).toHaveTextContent(MULTI.rowCanceled)
    // 나머지 한 곳은 끝났으므로 받을 것을 정하는 모습이 된다.
    expect(phase()).toBe('pick')
    expect(page.getByTestId('group-lead')).toHaveTextContent(`${MULTI.pickLead('1')} ${MULTI.pickFailed('1')}`)
    expect(fake.starts).toHaveLength(0)
  })

  it('막 시작해 아직 센 것이 없는 줄은 "파일 0 · 폴더 0" 대신 세기 시작하는 중이라고 적는다', async () => {
    const fake = fakeWalk({ [A]: runningAt('downloads', { files: 0, folders: 0, step: 'walking' }) })
    seedWalk([['downloads', A]])
    open(fake)
    const count = await page.findByTestId('group-row-count')
    expect(numbers(count, ['value', 'folders'])).toEqual([0, 0])
    expect(count).toHaveTextContent(/^폴더를 훑는 중 · 세기 시작하는 중$/)
    expect(count).not.toHaveTextContent('파일 0')
    // 하나라도 세면 수로 바뀐다(폴더만 센 때에도).
    fake.states[A] = runningAt('downloads', { files: 0, folders: 1, step: 'walking' })
    await waitFor(() => expect(page.getByTestId('group-row-count')).toHaveTextContent('폴더를 훑는 중 · 지금까지 파일 0 · 폴더 1'))
  })

  it('제목: 곳이 하나면 "살펴보기", 둘 이상이면 "여러 곳 살펴보기"', async () => {
    const one = fakeWalk({ [A]: doneAt('downloads') })
    seedWalk([['downloads', A]])
    open(one)
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(page.getByTestId('group-title')).toHaveTextContent(/^살펴보기$/)
    expect(page.getByRole('heading', { level: 1 })).toHaveTextContent(/^살펴보기$/)
    expect(view()).not.toHaveTextContent('여러 곳 살펴보기')
    cleanup()

    open(twoDone())
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(page.getByTestId('group-title')).toHaveTextContent(/^여러 곳 살펴보기$/)
  })

  it('한 곳이 실패해도 나머지는 끝까지 가고, [다시]는 그 곳만 새로 살펴본다(다른 줄의 체크는 그대로)', async () => {
    const fake = fakeWalk({ [A]: runningAt('downloads'), [B]: failedAt('desktop-onedrive', '폴더를 읽을 권한이 없습니다') })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('failed'))
    const failed = rowOf('desktop-onedrive')
    expect(failed).toHaveTextContent(MULTI.rowFailed)
    expect(within(failed).getByTestId('group-row-error')).toHaveTextContent('폴더를 읽을 권한이 없습니다')
    expect(phase()).toBe('looking')

    fake.states[A] = doneAt('downloads')
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(page.getByTestId('group-announce')).toHaveTextContent(MULTI.lookDone)
    fireEvent.click(within(rowOf('downloads')).getByTestId('group-row-check'))
    expect(readWalk()!.rows[0]!.on).toBe(false)

    fake.nextId['desktop-onedrive'] = 'svy_22example'
    fireEvent.click(within(rowOf('desktop-onedrive')).getByTestId('group-row-again'))
    await waitFor(() => expect(rowOf('desktop-onedrive')).toHaveAttribute('data-survey-id', 'svy_22example'))
    expect(startedPaths(fake)).toEqual([placeOf('desktop-onedrive').path])
    expect(phase()).toBe('looking')
    expect(readWalk()!.rows[0]).toMatchObject({ surveyId: A, on: false })
  })

  it('결과가 없어진 줄(404)은 저절로 다시 살펴보지 않고 [다시 살펴보기] · [빼기]를 보인다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads') })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('gone'))
    const gone = rowOf('desktop-onedrive')
    expect(gone).toHaveTextContent(MULTI.rowGone)
    expect(within(gone).getByTestId('group-row-again')).toHaveTextContent(MULTI.againGone)
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(fake.starts).toHaveLength(0)
    fireEvent.click(within(gone).getByTestId('group-row-remove'))
    await waitFor(() => expect(page.getAllByTestId('group-row')).toHaveLength(1))
    expect(readWalk()!.rows.map((row) => row.key)).toEqual(['downloads'])
  })

  it('모든 줄의 결과가 없어졌으면 묶음을 지우고 그렇게 말한다', async () => {
    const fake = fakeWalk()
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    const empty = await page.findByTestId('group-empty')
    expect(empty).toHaveTextContent(MULTI.allGone)
    expect(readWalk()).toBeNull()
    expect(fake.starts).toHaveLength(0)
  })

  it('모두 실패했으면 받기 상자 없이 다시 하는 길만 보인다', async () => {
    const fake = fakeWalk({ [A]: failedAt('downloads', null) })
    seedWalk([['downloads', A]])
    open(fake)
    await waitFor(() => expect(phase()).toBe('none'))
    expect(page.getByTestId('group-row-error')).toHaveTextContent(MULTI.rowFailedUnknown)
    expect(page.getByTestId('group-none')).toHaveTextContent(MULTI.noneDone)
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    // 줄마다 [빼기]를 누르지 않아도 목록을 한 번에 치울 수 있다.
    fireEvent.click(page.getByTestId('group-none-close'))
    await waitFor(() => expect(readWalk()).toBeNull())
    await page.findByTestId('real-places')
  })

  it('다 살펴본 뒤에는 다시 묻지 않는다', async () => {
    const fake = fakeWalk({ [A]: runningAt('downloads') })
    seedWalk([['downloads', A]])
    open(fake)
    await waitFor(() => expect(stateOf('downloads')).toBe('running'))
    fake.states[A] = doneAt('downloads')
    await waitFor(() => expect(phase()).toBe('pick'))
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    const before = fake.gets.length
    // 다시 묻는 간격(40ms)의 여러 배를 기다려도 조회가 늘지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(fake.gets).toHaveLength(before)
    expect(fake.starts).toHaveLength(0)
  })

  it('이미 받기로 넘긴 것이 있는 끝난 줄은 살펴보는 동안에도 넘긴 수를 적어 더해서 맞는다', async () => {
    const fake = fakeWalk({
      [A]: doneAt('downloads', {
        bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }),
        picked: { count: 3, bytes: 30000, repos: 0 },
        left: { count: 25, bytes: 1 },
      }),
      [B]: runningAt('desktop-onedrive'),
    })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    const sum = await page.findByTestId('group-row-sum')
    expect(phase()).toBe('looking')
    const [total, handed, pick, leave] = numbers(sum, ['total', 'handed', 'pick', 'leave'])
    expect([total, handed, pick, leave]).toEqual([31, 6, 3, 22])
    expect(total).toBe(handed! + pick! + leave!)
    expect(sum).toHaveTextContent(/^31개 — 받기로 넘긴 것 6 · 받을 만한 것 3 · 두는 것 22$/)
  })

  it('시작 요청의 답이 화면을 떠난 뒤에 와도 번호를 적는다. 다만 돌아온 화면이 이미 적은 번호는 덮어쓰지 않는다', async () => {
    // 떠난 사이에 온 답: 줄이 비어 있으므로 적는다.
    const fake = fakeWalk()
    const first = gate()
    fake.onStart = (_key, nth) => (nth === 1 ? first.wait : null)
    seedWalk([['downloads', null]])
    open(fake)
    await waitFor(() => expect(fake.starts).toHaveLength(1))
    cleanup()
    const early = runningAt('downloads', {}, 'svy_first')
    fake.states.svy_first = early
    first.release(HttpResponse.json(early))
    await waitFor(() => expect(readWalk()!.rows[0]!.surveyId).toBe('svy_first'))

    // 떠났다 바로 돌아와 새 답을 먼저 적은 뒤에 온 늦은 답: 덮어쓰지 않는다.
    clearWalk()
    const again = fakeWalk()
    const slow = gate()
    again.onStart = (_key, nth) => (nth === 1 ? slow.wait : null)
    again.nextId.downloads = 'svy_second'
    seedWalk([['downloads', null]])
    open(again)
    await waitFor(() => expect(again.starts).toHaveLength(1))
    cleanup()
    open(again)
    await waitFor(() => expect(readWalk()!.rows[0]!.surveyId).toBe('svy_second'))
    expect(again.starts).toHaveLength(2)
    const late = runningAt('downloads', {}, 'svy_late')
    again.states.svy_late = late
    slow.release(HttpResponse.json(late))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(readWalk()!.rows[0]!.surveyId).toBe('svy_second')
    expect(rowOf('downloads')).toHaveAttribute('data-survey-id', 'svy_second')
  })

  it('떠났다 돌아와도 이어 보인다: 번호가 있는 줄에는 조회만 가고 시작 요청은 가지 않는다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: runningAt('desktop-onedrive') })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('running'))
    cleanup()
    const before = fake.gets.length
    open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('running'))
    expect(stateOf('downloads')).toBe('done')
    expect(fake.gets.length).toBeGreaterThan(before)
    expect(fake.starts).toHaveLength(0)
  })

  it('곳 목록에서 사라진 곳은 시작하지 않고 다시 고르라고 한다', async () => {
    const fake = fakeWalk()
    clearWalk()
    window.localStorage.setItem(
      'ragdb.real.walk',
      JSON.stringify({ v: 1, at: Date.now(), rows: [{ key: 'gone-place', surveyId: null, on: true, sent: false }] }),
    )
    open(fake)
    const row = await page.findByTestId('group-row')
    await waitFor(() => expect(row).toHaveAttribute('data-state', 'lost'))
    expect(row).toHaveTextContent(MULTI.nameUnknown)
    expect(row).toHaveTextContent(MULTI.rowLost)
    expect(fake.starts).toHaveLength(0)
  })
})

describe('여러 곳 살펴보기 — 걸음 ③ 받을 것 정하기', () => {
  it('곳마다 한 줄, 합계 한 줄, 단추 하나 — 수는 더해서 맞는다', async () => {
    const fake = twoDone()
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(page.getByTestId('group-lead')).toHaveTextContent(MULTI.pickLead('2'))

    const sums = page.getAllByTestId('group-row-sum')
    expect(sums[0]).toHaveTextContent('31개 가운데 9개를 받습니다 · 두는 것 22')
    expect(sums[1]).toHaveTextContent('12개 가운데 4개를 받습니다 · 두는 것 8')
    for (const sum of sums) {
      const [total, handed, pick, leave] = numbers(sum, ['total', 'handed', 'pick', 'leave'])
      expect(total).toBe(handed! + pick! + leave!)
    }
    for (const check of page.getAllByTestId('group-row-check')) expect(check).toBeChecked()

    const sum = await page.findByTestId('group-sum')
    expect(numbers(sum, ['places', 'pick', 'leave', 'total'])).toEqual([2, 13, 30, 43])
    expect(sum).toHaveTextContent('2곳에서 13개를 받으려고 합니다 · 두는 것 30')
    const button = page.getByTestId('group-receive')
    await waitFor(() => expect(button).toBeEnabled())
    expect(button).toHaveTextContent('13개 받기 →')
    expect(button).toHaveAttribute('data-count', '13')
    expect(page.queryByTestId('group-receive-why')).not.toBeInTheDocument()

    // 세 가지 안심과 보관 방식 한 줄
    expect(within(page.getByTestId('group-assure')).getAllByRole('listitem').map((line) => line.textContent)).toEqual([
      '받지 않은 것은 「둔 것」에 남습니다.',
      '받은 뒤에도 묶음째 되돌릴 수 있습니다.',
      '원래 파일은 건드리지 않습니다.',
    ])
    expect(page.getByTestId('group-receive-bar')).toHaveTextContent(MULTI.storageNote)
    expect(within(rowOf('downloads')).getByTestId('group-row-open')).toHaveAttribute('href', `/ingest/surveys/${A}`)
    // 살펴보기만으로는 아무것도 보내지 않는다.
    expect(fake.starts).toHaveLength(0)
    expect(fake.receives).toHaveLength(0)
  })

  it('받으려는 것에 저장소가 들었으면 그 줄과 합계에 적는다(단추의 수와 받은 뒤의 수가 달라지는 까닭)', async () => {
    const fake = twoDone()
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    // 다운로드에는 저장소 2개가 들었고, 바탕 화면에는 없다.
    const first = within(rowOf('downloads')).getByTestId('group-row-sum')
    expect(first).toHaveAttribute('data-repos', '2')
    expect(first).toHaveTextContent('31개 가운데 9개를 받습니다 · 두는 것 22 · 저장소 2개 포함')
    expect(within(rowOf('desktop-onedrive')).queryByTestId('group-row-repos')).not.toBeInTheDocument()
    const note = page.getByTestId('group-sum-repos')
    expect(note).toHaveAttribute('data-value', '2')
    expect(note).toHaveTextContent(MULTI.sumRepos('2'))
    expect(note).toHaveTextContent('받으면 안의 파일 수만큼 받아집니다')
    // 저장소가 든 곳의 체크를 끄면 합계의 표시도 없어진다.
    fireEvent.click(within(rowOf('downloads')).getByTestId('group-row-check'))
    await waitFor(() => expect(page.queryByTestId('group-sum-repos')).not.toBeInTheDocument())
    expect(page.getByTestId('group-receive')).toHaveTextContent('4개 받기 →')
  })

  it('한 곳의 체크를 끄면 합계와 단추가 그 줄만큼 줄고, 기억에 남는다', async () => {
    const fake = twoDone()
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    fireEvent.click(within(rowOf('desktop-onedrive')).getByTestId('group-row-check'))
    const sum = page.getByTestId('group-sum')
    await waitFor(() => expect(numbers(sum, ['places', 'pick', 'leave', 'total'])).toEqual([1, 9, 22, 31]))
    expect(sum).toHaveTextContent('나머지 1곳은 받지 않습니다')
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('9개 받기 →')
    expect(readWalk()!.rows.map((row) => row.on)).toEqual([true, false])
  })

  it('받을 만한 것이 없는 곳은 체크할 수 없고, 그 곳뿐이면 단추가 꺼지고 까닭을 적는다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([['downloads', A]])
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    const check = page.getByTestId('group-row-check')
    expect(check).not.toBeChecked()
    expect(check).toBeDisabled()
    expect(page.getByTestId('group-row-sum')).toHaveTextContent('31개 가운데 받을 만한 것이 없습니다 · 두는 것 31')
    expect(page.getByTestId('group-receive')).toBeDisabled()
    expect(page.getByTestId('group-receive-why')).toHaveTextContent(MULTI.receiveWhy)
    expect(page.queryByTestId('group-estimate')).not.toBeInTheDocument()
    expect(fake.estimateAsked).toHaveLength(0)
    expect(page.getByTestId('group-finish')).toBeEnabled()
    expect(page.getByTestId('group-row-expand')).toBeEnabled()
  })

  it('아무 곳도 받기를 보내지 않았고 모든 곳에 받을 것이 없으면 받을 것 정하기에 머문다(마무리 표시도 하지 않는다)', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads', { picked: { count: 0, bytes: 0, repos: 0 } }), [B]: doneAt('desktop-onedrive', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(page.getByTestId('group-lead')).toHaveTextContent(MULTI.pickLead('2'))
    expect(page.getByTestId('group-receive')).toBeDisabled()
    expect(page.getByTestId('group-receive')).toHaveTextContent('0개 받기 →')
    expect(page.getByTestId('group-receive-why')).toHaveTextContent(MULTI.receiveWhy)
    expect(page.queryByTestId('group-close')).not.toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(readWalk()!.rows.some((row) => row.closed === true)).toBe(false)
    expect(openCountOf(readWalk())).toBe(2)
  })

  it('이미 넘긴 것 · 이미 받은 것이 있는 곳도 줄의 수가 맞는다', async () => {
    const fake = fakeWalk({
      [A]: doneAt('downloads', {
        bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }),
        picked: { count: 3, bytes: 30000, repos: 2 },
        left: { count: 25, bytes: 1 },
        already: 4,
      }),
    })
    seedWalk([['downloads', A]])
    open(fake)
    const sum = await page.findByTestId('group-row-sum')
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(numbers(sum, ['total', 'handed', 'pick', 'leave'])).toEqual([31, 6, 3, 22])
    expect(sum).toHaveTextContent('31개 가운데 6개는 받기로 넘겼고 3개를 더 받습니다 · 두는 것 22 (이 곳에서 이미 받은 것 4 포함)')
  })

  it('이미 받기로 넘긴 것이 있고 더 받을 것이 없는 줄도 글의 수가 더해서 맞는다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads') })
    // 이 곳만 따로 열어 받고 돌아온 모습: 묶음에는 보냈다고 적히지 않았고, 서버에는 넘긴 것만 있다.
    handOver(fake, A, receivedOne(A, 1, 9))
    seedWalk([['downloads', A]])
    open(fake)
    const sum = await page.findByTestId('group-row-sum')
    await waitFor(() => expect(phase()).toBe('pick'))
    const [total, handed, pick, leave] = numbers(sum, ['total', 'handed', 'pick', 'leave'])
    expect([total, handed, pick, leave]).toEqual([31, 9, 0, 22])
    expect(total).toBe(handed! + pick! + leave!)
    expect(sum).toHaveTextContent(/^31개 가운데 9개는 받기로 넘겼고 더 받을 것이 없습니다 · 두는 것 22$/)
    expect(page.getByTestId('group-row-check')).toBeDisabled()
  })

  it('줄마다 되풀이되는 단추의 이름에는 곳이 붙고, 곳 이름을 눌러도 체크된다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: failedAt('desktop-onedrive', '읽지 못했습니다') })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    const done = rowOf('downloads')
    const failed = rowOf('desktop-onedrive')
    const name = placeOf('downloads').label
    const other = placeOf('desktop-onedrive').label
    expect(within(done).getByTestId('group-row-expand')).toHaveAccessibleName(`${name} — ${MULTI.expand}`)
    expect(within(done).getByTestId('group-row-open')).toHaveAccessibleName(`${name} — ${MULTI.openAlone}`)
    expect(within(failed).getByTestId('group-row-again')).toHaveAccessibleName(`${other} — ${MULTI.again}`)
    expect(within(failed).getByTestId('group-row-remove')).toHaveAccessibleName(`${other} — ${MULTI.remove}`)
    // 눈에 보이는 글자는 그대로다.
    expect(within(failed).getByTestId('group-row-again')).toHaveTextContent(/^다시$/)
    // 펼친 한 장을 단추가 가리킨다.
    const expand = within(done).getByTestId('group-row-expand')
    expect(expand).not.toHaveAttribute('aria-controls')
    fireEvent.click(expand)
    const detail = await within(done).findByTestId('group-row-detail')
    expect(expand).toHaveAttribute('aria-controls', detail.id)
    expect(expand).toHaveAccessibleName(`${name} — ${MULTI.fold}`)
    // 곳 이름을 누르면 체크가 꺼진다.
    const check = within(done).getByTestId('group-row-check')
    expect(check).toBeChecked()
    fireEvent.click(within(done).getByText(name, { selector: 'label span' }))
    await waitFor(() => expect(check).not.toBeChecked())
    // 좁은 창에서 글이 통째로 다음 줄로 내려가게 글 칸에 바닥 너비가 있다(실제 너비는 이 시험이 재지 못한다).
    expect(within(done).getByTestId('group-row-text').className).toContain('min-w-[min(16rem,100%)]')
  })

  it('[직접 고르기 ▸]는 그 줄 안에 무더기 한 장을 펼치고, 고친 수는 그 줄과 합계에만 따라 든다', async () => {
    const fake = twoDone()
    fake.onSelect = (state: SurveyState) => ({
      ...state,
      result: { ...state.result!, bundles: bundlesWith('mail-export', { picked: false, pickedCount: 0 }), picked: { count: 8, bytes: 412000, repos: 2 } },
    })
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    const row = rowOf('downloads')
    expect(within(row).queryByTestId('group-row-detail')).not.toBeInTheDocument()
    const expand = within(row).getByTestId('group-row-expand')
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(expand)
    expect(expand).toHaveAttribute('aria-expanded', 'true')
    expect(expand).toHaveTextContent(MULTI.fold)
    const detail = within(row).getByTestId('group-row-detail')
    expect(within(detail).getByTestId('survey-bundles')).toBeInTheDocument()
    // 펼친 한 장의 합계 줄과 곳의 한 줄은 같은 수다.
    expect(within(detail).getByTestId('survey-sum')).toHaveAttribute('data-leave', '22')

    const mail = within(detail).getAllByTestId('bundle-row').find((line) => line.getAttribute('data-bundle') === 'mail-export')!
    fireEvent.click(within(mail).getByTestId('bundle-check'))
    await waitFor(() => expect(numbers(within(row).getByTestId('group-row-sum'), ['total', 'pick', 'leave'])).toEqual([31, 8, 23]))
    expect(fake.selections).toEqual([{ surveyId: A, body: { bundles: { 'mail-export': false } } }])
    expect(numbers(within(rowOf('desktop-onedrive')).getByTestId('group-row-sum'), ['total', 'pick', 'leave'])).toEqual([12, 4, 8])
    await waitFor(() => expect(numbers(page.getByTestId('group-sum'), ['places', 'pick', 'leave', 'total'])).toEqual([2, 12, 31, 43]))
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('12개 받기 →')
    expect(within(detail).getByTestId('survey-sum')).toHaveAttribute('data-leave', '23')
  })

  it('저장소가 한 번에 시작하는 수를 넘는 곳은 미리 알리고, 수는 서버가 준 그대로 둔다', async () => {
    const repos = MAX_REPOS_PER_RECEIVE + 1
    const fake = fakeWalk({ [A]: doneAt('downloads', { total: { count: 40, bytes: 1, oldest: null }, picked: { count: 27, bytes: 1, repos } }) })
    seedWalk([['downloads', A]])
    open(fake)
    const limit = await page.findByTestId('group-row-repo-limit')
    expect(limit).toHaveAttribute('data-value', String(repos))
    expect(limit).toHaveTextContent('저장소 21개 가운데 20개까지만 한 번에 시작합니다.')
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('27개 받기 →')
  })

  it('용량은 곳마다 물어 더하고, 한 곳이라도 모자라거나 합이 남은 공간을 넘으면 단추를 끈다', async () => {
    const fake = twoDone()
    fake.estimates[A] = { copyBytes: 3_000_000, freeBytes: 5_000_000, enough: true }
    fake.estimates[B] = { copyBytes: 4_000_000, freeBytes: 5_000_000, enough: true }
    open(fake)
    // 둘 다 혼자서는 되지만 합(7MB)이 남은 공간(5MB)을 넘는다.
    const short = await page.findByTestId('group-short')
    expect(short).toHaveAttribute('role', 'alert')
    expect(numbers(page.getByTestId('group-estimate'), ['copy-bytes', 'free-bytes'])).toEqual([7_000_000, 5_000_000])
    expect(page.getByTestId('group-receive')).toBeDisabled()
    expect(page.queryByTestId('group-row-short')).not.toBeInTheDocument()
    expect([...fake.estimateAsked].sort()).toEqual([A, B])

    // 한 곳의 체크를 끄면 받을 수 있다.
    fireEvent.click(within(rowOf('desktop-onedrive')).getByTestId('group-row-check'))
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.queryByTestId('group-short')).not.toBeInTheDocument()
    expect(page.getByTestId('group-estimate')).toHaveAttribute('data-copy-bytes', '3000000')
  })

  it('혼자서도 모자란 곳은 그 줄에도 적는다', async () => {
    const fake = twoDone()
    fake.estimates[B] = { copyBytes: 9_000_000_000_000, enough: false }
    open(fake)
    await page.findByTestId('group-short')
    expect(within(rowOf('desktop-onedrive')).getByTestId('group-row-short')).toHaveTextContent(MULTI.rowShort)
    expect(within(rowOf('downloads')).queryByTestId('group-row-short')).not.toBeInTheDocument()
    expect(page.getByTestId('group-receive')).toBeDisabled()
  })

  it('[살펴보기만 하고 끝내기]는 아무것도 보내지 않고 둔 것으로 가며 묶음을 지운다', async () => {
    const fake = twoDone()
    const { router } = open(fake)
    fireEvent.click(await page.findByTestId('group-finish'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/left'))
    expect(readWalk()).toBeNull()
    expect(fake.receives).toHaveLength(0)
    expect(fake.starts).toHaveLength(0)
  })
})

describe('여러 곳 살펴보기 — 받기', () => {
  async function ready(fake: FakeWalk) {
    const shown = open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    return shown
  }

  it('곳마다 화면 차례대로 하나씩, 본문 {} 로 보낸다. 보내는 동안에는 잠그고 수를 그대로 둔다', async () => {
    const fake = twoDone()
    const first = gate()
    const second = gate()
    fake.onReceive = (_id, nth) => (nth === 1 ? first.wait : second.wait)
    await ready(fake)
    const button = page.getByTestId('group-receive')
    fireEvent.click(button)
    // 두 번 눌러도 한 번만 돈다.
    fireEvent.click(button)

    const sending = await page.findByTestId('group-sending')
    expect(phase()).toBe('sending')
    expect(sending).toHaveTextContent('받기를 시작하는 중입니다(1/2)')
    await waitFor(() => expect(fake.receives).toHaveLength(1))
    expect(fake.receives[0]).toEqual({ surveyId: A, body: {} })
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent(MULTI.receiveSending)
    for (const check of page.queryAllByTestId('group-row-check')) expect(check).toBeDisabled()
    expect(page.getAllByTestId('group-row-check')).toHaveLength(2)
    for (const expand of page.getAllByTestId('group-row-expand')) expect(expand).toBeDisabled()
    expect(within(rowOf('downloads')).getByTestId('group-row-send')).toHaveAttribute('data-send', 'sending')
    expect(within(rowOf('desktop-onedrive')).getByTestId('group-row-send')).toHaveAttribute('data-send', 'waiting')
    expect(numbers(page.getByTestId('group-sum'), ['places', 'pick', 'leave', 'total'])).toEqual([2, 13, 30, 43])
    // 첫 답이 오기 전에는 둘째를 보내지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fake.receives).toHaveLength(1)

    const one = receivedOne(A, 1, 9)
    handOver(fake, A, one)
    first.release(HttpResponse.json(one))
    await waitFor(() => expect(fake.receives).toHaveLength(2))
    expect(fake.receives[1]).toEqual({ surveyId: B, body: {} })
    expect(page.getByTestId('group-sending')).toHaveTextContent('받기를 시작하는 중입니다(2/2)')
    expect(numbers(page.getByTestId('group-sum'), ['places', 'pick', 'leave', 'total'])).toEqual([2, 13, 30, 43])
    expect(within(rowOf('downloads')).getByTestId('started-batch')).toHaveAttribute('data-batch-id', 'bat_1example')

    const two = receivedOne(B, 2, 4)
    handOver(fake, B, two)
    second.release(HttpResponse.json(two))
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(fake.receives).toHaveLength(2)
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([true, true])

    // 받은 뒤: 곳마다 묶음 줄, 받기 상자는 없다.
    const sent = page.getByTestId('group-sent')
    expect(sent).toHaveTextContent(MULTI.sentLead('2', '2'))
    expect(sent).not.toHaveTextContent('시작하지 못한')
    expect(page.getAllByTestId('started-batch').map((link) => link.getAttribute('href'))).toEqual(['/ingest/batches/bat_1example', '/ingest/batches/bat_2example'])
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    expect(page.queryByTestId('group-row-check')).not.toBeInTheDocument()
    expect(page.getByRole('link', { name: MULTI.sentAll })).toHaveAttribute('href', '/ingest/drop')
  })

  it('가운데 곳이 거절돼도 다음 곳으로 가고, 거절된 곳만 남은 수로 다시 받을 수 있다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL), [C]: doneAt('src_01example', SMALL) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
      ['src_01example', C],
    ])
    let refuse = true
    fake.onReceive = (id) => (id === B && refuse ? fail(409, '이 수집 경로는 받는 중입니다') : null)
    const { router } = await ready(fake)
    expect(page.getByTestId('group-receive')).toHaveTextContent('17개 받기 →')
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(fake.receives.map((one) => one.surveyId)).toEqual([A, B, C])
    expect(router.state.location.pathname).toBe('/ingest/surveys')

    const sent = page.getByTestId('group-sent')
    expect(sent).toHaveTextContent(`${MULTI.sentLead('3', '2')} ${MULTI.sentFailed('1')}`)
    const refused = rowOf('desktop-onedrive')
    const error = within(refused).getByTestId('group-row-receive-error')
    expect(error).toHaveTextContent(MULTI.rowReceiveFailed)
    expect(within(error).getByRole('alert')).toHaveTextContent('이 수집 경로는 받는 중입니다')
    expect(within(rowOf('downloads')).getByTestId('started-batch')).toBeInTheDocument()
    expect(within(rowOf('src_01example')).getByTestId('started-batch')).toBeInTheDocument()
    expect(within(refused).queryByTestId('started-batch')).not.toBeInTheDocument()
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([true, false, true])

    // 거절된 곳은 체크와 수가 그대로 붙고, 아래 단추가 남은 곳의 수로 다시 나온다.
    expect(within(refused).getByTestId('group-row-check')).toBeChecked()
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('4개 받기 →')
    expect(numbers(page.getByTestId('group-sum'), ['places', 'pick'])).toEqual([1, 4])
    refuse = false
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(fake.receives).toHaveLength(4))
    expect(fake.receives[3]!.surveyId).toBe(B)
    await waitFor(() => expect(readWalk()!.rows.every((row) => row.sent)).toBe(true))
    await waitFor(() => expect(page.getAllByTestId('started-batch')).toHaveLength(3))
    expect(page.queryByTestId('group-row-receive-error')).not.toBeInTheDocument()
  })

  it('건너뛴 것이 있으면 그 곳의 줄 아래에 서버의 문장을 보인다', async () => {
    const fake = twoDone()
    fake.onReceive = (id, nth) => {
      const answer = { ...receivedOne(id, nth), skipped: id === A ? [{ label: 'kiosk-poc 저장소', message: '한 번에 저장소 20개까지 시작합니다' }] : [] }
      handOver(fake, id, answer)
      return HttpResponse.json(answer)
    }
    const { router } = await ready(fake)
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(phase()).toBe('sent'))
    const skipped = within(rowOf('downloads')).getByTestId('group-row-skipped')
    expect(skipped).toHaveTextContent(MULTI.rowSkipped)
    expect(skipped).toHaveTextContent('kiosk-poc 저장소 — 한 번에 저장소 20개까지 시작합니다')
    expect(within(rowOf('desktop-onedrive')).queryByTestId('group-row-skipped')).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingest/surveys')
  })

  it('시작한 묶음이 모두 합쳐 하나이고 건너뛴 것 · 거절이 없으면 그 묶음 화면으로 간다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads') })
    seedWalk([['downloads', A]])
    const { router } = await ready(fake)
    expect(page.getByTestId('group-sum')).toHaveTextContent('1곳에서 9개를 받으려고 합니다')
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/batches/bat_1example'))
    expect(fake.receives).toEqual([{ surveyId: A, body: {} }])
    // 묶음은 지우지 않는다(돌아오면 받은 뒤의 모습).
    expect(readWalk()!.rows[0]).toMatchObject({ sent: true })
  })

  it('받기를 보내는 동안에는 차례를 기다리는 곳을 시작하지 않고, 다 보낸 뒤에 시작한다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [C]: failedAt('src_01example', '읽지 못했습니다') })
    seedWalk([
      ['downloads', A],
      ['src_01example', C],
    ])
    const held = gate()
    fake.onReceive = () => held.wait
    await ready(fake)
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(fake.receives).toHaveLength(1))
    expect(phase()).toBe('sending')
    // 보내는 동안 줄 하나가 차례를 기다리게 된다(다른 탭이 [다시]를 누른 것과 같다 — 이 화면의 단추는 잠겨 있다).
    act(() => setRowSurvey('src_01example', null))
    await waitFor(() => expect(stateOf('src_01example')).toBe('queued'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(fake.starts).toHaveLength(0)
    held.release(fail(400, '남은 공간이 모자랍니다'))
    await waitFor(() => expect(fake.starts).toHaveLength(1))
    expect(fake.starts[0]).toEqual({ path: placeOf('src_01example').path })
    expect(fake.receives).toHaveLength(1)
  })

  it('모든 곳이 거절되면 받을 것을 정하는 모습에 머물고 줄마다 까닭을 보인다', async () => {
    const fake = twoDone()
    fake.onReceive = () => fail(400, '남은 공간이 모자랍니다')
    await ready(fake)
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(page.getAllByTestId('group-row-receive-error')).toHaveLength(2))
    await waitFor(() => expect(phase()).toBe('pick'))
    expect(fake.receives.map((one) => one.surveyId)).toEqual([A, B])
    expect(readWalk()!.rows.map((row) => row.sent)).toEqual([false, false])
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('13개 받기 →')
  })

  /** 넣기 화면을 같은 가짜 서버로 연다 */
  const openAdd = (fake: FakeWalk) => renderRealApp('/ingest/drop', fake.handlers)

  it('받을 것이 없는 곳이 끼어 있어도 다 받은 뒤가 끝난다: 묶음 화면에 갔다 돌아와도 받은 뒤의 모습이고, 넣기에 이어 볼 것이 남지 않는다', async () => {
    // 다운로드는 9개를 받고, 바탕 화면은 받을 것이 없다(이미 받은 곳을 다시 살펴본 꼴).
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    const { router } = await ready(fake)
    expect(page.getByTestId('group-receive')).toHaveTextContent('9개 받기 →')
    fireEvent.click(page.getByTestId('group-receive'))
    // 시작한 묶음이 하나뿐이라 묶음 화면으로 간다.
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/batches/bat_1example'))
    expect(fake.receives).toEqual([{ surveyId: A, body: {} }])
    // 가 버리기 전에 기억에 적혔다: 받은 곳은 sent, 받을 것이 없던 곳은 마무리.
    expect(readWalk()!.rows.map((row) => [row.sent, row.closed === true])).toEqual([
      [true, false],
      [false, true],
    ])
    expect(openCountOf(readWalk())).toBe(0)

    // 뒤로 오거나 새로 고친 것과 같다: 화면을 새로 연다.
    cleanup()
    open(fake)
    await waitFor(() => expect(stateOf('desktop-onedrive')).toBe('done'))
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(page.getByTestId('group-sent')).toHaveTextContent(MULTI.sentLead('2', '1'))
    expect(page.queryByTestId('group-lead')).not.toBeInTheDocument()
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    expect(page.queryByTestId('group-receive')).not.toBeInTheDocument()
    expect(page.getByTestId('group-close')).toHaveTextContent(MULTI.closeToAdd)
    // 받을 것이 없는 곳의 줄은 그렇게 적혀 남고, [직접 고르기]로 더 고를 수는 있다.
    expect(within(rowOf('desktop-onedrive')).getByTestId('group-row-sum')).toHaveTextContent('31개 가운데 받을 만한 것이 없습니다')
    expect(within(rowOf('desktop-onedrive')).getByTestId('group-row-expand')).toBeEnabled()
    expect(within(rowOf('downloads')).getByTestId('started-batch')).toHaveAttribute('data-batch-id', 'bat_1example')
    expect(fake.receives).toHaveLength(1)

    // 넣기: 이어 볼 것이 없고, 새로 살펴보기가 첫 단추다.
    cleanup()
    openAdd(fake)
    await page.findByTestId('places-list')
    expect(page.queryByTestId('walk-resume')).not.toBeInTheDocument()
    const start = page.getByTestId('places-start')
    expect(start.getAttribute('data-variant') ?? start.className).not.toMatch(/outline/)
  })

  it('이 화면에 머무는 받은 뒤에도 받을 것이 없는 곳 때문에 받기 상자가 다시 나오지 않는다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL), [C]: doneAt('src_01example', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
      ['src_01example', C],
    ])
    const { router } = await ready(fake)
    expect(page.getByTestId('group-sum')).toHaveTextContent('2곳에서 13개를 받으려고 합니다')
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(phase()).toBe('sent'))
    // 묶음이 둘이라 이 화면에 머문다.
    expect(router.state.location.pathname).toBe('/ingest/surveys')
    expect(fake.receives.map((one) => one.surveyId)).toEqual([A, B])
    expect(page.getByTestId('group-sent')).toHaveTextContent(MULTI.sentLead('3', '2'))
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    expect(page.queryByTestId('group-sum')).not.toBeInTheDocument()
    expect(view()).not.toHaveTextContent('0개 받기')
    expect(view()).not.toHaveTextContent(MULTI.receiveWhy)
    expect(page.getByTestId('group-close')).toBeInTheDocument()
    expect(readWalk()!.rows.map((row) => row.closed === true)).toEqual([false, false, true])
    expect(openCountOf(readWalk())).toBe(0)

    // 새로 고쳐도 같다.
    cleanup()
    open(fake)
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    expect(page.getByTestId('group-close')).toBeInTheDocument()
    expect(fake.receives).toHaveLength(2)
  })

  it('받기가 거절된 곳(받을 것이 남은 곳)은 받을 것이 없는 곳이 끼어 있어도 받기 단추가 다시 나오고, 넣기에도 그 곳만 이어 볼 것으로 남는다', async () => {
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: doneAt('desktop-onedrive', SMALL), [C]: doneAt('src_01example', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
      ['src_01example', C],
    ])
    fake.onReceive = (id) => (id === B ? fail(409, '이 수집 경로는 받는 중입니다') : null)
    await ready(fake)
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(page.getByTestId('group-sent')).toHaveTextContent(`${MULTI.sentLead('3', '1')} ${MULTI.sentFailed('1')}`)
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('4개 받기 →')
    expect(numbers(page.getByTestId('group-sum'), ['places', 'pick'])).toEqual([1, 4])
    expect(readWalk()!.rows.map((row) => [row.sent, row.closed === true])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ])
    expect(openCountOf(readWalk())).toBe(1)

    // 돌아오면 받을 것 정하기이고(받을 것이 남았다), 단추는 남은 곳의 수다.
    cleanup()
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('4개 받기 →')

    cleanup()
    openAdd(fake)
    expect(await page.findByTestId('walk-resume')).toHaveAttribute('data-count', '1')
  })

  it('마무리 표시는 서버의 수를 따라 맞춘다: 앞서 적힌 묶음에는 붙이고, 받을 것이 생긴 곳에서는 뗀다', async () => {
    // 이 고침 전에 적힌 묶음: 받은 곳은 sent 인데 받을 것이 없는 곳에 표시가 없다.
    const fake = fakeWalk({ [A]: doneAt('downloads', { picked: { count: 0, bytes: 0, repos: 0 } }), [B]: doneAt('desktop-onedrive', { picked: { count: 0, bytes: 0, repos: 0 } }) })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    markRowSent('downloads')
    expect(openCountOf(readWalk())).toBe(1)
    open(fake)
    await waitFor(() => expect(phase()).toBe('sent'))
    await waitFor(() => expect(readWalk()!.rows[1]!.closed).toBe(true))
    expect(openCountOf(readWalk())).toBe(0)
    expect(page.queryByTestId('group-receive-bar')).not.toBeInTheDocument()
    cleanup()

    // 마무리한 곳에 받을 것이 생겼다([직접 고르기]로 고른 것과 같다): 표시를 떼고 받기 상자가 다시 나온다.
    fake.states[B] = doneAt('desktop-onedrive', SMALL)
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    await waitFor(() => expect('closed' in readWalk()!.rows[1]!).toBe(false))
    expect(openCountOf(readWalk())).toBe(1)
    await waitFor(() => expect(page.getByTestId('group-receive')).toBeEnabled())
    expect(page.getByTestId('group-receive')).toHaveTextContent('4개 받기 →')
    cleanup()

    // 받기를 보낸 곳이 없는 묶음에 남은 표시도 뗀다.
    seedWalk([['desktop-onedrive', B]])
    fake.states[B] = doneAt('desktop-onedrive', { picked: { count: 0, bytes: 0, repos: 0 } })
    setRowClosed('desktop-onedrive', true)
    open(fake)
    await waitFor(() => expect(phase()).toBe('pick'))
    await waitFor(() => expect('closed' in readWalk()!.rows[0]!).toBe(false))
  })

  it('받은 뒤에 돌아와도 받은 뒤의 모습이고, 받기를 다시 보내지 않는다', async () => {
    const fake = twoDone()
    await ready(fake)
    fireEvent.click(page.getByTestId('group-receive'))
    await waitFor(() => expect(phase()).toBe('sent'))
    cleanup()
    open(fake)
    await waitFor(() => expect(phase()).toBe('sent'))
    expect(page.getAllByTestId('started-batch').map((link) => link.getAttribute('data-batch-id'))).toEqual(['bat_1example', 'bat_2example'])
    expect(page.queryByTestId('group-receive')).not.toBeInTheDocument()
    expect(fake.receives).toHaveLength(2)

    // 묶음을 지우는 단추는 묶음을 두고 가는 '넣기로 돌아가기'와 이름이 다르다.
    expect(page.getByTestId('group-close')).toHaveTextContent(/^이 목록 닫고 넣기로$/)
    expect(page.queryByText(MULTI.backToAdd)).not.toBeInTheDocument()
    // 묶음 줄 옆의 설명은 누르는 것처럼 읽히지 않는다(링크는 묶음 이름이다).
    expect(rowOf('downloads')).toHaveTextContent('누르면 진행과 영수증이 보입니다')
    fireEvent.click(page.getByTestId('group-close'))
    await waitFor(() => expect(readWalk()).toBeNull())
  })
})
