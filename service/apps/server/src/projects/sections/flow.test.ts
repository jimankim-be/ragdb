/**
 * 실제 받기 → 장부 → MCP 서버의 read_item 까지 한 줄로 잇습니다. 지어낸 도서관 저장소를 쓰고, 바꿔 끼운 것도 포트도 없습니다.
 * 내 Claude 가 받는 글만 봅니다. 규칙 하나하나는 links · direction · notice 의 시험이 봅니다.
 */
import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, SourceId } from '@ragdb/contract'
import { withProject } from '@ragdb/core'
import { createQueries } from '@ragdb/queries'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { createDrift } from '../../drift/drift.ts'
import { createEgressGate } from '../../egress.ts'
import { assembleServices, type Services } from '../../main.ts'
import { createMcpServer } from '../../mcp/server.ts'
import { createMcpTools } from '../../mcp/tools.ts'

const DAY = 86_400_000
const DOC = 'docs/대출-흐름.md'
const LATE = 'src/fee/late.ts'
const ROUTES = 'src/routes.ts'
const HEAD = '[이 글의 절이 말하는 코드'
const LATER = '코드가 뒤에 바뀜: '
const REMOTE = 'https://git.library.example/library/loan-api.git'
const text = (...lines: string[]): string => `${lines.join('\n')}\n`
const late = (body: string): string => text('export function calcLateFee(days: number): number {', `  return ${body}`, '}')
const routes = (...more: string[]): string => text("import express from 'express'", 'export const app = express()', "app.get('/loans', listLoans)", ...more)
const flow = (rule: string, ...more: string[]): string =>
  text('# 대출 흐름', '', '## 연체료 계산', '', `\`${LATE}\` 의 \`calcLateFee\` 로 하루 100원씩 셉니다. ${rule}`, '', '## 목록', '', '`GET /loans` 가 빌린 책의 목록을 돌려줍니다.', ...more)

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp, daysAgo: 200 })
}, 120_000)
afterAll(async () => {
  await kit?.close()
})

/** 이 프로젝트를 붙인 Claude 가 read_item 으로 받는 답. 글 앞의 머리만 돌려줍니다 */
async function read(projectId: string, itemId: ItemId): Promise<{ head: string; isError: boolean; logged: string[] }> {
  const { store, search, extractor, clock } = kit.services
  const id = projectId as ProductProjectId
  const tools = createMcpTools({ store, search, extractor, queries: createQueries({ store, clock }), gate: createEgressGate({ store, clock }), scope: withProject(kit.scope, id), project: { id, drift: createDrift({ store, search, extractor, clock }), clock } })
  const server = createMcpServer({ tools, version: '0.0.0' })
  const answer = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_item', arguments: { itemId } } })) as unknown as { result: { content: Array<{ text: string }>; isError: boolean } }
  const log = await store.db.selectFrom('egress_log').select('item_ids_json').orderBy(sql`rowid`, 'desc').executeTakeFirst()
  return { head: answer.result.content[0]?.text.split('\n---\n')[0] ?? '', isError: answer.result.isError, logged: JSON.parse(log?.item_ids_json ?? '[]') as string[] }
}
const lineWith = (head: string, part: string): string => head.split('\n').find((one) => one.includes(part)) ?? ''
const hold = (itemId: ItemId, on: boolean): Promise<unknown> =>
  kit.services.store.write((trx) => trx.updateTable('item').set({ quarantine_reason: (on ? 'secret' : null) as never, quarantined_at: on ? 1 : null }).where('id', '=', itemId).execute())
const receiveLater = async (source: SourceId): Promise<void> => {
  kit.advance(2 * DAY)
  await kit.receive(source)
}

describe('저장소 하나를 고쳐 가며 다시 받을 때', () => {
  let source: SourceId
  let project: string
  let doc: ItemId
  let code: ItemId

  beforeAll(async () => {
    kit.repo('one/loan-api')
    kit.put(`one/loan-api/${LATE}`, late('days * 100'))
    kit.put(`one/loan-api/${ROUTES}`, routes())
    kit.put(`one/loan-api/${DOC}`, flow('윗선은 없습니다.'))
    source = await kit.addSource('one/loan-api')
    project = await kit.project('대출 관리', [source])
    doc = await kit.itemId(DOC, source)
    code = await kit.itemId(LATE, source)
  }, 60_000)

  it('처음 받음: 자리만 나옵니다', async () => {
    const { head, logged } = await read(project, doc)
    expect(lineWith(head, LATE)).toMatch(new RegExp(`^ {2}확실: loan-api/${LATE} 의 calcLateFee \\(1번째 줄\\) ${code} — `))
    expect(lineWith(head, ROUTES)).toMatch(/^ {2}확실: .* 의 GET \/loans \(3번째 줄\)/)
    expect(head).not.toContain(LATER)
    expect(logged).toEqual(expect.arrayContaining([doc, code]))
  })

  it('코드만 바뀜: 그 절에만 알리고, 그대로 다시 받아도 날짜가 밀리지 않습니다', async () => {
    kit.put(`one/loan-api/${LATE}`, late('Math.min(3000, days * 100)'))
    await receiveLater(source)
    const { head } = await read(project, doc)
    const said = lineWith(head, LATER)
    expect(said).toContain('에 받은 코드부터 calcLateFee 의 정의가 다릅니다')
    expect(head.split(LATER)).toHaveLength(2)
    expect(head).toContain('절에 맞춰 고친 것일 수도 있으니')
    await receiveLater(source)
    expect(lineWith((await read(project, doc)).head, LATER)).toBe(said)
  })

  it('코드를 격리: 알림도 이름의 자리도 번호도 나가지 않고 문서는 나갑니다. 풀면 돌아옵니다', async () => {
    await hold(code, true)
    const held = await read(project, doc)
    await hold(code, false)
    expect(held.isError).toBe(false)
    expect(held.head).not.toContain(LATER)
    expect(held.head).not.toContain(code)
    expect(held.logged).not.toContain(code)
    expect(held.head).toContain(ROUTES)
    expect((await read(project, doc)).head).toContain(LATER)
  })

  it('문서를 맞춤: 알림이 사라지고 자리는 남습니다', async () => {
    kit.put(`one/loan-api/${DOC}`, flow('3,000원까지만 붙습니다.'))
    await receiveLater(source)
    const { head } = await read(project, doc)
    expect(head).toContain('의 calcLateFee (1번째 줄)')
    expect(head).not.toContain(LATER)
  })

  it('새로 적은 주소: 어긋남이 확실하다고 한 것은 거기서만, 나머지는 여기서 말하고, 코드에 생기면 자리로 바뀝니다', async () => {
    const more = ['', '## 연체 목록', '', '`GET /loans/overdue` 가 늦은 책을 돌려줍니다.', '', '## 기다리는 예약', '', '`GET /holds/waiting` 이 기다리는 예약을 돌려줍니다.']
    kit.put(`one/loan-api/${DOC}`, flow('3,000원까지만 붙습니다.', ...more))
    await receiveLater(source)
    const { head } = await read(project, doc)
    // 같은 갈래(/loans)의 주소가 코드에 있으면 어긋남이 이미 말합니다.
    expect(head).toMatch(/^- 13번째 줄 `GET \/loans\/overdue`: 코드에서 찾지 못함/m)
    expect(head.split('/loans/overdue')).toHaveLength(2)
    expect(head).toContain('찾지 못함: 새로 적힌 GET /holds/waiting 를 지금 읽을 수 있는 코드에서 찾지 못했습니다')

    kit.put(`one/loan-api/${ROUTES}`, routes("app.get('/loans/overdue', listOverdue)", "app.get('/holds/waiting', listWaiting)"))
    await receiveLater(source)
    const made = (await read(project, doc)).head
    expect(made).not.toContain('찾지 못함')
    for (const name of ['GET /loans/overdue', 'GET /holds/waiting']) expect(lineWith(made, name)).toMatch(/^ {2}확실: /)
  })
})

it('한 주소에 메서드가 여럿이어도, 문서가 말하는 메서드가 바뀐 것만 알립니다', async () => {
  const served = (list: string, make: string): string => text("import express from 'express'", 'export const app = express()', `app.get('/loans', (q, r) => r.json(${list}))`, `app.post('/loans', ${make})`)
  kit.repo('verbs/loan-api')
  kit.put(`verbs/loan-api/${ROUTES}`, served('listLoans()', 'createLoan'))
  kit.put('verbs/loan-api/docs/목록.md', text('# 목록', '', '`GET /loans` 가 빌린 책을 모두 돌려줍니다. 쪽을 나누지 않습니다.'))
  kit.put('verbs/loan-api/docs/빌리기.md', text('# 빌리기', '', '`POST /loans` 로 빌립니다. 한 번에 한 권씩 적습니다.'))
  const source = await kit.addSource('verbs/loan-api')
  const project = await kit.project('메서드', [source])
  const said = async (path: string) => (await read(project, await kit.itemId(path, source))).head.includes(LATER)
  kit.put(`verbs/loan-api/${ROUTES}`, served('listLoans().slice(0, 50)', 'createLoan'))
  await receiveLater(source)
  expect([await said('docs/목록.md'), await said('docs/빌리기.md')]).toEqual([true, false])
}, 60_000)

it('받는 도중에 읽으면: 새 주소를 찾지 못했다고 하지 않고, 이음이 덜 나온 답에는 늘 견주는 중이라고 적습니다', async () => {
  const page = (...more: string[]): string => flow('윗선은 없습니다.', ...more)
  const fill = (value: number): void => {
    for (let at = 0; at < 300; at += 1) kit.put(`busy/loan-api/src/fill/f${at}.ts`, text(`export const fill${at} = ${value}`))
  }
  kit.repo('busy/loan-api')
  kit.put(`busy/loan-api/${LATE}`, late('days * 100'))
  kit.put('busy/loan-api/z/routes.ts', routes())
  kit.put(`busy/loan-api/${DOC}`, page())
  fill(1)
  const source = await kit.addSource('busy/loan-api')
  const project = await kit.project('받는 중', [source])
  const doc = await kit.itemId(DOC, source)

  kit.put(`busy/loan-api/${DOC}`, page('', '## 기다리는 예약', '', '`GET /holds/waiting` 이 기다리는 예약을 돌려줍니다.'))
  kit.put('busy/loan-api/z/routes.ts', routes("app.get('/holds/waiting', listWaiting)"))
  fill(2)
  kit.advance(2 * DAY)
  await kit.call('POST', `/api/v1/sources/${source}/receive`)
  const seen: string[] = []
  const { db } = kit.services.store
  for (let round = 0; round < 3000; round += 1) {
    // 문서의 새 글을 아직 읽지 않은 동안은 글이 없다고 답합니다.
    const { head, isError } = await read(project, doc)
    if (!isError) seen.push(head)
    if (round % 5 === 0) await kit.call('POST', '/api/v1/drift/sync')
    const left = await db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).executeTakeFirst()
    if (left === undefined && (await kit.call<{ batches: unknown[] }>('GET', '/api/v1/status')).batches.length === 0) break
  }
  await kit.settle()
  const last = (await read(project, doc)).head
  expect(lineWith(last, 'GET /holds/waiting')).toMatch(/^ {2}확실: /)
  expect(last).not.toContain('견주는 중')
  expect(seen.length).toBeGreaterThan(5)
  const isWhole = (head: string): boolean => [LATE, 'GET /loans'].every((part) => /^ {2}확실: /.test(lineWith(head, part)))
  expect(seen.filter((head) => head.includes('찾지 못함: '))).toEqual([])
  expect(seen.filter((head) => !isWhole(head) && !head.includes('아직 견주는 중'))).toEqual([])
}, 120_000)

it('두 프로젝트: 다른 프로젝트의 코드는 자리로도 번호로도 나오지 않습니다', async () => {
  kit.repo('two/hold-api')
  kit.put('two/hold-api/src/queue.ts', text('export function pushHoldQueue(): void {}'))
  kit.repo('two/loan-web')
  kit.put('two/loan-web/docs/화면.md', text('# 화면', '', '`src/page.ts` 의 `openLoanPage` 를 열고 `pushHoldQueue` 를 부릅니다.'))
  kit.put('two/loan-web/src/page.ts', text('export function openLoanPage(): void {}'))
  const holds = await kit.addSource('two/hold-api')
  const web = await kit.addSource('two/loan-web')
  const queue = await kit.itemId('src/queue.ts', holds)
  const doc = await kit.itemId('docs/화면.md', web)
  const apart = await kit.project('화면', [web])
  const other = await kit.project('예약', [holds])

  const { head, logged } = await read(apart, doc)
  expect(head).toContain('openLoanPage')
  for (const hidden of [queue, 'queue.ts', 'hold-api']) expect(head).not.toContain(hidden)
  expect(logged).not.toContain(queue)
  expect(await read(other, doc)).toMatchObject({ isError: true })

  // 두 저장소를 함께 이은 프로젝트에서는 다른 저장소의 것임을 밝힙니다.
  const both = await kit.project('화면과 예약', [web, holds])
  expect(lineWith((await read(both, doc)).head, queue)).toMatch(/^ {2}아마: .*queue\.ts 의 pushHoldQueue .* — 문서와 다른 저장소의 코드임$/)
}, 60_000)

it('다른 사본: 저장소 안의 문서는 자기 벌을, 밖의 문서는 두 벌을 적고 옛 벌을 밝힙니다', async () => {
  for (const [folder, body] of [['loan-new', 'days * 100'], ['loan-old', 'days * 50']] as const) {
    kit.repo(`copies/${folder}`, REMOTE)
    kit.put(`copies/${folder}/${LATE}`, late(body))
    kit.put(`copies/${folder}/${DOC}`, flow('윗선은 없습니다.'))
  }
  kit.put('copies/memo/정리.md', text('# 정리', '', '연체료는 `calcLateFee` 가 셉니다.'))
  const fresh = await kit.addSource('copies/loan-new')
  const old = await kit.addSource('copies/loan-old')
  const memo = await kit.addSource('copies/memo')
  const project = await kit.project('두 벌', [fresh, old, memo])
  // 지어낸 저장소에는 커밋이 없어 날짜만 적어 둡니다.
  for (const [at, source] of [[2000, fresh], [1000, old]] as const) await kit.services.store.write((trx) => trx.updateTable('git_repo').set({ last_commit_at: at }).where('source_id', '=', source).execute())
  const [newCode, oldCode] = [await kit.itemId(LATE, fresh), await kit.itemId(LATE, old)]

  const own = (await read(project, await kit.itemId(DOC, old))).head
  expect(lineWith(own, oldCode)).toMatch(/^ {2}확실: .*\(옛 사본\)/)
  expect(own).not.toContain(newCode)
  const line = lineWith((await read(project, await kit.itemId('정리.md', memo))).head, newCode)
  expect(line).toMatch(new RegExp(`^ {2}아마: loan-new/\\S+ \\(1번째 줄\\) ${newCode}, loan-old/\\S+ \\(1번째 줄\\) \\(옛 사본\\) ${oldCode} — `))
}, 60_000)

it('기본 프로젝트에는 문서에도 코드에도 붙지 않습니다', async () => {
  const main = await kit.services.store.db.selectFrom('project').select('id').where('is_default', '=', 1).executeTakeFirstOrThrow()
  kit.repo('main/loan-api')
  kit.put(`main/loan-api/${LATE}`, late('days * 100'))
  kit.put(`main/loan-api/${DOC}`, flow('윗선은 없습니다.'))
  const source = await kit.addSource('main/loan-api')
  await kit.link(main.id, [source])
  for (const path of [DOC, LATE]) {
    const { head, isError } = await read(main.id, await kit.itemId(path, source))
    expect(isError).toBe(false)
    expect(head).not.toContain(HEAD)
    expect(head).not.toContain('[이 파일을 말하는 문서의 절')
  }
}, 60_000)

it('저장소가 없는 프로젝트: 문서의 폴더에서 푼 경로를 잇고 방향도 봅니다. 코드가 없으면 아무것도 붙지 않습니다', async () => {
  kit.put('plain/desk/안내.md', text('# 안내', '', '## 연체료', '', '`late.ts` 의 `calcLateFee` 로 셉니다. 하루에 100원이고 반납한 날까지 붙습니다.'))
  kit.put('plain/desk/late.ts', late('days * 100'))
  kit.put('plain/rules/규정.md', text('# 규정', '', '## 연체료', '', '하루에 100원입니다. `GET /loans` 를 봅니다.'))
  const desk = await kit.addSource('plain/desk')
  const rules = await kit.addSource('plain/rules')
  const code = await kit.itemId('late.ts', desk)
  const project = await kit.project('안내 데스크', [desk])
  const doc = await kit.itemId('안내.md', desk)
  expect(lineWith((await read(project, doc)).head, code)).toMatch(/^ {2}확실: late\.ts 의 calcLateFee \(1번째 줄\)/)
  kit.put('plain/desk/late.ts', late('days * 200'))
  await receiveLater(desk)
  expect((await read(project, doc)).head).toContain(LATER)

  const onlyDocs = await kit.project('규정', [rules])
  const { head, isError } = await read(onlyDocs, await kit.itemId('규정.md', rules))
  expect(isError).toBe(false)
  expect(head).not.toContain(HEAD)
}, 60_000)
