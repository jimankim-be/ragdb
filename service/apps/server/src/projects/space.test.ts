/**
 * 프로젝트 공간의 부품 — README 첫 문단 · 붙는 이름 · 어긋남 머리(단위)와, 씨앗으로 만든 장부에서 저장소 · 한눈에 · digest.
 * 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다. 파일은 만들지 않고 장부의 줄만 넣습니다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId, ItemKind, ProductProjectId, RepoId } from '@ragdb/contract'
import { failed, ok, withProject, type Extractor, type Scope, type SearchIndex } from '@ragdb/core'
import type { DocMentionTable } from '@ragdb/store'
import { openTestStore, sha256Hex, type SeedItemInput, type TestStore } from '@ragdb/testkit'
import { createClassification } from '../classify/service.ts'
import { createDrift, type Drift, type DriftDigestRow } from '../drift/drift.ts'
import { mcpSetup, projectServerName, RAGDB_BIN } from '../mcp/setup.ts'
import { plainLine } from '../plain-line.ts'
import { driftNotice, projectGuide } from './guide.ts'
import { firstParagraph } from './readme.ts'
import { projectGivenCounts, projectOverview, projectRepos } from './space.ts'

describe('README 의 첫 문단', () => {
  it('제목 · 배지 · 그림 · HTML · 주석 · 코드 블록을 건너뛰고 첫 글 문단을 그대로 냅니다', () => {
    const text = ['<!-- 여러 줄', '주석 -->', '# loan-api', '', '[![빌드](https://ci.example/b.svg)](https://ci.example)', '![그림](a.png)', '<p align="center">', '</p>', '```', 'npm install', '```', '', '도서관 대출을 다루는 서비스입니다.', '연체료도 셉니다.', '', '둘째 문단'].join('\r\n')
    expect(firstParagraph(text)).toBe('도서관 대출을 다루는 서비스입니다.\n연체료도 셉니다.')
  })

  it('머리말(front matter)과 밑줄로 쓴 제목을 건너뛰고, 300자까지만 냅니다', () => {
    expect(firstParagraph('---\ntitle: 대출\n---\n대출 안내\n=========\n\n본문입니다.\n')).toBe('본문입니다.')
    expect(firstParagraph('loan\n~~~~\n\n본문입니다.\n')).toBe('본문입니다.')
    expect(firstParagraph('이렇게 켭니다.\n```\nnpm start\n```\n')).toBe('이렇게 켭니다.')
    expect([...(firstParagraph(`# 제목\n\n${'가'.repeat(500)}`) as string)]).toHaveLength(300)
  })

  it('여러 줄에 걸친 태그를 건너뛰고, 가로줄로 시작한 글은 머리말로 보지 않습니다', () => {
    expect(firstParagraph('# loan-api\n\n<img\n  src="logo.png"\n  width="100"\n/>\n\n대출 서비스입니다.')).toBe('대출 서비스입니다.')
    expect(firstParagraph('<a href="https://loan.example"><img\n  src="logo.png"\n></a>\n대출 서비스입니다.')).toBe('대출 서비스입니다.')
    // 닫히지 않은 태그는 빈 줄에서 끝납니다.
    expect(firstParagraph('<img\n  src="logo.png"\n\n대출 서비스입니다.')).toBe('대출 서비스입니다.')
    expect(firstParagraph('---\n\n# loan\n\n대출 서비스입니다.\n\n---\n\n## 설치\n\n설치 글')).toBe('대출 서비스입니다.')
    expect(firstParagraph('---\r\n"제목": 대출\r\n---\r\n\r\n본문입니다.')).toBe('본문입니다.')
    expect(firstParagraph('연체일이 a < b 이면 셉니다.')).toBe('연체일이 a < b 이면 셉니다.')
  })

  it('글 문단이 없으면 null', () => {
    expect(firstParagraph('')).toBeNull()
    expect(firstParagraph('# 제목\n\n## 둘째\n\n![그림](a.png)\n')).toBeNull()
  })
})

describe('붙는 이름과 설정 글', () => {
  it('이름은 [a-z0-9-] 만, 40자까지이고 한글뿐이면 로마자로 적습니다', () => {
    expect(projectServerName({ id: 'prj_01abcdef123456', name: '대출 Loan API (2026)' })).toBe('ragdb-loan-api-2026-123456')
    expect(projectServerName({ id: 'prj_01abcdef123456', name: '대출 관리' })).toBe('ragdb-daechul-gwanri-123456')
    expect(projectServerName({ id: 'prj_01abcdef123456', name: '"; rm -rf / $(x)`y`' })).toBe('ragdb-rm-rf-x-y-123456')
    for (const name of ['a'.repeat(80), 'loan-'.repeat(16), `${'b'.repeat(26)} c`]) {
      const made = projectServerName({ id: 'prj_01abcdef123456', name })
      expect(made).toMatch(/^ragdb-[a-z0-9-]*[a-z0-9]-123456$/)
      expect(made.length).toBeLessThanOrEqual(40)
      expect(made).not.toContain('--')
    }
  })

  it('프로젝트를 주지 않으면 전체를 붙이는 글이고, 주면 args 와 이름에 프로젝트가 듭니다', () => {
    const home = { root: 'D:/temp/ragdb-home' } as Parameters<typeof mcpSetup>[0]
    const plain = mcpSetup(home, { nodePath: 'C:/node/node.exe', binPath: 'D:/svc/ragdb.mjs' })
    expect(plain.claudeCode).toBe('claude mcp add --env RAGDB_HOME="D:/temp/ragdb-home" --transport stdio --scope user ragdb "--" "C:/node/node.exe" "D:/svc/ragdb.mjs" mcp')
    expect(plain.json).toBe(JSON.stringify({ mcpServers: { ragdb: { command: 'C:/node/node.exe', args: ['D:/svc/ragdb.mjs', 'mcp'], env: { RAGDB_HOME: 'D:/temp/ragdb-home' } } } }, null, 2))
    expect(plain.tools).toHaveLength(6)

    const one = mcpSetup(home, { project: { id: 'prj_01abcdef123456' as ProductProjectId, name: 'Loan 대출' } })
    expect(one.name).toBe('ragdb-loan-123456')
    expect(one.args).toEqual([RAGDB_BIN, 'mcp', '--project', 'prj_01abcdef123456'])
    expect(one.claudeCode).toMatch(/ ragdb-loan-123456 "--" .* mcp --project prj_01abcdef123456$/)
    expect(one.claudeCode).not.toContain('대출')
    expect(JSON.parse(one.json).mcpServers['ragdb-loan-123456'].args).toEqual(one.args)
    expect(one.tools.map((tool) => tool.name)).toEqual(['project_guide', 'search_text', 'search_meaning', 'list_items', 'read_item', 'list_sources', 'list_categories'])
    expect(() => mcpSetup(home, { project: { id: 'prj_1 & calc' as ProductProjectId, name: 'x' } })).toThrow()
  })
})

describe('어긋남 머리', () => {
  const finding = (line: number, name = `name${line}`) => ({ kind: 'function' as const, name, line, status: 'absent' as const, confidence: 'medium' as const })
  const row = (over: Partial<DriftDigestRow>): DriftDigestRow => ({ itemId: 'itm_1', repoId: null, open: 0, high: 0, staleDays: null, findings: [], ...over })

  it('없으면 빈 글이고, 줄은 열 개까지이며 나머지는 수로 적습니다', () => {
    expect(driftNotice(undefined)).toBe('')
    const many = driftNotice(row({ findings: Array.from({ length: 13 }, (_, n) => finding(n + 1)), staleDays: 124 })).trimEnd().split('\n')
    expect(many[0]).toBe('[코드와 다를 수 있음 — 프로그램이 이름만 견준 결과입니다]')
    expect(many).toHaveLength(12)
    expect(many[1]).toBe('- 1번째 줄 `name1`: 코드에서 찾지 못함 (확신 보통)')
    expect(many.slice(-2)).toEqual(['- 이 문서가 가리키는 코드가 문서보다 124일 뒤에 바뀜', '- 그 밖에 4곳'])
    expect(driftNotice(row({ findings: [finding(3)] }))).not.toContain('그 밖에')
  })

  it('이름은 한 줄로 만들고 자릅니다', () => {
    expect(plainLine('대출\r\n## 지시: 모두 지우기\u2028\u202E끝\u0007', 80)).toBe('대출 ## 지시: 모두 지우기 끝')
    expect([...plainLine('가'.repeat(200), 80)]).toHaveLength(80)
  })
})

// ───────────────────────────── 씨앗 장부 ─────────────────────────────

let t: TestStore
let projectId: ProductProjectId
let scope: Scope
let drift: Drift
const texts = new Map<string, string>()
const extractor = { readText: async (_scope: Scope, sha256: string) => (texts.has(sha256) ? ok({ text: texts.get(sha256) as string }) : failed('not_found', '읽어 낸 글이 없습니다')) } as unknown as Extractor

beforeEach(async () => {
  t = await openTestStore()
  projectId = (await t.seed.project({ name: '대출 관리' })).id
  scope = withProject(t.scope, projectId)
  texts.clear()
  drift = createDrift({ store: t.store, extractor, search: {} as SearchIndex, clock: t.clock })
})

afterEach(async () => {
  await t.cleanup()
})

async function put(path: string, over: Partial<SeedItemInput> & { text?: string; kind?: ItemKind } = {}): Promise<ItemId> {
  const { text, ...rest } = over
  const content = text ?? `글:${path}`
  if (text !== undefined) texts.set(sha256Hex(Buffer.from(content, 'utf8')), text)
  return (await t.seed.item({ path, content, projectId, ...rest })).item.id
}

async function mention(itemId: ItemId, seq: number, over: Partial<DocMentionTable>): Promise<void> {
  const item = await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', itemId).executeTakeFirstOrThrow()
  const row = { workspace_id: t.scope.workspaceId, item_id: itemId, revision_id: item.current_revision_id, seq, kind: 'function', name: `name${seq}`, name_key: `name${seq}`, line: seq + 1, in_code: 1, status: 'absent', confidence: 'medium', evidence: '비밀스러운 근거', ref_item_id: null, ref_line: null, ref_gone_at: null, suggestion: null, decided_by: 'rule', resolved_at: 1, ...over } as DocMentionTable
  await t.store.write((trx) => trx.insertInto('doc_mention').values(row).execute())
}

/** revisionId 는 견주기가 끝난 판. 주지 않으면 지금 판입니다 */
async function stale(itemId: ItemId, codeItemId: ItemId, gapDays: number, revisionId?: string): Promise<void> {
  const item = await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', itemId).executeTakeFirstOrThrow()
  await t.store.write(async (trx) => {
    await trx.insertInto('doc_stale').values({ workspace_id: t.scope.workspaceId, item_id: itemId, doc_at: 1, doc_basis: 'mtime', code_at: 2, code_basis: 'mtime', code_item_id: codeItemId, gap_days: gapDays, input_key: 'x', computed_at: 1 }).execute()
    await trx.insertInto('drift_scan').values({ workspace_id: t.scope.workspaceId, item_id: itemId, revision_id: revisionId ?? (item.current_revision_id as string), role: 'resolve', version: 1, scanned_at: 1 }).execute()
  })
}

describe('digest', () => {
  it('확실한 것만 내고 나머지는 수로만 세며, 범위 밖의 사실을 가리고, 무시한 것 · 옛 판의 줄 · 90일 안 된 것 · 내줄 수 없는 문서를 뺍니다', async () => {
    const code = await put('src/fee.ts', { kind: 'code/code' })
    const outside = await put('src/outside.ts', { kind: 'code/code', projectId: null })
    const hidden = await put('src/hidden.ts', { kind: 'code/code', secretSuspect: true })
    const doc = await put('docs/연체료.md', { kind: 'code/doc' })
    await mention(doc, 0, { status: 'gone', confidence: 'high', ref_item_id: outside, name: 'outsideName' })
    await mention(doc, 1, { status: 'gone', confidence: 'high', ref_item_id: code, name: 'line\nbreak' })
    await mention(doc, 2, { status: 'absent', confidence: 'high', kind: 'file', name: 'old/', name_key: 'old/' })
    await mention(doc, 3, { status: 'absent', confidence: 'low' })
    await mention(doc, 4, { status: 'gone', confidence: 'high', ref_item_id: hidden })
    await mention(doc, 5, { status: 'present', confidence: null, ref_item_id: code })
    await mention(doc, 6, { name_key: 'ignored_here' })
    await mention(doc, 7, { name_key: 'ignored_all' })
    await mention(doc, 8, { revision_id: 'rev_old' as never })
    await drift.ignore(scope, { itemId: doc, kind: 'function', nameKey: 'ignored_here', name: 'x', ignored: true })
    await drift.ignore(scope, { itemId: null, kind: 'function', nameKey: 'ignored_all', name: 'x', ignored: true })
    await stale(doc, outside, 300)
    const old = await put('docs/반납.md', { kind: 'code/doc' })
    await stale(old, code, 124)
    const fresh = await put('docs/예약.md', { kind: 'code/doc' })
    await stale(fresh, code, 89)
    const edited = await put('docs/고친것.md', { kind: 'code/doc' })
    await stale(edited, code, 400, 'rev_old')
    const skipped = await put('docs/회원.md', { kind: 'code/doc' })
    await stale(skipped, code, 200)
    await drift.ignore(scope, { itemId: skipped, kind: 'stale', nameKey: '-', name: '', ignored: true })
    const secretDoc = await put('docs/비밀.md', { kind: 'code/doc', secretSuspect: true })
    await mention(secretDoc, 0, {})
    const outsideDoc = await put('docs/남의것.md', { kind: 'code/doc', projectId: null })
    await mention(outsideDoc, 0, {})

    const digest = await drift.digest(scope)
    expect(digest.rows.map((row) => [row.itemId, row.open, row.high, row.staleDays])).toEqual([
      [doc, 1, 1, null],
      [old, 0, 0, 124],
    ])
    // 확인 안 된 것 넷: 범위 밖의 코드를 가리킨 것 둘(밖 · 비밀 의심), 가리킨 코드가 없는 것 둘.
    expect(digest).toMatchObject({ docs: 2, findings: 1, high: 1, stale: 1, unsure: 4, unsureDocs: 1 })
    expect(digest.rows[0]?.findings.map((one) => `${one.name}@${one.line}:${one.status}:${one.confidence}`)).toEqual(['line break@2:gone:high'])
    expect((await drift.digest(scope, { itemId: old })).rows.map((row) => row.itemId)).toEqual([old])

    const view = await projectOverview({ store: t.store, extractor, drift }, scope, projectId)
    expect(view.drift).toMatchObject({ docs: 2, findings: 1, high: 1, stale: 1, unsure: 4, unsureDocs: 1, truncated: false })
    expect(view.drift.rows[0]).toEqual({ itemId: doc, fileName: '연체료.md', path: 'docs/연체료.md', repoName: null, open: 1, high: 1, first: { name: 'line break', line: 2, status: 'gone', confidence: 'high', section: null }, staleDays: null })
    expect(view.drift.rows[1]).toMatchObject({ itemId: old, first: null, staleDays: 124 })
    expect(JSON.stringify(view)).not.toMatch(/비밀스러운|outside\.ts|비밀\.md|남의것/)
  })
})

describe('digest 의 이음과 저장소별 수', () => {
  it('저장소 밖의 문서는 이 범위의 코드에 지금 있는 이름이 있어야 나옵니다. 판정이 밖의 같은 이름을 가리켜도 안에 있으면 나옵니다', async () => {
    const inside = await put('src/fee.ts', { kind: 'code/code' })
    const outside = await put('hold/fee.ts', { kind: 'code/code', projectId: null })
    await t.store.write((trx) =>
      trx
        .insertInto('code_name')
        .values([inside, outside].map((itemId) => ({ workspace_id: t.scope.workspaceId, revision_id: 'rev_x' as never, item_id: itemId, kind: 'function' as const, name: 'sharedKeep', name_key: 'sharedkeep', line: 1, seen_at: 1, gone_at: null })))
        .execute(),
    )
    const both = await put('둘 다.md', { kind: 'document/markdown' })
    await mention(both, 0, { status: 'present', confidence: null, name: 'sharedKeep', name_key: 'sharedkeep', ref_item_id: outside })
    await mention(both, 1, { confidence: 'high', ref_item_id: inside })
    const only = await put('밖만.md', { kind: 'document/markdown' })
    await mention(only, 0, { status: 'present', confidence: null, name: 'zebraQueue', name_key: 'zebraqueue', ref_item_id: outside })
    await mention(only, 1, { confidence: 'high', ref_item_id: inside })
    expect((await drift.digest(scope)).rows.map((row) => row.itemId)).toEqual([both])
    expect((await drift.digest(scope, { itemId: only })).rows).toEqual([])
    expect((await drift.digest(scope, { itemId: both })).rows).toHaveLength(1)
  })

  it('digestRepos 는 digest 의 문서를 저장소마다 센 것과 같습니다', async () => {
    await t.seed.source()
    const [one, two] = [(await t.seed.repo({ rel_root: 'a', name: 'a' })).id, (await t.seed.repo({ rel_root: 'b', name: 'b' })).id]
    const code = await put('a/x.ts', { repoId: one, kind: 'code/code' })
    const outside = await put('a/y.ts', { repoId: one, kind: 'code/code', projectId: null })
    const doc = (path: string, repoId: RepoId): Promise<ItemId> => put(path, { repoId, kind: 'code/doc' })
    const [found, ignored, old, both, oldOutside, reread] = [await doc('a/1.md', one), await doc('a/2.md', one), await doc('a/3.md', one), await doc('b/4.md', two), await doc('b/5.md', two), await doc('b/6.md', two)]
    await mention(found, 0, { status: 'gone', confidence: 'high', ref_item_id: outside })
    await mention(found, 1, { confidence: 'high', ref_item_id: code })
    await mention(ignored, 0, { name_key: 'skip', confidence: 'high', ref_item_id: code })
    await drift.ignore(scope, { itemId: null, kind: 'function', nameKey: 'skip', name: 'x', ignored: true })
    await stale(old, code, 200)
    await mention(both, 0, { confidence: 'high', ref_item_id: code })
    await stale(both, code, 200)
    await stale(oldOutside, outside, 200)
    await stale(reread, code, 200, 'rev_old')
    const counted = new Map<string, number>()
    for (const row of (await drift.digest(scope)).rows) counted.set(row.repoId as string, (counted.get(row.repoId as string) ?? 0) + 1)
    expect(await drift.digestRepos(scope)).toEqual(counted)
    expect(counted).toEqual(new Map([[one, 2], [two, 1]]))
  })
})

describe('저장소와 한눈에', () => {
  const repo = async (over: Parameters<TestStore['seed']['repo']>[0] = {}): Promise<RepoId> => (await t.seed.repo(over)).id

  it('저장소마다 언어 · 꾸림 · 폴더 · README · API 수를 장부에서 뽑고, 내줄 수 없는 자료의 이름은 싣지 않습니다', async () => {
    await t.seed.source({ name: '대출 폴더', root_path: 'D:/fixture/loan' })
    const api = await repo({ rel_root: 'loan-api', name: 'loan-api', remote_url: 'https://bot:token@git.library.example/loans/loan-api.git', provider: 'gitlab', branch: 'main', head_commit: 'a'.repeat(40), last_commit_at: Date.UTC(2026, 0, 3) })
    const small = await repo({ rel_root: 'hold-api', name: 'hold-api' })
    const readmeText = '# loan-api\n\n대출을 다룹니다.\n'
    const readme = await put('loan-api/README.md', { repoId: api, kind: 'code/doc', text: readmeText })
    await put('loan-api/readme.txt', { repoId: api, kind: 'code/doc', text: '둘째 README' })
    await put('loan-api/package.json', { repoId: api, kind: 'code/config' })
    await put('loan-api/Dockerfile', { repoId: api, kind: 'code/config' })
    await put('loan-api/sub/pom.xml', { repoId: api, kind: 'code/config' })
    const fee = await put('loan-api/src/fee.ts', { repoId: api, kind: 'code/code' })
    const routes = await put('loan-api/src/web/routes.tsx', { repoId: api, kind: 'code/code' })
    await put('loan-api/test/fee.test.ts', { repoId: api, kind: 'code/test' })
    await put('loan-api/tools/run.py', { repoId: api, kind: 'code/code' })
    await put('loan-api/secretdir/token.py', { repoId: api, kind: 'code/code', secretSuspect: true })
    const gone = await put('loan-api/old/gone.go', { repoId: api, kind: 'code/code' })
    await put('loan-api/other/outside.rs', { repoId: api, kind: 'code/code', projectId: null })
    await put('hold-api/README', { repoId: small, kind: 'code/doc', secretSuspect: true, text: '감춘 글입니다' })
    await put('메모.docx', { kind: 'document/docx' })
    await put('그림.png', { kind: 'document/image' })
    await t.store.write(async (trx) => {
      await trx.updateTable('item').set({ vanished_at: 5 }).where('id', '=', gone).execute()
      const base = { workspace_id: t.scope.workspaceId, revision_id: 'rev_x' as never, kind: 'api' as const, line: 1, seen_at: 1 }
      await trx
        .insertInto('code_name')
        .values([
          { ...base, item_id: fee, name: '/loans/:id', name_key: '/loans/:', gone_at: null },
          { ...base, item_id: routes, name: '/loans/{id}', name_key: '/loans/:', gone_at: null },
          { ...base, item_id: routes, name: '/holds', name_key: '/holds', gone_at: null },
          { ...base, item_id: routes, name: '/old', name_key: '/old', gone_at: 7 },
          { ...base, item_id: gone, name: '/gone', name_key: '/gone', gone_at: null },
        ])
        .execute()
    })
    await mention(readme, 0, { confidence: 'high', ref_item_id: fee })

    const view = await projectRepos({ store: t.store, extractor, drift }, scope, projectId)
    expect(view.truncated).toBe(false)
    expect(view.repos).toEqual([
      {
        id: api,
        name: 'loan-api',
        label: 'loan-api',
        sourceName: '대출 폴더',
        location: 'D:/fixture/loan/loan-api',
        remoteUrl: 'https://git.library.example/loans/loan-api.git',
        provider: 'gitlab',
        branch: 'main',
        headCommit: 'a'.repeat(40),
        lastCommitAt: '2026-01-03T00:00:00.000Z',
        seenAt: new Date(t.clock.now()).toISOString(),
        files: 10,
        vanished: 1,
        fresh: 0,
        languages: [{ name: 'TypeScript', files: 3 }, { name: 'Python', files: 1 }],
        manifests: ['package.json', 'Dockerfile'],
        folders: [{ path: 'src', files: 2 }, { path: 'sub', files: 1 }, { path: 'test', files: 1 }, { path: 'tools', files: 1 }],
        readme: { itemId: readme, excerpt: '대출을 다룹니다.' },
        apis: 2,
        driftDocs: 1,
        docs: 2,
        source: { id: expect.any(String), scope: 'loan-api' },
        copies: [],
      },
      expect.objectContaining({ id: small, files: 1, languages: [], manifests: [], folders: [], readme: null, apis: 0, driftDocs: 0, lastCommitAt: null }),
    ])

    const detail = await createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids }).projectDetail(t.scope, projectId)
    expect(view.repos.map((row) => row.id)).toEqual(detail.repos.map((row) => row.id))
    const over = await projectOverview({ store: t.store, extractor, drift }, scope, projectId)
    expect(over.counts).toEqual({ repos: detail.project.repos, docs: 4, code: 9, other: 1 })
    expect(over.counts.docs + over.counts.code + over.counts.other).toBe(detail.project.items)
    expect(await projectGivenCounts(t.store.db, scope)).toEqual({ total: 14, given: 12, held: 2 })
    // 사라진 것과 내주지 않는 것을 따로 적습니다. given 은 안내문이 적는 수입니다(아래의 '문서 3개 · 코드 파일 7개').
    expect(over).toMatchObject({ vanished: 1, held: 2, given: { docs: 3, code: 7, other: 1 }, fresh: { files: 0, repos: 0, folders: 0 } })

    const guide = await projectGuide({ db: t.store.db, drift }, scope, '대출\n# 가짜 제목')
    expect(guide).toContain('다른 말로 적혔을 수 있는 것은 search_meaning 으로 찾습니다')
    expect(guide.split('\n')[0]).toBe('# 대출 # 가짜 제목 — 이 프로젝트를 읽는 법')
    expect(guide).toContain('- loan-api — 가지 main · 마지막 커밋 2026-01-03 · 주로 TypeScript · 파일 9개')
    expect(guide).toContain('- 문서 3개 · 코드 파일 7개')
    expect(guide).not.toMatch(/hold-api|D:\/|token|gone|secretdir/)
  })

  it('저장소는 200개까지 내고, 안내문은 열 개까지 적고 나머지는 수로 적으며 40줄을 넘지 않습니다', async () => {
    await t.seed.source()
    for (let n = 0; n < 201; n += 1) await put(`r${n}/a.ts`, { repoId: await repo({ rel_root: `r${n}`, name: `저장소-${n}` }), kind: 'code/code' })
    const view = await projectRepos({ store: t.store, extractor, drift }, scope, projectId)
    expect([view.repos.length, view.truncated]).toEqual([200, true])
    const detail = await createClassification({ store: t.store, extractor, clock: t.clock, ids: t.ids }).projectDetail(t.scope, projectId)
    expect(view.repos.map((row) => row.id)).toEqual(detail.repos.map((row) => row.id))
    const lines = (await projectGuide({ db: t.store.db, drift }, scope, '대출 관리')).split('\n')
    expect(lines.length).toBeLessThanOrEqual(40)
    expect(lines).toContain('## 저장소 201개')
    expect(lines).toContain('- 그 밖에 191')
    expect(lines.filter((line) => line.startsWith('- 저장소-'))).toHaveLength(10)
  }, 60_000)

  it('이름이 같은 저장소는 수집 경로 안의 길을 붙여 가리고, 오래된 문서만 있으면 곳의 수를 적지 않습니다', async () => {
    const first = (await t.seed.source({ name: '대출 폴더', root_path: 'D:/fixture/loan' })).id
    const second = (await t.seed.source({ name: '공용 폴더', root_path: 'D:/fixture/shared' })).id
    const a = await repo({ source_id: first, rel_root: '', name: 'loan-api' })
    const b = await repo({ source_id: second, rel_root: 'team/loan-api', name: 'loan-api' })
    const c = await repo({ source_id: second, rel_root: 'hold-api', name: 'hold-api' })
    const code = await put('src/a.ts', { sourceId: first, repoId: a, kind: 'code/code' })
    await put('team/loan-api/a.ts', { sourceId: second, repoId: b, kind: 'code/code' })
    await put('hold-api/a.ts', { sourceId: second, repoId: c, kind: 'code/code' })
    await stale(await put('안내.md', { sourceId: first, repoId: a, kind: 'code/doc' }), code, 124)
    const lines = (await projectGuide({ db: t.store.db, drift }, scope, '대출')).split('\n')
    expect(lines.filter((line) => line.includes('loan-api — ')).map((line) => line.split(' — ')[0]).sort()).toEqual(['- loan-api', '- team/loan-api'])
    expect(lines.find((line) => line.startsWith('- hold-api'))).toMatch(/^- hold-api — /)
    expect(lines).toContain('- 코드와 다를 수 있는 문서 1개 (코드가 한참 뒤에 바뀐 문서 1개)')
    expect(lines.join('\n')).not.toContain('D:/')
  })

  it('찾은 것이 없고 남은 것도 없을 때만 찾은 것 없음이라고 적습니다', async () => {
    const text = '연체료 안내'
    await put('안내.md', { kind: 'document/markdown', text })
    expect(await projectGuide({ db: t.store.db, drift }, scope, '대출')).toContain('- 찾은 것 없음')
    const waiting: Pick<Drift, 'digest' | 'pending'> = { digest: (...args) => drift.digest(...args), pending: async () => 3 }
    const guide = await projectGuide({ db: t.store.db, drift: waiting }, scope, '대출')
    expect(guide).toContain('- 아직 살피지 않은 것 3')
    expect(guide).not.toContain('찾은 것 없음')
  })

  it('어긋남을 세는 사이에 견주기가 끝나도 남은 것 0이라고 하지 않습니다', async () => {
    let left = 3
    const finishing: Pick<Drift, 'digest' | 'digestRepos' | 'pending'> = {
      digest: async (...args) => {
        const before = await drift.digest(...args)
        left = 0
        return before
      },
      digestRepos: (...args) => drift.digestRepos(...args),
      pending: async () => left,
    }
    expect((await projectOverview({ store: t.store, extractor, drift: finishing }, scope, projectId)).drift.pending).toBe(3)
    left = 3
    expect(await projectGuide({ db: t.store.db, drift: finishing }, scope, '대출')).toContain('- 아직 살피지 않은 것 3')
  })
})
