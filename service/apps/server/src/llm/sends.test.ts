/**
 * 승인 화면에 적은 것(LLM_KIND_SENDS)과 실제로 보내는 글이 같은지 봅니다. 지어낸 도서관 대출 자료를 쓰고,
 * LLM 은 받은 글을 적어 두기만 하는 대역입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { v1, type ItemId, type RevisionId } from '@ragdb/contract'
import { createTempHome, openTestStore, type SeedItemInput, type TempHome, type TestStore } from '@ragdb/testkit'
import { createFakeExtractor, type FakeExtractor } from '../../../../packages/search/src/testing.ts'
import { createEgressGate } from '../egress.ts'
import type { LlmCaller } from './providers.ts'
import { createLlm, type Llm, type LlmSources } from './service.ts'

const TEST_KEY = 'sk-ant-test-0000000000000000-not-a-real-key'
/** 자료가 든 폴더. 보내는 글 어디에도 나오면 안 됩니다 */
const FOLDER = '대출관리/비공개 계약'

const ANSWERS: Record<string, unknown> = {
  action: { action: 'unplaced', name: null, category: null, reason: '근거', confidence: 'low' },
  description: { name: '연체료', description: '설명', reason: '근거', confidence: 'low' },
  summary: { summary: '요약', reason: '근거', confidence: 'low' },
  sentence: { sentence: '고친 문장', reason: '근거', confidence: 'low' },
}

let temp: TempHome
let t: TestStore
let extractor: FakeExtractor
let llm: Llm
let sent: string[]
let sources: LlmSources

beforeEach(async () => {
  temp = await createTempHome('ragdb-llm-sends-')
  t = await openTestStore({ home: temp.home })
  extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  sent = []
  sources = {} as LlmSources
  const caller = {
    host: () => 'llm.library.example',
    call: async (request: { model: string; user: string; schema: { properties?: Record<string, unknown> } }) => {
      sent.push(request.user)
      const key = Object.keys(ANSWERS).find((name) => Object.hasOwn(request.schema.properties ?? {}, name)) as string
      return { value: ANSWERS[key], model: request.model, inputTokens: 1, outputTokens: 1 }
    },
  } as unknown as LlmCaller
  llm = createLlm({ store: t.store, clock: t.clock, extractor, home: t.home, gate: createEgressGate({ store: t.store, clock: t.clock }), caller, sources })
  await llm.saveKey(t.scope, 'anthropic', TEST_KEY)
})

afterEach(async () => {
  await t.cleanup()
  await temp.cleanup()
})

async function add(name: string, text: string, over: Partial<SeedItemInput> = {}): Promise<ItemId> {
  const { item, revision } = await t.seed.item({ path: `${FOLDER}/${name}`, content: `${name}\n${text}`, ...over })
  await extractor.put(t.scope, revision.sha256, text)
  return item.id
}

async function sentFor(kind: v1.LlmKind, subject: string): Promise<string> {
  const ran = await llm.run(t.scope, { kind, subjects: [subject], approved: true, remember: false })
  expect([ran.failed, ran.skipped, ran.results.length]).toEqual([[], [], 1])
  return sent.at(-1) as string
}

/** 코드에서 뽑아 둔 이름 하나 */
async function named(itemId: ItemId, name: string, over: { kind?: 'function' | 'api'; key?: string; gone?: number } = {}): Promise<void> {
  const { current_revision_id } = await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', itemId).executeTakeFirstOrThrow()
  await t.store.write(async (trx) => {
    await trx.insertInto('code_name').values({ workspace_id: t.scope.workspaceId, item_id: itemId, revision_id: current_revision_id as RevisionId, kind: over.kind ?? 'function', name, name_key: over.key ?? name.toLowerCase(), line: 1, seen_at: 1, gone_at: over.gone ?? null }).execute()
  })
}

/** 어긋남 후보 하나. 근거와 추정은 어긋남 찾기가 적는 꼴 그대로입니다 */
async function driftOf(docId: ItemId, over: { evidence: string; suggestion: string | null; ref?: ItemId; status?: 'absent' | 'gone'; seq?: number }): Promise<void> {
  const { ref = null, status = 'absent', seq = 0, ...texts } = over
  const { current_revision_id } = await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', docId).executeTakeFirstOrThrow()
  await t.store.write(async (trx) => {
    await trx.insertInto('doc_mention').values({ workspace_id: t.scope.workspaceId, item_id: docId, revision_id: current_revision_id as RevisionId, seq, kind: 'function', name: 'calcFee', name_key: 'calcfee', line: 2, in_code: 1, status, confidence: 'high', ...texts, ref_item_id: ref, ref_line: null, ref_gone_at: null, decided_by: 'rule', resolved_at: 1 }).execute()
  })
  sources.driftDocs = async () => [{ itemId: docId, fileName: '대출 안내.md', findings: [{ seq, kind: 'function', name: 'calcFee', nameKey: 'calcfee', line: 2, status, lastSeen: null, ...texts }] }]
}

describe('폴더 이름은 보내지 않습니다', () => {
  it('질문의 답 제안: 보기 자료의 파일 이름과 글 앞부분만 갑니다', async () => {
    const id = await add('연체료 표.md', '하루 100원')
    sources.questions = async () => ({ questions: [{ id: 'q1', status: 'open', basis: 'name', word: '연체료', suggestedName: '연체료', count: 3, samples: [{ itemId: id, fileName: '연체료 표.md', path: `${FOLDER}/연체료 표.md` }] }] }) as never
    sources.overview = async () => ({ categories: [] }) as never
    const text = await sentFor('question-suggest', 'q1')
    expect([text.includes('연체료 표.md'), text.includes('하루 100원')]).toEqual([true, true])
    expect(text).not.toContain('비공개 계약')
  })

  it('카테고리 다듬기: 파일 이름만 가고, 폴더 이름이 든 생긴 까닭과 글은 가지 않습니다', async () => {
    const id = await add('연체료 표.md', '하루 100원')
    sources.categoryItems = async () => ({ category: { id: 'cat_fee', name: '연체료', basis: "폴더 '비공개 계약'에서 알아서 만듦", keywords: ['감면'], count: 1 }, rows: [{ itemId: id, fileName: '연체료 표.md', path: `${FOLDER}/연체료 표.md` }] }) as never
    const text = await sentFor('category-polish', 'cat_fee')
    expect([text.includes('연체료 표.md'), text.includes('감면')]).toEqual([true, true])
    expect(text).not.toContain('비공개 계약')
    expect(text).not.toContain('하루 100원')
  })

  it('폴더에서 만든 카테고리는 이름과 낱말이 폴더 이름일 수 있어, 승인 글이 그것을 알립니다', async () => {
    const id = await add('연체료 표.md', '하루 100원')
    sources.categoryItems = async () => ({ category: { id: 'cat_fee', name: '비공개 계약', basis: null, keywords: ['비공개 계약'], count: 1 }, rows: [{ itemId: id, fileName: '연체료 표.md', path: `${FOLDER}/연체료 표.md` }] }) as never
    expect(await sentFor('category-polish', 'cat_fee')).toContain('비공개 계약')
    const plan = await llm.plan(t.scope, { kind: 'category-polish', subjects: ['cat_fee'] })
    expect(plan.sends).toContain('폴더나 저장소 이름에서 온 것일 수 있음')
    expect(JSON.stringify(plan)).not.toMatch(/폴더 이름은 보내지 않/)
  })

  it('한 줄 요약: 파일 이름과 글만 갑니다', async () => {
    const text = await sentFor('item-summary', await add('연체료 표.md', '하루 100원'))
    expect([text.includes('연체료 표.md'), text.includes('하루 100원')]).toEqual([true, true])
    expect(text).not.toContain('비공개 계약')
  })

  it('고칠 문장 제안: 문서는 파일 이름으로 가고, 도구의 근거와 추정이 함께 간다고 알립니다', async () => {
    const doc = await add('대출 안내.md', '# 안내\ncalcFee 를 부릅니다')
    const code = await add('late-fee.ts', 'export function calcLateFee() {}', { path: 'loan-api/src/late-fee.ts' })
    await named(code, 'calcLateFee')
    await driftOf(doc, { ref: code, evidence: '이 이름은 없고, 한 낱말만 다른 calcLateFee 이 loan-api/src/late-fee.ts 1번째 줄에 있습니다.', suggestion: '비슷한 이름: calcLateFee' })
    const text = await sentFor('drift-fix', `${doc}|function|calcfee`)
    expect(text).toContain('대출 안내.md')
    expect(text).toContain('비슷한 이름: calcLateFee')
    expect(text).toContain('loan-api/src/late-fee.ts')
    expect(text).not.toContain('비공개 계약')
    const plan = await llm.plan(t.scope, { kind: 'drift-fix', subjects: [`${doc}|function|calcfee`] })
    expect(plan.sends).toContain('근거와 추정')
    expect(plan.sends).toContain('경로, 주소')
  })
})

describe('어긋남의 근거와 추정', () => {
  it('내보일 수 없는 자료의 경로가 든 것은 빼고 보냅니다', async () => {
    const doc = await add('대출 안내.md', '# 안내\ncalcFee 를 부릅니다')
    const hidden = await add('secret.ts', 'x', { path: 'loan-api/src/secret.ts', secretSuspect: true } as Partial<SeedItemInput>)
    // 받기는 경로를 받은 그대로 적으므로 장부에 역슬래시가 있을 수 있습니다.
    await t.store.write(async (trx) => { await trx.updateTable('item').set({ display_path: 'loan-api\\src\\secret.ts' }).where('id', '=', hidden).execute() })
    await driftOf(doc, { evidence: '전에는 loan-api/src/secret.ts 3번째 줄에 이 이름이 있었습니다.', suggestion: '같은 이름의 파일: loan-api/src/secret.ts' })
    const text = await sentFor('drift-fix', `${doc}|function|calcfee`)
    expect(text).toContain('calcFee 를 부릅니다')
    expect(text).not.toContain('secret.ts')
  })

  it('내보일 수 없는 코드에서 읽은 이름 · 주소 · 폴더는 경로가 없어도 보내지 않습니다', async () => {
    const hidden = await add('fee.ts', 'x', { path: 'loan-api/SecretVault/fee.ts', secretSuspect: true } as Partial<SeedItemInput>)
    const open = await add('card.ts', 'x', { path: 'loan-api/src/card.ts' })
    await named(hidden, 'renewLoanCards')
    await named(open, 'renewCard')
    const cases = [
      { ref: hidden, evidence: '이 주소는 POST 로만 등록되어 있습니다.', suggestion: '코드에 있는 것: POST /api/v1/vault/:id' },
      { ref: hidden, evidence: 'loan-api/secretvault/ 폴더의 다른 .ts 파일은 받았는데 이 파일은 없습니다.', suggestion: null },
      { ref: hidden, status: 'gone' as const, evidence: '이 폴더 아래의 파일이 모두 사라졌습니다.', suggestion: null },
      { evidence: '전에 있던 이 이름은 없어졌습니다.', suggestion: '비슷한 이름: renewLoanCards' },
      { ref: open, status: 'gone' as const, evidence: '전에는 loan-api/src/card.ts 1번째 줄에 이 이름이 있었습니다.', suggestion: '비슷한 이름: renewLoanCards' },
      { ref: open, evidence: 'Card 은 loan-api/src/card.ts 에 있지만, 그 안에 calcFee 이 없습니다.', suggestion: '비슷한 이름: renewLoanCards' },
    ]
    for (const [n, one] of cases.entries()) {
      const doc = await add(`안내${n}.md`, '# 안내\ncalcFee 를 부릅니다')
      await driftOf(doc, one)
      const text = await sentFor('drift-fix', `${doc}|function|calcfee`)
      expect([n, /vault|renewLoanCards/i.test(text)]).toEqual([n, false])
      expect([n, text.includes('전에는 코드에 있었는데')]).toEqual([n, 'status' in one && one.ref === open])
      expect([n, text.includes('loan-api/src/card.ts')]).toEqual([n, 'ref' in one && one.ref === open])
    }
    // 지금은 없는 이름과 모르는 꼴의 추정
    await named(open, 'oldRenew', { gone: 5 })
    for (const suggestion of ['비슷한 이름: oldRenew', '새로 생긴 꼴: oldRenew']) {
      const doc = await add(`안내 ${suggestion.length}.md`, '# 안내\ncalcFee 를 부릅니다')
      await driftOf(doc, { ref: open, evidence: '받은 코드에서 찾지 못했습니다.', suggestion })
      expect(await sentFor('drift-fix', `${doc}|function|calcfee`)).not.toContain('oldRenew')
    }
    const doc = await add('안내 끝.md', '# 안내\ncalcFee 를 부릅니다')
    await driftOf(doc, { ref: open, evidence: 'Card 은 loan-api/src/card.ts 에 있습니다.', suggestion: '비슷한 이름: renewCard' })
    expect(await sentFor('drift-fix', `${doc}|function|calcfee`)).toContain('비슷한 이름: renewCard')
    const logged = await t.store.db.selectFrom('egress_log').select('item_ids_json').execute()
    expect(logged.map((row) => row.item_ids_json).filter((ids) => ids?.includes(doc))).toEqual([JSON.stringify([doc, open])])
  })

  it('한 줄에 같은 열쇠의 이름이 둘이면 그 후보의 판정이 가리키는 코드를 봅니다', async () => {
    const hidden = await add('mark.ts', 'x', { path: 'loan-api/src/mark.ts', secretSuspect: true } as Partial<SeedItemInput>)
    const open = await add('card.ts', 'x', { path: 'loan-api/src/card.ts' })
    const doc = await add('안내.md', '# 안내\ncalcFee 를 부릅니다')
    await driftOf(doc, { ref: open, evidence: '첫째 후보', suggestion: null })
    await driftOf(doc, { seq: 1, ref: hidden, evidence: 'VaultMark 은 있지만 이 이름이 없습니다.', suggestion: null })
    expect(await sentFor('drift-fix', `${doc}|function|calcfee`)).not.toContain('VaultMark')
  })

  it('등록된 메서드는 내보여도 되는 코드의 것일 때만 보냅니다', async () => {
    const hidden = await add('admin.ts', 'x', { path: 'loan-api/src/admin.ts', secretSuspect: true } as Partial<SeedItemInput>)
    const open = await add('loan.ts', 'x', { path: 'loan-api/src/loan.ts' })
    const other = await add('return.ts', 'x', { path: 'loan-api/src/return.ts' })
    const key = '/api/v1/loans/:'
    await named(open, 'GET /api/v1/loans/:id', { kind: 'api', key })
    await named(other, 'PATCH,POST /api/v1/loans/:loanId', { kind: 'api', key })
    await named(hidden, 'DELETE /api/v1/loans/:id', { kind: 'api', key })
    const textOf = async (methods: string[]): Promise<string> => {
      const doc = await add(`안내 ${methods.length}.md`, '# 안내\ncalcFee 를 부릅니다')
      await driftOf(doc, { ref: open, evidence: `이 주소는 ${methods.join(' · ')} 로만 등록되어 있습니다.`, suggestion: `코드에 있는 것: ${methods.join(', ')} /api/v1/loans/:id` })
      return sentFor('drift-fix', `${doc}|function|calcfee`)
    }
    expect(await textOf(['DELETE', 'GET'])).not.toContain('DELETE')
    const shown = await textOf(['GET', 'PATCH', 'POST'])
    expect([shown.includes('GET · PATCH · POST 로만'), shown.includes('코드에 있는 것: GET, PATCH, POST')]).toEqual([true, true])
  })

  it('경로는 대소문자가 달라도 거르고, 이름만 겹치거나 같은 경로의 보이는 자료가 있으면 거르지 않습니다', async () => {
    const guess = async (n: number, path: string): Promise<string> => {
      const doc = await add(`안내${n}.md`, '# 안내\ncalcFee 를 부릅니다')
      await driftOf(doc, { evidence: '받은 자료에 이 경로의 파일이 없습니다.', suggestion: `같은 이름의 파일: ${path}, loan-api/src/book.ts` })
      return sentFor('drift-fix', `${doc}|function|calcfee`)
    }
    await add('Locker-Map.ts', 'x', { path: 'loan-api/src/Locker-Map.ts', secretSuspect: true } as Partial<SeedItemInput>)
    await add('card.ts', 'x', { path: 'card.ts', secretSuspect: true } as Partial<SeedItemInput>)
    await add('late-card.ts', 'x', { path: 'loan-api/src/late-card.ts' })
    expect(await guess(1, 'loan-api/src/locker-map.ts')).not.toContain('locker-map')
    expect(await guess(2, 'card.ts')).not.toContain('card.ts')
    expect(await guess(3, 'loan-api/src/late-card.ts')).toContain('loan-api/src/late-card.ts')
    expect(await guess(4, 'loan-api/src/open/card.ts')).toContain('loan-api/src/open/card.ts')

    // ASCII 가 아닌 대문자, 오른쪽 끝만 겹치는 이름
    await add('shelf.ts', 'x', { path: 'loan-api/ÜBER/shelf.ts', secretSuspect: true } as Partial<SeedItemInput>)
    await add('crate.ts', 'x', { path: 'loan-api/src/crate.ts', secretSuspect: true } as Partial<SeedItemInput>)
    expect(await guess(7, 'loan-api/ÜBER/shelf.ts')).not.toContain('shelf.ts')
    expect(await guess(8, 'loan-api/src/crate.tsx')).toContain('loan-api/src/crate.tsx')

    // 뗐다가 다른 자리에서 다시 넣은 자료: 지운 줄이 같은 경로로 남아 있습니다.
    const gone = await add('return.ts', 'x', { path: 'loan-api/src/return.ts' })
    await t.store.write(async (trx) => { await trx.updateTable('item').set({ deleted_at: 5 }).where('id', '=', gone).execute() })
    expect(await guess(5, 'loan-api/src/return.ts')).not.toContain('return.ts')
    const again = await add('return2.ts', 'x', { path: 'loan-api/src/return2.ts' })
    await t.store.write(async (trx) => { await trx.updateTable('item').set({ display_path: 'loan-api/src/return.ts' }).where('id', '=', again).execute() })
    expect(await guess(6, 'loan-api/src/return.ts')).toContain('loan-api/src/return.ts')
  })

  it("보내는 것을 바로 적기 전에 받은 '다시 묻지 않기'는 쓰지 않고 다시 묻습니다. 새로 받은 것은 쓰고, 풀면 둘 다 지웁니다", async () => {
    const doc = await add('대출 안내.md', '# 안내\ncalcFee 를 부릅니다')
    await driftOf(doc, { evidence: '받은 코드에서 찾지 못했습니다.', suggestion: null })
    const subjects = [`${doc}|function|calcfee`]
    await t.store.write(async (trx) => {
      for (const kind of ['drift-fix', 'item-summary']) await trx.insertInto('llm_consent').values({ workspace_id: t.scope.workspaceId, kind, granted_at: 1, member_id: null }).execute()
    })
    const consentOf = async (kind: string) => (await llm.status(t.scope)).kinds.find((row) => row.kind === kind)?.consentAt ?? null
    expect(await consentOf('drift-fix')).toBeNull()
    expect(await consentOf('item-summary')).not.toBeNull()
    expect((await llm.plan(t.scope, { kind: 'drift-fix', subjects })).standing).toBe(false)
    await expect(llm.run(t.scope, { kind: 'drift-fix', subjects, approved: false, remember: false })).rejects.toThrow('승인')
    expect(sent).toEqual([])

    await llm.run(t.scope, { kind: 'drift-fix', subjects, approved: true, remember: true })
    expect(await consentOf('drift-fix')).not.toBeNull()
    await llm.run(t.scope, { kind: 'drift-fix', subjects, approved: false, remember: false })
    expect(sent).toHaveLength(2)

    await llm.revokeConsent(t.scope, 'drift-fix')
    expect(await consentOf('drift-fix')).toBeNull()
    expect((await t.store.db.selectFrom('llm_consent').select('kind').execute()).map((row) => row.kind)).toEqual(['item-summary'])
  })
})
