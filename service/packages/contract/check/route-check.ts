/**
 * 앱에 등록된 호환 요청을 불러 응답을 스키마로 검사합니다(`contract:test` 의 몸통).
 *
 *     const report = await checkCompatRoutes(app)          // app 은 fastify 의 inject · hasRoute 를 가진 것
 *     for (const line of formatRouteReport(report)) console.log(line)
 *
 * 포트를 열지 않습니다 — 앱의 `inject` 만 씁니다. fastify 를 가져오지 않습니다(contract 는 다른 꾸러미를 가져오지 않습니다).
 * 그래서 앱은 아래의 AppLike 모양으로 받습니다. fastify 의 앱이 그대로 들어맞습니다.
 *
 * 요청 하나의 판정:
 *   건너뜀  등록되지 않은 요청, 구현이 비어 '막힘'(501·503)으로 답한 요청, 확인할 대상(ID)이 없는 요청, 상태를 바꾸는 요청,
 *           첫 구현에서 내지 않기로 한 요청(stage: 'later')이 404 와 { message } 로 답한 것
 *   통과    200 + application/json + 스키마에 맞음. 또는 없는 ID 에 404 + { message }
 *   실패    그 밖의 전부(스키마에 맞지 않음, JSON 이 아님, 204, 등록됐는데 404, 5xx …)
 * strict 를 주면 첫 구현에서 내기로 한 요청(stage: 'first')이 건너뛰어진 것도 실패로 셉니다(완료 확인용).
 */
import { COMPAT_ROUTES, fillPath, type CompatRoute } from './routes.ts'
import { defaultValidator, formatIssues, type ValidationIssue, type Validator } from './validate.ts'

export interface InjectResponse {
  statusCode: number
  headers: Record<string, unknown>
  body: string
}

/** 검사에 필요한 만큼의 앱 모양. fastify 의 FastifyInstance 가 이 모양을 가집니다 */
export interface AppLike {
  inject(options: { method: 'GET' | 'POST'; url: string; headers?: Record<string, string>; payload?: unknown }): Promise<InjectResponse>
  /** 있으면 '등록됐는가'를 이것으로 봅니다. 없으면 404 를 '등록되지 않음'으로 봅니다 */
  hasRoute?(options: { method: 'GET' | 'POST'; url: string }): boolean
}

export type RouteOutcome = 'pass' | 'fail' | 'skipped'

export interface RouteCheck {
  route: CompatRoute
  /** 실제로 부른 주소. 부르지 않았으면 null */
  url: string | null
  outcome: RouteOutcome
  /** 판정의 까닭(한 줄) */
  reason: string
  status: number | null
  /** 스키마에 맞지 않은 자리 */
  errors: ValidationIssue[]
}

export interface RouteReport {
  checks: RouteCheck[]
  counts: Record<RouteOutcome, number>
  /** 건너뛰어진 요청 가운데 첫 구현에서 내기로 한 것 */
  skippedFirstStage: string[]
  strict: boolean
  ok: boolean
}

export interface RouteCheckOptions {
  validator?: Validator
  routes?: readonly CompatRoute[]
  /** 요청마다 붙일 머리글(X-Workspace, X-Project 등). 없으면 서버의 기본값을 씁니다 */
  headers?: Record<string, string>
  strict?: boolean
}

/** '구현이 비어 막힘'으로 보는 상태 번호 */
const BLOCKED_STATUS = new Set([501, 503])

function isJson(response: InjectResponse): boolean {
  return String(response.headers['content-type'] ?? '').includes('application/json')
}

function parseBody(response: InjectResponse): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(response.body) as unknown }
  } catch {
    return { ok: false }
  }
}

function messageOf(response: InjectResponse): string {
  const parsed = parseBody(response)
  if (parsed.ok && parsed.value !== null && typeof parsed.value === 'object' && typeof (parsed.value as { message?: unknown }).message === 'string') {
    return (parsed.value as { message: string }).message
  }
  return response.body.slice(0, 120)
}

function pickFrom(value: unknown, path: ReadonlyArray<string | number>): string | null {
  let at: unknown = value
  for (const key of path) {
    if (at === null || typeof at !== 'object') return null
    at = (at as Record<string | number, unknown>)[key]
  }
  return typeof at === 'string' && at !== '' ? at : null
}

export async function checkCompatRoutes(app: AppLike, options: RouteCheckOptions = {}): Promise<RouteReport> {
  const validator = options.validator ?? defaultValidator()
  const routes = options.routes ?? COMPAT_ROUTES
  const headers = options.headers
  const checks: RouteCheck[] = []
  /** 목록 요청의 응답 본문(주소에 넣을 ID 를 여기서 얻습니다) */
  const listBodies = new Map<string, unknown>()

  const add = (route: CompatRoute, url: string | null, outcome: RouteOutcome, reason: string, status: number | null = null, errors: ValidationIssue[] = []): void => {
    checks.push({ route, url, outcome, reason, status, errors })
  }

  const registeredOf = (route: CompatRoute): boolean | undefined => (app.hasRoute === undefined ? undefined : app.hasRoute({ method: route.method, url: route.path }))

  /** 성공 응답 하나를 검사합니다. 돌려주는 것은 본문(통과했을 때) */
  const checkSuccess = async (route: CompatRoute, url: string, registered: boolean | undefined): Promise<unknown> => {
    const response = await app.inject({ method: 'GET', url, headers })
    const status = response.statusCode
    if (BLOCKED_STATUS.has(status)) {
      add(route, url, 'skipped', `막힘(${status}): ${messageOf(response)}`, status)
      return undefined
    }
    if (status === 404 && registered !== true) {
      add(route, url, 'skipped', '등록되지 않은 요청(404)', status)
      return undefined
    }
    // 첫 구현에서 내지 않기로 한 요청(stage: 'later')은 등록해 두고 404 와 { message } 로 답해도 됩니다(예: 대화 대본).
    if (status === 404 && route.stage === 'later') {
      const parsed = parseBody(response)
      if (isJson(response) && parsed.ok && validator.validate('ErrorBody', parsed.value).ok) {
        add(route, url, 'skipped', `첫 구현에서 내지 않는 요청(404 와 { message }): ${messageOf(response)}`, status)
        return undefined
      }
    }
    if (status !== 200) {
      add(route, url, 'fail', `상태 번호가 200 이 아닙니다: ${status} — ${messageOf(response)}`, status)
      return undefined
    }
    if (!isJson(response)) {
      add(route, url, 'fail', `성공 응답이 application/json 이 아닙니다: ${String(response.headers['content-type'] ?? '없음')}`, status)
      return undefined
    }
    const parsed = parseBody(response)
    if (!parsed.ok) {
      add(route, url, 'fail', '본문이 JSON 으로 읽히지 않습니다', status)
      return undefined
    }
    const result = validator.validate(route.response, parsed.value)
    if (!result.ok) {
      add(route, url, 'fail', `${route.response} 스키마에 맞지 않습니다(${result.errors.length}건)`, status, result.errors)
      return undefined
    }
    add(route, url, 'pass', `${route.response} 스키마에 맞습니다`, status)
    return parsed.value
  }

  /** 없는 ID 로 불러 404 와 { message } 를 확인합니다 */
  const checkMissing = async (route: CompatRoute, url: string, payload: unknown): Promise<void> => {
    const response = await app.inject(route.method === 'POST' ? { method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload } : { method: 'GET', url, headers })
    const status = response.statusCode
    if (BLOCKED_STATUS.has(status)) return add(route, url, 'skipped', `막힘(${status}): ${messageOf(response)}`, status)
    if (status !== 404) return add(route, url, 'fail', `없는 ID 에는 404 여야 합니다: ${status}`, status)
    const parsed = parseBody(response)
    if (!isJson(response) || !parsed.ok) return add(route, url, 'fail', '실패 응답의 본문이 JSON 이 아닙니다', status)
    const result = validator.validate('ErrorBody', parsed.value)
    if (!result.ok) return add(route, url, 'fail', `실패 응답이 { message } 모양이 아닙니다(${result.errors.length}건)`, status, result.errors)
    return add(route, url, 'pass', '없는 ID 에 404 와 { message }', status)
  }

  for (const route of routes) {
    const registered = registeredOf(route)
    if (registered === false) {
      add(route, null, 'skipped', '등록되지 않은 요청')
      continue
    }

    if (route.param === undefined) {
      const body = await checkSuccess(route, route.path, registered)
      if (body !== undefined) listBodies.set(route.id, body)
      // 조건을 붙인 주소는 기본 주소가 통과했을 때만 더 부릅니다(등록되지 않은 요청을 여러 번 세지 않게).
      if (body !== undefined) for (const sample of route.samples ?? []) await checkSuccess(route, sample, registered)
      continue
    }

    const param = route.param
    const missingUrl = fillPath(route.path, param.name, param.missing)
    if (registered === true) await checkMissing(route, missingUrl, route.request === undefined ? undefined : { optionId: 'contract-check' })

    if (route.mutates === true) {
      add(route, null, 'skipped', '상태를 바꾸는 요청이라 있는 ID 로는 부르지 않습니다')
      continue
    }
    const id = pickFrom(listBodies.get(param.listRoute), param.pick)
    if (id === null) {
      if (registered !== true) add(route, null, 'skipped', `확인할 대상이 없습니다(${param.listRoute} 목록에서 ID 를 얻지 못함)`)
      // 등록된 요청은 위에서 없는 ID 의 404 를 이미 확인했습니다. 있는 ID 의 응답은 자료가 생긴 뒤에 확인됩니다.
      else add(route, null, 'skipped', `있는 ID 의 응답은 확인하지 못했습니다(${param.listRoute} 목록이 비어 있음)`)
      continue
    }
    await checkSuccess(route, fillPath(route.path, param.name, id), registered)
  }

  const counts: Record<RouteOutcome, number> = { pass: 0, fail: 0, skipped: 0 }
  for (const check of checks) counts[check.outcome] += 1
  const strict = options.strict === true
  // 요청 하나가 한 번도 통과하지 못하고 건너뛰어지기만 했으면 '건너뛰어진 요청'입니다.
  const skippedFirstStage = routes
    .filter((route) => route.stage === 'first' && !checks.some((check) => check.route.id === route.id && check.outcome !== 'skipped'))
    .map((route) => `${route.method} ${route.path}`)
  return { checks, counts, skippedFirstStage, strict, ok: counts.fail === 0 && (!strict || skippedFirstStage.length === 0) }
}

const OUTCOME_LABEL: Record<RouteOutcome, string> = { pass: '통과', fail: '실패', skipped: '건너뜀' }

/** 보고를 줄 단위 글로 바꿉니다 */
export function formatRouteReport(report: RouteReport): string[] {
  const lines: string[] = []
  for (const check of report.checks) {
    const target = check.url ?? check.route.path
    lines.push(`  [${OUTCOME_LABEL[check.outcome]}] ${check.route.method} ${target} — ${check.reason}`)
    if (check.outcome === 'fail') for (const issue of formatIssues(check.errors)) lines.push(`           ${issue}`)
  }
  lines.push(`통과 ${report.counts.pass} · 실패 ${report.counts.fail} · 건너뜀 ${report.counts.skipped} (요청 ${new Set(report.checks.map((check) => check.route.id)).size}개)`)
  if (report.counts.pass === 0 && report.counts.fail === 0) lines.push('검사한 응답이 없습니다. 등록된 호환 요청이 없거나 구현이 비어 있습니다(건너뜀만 보고합니다).')
  if (report.strict && report.skippedFirstStage.length > 0) {
    lines.push(`첫 구현에서 내기로 한 요청 가운데 건너뛰어진 것 ${report.skippedFirstStage.length}개(엄격 모드에서는 실패):`)
    for (const name of report.skippedFirstStage) lines.push(`  - ${name}`)
  }
  return lines
}

/** 명령줄의 끝 번호: 실패가 없으면 0 */
export function exitCodeOf(report: RouteReport): number {
  return report.ok ? 0 : 1
}
