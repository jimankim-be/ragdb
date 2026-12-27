/**
 * 붙이기 명령과 도구의 인자 — 지어낸 도서관 대출 자료. 명령이 실제 셸과 실제 claude 에서 되는지는 여기서 보지 않습니다
 * (Claude Code 의 'mcp add' 와 같은 선택 규칙으로 다시 읽어 봅니다).
 */
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProductProjectId } from '@ragdb/contract'
import { failed, type DataHome } from '@ragdb/core'
import { createQueries } from '@ragdb/queries'
import { createSearchIndex } from '@ragdb/search'
import { createTempDir, createTempHome, openTestStore, type SeedItemInput, type TempHome, type TestStore } from '@ragdb/testkit'
import { createFakeExtractor, type FakeExtractor } from '../../../../packages/search/src/testing.ts'
import { buildApp } from '../app.ts'
import { createEgressGate } from '../egress.ts'
import { assembleServices } from '../main.ts'
import { claudeOnPath, mcpSetup, projectServerName } from './setup.ts'
import { createMcpTools, MAX_REPLY_COST, type McpToolResult, type McpToolRunner } from './tools.ts'

const home = { root: 'D:/temp dir/ragdb-home' } as DataHome
const project = { id: 'prj_01abcdef123456' as ProductProjectId, name: '대출 개편' }

/** 따옴표를 푼 인자들. bareDashes 가 false 면 PowerShell 이 스크립트를 부를 때처럼 맨 -- 를 삼킵니다 */
function argvOf(line: string, bareDashes: boolean): string[] {
  const tokens = [...line.matchAll(/(?:[^\s"]|"[^"]*")+/g)].map((match) => match[0])
  return tokens.filter((token) => bareDashes || token !== '--').map((token) => token.replaceAll('"', ''))
}

/** mcp add 의 규칙: --env 는 다음 선택이 나올 때까지 값을 모두 먹고, -- 뒤는 그대로 인자입니다 */
function readAdd(argv: string[]): { env: string[]; options: Record<string, string>; rest: string[] } {
  const env: string[] = []
  const options: Record<string, string> = {}
  const rest: string[] = []
  for (let at = 0; at < argv.length; at += 1) {
    const one = argv[at] as string
    if (one === '--') return { env, options, rest: [...rest, ...argv.slice(at + 1)] }
    if (one === '--env') while (at + 1 < argv.length && !(argv[at + 1] as string).startsWith('-')) env.push(argv[(at += 1)] as string)
    else if (one === '--transport' || one === '--scope') options[one] = argv[(at += 1)] as string
    else if (one.startsWith('-')) throw new Error(`unknown option '${one}'`)
    else rest.push(one)
  }
  return { env, options, rest }
}

describe('붙이기 명령', () => {
  it('이름이 --env 의 값으로 먹히지 않고, 맨 -- 를 삼키는 셸에서도 그대로 읽힙니다', () => {
    for (const setup of [mcpSetup(home, { nodePath: 'C:/node js/node.exe' }), mcpSetup(home, { nodePath: 'C:/node js/node.exe', project })]) {
      for (const bareDashes of [true, false]) {
        const [claude, mcp, add, ...argv] = argvOf(setup.claudeCode, bareDashes)
        expect([claude, mcp, add]).toEqual(['claude', 'mcp', 'add'])
        expect(readAdd(argv)).toEqual({ env: [`RAGDB_HOME=${home.root}`], options: { '--transport': 'stdio', '--scope': 'user' }, rest: [setup.name, setup.command, ...setup.args] })
      }
      expect(JSON.parse(setup.json)).toEqual({ mcpServers: { [setup.name]: { command: setup.command, args: setup.args, env: setup.env } } })
    }
  })

  it('Node 의 자리는 링크를 푼 실제 경로입니다', () => {
    const dir = createTempDir('ragdb-node-link-')
    const before = process.execPath
    try {
      const real = join(dir.path, 'v22')
      mkdirSync(real)
      writeFileSync(join(real, 'node.exe'), '')
      symlinkSync(real, join(dir.path, 'nodejs'), 'junction')
      process.execPath = join(dir.path, 'nodejs', 'node.exe')
      expect(mcpSetup(home).command).toBe(realpathSync.native(join(real, 'node.exe')))
      process.execPath = join(dir.path, 'none', 'node.exe')
      expect(mcpSetup(home).command).toBe(process.execPath)
    } finally {
      process.execPath = before
      dir.cleanup()
    }
  })

  it('한글 이름은 로마자로 가려지고, 영문이 든 이름은 전과 같습니다', () => {
    const name = (text: string): string => projectServerName({ id: project.id, name: text })
    expect([name('대출 개편'), name('예약 관리'), name('대출 2026')]).toEqual(['ragdb-daechul-gaepyeon-123456', 'ragdb-yeyak-gwanri-123456', 'ragdb-daechul-2026-123456'])
    expect([name('대출 Loan API'), name('loan-server'), name('😀')]).toEqual(['ragdb-loan-api-123456', 'ragdb-loan-server-123456', 'ragdb-123456'])
    expect(name('대출 개편'.normalize('NFD'))).toBe(name('대출 개편'))
    expect(name('도서관 상호대차 배송비 정산 개편').length).toBeLessThanOrEqual(40)
  })

  it('PATH 에 claude 가 있는지 파일만 보고 답하고, 네트워크 자리는 보지 않습니다', async () => {
    const dir = createTempDir('ragdb-claude-path-')
    try {
      const [empty, has] = [join(dir.path, 'empty'), join(dir.path, 'has it')]
      mkdirSync(empty)
      mkdirSync(has)
      writeFileSync(join(has, process.platform === 'win32' ? 'claude.cmd' : 'claude'), '')
      expect(await claudeOnPath([empty, join(dir.path, 'gone')].join(delimiter))).toBe(false)
      expect(await claudeOnPath([empty, `"${has}"`].join(delimiter))).toBe(true)
      expect(await claudeOnPath(['', '.', '\\\\nas.example\\tools'].join(delimiter))).toBe(false)
    } finally {
      dir.cleanup()
    }
  })

  it('두 응답에 claudeOnPath 가 실립니다', async () => {
    const own = await createTempHome('ragdb-attach-api-')
    const services = await assembleServices({ env: own.env, init: true })
    const app = await buildApp(services)
    try {
      const setup = (await app.inject({ url: '/api/v1/mcp/setup' })).json()
      expect([true, false, null]).toContain(setup.claudeOnPath)
      const made = (await app.inject({ method: 'POST', url: '/api/v1/projects', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ name: '대출 개편' }) })).json()
      const connect = (await app.inject({ url: `/api/v1/projects/${made.id}/connect` })).json()
      expect([connect.mcp.claudeOnPath, connect.mcp.name.startsWith('ragdb-daechul-gaepyeon-')]).toEqual([setup.claudeOnPath, true])
    } finally {
      await app.close()
      await services.close()
      await own.cleanup()
    }
  })
})

describe('도구의 인자와 답의 크기', () => {
  let temp: TempHome
  let t: TestStore
  let extractor: FakeExtractor
  let index: ReturnType<typeof createSearchIndex>
  let tools: McpToolRunner
  let longId: string
  let koreanId: string
  const LONG = `{"loans":[${Array.from({ length: 12_000 }, (_, n) => `"loan-${n}"`).join(',')}]}`

  async function add(path: string, text: string, over: Partial<SeedItemInput> = {}): Promise<string> {
    const seeded = await t.seed.item({ path, content: `${path}\n${text}`, ...over })
    await extractor.put(t.scope, seeded.revision.sha256, text)
    await index.indexRevision(t.scope, seeded.revision.id)
    return seeded.item.id
  }
  const call = (name: string, args: unknown): Promise<McpToolResult> => tools.call(name, args, 'test')
  const idsOf = (text: string): string[] => [...text.matchAll(/^(itm_\S+) /gm)].map((match) => match[1] as string)

  beforeAll(async () => {
    temp = await createTempHome('ragdb-attach-')
    t = await openTestStore({ home: temp.home })
    extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
    index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
    tools = createMcpTools({ store: t.store, search: index, extractor, queries: createQueries({ store: t.store, clock: t.clock }), gate: createEgressGate({ store: t.store, clock: t.clock }), scope: t.scope })
    await add('src/loan/fee.ts', '// 연체료 계산\nexport function calcLateFee() {}\n', { kind: 'code/code' as never })
    for (let n = 0; n < 35; n += 1) await add(`회의록/${n}.md`, `연체료 이야기 ${n}\n`)
    longId = await add('data/loans.json', `${LONG}\n끝줄\n`)
    koreanId = await add('docs/긴 글.md', Array.from({ length: 2000 }, (_, n) => `${n + 1} ${'대출 안내 '.repeat(8)}`).join('\n'))
    await t.store.write(async (trx) => {
      const base = { workspace_id: t.scope.workspaceId }
      await trx.insertInto('category').values({ ...base, id: 'cat_fee', kind: 'topic', stage: 'confirmed', name: '연체료 문서', name_key: '연체료문서', keywords_json: '[]', origin: 'auto', created_at: 1, updated_at: 1 } as never).execute()
      await trx.insertInto('item_category').values({ ...base, item_id: longId, category_id: 'cat_fee', status: 'active', origin: 'auto', confidence: 'assumed', evidence_json: '[]', created_at: 1, updated_at: 1 } as never).execute()
    })
  }, 120_000)

  afterAll(async () => {
    await index.close()
    await t.cleanup()
    await temp.cleanup()
  })

  it('모르는 인자는 쓸 수 있는 인자와 함께 오류로 알립니다', async () => {
    const wrong = await call('search_text', { query: '연체료', page: 2 })
    expect([wrong.isError, wrong.text]).toEqual([true, 'search_text 에 없는 인자입니다: page. 쓸 수 있는 인자: query, limit, offset, kind, path, categoryId'])
    expect(await call('list_categories', { x: 1 })).toEqual({ text: 'list_categories 에 없는 인자입니다: x. 이 도구는 인자를 받지 않습니다.', isError: true })
    expect((await call('search_text', { query: '연체료', kind: '코드' })).isError).toBe(true)
  })

  it('search_text: 다음 쪽, 종류, 경로로 봅니다', async () => {
    const first = await call('search_text', { query: '연체료' })
    expect(first.text).toContain('(전체 36건 가운데 앞의 것)')
    expect(first.text).toContain('다음 쪽: offset 10')
    const second = await call('search_text', { query: '연체료', offset: 30 })
    expect(second.text).toContain('(전체 36건 가운데 31~36번째)')
    expect(second.text).not.toContain('다음 쪽')
    expect(idsOf(second.text).filter((id) => idsOf(first.text).includes(id))).toEqual([])
    expect((await call('search_text', { query: '연체료', offset: 99 })).text).toContain('더 없음')
    const code = await call('search_text', { query: '연체료', kind: 'code' })
    expect([idsOf(code.text).length, code.text.includes('src/loan/fee.ts')]).toEqual([1, true])
    expect((await call('search_text', { query: '연체료', kind: 'document' })).text).toContain('전체 35건')
    expect(idsOf((await call('search_text', { query: '연체료', path: 'SRC\\Loan' })).text)).toHaveLength(1)
  })

  it('search_text: 문장으로 물어도 찾고, 일부만 맞았으면 그렇다고 밝히며 낱말마다의 수를 적습니다', async () => {
    const asked = await call('search_text', { query: '연체료는 어디에 있어?' })
    expect(asked.text).toContain('낱말마다: 연체료 36건')
    const partial = await call('search_text', { query: '연체료 calcLateFee 자율주행' })
    expect(partial.text).toContain('모든 낱말이 든 자료는 없습니다.')
    expect(partial.text).toContain('낱말마다: 연체료 36건 · calcLateFee 1건 · 자율주행 0건')
    expect(partial.text).toContain('맞은 낱말: 연체료, calcLateFee')
  })

  it('categoryId 로 카테고리의 자료를 봅니다', async () => {
    expect((await call('list_categories', {})).text).toContain('cat_fee')
    expect(idsOf((await call('list_items', { categoryId: 'cat_fee' })).text)).toEqual([longId])
    expect((await call('list_items', { categoryId: 'cat_none' })).text).toContain('자료 0건')
    expect(idsOf((await call('search_text', { query: 'loan', categoryId: 'cat_fee' })).text)).toEqual([longId])
    expect((await call('search_text', { query: '연체료', categoryId: 'cat_fee' })).text).toContain('찾은 것이 없습니다')
  })

  it('read_item: 한 줄이 한도를 넘으면 줄 가운데서 잘랐다고 밝히고, 이어 읽으면 글자 하나 빠지지 않습니다', async () => {
    let args: Record<string, unknown> = { itemId: longId }
    let joined = ''
    for (let round = 0; round < 20; round += 1) {
      const read = await call('read_item', args)
      expect(read.isError).toBe(false)
      const [head, ...body] = read.text.split('\n---\n')
      joined += body.join('\n---\n')
      if (round === 0) expect(head).toMatch(/1번째 줄\(\d+자\)의 1~\d+번째 글자만 \(이어 읽기: startLine 1, startChar \d+\) — 한 번에/)
      const next = /이어 읽기: startLine (\d+)(?:, startChar (\d+))?\)/.exec(head as string)
      if (next === null) break
      if (next[2] === undefined) joined += '\n'
      args = { itemId: longId, startLine: Number(next[1]), ...(next[2] === undefined ? {} : { startChar: Number(next[2]) }) }
    }
    expect(joined === `${LONG}\n끝줄\n`).toBe(true)
    expect((await call('read_item', { itemId: longId, startLine: 2, startChar: 999 })).isError).toBe(true)
  })

  it('관문을 거치지 않는 오류 글에는 자료의 경로도 이 PC의 자리도 없습니다', async () => {
    const { item } = await t.seed.item({ path: '비공개 계약/표지.png', content: '그림' })
    const count = async (): Promise<number> => (await t.store.db.selectFrom('egress_log').select('id').execute()).length
    const before = await count()
    const read = await call('read_item', { itemId: item.id })
    expect([read.isError, read.text.includes('읽어 낸 글이 없습니다'), read.text.includes(item.id)]).toEqual([true, true, true])
    expect(read.text).not.toMatch(/비공개 계약|표지/)

    // 색인이 손상되면 색인의 오류 글에 색인 파일의 자리가 들어 있습니다.
    const broken = failed('corrupt', `낱말 색인(${t.home.searchDb})이 손상됐습니다.`)
    const search = new Proxy(index, { get: (target, key) => (typeof target[key as never] === 'function' ? async () => broken : target[key as never]) })
    const other = createMcpTools({ store: t.store, search, extractor, queries: createQueries({ store: t.store, clock: t.clock }), gate: createEgressGate({ store: t.store, clock: t.clock }), scope: t.scope })
    for (const name of ['search_text', 'search_meaning']) {
      const found = await other.call(name, { query: '연체료' }, 'test')
      expect([name, found.isError, found.text.startsWith('검색하지 못했습니다')]).toEqual([name, true, true])
      expect(found.text).not.toContain(t.home.searchDb)
      expect(found.text).not.toContain('search.db')
      expect(found.text).toContain('`ragdb reindex`')
    }
    expect(await count()).toBe(before)
  })

  it('read_item: 한글 글은 maxLines 를 크게 줘도 어림한 토큰 한도 안에서 자르고 이어 읽을 줄을 적습니다', async () => {
    const read = await call('read_item', { itemId: koreanId, maxLines: 2000 })
    const body = read.text.split('\n---\n')[1] as string
    const cost = [...body].reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? 0.5 : 1.5), 0)
    expect(cost).toBeLessThanOrEqual(MAX_REPLY_COST)
    const last = body.split('\n').length
    expect(read.text).toContain(`이어 읽기: startLine ${last + 1}`)
    expect(body.split('\n').at(-1)?.startsWith(`${last} `)).toBe(true)
  })
})
