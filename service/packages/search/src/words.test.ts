/**
 * 낱말마다 찾기(words.ts) — 지어낸 도서관 대출 업무의 문서 · 코드와, 같은 낱말이 되풀이되는 회의록 150개로 봅니다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withProject, type SearchIndex } from '@ragdb/core'
import { createTempHome, openTestStore, type SeedItemInput, type TempHome, type TestStore } from '@ragdb/testkit'
import { createSearchIndex, searchWords, type WordSearchRequest, type WordSearchResult } from './index.ts'
import { createFakeExtractor, type FakeExtractor } from './testing.ts'
import { parseWords, stripEnding } from './words.ts'

describe('낱말 가르기', () => {
  it('조사와 어미는 끝에서만, 두 글자 이상 남을 때만 뗍니다', () => {
    for (const [word, stem] of [
      ['규칙은', '규칙'], ['연체료는', '연체료'], ['대출을', '대출'], ['창구에서는', '창구'], ['도서관의', '도서관'], ['면제하는', '면제'], ['회원들은', '회원'],
      ['calcLateFee는', 'calcLateFee'], ['loan-server에서', 'loan-server'], ['API를', 'API'], ['연체료', null], ['회의', null], ['주의', null], ['추가', null], ['대출', null], ['late_fee', null],
    ] as const) expect([word, stripEnding(word)]).toEqual([word, stem])
  })

  it('묻는 말은 다른 낱말이 있을 때만 빼고, 큰따옴표와 * 는 손대지 않습니다', () => {
    const used = (q: string): string[] => parseWords(q).map((word) => word.used)
    expect(used('연체료 규칙은 어디에 있어?')).toEqual(['연체료', '규칙'])
    expect(used('어디에 있어?')).toHaveLength(2)
    expect(used('연체료는 연체료를 "연체료 규칙은" loan*')).toEqual(['연체료', '연체료 규칙은', 'loan'])
    expect(used('? !')).toEqual([])
  })
})

let temp: TempHome
let t: TestStore
let extractor: FakeExtractor
let index: ReturnType<typeof createSearchIndex>

async function add(path: string, text: string, over: Partial<SeedItemInput> = {}): Promise<string> {
  const seeded = await t.seed.item({ path, content: `${path}\n${text}`, ...over })
  await extractor.put(t.scope, seeded.revision.sha256, text)
  expect(await index.indexRevision(t.scope, seeded.revision.id)).toMatchObject({ status: 'ok', value: { indexed: true } })
  return seeded.item.id
}

async function find(q: string, over: Partial<WordSearchRequest> = {}, scope = t.scope): Promise<WordSearchResult> {
  const found = await searchWords(index, scope, { q, limit: 10, ...over })
  if (found.status !== 'ok') throw new Error(JSON.stringify(found))
  return found.value
}

const TOPICS = ['연체료', '예약', '반납', '상호대차', '회원 등급', '분실 도서', '알림톡', '대출 한도', '휴관일', '통계']

beforeAll(async () => {
  temp = await createTempHome('ragdb-words-')
  t = await openTestStore({ home: temp.home })
  extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  const code = { kind: 'code/code' as never }
  await add('loan-api/src/fee/LateFeePolicy.java', 'package loan.fee;\n\n/** 연체료 계산 규칙. 하루 100원, 최대 3000원 */\npublic class LateFeePolicy {\n  static final int PER_DAY = 100;\n  public int calcLateFee(int days) { return Math.min(days * PER_DAY, 3000); }\n}\n', code)
  await add('loan-api/src/fee/FeeWaiver.java', 'package loan.fee;\n\n// 연체료 면제: 휴관일과 장애 회원\npublic class FeeWaiver {\n  public boolean waive(Member m) { return m.disabled(); }\n}\n', code)
  await add('loan-api/src/hold/HoldQueue.java', 'package loan.hold;\n\n/** 예약 대기열. 반납되면 첫 사람에게 3일 동안 잡아 둡니다 */\npublic class HoldQueue {\n  public void onReturn(Copy copy) {}\n}\n', code)
  await add('loan-api/src/loan/LoanLimit.java', 'package loan;\n\n/** 회원 등급마다의 대출 한도(권수) */\npublic enum LoanLimit { CHILD, ADULT, STAFF }\n', code)
  await add('loan-api/src/notify/OverdueJob.java', 'package loan.notify;\n\n/** 매일 아침 9시에 연체 회원에게 문자를 보냅니다 */\npublic class OverdueJob {\n  public void run() {}\n}\n', code)
  await add('loan-api/config/application.yml', 'loan:\n  # 대출 기간(일)\n  period-days: 14\n  renew-max: 1\n', { kind: 'code/config' as never })
  await add('docs/상호대차 안내.md', '# 상호대차\n\n## 신청 방법\n\n다른 도서관의 책을 창구에서 신청합니다. 배송비는 이용자가 냅니다.\n')
  await add('docs/분실 도서 처리.md', '# 분실 도서 처리\n\n## 변상\n\n같은 책으로 변상하거나 정가를 냅니다.\n')
  await add('docs/회원 가입.md', '# 회원 가입\n\n## 필요한 서류\n\n신분증을 창구에 보입니다. 어린이는 보호자가 함께 옵니다.\n')
  await add('docs/배포 절차.md', '# 배포 절차\n\n## 되돌리기\n\n앞의 판을 다시 올리고 서버를 켭니다.\n')
  await add('docs/개인정보 보관.md', '# 개인정보 보관\n\n탈퇴한 회원의 대출 기록은 1년 뒤에 지웁니다.\n')
  for (let n = 0; n < 150; n += 1) {
    const [a, b, c] = [TOPICS[n % 10], TOPICS[(n * 3 + 1) % 10], TOPICS[(n * 7 + 2) % 10]]
    await add(`docs/회의록/${2020 + (n % 6)}-${String((n % 12) + 1).padStart(2, '0')} 정기 회의 ${n}.md`, `# 정기 회의 ${n}\n\n- ${a} 이야기를 했습니다. ${a} 규칙을 다시 봅니다.\n- ${b} 신청이 늘었습니다. 회원 문의가 ${n}건입니다.\n- ${c} 처리는 다음 회의에서 정합니다. 대출 기록과 서버도 봅니다.\n`)
  }
}, 120_000)

afterAll(async () => {
  await index.close()
  await t.cleanup()
  await temp.cleanup()
})

/** 사람이 묻는 말 그대로와, 답이 든 자료 */
const QUESTIONS: Array<[string, string]> = [
  ['연체료 규칙은 어디에 있어?', 'LateFeePolicy.java'],
  ['연체료는 하루에 얼마야?', 'LateFeePolicy.java'],
  ['연체료를 면제하는 경우는 언제야?', 'FeeWaiver.java'],
  ['예약한 책은 며칠 동안 잡아 두나요?', 'HoldQueue.java'],
  ['회원 등급마다 대출 한도가 어떻게 돼?', 'LoanLimit.java'],
  ['연체 문자는 몇 시에 보내?', 'OverdueJob.java'],
  ['대출 기간은 며칠이야?', 'application.yml'],
  ['상호대차 배송비는 누가 내?', '상호대차 안내.md'],
  ['책을 잃어버리면 어떻게 변상해야 해?', '분실 도서 처리.md'],
  ['탈퇴한 회원의 기록은 언제 지워?', '개인정보 보관.md'],
]

describe('묻는 말 그대로 찾기', () => {
  it('열 가지 물음 가운데 여덟 이상에서 답이 든 자료가 앞의 10건에 듭니다', async () => {
    const places: Array<[string, number]> = []
    for (const [q, answer] of QUESTIONS) places.push([q, (await find(q)).hits.findIndex((hit) => hit.path.endsWith(answer)) + 1])
    if (process.env.RAGDB_WORDS_SHOW !== undefined) console.log(places)
    expect(places.filter(([, place]) => place > 0).length, JSON.stringify(places)).toBeGreaterThanOrEqual(8)
    // 고치기 전의 방식(모든 낱말이 글자 그대로)
    let before = 0
    for (const [q, answer] of QUESTIONS) {
      const old = await index.search(t.scope, { q, limit: 10 })
      if (old.status === 'ok' && old.value.hits.some((hit) => hit.path.endsWith(answer))) before += 1
    }
    expect(before).toBeLessThan(3)
  })

  it('흔한 낱말 하나에서도 코드와 제목이 회의록에 묻히지 않습니다', async () => {
    const found = await find('연체료')
    expect(found.total).toBeGreaterThan(30)
    expect(found.hits.slice(0, 2).map((hit) => hit.title).sort()).toEqual(['FeeWaiver.java', 'LateFeePolicy.java'])
  })
})

describe('순위', () => {
  it('이름에까지 낱말이 든 짧은 회의록이 많아도, 긴 코드의 정의 줄에 한 번 나온 것이 앞에 옵니다', async () => {
    for (let n = 0; n < 40; n += 1) await add(`회의록/정산 회의 ${n}.md`, `# 정산 회의 ${n}\n\n정산 정산 정산\n`)
    const body = Array.from({ length: 400 }, (_, n) => `  int shelf${n} = ${n};`).join('\n')
    const code = await add('loan-api/src/Ledger.java', `package loan;\n\n/** 월말 정산 */\npublic class Ledger {\n${body}\n}\n`, { kind: 'code/code' as never })
    // 보통 검색에서는 회의록에 밀려 첫 쪽에 없습니다.
    const old = await index.search(t.scope, { q: '정산', limit: 10 })
    expect(old.status === 'ok' && old.value.hits.some((hit) => hit.itemId === code)).toBe(false)
    expect((await find('정산')).hits[0]?.itemId).toBe(code)
  })
})

describe('일부만 맞은 것과 낱말마다의 수', () => {
  it('모두 든 자료가 없으면 많이 맞은 것부터 내고, 어디에도 없는 낱말은 0건으로 알립니다', async () => {
    const found = await find('배송비 자율주행 창구')
    expect([found.full, found.hits[0]?.title, found.hits[0]?.matched]).toEqual([0, '상호대차 안내.md', ['배송비', '창구']])
    expect(found.words.map((word) => [word.used, word.hits])).toEqual([['배송비', 1], ['자율주행', 0], ['창구', 2]])
  })

  it('모두 맞은 것이 셋 이상이면 두 낱말 질의에 일부만 맞은 것을 섞지 않습니다', async () => {
    const found = await find('연체료 신청')
    expect(found.full).toBeGreaterThanOrEqual(3)
    expect(found.total).toBe(found.full)
  })

  it('쪽을 넘기면 겹치거나 빠지는 것 없이 이어집니다', async () => {
    const all = await find('연체료', { limit: 200 })
    const ids: string[] = []
    for (let offset = 0; offset < all.total; offset += 7) ids.push(...(await find('연체료', { limit: 7, offset })).hits.map((hit) => hit.itemId))
    expect(ids).toEqual(all.hits.map((hit) => hit.itemId))
    expect(new Set(ids).size).toBe(all.total)
    expect((await find('연체료', { offset: all.total })).hits).toEqual([])
  })

  it('거르개와 볼 수 있는 범위를 거른 뒤에 셉니다', async () => {
    const code = await find('연체료', { accept: (item) => item.kind.startsWith('code/') })
    expect([code.total, code.words[0]?.hits]).toEqual([2, 2])
    const project = await t.seed.project({ name: '빈 프로젝트' })
    expect(await find('연체료', {}, withProject(t.scope, project.id))).toMatchObject({ total: 0, full: 0, words: [{ used: '연체료', hits: 0 }], hits: [] })
  })

  it('낱말마다 찾기가 없는 구현이면 보통 검색으로 답합니다', async () => {
    const plain = { search: index.search } as unknown as SearchIndex
    expect(await searchWords(plain, t.scope, { q: '배송비' })).toMatchObject({ status: 'ok', value: { total: 1, full: 1, words: [], hits: [{ matched: [] }] } })
  })
})
