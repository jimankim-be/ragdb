#!/usr/bin/env node
/**
 * 점검 — 한 번에: 형식 검사 → 린트 → 시험 자료 대조 → 문서 대조 → 시험 → 시간을 재는 시험 → 명령줄 도구 실제 실행.
 *
 *     npm run check                    전체
 *     npm run check:pkg -- ingest      꾸러미 하나만(형식 검사 · 린트 · 그 꾸러미의 시험)
 *
 * 마지막 걸음은 Node 로 `ragdb init` 과 `ragdb doctor` 를 실제로 돌립니다(형식 검사가 못 잡는
 * 가져오기 경로의 `.ts` 확장자 빠짐을 잡습니다). 데이터 폴더는 운영체제 임시 폴더에 만들고 끝나면 지웁니다.
 * 쓰는 자리는 운영체제 임시 폴더뿐입니다.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bin = {
  tsc: join(root, 'node_modules', 'typescript', 'bin', 'tsc'),
  oxlint: join(root, 'node_modules', 'oxlint', 'bin', 'oxlint'),
  vitest: join(root, 'node_modules', 'vitest', 'vitest.mjs'),
  ragdb: join(root, 'bin', 'ragdb.mjs'),
}
const STRIP = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']

/** 걸음 하나를 돌립니다. 실패하면 거기서 멈춥니다 */
function step(name, args, env = process.env) {
  const started = performance.now()
  console.log(`\n── ${name}`)
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env, shell: false, windowsHide: true })
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  if (result.error !== undefined || result.status !== 0) {
    console.error(`\n점검 실패: ${name} (끝 번호 ${result.status ?? '없음'}${result.error ? `, ${result.error.message}` : ''}, ${seconds}초)`)
    process.exit(1)
  }
  console.log(`   통과 (${seconds}초)`)
}

function findPackage(name) {
  const bare = name.replace(/^@ragdb\//, '')
  for (const group of ['packages', 'apps']) {
    const dir = join(root, group, bare)
    if (existsSync(join(dir, 'package.json'))) return `${group}/${bare}`
  }
  return null
}

function runCliInTempHome() {
  const home = mkdtempSync(join(tmpdir(), 'ragdb-check-'))
  const env = { ...process.env, RAGDB_HOME: join(home, 'data') }
  try {
    step('명령줄 도구 실제 실행: ragdb doctor (데이터 폴더가 없을 때)', [bin.ragdb, 'doctor'], env)
    step('명령줄 도구 실제 실행: ragdb init', [bin.ragdb, 'init'], env)
    step('명령줄 도구 실제 실행: ragdb doctor', [bin.ragdb, 'doctor'], env)
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

const args = process.argv.slice(2)
const pkgAt = args.indexOf('--pkg')

if (pkgAt >= 0) {
  const name = args[pkgAt + 1] ?? args.find((arg, index) => index !== pkgAt && !arg.startsWith('-'))
  const dir = name === undefined ? null : findPackage(name)
  if (dir === null) {
    const known = ['packages', 'apps'].flatMap((group) => readdirSync(join(root, group)).filter((entry) => existsSync(join(root, group, entry, 'package.json'))))
    console.error(`꾸러미 이름을 줍니다: npm run check:pkg -- <이름>\n  있는 것: ${known.join(', ')}`)
    process.exit(2)
  }
  step(`형식 검사 (${dir})`, [bin.tsc, '-p', join(dir, 'tsconfig.json')])
  step(`린트 (${dir})`, [bin.oxlint, dir])
  step(`시험 (${dir})`, [bin.vitest, 'run', `${dir}/`, '--passWithNoTests'])
  console.log(`\n꾸러미 점검을 모두 통과했습니다: ${dir}`)
} else {
  step('형식 검사', [bin.tsc, '-p', 'tsconfig.json'])
  step('린트', [bin.oxlint])
  step('시험 자료 대조', [...STRIP, join('scripts', 'gen-fixtures.ts'), '--check'])
  step('문서 대조(guide/ 의 생성물과 문서가 가리키는 자리)', [...STRIP, join('scripts', 'guide.ts'), '--check'])
  // 시간을 재는 시험(*-scale.test.ts)은 다른 시험과 CPU 를 다투지 않게 따로, 한 파일씩 돌립니다. 기준은 같습니다.
  step('시험', [bin.vitest, 'run', '--exclude', '**/*-scale.test.ts'])
  step('시간을 재는 시험', [bin.vitest, 'run', 'scale.test.ts', '--no-file-parallelism'])
  runCliInTempHome()
  console.log('\n점검을 모두 통과했습니다.')
}
