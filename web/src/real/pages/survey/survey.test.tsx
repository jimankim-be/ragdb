import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { describe, expect, it } from 'vitest'
import type { SurveyState } from '../../api/survey'
import { batch, status } from '../../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'
import {
  SURVEY_ID,
  bundlesWith,
  entry,
  estimate,
  personalEntries,
  receivedThree,
  surveyDone,
  surveyList,
  surveyRunning,
} from '../../test/survey-fixtures'

const AT = `/v1/surveys/${SURVEY_ID}`

function open(handlers: RequestHandler[], search = '') {
  return renderRealApp(`/ingest/surveys/${SURVEY_ID}${search}`, [
    getJson('/v1/status', status()),
    ...handlers,
    // 시험이 따로 주지 않았을 때의 용량 어림(같은 묶음에서는 앞의 처리기가 먼저 답한다)
    getJson(`${AT}/estimate`, estimate),
  ])
}

function row(key: string): HTMLElement {
  const found = page.getAllByTestId('bundle-row').find((item) => item.getAttribute('data-bundle') === key)
  if (found === undefined) throw new Error(`무더기 줄이 없습니다: ${key}`)
  return found
}

describe('살펴보기 — 진행', () => {
  it('도는 동안 진행을 보이고, 끝나면 진행이 사라지고 무더기 한 장이 나온다', async () => {
    const now: { state: SurveyState } = { state: surveyRunning }
    open([http.get(apiAt(AT), () => HttpResponse.json(now.state))])
    const progress = await page.findByTestId('survey-progress')
    expect(progress).toHaveAttribute('data-status', 'running')
    const count = within(progress).getByTestId('survey-progress-count')
    expect(count).toHaveAttribute('data-value', '12')
    expect(count).toHaveTextContent('폴더를 훑는 중 · 파일 12 · 폴더 3')
    expect(count).toHaveTextContent('지금: 대출 통계')
    expect(progress).toHaveTextContent('아무것도 받거나 옮기지 않습니다')
    expect(page.queryByTestId('survey-bundles')).not.toBeInTheDocument()

    now.state = surveyDone()
    expect(await page.findByTestId('survey-bundles')).toBeInTheDocument()
    expect(page.queryByTestId('survey-progress')).not.toBeInTheDocument()
    expect(page.getByTestId('survey-verdict')).toHaveAttribute('data-verdict', 'mixed')
  })

  it('그만 살펴보기를 누르면 멈춘 것으로 바뀌고 다시 살펴볼 수 있다', async () => {
    const canceled: unknown[] = []
    open([
      getJson(AT, surveyRunning),
      http.post(apiAt(`${AT}/cancel`), async ({ request }) => {
        canceled.push(await request.json())
        return HttpResponse.json({ ...surveyRunning, status: 'canceled' })
      }),
    ])
    fireEvent.click(await page.findByTestId('survey-cancel'))
    await waitFor(() => expect(page.getByTestId('survey-progress')).toHaveAttribute('data-status', 'canceled'))
    expect(canceled).toEqual([{}])
    expect(page.getByTestId('survey-progress')).toHaveTextContent('살펴보기를 멈췄습니다. 아무것도 받지 않았습니다.')
    expect(page.getByRole('button', { name: '다시 살펴보기' })).toBeEnabled()
  })

  it('실패하면 서버가 적은 까닭을 보인다', async () => {
    open([getJson(AT, { ...surveyRunning, status: 'failed', error: '서버가 꺼져 멈췄습니다' })])
    expect(await page.findByTestId('survey-error')).toHaveTextContent('서버가 꺼져 멈췄습니다')
    expect(page.getByTestId('survey-progress')).toHaveAttribute('data-status', 'failed')
  })

  it('없는 살펴보기면 그렇게 알린다', async () => {
    open([http.get(apiAt(AT), () => fail(404, '없는 살펴보기입니다'))])
    expect(await page.findByTestId('survey-error')).toHaveTextContent('없는 살펴보기입니다.')
  })
})

describe('살펴본 결과 — 무더기 한 장', () => {
  it('머리, 섞인 폴더의 까닭 한 줄, 두 묶음과 기본 체크(확실한 것만), 합계 줄을 보인다', async () => {
    open([getJson(AT, surveyDone())])
    const head = await page.findByTestId('survey-head')
    const total = within(head).getByTestId('survey-total')
    expect(total).toHaveAttribute('data-value', '31')
    expect(total).toHaveTextContent('31개 · 48.2MB · 가장 오래된 것 2023년 3월 · 아무것도 받지 않았습니다')

    const verdict = page.getByTestId('survey-verdict')
    expect(verdict).toHaveAttribute('data-verdict', 'mixed')
    expect(verdict).toHaveTextContent('섞인 폴더로 보입니다 — 종류가 7가지이고 설치 파일과 그림·영상이 32%입니다.')
    expect(verdict).toHaveTextContent('확실한 것만 골라 두었습니다')
    expect(page.queryByTestId('survey-tidy')).not.toBeInTheDocument()

    const rows = page.getAllByTestId('bundle-row')
    expect(rows.map((item) => item.getAttribute('data-bundle'))).toEqual([
      'docs-recent',
      'repos',
      'mail-export',
      'installers',
      'media',
      'duplicates',
      'personal',
      'docs-old',
      'archives',
      'unknown',
      'system',
      'chunks',
    ])
    // 받을 만한 것만 체크돼 있다
    for (const item of rows) {
      const side = item.getAttribute('data-side')
      const check = within(item).queryByTestId('bundle-check')
      const key = item.getAttribute('data-bundle')
      if (key === 'system' || key === 'chunks') {
        expect(check).not.toBeInTheDocument()
        expect(item).toHaveTextContent('고를 수 없음')
      } else if (side === 'receive') expect(check).toBeChecked()
      else expect(check).not.toBeChecked()
    }
    expect(rows.slice(0, 3).every((item) => item.getAttribute('data-side') === 'receive')).toBe(true)

    const docs = row('docs-recent')
    expect(within(docs).getByTestId('bundle-count')).toHaveAttribute('data-value', '6')
    expect(within(docs).getByTestId('bundle-bytes')).toHaveAttribute('data-value', '412000')
    expect(docs).toHaveTextContent('예: 대출 규정 개정안.docx · 연체 통계 11월.xlsx · 이용 안내.pdf')
    expect(row('repos')).toHaveTextContent('파일 낱개가 아니라 저장소로 받습니다')
    expect(within(row('repos')).getByTestId('bundle-bytes')).not.toHaveAttribute('data-value')

    // '이름만 보고 판단' 표시는 개인 서류 무더기에만
    expect(page.getAllByTestId('bundle-name-only')).toHaveLength(1)
    expect(within(row('personal')).getByTestId('bundle-name-only')).toHaveTextContent('이름만 보고 판단')

    expect(within(page.getByTestId('bundle-group-receive')).getByText('받을 만한 것')).toBeInTheDocument()
    expect(page.getByTestId('bundle-group-leave')).toHaveTextContent('두는 것')

    const sum = page.getByTestId('survey-sum')
    expect(sum).toHaveTextContent('9 + 22 = 31')
    expect(sum).toHaveAttribute('data-value', '31')
    expect(sum).toHaveAttribute('data-receive', '9')
    expect(sum).toHaveAttribute('data-leave', '22')

    expect(page.getByTestId('survey-pick-count')).toHaveAttribute('data-value', '9')
    expect(page.getByTestId('survey-receive')).toHaveTextContent('9개 받기')
  })

  it('무더기의 체크를 바꾸면 그 무더기만 보내고, 답으로 온 수로 다시 그린다', async () => {
    const sent: unknown[] = []
    open([
      getJson(AT, surveyDone()),
      http.put(apiAt(`${AT}/selection`), async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(
          surveyDone({
            bundles: bundlesWith('docs-old', { picked: true, pickedCount: 3 }),
            picked: { count: 12, bytes: 652000, repos: 2 },
          }),
        )
      }),
    ])
    await page.findByTestId('survey-bundles')
    fireEvent.click(within(row('docs-old')).getByTestId('bundle-check'))
    await waitFor(() => expect(page.getByTestId('survey-pick-count')).toHaveAttribute('data-value', '12'))
    expect(sent).toEqual([{ bundles: { 'docs-old': true } }])
    expect(within(row('docs-old')).getByTestId('bundle-check')).toBeChecked()
    expect(page.getByTestId('survey-sum')).toHaveTextContent('12 + 19 = 31')
    expect(page.getByTestId('survey-receive')).toHaveTextContent('12개 받기')
  })

  it('펼치면 파일 목록과 까닭이 나오고, 낱개로 고르면 그 줄만 보낸다', async () => {
    const asked: string[] = []
    const sent: unknown[] = []
    open([
      getJson(AT, surveyDone()),
      http.get(apiAt(`${AT}/bundles/:key/entries`), ({ request }) => {
        asked.push(new URL(request.url).pathname.split('/').at(-2) + new URL(request.url).search)
        return HttpResponse.json(personalEntries)
      }),
      http.put(apiAt(`${AT}/selection`), async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(
          surveyDone({
            bundles: bundlesWith('personal', { pickedCount: 1 }),
            picked: { count: 10, bytes: 494000, repos: 2 },
          }),
        )
      }),
    ])
    await page.findByTestId('survey-bundles')
    const personal = row('personal')
    expect(within(personal).queryByTestId('bundle-entries')).not.toBeInTheDocument()
    fireEvent.click(within(personal).getByTestId('bundle-expand'))
    const entries = await within(personal).findByTestId('bundle-entries')
    const lines = await within(entries).findAllByTestId('entry-row')
    expect(asked).toEqual(['personal?page=1&pageSize=50&state=all'])
    expect(lines.map((line) => line.getAttribute('data-seq'))).toEqual(['17', '18'])
    expect(lines[0]).toHaveTextContent('급여명세서_11월_EXAMPLE.pdf')
    expect(lines[0]).toHaveTextContent("이름에 '급여명세서'")
    expect(lines[0]).toHaveTextContent('52KB')
    expect(within(lines[0]!).getByTestId('entry-check')).not.toBeChecked()
    const pager = within(entries).getByTestId('entries-page')
    expect(pager).toHaveAttribute('data-value', '1')
    expect(pager).toHaveTextContent('1 / 1쪽 · 모두 2줄')
    expect(within(entries).getByTestId('entries-prev')).toBeDisabled()
    expect(within(entries).getByTestId('entries-next')).toBeDisabled()

    fireEvent.click(within(lines[0]!).getByTestId('entry-check'))
    await waitFor(() => expect(page.getByTestId('survey-pick-count')).toHaveAttribute('data-value', '10'))
    expect(sent).toEqual([{ entries: [{ seq: 17, picked: true }] }])
    // 무더기의 체크는 그대로이고, 낱개로 고른 것이 있다는 것을 알린다
    expect(row('personal')).toHaveTextContent('이 가운데 1개를 받으려고 합니다')
    expect(within(row('personal')).getByTestId('bundle-check')).toHaveAttribute('data-partial', 'true')
  })

  it('줄이 많으면 쪽을 넘긴다', async () => {
    const pages: string[] = []
    open([
      getJson(AT, surveyDone()),
      http.get(apiAt(`${AT}/bundles/:key/entries`), ({ request }) => {
        const pageNo = Number(new URL(request.url).searchParams.get('page'))
        pages.push(String(pageNo))
        return HttpResponse.json({
          key: 'media',
          total: 120,
          page: pageNo,
          pageSize: 50,
          rows: [entry({ seq: 100 + pageNo, name: `열람실 사진 ${pageNo}.jpg`, why: 'jpg 그림' })],
        })
      }),
    ])
    await page.findByTestId('survey-bundles')
    fireEvent.click(within(row('media')).getByTestId('bundle-expand'))
    const entries = await within(row('media')).findByTestId('bundle-entries')
    expect(await within(entries).findByTestId('entries-page')).toHaveTextContent('1 / 3쪽')
    fireEvent.click(within(entries).getByTestId('entries-next'))
    await waitFor(() => expect(within(entries).getByTestId('entries-page')).toHaveAttribute('data-value', '2'))
    expect(within(entries).getByTestId('entry-row')).toHaveAttribute('data-seq', '102')
    expect(pages).toEqual(['1', '2'])
  })
})

describe('살펴본 결과 — 받기', () => {
  it('복사하면 드는 용량과 남은 공간을 보이고, 보관 방식을 바꾸면 다시 어림한다', async () => {
    const asked: string[] = []
    open([
      getJson(AT, surveyDone()),
      http.get(apiAt(`${AT}/estimate`), ({ request }) => {
        const storage = new URL(request.url).searchParams.get('storage') ?? ''
        asked.push(storage)
        return HttpResponse.json({ ...estimate, storage, copyBytes: storage === 'copy' ? 900000 : 442000, reposUnknown: storage === 'copy' })
      }),
    ])
    const box = await page.findByTestId('survey-estimate')
    await waitFor(() => expect(within(box).getByTestId('estimate-copy-bytes')).toHaveAttribute('data-value', '442000'))
    expect(box).toHaveTextContent('복사하면 데이터 폴더에 약 442KB 이 더 듭니다.')
    expect(within(box).getByTestId('estimate-free-bytes')).toHaveAttribute('data-value', '120000000000')
    expect(box).toHaveTextContent('데이터 폴더가 있는 디스크의 남은 공간은 120GB')
    expect(box).toHaveTextContent('C:\\sandbox\\ragdb-home')
    expect(within(box).queryByTestId('estimate-short')).not.toBeInTheDocument()

    const storage = page.getByTestId('survey-storage')
    expect(within(storage).getByTestId('storage-default')).toBeChecked()
    fireEvent.click(within(storage).getByTestId('storage-copy'))
    await waitFor(() => expect(within(box).getByTestId('estimate-copy-bytes')).toHaveAttribute('data-value', '900000'))
    expect(asked).toEqual(['default', 'copy'])
    expect(box).toHaveTextContent('저장소의 크기는 세지 않았습니다')
  })

  it('저장소만 골랐으면 0B 라고 하지 않고, 크기는 받을 때 센다고 한다', async () => {
    const done = surveyDone()
    open([
      getJson(AT, { ...done, result: { ...done.result!, picked: { count: 2, bytes: 0, repos: 2 } } }),
      getJson(`${AT}/estimate`, { ...estimate, copyBytes: 0, reposUnknown: true }),
    ])
    const box = await page.findByTestId('survey-estimate')
    expect(await within(box).findByTestId('estimate-unsized')).toHaveTextContent('저장소의 크기는 받을 때 셉니다.')
    expect(box).not.toHaveTextContent(/약 0/)
    expect(within(box).getByTestId('estimate-free-bytes')).toBeInTheDocument()
  })

  it('남은 공간이 모자라면 복사 방식의 받기를 막고, 위치만 기억으로 바꾸면 풀린다', async () => {
    const received: unknown[] = []
    const { router } = open([
      getJson(AT, surveyDone()),
      http.get(apiAt(`${AT}/estimate`), ({ request }) => {
        const storage = new URL(request.url).searchParams.get('storage') ?? ''
        return HttpResponse.json(
          storage === 'reference'
            ? { ...estimate, storage, copyBytes: 0, enough: true, freeBytes: 100000 }
            : { ...estimate, storage, freeBytes: 100000, enough: false },
        )
      }),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json({ ...receivedThree, batches: receivedThree.batches.slice(0, 1) })
      }),
      getJson('/batches/bat_01example', batch()),
      getJson('/v1/surveys', surveyList),
    ])
    expect(await page.findByTestId('estimate-short')).toHaveTextContent('남은 공간이 모자랍니다.')
    expect(page.getByTestId('survey-receive')).toBeDisabled()
    expect(page.getByTestId('survey-storage')).toHaveTextContent('남은 공간이 모자라 이 방식으로는 받을 수 없습니다')

    fireEvent.click(page.getByTestId('storage-reference'))
    await waitFor(() => expect(page.getByTestId('survey-receive')).toBeEnabled())
    expect(page.queryByTestId('estimate-short')).not.toBeInTheDocument()

    // 시작한 묶음이 하나면 그 묶음 화면으로 간다
    fireEvent.click(page.getByTestId('survey-receive'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/batches/bat_01example'))
    expect(received).toEqual([{ storage: 'reference' }])
  })

  it('받기를 누르면 고른 것만 받기 시작하고, 묶음이 여럿이면 그 자리에 목록을 보인다', async () => {
    const received: unknown[] = []
    const { router } = open([
      getJson(AT, surveyDone()),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json(receivedThree)
      }),
    ])
    const button = await page.findByTestId('survey-receive')
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    fireEvent.click(button)
    const started = await page.findByTestId('survey-started')
    expect(received).toEqual([{}])
    const lines = within(started).getAllByTestId('started-batch')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toHaveTextContent('묶음 #1 · Downloads/ 에서 고른 7개 · 7개')
    expect(lines[0]).toHaveAttribute('href', '/ingest/batches/bat_01example')
    expect(lines[1]).toHaveTextContent('묶음 #2 · library-loans-old 저장소')
    expect(lines[1]).toHaveAttribute('data-kind', 'repo')
    expect(router.state.location.pathname).toBe(`/ingest/surveys/${SURVEY_ID}`)
  })

  it('시작하지 못한 것이 있으면 까닭과 함께 적는다', async () => {
    open([
      getJson(AT, surveyDone()),
      http.post(apiAt(`${AT}/receive`), () =>
        HttpResponse.json({
          ...receivedThree,
          batches: receivedThree.batches.slice(0, 1),
          skipped: [{ label: 'kiosk-poc 저장소', message: '이 수집 경로는 지금 받는 중입니다' }],
        }),
      ),
    ])
    const button = await page.findByTestId('survey-receive')
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    const started = await page.findByTestId('survey-started')
    expect(within(started).getAllByTestId('started-batch')).toHaveLength(1)
    expect(within(started).getByRole('alert')).toHaveTextContent('kiosk-poc 저장소 — 이 수집 경로는 지금 받는 중입니다')
  })

  it('서버가 받기를 거절하면 그 문장을 보인다', async () => {
    open([
      getJson(AT, surveyDone()),
      http.post(apiAt(`${AT}/receive`), () => fail(409, '남은 공간이 모자랍니다 (필요 1GB, 남음 100MB)')),
    ])
    const button = await page.findByTestId('survey-receive')
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await page.findByTestId('survey-receive-error')).toHaveTextContent('남은 공간이 모자랍니다 (필요 1GB, 남음 100MB)')
  })

  it('고른 것이 없으면 받기가 눌리지 않고 용량도 묻지 않는다', async () => {
    let asked = 0
    open([
      getJson(
        AT,
        surveyDone({
          bundles: bundlesWith('docs-recent', { picked: false, pickedCount: 0 }),
          picked: { count: 0, bytes: 0, repos: 0 },
        }),
      ),
      http.get(apiAt(`${AT}/estimate`), () => {
        asked += 1
        return HttpResponse.json(estimate)
      }),
    ])
    expect(await page.findByTestId('survey-pick-count')).toHaveTextContent('받으려는 것이 없습니다.')
    expect(page.getByTestId('survey-receive')).toBeDisabled()
    expect(page.queryByTestId('survey-estimate')).not.toBeInTheDocument()
    expect(asked).toBe(0)
  })

  it('이미 시작한 묶음이 있으면 다시 열었을 때도 그 목록이 보인다', async () => {
    open([
      getJson(
        AT,
        surveyDone({
          bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }),
          picked: { count: 0, bytes: 0, repos: 0 },
          left: { count: 25, bytes: 47799000 },
          batches: receivedThree.batches.slice(0, 1),
        }),
      ),
    ])
    const started = await page.findByTestId('survey-started')
    expect(within(started).getByTestId('started-batch')).toHaveAttribute('data-batch-id', 'bat_01example')
    expect(page.getByTestId('survey-total')).toHaveTextContent('받기로 넘긴 것 6 · 둔 것 25')
    expect(row('docs-recent')).toHaveTextContent('이미 받기로 넘긴 것 6개')
    expect(page.getByTestId('survey-sum')).toHaveTextContent('6 + 25 = 31')
  })
})

describe('살펴본 결과 — 정돈된 폴더', () => {
  const tidy = () =>
    surveyDone(
      {
        verdict: 'tidy',
        verdictReason: '종류가 2가지이고 문서가 대부분입니다.',
        total: { count: 11, bytes: 900000, oldest: '2026-02-01T00:00:00.000Z' },
        bundles: bundlesWith('docs-recent', { count: 11, pickedCount: 11 }).slice(0, 1),
        picked: { count: 11, bytes: 900000, repos: 0 },
        left: { count: 11, bytes: 900000 },
      },
      { place: { label: '도서관 운영문서', path: 'C:\\sandbox\\자료\\도서관 운영문서', kind: 'picked', cloud: null } },
    )

  it('무더기 대신 한 줄 요약을 보이고, 통째로 받거나 가려 받기로 펼 수 있다', async () => {
    const received: unknown[] = []
    const { router } = open([
      getJson(AT, tidy()),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json({ ...receivedThree, batches: [{ ...receivedThree.batches[0], kind: 'whole' }] })
      }),
      getJson('/batches/bat_01example', batch()),
      getJson('/v1/surveys', { surveys: [] }),
    ])
    const line = await page.findByTestId('survey-tidy')
    expect(line).toHaveTextContent('문서 폴더로 보입니다 · 파일 11')
    expect(page.getByTestId('survey-verdict')).toHaveAttribute('data-verdict', 'tidy')
    expect(page.queryByTestId('survey-bundles')).not.toBeInTheDocument()
    expect(page.getByTestId('survey-storage')).toBeInTheDocument()

    fireEvent.click(page.getByTestId('survey-show-bundles'))
    expect(await page.findByTestId('survey-bundles')).toBeInTheDocument()
    expect(page.getByTestId('survey-sum')).toHaveTextContent('11 + 0 = 11')
    fireEvent.click(page.getByTestId('survey-show-bundles'))
    expect(page.queryByTestId('survey-bundles')).not.toBeInTheDocument()

    fireEvent.click(page.getByTestId('survey-whole'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/ingest/batches/bat_01example'))
    expect(received).toEqual([{ mode: 'whole' }])
  })

  it('뿌리가 저장소면 저장소로 받는다고 알린다', async () => {
    open([getJson(AT, { ...tidy(), result: { ...tidy().result!, verdict: 'repo', verdictReason: '이 폴더가 git 저장소입니다.' } })])
    expect(await page.findByTestId('survey-tidy')).toHaveTextContent('저장소로 보입니다')
    expect(page.getByTestId('survey-tidy')).toHaveTextContent('파일 낱개가 아니라 저장소로 받습니다')
    expect(page.getByTestId('survey-verdict')).toHaveAttribute('data-verdict', 'repo')
  })

  it('섞인 폴더에서 통째로 받기는 한 번 더 물은 뒤에만 나간다', async () => {
    const received: unknown[] = []
    open([
      getJson(AT, surveyDone()),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json(receivedThree)
      }),
    ])
    await page.findByTestId('survey-bundles')
    expect(page.queryByTestId('survey-whole')).not.toBeInTheDocument()
    fireEvent.click(page.getByTestId('survey-whole-ask'))
    expect(page.getByRole('group', { name: '통째로 받기 확인' })).toHaveTextContent('개인 서류로 보이는 것')
    expect(received).toHaveLength(0)
    fireEvent.click(page.getByTestId('survey-whole'))
    await page.findByTestId('survey-started')
    expect(received).toEqual([{ mode: 'whole' }])
  })
})

describe('살펴본 결과 — 둔 것만 보기(?view=left)', () => {
  it('아직 넘기지 않은 것만 세고, 펼친 목록도 둔 것만 묻는다', async () => {
    const asked: string[] = []
    open(
      [
        getJson(
          AT,
          surveyDone({
            bundles: bundlesWith('docs-recent', { handed: 6, pickedCount: 0 }).map((bundle) =>
              bundle.key === 'repos' ? { ...bundle, handed: 2, pickedCount: 0 } : bundle.key === 'mail-export' ? { ...bundle, handed: 1, pickedCount: 0 } : bundle,
            ),
            picked: { count: 0, bytes: 0, repos: 0 },
            left: { count: 22, bytes: 47769000 },
            batches: receivedThree.batches,
          }),
        ),
        http.get(apiAt(`${AT}/bundles/:key/entries`), ({ request }) => {
          asked.push(new URL(request.url).search)
          return HttpResponse.json(personalEntries)
        }),
      ],
      '?view=left',
    )
    await page.findByTestId('survey-head')
    const view = page.getByTestId('real-survey')
    await waitFor(() => expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('다운로드에 둔 것'))
    // 모두 넘긴 무더기는 빠진다
    const keys = page.getAllByTestId('bundle-row').map((item) => item.getAttribute('data-bundle'))
    expect(keys).not.toContain('docs-recent')
    expect(keys).not.toContain('repos')
    expect(keys).toContain('personal')
    expect(page.queryByTestId('bundle-group-receive')).not.toBeInTheDocument()
    expect(page.getByTestId('survey-total')).toHaveTextContent('둔 것 22')
    expect(within(view).getByRole('link', { name: '전체 결과 보기' })).toHaveAttribute('href', `/ingest/surveys/${SURVEY_ID}`)

    fireEvent.click(within(row('personal')).getByTestId('bundle-expand'))
    await within(row('personal')).findAllByTestId('entry-row')
    expect(asked).toEqual(['?page=1&pageSize=50&state=left'])
  })
})

describe('살펴보기 화면의 작은 확인들', () => {
  const place = { label: '도서관 운영문서', path: 'C:\\sandbox\\자료\\도서관 운영문서', kind: 'picked' as const, cloud: null }

  it('정돈된 폴더라도 두는 쪽으로 나눈 것이 있으면 그 수를 알리고, 첫 단추는 확실한 것만 받기다', async () => {
    const received: unknown[] = []
    const kept = bundlesWith('docs-recent', { count: 11, pickedCount: 11 }).filter((bundle) => ['docs-recent', 'duplicates', 'unknown', 'system'].includes(bundle.key))
    open([
      getJson(AT, surveyDone({ verdict: 'tidy', verdictReason: '종류가 2가지입니다.', total: { count: 17, bytes: 900000, oldest: null }, bundles: kept, picked: { count: 11, bytes: 800000, repos: 0 }, left: { count: 17, bytes: 900000 } }, { place })),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json(receivedThree)
      }),
    ])
    const note = await page.findByTestId('survey-held-note')
    // 복사본 2 + 모르는 것 2. 고를 수 없는 줄(임시·잠금·비밀 값 파일)은 통째로 받아도 들어오지 않으므로 세지 않는다.
    expect(note).toHaveAttribute('data-value', '4')
    expect(note).toHaveTextContent('이미 가진 것과 같은 것, 복사본 2 · 무엇인지 모르는 것 2')
    expect(note).toHaveTextContent('통째로 받으면 이것도 함께 들어옵니다')
    expect(page.getByTestId('survey-whole')).toHaveTextContent('두는 것까지 통째로 받기')
    expect(page.getByTestId('survey-sure')).toHaveTextContent('확실한 것만 받기(11개)')
    fireEvent.click(page.getByTestId('survey-sure'))
    await page.findByTestId('survey-started')
    expect(received).toEqual([{}])
  })

  it('판정이 정돈된 폴더로 와도 개인 서류로 보이는 것이 있으면 통째로 받기를 첫 단추로 내지 않고 무더기를 펴서 보인다', async () => {
    const received: unknown[] = []
    const kept = bundlesWith('docs-recent', { count: 30, pickedCount: 30 }).filter((bundle) => ['docs-recent', 'personal'].includes(bundle.key))
    open([
      getJson(AT, surveyDone({ verdict: 'tidy', verdictReason: '종류가 2가지입니다.', total: { count: 32, bytes: 900000, oldest: null }, bundles: kept, picked: { count: 30, bytes: 800000, repos: 0 }, left: { count: 32, bytes: 900000 } }, { place })),
      http.post(apiAt(`${AT}/receive`), async ({ request }) => {
        received.push(await request.json())
        return HttpResponse.json(receivedThree)
      }),
    ])
    expect(await page.findByTestId('survey-bundles')).toBeInTheDocument()
    expect(page.queryByTestId('survey-tidy')).not.toBeInTheDocument()
    expect(page.queryByTestId('survey-whole')).not.toBeInTheDocument()
    expect(page.getByTestId('survey-verdict')).toHaveTextContent('개인 서류로 보이는 것이 있습니다 — 개인 서류로 보이는 것이 2개입니다.')
    expect(row('personal')).toBeInTheDocument()
    // 통째로 받기는 한 번 더 물은 뒤에만, 개인 서류가 몇 개 들어오는지 알리고 나간다.
    fireEvent.click(page.getByTestId('survey-whole-ask'))
    const warning = page.getByTestId('survey-whole-warning')
    expect(warning).toHaveAttribute('data-personal', '2')
    expect(warning).toHaveTextContent('개인 서류로 보이는 것 2개도 복사되고 찾기에 나옵니다')
    expect(received).toHaveLength(0)
  })

  it('고를 수 있는 것이 남지 않았으면 통째로 받기를 다시 내지 않는다', async () => {
    const handedAll = bundlesWith('docs-recent', { count: 4, handed: 4, pickedCount: 0 }).filter((bundle) => ['docs-recent', 'system'].includes(bundle.key))
    open([
      getJson(AT, surveyDone({ verdict: 'tidy', verdictReason: '종류가 1가지입니다.', total: { count: 6, bytes: 1000, oldest: null }, bundles: handedAll, picked: { count: 0, bytes: 0, repos: 0 }, left: { count: 2, bytes: 0 }, batches: [{ ...receivedThree.batches[0]!, kind: 'whole', count: null }] }, { place })),
    ])
    await page.findByTestId('survey-verdict')
    expect(page.queryByTestId('survey-whole')).not.toBeInTheDocument()
    expect(page.queryByTestId('survey-whole-ask')).not.toBeInTheDocument()
    expect(page.getByTestId('survey-total')).toHaveTextContent('둔 것 2')
  })

  it('이 곳에서 이미 받은 것이 있으면 아무것도 받지 않았다고만 하지 않는다', async () => {
    open([getJson(AT, surveyDone({ already: 9, left: { count: 22, bytes: 47769000 } }))])
    const total = await page.findByTestId('survey-total')
    expect(within(total).getByTestId('survey-already')).toHaveAttribute('data-value', '9')
    expect(total).toHaveTextContent('이 곳에서 이미 받은 것 9 · 이번 살펴보기에서는 아무것도 받지 않았습니다')
  })

  it('견주는 동안에는 견준 파일 수와 후보 수를 보인다', async () => {
    open([getJson(AT, { ...surveyRunning, progress: { files: 5200, folders: 310, current: null, step: 'comparing', compared: 12, candidates: 480 } })])
    const compare = await page.findByTestId('survey-progress-compare')
    expect(compare).toHaveAttribute('data-value', '12')
    expect(compare).toHaveTextContent('견준 파일 12 · 후보 480')
    expect(page.getByTestId('survey-progress-count')).toHaveTextContent('같은 것이 있는지 견주는 중')
  })

  it('받은 뒤 둔 것이 줄어 보고 있던 쪽이 끝을 넘으면 마지막 쪽으로 당긴다', async () => {
    const now = { total: 120 }
    const pages: number[] = []
    open(
      [
        getJson(AT, surveyDone()),
        http.get(apiAt(`${AT}/bundles/:key/entries`), ({ request }) => {
          const pageNo = Number(new URL(request.url).searchParams.get('page'))
          pages.push(pageNo)
          const last = Math.max(1, Math.ceil(now.total / 50))
          return HttpResponse.json({ key: 'docs-old', total: now.total, page: pageNo, pageSize: 50, rows: pageNo > last ? [] : [entry({ seq: 100 + pageNo, name: `옛 보고 ${pageNo}.pdf`, why: '1년 넘게 고치지 않음' })] })
        }),
        http.put(apiAt(`${AT}/selection`), () => HttpResponse.json(surveyDone())),
      ],
      '?view=left',
    )
    await page.findByTestId('survey-bundles')
    fireEvent.click(within(row('docs-old')).getByTestId('bundle-expand'))
    const entries = await within(row('docs-old')).findByTestId('bundle-entries')
    await within(entries).findByTestId('entries-page')
    fireEvent.click(within(entries).getByTestId('entries-next'))
    await waitFor(() => expect(within(entries).getByTestId('entries-page')).toHaveAttribute('data-value', '2'))
    fireEvent.click(within(entries).getByTestId('entries-next'))
    await waitFor(() => expect(within(entries).getByTestId('entries-page')).toHaveAttribute('data-value', '3'))
    // 3쪽의 20줄을 받아 100줄이 남았다고 치고, 목록을 다시 묻게 한다(낱개 선택을 하면 목록을 다시 읽는다).
    now.total = 100
    fireEvent.click(within(entries).getByTestId('entry-check'))
    await waitFor(() => expect(within(entries).getByTestId('entries-page')).toHaveAttribute('data-value', '2'))
    expect(within(entries).getByTestId('entries-page')).toHaveTextContent('2 / 2쪽 · 모두 100줄')
    expect(within(entries).getByTestId('entry-row')).toHaveAttribute('data-seq', '102')
    expect(within(entries).queryByText('이 무더기에는 둔 것이 없습니다.')).not.toBeInTheDocument()
  })
})
