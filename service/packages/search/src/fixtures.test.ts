/**
 * 시험 자료(fixtures)의 기대값으로 하는 검색 시험.
 *
 * 수집과 읽기는 다른 꾸러미의 일이라 여기서는 흉내 냅니다: expected.json 이 '받음'으로 적은 파일을 장부에 넣고,
 * 읽어 낸 글 자리에는 시험 자료 정의의 본문 평문(FixtureFile.body)을 붙입니다. 그 뒤의 색인과 검색은 실제 구현입니다.
 * expected.json 의 search[] — mustHit 는 모두 나와야 하고 mustNotHit 는 하나도 나오면 안 됩니다.
 */
import { withProject } from '@ragdb/core'
import { createTempHome, expectedFixture, expectedMode, fixtureSpec, loadExpected, openTestStore, type FixtureName, type ScanModeName } from '@ragdb/testkit'
import { afterEach, describe, expect, it } from 'vitest'
import { createSearchIndex } from './index.ts'
import { createFakeExtractor } from './testing.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)()
})

async function ingestFixture(name: FixtureName, mode: ScanModeName) {
  const temp = await createTempHome(`ragdb-search-fx-${name}-${mode}-`)
  const t = await openTestStore({ home: temp.home })
  const extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  const index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  cleanups.push(async () => {
    await index.close()
    await t.cleanup()
    await temp.cleanup()
  })

  const spec = fixtureSpec(name)
  const expected = expectedMode(name, mode)
  const expectedFiles = new Map(expectedFixture(name).files.map((file) => [file.path, file]))
  const outcomes: Array<{ path: string; indexed: boolean; skipped: string | null; expectIndexed: boolean }> = []
  for (const entry of expected.entries) {
    if (entry.outcome !== 'received' || entry.isDir) continue
    const file = spec.files.find((candidate) => candidate.path === entry.path)
    const facts = expectedFiles.get(entry.path)
    if (file === undefined || facts === undefined) throw new Error(`시험 자료 정의에 없는 파일입니다: ${entry.path}`)
    const seeded = await t.seed.item({ path: file.path, content: file.data, secretSuspect: expected.secretSuspects.includes(file.path) })
    // 읽기 흉내: 글을 읽어 낸 파일에는 본문 평문을, '파일 정보만'에는 빈 글을 붙이고, 읽기 실패에는 아무것도 붙이지 않습니다.
    if (file.read?.status === 'done') {
      const metadataOnly = file.read.format === 'metadata-only'
      await extractor.put(t.scope, seeded.revision.sha256, metadataOnly ? '' : file.body, metadataOnly ? { method: 'metadata-only' } : {})
    }
    const result = await index.indexRevision(t.scope, seeded.revision.id)
    if (result.status !== 'ok') throw new Error(`색인이 실패했습니다: ${file.path} ${JSON.stringify(result)}`)
    outcomes.push({ path: file.path, ...result.value, expectIndexed: facts.indexed })
  }
  return { t, index, outcomes, expected }
}

const CASES: Array<[FixtureName, ScanModeName]> = [
  ['library-loans', 'walk'],
  ['library-loans', 'git'],
  ['library-docs', 'walk'],
]

describe.each(CASES)('시험 자료 %s (%s)', (name, mode) => {
  it('색인에 들어가야 하는 파일만 들어가고, 검색 기대값(mustHit · mustNotHit)이 맞습니다', async () => {
    const { t, index, outcomes, expected } = await ingestFixture(name, mode)

    // 색인 여부가 기대값의 indexed 와 같습니다(비밀 의심 · 읽기 실패 · 파일 정보만은 들어가지 않습니다).
    expect(outcomes.map((outcome) => [outcome.path, outcome.indexed])).toEqual(outcomes.map((outcome) => [outcome.path, outcome.expectIndexed]))
    for (const path of expected.secretSuspects) expect(outcomes.find((outcome) => outcome.path === path)?.skipped).toBe('secret-suspect')
    const indexedCount = outcomes.filter((outcome) => outcome.indexed).length
    expect(await index.status(t.scope)).toEqual({ status: 'ok', value: { units: indexedCount, missing: 0, stale: 0 } })

    const cases = loadExpected().search.filter((search) => search.fixture === name && search.mode === mode)
    expect(cases.length).toBeGreaterThan(0)
    for (const search of cases) {
      const result = await index.search(t.scope, { q: search.q, limit: 200 })
      if (result.status !== 'ok') throw new Error(`검색이 실패했습니다: ${search.q} ${JSON.stringify(result)}`)
      const found = new Set(result.value.hits.map((hit) => hit.path))
      expect(result.value.total, search.q).toBe(found.size)
      expect(
        search.mustHit.filter((path) => !found.has(path)),
        `'${search.q}' 에 나와야 하는데 빠진 자료`,
      ).toEqual([])
      expect(
        search.mustNotHit.filter((path) => found.has(path)),
        `'${search.q}' 에 나오면 안 되는데 나온 자료`,
      ).toEqual([])
      // 본문에 낱말이 있는 자료에는 발췌가 붙고, 맞은 자리는 발췌의 글자 위치입니다.
      for (const hit of result.value.hits) {
        if (!search.mustHit.includes(hit.path)) continue
        expect(hit.snippets.length, `${search.q} · ${hit.path}`).toBeGreaterThan(0)
        for (const snippet of hit.snippets) {
          expect(snippet.matches.length).toBeGreaterThan(0)
          for (const [start, end] of snippet.matches) expect(end).toBeGreaterThan(start)
        }
      }
    }
  })
})

describe('시험 자료 library-docs 의 NFD 파일 이름', () => {
  it('NFD 로 적힌 파일 이름을 NFC 질의로 찾습니다', async () => {
    const { t, index } = await ingestFixture('library-docs', 'walk')
    const nfdFile = expectedFixture('library-docs').files.find((file) => file.nameForm === 'NFD')
    expect(nfdFile).toBeDefined()
    const stored = nfdFile?.path as string
    expect(stored).not.toBe(stored.normalize('NFC'))

    // 파일 이름에만 있는 낱말(NFC 로 친 질의)
    const result = await index.search(withProject(t.scope, null), { q: '회의록'.normalize('NFC'), limit: 200 })
    if (result.status !== 'ok') throw new Error(JSON.stringify(result))
    expect(result.value.hits.map((hit) => hit.path)).toContain(stored)
    const byPhrase = await index.search(t.scope, { q: '"예약 정책 회의록"' })
    if (byPhrase.status !== 'ok') throw new Error(JSON.stringify(byPhrase))
    expect(byPhrase.value.hits.map((hit) => hit.path)).toEqual([stored])
  })
})
