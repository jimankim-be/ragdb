/**
 * 화면(web) 형식의 사본을 뜨거나, 살아 있는 web 과 사본을 비교합니다.
 *
 *   npm run contract:snapshot   web/src 의 형식 파일을 packages/contract/web-snapshot 으로 복사하고
 *                               SNAPSHOT.json(원본 파일 해시, 뜬 시각)을 적습니다.
 *   npm run contract:snapshot:check
 *                               살아 있는 web 과 사본의 차이를 보고합니다. 차이가 있으면 끝 번호 1. 일반 `npm run check` 에는 들어 있지 않습니다.
 *
 * web 폴더는 읽기만 합니다. 쓰는 곳은 service/packages/contract/web-snapshot 뿐입니다.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { SERVICE_ROOT, safeCopyFile, safeRemove, safeWriteFile } from './lib/safe-write.ts'

const WEB_SRC = resolve(SERVICE_ROOT, '..', 'web', 'src')
const SNAPSHOT_DIR = join(SERVICE_ROOT, 'packages', 'contract', 'web-snapshot')
const SNAPSHOT_INDEX = join(SNAPSHOT_DIR, 'SNAPSHOT.json')

/** 사본으로 뜨는 폴더. model 과 demo/state.ts 는 형식 검사에 들어가고, api 는 참고용(형식 검사 제외)입니다 */
const SNAPSHOT_SETS: Array<{ dir: string; pick: (name: string) => boolean; role: 'typechecked' | 'reference' }> = [
  { dir: 'model', pick: (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'), role: 'typechecked' },
  { dir: 'demo', pick: (name) => name === 'state.ts', role: 'typechecked' },
  {
    dir: 'api',
    // b<숫자>.*.ts 는 서버가 답하지 않는 요청이라 뜨지 않습니다.
    pick: (name) => name.endsWith('.ts') && !name.includes('.test.') && !/^b\d+\./.test(name),
    role: 'reference',
  },
]

interface SnapshotFile {
  /** web/src 기준 경로(구분자 /) */
  path: string
  sha256: string
  bytes: number
  role: 'typechecked' | 'reference'
}

interface SnapshotIndex {
  note: string
  source: string
  takenAt: string
  files: SnapshotFile[]
}

function sha256Of(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function listWebFiles(): SnapshotFile[] {
  const out: SnapshotFile[] = []
  for (const set of SNAPSHOT_SETS) {
    const dir = join(WEB_SRC, set.dir)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name)
      if (!statSync(abs).isFile() || !set.pick(name)) continue
      out.push({ path: `${set.dir}/${name}`, sha256: sha256Of(abs), bytes: statSync(abs).size, role: set.role })
    }
  }
  return out
}

function readIndex(): SnapshotIndex | null {
  if (!existsSync(SNAPSHOT_INDEX)) return null
  return JSON.parse(readFileSync(SNAPSHOT_INDEX, 'utf8')) as SnapshotIndex
}

function write(): number {
  if (!existsSync(WEB_SRC)) {
    console.error(`web 폴더를 찾지 못했습니다: ${WEB_SRC}`)
    return 1
  }
  const files = listWebFiles()
  for (const set of SNAPSHOT_SETS) safeRemove(join(SNAPSHOT_DIR, set.dir))
  for (const file of files) safeCopyFile(join(WEB_SRC, file.path), join(SNAPSHOT_DIR, file.path))
  const index: SnapshotIndex = {
    note: '이 폴더는 scripts/contract-snapshot.ts 가 뜬 web/src 의 사본입니다. 손으로 고치지 않습니다.',
    source: 'web/src',
    takenAt: new Date().toISOString(),
    files,
  }
  safeWriteFile(SNAPSHOT_INDEX, `${JSON.stringify(index, null, 2)}\n`)
  console.log(`사본을 떴습니다: 파일 ${files.length}개 → ${relative(SERVICE_ROOT, SNAPSHOT_DIR)}`)
  return 0
}

function check(): number {
  const index = readIndex()
  if (index === null) {
    console.error('SNAPSHOT.json 이 없습니다. 먼저 `npm run contract:snapshot` 을 돌립니다.')
    return 1
  }
  if (!existsSync(WEB_SRC)) {
    console.error(`web 폴더를 찾지 못했습니다: ${WEB_SRC}`)
    return 1
  }
  const problems: string[] = []
  const live = new Map(listWebFiles().map((file) => [file.path, file]))
  const taken = new Map(index.files.map((file) => [file.path, file]))
  for (const [path, file] of taken) {
    const now = live.get(path)
    if (now === undefined) problems.push(`web 에서 사라짐: ${path}`)
    else if (now.sha256 !== file.sha256) problems.push(`web 에서 바뀜: ${path} (${file.role === 'typechecked' ? '형식 검사에 들어가는 파일' : '참고용 파일'})`)
    const copy = join(SNAPSHOT_DIR, path)
    if (!existsSync(copy)) problems.push(`사본이 없음: ${path}`)
    else if (sha256Of(copy) !== file.sha256) problems.push(`사본이 손으로 고쳐짐: ${path}`)
  }
  for (const path of live.keys()) if (!taken.has(path)) problems.push(`web 에 새로 생김: ${path}`)

  console.log(`사본을 뜬 시각: ${index.takenAt} · 파일 ${index.files.length}개`)
  if (problems.length === 0) {
    console.log('차이가 없습니다. 사본이 지금의 web 과 같습니다.')
    return 0
  }
  console.log(`차이 ${problems.length}건:`)
  for (const problem of problems) console.log(`  - ${problem}`)
  console.log('사본을 새로 뜨려면 `npm run contract:snapshot` 을 돌리고, views 와 스키마를 함께 살핍니다.')
  return 1
}

const mode = process.argv.includes('--write') ? 'write' : process.argv.includes('--check') ? 'check' : null
if (mode === null) {
  console.error('쓰는 법: contract-snapshot.ts --write | --check')
  process.exitCode = 64
} else {
  process.exitCode = mode === 'write' ? write() : check()
}
