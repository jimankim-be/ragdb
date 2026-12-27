import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import { installProjectHeader, setActiveProject } from '../api/classify'
import { apiAt } from '../test/render'
import {
  BASE_PROJECT,
  INBOX_LIKELY,
  INBOX_SURE,
  NEW_NAME,
  OTHER_PROJECT,
  REPO_API,
  REPO_WEB,
  SOURCE_DOCS,
  fakeStarterServer,
  type FakeLinkBody,
  type FakeOptions,
} from '../test/starter-fixtures'
import { LINK_CHUNK, runBind, runUndo, type BindEvent, type BindInput, type BindRow } from './bind'

/** 묶기와 되돌리기의 요청 차례. 값은 모두 지어낸 것이다 */

const NONE = { repoIds: [], sourceIds: [] }
const RUN = 'run000000001'
const api450: BindRow = { kind: 'repo', id: REPO_API, expected: 450 }
const web12: BindRow = { kind: 'repo', id: REPO_WEB, expected: 12 }
const docs7: BindRow = { kind: 'source', id: SOURCE_DOCS, expected: 7 }

/** 묶기의 입력: 준 칸만 바꾼다 */
const input = (over: Partial<BindInput>): BindInput => ({
  name: NEW_NAME,
  projectId: null,
  rows: [],
  done: NONE,
  runId: RUN,
  scatterIds: [],
  scatterDone: false,
  take: [],
  ...over,
})

function start(options: FakeOptions = {}) {
  const fake = fakeStarterServer(options)
  server.use(...fake.handlers)
  return fake
}

const never = () => false
const bodyOf = (call: { body: unknown }) => call.body as FakeLinkBody

beforeEach(() => {
  installProjectHeader()
})

afterEach(() => {
  setActiveProject(null)
})

describe('runBind', () => {
  it('저장소 하나 450개: 요청 하나로 통째로 잇고, 틀의 뼈대라는 표시와 실행 표시를 남긴다', async () => {
    const fake = start()
    const events: BindEvent[] = []
    const result = await runBind(input({ rows: [api450] }), (event) => events.push(event), never)

    expect(result).toEqual({ ok: true, projectId: 'prj_new1', linked: 450, skipped: [] })
    expect(fake.creates().map((call) => call.body)).toEqual([{ name: NEW_NAME }])
    const posts = fake.itemPosts()
    expect(posts).toHaveLength(1)
    expect(posts[0]?.path).toBe('/v1/projects/prj_new1/items')
    // 본문에는 저장소 id 와 표시뿐이다(자료 id 를 모아 싣지 않는다).
    expect(posts[0]?.body).toEqual({ action: 'link', repoId: REPO_API, via: 'frame', runId: RUN })
    expect(fake.links.get('prj_new1')?.size).toBe(450)
    expect(fake.marks.get('prj_new1')?.get('itm_api_00001')).toEqual({ via: 'frame', run: RUN })

    expect(events.map((event) => event.type)).toEqual(['created', 'link', 'row-done'])
    expect(events.at(-1)).toEqual({ type: 'row-done', row: api450, changed: 450, matched: 450 })
    // 만들기보다 먼저 나간 것은 목록 조회(GET)뿐이다.
    const createAt = fake.calls.findIndex((call) => call.method === 'POST')
    expect(fake.calls.slice(0, createAt).map((call) => `${call.method} ${call.path}`)).toEqual(['GET /v1/projects'])
  })

  it('자료 id 를 모으는 조회(library/items)는 하나도 나가지 않는다 — 4,100개 저장소도 요청 하나다', async () => {
    const fake = start({ apiItems: 4100 })
    const result = await runBind(input({ rows: [{ ...api450, expected: 4100 }, docs7] }), () => {}, never)
    expect(result).toMatchObject({ ok: true, linked: 4107 })
    expect(fake.calls.filter((call) => call.path === '/v1/library/items')).toEqual([])
    expect(fake.itemPosts()).toHaveLength(2)
    expect(fake.links.get('prj_new1')?.size).toBe(4107)
  })

  it('다른 프로젝트를 고른 채 돌려도 통째로 잇는 요청은 기본 프로젝트 범위로 나간다', async () => {
    const fake = start({ otherProject: true })
    setActiveProject(OTHER_PROJECT)
    const result = await runBind(input({ rows: [web12, docs7] }), () => {}, never)
    // 고른 프로젝트(자료 0개)의 범위로 나갔다면 하나도 이어지지 않았을 것이다.
    expect(result).toMatchObject({ ok: true, linked: 19 })
    expect(fake.itemPosts()).toHaveLength(2)
    expect(fake.itemPosts().every((call) => call.project === null)).toBe(true)
  })

  it('폴더 줄은 그 수집 경로의 저장소 밖 자료만 잇는다', async () => {
    const fake = start()
    const result = await runBind(input({ rows: [docs7] }), () => {}, never)
    expect(result).toMatchObject({ ok: true, linked: 7 })
    expect(fake.itemPosts()[0]?.body).toEqual({ action: 'link', sourceId: SOURCE_DOCS, via: 'frame', runId: RUN })
    expect([...(fake.links.get('prj_new1') ?? [])].every((id) => id.startsWith('itm_doc_'))).toBe(true)
  })

  it('뼈대 다음에 흩어진 데서 고른 자료 id 를 잇고, 틀의 흩어진 것이라는 표시를 남긴다', async () => {
    const fake = start({ scattered: true })
    const events: BindEvent[] = []
    const ids = [...INBOX_SURE, ...INBOX_LIKELY]
    const result = await runBind(input({ rows: [web12], scatterIds: ids }), (event) => events.push(event), never)
    expect(result).toEqual({ ok: true, projectId: 'prj_new1', linked: 15, skipped: [] })
    expect(fake.itemPosts().map((call) => call.body)).toEqual([
      { action: 'link', repoId: REPO_WEB, via: 'frame', runId: RUN },
      { action: 'link', itemIds: ids, via: 'scattered', runId: RUN },
    ])
    expect(fake.marks.get('prj_new1')?.get('itm_inbox_00001')).toEqual({ via: 'scattered', run: RUN })
    expect(events.at(-1)).toEqual({ type: 'row-done', row: { kind: 'scattered', id: 'scattered', expected: 3 }, changed: 3, matched: 3 })
  })

  it('흩어진 것이 2,000개를 넘으면 2,000개씩 나눠 보내고, 이미 끝냈으면 보내지 않는다', async () => {
    const fake = start({ docItems: 4100 })
    const ids = fake.items.filter((item) => item.id.startsWith('itm_doc_')).map((item) => item.id)
    const result = await runBind(input({ scatterIds: ids }), () => {}, never)
    expect(result).toMatchObject({ ok: true, linked: 4100 })
    expect(fake.itemPosts().map((call) => bodyOf(call).itemIds?.length)).toEqual([LINK_CHUNK, LINK_CHUNK, 100])
    expect(fake.itemPosts().every((call) => bodyOf(call).via === 'scattered')).toBe(true)

    const before = fake.itemPosts().length
    const again = await runBind(input({ name: null, projectId: 'prj_new1', scatterIds: ids, scatterDone: true }), () => {}, never)
    expect(again).toEqual({ ok: true, projectId: 'prj_new1', linked: 0, skipped: [] })
    expect(fake.itemPosts()).toHaveLength(before)
  })

  it('이미 만든 프로젝트면 만들지 않고, 이미 이은 줄은 건너뛴다', async () => {
    const fake = start({ otherProject: true })
    const result = await runBind(
      input({ name: null, projectId: OTHER_PROJECT, rows: [api450, web12], done: { repoIds: [REPO_API], sourceIds: [] } }),
      () => {},
      never,
    )
    expect(result).toEqual({ ok: true, projectId: OTHER_PROJECT, linked: 12, skipped: [] })
    expect(fake.creates()).toHaveLength(0)
    expect(fake.calls.some((call) => call.path === '/v1/projects')).toBe(false)
    expect(fake.itemPosts().map((call) => bodyOf(call).repoId)).toEqual([REPO_WEB])
  })

  it('둘째 줄의 잇기가 실패하면 거기서 멈추고, 첫 줄까지 한 것을 그대로 알린다', async () => {
    const fake = start({ scattered: true })
    fake.hooks.failLink = (nth) => nth === 2
    const events: BindEvent[] = []
    const result = await runBind(input({ rows: [web12, api450, docs7], scatterIds: INBOX_SURE }), (event) => events.push(event), never)
    expect(result).toMatchObject({ ok: false, at: 'link', projectId: 'prj_new1', linked: 12 })
    expect(result.ok === false && result.row).toEqual(api450)
    expect(events.filter((event) => event.type === 'row-done')).toEqual([{ type: 'row-done', row: web12, changed: 12, matched: 12 }])
    // 뒤의 줄(폴더 · 흩어진 것)은 시작하지 않았다.
    expect(fake.itemPosts()).toHaveLength(2)
  })

  it('같은 이름이 이미 있으면 만들기 요청을 보내지 않고 알린다', async () => {
    const fake = start({ otherProject: true })
    const result = await runBind(input({ name: '반납 안내 개편', rows: [web12] }), () => {}, never)
    expect(result).toMatchObject({ ok: false, at: 'clash', existing: { id: OTHER_PROJECT, items: 0 } })
    expect(fake.writes()).toHaveLength(0)
  })

  it('목록을 받지 못한 채 만들다 409 를 받아도 같은 이름으로 알린다', async () => {
    const fake = start({ otherProject: true })
    let first = true
    server.use(
      http.get(apiAt('/v1/projects'), () => {
        if (!first) return undefined
        first = false
        return HttpResponse.json({ message: '잠시 뒤에 다시 해 주세요' }, { status: 503 })
      }),
    )
    const result = await runBind(input({ name: '반납 안내 개편', rows: [web12] }), () => {}, never)
    expect(result).toMatchObject({ ok: false, at: 'clash', existing: { id: OTHER_PROJECT } })
    expect(fake.creates()).toHaveLength(1)
    expect(fake.itemPosts()).toHaveLength(0)
  })

  it('만들기의 답을 받지 못했어도, 새 목록에 누르기 전에 없던 같은 이름이 있으면 그것으로 이어 간다', async () => {
    const fake = start()
    fake.hooks.failCreate = () => 'lost'
    const events: BindEvent[] = []
    const result = await runBind(input({ rows: [web12] }), (event) => events.push(event), never)
    expect(result).toEqual({ ok: true, projectId: 'prj_new1', linked: 12, skipped: [] })
    expect(events[0]).toEqual({ type: 'created', projectId: 'prj_new1' })
    expect(fake.creates()).toHaveLength(1)
  })

  it('서버가 만들기를 거절하면(4xx) 바뀐 것이 없다고 알린다', async () => {
    const fake = start()
    fake.hooks.failCreate = () => 'reject'
    const result = await runBind(input({ rows: [web12] }), () => {}, never)
    expect(result).toMatchObject({ ok: false, at: 'create', certain: true, projectId: null })
    expect(fake.itemPosts()).toHaveLength(0)
    expect(fake.projects.some((row) => row.name === NEW_NAME)).toBe(false)
  })

  it('멈추라는 말을 들으면 다음 요청을 보내지 않는다', async () => {
    const fake = start()
    let stop = false
    const result = await runBind(
      input({ rows: [api450, web12] }),
      (event) => {
        // 첫 줄을 이은 뒤에 멈춘다.
        if (event.type === 'row-done') stop = true
      },
      () => stop,
    )
    expect(result).toMatchObject({ ok: false, at: 'stopped', projectId: 'prj_new1', linked: 450 })
    expect(fake.itemPosts()).toHaveLength(1)
  })

  it('흩어진 줄의 묶음 사이에 멈추면 이미 이은 묶음의 수도 한 데까지에 세고, 이어 하면 전부 다시 보내도 합이 맞는다', async () => {
    const fake = start({ docItems: 4100 })
    const ids = fake.items.filter((item) => item.id.startsWith('itm_doc_')).map((item) => item.id)
    let stop = false
    // 첫 묶음(2,000개)의 잇기 요청이 서버에 닿은 때 멈추라고 한다.
    fake.hooks.failLink = (nth) => {
      if (nth === 1) stop = true
      return false
    }
    const first = await runBind(input({ scatterIds: ids }), () => {}, () => stop)
    expect(first).toMatchObject({ ok: false, at: 'stopped', projectId: 'prj_new1', linked: 2000 })
    expect(fake.links.get('prj_new1')?.size).toBe(2000)

    fake.hooks.failLink = () => false
    const second = await runBind(input({ name: null, projectId: 'prj_new1', scatterIds: ids }), () => {}, never)
    expect(second).toMatchObject({ ok: true, linked: 2100 })
    expect((first.linked as number) + (second.linked as number)).toBe(fake.links.get('prj_new1')?.size)
    expect(fake.links.get('prj_new1')?.size).toBe(4100)
  })

  it('두 번 돌려도 서버는 한 번만 센다(다시 보내도 안전하다)', async () => {
    const fake = start()
    await runBind(input({ rows: [web12] }), () => {}, never)
    const again = await runBind(input({ name: null, projectId: 'prj_new1', rows: [web12] }), () => {}, never)
    expect(again).toEqual({ ok: true, projectId: 'prj_new1', linked: 0, skipped: [] })
    expect(fake.links.get('prj_new1')?.size).toBe(12)
  })
})

describe('runUndo', () => {
  it('실행 표시가 있으면 요청 하나로 그 실행이 이은 것만 뺀다 — 전부터 이어져 있던 것은 남고, 프로젝트는 지우지 않는다', async () => {
    const fake = start({ scattered: true, otherProject: true })
    // 이 틀을 쓰기 전에 다른 길로 이어져 있던 자료 둘.
    fake.links.set(OTHER_PROJECT, new Set(['itm_web_00001', 'itm_inbox_00005']))
    await runBind(input({ name: null, projectId: OTHER_PROJECT, rows: [web12, docs7], scatterIds: INBOX_SURE }), () => {}, never)
    expect(fake.links.get(OTHER_PROJECT)?.size).toBe(2 + 11 + 7 + 2)
    fake.calls.length = 0

    const seen: number[] = []
    const result = await runUndo({ projectId: OTHER_PROJECT, run: RUN, rows: [web12, docs7] }, (n) => seen.push(n), never)
    expect(result).toEqual({ ok: true, unlinked: 20 })
    expect(seen).toEqual([20])
    expect(fake.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST /v1/projects/${OTHER_PROJECT}/items`])
    expect(fake.itemPosts()[0]?.body).toEqual({ action: 'unlink', runId: RUN })
    expect([...(fake.links.get(OTHER_PROJECT) ?? [])].sort()).toEqual(['itm_inbox_00005', 'itm_web_00001'])
    expect(fake.calls.some((call) => call.method === 'DELETE')).toBe(false)
    expect(fake.projects.some((row) => row.id === OTHER_PROJECT)).toBe(true)
    // 기본 프로젝트의 자료는 그대로다.
    expect(fake.projects.find((row) => row.id === BASE_PROJECT)).toBeDefined()
    expect(fake.items).toHaveLength(450 + 12 + 7 + 5)
  })

  it('실행 표시가 없는 옛 끝낸 줄은 저장소 · 폴더째 뺀다(줄마다 요청 하나)', async () => {
    const fake = start()
    await runBind(input({ rows: [api450, docs7] }), () => {}, never)
    fake.calls.length = 0

    const seen: number[] = []
    const result = await runUndo({ projectId: 'prj_new1', run: null, rows: [api450, docs7] }, (n) => seen.push(n), never)
    expect(result).toEqual({ ok: true, unlinked: 457 })
    expect(seen).toEqual([450, 457])
    expect(fake.itemPosts().map((call) => call.body)).toEqual([
      { action: 'unlink', repoId: REPO_API },
      { action: 'unlink', sourceId: SOURCE_DOCS },
    ])
    expect(fake.calls.filter((call) => call.path === '/v1/library/items')).toEqual([])
    expect(fake.links.get('prj_new1')?.size).toBe(0)
    expect(fake.projects.some((row) => row.id === 'prj_new1')).toBe(true)
  })

  it('빼다 실패하면 한 데까지를 알린다', async () => {
    const fake = start()
    await runBind(input({ rows: [web12, docs7] }), () => {}, never)
    fake.hooks.failLink = (_nth, body) => body.action === 'unlink' && body.sourceId === SOURCE_DOCS
    const result = await runUndo({ projectId: 'prj_new1', run: null, rows: [web12, docs7] }, () => {}, never)
    expect(result).toMatchObject({ ok: false, unlinked: 12, stopped: false })
    expect(fake.links.get('prj_new1')?.size).toBe(7)
  })
})

describe('받을 저장소', () => {
  it('이은 다음에 5개씩 나눠 받기를 시작하고, 시작하지 못한 것은 까닭과 함께 돌려준다', async () => {
    const fake = start({ survey: Array.from({ length: 11 }, (_, index) => `loan-old-${index + 1}`) })
    fake.hooks.skipReceive = (name) => (name === 'loan-old-2' ? '폴더를 찾지 못했습니다' : null)
    const take = fake.surveyRepos.map(({ surveyId, seq }) => ({ surveyId, seq }))
    const result = await runBind(input({ rows: [web12], take }), () => {}, never)
    expect(result).toMatchObject({ ok: true, linked: 12, skipped: [{ label: 'loan-old-2', message: '폴더를 찾지 못했습니다' }] })
    const calls = fake.writes()
    expect(calls.map((call) => call.path.split('/').at(-1))).toEqual(['projects', 'items', 'receive', 'receive', 'receive'])
    expect(calls.slice(2).map((call) => (call.body as { runId: string; repos: unknown[] }).repos.length)).toEqual([5, 5, 1])
    expect((calls[2]!.body as { runId: string }).runId).toBe(RUN)
  })
})
