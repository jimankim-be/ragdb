/**
 * 형식 파일의 실행 값을 파일 하나씩 불러 JSON 으로 내보냅니다(자식 프로세스로 띄웁니다 — lib/definitions.ts 의 loadValues).
 *
 *     node --experimental-strip-types load-values.ts <원천 폴더> <경로>[:이름,이름…] …
 *
 * 따로 띄우는 까닭: 같은 파일을 고친 뒤 다시 불러도 앞의 것이 남지 않게 하고(모듈 캐시),
 * 시험 실행기 안에서 돌 때와 명령줄에서 돌 때의 불러오기 방식이 같게 하기 위해서입니다.
 * index.ts 는 부르지 않습니다(확장자 없는 다시 내보내기라 Node 가 풀지 못합니다). 아무것도 쓰지 않습니다.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { toJsonValue, type JsonValue } from './lib/json-value.ts'

interface FileOut {
  path: string
  values: Record<string, JsonValue>
  functions: string[]
  missing: string[]
}

const [root, ...specs] = process.argv.slice(2)
const files: FileOut[] = []
const errors: Array<{ path: string; message: string }> = []

if (root === undefined) {
  console.error('쓰는 법: load-values.ts <원천 폴더> <경로>[:이름,이름…] …')
  process.exit(2)
}

for (const spec of specs) {
  const at = spec.lastIndexOf(':')
  // 드라이브 글자(C:)와 헷갈리지 않게, 경로는 늘 원천 폴더 기준의 상대 경로로 받습니다.
  const path = at < 0 ? spec : spec.slice(0, at)
  const wanted = at < 0 ? null : spec.slice(at + 1).split(',').filter((name) => name !== '')
  try {
    const loaded = (await import(pathToFileURL(join(root, path)).href)) as Record<string, unknown>
    const out: FileOut = { path, values: {}, functions: [], missing: [] }
    // 이름을 주지 않았으면 이름 붙여 내보낸 것 전부입니다. 'default' 와 'module.exports' 는 뺍니다: 실행 값이 없는 형식 파일은
    // 폴더의 모듈 종류(package.json 의 type)에 따라 CommonJS 로 읽혀 빈 default 가 생기기도 해서, 폴더에 따라 결과가 달라집니다.
    const names = wanted ?? Object.keys(loaded).filter((name) => name !== 'default' && name !== 'module.exports').sort()
    for (const name of names) {
      if (!(name in loaded)) out.missing.push(name)
      else if (typeof loaded[name] === 'function') out.functions.push(name)
      else out.values[name] = toJsonValue(loaded[name])
    }
    files.push(out)
  } catch (error) {
    errors.push({ path, message: error instanceof Error ? error.message.split('\n')[0] as string : String(error) })
  }
}

process.stdout.write(JSON.stringify({ files, errors }))
