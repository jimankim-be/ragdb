/**
 * 방향을 실제 받기로 봅니다. 장부를 지어 넣으면, 다시 받을 때 덮이는 seen_at 같은 것이 잡히지 않습니다.
 * 이음은 규칙(links.ts)에 기대지 않고 여기서 지어 줍니다. 지어낸 도서관 저장소를 쓰고 포트는 열지 않습니다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, SourceId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'
import { addNotes, type DirectionDeps } from './direction.ts'
import { splitSections } from './split.ts'
import type { LinkedSection, SectionLink, SectionNote } from './types.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const CODE = 'src/fee/late.ts'
const DOC = 'docs/대출-흐름.md'
const code = (body: string, more = ''): string => `export function calcLateFee(days: number): number {\n  return ${body}\n}\n${more}`
const text = (rule: string, renew = '한 번까지 연장합니다'): string =>
  `# 대출 흐름\n\n## 연체료 계산\n\n\`src/fee/late.ts\` 의 \`calcLateFee\` 가 하루 100원으로 계산하고 ${rule}. 반납한 날까지 셉니다.\n\n## 연장\n\n${renew}. 예약이 있으면 연장하지 않고, 연체 중이면 먼저 반납합니다.\n`

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>
let folders = 0

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp, daysAgo: 300 })
}, 120_000)
afterAll(async () => {
  await kit?.close()
})

const nameLink = (itemId: ItemId, line: number, more: Partial<SectionLink> = {}): SectionLink => ({
  kind: 'function',
  name: 'calcLateFee',
  nameKey: 'calclatefee',
  line,
  why: 'name-in-file',
  at: [{ itemId, repoLabel: null, path: CODE, line: 1, olderCopy: false }],
  traceable: true,
  ...more,
})

interface Place {
  scope: Scope
  docs: SourceId
  codes: SourceId
  put(path: string, body: string): void
  receive(source?: SourceId): Promise<string>
  notes(more?: Partial<SectionLink>, deps?: Partial<DirectionDeps>, deadline?: number): Promise<{ notes: SectionNote[]; cut: boolean }>
  /** 코드의 판이 처음 생긴 묶음의 시작. 끝에서부터 셉니다 */
  codeAt(back?: number): Promise<number>
}

/** 저장소 하나(문서와 코드를 함께)를 넣고 프로젝트를 만듭니다. apart 면 문서와 코드를 다른 수집 경로로 */
async function place(files: Record<string, string>, apart = false): Promise<Place> {
  folders += 1
  const root = `loan-api-${folders}`
  const folderOf = (path: string): string => (apart && path === DOC ? `${root}-docs` : root)
  const put = (path: string, body: string): void => kit.put(`${folderOf(path)}/${path}`, body)
  kit.repo(root)
  for (const [path, body] of Object.entries(files)) put(path, body)
  const codes = await kit.addSource(root)
  const docs = apart ? await kit.addSource(`${root}-docs`) : codes
  const scope = withProject(kit.scope, (await kit.project(`대출 관리 ${folders}`, [...new Set([docs, codes])])) as ProductProjectId)
  return {
    scope,
    docs,
    codes,
    put,
    receive: async (source = codes) => {
      kit.advance(HOUR)
      return kit.receive(source)
    },
    notes: async (more, deps, deadline = Infinity) => {
      const doc = await kit.doc(DOC, docs)
      const itemId = await kit.itemId(CODE, codes)
      const sections: LinkedSection[] = splitSections(doc.extension, doc.text).map((section) => {
        const at = doc.text.split('\n').findIndex((line, index) => index + 1 >= section.from && index + 1 <= section.to && line.includes('calcLateFee')) + 1
        return { ...section, links: at === 0 ? [] : [nameLink(itemId, at, more)], notes: [] }
      })
      const { store, extractor, search } = kit.services
      const done = await addNotes({ store, extractor, search, clock: kit.clock, ...deps }, scope, doc, sections, deadline)
      expect(sections.every((section) => section.notes.length === 0)).toBe(true)
      return { notes: done.sections.flatMap((section) => section.notes), cut: done.cut }
    },
    codeAt: async (back = 0) => (await kit.revisions(CODE, codes)).at(-1 - back)?.at ?? 0,
  }
}

const later = (since: number, itemId?: ItemId): unknown => ({ notes: [{ kind: 'code-later', name: 'calcLateFee', line: 5, itemId: itemId ?? (expect.any(String) as unknown), since }], cut: false })
const NONE = { notes: [], cut: false }

describe('코드가 뒤에 바뀜', () => {
  it('한 수집 경로: 처음 받음 → 코드만 바뀜 → 그대로 다시 받음 → 문서를 맞춤 → 문서 먼저, 코드가 따라옴', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') })
    expect(await here.notes()).toEqual(NONE)

    here.put(CODE, code('Math.min(3000, days * 100)'))
    await here.receive()
    const since = await here.codeAt()
    const itemId = await kit.itemId(CODE, here.codes)
    expect(await here.notes()).toEqual(later(since, itemId))

    // 그대로 다시 받으면 지금 판의 seen_at 이 덮입니다. 알림도 날짜도 그대로여야 합니다.
    await here.receive()
    await here.receive()
    const { seen_at: seen } = await kit.services.store.db.selectFrom('item_revision').select('seen_at').where('item_id', '=', (await kit.doc(DOC, here.docs)).itemId).executeTakeFirstOrThrow()
    expect(Number(seen)).toBeGreaterThan(since)
    expect(await here.notes()).toEqual(later(since))

    here.put(CODE, code('Math.min(3000, days * 100)', '\nexport const MAX_RENEWALS = 2\nregisterJob("nightly", run)\n'))
    await here.receive()
    expect(await here.notes()).toEqual(later(since))

    // 다른 절만 고친 것은 이 절을 다시 본 것이 아닙니다.
    here.put(DOC, text('상한은 없습니다', '두 번까지 연장합니다'))
    await here.receive()
    expect(await here.notes()).toEqual(later(since))

    here.put(DOC, text('상한은 3,000원입니다'))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)

    here.put(DOC, text('상한은 5,000원입니다'))
    await here.receive()
    here.put(CODE, code('Math.min(5000, days * 100)'))
    await here.receive()
    expect(await here.notes()).toEqual(later(await here.codeAt()))
  }, 120_000)

  it('코드가 되돌아갔다가 다시 바뀌면, 절을 고친 뒤의 변화를 말합니다', async () => {
    const [low, high] = [code('days * 100'), code('days * 200')]
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: low })
    here.put(CODE, high)
    await here.receive()
    here.put(CODE, low)
    here.put(DOC, text('다시 상한은 없습니다'))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)
    here.put(CODE, high)
    await here.receive()
    expect(await here.notes()).toEqual(later(await here.codeAt()))
    // 처음의 정의로 돌아와도, 절을 고친 때와 다르면 말합니다.
    here.put(DOC, text('상한은 5,000원입니다'))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)
    here.put(CODE, low)
    await here.receive()
    expect(await here.notes()).toEqual(later(await here.codeAt()))
  }, 120_000)

  it('같은 묶음에서 문서와 코드가 함께 바뀌면 말하지 않습니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') })
    here.put(DOC, text('상한은 3,000원입니다'))
    here.put(CODE, code('Math.min(3000, days * 100)'))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)
  }, 60_000)

  it('다른 수집 경로: 하루 안의 앞뒤는 가리지 않고, 하루 넘게 뒤에 바뀐 것만 말합니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') }, true)
    kit.advance(3 * DAY)
    here.put(DOC, text('상한은 3,000원입니다'))
    here.put(CODE, code('Math.min(3000, days * 100)'))
    await here.receive(here.docs)
    await here.receive(here.codes)
    expect(await here.notes()).toEqual(NONE)

    kit.advance(2 * DAY)
    here.put(CODE, code('Math.min(5000, days * 100)'))
    await here.receive(here.codes)
    expect(await here.notes()).toEqual(later(await here.codeAt()))
  }, 60_000)

  it('문서에 먼저 적힌 이름이 코드에 생긴 것은 말하지 않고, 그 뒤 또 바뀌면 말합니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: 'export const x = 1\n' })
    here.put(CODE, code('days * 100'))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)
    here.put(CODE, code('Math.min(3000, days * 100)'))
    await here.receive()
    // 문서의 첫 판 때에는 이름이 없었으니, 정의가 바뀐 판을 찾아 말합니다.
    expect(await here.notes()).toEqual(later(await here.codeAt()))
  }, 60_000)

  it('판이 25개여도 정의가 바뀐 판을 찾고, 읽는 글은 몇 개입니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다', '0번'), [CODE]: code('days * 100', '// 0\n') })
    for (let at = 1; at <= 25; at += 1) {
      here.put(DOC, text('상한은 없습니다', `${at}번`))
      here.put(CODE, code(at < 9 ? 'days * 100' : 'Math.min(3000, days * 100)', `// ${at}\n`))
      await here.receive()
    }
    expect(await kit.revisions(DOC, here.docs)).toHaveLength(26)
    const { extractor } = kit.services
    let reads = 0
    const counting: DirectionDeps['extractor'] = {
      readText: (scope, sha256) => {
        reads += 1
        return extractor.readText(scope, sha256)
      },
    }
    expect(await here.notes({}, { extractor: counting })).toEqual(later(await here.codeAt(16)))
    expect(reads).toBeLessThanOrEqual(8)
  }, 180_000)

  it('되돌린 묶음의 판은 근거로 쓰지 않습니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') })
    here.put(CODE, code('Math.min(3000, days * 100)'))
    const batchId = await here.receive()
    expect((await here.notes()).notes).toHaveLength(1)
    await kit.revert(batchId)
    expect(await here.notes()).toEqual(NONE)

    here.put(CODE, code('Math.min(5000, days * 100)'))
    await here.receive()
    expect(await kit.revisions(CODE, here.codes)).toHaveLength(2)
    expect(await here.notes()).toEqual(later(await here.codeAt()))
  }, 60_000)

  it('확실하지 않은 이음 · 정의가 여럿인 이름 · 볼 수 없는 코드는 보지 않고, 시간이 넘치면 멈춥니다', async () => {
    const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') })
    here.put(CODE, code('Math.min(3000, days * 100)'))
    await here.receive()
    expect((await here.notes()).notes).toHaveLength(1)
    expect(await here.notes({ why: 'name-only' })).toEqual(NONE)
    expect(await here.notes({ traceable: false })).toEqual(NONE)
    expect(await here.notes({ kind: 'file' })).toEqual(NONE)

    here.put(CODE, `${code('Math.min(9000, days * 100)')}export class Old {\n  calcLateFee(days: number): number {\n    return days\n  }\n}\n`)
    await here.receive()
    expect(await here.notes()).toEqual(NONE)

    here.put(CODE, code('Math.min(7000, days * 100)'))
    await here.receive()
    expect(await here.notes({}, {}, kit.clock.now() - 1)).toEqual({ notes: [], cut: true })

    const itemId = await kit.itemId(CODE, here.codes)
    const { store } = kit.services
    const hide = (reason: 'secret' | null): Promise<unknown> => store.write(async (trx) => trx.updateTable('item').set({ quarantine_reason: reason as never }).where('id', '=', itemId).execute())
    const before = await here.notes()
    await hide('secret')
    expect(await here.notes()).toEqual(NONE)
    await hide(null)
    expect(await here.notes()).toEqual(before)
  }, 60_000)
})

describe('새로 적힌 주소를 찾지 못함', () => {
  const ROUTES = 'src/routes.ts'
  const routes = (more = ''): string => `import express from 'express'\nexport const app = express()\napp.get('/loans', listLoans)\napp.post('/loans', createLoan)\n${more}`
  const page = (more = ''): string => `# 대출 API\n\n## 대출\n\n\`GET /loans\` 는 대출 목록을, \`GET /reports/monthly\` 는 월별 통계를 돌려줍니다.\n\n## 예약\n\n예약한 사람에게 차례로 알립니다.\n${more}`
  const ADDED = '`GET /holds/waiting` 은 기다리는 예약을 돌려줍니다.\n'
  const FOUND = { notes: [{ kind: 'not-found', name: 'GET /holds/waiting', line: 10 }], cut: false }

  it.each([['낱말 색인으로', true], ['코드의 글을 읽어', false]])('%s: 새로 적은 것만 말하고, 코드에 생기면 사라집니다', async (_name, indexed) => {
    const here = await place({ [DOC]: page(), [CODE]: code('days * 100'), [ROUTES]: routes() })
    const deps = indexed ? {} : { search: undefined as never }
    // GET /reports/monthly 도 코드에 없지만 받은 첫 판부터 있었습니다.
    expect(await here.notes({}, deps)).toEqual(NONE)
    here.put(DOC, page(ADDED))
    await here.receive()
    const rows = await kit.services.store.db.selectFrom('doc_mention').select(['name', 'status', 'confidence']).where('item_id', '=', (await kit.doc(DOC, here.docs)).itemId).where('kind', '=', 'api').orderBy('seq').execute()
    expect(rows.map((row) => [row.name, row.status, row.confidence])).toEqual([['GET /loans', 'present', null], ['GET /reports/monthly', 'absent', 'low'], ['GET /holds/waiting', 'absent', 'low']])
    expect(await here.notes({}, deps)).toEqual(FOUND)
    // 주소를 다 보지 못하면 말하지 않을 뿐, 코드가 바뀌었는지를 못 본 것(cut)은 아닙니다.
    expect(await here.notes({}, deps, kit.clock.now() - 1)).toEqual(NONE)

    here.put(ROUTES, routes("app.get('/holds/waiting', listWaiting)\n"))
    await here.receive()
    expect(await here.notes({}, deps)).toEqual(NONE)
  }, 60_000)

  it.each([['낱말 색인으로', true], ['코드의 글을 읽어', false]])('%s: 표로 등록한 주소는 말하지 않습니다', async (_name, indexed) => {
    const table = "import { run } from './run.ts'\nrun([{ verb: 'get', target: 'holds/waiting', call: listWaiting }])\n"
    const here = await place({ [DOC]: page(), [CODE]: code('days * 100'), [ROUTES]: routes(), 'src/table.ts': table })
    here.put(DOC, page(ADDED))
    await here.receive()
    expect(await here.notes({}, indexed ? {} : { search: undefined as never })).toEqual(NONE)
  }, 60_000)

  it('코드를 아직 다 읽지 않았으면 말하지 않습니다', async () => {
    const here = await place({ [DOC]: page(), [CODE]: code('days * 100'), [ROUTES]: routes() })
    here.put(DOC, page(ADDED))
    await here.receive()
    const doc = await kit.doc(DOC, here.docs)
    const { store, extractor, search } = kit.services
    const sections = splitSections(doc.extension, doc.text).map((one) => ({ ...one, links: [], notes: [] }))
    const run = async (settled: boolean) => (await addNotes({ store, extractor, search, clock: kit.clock }, here.scope, doc, sections, Infinity, settled)).sections.flatMap((one) => one.notes)
    expect([await run(true), await run(false)]).toEqual([FOUND.notes, []])
  }, 60_000)

  it('이 저장소에서 등록을 하나도 읽지 못했으면 말하지 않습니다', async () => {
    const here = await place({ [DOC]: page(), [CODE]: code('days * 100') })
    here.put(DOC, page(ADDED))
    await here.receive()
    expect(await here.notes()).toEqual(NONE)
  }, 60_000)
})

it('읽기만 합니다: 장부의 줄 수와 고친 시각이 그대로입니다', async () => {
  const here = await place({ [DOC]: text('상한은 없습니다'), [CODE]: code('days * 100') })
  here.put(CODE, code('Math.min(3000, days * 100)'))
  await here.receive()
  const { db } = kit.services.store
  const state = async (): Promise<unknown> => ({
    items: await db.selectFrom('item').selectAll().orderBy('id').execute(),
    revisions: await db.selectFrom('item_revision').selectAll().orderBy('id').execute(),
    mentions: await db.selectFrom('doc_mention').selectAll().orderBy('item_id').orderBy('seq').execute(),
    scans: await db.selectFrom('drift_scan').selectAll().orderBy('item_id').orderBy('role').execute(),
  })
  const before = await state()
  expect((await here.notes()).notes).toHaveLength(1)
  expect(await state()).toEqual(before)
}, 60_000)
