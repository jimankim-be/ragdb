import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { BATCH_ID, batch, status } from '../../test/fixtures'
import { apiAt, basics, getJson, renderRealApp } from '../../test/render'
import { SURVEY_ID, surveyList } from '../../test/survey-fixtures'

describe('둔 것 목록', () => {
  it('살펴본 곳마다 한 줄로, 둔 개수와 여는 링크를 보인다', async () => {
    const asked: string[] = []
    renderRealApp('/ingest/left', [
      getJson('/v1/status', status()),
      http.get(apiAt('/v1/surveys'), ({ request }) => {
        asked.push(new URL(request.url).search)
        return HttpResponse.json(surveyList)
      }),
    ])
    const view = await page.findByTestId('real-left')
    const line = await within(view).findByTestId('left-row')
    expect(asked).toEqual([''])
    expect(line).toHaveAttribute('data-survey-id', SURVEY_ID)
    expect(line).toHaveTextContent('다운로드')
    expect(line).toHaveTextContent('전체 31 · 받기로 넘긴 것 9')
    const count = within(line).getByTestId('left-count')
    expect(count).toHaveAttribute('data-value', '22')
    expect(count).toHaveTextContent('22')
    expect(within(line).getByTestId('left-open')).toHaveAttribute('href', `/ingest/surveys/${SURVEY_ID}?view=left`)
    expect(within(view).queryByTestId('left-empty')).not.toBeInTheDocument()
  })

  it('둔 것이 없으면 그렇게 알리고 넣기로 잇는다', async () => {
    renderRealApp('/ingest/left', [getJson('/v1/status', status()), getJson('/v1/surveys', { surveys: [] })])
    const empty = await page.findByTestId('left-empty')
    expect(empty).toHaveTextContent('둔 것이 없습니다.')
    expect(within(empty).getByRole('link', { name: '넣기' })).toHaveAttribute('href', '/ingest/drop')
  })

  it('메뉴에 넣기와 둔 것이 있다', async () => {
    renderRealApp('/ingest/left', [getJson('/v1/status', status()), getJson('/v1/surveys', { surveys: [] })])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '넣기' })).toHaveAttribute('href', '/ingest/drop')
    expect(within(menu).getByRole('link', { name: '둔 것' })).toHaveAttribute('href', '/ingest/left')
  })
})

describe('영수증에서 이어지는 길', () => {
  it("'카테고리 보기'와, 살펴보기에서 시작한 묶음이면 '둔 것 N개'를 보인다", async () => {
    const asked: string[] = []
    renderRealApp(`/ingest/batches/${BATCH_ID}`, [
      ...basics(),
      getJson(`/batches/${BATCH_ID}`, batch()),
      http.get(apiAt('/v1/surveys'), ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('batchId') ?? '')
        return HttpResponse.json(surveyList)
      }),
    ])
    const links = await page.findByTestId('batch-links')
    // 카테고리로 가는 길은 '이제 할 수 있는 것'에 있다(아래 링크 줄에 같은 곳으로 가는 링크를 또 두지 않는다).
    const next = page.getByTestId('batch-next')
    expect(within(next).getByTestId('batch-classify-link')).toHaveAttribute('href', '/categories')
    expect(within(next).getByTestId('batch-classify-link')).toHaveTextContent('카테고리 보기')
    expect(within(links).queryByTestId('batch-classify-link')).not.toBeInTheDocument()
    const left = await within(links).findByTestId('batch-left-link')
    expect(left).toHaveAttribute('href', `/ingest/surveys/${SURVEY_ID}?view=left`)
    expect(left).toHaveAttribute('data-value', '22')
    expect(left).toHaveTextContent('둔 것 22개')
    expect(asked).toEqual([BATCH_ID])
  })

  it("살펴보기에서 온 묶음이 아니면 '둔 것' 줄은 없다(목록을 받지 못해도 영수증은 그대로다)", async () => {
    renderRealApp(`/ingest/batches/${BATCH_ID}`, [...basics(), getJson(`/batches/${BATCH_ID}`, batch())])
    const links = await page.findByTestId('batch-links')
    expect(within(page.getByTestId('batch-next')).getByTestId('batch-classify-link')).toBeInTheDocument()
    await waitFor(() => expect(page.getByTestId('batch-receipt')).toBeInTheDocument())
    expect(within(links).queryByTestId('batch-left-link')).not.toBeInTheDocument()
  })
})
