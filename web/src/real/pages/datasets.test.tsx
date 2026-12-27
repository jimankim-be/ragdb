import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type {
  DatasetChunksResponse,
  DatasetDetail,
  DatasetOptions,
  DatasetPreviewResponse,
  DatasetReadiness,
  IndexExportPlan,
  IndexExportResult,
} from '../api/datasets'
import { apiAt, fail, getJson, quietServer, renderRealApp } from '../test/render'

/** 색인 써 내기와 데이터세트 화면. 값은 모두 가상(도서관 자료)이다 */

const SKIPPED = [
  { state: 'secret', label: '비밀 값 의심', count: 1, effect: 'left-out' as const, examples: ['도서관 문서:/설정/키.txt'] },
  { state: 'info-only', label: '파일 정보만(글 없음)', count: 2, effect: 'listed' as const, examples: ['도서관 문서:/표지.png', '도서관 문서:/로고.png'] },
]

function plan(over: Partial<IndexExportPlan> = {}): IndexExportPlan {
  return {
    defaultDir: 'D:/ragdb-home/exports/index',
    total: 21,
    withText: 18,
    listedOnly: 2,
    leftOut: 1,
    sources: 1,
    categories: false,
    skipped: SKIPPED,
    lastRun: null,
    ...over,
  }
}

function readiness(over: Partial<DatasetReadiness> = {}): DatasetReadiness {
  return {
    verdict: 'ready',
    verdictText: '내보낼 수 있습니다 — 자료 17건, 조각 40개쯤 · 알아 둘 것 1가지',
    items: 21,
    usable: 17,
    checks: [
      { key: 'has-items', label: '내보낼 글이 있는가', status: 'pass', count: 17, detail: '조건에 잡힌 21건 가운데 17건의 글을 내보냅니다.', goto: null },
      { key: 'read-failed', label: '읽기 실패', status: 'pass', count: 0, detail: '읽기에 실패한 자료가 없습니다.', goto: null },
      { key: 'duplicates', label: '같은 내용의 중복', status: 'warn', count: 1, detail: '1건은 내용이 다른 자료와 글자 하나까지 같습니다.', goto: '/organize/duplicates' },
      { key: 'chunks', label: '조각 수(어림)', status: 'pass', count: 40, detail: '조각 하나 1,200자 한도로 나누면 40개쯤 됩니다.', goto: null },
    ],
    lengths: { buckets: [{ key: 'tiny', label: '200자 미만', count: 3 }, { key: 'short', label: '200 ~ 2천 자', count: 14 }], totalChars: 30000, median: 900, max: 6000 },
    chunkEstimate: 40,
    chunk: { maxChars: 1200, overlapChars: 0 },
    decidedBy: 'rule',
    ...over,
  }
}

const DATASET_ID = 'dst_example1'

function detail(over: Partial<DatasetDetail> = {}): DatasetDetail {
  return {
    id: DATASET_ID,
    name: '도서관 문서',
    note: '대출과 열람실',
    recipe: { sourceIds: ['src_example1'], groups: [], exts: [], categoryIds: [], q: '' },
    recipeText: ['수집 경로: 도서관 문서'],
    chunk: { maxChars: 1200, overlapChars: 0 },
    createdAt: '2026-12-25T10:00:00+09:00',
    updatedAt: '2026-12-25T10:00:00+09:00',
    items: 21,
    usable: 17,
    verdict: 'ready',
    lastExport: null,
    readiness: readiness(),
    sample: [{ id: 'itm_example1', name: '대출규정.md', path: '규정/대출규정.md', sourceName: '도서관 문서', state: 'text', stateLabel: '글 있음', chars: 1800 }],
    defaultExportDir: `D:/ragdb-home/exports/datasets/${DATASET_ID}`,
    exports: [],
    ...over,
  }
}

const CHUNKS: DatasetChunksResponse = {
  itemId: 'itm_example1',
  name: '대출규정.md',
  chunk: { maxChars: 1200, overlapChars: 0 },
  chars: 1800,
  total: 2,
  chunks: [
    { index: 0, text: '# 대출 규정\n## 기간\n\n책은 두 주 동안 빌립니다.', headings: ['대출 규정', '기간'], page: null, chars: 30 },
    { index: 1, text: '## 연체\n\n연체료는 하루에 백 원입니다.', headings: ['대출 규정', '연체'], page: null, chars: 22 },
  ],
  items: [{ id: 'itm_example1', name: '대출규정.md', chars: 1800 }],
}

const OPTIONS: DatasetOptions = {
  total: 21,
  sources: [{ key: 'src_example1', label: '도서관 문서', count: 21 }],
  groups: [
    { key: 'document', label: '문서', count: 18 },
    { key: 'image', label: '그림', count: 3 },
  ],
  exts: [{ key: 'md', label: '.md', count: 12 }],
  categories: [],
}

describe('색인 써 내기', () => {
  it('무엇을 쓰고 무엇이 빠지는지 보이고, 폴더를 비운 채 누르면 기본 자리에 씁니다', async () => {
    const bodies: unknown[] = []
    const result: IndexExportResult = {
      dir: 'D:/ragdb-home/exports/index',
      at: '2026-12-25T10:02:00+09:00',
      entryFiles: ['AGENTS.md', 'index.md'],
      written: 18,
      unchanged: 0,
      removed: 0,
      withText: 18,
      listedOnly: 2,
      leftOut: 1,
      skipped: SKIPPED,
    }
    renderRealApp('/categories/index-view', [
      ...quietServer(),
      getJson('/v1/index-export', plan()),
      http.post(apiAt('/v1/index-export'), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(result)
      }),
    ])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '색인 써 내기' }).getAttribute('href')).toBe('/categories/index-view')

    const summary = await page.findByTestId('index-plan-summary')
    expect(summary.textContent).toContain('21건 가운데 18건')
    expect(page.getByTestId('skip-list').textContent).toContain('비밀 값 의심 1건')
    expect(page.getByTestId('skip-list').textContent).toContain('싣지 않습니다')

    fireEvent.click(page.getByRole('button', { name: '색인 쓰기' }))
    const done = await page.findByTestId('index-result')
    expect(bodies).toEqual([{}])
    expect(page.getByTestId('index-result-dir').textContent).toBe('D:/ragdb-home/exports/index')
    expect(done.textContent).toContain('새로 썼거나 바뀐 것 18')
    expect(done.textContent).toContain('AGENTS.md')
  })

  it('서버가 폴더를 거절하면 그 까닭을 보이고, 자료가 없으면 넣는 곳을 알려 줍니다', async () => {
    const view = renderRealApp('/categories/index-view', [
      ...quietServer(),
      getJson('/v1/index-export', plan()),
      http.post(apiAt('/v1/index-export'), () => fail(409, '비어 있지 않은 폴더입니다: D:/work')),
    ])
    fireEvent.change(await page.findByLabelText('써 낼 폴더(선택)'), { target: { value: 'D:/work' } })
    fireEvent.click(page.getByRole('button', { name: '색인 쓰기' }))
    expect((await page.findByRole('alert')).textContent).toContain('비어 있지 않은 폴더입니다')
    view.unmount()

    renderRealApp('/categories/index-view', [...quietServer(), getJson('/v1/index-export', plan({ total: 0, withText: 0, listedOnly: 0, leftOut: 0, skipped: [] }))])
    const empty = await page.findByTestId('index-empty')
    expect(within(empty).getByRole('link', { name: '넣기' }).getAttribute('href')).toBe('/ingest/drop')
    expect(page.queryByRole('button', { name: '색인 쓰기' })).toBeNull()
  })
})

describe('데이터세트', () => {
  it('목록이 비면 새로 만드는 곳으로 잇고, 조건을 고르면 잡히는 건수가 보이고, 이름을 적지 않아도 만들 수 있습니다', async () => {
    const previews: unknown[] = []
    const created: unknown[] = []
    const preview: DatasetPreviewResponse = { recipeText: ['수집 경로: 도서관 문서'], readiness: readiness(), sample: detail().sample }
    const { router } = renderRealApp('/datasets', [
      ...quietServer(),
      getJson('/v1/datasets', { datasets: [], totalItems: 21 }),
      getJson('/v1/datasets/options', OPTIONS),
      getJson(`/v1/datasets/${DATASET_ID}`, detail()),
      getJson(`/v1/datasets/${DATASET_ID}/chunks`, CHUNKS),
      http.post(apiAt('/v1/datasets/preview'), async ({ request }) => {
        previews.push(await request.json())
        return HttpResponse.json(preview)
      }),
      http.post(apiAt('/v1/datasets'), async ({ request }) => {
        created.push(await request.json())
        return HttpResponse.json(detail())
      }),
    ])
    fireEvent.click(await page.findByTestId('dataset-new'))
    fireEvent.click(await page.findByRole('checkbox', { name: /도서관 문서/ }))
    await waitFor(() => expect(previews.at(-1)).toMatchObject({ recipe: { sourceIds: ['src_example1'] } }))
    expect((await page.findByTestId('compose-count')).textContent).toContain('내보낼 글 17건')
    // 카테고리가 없으면 카테고리 칸은 그리지 않는다.
    expect(within(page.getByTestId('real-dataset-compose')).queryByText('카테고리')).toBeNull()

    fireEvent.click(page.getByRole('button', { name: '만들고 점검표 보기' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/datasets/d/${DATASET_ID}`))
    expect(created).toEqual([{ name: '도서관 문서', note: '', recipe: { sourceIds: ['src_example1'], groups: [], exts: [], categoryIds: [], q: '' } }])
  })

  it('점검표와 조각을 보이고, 조각 크기를 바꿔 내보내면 설정을 먼저 저장한 뒤 내보냅니다', async () => {
    const calls: string[] = []
    renderRealApp(`/datasets/d/${DATASET_ID}`, [
      ...quietServer(),
      getJson(`/v1/datasets/${DATASET_ID}`, detail()),
      getJson(`/v1/datasets/${DATASET_ID}/chunks`, CHUNKS),
      http.post(apiAt(`/v1/datasets/${DATASET_ID}`), async ({ request }) => {
        calls.push(`save ${JSON.stringify(await request.json())}`)
        return HttpResponse.json(detail({ chunk: { maxChars: 800, overlapChars: 0 } }))
      }),
      http.post(apiAt(`/v1/datasets/${DATASET_ID}/export`), async ({ request }) => {
        calls.push(`export ${JSON.stringify(await request.json())}`)
        return HttpResponse.json({ dir: `D:/ragdb-home/exports/datasets/${DATASET_ID}`, at: '2026-12-25T10:05:00+09:00', files: ['chunks.jsonl', 'dataset.json', 'README.md'], items: 17, chunks: 52, chars: 30000, skipped: [] })
      }),
    ])
    expect((await page.findByTestId('dataset-verdict')).textContent).toContain('내보낼 수 있습니다')
    const duplicate = page.getByTestId('check-duplicates')
    expect(duplicate.getAttribute('data-status')).toBe('warn')
    expect(within(duplicate).getByRole('link', { name: '살펴보기' }).getAttribute('href')).toBe('/organize/duplicates')

    expect((await page.findByTestId('chunk-summary')).textContent).toContain('조각 2개')
    expect(page.getAllByTestId('chunk')[1]?.textContent).toContain('대출 규정 › 연체')

    // 쓸 수 없는 값이면 까닭을 보이고 내보내기를 막는다.
    const size = page.getByLabelText('조각 크기(글자 수 한도)')
    fireEvent.change(size, { target: { value: '50' } })
    expect(page.getByTestId('chunk-problem').textContent).toContain('200 ~ 8,000자')
    expect(page.getByRole('button', { name: '내보내기' })).toHaveProperty('disabled', true)

    fireEvent.change(size, { target: { value: '800' } })
    fireEvent.click(await page.findByRole('button', { name: '설정 저장하고 내보내기' }))
    const result = await page.findByTestId('export-result')
    expect(calls).toEqual(['save {"chunk":{"maxChars":800,"overlapChars":0}}', 'export {}'])
    expect(result.textContent).toContain('조각 52개')
    expect(page.getByTestId('export-result-dir').textContent).toBe(`D:/ragdb-home/exports/datasets/${DATASET_ID}`)
  })
})
