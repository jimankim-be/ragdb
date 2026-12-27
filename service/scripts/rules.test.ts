/**
 * 의존 규칙을 소스에서 직접 확인합니다(README 의 '의존 규칙'과 같은 내용).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SERVICE_ROOT } from './lib/safe-write.ts'

interface SourceFile {
  rel: string
  text: string
}

function sources(): SourceFile[] {
  const out: SourceFile[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'web-snapshot' || entry.name === 'fixtures') continue
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs)
      else if (/\.(ts|mts|mjs)$/.test(entry.name)) out.push({ rel: relative(SERVICE_ROOT, abs).replace(/\\/g, '/'), text: readFileSync(abs, 'utf8') })
    }
  }
  for (const top of ['packages', 'apps', 'scripts', 'e2e', 'bin']) walk(join(SERVICE_ROOT, top))
  return out
}

/** 가져오기 줄의 대상(문자열)만 뽑습니다 */
function importsOf(text: string): string[] {
  const found: string[] = []
  const pattern = /(?:^|\n)\s*(?:import|export)\s[^'"\n]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const match of text.matchAll(pattern)) found.push((match[1] ?? match[2] ?? match[3] ?? match[4]) as string)
  return found
}

const files = sources()

/** apps · packages 에서 child_process 를 들이는 파일(이 목록 밖의 파일이 들이면 시험이 깨집니다) */
const CHILD_PROCESS_USERS: string[] = [
  'apps/cli/src/cli.ts',
  'packages/contract/scripts/lib/definitions.ts',
  'packages/contract/scripts/lib/schema-gen.ts',
  'packages/contract/scripts/lib/type-equality.ts',
  'packages/contract/src/checks/definitions.test.ts',
  'packages/contract/src/checks/live.test.ts',
  'packages/contract/src/checks/route-check.test.ts',
  'packages/contract/src/checks/schema.test.ts',
  'packages/ingest/src/disk/recycle.ts',
  'packages/ingest/src/git.test.ts',
  'packages/ingest/src/git.ts',
  'packages/ingest/src/survey/survey-fs.test.ts',
  'packages/search/src/search.test.ts',
  'packages/testkit/src/git-repo.ts',
  'packages/testkit/src/survey-fixture.ts',
]

describe('의존 규칙', () => {
  it('better-sqlite3 를 가져오는 것은 packages/store/src/sqlite.ts 뿐입니다', () => {
    const users = files.filter((file) => importsOf(file.text).some((target) => target === 'better-sqlite3' || target.startsWith('better-sqlite3/'))).map((file) => file.rel)
    expect(users).toEqual(['packages/store/src/sqlite.ts'])
  })

  it('상대 가져오기에는 확장자를 적습니다(.ts · .mjs · .json)', () => {
    const missing: string[] = []
    for (const file of files) {
      for (const target of importsOf(file.text)) {
        if (target.startsWith('.') && !/\.(ts|mts|mjs|json)$/.test(target)) missing.push(`${file.rel}: ${target}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('web 폴더의 파일을 가져오지 않습니다(화면 형식은 contract 의 web-snapshot 사본만 봅니다)', () => {
    const offenders: string[] = []
    for (const file of files) {
      if (file.rel === 'scripts/contract-snapshot.ts') continue
      for (const target of importsOf(file.text)) if (/(^|\/)\.\.\/(\.\.\/)*web\//.test(target)) offenders.push(`${file.rel}: ${target}`)
    }
    expect(offenders).toEqual([])
  })

  it('core 와 contract 는 다른 꾸러미의 구현을 가져오지 않습니다', () => {
    const offenders: string[] = []
    for (const file of files) {
      const owner = /^packages\/(contract|core)\//.exec(file.rel)?.[1]
      if (owner === undefined) continue
      const allowed = owner === 'contract' ? [] : ['@ragdb/contract']
      for (const target of importsOf(file.text)) {
        if (target.startsWith('@ragdb/') && !allowed.some((name) => target === name || target.startsWith(`${name}/`))) offenders.push(`${file.rel}: ${target}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('뒤 꾸러미끼리는 서로의 구현을 가져오지 않습니다(포트는 core, 표는 store 로만 만납니다)', () => {
    const later = ['blobstore', 'ingest', 'jobs', 'extract', 'search', 'queries']
    const offenders: string[] = []
    for (const file of files) {
      const owner = /^packages\/([^/]+)\//.exec(file.rel)?.[1]
      if (owner === undefined || !later.includes(owner) || file.rel.endsWith('.test.ts')) continue
      for (const target of importsOf(file.text)) {
        const other = /^@ragdb\/([^/]+)/.exec(target)?.[1]
        if (other !== undefined && later.includes(other) && other !== owner) offenders.push(`${file.rel}: ${target}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('제품 코드는 시험 도우미(@ragdb/testkit, @ragdb/store/testing)를 가져오지 않습니다', () => {
    const offenders: string[] = []
    for (const file of files) {
      if (file.rel.endsWith('.test.ts') || file.rel.startsWith('packages/testkit/') || file.rel.startsWith('e2e/') || file.rel === 'packages/store/src/testing.ts') continue
      for (const target of importsOf(file.text)) if (target === '@ragdb/testkit' || target === '@ragdb/store/testing') offenders.push(`${file.rel}: ${target}`)
    }
    expect(offenders).toEqual([])
  })
})

/**
 * 디스크 정리가 원래 파일을 바꾸는 호출을 어디에 갖는지 허용 목록으로 못 박습니다.
 *   - 읽기만 하는 것이 기본입니다. 지우는 부름(unlink · rmdir)은 purge.ts 하나, 다른 프로그램을 띄우는 것(execFile 한 번)은 recycle.ts 하나뿐입니다.
 *   - 그 밖의 바꾸는 부름(한꺼번에 지우기 · 이름 바꾸기 · 쓰기 · 권한 고치기 · 베끼기 · 자르기)은 어느 디스크 파일에도 없습니다.
 * 금지 낱말을 찾는 것이 아니라 가져오기 줄을 봅니다(약속의 이름 `truncated` 같은 것에 걸리지 않게).
 */
describe('디스크 정리는 읽기만 합니다(허용 목록)', () => {
  const PURGE_FILE = 'packages/ingest/src/disk/purge.ts'
  const RECYCLE_FILE = 'packages/ingest/src/disk/recycle.ts'
  /** purge.ts 하나만 더 쓸 수 있는 이름 */
  const FS_PURGE_ONLY = ['unlink', 'rmdir']
  const diskFiles = files.filter((file) => !file.rel.endsWith('.test.ts') && (file.rel.startsWith('packages/ingest/src/disk/') || file.rel.startsWith('apps/server/src/disk/') || file.rel === 'apps/server/src/routes/v1/disk.ts'))
  const serverFiles = diskFiles.filter((file) => file.rel.startsWith('apps/server/'))
  const FS_MODULES = ['node:fs', 'node:fs/promises', 'fs', 'fs/promises']
  const FS_ALLOWED = ['lstat', 'readdir', 'opendir', 'createReadStream', 'realpath', 'statfs']
  /** 주석을 뺀 글(줄 주석 · 덩이 주석). 문자열 안의 것까지 가리지는 않습니다 */
  const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')

  it('대상 파일이 있습니다', () => {
    expect(diskFiles.map((file) => file.rel).sort()).toEqual([
      'apps/server/src/disk/cleanup.ts',
      'apps/server/src/disk/service.ts',
      'apps/server/src/routes/v1/disk.ts',
      'packages/ingest/src/disk/check.ts',
      'packages/ingest/src/disk/cleanup-check.ts',
      'packages/ingest/src/disk/drives.ts',
      'packages/ingest/src/disk/index.ts',
      'packages/ingest/src/disk/measure.ts',
      'packages/ingest/src/disk/purge.ts',
      'packages/ingest/src/disk/recycle.ts',
      'packages/ingest/src/disk/rules.ts',
      'packages/ingest/src/disk/same.ts',
      'packages/ingest/src/disk/walk.ts',
    ])
  })

  it('node:fs 에서 가져오는 이름은 lstat · readdir · opendir · createReadStream · realpath · statfs 뿐이고, 통째로 가져오지 않습니다(purge.ts 하나만 unlink · rmdir 을 더 씁니다)', () => {
    const offenders: string[] = []
    let named = 0
    const purgeNames: string[] = []
    for (const file of diskFiles) {
      const code = codeOf(file.text)
      for (const match of code.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?([^'"]*?)\s*from\s+['"]([^'"]+)['"]/g)) {
        const clause = (match[3] as string).trim()
        if (!FS_MODULES.includes(match[4] as string)) continue
        // `{ a, b as c }` 꼴만 받습니다(기본 가져오기 · `* as` · 다시 내보내기는 받지 않습니다).
        if (match[1] !== 'import' || !/^\{[^}]*\}$/.test(clause)) {
          offenders.push(`${file.rel}: ${clause} from ${match[4]}`)
          continue
        }
        for (const part of clause.slice(1, -1).split(',')) {
          const name = part.trim().split(/\s+as\s+/)[0]?.replace(/^type\s+/, '').trim()
          if (name === undefined || name === '') continue
          named += 1
          if (file.rel === PURGE_FILE && FS_PURGE_ONLY.includes(name)) {
            purgeNames.push(name)
            continue
          }
          if (!FS_ALLOWED.includes(name)) offenders.push(`${file.rel}: ${name} from ${match[4]}`)
        }
      }
      // 가져오기 줄 없이 붙이는 꼴(`import 'node:fs'`)도 없습니다.
      for (const target of importsOf(code)) if (FS_MODULES.includes(target) && !new RegExp(`from\\s+['"]${target}['"]`).test(code)) offenders.push(`${file.rel}: bare ${target}`)
    }
    expect(offenders).toEqual([])
    // 이 시험이 정말로 가져오기 줄을 읽고 있는지.
    expect(named).toBeGreaterThanOrEqual(5)
    expect(purgeNames.sort()).toEqual(['rmdir', 'unlink'])
  })

  it('바꾸는 부름이 없습니다: 한꺼번에 지우기(rm) · 이름 바꾸기 · 쓰기 · 권한 고치기 · 베끼기 · 자르기. purge.ts 에는 recursive 라는 글자도 없습니다', () => {
    const offenders: string[] = []
    const CALLS = /\b(rm|rename|writeFile|appendFile|chmod|chown|copyFile|cp|truncate|ftruncate|mkdir|mkdtemp|symlink|link|utimes|lutimes|createWriteStream)(Sync)?\s*\(/g
    for (const file of diskFiles) {
      const code = codeOf(file.text)
      for (const match of code.matchAll(CALLS)) offenders.push(`${file.rel}: ${match[0]}`)
      // 지우는 부름 둘은 purge.ts 밖에서 부르지 않습니다.
      if (file.rel !== PURGE_FILE && /\b(unlink|rmdir)(Sync)?\s*\(/.test(code)) offenders.push(`${file.rel}: unlink/rmdir`)
    }
    expect(offenders).toEqual([])
    const purge = diskFiles.find((file) => file.rel === PURGE_FILE) as SourceFile
    // fs.rmdir 의 옛 옵션을 쓰지 못하게: 주석까지 그 글자가 없습니다.
    expect(purge.text.includes('recursive')).toBe(false)
    // rmdir 은 옵션 없이(인자 하나로)만 부릅니다.
    const rmdirCalls = [...codeOf(purge.text).matchAll(/\brmdir\s*\(([^()]*)\)/g)].map((match) => (match[1] as string).trim())
    expect(rmdirCalls.length).toBeGreaterThanOrEqual(2)
    expect(rmdirCalls.filter((args) => args.includes(','))).toEqual([])
  })

  it('purge.ts · cleanup-check.ts 는 direntKind 를 들이지 않습니다(목록이 링크라 한 것을 lstat 으로 다시 보고 들어가지 않게)', () => {
    for (const rel of [PURGE_FILE, 'packages/ingest/src/disk/cleanup-check.ts']) {
      const file = diskFiles.find((one) => one.rel === rel) as SourceFile
      expect([rel, /\bdirentKind\b/.test(codeOf(file.text))]).toEqual([rel, false])
    }
  })

  it('다른 프로그램을 띄우는 것은 recycle.ts 하나뿐이고, 들이는 이름은 execFile 뿐이며 한 번만 부릅니다', () => {
    const users = diskFiles.filter((file) => importsOf(codeOf(file.text)).some((target) => /^(node:)?child_process$/.test(target))).map((file) => file.rel)
    expect(users).toEqual([RECYCLE_FILE])
    const recycle = diskFiles.find((file) => file.rel === RECYCLE_FILE) as SourceFile
    const code = codeOf(recycle.text)
    const clauses = [...code.matchAll(/(?:^|\n)\s*import\s+([^'"]*?)\s*from\s+['"](?:node:)?child_process['"]/g)].map((match) => (match[1] as string).replace(/\s+/g, ' ').trim())
    expect(clauses).toEqual(['{ execFile }'])
    // 스크립트 글(상수)을 뺀 코드에서 봅니다.
    const outside = code.replace(/String\.raw`[\s\S]*?`/, "''")
    expect(outside.match(/\bexecFile\s*\(/g)).toHaveLength(1)
    for (const word of [/\bexec\s*\(/, /\bexecSync\b/, /\bexecFileSync\b/, /\bspawn(Sync)?\b/, /\bfork\b/, /\bshell\s*:/]) expect([String(word), word.test(outside)]).toEqual([String(word), false])
    // 휴지통 모듈은 파일 시스템을 직접 만지지 않습니다.
    expect(importsOf(code).filter((target) => FS_MODULES.includes(target))).toEqual([])
    // 상수 스크립트는 끼워 넣기가 없는 글 하나입니다.
    const script = /export const RECYCLE_SCRIPT = String\.raw`([\s\S]*?)`/.exec(recycle.text)?.[1] ?? ''
    expect(script.length).toBeGreaterThan(5000)
    expect(script.includes('${')).toBe(false)
    // 실행 파일은 %SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe 의 절대 경로이고, 인자에 -NoProfile · -NonInteractive 가 있습니다.
    for (const word of ["'System32'", "'WindowsPowerShell'", "'v1.0'", "'powershell.exe'", "'-NoProfile'", "'-NonInteractive'"]) expect([word, outside.includes(word)]).toEqual([word, true])
  })

  it('apps · packages 에서 child_process 를 들이는 파일은 정해진 것뿐입니다(디스크 정리가 더한 것은 recycle.ts 하나)', () => {
    const users = files
      .filter((file) => (file.rel.startsWith('apps/') || file.rel.startsWith('packages/')) && importsOf(codeOf(file.text)).some((target) => /^(node:)?child_process$/.test(target)))
      .map((file) => file.rel)
      .sort()
    expect(users).toEqual(CHILD_PROCESS_USERS)
    // 서버는 하나도 들이지 않습니다.
    expect(users.filter((rel) => rel.startsWith('apps/server/'))).toEqual([])
  })

  it('비우기의 요청 꼴(DiskCleanup*Body)에는 path 라는 열쇠가 없습니다', () => {
    const contract = files.find((file) => file.rel === 'packages/contract/src/v1/disk.ts') as SourceFile
    const bodies = [...contract.text.matchAll(/export const (DiskCleanup\w*Body) = z\.object\(\{([\s\S]*?)\}\)\.strict\(\)\n/g)]
    expect(bodies.map((match) => match[1]).sort()).toEqual(['DiskCleanupPlanBody', 'DiskCleanupRunBody', 'DiskCleanupSettingBody', 'DiskCleanupStopBody'])
    for (const match of bodies) expect([match[1], /\bpath\w*\s*:/i.test(match[2] as string)]).toEqual([match[1], false])
  })

  it('일꾼 스레드 · 다른 모듈 싣기를 가져오지 않고, require( 와 동적 import( 가 없습니다', () => {
    const offenders: string[] = []
    for (const file of diskFiles) {
      const code = codeOf(file.text)
      for (const target of importsOf(code)) if (/^(node:)?(worker_threads|cluster|vm)$/.test(target)) offenders.push(`${file.rel}: ${target}`)
      if (/\brequire\s*\(/.test(code)) offenders.push(`${file.rel}: require(`)
      if (/\bimport\s*\(/.test(code)) offenders.push(`${file.rel}: import(`)
      if (/\bprocess\s*\.\s*binding\b|\bcreateRequire\b/.test(code)) offenders.push(`${file.rel}: process.binding/createRequire`)
    }
    expect(offenders).toEqual([])
  })

  it("createReadStream( 을 부르는 자리마다 flags: 'r' 가 있습니다", () => {
    const offenders: string[] = []
    let calls = 0
    for (const file of diskFiles) {
      const code = codeOf(file.text)
      for (const match of code.matchAll(/\bcreateReadStream\s*\(/g)) {
        // 부르는 괄호가 닫히는 데까지 읽습니다.
        let depth = 0
        let end = (match.index as number) + match[0].length - 1
        for (let at = end; at < code.length; at += 1) {
          if (code[at] === '(') depth += 1
          else if (code[at] === ')') {
            depth -= 1
            if (depth === 0) {
              end = at
              break
            }
          }
        }
        const call = code.slice(match.index as number, end + 1)
        calls += 1
        // 조건으로 갈린 자리는 갈래마다 있어야 합니다.
        const options = call.match(/\{[^{}]*\}/g) ?? []
        if (options.length === 0 || !options.every((option) => /\bflags:\s*'r'/.test(option))) offenders.push(`${file.rel}: ${call.replace(/\s+/g, ' ')}`)
      }
    }
    expect(offenders).toEqual([])
    // same.ts 의 머리 읽기와 통째 읽기, 둘입니다.
    expect(calls).toBeGreaterThanOrEqual(2)
  })

  it('서버 쪽 디스크 코드는 받기 쪽(services.ingest · pipeline · jobs)을 가져오거나 부르지 않습니다', () => {
    const offenders: string[] = []
    for (const file of serverFiles) {
      const code = codeOf(file.text)
      for (const target of importsOf(code)) if (/(^|\/)pipeline(\.ts)?$/.test(target) || /^@ragdb\/jobs(\/|$)/.test(target) || /(^|\/)jobs(\/|\.ts$|$)/.test(target)) offenders.push(`${file.rel}: ${target}`)
      for (const word of ['services.ingest', 'services.jobs', 'ctx.services.ingest', 'ctx.services.jobs', 'startBatch', 'registerSource', 'enqueue']) if (code.includes(word)) offenders.push(`${file.rel}: ${word}`)
      if (/\b(ingest|jobs)\s*[,}]/.test((/const\s*\{([^}]*)\}\s*=\s*(?:deps\.)?services\b/.exec(code)?.[0] ?? ''))) offenders.push(`${file.rel}: services 에서 ingest · jobs 를 꺼냄`)
    }
    expect(serverFiles).toHaveLength(3)
    expect(offenders).toEqual([])
  })

  it('서버 쪽 디스크 코드는 node:fs 를 가져오지 않습니다(디스크를 읽는 것은 ingest 의 disk 부품뿐)', () => {
    const offenders: string[] = []
    for (const file of serverFiles) for (const target of importsOf(codeOf(file.text))) if (FS_MODULES.includes(target)) offenders.push(`${file.rel}: ${target}`)
    expect(offenders).toEqual([])
  })

  it('넣기의 살펴보기 표를 읽지 않습니다 — 디스크 정리의 두 폴더에 그 표 이름이 없습니다(주석까지)', () => {
    const word = ['survey', 'entry'].join('_')
    const inDirs = files.filter((file) => file.rel.startsWith('packages/ingest/src/disk/') || file.rel.startsWith('apps/server/src/disk/'))
    expect(inDirs.length).toBeGreaterThanOrEqual(12)
    expect(inDirs.filter((file) => file.text.includes(word)).map((file) => file.rel)).toEqual([])
  })

  it('e2e · scripts 에서 서버(또는 디스크 서비스)를 만드는 파일은 울타리나 listDrives 덮어쓰기를 품습니다', () => {
    const builders = files.filter((file) => (file.rel.startsWith('e2e/') || file.rel.startsWith('scripts/')) && file.rel !== 'scripts/rules.test.ts' && /\b(buildApp|createDiskService)\s*\(/.test(codeOf(file.text)))
    // 이 시험이 정말로 그런 파일을 찾고 있는지.
    expect(builders.length).toBeGreaterThanOrEqual(4)
    const fenced = (text: string): boolean => /RAGDB_SURVEY_SANDBOX|\blistDrives\b|\bcreateFencedServer\b/.test(codeOf(text))
    expect(builders.filter((file) => !fenced(file.text)).map((file) => file.rel)).toEqual([])
  })
})
