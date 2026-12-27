/**
 * 스키마 두 벌의 차이 — web 이 바뀌었을 때 '어느 정의가 바뀌었고, 그 정의를 쓰는 요청이 무엇인가'를 냅니다.
 *
 * 견주는 것은 정의의 내용(JSON)입니다. 주석은 스키마에 싣지 않으므로 주석만 바뀐 것은 차이가 아닙니다.
 * 정의 하나가 바뀌면 그것을 (직접이든 다른 정의를 거쳐서든) 가리키는 요청 전부가 영향을 받습니다.
 */
import { diffJson, type JsonValue } from '../scripts/lib/json-value.ts'
import { COMPAT_ROUTES, type CompatRoute } from './routes.ts'
import type { WebSchema } from './validate.ts'

export interface DefinitionChange {
  name: string
  change: 'added' | 'removed' | 'changed'
  /** 바뀐 자리(몇 줄만) */
  detail: string[]
  /** 이 정의를 쓰는 요청. 예: 'GET /api/items' */
  usedBy: string[]
  /** 쓰는 요청 가운데 첫 구현에서 내는 것이 있는가 */
  firstStage: boolean
}

const REF_PREFIX = '#/definitions/'

function refsIn(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) for (const item of value) refsIn(item, out)
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === '$ref' && typeof item === 'string' && item.startsWith(REF_PREFIX)) out.add(decodeURIComponent(item.slice(REF_PREFIX.length)))
      else refsIn(item, out)
    }
  }
}

/** 뿌리 정의에서 $ref 를 따라가 닿는 정의 이름 전부(뿌리 포함) */
export function reachableDefinitions(schema: WebSchema, root: string): Set<string> {
  const seen = new Set<string>()
  const queue = [root]
  while (queue.length > 0) {
    const name = queue.pop() as string
    if (seen.has(name) || schema.definitions[name] === undefined) continue
    seen.add(name)
    const refs = new Set<string>()
    refsIn(schema.definitions[name], refs)
    for (const ref of refs) queue.push(ref)
  }
  return seen
}

/** base(떠 둔 스키마)와 next(지금의 web 에서 만든 스키마)의 정의 차이 */
export function diffSchemas(base: WebSchema, next: WebSchema, routes: readonly CompatRoute[] = COMPAT_ROUTES): DefinitionChange[] {
  const closures = routes.map((route) => {
    const names = new Set<string>()
    for (const root of [route.response, route.request]) {
      if (root === undefined) continue
      for (const name of reachableDefinitions(base, root)) names.add(name)
      for (const name of reachableDefinitions(next, root)) names.add(name)
    }
    return { route, names }
  })
  const changes: DefinitionChange[] = []
  for (const name of [...new Set([...Object.keys(base.definitions), ...Object.keys(next.definitions)])].sort()) {
    const before = base.definitions[name] as JsonValue | undefined
    const after = next.definitions[name] as JsonValue | undefined
    if (before !== undefined && after !== undefined && JSON.stringify(before) === JSON.stringify(after)) continue
    const users = closures.filter((closure) => closure.names.has(name)).map((closure) => closure.route)
    changes.push({
      name,
      change: before === undefined ? 'added' : after === undefined ? 'removed' : 'changed',
      detail: before === undefined || after === undefined ? [] : diffJson(before, after, '', 6),
      usedBy: users.map((route) => `${route.method} ${route.path}`),
      firstStage: users.some((route) => route.stage === 'first'),
    })
  }
  return changes
}

const CHANGE_LABEL: Record<DefinitionChange['change'], string> = { added: '새로 생김', removed: '사라짐', changed: '바뀜' }

export function formatDefinitionChange(change: DefinitionChange): string[] {
  const users = change.usedBy.length === 0 ? '쓰는 요청 없음' : change.usedBy.length > 4 ? `${change.usedBy.slice(0, 4).join(', ')} 외 ${change.usedBy.length - 4}개` : change.usedBy.join(', ')
  return [`정의 ${CHANGE_LABEL[change.change]}: ${change.name} — ${users}`, ...change.detail.map((line) => `    ${line}`)]
}
