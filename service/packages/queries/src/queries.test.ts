/**
 * 조회 계산 시험 — 씨앗 도우미로 줄을 직접 넣고(가상의 도서관 대출 관리 시스템) 조회 결과를 봅니다.
 * 데이터 폴더는 운영체제 임시 폴더에 이 시험만의 이름으로 만듭니다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { duplicateGroupIdOf, type ItemId, type views } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { createTempHome, openTestStore, sha256Hex, type SeededItem, type TempHome, type TestStore } from '@ragdb/testkit'
import { createItemQueries, createQueries, PART, QUESTION_INTENSITY_SETTING_KEY, type Queries } from './index.ts'

const DAY = 24 * 60 * 60 * 1000

let temp: TempHome
let t: TestStore
let q: Queries
let scope: Scope

interface Seeded {
  docsId: string
  codeId: string
  removedSourceId: string
  docsBatchId: string
  codeBatchId: string
  runningBatchId: string
  repoId: string
  otherProjectId: string
  otherMemberId: string
  items: Record<string, SeededItem>
}
let s: Seeded

const FEE_POLICY = '# 연체료 정책\n\n연체료는 하루 100원이며 회원 등급에 따라 감면합니다.\n'
const GRADE_TABLE = '회원 등급표: 일반, 우수, 명예'

/** 보이는 자료 11건(문서 경로 7, 저장소 4) + 보이지 않는 자료 4건을 넣습니다 */
async function seedLibrary(): Promise<Seeded> {
  const items: Record<string, SeededItem> = {}
  const add = async (name: string, input: Parameters<TestStore['seed']['item']>[0]): Promise<SeededItem> => {
    t.clock.tick(DAY)
    const seeded = await t.seed.item(input)
    items[name] = seeded
    return seeded
  }

  // ── 수집 경로 1: 운영 문서 폴더
  const docs = await t.seed.source({ name: '도서관 운영 문서', root_path: 'X:/example/library-docs', last_received_at: t.clock.now() })
  const docsBatch = await t.seed.batch({ source_id: docs.id, label: '운영 문서 첫 묶음' })
  const base = { sourceId: docs.id, batchId: docsBatch.id }
  const feePolicy = await add('feePolicy', { ...base, path: '규정/연체료 정책.md', content: FEE_POLICY, kind: 'document/markdown' })
  const loanRule = await add('loanRule', { ...base, path: '규정/대출 규정.hwp', content: '대출 규정(암호 걸림)', kind: 'document/hwp' })
  await add('gradeTable', { ...base, path: '회원/회원 등급표.xlsx', content: GRADE_TABLE, kind: 'document/xlsx' })
  await add('gradeTableCopy', { ...base, path: '회원/회원 등급표 사본.xlsx', content: GRADE_TABLE, kind: 'document/xlsx' })
  await add('reserveGuide', { ...base, path: '예약/예약 안내.pdf', content: '예약 안내', kind: 'document/pdf', sensitivityDecision: 'exclude' })
  const secret = await add('secret', { ...base, path: '설정/접속 정보.txt', content: 'api_key=EXAMPLE-KEY-0000', kind: 'document/text', secretSuspect: true })
  const mail = await add('mail', { ...base, path: '메일/반납 독촉 안내.eml', content: '반납 기한이 지났습니다', kind: 'mail/message' })

  // ── 수집 경로 2: 대출 시스템 저장소
  const code = await t.seed.source({ name: '대출 시스템 저장소', kind: 'code', root_path: 'X:/example/library-loans' })
  const repo = await t.seed.repo({ source_id: code.id, name: 'library-loans' })
  const codeBatch = await t.seed.batch({ source_id: code.id, label: '저장소 첫 묶음' })
  const codeBase = { sourceId: code.id, batchId: codeBatch.id, repoId: repo.id }
  const cancel = await add('cancel', { ...codeBase, path: 'src/LoanCancelService.java', content: 'class LoanCancelService {}', kind: 'code/code' })
  const feeRule = await add('feeRule', { ...codeBase, path: 'src/late_fee_rule.py', content: 'def late_fee_rule(days): return days * 100', kind: 'code/code' })
  await add('readme', { ...codeBase, path: 'README.md', content: '# library-loans', kind: 'code/doc' })
  // 다른 경로에 있는 같은 내용(완전 동일 중복). 읽기 결과는 내용(해시)에 붙으므로 연체료 정책과 함께 '읽음'이 됩니다.
  await add('feePolicyCopy', { ...codeBase, path: 'docs/member_grade.md', content: FEE_POLICY, kind: 'code/doc' })

  // ── 보이지 않는 자료
  const someone = await t.seed.member({ name: '사서 보조', email: 'assistant@library.example' })
  const otherProject = await t.seed.project({ name: '분관 프로젝트' })
  await add('hiddenPrivate', { ...base, path: '남의 메모.md', content: '남의 메모', ownerMemberId: someone.id, visibility: 'private' })
  await add('hiddenNoProject', { ...base, path: '프로젝트 밖.md', content: '프로젝트 밖', projectId: null })
  await add('hiddenExcluded', { ...base, path: '뺀 자료.md', content: '뺀 자료', projectStatus: 'excluded' })
  await add('otherProject', { ...base, path: '분관 대출 현황.md', content: FEE_POLICY, projectId: otherProject.id })

  // ── 읽기 결과
  const done = (item: SeededItem, over: Record<string, unknown> = {}) =>
    t.seed.derivation({ input_key: item.revision.sha256, chars: 40, output_path: `derived/text/${item.revision.sha256.slice(0, 8)}.md`, ...over })
  await done(feePolicy)
  await done(secret)
  await done(mail)
  await done(cancel)
  await done(feeRule)
  await t.seed.derivation({ input_key: loanRule.revision.sha256, status: 'failed', failure_reason: 'password', failure_detail: '암호가 걸린 문서', quality: null, method: null, chars: null })

  // ── 묶음의 줄(영수증)
  let seq = 0
  const entry = (batchId: string, sourceId: string, relPath: string, over: Record<string, unknown>) =>
    t.seed.entry({ batch_id: batchId as never, source_id: sourceId as never, rel_path: relPath, seq: seq++, ...over })
  for (const name of ['feePolicy', 'loanRule', 'gradeTable', 'gradeTableCopy', 'reserveGuide', 'secret', 'mail']) {
    await entry(docsBatch.id, docs.id, items[name]!.item.display_path, { outcome: 'received', item_id: items[name]!.item.id })
  }
  const userRule = await t.seed.rule({ name: '임시 파일 제외' })
  await entry(docsBatch.id, docs.id, '임시/메모.tmp', { outcome: 'excluded', reason: 'user-rule', rule_id: userRule.id })
  await entry(docsBatch.id, docs.id, '임시/초안.tmp', { outcome: 'excluded', reason: 'user-rule', rule_id: userRule.id })
  await entry(docsBatch.id, docs.id, '바로가기.lnk', { outcome: 'not_received', reason: 'link' })
  await entry(docsBatch.id, docs.id, '규정/옛 규정.md', { outcome: 'already_had' })
  for (const name of ['cancel', 'feeRule', 'readme', 'feePolicyCopy']) {
    await entry(codeBatch.id, code.id, items[name]!.item.display_path, { outcome: 'received', item_id: items[name]!.item.id })
  }

  // ── 돌고 있는 묶음(받는 중): 4줄 가운데 1줄 받음
  t.clock.tick(DAY)
  const running = await t.seed.batch({ source_id: docs.id, label: '추가 문서 묶음', status: 'receiving', finished_at: null })
  await entry(running.id, docs.id, '추가/반납 절차.md', { outcome: 'received' })
  for (const name of ['가', '나', '다']) await entry(running.id, docs.id, `추가/대기 ${name}.md`, { outcome: 'pending' })

  // ── 뗀 수집 경로
  const removed = await t.seed.source({ name: '뗀 경로', root_path: 'X:/example/removed', removed_at: t.clock.now() })

  // ── 활동 기록
  t.clock.tick(1000)
  await t.seed.activity({ text: '운영 문서 첫 묶음을 받음', kind: 'ingest', item_count: 7, batch_id: docsBatch.id })
  t.clock.tick(1000)
  await t.seed.activity({ text: '저장소 첫 묶음을 받음', kind: 'ingest', item_count: 4, batch_id: codeBatch.id, actor_type: 'auto', actor_member_id: null })
  t.clock.tick(1000)
  await t.seed.activity({ text: '규칙 적용', kind: 'rule-apply', actor_type: 'rule', actor_ref: userRule.id, detail_json: JSON.stringify({ before: '받음', after: '제외' }) })
  t.clock.tick(1000)
  await t.seed.activity({ text: '분관 프로젝트의 활동', kind: 'ingest', project_id: otherProject.id })

  return {
    docsId: docs.id,
    codeId: code.id,
    removedSourceId: removed.id,
    docsBatchId: docsBatch.id,
    codeBatchId: codeBatch.id,
    runningBatchId: running.id,
    repoId: repo.id,
    otherProjectId: otherProject.id,
    otherMemberId: someone.id,
    items,
  }
}

const VISIBLE = 11

beforeAll(async () => {
  temp = await createTempHome('ragdb-queries-')
  t = await openTestStore({ home: temp.home })
  scope = t.scope
  q = createQueries({ store: t.store, clock: t.clock })
  s = await seedLibrary()
})

afterAll(async () => {
  await t.cleanup()
  await temp.cleanup()
})

const idOf = (name: string): ItemId => s.items[name]!.item.id
const namesOf = (rows: views.ItemListResponse['rows']): string[] => rows.map((row) => row.fileName)

describe('꾸러미 표시', () => {
  it('구현됨으로 표시합니다', () => {
    expect(PART).toEqual({ name: 'queries', label: '조회 계산', implemented: true })
  })
})

describe('자료 목록', () => {
  it('이 Scope 가 볼 수 있는 자료만 나오고 건수가 넣은 줄 수와 같습니다', async () => {
    const list: views.ItemListResponse = await q.items(scope)
    expect(list.total).toBe(VISIBLE)
    expect(list.rows).toHaveLength(VISIBLE)
    expect(list.available).toBe(VISIBLE)
    expect(list.page).toBe(1)
    expect(list.pageSize).toBe(50)
    const paths = list.rows.map((row) => row.path)
    for (const hidden of ['남의 메모.md', '프로젝트 밖.md', '뺀 자료.md', '분관 대출 현황.md']) expect(paths).not.toContain(hidden)
  })

  it('한 줄의 칸을 장부의 값으로 채웁니다(소유자·공개 범위는 표의 값)', async () => {
    const list = await q.items(scope, { q: '연체료 정책' })
    expect(list.rows).toHaveLength(1)
    const row = list.rows[0]!
    const seeded = s.items.feePolicy!
    expect(row).toMatchObject({
      id: seeded.item.id,
      title: '연체료 정책.md',
      titleFrom: 'filename',
      fileName: '연체료 정책.md',
      kind: 'document/markdown',
      sourceId: s.docsId,
      path: '규정/연체료 정책.md',
      batchId: s.docsBatchId,
      date: '2026-01-06',
      receivedAt: '2026-01-06T09:00:00+09:00',
      sizeBytes: Buffer.byteLength(FEE_POLICY),
      storage: 'copied',
      readStatus: 'read',
      readFailure: null,
      readQuality: 'good',
      classification: 'unclassified',
      categoryId: null,
      repoId: null,
      quarantine: null,
      duplicateGroup: duplicateGroupIdOf(seeded.revision.sha256),
      ownerId: seeded.item.owner_member_id,
      visibility: 'private',
      progress: 'waiting-classify',
      featured: false,
      represents: 1,
      datasetIds: [],
    })
    expect(row.ownerId).toBe(scope.memberId)
  })

  it('읽기 상태를 장부에서 계산합니다', async () => {
    const list = await q.items(scope)
    const byId = new Map(list.rows.map((row) => [row.id, row]))
    expect(byId.get(idOf('loanRule'))).toMatchObject({ readStatus: 'failed', readFailure: 'password', readQuality: null, progress: 'done' })
    expect(byId.get(idOf('gradeTable'))).toMatchObject({ readStatus: 'pending', readFailure: null, progress: 'waiting-read' })
    expect(byId.get(idOf('reserveGuide'))).toMatchObject({ readStatus: 'excluded', sensitive: 'exclude', progress: 'done' })
    expect(byId.get(idOf('secret'))).toMatchObject({ readStatus: 'read', quarantine: 'secret' })
    expect(byId.get(idOf('cancel'))).toMatchObject({ kind: 'code/code', repoId: s.repoId, sourceId: s.codeId })
  })

  it('q 는 제목·파일 이름·경로에 댑니다(대소문자 무시, 본문은 보지 않음)', async () => {
    expect(namesOf((await q.items(scope, { q: 'loancancel' })).rows)).toEqual(['LoanCancelService.java'])
    expect(namesOf((await q.items(scope, { q: 'LATE_FEE' })).rows)).toEqual(['late_fee_rule.py'])
    // 경로의 폴더 이름
    expect(new Set(namesOf((await q.items(scope, { q: '회원/' })).rows))).toEqual(new Set(['회원 등급표.xlsx', '회원 등급표 사본.xlsx']))
    // 역슬래시로 적어도 같은 경로
    expect((await q.items(scope, { q: '규정\\대출' })).total).toBe(1)
    // 본문에만 있는 말은 찾지 않습니다(본문 검색은 /api/v1/search)
    expect((await q.items(scope, { q: '감면합니다' })).total).toBe(0)
    // LIKE 의 특수 글자는 글자 그대로
    expect((await q.items(scope, { q: '%' })).total).toBe(0)
    expect(namesOf((await q.items(scope, { q: 'late_fee' })).rows)).toEqual(['late_fee_rule.py'])
    expect((await q.items(scope, { q: 'lateXfee' })).total).toBe(0)
    // 빈 말은 조건 없음
    expect((await q.items(scope, { q: '   ' })).total).toBe(VISIBLE)
  })

  it('kind · sourceId · state · batchId · repoId · quarantine 조건을 지킵니다', async () => {
    expect((await q.items(scope, { kind: 'document' })).total).toBe(6)
    expect((await q.items(scope, { kind: 'mail' })).total).toBe(1)
    expect((await q.items(scope, { kind: 'code' })).total).toBe(4)
    expect((await q.items(scope, { sourceId: s.docsId })).total).toBe(7)
    expect((await q.items(scope, { sourceId: s.codeId })).total).toBe(4)
    expect((await q.items(scope, { sourceId: 'src_none' })).total).toBe(0)
    expect((await q.items(scope, { kind: 'document', sourceId: s.codeId })).total).toBe(0)
    expect(namesOf((await q.items(scope, { state: 'failed' })).rows)).toEqual(['대출 규정.hwp'])
    expect(namesOf((await q.items(scope, { state: 'excluded' })).rows)).toEqual(['예약 안내.pdf'])
    expect((await q.items(scope, { state: 'waiting' })).total).toBe(9)
    expect((await q.items(scope, { state: 'classified' })).total).toBe(0)
    expect((await q.items(scope, { batchId: s.codeBatchId })).total).toBe(4)
    expect((await q.items(scope, { repoId: s.repoId })).total).toBe(4)
    expect(namesOf((await q.items(scope, { quarantine: 'any' })).rows)).toEqual(['접속 정보.txt'])
    expect((await q.items(scope, { quarantine: 'secret' })).total).toBe(1)
    expect((await q.items(scope, { quarantine: 'macro' })).total).toBe(0)
    // 아직 없는 기능의 조건
    expect((await q.items(scope, { categoryId: 'none' })).total).toBe(VISIBLE)
    expect((await q.items(scope, { categoryId: 'cat_x' })).total).toBe(0)
    expect((await q.items(scope, { datasetId: 'ds_x' })).total).toBe(0)
  })

  it('duplicateGroup 조건은 지금 판이 같은 내용을 가리키는 자료를 고릅니다', async () => {
    const group = duplicateGroupIdOf(sha256Hex(GRADE_TABLE))
    const list = await q.items(scope, { duplicateGroup: group })
    expect(new Set(namesOf(list.rows))).toEqual(new Set(['회원 등급표.xlsx', '회원 등급표 사본.xlsx']))
    expect(list.rows.every((row) => row.duplicateGroup === group)).toBe(true)
    expect((await q.items(scope, { duplicateGroup: 'dup_000000000000000000000000' })).total).toBe(0)
    expect((await q.items(scope, { duplicateGroup: '이상한 값' })).total).toBe(0)
  })

  it('면별 건수가 조건에 맞는 자료 전체를 셉니다', async () => {
    const all = await q.items(scope)
    expect(all.facets.kind).toEqual([
      { key: 'mail', label: '메일', count: 1 },
      { key: 'document', label: '문서', count: 6 },
      { key: 'code', label: '소스코드', count: 4 },
    ])
    expect(all.facets.state).toEqual([
      { key: 'failed', label: '읽기 실패', count: 1 },
      { key: 'excluded', label: '정리에서 뺌', count: 1 },
      { key: 'waiting', label: '아직 처리 전', count: 9 },
    ])
    expect(all.facets.classification).toEqual([])
    expect(all.facets.source).toEqual([
      { key: s.docsId, label: '도서관 운영 문서', count: 7 },
      { key: s.codeId, label: '대출 시스템 저장소', count: 4 },
    ])
    for (const facet of [all.facets.kind, all.facets.state, all.facets.source]) {
      expect(facet.reduce((sum, line) => sum + line.count, 0)).toBe(all.total)
    }

    // 조건을 걸면 면도 그 안에서 셉니다. 쪽을 나눠도 면은 전체를 셉니다.
    const code = await q.items(scope, { sourceId: s.codeId, pageSize: 1 })
    expect(code.rows).toHaveLength(1)
    expect(code.total).toBe(4)
    expect(code.facets.kind).toEqual([{ key: 'code', label: '소스코드', count: 4 }])
    expect(code.facets.source).toEqual([{ key: s.codeId, label: '대출 시스템 저장소', count: 4 }])
  })

  it('쪽 나눔: 쪽을 이으면 전체와 같고 겹치지 않습니다', async () => {
    const all = await q.items(scope)
    const pages: string[] = []
    for (let page = 1; page <= 4; page++) {
      const part = await q.items(scope, { page, pageSize: 3 })
      expect(part.page).toBe(page)
      expect(part.pageSize).toBe(3)
      expect(part.total).toBe(VISIBLE)
      pages.push(...part.rows.map((row) => row.id))
    }
    expect(pages).toEqual(all.rows.map((row) => row.id))
    expect(new Set(pages).size).toBe(VISIBLE)
    // 마지막 쪽을 넘으면 마지막 쪽
    const beyond = await q.items(scope, { page: 99, pageSize: 3 })
    expect(beyond.page).toBe(4)
    expect(beyond.rows).toHaveLength(2)
    // 쪽 크기의 위 한도
    expect((await q.items(scope, { pageSize: 100_000 })).pageSize).toBe(200)
  })

  it('같은 요청은 같은 순서를 돌려줍니다(정렬마다)', async () => {
    for (const sort of ['date-desc', 'date-asc', 'received-desc', 'title'] as const) {
      const first = await q.items(scope, { sort })
      const second = await q.items(scope, { sort })
      expect(second.rows.map((row) => row.id)).toEqual(first.rows.map((row) => row.id))
      expect(first.rows).toHaveLength(VISIBLE)
    }
    const desc = await q.items(scope)
    expect(desc.rows[0]!.fileName).toBe('member_grade.md')
    expect(desc.rows.at(-1)!.fileName).toBe('연체료 정책.md')
    const asc = await q.items(scope, { sort: 'date-asc' })
    expect(asc.rows.map((row) => row.id)).toEqual(desc.rows.map((row) => row.id).toReversed())
    const byTitle = await q.items(scope, { sort: 'title' })
    const titles = byTitle.rows.map((row) => row.fileName)
    expect(titles.slice(0, 4)).toEqual(['LoanCancelService.java', 'README.md', 'late_fee_rule.py', 'member_grade.md'])
  })

  it('프로젝트를 바꾸면 그 프로젝트의 자료만, 프로젝트가 없으면 보관소 전체가 나옵니다', async () => {
    const other = await q.items(withProject(scope, s.otherProjectId as never))
    expect(namesOf(other.rows)).toEqual(['분관 대출 현황.md'])
    // 다른 프로젝트 안에서는 같은 내용이 한 건뿐이라 중복 묶음이 아닙니다.
    expect(other.rows[0]!.duplicateGroup).toBeNull()
    // 보관소 전체: 자기 것과 공유된 것(남의 개인 자료만 빠짐)
    expect((await q.items(withProject(scope, null))).total).toBe(VISIBLE + 3)
    expect((await q.items({ ...scope, workspaceId: 'ws_other' as never })).total).toBe(0)
  })

  it('ItemQueries 포트는 결과를 ok 로 감쌉니다', async () => {
    const port = createItemQueries({ store: t.store, clock: t.clock })
    const result = await port.listItems(scope, { kind: 'mail' })
    expect(result.status).toBe('ok')
    if (result.status === 'ok') expect(namesOf(result.value.rows)).toEqual(['반납 독촉 안내.eml'])
  })
})

describe('완전 동일 중복', () => {
  it('지금 판이 같은 내용을 가리키는 자료를 묶습니다', async () => {
    const result: views.DuplicatesResponse = await q.duplicates(scope)
    expect(result.groups).toHaveLength(2)
    expect(result.totals).toEqual({ identicalGroups: 2, identicalItems: 4, nearGroups: 0, semanticGroups: 0, versionChains: 0, chainsWithoutCanonical: 0 })
    expect(result.chains).toEqual([])
    const fee = result.groups.find((group) => group.id === duplicateGroupIdOf(sha256Hex(FEE_POLICY)))!
    expect(fee).toMatchObject({ tier: 'identical', capability: 'none', decision: 'same', similarity: null })
    // 받은 순서: 먼저 받은 것이 대표
    expect(fee.itemIds).toEqual([idOf('feePolicy'), idOf('feePolicyCopy')])
    expect(fee.representativeId).toBe(idOf('feePolicy'))
    const grade = result.groups.find((group) => group.id === duplicateGroupIdOf(sha256Hex(GRADE_TABLE)))!
    expect(grade.itemIds).toEqual([idOf('gradeTable'), idOf('gradeTableCopy')])
  })

  it('볼 수 없는 자료는 묶음에 들어가지 않습니다', async () => {
    // 다른 프로젝트에 같은 내용이 있어도 이 프로젝트의 묶음은 2건입니다.
    const here = (await q.duplicates(scope)).groups.flatMap((group) => group.itemIds)
    expect(here).not.toContain(idOf('otherProject'))
    // 보관소 전체로 보면 3건이 한 묶음
    const whole = await q.duplicates(withProject(scope, null))
    const fee = whole.groups.find((group) => group.id === duplicateGroupIdOf(sha256Hex(FEE_POLICY)))!
    expect(fee.itemIds).toHaveLength(3)
  })

  it('새 판이 들어와 내용이 달라지면 묶음에서 빠집니다', async () => {
    const extraA = await t.seed.item({ sourceId: s.docsId as never, batchId: s.docsBatchId as never, path: '임시/반납함 위치.md', content: '반납함 위치 안내', projectId: s.otherProjectId as never })
    await t.seed.item({ sourceId: s.docsId as never, batchId: s.docsBatchId as never, path: '임시/반납함 위치 사본.md', content: '반납함 위치 안내', projectId: s.otherProjectId as never })
    const other = withProject(scope, s.otherProjectId as never)
    expect((await q.duplicates(other)).groups).toHaveLength(1)
    await t.seed.revision(extraA.item.id, { content: '반납함 위치 안내(고침)' })
    expect((await q.duplicates(other)).groups).toHaveLength(0)
  })
})

describe('자료 상세', () => {
  it('읽은 문서: 원본 · 카드 · 정리본 · 중복 묶음', async () => {
    const asked: string[] = []
    const detail = (await q.item(scope, idOf('feePolicy'), {
      readText: async (sha256) => {
        asked.push(sha256)
        return FEE_POLICY
      },
    })) as views.ItemDetail
    expect(detail).not.toBeNull()
    expect(asked).toEqual([sha256Hex(FEE_POLICY)])
    expect(detail.row.id).toBe(idOf('feePolicy'))
    expect(detail.hasBody).toBe(true)
    expect(detail.why).toBeNull()
    expect(detail.raws).toHaveLength(1)
    const raw = detail.raws[0]!
    expect(raw).toMatchObject({ kind: 'document', fileName: '연체료 정책.md', format: 'markdown', extension: 'md', readStatus: 'read', ownerId: scope.memberId })
    // 첫째는 자기 자리, 그다음은 같은 내용이 있는 다른 자리
    expect(raw.locations.map((location) => location.path)).toEqual(['규정/연체료 정책.md', 'docs/member_grade.md'])
    expect(detail.card).toMatchObject({
      id: idOf('feePolicy'),
      title: { value: '연체료 정책.md', origin: 'extracted' },
      language: { value: 'ko', origin: 'inferred' },
      classification: { state: 'unclassified', basis: null },
      vector: { status: 'ready-text-only' },
      llmSentCount: 0,
    })
    expect(detail.card!.source.value).toBe('도서관 운영 문서:/규정/연체료 정책.md')
    expect(detail.curated).toMatchObject({ itemId: idOf('feePolicy'), markdown: FEE_POLICY, corrections: [] })
    expect(detail.curated!.path).toMatch(/^derived\/text\//)
    expect(detail.duplicateGroup).toMatchObject({ id: duplicateGroupIdOf(sha256Hex(FEE_POLICY)), itemIds: [idOf('feePolicy'), idOf('feePolicyCopy')] })
    expect(detail.row.duplicateGroup).toBe(detail.duplicateGroup!.id)
    expect(detail.similar).toEqual([])
    expect(detail.versions).toEqual([])
  })

  it("'비밀 의심' 자료의 글은 읽어 오지 않습니다", async () => {
    let called = 0
    const detail = await q.item(scope, idOf('secret'), {
      readText: async () => {
        called++
        return 'api_key=EXAMPLE-KEY-0000'
      },
    })
    expect(called).toBe(0)
    expect(detail!.curated).toBeNull()
    expect(detail!.row.quarantine).toBe('secret')
    expect(JSON.stringify(detail)).not.toContain('EXAMPLE-KEY')
  })

  it('읽기 실패·읽기 전 자료에는 카드와 정리본이 없습니다', async () => {
    const failed = await q.item(scope, idOf('loanRule'), { readText: async () => '나오면 안 되는 글' })
    expect(failed!.card).toBeNull()
    expect(failed!.curated).toBeNull()
    expect(failed!.raws[0]).toMatchObject({ readStatus: 'failed', readFailure: { reason: 'password', detail: '암호가 걸린 문서' } })
    const pending = await q.item(scope, idOf('gradeTable'))
    expect(pending!.card).toBeNull()
    expect(pending!.row.readStatus).toBe('pending')
  })

  it('읽는 함수를 주지 않으면 정리본은 비웁니다', async () => {
    const detail = await q.item(scope, idOf('mail'))
    expect(detail!.card).not.toBeNull()
    expect(detail!.curated).toBeNull()
    // 메일·코드 원본은 화면 형식의 필수 칸을 채울 수 없어 비웁니다
    expect(detail!.raws).toEqual([])
  })

  it('없는 자료와 볼 수 없는 자료는 null 입니다', async () => {
    expect(await q.item(scope, 'item_none')).toBeNull()
    expect(await q.item(scope, idOf('hiddenPrivate'))).toBeNull()
    expect(await q.item(scope, idOf('hiddenNoProject'))).toBeNull()
    expect(await q.item(scope, idOf('hiddenExcluded'))).toBeNull()
    expect(await q.item(scope, idOf('otherProject'))).toBeNull()
  })
})

describe('수집 경로와 투입 묶음', () => {
  it('떼지 않은 수집 경로와 경로별 건수', async () => {
    const list: views.SourceList = await q.sources(scope)
    expect(list.sources.map((source) => source.name)).toEqual(['도서관 운영 문서', '대출 시스템 저장소'])
    expect(list.total).toEqual({ sources: 2, raw: VISIBLE })
    const docs = list.sources[0]!
    expect(docs).toMatchObject({
      id: s.docsId,
      kind: 'folder',
      layer: 'manual',
      method: 'drop',
      location: 'X:/example/library-docs',
      status: 'ok',
      storage: 'copied',
      funnel: { raw: 7, readFailed: 1, excluded: 1, read: 3, unclassified: 0, classified: 0 },
      pending: { read: 2, classify: 3 },
      ownerId: scope.memberId,
      batchCount: 2,
      repoIds: [],
      listRows: 7,
    })
    expect(docs.statusText).toMatch(/^\d{4}-\d{2}-\d{2}에 넣음$/)
    expect(docs.period).toEqual({ from: '2026-01', to: '2026-01' })
    // 받는 중인 묶음의 진행: 4줄 가운데 1줄
    expect(docs.progress).toMatchObject({ done: 1, total: 4 })
    const code = list.sources[1]!
    expect(code).toMatchObject({ kind: 'code', funnel: { raw: 4, read: 3 }, repoIds: [s.repoId], progress: null, batchCount: 1, statusText: '받음' })
    expect(code.facts).toEqual([{ label: 'git 저장소', value: '1개' }])
    expect(list.sources.reduce((sum, source) => sum + source.funnel.raw, 0)).toBe(list.total.raw)
  })

  it('수집 경로 하나와 그 묶음. 없는 것과 뗀 것은 null', async () => {
    const detail = (await q.source(scope, s.docsId)) as views.SourceDetail
    expect(detail.source.id).toBe(s.docsId)
    // 새것이 위
    expect(detail.batches.map((batch) => batch.id)).toEqual([s.runningBatchId, s.docsBatchId])
    expect(await q.source(scope, 'src_none')).toBeNull()
    expect(await q.source(scope, s.removedSourceId)).toBeNull()
  })

  it('영수증을 batch_entry 에서 셉니다', async () => {
    const list: views.BatchList = await q.batches(scope)
    expect(list.batches.map((batch) => batch.id)).toEqual([s.runningBatchId, s.codeBatchId, s.docsBatchId])
    expect(list.latestBatchId).toBe(s.runningBatchId)
    const docs = (await q.batch(scope, s.docsBatchId))!
    expect(docs).toMatchObject({ sourceId: s.docsId, label: '운영 문서 첫 묶음', status: 'done', by: { type: 'member', memberId: scope.memberId }, verdict: null })
    expect(docs.receipt).toMatchObject({ scanned: 11, notReceived: 3, received: 8, alreadyHad: 1, excluded: 0, readFailed: 1 })
    expect(docs.receipt.scanned).toBe(docs.receipt.received + docs.receipt.notReceived)
    expect(docs.receipt.notReceivedLines).toEqual([
      { key: 'user-rule', label: '사용자 규칙', count: 2 },
      { key: 'link', label: '링크(따라가지 않음)', count: 1 },
    ])
    expect(docs.receipt.readFailedLines).toEqual([{ key: 'password', label: '암호 걸림', count: 1 }])
    const running = (await q.batch(scope, s.runningBatchId))!
    expect(running.status).toBe('receiving')
    expect(running.finishedAt).toBeNull()
    expect(await q.batch(scope, 'batch_none')).toBeNull()
  })

  it('돌고 있는 묶음의 진행', async () => {
    const running = await q.runningBatches(scope)
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({ batchId: s.runningBatchId, sourceId: s.docsId, status: 'receiving', done: 1, total: 4 })
    expect(running[0]!.entries).toMatchObject({ scanned: 4, received: 1, pending: 3 })
  })
})

describe('요약과 홈', () => {
  it('요약의 수집 경로·원본 건수가 넣은 줄 수와 같습니다', async () => {
    const summary: views.Summary = await q.summary(scope)
    expect(summary.scene).toBe('first-ingest')
    expect(summary.counts).toEqual({
      sources: 2,
      rawItems: VISIBLE,
      curatedItems: 0,
      questions: 0,
      outbox: 0,
      categoriesConfirmed: 0,
      categoryCandidates: 0,
      datasets: 0,
      portalConnected: 0,
      members: 2,
    })
    expect(Object.keys(summary.counts)).toHaveLength(10)
    const projects = new Map(summary.projects.map((project) => [project.id as string, project.itemCount]))
    expect(projects.get(scope.projectId as string)).toBe(VISIBLE)
    expect(projects.get(s.otherProjectId)).toBeGreaterThanOrEqual(1)
    expect(summary.job).toMatchObject({ percent: 25 })
    expect(summary.job!.label).toContain('받는 중')
  })

  it('홈의 깔때기 합이 넣은 줄 수와 같습니다', async () => {
    const home: views.HomeOverview = await q.home(scope)
    const f = home.funnel
    expect(f.raw).toBe(VISIBLE)
    expect(f.read + f.readFailed + f.excluded + f.pendingRead).toBe(VISIBLE)
    expect(f).toEqual({ raw: 11, read: 6, readFailed: 1, excluded: 1, pendingRead: 3, cardDone: 6, classified: 0, unclassified: 0, pendingClassify: 6, inDatasets: 0 })
    expect(f.cardDone).toBe(f.classified + f.unclassified + f.pendingClassify)
    expect(home.raw.total).toBe(VISIBLE)
    expect(home.raw.sourceCount).toBe(2)
    expect(home.raw.sources.reduce((sum, line) => sum + line.raw, 0)).toBe(VISIBLE)
    expect(home.waiting).toEqual({ total: 9, pendingRead: 3, pendingClassify: 6, unclassified: 0 })
    expect(home.scene).toBe('first-ingest')
    expect(home.moment).toBe('')
    expect(home.job).toMatchObject({ done: 1, total: 4, percent: 25 })
    expect(home.questions).toEqual({ total: 0, mandatory: 0, itemCount: 0, items: [] })
    expect(home.datasets).toEqual([])
  })

  it('최근 활동 · 주의 · 다음 할 일을 상태에서 계산합니다', async () => {
    const home = await q.home(scope)
    expect(home.activityTotal).toBe(3)
    expect(home.activity.map((line) => line.text)).toEqual(['규칙 적용', '저장소 첫 묶음을 받음', '운영 문서 첫 묶음을 받음'])
    expect(home.attention.map((line) => line.key)).toEqual(['read-failed', 'secret-suspect'])
    expect(home.attention[0]).toMatchObject({ text: '읽기 실패 1건', goto: '/organize/quarantine', onlyWhenLlmOn: false })
    // 도는 묶음이 있으면 기다리기
    expect(home.nextAction?.goto).toBe('/ingest/drop')
  })

  it('자료가 없는 프로젝트의 요약과 홈', async () => {
    const empty = await t.seed.project({ name: '빈 프로젝트' })
    const emptyScope = withProject(scope, empty.id)
    const summary = await q.summary(emptyScope)
    expect(summary.scene).toBe('empty')
    expect(summary.counts.rawItems).toBe(0)
    const home = await q.home(emptyScope)
    expect(home.funnel.raw).toBe(0)
    expect(home.raw).toEqual({ total: 0, sourceCount: 0, sources: [] })
    expect(home.scene).toBe('empty')
  })
})

describe('활동 기록', () => {
  it('새것이 위, 탭별 건수, 누가 했는지는 표의 값', async () => {
    const all: views.ActivityList = await q.activity(scope)
    expect(all.tab).toBe('all')
    expect(all.total).toBe(3)
    expect(all.counts).toEqual({ all: 3, ingest: 2, llm: 0, outbound: 0 })
    expect(all.rows.map((row) => row.kind)).toEqual(['rule-apply', 'ingest', 'ingest'])
    expect(all.rows[0]!.actor).toMatchObject({ type: 'rule' })
    expect(all.rows[0]!.detail).toEqual({ before: '받음', after: '제외' })
    expect(all.rows[1]!.actor).toEqual({ type: 'auto' })
    expect(all.rows[2]!.actor).toEqual({ type: 'member', memberId: scope.memberId })
    expect(all.rows[2]!.refs).toEqual({ batchId: s.docsBatchId })
    expect(all.rows[2]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/)
  })

  it('탭과 줄 수 한도', async () => {
    const ingest = await q.activity(scope, { tab: 'ingest' })
    expect(ingest.rows).toHaveLength(2)
    expect(ingest.total).toBe(2)
    const limited = await q.activity(scope, { limit: 1 })
    expect(limited.rows).toHaveLength(1)
    expect(limited.total).toBe(3)
    expect((await q.activity(scope, { tab: 'llm' })).rows).toEqual([])
    // 다른 프로젝트의 줄은 그 프로젝트에서만
    const other = await q.activity(withProject(scope, s.otherProjectId as never))
    expect(other.rows.map((row) => row.text)).toEqual(['분관 프로젝트의 활동'])
  })
})

describe('규칙 · 구성원 · 설정 · LLM · 카테고리', () => {
  it('규칙집: 제외 규칙과 적용 건수', async () => {
    const book: views.Rulebook = await q.rules(scope)
    expect(book.totals.rules).toBe(book.rules.length)
    expect(book.totals.defaults + book.totals.fromAnswers + book.totals.byUser).toBe(book.rules.length)
    const mine = book.rules.find((rule) => rule.name.off === '임시 파일 제외')!
    expect(mine).toMatchObject({ appliedCount: 2, origin: 'user', enabled: true, action: { type: 'exclude' }, createdBy: scope.memberId })
    expect(mine.conditions[0]).toMatchObject({ field: 'file-name', op: 'matches', value: ['*.tmp'] })
  })

  it('구성원: 표의 값(고정 상수가 아님)', async () => {
    const list: views.MemberList = await q.members(scope)
    expect(list.currentMemberId).toBe(scope.memberId)
    expect(list.team).toBe(true)
    expect(list.members).toHaveLength(2)
    const owner = list.members.find((member) => member.id === scope.memberId)!
    expect(owner).toMatchObject({ role: 'owner', solo: true, llmConnected: false })
    const someone = list.members.find((member) => member.id === s.otherMemberId)!
    expect(someone).toMatchObject({ name: '사서 보조', email: 'assistant@library.example', role: 'uploader', solo: false })
    // 요청한 사람이 볼 수 없는 남의 개인 자료는 세지 않습니다
    expect(someone.ownItems).toBe(0)
    expect(list.roles.length).toBeGreaterThan(0)
  })

  it('설정: 적어 둔 값이 없으면 제품의 처음 값, 있으면 그 값', async () => {
    const before: views.Settings = await q.settings(scope)
    expect(before.questions).toMatchObject({ current: 'quiet', defaultLevel: 'quiet', dailyLimit: 3 })
    expect(before.questions.levels.map((level) => level.id)).toEqual(['quiet', 'normal', 'thorough'])
    expect(before.questions.alwaysAsked).toHaveLength(4)
    await t.seed.setting({ key: QUESTION_INTENSITY_SETTING_KEY, value_json: JSON.stringify('thorough') })
    const after = await q.settings(scope)
    expect(after.questions).toMatchObject({ current: 'thorough', dailyLimit: null })
  })

  it('LLM: 연결 없음', async () => {
    const llm: views.LlmStatus = await q.llm(scope)
    expect(llm.llm).toBe('off')
    expect(llm.connections).toEqual([])
    expect(llm.usage).toMatchObject({ sends: 0, itemsEverSent: 0, itemsNeverSent: VISIBLE })
    expect(llm.scopeGrades).toHaveLength(5)
    expect(llm.sendRules).toHaveLength(5)
    expect(Object.keys(llm.policyLabels).sort()).toEqual(['always', 'ask', 'ask-every', 'never'])
  })

  it('카테고리: 빈 나무', async () => {
    const tree: views.CategoryTree = await q.categories(scope)
    expect(tree).toEqual({ groups: [], categories: [], totals: { confirmed: 0, candidates: 0, repos: 0, classified: 0 }, unclassified: { count: 0, lines: [] }, hiddenCandidates: 0 })
  })
})

describe('검색 결과에 붙일 자료 종류', () => {
  it('본문을 내보여도 되는 자료만 돌려줍니다', async () => {
    const kinds = await q.bodyVisibleKinds(scope, [idOf('feePolicy'), idOf('cancel'), idOf('secret'), idOf('reserveGuide'), idOf('hiddenPrivate'), 'item_none'])
    expect([...kinds.entries()].sort()).toEqual(
      [
        [idOf('feePolicy'), 'document/markdown'],
        [idOf('cancel'), 'code/code'],
      ].sort(),
    )
  })
})
