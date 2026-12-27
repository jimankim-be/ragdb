import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { LlmPlan, LlmResult, LlmRunResult, LlmStatus } from '../api/llm'
import { apiAt, fail, getJson, quietServer, renderRealApp } from '../test/render'

/** LLM 연결 화면과 'LLM 필요' 조각. 값은 모두 가상이고, 키는 지어낸 시험 값이다 */

const TEST_KEY = 'sk-ant-test-0000000000000000-not-a-real-key'

function llmStatus(hasKey: boolean, consent = false): LlmStatus {
  return {
    connected: hasKey,
    active: hasKey ? 'anthropic' : null,
    providers: [
      { id: 'anthropic', label: 'Anthropic (Claude)', hasKey, savedAt: hasKey ? '2026-12-25T01:00:00.000Z' : null, model: 'claude-opus-5-6', defaultModel: 'claude-opus-5-6', models: [{ id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (기본)' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (가장 쌈)' }], host: 'api.anthropic.com', note: null },
      { id: 'openai', label: 'OpenAI (ChatGPT)', hasKey: false, savedAt: null, model: 'gpt-5', defaultModel: 'gpt-5', models: [{ id: 'gpt-5', label: 'GPT-5 (기본)' }], host: 'api.openai.com', note: null },
    ],
    keyFile: 'D:/data/ragdb.example/llm-keys.json',
    kinds: [
      { kind: 'question-suggest', label: '질문함의 답 제안', sends: '질문의 낱말과 보기 자료의 앞부분', consentAt: null, results: 0 },
      { kind: 'item-summary', label: '자료의 한 줄 요약', sends: '자료의 파일 이름과 읽어 낸 글', consentAt: consent ? '2026-12-25T02:00:00.000Z' : null, results: 2 },
    ],
    usage: { calls: 3, inputTokens: 900, outputTokens: 120 },
  }
}

const PLAN: LlmPlan = {
  kind: 'item-summary',
  label: '자료의 한 줄 요약',
  sends: '자료의 파일 이름과 읽어 낸 글',
  provider: 'anthropic',
  providerLabel: 'Anthropic (Claude)',
  host: 'api.anthropic.com',
  model: 'claude-opus-5-6',
  count: 1,
  items: 1,
  chars: 1800,
  estTokens: 1500,
  standing: false,
  lines: [{ subject: 'itm_policy1', title: '연체료 정책.md', chars: 1800, estTokens: 1500, items: 1, note: null }],
  skipped: [],
}

const RESULT: LlmResult = {
  id: 'llm_1',
  kind: 'item-summary',
  subject: 'itm_policy1',
  suggestion: { action: null, name: null, categoryId: null, description: null, summary: '연체료를 하루 100원씩 받는다는 정책', sentence: null, reason: '첫 문단이 그렇게 말합니다.' },
  confidence: 'high',
  decidedBy: 'llm',
  provider: 'anthropic',
  model: 'claude-opus-5-6',
  inputTokens: 123,
  outputTokens: 45,
  at: '2026-12-25T03:00:00.000Z',
  stale: false,
}

describe('LLM 연결', () => {
  it('세 가지 길이 순서대로 보이고, Claude 구독 로그인 단추는 없으며, ChatGPT 요금제 로그인은 준비 중으로만 보입니다', async () => {
    renderRealApp('/settings/llm', [...quietServer(), getJson('/v1/llm', llmStatus(false))])
    expect((await page.findByTestId('llm-state')).textContent).toContain('연결 없음')
    const titles = [...page.getByTestId('real-llm').querySelectorAll('h2')].map((node) => node.textContent ?? '')
    expect(titles.slice(0, 3).map((text) => text.slice(0, 2))).toEqual(['1.', '2.', '3.'])
    expect(titles[0]).toContain('내 Claude')
    expect(page.getByTestId('llm-way-chatgpt').textContent).toContain('준비 중 — 자격 확인 필요')
    expect(within(page.getByTestId('llm-way-chatgpt')).queryByRole('button')).toBeNull()
    expect(page.queryByRole('button', { name: /구독/ })).toBeNull()
    expect(within(page.getByTestId('real-menu')).getByRole('link', { name: 'LLM 연결' })).toBeInTheDocument()
  })

  it('키를 넣으면 서버로 보내고 칸을 비웁니다. 넣은 뒤에는 키가 화면에 없고 바꾸기 · 지우기가 됩니다', async () => {
    let hasKey = false
    const sent: unknown[] = []
    renderRealApp('/settings/llm', [
      ...quietServer(),
      http.get(apiAt('/v1/llm'), () => HttpResponse.json(llmStatus(hasKey))),
      http.put(apiAt('/v1/llm/keys/anthropic'), async ({ request }) => {
        sent.push(await request.json())
        hasKey = true
        return HttpResponse.json(llmStatus(true))
      }),
      http.delete(apiAt('/v1/llm/keys/anthropic'), () => {
        hasKey = false
        return HttpResponse.json(llmStatus(false))
      }),
    ])
    const card = (await page.findAllByTestId('llm-provider'))[0] as HTMLElement
    fireEvent.change(within(card).getByLabelText('Anthropic (Claude) API 키'), { target: { value: TEST_KEY } })
    fireEvent.click(within(card).getByRole('button', { name: '키 저장' }))
    await waitFor(() => expect(within(card).getByTestId('llm-key-state').textContent).toContain('키 있음'))
    expect(sent).toEqual([{ key: TEST_KEY }])
    expect(within(card).queryByLabelText('Anthropic (Claude) API 키')).toBeNull()
    expect(page.getByTestId('real-llm').innerHTML).not.toContain(TEST_KEY)
    expect(within(card).getByRole('button', { name: '키 바꾸기' })).toBeInTheDocument()

    fireEvent.click(within(card).getByRole('button', { name: '키 지우기' }))
    fireEvent.click(within(card).getByRole('button', { name: '지우기' }))
    await waitFor(() => expect(within(card).getByTestId('llm-key-state').textContent).toBe('키 없음'))
  })
})

describe("'LLM 필요' 조각", () => {

  it('연결이 없으면 단추 대신 LLM 필요 표시와 연결하러 가는 길만 보입니다', async () => {
    renderRealApp('/organize/drift', [...quietServer(), getJson('/v1/llm', llmStatus(false)), getJson('/v1/drift', DRIFT), http.post(apiAt('/v1/drift/sync'), () => HttpResponse.json({ code: 0, docs: 0, resolved: 0, pending: 0 }))])
    const note = await page.findByTestId('llm-need')
    expect(note.textContent).toContain('LLM 필요')
    expect(within(note).getByRole('link', { name: 'LLM 연결' })).toHaveAttribute('href', '/settings/llm')
    expect(page.queryByTestId('llm-ask')).toBeNull()
  })

  it('누르면 먼저 무엇을 몇 건 · 몇 토큰 보내는지 보이고, 승인해야 보내며, 받은 제안에 근거와 모델이 붙습니다', async () => {
    const runs: unknown[] = []
    renderRealApp('/organize/drift', [
      ...quietServer(),
      getJson('/v1/llm', llmStatus(true)),
      getJson('/v1/drift', DRIFT),
      http.post(apiAt('/v1/drift/sync'), () => HttpResponse.json({ code: 0, docs: 0, resolved: 0, pending: 0 })),
      http.post(apiAt('/v1/llm/results'), () => HttpResponse.json({ results: [] })),
      http.post(apiAt('/v1/llm/plan'), () => HttpResponse.json({ ...PLAN, kind: 'drift-fix', label: '문서 어긋남의 고칠 문장 제안' })),
      http.post(apiAt('/v1/llm/run'), async ({ request }) => {
        runs.push(await request.json())
        const result: LlmRunResult = { results: [{ ...RESULT, kind: 'drift-fix', subject: SUBJECT, suggestion: { ...RESULT.suggestion, summary: null, sentence: '연체료는 `lateFee()` 로 계산합니다.' } }], failed: [], skipped: [], inputTokens: 123, outputTokens: 45 }
        return HttpResponse.json(result)
      }),
    ])
    fireEvent.click(await page.findByTestId('llm-ask'))
    const box = await page.findByTestId('llm-approve')
    expect(box.textContent).toContain('1건')
    expect(box.textContent).toContain('약 1,500 토큰')
    expect(box.textContent).toContain('api.anthropic.com')
    expect(runs).toEqual([])

    fireEvent.click(within(box).getByLabelText(/다시 묻지 않기/))
    fireEvent.click(within(box).getByTestId('llm-send'))
    const result = await page.findByTestId('llm-result')
    expect(runs).toEqual([{ kind: 'drift-fix', subjects: [SUBJECT], approved: true, remember: true }])
    expect(result.textContent).toContain('lateFee()')
    expect(result.textContent).toContain('근거: 첫 문단이 그렇게 말합니다.')
    expect(result.textContent).toContain('claude-opus-5-6')
  })

  it('보낼 수 없는 자료면 까닭을 보이고, 서버가 승인을 거절하면 그 말을 보입니다', async () => {
    let mode: 'skip' | 'refuse' = 'skip'
    renderRealApp('/organize/drift', [
      ...quietServer(),
      getJson('/v1/llm', llmStatus(true)),
      getJson('/v1/drift', DRIFT),
      http.post(apiAt('/v1/drift/sync'), () => HttpResponse.json({ code: 0, docs: 0, resolved: 0, pending: 0 })),
      http.post(apiAt('/v1/llm/results'), () => HttpResponse.json({ results: [] })),
      http.post(apiAt('/v1/llm/plan'), () =>
        mode === 'skip' ? HttpResponse.json({ ...PLAN, count: 0, lines: [], skipped: [{ subject: SUBJECT, title: '설정.txt', reason: '격리 구역에 있거나 비밀 값이 의심되는 자료라서 보내지 않습니다.' }] }) : fail(409, 'LLM 연결이 없습니다. LLM 연결 화면에서 API 키를 넣어 주세요.'),
      ),
    ])
    fireEvent.click(await page.findByTestId('llm-ask'))
    expect((await page.findByTestId('llm-skipped')).textContent).toContain('격리 구역')
    mode = 'refuse'
    fireEvent.click(within(page.getByTestId('llm-skipped')).getByRole('button', { name: '닫기' }))
    fireEvent.click(await page.findByTestId('llm-ask'))
    expect(await page.findByText(/LLM 연결이 없습니다/)).toBeInTheDocument()
  })
})

const SUBJECT = 'itm_doc1|function|latefee'
const DRIFT = {
  state: { codeFiles: 1, names: 3, docs: 1, pending: 0, staleGapDays: 90 },
  summary: { docs: 1, findings: 1, high: 1, stale: 0, ignored: 0, sure: 1, unsure: 0, sureDocs: 1, unsureDocs: 0, sureStale: 0 },
  total: 1,
  docs: [
    {
      itemId: 'itm_doc1',
      fileName: '연체료 안내.md',
      path: '문서/연체료 안내.md',
      sourceName: '도서관',
      repoName: null,
      mentions: 2,
      present: 1,
      open: 1,
      ignored: 0,
      findingsTotal: 1,
      stale: null,
      findings: [
        { seq: 1, kind: 'function', name: 'calcLateFee', nameKey: 'latefee', line: 4, lineText: '연체료는 `calcLateFee()` 로 계산합니다.', status: 'gone', confidence: 'high', evidence: '전에는 코드에 있었습니다.', lastSeen: null, suggestion: null, decidedBy: 'rule', ignored: null },
      ],
    },
  ],
}
