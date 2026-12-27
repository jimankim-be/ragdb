/**
 * 격리 구역 시험 — 장부는 실제(임시 폴더), 읽기와 낱말 색인 포트는 대역입니다.
 * 표본 값은 모두 지어낸 것입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { failed, ok, type Extractor, type SearchIndex } from '@ragdb/core'
import { openTestStore, sha256Hex, type SeededItem, type TestStore } from '@ragdb/testkit'
import { createQuarantine, type Quarantine } from './quarantine.ts'

/** 검증 숫자가 맞는 가상의 주민등록번호 꼴 */
function fakeRrn(first12: string): string {
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (weights[i] as number)
  return `${first12.slice(0, 6)}-${first12.slice(6)}${(11 - (sum % 11)) % 10}`
}

const RRN = fakeRrn('900101123456')
const MEMBER_LIST = `# 회원 명부\n\n이름: 김가상\n주민번호: ${RRN}\n`
const CONTACTS = [1, 2, 3, 4, 5].map((n) => `회원${n} 010-2000-000${n}`).join('\n')
const NOTICE = '반납 안내\n문의: help@library.example\n'
const AWS_KEY = `AKIA${'EXAMPLE'.padEnd(16, 'X')}`

let t: TestStore
let quarantine: Quarantine
/** sha256 → 읽어 낸 글 */
let texts: Map<string, string>
let calls: { indexed: string[]; removed: string[] }

async function seedText(path: string, content: string, over: Partial<Parameters<TestStore['seed']['item']>[0]> = {}): Promise<SeededItem> {
  texts.set(sha256Hex(content), content)
  return t.seed.item({ path, content, ...over })
}

async function itemOf(id: string) {
  return t.store.db.selectFrom('item').select(['secret_suspect', 'sensitivity_decision', 'quarantine_reason', 'quarantined_at']).where('id', '=', id as never).executeTakeFirstOrThrow()
}

beforeEach(async () => {
  t = await openTestStore()
  texts = new Map()
  calls = { indexed: [], removed: [] }
  const extractor = {
    readText: async (_scope: unknown, sha256: string) => {
      const text = texts.get(sha256)
      return text === undefined ? failed('not_found', '읽어 낸 글이 없습니다') : ok({ text, derivationId: 'drv_x', outputPath: 'x' })
    },
  } as unknown as Extractor
  const search = {
    indexRevision: async (_scope: unknown, revisionId: string) => {
      calls.indexed.push(revisionId)
      return ok({ indexed: true, skipped: null })
    },
    removeUnits: async (_scope: unknown, selector: { itemId?: string }) => {
      calls.removed.push(selector.itemId ?? '')
      return ok({ removed: 1 })
    },
  } as unknown as SearchIndex
  quarantine = createQuarantine({ store: t.store, extractor, search, clock: t.clock })
})

afterEach(async () => {
  await t.cleanup()
})

describe('검사(screenContent)', () => {
  it('주민등록번호 꼴이 든 자료는 민감정보 의심으로 격리되고, 장부에는 가린 값과 줄 번호만 남습니다', async () => {
    const seeded = await seedText('회원/명부.md', MEMBER_LIST)
    const result = await quarantine.screenContent(t.scope, seeded.revision.sha256)
    expect(result).toEqual({ held: 1, blocked: 1 })
    expect(await itemOf(seeded.item.id)).toMatchObject({ secret_suspect: 0, sensitivity_decision: 'pending', quarantine_reason: 'sensitive' })
    expect(calls.removed).toEqual([seeded.item.id])

    const findings = await t.store.db.selectFrom('content_finding').selectAll().execute()
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ rule_id: 'kr-rrn', type: 'rrn', kind: 'sensitive', detector: 'rule', active: 1, hit_count: 1 })
    expect(JSON.parse(findings[0]?.samples_json ?? '[]')).toEqual([{ line: 4, masked: '90****-*******' }])
    expect(JSON.stringify(findings)).not.toContain(RRN)
  })

  it('문의처 한 줄(전자우편 하나)은 후보로만 남고 격리하지 않습니다', async () => {
    const seeded = await seedText('메모/반납 안내.md', NOTICE)
    expect(await quarantine.screenContent(t.scope, seeded.revision.sha256)).toEqual({ held: 0, blocked: 0 })
    expect(await itemOf(seeded.item.id)).toMatchObject({ secret_suspect: 0, sensitivity_decision: null, quarantine_reason: null })
    const findings = await t.store.db.selectFrom('content_finding').select(['rule_id', 'active']).execute()
    expect(findings).toEqual([{ rule_id: 'email-address', active: 0 }])
  })

  it('비밀 값은 비밀 의심으로 격리되고, 건수가 자료 판에도 적힙니다', async () => {
    const seeded = await seedText('설정/backup.conf', `aws_key = ${AWS_KEY}\n`)
    await quarantine.screenContent(t.scope, seeded.revision.sha256)
    expect(await itemOf(seeded.item.id)).toMatchObject({ secret_suspect: 1, sensitivity_decision: 'pending', quarantine_reason: 'secret' })
    const revision = await t.store.db.selectFrom('item_revision').select('secret_findings_json').where('id', '=', seeded.revision.id).executeTakeFirstOrThrow()
    expect(JSON.parse(revision.secret_findings_json ?? '[]')).toEqual([{ ruleId: 'aws-access-key-id', type: 'api-key', count: 1 }])
  })
})

describe('결정(decide)', () => {
  it("'괜찮음'은 자료를 풀어 색인에 넣고, 같은 내용을 다시 검사해도(다시 받기) 결정이 남습니다", async () => {
    const seeded = await seedText('회원/명부.md', MEMBER_LIST)
    await quarantine.screenContent(t.scope, seeded.revision.sha256)

    const result = await quarantine.decide(t.scope, [seeded.item.id], 'keep')
    expect(result).toEqual({ changed: 1, skipped: 0, indexed: 1, unindexed: 0 })
    expect(calls.indexed).toEqual([seeded.revision.id])
    expect(await itemOf(seeded.item.id)).toMatchObject({ secret_suspect: 0, sensitivity_decision: 'keep', quarantine_reason: null, quarantined_at: null })

    expect(await quarantine.screenContent(t.scope, seeded.revision.sha256)).toEqual({ held: 0, blocked: 0 })
    expect(await itemOf(seeded.item.id)).toMatchObject({ sensitivity_decision: 'keep', quarantine_reason: null })
    const log = await t.store.db.selectFrom('quarantine_decision').select(['seq', 'decision', 'rule_ids_json']).execute()
    expect(log).toEqual([{ seq: 1, decision: 'keep', rule_ids_json: '["kr-rrn"]' }])
  })

  it('내용이 바뀌어도 같은 종류만 걸리면 결정이 남고, 새 종류가 걸리면 다시 묻습니다', async () => {
    const seeded = await seedText('회원/명부.md', MEMBER_LIST)
    await quarantine.screenContent(t.scope, seeded.revision.sha256)
    await quarantine.decide(t.scope, [seeded.item.id], 'keep')

    const more = `${MEMBER_LIST}이름: 이가상\n주민번호: ${fakeRrn('850505212345')}\n`
    texts.set(sha256Hex(more), more)
    const second = await t.seed.revision(seeded.item.id, { content: more })
    await quarantine.screenContent(t.scope, second.sha256)
    expect(await itemOf(seeded.item.id)).toMatchObject({ sensitivity_decision: 'keep', quarantine_reason: null })

    const withKey = `${more}aws_key = ${AWS_KEY}\n`
    texts.set(sha256Hex(withKey), withKey)
    const third = await t.seed.revision(seeded.item.id, { content: withKey })
    await quarantine.screenContent(t.scope, third.sha256)
    expect(await itemOf(seeded.item.id)).toMatchObject({ secret_suspect: 1, sensitivity_decision: 'pending', quarantine_reason: 'secret' })
  })

  it("'계속 가림'은 격리를 유지하고, 되돌리면 결정 전으로 돌아갑니다. 걸린 것이 없는 자료는 건너뜁니다", async () => {
    const held = await seedText('회원/명부.md', MEMBER_LIST)
    const clean = await seedText('메모/반납 안내.md', NOTICE)
    await quarantine.screenContent(t.scope, held.revision.sha256)
    await quarantine.screenContent(t.scope, clean.revision.sha256)

    expect(await quarantine.decide(t.scope, [held.item.id, clean.item.id], 'mask')).toEqual({ changed: 1, skipped: 1, indexed: 0, unindexed: 0 })
    expect(await itemOf(held.item.id)).toMatchObject({ sensitivity_decision: 'mask', quarantine_reason: 'sensitive' })
    expect(calls.indexed).toEqual([])

    expect((await quarantine.decide(t.scope, [held.item.id], 'pending')).changed).toBe(1)
    expect(await itemOf(held.item.id)).toMatchObject({ sensitivity_decision: 'pending', quarantine_reason: 'sensitive' })

    // 풀었다가 되돌리면 다시 가려지고 색인에서 빠집니다.
    await quarantine.decide(t.scope, [held.item.id], 'keep')
    calls.removed = []
    expect(await quarantine.decide(t.scope, [held.item.id], 'pending')).toMatchObject({ changed: 1, unindexed: 1 })
    expect(calls.removed).toEqual([held.item.id])
  })
})

describe('규칙 끄기(setRuleOff)', () => {
  it('수집 경로에서 규칙을 끄면 그 규칙으로만 걸린 자료가 풀리고, 다시 켜면 다시 가려집니다', async () => {
    const source = await t.seed.source()
    const other = await t.seed.source()
    const contacts = await seedText('회원/연락처.txt', CONTACTS, { sourceId: source.id })
    const both = await seedText('회원/명부와 연락처.txt', `${MEMBER_LIST}${CONTACTS}`, { sourceId: source.id })
    const elsewhere = await seedText('사본/연락처.txt', CONTACTS, { sourceId: other.id })
    for (const seeded of [contacts, both, elsewhere]) await quarantine.screenContent(t.scope, seeded.revision.sha256)
    expect(await itemOf(contacts.item.id)).toMatchObject({ quarantine_reason: 'sensitive', sensitivity_decision: 'pending' })

    const off = await quarantine.setRuleOff(t.scope, source.id, 'kr-mobile-phone', true)
    expect(off).toMatchObject({ off: true, released: 1, requarantined: 0 })
    expect(await itemOf(contacts.item.id)).toMatchObject({ quarantine_reason: null, sensitivity_decision: null })
    expect(await itemOf(both.item.id)).toMatchObject({ quarantine_reason: 'sensitive' })
    expect(await itemOf(elsewhere.item.id)).toMatchObject({ quarantine_reason: 'sensitive' })
    expect(calls.indexed).toEqual([contacts.revision.id])

    // 꺼 둔 동안 다시 검사해도(다시 받기) 풀린 채로 있습니다.
    await quarantine.screenContent(t.scope, contacts.revision.sha256)
    expect(await itemOf(contacts.item.id)).toMatchObject({ quarantine_reason: null })

    const on = await quarantine.setRuleOff(t.scope, source.id, 'kr-mobile-phone', false)
    expect(on).toMatchObject({ off: false, released: 0, requarantined: 1 })
    expect(await itemOf(contacts.item.id)).toMatchObject({ quarantine_reason: 'sensitive', sensitivity_decision: 'pending' })
    expect(calls.removed).toContain(contacts.item.id)
  })

  it('모르는 규칙과 없는 수집 경로는 거절합니다', async () => {
    const source = await t.seed.source()
    await expect(quarantine.setRuleOff(t.scope, source.id, 'no-such-rule', true)).rejects.toMatchObject({ kind: 'invalid_input' })
    await expect(quarantine.setRuleOff(t.scope, 'src_00000000000000000000000000', 'kr-rrn', true)).rejects.toMatchObject({ kind: 'not_found' })
  })
})

describe('목록(list)', () => {
  it('상태별 건수, 걸린 규칙과 줄 번호, 규칙만 끄면 풀리는 수를 냅니다', async () => {
    const source = await t.seed.source({ name: '운영 문서' })
    const list = await seedText('회원/명부.md', MEMBER_LIST, { sourceId: source.id })
    const contacts = await seedText('회원/연락처.txt', CONTACTS, { sourceId: source.id })
    // 받을 때 원본 바이트에서만 찾은 비밀 값(글을 읽지 못한 자료)
    const rawOnly = await t.seed.item({ path: '설정/키.bin', content: 'x', sourceId: source.id, secretSuspect: true, sensitivityDecision: 'pending', quarantineReason: 'secret' })
    await t.store.db.updateTable('item_revision').set({ secret_findings_json: JSON.stringify([{ ruleId: 'github-token', type: 'token', count: 2 }]) }).where('id', '=', rawOnly.revision.id).execute()
    for (const seeded of [list, contacts]) await quarantine.screenContent(t.scope, seeded.revision.sha256)
    await quarantine.decide(t.scope, [contacts.item.id], 'mask')

    const pending = await quarantine.list(t.scope, { state: 'pending', limit: 100, offset: 0 })
    expect(pending.counts).toEqual({ pending: 2, masked: 1, kept: 0 })
    expect(pending.total).toBe(2)
    expect(pending.rows.map((row) => row.path).sort()).toEqual(['설정/키.bin', '회원/명부.md'])
    const row = pending.rows.find((one) => one.itemId === list.item.id)
    expect(row).toMatchObject({ sourceName: '운영 문서', state: 'pending', decidedAt: null })
    expect(row?.findings).toEqual([{ ruleId: 'kr-rrn', label: '주민등록번호 꼴', type: 'rrn', kind: 'sensitive', count: 1, distinct: 1, confidence: 'high', samples: [{ line: 4, masked: '90****-*******' }] }])
    expect(pending.rows.find((one) => one.itemId === rawOnly.item.id)?.findings).toMatchObject([{ ruleId: 'github-token', kind: 'secret', count: 2, samples: [] }])
    expect(pending.rules.map((rule) => rule.ruleId)).toEqual(['github-token', 'kr-rrn'])
    expect(pending.ruleSources).toContainEqual({ sourceId: source.id, ruleId: 'kr-mobile-phone', items: 1, onlyThis: 1 })

    const byRule = await quarantine.list(t.scope, { state: 'pending', ruleId: 'kr-rrn', limit: 100, offset: 0 })
    expect(byRule.rows.map((one) => one.itemId)).toEqual([list.item.id])

    const masked = await quarantine.list(t.scope, { state: 'masked', limit: 100, offset: 0 })
    expect(masked.rows).toHaveLength(1)
    expect(masked.rows[0]?.decidedAt).not.toBeNull()

    await quarantine.setRuleOff(t.scope, source.id, 'kr-mobile-phone', true)
    const after = await quarantine.list(t.scope, { state: 'pending', limit: 100, offset: 0 })
    expect(after.counts.masked).toBe(0)
    expect(after.rulesOff).toMatchObject([{ sourceId: source.id, sourceName: '운영 문서', ruleId: 'kr-mobile-phone', label: '휴대전화 번호' }])
  })
})

describe('다시 검사(rescan)', () => {
  it('읽어 낸 글은 있는데 아직 검사하지 않은 내용을 검사합니다', async () => {
    const seeded = await seedText('회원/명부.md', MEMBER_LIST)
    await t.seed.derivation({ kind: 'text', input_key: seeded.revision.sha256, status: 'done', output_path: 'derived/x.md' })
    expect((await quarantine.list(t.scope, { state: 'pending', limit: 10, offset: 0 })).unscreened).toBe(1)

    expect(await quarantine.rescan(t.scope)).toEqual({ checked: 1, quarantined: 1, remaining: 0 })
    expect(await itemOf(seeded.item.id)).toMatchObject({ quarantine_reason: 'sensitive' })
    expect((await quarantine.list(t.scope, { state: 'pending', limit: 10, offset: 0 })).unscreened).toBe(0)
  })
})
