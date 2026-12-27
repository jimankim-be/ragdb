/**
 * 잇기 · 방향 · 글 짓기 · 관문을 모두 이은 read_item. 지어낸 도서관 저장소를 실제로 받고 고쳐 받습니다. 포트는 열지 않습니다.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, SourceId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { createQueries } from '@ragdb/queries'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { createDrift } from '../../drift/drift.ts'
import { createEgressGate } from '../../egress.ts'
import { assembleServices, type Services } from '../../main.ts'
import { createMcpTools } from '../../mcp/tools.ts'

const DAY = 86_400_000
const DOC = 'docs/대출-흐름.md'
const LATE = 'src/fee/late.ts'
const CANCEL = 'src/hold/cancel.ts'
const OTHER = 'src/old/cancel.ts'
const HEAD = '[이 글의 절이 말하는 코드'
const late = (body: string): string => `export function calcLateFee(days: number): number {\n  return ${body}\n}\n`

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>
let source: SourceId
let projectId: string
let scope: Scope

async function head(path: string, args: Record<string, unknown> = {}): Promise<string> {
  const { store, search, extractor, clock } = kit.services
  const tools = createMcpTools({ store, search, extractor, queries: createQueries({ store, clock }), gate: createEgressGate({ store, clock }), scope, project: { id: scope.projectId as ProductProjectId, drift: createDrift({ store, search, extractor, clock }), clock } })
  const { text, isError } = await tools.call('read_item', { itemId: await kit.itemId(path), ...args }, '시험')
  expect(isError).toBe(false)
  return text.split('\n---\n')[0] as string
}
const hold = async (path: string, on: boolean): Promise<void> => {
  const itemId: ItemId = await kit.itemId(path)
  await kit.services.store.write((trx) => trx.updateTable('item').set({ quarantine_reason: (on ? 'read-failed' : null) as never, quarantined_at: on ? 1 : null }).where('id', '=', itemId).execute())
}

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
  kit.repo('loan-api')
  kit.put(`loan-api/${LATE}`, late('days * 100'))
  kit.put(`loan-api/${CANCEL}`, 'export function cancelHold(): void {}\n')
  kit.put(`loan-api/${OTHER}`, 'export const nothing = 1\n')
  kit.put(`loan-api/${DOC}`, ['# 대출 흐름', '', '## 연체료 계산', '', '`src/fee/late.ts` 의 `calcLateFee` 로 하루 100원씩 셉니다.', '', '## 예약 취소', '', '취소는 `cancel.ts` 에서 합니다.', ''].join('\n'))
  source = await kit.addSource('loan-api')
  projectId = await kit.project('대출 관리', [source])
  scope = withProject(kit.scope, projectId as ProductProjectId)
}, 120_000)

afterAll(async () => {
  await kit?.close()
})

it('처음 받은 문서에는 코드의 자리만 나오고, 코드 파일에는 그 절이 나옵니다', async () => {
  const text = await head(DOC)
  expect(text).toContain(HEAD)
  expect(text).toContain('「연체료 계산」')
  expect(text).toMatch(new RegExp(`확실: \\S*${LATE} 의 calcLateFee \\(1번째 줄\\) ${await kit.itemId(LATE)} — 같은 절에 파일과 이름이 적힘`))
  expect(text).not.toContain('코드가 뒤에 바뀜')
  const code = await head(LATE)
  expect(code).toContain('[이 파일을 말하는 문서의 절')
  expect(code).toContain(`${await kit.itemId(DOC)} ${DOC}`)
  expect(code).toContain('「연체료 계산」 (확실)')
})

it('같은 이름의 파일 둘 가운데 하나를 격리했다 풀면 확실과 아마가 바로 바뀝니다', async () => {
  const cancelLine = async (): Promise<string> => (await head(DOC, { startLine: 7 })).split('\n').filter((one) => one.includes('cancel.ts')).join('\n')
  expect(await cancelLine()).not.toContain('확실')
  await hold(OTHER, true)
  const alone = await cancelLine()
  await hold(OTHER, false)
  expect(alone).toMatch(new RegExp(`확실: \\S*${CANCEL}`))
  expect(alone).not.toContain(OTHER)
  expect(await cancelLine()).not.toContain('확실')
})

it('코드만 바꿔 받으면 코드가 뒤에 바뀜이 나오고, 문서를 고치면 사라집니다', async () => {
  kit.put(`loan-api/${LATE}`, late('Math.min(3000, days * 100)'))
  kit.advance(2 * DAY)
  await kit.receive(source)
  const text = await head(DOC)
  expect(text).toMatch(/코드가 뒤에 바뀜: 이 절은 그대로인데 \d{4}-\d\d-\d\d에 받은 코드부터 calcLateFee 의 정의가 다릅니다\./)
  expect(await head(DOC, { startLine: 7 })).not.toContain('코드가 뒤에 바뀜')

  kit.put(`loan-api/${DOC}`, '# 대출 흐름\n\n## 연체료 계산\n\n`src/fee/late.ts` 의 `calcLateFee` 로 셉니다. 3,000원까지만 붙습니다.\n')
  kit.advance(2 * DAY)
  await kit.receive(source)
  const fixed = await head(DOC)
  expect(fixed).toContain('의 calcLateFee (1번째 줄)')
  expect(fixed).not.toContain('코드가 뒤에 바뀜')
})

it('이름을 아직 뽑지 않은 코드가 있거나 이 문서를 아직 견주지 않았으면 덜 나왔을 수 있다고 밝힙니다', async () => {
  const MORE = '아직 견주는 중이라 덜 나왔을 수 있습니다.'
  const { store } = kit.services
  expect(await head(DOC)).not.toContain(MORE)
  for (const [path, role] of [[CANCEL, 'code'], [DOC, 'resolve']] as const) {
    const itemId = await kit.itemId(path)
    const row = await store.db.selectFrom('drift_scan').selectAll().where('item_id', '=', itemId).where('role', '=', role).executeTakeFirstOrThrow()
    await store.write((trx) => trx.deleteFrom('drift_scan').where('item_id', '=', itemId).where('role', '=', role).execute())
    expect([path, (await head(DOC)).includes(MORE)]).toEqual([path, true])
    await store.write((trx) => trx.insertInto('drift_scan').values(row).execute())
  }
  // 이 프로젝트에 잇지 않은 자료의 것은 말하지 않습니다.
  kit.put('other/src/away.ts', 'export function openAway(): void {}\n')
  const away = await kit.addSource('other')
  await store.write((trx) => trx.deleteFrom('drift_scan').where('item_id', 'in', trx.selectFrom('item').select('id').where('source_id', '=', away)).execute())
  expect(await head(DOC)).not.toContain(MORE)
})
