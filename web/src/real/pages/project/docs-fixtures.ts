import { http, HttpResponse, type RequestHandler } from 'msw'
import type { NearDocs } from '../../api/embedding-more'
import type { LlmPlan, LlmRunResult, LlmStatus } from '../../api/llm'
import {
  DOC_LIMITS,
  PROJECT_TYPES,
  type DocAutoRow,
  type DocClue,
  type DocGroup,
  type DocKindKey,
  type DocKindValue,
  type DocRow,
  type DocsResponse,
  type DocsSpace,
  type UpdateSpaceBody,
} from '../../api/project-docs'
import type { ProjectOverviewResponse } from '../../api/projects'
import { apiAt } from '../../test/render'
import type { FakeOptions } from '../../test/starter-fixtures'
import { fakeProjectServer } from './project-fixtures'

/**
 * 문서 탭 시험의 가짜 서버. 계약(api/project-docs.ts)대로 답하고, 답을 받으면 수와 묶음이 함께 달라진다.
 * 값은 모두 지어낸 것이다(도서관 대출 업무).
 */

export interface FakeDoc {
  id: string
  name: string
  folder?: string
  repo?: string | null
  /** 저장소에 들지 않은 문서의 수집 경로 이름 */
  source?: string
  kind?: DocKindValue | null
  by?: 'rule' | 'member'
  clue?: DocClue
  /** 든 묶음의 key. 없으면 단서 없음 */
  group?: string
  title?: string | null
  sections?: number | null
  changedAt?: string | null
  vanished?: boolean
  stale?: DocRow['stale']
  auto?: DocAutoRow['state']
}

type GroupBase = Omit<DocGroup, 'count' | 'itemIds' | 'samples'>

const group = (key: string, over: Partial<GroupBase>): GroupBase => ({ key, source: 'clue', kind: null, clue: null, confidence: 'likely', words: [], place: null, ...over })

/** 묶음에 답할 문서와 이미 나뉜 문서를 섞은 본보기 */
export function sampleDocs(): { docs: FakeDoc[]; groups: GroupBase[] } {
  return {
    docs: [
      { id: 'd_spec', name: 'openapi.yaml', repo: 'loan-api', kind: 'api', by: 'rule', clue: 'spec-openapi', auto: 'kept', sections: null },
      { id: 'd_adr', name: '0001-대출-기한.md', repo: 'loan-api', folder: 'docs/adr', kind: 'design', by: 'rule', clue: 'folder-design', auto: 'kept', sections: 4 },
      { id: 'd_renew', name: '연장-흐름.md', repo: 'loan-api', folder: 'docs', kind: 'flow', by: 'member', clue: 'pick', sections: 9, changedAt: '2026-12-18T03:00:00.000Z', stale: { open: 2, days: 120 } },
      { id: 'd_f1', name: '대출-흐름.md', repo: 'loan-api', folder: 'docs', group: 'name:flow', title: '대출 흐름' },
      { id: 'd_f2', name: '반납-절차.md', repo: 'loan-api', folder: 'docs', group: 'name:flow', title: '반납 절차' },
      { id: 'd_f3', name: '예약-절차.docx', repo: null, source: '대출 자료', folder: '대출 개편', group: 'name:flow' },
      { id: 'd_t1', name: '낱말집.md', repo: 'loan-api', folder: 'docs', group: 'shape:terms' },
      { id: 'd_o1', name: '메모 1.md', repo: 'loan-web', folder: 'old', group: 'folder:ab12' },
      { id: 'd_o2', name: '메모 2.md', repo: 'loan-web', folder: 'old', group: 'folder:ab12' },
      { id: 'd_x1', name: '정리.docx', repo: null, source: '대출 자료', folder: '' },
      { id: 'd_lic', name: 'LICENSE', repo: 'loan-api', kind: 'other' },
    ],
    groups: [
      group('name:flow', { kind: 'flow', clue: 'name', words: ['흐름', '절차'] }),
      group('shape:terms', { kind: 'terms', clue: 'shape-terms' }),
      group('folder:ab12', { source: 'folder', confidence: 'ask', place: { repo: 'loan-web', source: null, folder: 'old' } }),
    ],
  }
}

export function fakeDocsServer(options: FakeOptions = {}, sample = sampleDocs()) {
  const fake = fakeProjectServer({ apiItems: 20, ...options })
  const docs = sample.docs
  const state = {
    docs,
    groups: sample.groups,
    space: { type: 'dev' as DocsSpace['type'], typeBy: 'rule' as DocsSpace['typeBy'], suggestDev: false, askAll: false, names: {} as Partial<Record<DocKindKey, string>>, notNeeded: {} as Partial<Record<DocKindKey, boolean>> },
    over: {} as Partial<DocsResponse>,
    /** 가까운 문서로 짐작한 것. 이미 갈래를 정한 문서는 빼고 답한다. null 이면 옛 서버(404) */
    near: { state: 'off', groups: [] } as NearDocs | null,
    /** 이 요청이면 실패로 답한다 */
    fail: (() => null) as (path: string, body: unknown) => { status: number; message: string } | null,
    llm: { connected: false, active: 'anthropic' as LlmStatus['active'], standing: false, answer: (() => null) as (subject: string) => Partial<LlmRunResult> | null },
  }
  const changes = new Map<string, { id: string; before: FakeDoc }[]>()
  let seq = 0

  const spaceOf = (): DocsSpace => ({
    type: state.space.type,
    typeBy: state.space.typeBy,
    suggestDev: state.space.suggestDev,
    askAll: state.space.askAll,
    kinds: PROJECT_TYPES[state.space.type].kinds.map((one) => ({ key: one.key, original: one.label, label: state.space.names[one.key] ?? one.label, required: one.required, notNeeded: state.space.notNeeded[one.key] ?? false })),
  })
  const undecided = () => state.docs.filter((doc) => (doc.kind ?? null) === null)
  const groupsOf = (): DocGroup[] =>
    state.groups.flatMap((one) => {
      const inside = undecided().filter((doc) => doc.group === one.key)
      return inside.length === 0 ? [] : [{ ...one, count: inside.length, itemIds: inside.slice(0, DOC_LIMITS.items).map((doc) => doc.id), samples: inside.slice(0, 3).map((doc) => doc.name) }]
    })
  const isRest = (doc: FakeDoc) => doc.group === undefined || state.groups.find((one) => one.key === doc.group)?.source === 'folder'
  const summary = (projectId: string): DocsResponse => {
    const auto = state.docs.filter((doc) => doc.auto !== undefined)
    const rest = undecided().filter(isRest)
    return {
      projectId,
      space: spaceOf(),
      total: state.docs.length,
      none: undecided().length,
      other: state.docs.filter((doc) => doc.kind === 'other').length,
      reading: 0,
      stalled: false,
      dating: false,
      kinds: spaceOf().kinds.map((one) => ({ key: one.key, count: state.docs.filter((doc) => doc.kind === one.key).length })),
      groups: groupsOf(),
      rest: { count: rest.length, askable: rest.length, subjects: rest.length === 0 ? [] : [{ subject: `sub/1-${rest.length}`, items: rest.length }] },
      auto: { count: auto.filter((doc) => doc.auto === 'kept').length, undone: auto.filter((doc) => doc.auto === 'undone').length, lastAt: auto.length === 0 ? null : '2026-12-27T01:00:00.000Z' },
      ...state.over,
    }
  }
  const rowOf = (doc: FakeDoc): DocRow => ({
    itemId: doc.id,
    fileName: doc.name,
    place: { repo: doc.repo ?? null, source: doc.source ?? null, folder: doc.folder ?? '' },
    title: doc.title ?? null,
    kind: doc.kind ?? null,
    by: doc.by ?? null,
    clue: doc.clue ?? null,
    suggestion: null,
    sections: doc.sections ?? null,
    changedAt: doc.changedAt ?? null,
    vanished: doc.vanished ?? false,
    stale: doc.stale ?? null,
  })
  const change = (ids: readonly string[], edit: (doc: FakeDoc) => Partial<FakeDoc>) => {
    const before: { id: string; before: FakeDoc }[] = []
    state.docs = state.docs.map((doc) => {
      if (!ids.includes(doc.id)) return doc
      before.push({ id: doc.id, before: doc })
      return { ...doc, ...edit(doc) }
    })
    if (before.length === 0) return { changeId: null, changed: 0 }
    seq += 1
    changes.set(`chg_${seq}`, before)
    return { changeId: `chg_${seq}`, changed: before.length }
  }

  /** 요청을 적고, 실패하기로 한 것이면 실패로 답한다 */
  const take = async (request: Request): Promise<{ body: Record<string, unknown>; search: URLSearchParams; failed: Response | null }> => {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api/, '')
    const body = request.method === 'GET' ? {} : ((await request.json()) as Record<string, unknown>)
    fake.calls.push({ method: request.method, path, search: url.search, project: request.headers.get('x-project'), body: request.method === 'GET' ? null : body })
    const failed = state.fail(`${path}${url.search}`, body)
    return { body, search: url.searchParams, failed: failed === null ? null : HttpResponse.json({ message: failed.message }, { status: failed.status }) }
  }
  const at = (tail: string) => apiAt(`/v1/projects/:id${tail}`)

  const handlers: RequestHandler[] = [
    http.get(at('/docs'), async ({ request, params }) => (await take(request)).failed ?? HttpResponse.json(summary(String(params.id)))),
    http.get(at('/docs/near'), async ({ request }) => {
      const { failed } = await take(request)
      if (failed !== null) return failed
      if (state.near === null) return HttpResponse.json({ message: '없는 주소입니다.' }, { status: 404 })
      const open = new Set(undecided().map((doc) => doc.id))
      const groups = state.near.groups.flatMap((one) => {
        const itemIds = one.itemIds.filter((id) => open.has(id))
        return itemIds.length === 0 ? [] : [{ ...one, itemIds, count: itemIds.length }]
      })
      return HttpResponse.json({ state: state.near.state, groups })
    }),
    http.get(at('/docs/list'), async ({ request }) => {
      const { search, failed } = await take(request)
      if (failed !== null) return failed
      const kind = search.get('kind')
      const [key, q] = [search.get('group'), search.get('q')]
      const found = state.docs.filter(
        (doc) => (kind === 'all' || (kind === 'none' ? (doc.kind ?? null) === null : doc.kind === kind)) && (key === null || doc.group === key || (state.near?.groups.find((one) => one.key === key)?.itemIds.includes(doc.id) ?? false)) && (q === null || doc.name.includes(q)),
      )
      const offset = Number(search.get('offset') ?? '0')
      return HttpResponse.json({ total: found.length, rows: found.slice(offset, offset + Number(search.get('limit') ?? '50')).map(rowOf) })
    }),
    http.get(at('/docs/auto'), async ({ request }) => {
      const { search, failed } = await take(request)
      if (failed !== null) return failed
      const found = state.docs.filter((doc) => doc.auto !== undefined)
      const offset = Number(search.get('offset') ?? '0')
      const rows = found.slice(offset, offset + Number(search.get('limit') ?? '50')).map((doc) => ({
        itemId: doc.id,
        fileName: doc.name,
        place: rowOf(doc).place,
        kind: doc.clue === 'spec-openapi' ? 'api' : 'design',
        clue: doc.clue,
        at: '2026-12-27T01:00:00.000Z',
        state: doc.auto,
        now: doc.kind ?? null,
      }))
      return HttpResponse.json({ total: found.length, count: found.filter((doc) => doc.auto === 'kept').length, undone: found.filter((doc) => doc.auto === 'undone').length, rows })
    }),
    http.post(at('/docs/kind'), async ({ request }) => {
      const { body, failed } = await take(request)
      return failed ?? HttpResponse.json(change(body.itemIds as string[], () => ({ kind: body.kind as DocKindValue | null, by: 'member' })))
    }),
    http.post(at('/docs/refuse'), async ({ request }) => {
      const { body, failed } = await take(request)
      return failed ?? HttpResponse.json(change(body.itemIds as string[], () => ({ group: undefined })))
    }),
    http.post(at('/docs/undo'), async ({ request }) => {
      const { body, failed } = await take(request)
      if (failed !== null) return failed
      const before = changes.get(String(body.changeId)) ?? []
      state.docs = state.docs.map((doc) => before.find((one) => one.id === doc.id)?.before ?? doc)
      return HttpResponse.json({ changed: before.length })
    }),
    http.post(at('/docs/auto'), async ({ request }) => {
      const { body, failed } = await take(request)
      if (failed !== null) return failed
      const from = body.action === 'undo' ? 'kept' : 'undone'
      if (body.askAll === true) state.space.askAll = true
      const ids = state.docs.filter((doc) => doc.auto === from && ((body.itemIds as string[] | undefined)?.includes(doc.id) ?? true)).map((doc) => doc.id)
      return HttpResponse.json(change(ids, (doc) => (from === 'kept' ? { auto: 'undone', kind: null } : { auto: 'kept', kind: doc.clue === 'spec-openapi' ? 'api' : 'design' })))
    }),
    http.post(at('/docs/sync'), async ({ request }) => {
      const { failed } = await take(request)
      if (failed !== null) return failed
      state.over = { ...state.over, stalled: false }
      return HttpResponse.json({ started: true, reading: state.over.reading ?? 0 })
    }),
    http.patch(at('/space'), async ({ request }) => {
      const { body, failed } = await take(request)
      if (failed !== null) return failed
      const { type, askAll, names, notNeeded } = body as UpdateSpaceBody
      if (type !== undefined) Object.assign(state.space, { type, typeBy: 'member', suggestDev: false })
      if (askAll !== undefined) state.space.askAll = askAll
      for (const [key, name] of Object.entries(names ?? {})) state.space.names[key as DocKindKey] = name ?? undefined
      Object.assign(state.space.notNeeded, notNeeded)
      return HttpResponse.json(spaceOf())
    }),
    http.get(apiAt('/v1/llm'), () => HttpResponse.json({ connected: state.llm.connected, active: state.llm.connected ? state.llm.active : null, providers: [], keyFile: '', kinds: [], usage: { calls: 0, inputTokens: 0, outputTokens: 0 } } satisfies LlmStatus)),
    http.post(apiAt('/v1/llm/plan'), async ({ request }) => {
      const { body, failed } = await take(request)
      if (failed !== null) return failed
      const subjects = body.subjects as string[]
      const names = undecided().filter(isRest).map((doc) => doc.name)
      const { rest } = summary('')
      const lines = subjects.map((subject) => ({ subject, title: '문서의 갈래', chars: 100, estTokens: 50, items: rest.subjects.find((one) => one.subject === subject)?.items ?? 0, note: null, parts: names }))
      const plan: LlmPlan = {
        kind: 'doc-kind',
        label: '문서의 갈래 제안',
        sends: '문서의 파일 이름과 첫 제목(글은 보내지 않음), 갈래 이름',
        provider: 'anthropic',
        providerLabel: 'Anthropic (Claude)',
        host: 'api.anthropic.example',
        model: 'claude-opus-5-6',
        count: lines.length,
        items: lines.reduce((sum, line) => sum + line.items, 0),
        chars: 100 * lines.length,
        estTokens: 50 * lines.length,
        standing: state.llm.standing,
        lines,
        skipped: [],
      }
      return HttpResponse.json(plan)
    }),
    http.post(apiAt('/v1/llm/run'), async ({ request }) => {
      const { body, failed } = await take(request)
      if (failed !== null) return failed
      const answer = state.llm.answer((body.subjects as string[])[0] ?? '')
      return HttpResponse.json({ results: [], failed: [], skipped: [], inputTokens: 0, outputTokens: 0, ...answer } satisfies LlmRunResult)
    }),
    http.get(at('/overview'), async ({ request, params }) => {
      // 머리의 수를 이 서버의 문서 수에 맞춘다.
      for (const handler of fake.handlers) {
        const result = await handler.run({ request: request.clone(), requestId: 'docs-overview' })
        if (result?.response === undefined) continue
        if (!result.response.ok) return result.response
        const body = (await result.response.json()) as ProjectOverviewResponse
        return HttpResponse.json({ ...body, projectId: String(params.id), counts: { ...body.counts, docs: state.docs.length } })
      }
      return undefined
    }),
    ...fake.handlers,
  ]
  return { ...fake, handlers, state }
}
