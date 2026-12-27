/**
 * contract:gen — 화면 형식(사본)에서 JSON Schema 를 만듭니다.
 *
 *     node --experimental-strip-types packages/contract/scripts/gen-schema.ts            schema/ 에 씁니다
 *     node --experimental-strip-types packages/contract/scripts/gen-schema.ts --check    다시 만들어 지금 파일과 같은지만 봅니다(쓰지 않음)
 *     … --out <폴더>     다른 폴더에 씁니다(service 나 임시 폴더 아래만)
 *     … --from <폴더>    사본 대신 다른 원천(model/·api/ 가 든 폴더)을 읽습니다. 이때는 --out 이 있어야 합니다
 *
 * 읽는 곳은 packages/contract/web-snapshot 입니다. web 폴더는 읽지도 쓰지도 않습니다
 * (살아 있는 web 과의 비교는 contract-check.ts 가 임시 폴더에서 합니다).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { assertSafeWritePath } from '../../../scripts/lib/safe-write.ts'
import { REQUIRED_DEFINITIONS } from '../check/routes.ts'
import { posix, SCHEMA_DIR, SERVICE_ROOT, SNAPSHOT_DIR } from './lib/paths.ts'
import { generateWebSchema, SCHEMA_FILE_NAME, SchemaGenError, schemaMetaOf, schemaText, writeSchemaFiles } from './lib/schema-gen.ts'

function argOf(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : undefined
}

function main(): number {
  const check = process.argv.includes('--check')
  const from = argOf('--from')
  const out = argOf('--out')
  const sourceRoot = from === undefined ? SNAPSHOT_DIR : resolve(from)
  const outDir = out === undefined ? SCHEMA_DIR : assertSafeWritePath(resolve(out))
  if (from !== undefined && out === undefined && !check) {
    console.error('--from 으로 다른 원천을 읽을 때는 --out 으로 쓸 폴더를 따로 줍니다(schema/ 는 사본에서만 만듭니다).')
    return 2
  }

  let result
  try {
    result = generateWebSchema(sourceRoot)
  } catch (error) {
    console.error(error instanceof SchemaGenError ? `${error.message}\n${error.output}` : error)
    return 1
  }
  const text = schemaText(result.schema)
  const names = Object.keys(result.schema.definitions)
  const lacking = REQUIRED_DEFINITIONS.filter((name) => !names.includes(name))
  console.log(`읽은 곳: ${posix(relative(SERVICE_ROOT, sourceRoot)) || '.'} · 형식 파일 ${result.files.length}개 · 뿌리 형식 ${result.roots.length}개 → 정의 ${names.length}개`)
  if (result.missingRoots.length > 0) console.log(`원천에 없는 뿌리 형식: ${result.missingRoots.join(', ')}`)
  for (const item of result.renamed) console.log(`이름이 겹치는 형식: ${item.name} (${item.file}) → 정의 이름 ${item.as} (원래 이름은 ${item.keptBy} 의 것)`)
  if (lacking.length > 0) {
    console.error(`있어야 하는 정의가 빠졌습니다: ${lacking.join(', ')}`)
    return 1
  }

  const schemaFile = join(outDir, SCHEMA_FILE_NAME)
  if (check) {
    if (!existsSync(schemaFile)) {
      console.error(`스키마 파일이 없습니다: ${posix(relative(SERVICE_ROOT, schemaFile))}. 먼저 contract:gen 을 돌립니다.`)
      return 1
    }
    if (readFileSync(schemaFile, 'utf8') !== text) {
      console.error('스키마 파일이 지금의 사본과 다릅니다. contract:gen 을 다시 돌립니다.')
      return 1
    }
    console.log('스키마 파일이 지금의 사본에서 만든 것과 같습니다.')
    return 0
  }

  const written = writeSchemaFiles(outDir, result, schemaMetaOf(result, sourceRoot, new Date().toISOString()))
  console.log(`스키마를 썼습니다: ${posix(relative(SERVICE_ROOT, written.schemaFile))} (${Buffer.byteLength(text)}바이트), ${posix(relative(SERVICE_ROOT, written.metaFile))}`)
  console.log(`접두어에서 만든 pattern ${Object.keys(result.idPatterns).length}개. web 폴더에는 아무것도 쓰지 않았습니다.`)
  return 0
}

process.exitCode = main()
