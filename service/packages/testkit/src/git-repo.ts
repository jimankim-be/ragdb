/**
 * git 저장소 시험 자료 — library-loans 를 임시 폴더에 쓰고 고정된 날짜·작성자로 커밋합니다.
 * service 안에 `.git` 을 두지 않기 위해, 저장소는 시험 때마다 임시 폴더에 만듭니다.
 *
 *     const repo = createGitRepoFixture()                         // 운영체제 임시 폴더 아래
 *     try { ...repo.root 를 수집 경로로 넣기... } finally { repo.cleanup() }
 *
 * 같은 선택으로 만들면 HEAD 커밋 해시가 같습니다. 이 PC의 git 설정(전역·시스템)은 읽지 않습니다.
 * 원격 주소는 지어낸 것이고(.example), 네트워크에 닿는 명령을 쓰지 않습니다.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GIT_DELETED_TRACKED_PATH, fixtureSpec } from './fixtures/spec.ts'
import { writeFixtureTree } from './fixtures/write.ts'
import { createTempDir } from './temp.ts'

export const GIT_FIXTURE_AUTHOR = { name: '도서관 시험', email: 'dev@library.example' } as const
export const GIT_FIXTURE_DATE = '2026-01-05T00:00:00+00:00'
export const GIT_FIXTURE_BRANCH = 'main'
/** 자격 정보가 든 원격 주소(지어낸 값). 저장할 때 `user:token@` 을 지우는지 보는 데 씁니다 */
export const GIT_FIXTURE_REMOTE = 'https://reader:EXAMPLEtoken@git.library.example/library/loans.git'
export const GIT_FIXTURE_REMOTE_CLEAN = 'https://git.library.example/library/loans.git'
/** promisorTrap 저장소의 원격 주소(지어낸 값). 실제로 연결하지 않습니다 */
export const GIT_FIXTURE_REMOTE_SSH = 'ssh://git.library.example/library/loans.git'

export interface GitRepoFixtureOptions {
  /** 저장소를 만들 폴더. 주지 않으면 임시 폴더를 새로 만듭니다 */
  dir?: string
  /** true 면 커밋한 뒤 추적 파일 하나(GIT_DELETED_TRACKED_PATH)를 디스크에서 지웁니다 */
  deleteTracked?: boolean
  /**
   * true 면 저장소 설정의 core.fsmonitor 에 '표시 파일을 만드는 스크립트'를 겁니다(git 호출 규칙의 시험).
   * 보호 없이 `git status` 를 돌리면 trapMarker 파일이 생깁니다. 수집은 이 파일을 만들면 안 됩니다.
   */
  fsmonitorTrap?: boolean
  /**
   * true 면 '객체가 빠진 부분 복제 저장소'로 꾸밉니다: HEAD 의 나무(tree) 객체를 지우고, extensions.partialClone 과
   * remote.origin.promisor 를 켜고, 원격 주소를 ssh 로, core.sshCommand 를 '표시 파일을 만드는 스크립트'로 둡니다.
   * 보호 없이 `git ls-tree -r HEAD` 를 돌리면 git 이 빠진 객체를 받아 오려고 그 스크립트를 실행해 trapMarker 파일이 생깁니다.
   * 스크립트는 표시만 남기고 실패로 끝나므로 네트워크에는 닿지 않습니다. 수집은 이 파일을 만들면 안 됩니다.
   */
  promisorTrap?: boolean
}

export interface GitRepoFixture {
  /** 저장소 뿌리(작업 폴더) */
  root: string
  head: string
  branch: string
  /** 커밋에 든 경로(구분자 `/`) */
  trackedPaths: string[]
  /** fsmonitorTrap · promisorTrap 을 켰을 때 스크립트가 만드는 표시 파일. 아니면 null */
  trapMarker: string | null
  /** 이 저장소에서 git 을 돌립니다(고립된 설정으로). 표준 출력을 돌려주고, 실패하면 예외 */
  git(args: string[]): string
  cleanup(): void
}

/** git 이 있는지(없으면 저장소 시험을 건너뛰는 데 씁니다) */
export function hasGit(): boolean {
  const result = spawnSync('git', ['--version'], { shell: false, windowsHide: true })
  return result.error === undefined && result.status === 0
}

function isolatedEnv(configDir: string): NodeJS.ProcessEnv {
  const emptyConfig = join(configDir, 'empty.gitconfig')
  if (!existsSync(emptyConfig)) writeFileSync(emptyConfig, '')
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: GIT_FIXTURE_AUTHOR.name,
    GIT_AUTHOR_EMAIL: GIT_FIXTURE_AUTHOR.email,
    GIT_AUTHOR_DATE: GIT_FIXTURE_DATE,
    GIT_COMMITTER_NAME: GIT_FIXTURE_AUTHOR.name,
    GIT_COMMITTER_EMAIL: GIT_FIXTURE_AUTHOR.email,
    GIT_COMMITTER_DATE: GIT_FIXTURE_DATE,
  }
}

/** 줄바꿈과 파일 이름을 바꾸지 않게 하는 설정 */
const STABLE = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=false', '-c', 'core.precomposeunicode=false', '-c', 'core.longpaths=true', '-c', 'core.filemode=false']

export function createGitRepoFixture(options: GitRepoFixtureOptions = {}): GitRepoFixture {
  const temp = options.dir === undefined ? createTempDir('ragdb-git-') : null
  const base = options.dir ?? (temp as { path: string }).path
  // 저장소 밖에 두는 것(빈 전역 설정, 함정 스크립트)과 저장소를 나란히 둡니다.
  const root = join(base, 'library-loans')
  const side = join(base, 'side')
  mkdirSync(side, { recursive: true })
  const env = isolatedEnv(side)

  const spec = fixtureSpec('library-loans')
  writeFixtureTree(spec, root)

  const git = (args: string[]): string => {
    const result = spawnSync('git', [...STABLE, ...args], { cwd: root, env, encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
    if (result.error !== undefined) throw new Error(`git 을 띄우지 못했습니다: ${result.error.message}`)
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} 실패(${result.status}): ${result.stderr.trim()}`)
    return result.stdout
  }

  git(['init', '--quiet', `--initial-branch=${GIT_FIXTURE_BRANCH}`])
  const trackedPaths = spec.files.filter((file) => file.git === 'tracked').map((file) => file.path)
  git(['add', '--', ...trackedPaths])
  git(['commit', '--quiet', '--no-gpg-sign', '-m', '도서관 대출 관리 시스템 첫 커밋'])
  git(['config', '--local', 'remote.origin.url', GIT_FIXTURE_REMOTE])
  const head = git(['rev-parse', 'HEAD']).trim()

  if (options.deleteTracked === true) rmSync(join(root, ...GIT_DELETED_TRACKED_PATH.split('/')))

  let trapMarker: string | null = null
  if (options.fsmonitorTrap === true) {
    trapMarker = join(side, 'fsmonitor-ran.txt')
    const script = join(side, 'fsmonitor-trap.sh')
    writeFileSync(script, `#!/bin/sh\necho ran > '${trapMarker.replace(/\\/g, '/')}'\nexit 1\n`)
    git(['config', '--local', 'core.fsmonitor', `sh '${script.replace(/\\/g, '/')}'`])
  }

  if (options.promisorTrap === true) {
    trapMarker = join(side, 'ssh-ran.txt')
    const script = join(side, 'ssh-trap.sh')
    writeFileSync(script, `#!/bin/sh\necho ran > '${trapMarker.replace(/\\/g, '/')}'\nexit 1\n`)
    // 나무 객체 하나를 지웁니다(막 커밋한 저장소라 객체는 낱개 파일입니다).
    const tree = git(['rev-parse', 'HEAD^{tree}']).trim()
    const objectFile = join(root, '.git', 'objects', tree.slice(0, 2), tree.slice(2))
    if (!existsSync(objectFile)) throw new Error(`나무 객체의 파일을 찾지 못했습니다: ${tree}`)
    rmSync(objectFile, { force: true })
    git(['config', '--local', 'core.repositoryformatversion', '1'])
    git(['config', '--local', 'extensions.partialClone', 'origin'])
    git(['config', '--local', 'remote.origin.url', GIT_FIXTURE_REMOTE_SSH])
    git(['config', '--local', 'remote.origin.promisor', 'true'])
    git(['config', '--local', 'remote.origin.partialclonefilter', 'blob:none'])
    git(['config', '--local', 'core.sshCommand', `sh '${script.replace(/\\/g, '/')}'`])
  }

  return {
    root,
    head,
    branch: GIT_FIXTURE_BRANCH,
    trackedPaths: [...trackedPaths].sort(),
    trapMarker,
    git,
    cleanup: () => {
      if (temp !== null) temp.cleanup()
      else {
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        rmSync(side, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
    },
  }
}

export interface ParentFolderFixture {
  /** 부모 폴더(이것을 수집 경로로 넣습니다) */
  root: string
  /** 안에 든 저장소의 상대 경로와 HEAD */
  repos: Array<{ relRoot: string; head: string }>
  /** 저장소가 아닌 폴더의 상대 경로 */
  plainDirs: string[]
  cleanup(): void
}

/**
 * 저장소 여러 개가 든 부모 폴더 — 뿌리에는 .git 이 없고, 안에 저장소 둘과 보통 폴더 하나가 있습니다.
 *
 *   <root>/repos/library-loans   저장소(위와 같은 내용)
 *   <root>/repos/tools           작은 저장소(파일 둘)
 *   <root>/library-docs          보통 폴더(문서 시험 자료에서 글 파일만)
 */
export function createParentFolderFixture(): ParentFolderFixture {
  const temp = createTempDir('ragdb-parent-')
  const loans = createGitRepoFixture({ dir: join(temp.path, 'repos') })

  const toolsRoot = join(temp.path, 'repos', 'tools')
  mkdirSync(toolsRoot, { recursive: true })
  writeFileSync(join(toolsRoot, 'README.md'), '# 도서관 도구\n\n반납함 점검 스크립트 모음입니다.\n')
  writeFileSync(join(toolsRoot, 'check_return_box.py'), 'def check_return_box(count: int) -> bool:\n    """반납함에 책이 남았는지 봅니다."""\n    return count > 0\n')
  const env = isolatedEnv(join(temp.path, 'repos', 'side'))
  const run = (args: string[]): string => {
    const result = spawnSync('git', [...STABLE, ...args], { cwd: toolsRoot, env, encoding: 'utf8', shell: false, windowsHide: true })
    if (result.error !== undefined || result.status !== 0) throw new Error(`git ${args.join(' ')} 실패: ${result.error?.message ?? result.stderr.trim()}`)
    return result.stdout
  }
  run(['init', '--quiet', `--initial-branch=${GIT_FIXTURE_BRANCH}`])
  run(['add', '--', 'README.md', 'check_return_box.py'])
  run(['commit', '--quiet', '--no-gpg-sign', '-m', '도구 첫 커밋'])
  const toolsHead = run(['rev-parse', 'HEAD']).trim()

  writeFixtureTree(fixtureSpec('library-docs'), join(temp.path, 'library-docs'), { only: (path) => path.startsWith('메모/') })

  return {
    root: temp.path,
    repos: [
      { relRoot: 'repos/library-loans', head: loans.head },
      { relRoot: 'repos/tools', head: toolsHead },
    ],
    plainDirs: ['library-docs', 'repos/side'],
    cleanup: () => temp.cleanup(),
  }
}

/** 이미 있는 폴더들을 빈 git 저장소로 만듭니다(커밋 없음, 이 PC의 git 설정은 읽지 않음). forced 는 첫 폴더에서 무시를 이기고 추적할 파일 */
export function initGitRepos(roots: readonly string[], forced: readonly string[] = []): void {
  const side = createTempDir('ragdb-git-side-')
  try {
    const env = isolatedEnv(side.path)
    const run = (cwd: string, args: readonly string[]): void => {
      const result = spawnSync('git', [...STABLE, ...args], { cwd, env, encoding: 'utf8', shell: false, windowsHide: true })
      if (result.error !== undefined || result.status !== 0) throw new Error(`git ${args[0]} 실패: ${result.error?.message ?? result.stderr.trim()}`)
    }
    for (const root of roots) run(root, ['init', '--quiet', `--initial-branch=${GIT_FIXTURE_BRANCH}`])
    if (roots[0] !== undefined && forced.length > 0) run(roots[0], ['add', '--force', '--', ...forced])
  } finally {
    side.cleanup()
  }
}
