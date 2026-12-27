/**
 * 낱말 색인과 검색의 시험 — 임시 RAGDB_HOME, 장부 씨앗, 읽기의 시험용 대역(testing.ts).
 * 시험 자료는 지어낸 것입니다(가상의 도서관 대출 관리 시스템).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ItemId, ProductProjectId, RevisionId } from '@ragdb/contract'
import { notImplemented, withProject, type Extractor, type Scope, type SearchHit, type SearchIndex, type SearchResult } from '@ragdb/core'
import { openDatabase } from '@ragdb/store'
import { createSeeder, createTempHome, openTestStore, type SeedItemInput, type SeededItem, type Seeder, type TempHome, type TestStore } from '@ragdb/testkit'
import { sql } from 'kysely'
import { afterEach, describe, expect, it } from 'vitest'
import { FTS_CONFIG_HASH, FTS_PROCESSOR, PART, createSearchIndex } from './index.ts'
import { createFakeExtractor, type FakeExtractor } from './testing.ts'

interface Bench {
  t: TestStore
  temp: TempHome
  scope: Scope
  extractor: FakeExtractor
  index: ReturnType<typeof createSearchIndex>
  /** 자료 한 건을 장부에 넣고 읽어 낸 글을 붙입니다(색인은 하지 않습니다) */
  add(path: string, text: string, over?: Partial<SeedItemInput>, seeder?: Seeder, scope?: Scope): Promise<SeededItem>
  /** add + indexRevision */
  addIndexed(path: string, text: string, over?: Partial<SeedItemInput>): Promise<SeededItem>
  /** 같은 데이터 폴더에 색인 연결을 새로 엽니다(앞의 것은 닫습니다) */
  reopenIndex(): ReturnType<typeof createSearchIndex>
  searchDbFiles(): string[]
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)()
})

async function bench(): Promise<Bench> {
  const temp = await createTempHome('ragdb-search-')
  const t = await openTestStore({ home: temp.home })
  const extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  const made: Bench = {
    t,
    temp,
    scope: t.scope,
    extractor,
    index: createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids }),
    async add(path, text, over = {}, seeder = t.seed, scope = t.scope) {
      const seeded = await seeder.item({ path, content: text, ...over })
      await extractor.put(scope, seeded.revision.sha256, text)
      return seeded
    },
    async addIndexed(path, text, over = {}) {
      const seeded = await made.add(path, text, over)
      const result = await made.index.indexRevision(t.scope, seeded.revision.id)
      expect(result).toEqual({ status: 'ok', value: { indexed: true, skipped: null } })
      return seeded
    },
    reopenIndex() {
      made.index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
      return made.index
    },
    searchDbFiles: () => ['', '-wal', '-shm'].map((suffix) => `${t.home.searchDb}${suffix}`),
  }
  cleanups.push(async () => {
    await made.index.close()
    await t.cleanup()
    await temp.cleanup()
  })
  return made
}

async function find(index: SearchIndex, scope: Scope, q: string, more: { limit?: number; offset?: number } = {}): Promise<SearchResult> {
  const result = await index.search(scope, { q, ...more })
  if (result.status !== 'ok') throw new Error(`검색이 실패했습니다: ${JSON.stringify(result)}`)
  return result.value
}

const paths = (result: SearchResult): string[] => result.hits.map((hit) => hit.path).sort()

/** 준비한 글 묶음(도서관 낱말) */
const CORPUS: Array<{ path: string; text: string }> = [
  { path: 'docs/대출 규정.md', text: '# 대출 규정\n\n회원은 한 번에 다섯 권까지 대출할 수 있습니다.\n대출 기간은 14일입니다.\n' },
  { path: 'docs/요금 안내.md', text: '# 요금 안내\n\n연체료정책은 해마다 바뀝니다.\n늦게 돌려주면 하루에 100원입니다.\n' },
  { path: 'notes/창구 메모.txt', text: '창구 일지\n\n창구에서 반납을 받으면 상태를 바꿉니다.\n' },
  { path: 'src/rules/charge.ts', text: 'export function late_fee_rule(days: number): number {\n  return days * 100\n}\n' },
  { path: 'src/services/handlers.ts', text: 'export class LoanCancelService {\n  run(id: string): void {}\n}\n' },
  { path: 'notes/열람실 안내.txt', text: '열람실은 아침 아홉 시에 엽니다.\n좌석 예약은 창구에서 합니다.\n' },
  { path: 'src/member/member_grade.py', text: "def member_grade(points):\n    return 'gold' if points > 100 else 'basic'\n" },
]

async function indexCorpus(b: Bench): Promise<Map<string, SeededItem>> {
  const seeded = new Map<string, SeededItem>()
  for (const doc of CORPUS) seeded.set(doc.path, await b.addIndexed(doc.path, doc.text))
  return seeded
}

describe('준비한 글 묶음을 색인하고 찾기', () => {
  it('부품 표지가 구현됨입니다', () => {
    expect(PART).toEqual({ name: 'search', label: '낱말 색인과 검색', implemented: true })
  })

  it("'대출'(2글자)로 찾으면 대출 규정이 나오고 무관한 자료는 나오지 않습니다", async () => {
    const b = await bench()
    await indexCorpus(b)
    const found = await find(b.index, b.scope, '대출')
    expect(paths(found)).toEqual(['docs/대출 규정.md'])
    expect(found.total).toBe(1)
  })

  it("'연체료'로 '연체료정책' 안의 낱말을 찾습니다", async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, '연체료'))).toEqual(['docs/요금 안내.md'])
  })

  it("'반납'으로 '반납을' 안의 낱말을 찾습니다", async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, '반납'))).toEqual(['notes/창구 메모.txt'])
  })

  it("'fee'로 'late_fee_rule' 안의 조각을 찾습니다", async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, 'fee'))).toEqual(['src/rules/charge.ts'])
    expect(paths(await find(b.index, b.scope, 'late_fee_rule'))).toEqual(['src/rules/charge.ts'])
    expect(paths(await find(b.index, b.scope, 'LATE_FEE'))).toEqual(['src/rules/charge.ts'])
  })

  it("'cancel'로 'LoanCancelService' 안의 조각을 찾습니다", async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, 'cancel'))).toEqual(['src/services/handlers.ts'])
    expect(paths(await find(b.index, b.scope, 'LoanCancelService'))).toEqual(['src/services/handlers.ts'])
    // 소문자로 붙여 쳐도(대소문자 경계를 모르는 질의) 원래 모양 토큰으로 찾습니다.
    expect(paths(await find(b.index, b.scope, 'loancancelservice'))).toEqual(['src/services/handlers.ts'])
  })

  it('없는 낱말과 토큰이 없는 질의는 0건입니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(await find(b.index, b.scope, '환불')).toEqual({ total: 0, hits: [] })
    expect(await find(b.index, b.scope, ' ... !! ')).toEqual({ total: 0, hits: [] })
    // 2글자 조각이 이어져 있지 않으면 맞지 않습니다('대출'과 '출규'는 있어도 '대규'는 없습니다).
    expect(await find(b.index, b.scope, '대규')).toEqual({ total: 0, hits: [] })
  })

  it('낱말이 여럿이면 모두 든 자료만, 큰따옴표 안은 이어진 구로 찾습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, '창구 예약'))).toEqual(['notes/열람실 안내.txt'])
    expect(paths(await find(b.index, b.scope, '창구'))).toEqual(['notes/열람실 안내.txt', 'notes/창구 메모.txt'])
    expect(paths(await find(b.index, b.scope, '"좌석 예약"'))).toEqual(['notes/열람실 안내.txt'])
    expect(paths(await find(b.index, b.scope, '"예약 좌석"'))).toEqual([])
  })

  it('한 글자 낱말로도 찾습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    // '권'은 '다섯 권까지'의 덩어리 '권까지' 첫 글자, '시'는 '아홉 시에'의 덩어리 '시에' 첫 글자입니다.
    expect(paths(await find(b.index, b.scope, '권'))).toEqual(['docs/대출 규정.md'])
    expect(paths(await find(b.index, b.scope, '시'))).toEqual(['notes/열람실 안내.txt'])
  })

  it('경로와 파일 이름의 낱말로도 찾습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    expect(paths(await find(b.index, b.scope, 'handlers'))).toEqual(['src/services/handlers.ts'])
    expect(paths(await find(b.index, b.scope, 'src/rules/charge.ts'))).toEqual(['src/rules/charge.ts'])
    expect(paths(await find(b.index, b.scope, '열람실'))).toEqual(['notes/열람실 안내.txt'])
  })
})

describe('발췌', () => {
  it('결과에 원문 발췌와 맞은 자리, 글 전체 기준의 위치, 줄 번호가 붙습니다', async () => {
    const b = await bench()
    const seeded = await indexCorpus(b)
    const found = await find(b.index, b.scope, '반납')
    const item = seeded.get('notes/창구 메모.txt') as SeededItem
    const text = (CORPUS.find((doc) => doc.path === 'notes/창구 메모.txt') as { text: string }).text
    expect(found.hits).toHaveLength(1)
    const hit = found.hits[0] as SearchHit
    expect(hit).toMatchObject({
      unitId: item.revision.id,
      unitKind: 'revision',
      itemId: item.item.id,
      revisionId: item.revision.id,
      sourceId: item.item.source_id,
      title: '창구 메모.txt',
      path: 'notes/창구 메모.txt',
    })
    expect(hit.score).toBeGreaterThan(0)
    expect(hit.snippets).toEqual([{ text: '창구에서 반납을 받으면 상태를 바꿉니다.', matches: [[5, 7]], start: text.indexOf('창구에서'), line: 3 }])
    expect(text.slice(hit.snippets[0]?.start, (hit.snippets[0]?.start ?? 0) + 22)).toBe('창구에서 반납을 받으면 상태를 바꿉니다.')
  })

  it('본문 여러 곳에서 맞으면 발췌가 줄마다 나옵니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const [hit] = (await find(b.index, b.scope, '대출')).hits
    expect(hit?.snippets.map((snippet) => [snippet.line, snippet.text])).toEqual([
      [1, '# 대출 규정'],
      [3, '회원은 한 번에 다섯 권까지 대출할 수 있습니다.'],
      [4, '대출 기간은 14일입니다.'],
    ])
    for (const snippet of hit?.snippets ?? []) for (const [start, end] of snippet.matches) expect(snippet.text.slice(start, end)).toBe('대출')
  })

  it('경로만 맞은 자료는 발췌 없이 나옵니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const [hit] = (await find(b.index, b.scope, 'handlers')).hits
    expect(hit?.path).toBe('src/services/handlers.ts')
    expect(hit?.snippets).toEqual([])
  })

  it('읽기 부품이 막혀 있어도 검색 결과는 나옵니다(발췌만 없습니다)', async () => {
    const b = await bench()
    await indexCorpus(b)
    await b.index.close()
    const blockedExtractor: Extractor = { list: () => [], extractBlob: async () => notImplemented('extract.extractBlob'), readText: async () => notImplemented('extract.readText') }
    const index = createSearchIndex({ store: b.t.store, home: b.t.home, extractor: blockedExtractor, clock: b.t.clock, ids: b.t.ids })
    cleanups.push(() => index.close())
    const found = await find(index, b.scope, '대출')
    expect(found.hits.map((hit) => [hit.path, hit.snippets])).toEqual([['docs/대출 규정.md', []]])
  })
})

describe('작업 공간과 프로젝트', () => {
  /** 같은 장부에 두 번째 작업 공간(구성원 · 프로젝트 포함)을 만듭니다 */
  async function otherWorkspace(b: Bench): Promise<{ scope: Scope; seed: Seeder }> {
    const { store, ids, clock } = b.t
    clock.tick(1000)
    const workspaceId = ids.newId('workspace')
    const memberId = ids.newId('member')
    const projectId = ids.newId('project')
    await store.write(async (trx) => {
      await trx.insertInto('workspace').values({ id: workspaceId, name: '다른 도서관', created_at: clock.now() }).execute()
      await trx.insertInto('member').values({ id: memberId, workspace_id: workspaceId, name: '다른 도서관 사서', email: '', created_at: clock.now() }).execute()
      await trx.insertInto('membership').values({ workspace_id: workspaceId, member_id: memberId, role: 'owner', joined_at: clock.now() }).execute()
      await trx.insertInto('project').values({ id: projectId, workspace_id: workspaceId, name: '기본', is_default: 1, created_by: memberId, created_at: clock.now() }).execute()
    })
    const scope: Scope = { workspaceId, projectId, memberId, role: 'owner' }
    return { scope, seed: createSeeder(store, scope, ids, () => clock.now()) }
  }

  it('다른 작업 공간의 자료는 나오지 않습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const other = await otherWorkspace(b)
    const theirs = await b.add('docs/다른 도서관 대출 규정.md', '다른 도서관의 대출 규정입니다.\n', {}, other.seed, other.scope)
    expect(await b.index.indexRevision(other.scope, theirs.revision.id)).toEqual({ status: 'ok', value: { indexed: true, skipped: null } })

    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
    expect(paths(await find(b.index, withProject(b.scope, null), '대출'))).toEqual(['docs/대출 규정.md'])
    expect(paths(await find(b.index, other.scope, '대출'))).toEqual(['docs/다른 도서관 대출 규정.md'])
    // 다른 작업 공간의 자료 ID 를 알고 있어도 이쪽 작업 공간에서는 색인할 수 없고 지울 수 없습니다.
    expect(await b.index.indexRevision(b.scope, theirs.revision.id)).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    expect(await b.index.removeUnits(b.scope, { itemId: theirs.item.id })).toEqual({ status: 'ok', value: { removed: 0 } })
    expect(paths(await find(b.index, other.scope, '대출'))).toEqual(['docs/다른 도서관 대출 규정.md'])
  })

  it('search.db 의 모든 줄에 workspace_id 가 있습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const other = await otherWorkspace(b)
    const theirs = await b.add('docs/다른 도서관 대출 규정.md', '다른 도서관의 대출 규정입니다.\n', {}, other.seed, other.scope)
    await b.index.indexRevision(other.scope, theirs.revision.id)
    await b.index.close()

    const raw = openDatabase<Record<string, never>>(b.t.home.searchDb, { readonly: true })
    try {
      const tables = await sql<{ name: string }>`select name from sqlite_master where type = 'table' and name not like 'search_fts_%' order by name`.execute(raw.db)
      expect(tables.rows.map((row) => row.name)).toEqual(['search_fts', 'search_unit'])
      const units = await sql<{ workspace_id: string | null; n: number }>`select workspace_id, count(*) as n from search_unit group by workspace_id order by n`.execute(raw.db)
      const fts = await sql<{ workspace_id: string | null; n: number }>`select workspace_id, count(*) as n from search_fts group by workspace_id order by n`.execute(raw.db)
      const expected = [
        { workspace_id: other.scope.workspaceId, n: 1 },
        { workspace_id: b.scope.workspaceId, n: CORPUS.length },
      ]
      expect(units.rows).toEqual(expected)
      expect(fts.rows).toEqual(expected)
      // 두 표의 줄은 rowid 와 작업 공간이 서로 같습니다.
      const mismatch = await sql<{ n: number }>`
        select count(*) as n from search_unit as u left join search_fts as f on f.rowid = u.id
        where f.rowid is null or f.workspace_id is not u.workspace_id
      `.execute(raw.db)
      expect(mismatch.rows[0]?.n).toBe(0)
    } finally {
      await raw.close()
    }
  })

  it('다른 프로젝트의 자료는 나오지 않습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const otherProject = await b.t.seed.project({ name: '분관 자료' })
    const inOther = await b.addIndexed('분관/대출 통계.md', '분관의 대출 통계입니다.\n', { projectId: otherProject.id })
    const unlinked = await b.addIndexed('보관/옛 대출 대장.md', '옛 대출 대장입니다.\n', { projectId: null })
    const takenOut = await b.addIndexed('임시/대출 초안.md', '대출 초안입니다.\n', { projectStatus: 'excluded' })

    // 기본 프로젝트: 그 프로젝트에 '포함'으로 연결된 자료만
    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
    // 다른 프로젝트: 그쪽 자료만
    expect(paths(await find(b.index, withProject(b.scope, otherProject.id as ProductProjectId), '대출'))).toEqual(['분관/대출 통계.md'])
    // 프로젝트 없이(작업 공간 보관소 전체): 이 작업 공간의 자료 전부
    expect(paths(await find(b.index, withProject(b.scope, null), '대출'))).toEqual(['docs/대출 규정.md', '보관/옛 대출 대장.md', '분관/대출 통계.md', '임시/대출 초안.md'])
    expect([inOther, unlinked, takenOut].every((seeded) => seeded.item.workspace_id === b.scope.workspaceId)).toBe(true)
  })

  it('다른 구성원의 비공개 자료는 나오지 않습니다', async () => {
    const b = await bench()
    const colleague = await b.t.seed.member({ name: '동료 사서' })
    await b.addIndexed('공유/대출 안내.md', '함께 보는 대출 안내입니다.\n', { visibility: 'shared' })
    await b.addIndexed('개인/대출 메모.md', '혼자 보는 대출 메모입니다.\n')
    const colleagueScope: Scope = { ...b.scope, memberId: colleague.id, role: 'uploader' }
    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['개인/대출 메모.md', '공유/대출 안내.md'])
    expect(paths(await find(b.index, colleagueScope, '대출'))).toEqual(['공유/대출 안내.md'])
  })
})

describe("'비밀 의심' 자료", () => {
  it('색인에 넣지 않습니다', async () => {
    const b = await bench()
    const secret = await b.add('config/signing.conf', '대출 서버의 서명 키\n-----BEGIN RSA PRIVATE KEY-----\nEXAMPLEEXAMPLEEXAMPLE\n', { secretSuspect: true })
    expect(await b.index.indexRevision(b.scope, secret.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'secret-suspect' } })
    // 단위를 직접 넣으려 해도 장부의 표시를 보고 넣지 않습니다.
    const direct = await b.index.indexUnit(b.scope, {
      unitId: secret.revision.id,
      unitKind: 'revision',
      revisionId: secret.revision.id,
      itemId: secret.item.id,
      sourceId: secret.item.source_id,
      title: 'signing.conf',
      path: 'config/signing.conf',
      text: '대출 서버의 서명 키',
    })
    expect(direct).toEqual({ status: 'ok', value: { indexed: false } })
    expect(await find(b.index, withProject(b.scope, null), '대출')).toEqual({ total: 0, hits: [] })
    expect(await find(b.index, b.scope, 'signing')).toEqual({ total: 0, hits: [] })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 0, missing: 0, stale: 0 } })
    expect(await b.t.store.db.selectFrom('derivation').select('id').where('kind', '=', 'fts').execute()).toEqual([])
  })

  it('격리된 자료와 정리 공간에서 뺀 민감 자료도 넣지 않습니다', async () => {
    const b = await bench()
    const quarantined = await b.add('격리/대출 명단.txt', '대출 명단\n', { quarantineReason: 'sensitive' })
    const excluded = await b.add('민감/대출 상담.txt', '대출 상담 기록\n', { sensitivityDecision: 'exclude' })
    expect(await b.index.indexRevision(b.scope, quarantined.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'quarantined' } })
    expect(await b.index.indexRevision(b.scope, excluded.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'sensitivity-excluded' } })
    expect(await find(b.index, b.scope, '대출')).toEqual({ total: 0, hits: [] })
  })

  it('색인한 뒤에 비밀 의심으로 바뀐 자료는 조회 시점에 걸러지고, 다시 색인하면 색인에서도 빠집니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const later = await b.addIndexed('config/backup.conf', '대출 백업 설정\n')
    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['config/backup.conf', 'docs/대출 규정.md'])

    await b.t.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', later.item.id).execute())
    // 색인에는 아직 남아 있지만 결과에는 나오지 않습니다.
    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
    expect(await find(b.index, b.scope, 'backup')).toEqual({ total: 0, hits: [] })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length + 1, missing: 0, stale: 1 } })

    expect(await b.index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length, removed: 1 } })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length, missing: 0, stale: 0 } })
    const recorded = await b.t.store.db.selectFrom('derivation').select('input_key').where('kind', '=', 'fts').execute()
    expect(recorded.map((row) => row.input_key)).not.toContain(later.revision.id)
    expect(recorded).toHaveLength(CORPUS.length)
  })
})

describe('NFC 정규화', () => {
  it('NFD 로 저장된 글과 파일 이름을 NFC 질의로 찾습니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    const nfdPath = '회의록/예약 정책 회의록.md'.normalize('NFD')
    const nfdText = '# 정책 검토\n\n상호대차 신청은 한 달에 세 번까지입니다.\n'.normalize('NFD')
    expect(nfdPath).not.toBe(nfdPath.normalize('NFC'))
    expect(nfdText).not.toBe(nfdText.normalize('NFC'))
    const seeded = await b.addIndexed(nfdPath, nfdText)

    // 본문의 낱말(NFD 로 저장) — NFC 질의
    const byBody = await find(b.index, b.scope, '상호대차')
    expect(byBody.hits.map((hit) => hit.itemId)).toEqual([seeded.item.id])
    // 발췌는 NFC 로 정규화한 글에서 자릅니다.
    expect(byBody.hits[0]?.snippets).toEqual([{ text: '상호대차 신청은 한 달에 세 번까지입니다.', matches: [[0, 4]], start: 9, line: 3 }])
    // 파일 이름의 낱말(NFD 로 저장, 본문에는 없음) — NFC 질의. 보여 줄 경로는 원래 모양 그대로입니다.
    const byName = await find(b.index, b.scope, '회의록')
    expect(byName.hits.map((hit) => [hit.itemId, hit.path, hit.title])).toEqual([[seeded.item.id, nfdPath, '예약 정책 회의록.md'.normalize('NFD')]])
    // 질의가 NFD 여도 같습니다.
    expect((await find(b.index, b.scope, '상호대차'.normalize('NFD'))).hits.map((hit) => hit.itemId)).toEqual([seeded.item.id])
  })
})

describe('색인 넣기 · 지우기 · 상태', () => {
  it('색인 상태를 derivation 의 종류 fts 한 줄로 적습니다', async () => {
    const b = await bench()
    const text = '대출 기간은 14일입니다.\n'
    const seeded = await b.addIndexed('docs/대출 규정.md', text)
    const rows = await b.t.store.db.selectFrom('derivation').selectAll().where('kind', '=', 'fts').execute()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      workspace_id: b.scope.workspaceId,
      kind: 'fts',
      input_key: seeded.revision.id,
      unit_kind: 'revision',
      revision_id: seeded.revision.id,
      processor: FTS_PROCESSOR,
      processor_version: '1',
      config_hash: FTS_CONFIG_HASH,
      grade: 'none',
      status: 'done',
      chars: text.length,
      output_path: null,
    })
    // 같은 판을 다시 색인해도 줄은 하나입니다.
    await b.index.indexRevision(b.scope, seeded.revision.id)
    expect(await b.t.store.db.selectFrom('derivation').select('id').where('kind', '=', 'fts').execute()).toEqual([{ id: rows[0]?.id }])
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 1, missing: 0, stale: 0 } })
  })

  it('새 판을 색인하면 옛 판의 단위가 빠집니다(자료 판 단위)', async () => {
    const b = await bench()
    const seeded = await b.addIndexed('docs/운영 안내.md', '열람실은 아홉 시에 엽니다.\n')
    const next = await b.t.seed.revision(seeded.item.id, { content: '열람실은 여덟 시에 엽니다.\n' })
    await b.extractor.put(b.scope, next.sha256, '열람실은 여덟 시에 엽니다.\n')

    // 새 판을 색인하기 전: 옛 판의 단위는 색인에 있어도 지금 판이 아니라서 결과에 나오지 않습니다.
    expect(await find(b.index, b.scope, '아홉')).toEqual({ total: 0, hits: [] })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 1, missing: 1, stale: 1 } })

    expect(await b.index.indexRevision(b.scope, next.id)).toEqual({ status: 'ok', value: { indexed: true, skipped: null } })
    expect((await find(b.index, b.scope, '여덟')).hits.map((hit) => hit.revisionId)).toEqual([next.id])
    expect(await find(b.index, b.scope, '아홉')).toEqual({ total: 0, hits: [] })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 1, missing: 0, stale: 0 } })
    expect((await b.t.store.db.selectFrom('derivation').select('input_key').where('kind', '=', 'fts').execute()).map((row) => row.input_key)).toEqual([next.id])
    // 옛 판은 색인하지 않습니다.
    expect(await b.index.indexRevision(b.scope, seeded.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'not-current' } })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 1, missing: 0, stale: 0 } })
  })

  it('읽어 낸 글이 없는 판과 파일 정보만 있는 판은 색인하지 않습니다', async () => {
    const b = await bench()
    const unread = await b.t.seed.item({ path: '규정/대출 내역 (암호).pdf', content: '암호가 걸린 파일' })
    const image = await b.t.seed.item({ path: '그림/열람실 안내.png', content: '그림 파일' })
    await b.extractor.put(b.scope, image.revision.sha256, '', { method: 'metadata-only' })
    expect(await b.index.indexRevision(b.scope, unread.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'no-text' } })
    expect(await b.index.indexRevision(b.scope, image.revision.id)).toEqual({ status: 'ok', value: { indexed: false, skipped: 'metadata-only' } })
    expect(await b.index.indexRevision(b.scope, 'rev_없는판' as RevisionId)).toMatchObject({ status: 'failed', error: { kind: 'not_found' } })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 0, missing: 0, stale: 0 } })
    expect(existsSync(b.t.home.searchDb)).toBe(false)
  })

  it('읽기 부품이 막혀 있으면 색인도 막힘으로 돌려줍니다', async () => {
    const b = await bench()
    const seeded = await b.add('docs/대출 규정.md', '대출 기간은 14일입니다.\n')
    const blockedExtractor: Extractor = { list: () => [], extractBlob: async () => notImplemented('extract.extractBlob'), readText: async () => notImplemented('extract.readText') }
    const index = createSearchIndex({ store: b.t.store, home: b.t.home, extractor: blockedExtractor, clock: b.t.clock, ids: b.t.ids })
    cleanups.push(() => index.close())
    expect(await index.indexRevision(b.scope, seeded.revision.id)).toMatchObject({ status: 'blocked', needs: 'implementation:extract' })
    expect(await index.reindex(b.scope)).toMatchObject({ status: 'blocked', needs: 'implementation:extract' })
  })

  it('단위를 골라 지웁니다', async () => {
    const b = await bench()
    const seeded = await indexCorpus(b)
    const target = seeded.get('docs/대출 규정.md') as SeededItem
    expect(await b.index.removeUnits(b.scope, {})).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await b.index.removeUnits(b.scope, { itemId: target.item.id })).toEqual({ status: 'ok', value: { removed: 1 } })
    expect(await find(b.index, b.scope, '대출')).toEqual({ total: 0, hits: [] })
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length - 1, missing: 1, stale: 0 } })
    const others = [...seeded.values()].filter((item) => item !== target)
    expect(await b.index.removeUnits(b.scope, { unitIds: others.map((item) => item.revision.id) })).toEqual({ status: 'ok', value: { removed: CORPUS.length - 1 } })
    expect(await b.t.store.db.selectFrom('derivation').select('id').where('kind', '=', 'fts').execute()).toEqual([])
  })

  it('단위를 직접 넣을 수 있고, 종류가 revision 이면 단위 ID 가 자료 판 ID 여야 합니다', async () => {
    const b = await bench()
    const seeded = await b.t.seed.item({ path: 'docs/상호대차 안내.md', content: '상호대차 안내' })
    const unit = { unitKind: 'revision' as const, revisionId: seeded.revision.id, itemId: seeded.item.id, sourceId: seeded.item.source_id, title: '상호대차 안내', path: 'docs/상호대차 안내.md', text: '다른 도서관의 책을 빌려 옵니다.' }
    expect(await b.index.indexUnit(b.scope, { ...unit, unitId: 'unit-1' })).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await b.index.indexUnit(b.scope, { ...unit, unitId: seeded.revision.id })).toEqual({ status: 'ok', value: { indexed: true } })
    expect((await find(b.index, b.scope, '상호대차')).hits.map((hit) => [hit.title, hit.itemId])).toEqual([['상호대차 안내', seeded.item.id]])
    expect(paths(await find(b.index, b.scope, '도서관'))).toEqual(['docs/상호대차 안내.md'])
  })

  it('틀린 limit · offset 은 invalid_input 입니다', async () => {
    const b = await bench()
    expect(await b.index.search(b.scope, { q: '대출', limit: 0 })).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await b.index.search(b.scope, { q: '대출', limit: 1.5 })).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
    expect(await b.index.search(b.scope, { q: '대출', offset: -1 })).toMatchObject({ status: 'failed', error: { kind: 'invalid_input' } })
  })
})

describe('같은 조건이면 같은 순서', () => {
  it('점수가 같으면 단위 ID 순이고, 쪽을 나눠도 순서가 이어집니다', async () => {
    const b = await bench()
    const ids: string[] = []
    // 내용과 경로의 토큰 수가 같은 자료 다섯 건 → 점수가 같습니다.
    for (const no of [3, 1, 5, 2, 4]) ids.push((await b.addIndexed(`기록/대장-${no}.txt`, '예약 대기 순번 기록\n')).revision.id)
    const all = await find(b.index, b.scope, '예약')
    expect(all.total).toBe(5)
    expect(new Set(all.hits.map((hit) => hit.score)).size).toBe(1)
    expect(all.hits.map((hit) => hit.unitId)).toEqual([...ids].sort())
    expect(await find(b.index, b.scope, '예약')).toEqual(all)

    const firstPage = await find(b.index, b.scope, '예약', { limit: 2 })
    const secondPage = await find(b.index, b.scope, '예약', { limit: 2, offset: 2 })
    const lastPage = await find(b.index, b.scope, '예약', { limit: 2, offset: 4 })
    expect([firstPage.total, secondPage.total, lastPage.total]).toEqual([5, 5, 5])
    expect([...firstPage.hits, ...secondPage.hits, ...lastPage.hits]).toEqual(all.hits)
    expect(await find(b.index, b.scope, '예약', { limit: 2, offset: 10 })).toEqual({ total: 5, hits: [] })
  })

  it('낱말이 더 자주, 제목과 경로에도 나오는 자료가 앞에 옵니다', async () => {
    const b = await bench()
    await b.addIndexed('notes/창구 일지.txt', '오늘은 한산했습니다.\n예약 한 건을 처리했습니다.\n그 밖에는 별일이 없었습니다.\n')
    await b.addIndexed('docs/예약 안내.md', '# 예약 안내\n\n예약은 회원만 할 수 있습니다.\n예약은 세 권까지입니다.\n')
    const found = await find(b.index, b.scope, '예약')
    expect(found.hits.map((hit) => hit.path)).toEqual(['docs/예약 안내.md', 'notes/창구 일지.txt'])
    expect(found.hits[0]?.score).toBeGreaterThan(found.hits[1]?.score ?? Number.POSITIVE_INFINITY)
  })
})

describe('다시 색인(reindex)', () => {
  const QUERIES = ['대출', '연체료', '반납', 'fee', 'cancel', '창구', '창구 예약', 'member_grade', '회의록', '상호대차']

  async function snapshot(index: SearchIndex, scope: Scope): Promise<Record<string, SearchResult>> {
    const out: Record<string, SearchResult> = {}
    for (const q of QUERIES) out[q] = await find(index, scope, q)
    return out
  }

  it('search.db 를 지운 뒤 다시 색인하면 같은 질의에 같은 결과와 같은 순서가 나옵니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    await b.addIndexed('회의록/예약 정책 회의록.md'.normalize('NFD'), '# 정책 검토\n\n상호대차 신청은 한 달에 세 번까지입니다.\n창구 예약도 다룹니다.\n'.normalize('NFD'))
    await b.addIndexed('notes/창구 당번.txt', '창구 당번표\n창구 예약 접수는 오전에만 합니다.\n')
    const total = CORPUS.length + 2
    const before = await snapshot(b.index, b.scope)
    expect(before['창구']?.total).toBe(4)
    expect(before['대출']?.hits[0]?.snippets.length).toBeGreaterThan(0)

    await b.index.close()
    for (const file of b.searchDbFiles()) rmSync(file, { force: true })
    expect(existsSync(b.t.home.searchDb)).toBe(false)

    const index = b.reopenIndex()
    // 색인 파일이 없으면 결과가 없고, 읽기만 하는 부름은 파일을 만들지 않습니다.
    expect(await find(index, b.scope, '대출')).toEqual({ total: 0, hits: [] })
    expect(await index.status(b.scope)).toEqual({ status: 'ok', value: { units: 0, missing: total, stale: 0 } })
    expect(existsSync(b.t.home.searchDb)).toBe(false)

    expect(await index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: total, removed: 0 } })
    expect(await index.status(b.scope)).toEqual({ status: 'ok', value: { units: total, missing: 0, stale: 0 } })
    expect(await snapshot(index, b.scope)).toEqual(before)
    // 한 번 더 돌려도 같습니다.
    expect(await index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: total, removed: 0 } })
    expect(await snapshot(index, b.scope)).toEqual(before)
    expect(await b.t.store.db.selectFrom('derivation').select('id').where('kind', '=', 'fts').where('status', '=', 'done').execute()).toHaveLength(total)
  })

  it('장부에 적히지 않은 자료(아직 색인하지 않은 판)도 다시 색인할 때 들어갑니다', async () => {
    const b = await bench()
    await b.add('docs/대출 규정.md', '대출 기간은 14일입니다.\n')
    await b.add('docs/반납 안내.md', '반납은 무인 반납함에도 할 수 있습니다.\n')
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 0, missing: 2, stale: 0 } })
    expect(await b.index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: 2, removed: 0 } })
    expect(paths(await find(b.index, b.scope, '반납'))).toEqual(['docs/반납 안내.md'])
  })

  it('읽어 낸 글을 가져오지 못한 단위는 색인에서 빼고 장부에 실패로 드러냅니다', async () => {
    const b = await bench()
    const kept = await b.addIndexed('docs/대출 규정.md', '대출 기간은 14일입니다.\n')
    const lost = await b.addIndexed('docs/반납 안내.md', '반납은 무인 반납함에도 할 수 있습니다.\n')
    b.extractor.lose(b.scope, lost.revision.sha256)
    expect(await b.index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: 1, removed: 1 } })
    expect(await find(b.index, b.scope, '반납')).toEqual({ total: 0, hits: [] })
    const rows = await b.t.store.db.selectFrom('derivation').select(['input_key', 'status', 'failure_detail']).where('kind', '=', 'fts').orderBy('status').execute()
    expect(rows).toEqual([
      { input_key: kept.revision.id, status: 'done', failure_detail: null },
      { input_key: lost.revision.id, status: 'failed', failure_detail: '읽어 낸 글을 가져오지 못했습니다(not_found)' },
    ])
  })

  it('repair 는 빠진 단위만 채우고 아무것도 지우지 않습니다(읽어 낸 글을 가져오지 못한 단위는 실패로 적습니다)', async () => {
    const b = await bench()
    const kept = await b.addIndexed('docs/대출 규정.md', '대출 기간은 14일입니다.\n')
    await b.add('docs/반납 안내.md', '반납은 무인 반납함에도 할 수 있습니다.\n')
    const lost = await b.add('docs/예약 안내.md', '예약한 책은 3일 동안 보관합니다.\n')
    b.extractor.lose(b.scope, lost.revision.sha256)
    expect(await b.index.status(b.scope)).toEqual({ status: 'ok', value: { units: 1, missing: 2, stale: 0 } })

    expect(await b.index.repair(b.scope)).toEqual({ status: 'ok', value: { indexed: 1, unreadable: 1 } })
    expect(paths(await find(b.index, b.scope, '반납'))).toEqual(['docs/반납 안내.md'])
    expect(paths(await find(b.index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
    expect(await find(b.index, b.scope, '예약')).toEqual({ total: 0, hits: [] })
    const rows = await b.t.store.db.selectFrom('derivation').select(['input_key', 'status']).where('kind', '=', 'fts').execute()
    expect(rows.find((row) => row.input_key === kept.revision.id)?.status).toBe('done')
    expect(rows.find((row) => row.input_key === lost.revision.id)?.status).toBe('failed')
    // 다시 돌리면 채울 것이 읽지 못한 하나뿐입니다.
    expect(await b.index.repair(b.scope)).toEqual({ status: 'ok', value: { indexed: 0, unreadable: 1 } })
  })

  it('search.db 가 없어도 repair 가 새로 만들어 채웁니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    await b.index.close()
    for (const file of b.searchDbFiles()) rmSync(file, { force: true })
    const index = b.reopenIndex()
    expect(await index.repair(b.scope)).toEqual({ status: 'ok', value: { indexed: CORPUS.length, unreadable: 0 } })
    expect(await index.status(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length, missing: 0, stale: 0 } })
    expect(paths(await find(index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
  })

  it('손상된 search.db 는 검색에서 손상으로 알리고, 다시 색인하면 새로 만듭니다', async () => {
    const b = await bench()
    await indexCorpus(b)
    await b.index.close()
    for (const file of b.searchDbFiles()) rmSync(file, { force: true })
    writeFileSync(b.t.home.searchDb, '이것은 SQLite 파일이 아닙니다. 도서관 대출 관리 시스템의 시험용 쓰레기 값입니다.')

    const index = b.reopenIndex()
    expect(await index.search(b.scope, { q: '대출' })).toMatchObject({ status: 'failed', error: { kind: 'corrupt' } })
    expect(await index.reindex(b.scope)).toEqual({ status: 'ok', value: { units: CORPUS.length, removed: 0 } })
    expect(paths(await find(index, b.scope, '대출'))).toEqual(['docs/대출 규정.md'])
  })
})

describe('명령줄 도구', () => {
  it('`ragdb search 대출` 이 결과를 출력합니다', async () => {
    const b = await bench()
    const seeded = await indexCorpus(b)
    const item = seeded.get('docs/대출 규정.md') as SeededItem
    // 명령줄 도구는 다른 프로세스에서 같은 데이터 폴더를 엽니다.
    await b.index.close()
    const bin = fileURLToPath(new URL('../../../bin/ragdb.mjs', import.meta.url))
    const run = spawnSync(process.execPath, [bin, 'search', '대출'], { env: { ...process.env, ...b.temp.env }, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60_000 })
    expect({ status: run.status, stderr: run.stderr.trim() }).toEqual({ status: 0, stderr: '' })
    const lines = run.stdout.split(/\r?\n/).filter((line) => line.trim() !== '')
    expect(lines[0]).toBe("'대출' — 1건")
    expect(lines[1]).toBe(`${item.item.id as ItemId}  docs/대출 규정.md`)
  }, 90_000)
})
