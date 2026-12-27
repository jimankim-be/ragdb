import { screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import type { McpSetup } from '../api/access'
import { setActiveProject, type ProjectRow } from '../api/classify'
import type { RepoRow } from '../api/repos'
import { ITEM_ID, SOURCE_ID, batch, batchList, itemDetail, preview, sourceDetail, sourceList, status, statusBatch } from '../test/fixtures'
import { apiAt, getJson, quietServer, renderRealApp } from '../test/render'
import { SURVEY_ID, bundlesWith, estimate, receivedThree, surveyDone } from '../test/survey-fixtures'

/** 고른 프로젝트에 따라 달라지는 여러 화면의 작은 확인들. 값은 모두 가상이다 */

afterEach(() => setActiveProject(null))

const SETUP: McpSetup = {
  name: 'ragdb',
  command: 'C:/tools/node/node.exe',
  args: ['D:/apps/ragdb/service/bin/ragdb.mjs', 'mcp'],
  env: { RAGDB_HOME: 'D:/data/ragdb.example' },
  dataHome: 'D:/data/ragdb.example',
  claudeCode: 'claude mcp add --env RAGDB_HOME="D:/data/ragdb.example" --transport stdio --scope user ragdb "--" "C:/tools/node/node.exe" "D:/apps/ragdb/service/bin/ragdb.mjs" mcp',
  json: '{\n  "mcpServers": {\n    "ragdb": {}\n  }\n}',
  tools: [],
}

const project = (over: Partial<ProjectRow>): ProjectRow => ({ id: 'prj_base', name: '도서관', isDefault: true, items: 20, repos: 1, createdAt: '2026-12-01T00:00:00.000Z', ...over })
const PROJECTS = { currentId: 'prj_base', projects: [project({}), project({ id: 'prj_loan', name: '대출 개편', isDefault: false })] }

describe('Claude Code에 붙이기', () => {
  it.each([
    [false, true],
    [null, true],
    [undefined, true],
    [true, false],
  ])('claudeOnPath 가 %s 이면 .mcp.json 으로 붙이는 길을 펼쳐 둠: %s', async (claudeOnPath, open) => {
    renderRealApp('/connect/claude', [...quietServer(), getJson('/v1/mcp/setup', { ...SETUP, claudeOnPath })])
    const file = await page.findByTestId('attach-file')
    expect(file.hasAttribute('open')).toBe(open)
    expect(file).toHaveTextContent('claude를 찾을 수 없다고 나오면')
    expect(file).toHaveTextContent('맨 위에 .mcp.json 파일을 만들고')
    expect(within(file).getByTestId('attach-file-text').textContent).toBe(SETUP.json)
    expect(file.textContent?.includes('claude 명령이 보이지 않아')).toBe(claudeOnPath === false)
    // 명령이 먼저이고, 붙었는지 확인하는 법이 뒤에 온다.
    const command = page.getByTestId('copy-claude-code')
    expect(command.textContent).toBe(SETUP.claudeCode)
    expect(command.compareDocumentPosition(file) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(page.getByTestId('attach-check')).toHaveTextContent('/mcp 를 쳐서 이 이름이 연결된 것으로 나오는지 봅니다: ragdb')
  })
})

describe('자료 상세 — 어긋난 줄로 열기', () => {
  const finding = (over: object) => ({
    seq: 1, kind: 'function', name: 'calcLateFee', nameKey: 'calclatefee', line: 3, lineText: null, status: 'absent', confidence: 'high', sure: true,
    evidence: '한 낱말만 다른 calcOverdueFee 가 있습니다.', lastSeen: null, suggestion: null, decidedBy: 'rule', ignored: null, ...over,
  })
  const drift = (findings: object[], over: object = {}) => ({ state: {}, summary: {}, total: 1, docs: [{ itemId: ITEM_ID, findings, findingsTotal: findings.length }], ...over })
  const base = (): RequestHandler[] => [...quietServer(), getJson('/sources', sourceList()), getJson(`/items/${ITEM_ID}`, itemDetail())]
  const follows = (first: HTMLElement, second: HTMLElement) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

  it('글을 맨 앞에 두고, 그 줄 안에 까닭을 적는다. 다른 줄의 것은 적지 않는다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}?line=3`, [...base(), getJson('/v1/drift', drift([finding({}), finding({ seq: 2, line: 1, name: 'otherName' })]))])
    const why = await page.findByTestId('item-line-reasons')
    expect(why.closest('[data-line]')).toHaveAttribute('data-line', '3')
    expect(why).toHaveTextContent('calcLateFee 지금 코드와 다름')
    expect(why).toHaveTextContent('한 낱말만 다른 calcOverdueFee 가 있습니다.')
    expect(why).not.toHaveTextContent('otherName')
    expect(follows(page.getByTestId('item-body'), page.getByTestId('item-facts'))).toBe(true)
  })

  it('확실하지 않은 것은 다르다고 하지 않는다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}?line=3`, [...base(), getJson('/v1/drift', drift([finding({ sure: false, confidence: 'low' })]))])
    expect(await page.findByTestId('item-line-reasons')).toHaveTextContent('calcLateFee 코드에서 찾지 못함')
  })

  it('목록이 잘려 이 문서가 없으면 확실한 것만 한 번 더 묻는다', async () => {
    const asked: (string | null)[] = []
    renderRealApp(`/organize/items/${ITEM_ID}?line=3`, [
      ...base(),
      http.get(apiAt('/v1/drift'), ({ request }) => {
        const show = new URL(request.url).searchParams.get('show')
        asked.push(show)
        return HttpResponse.json(show === 'sure' ? drift([finding({})]) : drift([], { total: 101, docs: [] }))
      }),
    ])
    expect(await page.findByTestId('item-line-reasons')).toHaveTextContent('calcLateFee')
    expect(asked).toEqual(['open', 'sure'])
  })

  it('줄 없이 열면 파일 정보가 먼저이고 어긋남을 묻지 않는다', async () => {
    let asked = 0
    renderRealApp(`/organize/items/${ITEM_ID}`, [...base(), http.get(apiAt('/v1/drift'), () => ((asked += 1), HttpResponse.json(drift([]))))])
    const facts = await page.findByTestId('item-facts')
    expect(follows(facts, page.getByTestId('item-body'))).toBe(true)
    expect(asked).toBe(0)
  })
})

describe('저장소 화면', () => {
  const repo = (over: Partial<RepoRow>): RepoRow => ({
    id: 'rep_a', name: 'loan-common', label: 'loan-common', sourceId: SOURCE_ID, sourceName: '작업 폴더', location: 'D:/work/loan-common', remoteUrl: null, provider: null, branch: 'main',
    headCommit: null, lastCommitAt: '2025-03-04T03:00:00.000Z', fileCount: 12, projectFileCount: 0, seenAt: '2026-12-25T01:02:00.000Z', ...over,
  })

  it('프로젝트를 고르면 받은 수를 0으로 적지 않고 이 프로젝트의 수를 따로 적는다. 같은 이름은 길로 가린다', async () => {
    const repos = [repo({ label: 'teamA/loan-common' }), repo({ id: 'rep_b', label: 'teamB/loan-common', projectFileCount: 5 })]
    const first = renderRealApp('/ingest/repos', [...quietServer(), getJson('/v1/repos', { repos })])
    expect((await page.findAllByTestId('repo-files')).map((cell) => cell.textContent)).toEqual(['12개', '12개'])
    first.unmount()

    setActiveProject('prj_loan')
    renderRealApp('/ingest/repos', [...quietServer(), getJson('/v1/repos', { repos })])
    expect((await page.findAllByTestId('repo-files')).map((cell) => cell.textContent)).toEqual(['12개 · 이 프로젝트에 0개', '12개 · 이 프로젝트에 5개'])
    expect(page.getAllByTestId('repo-row').map((one) => within(one).getByRole('heading').textContent)).toEqual(['teamA/loan-common', 'teamB/loan-common'])
    expect(page.getAllByTestId('repo-row')[0]).toHaveTextContent('2025년 3월 4일')
  })

  it('원격 주소가 같은 사본을 알리고, 더 오래된 쪽에만 그렇게 적는다', async () => {
    const repos = [
      repo({ label: 'loan-api', remoteUrl: 'https://git.example/library/loan-api.git', lastCommitAt: '2026-05-01T00:00:00.000Z' }),
      repo({ id: 'rep_old', label: 'loan-api_old', remoteUrl: 'git@git.example:library/loan-api.git' }),
      repo({ id: 'rep_web', label: 'loan-web' }),
    ]
    renderRealApp('/ingest/repos', [...quietServer(), getJson('/v1/repos', { repos })])
    const [now, old, web] = await page.findAllByTestId('repo-row')
    expect(within(now!).getByTestId('repo-copies').textContent).toBe('원격 주소가 같은 저장소가 더 있습니다: loan-api_old')
    expect(within(old!).getByTestId('repo-copies')).toHaveTextContent('loan-api · 이쪽의 마지막 커밋이 더 오래됐습니다')
    expect(within(web!).queryByTestId('repo-copies')).toBeNull()
  })
})

describe('받기 — 들어갈 프로젝트와 끝난 뒤', () => {
  const AT = `/v1/surveys/${SURVEY_ID}`
  const started = () => surveyDone({ batches: receivedThree.batches.slice(0, 2) })
  const rows = (second: 'done' | 'reading') =>
    batchList([
      batch({ id: 'bat_01example' as never, receipt: { ...batch().receipt, received: 7, alreadyHad: 2 } }),
      batch({ id: 'bat_02example' as never, status: second, receipt: { ...batch().receipt, received: 4, alreadyHad: 0 } }),
    ])

  it.each([
    [null, '받은 자료는 기본 프로젝트에 들어갑니다.'],
    ['prj_loan', "처음 받는 자료는 기본 프로젝트와 위쪽 띠에서 고른 프로젝트 「대출 개편」에 이어집니다. 전에 받은 자료 가운데 이 프로젝트에 없는 것은 넣지 않습니다. 넣으려면 그 프로젝트 화면의 '저장소 더하기'나 '폴더 더하기'를 쓰세요."],
  ])('살펴보기와 미리 보기가 자료가 들어갈 프로젝트를 말한다(고른 것 %s)', async (picked, text) => {
    setActiveProject(picked)
    const first = renderRealApp(`/ingest/surveys/${SURVEY_ID}`, [...quietServer(), getJson(AT, surveyDone()), getJson(`${AT}/estimate`, estimate), getJson('/v1/projects', PROJECTS)])
    expect((await page.findByTestId('receive-into')).textContent).toBe(text)
    first.unmount()
    renderRealApp(`/ingest/sources/${SOURCE_ID}/preview`, [
      ...quietServer(),
      getJson(`/sources/${SOURCE_ID}`, sourceDetail()),
      getJson('/v1/projects', PROJECTS),
      http.post(apiAt(`/v1/sources/${SOURCE_ID}/preview`), () => HttpResponse.json(preview)),
    ])
    expect((await page.findByTestId('receive-into')).textContent).toBe(text)
  })

  it('받는 동안에는 줄마다 진행을 적고, 모두 끝나면 끝났다고 알리며 프로젝트 만들기로 잇는다', async () => {
    let over = false
    renderRealApp(`/ingest/surveys/${SURVEY_ID}`, [
      http.get(apiAt('/v1/status'), () => HttpResponse.json(status(over ? [] : [statusBatch({ batchId: 'bat_02example', percent: 40 })]))),
      http.get(apiAt('/batches'), () => HttpResponse.json(rows(over ? 'done' : 'reading'))),
      getJson(AT, started()),
      getJson(`${AT}/estimate`, estimate),
    ])
    const box = await page.findByTestId('survey-started')
    await waitFor(() => expect(within(box).getAllByTestId('started-now').map((one) => one.textContent)).toEqual(['끝남 · 새로 받은 자료 5개', '받는 중 40%']))
    expect(page.getByTestId('receive-finished')).toHaveAttribute('data-over', 'false')
    expect(page.queryByTestId('finished-project')).not.toBeInTheDocument()

    over = true
    await waitFor(() => expect(page.getByTestId('receive-finished')).toHaveTextContent('받기가 끝났습니다. 새로 받은 자료는 9개입니다.'))
    expect(page.getByTestId('finished-project')).toHaveAttribute('href', '/starters/project')
  })

  it('만든 프로젝트를 보고 있으면 그 프로젝트로 먼저 잇는다', async () => {
    setActiveProject('prj_loan')
    renderRealApp(`/ingest/surveys/${SURVEY_ID}`, [...quietServer(), getJson('/batches', rows('done')), getJson('/v1/projects', PROJECTS), getJson(AT, started()), getJson(`${AT}/estimate`, estimate)])
    expect(await page.findByTestId('finished-open')).toHaveAttribute('href', '/organize/projects/prj_loan')
    expect(page.getByTestId('finished-open')).toHaveTextContent('프로젝트 「대출 개편」 열기')
    expect(page.getByTestId('finished-project')).toBeInTheDocument()
  })

  it('저장소만 든 폴더를 문서 폴더라고 하지 않고 0B 라고 적지 않는다', async () => {
    const repos = bundlesWith('repos', { count: 3, pickedCount: 3 }).filter((one) => one.key === 'repos')
    renderRealApp(`/ingest/surveys/${SURVEY_ID}`, [
      ...quietServer(),
      getJson(AT, surveyDone({ verdict: 'tidy', verdictReason: '낱개 파일은 없고 안에 든 저장소가 3개입니다.', total: { count: 3, bytes: 0, oldest: null }, bundles: repos, picked: { count: 3, bytes: 0, repos: 3 }, left: { count: 3, bytes: 0 } })),
      getJson(`${AT}/estimate`, estimate),
    ])
    expect(await page.findByTestId('survey-tidy')).toHaveTextContent(/^저장소 3개가 든 폴더입니다$/)
    expect(page.getByTestId('survey-total')).toHaveTextContent('저장소 3개 · 크기는 받을 때 셉니다')
    expect(page.getByTestId('survey-total')).not.toHaveTextContent('0B')
  })
})

describe('짧게 끝난 받기', () => {
  it('도는 것을 보지 못했어도 마지막으로 끝난 묶음이 바뀌면 다시 받는다. 그대로면 다시 받지 않는다', async () => {
    let last: { batchId: string; finishedAt: string } | null = null
    let asked = 0
    renderRealApp('/ingest/repos', [
      http.get(apiAt('/v1/status'), () => HttpResponse.json({ ...status(), lastFinished: last })),
      http.get(apiAt('/v1/repos'), () => ((asked += 1), HttpResponse.json({ repos: [] }))),
    ])
    await page.findByTestId('repos-empty')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(asked).toBe(1)
    last = { batchId: 'bat_short', finishedAt: '2026-12-27T01:00:00.000Z' }
    await waitFor(() => expect(asked).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(asked).toBe(2)
  })
})
