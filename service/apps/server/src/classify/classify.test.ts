/**
 * 분류 시험 — 장부는 실제(임시 폴더), 읽기 포트는 대역입니다. 자료는 모두 지어낸 것(가상의 도서관)입니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CategoryId, ItemId, ItemKind, QuestionId, RepoId } from '@ragdb/contract'
import { failed, ok, withProject, type Extractor } from '@ragdb/core'
import { visibleItems, type CategoryTable } from '@ragdb/store'
import { openTestStore, sha256Hex, type TestStore } from '@ragdb/testkit'
import { createClassification, type Classification } from './service.ts'
import { asideKindOf, CLASSIFY_ENGINE_VERSION, folderHint, signatureOf, textFeatures } from './signals.ts'

let t: TestStore
let classify: Classification
let texts: Map<string, string>
let extractor: Extractor

async function add(path: string, content = path, over: Partial<Parameters<TestStore['seed']['item']>[0]> = {}) {
  texts.set(sha256Hex(content), content)
  return (await t.seed.item({ path, content, ...over })).item
}

async function categoriesOf(itemId: string) {
  return (await classify.itemClassification(t.scope, itemId)).categories
}

beforeEach(async () => {
  t = await openTestStore()
  texts = new Map()
  extractor = {
    readText: async (_scope: unknown, sha256: string) => {
      const text = texts.get(sha256)
      return text === undefined ? failed('not_found', '읽어 낸 글이 없습니다') : ok({ text, derivationId: 'drv_x', outputPath: 'x' })
    },
  } as unknown as Extractor
  classify = createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids })
})

afterEach(async () => {
  await t.cleanup()
})

describe('단서', () => {
  it('정리 대상이 아닐 수 있는 것을 갈래로 가른다(저장소 안은 보지 않는다)', () => {
    const kind = (fileName: string, inRepo = false) => asideKindOf({ fileName, extension: fileName.split('.').pop() ?? '', inRepo })
    expect(kind('library-setup-1.2.exe')).toBe('installer')
    expect(kind('대출 통계.xlsx.crdownload')).toBe('partial')
    expect(kind('~$대출 규정.docx')).toBe('temp')
    expect(kind('2025 자료.zip')).toBe('archive')
    expect(kind('스크린샷 2026-01-05 101500.png')).toBe('capture')
    expect(kind('열람실 안내.mp4')).toBe('media')
    expect(kind('열람실 사진.png')).toBeNull()
    expect(kind('tool.exe', true)).toBeNull()
    expect(kind('대출 규정.docx')).toBeNull()
  })

  it('파일 이름의 첫 낱말이 꼴이 되고, 날짜·판 표지는 버린다', () => {
    expect(signatureOf('견적서_가람서점_2025.pdf')).toEqual({ signature: 'name:견적서', word: '견적서' })
    expect(signatureOf('2025-03 회의록 최종.docx')?.signature).toBe('name:회의록')
    expect(signatureOf('20250301.pdf')).toBeNull()
  })

  it('뜻이 있는 가장 가까운 폴더를 고른다', () => {
    expect(folderHint('운영/규정/2024/연체료 정책.md')?.show).toBe('규정')
    expect(folderHint('다운로드/메모.txt')).toBeNull()
    expect(folderHint('메모.txt')).toBeNull()
  })

  it('흔한 코드 폴더 이름과 밑줄로 시작하는 폴더는 뜻 있는 폴더로 보지 않고, 점으로 시작하는 폴더 안은 통째로 보지 않는다', () => {
    expect(folderHint('loan-desk/__tests__/a.yaml')?.show).toBe('loan-desk')
    expect(folderHint('loan-desk/lib/b.py')?.show).toBe('loan-desk')
    expect(folderHint('src/components/Button.tsx')).toBeNull()
    expect(folderHint('_thumb/표지.png')).toBeNull()
    // 점 폴더 안쪽의 폴더 이름(.github/workflows, .svn/pristine/a3)은 주제가 되지 않는다
    expect(folderHint('.github/workflows/ci.yml')).toBeNull()
    expect(folderHint('loan-svn/.svn/pristine/a3/a3f0.svn-base')).toBeNull()
    // 문서 폴더로도 뜻이 있는 이름은 그대로 둔다(코드 폴더인지는 엔진이 든 자료로 가린다)
    expect(folderHint('도서관/base/기초 규정.docx')).toMatchObject({ show: 'base', path: '도서관/base' })
    expect(folderHint('templates/대출 신청서 양식.hwp')?.show).toBe('templates')
    expect(folderHint('스터디/python/1주차 정리.md')?.show).toBe('python')
    // 문서 폴더로도 뜻이 있는 이름은 그대로 둔다
    expect(folderHint('application/사서 지원서.hwp')?.show).toBe('application')
    expect(folderHint('admin/rbac/권한표.md')?.show).toBe('rbac')
  })

  it('프로그래밍 낱말과 조사만 다른 흔한 낱말은 자주 나오는 낱말로 세지 않는다', () => {
    expect(textFeatures('const ready = true\nimport value from "module"\nreturn true\nconst other = true\nimport data\n').words).toEqual([])
    expect(textFeatures('연체료에 관한 안내. 연체료는 하루 100원. 연체료 감면.').words).toEqual(['연체료'])
    expect(textFeatures('이런 경우에 봅니다. 그런 경우에는 묻습니다. 다른 경우에도 같습니다.').words).not.toContain('경우')
    expect(textFeatures('이런 경우에 봅니다. 그런 경우에는 묻습니다. 다른 경우에도 같습니다.').words).not.toContain('경우에')
  })

  it('글에서 제목과 자주 나오는 낱말을 뽑는다', () => {
    const features = textFeatures('# 연체료 감면 안내\n\n연체료는 하루 100원입니다. 연체료를 감면받으려면 회원 등급을 확인합니다. 회원은 신청서를 냅니다.')
    expect(features.title).toBe('연체료 감면 안내')
    expect(features.words[0]).toBe('연체료')
    expect(features.words).toContain('회원')
  })
})

describe('알아서 분류', () => {
  it('폴더 이름으로 후보 카테고리를 만들고, 까닭을 남긴다', async () => {
    const policy = await add('규정/연체료 정책.md', '하루 100원')
    await add('규정/대출 규정.md', '한 번에 다섯 권')
    await add('회의록/1월 운영 회의.md', '참석자 셋')
    await add('회의록/2월 운영 회의.md', '참석자 넷')
    const lone = await add('메모.txt', '전화할 것')

    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 5, placed: 4, assumed: 3, unplaced: 1, newCategories: 2 })

    const overview = await classify.overview(t.scope)
    expect(overview.categories.map((row) => [row.name, row.stage, row.count])).toEqual([
      ['규정', 'candidate', 2],
      ['회의록', 'candidate', 2],
    ])
    expect(overview.totals).toMatchObject({ items: 5, placed: 4, unplaced: 1, pending: 0 })

    // '대출 규정.md' 는 폴더와 이름 두 단서가 같은 곳을 가리켜 확정, '연체료 정책.md' 는 폴더 하나뿐이라 가정
    const [first] = await categoriesOf(policy.id)
    expect(first).toMatchObject({ name: '규정', confidence: 'assumed', origin: 'auto' })
    expect(first?.evidence[0]?.text).toContain("'규정'")
    expect((await classify.itemClassification(t.scope, lone.id)).status).toBe('unplaced')

    // 다시 돌려도 달라지는 것이 없다
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('저장소 안의 파일은 그 저장소의 카테고리에 확정으로 붙는다', async () => {
    const source = await t.seed.source({ name: '코드' })
    const repo = await t.seed.repo({ source_id: source.id, name: 'loan-service' })
    const file = await add('src/LoanCancelService.ts', 'export class LoanCancelService {}', { sourceId: source.id, repoId: repo.id, kind: 'code/code' })
    await classify.run(t.scope)
    expect(await categoriesOf(file.id)).toMatchObject([{ name: 'loan-service', kind: 'repo', confidence: 'confirmed' }])
  })

  it('카테고리를 만들면 이름에 닿는 자료가 알아서 붙는다. 아님이라고 한 것은 다시 붙지 않는다', async () => {
    const a = await add('다운로드/연체료 감면 신청서.docx', '# 연체료 감면 신청\n\n연체료 감면을 신청합니다. 연체료 납부 내역.')
    const b = await add('다운로드/연체료 안내문.hwpx', '도서 반납 안내')
    await classify.run(t.scope)
    expect((await classify.overview(t.scope)).totals.unplaced).toBe(2)

    const category = await classify.createCategory(t.scope, { name: '연체료' })
    expect(category.count).toBe(2)
    // 이름·제목·본문 낱말이 함께 가리키면 확정, 이름 하나뿐이면 가정
    expect((await categoriesOf(a.id))[0]).toMatchObject({ confidence: 'confirmed' })
    expect((await categoriesOf(b.id))[0]).toMatchObject({ confidence: 'assumed' })

    await classify.confirm(t.scope, { itemIds: [b.id], categoryId: category.id, verdict: 'no' })
    expect(await categoriesOf(b.id)).toEqual([])
    await classify.run(t.scope)
    expect(await categoriesOf(b.id)).toEqual([])
  })
})

describe('질문함', () => {
  async function seedQuotes() {
    const items = []
    for (const shop of ['가람서점', '나래서점', '다온서점']) items.push(await add(`다운로드/견적서_${shop}.pdf`, `견적 ${shop}`))
    await classify.run(t.scope)
    return items
  }

  it('같은 꼴의 자료 3개를 한 건으로 묻고, 답하면 규칙이 되어 새로 온 같은 꼴에도 붙는다', async () => {
    const items = await seedQuotes()
    const inbox = await classify.questions(t.scope)
    expect(inbox.questions).toHaveLength(1)
    expect(inbox.questions[0]).toMatchObject({ basis: 'name', word: '견적서', suggestedName: '견적서', count: 3 })

    const answered = await classify.answer(t.scope, inbox.questions[0]?.id ?? '', { action: 'create', name: '도서 구입', remember: true })
    expect(answered).toMatchObject({ action: 'create', categoryName: '도서 구입', applied: 3, remembered: true, remaining: 0 })
    expect((await categoriesOf(items[0]?.id ?? ''))[0]).toMatchObject({ name: '도서 구입', confidence: 'confirmed', origin: 'rule' })
    expect((await classify.listRules(t.scope)).rules[0]?.name).toContain("'견적서'")

    const later = await add('다운로드/견적서_라온서점.pdf', '견적 라온서점')
    await classify.run(t.scope)
    expect((await categoriesOf(later.id))[0]?.name).toBe('도서 구입')
    expect((await classify.questions(t.scope)).questions).toHaveLength(0)
  })

  it('답을 되돌리면 규칙과 카테고리가 사라지고 다시 묻는다', async () => {
    const items = await seedQuotes()
    const question = (await classify.questions(t.scope)).questions[0]
    await classify.answer(t.scope, question?.id ?? '', { action: 'create', remember: true })
    await classify.undoAnswer(t.scope, question?.id ?? '')
    expect(await categoriesOf(items[0]?.id ?? '')).toEqual([])
    expect((await classify.listRules(t.scope)).rules).toEqual([])
    expect((await classify.overview(t.scope)).categories).toEqual([])
    expect((await classify.questions(t.scope)).questions).toHaveLength(1)
  })

  it("'두기'로 답하면 자리 없이 두고 다시 묻지 않는다", async () => {
    await seedQuotes()
    const question = (await classify.questions(t.scope)).questions[0]
    await classify.answer(t.scope, question?.id ?? '', { action: 'unplaced', remember: true })
    expect((await classify.questions(t.scope)).questions).toHaveLength(0)
    expect((await classify.overview(t.scope)).totals).toMatchObject({ unplaced: 3, asked: 0 })
  })
})

describe('정리 대상이 아닐 수 있는 것', () => {
  it('묶음을 한 번에 빼면 프로젝트에서 보이지 않고, 되돌리면 돌아온다. 앞으로도 빼기는 새 자료에도 걸린다', async () => {
    await add('다운로드/library-setup.exe', 'MZ')
    await add('다운로드/viewer-install.msi', 'MSI')
    await add('다운로드/대출 통계.xlsx', '대출 통계')
    await classify.run(t.scope)

    const before = await classify.aside(t.scope)
    expect(before.groups).toMatchObject([{ kind: 'installer', count: 2, decision: 'undecided' }])
    expect((await classify.overview(t.scope)).totals).toMatchObject({ items: 3, aside: 2 })

    await classify.asideDecide(t.scope, { kind: 'installer', decision: 'exclude', remember: true })
    const visible = await visibleItems(t.store.db, t.scope).select('i.file_name').execute()
    expect(visible.map((row) => row.file_name)).toEqual(['대출 통계.xlsx'])
    expect((await classify.aside(t.scope)).groups).toMatchObject([{ kind: 'installer', count: 2, decision: 'excluded', remembered: true }])

    // 새로 온 설치 파일도 규칙으로 빠진다
    await add('다운로드/reader-setup.exe', 'MZ2')
    await classify.run(t.scope)
    expect(await visibleItems(t.store.db, t.scope).select('i.id').execute()).toHaveLength(1)

    await classify.asideDecide(t.scope, { kind: 'installer', decision: 'reset', remember: false })
    expect(await visibleItems(t.store.db, t.scope).select('i.id').execute()).toHaveLength(4)
    expect((await classify.aside(t.scope)).groups).toMatchObject([{ kind: 'installer', count: 3, decision: 'undecided', remembered: false }])
  })
})

describe('카테고리와 프로젝트', () => {
  it('합치면 자료와 옛 이름이 넘어가고, 그 폴더에서 새로 온 자료도 합친 곳으로 간다', async () => {
    await add('규정/대출 규정.md')
    await add('규정/연체료 정책.md')
    await add('지침/예약 지침.md')
    await add('지침/반납 지침.md')
    await classify.run(t.scope)
    const [rules, guides] = (await classify.overview(t.scope)).categories
    const merged = await classify.mergeCategory(t.scope, guides?.id ?? '', rules?.id ?? '')
    expect(merged).toMatchObject({ name: '규정', count: 4 })
    expect(merged.keywords).toContain('지침')

    const added = await add('지침/회원 등급 지침.md')
    await classify.run(t.scope)
    expect((await categoriesOf(added.id))[0]?.name).toBe('규정')
    expect((await classify.overview(t.scope)).categories).toHaveLength(1)
  })

  it('직접 붙인 것은 분류기가 건드리지 않고, 이름을 바꿔도 자료가 남는다', async () => {
    const memo = await add('메모.txt')
    const category = await classify.createCategory(t.scope, { name: '운영' })
    await classify.assign(t.scope, { itemIds: [memo.id], add: [category.id], remove: [] })
    await classify.updateCategory(t.scope, category.id, { name: '도서관 운영' })
    await classify.run(t.scope)
    expect(await categoriesOf(memo.id)).toMatchObject([{ name: '도서관 운영', origin: 'manual', byMe: true }])
  })

  it('프로젝트를 만들고 카테고리의 자료를 이으면, 그 프로젝트에서 같은 자료가 보인다(자료는 한 번만 있다)', async () => {
    await add('규정/대출 규정.md')
    await add('규정/연체료 정책.md')
    await add('메모.txt')
    await classify.run(t.scope)
    const category = (await classify.overview(t.scope)).categories[0]
    const project = await classify.createProject(t.scope, { name: '열람실 좌석 예약' })
    const linked = await classify.projectItems(t.scope, project.id, { action: 'link', categoryId: category?.id })
    expect(linked.changed).toBe(2)

    const inProject = withProject(t.scope, project.id as never)
    expect((await classify.overview(inProject)).totals.items).toBe(2)
    expect((await classify.projects(t.scope)).projects.map((row) => [row.name, row.items])).toEqual([
      [expect.any(String), 3],
      ['열람실 좌석 예약', 2],
    ])
    expect(await t.store.db.selectFrom('item').select('id').execute()).toHaveLength(3)
  })
})

// ───────────────────────────── 저장소는 저장소 한 자리로, 코드 낱말은 묻지 않기 ─────────────────────────────

const CODE_EXT = new Set(['py', 'ts', 'tsx', 'js', 'go'])
const CONFIG_EXT = new Set(['json', 'yaml', 'yml', 'editorconfig', 'toml'])
/** 저장소 밖 자료의 종류(받기의 item-kind.ts 와 같은 갈래) */
function kindOf(path: string): ItemKind {
  const ext = path.split('.').pop() ?? ''
  return (CODE_EXT.has(ext) ? 'code/code' : CONFIG_EXT.has(ext) ? 'code/config' : 'document/text') as ItemKind
}
/** 소스 코드·설정 파일에 흔한 글(옛 분류기가 'true' 로 묶어 묻던 것) */
const CODE_TEXT = 'root = true\nindent = true\ntrim = true\nconst ready = true\nimport value\nconst other = true\nimport more\n'
const REPO_FILES = ['__tests__/loan.test.ts', '__tests__/a.yaml', 'base/b.py', 'base/c.py', 'src/index.ts', '.eslintrc.js', '.editorconfig', 'tsconfig.json', 'docs/overdue-policy.md']

async function topicNames(): Promise<string[]> {
  return (await classify.overview(t.scope)).categories.filter((row) => row.kind === 'topic').map((row) => row.name)
}
async function repoRows(): Promise<[string, number][]> {
  return (await classify.overview(t.scope)).categories.filter((row) => row.kind === 'repo').map((row) => [row.name, row.count] as [string, number]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
}
async function vcsDir(sourceId: string, relPath: string) {
  const batch = await t.seed.batch({ source_id: sourceId as never })
  await t.seed.entry({ batch_id: batch.id, source_id: sourceId as never, rel_path: relPath, is_dir: 1, outcome: 'excluded', reason: 'vcs-dir' })
}
function candidateRow(name: string, key: string, over: Partial<CategoryTable> = {}): CategoryTable {
  const now = t.clock.now()
  return { id: `cat_test${key}` as CategoryId, workspace_id: t.scope.workspaceId, kind: 'topic', stage: 'candidate', name, name_key: key, keywords_json: '[]', repo_id: null, origin: 'auto', basis_json: JSON.stringify({ type: 'folder', value: name }), merged_into_id: null, created_by: null, created_at: now, updated_at: now, deleted_at: null, ...over }
}
async function autoLink(itemId: ItemId, categoryId: CategoryId, over: Record<string, unknown> = {}) {
  const now = t.clock.now()
  await t.store.write((trx) =>
    trx
      .insertInto('item_category')
      .values({ workspace_id: t.scope.workspaceId, item_id: itemId, category_id: categoryId, status: 'active', origin: 'auto', confidence: 'assumed', evidence_json: '[]', ref_id: null, decided_by_member_id: null, created_at: now, updated_at: now, ...over })
      .execute(),
  )
}

describe('저장소에서 온 자료는 저장소 한 자리에', () => {
  // 이 첫 시험은 저장소 표시가 이미 있는 자료의 끝 모습을 봅니다(옛 분류기의 3번 걸음으로도 통과합니다).
  // 저장소 표시 메우기는 바로 아래 시험, 코드 폴더·점 폴더·묻지 않기는 '저장소 밖의 코드와 문서'와 '놓치기 쉬운 경우'에 있습니다.
  it('저장소 세 개(테스트 폴더·base 폴더·점 설정 파일)를 받으면 저장소마다 한 자리에 놓이고, 코드 폴더 이름의 주제도 낱말 질문도 없다', async () => {
    const source = await t.seed.source({ name: '개발' })
    const roots = ['loan-desk', 'returns-api', 'loan-desk/tools/label-printer']
    for (const root of roots) {
      const repo = await t.seed.repo({ source_id: source.id, rel_root: root, name: root.split('/').pop() ?? root, branch: null })
      for (const file of REPO_FILES) await add(`${root}/${file}`, `${CODE_TEXT}// ${root}/${file}`, { sourceId: source.id, repoId: repo.id, kind: kindOf(file) })
    }
    // 저장소 밖의 보통 문서는 전과 같이 나뉜다
    await add('대출 규정/연체료 안내.docx', '하루 100원', { sourceId: source.id })
    await add('대출 규정/대출 기간.docx', '14일', { sourceId: source.id })
    const lone = await add('메모.txt', '전화할 것', { sourceId: source.id })

    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 30, placed: 29, unplaced: 1, asked: 0, openQuestions: 0 })
    expect(await repoRows()).toEqual([
      ['label-printer', 9],
      ['loan-desk', 9],
      ['returns-api', 9],
    ])
    expect(await topicNames()).toEqual(['대출 규정'])
    expect((await classify.questions(t.scope)).questions).toEqual([])
    expect((await classify.itemClassification(t.scope, lone.id)).status).toBe('unplaced')
    // 저장소 안의 파일은 모두 확정이고 까닭이 저장소다
    const links = await t.store.db.selectFrom('item_category as ic').innerJoin('category as c', 'c.id', 'ic.category_id').select(['c.kind', 'ic.confidence']).where('c.kind', '=', 'repo').execute()
    expect(links).toHaveLength(27)
    expect(links.every((row) => row.confidence === 'confirmed')).toBe(true)
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('폴더로 들어온 저장소(.git 줄만 남음)도 분류기가 저장소 표시를 메워 같은 결과를 낸다. 두 번 돌려도 달라지는 줄이 없다', async () => {
    const source = await t.seed.source({ name: '개발' })
    const roots = ['loan-desk', 'returns-api', 'loan-desk/tools/label-printer']
    const byPath = new Map<string, ItemId>()
    for (const root of roots) for (const file of REPO_FILES) byPath.set(`${root}/${file}`, (await add(`${root}/${file}`, `${CODE_TEXT}// ${root}/${file}`, { sourceId: source.id, kind: kindOf(file) })).id)
    for (const root of roots) await vcsDir(source.id, `${root}/.git`)

    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 27, placed: 27, unplaced: 0, asked: 0, openQuestions: 0 })
    const repos = await t.store.db.selectFrom('git_repo').select(['id', 'rel_root', 'name', 'branch', 'head_commit']).orderBy('rel_root_key').execute()
    expect(repos.map((row) => [row.rel_root, row.name, row.branch, row.head_commit])).toEqual([
      ['loan-desk', 'loan-desk', null, null],
      ['loan-desk/tools/label-printer', 'label-printer', null, null],
      ['returns-api', 'returns-api', null, null],
    ])
    // 하위 저장소의 자료는 가장 가까운 저장소로
    const inner = await t.store.db.selectFrom('item').select('repo_id').where('id', '=', byPath.get('loan-desk/tools/label-printer/base/b.py') as ItemId).executeTakeFirstOrThrow()
    expect(inner.repo_id).toBe(repos[1]?.id)
    expect(await repoRows()).toEqual([
      ['label-printer', 9],
      ['loan-desk', 9],
      ['returns-api', 9],
    ])
    expect(await topicNames()).toEqual([])
    expect((await classify.questions(t.scope)).questions).toEqual([])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it("'이 저장소 아님'으로 뗀 자료는 폴더 후보도 질문도 만들지 않고 자리 없이 둔다", async () => {
    const source = await t.seed.source({ name: '개발' })
    const repo = await t.seed.repo({ source_id: source.id, rel_root: 'loan-desk', name: 'loan-desk' })
    const items = []
    for (const name of ['대출 메모 1.md', '대출 메모 2.md', '대출 메모 3.md']) items.push(await add(`loan-desk/기록/${name}`, name, { sourceId: source.id, repoId: repo.id, kind: 'code/doc' as ItemKind }))
    await classify.run(t.scope)
    const category = (await classify.overview(t.scope)).categories[0]
    await classify.confirm(t.scope, { itemIds: items.map((row) => row.id), categoryId: category?.id ?? '', verdict: 'no' })
    await classify.run(t.scope)
    expect(await topicNames()).toEqual([])
    expect((await classify.questions(t.scope)).questions).toEqual([])
    expect((await classify.overview(t.scope)).totals).toMatchObject({ unplaced: 3, asked: 0 })
  })
})

describe('저장소 밖의 코드와 문서', () => {
  it('.git 없이 풀어 둔 소스: 코드 폴더 이름도, 목록에 없는 이름(rbac)도 후보가 되지 않고 묻지도 않는다', async () => {
    for (const name of ['Shelf', 'Slot', 'Receipt']) await add(`returns-kiosk/src/components/${name}.tsx`, `${CODE_TEXT}${name}`, { kind: 'code/code' })
    for (const name of ['role', 'grant', 'audit']) await add(`returns-kiosk/rbac/${name}.go`, `${CODE_TEXT}${name}`, { kind: 'code/code' })
    for (const name of ['app', 'db', 'log']) await add(`returns-kiosk/config/${name}.yaml`, `${CODE_TEXT}${name}`, { kind: 'code/config' })
    await add('returns-kiosk/.eslintrc.js', `${CODE_TEXT}eslint`, { kind: 'code/code' })
    await add('returns-kiosk/.editorconfig', `${CODE_TEXT}editor`, { kind: 'code/config' })

    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 11, placed: 0, unplaced: 11, asked: 0, newCategories: 0, openQuestions: 0 })
    expect((await classify.overview(t.scope)).categories).toEqual([])
    expect((await classify.questions(t.scope)).questions).toEqual([])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('종류가 문서로 잡힌 점 파일·설정 파일도 낱말로 묻지 않는다', async () => {
    // 확장자 없는 점 파일이나 낯선 설정 파일은 종류가 문서로 잡힐 수 있다
    for (const name of ['.editorconfig', '.npmrc', '.env.example', 'alpha.toml', 'beta.ini', 'gamma.properties']) await add(`다운로드/${name}`, `${CODE_TEXT}${name}`)
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ unplaced: 6, asked: 0, openQuestions: 0 })
  })

  it('지나치게 빼지 않는다: 문서 폴더는 전과 같이 후보가 되고, 코드 폴더처럼 보이는 이름도 문서가 들었으면 후보가 된다', async () => {
    await add('대출 규정/연체료 안내.docx', '하루 100원')
    await add('대출 규정/대출 기간.docx', '14일')
    await add('application/사서 지원서 1.hwp', '지원서 하나')
    await add('application/사서 지원서 2.hwp', '지원서 둘')
    // 문서와 코드가 섞였어도 코드가 절반에 못 미치면 후보가 된다
    await add('pipeline/수서 절차.md', '주문')
    await add('pipeline/정리 절차.md', '분류')
    await add('pipeline/납품 확인.md', '검수')
    await add('pipeline/export.py', 'print(1)', { kind: 'code/code' })
    await classify.run(t.scope)
    expect((await topicNames()).sort()).toEqual(['application', 'pipeline', '대출 규정'])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('자동 후보는 가장 가까운 뜻 있는 폴더가 같을 때만 폴더로 끌어온다. 사람이 확인한 주제는 먼 윗폴더로도 붙는다', async () => {
    await add('회의록/1월 운영.md', '참석자 셋')
    await add('회의록/2월 운영.md', '참석자 넷')
    await classify.run(t.scope)
    const near = await add('회의록/2026/첨부/x.pdf', '첨부 하나')
    const far = await add('다른 곳/회의록 양식/src/y.md', '빈 양식')
    await classify.run(t.scope)
    expect((await categoriesOf(near.id))[0]).toMatchObject({ name: '회의록' })
    expect(await categoriesOf(far.id)).toEqual([])
    expect(await topicNames()).toEqual(['회의록'])

    const category = (await classify.overview(t.scope)).categories[0]
    await classify.updateCategory(t.scope, category?.id ?? '', { confirm: true })
    await classify.run(t.scope)
    expect((await categoriesOf(far.id))[0]).toMatchObject({ name: '회의록' })
  })
})

describe('낱말 질문', () => {
  it("본문에 'true'·'import'·'const' 가 많은 글은 묻지 않고, 조사만 다른 낱말은 하나로 묻는다", async () => {
    for (const name of ['alpha 기록', 'beta 쪽지', 'gamma 적바림']) await add(`다운로드/${name}.txt`, `${CODE_TEXT}${name}`)
    await classify.run(t.scope)
    expect((await classify.questions(t.scope)).questions).toEqual([])

    await add('다운로드/봄 안내.txt', '연체료에 관한 안내입니다. 연체료는 하루 100원. 연체료 감면.')
    await add('다운로드/여름 공지.txt', '연체료는 오릅니다. 연체료에 대해 묻습니다. 연체료 납부.')
    await add('다운로드/가을 알림.txt', '연체료 면제 주간. 연체료에 관한 문의. 연체료는 없습니다.')
    await classify.run(t.scope)
    const inbox = (await classify.questions(t.scope)).questions
    expect(inbox).toHaveLength(1)
    expect(inbox[0]).toMatchObject({ basis: 'word', word: '연체료', count: 3 })
  })

  it("'경우에'처럼 조사를 떼면 흔한 낱말인 것은 근거가 되지 않는다", async () => {
    await add('다운로드/하나 쪽지.txt', '이런 경우에 봅니다. 그런 경우에는 묻습니다. 다른 경우에도 같습니다.')
    await add('다운로드/둘 적바림.txt', '이런 경우에 씁니다. 그런 경우에는 둡니다. 다른 경우에도 그렇습니다.')
    await add('다운로드/셋 기록.txt', '이런 경우에 갑니다. 그런 경우에는 옵니다. 다른 경우에도 섭니다.')
    await classify.run(t.scope)
    expect((await classify.questions(t.scope)).questions).toEqual([])
  })
})

describe('이미 받은 자료를 새 규칙으로 다시 나누기', () => {
  it('옛 판의 장부: 사람이 한 것은 그대로 두고, 빈 자동 후보·겹친 저장소 카테고리·코드 낱말 질문은 사라진다', async () => {
    const ws = t.scope.workspaceId
    const member = t.scope.memberId
    const source = await t.seed.source({ name: '개발' })
    // 폴더로 들어온 저장소(옛 판에서는 저장소 표시가 없었다)
    const walked: { id: ItemId }[] = []
    for (const file of ['__tests__/a.yaml', '__tests__/b.yaml', 'base/b.py', 'base/c.py']) walked.push(await add(`loan-desk/${file}`, `${CODE_TEXT}${file}`, { sourceId: source.id, kind: kindOf(file) }))
    // git 목록으로 들어온 저장소
    const repo = await t.seed.repo({ source_id: source.id, rel_root: 'returns-api', name: 'returns-api' })
    const tracked: { id: ItemId }[] = []
    for (const file of ['src/main.ts', 'src/router.ts']) tracked.push(await add(`returns-api/${file}`, file, { sourceId: source.id, repoId: repo.id, kind: 'code/code' }))
    // 저장소 밖의 문서
    await add('규정/대출 규정.md', '한 번에 다섯 권', { sourceId: source.id })
    await add('규정/연체료 정책.md', '하루 100원', { sourceId: source.id })
    await add('초안/a 안.md', '가안', { sourceId: source.id })
    await add('초안/b 안.md', '나안', { sourceId: source.id })
    const quotes: { id: ItemId }[] = []
    for (const shop of ['가람서점', '나래서점', '다온서점']) quotes.push(await add(`다운로드/견적서_${shop}.pdf`, `견적 ${shop}`, { sourceId: source.id }))
    const memo = await add('메모.txt', '전화할 것', { sourceId: source.id })
    const wordy = await add('서버 구성도.md', 'auth 서버와 auth 토큰. 구성 그림.', { sourceId: source.id })
    const noisy: { id: ItemId }[] = []
    for (const name of ['alpha 기록', 'beta 쪽지', 'gamma 적바림']) noisy.push(await add(`다운로드/${name}.txt`, `${CODE_TEXT}${name}`, { sourceId: source.id }))

    // ── 사람이 한 일(답하기 · 옮기기 · 후보 지우기) ──
    await classify.run(t.scope)
    const question = (await classify.questions(t.scope)).questions[0]
    await classify.answer(t.scope, question?.id ?? '', { action: 'create', name: '도서 구입', remember: true })
    const ops = await classify.createCategory(t.scope, { name: '운영' })
    await classify.assign(t.scope, { itemIds: [memo.id], add: [ops.id], remove: [] })
    const draft = (await classify.overview(t.scope)).categories.find((row) => row.name === '초안')
    await classify.removeCategory(t.scope, draft?.id ?? '')
    const repoCategory = (await classify.overview(t.scope)).categories.find((row) => row.kind === 'repo')

    // ── 옛 판('1')이 남긴 모습으로 되돌려 놓기 ──
    const now = t.clock.now()
    const tests = candidateRow('__tests__', 'tests')
    const base = candidateRow('base', 'base')
    const empty = candidateRow('upstream', 'upstream')
    const renamed = candidateRow('행사 사진첩', '행사사진첩', { updated_at: now + 1 })
    // 이름이 같은 후보가 한 벌 더(옛 판에서 겹쳐 생긴 것), 저장소 안 폴더 이름에서 온 후보가 본문 낱말 하나로 남은 것
    const twin = { ...candidateRow('규정', '규정'), id: 'cat_test규정둘' as CategoryId, created_at: now + 7, updated_at: now + 7 }
    const leftover = candidateRow('auth', 'auth')
    const dup2 = { ...candidateRow('returns-api', 'returnsapi2'), kind: 'repo' as const, stage: 'confirmed' as const, name_key: 'returnsapi', repo_id: repo.id as RepoId, basis_json: JSON.stringify({ type: 'repo', value: 'returns-api' }), created_at: now + 5, updated_at: now + 5 }
    const dup3 = { ...dup2, id: 'cat_testreturnsapi3' as CategoryId, created_at: now + 6, updated_at: now + 6 }
    await t.store.write(async (trx) => {
      for (const row of [tests, base, empty, renamed, twin, leftover, dup2, dup3]) await trx.insertInto('category').values(row).execute()
      await trx.deleteFrom('item_category').where('item_id', 'in', tracked.map((row) => row.id)).execute()
      await trx.updateTable('classify_state').set({ engine_version: '1' }).where('workspace_id', '=', ws).execute()
      await trx.updateTable('classify_state').set({ status: 'asked', signature: 'word:true', features_json: JSON.stringify({ title: 'root = true', words: ['true', 'const', 'import'] }) }).where('item_id', 'in', noisy.map((row) => row.id)).execute()
      await trx
        .insertInto('classify_question')
        .values({ id: 'q_testwordtrue' as QuestionId, workspace_id: ws, kind: 'place', signature: 'word:true', status: 'open', suggestion_json: JSON.stringify({ name: 'true', basis: 'word', word: 'true' }), item_count: 3, answer_json: null, created_at: now, updated_at: now, answered_at: null, answered_by_member_id: null })
        .execute()
    })
    await autoLink(wordy.id, leftover.id)
    await autoLink(walked[0]?.id as ItemId, tests.id)
    await autoLink(walked[1]?.id as ItemId, tests.id)
    await autoLink(walked[2]?.id as ItemId, base.id)
    await autoLink(walked[3]?.id as ItemId, base.id)
    // 겹친 저장소 카테고리 3벌: 하나는 사람이 확인한 줄이 있고, 하나는 분류기의 줄만 있다
    await autoLink(tracked[0]?.id as ItemId, dup2.id, { confidence: 'confirmed', decided_by_member_id: member })
    await autoLink(tracked[1]?.id as ItemId, dup3.id, { confidence: 'confirmed' })
    await vcsDir(source.id, 'loan-desk/.git')

    const before = await classify.overview(t.scope)
    expect(before.totals.pending).toBe(before.totals.items)
    expect(before.openQuestions).toBe(1)

    // ── 새 판으로 다시 나누기 ──
    const summary = await classify.run(t.scope)
    expect(summary.changed).toBeGreaterThan(0)
    const after = await classify.overview(t.scope)
    expect(after.totals.pending).toBe(0)
    expect(after.openQuestions).toBe(0)

    // 사람이 한 것은 그대로
    expect(await categoriesOf(memo.id)).toMatchObject([{ name: '운영', origin: 'manual', byMe: true }])
    for (const quote of quotes) expect((await categoriesOf(quote.id))[0]).toMatchObject({ name: '도서 구입', origin: 'rule' })
    expect((await classify.listRules(t.scope)).rules).toHaveLength(1)
    const questions = await t.store.db.selectFrom('classify_question').select(['signature', 'status']).orderBy('signature').execute()
    expect(questions).toEqual([{ signature: 'name:견적서', status: 'answered' }])
    expect(await categoriesOf(tracked[0]?.id ?? '')).toMatchObject([{ name: 'returns-api', kind: 'repo', byMe: true }])

    // 저장소마다 한 줄: 겹친 벌은 행째 없고, 사람이 확인한 줄이 있던 벌이 남는다
    const repoCats = await t.store.db.selectFrom('category').select(['id', 'name', 'repo_id', 'deleted_at']).where('kind', '=', 'repo').orderBy('name').execute()
    expect(repoCats.map((row) => [row.name, row.deleted_at])).toEqual([
      ['loan-desk', null],
      ['returns-api', null],
    ])
    expect(repoCats[1]?.id).toBe(dup2.id)
    expect(repoCats.some((row) => row.id === repoCategory?.id)).toBe(false)
    expect(await repoRows()).toEqual([
      ['loan-desk', 4],
      ['returns-api', 2],
    ])

    // 주제: 코드 폴더 이름의 후보와 빈 자동 후보는 행이 없다. 사람이 이름을 고친 빈 후보와 지운 후보의 줄은 남는다
    const topics = await t.store.db.selectFrom('category').select(['name', 'deleted_at']).where('kind', '=', 'topic').orderBy('name').execute()
    expect(topics.map((row) => [row.name, row.deleted_at === null])).toEqual([
      ['규정', true],
      ['도서 구입', true],
      ['운영', true],
      ['초안', false],
      ['행사 사진첩', true],
    ])
    expect(await categoriesOf(wordy.id)).toEqual([])
    // 지운 후보의 이름은 다시 후보가 되지 않는다
    expect(await topicNames()).not.toContain('초안')
    // 옛 낱말이 장부에 남지 않는다
    const states = await t.store.db.selectFrom('classify_state').select(['engine_version', 'status', 'signature', 'features_json']).where('item_id', 'in', noisy.map((row) => row.id)).execute()
    for (const state of states) {
      expect(state).toMatchObject({ engine_version: CLASSIFY_ENGINE_VERSION, status: 'unplaced' })
      expect((JSON.parse(state.features_json ?? '{"words":[]}') as { words: string[] }).words).toEqual([])
    }
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('분류기 둘이 같은 장부에서 함께 돌아도 저장소 카테고리와 후보는 한 벌씩이다', async () => {
    const source = await t.seed.source({ name: '개발' })
    for (const root of ['loan-desk', 'returns-api']) {
      const repo = await t.seed.repo({ source_id: source.id, rel_root: root, name: root })
      for (const file of REPO_FILES) await add(`${root}/${file}`, `${root}/${file}`, { sourceId: source.id, repoId: repo.id, kind: kindOf(file) })
    }
    await add('규정/대출 규정.md', '한 번에 다섯 권', { sourceId: source.id })
    await add('규정/연체료 정책.md', '하루 100원', { sourceId: source.id })
    const other = createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids })
    await Promise.all([classify.run(t.scope), other.run(t.scope)])
    const rows = await t.store.db.selectFrom('category').select(['kind', 'name']).orderBy('name').execute()
    expect(rows.map((row) => [row.kind, row.name])).toEqual([
      ['repo', 'loan-desk'],
      ['repo', 'returns-api'],
      ['topic', '규정'],
    ])
    expect(await t.store.db.selectFrom('item_category').select('item_id').execute()).toHaveLength(20)
    expect((await classify.run(t.scope)).changed).toBe(0)
  })
})

describe('놓치기 쉬운 경우', () => {
  it("자동 후보의 자료 여럿에 '아님'을 하면 같은 이름으로 다시 묶지 않고 '아직 자리 없음'에 보인다", async () => {
    const a = await add('회의록/1월 운영.md', '참석자 셋')
    const b = await add('회의록/2월 운영.md', '참석자 넷')
    await classify.run(t.scope)
    const category = (await classify.overview(t.scope)).categories[0]
    await classify.confirm(t.scope, { itemIds: [a.id, b.id], categoryId: category?.id ?? '', verdict: 'no' })

    for (const item of [a, b]) {
      const view = await classify.itemClassification(t.scope, item.id)
      expect(view.status).toBe('unplaced')
      expect(view.categories).toEqual([])
    }
    expect((await classify.overview(t.scope)).totals).toMatchObject({ placed: 0, unplaced: 2 })
    // 같은 이름의 후보가 한 벌 더 생기지 않는다
    expect(await t.store.db.selectFrom('category').select('id').where('name_key', '=', '회의록').execute()).toHaveLength(1)
    expect(await classify.run(t.scope)).toMatchObject({ placed: 0, unplaced: 2, changed: 0 })
  })

  it("낱말 질문에 '늘 이렇게'로 답해 붙은 줄은 그 낱말이 불용어가 된 뒤에도 남는다. 규칙을 지우면 풀린다", async () => {
    const ws = t.scope.workspaceId
    const items = []
    for (const name of ['.editorconfig', '.eslintrc.js', 'settings.yaml']) items.push(await add(`내려받기/${name}`, `${CODE_TEXT}${name}`, { kind: kindOf(name) }))
    const category = await classify.createCategory(t.scope, { name: '설정 모음' })
    await classify.run(t.scope)
    // 옛 판에서 "본문에 'true'가 자주 나오는 자료"에 '늘 이렇게'로 답해 둔 모습
    const now = t.clock.now()
    const ruleId = t.ids.newId('rule')
    const spec = { v: 1, match: { type: 'signature', value: 'word:true' }, action: { type: 'category', categoryId: category.id } }
    await t.store.write(async (trx) => {
      await trx
        .insertInto('rule')
        .values({ id: ruleId, workspace_id: ws, scope_kind: 'workspace', scope_id: null, key: 'classify:shape:word:true', name: "본문에 'true'가 자주 나오면 '설정 모음'", kind: 'classify', spec_json: JSON.stringify(spec), origin: 'answer', enabled: 1, default_exclusion: 0, created_by: t.scope.memberId, created_at: now, updated_at: now })
        .execute()
      await trx.updateTable('classify_state').set({ engine_version: '1', status: 'placed', signature: 'word:true' }).where('workspace_id', '=', ws).execute()
    })
    for (const item of items) await autoLink(item.id, category.id as CategoryId, { origin: 'rule', confidence: 'confirmed', ref_id: ruleId })

    expect(await classify.run(t.scope)).toMatchObject({ placed: 3, unplaced: 0 })
    for (const item of items) expect((await categoriesOf(item.id))[0]).toMatchObject({ name: '설정 모음', origin: 'rule' })
    expect((await classify.run(t.scope)).changed).toBe(0)

    await t.store.write((trx) => trx.deleteFrom('rule').where('id', '=', ruleId).execute())
    expect(await classify.run(t.scope)).toMatchObject({ placed: 0, unplaced: 3 })
  })

  it("저장소 표시가 나중에 메워져도, 전에 '빼기'로 정해 둔 압축 파일은 목록에 남아 되돌릴 수 있다", async () => {
    const source = await t.seed.source({ name: '개발' })
    await add('loan-desk/release/loan-desk-1.0.zip', 'PK', { sourceId: source.id })
    const readme = await add('loan-desk/readme.md', '대출 창구', { sourceId: source.id })
    await classify.run(t.scope)
    await classify.asideDecide(t.scope, { kind: 'archive', decision: 'exclude', remember: false })
    expect(await visibleItems(t.store.db, t.scope).select('i.id').execute()).toHaveLength(1)

    await vcsDir(source.id, 'loan-desk/.git')
    await classify.run(t.scope)
    expect((await categoriesOf(readme.id))[0]).toMatchObject({ name: 'loan-desk', kind: 'repo' })
    expect((await classify.aside(t.scope)).groups).toMatchObject([{ kind: 'archive', count: 1, decision: 'excluded' }])

    await classify.asideDecide(t.scope, { kind: 'archive', decision: 'reset', remember: false })
    expect(await visibleItems(t.store.db, t.scope).select('i.id').execute()).toHaveLength(2)
    // 되돌린 뒤에는 저장소 자료로 본다(저장소 안은 정리 대상을 가리지 않는다)
    expect((await classify.aside(t.scope)).groups).toEqual([])
    expect(await repoRows()).toEqual([['loan-desk', 2]])
  })

  it('문서 폴더로도 뜻이 있는 이름(templates · charts · scripts · base · python · java)은 문서가 들었으면 후보가 된다', async () => {
    for (const lang of ['python', 'java']) for (const name of ['1주차 정리', '2주차 정리', '3주차 과제']) await add(`스터디/${lang}/${name}.md`, `${lang} ${name}`)
    await add('templates/대출 신청서 양식.hwp', '신청서')
    await add('templates/반납 확인서 양식.hwp', '확인서')
    await add('charts/월별 대출 차트.xlsx', '월별')
    await add('charts/연체 차트.xlsx', '연체')
    await add('scripts/낭독회 대본.docx', '낭독회')
    await add('scripts/안내 방송 대본.docx', '방송')
    await add('base/기초 규정.docx', '규정')
    await add('base/기초 용어.docx', '용어')
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 14, placed: 14, unplaced: 0 })
    expect((await topicNames()).sort()).toEqual(['base', 'charts', 'java', 'python', 'scripts', 'templates'])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('옛 판이 만든 손대지 않은 후보도 문서 폴더의 것이면 판이 올라도 남는다', async () => {
    const items = []
    for (const name of ['1주차 정리', '2주차 정리', '3주차 과제']) items.push(await add(`스터디/python/${name}.md`, name))
    const old = candidateRow('python', 'python')
    await t.store.write((trx) => trx.insertInto('category').values(old).execute())
    for (const item of items) await autoLink(item.id, old.id)
    await classify.run(t.scope)
    expect((await classify.overview(t.scope)).categories.map((row) => [row.id, row.name, row.count])).toEqual([[old.id, 'python', 3]])
    expect((await classify.questions(t.scope)).questions).toEqual([])
  })

  it('소스 코드가 더 많은지는 폴더의 자리마다 본다: 다른 곳에 같은 이름의 코드 폴더가 들어와도 문서 폴더의 주제는 그대로다', async () => {
    const docs = []
    for (const name of ['1월 회의록', '2월 회의록', '장애 보고']) docs.push(await add(`운영팀/backend/${name}.md`, name))
    await classify.run(t.scope)
    expect((await classify.overview(t.scope)).categories.map((row) => [row.name, row.count])).toEqual([['backend', 3]])

    const code = []
    for (const name of ['loan', 'member', 'fine', 'auth']) code.push(await add(`returns-kiosk/backend/${name}.go`, `${CODE_TEXT}${name}`, { kind: 'code/code' }))
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 7, placed: 3, unplaced: 4, asked: 0 })
    expect((await classify.overview(t.scope)).categories.map((row) => [row.name, row.count])).toEqual([['backend', 3]])
    for (const item of code) expect(await categoriesOf(item.id)).toEqual([])
    for (const item of docs) expect((await categoriesOf(item.id))[0]?.name).toBe('backend')
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('저장해 둔 HTML 안내문·분석 노트북·점검 스크립트가 섞인 업무 폴더는 코드 폴더로 보지 않는다', async () => {
    for (const name of ['이용 안내', '대출 방법', '반납 방법']) await add(`매뉴얼/${name}.html`, `<h1>${name}</h1>`, { kind: 'code/code' })
    for (const name of ['연체 통계', '월별 대출']) await add(`통계 분석/${name}.ipynb`, `{"cells":[]} ${name}`, { kind: 'code/code' })
    await add('야간 점검/점검 절차.md', '절차')
    await add('야간 점검/점검 결과.md', '결과')
    await add('야간 점검/check.sql', 'select 1', { kind: 'code/code' })
    await add('야간 점검/fix.sql', 'select 2', { kind: 'code/code' })
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 9, placed: 9, unplaced: 0 })
    expect((await topicNames()).sort()).toEqual(['매뉴얼', '야간 점검', '통계 분석'])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('SVN 작업 폴더: .svn 안쪽의 폴더 이름(pristine · a3 · ab)은 주제도 질문도 되지 않는다', async () => {
    for (const dir of ['a3', 'ab', 'c4', '1f', '12', '07']) for (const n of [1, 2, 3]) await add(`loan-svn/.svn/pristine/${dir}/${dir}${n}f0e.svn-base`, `public class Loan${dir}${n} {}`)
    for (const name of ['Loan', 'Member', 'Fine']) await add(`loan-svn/trunk/src/${name}.java`, `${CODE_TEXT}${name}`, { kind: 'code/code' })
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 21, placed: 0, unplaced: 21, asked: 0, openQuestions: 0 })
    expect((await classify.overview(t.scope)).categories).toEqual([])
    expect((await classify.run(t.scope)).changed).toBe(0)
  })

  it('저장소 밖의 소스 코드·설정 파일·점 파일은 이름 첫 낱말이나 본문 낱말이 같아도 묻지 않는다', async () => {
    // 이름 첫 낱말이 같은 코드 파일 3개(불용어가 아닌 낱말)
    for (const name of ['loan_a.py', 'loan_b.py', 'loan_c.py']) await add(`다운로드/${name}`, `overdue_fee = 100\n${name}`, { kind: 'code/code' })
    // 종류가 문서로 잡힌 점 파일·설정 파일 3개: 불용어가 아닌 같은 낱말이 본문에 여러 번
    for (const name of ['.editorconfig', 'alpha.yaml', 'beta.toml']) await add(`다운로드/${name}`, `indent_style = space\nindent_style = tab\nindent_style = space\n# ${name}`)
    const summary = await classify.run(t.scope)
    expect(summary).toMatchObject({ items: 6, placed: 0, unplaced: 6, asked: 0, openQuestions: 0 })
    expect((await classify.questions(t.scope)).questions).toEqual([])
    // 견줌: 같은 낱말이 든 보통 문서 3개는 묻는다(거름이 낱말 탓이 아니라 파일 갈래 탓임을 보인다)
    for (const name of ['하나 쪽지', '둘 적바림', '셋 기록']) await add(`다운로드/${name}.txt`, `indent_style 설명. indent_style 은 들여쓰기. indent_style 값. ${name}`)
    await classify.run(t.scope)
    expect((await classify.questions(t.scope)).questions).toMatchObject([{ basis: 'word', word: 'indent_style', count: 3 }])
  })

  it('이름이 같은 저장소는 까닭 줄에 저장소가 있는 길을 적어 가린다', async () => {
    const source = await t.seed.source({ name: '개발' })
    for (const client of ['client-a', 'client-b']) {
      const repo = await t.seed.repo({ source_id: source.id, rel_root: `${client}/web`, name: 'web' })
      for (const file of ['index.ts', 'main.ts']) await add(`${client}/web/${file}`, `${client} ${file}`, { sourceId: source.id, repoId: repo.id, kind: 'code/code' })
    }
    await classify.run(t.scope)
    const rows = (await classify.overview(t.scope)).categories.map((row) => [row.name, row.basis]).sort((a, b) => ((a[1] ?? '') < (b[1] ?? '') ? -1 : 1))
    expect(rows).toEqual([
      ['web', "저장소 'client-a/web'"],
      ['web', "저장소 'client-b/web'"],
    ])
  })
})

// 크기 재기 — 지어낸 2만 건(저장소 20개, 그 가운데 10개는 옛 판에서 '그냥 폴더'로 들어와 폴더 이름 후보에 붙어 있던 모습).
// 통과 조건이 아니라 시간을 적어 두려는 것이라 평소에는 돌리지 않습니다: RAGDB_CLASSIFY_SCALE=1 npx vitest run apps/server/src/classify
describe.skipIf(process.env.RAGDB_CLASSIFY_SCALE !== '1')('크기: 2만 건 다시 나누기', () => {
  it('처음(옛 판 → 새 판)과 그다음에 걸리는 시간을 잰다', { timeout: 600_000 }, async () => {
    const ws = t.scope.workspaceId
    const source = await t.seed.source({ name: '개발' })
    const seedItem = await add('seed/README.md', '씨앗', { sourceId: source.id })
    const template = await t.store.db.selectFrom('item').selectAll().where('id', '=', seedItem.id).executeTakeFirstOrThrow()
    const revision = await t.store.db.selectFrom('item_revision').selectAll().where('item_id', '=', seedItem.id).executeTakeFirstOrThrow()
    const folders = ['__tests__', 'base', 'src', 'docs', 'config', 'rbac', 'upstream', 'admin']
    const exts = ['ts', 'yaml', 'py', 'md', 'json']
    const now = t.clock.now()
    const PER_REPO = 1000
    const candidates = new Map<string, CategoryTable>()
    const items: (typeof template)[] = []
    const revisions: (typeof revision)[] = []
    const states: Record<string, unknown>[] = []
    const links: Record<string, unknown>[] = []
    const repoCats: CategoryTable[] = []
    for (let r = 0; r < 20; r += 1) {
      const root = `repo-${String(r).padStart(2, '0')}`
      const listed = r >= 10
      const repo = listed ? await t.seed.repo({ source_id: source.id, rel_root: root, name: root }) : null
      if (repo !== null) repoCats.push({ ...candidateRow(root, `r${r}`), kind: 'repo', stage: 'confirmed', name_key: root.replace('-', ''), repo_id: repo.id as RepoId, basis_json: JSON.stringify({ type: 'repo', value: root }) })
      else await vcsDir(source.id, `${root}/.git`)
      for (let n = 0; n < PER_REPO; n += 1) {
        const folder = folders[(n * 7 + r) % folders.length] as string
        const ext = exts[(n * 3 + r) % exts.length] as string
        const path = `${root}/${folder}/file-${n}.${ext}`
        const id = t.ids.newId('item')
        const revisionId = t.ids.newId('revision')
        items.push({ ...template, id, item_key: path, display_path: path, file_name: `file-${n}.${ext}`, extension: ext, kind: kindOf(path), repo_id: repo?.id ?? null, current_revision_id: revisionId })
        revisions.push({ ...revision, id: revisionId, item_id: id })
        const key = folder.replace(/_/g, '')
        if (!listed && !candidates.has(key)) candidates.set(key, candidateRow(folder, key))
        const categoryId = listed ? (repoCats[repoCats.length - 1] as CategoryTable).id : (candidates.get(key) as CategoryTable).id
        links.push({ workspace_id: ws, item_id: id, category_id: categoryId, status: 'active', origin: 'auto', confidence: listed ? 'confirmed' : 'assumed', evidence_json: '[]', ref_id: null, decided_by_member_id: null, created_at: now, updated_at: now })
        states.push({ workspace_id: ws, item_id: id, revision_id: revisionId, engine_version: '1', status: 'placed', aside_kind: null, aside_decision: null, signature: null, candidates_json: '[]', features_json: null, classified_at: now })
      }
    }
    const SIZE = 200
    await t.store.write(async (trx) => {
      for (const row of [...candidates.values(), ...repoCats]) await trx.insertInto('category').values(row).execute()
      for (let at = 0; at < items.length; at += SIZE) await trx.insertInto('item').values(items.slice(at, at + SIZE).map((row) => ({ ...row, current_revision_id: null }))).execute()
      for (let at = 0; at < items.length; at += SIZE) await trx.insertInto('item_revision').values(revisions.slice(at, at + SIZE)).execute()
      await trx.updateTable('item').set((eb) => ({ current_revision_id: eb.selectFrom('item_revision as r').select('r.id').whereRef('r.item_id', '=', 'item.id').limit(1) })).where('current_revision_id', 'is', null).execute()
      for (let at = 0; at < links.length; at += SIZE) await trx.insertInto('item_category').values(links.slice(at, at + SIZE) as never).execute()
      for (let at = 0; at < states.length; at += SIZE) await trx.insertInto('classify_state').values(states.slice(at, at + SIZE) as never).execute()
    })

    const t0 = performance.now()
    const first = await classify.run(t.scope)
    const t1 = performance.now()
    const second = await classify.run(t.scope)
    const t2 = performance.now()
    const topics = await t.store.db.selectFrom('category').select('name').where('kind', '=', 'topic').execute()
    const repos = await t.store.db.selectFrom('category').select('name').where('kind', '=', 'repo').execute()
    console.info(`[크기] 자료 ${first.items} · 처음 ${Math.round(t1 - t0)}ms(달라진 자료 ${first.changed}) · 그다음 ${Math.round(t2 - t1)}ms(달라진 자료 ${second.changed}) · 주제 ${topics.length} · 저장소 ${repos.length}`)
    expect(first.items).toBe(20_001)
    expect(second.changed).toBe(0)
    expect(repos).toHaveLength(20)
    expect(topics).toEqual([])
  })
})
