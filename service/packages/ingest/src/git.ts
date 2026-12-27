/**
 * git 호출 — 넣은 저장소를 다루는 규칙을 한 곳에서 지킵니다.
 *
 * 넣은 저장소의 설정이 이 PC에서 명령을 실행하게 두면 안 됩니다(자료는 데이터입니다).
 *
 *   - 호출은 항상 spawn(셸 없이, 인자 배열). 출력은 흘려 읽습니다(버퍼 상한이 없습니다).
 *   - 항상 붙이는 것: -c core.fsmonitor=false -c core.hooksPath=<빈 폴더> -c core.untrackedCache=false,
 *     환경 변수 GIT_OPTIONAL_LOCKS=0 · GIT_TERMINAL_PROMPT=0. 경로 나열은 -z 로 받습니다.
 *   - 쓰는 명령은 읽기뿐이고 이 파일의 READ_COMMANDS 에 적힌 것만 부릅니다. 다른 인자를 주면 예외입니다.
 *   - 빠진 객체를 받아 오지 않습니다. 부분 복제로 표시된 저장소(extensions.partialClone, remote.<이름>.promisor)는
 *     읽기 명령도 없는 객체를 만나면 fetch 를 띄우고, 그때 저장소 설정의 core.sshCommand 같은 명령이 실행됩니다.
 *     GIT_NO_LAZY_FETCH=1 로 그 받아 오기를 끄고, 옛 git 을 위해 -c protocol.allow=never 로 모든 전송을 막고,
 *     -c core.sshCommand= · core.gitProxy= · core.askPass= · credential.helper= 로 저장소가 정한 명령을 비웁니다.
 *     객체가 없으면 그 명령은 실패로 끝나고, 수집은 그 저장소의 판을 '커밋으로 되살릴 수 없음'으로 적습니다.
 *
 * 눈에 띄는 명령과 설정의 까닭
 *   - `ls-tree -r -z HEAD` : 커밋에 든 blob ID 를 읽습니다. 색인(ls-files -s)만으로는 '올려 두기만 하고 커밋하지 않은 파일'을
 *     커밋으로 되살릴 수 있다고 잘못 적게 되기 때문입니다.
 *   - `merge-base --is-ancestor <커밋> <커밋>` : 고친 날을 이어 읽어도 되는지(앞 커밋이 지금 커밋의 조상인지) 묻습니다.
 *   - 덧붙인 -c: core.quotepath=false(경로를 따옴표로 바꾸지 않게), core.longpaths=true(Windows 의 긴 경로),
 *     log.showSignature=false(서명 확인 프로그램을 부르지 않게). `--no-pager` 도 붙입니다.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

/** 부를 수 있는 명령(인자 배열을 한 칸 띄워 이은 글). 전부 읽기 명령입니다 */
export const READ_COMMANDS = [
  '--version',
  'ls-files -co --exclude-standard -z',
  'ls-files -s -z',
  'ls-tree -r -z HEAD',
  'rev-parse HEAD',
  'rev-parse --abbrev-ref HEAD',
  'config --get remote.origin.url',
  'log -1 --format=%ct',
] as const
export type ReadCommand = (typeof READ_COMMANDS)[number]

/** 파일 하나의 최근 커밋을 읽는 명령의 정해진 앞부분. 뒤에는 `-- :(literal)<저장소 안의 경로>` 하나만 붙습니다 */
export const FILE_LOG_LIMIT = 20
export const FILE_LOG_COMMAND = ['log', '-n', String(FILE_LOG_LIMIT), '--format=%H%x00%ct%x00%an%x00%s%x1e'] as const

/**
 * 커밋마다의 때와 바뀐 파일 이름을 새것부터 읽는 명령의 정해진 앞부분. 뒤에는 커밋 ID 하나(또는 `<앞 커밋>..<커밋>`)만 붙습니다.
 * 저장소 설정(log.showRoot · diff.renames · diff.relative)에 따라 결과가 달라지지 않게 선택을 모두 적습니다. 파일의 내용은 읽지 않습니다.
 */
export const COMMIT_DATES_COMMAND = ['log', '--root', '--no-renames', '--no-relative', '--no-ext-diff', '--name-only', '-z', '--format=%x1e%ct'] as const
/** 앞 커밋이 지금 커밋의 조상인지 묻는 명령의 정해진 앞부분. 뒤에는 커밋 ID 둘만 붙습니다. 답은 끝난 값(0 이면 조상)뿐입니다 */
export const ANCESTOR_COMMAND = ['merge-base', '--is-ancestor'] as const
const COMMIT_ID = /^[0-9a-f]{40,64}$/

/**
 * 파일 기록 명령에 붙일 경로 인자. 저장소 안의 상대 경로(구분자 /)만 받습니다.
 * `:(literal)` 을 붙여 git 이 경로의 * ? [ : 같은 글자를 모양이나 옵션으로 읽지 않게 합니다. 밖을 가리킬 수 있는 모양이면 null.
 */
export function fileLogPathArg(relPath: string): string | null {
  if (relPath === '' || relPath.length > 4096 || relPath.includes('\\') || [...relPath].some((char) => char.charCodeAt(0) < 32)) return null
  if (relPath.startsWith('/') || /^[a-zA-Z]:/.test(relPath)) return null
  if (relPath.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  return `:(literal)${relPath}`
}

/** 환경 변수에서 지우는 것: 부모 프로세스가 가리키던 다른 저장소로 새지 않게 합니다 */
// GIT_ALLOW_PROTOCOL 은 protocol.allow 설정보다 앞서므로 지웁니다(남아 있으면 -c protocol.allow=never 가 듣지 않습니다).
const DROPPED_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXTERNAL_DIFF',
  'GIT_PAGER',
  'GIT_ALLOW_PROTOCOL',
]

export interface GitResult {
  ok: boolean
  /** 끝 번호. 띄우지 못했으면 null */
  code: number | null
  stdout: Buffer
  /** 표준 오류의 앞부분(사람이 읽는 말) */
  stderr: string
  /** git 을 띄우지 못했으면(없음 등) true */
  spawnFailed: boolean
}

export interface GitRunner {
  run(repoRoot: string, command: ReadCommand): Promise<GitResult>
  /** 파일 하나의 최근 커밋(FILE_LOG_COMMAND). 경로가 안전한 모양이 아니면 예외입니다 */
  fileLog(repoRoot: string, relPath: string): Promise<GitResult>
  /**
   * 파일마다의 마지막 커밋 때(UTC 밀리초)를 git 한 번으로 읽습니다. since 를 주면 그 커밋 뒤의 것만 봅니다.
   * wanted 는 저장소 안의 경로(NFC). 모두 찾으면 남은 기록을 읽지 않고 그칩니다. 커밋 ID 의 모양이 아니면 예외입니다.
   * 도중에 멈췄어도(제한 시간) 새것부터 읽으므로 그때까지 찾은 때는 맞습니다.
   */
  commitDates(repoRoot: string, head: string, since: string | null, wanted: ReadonlySet<string>): Promise<{ result: GitResult; dates: Map<string, number> }>
  /** older 가 newer 의 조상이거나 같은 커밋인가. 묻지 못했으면(없는 커밋 …) 거짓입니다 */
  isAncestor(repoRoot: string, older: string, newer: string): Promise<boolean>
  /** 지금까지 실제로 띄운 호출(시험과 기록용): 인자 배열 전체 */
  calls: string[][]
}

export interface GitRunnerOptions {
  /** 비어 있는 훅 폴더를 둘 자리(데이터 폴더의 tmp) */
  tmpDir: string
  /** git 실행 파일. 기본 'git' */
  gitBinary?: string
  /** 호출 하나의 제한 시간(밀리초). 기본 2분 */
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}

const STDERR_LIMIT = 2000

/** 항상 붙이는 -c 인자(빈 훅 폴더의 경로는 실행 때 정해집니다) */
export function guardArgs(emptyHooksDir: string): string[] {
  return [
    '--no-pager',
    '-c', 'core.fsmonitor=false',
    '-c', `core.hooksPath=${emptyHooksDir}`,
    '-c', 'core.untrackedCache=false',
    '-c', 'core.quotepath=false',
    '-c', 'core.longpaths=true',
    '-c', 'log.showSignature=false',
    // 밖으로 나가는 길을 모두 막고, 저장소가 정한 연결·자격 명령을 비웁니다(머리말).
    '-c', 'protocol.allow=never',
    '-c', 'core.sshCommand=',
    '-c', 'core.gitProxy=',
    '-c', 'core.askPass=',
    '-c', 'credential.helper=',
  ]
}

/** 항상 주는 환경 변수 */
export function guardEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
  for (const name of DROPPED_ENV) delete env[name]
  return env
}

/** 비어 있는 폴더를 마련합니다. 정해 둔 자리에 무언가 들어 있으면 새 폴더를 따로 만듭니다 */
function ensureEmptyDir(tmpDir: string): string {
  const fixed = join(tmpDir, 'git-empty-hooks')
  mkdirSync(fixed, { recursive: true })
  if (readdirSync(fixed).length === 0) return fixed
  return mkdtempSync(join(tmpDir, 'git-empty-hooks-'))
}

export function createGitRunner(options: GitRunnerOptions): GitRunner {
  const binary = options.gitBinary ?? 'git'
  const timeoutMs = options.timeoutMs ?? 120_000
  const calls: string[][] = []
  let hooksDir: string | null = null

  function run(repoRoot: string, command: ReadCommand): Promise<GitResult> {
    if (!(READ_COMMANDS as readonly string[]).includes(command)) {
      // 읽기 명령 목록에 없는 것을 부르려 한 것은 고쳐야 할 버그입니다.
      throw new Error(`허용하지 않는 git 명령입니다: ${command}`)
    }
    return exec(repoRoot, command.split(' '))
  }

  function fileLog(repoRoot: string, relPath: string): Promise<GitResult> {
    const pathArg = fileLogPathArg(relPath)
    if (pathArg === null) throw new Error('저장소 안의 상대 경로가 아닙니다')
    return exec(repoRoot, [...FILE_LOG_COMMAND, '--', pathArg])
  }

  async function commitDates(repoRoot: string, head: string, since: string | null, wanted: ReadonlySet<string>): Promise<{ result: GitResult; dates: Map<string, number> }> {
    if (!COMMIT_ID.test(head) || (since !== null && !COMMIT_ID.test(since))) throw new Error('커밋 ID 가 아닙니다')
    const reader = createCommitDatesReader(wanted)
    if (wanted.size === 0) return { result: { ok: true, code: 0, stdout: Buffer.alloc(0), stderr: '', spawnFailed: false }, dates: reader.dates }
    const result = await exec(repoRoot, [...COMMIT_DATES_COMMAND, since === null ? head : `${since}..${head}`, '--'], (chunk) => reader.push(chunk))
    return { result, dates: reader.dates }
  }

  async function isAncestor(repoRoot: string, older: string, newer: string): Promise<boolean> {
    if (!COMMIT_ID.test(older) || !COMMIT_ID.test(newer)) throw new Error('커밋 ID 가 아닙니다')
    return (await exec(repoRoot, [...ANCESTOR_COMMAND, older, newer])).ok
  }

  /** 지키는 인자와 환경 변수를 붙여 git 을 띄웁니다. 밖에서 부르지 않습니다(run · fileLog · commitDates · isAncestor 만 씁니다). onChunk 를 주면 출력을 모으지 않고 넘기며, 참을 돌려주면 그만 읽습니다 */
  function exec(repoRoot: string, tail: string[], onChunk?: (chunk: Buffer) => boolean): Promise<GitResult> {
    hooksDir ??= ensureEmptyDir(options.tmpDir)
    const args = [...guardArgs(hooksDir), ...tail]
    calls.push(args)
    return new Promise((resolve) => {
      const out: Buffer[] = []
      let err = ''
      let settled = false
      const finish = (result: GitResult): void => {
        if (settled) return
        settled = true
        resolve(result)
      }
      let child
      try {
        child = spawn(binary, args, { cwd: repoRoot, shell: false, windowsHide: true, env: guardEnv(options.env), stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (error) {
        finish({ ok: false, code: null, stdout: Buffer.alloc(0), stderr: error instanceof Error ? error.message : String(error), spawnFailed: true })
        return
      }
      const timer = setTimeout(() => {
        child.kill()
        finish({ ok: false, code: null, stdout: Buffer.alloc(0), stderr: `제한 시간(${timeoutMs}밀리초)을 넘겼습니다`, spawnFailed: false })
      }, timeoutMs)
      child.stdout.on('data', (chunk: Buffer) => {
        if (onChunk === undefined) out.push(chunk)
        else if (!settled && onChunk(chunk)) {
          clearTimeout(timer)
          child.kill()
          finish({ ok: true, code: 0, stdout: Buffer.alloc(0), stderr: '', spawnFailed: false })
        }
      })
      child.stderr.on('data', (chunk: Buffer) => {
        if (err.length < STDERR_LIMIT) err += chunk.toString('utf8')
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        finish({ ok: false, code: null, stdout: Buffer.alloc(0), stderr: error.message, spawnFailed: true })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        finish({ ok: code === 0, code, stdout: Buffer.concat(out), stderr: err.slice(0, STDERR_LIMIT).trim(), spawnFailed: false })
      })
    })
  }

  return { run, fileLog, commitDates, isAncestor, calls }
}

/** COMMIT_DATES_COMMAND 의 출력을 흘려 읽습니다. push 는 wanted 를 모두 찾으면 참을 돌려줍니다 */
export function createCommitDatesReader(wanted: ReadonlySet<string>): { push(chunk: Buffer): boolean; dates: Map<string, number> } {
  const dates = new Map<string, number>()
  const decoder = new StringDecoder('utf8')
  let rest = ''
  let at = 0
  return {
    dates,
    push(chunk) {
      const parts = (rest + decoder.write(chunk)).split('\0')
      rest = parts.pop() as string
      for (const part of parts) {
        const text = part.startsWith('\n') ? part.slice(1) : part
        if (text.startsWith('\x1e')) at = Number(text.slice(1)) * 1000
        else if (text !== '' && at > 0) {
          const path = text.normalize('NFC')
          if (wanted.has(path) && !dates.has(path)) dates.set(path, at)
        }
      }
      return dates.size >= wanted.size
    },
  }
}

/** NUL 로 끊은 출력을 나눕니다(빈 조각은 버림) */
export function splitNul(stdout: Buffer): string[] {
  return stdout.toString('utf8').split('\0').filter((part) => part !== '')
}

export interface IndexEntry {
  /** 8진수 모드. 160000 이면 하위 모듈(gitlink) */
  mode: string
  blobId: string
  stage: number
}

/** `ls-files -s -z` 의 출력: `<모드> <blob ID> <단계>\t<경로>` */
export function parseIndex(stdout: Buffer): Map<string, IndexEntry> {
  const map = new Map<string, IndexEntry>()
  for (const record of splitNul(stdout)) {
    const tab = record.indexOf('\t')
    if (tab === -1) continue
    const [mode, blobId, stage] = record.slice(0, tab).split(' ')
    const path = record.slice(tab + 1)
    if (mode === undefined || blobId === undefined) continue
    // 합치는 중인 파일은 단계가 여럿입니다. 처음 것만 둡니다.
    if (!map.has(path)) map.set(path, { mode, blobId, stage: Number(stage ?? 0) })
  }
  return map
}

/** `ls-tree -r -z HEAD` 의 출력: `<모드> <종류> <ID>\t<경로>` → 경로별 blob ID */
export function parseTree(stdout: Buffer): Map<string, string> {
  const map = new Map<string, string>()
  for (const record of splitNul(stdout)) {
    const tab = record.indexOf('\t')
    if (tab === -1) continue
    const [, type, id] = record.slice(0, tab).split(' ')
    if (type === 'blob' && id !== undefined) map.set(record.slice(tab + 1), id)
  }
  return map
}

/**
 * 원격 주소에서 자격 정보를 지웁니다.
 *   https://user:token@host/path  → https://host/path
 *   https://token@host/path       → https://host/path   (http·https 에서는 사용자 이름 자리에 토큰을 두기도 합니다)
 *   ssh://git@host/path           → 그대로(암호가 없는 사용자 이름)
 *   git@host:org/repo.git         → 그대로
 */
export function sanitizeRemoteUrl(url: string): string {
  const trimmed = url.trim()
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)@(.*)$/i.exec(trimmed)
  if (match === null) return trimmed
  const [, scheme, userinfo, rest] = match as unknown as [string, string, string, string]
  const isHttp = /^https?$/i.test(scheme)
  if (userinfo.includes(':') || isHttp) return `${scheme}://${rest}`
  return trimmed
}

/** 원격 주소에서 제공자를 짐작합니다. 원격이 없으면 'local', 모르면 null */
export function providerOf(remoteUrl: string | null): string | null {
  if (remoteUrl === null) return 'local'
  const host = (/^[a-z][a-z0-9+.-]*:\/\/([^/:?#]+)/i.exec(remoteUrl)?.[1] ?? /^[^@/]+@([^:/]+):/.exec(remoteUrl)?.[1] ?? '').toLowerCase()
  if (host === 'github.com' || host.endsWith('.github.com')) return 'github'
  if (host === 'gitlab.com' || host.startsWith('gitlab.')) return 'gitlab'
  if (host === 'bitbucket.org') return 'bitbucket'
  return null
}

export interface RepoFacts {
  /** 자격 정보를 지운 원격 주소 */
  remoteUrl: string | null
  provider: string | null
  branch: string | null
  head: string | null
  /** 마지막 커밋 시각(UTC 밀리초) */
  lastCommitAt: number | null
}

function firstLine(result: GitResult): string | null {
  if (!result.ok) return null
  const line = result.stdout.toString('utf8').split(/\r?\n/)[0]?.trim() ?? ''
  return line === '' ? null : line
}

/** 저장소의 원격 주소·가지·HEAD·마지막 커밋 시각. 커밋이 없는 저장소면 가지와 HEAD 가 null 입니다 */
export async function readRepoFacts(git: GitRunner, repoRoot: string): Promise<RepoFacts> {
  const head = firstLine(await git.run(repoRoot, 'rev-parse HEAD'))
  const branch = head === null ? null : firstLine(await git.run(repoRoot, 'rev-parse --abbrev-ref HEAD'))
  const rawRemote = firstLine(await git.run(repoRoot, 'config --get remote.origin.url'))
  const remoteUrl = rawRemote === null ? null : sanitizeRemoteUrl(rawRemote)
  const seconds = head === null ? null : Number(firstLine(await git.run(repoRoot, 'log -1 --format=%ct')))
  return {
    remoteUrl,
    provider: providerOf(remoteUrl),
    branch,
    head: head !== null && /^[0-9a-f]{40,64}$/.test(head) ? head : null,
    lastCommitAt: seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null,
  }
}

export interface RepoListing {
  /** `ls-files -co --exclude-standard -z` 의 경로(겹침 없이, 나온 순서) */
  paths: string[]
  /** 색인에 든 경로(추적 중) */
  index: Map<string, IndexEntry>
}

/** 저장소의 파일 목록. git 이 실패하면(소유권 거절, 깨진 저장소, git 없음) 실패 까닭을 돌려줍니다 */
export async function listRepo(git: GitRunner, repoRoot: string): Promise<{ ok: true; listing: RepoListing } | { ok: false; reason: string }> {
  const staged = await git.run(repoRoot, 'ls-files -s -z')
  if (!staged.ok) return { ok: false, reason: staged.spawnFailed ? `git 을 띄우지 못했습니다: ${staged.stderr}` : `git ls-files -s 실패(${staged.code}): ${staged.stderr}` }
  const listed = await git.run(repoRoot, 'ls-files -co --exclude-standard -z')
  if (!listed.ok) return { ok: false, reason: `git ls-files -co 실패(${listed.code}): ${listed.stderr}` }
  return { ok: true, listing: { paths: [...new Set(splitNul(listed.stdout))], index: parseIndex(staged.stdout) } }
}

/** HEAD 커밋에 든 blob ID(경로별). 커밋이 없거나 실패하면 null */
export async function readHeadTree(git: GitRunner, repoRoot: string): Promise<{ head: string; blobs: Map<string, string> } | null> {
  const head = firstLine(await git.run(repoRoot, 'rev-parse HEAD'))
  if (head === null || !/^[0-9a-f]{40,64}$/.test(head)) return null
  const tree = await git.run(repoRoot, 'ls-tree -r -z HEAD')
  if (!tree.ok) return null
  return { head, blobs: parseTree(tree.stdout) }
}

export interface FileCommit {
  hash: string
  /** 커밋 시각(UTC 밀리초) */
  at: number
  author: string
  subject: string
}

/** FILE_LOG_COMMAND 의 출력 → 커밋 목록(새것부터) */
export function parseFileLog(stdout: Buffer): FileCommit[] {
  const commits: FileCommit[] = []
  for (const record of stdout.toString('utf8').split('\x1e')) {
    const [hash, seconds, author, subject] = record.replace(/^\s+/, '').split('\0')
    if (hash === undefined || !/^[0-9a-f]{40,64}$/.test(hash)) continue
    const at = Number(seconds)
    commits.push({ hash, at: Number.isFinite(at) && at > 0 ? at * 1000 : 0, author: (author ?? '').slice(0, 200), subject: (subject ?? '').slice(0, 500) })
  }
  return commits
}
