import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { status, statusBatch } from '../../test/fixtures'
import { apiAt, getJson, quietServer, renderRealApp } from '../../test/render'

const PROJECTS = {
  currentId: 'prj_a',
  projects: [{ id: 'prj_a', name: '기본 프로젝트', isDefault: true, items: 12, repos: 0, createdAt: '2026-12-01T00:00:00.000Z' }],
}

const TOPIC = { id: 'cat_rule', name: '규정', kind: 'topic', stage: 'candidate', count: 3, assumed: 1, basis: "폴더 '규정'에서 알아서 만듦", keywords: [] }

function overview(openQuestions = 1) {
  return {
    project: { id: 'prj_a', name: '기본 프로젝트', isDefault: true },
    categories: [TOPIC],
    totals: { items: 12, placed: 3, unplaced: 2, asked: 4, aside: 3, pending: 0 },
    openQuestions,
  }
}

const QUESTION = {
  id: 'q_1',
  status: 'open',
  basis: 'name',
  word: '견적서',
  suggestedName: '견적서',
  count: 4,
  samples: [{ itemId: 'itm_1', fileName: '견적서_가람서점.md', path: '견적서_가람서점.md' }],
}

const ASIDE = {
  groups: [
    {
      kind: 'installer',
      label: '설치 파일·디스크 이미지',
      why: '프로그램을 까는 파일입니다',
      count: 2,
      bytes: 2048,
      decision: 'undecided',
      remembered: false,
      samples: [{ itemId: 'itm_9', fileName: 'viewer-setup.exe', path: 'viewer-setup.exe', bytes: 1024 }],
    },
  ],
}

function base() {
  return [...quietServer(), getJson('/v1/projects', PROJECTS), getJson('/v1/categories', overview()), getJson('/v1/classify/aside', ASIDE)]
}

describe('분류 화면', () => {
  it('카테고리 화면: 카테고리별 자료 수와 질문·따로 묶은 것을 보이고, 따로 묶은 것을 한 번에 뺀다', async () => {
    let sent: unknown = null
    renderRealApp('/categories', [
      ...base(),
      http.post(apiAt('/v1/classify/aside'), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ changed: 2, placed: 3, unplaced: 2, asked: 4 })
      }),
    ])
    const page = await screen.findByTestId('real-categories')
    expect(await within(page).findByRole('link', { name: /규정/ })).toHaveAttribute('href', '/categories/c/cat_rule')
    expect(page).toHaveTextContent('설치 파일·디스크 이미지')
    expect(within(page).getByRole('link', { name: /질문/ })).toHaveAttribute('href', '/organize/coordinator')

    fireEvent.click(within(page).getByRole('button', { name: /한 번에 빼기/ }))
    await waitFor(() => expect(sent).toMatchObject({ kind: 'installer', decision: 'exclude' }))
  })

  it('질문함: 묶음으로 묻고, 답하면 이름·기억하기와 함께 보낸 뒤 되돌리기를 보인다', async () => {
    let sent: unknown = null
    renderRealApp('/organize/coordinator', [
      ...base(),
      getJson('/v1/classify/questions', { todayLimit: 3, answeredToday: 0, questions: [QUESTION] }),
      http.post(apiAt('/v1/classify/questions/q_1/answer'), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ questionId: 'q_1', action: 'create', categoryId: 'cat_new', categoryName: '견적서', applied: 4, remembered: true, remaining: 0 })
      }),
    ])
    const card = await screen.findByTestId('inbox-card')
    expect(card).toHaveTextContent("파일 이름이 '견적서'(으)로 시작하는 자료 4개는 어디에 둘까요?")
    expect(within(card).getByLabelText('새 카테고리 이름')).toHaveValue('견적서')

    fireEvent.click(within(card).getByRole('button', { name: /이 이름의 카테고리에 두기/ }))
    await waitFor(() => expect(sent).toEqual({ action: 'create', remember: true, name: '견적서' }))
    const done = await screen.findByTestId('inbox-done')
    expect(done).toHaveTextContent("4개를 '견적서'에 두었습니다. 앞으로 같은 꼴은 묻지 않습니다.")
    expect(within(done).getByRole('button', { name: '되돌리기' })).toBeInTheDocument()
  })

  it('카테고리 하나: 붙인 까닭을 보이고, 고른 자료를 끌지 않고 다른 카테고리로 옮긴다', async () => {
    let sent: unknown = null
    const other = { ...TOPIC, id: 'cat_memo', name: '메모', count: 5, assumed: 0 }
    renderRealApp('/categories/c/cat_rule', [
      // 먼저 적은 처리기가 먼저 답한다
      getJson('/v1/categories', { ...overview(), categories: [TOPIC, other] }),
      ...base(),
      getJson('/v1/categories/cat_rule/items', {
        category: TOPIC,
        total: 1,
        limit: 100,
        offset: 0,
        rows: [
          {
            itemId: 'itm_1',
            fileName: '예약 안내.hwpx',
            path: '규정/예약 안내.hwpx',
            sourceName: 'library-docs',
            confidence: 'assumed',
            origin: 'auto',
            byMe: false,
            evidence: [{ type: 'folder', text: "폴더 이름에 '규정'" }],
            candidates: [],
          },
        ],
      }),
      http.post(apiAt('/v1/classify/assign'), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ changed: 1, placed: 3, unplaced: 2, asked: 4 })
      }),
    ])
    const row = await screen.findByTestId('category-item-itm_1')
    expect(row).toHaveTextContent("왜 여기인가요? 폴더 이름에 '규정'")
    expect(within(row).getByRole('button', { name: '맞음' })).toBeInTheDocument()

    fireEvent.click(within(row).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /고른 1개를 다른 카테고리로/ }))
    fireEvent.click(await screen.findByRole('button', { name: /메모/ }))
    await waitFor(() => expect(sent).toEqual({ itemIds: ['itm_1'], add: ['cat_memo'], remove: ['cat_rule'] }))
  })

  describe('아직 자리 없음의 가까운 곳', () => {
    const MEMO = { ...TOPIC, id: 'cat_memo', name: '메모' }
    const item = (id: string, candidates: { categoryId: string; name: string; signals: never[] }[] = []) => ({
      itemId: id, fileName: `${id}.md`, path: `받은 것/${id}.md`, sourceName: 'library-docs', confidence: null, origin: null, byMe: false, evidence: [], candidates,
    })
    const guess = (itemId: string) => ({ itemId, categoryId: 'cat_rule', name: '규정', votes: 5, of: 8, nearest: ['대출-규칙.md', '연체-안내.md'] })
    const rows = [item('itm_1', [{ categoryId: 'cat_rule', name: '규정', signals: [] }]), item('itm_2', [{ categoryId: 'cat_memo', name: '메모', signals: [] }]), item('itm_3')]
    function openUnplaced(near: Parameters<typeof http.get>[1]) {
      const sent: unknown[] = []
      renderRealApp('/categories/c/unplaced', [
        getJson('/v1/categories', { ...overview(), categories: [TOPIC, MEMO] }),
        ...base(),
        getJson('/v1/categories/unplaced/items', { category: null, total: 3, limit: 100, offset: 0, rows }),
        http.get(apiAt('/v1/classify/near'), near),
        http.post(apiAt('/v1/classify/assign'), async ({ request }) => {
          sent.push(await request.json())
          return HttpResponse.json({ changed: 1, placed: 4, unplaced: 1, asked: 4 })
        }),
      ])
      return sent
    }

    it('비슷한 자료로 짐작한 곳은 까닭을 붙이고, 이미 있는 곳이면 한 단추에 까닭만 더한다', async () => {
      const sent = openUnplaced(() => HttpResponse.json({ state: 'ready', items: [guess('itm_1'), guess('itm_2'), guess('itm_far')] }))
      const pick = await screen.findByRole('button', { name: "'규정'에 둘 만한 것 2개 고르기" })
      const [same, both, none] = ['itm_1', 'itm_2', 'itm_3'].map((id) => screen.getByTestId(`category-item-${id}`))
      expect(within(same!).getAllByRole('button', { name: /에 두기/ })).toHaveLength(1)
      expect(same).toHaveTextContent('규정에 두기(비슷한 자료 5개가 여기 있음: 대출-규칙.md · 연체-안내.md)')
      expect(within(both!).getAllByRole('button', { name: /에 두기/ }).map((one) => one.textContent)).toEqual(['메모에 두기', '규정에 두기'])
      expect(none).not.toHaveTextContent('가까운 곳')
      // 미리 체크하지 않고, 눌러도 체크만 된다
      expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
      fireEvent.click(pick)
      expect(screen.getByRole('button', { name: '고른 2개를 카테고리에 두기' })).toBeEnabled()
      expect(sent).toEqual([])
      // 손으로 고른 것을 바꾸게 되면 단추에 밝힌다. 짐작한 곳에는 목록에서 다시 찾지 않고 둔다
      expect(screen.getByRole('button', { name: "'규정'에 둘 만한 것 2개로 바꿔 고르기" })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: "고른 2개를 '규정'에 두기" })).toBeEnabled()
      fireEvent.click(within(both!).getByRole('button', { name: '규정에 두기' }))
      await waitFor(() => expect(sent).toEqual([{ itemIds: ['itm_2'], add: ['cat_rule'] }]))
    })

    it('짐작으로 고른 것은 그 자리에 바로 두고, 손으로 처음부터 고른 것에는 그 단추가 없다', async () => {
      const sent = openUnplaced(() => HttpResponse.json({ state: 'ready', items: [guess('itm_1'), guess('itm_2')] }))
      const pick = await screen.findByRole('button', { name: "'규정'에 둘 만한 것 2개 고르기" })
      const box = (id: string) => within(screen.getByTestId(`category-item-${id}`)).getByRole('checkbox')
      fireEvent.click(box('itm_3'))
      expect(screen.queryByRole('button', { name: /개를 '규정'에 두기/ })).toBeNull()
      fireEvent.click(pick)
      fireEvent.click(box('itm_1'))
      fireEvent.click(screen.getByRole('button', { name: "고른 1개를 '규정'에 두기" }))
      await waitFor(() => expect(sent).toEqual([{ itemIds: ['itm_2'], add: ['cat_rule'] }]))
    })

    it('옛 서버거나 꺼져 있으면 지금처럼 보이고, 실패하면 목록은 두고 다시 찾게 한다', async () => {
      let answer = () => HttpResponse.json({ message: '없는 주소입니다.' }, { status: 404 })
      openUnplaced(() => answer())
      const row = await screen.findByTestId('category-item-itm_1')
      await waitFor(() => expect(row).toHaveTextContent('가까운 곳:규정에 두기'))
      expect(row).not.toHaveTextContent('비슷한 자료')
      expect(screen.queryByTestId('near-categories-failed')).toBeNull()
      cleanup()

      answer = () => HttpResponse.json({ message: '글을 견주지 못했습니다.' }, { status: 500 })
      openUnplaced(() => answer())
      const failed = await screen.findByTestId('near-categories-failed')
      expect(failed).toHaveTextContent('글을 견주지 못했습니다.')
      expect(screen.getByTestId('category-item-itm_1')).toBeInTheDocument()
      fireEvent.click(within(failed).getByRole('button', { name: '다시 찾기' }))
      expect(await screen.findByTestId('near-categories-failed')).toBeInTheDocument()
    })
  })

  it('메뉴에 카테고리와 질문함이 있고, 위쪽 띠에서 프로젝트를 고를 수 있다', async () => {
    renderRealApp('/categories', base())
    const picker = await screen.findByTestId('project-picker')
    expect(within(picker).getByRole('combobox', { name: '프로젝트 고르기' })).toHaveTextContent('기본 프로젝트 (12)')
    expect(screen.getByRole('link', { name: '카테고리' })).toHaveAttribute('href', '/categories')
    expect(screen.getByRole('link', { name: '질문함' })).toHaveAttribute('href', '/organize/coordinator')
  })
  it('카테고리 화면: 저장소 구역이 주제 위에 있고, 저장소가 많으면 자료 많은 20개만 보이다가 펼친다', async () => {
    const repos = Array.from({ length: 25 }, (_, index) => ({ id: `cat_repo${index}`, name: `loan-service-${index}`, kind: 'repo', stage: 'confirmed', count: 100 - index, assumed: 0, basis: `저장소 'loan-service-${index}'`, keywords: [] }))
    renderRealApp('/categories', [getJson('/v1/categories', { ...overview(0), categories: [...repos, TOPIC] }), ...base()])
    const page = await screen.findByTestId('real-categories')
    const repoBox = await within(page).findByTestId('categories-repos')
    const topicBox = within(page).getByTestId('categories-topics')
    expect(repoBox.compareDocumentPosition(topicBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(repoBox).toHaveTextContent('저장소 25')
    expect(repoBox).toHaveTextContent('저장소에서 온 파일은 저장소 하나에 한 자리로 묶습니다. 안의 폴더 이름으로는 주제를 만들지 않습니다.')
    expect(within(repoBox).getAllByRole('listitem')).toHaveLength(20)
    expect(within(repoBox).queryByText('loan-service-20')).not.toBeInTheDocument()

    fireEvent.click(within(repoBox).getByRole('button', { name: '나머지 5개 펼치기' }))
    expect(within(repoBox).getAllByRole('listitem')).toHaveLength(25)
    expect(within(repoBox).getByText('loan-service-24')).toBeInTheDocument()
  })

  it('나누는 방법이 바뀌면 카테고리 화면을 열 때 한 번 저절로 다시 나누고, 무슨 일인지 말로 알린다', async () => {
    let runs = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const stale = { ...overview(0), totals: { items: 12, placed: 6, unplaced: 2, asked: 4, aside: 0, pending: 12 } }
    const fresh = { ...overview(0), totals: { items: 12, placed: 10, unplaced: 2, asked: 0, aside: 0, pending: 0 } }
    renderRealApp('/categories', [
      http.get(apiAt('/v1/categories'), () => HttpResponse.json(runs === 0 ? stale : fresh)),
      http.post(apiAt('/v1/classify/run'), async () => {
        await gate
        runs += 1
        return HttpResponse.json({ changed: 12, placed: 10, unplaced: 2, asked: 0 })
      }),
      ...base(),
    ])
    const running = await screen.findByTestId('classify-running')
    expect(running).toHaveTextContent('나누는 방법이 바뀌어 자료 12개를 다시 나누고 있습니다. 직접 답했거나 옮긴 것은 그대로 둡니다.')
    release()
    const done = await screen.findByTestId('classify-redone')
    expect(done).toHaveTextContent('다시 나눴습니다 — 자리 잡음 10 · 아직 자리 없음 2 · 물어볼 것 0')
    await waitFor(() => expect(screen.queryByTestId('classify-running')).not.toBeInTheDocument())
    expect(runs).toBe(1)
  })

  it('새로 들어온 자료만 있을 때는 "새로 들어온 자료"라고 말한다', async () => {
    let runs = 0
    const before = { ...overview(0), totals: { items: 12, placed: 6, unplaced: 2, asked: 0, aside: 0, pending: 4 } }
    const after = { ...overview(0), totals: { items: 12, placed: 10, unplaced: 2, asked: 0, aside: 0, pending: 0 } }
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    renderRealApp('/categories', [
      http.get(apiAt('/v1/categories'), () => HttpResponse.json(runs === 0 ? before : after)),
      http.post(apiAt('/v1/classify/run'), async () => {
        await gate
        runs += 1
        return HttpResponse.json({ changed: 4, placed: 10, unplaced: 2, asked: 0 })
      }),
      ...base(),
    ])
    expect(await screen.findByTestId('classify-running')).toHaveTextContent('새로 들어온 자료 4개를 나누는 중…')
    release()
    await waitFor(() => expect(screen.queryByTestId('classify-running')).not.toBeInTheDocument())
    expect(screen.queryByTestId('classify-redone')).not.toBeInTheDocument()
  })

  it("질문함을 먼저 열어도 저절로 다시 나누고, 그 전의 옛 질문('true' 같은 코드 낱말)은 한 번도 보이지 않는다", async () => {
    let runs = 0
    const seen: string[] = []
    const old = { ...QUESTION, id: 'q_old', basis: 'word', word: 'true', suggestedName: 'true', count: 9 }
    const stale = { ...overview(1), totals: { items: 12, placed: 3, unplaced: 0, asked: 9, aside: 0, pending: 12 } }
    const fresh = { ...overview(0), totals: { items: 12, placed: 3, unplaced: 9, asked: 0, aside: 0, pending: 0 } }
    renderRealApp('/organize/coordinator', [
      http.get(apiAt('/v1/categories'), () => HttpResponse.json(runs === 0 ? stale : fresh)),
      http.get(apiAt('/v1/classify/questions'), () => HttpResponse.json({ todayLimit: 3, answeredToday: 0, questions: runs === 0 ? [old] : [] })),
      http.post(apiAt('/v1/classify/run'), async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
        runs += 1
        return HttpResponse.json({ changed: 12, placed: 3, unplaced: 9, asked: 0 })
      }),
      ...base(),
    ])
    const watch = new MutationObserver(() => seen.push(document.body.textContent ?? ''))
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })
    expect(await screen.findByTestId('classify-running')).toHaveTextContent('나누는 방법이 바뀌어 자료 12개를 다시 나누고 있습니다')
    const empty = await screen.findByTestId('inbox-empty')
    watch.disconnect()
    expect(empty).toHaveTextContent('물어볼 것이 없습니다')
    expect(screen.getByTestId('classify-redone')).toHaveTextContent('다시 나눴습니다')
    expect(runs).toBe(1)
    expect(seen.some((text) => text.includes("'true'"))).toBe(false)
    expect(screen.queryByTestId('inbox-card')).not.toBeInTheDocument()
  })
  it('돌던 묶음이 끝나면 위쪽 띠의 프로젝트 자료 수를 다시 받아 새 값으로 보인다', async () => {
    let statusCalls = 0
    let done = false
    renderRealApp('/categories', [
      http.get(apiAt('/v1/status'), () => {
        statusCalls += 1
        // 처음 두 번은 돌고 있는 묶음이 있고, 그 뒤로는 끝나 사라진다.
        done = statusCalls > 2
        return HttpResponse.json(status(done ? [] : [statusBatch()]))
      }),
      http.get(apiAt('/v1/projects'), () => HttpResponse.json({ ...PROJECTS, projects: [{ ...PROJECTS.projects[0], items: done ? 32 : 12 }] })),
      ...base(),
    ])
    const picker = await screen.findByTestId('project-picker')
    expect(within(picker).getByRole('combobox', { name: '프로젝트 고르기' })).toHaveTextContent('기본 프로젝트 (12)')
    await waitFor(() => expect(within(picker).getByRole('combobox', { name: '프로젝트 고르기' })).toHaveTextContent('기본 프로젝트 (32)'))
  })
})
