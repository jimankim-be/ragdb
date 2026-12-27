import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { GUIDE_STORAGE_KEY } from '../guide/memory'
import { FROM_NEXT_ACTION, realGoto } from '../screens'
import { BATCH_ID, HIDDEN, SOURCE_ID, batchList, home, sourceList, status, statusBatch } from '../test/fixtures'
import { apiAt, getJson, renderRealApp } from '../test/render'

describe('realGoto — 서버가 준 화면 주소를 이 앱의 주소로 바꾸기', () => {
  it.each([
    ['/start', undefined, '/ingest/drop'],
    ['/ingest/drop', undefined, '/ingest/drop'],
    ['/ingest/sources', undefined, '/ingest/sources'],
    ['/organize/quarantine', 'read-failed', '/organize/items?state=failed'],
    ['/organize/quarantine', FROM_NEXT_ACTION, '/organize/items?state=failed'],
    ['/organize/quarantine', 'secret-suspect', '/organize/quarantine'],
    ['/organize/quarantine', 'sensitive-suspect', '/organize/quarantine'],
    // 수집 경로 목록에는 이 내용이 없어 링크를 만들지 않는다.
    ['/ingest/sources', 'vanished', null],
    ['/ingest/sources', 'unrecoverable', null],
    ['/ingest/sources', 'blocked-jobs', null],
    ['/organize/quarantine', undefined, '/organize/quarantine'],
    ['/organize/items', undefined, '/organize/items'],
    ['/organize/items/itm_1', undefined, '/organize/items/itm_1'],
    ['/organize/duplicates', undefined, '/organize/duplicates'],
    ['/datasets', undefined, '/datasets'],
    ['/settings/llm', undefined, '/settings/llm'],
    ['/outbox', undefined, '/outbox'],
    ['/organize/coordinator/questions', undefined, '/organize/coordinator/questions'],
    ['/categories/reclassify', undefined, null],
    ['/no/such', undefined, null],
  ] as const)('%s (%s) → %s', (goto, key, expected) => {
    expect(realGoto(goto, key)).toBe(expected)
  })
})

describe('홈', () => {
  // 길 지도가 이 브라우저에 적어 둔 것이 시험 사이에 넘어가지 않게 한다.
  beforeEach(() => window.localStorage.removeItem(GUIDE_STORAGE_KEY))

  /** 길 지도를 치우고 쓰는 사람의 홈. 길 지도가 보이는 동안에는 '다음 할 일' 구역을 그리지 않는다 */
  const withoutGuide = () =>
    window.localStorage.setItem(
      GUIDE_STORAGE_KEY,
      JSON.stringify({ v: 1, view: 'off', searched: false, categoriesSeen: false, answered: false, claudeSeen: false, completed: false, anchor: null }),
    )

  it('서버가 센 값만 보이고, 화면이 쓰지 않는 칸과 분류·질문·데이터세트 칸은 보이지 않는다', async () => {
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', home())])
    const view = await page.findByTestId('real-home')
    expect(await within(view).findByTestId('home-raw-total')).toHaveTextContent('18')
    expect(within(view).getByTestId('home-raw')).toHaveTextContent('읽기를 마친 것 14건')
    expect(within(view).getByTestId('home-raw')).toHaveTextContent('읽다가 실패한 것 4건')
    expect(within(view).getByTestId('home-pending-read')).toHaveTextContent('0')

    const sources = within(view).getByTestId('home-sources')
    expect(sources).toHaveTextContent('library-docs')
    expect(sources).toHaveTextContent('18건')
    expect(within(sources).getByRole('link', { name: 'library-docs' })).toHaveAttribute(
      'href',
      `/organize/items?sourceId=${SOURCE_ID}`,
    )
    expect(within(view).getByTestId('home-raw')).not.toHaveTextContent('글을 읽은 것')
    expect(within(view).getByTestId('home-raw')).toHaveTextContent('파일 정보만 남긴 자료도 들어 있습니다')
    expect(within(view).getByTestId('home-activity')).toHaveTextContent('묶음 #1 을 받았습니다(18건)')
    // 묶음을 가리키지 않는 활동 줄에는 영수증 링크가 없다.
    expect(within(within(view).getByTestId('home-activity')).queryByRole('link', { name: '영수증 보기' })).not.toBeInTheDocument()
    expect(within(view).queryByTestId('home-job')).not.toBeInTheDocument()

    // 길 지도(맨 위)는 다섯 곳의 이름을 적으므로 따로 본다(guide/path-map.test.tsx). 여기서는 그 밖의 구역만 본다.
    const guide = within(view).getByTestId('home-guide')
    // 길 지도가 보이는 동안 '다음'을 말하는 곳은 길 지도 하나다(서버의 '다음 할 일' 구역은 그리지 않는다).
    expect(within(view).queryByTestId('home-next')).not.toBeInTheDocument()
    const text = ['home-raw', 'home-sources', 'home-attention', 'home-activity']
      .map((id) => within(view).getByTestId(id).textContent ?? '')
      .join('\n')
    expect(text).not.toContain(HIDDEN.moment)
    expect(text).not.toContain(HIDDEN.effort)
    expect(text).not.toContain(HIDDEN.then)
    expect(text).not.toContain('first-drop')
    expect(text).not.toContain('분류')
    expect(text).not.toContain('질문')
    expect(text).not.toContain('데이터세트')
    // 분류 대기 숫자(14)는 읽은 것 14건 말고는 나오지 않는다.
    expect(text.match(/14/g)).toHaveLength(1)
    // 단추는 길 지도의 것(펼치기 · 치우기)뿐이다.
    expect(within(view).queryAllByRole('button').filter((button) => !guide.contains(button))).toHaveLength(0)
    const whole = (view.textContent ?? '').replace(guide.textContent ?? '', '')
    expect(whole).not.toContain(HIDDEN.moment)
    expect(whole).not.toContain('first-drop')
    expect(whole).not.toContain('데이터세트')
  })

  it('다음 할 일과 주의 줄의 주소를 이 앱의 주소로 바꾸고, 갈 곳이 없으면 글만 보인다', async () => {
    withoutGuide()
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', home())])
    const next = await page.findByTestId('home-next')
    expect(within(next).getByRole('link', { name: '읽기 실패 4건 살펴보기' })).toHaveAttribute(
      'href',
      '/organize/items?state=failed',
    )
    expect(next).toHaveTextContent('읽지 못한 까닭을 알 수 있습니다')

    const attention = page.getByTestId('home-attention')
    expect(within(attention).getByRole('link', { name: '읽기 실패 4건' })).toHaveAttribute(
      'href',
      '/organize/items?state=failed',
    )
    // 비밀 값 의심 줄은 격리 구역으로 잇는다.
    expect(within(attention).getByRole('link', { name: '비밀 값 의심 1건' })).toHaveAttribute(
      'href',
      '/organize/quarantine',
    )
  })

  it('볼 곳이 없는 주의 줄(사라진 자료·되살릴 수 없는 판·막힌 작업)은 링크 없이 글만 보인다', async () => {
    const data = home({
      attention: [
        { key: 'vanished', text: '원본에서 사라진 자료 2건', goto: '/ingest/sources', onlyWhenLlmOn: false },
        { key: 'unrecoverable', text: '위치만 기억했고 되살릴 수 없는 판 1건', goto: '/ingest/sources', onlyWhenLlmOn: false },
        { key: 'blocked-jobs', text: '막힌 작업 3건(이 서버가 아직 처리하지 못하는 작업)', goto: '/ingest/sources', onlyWhenLlmOn: false },
      ],
    })
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', data)])
    const attention = await page.findByTestId('home-attention')
    expect(attention).toHaveTextContent('원본에서 사라진 자료 2건')
    expect(attention).toHaveTextContent('위치만 기억했고 되살릴 수 없는 판 1건')
    expect(attention).toHaveTextContent('막힌 작업 3건')
    expect(within(attention).queryByRole('link')).not.toBeInTheDocument()
  })

  it('최근 활동의 묶음 줄에는 그 묶음의 영수증으로 가는 링크를 붙인다(숫자의 뜻은 영수증 화면과 같다)', async () => {
    const line = {
      ...home().activity[0]!,
      text: '묶음 #2 library-docs/ 폴더: 훑음 21 · 받지 않음 3 · 받음 18(새로 받았거나 바뀐 것 0 · 이미 있던 것 18)',
      refs: { batchId: BATCH_ID },
    } as ReturnType<typeof home>['activity'][number]
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', home({ activity: [line] }))])
    const activity = await page.findByTestId('home-activity')
    expect(activity).toHaveTextContent('받지 않음 3 · 받음 18(새로 받았거나 바뀐 것 0 · 이미 있던 것 18)')
    expect(within(activity).getByRole('link', { name: '영수증 보기' })).toHaveAttribute(
      'href',
      `/ingest/batches/${BATCH_ID}`,
    )
  })

  it('돌던 묶음이 상태 응답에서 사라지면(끝남) 홈을 다시 받는다', async () => {
    const now = { running: true, homeCalls: 0, statusCalls: 0 }
    renderRealApp('/', [
      http.get(apiAt('/v1/status'), () => {
        now.statusCalls += 1
        return HttpResponse.json(status(now.running ? [statusBatch()] : []))
      }),
      http.get(apiAt('/home'), () => {
        now.homeCalls += 1
        return HttpResponse.json(home({ raw: { ...home().raw, total: now.running ? 3 : 18 } }))
      }),
    ])
    expect(await page.findByTestId('home-raw-total')).toHaveTextContent('3')
    // 묶음이 도는 동안에는 상태만 되묻고 홈은 다시 받지 않는다.
    await waitFor(() => expect(now.statusCalls).toBeGreaterThanOrEqual(4))
    expect(now.homeCalls).toBe(1)

    now.running = false
    await waitFor(() => expect(page.getByTestId('home-raw-total')).toHaveTextContent('18'))
    expect(now.homeCalls).toBe(2)
  })

  it("아직 없는 화면을 가리키는 다음 할 일은 링크 없이 글만 보인다", async () => {
    const data = home({
      nextAction: { text: '카테고리 후보 살펴보기', effectText: '', effortText: HIDDEN.effort, goto: '/categories/reclassify' },
      attention: [],
    })
    withoutGuide()
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', data)])
    const next = await page.findByTestId('home-next')
    expect(next).toHaveTextContent('카테고리 후보 살펴보기')
    expect(within(next).queryByRole('link')).not.toBeInTheDocument()
    expect(page.queryByTestId('home-attention')).not.toBeInTheDocument()
  })

  it('자료가 없을 때는 넣기로 가는 링크를 보이고, 처음 시작 주소(/start)는 넣기 화면으로 잇는다', async () => {
    const empty = home({
      funnel: { ...home().funnel, raw: 0, read: 0, readFailed: 0, pendingClassify: 0 },
      raw: { total: 0, sourceCount: 0, sources: [] },
      waiting: { total: 0, pendingRead: 0, pendingClassify: 0, unclassified: 0 },
      activity: [],
      activityTotal: 0,
      attention: [],
      // 서버가 적어 보내지만 화면이 그대로 쓰지 않는 문장
      nextAction: { text: '첫 자료 던져 넣기', effectText: '폴더 하나만 넣어도 정리가 시작됩니다', effortText: HIDDEN.effort, goto: '/start' },
    })
    // 길 지도를 치우고 쓰는 사람의 빈 홈. 길 지도가 보이는 빈 홈은 guide/path-map.test.tsx 가 본다.
    withoutGuide()
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', empty)])
    const view = await page.findByTestId('real-home')
    expect(await within(view).findByTestId('home-raw-total')).toHaveTextContent('0')
    expect(within(view).queryByTestId('home-guide')).not.toBeInTheDocument()
    expect(within(within(view).getByTestId('home-raw')).getByRole('link', { name: '넣기' })).toHaveAttribute(
      'href',
      '/ingest/drop',
    )
    // 처음 넣기는 화면의 문장을 쓴다: 끌어다 놓기가 아니고, 아직 없는 '정리'를 약속하지 않는다.
    const next = within(view).getByTestId('home-next')
    expect(within(next).getByRole('link', { name: '첫 폴더 넣기' })).toHaveAttribute('href', '/ingest/drop')
    expect(next).toHaveTextContent('폴더 하나를 넣으면 글을 읽어서 낱말로 찾을 수 있게 됩니다')
    expect(next).not.toHaveTextContent('던져 넣기')
    expect(next).not.toHaveTextContent('정리가 시작됩니다')
    expect(within(view).getByTestId('home-sources')).toHaveTextContent('등록된 수집 경로가 없습니다.')
    expect(within(view).getByTestId('home-activity')).toHaveTextContent('아직 활동이 없습니다.')
  })

  it('돌고 있는 작업이 있으면 서버가 준 이름과 숫자를 보인다', async () => {
    const data = home({ job: { label: '묶음 #2 읽는 중', done: 5, total: 18, percent: 28 } })
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/home', data)])
    expect(await page.findByTestId('home-job')).toHaveTextContent('묶음 #2 읽는 중 — 5 / 18')
  })
})

describe('수집 경로 목록', () => {
  it('이름·위치·종류·보관 방식·마지막으로 받은 때와 되는 링크 둘을 보인다', async () => {
    const { sourceView } = await import('../test/fixtures')
    const never = sourceView({ id: 'src_never' as never, name: 'library-loans', lastReceivedAt: null, storage: 'referenced', kind: 'code' })
    // 동기화 폴더로 넣은 수집 경로: 서버는 종류를 'drive' 로 적어 보낸다.
    const sync = sourceView({ id: 'src_sync' as never, name: 'library-loans', kind: 'drive', method: 'sync-folder' as never, storage: 'referenced' })
    renderRealApp('/ingest/sources', [
      getJson('/v1/status', status([statusBatch({ batchNo: 5 })])),
      getJson('/sources', sourceList([sourceView(), never, sync])),
      getJson('/batches', batchList()),
    ])
    const first = await page.findByTestId(`source-${SOURCE_ID}`)
    expect(first).toHaveTextContent('library-docs')
    expect(first).toHaveTextContent('C:/sandbox/library-docs')
    expect(first).toHaveTextContent('폴더 · 복사해서 보관')
    expect(first).toHaveTextContent('마지막으로 받은 때')
    await waitFor(() => expect(first).toHaveTextContent('받는 중(묶음 #5)'))
    expect(within(first).getByRole('link', { name: '다시 받기' })).toHaveAttribute(
      'href',
      `/ingest/sources/${SOURCE_ID}/preview`,
    )
    expect(within(first).getByRole('link', { name: '자료 보기' })).toHaveAttribute(
      'href',
      `/organize/items?sourceId=${SOURCE_ID}`,
    )

    const second = page.getByTestId('source-src_never')
    expect(second).toHaveTextContent('아직 받지 않음')
    expect(second).toHaveTextContent('git 저장소 · 위치만 기억')
    expect(second).not.toHaveTextContent('받는 중')
    expect(page.getByTestId('source-src_sync')).toHaveTextContent('동기화 폴더 · 위치만 기억')
    expect(page.getByTestId('source-src_sync')).not.toHaveTextContent('drive')
    expect(page.getByTestId('real-sources')).toHaveTextContent('경로를 떼도 넣은 자리의 원본 파일은 그대로 둡니다.')
    // 단추는 경로마다 '떼기' 하나뿐이다.
    expect(new Set(within(page.getByTestId('real-sources')).queryAllByRole('button').map((button) => button.textContent))).toEqual(new Set(['떼기']))
  })

  it('살펴보고 골라 받은 곳은 둔 것이 있다고 알리고, 다시 받기가 폴더 전체를 받는다는 것을 단추 이름에 적는다', async () => {
    const { sourceView } = await import('../test/fixtures')
    const picked = sourceView({ id: 'src_picked' as never, name: 'Downloads', location: 'C:/sandbox/Downloads' })
    renderRealApp('/ingest/sources', [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList([sourceView(), picked])),
      getJson('/batches', batchList()),
      getJson('/v1/surveys', {
        surveys: [{ surveyId: 'svy_02example', label: '다운로드', path: 'C:\\sandbox\\Downloads', finishedAt: '2026-12-25T01:00:02.000Z', total: 31, handed: 9, left: { count: 22, bytes: 47769000 }, verdict: 'mixed' }],
      }),
    ])
    const row = await page.findByTestId('source-src_picked')
    const note = await within(row).findByTestId('source-held-note')
    expect(note).toHaveAttribute('data-value', '22')
    expect(note).toHaveTextContent('골라 받은 곳입니다. 둔 것이 22개 있습니다.')
    expect(within(note).getByRole('link', { name: '둔 것에서 골라 받기' })).toHaveAttribute('href', '/ingest/surveys/svy_02example?view=left')
    expect(within(row).getByRole('link', { name: '폴더 전체 다시 받기' })).toHaveAttribute('href', '/ingest/sources/src_picked/preview')
    // 살펴본 적이 없는 곳은 그대로다.
    const plain = page.getByTestId(`source-${SOURCE_ID}`)
    expect(within(plain).queryByTestId('source-held-note')).not.toBeInTheDocument()
    expect(within(plain).getByRole('link', { name: '다시 받기' })).toBeInTheDocument()
  })
})
