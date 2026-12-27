/**
 * 자료 카드·중복·버전 묶음·계보·기능 등급 등록부의 핵심 동작 — 씨앗 도우미로 줄을 넣고 조회 결과를 봅니다.
 * 넣는 자료는 모두 가상입니다(다운로드 폴더처럼 섞인 폴더 하나와 저장소 하나).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { openTestStore, type SeededItem, type TestStore } from '@ragdb/testkit'
import { createLibraryQueries, getFeatures, guessChains, parseName, typeGroupOf, type LibraryQueries } from './index.ts'
import type { ChainCandidate } from './versions.ts'

const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024

let t: TestStore
let q: LibraryQueries
let scope: Scope
const items: Record<string, SeededItem> = {}
let downloadsId: string
let firstBatchId: string
let secondBatchId: string

const query = (over: Record<string, unknown> = {}): v1.LibraryItemsQuery => v1.LibraryItemsQuery.parse(over)
const lineOf = (lines: v1.FacetLine[], key: string): number => lines.find((line) => line.key === key)?.count ?? 0

beforeAll(async () => {
  t = await openTestStore()
  scope = t.scope
  q = createLibraryQueries({ store: t.store, clock: t.clock })

  const downloads = await t.seed.source({ name: '내려받은 것', root_path: 'X:/example/downloads' })
  downloadsId = downloads.id
  const batch = await t.seed.batch({ source_id: downloads.id, label: '첫 묶음' })
  firstBatchId = batch.id
  const base = { sourceId: downloads.id, batchId: batch.id }
  const add = async (name: string, input: Parameters<TestStore['seed']['item']>[0]): Promise<void> => {
    t.clock.tick(DAY)
    items[name] = await t.seed.item(input)
  }
  await add('setup', { ...base, path: 'viewer-setup.exe', kind: 'document/other', sizeBytes: 40 * MB })
  await add('msi', { ...base, path: 'tools/reader.msi', kind: 'document/other', sizeBytes: 12 * MB })
  await add('zip', { ...base, path: '자료 모음.zip', kind: 'document/zip', sizeBytes: 3 * MB })
  await add('movie', { ...base, path: '발표 녹화.mp4', kind: 'document/other', sizeBytes: 150 * MB })
  await add('photo', { ...base, path: '사진/현판.jpg', content: '가상 그림', kind: 'document/image' })
  // 버전 묶음: 같은 폴더의 세 판 + 내용이 같은 복사본
  await add('planV1', { ...base, path: '기획/운영 계획_v1.docx', content: '운영 계획 첫 판', kind: 'document/docx' })
  await add('planV2', { ...base, path: '기획/운영 계획_v2.docx', content: '운영 계획 둘째 판', kind: 'document/docx' })
  await add('planFinal', { ...base, path: '기획/운영 계획_최종.docx', content: '운영 계획 마지막 판', kind: 'document/docx' })
  await add('planCopy', { ...base, path: '기획/운영 계획_최종 (1).docx', content: '운영 계획 마지막 판', kind: 'document/docx' })
  // 같은 내용이 다른 폴더에 또 있음
  await add('guide', { ...base, path: '이용 안내.pdf', content: '이용 안내 본문', kind: 'document/pdf' })
  await add('guideAgain', { ...base, path: '보관/이용 안내 사본.pdf', content: '이용 안내 본문', kind: 'document/pdf' })
  // 연속물과 날짜가 붙은 문서는 판이 아닙니다
  await add('minutes1', { ...base, path: '회의록_20260105.txt', content: '첫 회의', kind: 'document/text' })
  await add('minutes2', { ...base, path: '회의록_20260112.txt', content: '둘째 회의', kind: 'document/text' })
  await add('broken', { ...base, path: '깨진 표.xlsx', content: '깨진 표', kind: 'document/xlsx' })

  // 저장소 안의 같은 이름은 묶지 않습니다
  const code = await t.seed.source({ name: '대출 시스템 저장소', kind: 'code', root_path: 'X:/example/library-loans' })
  const repo = await t.seed.repo({ source_id: code.id, name: 'library-loans' })
  const codeBatch = await t.seed.batch({ source_id: code.id, label: '저장소 묶음' })
  const codeBase = { sourceId: code.id, batchId: codeBatch.id, repoId: repo.id }
  await add('readme', { ...codeBase, path: 'README.md', content: '# library-loans', kind: 'code/doc' })
  await add('readmeOld', { ...codeBase, path: 'docs/README_old.md', content: '# 옛 안내', kind: 'code/doc' })
  await add('service', { ...codeBase, path: 'src/LoanService.ts', content: 'export class LoanService {}', kind: 'code/code' })

  // 읽기 결과
  const read = (item: SeededItem, over: Record<string, unknown> = {}) => t.seed.derivation({ input_key: item.revision.sha256, chars: 20, ...over })
  await read(items.planV1 as SeededItem, { processor: 'docx', output_path: 'derived/text/plan-v1.md' })
  await read(items.guide as SeededItem, { processor: 'pdf', pages: 2 })
  await read(items.photo as SeededItem, { processor: 'metadata', method: 'metadata-only', quality: null })
  await read(items.broken as SeededItem, { processor: 'xlsx', status: 'failed', failure_reason: 'corrupt', quality: null })

  // 계보: 운영 계획 v1 을 둘째 묶음에서 다시 받아 판이 하나 더 생김
  await t.seed.entry({ batch_id: batch.id, source_id: downloads.id, rel_path: '기획/운영 계획_v1.docx', outcome: 'received', item_id: (items.planV1 as SeededItem).item.id })
  t.clock.tick(DAY)
  const second = await t.seed.batch({ source_id: downloads.id, label: '다시 받기' })
  secondBatchId = second.id
  const rev2 = await t.seed.revision((items.planV1 as SeededItem).item.id, { content: '운영 계획 첫 판(고침)', batchId: second.id })
  await t.seed.entry({ batch_id: second.id, source_id: downloads.id, rel_path: '기획/운영 계획_v1.docx', outcome: 'received', item_id: (items.planV1 as SeededItem).item.id, revision_id: rev2.id })
  await t.seed.derivation({ input_key: rev2.sha256, processor: 'docx', processor_version: '2', chars: 25, output_path: 'derived/text/plan-v1-b.md' })
})

afterAll(async () => {
  await t.cleanup()
})

describe('종류 묶음', () => {
  it('확장자를 먼저 보고, 모르면 자료 종류로 정합니다', () => {
    expect(typeGroupOf('document/other', 'exe')).toBe('installer')
    expect(typeGroupOf('document/other', 'mp4')).toBe('video')
    expect(typeGroupOf('document/zip', '7z')).toBe('archive')
    expect(typeGroupOf('document/xlsx', 'csv')).toBe('sheet')
    expect(typeGroupOf('code/code', 'ts')).toBe('code')
    expect(typeGroupOf('code/doc', 'md')).toBe('document')
    expect(typeGroupOf('code/config', 'json')).toBe('config')
    expect(typeGroupOf('document/other', '')).toBe('other')
  })
})

describe('자료 목록과 면', () => {
  it('조건이 없으면 전체와 종류 묶음별 건수가 나옵니다', async () => {
    const res = await q.items(scope, query())
    expect(res.total).toBe(17)
    expect(res.all).toBe(17)
    expect(lineOf(res.facets.group, 'installer')).toBe(2)
    expect(lineOf(res.facets.group, 'archive')).toBe(1)
    expect(lineOf(res.facets.group, 'video')).toBe(1)
    expect(lineOf(res.facets.group, 'document')).toBe(10)
    expect(res.facets.group.find((line) => line.key === 'installer')?.label).toBe('설치 파일')
    expect(lineOf(res.facets.read, 'failed')).toBe(1)
    expect(lineOf(res.facets.read, 'info-only')).toBe(1)
    expect(lineOf(res.facets.size, 'huge')).toBe(1)
    expect(lineOf(res.facets.ext, 'docx')).toBe(4)
    expect(lineOf(res.facets.repo, 'none')).toBe(14)
    // 받은 때가 새로운 것부터
    expect(res.rows[0]?.name).toBe('LoanService.ts')
  })

  it('면 하나를 고르면 그 면의 건수는 그대로고 다른 면의 건수만 줄어듭니다', async () => {
    const res = await q.items(scope, query({ group: 'installer,archive' }))
    expect(res.total).toBe(3)
    expect(lineOf(res.facets.group, 'document')).toBe(10)
    expect(lineOf(res.facets.ext, 'docx')).toBe(0)
    expect(lineOf(res.facets.ext, 'exe')).toBe(1)
    expect(res.rows.every((row) => row.group === 'installer' || row.group === 'archive')).toBe(true)
  })

  it('이름·경로, 크기, 읽기 상태, 수집 경로로 거르고 정렬합니다', async () => {
    expect((await q.items(scope, query({ q: '운영 계획' }))).total).toBe(4)
    expect((await q.items(scope, query({ q: '기획 최종' }))).total).toBe(2)
    const big = await q.items(scope, query({ sort: 'size-desc', pageSize: 2 }))
    expect(big.rows.map((row) => row.name)).toEqual(['발표 녹화.mp4', 'viewer-setup.exe'])
    expect((await q.items(scope, query({ read: 'failed' }))).rows.map((row) => [row.name, row.readFailure])).toEqual([['깨진 표.xlsx', 'corrupt']])
    expect((await q.items(scope, query({ sourceId: downloadsId }))).total).toBe(14)
    expect((await q.items(scope, query({ repoId: 'none', ext: 'pdf' }))).total).toBe(2)
    expect((await q.items(scope, query({ batchId: secondBatchId }))).rows.map((row) => row.name)).toEqual(['운영 계획_v1.docx'])
    expect((await q.items(scope, query({ batchId: firstBatchId }))).total).toBe(13)
  })

  it('같은 내용이 또 있는 자료와 버전 묶음에 든 자료를 표시하고 거릅니다', async () => {
    const dup = await q.items(scope, query({ dup: '1' }))
    expect(dup.rows.map((row) => row.name).sort()).toEqual(['운영 계획_최종 (1).docx', '운영 계획_최종.docx', '이용 안내 사본.pdf', '이용 안내.pdf'])
    expect(dup.rows.every((row) => row.sameContentCount === 2)).toBe(true)
    const chained = await q.items(scope, query({ chain: '1' }))
    expect(chained.total).toBe(4)
    expect(new Set(chained.rows.map((row) => row.chainId)).size).toBe(1)
    expect((await q.items(scope, query())).facets.flags).toEqual({ dup: 4, chain: 4, secret: 0 })
  })

  it('모르는 조건은 받지 않습니다', () => {
    expect(v1.LibraryItemsQuery.safeParse({ nope: '1' }).success).toBe(false)
    expect(v1.LibraryItemsQuery.safeParse({ date: 'yesterday' }).success).toBe(false)
  })
})

describe('버전 묶음 추정', () => {
  it('이름에서 판 표지를 뗍니다', () => {
    expect(parseName('운영 계획_v2.docx')).toMatchObject({ base: '운영 계획', marks: [{ kind: 'version', numbers: [2] }] })
    expect(parseName('운영계획최종.docx')).toMatchObject({ base: '운영계획', marks: [{ kind: 'final' }] })
    expect(parseName('보고서 - 복사본 (2).hwp').marks.map((mark) => mark.kind)).toEqual(['copy', 'copy'])
    expect(parseName('제안서_v1.2_수정본.pptx')).toMatchObject({ base: '제안서', marks: [{ kind: 'version', numbers: [1, 2] }, { kind: 'edit' }] })
    expect(parseName('진짜최종.docx')).toMatchObject({ base: '', marks: [{ kind: 'final' }] })
    // 날짜와 맨 숫자는 표지가 아닙니다
    expect(parseName('회의록_20260105.txt').marks).toEqual([])
    expect(parseName('사진_2.jpg').marks).toEqual([])
  })

  it('같은 폴더의 판을 고친 날짜 순서로 묶고, 연속물·저장소 파일은 묶지 않습니다', async () => {
    const res = await q.duplicates(scope, 200)
    expect(res.chains.totalGroups).toBe(1)
    const chain = res.chains.groups[0] as v1.VersionChainGuess
    expect(chain.title).toBe('운영 계획')
    expect(chain.decidedBy).toBe('rule')
    // v1 을 나중에 다시 받아 고친 날짜가 가장 늦습니다 — 이름의 순서와 어긋나 확신이 낮습니다.
    expect(chain.confidence).toBe('low')
    expect(chain.members.map((member) => member.name)).toEqual(['운영 계획_v2.docx', '운영 계획_최종.docx', '운영 계획_최종 (1).docx', '운영 계획_v1.docx'])
    expect(chain.members.map((member) => member.sameAsPrevious)).toEqual([false, false, true, false])
    expect(chain.basis.join(' ')).toContain('같은 폴더')
  })

  it("이름의 순서와 날짜가 어긋나면 살펴볼 점을 적고 확신을 낮춥니다", () => {
    const file = (id: string, fileName: string, day: number, folderKey = 'a'): ChainCandidate => ({
      id,
      fileName,
      extension: 'docx',
      folderKey,
      sha256: id,
      mtimeMs: day * DAY,
      receivedAt: 100 * DAY,
      inRepo: false,
    })
    const [chain] = guessChains([file('1', '계약서_최종.docx', 1), file('2', '계약서_v2.docx', 3), file('3', '계약서_v3.docx', 2)])
    expect(chain?.confidence).toBe('low')
    expect(chain?.cautions.join(' ')).toContain('판 번호 순서')
    expect(chain?.cautions.join(' ')).toContain("'최종'이 붙은 파일보다 나중에 고친 파일")
    expect(chain?.members.find((member) => member.latestCandidate)?.item.fileName).toBe('계약서_v2.docx')

    // 표지 없는 같은 이름이 여러 폴더에 있으면 표지 붙은 것과 같은 폴더의 것만 묶습니다
    const [spread] = guessChains([file('1', '안내.md', 1, 'a'), file('2', '안내.md', 2, 'b'), file('3', '안내_old.md', 3, 'b')])
    expect(spread?.members.map((member) => member.item.id)).toEqual(['2', '3'])
  })
})

describe('같은 내용의 자료 묶음', () => {
  it('어디 어디에 있는지와 줄일 수 있는 용량을 냅니다', async () => {
    const res = await q.duplicates(scope, 200)
    expect(res.identical.totalGroups).toBe(2)
    expect(res.identical.totalItems).toBe(4)
    const guide = res.identical.groups.find((group) => group.places.some((place) => place.name === '이용 안내.pdf')) as v1.IdenticalGroup
    expect(guide.places.map((place) => place.path)).toEqual(['이용 안내.pdf', '보관/이용 안내 사본.pdf'])
    expect(guide.places[0]?.sourceName).toBe('내려받은 것')
    expect(guide.extraBytes).toBe(guide.sizeBytes)
    expect(res.identical.extraBytes).toBe(res.identical.groups.reduce((sum, group) => sum + group.extraBytes, 0))
  })
})

describe('계보', () => {
  it('원본 자리, 판의 이력, 판마다 만든 결과물, 들어온 묶음을 냅니다', async () => {
    const lineage = (await q.lineage(scope, (items.planV1 as SeededItem).item.id)) as v1.ItemLineage
    expect(lineage.origin).toMatchObject({ sourceName: '내려받은 것', rootPath: 'X:/example/downloads', path: '기획/운영 계획_v1.docx', firstBatchNo: 1, repo: null })
    expect(lineage.revisions.map((revision) => [revision.seq, revision.current, revision.batchNo])).toEqual([
      [2, true, 3],
      [1, false, 1],
    ])
    expect(lineage.revisions[0]?.sizeDelta).not.toBeNull()
    expect(lineage.revisions[0]?.derivations).toMatchObject([{ kind: 'text', kindLabel: '읽어 낸 글', processor: 'docx', processorVersion: '2', grade: 'none', statusLabel: '만들어짐' }])
    expect(lineage.revisions[1]?.derivations).toMatchObject([{ processor: 'docx', processorVersion: '1', outputPath: 'derived/text/plan-v1.md' }])
    expect(lineage.batches.map((line) => [line.batchNo, line.label, line.outcome])).toEqual([
      [3, '다시 받기', 'received'],
      [1, '첫 묶음', 'received'],
    ])
    expect(lineage.chain?.title).toBe('운영 계획')
  })

  it('같은 내용이 있는 다른 자리를 알려 주고, 볼 수 없는 자료는 null 입니다', async () => {
    const lineage = (await q.lineage(scope, (items.guide as SeededItem).item.id)) as v1.ItemLineage
    expect(lineage.sameContent.map((place) => place.path)).toEqual(['보관/이용 안내 사본.pdf'])
    // 훑기 기록이 없어도 판을 들여온 묶음은 나옵니다
    expect(lineage.batches.map((line) => line.batchNo)).toEqual([1])
    expect(await q.lineage(scope, 'itm_00000000000000000000000000')).toBeNull()
  })
})

describe('기능 등급 등록부', () => {
  it('등급별로 기능을 내고, 상태는 받은 사실에서 정합니다', async () => {
    const facts = {
      parts: [
        { name: 'ingest', implemented: true },
        { name: 'extract', implemented: true },
        { name: 'search', implemented: false },
      ],
      extractors: [{ name: 'docx', version: '1', formats: ['docx'], grade: 'none' as const }],
      embedding: null,
      llmConnected: false,
    }
    const res = await getFeatures(t.store.db, scope, facts)
    expect(res.grades.map((grade) => [grade.key, grade.label])).toEqual([
      ['none', 'LLM 없이 됨'],
      ['local', '이 PC에서 계산'],
      ['llm', 'LLM 필요'],
    ])
    const state = (key: string) => res.features.find((line) => line.key === key)?.state
    expect(state('ingest')).toBe('on')
    expect(state('search-words')).toBe('not-built')
    expect(state('version-chain')).toBe('on')
    expect(res.features.filter((line) => line.grade === 'llm').every((line) => line.state !== 'on')).toBe(true)
    expect(res.features.find((line) => line.key === 'extractor:docx')).toMatchObject({ area: '읽기 처리기', grade: 'none', state: 'on' })
    expect(res.features.find((line) => line.key === 'extractor:docx')?.facts[0]).toContain('읽음 2건')
    expect(res.usage.derivations.find((line) => line.processor === 'xlsx')).toMatchObject({ grade: 'none', done: 0, failed: 1 })
    expect(res.embedding).toEqual({ ready: false, model: null })
  })
})
