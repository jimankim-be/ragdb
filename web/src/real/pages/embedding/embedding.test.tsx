import { cleanup, fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { fallbackText, fullState, type EmbeddingApproval, type EmbeddingFailures, type EmbeddingProgress, type EmbeddingState, type OllamaModel, type SemanticSearchResponse } from '../../api/embedding'
import { ITEM_ID, searchResult, sourceList, status } from '../../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'
import { etaText, retryText, statusLine, switchingText } from './status'

function ollamaModel(name: string, looksEmbedding: boolean): OllamaModel {
  return { name, looksEmbedding, cloud: false, bytes: null, help: null }
}

function progress(over: Partial<EmbeddingProgress> = {}): EmbeddingProgress {
  return {
    targetDocs: 12,
    embeddedDocs: 0,
    pendingDocs: 12,
    failedDocs: 0,
    truncatedDocs: 0,
    skippedDocs: 0,
    improvableDocs: 0,
    chunks: 0,
    running: false,
    percent: 0,
    retryAt: null,
    etaSeconds: null,
    ...over,
  }
}

function embeddingState(over: Partial<EmbeddingState> = {}): EmbeddingState {
  return {
    provider: 'off',
    model: null,
    baseUrl: null,
    hasKey: false,
    external: false,
    approved: false,
    queryApproval: null,
    destination: null,
    ready: false,
    canSearch: over.provider !== undefined && over.provider !== 'off',
    relay: false,
    paused: false,
    blockedBy: 'off',
    hint: '뜻으로 찾기가 꺼져 있습니다.',
    ollama: { url: 'http://127.0.0.1:11434', running: false, models: [] },
    fakeAvailable: false,
    progress: progress(),
    estimate: { docs: 12, chunks: 40, bytes: 200_000 },
    switching: null,
    lastError: null,
    vectorBytes: 0,
    ...over,
  }
}

const READY = embeddingState({
  provider: 'ollama',
  model: 'bge-m3',
  destination: '이 PC의 Ollama(http://127.0.0.1:11434)',
  ready: true,
  blockedBy: null,
  hint: null,
  ollama: { url: 'http://127.0.0.1:11434', running: true, models: [ollamaModel('bge-m3', true)] },
  progress: progress({ targetDocs: 12, embeddedDocs: 12, pendingDocs: 0, chunks: 40, running: false, percent: 100 }),
})

const DOWN_STATE = embeddingState({ provider: 'ollama', model: 'bge-m3', destination: '이 PC의 Ollama', blockedBy: 'ollama-down', hint: 'Ollama 를 켜 주세요.' })

function semanticResult(mode: 'meaning' | 'hybrid'): SemanticSearchResponse {
  const row = searchResult().rows[0]!
  return {
    q: '연체료',
    mode,
    model: 'bge-m3',
    used: mode === 'meaning' ? ['meaning'] : ['words', 'meaning'],
    fallback: null,
    coverage: { ready: 12, total: 12, failed: 0 },
    total: 2,
    limit: 20,
    offset: 0,
    pendingDocs: 0,
    rows: [
      { ...row, matched: ['words', 'meaning'], similarity: 0.82, wordRank: 1, meaningRank: 2, copies: 0 },
      {
        ...row,
        itemId: 'itm_01mamgw0example0000000002',
        title: '반납이 늦었을 때.md',
        path: '안내/반납이 늦었을 때.md',
        kind: 'document/markdown',
        snippets: [{ text: '책을 늦게 돌려주면 하루마다 돈을 냅니다.', matches: [], start: 0, line: 4 }],
        matched: ['meaning'],
        similarity: 0.71,
        wordRank: null,
        meaningRank: 1,
        copies: 0,
      },
    ],
  }
}

describe('찾기 — 낱말 / 뜻 / 섞어서', () => {
  it('켜져 있으면 방식을 고를 수 있고, 기본은 섞어서다. 무엇으로 맞았는지 줄마다 보인다', async () => {
    const asked: string[] = []
    renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      getJson('/v1/embedding', READY),
      http.get(apiAt('/v1/search/semantic'), ({ request }) => {
        const url = new URL(request.url)
        asked.push(`semantic:${url.searchParams.get('mode')}`)
        return HttpResponse.json(semanticResult(url.searchParams.get('mode') === 'meaning' ? 'meaning' : 'hybrid'))
      }),
      http.get(apiAt('/v1/search'), () => {
        asked.push('words')
        return HttpResponse.json(searchResult())
      }),
    ])
    const modes = await page.findByTestId('search-modes')
    expect(within(modes).getByRole('radio', { name: '섞어서' })).toHaveAttribute('aria-checked', 'true')
    const rows = await page.findByTestId('search-rows')
    await waitFor(() => expect(within(rows).getAllByTestId('search-matched')).toHaveLength(2))
    const [both, meaningOnly] = within(rows).getAllByTestId('search-matched')
    expect(both).toHaveTextContent('낱말이 맞음')
    expect(both).toHaveTextContent('뜻이 82% 가까움')
    expect(meaningOnly).not.toHaveTextContent('낱말이 맞음')
    expect(meaningOnly).toHaveTextContent('뜻이 71% 가까움')
    // 뜻으로 찾은 조각도 그 줄로 가는 링크다
    expect(within(rows).getByRole('link', { name: /4번째 줄/ })).toHaveAttribute('href', expect.stringContaining('line=4'))
    expect(asked).toEqual(['semantic:hybrid'])

    fireEvent.click(within(modes).getByRole('radio', { name: '낱말' }))
    await waitFor(() => expect(asked).toContain('words'))
    await waitFor(() => expect(page.queryByTestId('search-matched')).toBeNull())
    fireEvent.click(within(page.getByTestId('search-modes')).getByRole('radio', { name: '뜻' }))
    await waitFor(() => expect(asked).toContain('semantic:meaning'))
  })

  /** 찾기 화면을 상태와 답 하나로 그린다. 어느 주소로 물었는지 asked 에 모은다 */
  function openSearch(state: EmbeddingState, answer: Partial<SemanticSearchResponse>, asked: string[] = []) {
    return renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      getJson('/v1/embedding', state),
      http.get(apiAt('/v1/search/semantic'), () => {
        asked.push('semantic')
        return HttpResponse.json({ ...semanticResult('hybrid'), ...answer })
      }),
      http.get(apiAt('/v1/search'), () => {
        asked.push('words')
        return HttpResponse.json(searchResult())
      }),
    ])
  }
  const wordRow = { ...semanticResult('hybrid').rows[0]!, matched: ['words' as const], similarity: null, meaningRank: null }

  it('계산하는 곳이 꺼져 있어도 섞어서 묻고, 낱말로 물러난 까닭 한 줄을 결과 위에 보인다', async () => {
    const asked: string[] = []
    openSearch(DOWN_STATE, { model: null, used: ['words'], fallback: 'unreachable', coverage: null, total: 1, rows: [wordRow] }, asked)
    const line = await page.findByTestId('search-fallback')
    expect(line).toHaveTextContent('Ollama 에 연결되지 않아 낱말로만 찾았습니다. 설정 보기')
    expect(within(line).getByRole('link', { name: '설정 보기' })).toHaveAttribute('href', '/settings/embedding')
    expect(page.getByTestId('search-rows')).toHaveTextContent('연체료 규정.docx')
    expect(page.queryByTestId('search-matched')).toBeNull()
    expect(page.getByTestId('search-modes')).toBeInTheDocument()
    expect(asked).toEqual(['semantic'])
    // 같은 말로 다시 찾으면 다시 묻는다(그새 Ollama 를 켰을 수 있다)
    fireEvent.click(page.getByRole('button', { name: '찾기' }))
    await waitFor(() => expect(asked).toEqual(['semantic', 'semantic']))
  })

  it('낱말로 물러나 찾은 것이 없어도 까닭을 보인다', async () => {
    openSearch(DOWN_STATE, { model: null, used: ['words'], fallback: 'unreachable', coverage: null, total: 0, rows: [] })
    expect(await page.findByTestId('search-empty')).toBeInTheDocument()
    expect(page.getByTestId('search-fallback')).toBeInTheDocument()
  })

  it('준비가 덜 됐으면 몇 개를 견줬는지, 사본은 몇 개 더 있는지 보인다', async () => {
    const rows = semanticResult('hybrid').rows.map((row, index) => ({ ...row, copies: index === 0 ? 3 : 0 }))
    openSearch(READY, { coverage: { ready: 310, total: 1240, failed: 2 }, rows })
    expect(await page.findByTestId('search-coverage')).toHaveTextContent('글 1,240개 가운데 310개만 뜻으로 비교했습니다.')
    expect(page.getAllByText('같은 내용의 자료 3개 더')).toHaveLength(1)
    expect(page.queryByTestId('search-fallback')).toBeNull()
  })

  it('남은 것이 못 만든 글뿐이면 덜 됐다고 하지 않는다', async () => {
    openSearch(READY, { coverage: { ready: 10, total: 12, failed: 2 } })
    await page.findByTestId('search-rows')
    expect(page.queryByTestId('search-coverage')).toBeNull()
  })

  it('꺼져 있으면 낱말로 찾고 물러났다고 하지 않는다', async () => {
    const asked: string[] = []
    openSearch(embeddingState(), {}, asked)
    await page.findByTestId('search-rows')
    expect(asked).toEqual(['words'])
    expect(page.queryByTestId('search-modes')).toBeNull()
    expect(page.queryByTestId('search-fallback')).toBeNull()
    expect(fallbackText('off', 'Ollama')).toBeNull()
  })
})

describe('뜻으로 찾기 설정', () => {
  it('꺼져 있고 Ollama 가 없으면 켜는 법을 알리고, 되지 않는 켜기 단추는 두지 않는다', async () => {
    renderRealApp('/settings/embedding', [getJson('/v1/status', status()), getJson('/v1/embedding', embeddingState())])
    const view = await page.findByTestId('real-embedding')
    expect(await within(view).findByTestId('embedding-off')).toHaveTextContent('꺼져 있습니다')
    expect(within(view).getByTestId('ollama-down')).toHaveTextContent('ollama pull bge-m3')
    expect(within(view).queryByRole('button', { name: /고르기/ })).toBeNull()
    expect(within(view).getByTestId('embedding-estimate')).toHaveTextContent('글 12개를 한 번 계산합니다. 파일이 200KB쯤 늘어납니다.')
    expect(within(view).getByRole('radio', { name: /이 PC의 Ollama/ })).toBeChecked()
    expect(within(view).queryByRole('button', { name: '끄기' })).toBeNull()
    expect(within(view).queryByTestId('embedding-fake')).toBeNull()
  })

  it('Ollama 가 떠 있으면 모델을 골라 한 번에 켜고, 진행이 보인다', async () => {
    let state = embeddingState({ ollama: { url: 'http://127.0.0.1:11434', running: true, models: [ollamaModel('bge-m3', true), ollamaModel('chat-model', false)] } })
    const bodies: unknown[] = []
    renderRealApp('/settings/embedding', [
      getJson('/v1/status', status()),
      http.get(apiAt('/v1/embedding'), () => HttpResponse.json(state)),
      http.post(apiAt('/v1/embedding/config'), async ({ request }) => {
        bodies.push(await request.json())
        state = { ...READY, progress: progress({ targetDocs: 12, embeddedDocs: 5, pendingDocs: 7, chunks: 17, running: false, percent: 41 }) }
        return HttpResponse.json(state)
      }),
    ])
    const ollama = await page.findByTestId('embedding-ollama')
    const names = () => within(ollama).getAllByTestId('ollama-model').map((row) => row.dataset.model)
    // 받지 않은 모델은 고르는 대신 받는 명령을 보인다. 대화용 모델은 펼쳐야 나온다
    expect(names()).toEqual(['bge-m3', 'snowflake-arctic-embed2', 'embeddinggemma', 'qwen3-embedding:0.6b'])
    expect(within(ollama).getByRole('button', { name: 'ollama pull embeddinggemma 복사' })).toBeInTheDocument()
    expect(within(ollama).queryByRole('button', { name: 'embeddinggemma 고르기' })).toBeNull()
    fireEvent.click(within(ollama).getByRole('button', { name: '대화용으로 보이는 모델 1개도 보기' }))
    expect(names()).toContain('chat-model')
    fireEvent.click(within(ollama).getByRole('button', { name: 'bge-m3 고르기' }))
    await waitFor(() => expect(bodies).toEqual([{ provider: 'ollama', model: 'bge-m3' }]))
    const on = await page.findByTestId('embedding-on')
    expect(page.getByTestId('embedding-status')).toHaveTextContent('글이 밖으로 나가지 않습니다')
    expect(on).toHaveTextContent('글 12개 가운데 5개를 마쳤습니다')
    expect(page.getByRole('button', { name: '남은 글 7개 계산하기' })).toBeInTheDocument()
    // 켜지면 고르는 칸은 접힌다
    expect(page.queryByTestId('embedding-ollama')).toBeNull()
  })

  it('API 키 연결은 저장한 뒤 승인 화면을 거친다. 키는 다시 보이지 않는다', async () => {
    let state = embeddingState()
    const calls: string[] = []
    const approval: EmbeddingApproval = {
      needed: true,
      approved: false,
      queryApproval: null,
      destination: 'embed.library.example',
      model: 'embed-small',
      docs: 12,
      chars: 34000,
      chunksEstimate: 60,
      leftOut: [{ label: '격리 구역', count: 1 }],
      sample: { title: '연체료 안내.md', text: '# 연체료 안내\n\n책을 늦게 돌려주면 연체료가 붙습니다.' },
    }
    const pending = embeddingState({ provider: 'openai', model: 'embed-small', baseUrl: 'https://embed.library.example/v1', hasKey: true, external: true, destination: 'embed.library.example', blockedBy: 'needs-approval', hint: '자료의 글이 embed.library.example 로 나갑니다.' })
    renderRealApp('/settings/embedding', [
      getJson('/v1/status', status()),
      http.get(apiAt('/v1/embedding'), () => HttpResponse.json(state)),
      getJson('/v1/embedding/approval', approval),
      http.post(apiAt('/v1/embedding/config'), async ({ request }) => {
        calls.push(`config:${JSON.stringify(await request.json())}`)
        state = pending
        return HttpResponse.json(state)
      }),
      http.post(apiAt('/v1/embedding/approve'), async ({ request }) => {
        calls.push(`approve:${JSON.stringify(await request.json())}`)
        state = { ...pending, approved: true, queryApproval: 'everywhere', ready: true, blockedBy: null, hint: null, progress: progress({ running: true }) }
        return HttpResponse.json(state)
      }),
    ])
    fireEvent.click(await page.findByRole('radio', { name: /API 키로 쓰는 서비스/ }))
    const api = page.getByTestId('embedding-api')
    fireEvent.change(within(api).getByLabelText('임베딩 API 주소'), { target: { value: 'https://embed.library.example/v1' } })
    fireEvent.change(within(api).getByLabelText('임베딩 모델 이름'), { target: { value: 'embed-small' } })
    fireEvent.change(within(api).getByLabelText('API 키'), { target: { value: 'sk-test-fake-key-0001' } })
    fireEvent.click(within(api).getByRole('button', { name: '저장하고 무엇이 나가는지 보기' }))

    const card = await page.findByTestId('embedding-approval')
    expect(await within(card).findByTestId('approval-amount')).toHaveTextContent('글 12개 · 글자 34,000자 · 조각 60개쯤')
    expect(card).toHaveTextContent('embed.library.example')
    expect(within(card).getByTestId('approval-left-out')).toHaveTextContent('격리 구역 1건')
    expect(card).toHaveTextContent('책을 늦게 돌려주면 연체료가 붙습니다.')
    expect(calls).toEqual(['config:{"provider":"openai","baseUrl":"https://embed.library.example/v1","model":"embed-small","apiKey":"sk-test-fake-key-0001"}'])
    // 승인 전에는 계산 단추가 없다
    expect(page.queryByRole('button', { name: /남은 글/ })).toBeNull()
    expect(document.body).not.toHaveTextContent('sk-test-fake-key-0001')

    // 넓은 승인을 보내므로, 어디에서 찾는 말이 나가는지 누르기 전에 적혀 있어야 한다
    expect(card).toHaveTextContent('화면 · 내 Claude · 명령줄에서 찾는 말이 같은 곳으로 나갑니다')
    fireEvent.click(within(card).getByRole('button', { name: '승인하고 계산 시작' }))
    await waitFor(() => expect(calls).toContain('approve:{"queries":"everywhere"}'))
    await waitFor(() => expect(page.getByTestId('embedding-status')).toHaveTextContent('글과, 화면 · 내 Claude · 명령줄에서 찾는 말이 embed.library.example(으)로 나갑니다'))
    expect(page.queryByTestId('embedding-query-approval')).toBeNull()
  })

  const openSettingsView = (state: EmbeddingState) => renderRealApp('/settings/embedding', [getJson('/v1/status', status()), getJson('/v1/embedding', state)])
  /** 설정 화면을 상태 하나로 그린다. 보낸 요청은 calls 에 모이고, 답은 next 다 */
  function openSettings(state: EmbeddingState, options: { next?: EmbeddingState; failures?: EmbeddingFailures } = {}) {
    let now = state
    const calls: string[] = []
    renderRealApp('/settings/embedding', [
      getJson('/v1/status', status()),
      http.get(apiAt('/v1/embedding'), () => HttpResponse.json(now)),
      http.get(apiAt('/v1/embedding/failures'), ({ request }) => {
        calls.push(`failures${new URL(request.url).search}`)
        return options.failures === undefined ? fail(500, '빠진 글을 읽지 못했습니다.') : HttpResponse.json(options.failures)
      }),
      http.post(apiAt('/v1/embedding/:action'), async ({ request, params }) => {
        calls.push(`${String(params.action)}:${JSON.stringify(await request.json())}`)
        now = options.next ?? now
        return HttpResponse.json(now)
      }),
    ])
    return calls
  }
  const half = (over: Partial<EmbeddingProgress> = {}) => progress({ targetDocs: 1240, embeddedDocs: 310, pendingDocs: 930, percent: 25, ...over })
  const EXTERNAL = { ...READY, provider: 'openai' as const, model: 'embed-small', baseUrl: 'https://embed.library.example/v1', hasKey: true, external: true, approved: true, destination: 'embed.library.example' }

  it('계산 중이면 진행과 남은 시간이 보이고, 멈췄다가 이어 한다', async () => {
    const calls = openSettings({ ...READY, progress: half({ running: true, etaSeconds: 720 }) }, { next: { ...READY, paused: true, progress: half() } })
    const line = await page.findByTestId('embedding-line')
    expect(line).toHaveTextContent('글 1,240개 가운데 310개를 마쳤습니다. 12분쯤 남았습니다. 이 창을 닫아도 됩니다.')
    expect(page.getByRole('progressbar', { name: '뜻으로 찾기 준비' })).toHaveAttribute('aria-valuenow', '25')
    fireEvent.click(page.getByRole('button', { name: '잠시 멈추기' }))
    const resume = await page.findByRole('button', { name: '이어 하기' })
    expect(page.getByTestId('embedding-line')).toHaveTextContent('잠시 멈췄습니다. 마친 310개는 뜻으로 찾을 수 있습니다.')
    // 멈춘 동안 지우면 다시 만들지 못한다
    expect(page.queryByRole('button', { name: '벡터 지우고 다시 만들기' })).toBeNull()
    fireEvent.click(resume)
    await waitFor(() => expect(calls).toEqual(['pause:{}', 'resume:{}']))
  })

  it('다시 해 볼 때를 기다리면 그 시각과 지금 해 보는 단추를 보인다', async () => {
    const at = new Date(Date.now() + 30 * 60_000).toISOString()
    const calls = openSettings({ ...DOWN_STATE, progress: half({ retryAt: at }) })
    const line = await page.findByTestId('embedding-line')
    expect(line).toHaveTextContent(`Ollama 에 연결되지 않습니다. ${retryText(at)} 다시 해 봅니다.`)
    fireEvent.click(page.getByRole('button', { name: '지금 다시 해 보기' }))
    await waitFor(() => expect(calls).toEqual(['retry:{}']))
  })

  it('전에 화면까지만 승인했으면 저절로 넓히지 않고, 다시 승인하는 단추를 보인다', async () => {
    const calls = openSettings({ ...EXTERNAL, queryApproval: 'screen' }, { next: { ...EXTERNAL, queryApproval: 'everywhere' } })
    const box = await page.findByTestId('embedding-query-approval')
    expect(page.getByTestId('embedding-status')).toHaveTextContent('글과 화면에서 찾는 말이 embed.library.example(으)로 나갑니다')
    expect(box).toHaveTextContent('내 Claude 와 명령줄에서는 낱말로만 찾습니다. 승인하면 화면 · 내 Claude · 명령줄에서 찾는 말이 embed.library.example(으)로 나갑니다.')
    expect(calls).toEqual([])
    fireEvent.click(within(box).getByRole('button', { name: '내 Claude 와 명령줄까지 승인' }))
    await waitFor(() => expect(calls).toEqual(['approve:{"queries":"everywhere"}']))
    await waitFor(() => expect(page.queryByTestId('embedding-query-approval')).toBeNull())
  })

  it('이 PC의 모델이거나 옛 서버면 다시 승인하라고 하지 않는다', async () => {
    const first = openSettingsView({ ...READY, queryApproval: null })
    await page.findByTestId('embedding-on')
    expect(page.queryByTestId('embedding-query-approval')).toBeNull()
    first.unmount()
    openSettings({ ...EXTERNAL, queryApproval: null })
    await page.findByTestId('embedding-on')
    expect(page.queryByTestId('embedding-query-approval')).toBeNull()
  })

  it('셈을 받지 못했으면 양을 적지 않는다', async () => {
    openSettings(embeddingState({ estimate: null }))
    expect(await page.findByTestId('embedding-off')).toHaveTextContent('켜면 생기는 것')
    expect(page.queryByTestId('embedding-estimate')).toBeNull()
  })

  it('키가 맞지 않으면 [키 바꾸기]가 키 칸을 열고, 넣으면 접는다', async () => {
    const calls = openSettings({ ...EXTERNAL, progress: half(), lastError: { code: 'unauthorized', message: 'raw-remote-text', at: '2026-12-27T01:00:00Z' } }, { next: { ...EXTERNAL, progress: half({ running: true }) } })
    expect(await page.findByTestId('embedding-line')).toHaveTextContent('API 키가 맞지 않습니다. 새 키를 넣으면 이어서 합니다.')
    expect(document.body).not.toHaveTextContent('raw-remote-text')
    // 지금은 다시 만들 수 없으니 지우는 단추를 두지 않는다
    expect(page.queryByRole('button', { name: '벡터 지우고 다시 만들기' })).toBeNull()
    expect(page.queryByTestId('embedding-api')).toBeNull()
    fireEvent.click(page.getByRole('button', { name: '키 바꾸기' }))
    const key = await page.findByLabelText('API 키')
    expect(key).toHaveFocus()
    fireEvent.change(key, { target: { value: 'sk-EXAMPLE-0002' } })
    fireEvent.submit(page.getByTestId('embedding-api-form'))
    await waitFor(() => expect(page.queryByTestId('embedding-api')).toBeNull())
    expect(calls).toEqual(['config:{"provider":"openai","baseUrl":"https://embed.library.example/v1","model":"embed-small","apiKey":"sk-EXAMPLE-0002"}'])
  })

  it('모델을 바꾸는 중이면 무엇으로 찾는지 알리고, 앞의 모델로 되돌릴 수 있다', async () => {
    const calls = openSettings({
      ...READY,
      vectorBytes: 48_000_000,
      progress: half({ running: true }),
      switching: { fromModel: 'library-embed', searchingWith: 'old', canGoBack: true },
      ollama: { ...READY.ollama, models: [ollamaModel('bge-m3', true), ollamaModel('library-embed:latest', true)] },
    })
    expect(await page.findByTestId('embedding-switching')).toHaveTextContent('bge-m3 로 바꾸는 중입니다(310/1,240). 다 될 때까지 앞의 모델(library-embed)로 찾습니다.')
    expect(page.getByTestId('embedding-status')).toHaveTextContent('파일 48MB. 다 바꿀 때까지 두 배쯤 씁니다.')
    expect(page.queryByRole('button', { name: '벡터 지우고 다시 만들기' })).toBeNull()
    fireEvent.click(page.getByRole('button', { name: '앞의 모델로 되돌리기' }))
    await waitFor(() => expect(calls).toEqual(['config:{"provider":"ollama","model":"library-embed"}']))
  })

  it('되돌릴 수 없으면 단추를 두지 않는다', async () => {
    openSettings({ ...READY, progress: half(), switching: { fromModel: 'embed-small', searchingWith: 'new', canGoBack: false } })
    expect(await page.findByTestId('embedding-switching')).toHaveTextContent('그동안 계산을 마친 글만 뜻으로 찾고, 나머지는 낱말로 찾습니다.')
    expect(page.queryByRole('button', { name: '앞의 모델로 되돌리기' })).toBeNull()
  })

  it('빠진 글은 펼쳐서 이름과 까닭을 보고 다시 해 본다. 밖으로 나가면 누르기 전에 양과 가는 곳을 알린다', async () => {
    const failed = (id: string, title: string, reason: 'unreadable' | 'rejected') => ({ itemId: id, sourceId: 'src_1', title, path: `안내/${title}`, kind: 'document/markdown', copies: 0, reason, code: null, at: '2026-12-27T01:00:00Z', retryAt: null })
    const calls = openSettings(
      { ...EXTERNAL, progress: progress({ targetDocs: 12, embeddedDocs: 10, pendingDocs: 0, failedDocs: 2, skippedDocs: 3, truncatedDocs: 1, improvableDocs: 4, percent: 100 }) },
      { failures: { total: 2, limit: 20, offset: 0, rows: [failed('itm_1', '연체 안내.md', 'unreadable'), failed('itm_2', '회원 규칙.md', 'rejected')] } },
    )
    const left = await page.findByTestId('embedding-left-out')
    expect(page.getByTestId('embedding-line')).toHaveTextContent('글 10개를 뜻으로 찾을 수 있습니다.')
    expect(left).toHaveTextContent('글 3개는 일부 대목이 빠졌습니다.')
    expect(left).toHaveTextContent('아주 긴 글 1개는 앞부분만 뜻으로 찾습니다.')
    expect(left).toHaveTextContent('누르면 빠진 글을 많게는 5개까지 embed.library.example(으)로 다시 보냅니다.')
    expect(calls).toEqual([])
    fireEvent.click(within(left).getByRole('button', { name: '뜻으로 찾기에서 빠진 글 2개 보기' }))
    const list = await within(left).findByTestId('embedding-failures')
    expect(list).toHaveTextContent('연체 안내.md')
    expect(list).toHaveTextContent('ragdb reindex')
    expect(list).toHaveTextContent('이 모델로는 계산되지 않는 글입니다.')
    fireEvent.click(within(left).getByRole('button', { name: '빠진 것 다시 해 보기' }))
    await waitFor(() => expect(calls).toContain('retry:{}'))
    const again = page.getByTestId('embedding-improvable')
    expect(again).toHaveTextContent('글 4개를 다시 계산하면 더 잘 찾습니다. 글이 embed.library.example(으)로 다시 나갑니다.')
    await waitFor(() => expect(within(again).getByRole('button', { name: '다시 계산' })).toBeEnabled())
    fireEvent.click(within(again).getByRole('button', { name: '다시 계산' }))
    await waitFor(() => expect(calls).toContain('refresh:{}'))
  })

  it('빠진 글을 읽지 못하면 오류와 다시 불러오기를 보인다', async () => {
    openSettings({ ...READY, progress: progress({ targetDocs: 12, embeddedDocs: 11, pendingDocs: 0, failedDocs: 1, percent: 100 }) })
    fireEvent.click(await page.findByRole('button', { name: /빠진 글 1개 보기/ }))
    const left = page.getByTestId('embedding-left-out')
    expect(await within(left).findByRole('alert')).toHaveTextContent('빠진 글을 읽지 못했습니다.')
    expect(within(left).getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument()
  })

  it('세지 못했으면 0 으로 보이지 않는다', async () => {
    openSettings({ ...READY, progress: null, estimate: null })
    expect(await page.findByTestId('embedding-line')).toHaveTextContent('몇 개를 마쳤는지 세지 못했습니다. 찾기는 낱말로 됩니다.')
    expect(page.queryByRole('progressbar')).toBeNull()
    expect(page.getByRole('button', { name: '다시 확인' })).toBeInTheDocument()
  })

  it('글이 밖으로 나가는 Ollama 모델은 고를 수 없다', async () => {
    openSettings(embeddingState({ ollama: { ...READY.ollama, models: [{ ...ollamaModel('demo-embed:cloud', true), cloud: true, bytes: 0 }] } }))
    const ollama = await page.findByTestId('embedding-ollama')
    const row = within(ollama).getAllByTestId('ollama-model').find((one) => one.dataset.model === 'demo-embed:cloud')!
    expect(row).toHaveTextContent('글이 밖으로 나가는 모델이라 고를 수 없습니다')
    expect(within(row).queryByRole('button')).toBeNull()
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent).slice(1, 3)).toEqual(['', ''])
  })

  it('다시 보내는지 알 수 없는 프로그램이면 나가지 않는다고 하지 않는다', async () => {
    openSettings({ ...READY, provider: 'openai', relay: true, destination: '이 PC의 임베딩 서버(127.0.0.1:18099)' })
    const box = await page.findByTestId('embedding-status')
    expect(box).toHaveTextContent('다시 밖으로 보내는지는 알 수 없습니다')
    expect(box).not.toHaveTextContent('글이 밖으로 나가지 않습니다')
  })

  it('상태마다 한 줄과 단추가 정해져 있다', () => {
    const key = (over: Partial<EmbeddingState>) => {
      const line = statusLine({ ...READY, ...over })
      return `${line.key}/${line.tone}/${line.actions.join(',')}`
    }
    const error = (code: NonNullable<EmbeddingState['lastError']>['code']) => ({ progress: half(), lastError: { code, message: '', at: '2026-12-27T01:00:00Z' } })
    expect(key({})).toBe('done/done/search')
    expect(key({ progress: progress({ targetDocs: 0, pendingDocs: 0, percent: 100 }) })).toBe('empty/plain/sources')
    expect(key(error('model-unfit'))).toBe('fix/fix/model,retry')
    expect(key(error('quota'))).toBe('fix/fix/retry')
    expect(key(error('unknown'))).toBe('left/plain/sync')
    expect(key({ ready: false, blockedBy: 'ollama-down' })).toBe('blocked/fix/recheck')
    expect(key({ ready: false, blockedBy: 'cloud-model' })).toBe('blocked/fix/model')
    expect(key({ paused: true, ready: false, blockedBy: 'no-key' })).toBe('paused/fix/resume,key')
    // Ollama 가 꺼져 있으면 앞의 모델로도 찾지 못한다
    expect(switchingText({ ...DOWN_STATE, progress: half(), switching: { fromModel: 'library-embed', searchingWith: 'old', canGoBack: true } })).toBe('bge-m3 로 바꾸는 중입니다(310/1,240).')
  })

  it('이 PC의 다른 서버가 답하지 않으면 Ollama 가 아니라 그 서버를 말한다', () => {
    const line = statusLine({ ...READY, provider: 'openai', destination: '이 PC의 임베딩 서버(127.0.0.1:18099)', ready: false, blockedBy: 'ollama-down', progress: half() })
    expect(line.text).toBe('이 PC의 임베딩 서버(127.0.0.1:18099) 에 연결되지 않습니다. 서버를 켜면 이어서 계산합니다.')
  })

  it('기다리는 까닭을 가른다: 받지 않음 · 모델 없음', () => {
    const text = (code: NonNullable<EmbeddingState['lastError']>['code']) =>
      statusLine({ ...READY, progress: half({ retryAt: '2026-12-27T01:00:00Z' }), lastError: { code, message: '', at: '2026-12-27T01:00:00Z' } }).text
    expect(text('input')).toContain('이 모델로 계산하지 못했습니다.')
    expect(text('model-missing')).toContain('모델을 찾지 못했습니다.')
  })

  it('같은 모델을 다시 만드는 중이면 다른 모델로 바꾼다고 하지 않는다', () => {
    const again = (searchingWith: 'old' | 'new') => switchingText({ ...READY, progress: half(), switching: { fromModel: 'bge-m3', searchingWith, canGoBack: false } })
    expect(again('old')).toBe('더 잘 찾도록 글을 다시 계산하는 중입니다(310/1,240). 그동안에도 찾을 수 있습니다.')
    expect(again('new')).toBe('더 잘 찾도록 글을 다시 계산하는 중입니다(310/1,240). 그동안 계산을 마친 글만 뜻으로 찾고, 나머지는 낱말로 찾습니다.')
  })

  it('모델이 바뀌어 멈췄으면 벡터를 지우고 다시 만들 수 있다', async () => {
    openSettings({ ...EXTERNAL, progress: half(), lastError: { code: 'model-unfit', message: '', at: '2026-12-27T01:00:00Z' } })
    expect(await page.findByTestId('embedding-line')).toHaveTextContent('벡터를 지우고 다시 만들어 주세요.')
    expect(page.getByRole('button', { name: '벡터 지우고 다시 만들기' })).toBeInTheDocument()
  })

  it('한 글만 오류를 내서 미뤄 둔 것은 언제 다시 보는지 알린다', async () => {
    const row = { itemId: ITEM_ID, sourceId: 'src_1', title: '연체 안내.md', path: '규정/연체 안내.md', kind: 'document/markdown', copies: 0, reason: 'rejected' as const, code: 'busy' as const, at: '2026-12-27T01:00:00Z', retryAt: '2026-12-26T01:00:00Z' }
    openSettings({ ...READY, progress: progress({ embeddedDocs: 11, pendingDocs: 0, failedDocs: 1, percent: 100 }) }, { failures: { total: 1, limit: 20, offset: 0, rows: [row] } })
    fireEvent.click(await page.findByRole('button', { name: /빠진 글 1개 보기/ }))
    expect(await page.findByTestId('embedding-failures')).toHaveTextContent('이 글을 보내면 계산하는 곳에서 오류가 납니다. 곧 다시 해 봅니다.')
  })

  it('주소의 호스트를 바꾸면 키를 새로 받고, 이 PC의 주소면 받지 않는다', async () => {
    openSettings(EXTERNAL)
    fireEvent.click(await page.findByRole('button', { name: '다른 모델로 바꾸기' }))
    const form = within(await page.findByTestId('embedding-api-form'))
    const save = form.getByRole('button', { name: /^저장하고/ })
    const address = form.getByLabelText('임베딩 API 주소')
    expect(save).toBeEnabled()
    // 승인한 곳 그대로면 저장하자마자 이어서 나가므로 그렇게 적는다
    expect(save).toHaveTextContent('저장하고 이어서 계산하기')
    expect(page.getByTestId('embedding-api')).toHaveTextContent('이미 승인한 곳입니다. 저장하면 바로 이어서 보냅니다.')
    expect(page.getByTestId('embedding-api')).not.toHaveTextContent('승인하기 전에는 보내지 않습니다')
    fireEvent.change(form.getByLabelText('임베딩 모델 이름'), { target: { value: 'embed-large' } })
    expect(save).toHaveTextContent('저장하고 무엇이 나가는지 보기')
    fireEvent.change(address, { target: { value: 'https://other.example/v1' } })
    expect(save).toBeDisabled()
    expect(page.getByTestId('embedding-api')).toHaveTextContent('승인하기 전에는 보내지 않습니다')
    fireEvent.change(address, { target: { value: 'http://127.0.0.1:18099/v1' } })
    expect(save).toBeEnabled()
  })

  it('승인하기 전에는 나간다고 하지 않고, 앞의 모델이 있으면 끄지 않고 거기로 돌아간다', async () => {
    const approval: EmbeddingApproval = { needed: true, approved: false, queryApproval: null, destination: 'embed.library.example', model: 'embed-small', docs: 12, chars: 34000, chunksEstimate: 60, leftOut: [], sample: null }
    const pending = { ...EXTERNAL, approved: false, ready: false, blockedBy: 'needs-approval' as const, progress: half({ embeddedDocs: 0 }) }
    const open = (state: EmbeddingState) => {
      const calls: string[] = []
      renderRealApp('/settings/embedding', [
        getJson('/v1/status', status()),
        getJson('/v1/embedding', state),
        getJson('/v1/embedding/approval', approval),
        http.post(apiAt('/v1/embedding/config'), async ({ request }) => {
          calls.push(JSON.stringify(await request.json()))
          return HttpResponse.json(READY)
        }),
      ])
      return calls
    }
    const calls = open({ ...pending, switching: { fromModel: 'bge-m3', searchingWith: 'old', canGoBack: true } })
    expect(await page.findByTestId('embedding-status')).toHaveTextContent('승인하면 글과 찾는 말이 embed.library.example(으)로 나갑니다. 지금은 보내지 않습니다.')
    const card = within(page.getByTestId('embedding-approval'))
    fireEvent.click(await card.findByRole('button', { name: '보내지 않고 앞의 모델로 돌아가기' }))
    await waitFor(() => expect(calls).toEqual(['{"provider":"ollama","model":"bge-m3"}']))
    cleanup()

    open(pending)
    expect(await page.findByRole('button', { name: '보내지 않기(끄기)' })).toBeInTheDocument()
  })

  it('받은 모델이 하나도 없으면 고르라고 하지 않고 받은 뒤에 할 일을 알린다', async () => {
    openSettings(embeddingState({ ollama: { url: 'http://127.0.0.1:11434', running: true, models: [] } }))
    const box = await page.findByTestId('embedding-ollama')
    expect(box).toHaveTextContent('터미널에서 모델을 하나 받은 뒤 [다시 확인]을 누르세요.')
    expect(box).not.toHaveTextContent('고르면 바로 계산을 시작합니다')
  })

  it('쓰던 모델이 없어졌으면 바꾸는 동안 앞의 모델로 찾는다고 하지 않는다', async () => {
    openSettings({ ...READY, ready: false, blockedBy: 'model-missing', ollama: { ...READY.ollama, models: [ollamaModel('embeddinggemma', true)] } })
    fireEvent.click(await page.findByRole('button', { name: '다른 모델로 바꾸기' }))
    const box = await page.findByTestId('embedding-ollama')
    expect(box).toHaveTextContent('그동안 계산을 마친 글만 뜻으로 찾고')
    expect(box).not.toHaveTextContent('앞의 모델로 찾습니다')
  })

  it('껐어도 만들어 둔 것이 있으면 모두 다시 계산한다고 하지 않는다', async () => {
    openSettings(embeddingState({ progress: progress({ embeddedDocs: 12, pendingDocs: 0, percent: 100 }), vectorBytes: 300_000 }))
    expect(await page.findByTestId('embedding-estimate')).toHaveTextContent('앞서 계산한 글 12개가 남아 있습니다. 같은 모델을 고르면 나머지만 계산합니다.')
  })

  it('이 PC의 다른 서버에서 Ollama 로 바꿀 때 앞의 모델로 찾는다고 하지 않는다', async () => {
    openSettings({ ...EXTERNAL, external: false, baseUrl: 'http://127.0.0.1:18099/v1' })
    fireEvent.click(await page.findByRole('button', { name: '다른 모델로 바꾸기' }))
    fireEvent.click(await page.findByRole('radio', { name: /이 PC의 Ollama/ }))
    expect(await page.findByTestId('embedding-ollama')).toHaveTextContent('그동안 계산을 마친 글만 뜻으로 찾고')
  })

  it('옛 판의 서버가 답해도 화면이 죽지 않는다', async () => {
    const old = {
      provider: 'ollama' as const, model: 'bge-m3', baseUrl: null, hasKey: false, external: false, approved: false, destination: '이 PC의 Ollama', ready: true, blockedBy: null, hint: null,
      ollama: { url: 'http://127.0.0.1:11434', running: true, models: [{ name: 'bge-m3', looksEmbedding: true }] },
      fakeAvailable: false, progress: { targetDocs: 12, embeddedDocs: 12, pendingDocs: 0, chunks: 40, running: false, percent: 100 }, lastError: null, vectorBytes: 0,
    }
    expect(fullState(old)).toMatchObject({ canSearch: true, switching: null, progress: { failedDocs: 0, retryAt: null } })
    // 칸이 없으면 이름으로 가려, 글을 밖으로 보내는 모델을 고르게 두지 않는다
    const named = ['demo-embed:480b-cloud', 'demo-embed:cloud', 'cloud-embed'].map((name) => ({ name, looksEmbedding: true }))
    expect(fullState({ ...old, ollama: { ...old.ollama, models: named } }).ollama.models.map((model) => model.cloud)).toEqual([true, true, false])
    openSettings(old as unknown as EmbeddingState)
    expect(await page.findByTestId('embedding-line')).toHaveTextContent('글 12개를 모두 뜻으로 찾을 수 있습니다.')
  })

  it('남은 시간과 다시 해 볼 시각을 쓰는 말로 적는다', () => {
    expect([40, 720, 7200, 7500].map(etaText)).toEqual(['1분 안에 끝납니다', '12분쯤 남았습니다', '2시간쯤 남았습니다', '2시간 5분쯤 남았습니다'])
    const now = new Date(2026, 11, 27, 14, 2)
    expect(retryText(new Date(2026, 11, 27, 14, 32).toISOString(), now)).toBe('14:32에')
    expect(retryText(new Date(2026, 11, 28, 0, 5).toISOString(), now)).toBe('12월 28일 00:05에')
    expect(retryText(new Date(2026, 11, 27, 14, 1).toISOString(), now)).toBe('곧')
  })
})

describe('비슷한 자료 · 거의 같은 문서', () => {
  it('중복·버전의 거의 같은 문서 탭: 꺼져 있으면 켜는 곳을 알리고, 켜져 있으면 묶음과 근거를 보인다', async () => {
    const duplicates = { identical: { totalGroups: 0, totalItems: 0, extraBytes: 0, groups: [] }, chains: { totalGroups: 0, totalItems: 0, groups: [] }, limit: 200 }
    const first = renderRealApp('/organize/duplicates?tab=near', [
      getJson('/v1/status', status()),
      getJson('/v1/library/duplicates', duplicates),
      getJson('/v1/embedding/near-duplicates', { state: 'off', model: null, threshold: 0.9, docs: 0, capped: false, pendingDocs: 0, groups: [] }),
    ])
    expect(await page.findByTestId('dup-near-off')).toHaveTextContent('뜻으로 찾기를 켜면')
    first.unmount()

    renderRealApp('/organize/duplicates?tab=near', [
      getJson('/v1/status', status()),
      getJson('/v1/library/duplicates', duplicates),
      getJson('/v1/embedding/near-duplicates', {
        state: 'ready',
        model: 'bge-m3',
        threshold: 0.9,
        docs: 12,
        capped: false,
        pendingDocs: 0,
        groups: [
          {
            id: 'nd_1',
            similarity: { min: 0.96, max: 0.96 },
            confidence: 'medium',
            decidedBy: 'embedding',
            evidence: '글의 뜻 벡터가 96% 가깝습니다(모델 bge-m3).',
            members: [
              { itemId: ITEM_ID, sourceId: 'src_1', title: '연체료 안내.md', path: '규정/연체료 안내.md', kind: 'document/markdown', chars: 120 },
              { itemId: 'itm_2', sourceId: 'src_1', title: '연체료 안내 (수정).md', path: '규정/연체료 안내 (수정).md', kind: 'document/markdown', chars: 120 },
            ],
          },
        ],
      }),
    ])
    const group = await page.findByTestId('dup-near-group')
    expect(group).toHaveTextContent('2건 · 96% 가까움')
    expect(group).toHaveTextContent('뜻을 견줘 추정 · 확신 보통')
    expect(group).toHaveTextContent('근거: 글의 뜻 벡터가 96% 가깝습니다')
    expect(within(group).getAllByRole('link')).toHaveLength(2)
  })

  it('견주다 멈췄으면 없다고 하지 않고, 더 가까운 것만 다시 찾게 한다', async () => {
    const asked: string[] = []
    renderRealApp('/organize/duplicates?tab=near', [
      getJson('/v1/status', status()),
      getJson('/v1/library/duplicates', { identical: { totalGroups: 0, totalItems: 0, extraBytes: 0, groups: [] }, chains: { totalGroups: 0, totalItems: 0, groups: [] }, limit: 200 }),
      http.get(apiAt('/v1/embedding/near-duplicates'), ({ request }) => {
        const threshold = new URL(request.url).searchParams.get('threshold')
        asked.push(String(threshold))
        return HttpResponse.json({ state: 'ready', model: 'bge-m3', threshold: Number(threshold ?? 0.9), docs: 12, capped: threshold === null, pendingDocs: 0, groups: [] })
      }),
    ])
    expect(await page.findByTestId('dup-near-capped')).toHaveTextContent('아래에 없는 묶음이 더 있을 수 있습니다')
    expect(page.queryByText(/묶음이 없습니다/)).toBeNull()
    fireEvent.click(page.getByRole('button', { name: '95% 넘게 가까운 것만 찾기' }))
    expect(await page.findByText(/묶음이 없습니다/)).toBeInTheDocument()
    expect(asked).toEqual(['null', '0.95'])
  })
})
