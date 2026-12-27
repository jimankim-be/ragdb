import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { setActiveProject } from '../api/classify'
import type { DriftDoc, DriftFinding, DriftResponse } from '../api/drift'
import type { MailDetail, MailListResponse } from '../api/mail'
import { ITEM_ID, itemDetail, sourceList } from '../test/fixtures'
import { apiAt, getJson, quietServer, renderRealApp } from '../test/render'

/** 문서 어긋남 화면과 메일 화면. 값은 모두 가상(도서관 대출 서비스, .example 주소)이다 */

function finding(over: Partial<DriftFinding> = {}): DriftFinding {
  return {
    seq: 0,
    kind: 'function',
    name: 'waiveFee',
    nameKey: 'waivefee',
    line: 3,
    lineText: '연체료는 `waiveFee()` 로 면제합니다.',
    status: 'gone',
    confidence: 'high',
    sure: true,
    evidence: '전에는 loans/src/fee.ts 4번째 줄에 이 이름이 있었지만, 2026-12-25에 받은 판부터 보이지 않습니다.',
    lastSeen: { itemId: 'itm_code1', path: 'loans/src/fee.ts', line: 4, goneAt: '2026-12-25T01:00:00.000Z' },
    suggestion: null,
    decidedBy: 'rule',
    ignored: null,
    ...over,
  }
}

function doc(over: Partial<DriftDoc> = {}): DriftDoc {
  return {
    itemId: 'itm_doc1',
    fileName: '연체료 안내.md',
    path: 'loans/docs/연체료 안내.md',
    sourceName: '작업 폴더',
    repoName: 'loans',
    mentions: 10,
    present: 6,
    open: 2,
    ignored: 0,
    sure: 1,
    unsure: 1,
    findings: [finding(), finding({ seq: 1, kind: 'file', name: 'README.txt', nameKey: 'readme.txt', line: 9, status: 'absent', confidence: 'low', sure: false, evidence: '받은 자료에 이 경로의 파일이 없습니다.', lastSeen: null, lineText: null })],
    findingsTotal: 2,
    stale: { docAt: '2025-01-10T00:00:00.000Z', docBasis: 'commit', codeAt: '2026-12-01T00:00:00.000Z', codeBasis: 'commit', codeItemId: 'itm_code1', codePath: 'loans/src/fee.ts', gapDays: 690, sure: true, ignored: false },
    ...over,
  }
}

function drift(over: Partial<DriftResponse> = {}): DriftResponse {
  return {
    state: { codeFiles: 3, names: 12, docs: 2, pending: 0, staleGapDays: 90 },
    summary: { docs: 1, findings: 2, high: 1, stale: 1, ignored: 0, sure: 1, unsure: 1, sureDocs: 1, unsureDocs: 1, sureStale: 1 },
    total: 1,
    docs: [doc()],
    ...over,
  }
}

describe('문서 어긋남 화면', () => {
  it('문서마다 몇 번째 줄의 어떤 이름이 코드에 없는지, 마지막으로 보인 곳과 함께 보이고, 무시를 누르면 요청을 보냅니다', async () => {
    const sent: unknown[] = []
    const { router } = renderRealApp('/organize/drift', [
      ...quietServer(),
      // 서버와 같이 보기에 맞는 것만 준다.
      http.get(apiAt('/v1/drift'), ({ request }) => {
        const show = new URL(request.url).searchParams.get('show')
        const one = doc()
        const findings = one.findings.filter((row) => row.sure === (show === 'sure'))
        return HttpResponse.json(drift({ docs: [{ ...one, findings, findingsTotal: findings.length, stale: show === 'sure' ? one.stale : null }] }))
      }),
      http.post(apiAt('/v1/drift/ignore'), async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json({ changed: true })
      }),
    ])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '문서 어긋남' }).getAttribute('href')).toBe('/organize/drift')

    expect((await page.findByTestId('drift-summary')).textContent).toContain('문서 1개에서 코드와 다른 이름 1개, 오래됐을 수 있는 문서 1개')
    const card = page.getByTestId('drift-doc')
    expect(within(card).getByRole('link', { name: '연체료 안내.md' }).getAttribute('href')).toBe('/organize/items/itm_doc1')
    expect(page.getByTestId('drift-stale').textContent).toContain('690일 뒤')

    // 첫 화면은 근거가 있는 것만이고, 확인하지 못한 것은 수만 보입니다.
    const rows = within(page.getByTestId('drift-findings')).getAllByTestId('drift-finding')
    expect(rows).toHaveLength(1)
    const row = rows[0] as HTMLElement
    expect(within(row).getByRole('link', { name: '3번째 줄' }).getAttribute('href')).toBe('/organize/items/itm_doc1?line=3')
    expect(row.textContent).toContain('waiveFee')
    expect(row.textContent).toContain('코드에서 없어짐')
    expect(within(within(row).getByTestId('drift-last-seen')).getByRole('link').getAttribute('href')).toBe('/organize/items/itm_code1?line=4')
    expect(page.queryByText('README.txt')).toBeNull()

    fireEvent.click(within(row).getByRole('button', { name: '이 문서에서 무시' }))
    await waitFor(() => expect(sent).toEqual([{ itemId: 'itm_doc1', kind: 'function', nameKey: 'waivefee', name: 'waiveFee', ignored: true }]))
    fireEvent.click(within(row).getByRole('button', { name: '모든 문서에서 무시' }))
    await waitFor(() => expect(sent[1]).toEqual({ itemId: null, kind: 'function', nameKey: 'waivefee', name: 'waiveFee', ignored: true }))

    fireEvent.click(page.getByRole('tab', { name: '확인하지 못한 것 1' }))
    expect(await page.findByText('README.txt')).toBeTruthy()
    expect(page.queryByText('waiveFee')).toBeNull()
    expect(page.getByTestId('drift-finding').textContent).toContain('코드에서 찾지 못함')
    expect(router.state.location.search).toBe('?show=unsure')
  })

  it('고른 프로젝트에 코드가 없으면 넣기가 아니라 그 프로젝트에 저장소를 더하는 곳으로 보냅니다', async () => {
    setActiveProject('prj_loan')
    try {
      const none = { docs: 0, findings: 0, high: 0, stale: 0, ignored: 0, sure: 0, unsure: 0, sureDocs: 0, unsureDocs: 0, sureStale: 0 }
      renderRealApp('/organize/drift', [...quietServer(), getJson('/v1/drift', drift({ state: { codeFiles: 0, names: 0, docs: 0, pending: 0, staleGapDays: 90 }, summary: none, total: 0, docs: [] }))])
      expect(within(await page.findByTestId('drift-no-code')).getByRole('link').getAttribute('href')).toBe('/organize/projects/prj_loan/repos')
    } finally {
      setActiveProject(null)
    }
  })

  it('살피지 않은 자료가 있으면 스스로 살피고, 코드가 없으면 넣는 곳을 알려 줍니다', async () => {
    let synced = 0
    let pending = 4
    const first = renderRealApp('/organize/drift', [
      ...quietServer(),
      http.get(apiAt('/v1/drift'), () => HttpResponse.json(drift({ state: { codeFiles: 3, names: 12, docs: 2, pending, staleGapDays: 90 } }))),
      http.post(apiAt('/v1/drift/sync'), () => {
        synced += 1
        pending = 0
        return HttpResponse.json({ code: 3, docs: 1, resolved: 1, pending: 0 })
      }),
    ])
    await waitFor(() => expect(synced).toBe(1))
    await waitFor(() => expect(page.queryByTestId('drift-pending')).toBeNull())
    first.unmount()

    renderRealApp('/organize/drift', [...quietServer(), getJson('/v1/drift', drift({ state: { codeFiles: 0, names: 0, docs: 0, pending: 0, staleGapDays: 90 }, summary: { docs: 0, findings: 0, high: 0, stale: 0, ignored: 0, sure: 0, unsure: 0, sureDocs: 0, unsureDocs: 0, sureStale: 0 }, total: 0, docs: [] }))])
    const empty = await page.findByTestId('drift-no-code')
    expect(within(empty).getByRole('link', { name: '넣기' }).getAttribute('href')).toBe('/ingest/drop')
  })
})

const MAILS: MailListResponse = {
  total: 2,
  limit: 50,
  offset: 0,
  rows: [
    { itemId: 'itm_mail2', subject: 'Re: 연체료 문의', from: 'desk@library.example', to: 'member@reader.example', cc: '', sentAt: '2026-03-02T01:00:00.000Z', attachments: 0, path: '문의함.mbox!/메일/2026-03/Re_ 연체료 문의 [0a1b2c3d].eml', held: false },
    { itemId: 'itm_mail1', subject: '', from: '김사서 <kim@library.example>', to: 'all@library.example', cc: '', sentAt: null, attachments: 2, path: '휴관 안내.eml', held: true },
  ],
}

describe('메일 화면', () => {
  it('메일을 새것부터 보이고 주소는 적힌 그대로 보입니다. 줄을 누르면 자료 상세로 갑니다', async () => {
    renderRealApp('/organize/mail', [...quietServer(), getJson('/v1/mail', MAILS)])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '메일' }).getAttribute('href')).toBe('/organize/mail')
    const rows = await page.findAllByTestId('mail-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByRole('link', { name: 'Re: 연체료 문의' }).getAttribute('href')).toBe('/organize/items/itm_mail2')
    expect((rows[0] as HTMLElement).textContent).toContain('desk@library.example → member@reader.example')
    expect((rows[1] as HTMLElement).textContent).toContain('(제목 없음)')
    expect((rows[1] as HTMLElement).textContent).toContain('김사서 <kim@library.example>')
    expect((rows[1] as HTMLElement).textContent).toContain('첨부 2개')
    expect((rows[1] as HTMLElement).textContent).toContain('본문 가려짐')
  })

  it('받은 메일이 없으면 넣는 법을 알려 줍니다', async () => {
    renderRealApp('/organize/mail', [...quietServer(), getJson('/v1/mail', { total: 0, limit: 50, offset: 0, rows: [] })])
    const empty = await page.findByTestId('mail-empty')
    expect(within(empty).getByRole('link', { name: '넣기' }).getAttribute('href')).toBe('/ingest/drop')
  })

  it('자료 상세에서 메일 파일이면 머리와 첨부, 답장으로 이어진 메일을 보입니다', async () => {
    const detail: MailDetail = {
      mail: { itemId: ITEM_ID, subject: '연체료 문의', from: 'member@reader.example', to: 'desk@library.example', cc: '', sentAt: '2026-03-02T00:15:00.000Z', attachments: 1, path: '연체료 문의.eml', held: false },
      mailbox: null,
      attachments: [{ itemId: 'itm_att1', fileName: '신청서.txt', sizeBytes: 120, vanished: false }],
      replyTo: null,
      replies: [{ itemId: 'itm_mail2', subject: 'Re: 연체료 문의', from: 'desk@library.example', sentAt: '2026-03-02T01:00:00.000Z' }],
    }
    renderRealApp(`/organize/items/${ITEM_ID}`, [
      ...quietServer(),
      getJson('/sources', sourceList()),
      getJson(`/items/${ITEM_ID}`, itemDetail({}, { fileName: '연체료 문의.eml' })),
      getJson(`/v1/mail/${ITEM_ID}`, detail),
    ])
    const section = await page.findByTestId('item-mail')
    expect(section.textContent).toContain('member@reader.example')
    expect(within(page.getByTestId('item-mail-attachments')).getByRole('link', { name: '신청서.txt' }).getAttribute('href')).toBe('/organize/items/itm_att1')
    expect(within(page.getByTestId('item-mail-replies')).getByRole('link', { name: 'Re: 연체료 문의' }).getAttribute('href')).toBe('/organize/items/itm_mail2')
  })
})
