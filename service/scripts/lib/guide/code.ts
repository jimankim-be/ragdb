/**
 * 저장소에서 이름의 정의, 표, MCP 도구의 자리를 모읍니다(줄 머리의 선언만 보는 정규식 수준).
 * 시험 파일, 시험 자료, 화면 형식의 사본, 이주 파일의 name · up 은 뺍니다.
 */
import { byText, readText } from './repo.ts'
import { isSample, type CodeIndex, type Definition, type RouteRef } from './refs.ts'

const CODE = /^(?:service\/(?:packages|apps|scripts|e2e|bin)|web\/src)\/.*\.(?:ts|tsx|mjs)$/
const TESTING = /\.test\.tsx?$|\.(?:worker-)?fixture\.ts$|^web\/src\/(?:[\w-]+\/)*test\/|^service\/packages\/testkit\/|\/testing(?:\.ts$|\/)/

export const isProductCode = (file: string): boolean => CODE.test(file) && !TESTING.test(file) && !isSample(file)

const DECLARATION = /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|const|let|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)(.*)$/gm

export function definitionsIn(file: string, text: string): Array<{ name: string } & Definition> {
  return [...text.matchAll(DECLARATION)].map((found) => ({
    name: found[3] as string,
    file,
    exported: found[1] !== undefined,
    callable: (found[2] as string).startsWith('function') || (found[2] === 'const' && /^\s*(?::[^=]*)?=\s*(?:async\s*)?(?:<[^>]*>\s*)?(?:\([^)]*\)?[^=]*(?:=>|$)|\w+\s*=>)/.test(found[4] as string)),
  }))
}

/** `Database` 형식의 `표: 형식` 줄 */
export function tableTypes(schema: string): Map<string, string> {
  const body = /export interface \w*Database \{\n([\s\S]*?)\n\}/.exec(schema)?.[1] ?? ''
  return new Map([...body.matchAll(/^\s+(\w+): (\w+)$/gm)].map((found) => [found[1] as string, found[2] as string]))
}

function dirsOf(files: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const file of files) for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) out.add(file.slice(0, at))
  return out
}

/** `/web/dist/` 처럼 자리를 못 박은 줄만 씁니다 */
const ignoredBy = (gitignore: string): string[] => [...gitignore.matchAll(/^\/(.+?)\/?$/gm)].map((found) => found[1] as string)

export function indexCode(files: readonly string[], routes: readonly RouteRef[]): CodeIndex {
  const definitions = new Map<string, Definition[]>()
  const tools = new Map<string, string>()
  for (const file of files) {
    if (!isProductCode(file)) continue
    const text = readText(file)
    const migration = file.includes('/migrations/')
    for (const { name, ...rest } of definitionsIn(file, text)) {
      if (migration && (name === 'name' || name === 'up')) continue
      definitions.set(name, [...(definitions.get(name) ?? []), rest])
    }
    if (file.startsWith('service/apps/server/src/mcp/')) {
      for (const found of text.matchAll(/^\s{4}name: '(\w+)'|_TOOL = '(\w+)'/gm)) tools.set((found[1] ?? found[2]) as string, file)
    }
  }
  const tables = new Map<string, string>()
  for (const source of ['service/packages/store/src/schema.ts', 'service/packages/search/src/search-db.ts']) {
    for (const [table, type] of tableTypes(readText(source))) {
      const at = definitions.get(type)?.find((one) => one.exported)?.file
      if (at !== undefined) tables.set(table, at)
    }
  }
  tables.set('search_fts', 'service/packages/search/src/search-db.ts')
  return { files: new Set(files), dirs: dirsOf(files), ignored: ignoredBy(readText('.gitignore')).sort(byText), definitions, tables, tools, routes }
}
