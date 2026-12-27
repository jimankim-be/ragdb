/**
 * 실행기(bin/ragdb.mjs)를 따로 띄워 찾기를 봅니다. 찾기 일꾼을 기다리는 동안 프로세스가 먼저 끝나거나 끝나지 않는 것은 같은 프로세스에서 부르는 시험으로 잡히지 않습니다.
 * 임베딩은 시험용 가짜이고 네트워크에 나가지 않습니다. 자료는 지어낸 도서관 글입니다.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unwrap, type Scope } from '@ragdb/core'
import { assembleServices, embeddingOf, startBatch, type Services } from '@ragdb/server'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { SERVICE_ROOT } from './lib/safe-write.ts'

let temp: TempHome
let work: TempDir
let env: Record<string, string>

const put = (rel: string, text: string): void => {
  mkdirSync(dirname(join(work.path, rel)), { recursive: true })
  writeFileSync(join(work.path, rel), text)
}

async function within<T>(run: (services: Services, scope: Scope) => Promise<T>): Promise<T> {
  const services = await assembleServices({ env, init: true })
  try {
    return await run(services, unwrap(await services.auth.resolve()))
  } finally {
    await services.close()
  }
}

function ragdb(args: string[], input = ''): { code: number | null; out: string; err: string } {
  const done = spawnSync(process.execPath, [join(SERVICE_ROOT, 'bin', 'ragdb.mjs'), ...args], { encoding: 'utf8', windowsHide: true, timeout: 60_000, input, env: { ...process.env, ...env } })
  return { code: done.status, out: done.stdout, err: done.stderr }
}

beforeAll(async () => {
  temp = await createTempHome('ragdb-search-bin-')
  work = createTempDir('ragdb-search-bin-work-')
  env = { ...(temp.env as Record<string, string>), RAGDB_EMBEDDER: 'fake', RAGDB_SURVEY_SANDBOX: work.path }
  put('loan-api/docs/연체 안내.md', '# 연체 안내\n\n반납일을 넘기면 하루에 100원의 연체료가 붙습니다.\n')
  put('loan-api/docs/열람실 이용.md', '# 열람실 이용\n\n열람실은 오전 9시에 열고 오후 10시에 닫습니다.\n')
  put('loan-api/src/fee.ts', '// 연체료 계산\nexport function calcLateFee(days: number): number {\n  return days * 100\n}\n')
  await within(async (services, scope) => {
    const source = unwrap(await services.ingest.registerSource(scope, { path: work.path }))
    const batch = unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, source.sourceId))
    unwrap(await services.jobs.runner.drain(scope, { batchId: batch.batchId }))
  })
}, 120_000)

afterAll(async () => {
  work.cleanup()
  await temp.cleanup()
})

describe('꺼져 있을 때', () => {
  it('출력이 낱말 검색 그대로이고, 방식 · 종류 · 경로를 줘도 됩니다', async () => {
    const expected = await within(async (services, scope) => {
      const found = unwrap(await services.search.search(scope, { q: '연체료', limit: 20 }))
      expect(found.total).toBe(2)
      return [`'연체료' — ${found.total}건`, ...found.hits.flatMap((hit) => [`${hit.itemId}  ${hit.path}`, ...hit.snippets.map((one) => `    ${one.line}번째 줄: ${one.text.replace(/\s+/g, ' ').trim()}`)]), ''].join('\n')
    })
    for (const args of [['search', '연체료'], ['search', '연체료', '--mode', 'words']]) expect(ragdb(args)).toEqual({ code: 0, out: expected, err: '' })
    const code = ragdb(['search', '연체료', '--kind', 'code'])
    expect([code.code, code.err, code.out.split('\n')[0], code.out.includes('fee.ts'), code.out.includes('연체 안내.md')]).toEqual([0, '', "'연체료' — 1건", true, false])
    expect(ragdb(['search', '연체료', '--path', 'DOCS\\연체']).out.split('\n')[0]).toBe("'연체료' — 1건")
  }, 120_000)

  it('섞어 달라고 하면 낱말로 찾고 까닭을 표준 오류에 한 줄로 적으며 0 으로 끝납니다', () => {
    const mixed = ragdb(['search', '연체료', '--mode', 'mixed'])
    expect([mixed.code, mixed.err, mixed.out.split('\n')[0]]).toEqual([0, '뜻으로 찾기가 꺼져 있어 낱말로만 찾았습니다.\n', "'연체료' — 2건"])
  }, 60_000)

  it('틀린 선택은 2, 없는 프로젝트는 1 로 끝납니다', () => {
    expect(ragdb(['search', '연체료', '--mode', 'meaning']).code).toBe(2)
    expect(ragdb(['search', '연체료', '--kind', '코드']).code).toBe(2)
    const none = ragdb(['search', '연체료', '--project', '없는 프로젝트'])
    expect([none.code, none.out]).toEqual([1, ''])
    expect(ragdb(['eval-search']).code).toBe(2)
  }, 120_000)
})

describe('켜져 있을 때', () => {
  beforeAll(async () => {
    await within(async (services, scope) => {
      const embedding = embeddingOf(services.embedder)
      await embedding?.configure(scope, { provider: 'fake' })
      expect(await embedding?.sync(scope, { budgetMs: 60_000 })).toMatchObject({ embedded: 3, pending: 0 })
      const project = await services.store.db.selectFrom('project').selectAll().executeTakeFirstOrThrow()
      const fee = await services.store.db.selectFrom('item').select('id').where('file_name', '=', '연체 안내.md').executeTakeFirstOrThrow()
      await services.store.write(async (trx) => {
        await trx.insertInto('project').values({ ...project, id: 'prj_loan' as never, name: '대출 관리', is_default: 0 }).execute()
        const link = await trx.selectFrom('project_item').selectAll().where('item_id', '=', fee.id).executeTakeFirstOrThrow()
        await trx.insertInto('project_item').values({ ...link, project_id: 'prj_loan' as never }).execute()
      })
    })
  }, 60_000)

  it('방식을 주지 않아도 섞어 찾고 0 으로 끝납니다. words 를 주면 낱말로만 찾습니다', () => {
    for (const args of [['search', '열람실은 몇 시에 닫습니까'], ['search', '열람실은 몇 시에 닫습니까', '--mode', 'mixed']]) {
      const found = ragdb(args)
      expect([found.code, found.err]).toEqual([0, ''])
      expect(found.out).toMatch(/^'열람실은 몇 시에 닫습니까' — \d건 \(뜻으로 견준 글 3\/3\)\nitm_\S+ {2}\S*loan-api\/docs\/열람실 이용\.md {2}\[낱말\+뜻\]\n {4}\d+번째 줄: /)
    }
    expect(ragdb(['search', '열람실', '--mode', 'words']).out).not.toContain('뜻으로 견준 글')
  }, 120_000)

  it('프로젝트를 이름이나 ID 로 고르면 그 안에서만 찾습니다', () => {
    for (const project of ['대출 관리', 'prj_loan']) {
      const found = ragdb(['search', '열람실', '--project', project])
      expect([found.code, found.out.includes('뜻으로 견준 글 1/1'), found.out.includes('연체 안내.md'), found.out.includes('열람실 이용.md')]).toEqual([0, true, true, false])
    }
  }, 120_000)

  it('eval-search 가 셋을 재고 0 으로 끝납니다', () => {
    const file = join(temp.root, 'questions.jsonl')
    writeFileSync(file, '{"q":"열람실은 몇 시에 닫습니까","want":["열람실 이용.md"]}\n')
    const done = ragdb(['eval-search', file])
    expect([done.code, done.err]).toEqual([0, ''])
    for (const name of ['낱말', '뜻', '섞어서']) expect(done.out).toMatch(new RegExp(`^${name}: 맞음 @1 100%`, 'm'))
  }, 60_000)

  it('mcp 의 search_meaning 이 뜻으로 찾아 답하고, 입력이 닫히면 0 으로 끝납니다', () => {
    const ask = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'test-claude' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_meaning', arguments: { query: '열람실은 몇 시에 닫습니까' } } },
    ]
    const done = ragdb(['mcp'], ask.map((one) => `${JSON.stringify(one)}\n`).join(''))
    const answers = done.out.trim().split('\n').map((line) => JSON.parse(line) as Record<string, any>)
    expect([done.code, answers.length]).toEqual([0, 2])
    expect(answers[1]?.result.content[0].text).toMatch(/뜻으로 견준 글 3\/3[\s\S]*열람실 이용\.md {2}\[낱말\+뜻\]/)
  }, 60_000)
})

it('eval/library 로 재는 스크립트가 가짜 임베딩으로 끝까지 돕니다', () => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', join(SERVICE_ROOT, 'scripts', 'eval-search.ts'), '--fake'], { encoding: 'utf8', windowsHide: true, timeout: 90_000 })
  expect([done.status, done.stderr]).toEqual([0, ''])
  expect(done.stdout.match(/질문 20개 · 뜻으로 견준 글 60\/60/g)).toHaveLength(2)
  expect(done.stdout).not.toContain('답으로 적은 자료가 없어')
}, 120_000)
