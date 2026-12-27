import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DRAFT_KEEP_MS,
  PROJECT_NO_STORAGE_KEY,
  forgetLinkedInDraft,
  readProjectNo,
  saveProjectNo,
  MADE_KEEP_MS,
  STARTER_STORAGE_KEY,
  clearDraft,
  finishDraft,
  forgetDone,
  markUndone,
  parseStarter,
  readStarter,
  STARTER_MAX_BUNDLES,
  STARTER_MAX_PICKED,
  newRunId,
  resetStarterForTest,
  reviveDone,
  saveDraft,
  scatterIds,
  setAsideDraft,
  type StarterDone,
  type StarterDraft,
} from './memory'
import { reconcileScatter, toggleItem, toggleNo, toggleYes } from './scatter'

/** 틀 '프로젝트 만들기'의 기억. 값은 모두 지어낸 것이다 */

const draft = (over: Partial<StarterDraft> = {}): StarterDraft => ({
  at: Date.now(),
  step: 'frame',
  name: '대출 API 개편',
  type: null,
  tried: false,
  projectId: null,
  repoIds: ['rep_loanapi'],
  sourceIds: [],
  done: { repoIds: [], sourceIds: [] },
  linked: 0,
  run: null,
  scatter: null,
  scatterDone: false,
  scattered: 0,
  scatterLinked: 0,
  take: [],
  takeSent: false,
  touched: false,
  ...over,
})

const KEY_A = 'b_00000000000000a1'
const KEY_B = 'b_00000000000000b2'
const KEY_C = 'b_00000000000000c3'

const doneRow = (over: Partial<StarterDone> = {}): StarterDone => ({
  at: Date.now(),
  projectId: 'prj_new1',
  repoIds: ['rep_loanapi'],
  sourceIds: [],
  linked: 450,
  expected: 450,
  undoneAt: null,
  unlinked: 0,
  run: null,
  scattered: 0,
  scatterLinked: 0,
  take: [],
  takeSkipped: 0,
  ...over,
})

const stored = () => window.localStorage.getItem(STARTER_STORAGE_KEY)
const put = (value: unknown) => window.localStorage.setItem(STARTER_STORAGE_KEY, JSON.stringify(value))

afterEach(() => {
  vi.useRealTimers()
  resetStarterForTest()
})

describe('시작하기의 기억 — 읽기', () => {
  it('꼴이 어긋난 글은 전체를 버린다', () => {
    const good = { v: 1, draft: draft(), done: [doneRow()] }
    expect(parseStarter(JSON.stringify(good))).not.toBeNull()
    const bad: unknown[] = [
      { ...good, v: 2 },
      { ...good, draft: draft({ repoIds: ['C:\\sandbox\\work'] }) },
      { ...good, draft: draft({ repoIds: ['work/loan-api'] }) },
      { ...good, draft: draft({ sourceIds: ['대출 문서'] }) },
      { ...good, draft: draft({ repoIds: ['rep a'] }) },
      { ...good, draft: draft({ name: '가'.repeat(81) }) },
      { ...good, draft: draft({ name: '' }) },
      { ...good, draft: draft({ linked: -1 }) },
      { ...good, draft: draft({ linked: 1.5 }) },
      { ...good, draft: draft({ step: 'gather' as never }) },
      { ...good, draft: draft({ projectId: 'prj_new1' }) }, // 만든 뒤에 이름이 남아 있다
      { ...good, done: Array.from({ length: 6 }, (_, index) => doneRow({ projectId: `prj_new${index}` })) },
      { ...good, done: [doneRow(), doneRow()] },
      { ...good, done: [doneRow({ expected: -3 })] },
      { ...good, done: [doneRow({ projectId: '../x' })] },
      // 걸음 3과 함께 생긴 칸: 있는데 꼴이 어긋나면 역시 전체를 버린다.
      { ...good, draft: draft({ run: 'RUN000000001' }) },
      { ...good, draft: draft({ run: 'short' }) },
      { ...good, draft: draft({ scatterDone: 'yes' as never }) },
      { ...good, draft: draft({ scattered: -1 }) },
      { ...good, draft: draft({ scatter: { picks: [{ key: 'loan-api', ids: ['itm_a'] }], no: [], seen: [] } }) },
      { ...good, draft: draft({ scatter: { picks: [{ key: KEY_A, ids: ['받은 파일/회의록.md'] }], no: [], seen: [] } }) },
      { ...good, draft: draft({ scatter: { picks: [{ key: KEY_A, ids: [] }], no: [], seen: [] } }) },
      { ...good, draft: draft({ scatter: { picks: [{ key: KEY_A, ids: ['itm_a'] }, { key: KEY_A, ids: ['itm_b'] }], no: [], seen: [] } }) },
      // 같은 자료가 두 묶음에 들어 있다.
      { ...good, draft: draft({ scatter: { picks: [{ key: KEY_A, ids: ['itm_a'] }, { key: KEY_B, ids: ['itm_a'] }], no: [], seen: [] } }) },
      { ...good, draft: draft({ scatter: { picks: [], no: ['대출개편'], seen: [] } }) },
      { ...good, draft: draft({ scatter: { picks: [], no: [], seen: Array.from({ length: STARTER_MAX_BUNDLES + 1 }, (_, i) => `b_${String(i).padStart(16, '0')}`) } }) },
      {
        ...good,
        draft: draft({ scatter: { picks: [{ key: KEY_A, ids: Array.from({ length: STARTER_MAX_PICKED + 1 }, (_, i) => `itm_${i}`) }], no: [], seen: [] } }),
      },
      { ...good, done: [doneRow({ run: 'not a run id' })] },
      { ...good, done: [doneRow({ scatterLinked: 1.5 })] },
    ]
    for (const one of bad) expect(parseStarter(JSON.stringify(one))).toBeNull()
    expect(parseStarter('{')).toBeNull()
    expect(parseStarter(null)).toBeNull()

    put(bad[1])
    expect(readStarter()).toEqual({ v: 1, draft: null, done: [] })
  })

  it('걸음 3이 생기기 전에 적힌 기억(새 칸이 하나도 없는 v:1)이 그대로 읽힌다 — 초안도, 되돌리기 길인 끝낸 줄도 버리지 않는다', () => {
    const now = Date.now()
    const old = {
      v: 1,
      draft: { at: now, step: 'bind', name: null, tried: true, projectId: 'prj_new2', repoIds: ['rep_loanapi', 'rep_loanweb'], sourceIds: [], done: { repoIds: ['rep_loanapi'], sourceIds: [] }, linked: 450 },
      done: [{ at: now, projectId: 'prj_new1', repoIds: ['rep_loanapi'], sourceIds: ['src_loandocs'], linked: 457, expected: 457, undoneAt: null, unlinked: 0 }],
    }
    put(old)
    const memory = readStarter()
    expect(memory.draft).toMatchObject({ step: 'bind', projectId: 'prj_new2', done: { repoIds: ['rep_loanapi'] }, linked: 450 })
    expect(memory.draft).toMatchObject({ run: null, scatter: null, scatterDone: false, scattered: 0, scatterLinked: 0 })
    expect(memory.done[0]).toMatchObject({ projectId: 'prj_new1', linked: 457, expected: 457, run: null, scattered: 0, scatterLinked: 0 })
    // 읽은 것을 다시 적어도 그대로 읽힌다.
    saveDraft({ step: 'scatter' })
    expect(readStarter().draft).toMatchObject({ step: 'scatter', projectId: 'prj_new2', linked: 450 })
    expect(readStarter().done).toHaveLength(1)
  })

  it("걸음 'scatter' 와 새 칸을 받는다", () => {
    const scatter = { picks: [{ key: KEY_A, ids: ['itm_inbox_00001', 'itm_inbox_00002'] }], no: [KEY_B], seen: [KEY_A, KEY_B, KEY_C] }
    const parsed = parseStarter(JSON.stringify({ v: 1, draft: draft({ step: 'scatter', run: 'abc123def456', scatter, scatterDone: true, scattered: 2, scatterLinked: 1 }), done: [doneRow({ run: 'abc123def456', scattered: 2, scatterLinked: 2 })] }))
    expect(parsed?.draft).toMatchObject({ step: 'scatter', run: 'abc123def456', scatter, scatterDone: true, scattered: 2, scatterLinked: 1 })
    expect(parsed?.done[0]).toMatchObject({ run: 'abc123def456', scattered: 2, scatterLinked: 2 })
  })

  it('만들기 전 초안은 7일 뒤 사라지고, 만든 뒤 초안과 끝낸 줄은 30일까지 남는다', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    put({ v: 1, draft: draft(), done: [doneRow()] })
    expect(readStarter().draft).not.toBeNull()
    vi.setSystemTime(Date.now() + DRAFT_KEEP_MS + 1000)
    expect(readStarter().draft).toBeNull()
    expect(readStarter().done).toHaveLength(1)
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z').getTime() + MADE_KEEP_MS + 1000)
    expect(readStarter().done).toHaveLength(0)

    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    put({ v: 1, draft: draft({ projectId: 'prj_new1', name: null }), done: [] })
    vi.setSystemTime(Date.now() + DRAFT_KEEP_MS + 1000)
    expect(readStarter().draft?.projectId).toBe('prj_new1')
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z').getTime() + MADE_KEEP_MS + 1000)
    expect(readStarter().draft).toBeNull()
  })

  it('형식이 없던 옛 초안은 알아서로 읽고, 모르는 형식은 버린다. 만든 뒤에는 적어 두지 않는다', () => {
    const { type: _type, ...old } = draft()
    expect(parseStarter(JSON.stringify({ v: 1, draft: old, done: [] }))?.draft?.type).toBeNull()
    expect(parseStarter(JSON.stringify({ v: 1, draft: draft({ type: 'dev' }), done: [] }))?.draft?.type).toBe('dev')
    expect(parseStarter(JSON.stringify({ v: 1, draft: { ...draft(), type: 'sales' }, done: [] }))).toBeNull()
    saveDraft({ name: '대출 API 개편', type: 'dev' })
    saveDraft({ projectId: 'prj_new1' })
    expect(readStarter().draft?.type).toBeNull()
  })

  it('같은 글이면 같은 객체를 돌려준다', () => {
    saveDraft({ step: 'frame', name: '대출 API 개편' })
    expect(readStarter()).toBe(readStarter())
  })
})

describe('시작하기의 기억 — 쓰기', () => {
  it('프로젝트를 만들면 이름을 지우고 id 만 남긴다', () => {
    saveDraft({ step: 'frame', name: '  대출 API 개편  ' })
    expect(readStarter().draft?.name).toBe('대출 API 개편')
    expect(stored()).toContain('대출 API 개편')

    saveDraft({ projectId: 'prj_new1' })
    expect(readStarter().draft).toMatchObject({ projectId: 'prj_new1', name: null })
    expect(stored()).not.toContain('대출 API 개편')
  })

  it('저장된 글에는 id 와 수만 있다 — 경로나 파일 이름처럼 보이는 값이 없다', () => {
    saveDraft({ step: 'bind', name: '대출 API 개편', repoIds: ['rep_loanapi', 'rep_loanweb'], sourceIds: ['src_loandocs'] })
    // 걸음 3에서 고른 것: 묶음 열쇠와 자료 id 만. 묶기를 누르면 실행 표시가 생긴다.
    saveDraft({ scatter: { picks: [{ key: KEY_A, ids: ['itm_inbox_00001'] }], no: [KEY_B], seen: [KEY_A, KEY_B] }, run: 'abc123def456' })
    const texts = (raw: string) => {
      const strings: string[] = []
      JSON.stringify(JSON.parse(raw), (_key, value: unknown) => {
        if (typeof value === 'string') strings.push(value)
        return value
      })
      return strings.sort()
    }
    const mid = stored() ?? ''
    expect(mid).not.toMatch(/[\\/]/)
    // 글자 값은 프로젝트 이름(만들기 전까지만) · 걸음 · 저장소 id · 수집 경로 id · 묶음 열쇠 · 자료 id · 실행 표시뿐이다.
    expect(texts(mid)).toEqual(
      ['abc123def456', KEY_A, KEY_A, KEY_B, KEY_B, 'bind', 'itm_inbox_00001', 'rep_loanapi', 'rep_loanweb', 'src_loandocs', '대출 API 개편'].sort(),
    )

    saveDraft({ projectId: 'prj_new1', done: { repoIds: ['rep_loanapi'], sourceIds: [] }, linked: 450, scatterDone: true, scattered: 1, scatterLinked: 1 })
    finishDraft(469)
    const raw = stored() ?? ''
    expect(raw).not.toMatch(/[\\/.]/)
    // 끝낸 줄에는 이름도, 자료 id 도, 묶음 열쇠도 남지 않는다.
    expect(texts(raw)).toEqual(['abc123def456', 'prj_new1', 'rep_loanapi'])
  })

  it('걸음 3의 답은 꼴에 맞는 열쇠와 id 만 적고, 같은 id 는 먼저 나온 묶음에만 두고, 윗선에서 자른다', () => {
    saveDraft({
      step: 'scatter',
      name: '대출 API 개편',
      scatter: {
        picks: [
          { key: KEY_A, ids: ['itm_a', 'itm_a', '받은 파일/회의록.md', 'itm_b'] },
          { key: '대출개편', ids: ['itm_c'] },
          { key: KEY_B, ids: ['itm_a'] },
          { key: KEY_C, ids: Array.from({ length: STARTER_MAX_PICKED }, (_, i) => `itm_many_${i}`) },
        ],
        no: [KEY_B, KEY_B, 'loan-api'],
        seen: [KEY_A, 'x'],
      },
    })
    const scatter = readStarter().draft?.scatter
    expect(scatter?.picks[0]).toEqual({ key: KEY_A, ids: ['itm_a', 'itm_b'] })
    expect(scatter?.picks.map((pick) => pick.key)).toEqual([KEY_A, KEY_C])
    expect(scatterIds(scatter ?? null)).toHaveLength(STARTER_MAX_PICKED)
    expect(scatter?.no).toEqual([KEY_B])
    expect(scatter?.seen).toEqual([KEY_A])
    // 다시 읽어도 꼴 검사를 지난다.
    expect(parseStarter(stored())).not.toBeNull()
  })

  it('실행 표시는 영문 소문자 · 숫자 12자이고 부를 때마다 다르다', () => {
    const a = newRunId()
    expect(a).toMatch(/^[a-z0-9]{12}$/)
    expect(newRunId()).not.toBe(a)
  })

  it('id 가 아닌 값은 적지 않고, 같은 id 는 한 번만 적는다', () => {
    saveDraft({ repoIds: ['rep_loanapi', 'rep_loanapi', 'C:/sandbox/work/loan-api'], sourceIds: ['src_loandocs', '대출 문서'] })
    expect(readStarter().draft).toMatchObject({ repoIds: ['rep_loanapi'], sourceIds: ['src_loandocs'] })
  })

  it('끝내면 초안이 끝낸 줄의 맨 앞으로 가고, 다섯 줄을 넘으면 끝을 버린다', () => {
    for (let index = 1; index <= 6; index += 1) {
      saveDraft({ step: 'bind', projectId: `prj_new${index}`, repoIds: ['rep_loanapi'], done: { repoIds: ['rep_loanapi'], sourceIds: [] }, linked: index })
      expect(finishDraft(10)?.projectId).toBe(`prj_new${index}`)
      expect(readStarter().draft).toBeNull()
    }
    expect(readStarter().done.map((row) => row.projectId)).toEqual(['prj_new6', 'prj_new5', 'prj_new4', 'prj_new3', 'prj_new2'])
    // 만든 프로젝트가 없는 초안은 끝낸 줄이 되지 않는다.
    saveDraft({ step: 'bind', name: '반납 안내 개편' })
    expect(finishDraft(1)).toBeNull()
    expect(readStarter().draft).not.toBeNull()
  })

  it('되돌렸다고 적고, 되살리고, 지운다', () => {
    saveDraft({ step: 'bind', projectId: 'prj_new1', repoIds: ['rep_loanapi'], done: { repoIds: ['rep_loanapi'], sourceIds: [] }, linked: 450 })
    finishDraft(450)
    markUndone('prj_new1', 450)
    expect(readStarter().done[0]).toMatchObject({ unlinked: 450 })
    expect(readStarter().done[0]?.undoneAt).not.toBeNull()

    expect(reviveDone('prj_new1')).toBe(true)
    expect(readStarter().done).toHaveLength(0)
    // 되살린 초안은 걸음 3부터다(흩어진 것은 다시 찾는다). 실행 표시가 없던 옛 줄이면 없는 채로 되살아난다.
    expect(readStarter().draft).toMatchObject({ step: 'scatter', projectId: 'prj_new1', name: null, repoIds: ['rep_loanapi'], done: { repoIds: [], sourceIds: [] }, linked: 0 })
    expect(readStarter().draft).toMatchObject({ run: null, scatter: null, scatterDone: false, scattered: 0 })

    finishDraft(450)
    forgetDone('prj_new1')
    expect(readStarter()).toEqual({ v: 1, draft: null, done: [] })
    expect(stored()).toBeNull()
  })

  it('끝내기 · 되살리기 · 내려놓기가 실행 표시와 흩어진 것의 수를 옮긴다', () => {
    const picked = { picks: [{ key: KEY_A, ids: ['itm_inbox_00001', 'itm_inbox_00002'] }], no: [], seen: [KEY_A] }
    saveDraft({ step: 'bind', projectId: 'prj_new1', repoIds: ['rep_loanapi'], done: { repoIds: ['rep_loanapi'], sourceIds: [] }, linked: 452 })
    saveDraft({ run: 'abc123def456', scatter: picked, scatterDone: true, scattered: 2, scatterLinked: 2 })
    expect(finishDraft(452)).toMatchObject({ run: 'abc123def456', scattered: 2, scatterLinked: 2, linked: 452 })

    markUndone('prj_new1', 452)
    expect(reviveDone('prj_new1')).toBe(true)
    // 같은 실행 표시로 다시 잇는다. 고른 것은 옮기지 않는다 — 다시 찾게 한다.
    expect(readStarter().draft).toMatchObject({ step: 'scatter', run: 'abc123def456', scatter: null, scatterDone: false, scattered: 0, scatterLinked: 0 })

    // 저장소 줄은 하나도 잇지 못했지만 흩어진 것은 이었다: 내려놓아도 끝낸 줄로 옮겨 되돌리기 길을 남긴다.
    saveDraft({ scatter: picked, scatterDone: true, scattered: 2, scatterLinked: 2, linked: 2 })
    expect(setAsideDraft()).toBe('kept')
    expect(readStarter().done[0]).toMatchObject({ projectId: 'prj_new1', run: 'abc123def456', scattered: 2, expected: 0 })
  })

  it('버리면 초안만 지우고 끝낸 줄은 둔다', () => {
    saveDraft({ step: 'bind', projectId: 'prj_new1', repoIds: ['rep_loanapi'] })
    finishDraft(1)
    saveDraft({ step: 'name' })
    clearDraft()
    expect(readStarter().draft).toBeNull()
    expect(readStarter().done).toHaveLength(1)
  })

  it('저장하지 못하는 브라우저에서도 던지지 않고 이번 방문 동안은 기억한다', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('가득 참')
    })
    expect(() => saveDraft({ step: 'frame', name: '대출 API 개편', repoIds: ['rep_loanapi'] })).not.toThrow()
    expect(readStarter().draft).toMatchObject({ name: '대출 API 개편', repoIds: ['rep_loanapi'] })
    expect(stored()).toBeNull()
    set.mockRestore()

    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('막힘')
    })
    resetStarterForTest()
    expect(() => readStarter()).not.toThrow()
    expect(readStarter().draft).toBeNull()
    get.mockRestore()
  })
})

describe('걸음 3의 고른 것 맞추기', () => {
  const bundles = [
    { key: KEY_A, confidence: 'sure' as const, itemIds: ['itm_a1', 'itm_a2'] },
    { key: KEY_B, confidence: 'likely' as const, itemIds: ['itm_b1'] },
    { key: KEY_C, confidence: 'ask' as const, itemIds: ['itm_c1'] },
  ]

  it("처음에는 '확실' 묶음만 체크하고, 나온 묶음을 모두 본 것으로 적는다", () => {
    const { next, dropped } = reconcileScatter(null, bundles)
    expect(next.picks).toEqual([{ key: KEY_A, ids: ['itm_a1', 'itm_a2'] }])
    expect(next.no).toEqual([])
    expect(next.seen).toEqual([KEY_A, KEY_B, KEY_C])
    expect(dropped).toBe(0)
  })

  it('다시 받으면 이제 나오지 않는 것을 빼고 그 수를 알리며, 이미 본 확실 묶음은 다시 체크하지 않는다', () => {
    const prev = { picks: [{ key: KEY_A, ids: ['itm_a1', 'itm_gone'] }, { key: 'b_00000000000000d4', ids: ['itm_d1'] }, { key: KEY_B, ids: ['itm_b1'] }], no: [KEY_C], seen: [KEY_A, KEY_B, KEY_C] }
    const { next, dropped } = reconcileScatter(prev, bundles)
    expect(next.picks).toEqual([{ key: KEY_A, ids: ['itm_a1'] }, { key: KEY_B, ids: ['itm_b1'] }])
    expect(dropped).toBe(2)
    expect(next.no).toEqual([KEY_C])

    // 체크를 푼 확실 묶음(본 적이 있음)은 풀린 채로 있고, 처음 보는 확실 묶음만 체크된다.
    const cleared = { picks: [], no: [], seen: [KEY_A] }
    const fresh = [...bundles, { key: 'b_00000000000000e5', confidence: 'sure' as const, itemIds: ['itm_e1'] }]
    expect(reconcileScatter(cleared, fresh).next.picks).toEqual([{ key: 'b_00000000000000e5', ids: ['itm_e1'] }])
  })

  it('묶음과 낱개를 누를 때의 바뀜 — 눌린 것을 다시 누르면 풀리고, 윗선을 넘는 누름은 받지 않는다', () => {
    const [a, b] = bundles
    let state = { picks: [{ key: KEY_A, ids: ['itm_a1', 'itm_a2'] }], no: [] as string[] }
    state = toggleNo(state, KEY_A)
    expect(state).toEqual({ picks: [], no: [KEY_A] })
    state = toggleYes(state, a!)!
    expect(state).toEqual({ picks: [{ key: KEY_A, ids: ['itm_a1', 'itm_a2'] }], no: [] })
    state = toggleItem(state, a!, 'itm_a1', false)!
    expect(state.picks).toEqual([{ key: KEY_A, ids: ['itm_a2'] }])
    state = toggleItem(state, a!, 'itm_a2', false)!
    expect(state.picks).toEqual([])
    state = toggleItem(state, b!, 'itm_b1', true)!
    expect(state.picks).toEqual([{ key: KEY_B, ids: ['itm_b1'] }])
    // 묶음에 없는 자료는 고르지 못한다.
    expect(toggleItem(state, b!, 'itm_other', true)).toBe(state)
    // 일부만 고른 묶음의 [이 프로젝트 것]을 누르면 풀린다.
    expect(toggleYes(state, b!)).toEqual({ picks: [], no: [] })
    expect(toggleYes(state, a!, 2)).toBeNull()
    expect(toggleItem(state, a!, 'itm_a1', true, 1)).toBeNull()
  })
})

describe('검토 뒤에 고친 것', () => {
  it("[아님]은 새 것을 앞에 적는다 — 기억이 담는 수(40)가 차도 방금 누른 것이 적힌다", () => {
    const old = Array.from({ length: STARTER_MAX_BUNDLES }, (_, at) => `b_${String(at).padStart(16, '0')}`)
    const next = toggleNo({ picks: [], no: old }, KEY_A)
    expect(next.no[0]).toBe(KEY_A)
    saveDraft({ step: 'scatter', repoIds: ['repo_a'], scatter: { picks: [], no: next.no, seen: [] } })
    expect(readStarter().draft?.scatter?.no).toHaveLength(STARTER_MAX_BUNDLES)
    expect(readStarter().draft?.scatter?.no).toContain(KEY_A)
  })

  it("프로젝트마다의 '아님': 열쇠만 적고, 꼴이 어긋난 것은 버리고, 빈 목록이면 줄을 지운다", () => {
    saveProjectNo('prj_a', [KEY_A, KEY_A, 'not-a-key'])
    saveProjectNo('prj_b', [KEY_B])
    expect(readProjectNo('prj_a')).toEqual([KEY_A])
    expect(readProjectNo('prj_b')).toEqual([KEY_B])
    expect(JSON.parse(window.localStorage.getItem(PROJECT_NO_STORAGE_KEY) ?? '{}')).toEqual({ prj_b: [KEY_B], prj_a: [KEY_A] })
    saveProjectNo('prj_a', [])
    saveProjectNo('prj_b', [])
    expect(window.localStorage.getItem(PROJECT_NO_STORAGE_KEY)).toBeNull()
    window.localStorage.setItem(PROJECT_NO_STORAGE_KEY, '{"prj_a":"x","bad id!":["b_00000000000000a1"]}')
    expect(readProjectNo('prj_a')).toEqual([])
  })

  it('「프로젝트」 화면에서 자료를 뺀 뒤: 그 프로젝트의 하다 만 것만 이은 줄을 비운다', () => {
    saveDraft({ step: 'bind', projectId: 'prj_a', tried: true, repoIds: ['repo_a'], done: { repoIds: ['repo_a'], sourceIds: [] }, linked: 3, scatterDone: true })
    forgetLinkedInDraft('prj_b')
    expect(readStarter().draft?.done.repoIds).toEqual(['repo_a'])
    forgetLinkedInDraft('prj_a')
    expect(readStarter().draft).toMatchObject({ done: { repoIds: [], sourceIds: [] }, scatterDone: false, repoIds: ['repo_a'] })
  })
})

describe('받을 저장소와 손댄 표시', () => {
  const ref = { surveyId: 'svy_0001', seq: 3 }

  it('이 칸들이 없던 옛 기억도 읽는다. 고른 것이 있던 초안은 손댄 것으로 본다', () => {
    const { take: _take, takeSent: _sent, touched: _touched, ...old } = draft({ repoIds: ['repo_a'] })
    const { take: _rowTake, takeSkipped: _skipped, ...oldRow } = doneRow()
    put({ v: 1, draft: old, done: [oldRow] })
    expect(readStarter().draft).toMatchObject({ repoIds: ['repo_a'], take: [], takeSent: false, touched: true })
    expect(readStarter().done[0]).toMatchObject({ take: [], takeSkipped: 0 })
    put({ v: 1, draft: { ...old, repoIds: [] }, done: [] })
    expect(readStarter().draft?.touched).toBe(false)
  })

  it('받기를 보낸 것만 끝낸 줄로 옮기고, 다시 이으면 같은 실행으로 다시 고른다', () => {
    saveDraft({ step: 'bind', projectId: 'prj_a', repoIds: ['repo_a'], take: [ref], takeSent: true, run: 'abc123def456' })
    expect(finishDraft(1, 1)).toMatchObject({ take: [ref], takeSkipped: 1 })
    markUndone('prj_a', 1)
    expect(reviveDone('prj_a')).toBe(true)
    expect(readStarter().draft).toMatchObject({ take: [ref], touched: true, run: 'abc123def456' })
  })
})
