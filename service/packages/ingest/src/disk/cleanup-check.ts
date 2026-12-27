/**
 * 디스크 정리 — 지우기 직전의 확인. 읽기만 합니다(lstat · opendir · realpath 뿐). 지우는 부름은 이 파일에 없습니다.
 *
 *   statTarget        대상 하나: 있는가 · 종류 · 링크인가 · 경로의 어느 마디에도 링크가 끼지 않았는가(realpath) · 같은 볼륨인가(dev) · 크기 · 고친 날
 *   countDir          폴더 하나의 안을 셉니다: 찾을 때(measure.ts)와 같은 규칙의 파일 수 · 크기 · 함께 쓰는 크기, 그리고
 *                     휴지통 확인용 온 크기 · 링크 수 · 재분석 지점 수 · 가장 새 고친 날 · 가장 긴 경로 · 비밀 값 · 개인 서류로 보이는 이름
 *   dirSignals        윗폴더 하나의 목록에서 훑기가 보는 신호(동기화 표식 · 자리 표시 파일 · .exe 와 .dll · 링크로 보이는 이름)
 *   ancestorSignals   위의 것을 아래 마디 하나에 맞춰 답합니다
 *   badNamePart       윈도우의 다른 길(Win32 규칙)에서 다른 파일을 가리킬 수 있는 이름인가
 *   fenceOf           시험용 울타리(RAGDB_SURVEY_SANDBOX)와 시험 러너(VITEST) — process.env 를 직접 읽습니다(바꿔 끼울 수 없게)
 *   insideFence       그 경로가 울타리 안쪽인가. 지우는 함수 자신이 한 번 더 봅니다
 *
 * 항목 판정(countDir 와 purge.ts 가 같은 규칙을 씁니다 — 목록이 링크라 한 것을 lstat 으로 다시 보는 도우미는 쓰지 않습니다):
 *   1. 목록(opendir)이 링크라 한 항목은 lstat 결과와 상관없이 들어가지 않습니다. lstat 도 링크라 하면 links, 아니면(또는 lstat 을 못 하면) reparse.
 *   2. 폴더 항목은 들어가기 직전에 lstat 을 봐서 폴더이고 · 링크가 아니고 · dev 가 뿌리와 같을 때만 들어갑니다. 아니면 reparse.
 *   3. 그 밖(보통 파일)은 lstat 으로 셉니다. 보통 파일도 폴더도 아닌 것은 세지 않습니다.
 */
import { lstat, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { toRootKey } from '@ragdb/core'
import { safeRelParts } from '../safe-path.ts'
import { personalWordIn } from '../survey/bundles.ts'
import { CLOUD_MARKER_NAMES, isSecretName } from './rules.ts'

/** 시험용 울타리의 환경 변수(살펴보기 · 디스크 정리가 함께 씁니다) */
export const CLEANUP_FENCE_ENV = 'RAGDB_SURVEY_SANDBOX'
const YIELD_EVERY = 200
const LSTAT_BATCH = 3
const tick = (): Promise<void> => new Promise((done) => setImmediate(done))
const lowerOf = (name: string): string => name.normalize('NFC').toLowerCase()
const underKey = (key: string, parent: string): boolean => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`)

/** 상대 경로(구분자 /)를 조각으로. 밖을 가리킬 수 있는 모양이면 null (safe-path 의 것 그대로) */
export const cleanupRelParts = safeRelParts

// ───────────────────────────── 이름 ─────────────────────────────

const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
// * ? " < > | / (제어 글자 U+0000~U+001F 는 아래에서 글자 번호로 봅니다)
const BAD_CHARS = /[*?"<>|/]/
const hasControlChar = (text: string): boolean => {
  for (let at = 0; at < text.length; at += 1) if (text.charCodeAt(at) < 0x20) return true
  return false
}

/**
 * 조각 하나가 윈도우의 다른 길(Win32 규칙)에서 다른 파일을 가리킬 수 있는 이름인가.
 * 끝이 '.' 이나 ' ' / 예약 이름(CON · PRN · AUX · NUL · COM1~9 · LPT1~9 — 확장자가 붙은 것 포함, 대소문자 가리지 않음) / 제어 글자 / * ? " < > | / 가 듦
 */
export function badNamePart(part: string): boolean {
  if (part === '') return true
  if (part.endsWith('.') || part.endsWith(' ')) return true
  if (RESERVED_NAME.test(part)) return true
  return BAD_CHARS.test(part) || hasControlChar(part)
}

// ───────────────────────────── 울타리 ─────────────────────────────

export type Fence = { on: false } | { on: true; dir: string } | { on: true; dir: null }

/**
 * 지우는 함수가 따르는 울타리. process.env 를 직접 읽습니다.
 *   울타리 변수가 없고 시험 러너도 아니면 { on: false }
 *   시험 러너인데 울타리 변수가 없으면 { on: true, dir: null } = 모두 거절
 *   울타리 변수가 있으면 꼴을 봅니다: 절대 경로 · 있는 폴더 · 링크 아님 · 드라이브 뿌리 아님 · 홈과 그 윗자리가 아님 · 드라이브 뿌리에서 조각 2개 이상.
 *   하나라도 어긋나면 { on: true, dir: null }(모두 거절). 통과하면 dir = realpath(울타리)
 */
export async function fenceOf(): Promise<Fence> {
  const text = process.env[CLEANUP_FENCE_ENV]?.trim()
  if (text === undefined || text === '') return process.env.VITEST === undefined ? { on: false } : { on: true, dir: null }
  const refuse: Fence = { on: true, dir: null }
  if (!isAbsolute(text)) return refuse
  const abs = resolve(text)
  const root = parse(abs).root
  if (root === abs) return refuse
  if (abs.slice(root.length).split(sep).filter((part) => part !== '').length < 2) return refuse
  let real: string
  try {
    const info = await lstat(abs)
    if (info.isSymbolicLink() || !info.isDirectory()) return refuse
    real = await realpath(abs)
  } catch {
    return refuse
  }
  // 홈 자신과 그 윗자리는 울타리가 될 수 없습니다(울타리가 홈을 품으면 울타리가 아닙니다).
  let home: string | null = null
  try {
    home = homedir()
  } catch {
    home = null
  }
  if (home !== null && home !== '') {
    const homeKey = toRootKey(home)
    if (underKey(homeKey, toRootKey(abs)) || underKey(homeKey, toRootKey(real))) return refuse
  }
  if (parse(real).root === real) return refuse
  return { on: true, dir: real }
}

/**
 * 그 경로가 지워도 되는 울타리 안쪽인가. 울타리가 꺼져 있으면(실제 사용) 참, "모두 거절"이면 거짓.
 * 그 밖에는 realpath(abs 의 부모)가 울타리 아래이고 abs 가 울타리 자신이 아닐 때만 참입니다.
 */
export async function insideFence(abs: string, fence?: Fence): Promise<boolean> {
  const mine = fence ?? (await fenceOf())
  if (!mine.on) return true
  if (mine.dir === null) return false
  if (!isAbsolute(abs)) return false
  const target = resolve(abs)
  const fenceKey = toRootKey(mine.dir)
  if (toRootKey(target) === fenceKey) return false
  try {
    const parent = await realpath(dirname(target))
    return underKey(toRootKey(parent), fenceKey)
  } catch {
    return false
  }
}

/** 경로들의 실제 경로(realpath) 열쇠. 풀지 못한 것은 뺍니다(서버 쪽은 node:fs 를 쓰지 않아 이 함수를 부릅니다) */
export async function realKeysOf(paths: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const path of paths) {
    try {
      out.push(toRootKey(await realpath(path)))
    } catch {
      // 없는 경로는 열쇠가 없습니다.
    }
  }
  return out
}

// ───────────────────────────── 대상 하나 ─────────────────────────────

export type TargetStat =
  | { found: false; why: 'vanished' | 'unreadable' }
  | {
      found: true
      kind: 'file' | 'dir' | 'other'
      /** lstat 이 링크(심볼릭 링크 · 접합점)라 함 */
      isLink: boolean
      /** realpath(abs) 가 realpath(뿌리) + 장부의 상대 경로와 글자 그대로 같다. 실제 드라이브면 realpath(뿌리)도 뿌리와 같아야 한다(드라이브 글자의 대소문자만 봐준다) */
      sameReal: boolean
      /** lstat(abs).dev === lstat(뿌리).dev — 윈도우에서 dev 는 볼륨 일련번호다 */
      sameVolume: boolean
      size: number
      /** Math.trunc(Number(info.mtimeMs)) — 장부의 mtime_ms 와 같은 식 */
      mtimeMs: number
      dev: string
      ino: string
    }

/** 드라이브 글자의 대소문자만 봐주고 나머지는 글자 그대로 견줍니다 */
function samePath(a: string, b: string): boolean {
  if (a === b) return true
  return /^[A-Za-z]:/.test(a) && /^[A-Za-z]:/.test(b) && a.slice(0, 1).toLowerCase() === b.slice(0, 1).toLowerCase() && a.slice(1) === b.slice(1)
}

const isGone = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export async function statTarget(rootAbs: string, relParts: readonly string[]): Promise<TargetStat> {
  const abs = join(rootAbs, ...relParts)
  let info
  let rootInfo
  try {
    info = await lstat(abs)
  } catch (error) {
    return { found: false, why: isGone(error) ? 'vanished' : 'unreadable' }
  }
  try {
    rootInfo = await lstat(rootAbs)
  } catch {
    return { found: false, why: 'unreadable' }
  }
  let sameReal = false
  try {
    const realRoot = await realpath(rootAbs)
    const realAbs = await realpath(abs)
    const root = resolve(rootAbs)
    // 실제 드라이브(뿌리가 드라이브 뿌리)면 뿌리의 실제 경로도 뿌리 자신이어야 합니다(subst 로 만든 글자가 아니게).
    const rootOk = parse(root).root !== root || samePath(realRoot, root)
    sameReal = rootOk && samePath(realAbs, join(realRoot, ...relParts))
  } catch {
    sameReal = false
  }
  // dev · ino 는 큰 수라 따로 한 번 더 읽습니다(같은 파일인지 견주는 데 씁니다).
  let dev = String(info.dev)
  let ino = String(info.ino)
  try {
    const big = await lstat(abs, { bigint: true })
    dev = String(big.dev)
    ino = String(big.ino)
  } catch {
    // 못 읽으면 앞의 값을 그대로 씁니다.
  }
  return {
    found: true,
    kind: info.isSymbolicLink() ? 'other' : info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other',
    isLink: info.isSymbolicLink(),
    sameReal,
    sameVolume: String(info.dev) === String(rootInfo.dev),
    size: Number(info.size),
    mtimeMs: Math.trunc(Number(info.mtimeMs)),
    dev,
    ino,
  }
}

/** 뿌리의 dev(countDir · purgeDir 에 주는 값). 못 읽으면 null */
export async function devOf(abs: string): Promise<string | null> {
  try {
    return String((await lstat(abs)).dev)
  } catch {
    return null
  }
}

// ───────────────────────────── 폴더 하나의 안 ─────────────────────────────

export interface DirCount {
  /** 찾을 때(measureDir)와 같은 규칙: 보통 파일 수 / 하드 링크가 아닌 파일의 크기 합 / nlink 2 이상인 파일을 dev:ino 로 한 번씩만 센 크기 합 */
  files: number
  bytes: number
  sharedBytes: number
  /** 휴지통 확인에 쓰는 온 크기: nlink 와 상관없이 모든 보통 파일의 크기 합(겹쳐 빼지 않는다) */
  fullBytes: number
  /** lstat 도 링크라 한 항목(심볼릭 링크 · 접합점) 수 */
  links: number
  /** 목록은 링크라 했는데 lstat 은 폴더 · 파일이라 한 항목(다른 볼륨을 붙인 자리 · 동기화 자리 표시) + dev 가 뿌리와 다른 폴더의 수 */
  reparse: number
  /** 안의 파일 · 폴더 가운데 가장 새 고친 날(없으면 null) */
  newestMs: number | null
  /** 가장 긴 안쪽 경로의 글자 수 */
  longestPath: number
  unreadable: number
  /** 항목 윗선 · 깊이 윗선에 걸려 다 세지 못함 */
  cut: boolean
  /** names 를 켰을 때: 비밀 값 · 개인 서류로 보이는 첫 파일 이름(없으면 null) */
  secretName: string | null
  personalName: string | null
}

export interface CountDirOptions {
  rootDev: string
  maxEntries: number
  maxDepth: number
  names: boolean
}

export async function countDir(abs: string, opts: CountDirOptions): Promise<DirCount> {
  const out: DirCount = { files: 0, bytes: 0, sharedBytes: 0, fullBytes: 0, links: 0, reparse: 0, newestMs: null, longestPath: abs.length, unreadable: 0, cut: false, secretName: null, personalName: null }
  const sharedSeen = new Set<string>()
  const newer = (ms: number): void => {
    if (out.newestMs === null || ms > out.newestMs) out.newestMs = ms
  }
  let entries = 0
  let since = 0
  const stack: Array<{ abs: string; depth: number }> = [{ abs, depth: 0 }]
  walking: while (stack.length > 0) {
    const dir = stack.pop() as { abs: string; depth: number }
    let handle
    try {
      handle = await opendir(dir.abs, { bufferSize: 256 })
    } catch {
      out.unreadable += 1
      continue
    }
    const linkNames: string[] = []
    const dirNames: string[] = []
    const fileNames: string[] = []
    try {
      for (;;) {
        const dirent = await handle.read()
        if (dirent === null) break
        entries += 1
        since += 1
        if (entries > opts.maxEntries) {
          out.cut = true
          break walking
        }
        if (since >= YIELD_EVERY) {
          since = 0
          await tick()
        }
        const length = dir.abs.length + 1 + dirent.name.length
        if (length > out.longestPath) out.longestPath = length
        if (dirent.isSymbolicLink()) linkNames.push(dirent.name)
        else if (dirent.isDirectory()) dirNames.push(dirent.name)
        else if (dirent.isFile()) fileNames.push(dirent.name)
      }
    } catch {
      out.unreadable += 1
    } finally {
      await handle.close().catch(() => undefined)
    }
    // 1. 목록이 링크라 한 항목: 들어가지 않습니다.
    for (const name of linkNames) {
      const info = await lstat(join(dir.abs, name)).catch(() => null)
      if (info !== null && info.isSymbolicLink()) out.links += 1
      else out.reparse += 1
    }
    // 2. 폴더: 들어가기 직전에 다시 봅니다.
    for (const name of dirNames) {
      const child = join(dir.abs, name)
      const info = await lstat(child).catch(() => null)
      if (info === null) {
        out.unreadable += 1
        continue
      }
      if (info.isSymbolicLink() || !info.isDirectory() || String(info.dev) !== opts.rootDev) {
        out.reparse += 1
        continue
      }
      newer(Math.trunc(Number(info.mtimeMs)))
      if (dir.depth + 1 > opts.maxDepth) {
        out.cut = true
        continue
      }
      stack.push({ abs: child, depth: dir.depth + 1 })
    }
    // 3. 파일: 셋씩 lstat.
    for (let at = 0; at < fileNames.length; at += LSTAT_BATCH) {
      const batch = fileNames.slice(at, at + LSTAT_BATCH)
      const infos = await Promise.all(batch.map((name) => lstat(join(dir.abs, name)).catch(() => null)))
      infos.forEach((info, index) => {
        if (info === null) {
          out.unreadable += 1
          return
        }
        if (!info.isFile()) return
        const name = batch[index] as string
        const size = Number(info.size)
        out.files += 1
        out.fullBytes += size
        newer(Math.trunc(Number(info.mtimeMs)))
        if (Number(info.nlink) >= 2) {
          const key = `${String(info.dev)}:${String(info.ino)}`
          if (!sharedSeen.has(key)) {
            sharedSeen.add(key)
            out.sharedBytes += size
          }
        } else out.bytes += size
        if (opts.names) {
          if (out.secretName === null && isSecretName(name)) out.secretName = name
          if (out.personalName === null && personalWordIn(name) !== null) out.personalName = name
        }
      })
    }
  }
  return out
}

// ───────────────────────────── 윗폴더의 신호 ─────────────────────────────

export interface DirSignals {
  /** 동기화 표식 파일 · 폴더(.stfolder 따위)가 있음 */
  marker: boolean
  /** 목록은 링크라 하는데 lstat 은 보통 파일인 것(동기화 자리 표시 파일)이 있음 */
  placeholderFile: boolean
  /** .exe 와 .dll 이 함께 있음(프로그램이 깔린 폴더의 신호) */
  exeAndDll: boolean
  /** 목록이 링크라 한 이름(소문자 · NFC) — 진짜 링크 · 붙인 자리 · 자리 표시 모두 */
  reparseNames: Set<string>
  /** 보통 폴더의 이름(소문자 · NFC) */
  dirNames: Set<string>
  unreadable: boolean
}

/** 윗폴더 하나의 목록 첫 묶음(maxNames 개까지)에서 훑기(walk.ts)가 보는 신호 */
export async function dirSignals(dirAbs: string, maxNames: number): Promise<DirSignals> {
  const out: DirSignals = { marker: false, placeholderFile: false, exeAndDll: false, reparseNames: new Set(), dirNames: new Set(), unreadable: false }
  let handle
  try {
    handle = await opendir(dirAbs, { bufferSize: 256 })
  } catch {
    out.unreadable = true
    return out
  }
  let exe = false
  let dll = false
  const linkNames: string[] = []
  try {
    for (let seen = 0; seen < maxNames; seen += 1) {
      const dirent = await handle.read()
      if (dirent === null) break
      if (seen > 0 && seen % YIELD_EVERY === 0) await tick()
      const lower = lowerOf(dirent.name)
      if (CLOUD_MARKER_NAMES.has(lower)) out.marker = true
      if (dirent.isSymbolicLink()) {
        out.reparseNames.add(lower)
        linkNames.push(dirent.name)
      } else if (dirent.isDirectory()) out.dirNames.add(lower)
      else if (dirent.isFile()) {
        if (lower.endsWith('.exe')) exe = true
        else if (lower.endsWith('.dll')) dll = true
      }
    }
  } catch {
    out.unreadable = true
  } finally {
    await handle.close().catch(() => undefined)
  }
  for (const name of linkNames) {
    const info = await lstat(join(dirAbs, name)).catch(() => null)
    if (info === null || info.isSymbolicLink() || !info.isFile()) continue
    out.placeholderFile = true
    const lower = lowerOf(name)
    if (lower.endsWith('.exe')) exe = true
    else if (lower.endsWith('.dll')) dll = true
  }
  out.exeAndDll = exe && dll
  return out
}

/** 윗폴더 하나의 목록 첫 묶음(maxNames 개까지)에서 walk 가 보는 신호. childIsReparse = 대상으로 내려가는 그 마디가 목록에서 링크로 보임 */
export async function ancestorSignals(dirAbs: string, childName: string, maxNames: number): Promise<{ marker: boolean; placeholderFile: boolean; exeAndDll: boolean; childIsReparse: boolean; unreadable: boolean }> {
  const signals = await dirSignals(dirAbs, maxNames)
  return { marker: signals.marker, placeholderFile: signals.placeholderFile, exeAndDll: signals.exeAndDll, childIsReparse: signals.reparseNames.has(lowerOf(childName)), unreadable: signals.unreadable }
}
