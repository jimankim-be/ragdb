/**
 * 요청 처리의 공통 조각 — Scope 정하기, 포트 결과를 HTTP 로 옮기기, 받은 값 검사.
 *
 * 오류 약속(화면 계약): 실패는 404·400·409 와 { message }, 본문은 항상 application/json.
 *   받은 값이 틀림            RagdbError('invalid_input') → 400
 *   가리킨 것이 없음          RagdbError('not_found')     → 404
 *   지금 상태와 맞지 않음     RagdbError('conflict')      → 409
 *   포트가 '막힘'을 냄        409 (부품이나 능력이 아직 없어 지금은 할 수 없음)
 * 상태 번호로 옮기는 것은 app.ts 의 오류 처리기가 합니다(여기서는 RagdbError 를 던지기만 합니다).
 */
import type { FastifyRequest } from 'fastify'
import { RagdbError, type PortResult, type Scope } from '@ragdb/core'
import type { Queries } from '@ragdb/queries'
import type { z } from 'zod'
import type { Services } from '../main.ts'

export interface RouteContext {
  services: Services
  queries: Queries
}

function headerOf(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name]
  const first = Array.isArray(value) ? value[0] : value
  const text = first?.trim()
  return text === undefined || text === '' ? null : text
}

/** 포트 결과를 값으로 풉니다. 실패와 막힘은 RagdbError 로 던집니다 */
export function unwrap<T>(result: PortResult<T>): T {
  if (result.status === 'ok') return result.value
  if (result.status === 'blocked') {
    throw new RagdbError('conflict', `지금은 할 수 없습니다: ${result.reason}`, { detail: { needs: result.needs } })
  }
  throw new RagdbError(result.error.kind, result.error.message, result.error.detail === undefined ? {} : { detail: result.error.detail })
}

/** 요청의 머리글 X-Workspace, X-Project 로 Scope 를 정합니다. 없으면 기본 작업 공간·기본 프로젝트 */
export async function scopeOf(ctx: RouteContext, request: FastifyRequest): Promise<Scope> {
  return unwrap(await ctx.services.auth.resolve({ workspaceId: headerOf(request, 'x-workspace'), projectId: headerOf(request, 'x-project') }))
}

const TYPE_NAME_KO: Record<string, string> = {
  string: '글자열',
  number: '숫자',
  int: '정수',
  boolean: '참·거짓',
  array: '배열',
  object: '객체',
  null: 'null',
  undefined: '빈 값',
  date: '날짜',
  bigint: '큰 정수',
}

const HANGUL = /[\uAC00-\uD7A3]/

/**
 * 검사에 걸린 문제 하나를 한국어 문장으로 옮깁니다(zod 의 영어 문장을 그대로 내보내지 않습니다).
 * 스키마가 한국어 메시지를 달아 둔 칸은 그 말을 그대로 씁니다.
 */
export function issueMessageKo(issue: z.core.$ZodIssue): string {
  if (HANGUL.test(issue.message)) return issue.message
  switch (issue.code) {
    case 'invalid_type':
      return `${TYPE_NAME_KO[issue.expected] ?? issue.expected} 값이 필요합니다(없거나 다른 형의 값입니다)`
    case 'too_big': {
      const unit = issue.origin === 'string' ? '글자 수가 ' : issue.origin === 'array' || issue.origin === 'set' ? '개수가 ' : ''
      return `${unit}${String(issue.maximum)} ${issue.inclusive === false ? '미만' : '이하'}여야 합니다`
    }
    case 'too_small': {
      if (issue.origin === 'string' && Number(issue.minimum) === 1 && issue.inclusive !== false) return '비어 있으면 안 됩니다'
      const unit = issue.origin === 'string' ? '글자 수가 ' : issue.origin === 'array' || issue.origin === 'set' ? '개수가 ' : ''
      return `${unit}${String(issue.minimum)} ${issue.inclusive === false ? '초과' : '이상'}여야 합니다`
    }
    case 'invalid_value':
      return `다음 가운데 하나여야 합니다: ${issue.values.map((value) => String(value)).join(' | ')}`
    case 'invalid_format':
      return `모양이 맞지 않습니다(${issue.format})`
    case 'not_multiple_of':
      return `${String(issue.divisor)} 의 배수여야 합니다`
    case 'unrecognized_keys':
      return `모르는 칸이 있습니다: ${issue.keys.join(', ')}`
    case 'invalid_union':
      return '받을 수 있는 모양 가운데 어느 것과도 맞지 않습니다'
    default:
      return '값이 올바르지 않습니다'
  }
}

function issueText(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => (issue.path.length === 0 ? issueMessageKo(issue) : `${issue.path.join('.')}: ${issueMessageKo(issue)}`))
    .join('; ')
}

/** 받은 값을 스키마로 검사합니다. 틀리면 400. what 뒤에는 받침과 무관한 말('의 값이')을 붙입니다 */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown, what: string): z.infer<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new RagdbError('invalid_input', `${what}의 값이 올바르지 않습니다: ${issueText(parsed.error)}`)
  return parsed.data
}

/**
 * 내보낼 값을 스키마로 한 번 더 확인합니다(v1 응답).
 * 맞지 않으면 서버 쪽 버그이므로 500 입니다(화면에 틀린 모양을 내보내지 않습니다).
 */
export function checkOutput<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new RagdbError('internal', `응답이 약속한 모양과 다릅니다: ${issueText(parsed.error)}`)
  return parsed.data
}

export function notFound(message: string): RagdbError {
  return new RagdbError('not_found', message)
}

/** 주소의 조건에서 값 하나를 글자로 읽습니다(같은 이름이 여럿이면 첫째). 비어 있으면 undefined */
export function textOf(query: unknown, key: string): string | undefined {
  if (typeof query !== 'object' || query === null) return undefined
  const value = (query as Record<string, unknown>)[key]
  const first = Array.isArray(value) ? value[0] : value
  if (typeof first !== 'string') return undefined
  const text = first.trim()
  return text === '' ? undefined : text
}

/** 주소의 조건에서 양의 정수를 읽습니다. 아니면 undefined */
export function positiveIntOf(query: unknown, key: string): number | undefined {
  const text = textOf(query, key)
  if (text === undefined) return undefined
  const value = Number(text)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** 주소의 조건에서 정해진 값 가운데 하나를 읽습니다. 모르는 값이면 undefined */
export function oneOf<T extends string>(query: unknown, key: string, allowed: readonly T[]): T | undefined {
  const text = textOf(query, key)
  return text !== undefined && (allowed as readonly string[]).includes(text) ? (text as T) : undefined
}
