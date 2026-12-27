import { http, HttpResponse, type RequestHandler } from 'msw'
import type { DriftDoc, DriftResponse } from '../../api/drift'
import { PROJECT_TYPES, type OverviewDocs, type UpdateSpaceBody } from '../../api/project-docs'
import type { ProjectContentCounts, ProjectContentsResponse, ProjectMissingResponse, ProjectOverviewResponse, ProjectRepoRow } from '../../api/projects'
import { apiAt } from '../../test/render'
import { fakeStarterServer, type FakeOptions } from '../../test/starter-fixtures'

/** 한눈에의 문서 갈래. 개발 형식에 문서 340개, 다 읽었고 빈 갈래가 없다. 준 칸만 바꾼다 */
export function overviewDocs(over: Partial<OverviewDocs> = {}): OverviewDocs {
  const counts = [42, 31, 18, 4, 77, 61]
  return {
    total: 340,
    type: 'dev',
    kinds: PROJECT_TYPES.dev.kinds.map(({ key, label }, index) => ({ key, label, count: counts[index] ?? 0 })),
    none: 107,
    other: 0,
    reading: 0,
    stalled: false,
    groups: { count: 4, docs: 63 },
    auto: { count: 233, lastAt: '2026-12-27T03:00:00.000Z' },
    empty: [],
    ...over,
  }
}

/**
 * 「프로젝트」 화면 시험의 가짜 서버. 틀의 가짜 서버 위에 이 화면만 쓰는 것을 얹는다:
 * 더하고 뺄 것(contents), 새 파일(only: fresh), 뺀 것 되돌리기(removedAt), 모두 빼기(all), 확실한 어긋남(drift), 이름으로 찾기.
 * 값은 모두 지어낸 것이다(도서관 대출 업무).
 */
export function fakeProjectServer(options: FakeOptions = {}) {
  const fake = fakeStarterServer({ otherProject: true, ...options })
  /** 통째로 이은 뒤에 새로 받은 것으로 칠 자료 */
  const fresh = new Set<string>()
  /** 저장소 조회에 얹는 값 */
  const facts = new Map<string, Partial<ProjectRepoRow>>()
  const found: { fail: boolean; summary: Partial<DriftResponse['summary']>; docs: DriftDoc[] } = { fail: false, summary: {}, docs: [] }
  /** 한눈에의 답에 얹는 값과, '빠진 것'의 목록 */
  const space: { over: Partial<ProjectOverviewResponse>; lists: Partial<Record<string, Partial<ProjectMissingResponse>>>; /** 참이면 형식 고치기가 503 */ failSpace: boolean } = { over: {}, lists: {}, failSpace: false }
  /** [필요 없음]으로 둔 갈래. 한눈에의 빈 갈래에서 빠진다 */
  const notNeeded = new Set<string>()
  const nameOf = (item: (typeof fake.items)[number]) => item.name ?? `${item.id}.txt`
  const linkedOf = (projectId: string) => fake.links.get(projectId) ?? new Set<string>()
  const removedOf = (projectId: string) => fake.excluded.get(projectId) ?? new Set<string>()
  const isFresh = (projectId: string, id: string) => fresh.has(id) && !linkedOf(projectId).has(id) && !removedOf(projectId).has(id)

  const countsOf = (projectId: string, pool: typeof fake.items): ProjectContentCounts => {
    const linked = pool.filter((item) => linkedOf(projectId).has(item.id)).length
    const removed = pool.filter((item) => removedOf(projectId).has(item.id)).length
    return {
      state: linked === pool.length ? 'all' : linked > 0 ? 'part' : 'none',
      total: pool.length,
      linked,
      vanished: 0,
      removed,
      unlinked: pool.length - linked - removed,
      fresh: pool.filter((item) => isFresh(projectId, item.id)).length,
    }
  }
  const contentsOf = (projectId: string): ProjectContentsResponse => {
    const repos = fake.repos.map((repo) => ({
      id: repo.id,
      name: repo.name,
      label: facts.get(repo.id)?.label ?? repo.name,
      sourceName: repo.sourceName,
      location: repo.location,
      remoteUrl: repo.remoteUrl,
      branch: repo.branch,
      lastCommitAt: repo.lastCommitAt,
      ...countsOf(projectId, fake.items.filter((item) => item.repoId === repo.id)),
    }))
    const folders = [...new Set(fake.items.filter((item) => item.repoId === null).map((item) => item.sourceId))].map((id) => ({
      id,
      label: `폴더 ${id}`,
      location: `C:/sandbox/${id}`,
      ...countsOf(projectId, fake.items.filter((item) => item.repoId === null && item.sourceId === id)),
    }))
    return {
      projectId,
      fresh: {
        files: [...repos, ...folders].reduce((sum, row) => sum + row.fresh, 0),
        repos: repos.filter((row) => row.fresh > 0).length,
        folders: folders.filter((row) => row.fresh > 0).length,
      },
      repos,
      folders,
      truncated: false,
    }
  }
  const note = (request: Request, body: unknown) => {
    const url = new URL(request.url)
    fake.calls.push({ method: request.method, path: url.pathname.replace(/^\/api/, ''), search: url.search, project: request.headers.get('x-project'), body })
  }
  /** 틀의 가짜 서버가 준 답에 칸을 얹는다 */
  const inner = async (request: Request, path: string, params: Record<string, string>) => {
    for (const handler of fake.handlers) {
      const result = await handler.run({ request: request.clone(), requestId: `inner-${path}` })
      if (result?.response !== undefined) return result.response
    }
    throw new Error(`틀의 가짜 서버가 답하지 않았습니다: ${path} ${JSON.stringify(params)}`)
  }

  const handlers: RequestHandler[] = [
    // 폴더로 받기는 없는 주소로 둔다(옛 서버). 쓰는 시험은 folder-fixtures.ts 를 위에 얹는다
    http.get(apiAt('/v1/projects/:id/folder'), () => HttpResponse.json({ message: '없는 주소입니다' }, { status: 404 })),
    // 뜻으로 찾기는 꺼진 채다
    http.get(apiAt('/v1/embedding/coverage'), () => HttpResponse.json({ state: 'off', ready: 0, total: 0, failed: 0 })),
    http.get(apiAt('/v1/projects/:id/contents'), ({ request, params }) => {
      note(request, null)
      return HttpResponse.json(contentsOf(String(params.id)))
    }),
    http.get(apiAt('/v1/drift'), ({ request }) => {
      note(request, null)
      if (found.fail) return HttpResponse.json({ message: '어긋남을 읽지 못했습니다' }, { status: 503 })
      const body: DriftResponse = {
        state: { codeFiles: 3, names: 12, docs: 2, pending: 0, staleGapDays: 90 },
        summary: { docs: 0, findings: 0, high: 0, stale: 0, ignored: 0, sure: 0, unsure: 0, sureDocs: 0, unsureDocs: 0, sureStale: 0, ...found.summary },
        total: found.docs.length,
        docs: found.docs,
      }
      return HttpResponse.json(body)
    }),
    http.get(apiAt('/v1/projects/:id/overview'), async ({ request, params }) => {
      const response = await inner(request, '/overview', { id: String(params.id) })
      if (!response.ok) return response
      const body = (await response.json()) as ProjectOverviewResponse
      const { unsure = 0, unsureDocs = 0 } = found.summary
      return HttpResponse.json({ ...body, drift: { ...body.drift, unsure, unsureDocs }, fresh: contentsOf(String(params.id)).fresh, ...space.over, ...(space.over.docs != null && { docs: { ...space.over.docs, empty: space.over.docs.empty.filter((one) => !notNeeded.has(one.kind)) } }) })
    }),
    http.patch(apiAt('/v1/projects/:id/space'), async ({ request }) => {
      const body = (await request.clone().json()) as UpdateSpaceBody
      note(request, body)
      if (space.failSpace) return HttpResponse.json({ message: '형식을 고치지 못했습니다' }, { status: 503 })
      for (const [kind, off] of Object.entries(body.notNeeded ?? {})) {
        if (off) notNeeded.add(kind)
        else notNeeded.delete(kind)
      }
      return HttpResponse.json({
        type: 'dev',
        typeBy: 'rule',
        suggestDev: false,
        askAll: false,
        kinds: PROJECT_TYPES.dev.kinds.map(({ key, label, required }) => ({ key, label, original: label, required, notNeeded: notNeeded.has(key) })),
      })
    }),
    http.get(apiAt('/v1/projects/:id/missing'), ({ request, params }) => {
      note(request, null)
      const kind = new URL(request.url).searchParams.get('kind') ?? ''
      const list = space.lists[kind]
      if (list === undefined) return HttpResponse.json({ message: '빠진 것을 읽지 못했습니다' }, { status: 503 })
      return HttpResponse.json({ projectId: String(params.id), kind, state: 'ready', total: list.rows?.length ?? 0, rows: [], truncated: false, ...list })
    }),
    http.get(apiAt('/v1/projects/:id/repos'), async ({ request, params }) => {
      const response = await inner(request, '/repos', { id: String(params.id) })
      if (!response.ok) return response
      const body = (await response.json()) as { repos: ProjectRepoRow[] }
      const rows = contentsOf(String(params.id)).repos
      return HttpResponse.json({ ...body, repos: body.repos.map((row) => ({ ...row, label: row.name, vanished: 0, fresh: rows.find((one) => one.id === row.id)?.fresh ?? 0, ...facts.get(row.id) })) })
    }),
    http.get(apiAt('/v1/library/items'), async ({ request }) => {
      const q = new URL(request.url).searchParams.get('q')
      if (q === null) return undefined
      note(request, null)
      const url = new URL(request.url)
      const page = Number(url.searchParams.get('page') ?? '1')
      const size = Number(url.searchParams.get('pageSize') ?? '50')
      const scope = request.headers.get('x-project')
      const matched = fake.items.filter((item) => item.repoId === null && (scope === null || linkedOf(scope).has(item.id)) && nameOf(item).includes(q))
      const rows = matched.slice((page - 1) * size, page * size).map((item) => ({ id: item.id, name: nameOf(item), path: nameOf(item), sourceName: '받은 파일' }))
      return HttpResponse.json({ rows, total: matched.length, all: fake.items.length, page, pageSize: size })
    }),
    http.post(apiAt('/v1/projects/:id/items'), async ({ request, params }) => {
      const body = (await request.clone().json()) as { action: string; only?: 'fresh'; all?: boolean; removedAt?: string; repoId?: string; sourceId?: string; via?: string; runId?: string }
      // 나머지는 틀의 가짜 서버가 답한다.
      if (body.only === undefined && body.all === undefined && body.removedAt === undefined) return undefined
      note(request, body)
      const projectId = String(params.id)
      const linked = linkedOf(projectId)
      const removed = removedOf(projectId)
      fake.links.set(projectId, linked)
      fake.excluded.set(projectId, removed)
      let changed = 0
      if (body.removedAt !== undefined) {
        const back = fake.takes.get(body.removedAt) ?? []
        for (const id of back) if (removed.delete(id)) changed += linked.add(id) ? 1 : 0
        return HttpResponse.json({ projectId, action: body.action, matched: back.length, changed, removedAt: null })
      }
      if (body.all === true) {
        changed = linked.size
        for (const id of linked) removed.add(id)
        linked.clear()
      } else {
        const marks = fake.marks.get(projectId) ?? new Map<string, { via: string; run: string | null }>()
        fake.marks.set(projectId, marks)
        for (const item of fake.items) {
          if (body.repoId !== undefined && item.repoId !== body.repoId) continue
          if (body.sourceId !== undefined && (item.sourceId !== body.sourceId || item.repoId !== null)) continue
          if (!isFresh(projectId, item.id)) continue
          linked.add(item.id)
          removed.delete(item.id)
          marks.set(item.id, { via: body.via ?? 'manual', run: body.runId ?? null })
          changed += 1
        }
      }
      return HttpResponse.json({ projectId, action: body.action, matched: changed, changed, removedAt: null })
    }),
    ...fake.handlers,
  ]
  return { ...fake, handlers, fresh, facts, found, space }
}
