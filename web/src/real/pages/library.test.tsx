import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { setActiveProject } from '../api/classify'
import type {
  FeaturesResponse,
  ItemLineage,
  LibraryDuplicatesResponse,
  LibraryItemsResponse,
  LibraryRow,
  VersionChainGuess,
} from '../api/library'
import { BATCH_ID, ITEM_ID, SOURCE_ID, batch, itemDetail, sourceList, status } from '../test/fixtures'
import { apiAt, getJson, renderRealApp } from '../test/render'

afterEach(() => setActiveProject(null))

/** 자료 목록(면 거르기) · 중복·버전 · 계보 · 기능 등급 화면의 핵심 동작. 값은 모두 가상이다 */

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  return {
    id: ITEM_ID,
    name: '운영 계획_최종.docx',
    path: '기획/운영 계획_최종.docx',
    sourceId: SOURCE_ID,
    sourceName: '내려받은 것',
    repoId: null,
    kind: 'document/docx',
    group: 'document',
    groupLabel: '문서',
    extension: 'docx',
    sizeBytes: 1536,
    modifiedAt: '2026-12-20',
    receivedAt: '2026-12-25T10:02:00+09:00',
    read: 'read',
    readFailure: null,
    storage: 'copied',
    secretSuspect: false,
    vanished: false,
    sameContentCount: 1,
    chainId: null,
    batchId: BATCH_ID,
    ...over,
  }
}

function list(rows: LibraryRow[] = [row()], over: Partial<LibraryItemsResponse> = {}): LibraryItemsResponse {
  return {
    rows,
    total: rows.length,
    all: 137,
    totalBytes: 4096,
    page: 1,
    pageSize: 50,
    sort: 'received-desc',
    facets: {
      group: [
        { key: 'document', label: '문서', count: 85 },
        { key: 'installer', label: '설치 파일', count: 40 },
        { key: 'archive', label: '압축', count: 12 },
      ],
      kind: [{ key: 'document/docx', label: 'document/docx', count: 30 }],
      ext: [
        { key: 'docx', label: '.docx', count: 30 },
        { key: 'exe', label: '.exe', count: 38 },
      ],
      source: [{ key: SOURCE_ID, label: '내려받은 것', count: 137 }],
      repo: [],
      read: [
        { key: 'read', label: '읽음', count: 90 },
        { key: 'failed', label: '읽기 실패', count: 4 },
      ],
      size: [{ key: 'huge', label: '100MB 이상', count: 3 }],
      date: [
        { key: 'd30', label: '최근 30일', count: 20 },
        { key: 'y2025', label: '2025년', count: 60 },
      ],
      flags: { dup: 6, chain: 4, secret: 0 },
    },
    ...over,
  }
}

function listHandlers(urls: URL[], answer: (url: URL) => LibraryItemsResponse = () => list()) {
  return [
    getJson('/v1/status', status()),
    getJson('/sources', sourceList()),
    getJson(`/batches/${BATCH_ID}`, batch({ no: 7 })),
    http.get(apiAt('/v1/library/items'), ({ request }) => {
      const url = new URL(request.url)
      urls.push(url)
      return HttpResponse.json(answer(url))
    }),
  ]
}

const chain: VersionChainGuess = {
  id: 'vc_0123456789abcdef',
  title: '운영 계획',
  extension: 'docx',
  decidedBy: 'rule',
  confidence: 'low',
  basis: ['표지(v1, 최종)를 뗀 이름이 같습니다.', '모두 같은 폴더에 있습니다.'],
  cautions: ["이름에 '최종'이 붙은 파일보다 나중에 고친 파일(운영 계획_v1.docx)이 있습니다."],
  members: [
    {
      itemId: 'itm_final',
      name: '운영 계획_최종.docx',
      path: '기획/운영 계획_최종.docx',
      sourceId: SOURCE_ID,
      sourceName: '내려받은 것',
      sizeBytes: 2048,
      modifiedAt: '2026-12-01',
      receivedAt: '2026-12-25T10:02:00+09:00',
      storage: 'copied',
      marks: ['최종'],
      sameAsPrevious: false,
      latestCandidate: false,
    },
    {
      itemId: ITEM_ID,
      name: '운영 계획_v1.docx',
      path: '기획/운영 계획_v1.docx',
      sourceId: SOURCE_ID,
      sourceName: '내려받은 것',
      sizeBytes: 1024,
      modifiedAt: '2026-12-20',
      receivedAt: '2026-12-25T10:02:00+09:00',
      storage: 'copied',
      marks: ['v1'],
      sameAsPrevious: false,
      latestCandidate: true,
    },
  ],
}

describe('자료 목록 — 면 거르기', () => {
  it('종류별 건수를 한눈에 보이고, 줄에는 이름·자리·종류·크기·날짜·읽기 상태를 보인다', async () => {
    const urls: URL[] = []
    const rows = [
      row({ sameContentCount: 2, chainId: 'vc_0123456789abcdef' }),
      row({ id: 'itm_2', name: '깨진 표.xlsx', kind: 'document/xlsx', group: 'sheet', groupLabel: '표', read: 'failed', readFailure: 'corrupt' }),
      row({ id: 'itm_3', name: '현판.jpg', kind: 'document/image', group: 'image', groupLabel: '그림', read: 'info-only', secretSuspect: true }),
    ]
    renderRealApp('/organize/items', listHandlers(urls, () => list(rows)))
    const view = await page.findByTestId('real-items')
    expect(await within(view).findByTestId('items-total')).toHaveTextContent('3건 · 4.1KB')
    expect(urls[0]?.searchParams.get('pageSize')).toBe('50')
    expect(urls[0]?.searchParams.get('sort')).toBe('received-desc')
    expect(urls[0]?.searchParams.has('group')).toBe(false)

    const groups = within(view).getByTestId('items-groups')
    expect(within(groups).getAllByRole('button').map((button) => button.textContent)).toEqual(['문서 85', '설치 파일 40', '압축 12'])

    const heads = within(view).getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(heads).toEqual(['이름', '종류', '크기', '고친 날', '받은 때', '읽기 상태'])
    const body = within(view).getAllByRole('row').slice(1)
    expect(body[0]).toHaveTextContent('내려받은 것 › 기획/운영 계획_최종.docx')
    expect(body[0]).toHaveTextContent('문서')
    expect(body[0]).toHaveTextContent('워드 문서')
    expect(body[0]).toHaveTextContent('1.5KB')
    expect(within(body[0]!).getByRole('link', { name: '같은 내용 2곳' })).toHaveAttribute('href', '/organize/duplicates')
    expect(within(body[0]!).getByRole('link', { name: '버전 묶음' })).toHaveAttribute(
      'href',
      '/organize/items?chain=vc_0123456789abcdef&sort=modified-asc',
    )
    expect(body[1]).toHaveTextContent('읽기 실패 · 손상')
    expect(body[2]).toHaveTextContent('파일 정보만')
    expect(body[2]).toHaveTextContent('비밀 값 의심')
  })

  it('면의 값을 누르면 바로 걸리고, 같은 면에서 여럿을 고를 수 있다', async () => {
    const urls: URL[] = []
    const { router } = renderRealApp('/organize/items', listHandlers(urls))
    const groups = await page.findByTestId('items-groups')
    fireEvent.click(within(groups).getByRole('button', { name: '설치 파일 40' }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('group')).toBe('installer'))
    fireEvent.click(within(page.getByTestId('items-groups')).getByRole('button', { name: '압축 12' }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('group')).toBe('installer,archive'))
    expect(within(page.getByTestId('items-groups')).getByRole('button', { name: '설치 파일 40' })).toHaveAttribute('aria-pressed', 'true')

    const facets = page.getByTestId('items-facets')
    fireEvent.click(within(facets).getByRole('button', { name: /읽기 실패/ }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('read')).toBe('failed'))
    fireEvent.click(within(facets).getByRole('button', { name: /최근 30일/ }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('date')).toBe('d30'))
    fireEvent.click(within(facets).getByRole('button', { name: /같은 내용이 또 있는 것/ }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('dup')).toBe('1'))
    expect(urls.at(-1)?.searchParams.get('group')).toBe('installer,archive')
    // 걸 것이 없는 조건(비밀 값 의심 0건)은 단추를 두지 않는다.
    expect(within(facets).queryByRole('button', { name: /비밀 값 의심/ })).not.toBeInTheDocument()

    fireEvent.click(page.getByTestId('items-clear'))
    await waitFor(() => expect(router.state.location.search).toBe(''))
  })

  it('이름·경로 거르기, 정렬, 카드 보기', async () => {
    const urls: URL[] = []
    const { router } = renderRealApp('/organize/items', listHandlers(urls))
    const filters = await page.findByTestId('items-filters')
    await page.findByTestId('items-total')
    fireEvent.change(within(filters).getByRole('textbox', { name: '이름·경로로 거르기' }), { target: { value: ' 계약 최종 ' } })
    fireEvent.click(within(filters).getByRole('button', { name: '거르기' }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('q')).toBe('계약 최종'))

    fireEvent.change(within(filters).getByRole('combobox', { name: '정렬' }), { target: { value: 'size-desc' } })
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('sort')).toBe('size-desc'))

    expect(page.queryByTestId('items-cards')).not.toBeInTheDocument()
    fireEvent.click(within(filters).getByRole('button', { name: '카드' }))
    const cards = await page.findByTestId('items-cards')
    expect(within(cards).getAllByRole('listitem')).toHaveLength(1)
    expect(cards).toHaveTextContent('운영 계획_최종.docx')
    expect(router.state.location.search).toContain('view=cards')
  })

  it('앞서 쓰던 주소(state=failed, quarantine=secret, batchId)도 그대로 받는다', async () => {
    const urls: URL[] = []
    const first = renderRealApp(`/organize/items?batchId=${BATCH_ID}&state=failed`, listHandlers(urls))
    const banner = await page.findByTestId('items-batch-filter')
    await waitFor(() => expect(banner).toHaveTextContent('묶음 #7 이 새로 들여온 자료만 보는 중'))
    expect(urls[0]?.searchParams.get('batchId')).toBe(BATCH_ID)
    expect(urls[0]?.searchParams.get('read')).toBe('failed')
    first.unmount()

    const second: URL[] = []
    renderRealApp('/organize/items?quarantine=secret&state=waiting', listHandlers(second))
    expect(await page.findByTestId('items-secret-filter')).toHaveTextContent('비밀 값(키·암호 등)으로 의심되는 자료만 보는 중입니다.')
    await page.findByTestId('items-total')
    expect(second[0]?.searchParams.get('secret')).toBe('1')
    expect(second[0]?.searchParams.has('read')).toBe(false)
  })

  it('자료가 없으면 넣기로 가는 링크를, 조건에 맞는 것이 없으면 면을 남긴 채 그렇게 알린다', async () => {
    const empty = list([], { all: 0, total: 0 })
    const first = renderRealApp('/organize/items', listHandlers([], () => empty))
    const note = await page.findByTestId('items-empty')
    expect(note).toHaveTextContent('아직 받은 자료가 없습니다')
    expect(within(note).getByRole('link', { name: '넣기' })).toHaveAttribute('href', '/ingest/drop')
    first.unmount()

    renderRealApp('/organize/items?read=failed', listHandlers([], () => list([], { total: 0 })))
    expect(await page.findByTestId('items-empty')).toHaveTextContent('조건에 맞는 자료가 없습니다.')
    expect(page.getByTestId('items-facets')).toBeInTheDocument()
  })

  it('고른 프로젝트가 비어 있으면 받은 자료가 없다고 하지 않고, 그 프로젝트에 더하러 가는 길을 보인다', async () => {
    setActiveProject('prj_loan')
    const project = (id: string, isDefault: boolean) => ({ id, name: isDefault ? '기본 프로젝트' : '대출 개편', isDefault, itemCount: isDefault ? 9 : 0, ruleCount: 0, createdAt: '2026-01-01T00:00:00.000Z' })
    renderRealApp('/organize/items', [
      getJson('/v1/projects', { currentId: 'prj_loan', projects: [project('prj_base', true), project('prj_loan', false)] }),
      ...listHandlers([], () => list([], { all: 0, total: 0 })),
    ])
    await waitFor(() => expect(page.getByTestId('items-empty')).toHaveTextContent('이 프로젝트에 이어진 자료가 없습니다'))
    const note = page.getByTestId('items-empty')
    expect(within(note).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/organize/projects/prj_loan/repos?add=repo', '/organize/projects/prj_loan/items?add=folder'])
  })

  it('쪽 넘기기는 total 로 센다', async () => {
    const urls: URL[] = []
    renderRealApp('/organize/items', listHandlers(urls, () => list([row()], { total: 120 })))
    const pager = await page.findByTestId('items-pager')
    expect(pager).toHaveTextContent('1 / 3쪽')
    expect(within(pager).getByRole('button', { name: '이전' })).toBeDisabled()
    fireEvent.click(within(pager).getByRole('button', { name: '다음' }))
    await waitFor(() => expect(urls.at(-1)?.searchParams.get('page')).toBe('2'))
  })
})

describe('중복·버전', () => {
  const duplicates: LibraryDuplicatesResponse = {
    identical: {
      groups: [
        {
          id: 'dup_000000000000000000000001',
          hash: 'ac332f830ded',
          sizeBytes: 2048,
          count: 2,
          extraBytes: 2048,
          places: [
            { itemId: 'itm_a', name: '이용 안내.pdf', path: '이용 안내.pdf', sourceId: SOURCE_ID, sourceName: '내려받은 것', sizeBytes: 2048, modifiedAt: '2026-12-01', receivedAt: '2026-12-25T10:02:00+09:00', storage: 'copied' },
            { itemId: 'itm_b', name: '이용 안내 사본.pdf', path: '보관/이용 안내 사본.pdf', sourceId: SOURCE_ID, sourceName: '내려받은 것', sizeBytes: 2048, modifiedAt: '2026-12-02', receivedAt: '2026-12-25T10:03:00+09:00', storage: 'copied' },
          ],
        },
      ],
      totalGroups: 1,
      totalItems: 2,
      extraBytes: 2048,
    },
    chains: { groups: [chain], totalGroups: 1, totalItems: 2 },
    limit: 200,
  }

  it('같은 내용의 자료가 어디 어디에 있는지 보이고, 지우는 단추는 없다', async () => {
    renderRealApp('/organize/duplicates', [getJson('/v1/status', status()), getJson('/v1/library/duplicates', duplicates)])
    const view = await page.findByTestId('real-duplicates')
    expect(await within(view).findByTestId('dup-identical-summary')).toHaveTextContent('1묶음, 2건')
    const group = within(view).getByTestId('dup-group')
    expect(group).toHaveTextContent('2곳에 있음')
    expect(within(group).getByRole('link', { name: '내려받은 것 › 보관/이용 안내 사본.pdf' })).toHaveAttribute('href', '/organize/items/itm_b')
    expect(view).not.toHaveTextContent('지우기')
    expect(view).not.toHaveTextContent('삭제')
    // 단추는 탭 셋뿐이다(같은 내용 · 버전 묶음 · 거의 같은 문서).
    expect(within(view).queryAllByRole('button')).toHaveLength(0)
    expect(within(view).getAllByRole('tab')).toHaveLength(3)
  })

  it('버전 묶음 탭: 판의 순서, 근거, 살펴볼 점, 확신 정도를 보인다', async () => {
    renderRealApp('/organize/duplicates?tab=versions', [getJson('/v1/status', status()), getJson('/v1/library/duplicates', duplicates)])
    const card = await page.findByTestId('version-chain')
    expect(card).toHaveTextContent('운영 계획.docx')
    expect(card).toHaveTextContent('이름 규칙으로 추정')
    expect(within(card).getByTestId('chain-confidence')).toHaveTextContent('확신 낮음')
    const members = within(card).getAllByRole('listitem')
    expect(members[0]).toHaveTextContent('운영 계획_최종.docx')
    expect(members[1]).toHaveTextContent('가장 나중 판으로 보임')
    expect(card).toHaveTextContent('근거: 표지(v1, 최종)를 뗀 이름이 같습니다.')
    expect(within(card).getByTestId('chain-caution')).toHaveTextContent("살펴볼 점: 이름에 '최종'이 붙은 파일보다 나중에 고친 파일")
    expect(page.getByTestId('dup-versions')).toHaveTextContent('내용은 보지 않았으므로 틀릴 수 있습니다.')
  })
})

describe('자료 상세의 계보', () => {
  const lineage: ItemLineage = {
    itemId: ITEM_ID,
    name: '운영 계획_v1.docx',
    origin: {
      sourceId: SOURCE_ID,
      sourceName: '내려받은 것',
      sourceKind: 'folder',
      rootPath: 'X:/example/downloads',
      path: '기획/운영 계획_v1.docx',
      originPath: null,
      repo: null,
      firstBatchId: BATCH_ID,
      firstBatchNo: 1,
      receivedAt: '2026-12-24T09:00:00+09:00',
      vanishedAt: null,
    },
    revisions: [
      {
        revisionId: 'rev_2',
        seq: 2,
        current: true,
        hash: 'e4e3fccbd4ef',
        sizeBytes: 2048,
        modifiedAt: '2026-12-20',
        seenAt: '2026-12-25T10:02:00+09:00',
        batchId: 'bat_second',
        batchNo: 3,
        storage: 'copied',
        recoverable: true,
        gitCommit: null,
        sizeDelta: 1024,
        derivations: [
          {
            kind: 'text',
            kindLabel: '읽어 낸 글',
            processor: 'docx-mammoth',
            processorVersion: '1',
            grade: 'none',
            status: 'done',
            statusLabel: '만들어짐',
            failureReason: null,
            failureDetail: null,
            quality: 'good',
            method: 'text',
            chars: 1200,
            pages: null,
            outputPath: 'derived/text/e4/e4e3.md',
            createdAt: '2026-12-25T10:02:05+09:00',
            updatedAt: '2026-12-25T10:02:05+09:00',
          },
        ],
      },
      {
        revisionId: 'rev_1',
        seq: 1,
        current: false,
        hash: 'aaaaaaaaaaaa',
        sizeBytes: 1024,
        modifiedAt: '2026-12-01',
        seenAt: '2026-12-24T09:00:00+09:00',
        batchId: BATCH_ID,
        batchNo: 1,
        storage: 'copied',
        recoverable: true,
        gitCommit: null,
        sizeDelta: null,
        derivations: [],
      },
    ],
    batches: [
      { batchId: 'bat_second', batchNo: 3, label: '다시 받기', startedAt: '2026-12-25T10:02:00+09:00', outcome: 'received', outcomeLabel: '받음', reason: null, reasonLabel: null },
      { batchId: BATCH_ID, batchNo: 1, label: '첫 묶음', startedAt: '2026-12-24T09:00:00+09:00', outcome: 'received', outcomeLabel: '받음', reason: null, reasonLabel: null },
    ],
    sameContent: [],
    chain,
  }

  function handlers(answer: Response | ItemLineage) {
    return [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      getJson(`/items/${ITEM_ID}`, itemDetail()),
      http.get(apiAt(`/v1/library/items/${ITEM_ID}/lineage`), () => (answer instanceof Response ? answer : HttpResponse.json(answer))),
    ]
  }

  it('어디에서 왔나, 판의 이력과 판마다 만든 것, 들어온 묶음, 이름이 비슷한 다른 판을 보인다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}`, handlers(lineage))
    const section = await page.findByTestId('item-lineage')
    const origin = await within(section).findByTestId('lineage-origin')
    expect(origin).toHaveTextContent('폴더 내려받은 것 (X:/example/downloads) 의 기획/운영 계획_v1.docx')
    expect(within(origin).getByRole('link', { name: '묶음 #1' })).toHaveAttribute('href', `/ingest/batches/${BATCH_ID}`)

    const revisions = within(section).getAllByTestId('lineage-revision')
    expect(revisions).toHaveLength(2)
    expect(revisions[0]).toHaveTextContent('2번째 판')
    expect(revisions[0]).toHaveTextContent('지금 판')
    expect(revisions[0]).toHaveTextContent('1KB 늘어남')
    expect(revisions[0]).toHaveTextContent('읽어 낸 글 — 처리기 docx-mammoth 1 · LLM 없이 됨')
    expect(revisions[0]).toHaveTextContent('만들어짐 · 1,200자 · 읽기 품질 좋음')
    expect(revisions[1]).toHaveTextContent('이 판에서 만든 것이 아직 없습니다.')

    expect(within(section).getByTestId('lineage-batches')).toHaveTextContent('묶음 #3 다시 받기')
    const others = within(section).getByTestId('lineage-chain')
    expect(others).toHaveTextContent('운영 계획_v1.docx (이 자료)')
    expect(within(others).getByRole('link', { name: '운영 계획_최종.docx' })).toHaveAttribute('href', '/organize/items/itm_final')
  })

  it('계보를 불러오지 못해도 상세의 나머지는 그대로 보인다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}`, handlers(HttpResponse.json({ message: '서버 오류' }, { status: 500 })))
    const section = await page.findByTestId('item-lineage')
    await waitFor(() => expect(section).toHaveTextContent('계보를 불러오지 못했습니다.'))
    expect(page.getByTestId('item-lines')).toBeInTheDocument()
  })
})

describe('기능 등급', () => {
  const features: FeaturesResponse = {
    grades: [
      { key: 'none', label: 'LLM 없이 됨', note: '모델 없이 규칙과 계산만으로 합니다.', count: 3, on: 3 },
      { key: 'local', label: '이 PC에서 계산', note: '이 PC에서 도는 모델로 계산합니다.', count: 1, on: 0 },
      { key: 'llm', label: 'LLM 필요', note: 'LLM 연결이 있어야 합니다.', count: 1, on: 0 },
    ],
    features: [
      { key: 'ingest', area: '넣기', label: '폴더·git 저장소 받기', grade: 'none', state: 'on', how: '파일을 훑어 내용 해시로 보관합니다', facts: [] },
      { key: 'version-chain', area: '정리', label: '버전 묶음 추정', grade: 'none', state: 'on', how: '이름의 표지 규칙', facts: [] },
      { key: 'search-meaning', area: '찾기', label: '뜻으로 찾기 · 비슷한 자료', grade: 'local', state: 'off', how: '이 PC의 임베딩 모델', facts: ['임베딩 모델 없음'] },
      { key: 'summary', area: '정리', label: '요약', grade: 'llm', state: 'not-built', how: 'LLM', facts: ['LLM 연결 없음'] },
      { key: 'extractor:pdf-unpdf', area: '읽기 처리기', label: 'pdf-unpdf 1', grade: 'none', state: 'on', how: '다루는 형식: pdf', facts: ['읽음 12건 · 실패 1건'] },
    ],
    embedding: { ready: false, model: null },
    llm: { connected: false },
    usage: {
      derivations: [],
      jobs: [{ kind: 'extract_blob', grade: 'none', done: 27, waiting: 0, failed: 0 }],
    },
  }

  it('기능마다 등급과 지금 상태를 한 표로 보이고, 메뉴에서 갈 수 있다', async () => {
    renderRealApp('/', [getJson('/v1/status', status()), getJson('/v1/features', features)])
    const menu = await page.findByTestId('real-menu')
    fireEvent.click(within(menu).getByRole('button', { name: '기록' }))
    fireEvent.click(within(menu).getByRole('link', { name: '기능 등급' }))
    const view = await page.findByTestId('real-features')
    await waitFor(() => expect(view).toHaveTextContent('임베딩 모델 없음, LLM 연결 없음 상태입니다.'))
    const grades = within(view).getByTestId('feature-grades')
    expect(within(grades).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('LLM 없이 됨3개 가운데 3개 됨'),
      expect.stringContaining('이 PC에서 계산1개 가운데 0개 됨'),
      expect.stringContaining('LLM 필요1개 가운데 0개 됨'),
    ])
    const line = (key: string) => view.querySelector(`[data-feature="${key}"]`) as HTMLElement
    expect(line('version-chain')).toHaveTextContent('버전 묶음 추정LLM 없이 됨됨')
    expect(line('search-meaning')).toHaveTextContent('이 PC에서 계산꺼져 있음')
    expect(line('summary')).toHaveTextContent('LLM 필요아직 없음')
    expect(line('extractor:pdf-unpdf')).toHaveTextContent('읽음 12건 · 실패 1건')
    expect(within(view).getByTestId('feature-usage')).toHaveTextContent('글 읽어 내기')
    // 보기만 하는 화면이다.
    expect(view.querySelectorAll('button, input, select')).toHaveLength(0)
  })
})
