/**
 * 저장소 다루기와 넓힌 형식 — 실제 장부와 실제 일꾼으로 한 번 돌려 봅니다(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 코드로 만든 가상의 파일입니다(zip · 옛 한글 · 바로가기 · HTML · CSV · git 저장소).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1, views } from '@ragdb/contract'
import { buildHwp, createGitRepoFixture, createTempDir, createTempHome, GIT_FIXTURE_BRANCH, GIT_FIXTURE_REMOTE_CLEAN, hasGit, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from './app.ts'
import { assembleServices, type Services } from './main.ts'

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-formats-')
  docs = createTempDir('ragdb-formats-docs-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  docs.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body: unknown, status: number): Promise<T> {
  const response = await (app as FastifyInstance).inject({
    method,
    url,
    ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}),
  })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}
const get = <T>(url: string, status = 200): Promise<T> => call<T>('GET', url, undefined, status)
const post = <T>(url: string, body: unknown = {}, status = 200): Promise<T> => call<T>('POST', url, body, status)

async function receive(sourceId: string): Promise<string> {
  const started = await post<v1.ReceiveSourceResponse>(`/api/v1/sources/${sourceId}/receive`)
  for (const begun = Date.now(); ; ) {
    const status = await get<v1.StatusResponse>('/api/v1/status')
    if (status.batches.length === 0) return started.batchId
    if (Date.now() - begun > 60_000) throw new Error(`묶음이 끝나지 않았습니다: ${JSON.stringify(status.batches)}`)
    await sleep(40)
  }
}

async function hits(q: string): Promise<string[]> {
  const found = await get<v1.SearchResponse>(`/api/v1/search?q=${encodeURIComponent(q)}`)
  return found.rows.map((row) => row.path).sort()
}

const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'))

async function itemsByPath(): Promise<Map<string, { id: string; key_kind: string; vanished_at: number | null }>> {
  const rows = await (services as Services).store.db.selectFrom('item').select(['id', 'display_path', 'key_kind', 'vanished_at']).execute()
  return new Map(rows.map((row) => [row.display_path, { id: row.id, key_kind: row.key_kind, vanished_at: row.vanished_at === null ? null : Number(row.vanished_at) }]))
}

async function entriesOf(batchId: string): Promise<Array<[string, string, string | null]>> {
  const rows = await (services as Services).store.db.selectFrom('batch_entry').select(['rel_path', 'outcome', 'reason']).where('batch_id', '=', batchId as never).orderBy('seq').execute()
  return rows.map((row) => [row.rel_path, row.outcome, row.reason])
}

describe('압축 파일 · 옛 한글 · 바로가기 · HTML', () => {
  it('zip 안의 파일이 자료가 되고, 밖을 가리키는 경로·비밀 값 파일·한도를 넘는 것은 받지 않습니다. 다시 받아도 늘지 않고, zip 에서 빠진 파일은 사라짐이 됩니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const inner = zipSync({ '깊은 글.txt': utf8('겹쳐 든 압축 파일 안의 서고 점검표입니다.\n') })
    const zipPath = join(docs.path, '2025 자료.zip')
    writeFileSync(
      zipPath,
      zipSync({
        '2025/대출 통계.txt': utf8('2025년 무인반납함 이용 건수는 1204건입니다.\n'),
        '2025/회원 안내.md': utf8('# 회원 안내\n\n회원증 재발급은 안내 데스크에서 합니다.\n'),
        '설정/.env': utf8('LIBRARY_API_KEY=EXAMPLE\n'),
        '../밖으로.txt': utf8('밖을 가리키는 경로\n'),
        '빈 파일.txt': new Uint8Array(0),
        '안쪽.zip': inner,
      }),
    )
    writeFileSync(join(docs.path, '옛 대출 규정.hwp'), buildHwp(['도서관 대출 규정', '제3조 장기연체자는 대출이 정지됩니다.']))
    writeFileSync(join(docs.path, '암호 문서.hwp'), buildHwp(['보이면 안 되는 글'], { password: true }))
    writeFileSync(join(docs.path, '규정 원문.url'), '[InternetShortcut]\r\nURL=https://docs.library.example/rules/loan\r\n')
    writeFileSync(join(docs.path, '안내.html'), '<html><head><title>휴관 안내</title><script>var hidden = "스크립트글"</script></head><body><p>매주 월요일은 <b>정기휴관일</b>입니다.</p></body></html>')
    writeFileSync(join(docs.path, '좌석.csv'), '구역,좌석수\n노트북열람실,48\n')

    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    const first = await receive(source.sourceId)

    const items = await itemsByPath()
    expect([...items.keys()].sort()).toEqual(
      ['2025 자료.zip', '2025 자료.zip!/2025/대출 통계.txt', '2025 자료.zip!/2025/회원 안내.md', '2025 자료.zip!/안쪽.zip', '2025 자료.zip!/안쪽.zip!/깊은 글.txt', '규정 원문.url', '안내.html', '암호 문서.hwp', '옛 대출 규정.hwp', '좌석.csv'].sort(),
    )
    expect(items.get('2025 자료.zip!/2025/대출 통계.txt')?.key_kind).toBe('archive')

    // 영수증의 줄: 꺼낸 파일마다 한 줄, 받지 않은 것에는 까닭
    const lines = new Map((await entriesOf(first)).map(([path, outcome, reason]) => [path, `${outcome}${reason === null ? '' : `:${reason}`}`]))
    expect(lines.get('2025 자료.zip!/2025/대출 통계.txt')).toBe('received')
    expect(lines.get('2025 자료.zip!/설정/.env')).toBe('excluded:secret-file')
    expect(lines.get('2025 자료.zip!/빈 파일.txt')).toBe('excluded:empty-file')
    expect(lines.get('2025 자료.zip!/(밖을 가리키는 경로 1개)')).toBe('not_received:archive-unsafe-path')
    expect([...lines.keys()].some((path) => path.includes('밖으로'))).toBe(false)

    // 찾기: zip 안의 글, 겹친 zip 안의 글, 옛 한글, HTML(글만), CSV
    expect(await hits('무인반납함')).toEqual(['2025 자료.zip!/2025/대출 통계.txt'])
    expect(await hits('재발급')).toEqual(['2025 자료.zip!/2025/회원 안내.md'])
    expect(await hits('점검표')).toEqual(['2025 자료.zip!/안쪽.zip!/깊은 글.txt'])
    expect(await hits('장기연체자')).toEqual(['옛 대출 규정.hwp'])
    expect(await hits('정기휴관일')).toEqual(['안내.html'])
    expect(await hits('스크립트글')).toEqual([])
    expect(await hits('노트북열람실')).toEqual(['좌석.csv'])
    expect(await hits('보이면')).toEqual([])

    // 암호가 걸린 한글 문서는 읽기 실패(암호)로 적힙니다.
    const db = services.store.db
    const locked = await db.selectFrom('item as i').innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').innerJoin('derivation as d', 'd.input_key', 'r.sha256').select(['d.status', 'd.failure_reason']).where('i.display_path', '=', '암호 문서.hwp').where('d.kind', '=', 'text').executeTakeFirstOrThrow()
    expect(locked.status).toBe('failed')
    expect(locked.failure_reason).toBe('password')

    // 딸린 것: 바로가기의 주소, 압축 파일의 안팎
    const shortcut = await get<v1.ItemExtrasResponse>(`/api/v1/items/${items.get('규정 원문.url')?.id}/extras`)
    expect(shortcut.shortcut).toEqual({ url: 'https://docs.library.example/rules/loan' })
    expect(shortcut.history).toBeNull()
    const zip = await get<v1.ItemExtrasResponse>(`/api/v1/items/${items.get('2025 자료.zip')?.id}/extras`)
    expect(zip.archiveMembers?.rows.map((row) => row.innerPath)).toEqual(['2025/대출 통계.txt', '2025/회원 안내.md', '안쪽.zip'])
    const member = await get<v1.ItemExtrasResponse>(`/api/v1/items/${items.get('2025 자료.zip!/2025/대출 통계.txt')?.id}/extras`)
    expect(member.archiveParent).toEqual({ itemId: items.get('2025 자료.zip')?.id, path: '2025 자료.zip', innerPath: '2025/대출 통계.txt' })
    await get(`/api/v1/items/itm_none/extras`, 404)

    // 자료 상세(화면이 부르는 요청)도 꺼낸 자료에 답합니다.
    const detail = await get<views.ItemDetail>(`/api/items/${items.get('2025 자료.zip!/2025/대출 통계.txt')?.id}`)
    expect(JSON.stringify(detail)).toContain('대출 통계.txt')

    // 다시 받기: 자료가 늘지 않고 꺼낸 파일은 '이미 있음'
    const second = await receive(source.sourceId)
    expect((await itemsByPath()).size).toBe(items.size)
    const again = new Map((await entriesOf(second)).map(([path, outcome]) => [path, outcome]))
    expect(again.get('2025 자료.zip!/2025/대출 통계.txt')).toBe('already_had')
    expect(again.get('2025 자료.zip!/안쪽.zip!/깊은 글.txt')).toBe('already_had')

    // zip 의 내용이 바뀜: 파일 하나가 빠지고 하나가 바뀜 → 빠진 것(과 그 안에서 꺼낸 것)은 사라짐, 바뀐 것은 새 판
    writeFileSync(zipPath, zipSync({ '2025/대출 통계.txt': utf8('2025년 무인반납함 이용 건수는 1350건으로 고쳤습니다.\n') }))
    await receive(source.sourceId)
    const after = await itemsByPath()
    expect(after.get('2025 자료.zip!/2025/대출 통계.txt')?.vanished_at).toBeNull()
    expect(after.get('2025 자료.zip!/2025/회원 안내.md')?.vanished_at).not.toBeNull()
    expect(after.get('2025 자료.zip!/안쪽.zip')?.vanished_at).not.toBeNull()
    expect(after.get('2025 자료.zip!/안쪽.zip!/깊은 글.txt')?.vanished_at).not.toBeNull()
    expect(await hits('1350건으로')).toEqual(['2025 자료.zip!/2025/대출 통계.txt'])
    const revisions = await db.selectFrom('item_revision').select('id').where('item_id', '=', after.get('2025 자료.zip!/2025/대출 통계.txt')?.id as never).execute()
    expect(revisions.length).toBe(2)
  })
  it('수집 경로를 자료와 함께 뗀 뒤 다시 받으면 zip 에서 꺼낸 자료도 돌아옵니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    writeFileSync(join(docs.path, '자료.zip'), zipSync({ '안/회원 안내.txt': utf8('회원증 재발급은 안내 데스크에서 합니다.\n') }))
    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    await receive(source.sourceId)
    expect(await hits('재발급')).toEqual(['자료.zip!/안/회원 안내.txt'])

    await post(`/api/v1/sources/${source.sourceId}/detach`, { items: 'remove' })
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(0)

    const again = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    await receive(again.sourceId)
    expect((await get<views.ItemListResponse>('/api/items')).total).toBe(2)
    expect(await hits('재발급')).toEqual(['자료.zip!/안/회원 안내.txt'])
  })
})

describe('파일 하나만 넣기', () => {
  it('폴더가 아니라 그 파일 하나가 수집 경로가 되고, 다시 받아도 옆의 파일을 받지 않습니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    writeFileSync(join(docs.path, '반납 절차.md'), '# 반납 절차\n\n무인반납함은 24시간 엽니다.\n')
    writeFileSync(join(docs.path, '옆 파일.md'), '# 옆 파일\n\n받으면 안 되는 서가배치도.\n')
    const filePath = join(docs.path, '반납 절차.md')

    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: filePath })
    expect([source.created, source.name, source.scope]).toEqual([true, '반납 절차.md', '반납 절차.md'])
    const preview = await post<v1.PreviewSourceResponse>(`/api/v1/sources/${source.sourceId}/preview`, {})
    expect(preview.total.count).toBe(1)
    // 범위를 주지 않고 받아도 그 파일만 받습니다.
    await receive(source.sourceId)
    expect([...(await itemsByPath()).keys()]).toEqual(['반납 절차.md'])
    expect(await hits('서가배치도')).toEqual([])

    const list = await get<views.SourceList>('/api/sources')
    expect(list.sources.map((row) => [row.name, row.location])).toEqual([['반납 절차.md', filePath.replace(/\\/g, '/')]])

    // 같은 파일을 다시 넣으면 같은 수집 경로, 그 폴더를 넣으면 다른 수집 경로
    const again = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: filePath })
    expect([again.created, again.sourceId]).toEqual([false, source.sourceId])
    const folder = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    expect(folder.created).toBe(true)
    expect(folder.sourceId).not.toBe(source.sourceId)
    // 폴더가 수집 경로가 된 뒤에 그 안의 다른 파일을 넣으면 폴더 수집 경로 + 범위
    const other = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: join(docs.path, '옆 파일.md') })
    expect([other.created, other.sourceId, other.scope]).toEqual([false, folder.sourceId, '옆 파일.md'])
  })
})

describe.skipIf(!hasGit())('저장소', () => {
  it('찾은 저장소의 이름·원격 주소(토큰 없이)·가지·마지막 커밋·파일 수를 보여 주고, 파일의 최근 커밋을 읽기 명령으로만 읽습니다', async () => {
    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    mkdirSync(join(docs.path, '작업'), { recursive: true })
    const repo = createGitRepoFixture({ dir: join(docs.path, '작업') })

    const source = await post<v1.CreateSourceResponse>('/api/v1/sources', { path: docs.path })
    await receive(source.sourceId)

    const { repos } = await get<v1.RepoListResponse>('/api/v1/repos')
    expect(repos.length).toBe(1)
    const row = repos[0] as v1.RepoRow
    expect([row.name, row.remoteUrl, row.branch, row.headCommit, row.sourceId]).toEqual(['library-loans', GIT_FIXTURE_REMOTE_CLEAN, GIT_FIXTURE_BRANCH, repo.head, source.sourceId])
    expect(JSON.stringify(repos)).not.toContain('EXAMPLEtoken')
    expect(row.lastCommitAt).toBe('2026-01-05T00:00:00.000Z')
    expect(row.fileCount).toBeGreaterThan(0)
    expect(row.location.endsWith('/작업/library-loans')).toBe(true)

    const tracked = repo.trackedPaths[0] as string
    const item = (await itemsByPath()).get(`작업/library-loans/${tracked}`)
    expect(item).toBeDefined()
    const extras = await get<v1.ItemExtrasResponse>(`/api/v1/items/${item?.id}/extras`)
    expect(extras.history?.repoName).toBe('library-loans')
    expect(extras.history?.path).toBe(tracked)
    expect(extras.history?.note).toBeNull()
    expect(extras.history?.commits.map((commit) => [commit.hash, commit.subject, commit.at])).toEqual([[repo.head, '도서관 대출 관리 시스템 첫 커밋', '2026-01-05T00:00:00.000Z']])
  })
})
