import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore } from '@ragdb/store'
import { createTempDir, createTempHome, type TempHome } from '@ragdb/testkit'
import { DEFAULT_EXCLUSION_RULES } from '@ragdb/core'
import { EXIT, runCli, type CliIo } from './cli.ts'

let temp: TempHome
let out: string[]
let err: string[]
let io: CliIo

beforeEach(async () => {
  temp = await createTempHome('ragdb-cli-')
  out = []
  err = []
  io = { env: temp.env, out: (line) => out.push(line), err: (line) => err.push(line), waitForStop: async () => {} }
})

afterEach(async () => {
  await temp.cleanup()
})

describe('ragdb init', () => {
  it('두 번 돌려도 작업 공간 1 · 소유자 1 · 기본 프로젝트 1 · 기본 제외 규칙 한 벌', async () => {
    expect(await runCli(['init'], io)).toBe(EXIT.ok)
    expect(out.join('\n')).toContain('작업 공간을 새로 만들었습니다.')
    out.length = 0
    expect(await runCli(['init'], io)).toBe(EXIT.ok)
    expect(out.join('\n')).toContain('이미 있는 작업 공간을 그대로 씁니다.')
    expect(out.join('\n')).toContain('이번에 0개를 넣었습니다.')

    const store = await openStore(temp.home)
    try {
      const count = async (table: 'workspace' | 'member' | 'membership' | 'project' | 'rule'): Promise<number> =>
        (await store.db.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n
      expect(await count('workspace')).toBe(1)
      expect(await count('member')).toBe(1)
      expect(await count('membership')).toBe(1)
      expect(await count('project')).toBe(1)
      expect(await count('rule')).toBe(DEFAULT_EXCLUSION_RULES.length)
      const owners = await store.db.selectFrom('membership').select('role').execute()
      expect(owners).toEqual([{ role: 'owner' }])
      const defaults = await store.db.selectFrom('project').select('is_default').execute()
      expect(defaults).toEqual([{ is_default: 1 }])
      const keys = await store.db.selectFrom('rule').select('key').where('default_exclusion', '=', 1).execute()
      expect(keys.map((row) => row.key).sort()).toEqual(DEFAULT_EXCLUSION_RULES.map((rule) => rule.key).sort())
    } finally {
      await store.close()
    }
  })
})

describe('ragdb doctor', () => {
  it('데이터 폴더가 없어도 돌고 아무것도 만들지 않습니다', async () => {
    const empty = await createTempHome('ragdb-cli-empty-')
    try {
      const missing = join(empty.root, 'not-yet')
      expect(await runCli(['doctor'], { ...io, env: { RAGDB_HOME: missing } })).toBe(EXIT.ok)
      expect(existsSync(missing)).toBe(false)
      expect(out.join('\n')).toContain('데이터 폴더가 아직 없습니다')
    } finally {
      await empty.cleanup()
    }
  })

  it('Node · git · SQLite 판, FTS5, 데이터 폴더, 부품의 구현 여부를 적습니다', async () => {
    await runCli(['init'], io)
    out.length = 0
    expect(await runCli(['doctor'], io)).toBe(EXIT.ok)
    const text = out.join('\n')
    expect(text).toContain(`Node ${process.version}`)
    expect(text).toMatch(/git \d+\.\d+|git 을 찾지 못했습니다/)
    expect(text).toMatch(/SQLite \d+\.\d+\.\d+ \(better-sqlite3 /)
    expect(text).toContain('FTS5 를 쓸 수 있습니다.')
    expect(text).toContain(`데이터 폴더: ${temp.root}`)
    expect(text).toContain('장부: 이주 14개 적용')
    expect(text).toContain('작업 공간 1개 · 수집 경로 0개 · 자료 0건')
    for (const part of ['blobstore', 'ingest', 'jobs', 'extract', 'search', 'queries']) expect(text).toContain(part)
  })
})

describe('ragdb serve', () => {
  /** serve 는 늘 잠급니다. 시험의 요청은 데이터 폴더의 열쇠를 Bearer 로 실어 보냅니다 */
  const unlocked = (): Record<string, string> => ({ authorization: `Bearer ${readFileSync(join(temp.root, 'access-key'), 'utf8').trim()}` })

  it('잠금: 열쇠 없이는 401, 열쇠가 든 주소로 열면 쿠키가 심기고 그 쿠키로 통과합니다. 화면 주소(/)는 잠그지 않습니다', async () => {
    const seen: Record<string, unknown> = {}
    const code = await runCli(['serve', '--port', '0', '--web-dir', join(temp.root, 'no-web')], {
      ...io,
      waitForStop: async (url) => {
        const line = out.find((text) => text.includes('/api/v1/unlock?key=')) ?? ''
        const bare = await fetch(`${url}/api/summary`)
        seen.bare = [bare.status, await bare.json()]
        seen.wrong = (await fetch(`${url}/api/v1/unlock?key=${'0'.repeat(64)}`, { redirect: 'manual' })).status
        const opened = await fetch(line.trim(), { redirect: 'manual' })
        const cookie = (opened.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
        seen.opened = [opened.status, opened.headers.get('location'), /^ragdb_access_\d+=[0-9a-f]{64}$/.test(cookie), /HttpOnly; SameSite=Strict/.test(opened.headers.get('set-cookie') ?? '')]
        seen.withCookie = (await fetch(`${url}/api/summary`, { headers: { cookie } })).status
        seen.cookieIsNotKey = !line.includes(cookie.split('=')[1] ?? 'x')
        seen.state = await (await fetch(`${url}/api/v1/lock`)).json()
        const page = await fetch(`${url}/`)
        seen.page = [page.status, (page.headers.get('content-type') ?? '').startsWith('text/html'), (await page.text()).includes('npm run build:real')]
      },
    })
    expect(code).toBe(EXIT.ok)
    expect(seen).toEqual({
      bare: [401, { message: '잠겨 있습니다. 서버를 띄운 창에 나온 주소(열쇠가 든 주소)로 한 번 열어 주세요.' }],
      wrong: 401,
      opened: [302, '/', true, true],
      withCookie: 200,
      cookieIsNotKey: true,
      state: { enabled: true, unlocked: false },
      page: [200, true, true],
    })
    // 열쇠는 데이터 폴더의 파일에 있고, 다시 띄워도 같은 열쇠입니다.
    const key = readFileSync(join(temp.root, 'access-key'), 'utf8').trim()
    out.length = 0
    await runCli(['serve', '--port', '0'], io)
    expect(out.join('\n')).toContain(`/api/v1/unlock?key=${key}`)
    expect(out.join('\n')).not.toContain('열쇠를 새로 만들었습니다')
  })

  it('127.0.0.1 에만 묶이고, 없는 주소에는 404 와 { message } 를 냅니다', async () => {
    let seen: { url: string; status: number; body: unknown } | null = null
    const code = await runCli(['serve', '--port', '0'], {
      ...io,
      waitForStop: async (url) => {
        const response = await fetch(`${url}/api/none`, { headers: unlocked() })
        seen = { url, status: response.status, body: await response.json() }
      },
    })
    expect(code).toBe(EXIT.ok)
    expect(seen).toMatchObject({ status: 404, body: { message: '없는 주소입니다: GET /api/none' } })
    expect((seen as unknown as { url: string }).url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(out.join('\n')).toContain('서버를 멈췄습니다.')
    expect(await runCli(['serve', '--port', '70000'], io)).toBe(EXIT.usage)
  })

  /** 떠 있는 서버에 Origin 을 붙인 읽기 요청을 보내 상태와 CORS 머리글을 적습니다 */
  const probe = async (url: string, origin: string): Promise<[number, string | null]> => {
    const response = await fetch(`${url}/api/summary`, { headers: { origin, ...unlocked() } })
    await response.arrayBuffer()
    return [response.status, response.headers.get('access-control-allow-origin')]
  }

  it('--allow-origin 으로 준 출처만 허용 목록에 들어갑니다(여러 번 줄 수 있음)', async () => {
    const seen: Record<string, [number, string | null]> = {}
    const code = await runCli(['serve', '--port', '0', '--allow-origin', 'http://localhost:5174', '--allow-origin', 'http://127.0.0.1:5174'], {
      ...io,
      waitForStop: async (url) => {
        for (const origin of ['http://localhost:5174', 'http://127.0.0.1:5174', 'http://localhost:9999', 'http://evil.example']) seen[origin] = await probe(url, origin)
      },
    })
    expect([code, err.join(' / ')]).toEqual([EXIT.ok, ''])
    expect(seen).toEqual({
      'http://localhost:5174': [200, 'http://localhost:5174'],
      'http://127.0.0.1:5174': [200, 'http://127.0.0.1:5174'],
      'http://localhost:9999': [403, null],
      'http://evil.example': [403, null],
    })
    expect(out).toContain('허용한 화면 출처: http://localhost:5174, http://127.0.0.1:5174')
  })

  it('--allow-origin 을 주지 않으면 허용한 출처가 없습니다(지금까지와 같음)', async () => {
    let seen: [number, string | null] | null = null
    const code = await runCli(['serve', '--port', '0'], {
      ...io,
      waitForStop: async (url) => {
        seen = await probe(url, 'http://localhost:5174')
      },
    })
    expect(code).toBe(EXIT.ok)
    expect(seen).toEqual([403, null])
    expect(out.join('\n')).not.toContain('허용한 화면 출처')
  })

  it('--allow-origin 은 이 PC의 주소만 받습니다: 틀린 값은 끝 번호 2 이고 서버를 띄우지 않습니다', async () => {
    const bad = ['https://localhost:5174', 'http://evil.example:5174', 'http://localhost', 'http://127.0.0.1', '*', 'http://*:5174', 'localhost:5174', 'http://localhost:5174/', 'http://localhost:5174/app', 'http://localhost:0', 'http://localhost:70000', 'http://192.168.0.10:5174', 'http://localhost.evil.example:5174', '']
    for (const value of bad) {
      out.length = 0
      err.length = 0
      let started = false
      const code = await runCli(['serve', '--port', '0', '--allow-origin', 'http://localhost:5174', '--allow-origin', value], {
        ...io,
        waitForStop: async () => {
          started = true
        },
      })
      expect([value, code, started]).toEqual([value, EXIT.usage, false])
      expect(err[0]).toBe(`--allow-origin 은 이 PC의 주소만 받습니다(예: http://localhost:5174): ${value}`)
      expect(out.join('\n')).not.toContain('서버가 떴습니다')
    }
    // 데이터 폴더도 만들지 않았습니다(검사가 조립보다 먼저입니다).
    expect(existsSync(join(temp.root, 'workspace.db'))).toBe(false)
  })
})

describe('명령 틀', () => {
  it('ingest · items · search · reindex 가 실제로 돌고 0 으로 끝납니다(막힌 부품 없음)', async () => {
    await runCli(['init'], io)
    // 지어낸 작은 폴더를 넣습니다(끝에서 끝까지의 자세한 확인은 e2e 가 합니다).
    const dir = createTempDir('ragdb-cli-src-')
    try {
      mkdirSync(join(dir.path, '규정'))
      writeFileSync(join(dir.path, '규정', '연체료 규정.md'), '# 연체료 규정\n\n반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.\n')
      writeFileSync(join(dir.path, 'member_grade.py'), 'def member_grade(loans: int) -> str:\n    return "우수 회원" if loans > 50 else "일반 회원"\n')
      writeFileSync(join(dir.path, 'Thumbs.db'), 'x')

      out.length = 0
      expect([await runCli(['ingest', dir.path], io), err.join(' / ')]).toEqual([EXIT.ok, ''])
      const ingested = out.join('\n')
      expect(ingested).toContain('훑음 3 = 받음 2 + 이미 있음 0 + 제외 1 + 받지 않음 0')
      expect(ingested).toContain('읽기: 글을 읽음 2 · 파일 정보만 0 · 읽기 실패 0')
      expect(ingested).toContain('색인: 낱말 색인에 든 자료 2')

      out.length = 0
      expect(await runCli(['items'], io)).toBe(EXIT.ok)
      expect(out.join('\n')).toContain('자료 2건')
      expect(out.join('\n')).toContain('규정/연체료 규정.md')

      out.length = 0
      expect(await runCli(['search', '연체료'], io)).toBe(EXIT.ok)
      expect(out.join('\n')).toContain("'연체료' — 1건")
      expect(out.join('\n')).toContain('규정/연체료 규정.md')

      out.length = 0
      expect(await runCli(['reindex'], io)).toBe(EXIT.ok)
      expect(out.join('\n')).toContain('단위 2개')
      expect(err).toEqual([])

      // --storage reference: 위치만 기억으로 바꿔 넣으면 보관소에 새로 복사하지 않습니다
      out.length = 0
      expect(await runCli(['ingest', dir.path, '--storage', 'reference', '--rehash'], io)).toBe(EXIT.ok)
      expect(out.join('\n')).toContain('훑음 3 = 받음 0 + 이미 있음 2 + 제외 1 + 받지 않음 0')
    } finally {
      dir.cleanup()
    }
  }, 120_000)

  it('없는 경로를 넣으면 실패(1)로 끝나고 까닭을 적습니다', async () => {
    await runCli(['init'], io)
    expect(await runCli(['ingest', join(temp.root, '없는-폴더')], io)).toBe(EXIT.failed)
    expect(err.join('\n')).toContain('not_found')
  })

  it('장부가 없으면 init 을 먼저 하라고 알리고 실패(1)로 끝납니다', async () => {
    expect(await runCli(['items'], io)).toBe(EXIT.failed)
    expect(err.join('\n')).toContain('not_found')
  })

  it('쓰는 법이 틀리면 2 로 끝나고 쓰는 법을 적습니다', async () => {
    expect(await runCli([], io)).toBe(EXIT.usage)
    expect(await runCli(['nope'], io)).toBe(EXIT.usage)
    expect(await runCli(['ingest'], io)).toBe(EXIT.usage)
    expect(await runCli(['ingest', 'a', '--storage', 'move'], io)).toBe(EXIT.usage)
    expect(await runCli(['search'], io)).toBe(EXIT.usage)
    expect(await runCli(['items', '--nope'], io)).toBe(EXIT.usage)
    expect(await runCli(['help'], io)).toBe(EXIT.ok)
    expect(err.join('\n')).toContain('쓰는 법: ragdb <명령> [선택]')
  })
})

describe('ragdb mcp', () => {
  /** 메시지를 넣고 입력을 닫습니다. 끝 번호와 표준 출력에 나온 줄을 돌려줍니다 */
  async function mcp(args: string[], messages: unknown[] = [], env = temp.env): Promise<{ code: number; answers: Array<Record<string, any>> }> {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const chunks: Buffer[] = []
    stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    stdin.end(messages.map((message) => `${JSON.stringify(message)}\n`).join(''))
    const code = await runCli(['mcp', ...args], { ...io, env, stdin, stdout })
    const lines = Buffer.concat(chunks).toString('utf8').split('\n')
    return { code, answers: lines.filter((line) => line !== '').map((line) => JSON.parse(line)) }
  }
  const ask = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'project_guide' } },
  ]

  it('--project 가 틀리면 장부를 열기 전에 쓰는 법 오류로 끝나고, 표준 출력에는 아무것도 쓰지 않습니다', async () => {
    // 데이터 폴더가 없는 자리입니다. 장부를 열었다면 1 로 끝납니다.
    const nowhere = { RAGDB_HOME: join(temp.root, 'not-yet') }
    expect((await mcp([], ask, nowhere)).code).toBe(EXIT.failed)
    for (const args of [['--projet', 'prj_a'], ['prj_a'], ['--project'], ['--project='], ['--project', ''], ['--project', '대출 관리'], ['--project', 'itm_a'], ['--project', 'prj_A'], ['--project', 'prj_a', '--project', 'prj_a'], ['--project', 'prj_a', '남는 것']]) {
      err.length = 0
      expect([args, await mcp(args, ask, nowhere)]).toEqual([args, { code: EXIT.usage, answers: [] }])
      expect(err.join('\n')).toContain('--project <프로젝트 ID>')
    }
    expect(out).toEqual([])
    expect(existsSync(nowhere.RAGDB_HOME)).toBe(false)
  })

  it('없는 프로젝트면 1 로 끝나고 기본 프로젝트로 넘어가지 않으며, 있으면 그 프로젝트의 도구 일곱을 냅니다', async () => {
    expect(await runCli(['init'], io)).toBe(EXIT.ok)
    out.length = 0
    expect(await mcp(['--project', 'prj_ghost'], ask)).toEqual({ code: EXIT.failed, answers: [] })
    expect(err.join('\n')).toContain('프로젝트를 찾지 못했습니다: prj_ghost')

    const store = await openStore(temp.home)
    const workspace = await store.db.selectFrom('workspace').select('id').executeTakeFirstOrThrow()
    await store.write((trx) => trx.insertInto('project').values({ id: 'prj_loan', workspace_id: workspace.id, name: '대출 관리', is_default: 0, created_by: null, created_at: 1 }).execute())
    await store.close()
    const one = await mcp(['--project', 'prj_loan'], ask)
    expect(one.code).toBe(EXIT.ok)
    expect(one.answers[0]?.result.instructions).toContain('프로젝트 하나만')
    expect(one.answers[0]?.result.instructions).not.toContain('대출 관리')
    expect(one.answers[1]?.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['project_guide', 'search_text', 'search_meaning', 'list_items', 'read_item', 'list_sources', 'list_categories'])
    expect(one.answers[2]?.result.content[0].text).toContain('# 대출 관리 — 이 프로젝트를 읽는 법')

    // 옵션이 없으면 전과 같습니다: 도구 여섯, project_guide 는 없는 도구
    const plain = await mcp([], ask)
    expect(plain.code).toBe(EXIT.ok)
    expect(plain.answers[0]?.result.instructions).not.toContain('프로젝트')
    expect(plain.answers[1]?.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['search_text', 'search_meaning', 'list_items', 'read_item', 'list_sources', 'list_categories'])
    expect(plain.answers[2]?.error.code).toBe(-32602)
    expect(out).toEqual([])
  })
})
