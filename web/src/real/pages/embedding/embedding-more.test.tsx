import { cleanup, fireEvent, render, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import type { NearDuplicateGroup, NearDuplicates } from '../../api/embedding'
import type { EmbeddingCoverage, NearText } from '../../api/embedding-more'
import { RealProviders } from '../../providers'
import { createRealQueryClient } from '../../query-client'
import { status } from '../../test/fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'
import { CoverageLine } from './CoverageLine'
import { withoutTextPairs } from './near-groups'

/** 준비 n/m 한 줄과 '거의 같은 문서' 탭의 목록 둘. 값은 모두 지어낸 것이다(도서관 대출 업무) */

function group(id: string, names: string[], decidedBy: 'embedding' | 'text' = 'embedding'): NearDuplicateGroup {
  return {
    id,
    similarity: { min: 0.92, max: 0.96 },
    confidence: 'medium',
    decidedBy,
    evidence: decidedBy === 'text' ? '글이 96% 겹칩니다.' : '글의 뜻이 96% 가깝습니다.',
    members: names.map((name) => ({ itemId: `itm_${name}`, sourceId: 'src_1', title: `${name}.md`, path: `안내/${name}.md`, kind: 'document/markdown', chars: 900 })),
  }
}
const textAnswer = (over: Partial<NearText> = {}): NearText => ({ state: 'ready', model: null, threshold: 0.8, docs: 12, capped: false, pendingDocs: 0, groups: [], ready: 12, total: 12, running: false, ...over })
const meaningAnswer = (over: Partial<NearDuplicates> = {}): NearDuplicates => ({ state: 'ready', model: 'bge-m3', threshold: 0.9, docs: 12, capped: false, pendingDocs: 0, groups: [], ...over })
const OFF = meaningAnswer({ state: 'off', model: null, docs: 0 })

describe('준비 n/m 한 줄', () => {
  function line(answer: () => Response) {
    const asked: string[] = []
    server.use(
      http.get(apiAt('/v1/embedding/coverage'), ({ request }) => {
        asked.push(new URL(request.url).search)
        return answer()
      }),
    )
    const view = render(
      <RealProviders client={createRealQueryClient()}>
        <MemoryRouter>
          <CoverageLine of={{ dataset: 'dst_loan' }} />
        </MemoryRouter>
      </RealProviders>,
    )
    return { asked, ...view }
  }
  const covered = (over: Partial<EmbeddingCoverage>) => () => HttpResponse.json({ state: 'ready', ready: 118, total: 120, failed: 0, ...over })

  it('준비된 수와 빠진 글을 적고, 모자라면 상태로 가는 길을 둔다', async () => {
    const { asked } = line(covered({ failed: 1 }))
    const shown = await page.findByTestId('embedding-coverage')
    expect(shown).toHaveTextContent('뜻으로 찾기 준비 118/120 · 빠진 글 1개')
    expect(within(shown).getByRole('link')).toHaveAttribute('href', '/settings/embedding')
    expect(asked).toEqual(['?dataset=dst_loan'])
  })

  it('다 됐으면 길을 두지 않고, 글이 없으면 0/0 으로 적지 않는다', async () => {
    line(covered({ ready: 120 }))
    expect(within(await page.findByTestId('embedding-coverage')).queryByRole('link')).toBeNull()
    cleanup()
    line(covered({ ready: 0, total: 0 }))
    expect(await page.findByTestId('embedding-coverage')).toHaveTextContent('뜻으로 찾을 글이 없습니다.')
  })

  it('꺼져 있거나 옛 서버면 그리지 않는다', async () => {
    for (const answer of [covered({ state: 'off', ready: 0, total: 0 }), () => fail(404, '없는 주소입니다.')]) {
      const { asked, container } = line(answer)
      await waitFor(() => expect(asked).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(container).toBeEmptyDOMElement()
      cleanup()
    }
  })

  it('답이 늦으면 세는 중이라고 알리고, 실패하면 0 으로 보이지 않고 다시 세게 한다', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let tries = 0
    line(() => {
      tries += 1
      return tries === 1 ? fail(500, '글을 세지 못했습니다.') : HttpResponse.json({ state: 'ready', ready: 5, total: 5, failed: 0 })
    })
    const failed = await page.findByTestId('embedding-coverage-failed')
    expect(failed).toHaveTextContent('글을 세지 못했습니다.')
    fireEvent.click(within(failed).getByRole('button', { name: '다시 세기' }))
    expect(await page.findByTestId('embedding-coverage')).toHaveTextContent('5/5')
    cleanup()

    server.use(
      http.get(apiAt('/v1/embedding/coverage'), async () => {
        await gate
        return HttpResponse.json({ state: 'ready', ready: 1, total: 1, failed: 0 })
      }),
    )
    render(
      <RealProviders client={createRealQueryClient()}>
        <MemoryRouter>
          <CoverageLine of={{ project: 'prj_loan' }} />
        </MemoryRouter>
      </RealProviders>,
    )
    expect(await page.findByText('뜻으로 찾기 준비를 세는 중…', {}, { timeout: 2000 })).toBeInTheDocument()
    release()
    expect(await page.findByTestId('embedding-coverage')).toHaveTextContent('1/1')
  })
})

describe('거의 같은 문서 탭', () => {
  /** text · meaning 은 물을 때마다 불린다. 시작 요청은 starts 에 모인다 */
  function openTab(text: () => Response, meaning: () => Response = () => HttpResponse.json(OFF), onStart: () => Response = () => HttpResponse.json({ started: true, pendingDocs: 0 })) {
    const starts: unknown[] = []
    renderRealApp('/organize/duplicates?tab=near', [
      getJson('/v1/status', status()),
      getJson('/v1/library/duplicates', { identical: { totalGroups: 0, totalItems: 0, extraBytes: 0, groups: [] }, chains: { totalGroups: 0, totalItems: 0, groups: [] }, limit: 200 }),
      http.get(apiAt('/v1/near-text'), text),
      http.get(apiAt('/v1/embedding/near-duplicates'), meaning),
      http.post(apiAt('/v1/near-text/start'), async ({ request }) => {
        starts.push(await request.json())
        return onStart()
      }),
    ])
    return starts
  }

  it('뜻으로 찾기가 꺼져 있어도 글이 거의 같은 묶음이 나오고, 준비가 다 됐으면 시작하지 않는다', async () => {
    const starts = openTab(() => HttpResponse.json(textAnswer({ groups: [group('t1', ['연체', '연체-사본'], 'text')] as NearText['groups'] })))
    const card = await page.findByTestId('dup-text-group')
    expect(card).toHaveTextContent('2건 · 92%~96% 겹침')
    expect(card).toHaveTextContent('글의 겹침으로 추정')
    expect(await page.findByTestId('dup-near-off')).toBeInTheDocument()
    expect(page.queryByTestId('dup-text-progress')).toBeNull()
    expect(starts).toEqual([])
  })

  it('준비가 모자라면 한 번 시작하고, 다 되기 전에는 없다고 하지 않고 견준 수를 보인다', async () => {
    let started = false
    let asked = 0
    const starts = openTab(
      () => {
        if (!started) return HttpResponse.json(textAnswer({ docs: 0, ready: 0, total: 1240, pendingDocs: 1240 }))
        asked += 1
        return HttpResponse.json(asked < 3 ? textAnswer({ docs: 300, ready: 310, total: 1240, pendingDocs: 930, running: asked === 1 }) : textAnswer({ docs: 1200, ready: 1240, total: 1240 }))
      },
      undefined,
      () => {
        started = true
        return HttpResponse.json({ started: true, pendingDocs: 1240 })
      },
    )
    const line = await page.findByTestId('dup-text-progress')
    expect(line).toHaveTextContent('글 1,240개 가운데 0개를 견줬습니다.')
    expect(page.queryByText(/거의 같은 문서가 없습니다/)).toBeNull()
    await waitFor(() => expect(page.getByTestId('dup-text-progress')).toHaveTextContent('310개를 견줬습니다.'))
    // 차례 사이에 도는 작업이 없어도 이어서 물어 끝을 본다
    expect(await page.findByText(/글이 거의 같은 문서가 없습니다\(글 1,200개를 견줌\)/)).toBeInTheDocument()
    expect(starts).toEqual([{}])
  })

  it('시작하지 못하면 까닭과 이어서 견주는 단추를 보이고 거듭 보내지 않는다', async () => {
    const starts = openTab(
      () => HttpResponse.json(textAnswer({ docs: 0, ready: 0, total: 5, pendingDocs: 5 })),
      undefined,
      () => fail(409, '지금은 할 수 없습니다.'),
    )
    const again = await page.findByRole('button', { name: '이어서 견주기' })
    expect(page.getByTestId('dup-text')).toHaveTextContent('지금은 할 수 없습니다.')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(starts).toHaveLength(1)
    fireEvent.click(again)
    await waitFor(() => expect(starts).toHaveLength(2))
  })

  it('일부를 견주지 않았으면 없다고 하지 않는다. 글이 하나도 없으면 그렇게 알린다', async () => {
    openTab(() => HttpResponse.json(textAnswer({ capped: true })))
    expect(await page.findByTestId('dup-text-capped')).toBeInTheDocument()
    expect(page.queryByText(/거의 같은 문서가 없습니다/)).toBeNull()
    cleanup()
    openTab(() => HttpResponse.json(textAnswer({ docs: 0, ready: 0, total: 0 })))
    expect(await page.findByText(/견줄 글이 없습니다/)).toBeInTheDocument()
  })

  it('한쪽이 실패해도 다른 쪽은 보이고, 옛 서버면 뜻의 목록만 보인다', async () => {
    const meaning = () => HttpResponse.json(meaningAnswer({ groups: [group('n1', ['대출', '대출-안내'])] }))
    openTab(() => fail(500, '글을 견주지 못했습니다.'), meaning)
    expect(await page.findByTestId('dup-near-group')).toBeInTheDocument()
    expect(within(page.getByTestId('dup-text')).getByRole('alert')).toHaveTextContent('글을 견주지 못했습니다.')
    expect(within(page.getByTestId('dup-text')).getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument()
    cleanup()
    openTab(() => fail(404, '없는 주소입니다.'), meaning)
    expect(await page.findByTestId('dup-near-group')).toBeInTheDocument()
    expect(page.queryByTestId('dup-text')).toBeNull()
  })

  it('앞의 목록에 나온 쌍은 뜻의 목록에서 뺀다', async () => {
    const text = [group('t1', ['연체', '연체-사본'], 'text')]
    const meaning = [group('n1', ['연체', '연체-사본']), group('n2', ['연체', '연체-사본', '늦은-반납'])]
    expect(withoutTextPairs(meaning, text).map((one) => [one.group.id, one.group.members.length, one.folded])).toEqual([['n2', 2, 1]])
    openTab(
      () => HttpResponse.json(textAnswer({ groups: text as NearText['groups'] })),
      () => HttpResponse.json(meaningAnswer({ groups: meaning.slice(0, 1) })),
    )
    expect(await page.findByText(/모두 위의 '글이 거의 같음'에 있습니다/)).toBeInTheDocument()
    expect(page.queryByTestId('dup-near-group')).toBeNull()
  })
})
