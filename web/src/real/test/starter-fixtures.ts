import { http, HttpResponse, type RequestHandler } from 'msw'
import type { ProjectRow } from '../api/classify'
import type { OverviewDocs } from '../api/project-docs'
import type {
  ProjectConnectResponse,
  ProjectDetail,
  ProjectDriftRow,
  ProjectItemRow,
  ProjectOverviewResponse,
  ProjectRepoRow,
  ProjectReposResponse,
  ScatterBundle,
  ScatterItemRow,
  ScatteredResponse,
} from '../api/projects'
import type { RepoRow } from '../api/repos'
import type { ProjectReceiveResponse, ProjectReceiveRow, SurveyRepoRef, SurveyRepoRow } from '../api/starter'
import { apiAt, fail } from './render'

/**
 * 「시작하기」와 「프로젝트」 시험의 가짜 서버. 값은 모두 지어낸 것이다(가상 업무 '도서관 대출 관리'. 이 PC의 실제 폴더 · 저장소 이름이 아니다).
 * 서버의 약속을 흉내 낸다: 같은 이름의 프로젝트는 409, 잇기는 이미 이어진 것을 세지 않고(들어온 길도 바꾸지 않고),
 * 빼기는 줄을 지우지 않고, 찾기(GET /v1/scattered)는 아무것도 바꾸지 않고, 빈 프로젝트만 지워진다.
 * 받은 요청을 모두 calls 에 적어, 시험이 "묶기 전에는 바꾸는 요청이 0번"을 셀 수 있게 한다.
 */

export const BASE_PROJECT = 'prj_base'
export const OTHER_PROJECT = 'prj_other'
export const REPO_API = 'repo_loanapi'
export const REPO_WEB = 'repo_loanweb'
export const REPO_EMPTY = 'repo_loanarchive'
export const SOURCE_WORK = 'src_work'
export const SOURCE_DOCS = 'src_loandocs'
/** 여러 일의 파일이 섞여 있는 곳(scattered 선택지를 켰을 때만 있다) */
export const SOURCE_INBOX = 'src_inbox'
export const SURVEY_ID = 'svy_0001'
export const NEW_NAME = '대출 API 개편'

/** 흩어진 것의 묶음 열쇠(뼈대에 loan-api 저장소가 있을 때 나온다) */
export const BUNDLE_SURE = 'b_00000000000000a1'
export const BUNDLE_LIKELY = 'b_00000000000000b2'
export const BUNDLE_ASK = 'b_00000000000000c3'

export interface FakeItem {
  id: string
  repoId: string | null
  sourceId: string
  group: 'code' | 'document'
  /** 파일 이름. 없으면 id 로 짓는다 */
  name?: string
}

export interface FakeCall {
  method: string
  path: string
  search: string
  /** 요청에 실린 X-Project. 없으면 null */
  project: string | null
  body: unknown
}

export interface FakeLinkBody {
  action: 'link' | 'unlink'
  itemIds?: string[]
  repoId?: string
  sourceId?: string
  categoryId?: string
  via?: 'manual' | 'frame' | 'scattered'
  runId?: string
}

function repo(id: string, name: string, lastCommitAt: string | null, fileCount: number): RepoRow {
  return {
    id,
    name,
    sourceId: SOURCE_WORK,
    sourceName: '작업 폴더',
    location: `C:/sandbox/work/${name}`,
    remoteUrl: lastCommitAt === null ? null : `https://git.library.example/loans/${name}.git`,
    provider: null,
    branch: 'main',
    headCommit: null,
    lastCommitAt,
    fileCount,
    seenAt: '2026-12-25T01:00:00.000Z',
  }
}

function itemsOf(prefix: string, count: number, repoId: string | null, sourceId: string, group: FakeItem['group']): FakeItem[] {
  return Array.from({ length: count }, (_, index) => ({ id: `itm_${prefix}_${String(index + 1).padStart(5, '0')}`, repoId, sourceId, group }))
}

export interface FakeOptions {
  /** loan-api 저장소의 자료 수 */
  apiItems?: number
  /** loan-web 저장소의 자료 수 */
  webItems?: number
  /** 수집 경로 '대출 문서'의 저장소 밖 자료 수 */
  docItems?: number
  /** 다른 프로젝트(반납 안내 개편)가 이미 있는가 */
  otherProject?: boolean
  /** 받은 저장소를 하나도 두지 않는다 */
  noRepos?: boolean
  /** 자료가 하나씩 든 저장소를 이만큼 더 둔다(repo_extra001 …, 이름은 loan-extra-001 …) */
  extraRepos?: number
  /** 섞인 곳 '받은 파일'에 흩어진 자료 다섯을 둔다(넷은 loan-api 뼈대의 단서에 걸리고 하나는 걸리지 않는다) */
  scattered?: boolean
  /** 살펴봤지만 아직 받지 않은 저장소의 이름들. 줄 번호는 1부터다 */
  survey?: string[]
}

/** 흩어진 자료: [id 끝, 파일 이름] */
const INBOX: Array<[string, string]> = [
  ['00001', 'loan-api_배포절차.md'],
  ['00002', 'loanApi-오류-모음.md'],
  ['00003', '대출개편-회의록.md'],
  ['00004', 'LOAN-1042 연체 계산.md'],
  ['00005', '점심 차림표.txt'],
]
export const INBOX_SURE = ['itm_inbox_00001', 'itm_inbox_00002']
export const INBOX_LIKELY = ['itm_inbox_00003']
export const INBOX_ASK = ['itm_inbox_00004']

/** 「한눈에」의 어긋난 문서 한 줄 */
export function driftRow(n: number, over: Partial<ProjectDriftRow> = {}): ProjectDriftRow {
  return {
    itemId: `itm_drift_${n}`,
    fileName: `대출-흐름-${n}.md`,
    path: `docs/대출-흐름-${n}.md`,
    repoName: 'loan-web',
    open: 1,
    high: 1,
    first: { name: 'lateFeeRate', line: 12, status: 'gone', confidence: 'high' },
    staleDays: null,
    ...over,
  }
}

/** 프로젝트 안내문의 본보기 */
export const GUIDE = '# 반납 안내 개편 — 이 프로젝트를 읽는 법\n프로그램이 장부에서 뽑아 쓴 글입니다.\n\n저장소: loan-web'

const RUN_ID = /^[a-z0-9]{12}$/

export function fakeStarterServer(options: FakeOptions = {}) {
  const { apiItems = 450, webItems = 12, docItems = 7, otherProject = false, noRepos = false, extraRepos = 0, scattered = false, survey = [] } = options
  const extras = Array.from({ length: extraRepos }, (_, index) => String(index + 1).padStart(3, '0'))
  const repos: RepoRow[] = noRepos
    ? []
    : [
        repo(REPO_WEB, 'loan-web', '2026-11-02T00:00:00.000Z', webItems),
        repo(REPO_API, 'loan-api', '2026-12-20T00:00:00.000Z', apiItems),
        repo(REPO_EMPTY, 'loan-archive', null, 0),
        ...extras.map((n) => repo(`repo_extra${n}`, `loan-extra-${n}`, '2026-10-01T00:00:00.000Z', 1)),
      ]
  const items: FakeItem[] = [
    ...(noRepos ? [] : itemsOf('api', apiItems, REPO_API, SOURCE_WORK, 'code')),
    ...(noRepos ? [] : itemsOf('web', webItems, REPO_WEB, SOURCE_WORK, 'code')),
    ...itemsOf('doc', docItems, null, SOURCE_DOCS, 'document'),
    ...extras.flatMap((n) => itemsOf(`x${n}`, 1, `repo_extra${n}`, SOURCE_WORK, 'code')),
    ...(scattered ? INBOX.map(([n, name]): FakeItem => ({ id: `itm_inbox_${n}`, repoId: null, sourceId: SOURCE_INBOX, group: 'document', name })) : []),
  ]
  const sourceNames: Record<string, string> = { [SOURCE_WORK]: '작업 폴더', [SOURCE_DOCS]: '대출 문서', [SOURCE_INBOX]: '받은 파일' }
  const projects: Array<Omit<ProjectRow, 'items' | 'repos'>> = [
    { id: BASE_PROJECT, name: '기본 프로젝트', isDefault: true, createdAt: '2026-12-01T00:00:00.000Z' },
    ...(otherProject ? [{ id: OTHER_PROJECT, name: '반납 안내 개편', isDefault: false, createdAt: '2026-12-10T00:00:00.000Z' }] : []),
  ]
  /** 프로젝트마다 이어진 자료 */
  const links = new Map<string, Set<string>>()
  /** 프로젝트마다 자료가 어떻게 들어왔는지(이은 때의 표시. 빼도 남는다) */
  const marks = new Map<string, Map<string, { via: string; run: string | null }>>()
  /** 프로젝트마다 뺀 자료 */
  const excluded = new Map<string, Set<string>>()
  /** 뺀 때 → 그때 빠진 자료 */
  const takes = new Map<string, string[]>()
  const calls: FakeCall[] = []
  /** 살펴봤지만 아직 받지 않은 저장소. 시험이 바꿔 끼울 수 있다 */
  const surveyRepos: SurveyRepoRow[] = survey.map((name, index) => ({
    surveyId: SURVEY_ID,
    seq: index + 1,
    name,
    location: `C:/sandbox/old/${name}`,
    surveyedAt: '2026-12-26T01:00:00.000Z',
  }))
  /** 묶으면서 시작한 받기. 시험이 state 를 바꿔 끝난 것으로 만든다 */
  const receives: (ProjectReceiveRow & { projectId: string; runId: string })[] = []
  /** 시험이 끼워 넣는 실패: 참을 돌려주면 그 요청은 500 */
  const hooks: {
    failLink: (nth: number, body: FakeLinkBody) => boolean
    failCreate: (nth: number) => 'lost' | 'reject' | null
    /** 참이면 프로젝트 목록 조회가 503 */
    failProjects: () => boolean
    /** 참이면 흩어진 것 찾기가 503 */
    failScatter: () => boolean
    /** 찾기의 답을 고쳐 준다(잘림 따위를 흉내 낼 때) */
    shapeScatter: (response: ScatteredResponse) => ScatteredResponse
    /** 참이면 지우기가 409 */
    failDelete: () => boolean
    /** 글을 돌려주면 그 저장소의 받기는 시작하지 못한다 */
    skipReceive: (name: string) => string | null
    /** 참이면 받기 시작이 500 */
    failReceive: () => boolean
    /** 참이면 한눈에 · 저장소 · 붙이기 조회가 503 */
    failOverview: () => boolean
    failRepos: () => boolean
    failConnect: () => boolean
    /** 한눈에의 문서 갈래. undefined 면 답에 싣지 않는다(옛 서버) */
    docs: () => OverviewDocs | null | undefined
    /** 이어서 견주기 한 번의 답 */
    sync: () => { code: number; docs: number; resolved: number; pending: number } | null
  } = {
    failLink: () => false,
    failCreate: () => null,
    failProjects: () => false,
    failScatter: () => false,
    shapeScatter: (response) => response,
    failDelete: () => false,
    skipReceive: () => null,
    failReceive: () => false,
    failOverview: () => false,
    failRepos: () => false,
    failConnect: () => false,
    docs: () => undefined,
    sync: () => null,
  }
  /** 「한눈에」의 어긋남. 시험이 바꿔 끼운다 */
  const drift: { pending: number; rows: ProjectDriftRow[] } = { pending: 0, rows: [] }
  let linkCalls = 0
  let createCalls = 0
  let nextProject = 1

  const nameOf = (item: FakeItem) => item.name ?? `${item.id}.txt`
  const linkedOf = (projectId: string) => {
    const set = links.get(projectId) ?? new Set<string>()
    links.set(projectId, set)
    return set
  }
  const marksOf = (projectId: string) => {
    const map = marks.get(projectId) ?? new Map<string, { via: string; run: string | null }>()
    marks.set(projectId, map)
    return map
  }
  const excludedOf = (projectId: string) => {
    const set = excluded.get(projectId) ?? new Set<string>()
    excluded.set(projectId, set)
    return set
  }
  const isBase = (projectId: string) => projectId === BASE_PROJECT
  /** 그 프로젝트 범위에서 보이는 자료 */
  const visibleIn = (projectId: string | null) => (projectId === null || isBase(projectId) ? items : items.filter((item) => linkedOf(projectId).has(item.id)))
  const itemCount = (projectId: string) => visibleIn(projectId).length
  const repoCount = (projectId: string) => new Set(visibleIn(projectId).map((item) => item.repoId).filter((id) => id !== null)).size
  const projectRow = (row: Omit<ProjectRow, 'items' | 'repos'>): ProjectRow => ({ ...row, items: itemCount(row.id), repos: repoCount(row.id) })
  const projectList = () => projects.map(projectRow)
  /** 이은 길. 표시 없이 이어진 것(시험이 links 에 바로 넣은 것)은 manual, 기본 프로젝트는 batch */
  const viaOf = (projectId: string, itemId: string) => (isBase(projectId) ? 'batch' : (marks.get(projectId)?.get(itemId)?.via ?? 'manual'))

  const note = async (request: Request): Promise<unknown> => {
    const url = new URL(request.url)
    const body: unknown = request.method === 'GET' || request.method === 'DELETE' ? null : await request.clone().json().catch(() => null)
    calls.push({ method: request.method, path: url.pathname.replace(/^\/api/, ''), search: url.search, project: request.headers.get('x-project'), body })
    return body
  }
  /** 없는 프로젝트를 X-Project 로 실은 요청은 모두 404 다(서버와 같다) */
  const scopeGone = (request: Request) => {
    const scope = request.headers.get('x-project')
    return scope !== null && !projects.some((row) => row.id === scope) ? fail(404, `프로젝트를 찾지 못했습니다: ${scope}`) : null
  }

  // ── 흩어진 것 찾기 ──
  const idsOfQuery = (url: URL, key: string) => url.searchParams.get(key)?.split(',') ?? []
  const buildScatter = (url: URL): ScatteredResponse | Response => {
    const projectId = url.searchParams.get('projectId')
    const repoIds = idsOfQuery(url, 'repoIds')
    const sourceIds = idsOfQuery(url, 'sourceIds')
    if (projectId === null && repoIds.length === 0 && sourceIds.length === 0) return fail(400, 'projectId · repoIds · sourceIds 가운데 하나는 있어야 합니다')
    if (repoIds.length > 200 || repoIds.some((id) => !/^repo_[0-9a-z_]+$/.test(id))) return fail(400, 'repo_ 로 시작하는 ID 여야 합니다')
    if (sourceIds.length > 50 || sourceIds.some((id) => !/^src_[0-9a-z_]+$/.test(id))) return fail(400, 'src_ 로 시작하는 ID 여야 합니다')
    if (projectId !== null && !projects.some((row) => row.id === projectId)) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
    const linked = projectId === null ? new Set<string>() : linkedOf(projectId)
    // 뼈대의 저장소: 직접 준 것, 없으면 그 프로젝트에 자료가 이어진 저장소.
    const frameRepos =
      repoIds.length > 0 || sourceIds.length > 0
        ? repoIds.filter((id) => repos.some((row) => row.id === id))
        : [...new Set(items.filter((item) => linked.has(item.id) && item.repoId !== null).map((item) => item.repoId as string))]
    const frameSources = sourceIds.filter((id) => sourceNames[id] !== undefined)
    const hasApi = frameRepos.includes(REPO_API)
    const out = projectId === null ? new Set<string>() : new Set([...linked, ...excludedOf(projectId)])
    const alive = (ids: string[]) => ids.filter((id) => items.some((item) => item.id === id) && !out.has(id))
    const sample = (id: string) => {
      const item = items.find((one) => one.id === id)!
      return { itemId: id, fileName: nameOf(item), title: null, path: nameOf(item), sourceId: item.sourceId, sourceName: sourceNames[item.sourceId] ?? item.sourceId }
    }
    const others = (ids: string[]) =>
      projects
        .filter((row) => !row.isDefault && row.id !== projectId)
        .map((row) => ({ id: row.id, name: row.name, count: ids.filter((id) => linkedOf(row.id).has(id)).length }))
        .filter((row) => row.count > 0)
    const bundle = (key: string, confidence: ScatterBundle['confidence'], clue: ScatterBundle['clue'], all: string[]): ScatterBundle | null => {
      const ids = alive(all)
      if (ids.length === 0) return null
      const otherProjects = others(ids)
      return {
        key,
        confidence,
        clue,
        more: [],
        askReason: confidence !== 'ask' ? null : otherProjects.length > 0 ? 'other-project' : 'weak',
        count: ids.length,
        truncated: false,
        itemIds: ids,
        places: [{ sourceId: SOURCE_INBOX, sourceName: '받은 파일', count: ids.length }],
        otherProjects,
        samples: ids.slice(0, 3).map(sample),
      }
    }
    const bundles =
      scattered && hasApi
        ? [
            bundle(BUNDLE_SURE, 'sure', { kind: 'repo', text: 'loan-api' }, INBOX_SURE),
            bundle(BUNDLE_LIKELY, 'likely', { kind: 'name', text: '대출개편' }, INBOX_LIKELY),
            bundle(BUNDLE_ASK, 'ask', { kind: 'ticket', text: 'LOAN-숫자' }, INBOX_ASK),
          ].filter((one): one is ScatterBundle => one !== null)
        : []
    const count = (confidence: string) => bundles.filter((one) => one.confidence === confidence).reduce((sum, one) => sum + one.count, 0)
    return hooks.shapeScatter({
      frame: { repos: frameRepos.length, sources: frameSources.length, docs: 0 },
      clues: hasApi
        ? [
            { kind: 'repo', text: 'loan-api', from: 'repo', strong: true, matched: count('sure'), count: 1 },
            { kind: 'ticket', text: 'LOAN-숫자', from: 'docs', strong: true, matched: count('ask'), count: 1 },
            { kind: 'name', text: '대출개편', from: 'project', strong: false, matched: count('likely'), count: 1 },
            { kind: 'words', text: '', from: 'docs', strong: false, matched: 0, count: 4 },
          ]
        : [],
      dropped: hasApi ? [{ text: 'api', why: 'common' }] : [],
      scanned: { candidates: items.filter((item) => item.repoId === null).length, truncated: false },
      total: { items: bundles.reduce((sum, one) => sum + one.count, 0), sure: count('sure'), likely: count('likely'), ask: count('ask') },
      bundles,
      hidden: { bundles: 0, items: 0 },
    })
  }

  const handlers: RequestHandler[] = [
    http.get(apiAt('/v1/projects'), async ({ request }) => {
      await note(request)
      if (hooks.failProjects()) return fail(503, '잠시 뒤에 다시 해 주세요')
      const gone = scopeGone(request)
      if (gone !== null) return gone
      return HttpResponse.json({ currentId: request.headers.get('x-project') ?? BASE_PROJECT, projects: projectList() })
    }),
    http.post(apiAt('/v1/projects'), async ({ request }) => {
      const body = (await note(request)) as { name: string }
      createCalls += 1
      const how = hooks.failCreate(createCalls)
      if (how === 'reject') return fail(400, '요청 본문이 올바르지 않습니다')
      const name = body.name.trim()
      if (projects.some((row) => row.name === name)) return fail(409, `같은 이름의 프로젝트가 이미 있습니다: ${name}`)
      const made = { id: `prj_new${nextProject}`, name, isDefault: false, createdAt: '2026-12-25T02:00:00.000Z' }
      nextProject += 1
      projects.push(made)
      // 'lost': 만들기는 됐지만 답이 가지 못했다.
      if (how === 'lost') return fail(502, '답을 받지 못했습니다')
      return HttpResponse.json({ ...made, items: 0, repos: 0 })
    }),
    http.get(apiAt('/v1/projects/:id'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      const gone = scopeGone(request)
      if (gone !== null) return gone
      const row = projects.find((one) => one.id === projectId)
      if (row === undefined) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      const inside = visibleIn(projectId)
      const byLink = { frame: 0, scattered: 0, manual: 0, batch: 0, rule: 0, other: 0 }
      for (const item of inside) {
        const via = viaOf(projectId, item.id)
        if (via === 'frame' || via === 'scattered' || via === 'manual' || via === 'batch' || via === 'rule') byLink[via] += 1
        else byLink.other += 1
      }
      const detail: ProjectDetail = {
        project: projectRow(row),
        byLink,
        outside: inside.filter((item) => item.repoId === null).length,
        excluded: excludedOf(projectId).size,
        repos: repos
          .map((one) => ({
            id: one.id,
            name: one.name,
            items: inside.filter((item) => item.repoId === one.id).length,
            total: items.filter((item) => item.repoId === one.id).length,
          }))
          .filter((one) => one.items > 0)
          .sort((a, b) => b.items - a.items),
        reposTruncated: false,
      }
      return HttpResponse.json(detail)
    }),
    http.get(apiAt('/v1/projects/:id/overview'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      if (hooks.failOverview()) return fail(503, '한눈에를 만들지 못했습니다')
      if (!projects.some((one) => one.id === projectId)) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      const inside = visibleIn(projectId)
      const body: ProjectOverviewResponse = {
        projectId,
        counts: { repos: repoCount(projectId), docs: inside.filter((item) => item.group === 'document').length, code: inside.filter((item) => item.group === 'code').length, other: 0 },
        drift: {
          pending: drift.pending,
          docs: drift.rows.length,
          findings: drift.rows.reduce((sum, row) => sum + row.open, 0),
          high: drift.rows.reduce((sum, row) => sum + row.high, 0),
          stale: drift.rows.filter((row) => row.staleDays !== null).length,
          unsure: 0,
          unsureDocs: 0,
          rows: drift.rows.slice(0, 50),
          truncated: drift.rows.length > 50,
        },
        docs: hooks.docs(),
      }
      return HttpResponse.json(body)
    }),
    http.get(apiAt('/v1/projects/:id/repos'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      if (hooks.failRepos()) return fail(503, '저장소를 읽지 못했습니다')
      const inside = visibleIn(projectId)
      const rows = repos
        .map((one): ProjectRepoRow => ({
          id: one.id,
          name: one.name,
          sourceName: one.sourceName,
          location: one.location,
          remoteUrl: one.remoteUrl,
          provider: one.provider,
          branch: one.branch,
          headCommit: '0123456789abcdef0123456789abcdef01234567',
          lastCommitAt: one.lastCommitAt,
          seenAt: one.seenAt,
          files: inside.filter((item) => item.repoId === one.id).length,
          languages: [{ name: 'TypeScript', files: 9 }, { name: 'CSS', files: 2 }],
          manifests: ['package.json'],
          folders: [{ path: 'src', files: 10 }],
          readme: { itemId: `itm_readme_${one.id}`, excerpt: `${one.name} 은 도서관 대출 업무의 저장소입니다.` },
          apis: 3,
          driftDocs: 2,
        }))
        .filter((one) => one.files > 0)
        .sort((a, b) => b.files - a.files)
      const body: ProjectReposResponse = { projectId, repos: rows, truncated: false }
      return HttpResponse.json(body)
    }),
    http.get(apiAt('/v1/projects/:id/connect'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      if (hooks.failConnect()) return fail(503, '붙이는 글을 만들지 못했습니다')
      const total = itemCount(projectId)
      const body: ProjectConnectResponse = {
        projectId,
        mcp: {
          name: 'ragdb-loan-other1',
          command: 'C:/tools/node/node.exe',
          args: ['D:/apps/ragdb/service/bin/ragdb.mjs', 'mcp', '--project', projectId],
          env: { RAGDB_HOME: 'D:/data/ragdb.example' },
          dataHome: 'D:/data/ragdb.example',
          claudeCode: `claude mcp add ragdb-loan-other1 -- node ragdb.mjs mcp --project ${projectId}`,
          json: `{ "mcpServers": { "ragdb-loan-other1": { "args": ["mcp", "--project", "${projectId}"] } } }`,
          tools: [],
        },
        scope: { total, given: Math.max(0, total - 3), held: Math.min(3, total) },
        guide: GUIDE,
      }
      return HttpResponse.json(body)
    }),
    http.post(apiAt('/v1/drift/sync'), async ({ request }) => {
      await note(request)
      const part = hooks.sync()
      return part === null ? fail(500, '견주지 못했습니다') : HttpResponse.json(part)
    }),
    http.patch(apiAt('/v1/projects/:id'), async ({ request, params }) => {
      const body = (await note(request)) as { name: string }
      const projectId = String(params.id)
      const row = projects.find((one) => one.id === projectId)
      if (row === undefined) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      const name = body.name.trim()
      if (projects.some((one) => one.name === name && one.id !== projectId)) return fail(409, `같은 이름의 프로젝트가 이미 있습니다: ${name}`)
      row.name = name
      return HttpResponse.json(projectRow(row))
    }),
    http.delete(apiAt('/v1/projects/:id'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      const gone = scopeGone(request)
      if (gone !== null) return gone
      const index = projects.findIndex((one) => one.id === projectId)
      if (index < 0) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      if (projects[index]!.isDefault) return fail(409, '기본 프로젝트는 지울 수 없습니다')
      const count = itemCount(projectId)
      if (count > 0 || hooks.failDelete()) return fail(409, `자료가 이어진 프로젝트는 지울 수 없습니다. 먼저 자료를 모두 빼 주세요(이어진 자료 ${Math.max(count, 1)}개)`)
      const clearedLinks = excludedOf(projectId).size
      projects.splice(index, 1)
      links.delete(projectId)
      marks.delete(projectId)
      excluded.delete(projectId)
      return HttpResponse.json({ projectId, deleted: true, clearedLinks })
    }),
    http.get(apiAt('/v1/projects/:id/items'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      const url = new URL(request.url)
      if (!projects.some((one) => one.id === projectId)) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      const link = url.searchParams.get('link') ?? 'all'
      const where = url.searchParams.get('where') ?? 'all'
      const limit = Number(url.searchParams.get('limit') ?? '50')
      const offset = Number(url.searchParams.get('offset') ?? '0')
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return fail(400, 'limit 는 1부터 200까지입니다')
      const matched = visibleIn(projectId)
        .filter((item) => (where === 'outside' ? item.repoId === null : where === 'repo' ? item.repoId !== null : true))
        .filter((item) => link === 'all' || viaOf(projectId, item.id) === link)
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || (a.id < b.id ? -1 : 1))
      const rows: ProjectItemRow[] = matched.slice(offset, offset + limit).map((item) => ({
        itemId: item.id,
        fileName: nameOf(item),
        path: nameOf(item),
        sourceName: sourceNames[item.sourceId] ?? item.sourceId,
        repoId: item.repoId,
        repoName: repos.find((one) => one.id === item.repoId)?.name ?? null,
        link: viaOf(projectId, item.id),
        linkedAt: '2026-12-25T02:00:00.000Z',
      }))
      return HttpResponse.json({ projectId, total: matched.length, limit, offset, rows })
    }),
    http.post(apiAt('/v1/projects/:id/items'), async ({ request, params }) => {
      const body = (await note(request)) as FakeLinkBody
      const projectId = String(params.id)
      const gone = scopeGone(request)
      if (gone !== null) return gone
      if (!projects.some((row) => row.id === projectId)) return fail(404, `프로젝트를 찾지 못했습니다: ${projectId}`)
      // 약속의 입력 검사를 흉내 낸다.
      const picks = [body.itemIds, body.categoryId, body.repoId, body.sourceId].filter((one) => one !== undefined).length
      if (body.itemIds !== undefined && (!Array.isArray(body.itemIds) || body.itemIds.length < 1 || body.itemIds.length > 2000)) {
        return fail(400, 'itemIds 는 1개부터 2,000개까지입니다')
      }
      if (body.repoId !== undefined && !/^repo_[0-9a-z_]+$/.test(body.repoId)) return fail(400, 'repo_ 로 시작하는 ID 여야 합니다')
      if (body.sourceId !== undefined && !/^src_[0-9a-z_]+$/.test(body.sourceId)) return fail(400, 'src_ 로 시작하는 ID 여야 합니다')
      if (body.runId !== undefined && !RUN_ID.test(body.runId)) return fail(400, '실행 표시는 영문 소문자와 숫자 12자여야 합니다')
      if (body.action === 'link') {
        if (picks !== 1) return fail(400, 'itemIds · categoryId · repoId · sourceId 가운데 하나만 줍니다')
        if (body.runId !== undefined && (body.via === undefined || body.via === 'manual')) return fail(400, 'runId 는 via 가 frame 이나 scattered 일 때만 줍니다')
      } else {
        if (body.via !== undefined) return fail(400, 'via 는 잇기(link)에만 줍니다')
        if (body.runId !== undefined ? picks !== 0 : picks !== 1) return fail(400, '빼기는 고르개 하나만 주거나, runId 하나만 줍니다')
      }
      if (body.repoId !== undefined && !repos.some((row) => row.id === body.repoId)) return fail(404, `저장소를 찾지 못했습니다: ${body.repoId}`)
      if (body.sourceId !== undefined && sourceNames[body.sourceId] === undefined) return fail(404, `수집 경로를 찾지 못했습니다: ${body.sourceId}`)
      if (body.action === 'unlink' && body.itemIds === undefined && isBase(projectId)) return fail(409, '기본 프로젝트에서는 통째로 뺄 수 없습니다')
      linkCalls += 1
      if (body.runId !== undefined && body.action === 'unlink') for (const row of receives) if (row.projectId === projectId && row.runId === body.runId) row.undone = true
      if (hooks.failLink(linkCalls, body)) return fail(500, '서버가 요청을 처리하지 못했습니다')

      const set = linkedOf(projectId)
      const how = marksOf(projectId)
      const out = excludedOf(projectId)
      // 고르개: 잇기는 요청의 프로젝트 범위에서, 빼기는 그 프로젝트에 이어진 것에서 고른다.
      const pool = body.action === 'link' ? visibleIn(request.headers.get('x-project')) : items.filter((item) => set.has(item.id))
      let chosen: FakeItem[]
      if (body.itemIds !== undefined) chosen = items.filter((item) => body.itemIds!.includes(item.id))
      else if (body.repoId !== undefined) chosen = pool.filter((item) => item.repoId === body.repoId)
      else if (body.sourceId !== undefined) chosen = pool.filter((item) => item.sourceId === body.sourceId && item.repoId === null)
      else if (body.runId !== undefined) chosen = pool.filter((item) => how.get(item.id)?.run === body.runId && ['frame', 'scattered'].includes(how.get(item.id)?.via ?? ''))
      else chosen = []
      let changed = 0
      const taken: string[] = []
      for (const item of chosen) {
        if (body.action === 'link' && !set.has(item.id)) {
          set.add(item.id)
          out.delete(item.id)
          // 이미 이어진 것의 들어온 길은 바꾸지 않는다. 새로 잇거나 뺐던 것을 되살릴 때만 적는다.
          how.set(item.id, { via: body.via ?? 'manual', run: body.runId ?? null })
          changed += 1
        } else if (body.action === 'unlink' && set.delete(item.id)) {
          // 틀의 되돌리기(runId 하나)는 '뺌'으로 남기지 않는다 — 이음 줄이 없어져 다시 찾기에 다시 나온다(서버와 같은 규칙).
          if (body.runId !== undefined) how.delete(item.id)
          else {
            out.add(item.id)
            taken.push(item.id)
          }
          changed += 1
        }
      }
      // 뺀 때마다 다른 값. 되돌리기(removedAt)는 이 표로 그때 빠진 것만 되살린다.
      const removedAt = taken.length === 0 ? null : new Date(Date.UTC(2026, 11, 26) + takes.size).toISOString()
      if (removedAt !== null) takes.set(removedAt, taken)
      return HttpResponse.json({ projectId, action: body.action, matched: chosen.length, changed, removedAt })
    }),
    http.get(apiAt('/v1/scattered'), async ({ request }) => {
      await note(request)
      if (hooks.failScatter()) return fail(503, '잠시 뒤에 다시 해 주세요')
      const built = buildScatter(new URL(request.url))
      return built instanceof Response ? built : HttpResponse.json(built)
    }),
    http.get(apiAt('/v1/scattered/items'), async ({ request }) => {
      await note(request)
      const url = new URL(request.url)
      const built = buildScatter(url)
      if (built instanceof Response) return built
      const key = url.searchParams.get('bundle')
      const found = built.bundles.find((one) => one.key === key)
      if (found === undefined) return fail(404, '묶음을 찾지 못했습니다. 그 사이 자료가 바뀌었을 수 있습니다. 다시 찾아 주세요')
      const rows: ScatterItemRow[] = found.itemIds.map((id) => {
        const item = items.find((one) => one.id === id)!
        return {
          itemId: id,
          fileName: nameOf(item),
          title: null,
          path: nameOf(item),
          sourceId: item.sourceId,
          sourceName: sourceNames[item.sourceId] ?? item.sourceId,
          confidence: found.confidence,
          clues: [found.clue],
          otherProjects: found.otherProjects.filter((row) => linkedOf(row.id).has(id)).map((row) => ({ id: row.id, name: row.name })),
        }
      })
      return HttpResponse.json({ bundle: found, rows })
    }),
    http.get(apiAt('/v1/surveys/repos'), async ({ request }) => {
      await note(request)
      return HttpResponse.json({ surveys: surveyRepos.length > 0 ? 1 : 0, repos: surveyRepos, truncated: false })
    }),
    http.post(apiAt('/v1/projects/:id/receive'), async ({ request, params }) => {
      const body = (await note(request)) as { runId: string; repos: SurveyRepoRef[] }
      if (hooks.failReceive()) return fail(500, '받기를 시작하지 못했습니다')
      const projectId = String(params.id)
      const batches: ProjectReceiveResponse['batches'] = []
      const skipped: ProjectReceiveResponse['skipped'] = []
      for (const ref of body.repos) {
        const index = surveyRepos.findIndex((row) => row.surveyId === ref.surveyId && row.seq === ref.seq)
        const before = receives.find((row) => row.projectId === projectId && row.runId === body.runId && row.batchId === `bat_take${ref.seq}`)
        const name = surveyRepos[index]?.name ?? null
        const why = name === null ? '살펴본 줄이 없습니다' : hooks.skipReceive(name)
        if (before !== undefined) before.undone = false
        else if (name === null || why !== null) {
          skipped.push({ ...ref, label: name, message: why ?? '' })
          continue
        } else {
          surveyRepos.splice(index, 1)
          receives.push({ ...ref, unread: 0, batchId: `bat_take${ref.seq}`, batchNo: ref.seq, sourceId: `src_take${ref.seq}`, label: name, state: 'receiving', received: 3, total: null, message: null, undone: false, projectId, runId: body.runId })
        }
        batches.push({ ...ref, batchId: `bat_take${ref.seq}`, batchNo: ref.seq, sourceId: `src_take${ref.seq}`, label: before?.label ?? name ?? '' })
      }
      return HttpResponse.json({ projectId, batches, skipped })
    }),
    http.get(apiAt('/v1/projects/:id/receives'), async ({ request, params }) => {
      await note(request)
      const projectId = String(params.id)
      const runId = new URL(request.url).searchParams.get('runId')
      return HttpResponse.json({ projectId, rows: receives.filter((row) => row.projectId === projectId && row.runId === runId) })
    }),
    http.get(apiAt('/v1/repos'), async ({ request }) => {
      await note(request)
      return HttpResponse.json({ repos })
    }),
    http.get(apiAt('/v1/library/items'), async ({ request }) => {
      await note(request)
      const gone = scopeGone(request)
      if (gone !== null) return gone
      const url = new URL(request.url)
      const visible = visibleIn(request.headers.get('x-project'))
      const repoIds = url.searchParams.get('repoId')?.split(',') ?? null
      const sourceIds = url.searchParams.get('sourceId')?.split(',') ?? null
      const pageSize = Number(url.searchParams.get('pageSize') ?? '50')
      if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) return fail(400, 'pageSize 는 1부터 200까지입니다')
      const inRepo = (item: FakeItem) => repoIds === null || repoIds.includes(item.repoId ?? 'none')
      const inSource = (item: FakeItem) => sourceIds === null || sourceIds.includes(item.sourceId)
      const tally = (pool: FakeItem[], keyOf: (item: FakeItem) => string, label: (key: string) => string) => {
        const counts = new Map<string, number>()
        for (const item of pool) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1)
        return [...counts.entries()].map(([key, count]) => ({ key, label: label(key), count }))
      }
      const matched = visible.filter((item) => inRepo(item) && inSource(item))
      const hasRepo = visible.some((item) => item.repoId !== null)
      const total = matched.length
      const page = Math.min(Number(url.searchParams.get('page') ?? '1'), Math.max(1, Math.ceil(total / pageSize)))
      return HttpResponse.json({
        rows: matched.slice((page - 1) * pageSize, page * pageSize).map((item) => ({ id: item.id, repoId: item.repoId, sourceId: item.sourceId, group: item.group })),
        total,
        all: visible.length,
        totalBytes: 0,
        page,
        pageSize,
        sort: url.searchParams.get('sort') ?? 'received-desc',
        facets: {
          // 면의 수는 '그 면만 빼고 건 건수'다(서버와 같다).
          group: tally(matched, (item) => item.group, (key) => (key === 'document' ? '문서' : '코드')),
          kind: [],
          ext: [],
          source: tally(visible.filter(inRepo), (item) => item.sourceId, (key) => sourceNames[key] ?? key),
          repo: hasRepo ? tally(visible.filter(inSource), (item) => item.repoId ?? 'none', (key) => repos.find((row) => row.id === key)?.name ?? '저장소 밖') : [],
          read: [],
          size: [],
          date: [],
          flags: { dup: 0, chain: 0, secret: 0 },
        },
      })
    }),
  ]

  return {
    handlers,
    calls,
    hooks,
    drift,
    links,
    marks,
    excluded,
    takes,
    projects,
    repos,
    surveyRepos,
    receives,
    /** 받은 자료. 시험이 도중에 빼거나 더할 수 있다 */
    items,
    /** 서버를 바꾸는 요청(POST · PATCH · PUT · DELETE)만 */
    writes: () => calls.filter((call) => call.method !== 'GET'),
    creates: () => calls.filter((call) => call.method === 'POST' && call.path === '/v1/projects'),
    itemPosts: () => calls.filter((call) => call.method === 'POST' && /^\/v1\/projects\/[^/]+\/items$/.test(call.path)),
    /** 흩어진 것 찾기(와 묶음 열기) 요청 */
    scatters: () => calls.filter((call) => call.path === '/v1/scattered' || call.path === '/v1/scattered/items'),
  }
}
