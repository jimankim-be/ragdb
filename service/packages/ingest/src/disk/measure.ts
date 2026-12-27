/**
 * 디스크 정리 — 크기 재기. 저장소 하나(또는 저장소 밖의 부품 · 빌드 폴더 하나)를 읽기만 하며 걷습니다.
 *
 *   scanRepo       저장소를 한 번 걸어 부품 · 빌드 폴더의 크기와, 저장소를 마지막으로 고친 날을 냅니다
 *   scanLooseDir   저장소 밖의 부품 · 빌드 폴더 하나의 크기(그 프로젝트를 요즘 쓰는지는 알 길이 없어 내지 않습니다)
 *
 * 지키는 것
 *   - 들어가는 자리는 부르는 쪽이 준 뿌리 + 상대 경로뿐이고, 들어가기 전에 조각마다 링크인지 봅니다(자신까지).
 *   - 링크 · 접합점은 세지도 들어가지도 않습니다. stat 이 아니라 lstat 만 씁니다.
 *   - 읽지 못한 폴더 · 파일은 세고(unreadable) 넘어갑니다.
 *   - 파일 내용은 읽지 않습니다. 하나의 예외는 .gitignore(보통 파일 · 링크 아님 · 256KB 이하일 때 256KB 까지)입니다.
 *   - `.git` 은 폴더일 때만 HEAD · index · logs/HEAD 를 lstat 합니다(읽지 않습니다). git 을 부르지 않습니다.
 *   - 재귀 없이 쌓아 걷고, 200항목마다 이벤트 루프를 내주며 멈춤을 봅니다. 항목 수와 깊이에 윗선이 있습니다.
 *   - lstat 은 셋씩만 한꺼번에 겁니다(Node 의 파일 일꾼 넷 가운데 하나는 늘 남깁니다). 묶음이 한도(10초) 안에 돌아오지 않으면
 *     멈추고 stalled 로 알립니다(부르는 쪽이 드라이브가 끊긴 것으로 칩니다).
 *   - 하드 링크(nlink 2 이상)의 크기는 함께 쓰는 크기(sharedBytes)로 따로 더합니다.
 *   - 드라이브를 통째로 훑는 쪽(walk.ts)이 부를 때: 저장소 안에서 만난 운영체제 · 휴지통 · 이 프로그램의 폴더는 들어가지 않고,
 *     캐시 · 도구 폴더와 .git 은 크기만 더합니다(classifyDir). 저장소 전체의 크기(bytes)와 안쪽 저장소의 자리(nestedRels)를 함께 돌려줍니다.
 * 원래 파일을 바꾸는 호출은 없습니다(lstat · readdir · createReadStream 뿐).
 */
import { createReadStream } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { toRootKey } from '@ragdb/core'
import { createLinkGuard, direntKind, realPathOf, resolveInside, safeRelParts } from '../safe-path.ts'
import { devDirKind, hasProgramSignal, ignoreVerdict, isLockName, lockFor } from './rules.ts'

export const MEASURE_YIELD_EVERY = 200
/**
 * 한꺼번에 거는 lstat 의 수. Node 의 파일 일꾼은 기본 넷이라, 답이 늦는 디스크에서도 하나는 늘 남게 셋만 겁니다
 * (남은 하나로 화면 파일 내주기 · 넣기 · 드라이브 목록이 돕니다).
 */
export const LSTAT_BATCH = 3
/** lstat 묶음 하나를 기다리는 한도. 넘으면 그 드라이브가 끊긴 것으로 칩니다 */
export const LSTAT_STALL_MS = 10_000
/** 한도 안에 돌아오지 않았다는 표시 */
export const STALLED: unique symbol = Symbol('stalled')

/**
 * 돌아오지 않는 부름을 지켜봅니다. run(work) 은 work 의 값, 또는 한도 안에 돌아오지 않으면 STALLED 를 냅니다.
 * 부름마다 한도를 처음부터 셉니다(타이머는 하나를 다시 씁니다). 다 쓰면 stop() 으로 타이머를 치웁니다.
 */
export function createStallWatch(limitMs: number) {
  let onStall: (() => void) | null = null
  let fired = false
  let timer: NodeJS.Timeout | null = null
  /** 한도를 처음부터 다시 셉니다(타이머는 하나를 다시 씁니다). 기다리는 부름이 없을 때 울린 타이머는 아무 일도 하지 않습니다 */
  const arm = (): void => {
    if (!Number.isFinite(limitMs)) return
    if (timer !== null) {
      timer.refresh()
      return
    }
    timer = setTimeout(() => {
      if (onStall === null) return
      fired = true
      onStall()
    }, Math.max(1, limitMs))
    timer.unref()
  }
  return {
    run<T>(work: Promise<T>): Promise<T | typeof STALLED> {
      if (fired) {
        // 늦게 돌아온 실패가 잡히지 않은 거절이 되지 않게 합니다.
        work.catch(() => undefined)
        return Promise.resolve(STALLED)
      }
      return new Promise<T | typeof STALLED>((resolve, reject) => {
        onStall = () => {
          onStall = null
          resolve(STALLED)
        }
        arm()
        work.then(
          (value) => {
            if (fired) return
            onStall = null
            resolve(value)
          },
          (error: unknown) => {
            if (fired) return
            onStall = null
            reject(error)
          },
        )
      })
    },
    stop(): void {
      if (timer !== null) clearTimeout(timer)
      timer = null
      onStall = null
    },
  }
}
export type StallWatch = ReturnType<typeof createStallWatch>
export const IGNORE_FILE_MAX_BYTES = 256 * 1024

export interface MeasureContext {
  /** 이 프로그램의 자료 폴더의 열쇠들(글자 그대로의 것과 실제 경로의 것). 만나면 들어가지 않습니다 */
  dataKeys?: ReadonlySet<string>
  /** true 를 돌려주면 멈춥니다 */
  isCanceled?(): boolean
  /** 양보할 때마다 그동안 본 파일 수와 잰 크기(더할 값)를 알립니다 */
  onProgress?(delta: { files: number; bytes: number }): void
  /** 이번 걷기의 항목 윗선 */
  maxEntries?: number
  maxDepth?: number
  /**
   * 저장소 안에서 만난 폴더(부품 · 빌드 이름이 아닌 것)를 어떻게 할지: 'skip' = 들어가지 않음(운영체제 · 휴지통 · 이 프로그램의 것),
   * 'size' = 크기만 더함(캐시 · 도구 폴더 따위. 고친 날은 봅니다), null = 보통대로 걷습니다. 드라이브를 통째로 훑는 쪽(walk.ts)이 줍니다
   */
  classifyDir?(abs: string, name: string): 'skip' | 'size' | null
  /** lstat 묶음을 기다리는 한도(ms). 기본 10초 */
  lstatStallMs?: number
}

export interface DevDirScan {
  /** 저장소 안의 상대 위치(packages/web/node_modules 도 됩니다) */
  rel: string
  name: string
  kind: 'parts' | 'build'
  /** 안의 합(다른 곳과 함께 쓰는 크기는 빼고) */
  bytes: number
  /** 하드 링크라 지워도 돌아오지 않는 크기 */
  sharedBytes: number
  files: number
  /** 같은 폴더의 파일 이름(설정 파일을 찾는 데) */
  siblings: string[]
  /** 잠금 파일을 찾은 자리: 같은 자리 / 저장소 뿌리까지 올라가며 만난 윗폴더 / 없음 */
  lockAt: 'beside' | 'ancestor' | null
  lockName: string | null
  ignore: 'ignored' | 'not-ignored' | 'unsure'
  /** 이 폴더를 다 재지 못했음(윗선 · 읽지 못한 것) — 잰 크기는 아랫값입니다 */
  partial: boolean
}

export interface RepoScan {
  /**
   * 저장소를 마지막으로 고친 날. 부품 · 빌드 폴더와 .git 안을 뺀 파일의 고친 날 가운데 가장 새 것과,
   * .git/HEAD · .git/index · .git/logs/HEAD 의 고친 날(lstat 만) 가운데 큰 값. 하나도 못 보면 null.
   * 빌드 이름의 폴더(dist · build · out · target)는 .gitignore 가 빼 둔 것으로 확인됐을 때만 뺍니다 —
   * 확인되지 않은 것은 추적 중인 소스일 수 있어 그 안의 파일도 고친 날에 넣습니다.
   * 안쪽 저장소는 들어가지 않고 그 .git 의 같은 세 파일만 봅니다.
   */
  lastTouchedMs: number | null
  dirs: DevDirScan[]
  unreadable: number
  /** 윗선(항목 수 · 깊이)에서 멈춘 곳이 있음 */
  truncated: boolean
  /** 본 항목 수 */
  entries: number
  canceled: boolean
  /** 저장소 안 모든 파일의 크기 합(부품 · 빌드 폴더 · .git · 함께 쓰는 크기 포함. 들어가지 않은 안쪽 저장소는 빼고) — 폴더 크기에 올리는 값 */
  bytes: number
  /** 저장소 안에서 본 파일 수(같은 범위) */
  files: number
  /** 들어가지 않은 안쪽 저장소의 상대 위치(저장소 뿌리에서, 구분자 /). 200개까지 */
  nestedRels: string[]
  /**
   * 들어가지 않고 건너뛴 안쪽 저장소(.git 이 든 아래 폴더)의 수. 그 안의 파일은 보지 않으므로(그 .git 의 고친 날만 봅니다)
   * 0 보다 크면 "요즘 손댔는지"를 다 알지 못한 저장소입니다 — 바깥 저장소의 부품 폴더를 안쪽 프로젝트가 쓰고 있을 수 있습니다.
   */
  nestedRepos: number
  /**
   * 저장소 뿌리에 .exe 와 .dll 이 함께 있음 — 내려받아 그대로 쓰는 도구일 수 있습니다(고치지 않을 뿐 쓰고 있는 것).
   * 부품 · 빌드 폴더가 든 자리의 같은 신호는 DevDirScan.siblings 로 봅니다.
   */
  rootProgram: boolean
  /** lstat 이 한도 안에 돌아오지 않아 멈췄습니다(드라이브가 끊긴 것으로 봅니다). 이때 canceled 도 참입니다 */
  stalled: boolean
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** 자료 폴더의 열쇠들(글자와 실제 경로 둘 다) */
export async function dataKeysOf(dataRoot: string | null): Promise<Set<string>> {
  if (dataRoot === null) return new Set()
  return new Set([toRootKey(dataRoot), toRootKey(await realPathOf(dataRoot))])
}

/**
 * 폴더로 들어가도 되는지 보고 절대 경로를 돌려줍니다. 걸리면 null.
 * rel 이 빈 글자면 뿌리 자신입니다. 그 밖에는 조각 검사 → 뿌리 안쪽 검사 → 자신까지 링크 검사를 거칩니다.
 * 끝으로 lstat 해 링크가 아니고 폴더일 때만 통과합니다.
 */
export async function enterDir(rootAbs: string, rel: string): Promise<string | null> {
  let abs = rootAbs
  if (rel !== '') {
    const parts = safeRelParts(rel)
    const inside = resolveInside(rootAbs, rel)
    if (parts === null || inside === null) return null
    if ((await createLinkGuard().firstLinkDepth(rootAbs, parts, parts.length)) !== null) return null
    abs = inside
  }
  try {
    const info = await lstat(abs)
    return info.isSymbolicLink() || !info.isDirectory() ? null : abs
  } catch {
    return null
  }
}

/** 걷는 동안 함께 쓰는 셈: 항목 수 · 읽지 못한 수 · 윗선 · 멈춤 */
function createCounter(ctx: MeasureContext) {
  const maxEntries = ctx.maxEntries ?? Number.POSITIVE_INFINITY
  const maxDepth = ctx.maxDepth ?? Number.POSITIVE_INFINITY
  const state = { entries: 0, unreadable: 0, truncated: false, full: false, canceled: false, stalled: false }
  const watch = createStallWatch(ctx.lstatStallMs ?? LSTAT_STALL_MS)
  let since = 0
  let files = 0
  let bytes = 0
  const flush = (): void => {
    if (files === 0 && bytes === 0) return
    ctx.onProgress?.({ files, bytes })
    files = 0
    bytes = 0
  }
  return {
    state,
    maxDepth,
    flush,
    watch,
    /** lstat 이 돌아오지 않았습니다: 멈춥니다 */
    stall(): void {
      state.stalled = true
      state.canceled = true
    },
    /** 파일 하나를 봤습니다(진행 알림용) */
    seen(fileBytes: number): void {
      files += 1
      bytes += fileBytes
    },
    /** 항목 하나를 셉니다. 더 가면 안 되면 false */
    async step(): Promise<boolean> {
      if (state.canceled || state.full) return false
      state.entries += 1
      since += 1
      if (since >= MEASURE_YIELD_EVERY) {
        since = 0
        flush()
        await tick()
        if (ctx.isCanceled?.() === true) {
          state.canceled = true
          return false
        }
      }
      if (state.entries > maxEntries) {
        state.full = true
        state.truncated = true
        return false
      }
      return true
    },
    stopped: (): boolean => state.canceled || state.full,
  }
}

type Counter = ReturnType<typeof createCounter>

/** 셋씩 lstat 합니다. 묶음이 한도 안에 돌아오지 않으면 STALLED(지켜보는 것을 주지 않으면 끝까지 기다립니다) */
async function lstatAll(paths: readonly string[], watch: StallWatch | null = null): Promise<Array<Awaited<ReturnType<typeof lstat>> | null> | typeof STALLED> {
  const out: Array<Awaited<ReturnType<typeof lstat>> | null> = []
  for (let at = 0; at < paths.length; at += LSTAT_BATCH) {
    const batch = paths.slice(at, at + LSTAT_BATCH)
    const work = Promise.all(batch.map((path) => lstat(path).catch(() => null)))
    const got = watch === null ? await work : await watch.run(work)
    if (got === STALLED) return STALLED
    out.push(...got)
  }
  return out
}

/** 부품 · 빌드 폴더 하나를 통째로 잽니다(안에서 다시 가르지 않습니다) */
async function measureDir(startAbs: string, startDepth: number, ctx: MeasureContext, counter: Counter): Promise<{ bytes: number; sharedBytes: number; files: number; partial: boolean; newestMs: number | null }> {
  const dataKeys = ctx.dataKeys ?? new Set<string>()
  const unreadableBefore = counter.state.unreadable
  let bytes = 0
  let sharedBytes = 0
  let files = 0
  let partial = false
  /** 안의 파일 가운데 가장 새 고친 날(빌드 폴더가 소스일 수 있을 때 저장소의 고친 날에 넣습니다) */
  let newestMs: number | null = null
  // 같은 파일(dev + ino)을 한 번만 세는 집합에는 nlink 가 2 이상인 파일만 담습니다.
  const sharedSeen = new Set<string>()
  const stack: Array<{ abs: string; depth: number }> = [{ abs: startAbs, depth: startDepth }]
  walking: while (stack.length > 0) {
    const dir = stack.pop() as { abs: string; depth: number }
    let dirents
    try {
      dirents = await readdir(dir.abs, { withFileTypes: true })
    } catch {
      counter.state.unreadable += 1
      continue
    }
    const fileAbs: string[] = []
    for (const dirent of dirents) {
      if (!(await counter.step())) break walking
      const abs = join(dir.abs, dirent.name)
      const kind = await direntKind(dirent, abs)
      // 링크 · 접합점은 세지도 들어가지도 않습니다.
      if (kind === 'link') continue
      if (kind === 'dir') {
        if (dataKeys.size > 0 && dataKeys.has(toRootKey(abs))) continue
        if (dir.depth + 1 > counter.maxDepth) {
          counter.state.truncated = true
          partial = true
          continue
        }
        stack.push({ abs, depth: dir.depth + 1 })
      } else if (kind === 'file') fileAbs.push(abs)
    }
    const infos = await lstatAll(fileAbs, counter.watch)
    if (infos === STALLED) {
      counter.stall()
      break walking
    }
    for (const info of infos) {
      if (info === null) {
        counter.state.unreadable += 1
        continue
      }
      if (!info.isFile()) continue
      files += 1
      const mtime = Math.trunc(Number(info.mtimeMs))
      if (newestMs === null || mtime > newestMs) newestMs = mtime
      const size = Number(info.size)
      if (Number(info.nlink) >= 2) {
        const key = `${String(info.dev)}:${String(info.ino)}`
        if (!sharedSeen.has(key)) {
          sharedSeen.add(key)
          sharedBytes += size
        }
        counter.seen(0)
      } else {
        bytes += size
        counter.seen(size)
      }
    }
  }
  if (counter.stopped() || counter.state.unreadable > unreadableBefore) partial = true
  return { bytes, sharedBytes, files, partial, newestMs }
}

/** 무시 규칙 파일의 글. 없으면 빈 글자, 읽으면 안 되거나(링크 · 보통 파일 아님 · 256KB 넘음) 읽지 못했으면 null */
export async function readIgnoreText(abs: string): Promise<string | null> {
  let info
  try {
    info = await lstat(abs)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null
  }
  if (info.isSymbolicLink() || !info.isFile() || Number(info.size) > IGNORE_FILE_MAX_BYTES) return null
  if (Number(info.size) === 0) return ''
  try {
    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(abs, { flags: 'r', end: IGNORE_FILE_MAX_BYTES - 1 })
      stream.on('data', (chunk) => chunks.push(chunk as Buffer))
      stream.on('error', reject)
      stream.on('end', () => resolve())
    })
    return Buffer.concat(chunks).toString('utf8')
  } catch {
    return null
  }
}

/** 안쪽 저장소의 상대 위치를 적어 두는 윗선 */
export const NESTED_RELS_MAX = 200

function result(lastTouchedMs: number | null, dirs: DevDirScan[], counter: Counter, more: { nestedRepos?: number; nestedRels?: string[]; bytes?: number; files?: number; extraEntries?: number; rootProgram?: boolean } = {}): RepoScan {
  counter.flush()
  counter.watch.stop()
  return {
    lastTouchedMs,
    dirs,
    unreadable: counter.state.unreadable,
    truncated: counter.state.truncated,
    entries: counter.state.entries + (more.extraEntries ?? 0),
    canceled: counter.state.canceled,
    nestedRepos: more.nestedRepos ?? 0,
    nestedRels: more.nestedRels ?? [],
    bytes: more.bytes ?? 0,
    files: more.files ?? 0,
    rootProgram: more.rootProgram ?? false,
    stalled: counter.state.stalled,
  }
}

/**
 * `.git` 의 고친 날들(lstat 만 — 읽지 않습니다). `.git` 이 폴더일 때만 그 안의 HEAD · index · logs/HEAD 를 봅니다.
 * 링크이거나 파일(워크트리 · 서브모듈)이면 안을 보지 않습니다(파일이면 그 파일 자신의 고친 날만 돌려줍니다).
 */
async function gitTouchTimes(dirAbs: string, includeGitFile: boolean): Promise<number[]> {
  const out: number[] = []
  try {
    const git = await lstat(join(dirAbs, '.git'))
    if (git.isSymbolicLink()) return out
    if (git.isDirectory()) {
      const infos = await lstatAll([join(dirAbs, '.git', 'HEAD'), join(dirAbs, '.git', 'index'), join(dirAbs, '.git', 'logs', 'HEAD')])
      for (const info of infos === STALLED ? [] : infos) {
        if (info !== null && info.isFile()) out.push(Math.trunc(Number(info.mtimeMs)))
      }
    } else if (includeGitFile && git.isFile()) out.push(Math.trunc(Number(git.mtimeMs)))
  } catch {
    // .git 을 못 봐도 계속합니다(고친 날은 파일에서 봅니다).
  }
  return out
}

/**
 * 저장소 하나를 한 번 걷습니다. 들어갈 수 없으면(없어짐 · 링크로 바뀜 · 폴더가 아님) null.
 * repoRel 이 빈 글자면 살펴본 곳 자신이 저장소입니다.
 */
export async function scanRepo(rootAbs: string, repoRel: string, ctx: MeasureContext = {}): Promise<RepoScan | null> {
  const repoAbs = await enterDir(rootAbs, repoRel)
  if (repoAbs === null) return null
  const counter = createCounter(ctx)
  const dataKeys = ctx.dataKeys ?? new Set<string>()
  const dirs: DevDirScan[] = []
  let touched: number | null = null
  const touch = (ms: number): void => {
    if (touched === null || ms > touched) touched = ms
  }

  let nestedRepos = 0
  let rootProgram = false
  const nestedRels: string[] = []
  /** 저장소 안 모든 파일의 합(폴더 크기에 올리는 값) */
  let totalBytes = 0
  let totalFiles = 0
  /**
   * 크기만 더하는 폴더(.git · 캐시 · 도구 폴더)를 잴 때 쓰는 셈. 저장소의 "다 재지 못함"에 섞이지 않게 따로 둡니다
   * (.git 안의 읽지 못한 파일 하나 때문에 부품 폴더가 "물어봄"으로 내려가지 않게). 항목 수는 끝에 더해 돌려줍니다. 진행은 알리지 않습니다.
   */
  const { onProgress: _skipProgress, ...quiet } = ctx
  const side = createCounter(quiet)
  const sizeOnly = async (abs: string, depth: number, touching: boolean): Promise<void> => {
    if (counter.stopped() || side.stopped()) return
    const measured = await measureDir(abs, depth, ctx, side)
    if (side.state.stalled) counter.stall()
    totalBytes += measured.bytes + measured.sharedBytes
    totalFiles += measured.files
    if (touching && measured.newestMs !== null) touch(measured.newestMs)
  }

  // `.git` 이 폴더일 때만 그 안의 세 파일을 lstat 합니다(읽지 않습니다). 링크이거나 파일(워크트리)이면 안을 보지 않습니다.
  // (뿌리의 `.git` 파일은 아래에서 뿌리의 보통 파일로 함께 보입니다.)
  for (const ms of await gitTouchTimes(repoAbs, false)) touch(ms)

  let rootIgnore: Promise<string | null> | null = null
  const rootIgnoreText = (): Promise<string | null> => (rootIgnore ??= readIgnoreText(join(repoAbs, '.gitignore')))

  interface Frame {
    abs: string
    rel: string
    depth: number
    /** 윗폴더들의 잠금 파일 이름(가까운 것부터) */
    locksAbove: readonly string[][]
  }
  const stack: Frame[] = [{ abs: repoAbs, rel: '', depth: 0, locksAbove: [] }]
  walking: while (stack.length > 0) {
    const dir = stack.pop() as Frame
    let dirents
    try {
      dirents = await readdir(dir.abs, { withFileTypes: true })
    } catch {
      counter.state.unreadable += 1
      continue
    }
    // 저장소 안의 저장소(.git 이 든 아래 폴더)는 들어가지 않습니다. 다만 "통째로 모름"으로 두면 지금 쓰는 안쪽 프로젝트가
    // 바깥 저장소의 node_modules 를 쓰고 있어도(Node 는 윗폴더의 것을 찾아 씁니다) 바깥 저장소가 쉬는 것으로 보입니다.
    // 그래서 그 .git 의 고친 날을 넣고, 안쪽 저장소가 있었다는 것을 세어 알립니다(부르는 쪽이 확실에 두지 않습니다).
    if (dir.depth > 0 && dirents.some((dirent) => dirent.name.toLowerCase() === '.git')) {
      nestedRepos += 1
      if (nestedRels.length < NESTED_RELS_MAX) nestedRels.push(dir.rel)
      for (const ms of await gitTouchTimes(dir.abs, true)) touch(ms)
      continue
    }

    const fileNames: string[] = []
    const fileAbs: string[] = []
    const subdirs: Array<{ abs: string; name: string }> = []
    const devDirs: Array<{ abs: string; name: string; kind: 'parts' | 'build' }> = []
    for (const dirent of dirents) {
      if (!(await counter.step())) break walking
      const abs = join(dir.abs, dirent.name)
      const kind = await direntKind(dirent, abs)
      if (kind === 'link') continue
      if (kind === 'dir') {
        if (dirent.name.toLowerCase() === '.git') {
          // .git 은 크기만 더합니다(고친 날은 위에서 세 파일로 따로 봤습니다).
          await sizeOnly(abs, dir.depth + 1, false)
          continue
        }
        if (dataKeys.size > 0 && dataKeys.has(toRootKey(abs))) continue
        const devKind = devDirKind(dirent.name)
        if (devKind !== null) {
          devDirs.push({ abs, name: dirent.name, kind: devKind })
          continue
        }
        const how = ctx.classifyDir?.(abs, dirent.name) ?? null
        if (how === 'skip') continue
        // 크기만 재는 곳(캐시 · 도구 폴더): 올리지 않고 크기만 더합니다. 그 안의 고친 날은 저장소를 손댄 것으로 칩니다(IDE 가 쓰는 폴더).
        if (how === 'size') await sizeOnly(abs, dir.depth + 1, true)
        else subdirs.push({ abs, name: dirent.name })
      } else if (kind === 'file') {
        fileNames.push(dirent.name)
        fileAbs.push(abs)
      }
    }
    if (dir.depth === 0) rootProgram = hasProgramSignal(fileNames)
    const infos = await lstatAll(fileAbs, counter.watch)
    if (infos === STALLED) {
      counter.stall()
      break walking
    }
    for (const info of infos) {
      if (info === null) counter.state.unreadable += 1
      else if (info.isFile()) {
        touch(Math.trunc(Number(info.mtimeMs)))
        totalBytes += Number(info.size)
        totalFiles += 1
        counter.seen(0)
      }
    }

    let besideIgnore: Promise<string | null> | null = null
    for (const dev of devDirs) {
      if (counter.stopped()) break walking
      const rel = dir.rel === '' ? dev.name : `${dir.rel}/${dev.name}`
      const measured = await measureDir(dev.abs, dir.depth + 1, ctx, counter)
      totalBytes += measured.bytes + measured.sharedBytes
      totalFiles += measured.files
      let lockName = lockFor(dev.name, fileNames)
      let lockAt: DevDirScan['lockAt'] = lockName === null ? null : 'beside'
      if (lockName === null) {
        for (const names of dir.locksAbove) {
          lockName = lockFor(dev.name, names)
          if (lockName !== null) {
            lockAt = 'ancestor'
            break
          }
        }
      }
      let ignore: DevDirScan['ignore'] = 'unsure'
      if (dev.kind === 'build') {
        const rootText = await rootIgnoreText()
        const besideText = dir.rel === '' ? '' : await (besideIgnore ??= readIgnoreText(join(dir.abs, '.gitignore')))
        if (rootText !== null && besideText !== null) ignore = ignoreVerdict(rootText, rel, dir.rel === '' ? null : besideText)
        // 무시 규칙이 빼 둔 것으로 확인되지 않은 빌드 이름의 폴더는 추적 중인 소스일 수 있습니다(build/webpack.config.js).
        // 그 안의 파일을 고쳤으면 저장소를 손댄 것으로 칩니다.
        if (ignore !== 'ignored' && measured.newestMs !== null) touch(measured.newestMs)
      }
      dirs.push({ rel, name: dev.name, kind: dev.kind, bytes: measured.bytes, sharedBytes: measured.sharedBytes, files: measured.files, siblings: fileNames, lockAt, lockName, ignore, partial: measured.partial })
    }

    const locksHere = fileNames.filter(isLockName)
    const locksAbove = locksHere.length > 0 ? [locksHere, ...dir.locksAbove] : dir.locksAbove
    // 이름순으로 걷도록 거꾸로 쌓습니다.
    subdirs.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
    for (const sub of subdirs) {
      if (dir.depth + 1 > counter.maxDepth) {
        counter.state.truncated = true
        continue
      }
      stack.push({ abs: sub.abs, rel: dir.rel === '' ? sub.name : `${dir.rel}/${sub.name}`, depth: dir.depth + 1, locksAbove })
    }
  }
  side.flush()
  side.watch.stop()
  if (side.state.canceled) counter.state.canceled = true
  return result(touched, dirs, counter, { nestedRepos, nestedRels, bytes: totalBytes, files: totalFiles, extraEntries: side.state.entries, rootProgram })
}

/**
 * 저장소 밖의 부품 · 빌드 폴더 하나를 잽니다. 들어갈 수 없으면 null.
 * 그 폴더가 든 프로젝트를 최근에 쓰는지는 알 길이 없어 lastTouchedMs 는 늘 null 입니다.
 */
export async function scanLooseDir(rootAbs: string, dirRel: string, ctx: MeasureContext = {}): Promise<RepoScan | null> {
  if (dirRel === '') return null
  const dirAbs = await enterDir(rootAbs, dirRel)
  if (dirAbs === null) return null
  const name = basename(dirAbs)
  const kind = devDirKind(name)
  const counter = createCounter(ctx)
  if (kind === null) return result(null, [], counter)
  const siblings: string[] = []
  try {
    const parentAbs = dirname(dirAbs)
    for (const dirent of await readdir(parentAbs, { withFileTypes: true })) {
      if (!(await counter.step())) break
      if ((await direntKind(dirent, join(parentAbs, dirent.name))) === 'file') siblings.push(dirent.name)
    }
  } catch {
    counter.state.unreadable += 1
  }
  const measured = await measureDir(dirAbs, 1, ctx, counter)
  const lockName = lockFor(name, siblings)
  const dirs: DevDirScan[] = [{ rel: name, name, kind, bytes: measured.bytes, sharedBytes: measured.sharedBytes, files: measured.files, siblings, lockAt: lockName === null ? null : 'beside', lockName, ignore: 'unsure', partial: measured.partial }]
  return result(null, dirs, counter, { bytes: measured.bytes + measured.sharedBytes, files: measured.files })
}
