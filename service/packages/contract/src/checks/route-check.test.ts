/**
 * contract:test 의 몸통(checkCompatRoutes) — 앱에 등록된 호환 요청을 불러 응답을 스키마로 검사합니다.
 * 여기서는 fastify 없이 AppLike 모양의 대역으로 판정 규칙을 시험합니다(contract 는 다른 꾸러미를 가져오지 않습니다).
 * 실제 서버 앱을 넣어 돌리는 것은 `contract:test` 입니다.
 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkCompatRoutes, exitCodeOf, formatRouteReport, type AppLike, type InjectResponse } from '../../check/route-check.ts'
import { COMPAT_ROUTES, fillPath, routesUsing, type CompatRoute } from '../../check/routes.ts'
import { createValidator, defaultValidator } from '../../check/validate.ts'
import { CONTRACT_ROOT, makeTempDir, removeTempDir, STRIP_TYPES_ARGV } from '../../scripts/lib/paths.ts'

const temps: string[] = []
afterAll(() => {
  for (const dir of temps) removeTempDir(dir)
})

function json(statusCode: number, body: unknown): InjectResponse {
  return { statusCode, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) }
}

const NOT_FOUND = json(404, { message: '없는 주소입니다.' })

/** 주소 → 응답 표로 도는 앱 대역. 표에 없는 주소는 404. registered 를 주면 hasRoute 도 냅니다 */
function stubApp(responses: Record<string, InjectResponse>, registered?: readonly string[]): AppLike & { calls: string[] } {
  const calls: string[] = []
  const app: AppLike & { calls: string[] } = {
    calls,
    inject: async (options) => {
      calls.push(`${options.method} ${options.url}`)
      return responses[`${options.method} ${options.url}`] ?? NOT_FOUND
    },
  }
  if (registered !== undefined) app.hasRoute = (options) => registered.includes(`${options.method} ${options.url}`)
  return app
}

const summary = {
  scene: 'empty',
  projects: [{ id: 'prj_library_loans', name: '도서관 대출 관리', itemCount: 0 }],
  counts: { sources: 0, rawItems: 0, curatedItems: 0, questions: 0, outbox: 0, categoriesConfirmed: 0, categoryCandidates: 0, datasets: 0, portalConnected: 0, members: 1 },
  job: null,
}

const SUMMARY_ONLY = COMPAT_ROUTES.filter((route) => route.id === 'summary')

/** 목록과 상세 한 쌍(작은 스키마) — 주소에 ID 가 들어가는 요청의 흐름을 시험합니다 */
const loanValidator = createValidator({
  definitions: {
    LoanList: { type: 'object', properties: { loans: { type: 'array', items: { $ref: '#/definitions/Loan' } } }, required: ['loans'], additionalProperties: false },
    Loan: { type: 'object', properties: { id: { type: 'string', pattern: '^loan_' }, lateFee: { type: 'number' } }, required: ['id', 'lateFee'], additionalProperties: false },
  },
})
const LOAN_ROUTES: CompatRoute[] = [
  { id: 'loans', method: 'GET', path: '/api/loans', response: 'LoanList', stage: 'first' },
  { id: 'loan', method: 'GET', path: '/api/loans/:loanId', response: 'Loan', stage: 'first', param: { name: 'loanId', listRoute: 'loans', pick: ['loans', 0, 'id'], missing: 'loan_missing' } },
]
const LOAN_REGISTERED = ['GET /api/loans', 'GET /api/loans/:loanId']

describe('호환 요청의 표', () => {
  it('화면의 훅이 부르는 요청 27개가 있고, 응답 정의가 모두 스키마에 있습니다', () => {
    expect(COMPAT_ROUTES).toHaveLength(27)
    expect(new Set(COMPAT_ROUTES.map((route) => route.id)).size).toBe(27)
    const validator = defaultValidator()
    for (const route of COMPAT_ROUTES) {
      expect(route.path.startsWith('/api/'), route.path).toBe(true)
      expect(validator.has(route.response), route.response).toBe(true)
      if (route.request !== undefined) expect(validator.has(route.request), route.request).toBe(true)
      if (route.param !== undefined) expect(COMPAT_ROUTES.some((other) => other.id === route.param?.listRoute), route.id).toBe(true)
    }
    expect(routesUsing('Summary').map((route) => route.path)).toEqual(['/api/summary'])
    expect(fillPath('/api/items/:itemId', 'itemId', 'itm_반납 기록')).toBe('/api/items/itm_%EB%B0%98%EB%82%A9%20%EA%B8%B0%EB%A1%9D')
  })
})

describe('checkCompatRoutes — 빈 구현 상태', () => {
  it('등록된 요청이 하나도 없으면 건너뜀만 보고하고 오류 없이 끝납니다(hasRoute 가 있는 앱)', async () => {
    const app = stubApp({}, [])
    const report = await checkCompatRoutes(app)
    expect(report.counts).toEqual({ pass: 0, fail: 0, skipped: 27 })
    expect(report.ok).toBe(true)
    expect(exitCodeOf(report)).toBe(0)
    expect(app.calls).toEqual([])
    const lines = formatRouteReport(report)
    expect(lines.filter((line) => line.includes('[건너뜀]'))).toHaveLength(27)
    expect(lines.at(-1)).toContain('건너뜀만 보고합니다')
  })

  it('hasRoute 가 없는 앱은 404 를 등록되지 않음으로 봅니다', async () => {
    const report = await checkCompatRoutes(stubApp({}))
    expect(report.counts.pass).toBe(0)
    expect(report.counts.fail).toBe(0)
    expect(report.counts.skipped).toBe(27)
    expect(exitCodeOf(report)).toBe(0)
  })

  it("등록됐지만 구현이 비어 '막힘'(501·503)으로 답하면 건너뜁니다", async () => {
    const blocked = json(501, { message: '막힘 — 아직 구현되지 않음: queries.listItems' })
    const app = stubApp({ 'GET /api/summary': blocked, 'GET /api/loans': json(503, { message: '막힘' }), 'GET /api/loans/loan_missing': blocked }, ['GET /api/summary', ...LOAN_REGISTERED])
    const first = await checkCompatRoutes(app, { routes: SUMMARY_ONLY })
    expect(first.counts).toEqual({ pass: 0, fail: 0, skipped: 1 })
    expect(first.checks[0]?.reason).toContain('막힘(501)')
    const second = await checkCompatRoutes(app, { routes: LOAN_ROUTES, validator: loanValidator })
    expect(second.counts.fail).toBe(0)
    expect(second.counts.pass).toBe(0)
    expect(second.ok).toBe(true)
  })

  it('엄격 모드에서는 첫 구현에서 내기로 한 요청이 건너뛰어진 것을 실패로 봅니다', async () => {
    const report = await checkCompatRoutes(stubApp({}, []), { strict: true })
    expect(report.ok).toBe(false)
    expect(exitCodeOf(report)).toBe(1)
    expect(report.skippedFirstStage).toHaveLength(COMPAT_ROUTES.filter((route) => route.stage === 'first').length)
    expect(report.skippedFirstStage).not.toContain('GET /api/dialogues')
    expect(formatRouteReport(report).join('\n')).toContain('엄격 모드에서는 실패')
  })
})

describe('checkCompatRoutes — 응답의 판정', () => {
  it('스키마에 맞는 응답은 통과합니다', async () => {
    const report = await checkCompatRoutes(stubApp({ 'GET /api/summary': json(200, summary) }, ['GET /api/summary']), { routes: SUMMARY_ONLY })
    expect(report.counts).toEqual({ pass: 1, fail: 0, skipped: 0 })
    expect(report.ok).toBe(true)
  })

  it('남는 칸과 빠진 칸이 있으면 실패하고 자리를 보고합니다', async () => {
    const { job: _job, ...rest } = summary
    const report = await checkCompatRoutes(stubApp({ 'GET /api/summary': json(200, { ...rest, reservations: 2 }) }, ['GET /api/summary']), { routes: SUMMARY_ONLY })
    expect(report.counts.fail).toBe(1)
    expect(report.checks[0]?.errors.map((issue) => issue.message).sort()).toEqual(['남는 칸입니다: reservations', '칸이 없습니다: job'])
    expect(exitCodeOf(report)).toBe(1)
    expect(formatRouteReport(report).join('\n')).toContain('(뿌리): 남는 칸입니다: reservations')
  })

  it('전송 약속을 어긴 응답은 실패입니다(204, JSON 이 아닌 본문, 등록됐는데 404, 500)', async () => {
    const cases: Array<[InjectResponse, RegExp]> = [
      [{ statusCode: 204, headers: {}, body: '' }, /200 이 아닙니다: 204/],
      [{ statusCode: 200, headers: { 'content-type': 'text/plain' }, body: JSON.stringify(summary) }, /application\/json 이 아닙니다/],
      [{ statusCode: 200, headers: { 'content-type': 'application/json' }, body: '{연체료' }, /JSON 으로 읽히지 않습니다/],
      [NOT_FOUND, /200 이 아닙니다: 404/],
      [json(500, { message: '장부를 열지 못했습니다.' }), /200 이 아닙니다: 500 — 장부를 열지 못했습니다/],
    ]
    for (const [response, reason] of cases) {
      const report = await checkCompatRoutes(stubApp({ 'GET /api/summary': response }, ['GET /api/summary']), { routes: SUMMARY_ONLY })
      expect(report.counts).toEqual({ pass: 0, fail: 1, skipped: 0 })
      expect(report.checks[0]?.reason).toMatch(reason)
    }
  })

  it('조건을 붙인 주소도 부르고, 머리글을 그대로 넘깁니다', async () => {
    const seen: Array<Record<string, string> | undefined> = []
    const routes: CompatRoute[] = [{ ...SUMMARY_ONLY[0]!, samples: ['/api/summary?project=prj_library_loans'] }]
    const app: AppLike = {
      hasRoute: () => true,
      inject: async (options) => {
        seen.push(options.headers)
        return json(200, summary)
      },
    }
    const report = await checkCompatRoutes(app, { routes, headers: { 'x-project': 'prj_library_loans' } })
    expect(report.checks.map((check) => check.url)).toEqual(['/api/summary', '/api/summary?project=prj_library_loans'])
    expect(report.counts.pass).toBe(2)
    expect(seen).toEqual([{ 'x-project': 'prj_library_loans' }, { 'x-project': 'prj_library_loans' }])
  })

  it('주소에 ID 가 들어가는 요청: 없는 ID 에는 404 와 { message }, 있는 ID 는 목록에서 얻어 검사합니다', async () => {
    const app = stubApp(
      {
        'GET /api/loans': json(200, { loans: [{ id: 'loan_01', lateFee: 300 }] }),
        'GET /api/loans/loan_01': json(200, { id: 'loan_01', lateFee: 300 }),
        'GET /api/loans/loan_missing': json(404, { message: '그런 대출 기록이 없습니다.' }),
      },
      LOAN_REGISTERED,
    )
    const report = await checkCompatRoutes(app, { routes: LOAN_ROUTES, validator: loanValidator })
    expect(report.checks.map((check) => `${check.outcome} ${check.url}`)).toEqual(['pass /api/loans', 'pass /api/loans/loan_missing', 'pass /api/loans/loan_01'])
    expect(report.ok).toBe(true)
  })

  it('없는 ID 에 200 이나 { message } 가 아닌 본문으로 답하면 실패입니다', async () => {
    const base = { 'GET /api/loans': json(200, { loans: [] }) }
    const ok200 = await checkCompatRoutes(stubApp({ ...base, 'GET /api/loans/loan_missing': json(200, { id: 'loan_missing', lateFee: 0 }) }, LOAN_REGISTERED), { routes: LOAN_ROUTES, validator: loanValidator })
    expect(ok200.checks.find((check) => check.outcome === 'fail')?.reason).toContain('없는 ID 에는 404 여야 합니다: 200')
    const wrongBody = await checkCompatRoutes(stubApp({ ...base, 'GET /api/loans/loan_missing': json(404, { error: '없음' }) }, LOAN_REGISTERED), { routes: LOAN_ROUTES, validator: loanValidator })
    expect(wrongBody.checks.find((check) => check.outcome === 'fail')?.reason).toContain('{ message } 모양이 아닙니다')
  })

  it('목록이 비어 있으면 있는 ID 의 응답은 확인하지 못했다고 적습니다(통과로 세지 않습니다)', async () => {
    const app = stubApp({ 'GET /api/loans': json(200, { loans: [] }), 'GET /api/loans/loan_missing': json(404, { message: '없습니다.' }) }, LOAN_REGISTERED)
    const report = await checkCompatRoutes(app, { routes: LOAN_ROUTES, validator: loanValidator })
    expect(report.checks.map((check) => check.outcome)).toEqual(['pass', 'pass', 'skipped'])
    expect(report.checks[2]?.reason).toContain('확인하지 못했습니다')
  })

  it('상태를 바꾸는 요청은 있는 ID 로 부르지 않습니다', async () => {
    const answer = COMPAT_ROUTES.filter((route) => route.id === 'questions' || route.id === 'answer')
    const app = stubApp(
      { 'GET /api/questions': json(200, {}), 'POST /api/questions/q_contract_check_missing/answer': json(404, { message: '그런 질문이 없습니다.' }) },
      ['GET /api/questions', 'POST /api/questions/:questionId/answer'],
    )
    const report = await checkCompatRoutes(app, { routes: answer })
    expect(app.calls.filter((call) => call.startsWith('POST'))).toEqual(['POST /api/questions/q_contract_check_missing/answer'])
    expect(report.checks.at(-1)?.reason).toContain('상태를 바꾸는 요청')
  })

  it("첫 구현에서 내지 않기로 한 요청이 404 와 { message } 로 답하면 건너뜀, 첫 구현의 요청이면 실패입니다", async () => {
    const dialogues = COMPAT_ROUTES.filter((route) => route.id === 'dialogues')
    const later = await checkCompatRoutes(stubApp({ 'GET /api/dialogues': json(404, { message: '대화 대본은 예시 화면에만 있습니다.' }) }, ['GET /api/dialogues']), { routes: dialogues, strict: true })
    expect(later.counts).toEqual({ pass: 0, fail: 0, skipped: 1 })
    expect(later.ok).toBe(true)
    const badBody = await checkCompatRoutes(stubApp({ 'GET /api/dialogues': { statusCode: 404, headers: {}, body: 'Not Found' } }, ['GET /api/dialogues']), { routes: dialogues })
    expect(badBody.counts.fail).toBe(1)
    const first = await checkCompatRoutes(stubApp({ 'GET /api/summary': json(404, { message: '없습니다.' }) }, ['GET /api/summary']), { routes: SUMMARY_ONLY })
    expect(first.counts.fail).toBe(1)
  })
})

describe('contract:test 명령 — 앱 공장을 받아 돌립니다', () => {
  const SCRIPT = join(CONTRACT_ROOT, 'scripts', 'contract-test.ts')

  function writeFactory(body: string): string {
    const dir = makeTempDir('ragdb-contract-factory-')
    temps.push(dir)
    const file = join(dir, 'factory.mjs')
    writeFileSync(file, body)
    return file
  }

  function run(args: string[]) {
    const result = spawnSync(process.execPath, [...STRIP_TYPES_ARGV, SCRIPT, ...args], { encoding: 'utf8', shell: false, windowsHide: true })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  }

  it('요청이 하나도 등록되지 않은 앱(빈 구현)에서는 건너뜀만 보고하고 끝 번호 0 으로 끝납니다', () => {
    const factory = writeFactory(`
      export async function createContractApp(context) {
        if (typeof context.home !== 'string' || context.env.RAGDB_HOME !== context.home) throw new Error('임시 데이터 폴더를 받지 못했습니다')
        return { app: { hasRoute: () => false, inject: async () => ({ statusCode: 404, headers: {}, body: '' }) } }
      }
    `)
    const result = run(['--factory', factory])
    expect(result.output).toContain('통과 0 · 실패 0 · 건너뜀 27 (요청 27개)')
    expect(result.output).toContain('건너뜀만 보고합니다')
    expect(result.status).toBe(0)
  }, 60_000)

  it('스키마에 맞지 않는 응답이 있으면 끝 번호 1, 공장이 없으면 돌리지 못했다고 알립니다', () => {
    const factory = writeFactory(`
      export async function loanApp() {
        return {
          app: {
            hasRoute: (options) => options.url === '/api/summary',
            inject: async () => ({ statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scene: 'empty' }) }),
          },
          close: async () => {},
        }
      }
    `)
    const failed = run(['--factory', `${factory}#loanApp`])
    expect(failed.output).toContain('[실패] GET /api/summary — Summary 스키마에 맞지 않습니다(3건)')
    expect(failed.status).toBe(1)
    const missing = run(['--factory', `${factory}#noSuchFactory`])
    expect(missing.output).toContain('앱 공장을 찾지 못했습니다')
    expect(missing.status).toBe(1)
    expect(run(['--factory']).status).toBe(2)
  }, 60_000)
})
