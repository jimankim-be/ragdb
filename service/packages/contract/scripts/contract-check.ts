/**
 * contract:check — 살아 있는 web 과 service 가 떠 둔 것의 차이를 보고합니다. 일반 `npm run check` 에는 들어 있지 않습니다.
 *
 *     node --experimental-strip-types packages/contract/scripts/contract-check.ts
 *     … --web <폴더>    살아 있는 web/src 대신 볼 폴더(시험용)
 *
 * 보는 것: ① 형식 파일(경로·해시) ② 스키마 정의와 그 정의를 쓰는 요청 ③ 제품 정의 값 ④ views 와 훅 파일의 형식 동등.
 * web 폴더는 읽기만 합니다. 끝 번호: 0 차이 없음 · 1 차이 있음(또는 돌리지 못함).
 *
 * 차이가 나왔을 때의 순서:
 *   npm run contract:snapshot                      사본을 새로 뜹니다
 *   … packages/contract/scripts/gen-schema.ts      스키마를 다시 만듭니다
 *   … packages/contract/scripts/snapshot-definitions.ts --write   제품 정의 값을 다시 뜹니다
 *   npm run check:pkg -- contract                  형식 동등 검사가 가리키는 src/views 의 파일을 고칩니다
 */
import { resolve } from 'node:path'
import { formatDefinitionChange } from '../check/schema-diff.ts'
import { compareWithLiveWeb, type LiveReport } from './lib/live-check.ts'
import { LIVE_WEB_SRC } from './lib/paths.ts'

function argOf(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : undefined
}

function section(title: string, lines: string[], none: string): void {
  console.log(`\n── ${title}`)
  if (lines.length === 0) console.log(`   ${none}`)
  else for (const line of lines) console.log(`   ${line}`)
}

function print(report: LiveReport): void {
  console.log(`살아 있는 web 과 사본의 비교 — 사본을 뜬 시각 ${report.snapshotTakenAt ?? '모름'}`)
  section('① 형식 파일', report.files.map((line) => `- ${line}`), '차이가 없습니다.')

  const first = report.definitions.filter((change) => change.firstStage)
  const later = report.definitions.filter((change) => !change.firstStage)
  const definitionLines = [
    ...report.missingRoots.map((name) => `- web 에서 응답 형식이 사라짐(또는 이름이 바뀜): ${name}`),
    ...first.flatMap((change) => formatDefinitionChange(change).map((line, index) => (index === 0 ? `- ${line}` : line))),
  ]
  section('② 스키마 정의 — 첫 구현의 요청이 쓰는 것', definitionLines, '차이가 없습니다.')
  if (later.length > 0) {
    section('   [참고] 첫 구현에서 내지 않는 요청만 쓰는 정의', later.flatMap((change) => formatDefinitionChange(change).map((line, index) => (index === 0 ? `- ${line}` : line))), '')
  }

  section('③ 제품 정의 값', report.values.map((line) => `- ${line}`), '차이가 없습니다.')
  section('④ 형식 동등 검사(src/views ↔ 지금의 web 훅 파일)', report.types.ok ? [] : ['- 통과하지 못했습니다:', ...report.types.output.split('\n').map((line) => `    ${line}`)], '통과했습니다.')
  if (report.stale.length > 0) section('떠 둔 것끼리 어긋난 곳', report.stale.map((line) => `- ${line}`), '')
  if (report.unverified.length > 0) section('확인하지 못한 것', report.unverified.map((line) => `- ${line}`), '')

  console.log('')
  if (report.differences === 0) console.log(report.unverified.length === 0 ? '차이가 없습니다. 떠 둔 것이 지금의 web 과 같습니다.' : '차이는 없지만 확인하지 못한 것이 있습니다.')
  else console.log(`차이 ${report.differences}건. 사본을 새로 뜨고(contract:snapshot) 스키마와 제품 정의 값을 다시 만든 뒤 src/views 를 살핍니다.`)
}

let exitCode: number
try {
  const report = compareWithLiveWeb(resolve(argOf('--web') ?? LIVE_WEB_SRC))
  print(report)
  exitCode = report.differences === 0 && report.unverified.length === 0 ? 0 : 1
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  exitCode = 1
}
process.exitCode = exitCode
