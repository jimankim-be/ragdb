/**
 * /api/v1/projects/:id/folder — 지어낸 도서관 저장소들을 실제로 받고(실제 장부 · 일꾼 · 색인), 그 윗 폴더와 새 폴더에 프로젝트를 받아 봅니다.
 * 포트는 열지 않고 git 도 부르지 않습니다. 쓰는 곳은 시험의 임시 폴더뿐입니다.
 *
 *   lib/loan-api          저장소(수집 경로 하나). AGENTS.md 만 있음
 *   lib/team/loan-web     한 층 더 안의 저장소
 *   lib/deep/loan-bot     수집 경로(lib/deep) 안에 든 저장소
 *   lib/shelf             프로젝트에 넣지 않은 이웃 저장소
 *   notes                 저장소 밖의 문서 · 메일
 *   hold                  다른 프로젝트의 자료
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { sql } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BatchId, ItemId, ProductProjectId, SourceId, v1 } from '@ragdb/contract'
import { toDisplayRoot, withProject } from '@ragdb/core'
import { LEDGER_TABLES } from '@ragdb/store'
import { buildDocx, createReceiveKit, zipDeterministic, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'
import { createDrift } from '../../drift/drift.ts'
import { createProjectFolder, type ProjectFolderDeps } from './service.ts'

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>
let work: string
let project: string
let other: string
let projectSources: SourceId[]

const text = (...lines: string[]): string => `${lines.join('\n')}\n`
const b64 = (value: string | Uint8Array): string => Buffer.from(value).toString('base64')
const KEY = 'AKIAIOSFODNN7EXAMPLE'

function mail(subject: string, name: string, attached: Uint8Array): string {
  return ['From: desk@outside.example', 'To: loans@library.example', `Subject: =?UTF-8?B?${b64(subject)}?=`, 'Date: Tue, 10 Feb 2026 09:00:00 +0900', `Message-ID: <${b64(name).slice(0, 8)}@outside.example>`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset=utf-8', '', 'see attached', '--b1', `Content-Type: application/octet-stream; name="=?UTF-8?B?${b64(name)}?="`, `Content-Disposition: attachment; filename="=?UTF-8?B?${b64(name)}?="`, 'Content-Transfer-Encoding: base64', '', b64(attached), '--b1--', ''].join('\r\n')
}

const at = (rel: string): string => join(work, rel)
const shown = (rel: string): string => toDisplayRoot(at(rel))
const url = (id = project): string => `/api/v1/projects/${id}/folder`
const plan = (id = project): Promise<v1.ProjectFolderPlan> => kit.call('GET', url(id))
const check = (dir: string, picked: string[] = []): Promise<v1.ProjectFolderCheck> => kit.call('POST', `${url()}/check`, { dir, picked })
const receive = (dir: string, picked: string[] = []): Promise<v1.ProjectFolderResult> => kit.call('POST', url(), { dir, picked })

async function refused(path: string, body?: unknown): Promise<[number, string]> {
  const answer = await kit.app.inject(body === undefined ? { method: 'GET', url: path } : { method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) })
  return [answer.statusCode, (JSON.parse(answer.body) as { message?: string }).message ?? '']
}
const said = (status: number, part: string) => [status, expect.stringContaining(part)]

/** 폴더의 파일 모두: 상대 경로 → 바이트의 지문 */
function hashes(root: string): Record<string, string> {
  const names = (readdirSync(root, { recursive: true }) as string[]).map((name) => name.replace(/\\/g, '/')).sort()
  return Object.fromEntries(names.map((name) => [name, statSync(join(root, name)).isDirectory() ? 'dir' : createHash('sha256').update(readFileSync(join(root, name))).digest('hex')]))
}
const ourFiles = (root: string): string[] => ['CLAUDE.md', 'AGENTS.md', 'repos.md', '.gitignore', '.ragdb-export.json', ...Object.entries(hashes(join(root, 'guide'))).flatMap(([name, hash]) => (hash === 'dir' ? [] : [`guide/${name}`]))]
const read = (dir: string, rel: string): string => readFileSync(join(dir, rel), 'utf8')
const setItem = (id: string, values: Record<string, unknown>) => kit.services.store.write((trx) => trx.updateTable('item').set(values as never).where('id', '=', id as ItemId).execute())
const dump = async () => Object.fromEntries(await Promise.all(LEDGER_TABLES.map(async (table) => [table, (await sql`select * from ${sql.table(table)}`.execute(kit.services.store.db)).rows] as const)))

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
  kit.put('notes/요구사항.docx', buildDocx([{ type: 'heading', level: 1, text: '요구사항' }, { type: 'paragraph', text: '대출 기간을 늘립니다.' }]))
  const first = await kit.addSource('notes')
  work = dirname((await kit.services.store.db.selectFrom('source').select('root_path').where('id', '=', first).executeTakeFirstOrThrow()).root_path as string)

  kit.repo('lib/loan-api', 'https://git.library.example/circulation/loan-api.git')
  kit.put('lib/loan-api/AGENTS.md', '# 규칙\n\n시험을 먼저 씁니다.\n')
  kit.put('lib/loan-api/src/fee.ts', text('export function calcLateFee(days: number): number {', '  return days * 100', '}'))
  kit.put('lib/loan-api/src/hidden.ts', text('export function hiddenRule(): void {}'))
  kit.put('lib/loan-api/docs/연체료 안내.md', text('# 연체료 안내', '', '## 세는 법', '', '`src/fee.ts` 의 `calcLateFee` 로 셉니다.', '', '## 감춘 것', '', '`src/hidden.ts` 를 봅니다.'))
  kit.put('lib/loan-api/docs/자리.md', text(`# ${at('lib/loan-api')} 의 구조`, '', `\`${at('lib/loan-api/src/fee.ts')}\` 를 엽니다. 홈은 ${homedir()} 입니다.`))
  kit.put('lib/loan-api/docs/접속.md', text('# postgres://reader:EXAMPLEpw@db.library.example/loans', '', 'postgres://reader:EXAMPLEpw@db.library.example/loans 로 붙습니다.'))
  kit.put('lib/loan-api/docs/열쇠 보관.md', text('# 열쇠 보관', '', KEY))
  kit.put('lib/loan-api/docs/격리된 문서.md', text('# 격리된 문서', '', '숨긴 글입니다.'))
  kit.repo('lib/team/loan-web')
  kit.put('lib/team/loan-web/src/dialog.ts', text('export function openLoanDialog(): void {}'))
  kit.put('lib/team/loan-web/docs/화면.md', text('# 화면', '', '`src/dialog.ts` 의 `openLoanDialog` 입니다.'))
  kit.repo('lib/deep/loan-bot')
  kit.put('lib/deep/loan-bot/src/bot.ts', text('// 알림', 'export function sendDueNotice(): void {}'))
  kit.put('lib/deep/loan-bot/docs/알림.md', text('# 알림', '', '`src/bot.ts` 의 `sendDueNotice` 가 보냅니다.'))
  kit.repo('lib/shelf')
  kit.put('lib/shelf/AGENTS.md', '# 서가 규칙\n')

  kit.put('notes/열쇠 든 글.docx', buildDocx([{ type: 'heading', level: 1, text: '접속 정보' }, { type: 'paragraph', text: KEY }]))
  kit.put('notes/정리.docx', buildDocx([{ type: 'heading', level: 1, text: '3월 회의록' }, { type: 'paragraph', text: '모였습니다.' }]))
  kit.put('notes/회의록.md', text('# 회의록', '', '모였습니다.'))
  kit.put('notes/문의.eml', mail('문의', '요청.docx', buildDocx([{ type: 'heading', level: 1, text: '요청' }, { type: 'paragraph', text: '바꿔 주세요.' }])))
  kit.put('notes/묶음.eml', mail('묶음', '자료.zip', zipDeterministic([{ name: '속 요구.md', data: Buffer.from('# 속 요구\n\n바꿔 주세요.\n') }])))
  kit.put('hold/docs/선반.md', '# 선반\n')
  await kit.receive(first)
  projectSources = [first]
  for (const path of ['lib/loan-api', 'lib/team/loan-web', 'lib/deep']) projectSources.push(await kit.addSource(path))
  project = await kit.project('대출 관리', projectSources)
  other = await kit.project('예약 관리', [await kit.addSource('hold')])

  await setItem(await kit.itemId('docs/격리된 문서.md'), { quarantine_reason: 'read-failed', quarantined_at: 1 })
  await setItem(await kit.itemId('src/hidden.ts'), { quarantine_reason: 'read-failed', quarantined_at: 1 })
  // 예전 판이 주소를 다듬지 않고 적어 둔 장부도 있습니다.
  const web = await kit.doc('docs/화면.md')
  await kit.services.store.write((trx) => trx.updateTable('git_repo').set({ remote_url: 'https://reader:EXAMPLEpw@git.library.example/circulation/loan-web.git?token=EXAMPLEpw', head_commit: '88ab1f0'.padEnd(40, '0') }).where('id', '=', web.repoId as never).execute())
  // 받은 뒤의 살피기가 docx 속의 값을 잡아 격리합니다. 놓친 때를 만들려고 풉니다.
  await setItem(await kit.itemId('열쇠 든 글.docx'), { secret_suspect: 0, quarantine_reason: null, sensitivity_decision: null })
}, 180_000)

afterAll(async () => {
  await kit?.close()
})

describe('저장소들의 윗 폴더에 받기', () => {
  let done: v1.ProjectFolderResult
  let before: Record<string, string>
  let looked: v1.ProjectFolderCheck

  beforeAll(async () => {
    before = hashes(at('lib'))
    looked = await check(at('lib'))
    done = await receive(at('lib'))
  }, 60_000)

  it('윗 폴더를 권하고, 살펴본 대로 받습니다', async () => {
    expect(looked).toMatchObject({ dir: shown('lib'), exists: true, again: false, map: 'new', kept: [], removes: 0, otherRepos: 1 })
    expect(done).toMatchObject({ dir: shown('lib'), map: 'ours', same: 0, removed: 0, kept: [], keptTotal: 0, snippet: null, outside: [] })
    expect(done.written).toBe(ourFiles(at('lib')).length - 1)
    const again = await plan()
    expect(again.places[0]).toEqual({ dir: shown('lib'), why: 'last', repos: 3 })
    expect(again.last).toEqual({ dir: shown('lib'), at: done.at, picked: [], heldThere: 0 })
    expect(again.held).toBe(2)
  })

  it('저장소 안의 모든 파일이 바이트까지 같고 .git 도 그대로입니다', () => {
    const now = hashes(at('lib'))
    expect(Object.keys(before).filter((name) => name.includes('/.git/')).length).toBeGreaterThan(4)
    expect(Object.fromEntries(Object.keys(before).map((name) => [name, now[name]]))).toEqual(before)
    const fresh = Object.keys(now).filter((name) => !(name in before))
    expect(fresh.filter((name) => !/^(CLAUDE\.md|AGENTS\.md|repos\.md|\.gitignore|\.ragdb-export\.json|guide(\/.*)?)$/.test(name))).toEqual([])
  })

  it('나가면 안 되는 것이 어느 파일에도 없습니다', () => {
    const all = ourFiles(at('lib')).map((rel) => `${rel}\n${read(at('lib'), rel)}`).join('\n').normalize('NFC')
    const flat = all.replace(/\\+/g, '/').toLowerCase()
    for (const path of [work, homedir(), kit.services.home.root]) expect(flat).not.toContain(toDisplayRoot(path).toLowerCase())
    for (const word of ['EXAMPLEpw', 'token=', KEY, '열쇠 보관', '열쇠 든 글', '격리된 문서', '숨긴 글', 'hiddenRule', '예약 관리', '선반', '회의록', '속 요구']) expect(all).not.toContain(word)
    // 가렸을 뿐 문서는 있습니다.
    expect(all).toContain('(이 PC의 경로)')
    expect(all).toContain('postgres://(가림)@db.library.example/loans')
    expect(all).toContain('https://git.library.example/circulation/loan-web.git')
  })

  it('이음에 적힌 자리가 받은 폴더에서 실제로 열리고, 격리된 코드의 줄은 없습니다', () => {
    const seen: string[] = []
    for (const rel of ourFiles(at('lib')).filter((one) => one.startsWith('guide/links/'))) {
      const copy = read(at('lib'), rel.replace('guide/links/', 'guide/')).split('\n')
      for (const row of read(at('lib'), rel).split('\n').filter((line) => /^\| \d+ \|/.test(line))) {
        const [line, , name, places] = row.slice(2, -2).split(' | ').map((cell) => cell.replace(/^`([^`]*)`$/, '$1')) as [string, string, string, string]
        expect(copy[Number(line) - 1]).toContain(name)
        const [path, no] = places.replace(/`/g, '').replace('번째 줄', '').split(' ') as [string, string | undefined]
        const code = read(at('lib'), path).split('\n')
        if (no !== undefined) expect(code[Number(no) - 1]).toContain(name)
        seen.push(path)
      }
    }
    expect([...new Set(seen)].sort()).toEqual(['deep/loan-bot/src/bot.ts', 'loan-api/src/fee.ts', 'team/loan-web/src/dialog.ts'])
    expect(done.links).toEqual({ sure: seen.length, maybe: 0, unfinished: 0 })
    expect(read(at('lib'), 'CLAUDE.md')).toContain('`loan-api/`')
  })

  it('지도와 목록에 적힌 파일이 모두 있습니다', () => {
    const map = read(at('lib'), 'CLAUDE.md')
    const index = read(at('lib'), 'guide/index.md')
    for (const [, rel] of map.matchAll(/`(guide\/[^`]*\.md)`/g)) expect(existsSync(at(`lib/${rel}`))).toBe(true)
    const rows = index.split('\n').filter((line) => line.startsWith('| `'))
    expect(rows).toHaveLength(done.docs)
    for (const row of rows) {
      const [file, , origin] = row.slice(2, -2).split(' | ') as [string, string, string]
      expect(existsSync(at(`lib/${file.replace(/`/g, '')}`))).toBe(true)
      if (!origin.endsWith(')')) expect(existsSync(at(`lib/${origin.replace(/`/g, '')}`))).toBe(true)
      else expect(origin).toContain('(이 폴더 밖)')
    }
    expect(read(at('lib'), '.gitignore')).toContain('/deep/loan-bot/')
    // 저장소의 지침을 베낀 사본이 guide 폴더의 지침으로 읽히지 않게 이름을 바꿉니다.
    expect(ourFiles(at('lib')).filter((rel) => /(^|\/)_?AGENTS\.md$/.test(rel))).toEqual(['AGENTS.md', 'guide/etc/_AGENTS.md'])
  })

  it('AGENTS.md 만 있는 저장소를 이웃까지 알립니다', () => {
    expect(done.silenced).toEqual([{ at: 'loan-api', mine: true }, { at: 'shelf', mine: false }])
    expect(looked.silenced).toEqual(done.silenced)
  })

  it('그대로 다시 받으면 쓰는 것이 없고, 지운 문서만 새로 쓰고, 고친 문서는 두고, 격리된 문서는 지웁니다', async () => {
    expect(await receive(at('lib'))).toMatchObject({ written: 0, removed: 0, same: done.written, kept: [] })
    const index = read(at('lib'), 'guide/index.md')
    const fileOf = (title: string): string => (/`([^`]+)`/.exec(index.split('\n').find((line) => line.includes(title)) as string) as RegExpExecArray)[1] as string
    const [fee, screen, notice] = [fileOf('연체료 안내'), fileOf('화면'), fileOf('알림')] as [string, string, string]
    unlinkSync(at(`lib/${fee}`))
    writeFileSync(at(`lib/${screen}`), '고친 글\n')
    await setItem(await kit.itemId('docs/화면.md'), { quarantine_reason: 'read-failed', quarantined_at: 1 })
    await setItem(await kit.itemId('loan-bot/docs/알림.md'), { quarantine_reason: 'read-failed', quarantined_at: 1 })
    expect((await plan()).last?.heldThere).toBe(2)
    expect((await check(at('lib'))).kept).toEqual([{ path: screen, why: 'held', behind: false }])
    const next = await receive(at('lib'))
    expect(next.kept).toEqual([{ path: screen, why: 'held', behind: false }])
    expect(existsSync(at(`lib/${fee}`))).toBe(true)
    expect([existsSync(at(`lib/${notice}`)), existsSync(at(`lib/${notice.replace('guide/', 'guide/links/')}`)), existsSync(at(`lib/${screen.replace('guide/', 'guide/links/')}`))]).toEqual([false, false, false])
    expect(read(at('lib'), 'guide/index.md')).not.toContain('화면')
    for (const path of ['docs/화면.md', 'loan-bot/docs/알림.md']) await setItem(await kit.itemId(path), { quarantine_reason: null, quarantined_at: null })
    unlinkSync(at(`lib/${screen}`))
    expect(await receive(at('lib'))).toMatchObject({ kept: [], docs: done.docs })
  })

  it('받은 직후 살펴보면 지울 것이 없고, 커밋만 바뀌면 지도와 저장소 표만 새로 씁니다', async () => {
    expect(await check(at('lib'))).toMatchObject({ removes: 0, kept: [], keptTotal: 0 })
    const { repoId } = await kit.doc('docs/연체료 안내.md')
    const { store } = kit.services
    const setHead = (head: string | null) => store.write((trx) => trx.updateTable('git_repo').set({ head_commit: head }).where('id', '=', repoId as never).execute())
    const { head_commit: old } = await store.db.selectFrom('git_repo').select('head_commit').where('id', '=', repoId as never).executeTakeFirstOrThrow()
    await setHead('41c09aa'.padEnd(40, '0'))
    expect(await receive(at('lib'))).toMatchObject({ written: 2, removed: 0 })
    expect(read(at('lib'), 'CLAUDE.md')).toContain('41c09aa')
    await setHead(old)
    await receive(at('lib'))
  })

  it('고친 목록에 격리된 문서의 이름이 남으면 한 번만 맨 위에 알리고, 살펴본 수만큼 지웁니다', async () => {
    const held = [{ path: 'guide/index.md', why: 'held', behind: false }]
    writeFileSync(at('lib/guide/index.md'), read(at('lib'), 'guide/index.md').replace('# 문서 목록', '# 우리 문서 목록'))
    expect(await check(at('lib'))).toMatchObject({ removes: 0, kept: [{ path: 'guide/index.md', why: 'edited' }], keptTotal: 1 })
    const screen = await kit.itemId('docs/화면.md')
    await setItem(screen, { quarantine_reason: 'read-failed', quarantined_at: 1 })
    expect((await plan()).last?.heldThere).toBe(1)
    const seen = await check(at('lib'))
    expect(seen).toMatchObject({ removes: 2, kept: held, keptTotal: 1 })
    expect(await receive(at('lib'))).toMatchObject({ removed: 2, kept: held })
    // 문서의 파일은 지웠어도 고친 목록에 이름이 남아 있습니다.
    expect((await plan()).last?.heldThere).toBe(1)
    await setItem(screen, { quarantine_reason: null, quarantined_at: null })
    unlinkSync(at('lib/guide/index.md'))
    expect(await receive(at('lib'))).toMatchObject({ kept: [], docs: done.docs })
  })

  it('이음 파일에 이름이 남은 코드가 격리되면, 그 이음의 문서 수를 알립니다', async () => {
    const fee = await kit.itemId('src/fee.ts')
    const naming = ourFiles(at('lib')).filter((rel) => rel.startsWith('guide/links/') && read(at('lib'), rel).includes('src/fee.ts'))
    expect(naming.length).toBeGreaterThan(0)
    await setItem(fee, { quarantine_reason: 'read-failed', quarantined_at: 1 })
    expect((await plan()).last?.heldThere).toBe(naming.length)
    await setItem(fee, { quarantine_reason: null, quarantined_at: null })
    expect((await plan()).last?.heldThere).toBe(0)
  })
})

describe('새 폴더에 받기', () => {
  it('폴더 밖의 저장소는 응답에만 절대 경로로 있고 파일에는 없습니다', async () => {
    const made = await receive(at('out/new'))
    expect(made.outside.sort()).toEqual(['lib/deep/loan-bot', 'lib/loan-api', 'lib/team/loan-web'].map(shown).sort())
    expect(made.silenced).toEqual([])
    const all = ourFiles(at('out/new')).map((rel) => read(at('out/new'), rel)).join('\n')
    expect(all.replace(/\\+/g, '/').toLowerCase()).not.toContain(toDisplayRoot(work).toLowerCase())
    expect(all).toContain('`loan-api/src/fee.ts` (이 폴더 밖)')
    expect(all).toContain('--add-dir')
  })

  it('읽어 낸 글에 비밀 값이 있는 문서가 빠집니다', async () => {
    const made = await receive(at('out/new'))
    expect(made.left.secret).toBe(1)
    expect(read(at('out/new'), 'guide/index.md')).not.toContain('열쇠')
  })

  it('메일 첨부와 회의록은 고른 것만 들어가고 고른 것은 기억됩니다. 문서를 아직 읽지 않았어도 가려집니다', async () => {
    const { store } = kit.services
    const offered = await plan()
    const names = Object.fromEntries(offered.choose.map((one) => [one.name, one.why]))
    expect(names).toEqual({ '요청.docx': 'mail', '속 요구.md': 'mail', '회의록.md': 'talk', '정리.docx': 'talk' })
    const pick = offered.choose.find((one) => one.name === '속 요구.md')?.itemId as string
    await store.write((trx) => trx.deleteFrom('doc_look').execute())

    const made = await receive(at('out/pick'), [pick, 'itm_ghost'])
    expect(made.newlyHeld).toBe(1)
    const index = read(at('out/pick'), 'guide/index.md')
    expect(index).toContain('속 요구')
    for (const word of ['요청', '회의록', '정리.docx']) expect(index).not.toContain(word)
    expect((await plan()).last).toMatchObject({ dir: shown('out/pick'), picked: [pick] })
    const again = await receive(at('out/pick'))
    expect(again.removed).toBe(1)
    expect((await plan()).last?.picked).toEqual([])
  })

  it('전부터 있던 CLAUDE.md 는 그대로 두고 붙일 글을 주며, 그때는 꺼지는 AGENTS.md 를 알리지 않습니다', async () => {
    kit.repo('solo/loan-kiosk')
    kit.put('solo/loan-kiosk/AGENTS.md', '# 규칙\n')
    kit.put('solo/loan-kiosk/docs/키오스크.md', '# 키오스크\n')
    kit.put('solo/CLAUDE.md', '내 규칙\n')
    kit.put('solo/AGENTS.md', '내 규칙\n')
    const id = await kit.project('키오스크', [await kit.addSource('solo/loan-kiosk')])
    expect((await plan(id)).places).toEqual([{ dir: shown('solo'), why: 'parent', repos: 1 }])
    const made = await kit.call<v1.ProjectFolderResult>('POST', url(id), { dir: at('solo') })
    expect(made).toMatchObject({ map: 'foreign', silenced: [] })
    expect(read(at('solo'), 'CLAUDE.md')).toBe('내 규칙\n')
    expect(made.snippet).toContain('# 키오스크 — 지도')
    writeFileSync(at('solo/CLAUDE.md'), `내 규칙\n${made.snippet}\n`)
    const next = await kit.call<v1.ProjectFolderResult>('POST', url(id), { dir: at('solo') })
    expect(next).toMatchObject({ map: 'ours', snippet: null, silenced: [{ at: '', mine: false }, { at: 'loan-kiosk', mine: true }] })
  }, 60_000)

  it('윗 폴더를 통째로 받아 두었어도 거기에 받고, 다시 훑어도 우리 파일은 자료가 되지 않고 저장소도 빠지지 않습니다', async () => {
    kit.repo('whole/loan-print')
    kit.put('whole/loan-print/docs/인쇄.md', '# 인쇄\n')
    kit.put('whole/메모.md', '# 메모\n')
    const source = await kit.addSource('whole')
    const id = await kit.project('인쇄', [source])
    expect(await plan(id)).toMatchObject({ places: [{ dir: shown('whole'), why: 'parent', repos: 1 }], blocked: null })
    const receiveHere = () => kit.call<v1.ProjectFolderResult>('POST', url(id), { dir: at('whole') })
    expect(await receiveHere()).toMatchObject({ map: 'ours', docs: 2 })
    const items = async () => (await kit.services.store.db.selectFrom('item').select(['display_path', 'repo_id', 'vanished_at']).where('source_id', '=', source).orderBy('item_key').execute())
    const before = await items()
    // 새로 더한 파일은 들어오고, 우리가 쓴 것은 까닭과 함께 빠집니다.
    kit.put('whole/loan-print/src/print.ts', 'export const print = 1\n')
    const batch = await kit.receive(source)
    expect((await items()).filter((one) => !one.display_path.endsWith('print.ts'))).toEqual(before)
    expect(await items()).toHaveLength(before.length + 1)
    const left = await kit.services.store.db.selectFrom('batch_entry').select('rel_path').where('batch_id', '=', batch as BatchId).where('reason', '=', 'own-export').execute()
    expect(left.map((one) => one.rel_path).sort()).toEqual(ourFiles(at('whole')).sort())
    expect(await receiveHere()).toMatchObject({ docs: 2, removed: 0 })
  }, 60_000)
})

describe('받는 사이에 달라지는 것', () => {
  /** 부품 하나를 바꿔 끼운 서비스로 받습니다 */
  function receiveWith(over: Partial<ProjectFolderDeps>): Promise<v1.ProjectFolderResult> {
    const { store, extractor, search, home } = kit.services
    const folder = createProjectFolder({ store, extractor, home, clock: kit.clock, drift: createDrift({ store, extractor, search, clock: kit.clock }), ...over })
    return folder.write(withProject(kit.scope, project as ProductProjectId), { dir: at('out/race'), picked: [] })
  }
  const linkFile = (): string => ourFiles(at('out/race')).find((rel) => rel.startsWith('guide/links/') && rel.endsWith('연체료 안내.md')) ?? ''
  /** 이음을 셈하기 시작하자마자 시간이 다 됨 */
  const outOfTime = () => {
    let calls = 0
    return { clock: { now: () => kit.clock.now() + ((calls += 1) > 1 ? 120_000 : 0) } }
  }

  it('이음을 셈하는 사이에 격리된 코드는 이음에 실리지 않습니다', async () => {
    const { extractor } = kit.services
    // 새 판이라야 이음을 셈할 때 코드의 글을 다시 읽습니다.
    kit.put('lib/loan-api/src/fee.ts', text('export function calcLateFee(days: number): number {', '  return days * 200', '}'))
    await kit.receive(projectSources[1] as SourceId)
    const fee = await kit.itemId('src/fee.ts')
    const made = await receiveWith({
      extractor: {
        readText: async (...args) => {
          const got = await extractor.readText(...args)
          if (got.status === 'ok' && got.value.text.includes('export function calcLateFee')) await setItem(fee, { quarantine_reason: 'read-failed', quarantined_at: 1 })
          return got
        },
      },
    })
    expect(await kit.services.store.db.selectFrom('item').select('quarantine_reason').where('id', '=', fee).executeTakeFirst()).toEqual({ quarantine_reason: 'read-failed' })
    expect(made.links).toEqual({ sure: 4, maybe: 0, unfinished: 0 })
    expect(linkFile()).toBe('')
    await setItem(fee, { quarantine_reason: null, quarantined_at: null })
  })

  it('시간 안에 다 보지 못하면 지난번 이음 파일을 두고, 거기 실린 코드가 격리됐으면 지웁니다', async () => {
    expect((await receiveWith({})).links.unfinished).toBe(0)
    const rel = linkFile()
    const old = read(at('out/race'), rel)
    const late = await receiveWith(outOfTime())
    expect(late.links).toEqual({ sure: 0, maybe: 0, unfinished: expect.any(Number) })
    expect(late.links.unfinished).toBeGreaterThan(3)
    expect(late.removed).toBe(0)
    expect(read(at('out/race'), rel)).toBe(old)
    expect(read(at('out/race'), 'guide/index.md')).toContain('지난번 것')

    const fee = await kit.itemId('src/fee.ts')
    await setItem(fee, { quarantine_reason: 'read-failed', quarantined_at: 1 })
    expect((await receiveWith(outOfTime())).removed).toBe(1)
    expect(linkFile()).toBe('')
    await setItem(fee, { quarantine_reason: null, quarantined_at: null })
    expect((await receiveWith({})).links.unfinished).toBe(0)
    expect(linkFile()).toBe(rel)
  })

  it('글을 읽지 못한 문서는 지우지 않고, 지도에 비밀 값의 꼴이 있으면 아무것도 쓰지 않습니다', async () => {
    const before = hashes(at('out/race'))
    const none = await receiveWith({ extractor: { readText: async () => ({ status: 'failed', error: { kind: 'io', message: '읽지 못함' } }) as never } })
    expect([none.docs, none.removed]).toEqual([0, 0])
    const guides = (all: Record<string, string>) => Object.entries(all).filter(([name]) => /^guide\/.+\//.test(name))
    expect(guides(before).length).toBeGreaterThan(8)
    expect(guides(hashes(at('out/race')))).toEqual(guides(before))
    await receiveWith({})
    expect({ ...hashes(at('out/race')), '.ragdb-export.json': '' }).toEqual({ ...before, '.ragdb-export.json': '' })

    const named = await kit.project(KEY, [projectSources[1] as SourceId])
    expect(await refused(url(named), { dir: at('out/named') })).toEqual(said(409, '아무것도 쓰지 않았습니다: CLAUDE.md'))
    expect(existsSync(at('out/named'))).toBe(false)
  }, 60_000)
})

describe('쓰지 않는 때', () => {
  it('못 쓰는 자리마다 까닭을 답하고 아무것도 바꾸지 않습니다', async () => {
    kit.put('full/남의 글.txt', '남의 글\n')
    kit.repo('mixed/loan-desk')
    kit.put('mixed/guide/남의 안내.md', '# 안내\n')
    kit.put('mixed/loan-desk/창구.md', '# 창구\n')
    await kit.link(project, [await kit.addSource('mixed/loan-desk')])
    mkdirSync(at('taken'), { recursive: true })
    await kit.call('POST', url(other), { dir: at('taken') })
    await receive(at('gitted'))
    mkdirSync(at('gitted/guide/design/.git'), { recursive: true })

    const before = hashes(work)
    const cases: Array<[string, number, string]> = [
      [kit.services.home.root, 400, '데이터 폴더'],
      [join(kit.services.home.root, 'exports', 'a'), 400, '데이터 폴더'],
      [at('notes'), 409, '비어 있지 않은'],
      [at('lib/loan-api/안내'), 400, 'git 저장소 안'],
      [at('lib/shelf/안내'), 400, 'git 저장소 안'],
      [at('full'), 409, '비어 있지 않은'],
      [at('taken'), 409, '다른 것을 받아'],
      [at('mixed'), 409, 'guide 폴더'],
      [at('gitted'), 409, 'git 저장소'],
      ['안내', 400, '절대 경로'],
      ...(process.platform === 'win32' ? ([['D:/', 400, '드라이브'], ['//서버/공유', 400, '네트워크']] as Array<[string, number, string]>) : []),
    ]
    for (const [dir, status, part] of cases) {
      expect([dir, ...(await refused(`${url()}/check`, { dir }))]).toEqual([dir, ...said(status, part)])
      expect([dir, ...(await refused(url(), { dir }))]).toEqual([dir, ...said(status, part)])
    }
    expect(hashes(work)).toEqual(before)
  }, 60_000)

  it('조회와 살펴보기는 디스크와 장부를 바꾸지 않고, 받기는 쓴 기록 한 줄만 더합니다', async () => {
    const [disk, ledger] = [hashes(work), await dump()]
    await plan()
    await check(at('out/looked'))
    await check(at('lib'))
    expect(hashes(work)).toEqual(disk)
    expect(await dump()).toEqual(ledger)
    await receive(at('out/logged'))
    const now = await dump()
    expect(now.export_run?.length).toBe((ledger.export_run?.length ?? 0) + 1)
    expect(now.export_run?.at(-1)).toMatchObject({ kind: 'project', dataset_id: project, out_dir: shown('out/logged') })
    expect({ ...now, export_run: [] }).toEqual({ ...ledger, export_run: [] })
  })

  it('기본 프로젝트 409, 없는 프로젝트 404, 받을 것 없음 409, 다른 써 내기와 겹치면 409, 틀린 값 400', async () => {
    const basic = await kit.services.store.db.selectFrom('project').select('id').where('is_default', '=', 1).executeTakeFirstOrThrow()
    for (const answer of [await refused(url(basic.id)), await refused(url(basic.id), { dir: at('out/x') }), await refused(`${url(basic.id)}/check`, { dir: at('out/x') })]) expect(answer).toEqual([409, '기본 프로젝트는 폴더로 받지 않습니다.'])
    expect((await refused(url('prj_0000000000')))[0]).toBe(404)
    const empty = await kit.project('빈 것', [projectSources[0] as SourceId].slice(1))
    for (const path of [url(empty), `${url(empty)}/check`]) expect(await refused(path, { dir: at('out/x') })).toEqual([409, '넣을 문서나 저장소가 없습니다.'])
    expect(existsSync(at('out/x'))).toBe(false)
    expect((await refused(url(), { dir: at('out/x'), picked: ['../a'] }))[0]).toBe(400)

    const both = await Promise.all([refused('/api/v1/index-export', { dir: at('out/index') }), refused(url(), { dir: at('out/x') })])
    expect(both.map(([status]) => status).sort()).toEqual([200, 409])
    expect(both.find(([status]) => status === 409)?.[1]).toContain('다른 써 내기가 돌고')
  }, 60_000)
})
