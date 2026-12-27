/**
 * 흩어진 것 찾기 시험 — 계산(scatter.ts)은 값으로, 장부를 읽는 쪽(scatter-service.ts)은 실제 장부(임시 폴더)로 봅니다.
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다. 씨앗은 scatter.fixture.ts 가 본보기 표대로 만듭니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId } from '@ragdb/contract'
import { v1 } from '@ragdb/contract'
import { failed, type Extractor } from '@ragdb/core'
import { openTestStore, SCATTER_PROJECT_NAME as PROJECT_NAME, seedScatterState as seedState, seedScatterWorld, type ScatterWorld, type TestStore } from '@ragdb/testkit'
import { remoteGroupOf, withoutCredentials } from '../remote-url.ts'
import { bundleKeyOf, bundleUp, confidenceOf, extractClues, matchCandidates, type Clue, type ScatterCandidate, type ScatterFrame } from './scatter.ts'
import { createScatter, type Scatter } from './scatter-service.ts'
import { createClassification, type Classification } from './service.ts'

let t: TestStore
let scatter: Scatter
let classify: Classification

beforeEach(async () => {
  t = await openTestStore()
  scatter = createScatter({ store: { db: t.store.db } })
  const extractor = { readText: async () => failed('not_found', '이 시험은 글을 읽지 않습니다') } as unknown as Extractor
  classify = createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids })
})

afterEach(async () => {
  await t.cleanup()
})

const frameOf = (over: Partial<ScatterFrame> = {}): ScatterFrame => ({ projectName: null, repos: [], repoFiles: [], docs: [], ...over })
const candidate = (fileName: string, over: Partial<ScatterCandidate> = {}): ScatterCandidate => ({ id: `itm_${fileName}`, sourceId: 'src_a', displayPath: fileName, fileName, sha256: `sha-${fileName}`, sizeBytes: 100, features: null, ...over })
const doc = (displayPath: string, words: string[] = []): ScatterFrame['docs'][number] => ({ displayPath, fileName: displayPath.split('/').pop() as string, sha256: `sha-${displayPath}`, sizeBytes: 100, features: words.length === 0 ? null : { title: null, words } })
const clue = (kind: Clue['kind'], key: string, over: Partial<Clue> = {}): Clue => ({ kind, key, text: key, from: 'docs', strong: kind === 'copy' || kind === 'ticket' || kind === 'repo', short: false, count: 1, matched: 1, ...over })

function bundleOf(response: v1.ScatteredResponse, itemId: string): v1.ScatterBundle {
  const found = response.bundles.filter((bundle) => bundle.itemIds.includes(itemId))
  expect(found).toHaveLength(1)
  return found[0] as v1.ScatterBundle
}

// ───────────────────────────── 본보기 표 ─────────────────────────────

describe('본보기 표 — 걸려야 하는 것과 걸리면 안 되는 것', () => {
  let world: ScatterWorld
  let response: v1.ScatteredResponse

  beforeEach(async () => {
    world = await seedScatterWorld(t)
    response = await scatter.scattered(t.scope, world.ask)
  })

  it('걸려야 하는 열 개가 묶음 여덟으로, 확실 4 · 아마 3 · 물어봐야 함 3 으로 나온다', () => {
    expect(response.frame).toEqual({ repos: 2, sources: 1, docs: 3 })
    expect(response.total).toEqual({ items: 10, sure: 4, likely: 3, ask: 3 })
    expect(response.bundles).toHaveLength(8)
    expect(response.hidden).toEqual({ bundles: 0, items: 0 })
    const { hit } = world

    // 1 · 10: 저장소 이름(loan-api · loanApi 가 같은 꼴)
    expect(bundleOf(response, hit.n1)).toMatchObject({ confidence: 'sure', clue: { kind: 'repo', text: 'loan-api' }, askReason: null, count: 2, truncated: false })
    expect(bundleOf(response, hit.n1).itemIds).toEqual([hit.n1, hit.n10])
    // 2: 번호 꼴
    expect(bundleOf(response, hit.n2)).toMatchObject({ confidence: 'sure', clue: { kind: 'ticket', text: 'LOAN-숫자' }, itemIds: [hit.n2] })
    // 3: 내용이 같음
    expect(bundleOf(response, hit.n3)).toMatchObject({ confidence: 'sure', clue: { kind: 'copy', text: '' }, itemIds: [hit.n3] })
    // 4: 폴더 이름 + 이름의 낱말이지만 같은 낱말이다(서로 독립된 근거가 아님) → 한 종류라 아마. 6과 같은 묶음
    expect(bundleOf(response, hit.n4)).toMatchObject({ confidence: 'likely', clue: { kind: 'folder', text: '대출개편' }, more: ['name'], itemIds: [hit.n4, hit.n6] })
    // 5: 이름의 낱말 하나 → 아마
    expect(bundleOf(response, hit.n5)).toMatchObject({ confidence: 'likely', clue: { kind: 'name', text: '대출개편' }, itemIds: [hit.n5] })
    // 6: 폴더 이름 하나(회의록은 흔한 낱말) → 아마
    expect(bundleOf(response, hit.n6).key).toBe(bundleOf(response, hit.n4).key)
    // 7: 낱말 셋이 겹침 → 물어봐야 함
    expect(bundleOf(response, hit.n7)).toMatchObject({ confidence: 'ask', askReason: 'weak', clue: { kind: 'words', text: '반납예정일 · 연장 · 예약대기 · 한도' }, itemIds: [hit.n7] })
    // 8: 번호 꼴이지만 다른 프로젝트에 이미 이어짐 → 물어봐야 함, 그 프로젝트의 이름과 함께
    expect(bundleOf(response, hit.n8)).toMatchObject({ confidence: 'ask', askReason: 'other-project', clue: { kind: 'ticket' }, itemIds: [hit.n8], otherProjects: [{ id: world.otherProject, name: '연체 알림', count: 1 }] })
    // 9: 짧은 낱말 하나 → 물어봐야 함
    expect(bundleOf(response, hit.n9)).toMatchObject({ confidence: 'ask', askReason: 'weak', clue: { kind: 'name', text: 'loan' }, itemIds: [hit.n9] })
  })

  it('걸리면 안 되는 열네 갈래는 어느 묶음에도 없다', () => {
    const listed = new Set(response.bundles.flatMap((bundle) => bundle.itemIds))
    for (const [name, id] of Object.entries(world.miss)) expect([name, listed.has(id)]).toEqual([name, false])
    for (const id of [...world.frameDocs, ...world.fillers]) expect(listed.has(id)).toBe(false)
    expect(listed.size).toBe(10)
  })

  it('무엇으로 찾았는지와 무엇을 버렸는지를 함께 준다. 점수 · 원격 주소 · 절대 경로는 싣지 않는다', () => {
    expect(response.dropped).toContainEqual({ text: 'api', why: 'common' })
    expect(response.dropped).toContainEqual({ text: 'web', why: 'common' })
    const clues = response.clues.map((row) => `${row.kind}:${row.text}`)
    expect(clues).toEqual(expect.arrayContaining(['repo:loan-api', 'repo:loan-web', 'ticket:LOAN-숫자', 'folder:대출개편', 'name:대출개편', 'name:loan', 'name:circulation', 'copy:', 'words:반납예정일 · 연장 · 예약대기 · 한도', 'folder:대출개편 문서']))
    // 고유한 단서가 먼저
    const strongAt = response.clues.map((row) => row.strong)
    expect(strongAt.indexOf(false)).toBeGreaterThan(strongAt.lastIndexOf(true))
    expect(response.clues.find((row) => row.kind === 'words')).toMatchObject({ strong: false, count: 4, matched: 1 })
    expect(response.clues.find((row) => row.kind === 'repo' && row.text === 'loan-web')).toMatchObject({ strong: true, matched: 0, from: 'repo' })
    expect(response.clues.find((row) => row.text === 'circulation')).toMatchObject({ kind: 'name', from: 'remote' })
    expect(response.scanned).toEqual({ candidates: 10 + 8 + 60, truncated: false })
    const text = JSON.stringify(response)
    for (const banned of ['git.library.example', 'https://', 'X:/example', 'score']) expect(text.includes(banned)).toBe(false)
  })

  it('묶음에는 있는 곳과 본보기 자료가 실리고, 묶음의 차례는 확실 → 아마 → 물어봐야 함이다', () => {
    const order = response.bundles.map((bundle) => bundle.confidence)
    expect(order).toEqual([...order].sort((a, b) => v1.SCATTER_CONFIDENCES.indexOf(a) - v1.SCATTER_CONFIDENCES.indexOf(b)))
    const first = response.bundles[0] as v1.ScatterBundle
    // 확실 가운데 자료가 가장 많은 묶음이 맨 앞
    expect(first.clue).toEqual({ kind: 'repo', text: 'loan-api' })
    expect(first.places).toEqual([{ sourceId: world.sources.inbox, sourceName: '받은 파일', count: 2 }])
    expect(first.samples).toEqual([
      { itemId: world.hit.n1, fileName: 'loan-api_배포절차.md', title: null, path: 'loan-api_배포절차.md', sourceId: world.sources.inbox, sourceName: '받은 파일' },
      { itemId: world.hit.n10, fileName: 'loanApi-오류-모음.md', title: null, path: 'loanApi-오류-모음.md', sourceId: world.sources.inbox, sourceName: '받은 파일' },
    ])
    expect(bundleOf(response, world.hit.n4).places).toEqual([{ sourceId: world.sources.shared, sourceName: '공유 문서', count: 2 }])
    // 자료 하나는 묶음 하나에만
    const all = response.bundles.flatMap((bundle) => bundle.itemIds)
    expect(new Set(all).size).toBe(all.length)
    for (const bundle of response.bundles) expect(bundle.key).toMatch(/^b_[0-9a-f]{16}$/)
  })

  it('같은 물음을 다시 하면 같은 열쇠와 같은 답이 나온다(서버에 남겨 둔 것이 없다)', async () => {
    expect(await scatter.scattered(t.scope, world.ask)).toEqual(response)
    // 뼈대의 id 차례가 달라도 같다
    expect(await scatter.scattered(t.scope, { ...world.ask, repoIds: world.ask.repoIds.toReversed() })).toEqual(response)
  })

  it('묶음 하나의 줄: 묶음의 itemIds 와 같은 차례이고, 자료마다 닿은 단서를 모두 싣는다. 없는 열쇠는 404', async () => {
    const bundle = bundleOf(response, world.hit.n1)
    const items = await scatter.scatteredItems(t.scope, { ...world.ask, bundle: bundle.key })
    expect(items.bundle).toEqual(bundle)
    expect(items.rows.map((row) => row.itemId)).toEqual(bundle.itemIds)
    expect(items.rows[0]).toMatchObject({ fileName: 'loan-api_배포절차.md', confidence: 'sure', clues: [{ kind: 'repo', text: 'loan-api' }, { kind: 'name', text: 'loan' }], otherProjects: [] })
    const other = await scatter.scatteredItems(t.scope, { ...world.ask, bundle: bundleOf(response, world.hit.n8).key })
    expect(other.rows).toMatchObject([{ itemId: world.hit.n8, confidence: 'ask', otherProjects: [{ id: world.otherProject, name: '연체 알림' }] }])
    await expect(scatter.scatteredItems(t.scope, { ...world.ask, bundle: 'b_0000000000000000' })).rejects.toMatchObject({ kind: 'not_found', message: expect.stringContaining('묶음을 찾지 못했습니다') })
  })

  it('장부에 없는 id 는 조용히 건너뛰고, 쓴 수만 센다. 뼈대가 비면 묶음 없는 답이다', async () => {
    const withGhosts = await scatter.scattered(t.scope, { ...world.ask, repoIds: [...world.ask.repoIds, 'repo_ghost'], sourceIds: [...world.ask.sourceIds, 'src_ghost'] })
    expect(withGhosts.frame).toEqual({ repos: 2, sources: 1, docs: 3 })
    expect(withGhosts.total).toEqual(response.total)
    const empty = await scatter.scattered(t.scope, { repoIds: ['repo_ghost'], name: PROJECT_NAME })
    expect(empty).toEqual({ frame: { repos: 0, sources: 0, docs: 0 }, clues: [], dropped: [], scanned: { candidates: 0, truncated: false }, total: { items: 0, sure: 0, likely: 0, ask: 0 }, bundles: [], hidden: { bundles: 0, items: 0 } })
    await expect(scatter.scattered(t.scope, { projectId: 'prj_ghost' })).rejects.toMatchObject({ kind: 'not_found' })
  })
})

describe('본보기 표 — 드묾과 프로젝트로 묻기', () => {
  it('뼈대 문서 둘의 이름에 든 낱말이 후보 스무 개 넘게 닿으면 그 단서를 버리고 알린다. 다른 답은 그대로다', async () => {
    const world = await seedScatterWorld(t)
    const before = await scatter.scattered(t.scope, world.ask)
    await t.seed.item({ sourceId: world.sources.frame, path: '대출개편/열람실_배치.md' })
    await t.seed.item({ sourceId: world.sources.frame, path: '대출개편/열람실_동선.md' })
    const after = await scatter.scattered(t.scope, world.ask)
    expect(after.dropped).toContainEqual({ text: '열람실', why: 'frequent' })
    expect(after.clues.some((row) => row.text === '열람실')).toBe(false)
    expect(after.total).toEqual(before.total)
    expect(after.bundles.map((bundle) => [bundle.key, bundle.itemIds])).toEqual(before.bundles.map((bundle) => [bundle.key, bundle.itemIds]))
    expect(before.dropped.some((row) => row.text === '열람실')).toBe(false)
  })

  it('프로젝트를 주면 그 프로젝트에 이미 이어진 것과 거기서 뺀 것은 올리지 않는다', async () => {
    const world = await seedScatterWorld(t)
    const project = await classify.createProject(t.scope, { name: PROJECT_NAME })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [world.hit.n1, world.hit.n5] })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [world.hit.n5] })
    // 뼈대를 함께 줄 때(틀의 걸음 3을 만든 뒤 다시 들어옴)
    const withFrame = await scatter.scattered(t.scope, { ...world.ask, projectId: project.id })
    const listed = withFrame.bundles.flatMap((bundle) => bundle.itemIds)
    expect(listed).not.toContain(world.hit.n1)
    expect(listed).not.toContain(world.hit.n5)
    expect(listed).toContain(world.hit.n10)
    expect(withFrame.total).toEqual({ items: 8, sure: 3, likely: 2, ask: 3 })
  })

  it('프로젝트만 주면 그 프로젝트에 묶인 것이 뼈대다. 흩어진 데서 찾아 이은 것은 단서의 재료가 아니다(다시 찾을 때마다 넓어지지 않는다)', async () => {
    const world = await seedScatterWorld(t)
    const project = await classify.createProject(t.scope, { name: PROJECT_NAME })
    const run = 'run000000001'
    for (const repoId of world.ask.repoIds) await classify.projectItems(t.scope, project.id, { action: 'link', repoId, via: 'frame', runId: run })
    await classify.projectItems(t.scope, project.id, { action: 'link', sourceId: world.sources.frame, via: 'frame', runId: run })

    const first = await scatter.scattered(t.scope, { projectId: project.id })
    expect(first.frame).toEqual({ repos: 2, sources: 0, docs: 3 })
    expect(first.total).toEqual({ items: 10, sure: 4, likely: 3, ask: 3 })
    // 뼈대를 그대로 준 답과 같은 묶음이다(열쇠는 단서에서 나온다)
    const asked = await scatter.scattered(t.scope, world.ask)
    expect(first.bundles.map((bundle) => [bundle.key, bundle.itemIds])).toEqual(asked.bundles.map((bundle) => [bundle.key, bundle.itemIds]))

    // 이름에 같은 낱말이 든 문서 둘을 '흩어진 데서'로 이어도 그 낱말은 단서가 되지 않는다.
    const a = (await t.seed.item({ sourceId: world.sources.inbox, path: '정산마감_일람.md' })).item.id
    const b = (await t.seed.item({ sourceId: world.sources.inbox, path: '정산마감_점검.md' })).item.id
    const c = (await t.seed.item({ sourceId: world.sources.inbox, path: '정산마감_회신.md' })).item.id
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [a, b], via: 'scattered', runId: run })
    const afterScattered = await scatter.scattered(t.scope, { projectId: project.id })
    expect(afterScattered.clues.some((row) => row.text === '정산마감')).toBe(false)
    expect(afterScattered.bundles.flatMap((bundle) => bundle.itemIds)).not.toContain(c)
    expect(afterScattered.frame.docs).toBe(3)

    // 견줌: 같은 둘을 사람이 직접 이었다면 뼈대의 문서이고, 그 이름의 낱말이 단서가 된다(한 종류라 '아마').
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [a, b] })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [a, b] })
    const afterManual = await scatter.scattered(t.scope, { projectId: project.id })
    expect(afterManual.frame.docs).toBe(5)
    expect(bundleOf(afterManual, c)).toMatchObject({ confidence: 'likely', clue: { kind: 'name', text: '정산마감' } })
  })

  it('기본 프로젝트를 주면 뼈대가 전부라 묶음이 없다', async () => {
    await seedScatterWorld(t)
    const response = await scatter.scattered(t.scope, { projectId: t.scope.projectId as string })
    expect(response.bundles).toEqual([])
    expect(response.total.items).toBe(0)
  })

  it('분류기가 한 번도 돌지 않은 장부에서도 이름 · 길 · 내용 지문만으로 답한다', async () => {
    const world = await seedScatterWorld(t)
    await t.store.write((trx) => trx.deleteFrom('classify_state').execute())
    const response = await scatter.scattered(t.scope, world.ask)
    // 낱말 겹침(7)만 빠지고, 설치 파일은 표시가 없어 이름으로 걸린다(분류기가 본 뒤에는 빠진다).
    const listed = response.bundles.flatMap((bundle) => bundle.itemIds)
    expect(listed).not.toContain(world.hit.n7)
    expect(listed).toContain(world.miss['loan-api-setup.exe'])
    for (const key of ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n8', 'n9', 'n10'] as const) expect(listed).toContain(world.hit[key])
    expect(response.clues.some((row) => row.kind === 'words')).toBe(false)
  })
})

// ───────────────────────────── 윗선과 잘림 표시 ─────────────────────────────

describe('윗선과 잘림 표시', () => {
  const limits = { ...v1.SCATTER_LIMITS }

  it('묶음이 스무 개를 넘으면 앞의 스무 개만 내고 나머지의 수를 알린다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repoIds: string[] = []
    for (let at = 1; at <= 21; at += 1) {
      const no = String(at).padStart(2, '0')
      const repo = await t.seed.repo({ source_id: source, rel_root: `desk${no}`, name: `circdesk${no}` })
      repoIds.push(repo.id)
      await t.seed.item({ sourceId: source, path: `desk${no}/README.md`, repoId: repo.id })
      await t.seed.item({ sourceId: inbox, path: `circdesk${no}_점검표.md` })
    }
    const response = await scatter.scattered(t.scope, { repoIds })
    expect(response.total).toEqual({ items: 21, sure: 21, likely: 0, ask: 0 })
    expect(response.bundles).toHaveLength(20)
    expect(response.hidden).toEqual({ bundles: 1, items: 1 })
    // 저장소 이름에 함께 든 낱말은 후보 스무 개 넘게 닿아 버려진다
    expect(response.dropped).toContainEqual({ text: 'circdesk', why: 'frequent' })
  })

  it('저장소의 온전한 이름은 후보의 5%(바닥 20)를 넘게 닿아도 버리지 않는다. 버린 단서는 흔한 낱말보다 먼저 적는다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repo = await t.seed.repo({ source_id: source, rel_root: 'loan-server', name: 'loan-server' })
    await t.seed.item({ sourceId: source, path: 'loan-server/README.md', repoId: repo.id })
    for (let at = 1; at <= 30; at += 1) await t.seed.item({ sourceId: inbox, path: `loan-server_점검_${at}.md` })
    const response = await scatter.scattered(t.scope, { repoIds: [repo.id] })
    expect(response.total).toEqual({ items: 30, sure: 30, likely: 0, ask: 0 })
    expect(response.bundles.map((bundle) => [bundle.clue.kind, bundle.clue.text, bundle.count])).toEqual([['repo', 'loan-server', 30]])
    // 이름을 쪼갠 낱말에는 한도가 그대로 걸린다
    expect(response.dropped[0]).toEqual({ text: 'loan', why: 'frequent' })
    expect(response.dropped).toContainEqual({ text: 'server', why: 'common' })
  })

  it('묶음 하나의 자료 id 와 후보는 윗선에서 자르고, 잘렸다고 알린다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repo = await t.seed.repo({ source_id: source, rel_root: 'loan-api', name: 'loan-api' })
    await t.seed.item({ sourceId: source, path: 'loan-api/README.md', repoId: repo.id })
    const ids: string[] = []
    for (let at = 1; at <= 6; at += 1) ids.push((await t.seed.item({ sourceId: inbox, path: `loan-api_기록_${at}.md` })).item.id)

    const small = createScatter({ store: { db: t.store.db } }, { ...limits, bundleItems: 5 })
    const cut = await small.scattered(t.scope, { repoIds: [repo.id] })
    expect(cut.bundles).toHaveLength(1)
    expect(cut.bundles[0]).toMatchObject({ count: 6, truncated: true, itemIds: ids.slice(0, 5) })
    expect((await small.scatteredItems(t.scope, { repoIds: [repo.id], bundle: (cut.bundles[0] as v1.ScatterBundle).key })).rows).toHaveLength(5)
    expect(cut.total.items).toBe(6)

    const few = createScatter({ store: { db: t.store.db } }, { ...limits, candidates: 4 })
    const scanned = await few.scattered(t.scope, { repoIds: [repo.id] })
    expect(scanned.scanned).toEqual({ candidates: 4, truncated: true })
    expect(scanned.total.items).toBe(4)
    expect((await scatter.scattered(t.scope, { repoIds: [repo.id] })).scanned).toEqual({ candidates: 6, truncated: false })
  })

  it('뼈대의 문서와 파일도 윗선까지만 읽는다(후보에서 빼는 것은 빠짐없이 뺀다)', async () => {
    // 수집 경로의 이름이 흔한 낱말뿐이라 이름에서는 단서가 나오지 않는다
    const frame = (await t.seed.source({ name: '공유 문서', root_path: 'X:/example/loan-renewal-docs' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const docs: ItemId[] = []
    for (const name of ['대출개편_가.md', '대출개편_나.md', '대출개편_다.md']) docs.push((await t.seed.item({ sourceId: frame, path: name })).item.id)
    const outside = (await t.seed.item({ sourceId: inbox, path: '대출개편_라.md' })).item.id
    const one = createScatter({ store: { db: t.store.db } }, { ...limits, frameDocs: 1 })
    // 문서 하나만 읽으면 '둘 이상에 나오는 낱말'이 없다. 그래도 뼈대의 수집 경로는 통째로 후보에서 빠진다.
    const cut = await one.scattered(t.scope, { sourceIds: [frame] })
    expect(cut.frame.docs).toBe(1)
    expect(cut.scanned.candidates).toBe(1)
    expect(cut.bundles).toEqual([])
    const full = await scatter.scattered(t.scope, { sourceIds: [frame] })
    expect(full.bundles.flatMap((bundle) => bundle.itemIds)).toEqual([outside])
    for (const id of docs) expect(full.bundles.flatMap((bundle) => bundle.itemIds)).not.toContain(id)
  })
})

// ───────────────────────────── 계산만(장부 없이) ─────────────────────────────

describe('확실함의 문턱', () => {
  it('고유한 단서 하나면 확실, 여린 단서는 종류가 달라야 확실이다', () => {
    expect(confidenceOf([clue('repo', 'loanapi')], false)).toEqual({ confidence: 'sure', askReason: null })
    expect(confidenceOf([clue('ticket', 'LOAN')], false).confidence).toBe('sure')
    expect(confidenceOf([clue('copy', '')], false).confidence).toBe('sure')
    expect(confidenceOf([clue('folder', '대출개편'), clue('name', '연장규칙')], false).confidence).toBe('sure')
    // 같은 낱말이 폴더와 이름에 한 번씩 나온 것은 한 종류다
    expect(confidenceOf([clue('folder', '대출개편'), clue('name', '대출개편')], false)).toEqual({ confidence: 'likely', askReason: null })
    expect(confidenceOf([clue('folder', '대출개편'), clue('name', '대출개편'), clue('name', '연장규칙')], false).confidence).toBe('sure')
    expect(confidenceOf([clue('folder', '대출개편'), clue('words', '')], false).confidence).toBe('sure')
    expect(confidenceOf([clue('name', '대출개편'), clue('words', '')], false).confidence).toBe('sure')
    // 이름의 낱말 둘은 같은 종류라 확실이 아니다
    expect(confidenceOf([clue('name', '대출개편'), clue('name', '연장규칙')], false)).toEqual({ confidence: 'likely', askReason: null })
    expect(confidenceOf([clue('folder', '대출개편')], false).confidence).toBe('likely')
  })

  it('짧은 낱말뿐 · 낱말 겹침뿐이면 물어봐야 함이고, 다른 프로젝트에 이어져 있으면 무엇이 닿았든 물어봐야 함이다', () => {
    const short = clue('name', 'loan', { short: true })
    expect(confidenceOf([short], false)).toEqual({ confidence: 'ask', askReason: 'weak' })
    expect(confidenceOf([clue('words', '')], false)).toEqual({ confidence: 'ask', askReason: 'weak' })
    // 짧은 낱말은 종류로 세지 않는다: 폴더 + 짧은 낱말은 아마, 낱말 겹침 + 짧은 낱말은 물어봐야 함
    expect(confidenceOf([clue('folder', '대출개편'), short], false).confidence).toBe('likely')
    expect(confidenceOf([clue('words', ''), short], false)).toEqual({ confidence: 'ask', askReason: 'weak' })
    expect(confidenceOf([clue('repo', 'loanapi')], true)).toEqual({ confidence: 'ask', askReason: 'other-project' })
    // 같은 출처(프로젝트 이름 · 저장소 이름)의 짧은 낱말 둘이 함께 닿으면 아마. 출처가 다르면 그대로 물어봐야 함
    const a = clue('name', '대출', { short: true, from: 'project' })
    expect(confidenceOf([a, clue('name', '개편', { short: true, from: 'project' })], false)).toEqual({ confidence: 'likely', askReason: null })
    expect(confidenceOf([a, clue('name', '개편', { short: true, from: 'docs' })], false)).toEqual({ confidence: 'ask', askReason: 'weak' })
    // 원격 주소의 그룹 낱말만 닿은 것은 길어도 물어봐야 함이고, 종류로 세지 않는다
    const group = clue('name', 'circulation', { from: 'remote' })
    expect(confidenceOf([group], false)).toEqual({ confidence: 'ask', askReason: 'weak' })
    expect(confidenceOf([group, clue('folder', '대출개편')], false).confidence).toBe('likely')
  })

  it('낱말은 셋이 겹쳐야 닿고, 둘이면 닿지 않는다', () => {
    const clues = extractClues(frameOf({ docs: [doc('가.md', ['한도', '연장', '반납예정일', '예약대기']), doc('나.md', ['한도', '연장', '반납예정일', '예약대기'])] }))
    const three = candidate('셋.md', { features: { title: null, words: ['한도', '연장', '예약대기', '좌석'] } })
    const two = candidate('둘.md', { features: { title: null, words: ['한도', '연장', '좌석'] } })
    expect(matchCandidates(clues, [three, two]).hits.map((hit) => hit.candidate.fileName)).toEqual(['셋.md'])
  })
})

describe('단서 뽑기와 닿기', () => {
  it('흔한 낱말만으로는 걸리지 않는다: 저장소 이름이 흔한 낱말뿐이면 단서가 없다', () => {
    const clues = extractClues(frameOf({ projectName: 'API 문서 2025', repos: [{ name: 'api', remoteUrl: null, branch: 'main' }, { name: 'web-test', remoteUrl: null, branch: null }, { name: 'backend', remoteUrl: null, branch: null }] }))
    expect(clues.list).toEqual([])
    // 같은 낱말은 대소문자가 달라도 한 번만 적는다('api · API' 가 아니다)
    expect([...clues.dropped.keys()].sort()).toEqual(['문서', 'api', 'web-test', 'web', 'test', 'backend'].sort())
    expect(matchCandidates(clues, [candidate('api_명세.md'), candidate('web-test-docs-2025.md'), candidate('backend_메모.md')]).hits).toEqual([])
  })

  it('저장소 이름: 기호와 대소문자가 달라도 같은 이름이고, 6글자 미만은 통째로 든 것으로 닿지 않는다', () => {
    const clues = extractClues(frameOf({ repos: [{ name: 'loan-api', remoteUrl: null, branch: null }, { name: 'lend', remoteUrl: null, branch: null }] }))
    expect(clues.repos.map((row) => row.key)).toEqual(['loanapi'])
    expect(clues.names.get('lend')).toMatchObject({ kind: 'name', strong: false, short: true })
    const hits = matchCandidates(clues, [candidate('loan_api 배포.md'), candidate('LoanApi.md'), candidate('메모.md', { displayPath: 'loan-api/메모.md' }), candidate('안내.md', { features: { title: 'loan-api 접속 안내', words: [] } }), candidate('blender_설정.md'), candidate('lend_기록.md')]).hits
    expect(hits.map((hit) => [hit.candidate.fileName, hit.clues.map((row) => row.kind).sort()])).toEqual([
      ['loan_api 배포.md', ['name', 'repo']],
      ['LoanApi.md', ['name', 'repo']],
      ['메모.md', ['repo']],
      ['안내.md', ['name', 'repo']],
      // 'blender' 안의 lend 는 낱말이 아니라 닿지 않는다
      ['lend_기록.md', ['name']],
    ])
  })

  it('번호 꼴: 머리가 서로 다른 번호 둘로 보여야 하고, 표준 · 인코딩 이름은 막는다', () => {
    const one = extractClues(frameOf({ repoFiles: [{ fileName: 'LOAN-118-연장.md', sha256: 'a', sizeBytes: 1 }, { fileName: 'LOAN-118-다시.md', sha256: 'b', sizeBytes: 1 }] }))
    expect(one.tickets.size).toBe(0)
    const clues = extractClues(
      frameOf({
        repos: [{ name: 'loan-api', remoteUrl: null, branch: 'feature/LOAN-212-limit' }],
        repoFiles: [{ fileName: 'LOAN-118-연장.md', sha256: 'a', sizeBytes: 1 }, { fileName: 'UTF-8.md', sha256: 'b', sizeBytes: 1 }, { fileName: 'UTF-16.md', sha256: 'c', sizeBytes: 1 }, { fileName: 'ISO-27001.md', sha256: 'd', sizeBytes: 1 }, { fileName: 'ISO-9001.md', sha256: 'e', sizeBytes: 1 }],
      }),
    )
    expect([...clues.tickets.keys()]).toEqual(['LOAN'])
    const names = matchCandidates(clues, [candidate('LOAN-231_검토.md'), candidate('회의.md', { features: { title: 'LOAN-7 논의', words: [] } }), candidate('loan-231.md'), candidate('XLOAN-231.md'), candidate('LOAN-2310000.md'), candidate('UTF-8_변환표.md')]).hits.filter((hit) => hit.clues.some((row) => row.kind === 'ticket'))
    expect(names.map((hit) => hit.candidate.fileName)).toEqual(['LOAN-231_검토.md', '회의.md'])
  })

  it('내용이 같음: 512바이트 미만과, 뼈대 밖의 저장소에도 있는 내용은 단서가 아니다', () => {
    const clues = extractClues(frameOf({ repoFiles: [{ fileName: '규칙.md', sha256: 'rule', sizeBytes: 900 }, { fileName: 'LICENSE', sha256: 'license', sizeBytes: 900 }, { fileName: '.gitkeep', sha256: 'empty', sizeBytes: 0 }] }))
    expect(clues.shas).toEqual(new Set(['rule', 'license']))
    const candidates = [candidate('연장 규칙 (1).md', { sha256: 'rule', sizeBytes: 900 }), candidate('LICENSE (2)', { sha256: 'license', sizeBytes: 900 }), candidate('빈파일.md', { sha256: 'empty', sizeBytes: 0 })]
    expect(matchCandidates(clues, candidates, new Set(['license'])).hits.map((hit) => hit.candidate.fileName)).toEqual(['연장 규칙 (1).md'])
    expect(matchCandidates(clues, candidates).hits.map((hit) => hit.candidate.fileName)).toEqual(['연장 규칙 (1).md', 'LICENSE (2)'])
  })

  it('이름의 낱말: 뼈대 문서 둘 이상에 나와야 하고, 한글 네 글자 이상은 앞머리가 같아도 닿는다', () => {
    const clues = extractClues(frameOf({ docs: [doc('대출개편/대출개편_요구사항.md'), doc('대출개편/대출개편_화면설계.md'), doc('대출개편/회의록_0312.md')] }))
    expect([...clues.names.keys()]).toEqual(['대출개편'])
    expect([...clues.folders.keys()]).toEqual(['대출개편'])
    const hits = matchCandidates(clues, [candidate('대출개편일정.md'), candidate('신대출개편.md'), candidate('요구사항_정리.md'), candidate('회의록_0402.md')]).hits
    expect(hits.map((hit) => hit.candidate.fileName)).toEqual(['대출개편일정.md'])
  })

  it('원격 주소에서는 그룹의 이름만 쓰고, 자격 정보는 먼저 지운다. 이 PC 의 길은 그룹이 아니다', () => {
    expect(remoteGroupOf('https://git.library.example/circulation/loan-api.git')).toBe('circulation')
    expect(remoteGroupOf('https://reader:EXAMPLE@git.library.example/circulation/desk/loan-api.git')).toBe('desk')
    expect(remoteGroupOf('git@git.library.example:circulation/loan-api.git')).toBe('circulation')
    expect(remoteGroupOf('ssh://git@git.library.example:2222/circulation/loan-api')).toBe('circulation')
    expect(remoteGroupOf('https://git.library.example/loan-api.git')).toBeNull()
    expect(remoteGroupOf('X:/example/repos/loan-api')).toBeNull()
    expect(remoteGroupOf('file:///example/repos/loan-api')).toBeNull()
    expect(remoteGroupOf('/example/repos/loan-api.git')).toBeNull()
    expect(withoutCredentials('https://reader:EXAMPLE@git.library.example/a/b.git')).toBe('https://git.library.example/a/b.git')
    const clues = extractClues(frameOf({ repos: [{ name: 'loan-api', remoteUrl: 'https://reader:EXAMPLE@git.library.example/circulation/loan-api.git', branch: null }] }))
    expect(clues.names.get('circulation')).toMatchObject({ from: 'remote' })
    expect(JSON.stringify(clues.list).includes('EXAMPLE')).toBe(false)
    expect(JSON.stringify(clues.list).includes('library.example')).toBe(false)
  })
})

describe('묶음', () => {
  it('자료마다 가장 센 단서 하나로 묶고, 열쇠는 같은 입력에서 같다. 차례는 확실 → 아마 → 물어봐야 함, 수 많은 순', () => {
    const repo = clue('repo', 'loanapi', { matched: 2 })
    const folder = clue('folder', '대출개편', { matched: 3 })
    const name = clue('name', '대출개편', { matched: 4 })
    const short = clue('name', 'loan', { short: true, matched: 5 })
    const hits = [
      { candidate: candidate('나.md'), clues: [short, repo] },
      { candidate: candidate('가.md'), clues: [repo] },
      { candidate: candidate('다.md'), clues: [name, folder] },
      { candidate: candidate('라.md'), clues: [folder] },
      { candidate: candidate('마.md'), clues: [folder] },
      { candidate: candidate('바.md'), clues: [short] },
      { candidate: candidate('사.md'), clues: [repo] },
    ]
    const bundled = bundleUp(hits, new Map([['itm_사.md', ['prj_other']]]))
    expect(bundled.total).toEqual({ items: 7, sure: 2, likely: 3, ask: 2 })
    expect(bundled.bundles.map((bundle) => [bundle.confidence, bundle.askReason, bundle.clue.kind, bundle.members.map((member) => member.candidate.fileName), bundle.more])).toEqual([
      ['sure', null, 'repo', ['가.md', '나.md'], ['name']],
      ['likely', null, 'folder', ['다.md', '라.md', '마.md'], ['name']],
      // 자료 수가 같으면 열쇠 순
      ...[
        ['ask', 'other-project', 'repo', ['사.md'], []] as const,
        ['ask', 'weak', 'name', ['바.md'], []] as const,
      ].sort((a, b) => (bundleKeyOf('ask', a[1], a[2], a[2] === 'repo' ? 'loanapi' : 'loan') < bundleKeyOf('ask', b[1], b[2], b[2] === 'repo' ? 'loanapi' : 'loan') ? -1 : 1)),
    ])
    expect(bundleUp(hits.toReversed(), new Map([['itm_사.md', ['prj_other']]])).bundles.map((bundle) => bundle.key)).toEqual(bundled.bundles.map((bundle) => bundle.key))
    expect(bundleKeyOf('sure', null, 'repo', 'loanapi')).toMatch(/^b_[0-9a-f]{16}$/)
    expect(bundleKeyOf('sure', null, 'repo', 'loanapi')).not.toBe(bundleKeyOf('likely', null, 'repo', 'loanapi'))
    // 열쇠에는 낱말이 드러나지 않는다
    expect(bundleKeyOf('sure', null, 'repo', 'loanapi').includes('loan')).toBe(false)
  })
})

describe('후보가 아닌 것', () => {
  it('저장소 안의 파일, 본문을 볼 수 없는 자료, 정리 대상이 아닐 수 있는 것, 점 폴더 안은 살피지도 않는다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repo = await t.seed.repo({ source_id: source, rel_root: 'loan-api', name: 'loan-api' })
    const other = await t.seed.repo({ source_id: source, rel_root: 'overdue-batch', name: 'overdue-batch' })
    await t.seed.item({ sourceId: source, path: 'loan-api/README.md', repoId: repo.id })
    await t.seed.item({ sourceId: source, path: 'overdue-batch/loan-api-연동.md', repoId: other.id })
    await t.seed.item({ sourceId: inbox, path: 'loan-api_접속정보.txt', secretSuspect: true })
    await t.seed.item({ sourceId: inbox, path: 'loan-api_명단.md', quarantineReason: 'sensitive' })
    await t.seed.item({ sourceId: inbox, path: 'loan-api_뺀것.md', sensitivityDecision: 'exclude' })
    await t.seed.item({ sourceId: inbox, path: '.cache/loan-api_tmp.md' })
    const installer = (await t.seed.item({ sourceId: inbox, path: 'loan-api-setup.exe' })).item.id
    await seedState(t, installer, { asideKind: 'installer' })
    // 기본 프로젝트에 없는 자료(다른 프로젝트를 보는 채로 받은 것)도 대상이 아니다
    const elsewhere = await t.seed.project({ name: '다른 곳' })
    await t.seed.item({ sourceId: inbox, path: 'loan-api_다른곳.md', projectId: elsewhere.id })
    const kept = (await t.seed.item({ sourceId: inbox, path: 'loan-api_배포절차.md' })).item.id
    const response = await scatter.scattered(t.scope, { repoIds: [repo.id] })
    expect(response.scanned.candidates).toBe(1)
    expect(response.bundles.flatMap((bundle) => bundle.itemIds)).toEqual([kept])
  })
})

// ───────────────────────────── 틀리게 걸리는 것 · 다시 찾기 ─────────────────────────────

describe('틀리게 걸리는 것 줄이기', () => {
  const repo = (name: string, remoteUrl: string | null = null): ScatterFrame['repos'][number] => ({ name, remoteUrl, branch: null })
  const file = (fileName: string): ScatterFrame['repoFiles'][number] => ({ fileName, sha256: `sha-${fileName}`, sizeBytes: 1 })
  /** 이름 → '확실함:가장 센 단서의 종류' */
  const found = (frame: ScatterFrame, names: string[], otherRepoNames: string[] = [], paths: Record<string, string> = {}): Record<string, string> => {
    const clues = extractClues(frame)
    const hits = matchCandidates(clues, names.map((name) => candidate(name, { displayPath: paths[name] ?? name })), new Set(), otherRepoNames).hits
    return Object.fromEntries(bundleUp(hits).bundles.flatMap((bundle) => bundle.members.map((member) => [member.candidate.fileName, `${bundle.confidence}:${bundle.clue.kind}`])))
  }

  it('저장소 이름은 낱말 경계에 맞춰 닿는다: 낱말 사이 · 낱말 안에 우연히 생긴 글자열에는 걸리지 않는다', () => {
    expect(found(frameOf({ repos: [repo('mailer')] }), ['email-error-log.md', 'e-mail-error.md', 'mailer_설정.md', 'MailerQueue.md'])).toEqual({ 'mailer_설정.md': 'sure:repo', 'MailerQueue.md': 'sure:repo' })
    expect(found(frameOf({ repos: [repo('circdesk')] }), ['uncircdesked.md', 'threadcircdesk.md', 'circdesking.md', 'circ_desk 점검.md'])).toEqual({ 'circ_desk 점검.md': 'sure:repo' })
    expect(found(frameOf({ repos: [repo('loan-api')] }), ['loan-apidoc.md', 'loan-api_배포.md', 'loanApi.md'])).toMatchObject({ 'loan-api_배포.md': 'sure:repo', 'loanApi.md': 'sure:repo' })
    expect(found(frameOf({ repos: [repo('loan-api')] }), ['loan-apidoc.md'])['loan-apidoc.md']).not.toBe('sure:repo')
    // 제목도 같은 규칙
    const clues = extractClues(frameOf({ repos: [repo('mailer')] }))
    expect(matchCandidates(clues, [candidate('가.md', { features: { title: 'email error 모음', words: [] } }), candidate('나.md', { features: { title: 'mailer 접속 안내', words: [] } })]).hits.map((hit) => hit.candidate.fileName)).toEqual(['나.md'])
  })

  it('번호 꼴: 사진 · 문서 · 차례의 흔한 머리, 흔한 낱말, 네 자리 해는 일감 번호가 아니다', () => {
    const names = ['IMG-0001.png', 'IMG-0002.png', 'ADR-0001-저장소.md', 'ADR-0002-색인.md', 'TEST-1.md', 'TEST-2.md', 'DOCS-1.md', 'DOCS-2.md', 'STEP-1.md', 'STEP-2.md', 'FY-2024.md', 'FY-2025.md', 'Q1-2024.md', 'Q1-2025.md', 'REPORT-2024.md', 'REPORT-2025.md', 'DESK-2024.md', 'DESK-2025.md']
    const clues = extractClues(frameOf({ repoFiles: [...names.map(file), file('LOAN-118.md'), file('LOAN-2024.md')] }))
    // DESK 는 해만 둘이라 번호 꼴이 아니고, LOAN 은 진짜 번호(118)가 하나뿐이라 아직 아니다
    expect([...clues.tickets.keys()]).toEqual([])
    const real = extractClues(frameOf({ repoFiles: [...names.map(file), file('LOAN-118.md'), file('LOAN-212.md')] }))
    expect([...real.tickets.keys()]).toEqual(['LOAN'])
    const hits = matchCandidates(real, [candidate('ADR-0007-연체알림-큐.md'), candidate('IMG-4821.jpg'), candidate('REPORT-2023_열람실.md'), candidate('STEP-3.md'), candidate('TEST-9_다른것.md'), candidate('LOAN-231.md')]).hits
    expect(hits.map((hit) => hit.candidate.fileName)).toEqual(['LOAN-231.md'])
  })

  it('흔한 저장소 이름 · 흔한 문서 낱말은 단서가 아니다', () => {
    for (const name of ['homepage', 'website', 'dashboard', 'template', 'tutorial', 'portfolio', 'scripts', 'platform', 'gateway', 'manager', 'system', 'library', 'practice', 'toolkit', 'hello-world', 'docs-site', 'sample-code']) {
      expect([name, extractClues(frameOf({ repos: [repo(name)] })).list.map((row) => `${row.kind}=${row.key}`)]).toEqual([name, []])
    }
    const docs = extractClues(frameOf({ docs: [doc('주간보고/주간보고_0301.md'), doc('주간보고/주간보고_0308.md'), doc('minutes/meeting_0401.md'), doc('minutes/meeting_0408.md'), doc('가/README.md'), doc('나/README.md'), doc('요구사항_가.md'), doc('요구사항_나.md')] }))
    expect(docs.list.map((row) => `${row.kind}=${row.key}`)).toEqual([])
  })

  it('뼈대 밖의 저장소 이름(더 길거나 같은 길이)에도 닿는 자료에서는 저장소 이름을 고유한 단서로 치지 않는다', () => {
    const frame = frameOf({ repos: [repo('loan-api')] })
    const names = ['loan-api-gateway_설계.md', 'student-loan-api_명세.md', 'loan-api_배포.md', '메모.md']
    const paths = { '메모.md': 'loan-api-gateway/메모.md' }
    const alone = found(frame, names, [], paths)
    expect(alone['loan-api-gateway_설계.md']).toBe('sure:repo')
    const withOthers = found(frame, names, ['loan-api-gateway', 'student-loan-api', 'overdue-batch', 'loan-api'], paths)
    // 남는 것은 짧은 낱말(loan)뿐이라 물어봐야 함이고, 폴더가 다른 저장소 이름인 것은 걸리지 않는다
    expect(withOthers).toEqual({ 'loan-api-gateway_설계.md': 'ask:name', 'student-loan-api_명세.md': 'ask:name', 'loan-api_배포.md': 'sure:repo' })
  })

  it('뼈대로 고른 수집 경로의 이름은 폴더 · 이름의 단서다. 프로젝트 이름은 빈칸을 뗀 통째 꼴로도 견준다', () => {
    const frame = frameOf({ sourceNames: ['대출개편'], docs: [doc('요구사항.md'), doc('화면설계.md'), doc('일정표.md')] })
    expect(extractClues(frame).list.map((row) => `${row.kind}=${row.key}`).sort()).toEqual(['folder=대출개편', 'name=대출개편'])
    expect(found(frame, ['대출개편_견적.md', '회의록_0402.md', '열람실_좌석.md'], [], { '회의록_0402.md': '대출개편/회의록_0402.md' })).toEqual({ '대출개편_견적.md': 'likely:name', '회의록_0402.md': 'likely:folder' })
    // 흔한 낱말뿐인 이름은 단서가 아니다
    expect(extractClues(frameOf({ sourceNames: ['공유 문서', 'docs'] })).list).toEqual([])
    const named = extractClues(frameOf({ projectName: '대출 개편' }))
    expect([...named.names.keys()].sort()).toEqual(['개편', '대출', '대출개편'])
    const hits = bundleUp(matchCandidates(named, [candidate('대출개편_견적.md'), candidate('대출_개편_일정.md'), candidate('조직 개편 안내.md')]).hits)
    expect(Object.fromEntries(hits.bundles.flatMap((bundle) => bundle.members.map((member) => [member.candidate.fileName, bundle.confidence])))).toEqual({ '대출개편_견적.md': 'likely', '대출_개편_일정.md': 'likely', '조직 개편 안내.md': 'ask' })
  })

  it('한글이 든 저장소 이름은 네 글자부터 고유한 단서이고, 띄어 쓴 이름과 앞머리가 같은 이름에도 닿는다', () => {
    const clues = extractClues(frameOf({ repos: [repo('대출시스템')] }))
    expect(clues.repos.map((row) => row.key)).toEqual(['대출시스템'])
    expect(found(frameOf({ repos: [repo('대출시스템')] }), ['대출시스템_설계.md', '대출 시스템 설계.md', '대출시스템설계.md', '신대출시스템.md', '대출 통계.md'])).toEqual({ '대출시스템_설계.md': 'sure:repo', '대출 시스템 설계.md': 'sure:repo', '대출시스템설계.md': 'sure:repo' })
    // 영문 · 숫자만인 이름은 여섯 글자 그대로
    expect(extractClues(frameOf({ repos: [repo('lends')] })).repos).toEqual([])
  })

  it('원격 주소의 그룹 낱말만 닿은 자료는 물어봐야 함이다', () => {
    expect(found(frameOf({ repos: [repo('loan-api', 'git@git.library.example:circulation/loan-api.git')] }), ['circulation_조직도.md'])).toEqual({ 'circulation_조직도.md': 'ask:name' })
  })

  it('자주 나오는 낱말 단서는 어떤 낱말인지 다섯 개까지 보이는 글에 싣고, 묶음의 열쇠는 낱말에 따라 달라지지 않는다', () => {
    const words = ['한도', '연장', '반납예정일', '예약대기', '연체료', '상호대차']
    const clues = extractClues(frameOf({ docs: [doc('가.md', words), doc('나.md', words)] }))
    expect(clues.wordsClue).toMatchObject({ kind: 'words', key: '', text: '반납예정일 · 상호대차 · 연장 · 연체료 · 예약대기', count: 6 })
  })
})

describe('되돌린 뒤 다시 찾기', () => {
  it('틀의 되돌리기(runId 로 빼기)로 빠진 흩어진 자료는 다시 찾기에 나온다. 낱개로 뺀 것은 나오지 않는다', async () => {
    const world = await seedScatterWorld(t)
    const project = await classify.createProject(t.scope, { name: PROJECT_NAME })
    const run = 'run000000002'
    for (const repoId of world.ask.repoIds) await classify.projectItems(t.scope, project.id, { action: 'link', repoId, via: 'frame', runId: run })
    await classify.projectItems(t.scope, project.id, { action: 'link', itemIds: [world.hit.n1, world.hit.n2, world.hit.n10], via: 'scattered', runId: run })
    await classify.projectItems(t.scope, project.id, { action: 'unlink', itemIds: [world.hit.n2] })
    const linked = (await scatter.scattered(t.scope, { ...world.ask, projectId: project.id })).bundles.flatMap((bundle) => bundle.itemIds)
    expect(linked).not.toContain(world.hit.n1)

    await classify.projectItems(t.scope, project.id, { action: 'unlink', runId: run })
    const again = (await scatter.scattered(t.scope, { ...world.ask, projectId: project.id })).bundles.flatMap((bundle) => bundle.itemIds)
    expect(again).toEqual(expect.arrayContaining([world.hit.n1, world.hit.n10]))
    // 사람이 낱개로 뺀 것은 '뺌'으로 남아 올리지 않는다
    expect(again).not.toContain(world.hit.n2)
  })

  it('후보가 윗선을 넘으면 가장 최근에 받은 것부터 살핀다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repo = await t.seed.repo({ source_id: source, rel_root: 'loan-api', name: 'loan-api' })
    await t.seed.item({ sourceId: source, path: 'loan-api/README.md', repoId: repo.id })
    const ids: string[] = []
    for (let at = 1; at <= 6; at += 1) ids.push((await t.seed.item({ sourceId: inbox, path: `loan-api_기록_${at}.md` })).item.id)
    const few = createScatter({ store: { db: t.store.db } }, { ...v1.SCATTER_LIMITS, candidates: 4 })
    const scanned = await few.scattered(t.scope, { repoIds: [repo.id] })
    expect(scanned.scanned).toEqual({ candidates: 4, truncated: true })
    expect(scanned.bundles.flatMap((bundle) => bundle.itemIds).sort()).toEqual(ids.slice(2).sort())
  })

  it('장부에 뼈대 밖의 더 긴 저장소가 있으면 그 이름의 문서는 확실로 올리지 않는다', async () => {
    const source = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    const repo = await t.seed.repo({ source_id: source, rel_root: 'loan-api', name: 'loan-api' })
    const gateway = await t.seed.repo({ source_id: source, rel_root: 'loan-api-gateway', name: 'loan-api-gateway' })
    await t.seed.item({ sourceId: source, path: 'loan-api/README.md', repoId: repo.id })
    await t.seed.item({ sourceId: source, path: 'loan-api-gateway/README.md', repoId: gateway.id })
    const mine = (await t.seed.item({ sourceId: inbox, path: 'loan-api_배포.md' })).item.id
    const theirs = (await t.seed.item({ sourceId: inbox, path: 'loan-api-gateway_설계.md' })).item.id
    const response = await scatter.scattered(t.scope, { repoIds: [repo.id] })
    expect(bundleOf(response, mine)).toMatchObject({ confidence: 'sure', clue: { kind: 'repo' } })
    expect(response.bundles.filter((bundle) => bundle.confidence === 'sure').flatMap((bundle) => bundle.itemIds)).toEqual([mine])
    expect(bundleOf(response, theirs)).toMatchObject({ confidence: 'ask', askReason: 'weak' })
  })

  it('폴더 바로 아래 파일뿐인 뼈대: 수집 경로의 이름으로 흩어진 것을 찾는다', async () => {
    const frame = (await t.seed.source({ name: '대출개편', root_path: 'X:/example/loan-renewal' })).id
    const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
    for (const name of ['요구사항.md', '화면설계.md', '일정표.md']) await t.seed.item({ sourceId: frame, path: name })
    const a = (await t.seed.item({ sourceId: inbox, path: '대출개편_견적.md' })).item.id
    const b = (await t.seed.item({ sourceId: inbox, path: '대출개편/회의록_0402.md' })).item.id
    for (let at = 1; at <= 30; at += 1) await t.seed.item({ sourceId: inbox, path: `열람실_좌석_${at}.md` })
    const response = await scatter.scattered(t.scope, { sourceIds: [frame] })
    expect(response.bundles.flatMap((bundle) => bundle.itemIds).sort()).toEqual([a, b].sort())
    expect(response.bundles.every((bundle) => bundle.confidence === 'likely')).toBe(true)
    // 뿌리 경로는 답에 싣지 않는다
    expect(JSON.stringify(response).includes('X:/example')).toBe(false)
  })
})
