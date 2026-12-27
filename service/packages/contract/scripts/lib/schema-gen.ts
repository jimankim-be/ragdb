/**
 * 화면 형식 → JSON Schema.
 *
 * ts-json-schema-generator 를 `--no-type-check` 로 돌립니다(훅 파일이 React Query 와 DOM 을 끌어오므로 형식 검사는 하지 않습니다).
 * 원천은 'model/ · demo/ · api/' 모양의 폴더 하나입니다 — 보통은 사본(web-snapshot)이고,
 * `contract:check` 는 살아 있는 web/src 를 원천으로 한 번 더 뽑아 둘을 견줍니다.
 *
 * 원천 폴더는 읽기만 합니다. 형식 파일을 운영체제 임시 폴더로 복사한 뒤 그 복사본에서 생성기를 돌리고
 * (tsconfig, 생성기의 출력, 작업 폴더가 모두 임시 폴더), 끝나면 임시 폴더를 지웁니다.
 * 결과를 파일로 남기는 것은 writeSchemaFiles 가 safe-write 의 문으로 합니다(web 아래면 예외).
 *
 * 생성기를 그대로 쓰면 틀리게 나오는 것 세 가지를 고칩니다:
 *   1. **이름이 같은 형식.** 생성기는 정의를 형식 이름 하나로만 구분합니다. 화면에는 `ItemFacets` 가 둘 있어
 *      (model/item.ts 의 자료 카드 면, api/items.ts 의 목록 면 건수) 그대로 돌리면 한쪽이 다른 쪽을 덮어써서
 *      ItemListResponse.facets 가 엉뚱한 정의를 가리킵니다. 복사본에서 뒤쪽 것의 이름을 `이름__폴더_파일` 로 바꿔 돌립니다
 *      (model → demo → api 순서, 같은 폴더면 파일 이름순으로 앞의 것이 원래 이름을 갖습니다).
 *   2. **경로에 묶인 이름.** 정의 이름 안의 `def-alias-…` 에는 파일 경로에서 나온 값이 들어가 폴더가 다르면 이름이 달라집니다.
 *      내용 해시로 바꿉니다.
 *   3. **접두어 글자값 형식.** `itm_${string}` 은 생성기가 그냥 string 으로 냅니다. 형식 파일의 글에서 접두어를 읽어
 *      `pattern` 을 더합니다(예: ItemId → ^itm_).
 * 그리고 정의를 이름순으로 늘어놓습니다(같은 원천이면 같은 바이트가 나오게).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { safeWriteFile } from '../../../../scripts/lib/safe-write.ts'
import { schemaRootTypes } from '../../check/routes.ts'
import { CONTRACT_ROOT, makeTempDir, posix, removeTempDir, SERVICE_ROOT, sha256OfText, TOOL } from './paths.ts'
import { listWebFiles, readSnapshotIndex, type WebFile } from './web-source.ts'

export type JsonSchema = { [key: string]: unknown }

export interface WebSchema {
  $schema: string
  definitions: Record<string, JsonSchema>
}

/** 이름이 겹쳐 스키마에서 다른 이름을 받은 형식 */
export interface RenamedType {
  /** 화면 형식의 이름 */
  name: string
  /** 선언된 파일(원천 폴더 기준) */
  file: string
  /** 스키마 정의의 이름 */
  as: string
  /** 원래 이름을 가진 쪽의 파일 */
  keptBy: string
}

export interface GenerateResult {
  schema: WebSchema
  /** 읽은 형식 파일과 해시 */
  files: WebFile[]
  /** 뿌리로 뽑은 형식 이름 */
  roots: string[]
  /** 원천에서 찾지 못해 뺀 뿌리(살아 있는 web 에서 형식이 사라졌거나 이름이 바뀐 경우) */
  missingRoots: string[]
  /** 이름이 겹쳐 바꾼 형식 */
  renamed: RenamedType[]
  /** 접두어에서 만든 pattern (정의 이름 → 정규식) */
  idPatterns: Record<string, string>
}

export class SchemaGenError extends Error {
  readonly output: string
  constructor(message: string, output: string) {
    super(message)
    this.name = 'SchemaGenError'
    this.output = output
  }
}

/** 결과를 좌우하는 생성기 인자. 주석은 스키마에 싣지 않습니다(주석만 바뀐 것을 차이로 보지 않기 위해서입니다) */
const GENERATOR_OPTIONS = ['--no-type-check', '--jsDoc', 'none', '--expose', 'export'] as const

export function describeGenerator(): { name: string; version: string; options: string[] } {
  const pkg = JSON.parse(readFileSync(join(TOOL.schemaGenerator, '..', '..', 'package.json'), 'utf8')) as { version: string }
  return { name: 'ts-json-schema-generator', version: pkg.version, options: [...GENERATOR_OPTIONS] }
}

// ── 고침 1: 이름이 같은 형식을 복사본에서 바꿉니다

const EXPORTED_TYPE = /^export (?:interface|type) ([A-Za-z_$][\w$]*)/gm
const IMPORT_FROM = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g
const DIR_ORDER = ['model', 'demo', 'api']

function dirRank(path: string): number {
  const at = DIR_ORDER.indexOf(path.split('/')[0] as string)
  return at < 0 ? DIR_ORDER.length : at
}

/** 가져오기 대상이 가리키는 파일(원천 폴더 기준, 확장자 없이). 원천 밖이면 null */
function importTargetOf(fromFile: string, specifier: string): string | null {
  let target: string
  if (specifier.startsWith('@/')) target = specifier.slice(2)
  else if (specifier.startsWith('.')) target = posix(join(dirname(fromFile), specifier))
  else return null
  return target.replace(/\.ts$/, '')
}

function renameWord(text: string, from: string, to: string): string {
  return text.replace(new RegExp(`(?<![\\w$])${from.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'), to)
}

/**
 * 형식 파일의 글에서 이름이 겹치는 내보낸 형식을 찾아 뒤쪽 것의 이름을 바꿉니다.
 * 바뀐 형식을 가져다 쓰는 다른 파일의 이름도 함께 바꿉니다.
 */
export function disambiguateTypeNames(sources: Map<string, string>): { sources: Map<string, string>; renamed: RenamedType[] } {
  const declaredIn = new Map<string, string[]>()
  for (const [path, text] of sources) {
    for (const match of text.matchAll(EXPORTED_TYPE)) {
      const name = match[1] as string
      const files = declaredIn.get(name) ?? []
      if (!files.includes(path)) files.push(path)
      declaredIn.set(name, files)
    }
  }
  const renamed: RenamedType[] = []
  const out = new Map(sources)
  for (const [name, files] of [...declaredIn].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (files.length < 2) continue
    const ordered = [...files].sort((a, b) => dirRank(a) - dirRank(b) || (a < b ? -1 : 1))
    const keptBy = ordered[0] as string
    for (const file of ordered.slice(1)) {
      const as = `${name}__${file.replace(/\.ts$/, '').replace(/[^A-Za-z0-9]+/g, '_')}`
      renamed.push({ name, file, as, keptBy })
      out.set(file, renameWord(out.get(file) as string, name, as))
      const declaredAt = file.replace(/\.ts$/, '')
      for (const [other, text] of out) {
        if (other === file || files.includes(other)) continue
        const importsIt = [...text.matchAll(IMPORT_FROM)].some(
          (match) => importTargetOf(other, match[2] as string) === declaredAt && (match[1] as string).split(',').some((part) => part.replace(/^\s*type\s+/, '').trim().split(/\s+as\s+/)[0] === name),
        )
        if (importsIt) out.set(other, renameWord(text, name, as))
      }
    }
  }
  return { sources: out, renamed }
}

/** 원천의 형식 파일을 작업 폴더로 복사합니다(이름 겹침을 푼 글로). 돌려주는 것은 복사본의 뿌리와 생성기에 줄 파일 */
function prepareCopy(sourceRoot: string, workDir: string, files: WebFile[]): { root: string; inputs: string[]; renamed: RenamedType[] } {
  const texts = new Map<string, string>()
  for (const file of files) texts.set(file.path, readFileSync(join(sourceRoot, file.path), 'utf8'))
  const { sources, renamed } = disambiguateTypeNames(texts)
  const root = join(workDir, 'src')
  const inputs: string[] = []
  for (const [path, text] of sources) {
    const target = join(root, path)
    safeWriteFile(target, text)
    if (!path.startsWith('demo/')) inputs.push(target)
  }
  return { root, inputs: inputs.sort(), renamed }
}

function tsconfigFor(copyRoot: string): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: 'es2023',
        lib: ['ES2023', 'DOM'],
        module: 'esnext',
        moduleResolution: 'bundler',
        types: [],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
        paths: { '@/*': [`${posix(copyRoot)}/*`] },
      },
      files: [],
    },
    null,
    2,
  )}\n`
}

function runGenerator(copy: { root: string; inputs: string[] }, roots: string[], workDir: string): { ok: boolean; output: string; outFile: string } {
  const tsconfig = join(workDir, 'tsconfig.schema.json')
  const outFile = join(workDir, 'schema.raw.json')
  safeWriteFile(tsconfig, tsconfigFor(copy.root))
  const args = [TOOL.schemaGenerator, ...GENERATOR_OPTIONS, '--tsconfig', tsconfig]
  for (const file of copy.inputs) args.push('--path', file)
  args.push('--out', outFile, '--type', ...roots)
  // 작업 폴더도 임시 폴더로 둡니다: 생성기나 컴파일러가 작업 폴더에 무언가 남기더라도 원천 폴더가 아니게 됩니다.
  const result = spawnSync(process.execPath, args, { cwd: workDir, encoding: 'utf8', shell: false, windowsHide: true })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? result.error.message : ''}`
  return { ok: result.status === 0 && existsSync(outFile), output, outFile }
}

/** `No root type "X" found` 에서 X 를 읽습니다 */
function missingRootOf(output: string): string | null {
  return /No root type "([^"]+)" found/.exec(output)?.[1] ?? null
}

// ── 고침 2: 경로에 묶인 이름을 내용 해시로

const UNSTABLE_NAME = /def-alias-[^[\]<>(),|"]+/g

function renameUnstableDefinitions(definitions: Record<string, JsonSchema>): Record<string, JsonSchema> {
  const tokens = new Set<string>()
  for (const name of Object.keys(definitions)) for (const match of name.matchAll(UNSTABLE_NAME)) tokens.add(match[0])
  if (tokens.size === 0) return definitions
  let text = JSON.stringify(definitions)
  // 긴 것부터 바꿉니다(한 토큰이 다른 토큰의 앞부분일 수 있습니다).
  for (const token of [...tokens].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))) {
    // 이 토큰이 이름에 든 정의들의 내용(토큰은 자리 표시로 바꿔서)으로 해시를 냅니다.
    const bodies = Object.entries(definitions)
      .filter(([name]) => name.includes(token))
      .map(([name, body]) => `${name}=${JSON.stringify(body)}`.replace(UNSTABLE_NAME, 'def-alias'))
      .sort()
    const stable = `alias_${sha256OfText(bodies.join('\n')).slice(0, 8)}`
    // 정의 이름에는 그대로, $ref 안에는 주소 글자로 바뀐 모양으로 들어 있습니다.
    text = text.split(encodeURIComponent(token)).join(stable).split(token).join(stable)
  }
  return JSON.parse(text) as Record<string, JsonSchema>
}

// ── 고침 3: 접두어 글자값 형식 → pattern

const TEMPLATE_ALIAS = /^export type (\w+) = `([^`\n]*)`\s*$/gm

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 형식 파일의 글에서 `export type X = \`…\`` 를 읽어 정규식으로 바꿉니다. 바꿀 수 없는 것은 넣지 않습니다 */
export function templatePatterns(sourceText: string): Record<string, string> {
  const raw = new Map<string, string>()
  for (const match of sourceText.matchAll(TEMPLATE_ALIAS)) raw.set(match[1] as string, match[2] as string)
  const bodyOf = (name: string, seen: Set<string>): string | null => {
    const template = raw.get(name)
    if (template === undefined || seen.has(name)) return null
    let body = ''
    let rest = template
    while (rest.length > 0) {
      const open = rest.indexOf('${')
      if (open < 0) {
        body += escapeRegExp(rest)
        break
      }
      body += escapeRegExp(rest.slice(0, open))
      const close = rest.indexOf('}', open)
      if (close < 0) return null
      const inner = rest.slice(open + 2, close).trim()
      if (inner === 'string') body += '.*'
      else if (inner === 'number') body += '-?[0-9]+(?:\\.[0-9]+)?'
      else {
        const nested = bodyOf(inner, new Set([...seen, name]))
        if (nested === null) return null
        body += nested
      }
      rest = rest.slice(close + 1)
    }
    return body
  }
  const out: Record<string, string> = {}
  for (const name of raw.keys()) {
    const body = bodyOf(name, new Set())
    // 맨 끝의 `.*` 는 없어도 같은 뜻입니다(끝을 묶지 않음). `^itm_` 처럼 짧게 적습니다.
    if (body !== null) out[name] = body.endsWith('.*') ? `^${body.slice(0, -2)}` : `^${body}$`
  }
  return out
}

function applyIdPatterns(definitions: Record<string, JsonSchema>, sourceRoot: string, files: WebFile[]): Record<string, string> {
  const applied: Record<string, string> = {}
  let text = ''
  for (const file of files) if (file.path.startsWith('model/')) text += `${readFileSync(join(sourceRoot, file.path), 'utf8')}\n`
  for (const [name, pattern] of Object.entries(templatePatterns(text))) {
    const definition = definitions[name]
    // 생성기가 string 하나로 낸 정의에만 더합니다(다른 모양이면 건드리지 않습니다).
    if (definition === undefined || definition.type !== 'string' || Object.keys(definition).some((key) => key !== 'type')) continue
    definition.pattern = pattern
    applied[name] = pattern
  }
  return applied
}

/**
 * 원천 폴더에서 스키마를 만듭니다. 원천 폴더는 읽기만 합니다.
 * 뿌리 형식이 원천에 없으면 그 이름을 빼고 다시 돌리고 missingRoots 에 적습니다.
 */
export function generateWebSchema(sourceRoot: string, options: { roots?: string[] } = {}): GenerateResult {
  if (!existsSync(join(sourceRoot, 'model')) || !existsSync(join(sourceRoot, 'api'))) {
    throw new SchemaGenError(`형식 파일의 폴더(model, api)를 찾지 못했습니다: ${sourceRoot}`, '')
  }
  const files = listWebFiles(sourceRoot)
  let roots = [...(options.roots ?? schemaRootTypes())]
  const missingRoots: string[] = []
  const workDir = makeTempDir('ragdb-contract-gen-')
  try {
    const copy = prepareCopy(sourceRoot, workDir, files)
    for (;;) {
      if (roots.length === 0) throw new SchemaGenError('뿌리 형식을 하나도 찾지 못했습니다.', '')
      const run = runGenerator(copy, roots, workDir)
      if (run.ok) {
        const raw = JSON.parse(readFileSync(run.outFile, 'utf8')) as { $schema?: string; definitions?: Record<string, JsonSchema> }
        const stable = renameUnstableDefinitions(raw.definitions ?? {})
        const idPatterns = applyIdPatterns(stable, sourceRoot, files)
        const definitions: Record<string, JsonSchema> = {}
        for (const name of Object.keys(stable).sort()) definitions[name] = stable[name] as JsonSchema
        return {
          schema: { $schema: raw.$schema ?? 'http://json-schema.org/draft-07/schema#', definitions },
          files,
          roots,
          missingRoots,
          renamed: copy.renamed,
          idPatterns,
        }
      }
      const missing = missingRootOf(run.output)
      if (missing === null || !roots.includes(missing)) throw new SchemaGenError('스키마 생성기가 실패했습니다.', run.output.trim())
      missingRoots.push(missing)
      roots = roots.filter((name) => name !== missing)
    }
  } finally {
    removeTempDir(workDir)
  }
}

/** 파일로 적을 때의 글(끝에 줄 바꿈). 같은 스키마면 같은 글이 나옵니다 */
export function schemaText(schema: WebSchema): string {
  return `${JSON.stringify(schema, null, 2)}\n`
}

/** 스키마 파일을 읽습니다. 없으면 null */
export function readSchemaFile(file: string): WebSchema | null {
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as WebSchema
}

/** SCHEMA.json — 스키마를 언제, 무엇에서, 어떻게 만들었는지 */
export interface SchemaMeta {
  note: string
  generatedAt: string
  generator: { name: string; version: string; options: string[] }
  /** 읽은 폴더(service 기준 경로, service 밖이면 절대 경로) */
  source: string
  /** 원천이 사본이면 그 사본을 뜬 시각 */
  snapshotTakenAt: string | null
  files: WebFile[]
  roots: string[]
  missingRoots: string[]
  renamed: RenamedType[]
  idPatterns: Record<string, string>
  definitionCount: number
  schemaSha256: string
}

export const SCHEMA_FILE_NAME = 'web.schema.json'
export const SCHEMA_META_NAME = 'SCHEMA.json'

function relativeToService(path: string): string {
  const abs = posix(path)
  const root = `${posix(SERVICE_ROOT)}/`
  return abs.toLowerCase().startsWith(root.toLowerCase()) ? abs.slice(root.length) : abs
}

export function schemaMetaOf(result: GenerateResult, sourceRoot: string, generatedAt: string): SchemaMeta {
  const fromSnapshot = posix(sourceRoot).toLowerCase() === posix(join(CONTRACT_ROOT, 'web-snapshot')).toLowerCase()
  return {
    note: '이 폴더는 packages/contract/scripts/gen-schema.ts 가 화면 형식에서 만든 JSON Schema 입니다. 손으로 고치지 않습니다.',
    generatedAt,
    generator: describeGenerator(),
    source: relativeToService(sourceRoot),
    snapshotTakenAt: fromSnapshot ? (readSnapshotIndex()?.takenAt ?? null) : null,
    files: result.files,
    roots: result.roots,
    missingRoots: result.missingRoots,
    renamed: result.renamed,
    idPatterns: result.idPatterns,
    definitionCount: Object.keys(result.schema.definitions).length,
    schemaSha256: sha256OfText(schemaText(result.schema)),
  }
}

/** 스키마와 기록을 폴더에 적습니다(safe-write 의 문을 거칩니다 — web 아래면 예외) */
export function writeSchemaFiles(outDir: string, result: GenerateResult, meta: SchemaMeta): { schemaFile: string; metaFile: string } {
  const schemaFile = join(outDir, SCHEMA_FILE_NAME)
  const metaFile = join(outDir, SCHEMA_META_NAME)
  safeWriteFile(schemaFile, schemaText(result.schema))
  safeWriteFile(metaFile, `${JSON.stringify(meta, null, 2)}\n`)
  return { schemaFile, metaFile }
}

export function readSchemaMeta(dir: string): SchemaMeta | null {
  const file = join(dir, SCHEMA_META_NAME)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as SchemaMeta
}
