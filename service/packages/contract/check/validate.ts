/**
 * 실행 시점의 계약 검사 — 값이 화면 형식의 스키마(schema/web.schema.json)에 맞는지 ajv 로 봅니다.
 *
 *     const result = validate('Summary', body)
 *     if (!result.ok) for (const issue of result.errors) console.log(issue.path, issue.message)
 *
 * 형식 수준의 검사(type-equality.ts)가 못 잡는 것을 여기서 잡습니다:
 *   - 실제로 실려 나가는 남는 칸(모든 객체가 additionalProperties: false)
 *   - null 과 '칸 없음'의 구분(required)
 *   - 접두어(ItemId 는 ^itm_ 등 — 생성기가 못 내는 것을 스크립트가 pattern 으로 더했습니다)
 *   - 판별 합집합의 갈래(anyOf), 정해진 글자값(enum)
 * 오류는 하나에서 멈추지 않고 전부 모읍니다(allErrors).
 */
import { readFileSync } from 'node:fs'
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv'

/** 스키마 파일의 모양 */
export interface WebSchema {
  $schema?: string
  definitions: Record<string, { [key: string]: unknown }>
}

export interface ValidationIssue {
  /** 값 안의 자리. 뿌리는 '(뿌리)'. 예: /counts/rawItems */
  path: string
  /** 어긴 약속의 종류(ajv 의 keyword). 예: required, additionalProperties, type, enum, pattern, anyOf */
  keyword: string
  /** 사람이 읽는 한 줄 */
  message: string
}

export interface ValidationResult {
  ok: boolean
  definition: string
  errors: ValidationIssue[]
}

export interface Validator {
  validate(definition: string, value: unknown): ValidationResult
  /** 검사할 수 있는 정의 이름(이름순) */
  definitionNames(): string[]
  has(definition: string): boolean
}

/**
 * 화면 형식에 없어 여기에 직접 적은 정의.
 * ErrorBody: 실패 응답의 본문(전송 약속 — 404·400·409 와 { message }). 화면은 client.ts 에서 message 만 읽습니다.
 */
export const LOCAL_DEFINITIONS: WebSchema['definitions'] = {
  ErrorBody: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  },
}

const SCHEMA_KEY = 'web'
const SCHEMA_URL = new URL('../schema/web.schema.json', import.meta.url)

export function loadWebSchema(): WebSchema {
  let text: string
  try {
    text = readFileSync(SCHEMA_URL, 'utf8')
  } catch {
    throw new Error('스키마 파일(packages/contract/schema/web.schema.json)이 없습니다. 먼저 contract:gen 을 돌립니다.')
  }
  return JSON.parse(text) as WebSchema
}

function messageOf(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>
  switch (error.keyword) {
    case 'required':
      return `칸이 없습니다: ${String(params.missingProperty)}`
    case 'additionalProperties':
      return `남는 칸입니다: ${String(params.additionalProperty)}`
    case 'type':
      return `형식이 다릅니다: ${Array.isArray(params.type) ? params.type.join(' 또는 ') : String(params.type)} 이어야 합니다`
    case 'enum':
      return `정해진 값이 아닙니다: ${JSON.stringify(params.allowedValues)} 가운데 하나여야 합니다`
    case 'const':
      return `정해진 값이 아닙니다: ${JSON.stringify(params.allowedValue)} 이어야 합니다`
    case 'pattern':
      return `글자 모양이 다릅니다: ${String(params.pattern)} 에 맞아야 합니다`
    case 'anyOf':
      return '어느 갈래에도 맞지 않습니다'
    default:
      return error.message ?? error.keyword
  }
}

function issueOf(error: ErrorObject): ValidationIssue {
  return { path: error.instancePath === '' ? '(뿌리)' : error.instancePath, keyword: error.keyword, message: messageOf(error) }
}

/** 스키마 하나로 검사기를 만듭니다. 정의별 검사 함수는 처음 쓸 때 만들어 둡니다 */
export function createValidator(schema: WebSchema): Validator {
  // strictTypes·strictTuples 는 끕니다: 생성기가 내는 `type: ['number', 'null']` 같은 모양을 경고로 보지 않게 합니다.
  const ajv = new Ajv({ allErrors: true, strictTypes: false, strictTuples: false })
  const definitions = { ...LOCAL_DEFINITIONS, ...schema.definitions }
  ajv.addSchema({ $schema: schema.$schema ?? 'http://json-schema.org/draft-07/schema#', definitions }, SCHEMA_KEY)
  const compiled = new Map<string, ValidateFunction>()
  const names = Object.keys(definitions).sort()

  const functionFor = (definition: string): ValidateFunction => {
    const ready = compiled.get(definition)
    if (ready !== undefined) return ready
    if (!Object.hasOwn(definitions, definition)) {
      throw new Error(`스키마에 없는 정의 이름입니다: ${definition} (있는 이름은 definitionNames() 로 봅니다)`)
    }
    const made = ajv.getSchema(`${SCHEMA_KEY}#/definitions/${encodeURIComponent(definition)}`)
    if (made === undefined) throw new Error(`정의를 검사 함수로 만들지 못했습니다: ${definition}`)
    compiled.set(definition, made)
    return made
  }

  return {
    validate(definition, value) {
      const check = functionFor(definition)
      const ok = check(value) === true
      return { ok, definition, errors: ok ? [] : (check.errors ?? []).map(issueOf) }
    },
    definitionNames: () => names,
    has: (definition) => Object.hasOwn(definitions, definition),
  }
}

let shared: Validator | null = null

/** schema/web.schema.json 으로 만든 검사기(한 번만 읽습니다) */
export function defaultValidator(): Validator {
  shared ??= createValidator(loadWebSchema())
  return shared
}

/** 값이 정의에 맞는지 봅니다. 정의 이름은 화면 형식의 이름입니다(Summary, HomeOverview, ItemListResponse …) */
export function validate(definition: string, value: unknown): ValidationResult {
  return defaultValidator().validate(definition, value)
}

export function definitionNames(): string[] {
  return defaultValidator().definitionNames()
}

/** 오류를 줄 단위 글로 바꿉니다(많으면 앞의 limit 건만) */
export function formatIssues(errors: readonly ValidationIssue[], limit = 12): string[] {
  const lines = errors.slice(0, limit).map((issue) => `${issue.path}: ${issue.message}`)
  if (errors.length > limit) lines.push(`… 그 밖에 ${errors.length - limit}건`)
  return lines
}
