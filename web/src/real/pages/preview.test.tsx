import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { delay, http, HttpResponse, type RequestHandler } from 'msw'
import { describe, expect, it } from 'vitest'
import { BATCH_ID, SOURCE_ID, batch, preview, received, sourceDetail, status, statusBatch } from '../test/fixtures'
import type { SourceView } from '@/api/sources'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'

const AT = `/ingest/sources/${SOURCE_ID}/preview`

interface Calls {
  previews: unknown[]
  receives: unknown[]
}

function handlers(
  calls: Calls,
  options: {
    preview?: () => Response | Promise<Response>
    receive?: () => Response | Promise<Response>
    batches?: ReturnType<typeof statusBatch>[]
    storage?: 'copied' | 'referenced'
    source?: Partial<SourceView>
  } = {},
): RequestHandler[] {
  return [
    getJson('/v1/status', status(options.batches ?? [])),
    getJson(`/sources/${SOURCE_ID}`, sourceDetail({ storage: options.storage ?? 'copied', ...options.source })),
    getJson(`/batches/${BATCH_ID}`, batch()),
    http.post(apiAt(`/v1/sources/${SOURCE_ID}/preview`), async ({ request }) => {
      calls.previews.push(await request.json())
      return (await options.preview?.()) ?? HttpResponse.json(preview)
    }),
    http.post(apiAt(`/v1/sources/${SOURCE_ID}/receive`), async ({ request }) => {
      calls.receives.push(await request.json())
      return (await options.receive?.()) ?? HttpResponse.json(received)
    }),
  ]
}

function newCalls(): Calls {
  return { previews: [], receives: [] }
}

describe('미리 보기와 받기', () => {
  it('서버가 훑어 본 숫자와 빼는 사유를 그대로 보인다', async () => {
    const calls = newCalls()
    renderRealApp(AT, handlers(calls))
    const result = await page.findByTestId('preview-result')
    expect(await within(result).findByTestId('preview-total')).toHaveTextContent(
      '그 자리에 있는 것 21개(24.7KB) → 받을 대상 18개(24.7KB)',
    )
    expect(result).toHaveTextContent('폴더를 하나씩 걸어서 훑었습니다.')
    const skipped = within(result).getByTestId('preview-skipped')
    expect(skipped).toHaveTextContent('0바이트 파일 · 1개 · 0B')
    expect(skipped).toHaveTextContent('운영체제·편집기 임시 파일 · 2개')
    expect(within(result).getByTestId('preview-extra')).toHaveTextContent('받으면 보관소가 늘어나는 용량: 24.7KB')
    expect(result).not.toHaveTextContent('git 저장소')
    expect(calls.previews).toEqual([{}])
    expect(page.queryByTestId('preview-big')).not.toBeInTheDocument()

    const source = page.getByTestId('preview-source')
    await waitFor(() => expect(source).toHaveTextContent('library-docs'))
    expect(source).toHaveTextContent("받지 않고 나가도 목록에 '아직 받지 않음'으로 남습니다")
    // 스스로 다시 훑지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(calls.previews).toHaveLength(1)
  })

  it('기본 보관 방식의 설명은 수집 경로의 기본값을 따른다', async () => {
    const first = renderRealApp(AT, handlers(newCalls(), { storage: 'copied' }))
    const copied = await page.findByTestId('preview-storage')
    await waitFor(() => expect(copied).toHaveTextContent('보통 파일은 복사해서 보관합니다.'))
    first.unmount()

    renderRealApp(AT, handlers(newCalls(), { storage: 'referenced' }))
    const referenced = await page.findByTestId('preview-storage')
    await waitFor(() =>
      expect(referenced).toHaveTextContent('위치만 기억합니다(git 저장소와 동기화 폴더의 기본값).'),
    )
  })

  it('보관 방식을 바꾸면 storage 를 넣어 다시 훑고, 받기 시작이 고른 값만 보낸 뒤 묶음 주소로 간다', async () => {
    const calls = newCalls()
    const { router } = renderRealApp(AT, handlers(calls))
    await page.findByTestId('preview-total')

    fireEvent.click(page.getByRole('radio', { name: /모두 위치만 기억/ }))
    await waitFor(() => expect(calls.previews).toEqual([{}, { storage: 'reference' }]))
    await page.findByTestId('preview-total')

    fireEvent.click(page.getByRole('checkbox', { name: '내용을 처음부터 다시 비교하기(느림)' }))
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toEqual([{ storage: 'reference', rehash: true }])
  })

  it('아무것도 고르지 않으면 받기 본문은 빈 값({})이다', async () => {
    const calls = newCalls()
    const { router } = renderRealApp(AT, handlers(calls))
    await page.findByTestId('preview-total')
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toEqual([{}])
  })

  it('파일 하나만 넣은 경우 범위(scope)를 미리 보기와 받기에 함께 보낸다', async () => {
    const calls = newCalls()
    const { router } = renderRealApp(`${AT}?scope=${encodeURIComponent('규정/연체료 규정.docx')}`, handlers(calls))
    await page.findByTestId('preview-total')
    expect(page.getByTestId('preview-source')).toHaveTextContent('이 파일만: 규정/연체료 규정.docx')
    expect(calls.previews).toEqual([{ scope: '규정/연체료 규정.docx' }])
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toEqual([{ scope: '규정/연체료 규정.docx' }])
  })

  it('이 수집 경로에 움직이는 묶음이 있으면 받기 단추가 잠기고 진행 보기 링크가 보인다', async () => {
    const calls = newCalls()
    renderRealApp(AT, handlers(calls, { batches: [statusBatch({ batchNo: 4 })] }))
    await page.findByTestId('preview-total')
    const moving = await page.findByTestId('preview-moving')
    expect(moving).toHaveTextContent('지금 받는 중입니다(묶음 #4)')
    expect(within(moving).getByRole('link', { name: '진행 보기' })).toHaveAttribute(
      'href',
      `/ingest/batches/${BATCH_ID}`,
    )
    expect(page.getByRole('button', { name: '받기 시작' })).toBeDisabled()
  })

  it('다른 수집 경로의 묶음은 이 단추를 잠그지 않는다', async () => {
    renderRealApp(AT, handlers(newCalls(), { batches: [statusBatch({ sourceId: 'src_other' })] }))
    await page.findByTestId('preview-total')
    await waitFor(() => expect(page.getByTestId('real-top-status')).toHaveTextContent('묶음 #1'))
    expect(page.getByRole('button', { name: '받기 시작' })).toBeEnabled()
    expect(page.queryByTestId('preview-moving')).not.toBeInTheDocument()
  })

  it('멈춘 묶음만 있으면 잠기지 않고, 멈춰 있다는 링크만 보인다', async () => {
    const stopped = statusBatch({
      batchNo: 2,
      stage: 'reading',
      jobs: { total: 9, done: 8, failed: 0, blocked: 1, active: 0 },
    })
    renderRealApp(AT, handlers(newCalls(), { batches: [stopped] }))
    await page.findByTestId('preview-total')
    expect(await page.findByTestId('preview-stopped')).toHaveTextContent('앞의 묶음 #2 이 끝나지 않고 멈춰 있습니다')
    expect(page.getByRole('button', { name: '받기 시작' })).toBeEnabled()
    expect(page.queryByTestId('preview-moving')).not.toBeInTheDocument()
  })

  it('받을 것이 많으면 눈에 띄는 경고를 보인다', async () => {
    const big = { ...preview, receive: { count: 12000, bytes: 5_000_000 }, extraBytes: 5_000_000 }
    const first = renderRealApp(AT, handlers(newCalls(), { preview: () => HttpResponse.json(big) }))
    expect(await page.findByTestId('preview-big')).toHaveTextContent(
      '많은 양입니다: 받을 대상 12,000개, 보관소가 5MB 늘어납니다. 받는 도중에는 멈출 수 없습니다. 끝난 뒤에 묶음을 되돌릴 수 있습니다.',
    )
    first.unmount()

    const heavy = { ...preview, extraBytes: 2_500_000_000 }
    renderRealApp(AT, handlers(newCalls(), { preview: () => HttpResponse.json(heavy) }))
    expect(await page.findByTestId('preview-big')).toHaveTextContent('보관소가 2.5GB 늘어납니다')
  })

  it('받을 대상이 없어도 받기 단추는 그대로 둔다', async () => {
    const nothing = { ...preview, receive: { count: 0, bytes: 0 }, extraBytes: 0 }
    renderRealApp(AT, handlers(newCalls(), { preview: () => HttpResponse.json(nothing) }))
    expect(await page.findByTestId('preview-nothing')).toHaveTextContent('받을 대상이 없습니다')
    expect(page.getByRole('button', { name: '받기 시작' })).toBeEnabled()
    expect(page.queryByTestId('preview-includes-had')).not.toBeInTheDocument()
  })

  it("이미 받은 적 있는 수집 경로: 받을 대상에 이미 받은 것이 들어 있다고 알리고, '새로 받을 것이 없다'고 하지 않는다", async () => {
    // 바뀐 것이 없어도 서버의 receive.count 는 훑어서 빼지 않은 파일 수 그대로다(extraBytes 만 0).
    const same = { ...preview, extraBytes: 0 }
    renderRealApp(AT, handlers(newCalls(), { preview: () => HttpResponse.json(same) }))
    const note = await page.findByTestId('preview-includes-had')
    expect(note).toHaveTextContent(
      "받을 대상에는 이미 받은 것도 들어 있습니다. 이 가운데 바뀐 것만 새로 받습니다. 몇 개가 새것인지는 받아 봐야 압니다(영수증의 '이미 있던 것'에 나옵니다).",
    )
    expect(page.getByTestId('preview-total')).toHaveTextContent('받을 대상 18개')
    expect(page.getByTestId('preview-result')).not.toHaveTextContent('받을 것')
    expect(page.queryByTestId('preview-nothing')).not.toBeInTheDocument()
  })

  it('아직 받은 적 없는 수집 경로에는 그 덧말이 없다', async () => {
    renderRealApp(AT, handlers(newCalls(), { source: { lastReceivedAt: null } }))
    await page.findByTestId('preview-total')
    await waitFor(() => expect(page.getByTestId('preview-source')).toHaveTextContent('library-docs'))
    expect(page.queryByTestId('preview-includes-had')).not.toBeInTheDocument()
  })

  it('다시 훑는 동안에는(앞의 숫자가 남아 있어도) 받기 단추와 보관 방식이 잠긴다', async () => {
    const calls = newCalls()
    let scans = 0
    renderRealApp(
      AT,
      handlers(calls, {
        preview: async () => {
          scans += 1
          if (scans >= 2) await delay(400)
          return HttpResponse.json(preview)
        },
      }),
    )
    await page.findByTestId('preview-total')
    expect(page.getByRole('button', { name: '받기 시작' })).toBeEnabled()

    fireEvent.click(page.getByRole('button', { name: '다시 훑기' }))
    const scanning = await page.findByTestId('preview-scanning')
    expect(scanning).toHaveTextContent('훑는 중입니다.')
    // 재 보지 않은 속도를 약속하지 않는다.
    expect(scanning).not.toHaveTextContent('30,000')
    expect(page.getByRole('button', { name: '받기 시작' })).toBeDisabled()
    expect(page.getByRole('button', { name: '다시 훑기' })).toBeDisabled()
    for (const radio of page.getAllByRole('radio')) expect(radio).toBeDisabled()

    await page.findByTestId('preview-total')
    expect(page.getByRole('button', { name: '받기 시작' })).toBeEnabled()
    expect(calls.receives).toHaveLength(0)
  })

  it('받기 요청을 보내는 동안에는 단추와 보관 방식이 잠긴다', async () => {
    const calls = newCalls()
    const { router } = renderRealApp(
      AT,
      handlers(calls, {
        receive: async () => {
          await delay(400)
          return HttpResponse.json(received)
        },
      }),
    )
    await page.findByTestId('preview-total')
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    const busy = await page.findByRole('button', { name: '훑는 중…' })
    expect(busy).toBeDisabled()
    for (const radio of page.getAllByRole('radio')) expect(radio).toBeDisabled()
    expect(page.getByRole('checkbox', { name: '내용을 처음부터 다시 비교하기(느림)' })).toBeDisabled()
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toHaveLength(1)
  })

  it("'받기 시작'을 같은 순간에 두 번 눌러도 요청은 한 번만 나가고 묶음 화면으로 간다", async () => {
    const calls = newCalls()
    let asked = 0
    const { router } = renderRealApp(
      AT,
      handlers(calls, {
        // 서버처럼: 첫 요청만 받고, 겹친 요청은 409 로 막는다.
        receive: async () => {
          asked += 1
          if (asked >= 2) return fail(409, '이 수집 경로는 지금 훑는 중입니다. 잠시 뒤에 다시 해 주세요.')
          await delay(100)
          return HttpResponse.json(received)
        },
      }),
    )
    await page.findByTestId('preview-total')
    const button = page.getByRole('button', { name: '받기 시작' })
    // 화면이 다시 그려지기 전에(단추가 잠기기 전에) 이어서 누른다.
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toEqual([{}])
    expect(page.queryByText(/지금 훑는 중입니다/)).not.toBeInTheDocument()
  })

  it('받기가 실패한 뒤에는 다시 누를 수 있다(보내는 중 깃발이 풀린다)', async () => {
    const calls = newCalls()
    let asked = 0
    const { router } = renderRealApp(
      AT,
      handlers(calls, {
        receive: () => {
          asked += 1
          return asked === 1 ? fail(409, '지금은 할 수 없습니다: 장부를 쓸 수 없습니다') : HttpResponse.json(received)
        },
      }),
    )
    await page.findByTestId('preview-total')
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    await page.findByText(/장부를 쓸 수 없습니다/)
    fireEvent.click(await page.findByRole('button', { name: '받기 시작' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/ingest/batches/${BATCH_ID}`))
    expect(calls.receives).toHaveLength(2)
  })

  it('부품이 막힌 409 는 서버의 문장만 보이고 진행 보기 링크를 만들지 않는다', async () => {
    const message = '지금은 할 수 없습니다: 장부를 쓸 수 없습니다'
    const calls = newCalls()
    const { router } = renderRealApp(AT, handlers(calls, { receive: () => fail(409, message) }))
    await page.findByTestId('preview-total')
    fireEvent.click(page.getByRole('button', { name: '받기 시작' }))
    const alerts = await page.findAllByRole('alert')
    expect(alerts.some((alert) => alert.textContent?.includes(message))).toBe(true)
    expect(page.queryByRole('link', { name: '진행 보기' })).not.toBeInTheDocument()
    expect(router.state.location.pathname).toBe(AT)
  })

  it('훑기가 실패하면(등록 뒤 폴더가 사라짐) 숫자 대신 서버의 문장과 도움말을 보이고 받기를 막는다', async () => {
    const message = '수집 경로의 뿌리를 찾을 수 없습니다: D:/없는/폴더'
    renderRealApp(AT, handlers(newCalls(), { preview: () => fail(404, message) }))
    const result = await page.findByTestId('preview-result')
    const alert = await within(result).findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert).toHaveTextContent('폴더를 옮겼거나 드라이브가 빠졌는지 확인해 주세요.')
    expect(within(result).queryByTestId('preview-total')).not.toBeInTheDocument()
    expect(page.getByRole('button', { name: '받기 시작' })).toBeDisabled()
  })

  it("'다시 훑기'를 누르면 같은 조건으로 한 번 더 훑는다", async () => {
    const calls = newCalls()
    renderRealApp(AT, handlers(calls))
    await page.findByTestId('preview-total')
    fireEvent.click(page.getByRole('button', { name: '다시 훑기' }))
    await waitFor(() => expect(calls.previews).toEqual([{}, {}]))
  })
})
