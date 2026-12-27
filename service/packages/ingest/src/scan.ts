/**
 * 훑기 — 수집 경로(의 범위)를 걸어 '훑은 줄'을 만듭니다. 장부에 쓰지 않습니다(쓰는 것은 index.ts).
 *
 * 방식
 *   git    뿌리가 저장소이고 git 이 되면 그 저장소의 git 목록(ls-files -co --exclude-standard -z)
 *   walk   폴더 걷기 + 기본 제외 규칙 + .gitignore
 *   mixed  걷다가 만난 저장소(.git 이 든 폴더)는 그 저장소의 git 목록으로
 *
 * 판정 순서(core/default-rules.ts 의 머리말과 같습니다)
 *   1. 폴더 이름 규칙  2. 파일 이름 규칙  3. .gitignore(폴더 걷기일 때만)  4. 0바이트
 *   그 사이에 파일 시스템 사정(링크, 목록에 있지만 디스크에 없음, 하위 모듈, 읽을 수 없음)은 '받지 않음'으로 적습니다.
 *
 * 줄의 모양(fixtures/expected.json 이 정한 것)
 *   - 폴더 걷기: 제외된 폴더는 폴더 줄 하나로 적고 안으로 들어가지 않습니다(.gitignore 에 걸린 폴더, 링크인 폴더도 같습니다).
 *   - git 목록: 줄이 파일 단위이고 .git 줄은 없습니다. 하위 모듈(gitlink)은 폴더 줄 하나, '받지 않음'입니다.
 *
 * 링크(심볼릭 링크, 정션)는 따라가지 않습니다. 긴 경로는 Node 가 Windows 의 긴 경로 모양으로 바꿔 부릅니다.
 *
 * git 이 준 경로는 데이터입니다(safe-path.ts). 그대로 이어 붙이지 않습니다.
 *   - `..` · `.` · 빈 조각 · 역슬래시 · 드라이브 글자가 든 경로는 '받지 않음(읽을 수 없음)'으로 적습니다(색인을 손댄 저장소).
 *   - 부모 폴더 가운데 링크·정션이 있으면 그 폴더 줄 하나를 '받지 않음(링크)'으로 적고 그 아래는 보지 않습니다.
 *     git 은 정션 안으로 들어가 나열하지만, 폴더 걷기와 같이 따라가지 않습니다.
 */
import { existsSync } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import type { EntryReason, RuleId, ScanMode } from '@ragdb/contract'
import { isWithinScope, matchNameExclusion, matchSizeExclusion, toPathKey, toRootKey, type ExclusionRuleSpec } from '@ragdb/core'
import type { LoadedExclusionRule } from '@ragdb/store'
import { listRepo, readRepoFacts, type GitRunner, type RepoFacts } from './git.ts'
import { createOwnExports, type OwnFolder } from './own-export.ts'
import { createLinkGuard, direntKind, realPathOf, safeRelParts } from './safe-path.ts'

export interface ScanLine {
  /** 수집 경로 안의 상대 경로(보여 줄 모양, 구분자 /) */
  relPath: string
  pathKey: string
  isDir: boolean
  sizeBytes: number | null
  mtimeMs: number | null
  outcome: 'pending' | 'excluded' | 'not_received'
  reason: EntryReason | null
  ruleId: RuleId | null
  detail: string | null
  /** 이 줄이 든 저장소의 뿌리 열쇠(수집 경로 기준). 저장소 밖이면 null */
  repoRootKey: string | null
  gitTracked: boolean | null
  gitBlobId: string | null
}

export interface ScannedRepo extends RepoFacts {
  /** 저장소 뿌리의 상대 경로(보여 줄 모양). 수집 경로의 뿌리가 저장소면 빈 글자 */
  relRoot: string
  relRootKey: string
  /** 폴더 이름 */
  name: string
}

/** .git 은 있지만 git 목록이 실패해 걸어서 받은 저장소. git 을 부르지 않아 사실 값은 모두 null 입니다 */
export type WalkedRepo = ScannedRepo

export interface ScanOutput {
  scanMode: ScanMode
  lines: ScanLine[]
  repos: ScannedRepo[]
  /**
   * 걸어서 받은 저장소(.git 이 있는 폴더). 그 아래 파일 줄의 repoRootKey 가 이 저장소를 가리킵니다.
   * 분류가 저장소 단위로 묶을 수 있게 표시만 남깁니다(git 은 부르지 않습니다). scanMode 와 repos 의 수에는 들지 않습니다.
   */
  walkedRepos: WalkedRepo[]
  /** git 이 실패해 폴더 걷기로 물러선 자리와 까닭 */
  fallbacks: Array<{ relRoot: string; reason: string }>
}

export interface ScanInput {
  /** 수집 경로의 뿌리(절대 경로, 폴더) */
  rootAbs: string
  rules: readonly LoadedExclusionRule[]
  mode: 'auto' | 'git' | 'walk'
  /** 범위의 경로 열쇠. null 이면 전체 */
  scopeKey: string | null
  git: GitRunner
  /** 데이터 폴더(RAGDB_HOME). 수집 경로 안에 있으면 그 폴더는 받지 않습니다(보관소·장부·열쇠 파일이 자료가 되지 않게) */
  dataRoot?: string | null
  /** 안으로 들어가지 않을 폴더의 상대 경로(IngestOptions.skipPaths) */
  skipPaths?: readonly string[]
  /** 안으로 들어가지 않을 폴더 이름(IngestOptions.skipDirNames) */
  skipDirNames?: readonly string[]
  /** 이 장부가 폴더로 받은 프로젝트의 번호. 그 폴더에 우리가 쓴 파일은 받지 않습니다(own-export.ts) */
  exportOwners?: ReadonlySet<string>
}

/** 데이터 폴더가 뿌리 안에 있으면 그 상대 경로 열쇠, 뿌리 자신(또는 뿌리가 데이터 폴더 안)이면 '', 상관없으면 null */
export async function dataDirKeyUnder(rootAbs: string, dataRoot: string | null | undefined): Promise<string | null> {
  if (dataRoot == null) return null
  const pairs: Array<[string, string]> = [[toRootKey(rootAbs), toRootKey(dataRoot)]]
  // 짧은 이름(8.3)이나 다른 모양으로 적힌 경로도 같은 폴더로 보도록 실제 경로로도 견줍니다.
  pairs.push([toRootKey(await realPathOf(rootAbs)), toRootKey(await realPathOf(dataRoot))])
  for (const [rootKey, dataKey] of pairs) {
    if (rootKey === dataKey || rootKey.startsWith(`${dataKey}/`)) return ''
    const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`
    if (dataKey.startsWith(prefix)) return dataKey.slice(prefix.length)
  }
  return null
}

/** 명시적으로 git 방식을 골랐는데 쓸 수 없을 때 */
export class GitScanUnavailable extends Error {}
/** 훑으려는 뿌리가 데이터 폴더이거나 그 안일 때 */
export class DataDirScanRefused extends Error {}

interface IgnoreLevel {
  /** 이 .gitignore 가 놓인 폴더(수집 경로 기준 상대 경로). 뿌리면 빈 글자 */
  baseRel: string
  ig: Ignore
  /** 우리가 쓴 .gitignore 가 뺀 저장소(이 폴더 기준 경로 열쇠). 자료를 받을 때는 대지 않습니다 */
  repos: ReadonlySet<string>
}

const GITIGNORE_MAX_BYTES = 1024 * 1024
/** git 의 목록에 든 경로가 저장소 밖을 가리킬 수 있는 모양일 때 줄에 적는 덧말 */
export const UNSAFE_PATH_DETAIL = '저장소 밖을 가리킬 수 있는 경로입니다(`..` · 빈 조각 · 역슬래시 · 드라이브 글자)'

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' ? code : 'UNKNOWN'
}

/** 파일 시스템 오류 → 받지 않음 사유 */
export function reasonOfFsError(error: unknown): EntryReason {
  const code = errorCode(error)
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'vanished'
  if (code === 'ENAMETOOLONG') return 'path-too-long'
  return 'unreadable'
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export async function scanSource(input: ScanInput): Promise<ScanOutput> {
  const { rootAbs, rules, scopeKey, git } = input
  const lines: ScanLine[] = []
  const repos: ScannedRepo[] = []
  const walkedRepos: WalkedRepo[] = []
  /** 걸어서 받는 저장소를 적고 그 뿌리 열쇠를 돌려줍니다 */
  const noteWalkedRepo = (absRepo: string, relRoot: string): string => {
    const relRootKey = toPathKey(relRoot)
    if (!walkedRepos.some((repo) => repo.relRootKey === relRootKey)) walkedRepos.push({ relRoot, relRootKey, name: basename(absRepo), provider: null, remoteUrl: null, branch: null, head: null, lastCommitAt: null })
    return relRootKey
  }
  const fallbacks: ScanOutput['fallbacks'] = []
  const ruleIds = new Map<ExclusionRuleSpec, RuleId>(rules.map((rule) => [rule.spec, rule.ruleId]))
  const useGit = input.mode !== 'walk'
  const links = createLinkGuard()
  const own = createOwnExports(input.exportOwners ?? new Set())
  await own.lookUp(rootAbs)
  const dataKey = await dataDirKeyUnder(rootAbs, input.dataRoot)
  if (dataKey === '') throw new DataDirScanRefused('이 프로그램의 데이터 폴더(와 그 안)는 받지 않습니다')
  const skipKeys = new Set((input.skipPaths ?? []).map((path) => toPathKey(path)).filter((key) => key !== ''))
  const skipNames = new Set((input.skipDirNames ?? []).map((name) => name.normalize('NFC').toLowerCase()))
  const inDataDir = (key: string): boolean => dataKey !== null && (key === dataKey || key.startsWith(`${dataKey}/`))
  let dataDirLine = false
  /** 데이터 폴더 줄은 한 번만 적습니다 */
  const emitDataDir = (relPath: string): void => {
    if (dataDirLine) return
    dataDirLine = true
    emit({ relPath, isDir: true, outcome: 'excluded', reason: 'data-dir' })
  }

  const inScope = (key: string): boolean => isWithinScope(key, scopeKey)
  /** 범위로 내려가는 길목의 폴더인지 */
  const leadsToScope = (key: string): boolean => scopeKey !== null && scopeKey !== '' && scopeKey.startsWith(`${key}/`)

  function emit(line: Partial<ScanLine> & Pick<ScanLine, 'relPath' | 'outcome'>): void {
    lines.push({
      pathKey: toPathKey(line.relPath),
      isDir: false,
      sizeBytes: null,
      mtimeMs: null,
      reason: null,
      ruleId: null,
      detail: null,
      repoRootKey: null,
      gitTracked: null,
      gitBlobId: null,
      ...line,
    })
  }

  function excludedBy(rule: ExclusionRuleSpec): Pick<ScanLine, 'outcome' | 'reason' | 'ruleId'> {
    return { outcome: 'excluded', reason: rule.reason, ruleId: ruleIds.get(rule) ?? null }
  }

  function notReceived(error: unknown): Pick<ScanLine, 'outcome' | 'reason' | 'detail'> {
    return { outcome: 'not_received', reason: reasonOfFsError(error), detail: errorCode(error) }
  }

  function hasGitDir(absDir: string): boolean {
    return existsSync(join(absDir, '.git'))
  }

  /** 저장소인가. 받은 폴더를 git 저장소로 만든 것은 저장소로 보지 않습니다 — 그 git 목록에는 안에 든 코드 저장소가 없습니다 */
  async function isRepo(absDir: string): Promise<boolean> {
    return hasGitDir(absDir) && (await own.look(absDir)) === null
  }

  async function loadIgnore(absDir: string, relDir: string, stack: readonly IgnoreLevel[], name = '.gitignore'): Promise<readonly IgnoreLevel[]> {
    try {
      const file = join(absDir, name)
      const info = await lstat(file)
      if (!info.isFile() || info.size > GITIGNORE_MAX_BYTES) return stack
      const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
      return [...stack, { baseRel: relDir, ig: ignore().add(text), repos: (await own.look(absDir))?.ignored ?? new Set() }]
    } catch {
      return stack
    }
  }

  /** 이 폴더에 댈 .gitignore. 우리가 쓴 것이 이 저장소를 뺐으면 그것은 뺍니다 */
  function ignoreFor(stack: readonly IgnoreLevel[], key: string): readonly IgnoreLevel[] {
    return stack.filter((level) => !level.repos.has(level.baseRel === '' ? key : key.slice(toPathKey(level.baseRel).length + 1)))
  }

  /** 바깥 .gitignore 부터 차례로 대어 마지막 판정을 씁니다(안쪽의 `!` 가 바깥의 무시를 풉니다) */
  function isIgnored(stack: readonly IgnoreLevel[], relPath: string, isDir: boolean): boolean {
    let ignored = false
    for (const level of stack) {
      const local = level.baseRel === '' ? relPath : relPath.slice(level.baseRel.length + 1)
      const result = level.ig.test(isDir ? `${local}/` : local)
      if (result.ignored) ignored = true
      else if (result.unignored) ignored = false
    }
    return ignored
  }

  /** 링크의 대상이 폴더인지(따라가서 읽지는 않습니다. 줄의 폴더 표시에만 씁니다) */
  async function linkPointsToDir(abs: string): Promise<boolean> {
    try {
      return (await stat(abs)).isDirectory()
    } catch {
      return false
    }
  }

  /** 보통 파일 한 줄: 디스크의 크기와 고친 시각을 읽고 0바이트면 제외, 아니면 '대기' */
  async function fileLine(abs: string, relPath: string, gitFacts: Pick<ScanLine, 'repoRootKey' | 'gitTracked' | 'gitBlobId'>): Promise<void> {
    let info
    try {
      info = await lstat(abs)
    } catch (error) {
      emit({ relPath, ...notReceived(error), ...gitFacts })
      return
    }
    if (info.isSymbolicLink()) {
      emit({ relPath, outcome: 'not_received', reason: 'link', isDir: await linkPointsToDir(abs), ...gitFacts })
      return
    }
    if (info.isDirectory()) {
      emit({ relPath, outcome: 'not_received', reason: 'unreadable', detail: '목록에는 파일인데 디스크에는 폴더입니다', isDir: true, ...gitFacts })
      return
    }
    if (!info.isFile()) {
      emit({ relPath, outcome: 'not_received', reason: 'unreadable', detail: '보통 파일이 아닙니다', ...gitFacts })
      return
    }
    const size = { sizeBytes: info.size, mtimeMs: Math.trunc(info.mtimeMs) }
    const empty = matchSizeExclusion(rules, { isDir: false, sizeBytes: info.size })
    if (empty !== null) emit({ relPath, ...excludedBy(empty), ...size, ...gitFacts })
    else emit({ relPath, outcome: 'pending', ...size, ...gitFacts })
  }

  /** repoKey: 지금 들어와 있는 저장소의 뿌리 열쇠(가장 가까운 .git). 저장소 밖이면 null */
  async function walkDir(absDir: string, relDir: string, outer: readonly IgnoreLevel[], repoKey: string | null): Promise<void> {
    let dirents
    try {
      dirents = await readdir(absDir, { withFileTypes: true })
    } catch (error) {
      // 뿌리를 읽지 못하면 훑기 자체가 실패입니다. 하위 폴더면 그 폴더 줄을 '받지 않음'으로 적습니다.
      if (relDir === '') throw error
      emit({ relPath: relDir, isDir: true, ...notReceived(error) })
      return
    }
    let stack = await loadIgnore(absDir, relDir, outer)
    // 받은 폴더를 git 저장소로 만들었으면 git 이 따로 감춘 것도 지킵니다.
    if ((await own.look(absDir)) !== null) stack = await loadIgnore(absDir, relDir, stack, '.git/info/exclude')
    dirents.sort((a, b) => compareText(a.name, b.name))

    for (const dirent of dirents) {
      const name = dirent.name
      const relPath = relDir === '' ? name : `${relDir}/${name}`
      const key = toPathKey(relPath)
      const within = inScope(key)
      if (!within && !leadsToScope(key)) continue
      const abs = join(absDir, name)
      const kind = await direntKind(dirent, abs)

      if (kind === 'link') {
        emit({ relPath, outcome: 'not_received', reason: 'link', isDir: await linkPointsToDir(abs) })
        continue
      }

      if (kind === 'dir') {
        if (inDataDir(key)) {
          emitDataDir(relPath)
          continue
        }
        if (name === '.git' && (await own.has(abs))) {
          emit({ relPath, isDir: true, outcome: 'excluded', reason: 'own-export' })
          continue
        }
        const repoHere = useGit && (await isRepo(abs))
        // 저장소인 폴더는 이름이 빌드 폴더와 같아도 저장소로 봅니다(skipWhenTracked 규칙을 걸지 않음).
        const rule = matchNameExclusion(rules, { name, isDir: true, gitTracked: repoHere })
        if (rule !== null) {
          emit({ relPath, isDir: true, ...excludedBy(rule) })
          continue
        }
        const levels = ignoreFor(stack, key)
        if (isIgnored(levels, relPath, true)) {
          emit({ relPath, isDir: true, outcome: 'excluded', reason: 'gitignore' })
          continue
        }
        if (skipKeys.has(key) || skipNames.has(name.normalize('NFC').toLowerCase())) {
          emit({ relPath, isDir: true, outcome: 'excluded', reason: 'skipped-dir' })
          continue
        }
        if (repoHere && (await scanRepo(abs, relPath))) continue
        // git 목록이 실패해 걸어서 받아도 .git 이 있으면 저장소입니다. 안쪽의 저장소가 바깥 것을 이깁니다.
        // (폴더 걷기를 직접 고른 묶음은 여기서 표시하지 않습니다. 분류기가 돌 때 .git 줄을 보고 메웁니다 — adopt-repos.ts)
        await walkDir(abs, relPath, levels, repoHere ? noteWalkedRepo(abs, relPath) : repoKey)
        continue
      }

      if (!within) continue
      if (kind !== 'file') {
        emit({ relPath, outcome: 'not_received', reason: 'unreadable', detail: '보통 파일이 아닙니다' })
        continue
      }
      if (await own.has(abs)) {
        emit({ relPath, outcome: 'excluded', reason: 'own-export' })
        continue
      }
      // `.git` 이 파일인 경우(작업 트리, 하위 모듈)도 git 폴더 규칙으로 봅니다.
      const rule = matchNameExclusion(rules, { name, isDir: name === '.git', gitTracked: false })
      if (rule !== null) {
        emit({ relPath, ...excludedBy(rule) })
        continue
      }
      if (isIgnored(stack, relPath, false)) {
        emit({ relPath, outcome: 'excluded', reason: 'gitignore' })
        continue
      }
      await fileLine(abs, relPath, { repoRootKey: repoKey, gitTracked: null, gitBlobId: null })
    }
  }

  /** 저장소(absRepo)의 git 목록에서 우리 .gitignore 때문에 빠진 안쪽 저장소를 훑습니다. 사용자가 뺀 것은 그대로 뺍니다 */
  async function scanHidden(absRepo: string, relRoot: string, parts: readonly string[], listed: readonly string[]): Promise<void> {
    const inKey = toPathKey(parts.join('/'))
    // 목록에 있으면 거기서 훑습니다.
    if (listed.some((raw) => toPathKey(raw) === inKey || toPathKey(raw).startsWith(`${inKey}/`))) return
    const abs = join(absRepo, ...parts)
    if ((await links.firstLinkDepth(absRepo, parts, parts.length)) !== null || !(await isRepo(abs))) return
    const relOf = (count: number): string => [...(relRoot === '' ? [] : [relRoot]), ...parts.slice(0, count)].join('/')
    const relPath = relOf(parts.length)
    const repoKey = toPathKey(relPath)
    if (!inScope(repoKey) && !leadsToScope(repoKey)) return
    let levels = await loadIgnore(absRepo, relRoot, [], '.git/info/exclude')
    for (let count = 1; count <= parts.length; count += 1) {
      levels = await loadIgnore(join(absRepo, ...parts.slice(0, count - 1)), relOf(count - 1), levels)
      const at = relOf(count)
      const rule = matchNameExclusion(rules, { name: parts[count - 1] as string, isDir: true, gitTracked: count === parts.length })
      const ignored = isIgnored(ignoreFor(levels, repoKey), at, true)
      if (rule === null && !ignored && !skipKeys.has(toPathKey(at)) && !skipNames.has((parts[count - 1] as string).normalize('NFC').toLowerCase())) continue
      if (!lines.some((line) => line.relPath === at)) emit({ relPath: at, isDir: true, ...(rule !== null ? excludedBy(rule) : { outcome: 'excluded', reason: ignored ? 'gitignore' : 'skipped-dir' }) })
      return
    }
    if (!(await scanRepo(abs, relPath))) await walkDir(abs, relPath, ignoreFor(levels, repoKey), noteWalkedRepo(abs, relPath))
  }

  /** 저장소 하나를 그 저장소의 git 목록으로 훑습니다. git 이 실패하면 false(부른 쪽이 폴더 걷기로 물러섭니다) */
  async function scanRepo(absRepo: string, relRoot: string): Promise<boolean> {
    const listed = await listRepo(git, absRepo)
    if (!listed.ok) {
      fallbacks.push({ relRoot, reason: listed.reason })
      return false
    }
    const facts = await readRepoFacts(git, absRepo)
    const relRootKey = toPathKey(relRoot)
    repos.push({ relRoot, relRootKey, name: basename(absRepo), ...facts })

    // 이 저장소에서 '받지 않음(링크)'으로 이미 적은 폴더(수집 경로 기준 상대 경로)
    const linkDirs = new Set<string>()
    /** 부모 폴더(자신 포함 여부는 count 로)에 링크가 있으면 그 폴더 줄을 한 번 적고 true */
    const underLink = async (parts: readonly string[], count: number, emitLine: boolean): Promise<boolean> => {
      const depth = await links.firstLinkDepth(absRepo, parts, count)
      if (depth === null) return false
      const linkRel = [...(relRoot === '' ? [] : [relRoot]), ...parts.slice(0, depth)].join('/')
      if (emitLine && !linkDirs.has(linkRel)) {
        linkDirs.add(linkRel)
        emit({ relPath: linkRel, isDir: true, outcome: 'not_received', reason: 'link', repoRootKey: relRootKey, gitTracked: false })
      }
      return true
    }

    // 이 저장소 안에 우리가 받아 둔 폴더가 있으면(받은 뒤에 윗 폴더를 git 저장소로 만든 때) 목록에서 우리 파일을 뺍니다.
    // 표지는 목록에 없으므로 함께 쓴 파일로 찾습니다.
    const received = new Map<string, OwnFolder>()
    for (const raw of listed.listing.paths) {
      const parts = /(^|\/)(\.gitignore|claude\.md|repos\.md)$/i.test(raw) ? safeRelParts(raw) : null
      if (parts === null || parts.length < 2) continue
      const dir = parts.slice(0, -1).join('/')
      if (received.has(dir) || (await links.firstLinkDepth(absRepo, parts, parts.length - 1)) !== null) continue
      const folder = await own.look(join(absRepo, dir))
      if (folder !== null) received.set(dir, folder)
    }
    // 목록에는 우리 .gitignore 가 뺀 코드 저장소가 없습니다. 그 자리만 따로 훑습니다.
    const hidden = new Set<string>()
    for (const [dir, folder] of received) {
      for (const place of folder.places) {
        const parts = safeRelParts(`${dir}/${place}`)
        if (parts !== null && !hidden.has(toPathKey(parts.join('/')))) {
          hidden.add(toPathKey(parts.join('/')))
          await scanHidden(absRepo, relRoot, parts, listed.listing.paths)
        }
      }
    }

    for (const raw of listed.listing.paths) {
      const dirLine = raw.endsWith('/')
      const inRepo = dirLine ? raw.slice(0, -1) : raw
      if (inRepo === '') continue
      const relPath = relRoot === '' ? inRepo : `${relRoot}/${inRepo}`
      const key = toPathKey(relPath)
      // 저장소 안에 놓인 데이터 폴더(git 이 추적하지 않는 파일로 나열됨)는 받지 않습니다.
      if (dataKey !== null && inDataDir(key)) {
        emitDataDir(dataKey)
        continue
      }
      const parts = safeRelParts(inRepo)
      if (parts === null) {
        // 저장소 밖을 가리킬 수 있는 모양입니다. 파일을 열어 보지 않고 적기만 합니다.
        if (inScope(key)) {
          const index = listed.listing.index.get(raw)
          emit({ relPath, isDir: dirLine, outcome: 'not_received', reason: 'unreadable', detail: UNSAFE_PATH_DETAIL, repoRootKey: relRootKey, gitTracked: index !== undefined, gitBlobId: index?.blobId ?? null })
        }
        continue
      }
      const abs = join(absRepo, ...parts)

      if (dirLine) {
        // 추적하지 않는 폴더 줄: git 이 들어가지 않은 폴더(안에 다른 저장소가 있음)
        if (!inScope(key) && !leadsToScope(key)) continue
        if (await underLink(parts, parts.length, true)) continue
        const repoHere = await isRepo(abs)
        let dirRule: ExclusionRuleSpec | null = null
        let matchedAt = 0
        for (let at = 0; at < parts.length && dirRule === null; at += 1) {
          dirRule = matchNameExclusion(rules, { name: parts[at] as string, isDir: true, gitTracked: at === parts.length - 1 && repoHere })
          matchedAt = at
        }
        if (dirRule !== null) {
          const matchedRel = [...(relRoot === '' ? [] : [relRoot]), ...parts.slice(0, matchedAt + 1)].join('/')
          emit({ relPath: matchedRel, isDir: true, ...excludedBy(dirRule), repoRootKey: relRootKey, gitTracked: false })
          continue
        }
        if (repoHere && (await scanRepo(abs, relPath))) continue
        await walkDir(abs, relPath, [], repoHere ? noteWalkedRepo(abs, relPath) : relRootKey)
        continue
      }

      if (!inScope(key)) continue
      const index = listed.listing.index.get(raw)
      const tracked = index !== undefined
      const gitFacts = { repoRootKey: relRootKey, gitTracked: tracked, gitBlobId: index?.blobId ?? null }

      if (index?.mode === '160000') {
        emit({ relPath, isDir: true, outcome: 'not_received', reason: 'submodule', ...gitFacts })
        continue
      }
      if (received.size > 0 && (await own.has(abs))) {
        emit({ relPath, outcome: 'excluded', reason: 'own-export', ...gitFacts })
        continue
      }
      let nameRule: ExclusionRuleSpec | null = null
      for (let at = 0; at < parts.length && nameRule === null; at += 1) {
        nameRule = matchNameExclusion(rules, { name: parts[at] as string, isDir: at < parts.length - 1, gitTracked: tracked })
      }
      if (nameRule !== null) {
        emit({ relPath, ...excludedBy(nameRule), ...gitFacts })
        continue
      }
      // 부모 폴더가 링크·정션이면 그 아래는 받지 않습니다(마지막 조각이 링크인 것은 fileLine 이 봅니다).
      if (await underLink(parts, parts.length - 1, true)) continue
      await fileLine(abs, relPath, gitFacts)
    }
    return true
  }

  let scanMode: ScanMode
  const rootIsRepo = useGit && (await isRepo(rootAbs))
  if (input.mode === 'git' && !rootIsRepo) throw new GitScanUnavailable('git 방식을 골랐지만 뿌리에 .git 이 없습니다')
  if (rootIsRepo && (await scanRepo(rootAbs, ''))) {
    scanMode = 'git'
  } else {
    if (input.mode === 'git') throw new GitScanUnavailable(`git 방식을 골랐지만 git 목록을 읽지 못했습니다: ${fallbacks[0]?.reason ?? '까닭 모름'}`)
    await walkDir(rootAbs, '', [], rootIsRepo ? noteWalkedRepo(rootAbs, '') : null)
    scanMode = repos.length > 0 ? 'mixed' : 'walk'
  }

  // 같은 묶음에서 경로 열쇠는 하나뿐이어야 합니다. 대소문자·정규화만 다른 이름이 겹치면 뒤의 것을 받지 않습니다.
  lines.sort((a, b) => compareText(a.pathKey, b.pathKey) || compareText(a.relPath, b.relPath))
  const seen = new Map<string, number>()
  for (const line of lines) {
    const count = seen.get(line.pathKey) ?? 0
    seen.set(line.pathKey, count + 1)
    if (count === 0) continue
    const original = line.pathKey
    // 정규화한 경로 열쇠에는 `//` 가 나올 수 없으므로 다른 줄과 겹치지 않습니다.
    line.pathKey = `${original}//${count + 1}`
    if (line.outcome === 'pending') {
      line.outcome = 'not_received'
      line.reason = 'unreadable'
      line.detail = `경로 열쇠가 다른 줄과 겹칩니다(대소문자·유니코드 정규화만 다른 이름): ${original}`
    }
  }

  return { scanMode, lines, repos, walkedRepos, fallbacks }
}
