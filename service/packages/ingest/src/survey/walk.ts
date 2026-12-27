/**
 * 살펴보기 — 고른 폴더를 읽기만 하며 걷습니다(이름·크기·고친 날·확장자, 폴더 구조). 파일 내용은 열지 않습니다.
 *
 * 내려가지 않는 폴더
 *   - 링크·정션: 따라가지 않고 한 줄(system, 까닭 link)
 *   - `.git` 이 든 폴더: 저장소 한 줄(repos). 안으로 내려가지 않고 git 도 부르지 않습니다. 뿌리가 저장소면 걷지 않고 한 줄.
 *   - 기본 규칙의 폴더(.git · node_modules · dist …)와 살펴보기 전용 이름, 그리고 데이터 폴더 자신: '덩어리' 한 줄(chunks)
 *   - 읽지 못한 폴더: 한 줄(system, 까닭 unreadable)
 *
 * 큰 폴더를 견디도록: 재귀 대신 쌓아 두고 걷고, 100줄마다 이벤트 루프를 내주며 진행을 알리고, 줄 한도에서 멈춥니다.
 * 원본을 고치는 호출은 없습니다(readdir · lstat · existsSync 뿐).
 */
import { existsSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { extensionOf, matchNameExclusion, toPathKey, toRootKey, type CompiledExclusionRule } from '@ragdb/core'
import { direntKind, realPathOf } from '../safe-path.ts'
import type { FileFacts, TypeGroup } from './bundles.ts'

export const SURVEY_LINE_LIMIT = 300_000
export const SURVEY_DEPTH_LIMIT = 40
const YIELD_EVERY = 100

/** 살펴보기에서만 내려가지 않는 폴더 이름(소문자). 기본 규칙의 폴더 이름에 더합니다 */
export const SURVEY_PRUNED_DIRS: ReadonlySet<string> = new Set([
  '$recycle.bin',
  'system volume information',
  'appdata',
  '.trash',
  '.cache',
  '.gradle',
  '.m2',
  '.nuget',
  '__pycache__',
  '.idea',
  '.vs',
  '.next',
  '.turbo',
])

export interface WalkLine extends FileFacts {
  /** 살펴본 폴더 안의 상대 경로(구분자 /). 뿌리가 저장소인 줄은 빈 글자 */
  relPath: string
  pathKey: string
  kind: 'file' | 'repo' | 'chunk'
  /** 걷는 동안 이미 정해진 자리(저장소 · 덩어리 · 읽지 못한 폴더). 파일 줄은 null — bundles.ts 가 정합니다 */
  fixed: { bundle: 'repos' | 'chunks' | 'system'; why: string; whyDetail: string | null } | null
}

export interface WalkProgress {
  files: number
  folders: number
  /** 지금 보고 있는 폴더의 이름 */
  current: string | null
}

export interface WalkInput {
  /** 살펴볼 폴더(절대 경로) */
  rootAbs: string
  rules: readonly CompiledExclusionRule[]
  /** 데이터 폴더(RAGDB_HOME). 만나면 내려가지 않습니다 */
  dataRoot: string | null
  /** 확장자로 종류 묶음을 정하는 함수(조회 꾸러미의 표와 같은 표를 쓰도록 부르는 쪽이 줍니다) */
  typeGroupOf(pathKey: string, extension: string): TypeGroup
  onProgress?(progress: WalkProgress): void
  /** true 를 돌려주면 멈춥니다 */
  isCanceled?(): boolean
  lineLimit?: number
  depthLimit?: number
  platform?: NodeJS.Platform
}

export interface WalkOutput {
  rootIsRepo: boolean
  /** 경로 열쇠 순 */
  lines: WalkLine[]
  truncated: boolean
  canceled: boolean
  /** 맨 위 층의 파일 수 */
  topFiles: number
  folders: number
}

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' ? code : 'UNKNOWN'
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export async function walkSurvey(input: WalkInput): Promise<WalkOutput> {
  const { rootAbs, rules } = input
  const lineLimit = input.lineLimit ?? SURVEY_LINE_LIMIT
  const depthLimit = input.depthLimit ?? SURVEY_DEPTH_LIMIT
  const platform = input.platform ?? process.platform
  // 데이터 폴더는 적힌 모양과 실제 경로(짧은 이름 8.3 을 푼 것) 둘 다로 견줍니다.
  const dataKeys = new Set<string>(input.dataRoot === null ? [] : [toRootKey(input.dataRoot), toRootKey(await realPathOf(input.dataRoot))])
  const isInsideData = (key: string): boolean => [...dataKeys].some((dataKey) => key === dataKey || key.startsWith(`${dataKey}/`))
  // 뿌리 자신이 데이터 폴더(또는 그 안)이면 걷지 않습니다(짧은 이름으로 돌아 들어온 경우 포함).
  if (dataKeys.size > 0 && (isInsideData(toRootKey(rootAbs)) || isInsideData(toRootKey(await realPathOf(rootAbs))))) {
    throw Object.assign(new Error('이 프로그램의 데이터 폴더는 살펴보지 않습니다'), { code: 'RAGDB_DATA_DIR' })
  }
  const lines: WalkLine[] = []
  const progress: WalkProgress = { files: 0, folders: 0, current: null }

  const base = (relPath: string, name: string): Pick<WalkLine, 'relPath' | 'pathKey' | 'name' | 'extension' | 'sizeBytes' | 'mtimeMs' | 'typeGroup'> => ({
    relPath,
    pathKey: toPathKey(relPath),
    name,
    extension: '',
    sizeBytes: null,
    mtimeMs: null,
    typeGroup: 'other',
  })

  if (existsSync(join(rootAbs, '.git'))) {
    // 뿌리가 저장소: 걷지 않고 저장소 한 줄입니다.
    lines.push({ ...base('', basename(rootAbs)), kind: 'repo', fixed: { bundle: 'repos', why: 'repo-root', whyDetail: null } })
    return { rootIsRepo: true, lines, truncated: false, canceled: false, topFiles: 0, folders: 0 }
  }

  let truncated = false
  let canceled = false
  let topFiles = 0
  let sinceYield = 0
  const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: rootAbs, rel: '', depth: 0 }]

  const push = (line: WalkLine): boolean => {
    if (lines.length >= lineLimit) {
      truncated = true
      return false
    }
    lines.push(line)
    return true
  }

  walking: while (stack.length > 0) {
    const dir = stack.pop() as { abs: string; rel: string; depth: number }
    progress.folders += 1
    progress.current = dir.rel === '' ? basename(rootAbs) : basename(dir.abs)
    let dirents
    try {
      dirents = await readdir(dir.abs, { withFileTypes: true })
    } catch (error) {
      // 뿌리를 읽지 못하면 살펴보기 자체가 실패입니다.
      if (dir.rel === '') throw error
      if (!push({ ...base(dir.rel, basename(dir.abs)), kind: 'chunk', fixed: { bundle: 'system', why: 'unreadable', whyDetail: errorCode(error) } })) break
      continue
    }
    dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const subdirs: Array<{ abs: string; rel: string; depth: number }> = []

    for (const dirent of dirents) {
      sinceYield += 1
      if (sinceYield >= YIELD_EVERY) {
        sinceYield = 0
        input.onProgress?.({ ...progress })
        await tick()
        if (input.isCanceled?.() === true) {
          canceled = true
          break walking
        }
      }
      const name = dirent.name
      const rel = dir.rel === '' ? name : `${dir.rel}/${name}`
      const abs = join(dir.abs, name)

      // readdir 가 링크라고 알린 것은 lstat 로 한 번 더 봅니다(동기화 폴더의 항목이 링크로 읽히는 경우를 가립니다).
      const direntIs = await direntKind(dirent, abs)
      if (direntIs === 'link') {
        // 링크·정션은 따라가지 않습니다(대상이 무엇인지도 살피지 않습니다).
        if (!push({ ...base(rel, name), kind: 'file', isLink: true, fixed: null })) break walking
        continue
      }

      if (direntIs === 'dir') {
        if (dataKeys.has(toRootKey(abs))) {
          if (!push({ ...base(rel, name), kind: 'chunk', fixed: { bundle: 'chunks', why: 'pruned-dir', whyDetail: '이 프로그램의 데이터 폴더' } })) break walking
          continue
        }
        // 저장소인 폴더는 이름이 빌드 폴더와 같아도 저장소로 봅니다(.git 이라는 이름의 폴더 자신은 빼고).
        if (name.toLowerCase() !== '.git' && existsSync(join(abs, '.git'))) {
          if (!push({ ...base(rel, name), kind: 'repo', fixed: { bundle: 'repos', why: 'repo-root', whyDetail: null } })) break walking
          continue
        }
        const rule = matchNameExclusion(rules, { name, isDir: true, gitTracked: false })
        const lower = name.normalize('NFC').toLowerCase()
        const prunedByName = SURVEY_PRUNED_DIRS.has(lower) || (platform === 'darwin' && dir.rel === '' && lower === 'library')
        if (rule !== null || prunedByName) {
          if (!push({ ...base(rel, name), kind: 'chunk', fixed: { bundle: 'chunks', why: rule !== null ? `rule:${rule.reason}` : 'pruned-dir', whyDetail: null } })) break walking
          continue
        }
        if (dir.depth + 1 > depthLimit) {
          if (!push({ ...base(rel, name), kind: 'chunk', fixed: { bundle: 'chunks', why: 'pruned-dir', whyDetail: '너무 깊은 폴더' } })) break walking
          continue
        }
        subdirs.push({ abs, rel, depth: dir.depth + 1 })
        continue
      }

      progress.files += 1
      if (dir.rel === '') topFiles += 1
      const extension = extensionOf(name)
      const facts = { ...base(rel, name), extension, typeGroup: input.typeGroupOf(toPathKey(rel), extension) }
      if (direntIs !== 'file') {
        if (!push({ ...facts, kind: 'file', notRegular: true, fixed: null })) break walking
        continue
      }
      // `.git` 이 파일인 경우(작업 트리, 하위 모듈)도 git 폴더 규칙으로 봅니다.
      const nameRule = matchNameExclusion(rules, { name, isDir: name === '.git', gitTracked: false })
      let sizeBytes: number | null = null
      let mtimeMs: number | null = null
      let notRegular = false
      try {
        const info = await lstat(abs)
        if (info.isFile()) {
          sizeBytes = info.size
          mtimeMs = Math.trunc(info.mtimeMs)
        } else {
          notRegular = true
        }
      } catch {
        notRegular = true
      }
      if (!push({ ...facts, sizeBytes, mtimeMs, kind: 'file', nameRule: nameRule?.reason ?? null, ...(notRegular ? { notRegular: true } : {}), fixed: null })) break walking
    }
    // 이름순으로 걷도록 거꾸로 쌓습니다.
    for (let at = subdirs.length - 1; at >= 0; at -= 1) stack.push(subdirs[at] as { abs: string; rel: string; depth: number })
  }

  lines.sort((a, b) => (a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0))
  input.onProgress?.({ ...progress, current: null })
  return { rootIsRepo: false, lines, truncated, canceled, topFiles, folders: progress.folders }
}
