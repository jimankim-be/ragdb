/** 문서의 절 → 코드, 코드 → 문서의 절. 지어낸 도서관 저장소를 실제로 받아서 봅니다. 포트는 열지 않습니다. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProductProjectId, SourceId } from '@ragdb/contract'
import { withProject, type Extractor, type Scope } from '@ragdb/core'
import { LEDGER_TABLES } from '@ragdb/store'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'
import { isUnsettled } from './find.ts'
import { linksOfDoc, sectionsOfCode } from './links.ts'
import type { SectionDeps } from './types.ts'

const ALL = { from: 1, to: 1_000_000 }

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>
let deps: SectionDeps
let scope: Scope
let api: SourceId
let web: SourceId
let docs: SourceId
/** 읽은 글의 수 */
let reads = 0

const text = (...lines: string[]): string => `${lines.join('\n')}\n`

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
  kit.repo('loan-api', 'https://git.library.example/library/loan-api.git')
  kit.put('loan-api/src/fee/late.ts', text('export const LATE_FEE_MAX = 3000', '', 'export function calcLateFee(days: number): number {', '  return days * 100', '}', '', 'export interface LateFeeView {', '  overdueDays: number', '}'))
  kit.put('loan-api/src/loans/service.ts', text('export class LoanService {', '  cancelAll(id: string): void {', '    drop(id)', '  }', '}', '', 'export class HoldService {', '  cancelAll(id: string): void {', '    drop(id)', '  }', '  cancelHold(id: string): void {', '    drop(id)', '  }', '}'))
  kit.put('loan-api/src/loans/routes.ts', text("import express from 'express'", 'const router = express.Router()', "router.get('/loans', listLoans)", "router.post('/loans', createLoan)", "router.get('/loans/:id/fee', showLateFee)", 'function showLateFee(): void {}'))
  kit.put('loan-api/src/notice/mail.ts', text('export function sendDueNotice(to: string): void {}', 'export function formatNotice(): string {', "  return ''", '}'))
  kit.put('loan-api/src/notice/sms.ts', text('export function formatNotice(): string {', "  return ''", '}'))
  kit.put('loan-api/src/shelves.ts', text("import express from 'express'", 'const router = express.Router()', "router.route('/shelves')", '  .get(listShelves)', '  .post(addShelf)'))
  kit.put('loan-api/src/net/worker.js', text('async function getAnswer(event) {', '  return event', '}'))
  kit.put('loan-api/src/net/reply.ts', text("import { getAnswer } from 'net-kit'", 'export const reply = () => getAnswer()'))
  kit.put('loan-api/src/net/fee-rows.ts', text('export function readFees() {', '  const loadRows = () => []', '  return loadRows()', '}'))
  kit.put('loan-api/src/store/rows.ts', text('export function loadRows() {', '  return [1]', '}'))
  kit.put('loan-api/tests/helpers.ts', text('export function seedLoans(): void {}'))
  kit.put('loan-api/config/settings.json', '{ "loanDays": 14 }\n')
  for (let at = 0; at < 21; at += 1) kit.put(`loan-api/src/jobs/job${at}.ts`, text(`export const name${at} = ${at}`, 'export function runNightly(): void {}'))
  kit.put('loan-api/docs/대출-흐름.md', text(
    '# 대출 흐름',
    '',
    '## 연체료 계산',
    '',
    '`src/fee/late.ts` 의 `calcLateFee` 로 셉니다. `calclatefee` 가 아닙니다. 칸은 `overdueDays`, 윗선은 `LATE_FEE_MAX` 입니다.',
    '',
    '## 예약 취소',
    '',
    '`src/loans/service.ts` 의 `cancelAll` 과 `cancelHold` 를 부릅니다. 목록은 `GET /loans` 입니다.',
    '',
    '## 알림',
    '',
    '`sendDueNotice` 를 부르고 `formatNotice` 로 글을 만듭니다. 매일 `runNightly` 가 돕니다.',
    '',
    '## 화면',
    '',
    '`openLoanDialog` 를 씁니다. 시험은 `seedLoans` 로 준비합니다. VS Code 의 `settings.json` 을 고칩니다. `zebraQueue` 도 있습니다.',
    '',
    '## 앞으로 할 것',
    '',
    '### 새 계산',
    '',
    '`calcLateFee` 를 둘로 나눕니다.',
  ))
  kit.put('loan-api/docs/변경 이력.md', text('# 변경 이력', '', '`src/fee/late.ts` 의 `calcLateFee` 를 고쳤습니다.'))
  kit.repo('loan-web')
  kit.put('loan-web/src/dialog.ts', text('export function openLoanDialog(): void {}'))
  kit.put('loan-web/src/api.ts', text("export const load = () => fetch('/api/loans')"))
  kit.repo('zebra')
  kit.put('zebra/src/zebra.ts', text('export function zebraQueue(): void {}'))
  kit.put('guides/안내.md', text('# 안내', '', '`GET /loans` 는 바깥 서비스의 것입니다.', '', '## 연체료', '', '`loan-api/src/fee/late.ts` 의 `calcLateFee()` 입니다.', '', '## 주소', '', '`src/loans/routes.ts` 와 `loan-api/src/loans/routes.ts` 의 `GET /loans/{id}/fee` 입니다.', '', '## 이름만', '', '`calcLateFee`'))
  api = await kit.addSource('loan-api')
  web = await kit.addSource('loan-web')
  docs = await kit.addSource('guides')
  await kit.project('얼룩말', [await kit.addSource('zebra')])
  scope = withProject(kit.scope, (await kit.project('대출 관리', [api, web, docs])) as ProductProjectId)
  const real = kit.services.extractor
  deps = { store: kit.services.store, clock: kit.clock, extractor: { readText: (...args: Parameters<Extractor['readText']>) => ((reads += 1), real.readText(...args)) } }
}, 180_000)

afterAll(async () => {
  await kit?.close()
})

/** 절마다 '이름 까닭 자리…'. 끝의 * 는 방향을 볼 수 있는 이음 */
async function linksIn(path: string, source?: SourceId, within = scope): Promise<Record<string, string[]>> {
  const sections = await linksOfDoc(deps, within, await kit.doc(path, source), ALL)
  return Object.fromEntries(sections.map((one) => [one.title ?? '(머리)', one.links.map((link) => `${link.name} ${link.why} ${link.at.map((at) => `${at.repoLabel ?? '-'}/${at.path}${at.line === null ? '' : `:${at.line}`}`).join(' ')}${link.traceable ? '*' : ''}`)]))
}

describe('문서의 절 → 코드', () => {
  it('확실 · 아마 · 적지 않는 것을 가립니다', async () => {
    expect(await linksIn('docs/대출-흐름.md')).toEqual({
      '대출 흐름': [],
      '연체료 계산': ['src/fee/late.ts path loan-api/src/fee/late.ts', 'calcLateFee name-in-file loan-api/src/fee/late.ts:3*'],
      // 한 파일에 같은 이름의 메서드가 둘이면 줄을 적지 않고 방향도 보지 않습니다.
      '예약 취소': ['src/loans/service.ts path loan-api/src/loans/service.ts', 'cancelAll name-in-file loan-api/src/loans/service.ts', 'cancelHold name-in-file loan-api/src/loans/service.ts:11*', 'GET /loans api loan-api/src/loans/routes.ts:3*'],
      알림: ['sendDueNotice name-only loan-api/src/notice/mail.ts:1', 'formatNotice many loan-api/src/notice/mail.ts:2 loan-api/src/notice/sms.ts:1'],
      화면: ['settings.json name-only loan-api/config/settings.json', 'openLoanDialog other-repo loan-web/src/dialog.ts:1'],
      '앞으로 할 것': [],
      '새 계산': [],
    })
  })

  it('저장소 밖의 문서는 짧은 주소를 적지 않고, 저장소 이름으로 시작한 경로를 확실로 봅니다', async () => {
    expect(await linksIn('안내.md', docs)).toEqual({
      안내: [],
      연체료: ['loan-api/src/fee/late.ts path loan-api/src/fee/late.ts', 'calcLateFee name-in-file loan-api/src/fee/late.ts:3*'],
      주소: ['loan-api/src/loans/routes.ts path loan-api/src/loans/routes.ts', 'GET /loans/{id}/fee api loan-api/src/loans/routes.ts:5*'],
      이름만: ['calcLateFee name-only loan-api/src/fee/late.ts:3'],
    })
  })

  it('한 파일에 메서드가 여럿인 주소는 그 메서드의 줄을 적고, 한 줄에 묶어 등록한 것은 줄을 적지 않습니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const link = async (written: string) => (await linksOfDoc(deps, scope, { ...doc, text: `${written}\n` }, ALL))[0]?.links.map((one) => [one.name, one.why, one.at[0]?.line, one.traceable])
    expect(await link('GET /loans 와 POST /loans')).toEqual([['GET /loans', 'api', 3, true], ['POST /loans', 'api', 4, true]])
    expect(await link('GET /shelves')).toEqual([['GET /shelves', 'api', null, false]])
  })

  it('이름이 적힌 줄에 다른 파일이 적혀 있으면 앞줄의 파일 안에 있어도 아마입니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const links = async (...lines: string[]) => (await linksOfDoc(deps, scope, { ...doc, text: text(...lines) }, ALL))[0]?.links.map((one) => `${one.name} ${one.why}`)
    expect(await links('일꾼은 `src/net/worker.js` 입니다.', '`src/net/reply.ts` 가 바깥 묶음의 `getAnswer` 를 씁니다.')).toEqual(['src/net/worker.js path', 'src/net/reply.ts path', 'getAnswer name-only'])
    // 그 줄에 함께 적혔거나, 파일이 적히지 않은 줄이거나, 다른 문서만 적힌 줄이면 그대로 확실합니다.
    expect(await links('`src/net/worker.js` 와 `src/net/reply.ts` 의 `getAnswer`')).toContain('getAnswer name-in-file')
    expect(await links('`src/net/worker.js` 입니다.', '`getAnswer` 를 씁니다.')).toContain('getAnswer name-in-file')
    expect(await links('`src/net/worker.js` 입니다.', '`docs/대출-안내.md` 에 적은 `getAnswer` 입니다.')).toContain('getAnswer name-in-file')
  })

  it('같은 절에 끝만 맞은 파일에도 그 이름의 정의가 있으면 하나로 정하지 않습니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const [section] = await linksOfDoc(deps, scope, { ...doc, text: '`src/net/fee-rows.ts` 는 `store/rows.ts` 의 `loadRows` 로 읽습니다.\n' }, ALL)
    expect(section?.links.map((one) => [one.name, one.why, one.at.map((at) => at.path)])).toEqual([
      ['src/net/fee-rows.ts', 'path', ['src/net/fee-rows.ts']],
      ['store/rows.ts', 'path-end', ['src/store/rows.ts']],
      ['loadRows', 'many', ['src/net/fee-rows.ts', 'src/store/rows.ts']],
    ])
  })

  it('가짜 서버를 말하는 절의 주소는 진짜 서버의 파일에 확실로 잇지 않습니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const why = async (...lines: string[]) => (await linksOfDoc(deps, scope, { ...doc, text: text(...lines) }, ALL)).at(-1)?.links.map((one) => one.why)
    expect(await why('# 가짜 서버', '', '## 목록', '', '`GET /loans` 는 지어낸 책 셋을 돌려줍니다.')).toEqual(['name-only'])
    expect(await why('# 서버', '', '## 목록', '', '`GET /loans` 는 빌린 책을 돌려줍니다.')).toEqual(['api'])
  })

  it('시간이 넘치면 남은 절을 건너뛰고 다 보지 못했음을 밝힙니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const cut = await linksOfDoc(deps, scope, doc, ALL, kit.clock.now() - 1)
    expect(cut.length).toBeGreaterThan(3)
    expect(cut.every((one) => one.links.length === 0)).toBe(true)
    expect(cut.some((one) => one.skipped === true)).toBe(true)
    expect((await linksOfDoc(deps, scope, doc, ALL)).some((one) => one.skipped === true)).toBe(false)
  })

  it('걸친 절만, 이음이 없는 절도 냅니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    expect((await linksOfDoc(deps, scope, doc, { from: 1, to: 3 })).map((one) => [one.title, one.links.length])).toEqual([['대출 흐름', 0], ['연체료 계산', 2]])
    expect(await linksOfDoc(deps, scope, doc, { from: 900, to: 999 })).toEqual([])
  })

  it('바뀐 내역, 기본 프로젝트, 프로젝트를 고르지 않은 범위에는 이음이 없습니다', async () => {
    expect(await linksIn('docs/변경 이력.md')).toEqual({})
    expect(await linksIn('docs/대출-흐름.md', api, kit.scope)).toEqual({})
    const basic = await kit.services.store.db.selectFrom('project').select('id').where('is_default', '=', 1).executeTakeFirstOrThrow()
    expect(await linksIn('docs/대출-흐름.md', api, withProject(kit.scope, basic.id))).toEqual({})
  })

  it('후보가 21곳인 이름은 코드를 열지 않습니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    reads = 0
    const [section] = await linksOfDoc(deps, scope, { ...doc, text: '`runNightly` 가 돕니다.\n' }, ALL)
    expect([section?.links, reads]).toEqual([[], 0])
  })

  it('같은 이름의 파일 하나를 격리했다 풀면 확실과 아마가 바로 바뀌고, 숨은 자료는 나오지 않습니다', async () => {
    const doc = { ...(await kit.doc('docs/대출-흐름.md')), text: '`mail.ts` 와 `sms.ts`, `formatNotice` 입니다.\n' }
    const why = async () => (await linksOfDoc(deps, scope, doc, ALL))[0]?.links.map((one) => [one.name, one.why, one.at.length])
    const hide = async (reason: 'secret' | null) => {
      const itemId = await kit.itemId('src/notice/sms.ts')
      await kit.services.store.write((trx) => trx.updateTable('item').set({ quarantine_reason: reason as never }).where('id', '=', itemId).execute())
    }
    const open = [['mail.ts', 'file-name', 1], ['sms.ts', 'file-name', 1], ['formatNotice', 'many', 2]]
    expect(await why()).toEqual(open)
    await hide('secret')
    try {
      expect(await why()).toEqual([['mail.ts', 'file-name', 1], ['formatNotice', 'name-in-file', 1]])
    } finally {
      await hide(null)
    }
    expect(await why()).toEqual(open)
  })

  it('클래스와 함께 적힌 이름은 그 클래스가 있는 파일에서만 찾습니다', async () => {
    const doc = await kit.doc('docs/대출-흐름.md')
    const links = async (written: string) => (await linksOfDoc(deps, scope, { ...doc, text: `${written}\n` }, ALL))[0]?.links.map((one) => `${one.name} ${one.why}`)
    expect(await links('`src/loans/service.ts` 의 `HoldService.cancelHold()`')).toEqual(['src/loans/service.ts path', 'HoldService name-in-file', 'cancelHold name-in-file'])
    expect(await links('`src/loans/service.ts` 와 `StoreService.cancelHold()`')).toEqual(['src/loans/service.ts path'])
  })
})

describe('같은 저장소의 다른 벌', () => {
  it('저장소 밖의 문서에는 둘 다 적되 새 벌을 앞에 두고 옛 벌임을 밝힙니다', async () => {
    kit.repo('loan-api-old', 'https://git.library.example/library/loan-api.git')
    kit.put('loan-api-old/src/fee/late.ts', text('export function calcLateFee(days: number): number {', '  return days * 50', '}'))
    const old = await kit.addSource('loan-api-old')
    const db = kit.services.store.db
    await kit.services.store.write(async (trx) => {
      await trx.updateTable('git_repo').set({ last_commit_at: 1000 }).where('source_id', '=', old).execute()
      await trx.updateTable('git_repo').set({ last_commit_at: 2000 }).where('source_id', '=', api).execute()
    })
    const both = withProject(kit.scope, (await kit.project('두 벌', [api, old, docs])) as ProductProjectId)
    const section = (await linksOfDoc(deps, both, await kit.doc('안내.md', docs), ALL)).find((one) => one.title === '이름만')
    expect(section?.links.map((one) => [one.why, one.at.map((at) => [at.repoLabel, at.olderCopy])])).toEqual([['many', [['loan-api', false], ['loan-api-old', true]]]])
    expect(await db.selectFrom('git_repo').select('id').execute()).toHaveLength(4)
  })
})

describe('코드 → 문서의 절', () => {
  const told = async (path: string, max = 5, within = scope) => (await sectionsOfCode(deps, within, await kit.itemId(path, api), max)).map((one) => `${one.path} ${one.section.from}~${one.section.to} ${one.section.title}`)

  it('확실로 말하는 절만, max 개까지 냅니다', async () => {
    expect(await told('src/fee/late.ts')).toEqual(['docs/대출-흐름.md 3~6 연체료 계산', '안내.md 5~8 연체료'])
    expect(await told('src/fee/late.ts', 1)).toHaveLength(1)
    expect(await told('src/loans/routes.ts')).toEqual(['docs/대출-흐름.md 7~10 예약 취소', '안내.md 9~12 주소'])
    // 이름 하나만 맞은 것은 적지 않습니다.
    expect(await told('src/notice/mail.ts')).toEqual([])
    expect(await told('src/fee/late.ts', 5, kit.scope)).toEqual([])
  })
})

it('받는 중이거나 읽는 중인 코드가 있으면 덜 나온 것으로 보고, 기다려도 나오지 않을 것은 세지 않습니다', async () => {
  const { store } = kit.services
  const doc = await kit.itemId('docs/대출-흐름.md')
  const code = await kit.itemId('src/notice/mail.ts')
  const zebra = await store.db.selectFrom('project').select('id').where('name', '=', '얼룩말').executeTakeFirstOrThrow()
  const horse = await kit.itemId('src/zebra.ts')
  const unsettled = async () => [await isUnsettled(store.db, scope, doc), await isUnsettled(store.db, withProject(kit.scope, zebra.id), horse)]
  const base = (await unsettled())[1]
  const { batch_id: batch } = await store.db.selectFrom('batch').select('id as batch_id').where('source_id', '=', api).executeTakeFirstOrThrow()
  /** 끝난 일 하나를 아직 남은 것으로 되돌립니다. 일꾼이 집지 않게 먼 뒤로 미룹니다 */
  const wait = (kind: 'receive_files' | 'extract_blob', on: boolean) =>
    store.write((trx) => trx.updateTable('job').set({ status: on ? 'queued' : 'done', run_after: Date.now() * 2 }).where('batch_id', '=', batch).where('kind', '=', kind).execute())
  expect(await unsettled()).toEqual([false, base])
  await wait('receive_files', true)
  expect(await unsettled()).toEqual([true, base])
  await wait('receive_files', false)

  const { sha256 } = await store.db.selectFrom('item_revision').select('sha256').where('item_id', '=', code).executeTakeFirstOrThrow()
  const scan = await store.db.selectFrom('drift_scan').selectAll().where('item_id', '=', code).execute()
  const read = (status: 'done' | 'stale' | 'failed') => store.write((trx) => trx.updateTable('derivation').set({ status }).where('kind', '=', 'text').where('input_key', '=', sha256).execute())
  await store.write((trx) => trx.deleteFrom('drift_scan').where('item_id', '=', code).execute())
  try {
    // 읽는 일이 남아 있지 않으면 기다려도 나오지 않습니다.
    await read('stale')
    expect((await unsettled())[0]).toBe(false)
    await wait('extract_blob', true)
    expect((await unsettled())[0]).toBe(true)
    await read('failed')
    expect((await unsettled())[0]).toBe(false)
  } finally {
    await wait('extract_blob', false)
    await read('done')
    await store.write((trx) => trx.insertInto('drift_scan').values(scan).execute())
  }
  expect((await unsettled())[0]).toBe(false)
})

it('읽기만 합니다: 장부의 모든 표가 그대로입니다', async () => {
  const db = kit.services.store.db
  const dump = async () => Object.fromEntries(await Promise.all(LEDGER_TABLES.map(async (table) => [table, JSON.stringify(await db.selectFrom(table).selectAll().execute())] as const)))
  const before = await dump()
  await linksIn('docs/대출-흐름.md')
  await sectionsOfCode(deps, scope, await kit.itemId('src/fee/late.ts', api), 5)
  expect(await dump()).toEqual(before)
})
