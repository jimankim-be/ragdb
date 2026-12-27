/**
 * 형식 동등 검사를 돌리는 도우미 — check/tsconfig.json 프로젝트를 tsc 로 돌립니다(아무것도 내보내지 않습니다, noEmit).
 *
 *   runTypeEquality()                       사본(web-snapshot)과 src/views 를 견줍니다. check/ 와 scripts/ 의 형식도 함께 봅니다.
 *   runTypeEquality({ webSrc })             화면의 훅 파일을 다른 폴더(살아 있는 web/src)에서 가져와 견줍니다.
 *   runTypeEquality({ viewsOverride })      views 의 일부 파일을 다른 폴더의 것으로 바꿔 견줍니다
 *                                           (일부러 바꾼 views 에서 검사가 실패하는지 확인하는 데 씁니다).
 *
 * 뒤의 둘은 운영체제 임시 폴더에 tsconfig 를 하나 만들어 씁니다. web 폴더와 src/views 에는 아무것도 쓰지 않습니다.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { safeWriteFile } from '../../../../scripts/lib/safe-write.ts'
import { CHECK_DIR, CONTRACT_ROOT, makeTempDir, posix, removeTempDir, SERVICE_ROOT, SNAPSHOT_DIR, TOOL, VIEWS_DIR } from './paths.ts'

export interface TypeEqualityResult {
  ok: boolean
  status: number | null
  /** tsc 가 낸 글(오류 줄). 통과하면 빈 글 */
  output: string
}

export interface TypeEqualityOptions {
  /** 화면의 훅 파일과 형식 파일을 가져올 폴더(model/·api/·demo/ 가 든 곳). 없으면 사본 */
  webSrc?: string
  /** 여기에 같은 이름의 파일이 있으면 src/views 의 것 대신 씁니다 */
  viewsOverride?: string
}

/** 형식 동등 단언이 든 파일(임시 프로젝트에 넣는 것) */
const ASSERTION_FILES = ['env.d.ts', 'type-equality.ts', 'type-equality.more.ts', 'type-selftest.ts']

function runTsc(project: string): TypeEqualityResult {
  const result = spawnSync(process.execPath, [TOOL.tsc, '-p', project, '--pretty', 'false'], { cwd: SERVICE_ROOT, encoding: 'utf8', shell: false, windowsHide: true })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? result.error.message : ''}`.trim()
  return { ok: result.status === 0, status: result.status, output }
}

function overrideProject(options: TypeEqualityOptions): string {
  const web = posix(resolve(options.webSrc ?? SNAPSHOT_DIR))
  const views = [posix(VIEWS_DIR)]
  if (options.viewsOverride !== undefined) views.unshift(posix(resolve(options.viewsOverride)))
  return `${JSON.stringify(
    {
      extends: posix(join(CHECK_DIR, 'tsconfig.json')),
      compilerOptions: {
        paths: {
          '@/*': [`${web}/*`],
          '@web-api/*': [`${web}/api/*`],
          '@views/*': views.map((dir) => `${dir}/*`),
          '@tanstack/react-query': [posix(join(CHECK_DIR, 'stubs', 'react-query.d.ts'))],
        },
      },
      files: ASSERTION_FILES.map((name) => posix(join(CHECK_DIR, name))),
      include: [],
    },
    null,
    2,
  )}\n`
}

export function runTypeEquality(options: TypeEqualityOptions = {}): TypeEqualityResult {
  if (options.webSrc === undefined && options.viewsOverride === undefined) return runTsc(join(CHECK_DIR, 'tsconfig.json'))
  const workDir = makeTempDir('ragdb-contract-types-')
  try {
    const project = join(workDir, 'tsconfig.json')
    safeWriteFile(project, overrideProject(options))
    return runTsc(project)
  } finally {
    removeTempDir(workDir)
  }
}

/**
 * src/views 의 파일 하나를 고쳐 다른 폴더에 적습니다(원본은 건드리지 않습니다).
 * 상대 가져오기는 원래 자리의 절대 경로로 바꿔 적어, 어디에 두어도 같은 파일을 가리키게 합니다.
 * mutate 가 글을 바꾸지 않으면 예외입니다(바꿀 자리가 없어진 것을 모르고 지나가지 않게).
 */
export function writeMutatedView(targetDir: string, fileName: string, mutate: (text: string) => string): string {
  const source = join(VIEWS_DIR, fileName)
  const original = readFileSync(source, 'utf8')
  const mutated = mutate(original)
  if (mutated === original) throw new Error(`바꿀 자리를 찾지 못했습니다: src/views/${fileName}`)
  const absolute = mutated.replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g, (_all, head: string, spec: string, tail: string) => `${head}${posix(resolve(dirname(source), spec))}${tail}`)
  const target = join(targetDir, fileName)
  safeWriteFile(target, absolute)
  return target
}

/** 보고에 적을 때 이 PC 의 절대 경로를 service 기준으로 줄입니다 */
export function shortenPaths(output: string): string {
  return output.split(posix(CONTRACT_ROOT)).join('packages/contract').split(posix(SERVICE_ROOT)).join('.')
}
