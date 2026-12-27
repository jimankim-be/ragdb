import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { QuarantineResponse, QuarantineRow } from '../api/quarantine'
import { SOURCE_ID, home, status } from '../test/fixtures'
import { apiAt, getJson, renderRealApp } from '../test/render'

/** 표본 값은 모두 지어낸 것이고, 가린 꼴만 있다 */
const LIST_ROW: QuarantineRow = {
  itemId: 'itm_list',
  fileName: '회원 명부.md',
  path: '회원/회원 명부.md',
  sourceId: SOURCE_ID,
  sourceName: 'library-docs',
  state: 'pending',
  decidedAt: null,
  quarantinedAt: '2026-12-25T01:00:00.000Z',
  findings: [
    {
      ruleId: 'kr-rrn',
      label: '주민등록번호 꼴',
      type: 'rrn',
      kind: 'sensitive',
      count: 2,
      distinct: 2,
      confidence: 'high',
      samples: [
        { line: 5, masked: '90****-*******' },
        { line: 6, masked: '85****-*******' },
      ],
    },
  ],
}

const CONTACT_ROW: QuarantineRow = {
  itemId: 'itm_contact',
  fileName: '연락처.txt',
  path: '회원/연락처.txt',
  sourceId: SOURCE_ID,
  sourceName: 'library-docs',
  state: 'pending',
  decidedAt: null,
  quarantinedAt: '2026-12-25T01:00:00.000Z',
  findings: [
    {
      ruleId: 'kr-mobile-phone',
      label: '휴대전화 번호',
      type: 'phone',
      kind: 'sensitive',
      count: 6,
      distinct: 6,
      confidence: 'medium',
      samples: [{ line: 1, masked: '010-****-0001' }],
    },
  ],
}

const KEY_ROW: QuarantineRow = {
  itemId: 'itm_key',
  fileName: 'backup.conf',
  path: '설정/backup.conf',
  sourceId: SOURCE_ID,
  sourceName: 'library-docs',
  state: 'pending',
  decidedAt: null,
  quarantinedAt: null,
  findings: [
    { ruleId: 'pem-private-key', label: 'PEM 개인 키 머리글', type: 'api-key', kind: 'secret', count: 1, distinct: 1, confidence: 'high', samples: [] },
  ],
}

function listOf(rows: QuarantineRow[], over: Partial<QuarantineResponse> = {}): QuarantineResponse {
  return {
    counts: { pending: rows.length, masked: 0, kept: 0 },
    rules: [...new Map(rows.flatMap((row) => row.findings).map((finding) => [finding.ruleId, { ruleId: finding.ruleId, label: finding.label, kind: finding.kind, items: 1 }])).values()],
    sources: [{ sourceId: SOURCE_ID, name: 'library-docs', items: rows.length }],
    ruleSources: rows.flatMap((row) => row.findings.map((finding) => ({ sourceId: row.sourceId, ruleId: finding.ruleId, items: 1, onlyThis: 1 }))),
    rulesOff: [],
    unscreened: 0,
    total: rows.length,
    limit: 100,
    offset: 0,
    rows,
    ...over,
  }
}

/** 목록 요청의 주소와 쓰기 요청의 본문을 모은다. 쓰기 뒤에는 after 의 목록을 준다 */
function handlers(before: QuarantineResponse, after: QuarantineResponse = before) {
  const seen: { urls: URL[]; bodies: { path: string; body: unknown }[] } = { urls: [], bodies: [] }
  const write = (path: string, answer: unknown) =>
    http.post(apiAt(path), async ({ request }) => {
      seen.bodies.push({ path, body: await request.json() })
      return HttpResponse.json(answer as Record<string, unknown>)
    })
  return {
    seen,
    list: [
      getJson('/v1/status', status()),
      getJson('/home', home()),
      http.get(apiAt('/v1/quarantine'), ({ request }) => {
        seen.urls.push(new URL(request.url))
        return HttpResponse.json(seen.bodies.length === 0 ? before : after)
      }),
      write('/v1/quarantine/decide', { decision: 'keep', changed: 2, skipped: 0, indexed: 2, unindexed: 0 }),
      write('/v1/quarantine/rules', { sourceId: SOURCE_ID, ruleId: 'kr-mobile-phone', off: true, released: 1, requarantined: 0 }),
      write('/v1/quarantine/rescan', { checked: 3, quarantined: 1, remaining: 0 }),
    ],
  }
}

describe('격리 구역', () => {
  it('무엇이 왜 걸렸는지(가린 값과 줄 번호)를 보이고, 메뉴에 제 자리가 있다', async () => {
    const { list } = handlers(listOf([LIST_ROW, CONTACT_ROW, KEY_ROW]))
    renderRealApp('/organize/quarantine', list)
    const view = await page.findByTestId('real-quarantine')
    expect(page.queryByTestId('not-yet')).not.toBeInTheDocument()
    expect(within(page.getByTestId('real-menu')).getByRole('link', { name: '격리 구역' })).toHaveAttribute('href', '/organize/quarantine')

    expect(await within(view).findByTestId('quarantine-tab-pending')).toHaveTextContent('결정할 것 3')
    const row = within(view).getByTestId('quarantine-row-itm_list')
    expect(within(row).getByRole('link', { name: '회원 명부.md' })).toHaveAttribute('href', '/organize/items/itm_list')
    expect(row).toHaveTextContent('library-docs · 회원/회원 명부.md')
    expect(row).toHaveTextContent('주민등록번호 꼴 2곳')
    expect(row).toHaveTextContent('5번째 줄 90****-*******')
    expect(row).toHaveTextContent('6번째 줄 85****-*******')
    expect(within(view).getByTestId('quarantine-row-itm_contact')).toHaveTextContent('모양만 보고 판단')
    expect(within(view).getByTestId('quarantine-row-itm_contact')).toHaveTextContent('외 5개')
    expect(within(view).getByTestId('quarantine-row-itm_key')).toHaveTextContent('원본 파일에서 찾음(줄 위치는 모름)')
    expect(within(view).getByRole('link', { name: '자료 목록' })).toHaveAttribute('href', '/organize/items?state=failed')
  })

  it('여러 건을 골라 한 번에 풀고, 알림에서 되돌릴 수 있다', async () => {
    const { list, seen } = handlers(listOf([LIST_ROW, CONTACT_ROW]), listOf([]))
    renderRealApp('/organize/quarantine', list)
    const view = await page.findByTestId('real-quarantine')
    const bulk = await within(view).findByTestId('quarantine-bulk')
    expect(within(bulk).getByRole('button', { name: '괜찮음 — 찾기에 넣기' })).toBeDisabled()

    fireEvent.click(within(bulk).getByRole('checkbox'))
    expect(within(bulk).getByTestId('quarantine-picked')).toHaveTextContent('고른 것 2건')
    fireEvent.click(within(bulk).getByRole('button', { name: '괜찮음 — 찾기에 넣기' }))

    const notice = await within(view).findByTestId('quarantine-notice')
    expect(notice).toHaveTextContent('2건을 괜찮음으로 풀었습니다')
    expect(seen.bodies[0]).toEqual({ path: '/v1/quarantine/decide', body: { itemIds: ['itm_list', 'itm_contact'], decision: 'keep' } })
    expect(await within(view).findByTestId('quarantine-empty')).toHaveTextContent('결정할 자료가 없습니다.')

    fireEvent.click(within(notice).getByRole('button', { name: '되돌리기' }))
    await waitFor(() => expect(seen.bodies).toHaveLength(2))
    expect(seen.bodies[1]).toEqual({ path: '/v1/quarantine/decide', body: { itemIds: ['itm_list', 'itm_contact'], decision: 'pending' } })
  })

  it('한 줄의 단추는 그 자료 하나에만 결정을 보낸다', async () => {
    const { list, seen } = handlers(listOf([LIST_ROW, CONTACT_ROW]))
    renderRealApp('/organize/quarantine', list)
    const row = await page.findByTestId('quarantine-row-itm_contact')
    fireEvent.click(within(row).getByRole('button', { name: '계속 가리기' }))
    await waitFor(() => expect(seen.bodies).toHaveLength(1))
    expect(seen.bodies[0]).toEqual({ path: '/v1/quarantine/decide', body: { itemIds: ['itm_contact'], decision: 'mask' } })
  })

  it('규칙 끄기는 풀리는 건수를 먼저 알리고, 꺼 둔 규칙은 다시 켤 수 있다', async () => {
    const off = { sourceId: SOURCE_ID, sourceName: 'library-docs', ruleId: 'kr-mobile-phone', label: '휴대전화 번호', offAt: '2026-12-25T02:00:00.000Z' }
    const { list, seen } = handlers(listOf([LIST_ROW, CONTACT_ROW]), listOf([LIST_ROW], { rulesOff: [off] }))
    renderRealApp('/organize/quarantine', list)
    const row = await page.findByTestId('quarantine-row-itm_contact')
    fireEvent.click(within(row).getByRole('button', { name: '이 수집 경로에서 이 규칙 끄기' }))
    const ask = within(row).getByTestId('quarantine-ask-off')
    expect(ask).toHaveTextContent('이 규칙으로만 걸린 자료 1건이 풀려 찾기에 들어가고')
    expect(seen.bodies).toHaveLength(0)

    fireEvent.click(within(ask).getByRole('button', { name: '규칙 끄기' }))
    expect(await page.findByTestId('quarantine-notice')).toHaveTextContent("'library-docs'에서 '휴대전화 번호' 규칙을 껐습니다. 풀려서 찾기에 들어간 자료 1건.")
    expect(seen.bodies[0]).toEqual({ path: '/v1/quarantine/rules', body: { sourceId: SOURCE_ID, ruleId: 'kr-mobile-phone', off: true } })

    const offList = await page.findByTestId('quarantine-rules-off')
    fireEvent.click(within(offList).getByRole('button', { name: '다시 켜기' }))
    await waitFor(() => expect(seen.bodies).toHaveLength(2))
    expect(seen.bodies[1]?.body).toEqual({ sourceId: SOURCE_ID, ruleId: 'kr-mobile-phone', off: false })
  })

  it('상태 탭과 걸린 이유로 거르면 그 조건으로 다시 묻는다. 검사하지 않은 자료가 있을 때만 검사 단추가 보인다', async () => {
    const { list, seen } = handlers(listOf([LIST_ROW, CONTACT_ROW], { unscreened: 3 }), listOf([LIST_ROW, CONTACT_ROW]))
    renderRealApp('/organize/quarantine', list)
    const view = await page.findByTestId('real-quarantine')
    await within(view).findByTestId('quarantine-bulk')
    expect(seen.urls[0]?.searchParams.get('state')).toBe('pending')

    fireEvent.click(within(within(view).getByTestId('quarantine-filters')).getByRole('button', { name: '주민등록번호 꼴 1' }))
    await waitFor(() => expect(seen.urls.at(-1)?.searchParams.get('rule')).toBe('kr-rrn'))
    fireEvent.click(within(view).getByTestId('quarantine-tab-masked'))
    await waitFor(() => expect(seen.urls.at(-1)?.searchParams.get('state')).toBe('masked'))
    expect(seen.urls.at(-1)?.searchParams.has('rule')).toBe(false)

    const unscreened = within(view).getByTestId('quarantine-unscreened')
    expect(unscreened).toHaveTextContent('아직 검사하지 않은 자료가 3건')
    fireEvent.click(within(unscreened).getByRole('button', { name: '지금 검사' }))
    expect(await within(view).findByTestId('quarantine-notice')).toHaveTextContent('3건을 검사했습니다. 새로 가려진 자료 1건.')
    await waitFor(() => expect(within(view).queryByTestId('quarantine-unscreened')).not.toBeInTheDocument())
  })
})
