/**
 * 디스크 정리 — 드라이브 하나를 통째로 훑기. 읽기만 합니다. 장부를 모릅니다(받은 자료인지는 부르는 쪽이 끝에 가립니다).
 *
 *   walkDrive   드라이브 뿌리에서 재귀 없이 쌓아 걷습니다. 파일을 담지 않고 흘려 봅니다 — 담는 것은 후보뿐이고 모두 윗선이 있습니다.
 *
 * 폴더 하나를 꺼내면
 *   1. 저장소인지 먼저 정합니다(폴더를 읽기 전에 `<폴더>/.git` 을 lstat 한 번). 저장소면 scanRepo 로 넘기고 끝입니다 —
 *      저장소 안에서는 부품 · 빌드 폴더만 봅니다. 드라이브 뿌리 · 홈 · 홈이나 알려진 곳을 품은 윗폴더는 .git 이 있어도 보통 폴더로 훑습니다.
 *   2. 이름 목록을 끝까지 읽습니다(opendir). 판정은 목록을 다 읽은 뒤에 합니다. 이름이 너무 많은 폴더(dirNames)는 크기만 셉니다.
 *   3. 목록에서 신호 둘을 봅니다: 동기화 폴더(재분석 지점 · 표식 파일), 프로그램(.exe 와 .dll 이 함께).
 *   4. 링크 · 접합점은 세지도 들어가지도 않습니다(lstat 만 씁니다).
 *   5. 아래 폴더: 이 프로그램의 것 · 들어가지 않는 곳은 건너뛰고, 크기만 재는 곳은 크기만, 저장소 밖의 부품 · 빌드 폴더는 scanLooseDir.
 *   6. 파일: 셋씩 lstat(Node 의 파일 일꾼 넷 가운데 하나는 늘 남깁니다). 규칙(judgeFile) · 똑같은 파일 후보 · 크기 갈래에 그 자리에서 넣고 버립니다.
 *      lstat 묶음이 한도(10초) 안에 돌아오지 않으면 드라이브가 끊긴 것으로 치고 떠납니다(interrupted).
 *   7. 200항목마다 이벤트 루프를 내주고, 진행을 알리고, 멈춤과 항목 윗선을 봅니다.
 *      폴더 하나 안에서도 1,000항목마다 내줍니다(파일이 아주 많은 폴더 하나가 서버를 붙잡지 않게). 이때는 사용자의 멈춤만 봅니다.
 *
 * 원래 파일을 바꾸는 호출은 없습니다(lstat · opendir 뿐. 저장소 재기는 measure.ts). 파일 내용은 읽지 않습니다.
 */
import { lstat, opendir } from 'node:fs/promises'
import { join } from 'node:path'
import { direntKind } from '../safe-path.ts'
import { copyBaseOf, type TypeGroup } from '../survey/bundles.ts'
import { createStallWatch, LSTAT_BATCH, LSTAT_STALL_MS, MEASURE_YIELD_EVERY, scanLooseDir, scanRepo, STALLED, type MeasureContext, type RepoScan } from './measure.ts'
import {
  CLOUD_MARKER_NAMES,
  devDirKind,
  extractedDirName,
  fullKeyOf,
  isScreenshot,
  judgeWalkFile,
  PROGRAM_PART_EXTS,
  type DiskArea,
  type DiskPlaceKind,
  type DiskRule,
  type SizedArea,
} from './rules.ts'

/** 폴더를 읽어 얻는 이름 하나(node:fs 에서 형식을 따로 가져오지 않습니다 — 가져오는 이름은 허용 목록의 것뿐) */
interface Dirent {
  name: string
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

export interface WalkCaps {
  /** 폴더 하나의 이름 목록 윗선. 넘는 폴더는 크기만 셉니다 */
  dirNames: number
  /** 저장소 하나의 항목 윗선 · 깊이 윗선 */
  measureRepoEntries: number
  measureDepth: number
  /** 규칙마다 담는 줄의 윗선(큰 것부터 남깁니다) */
  findingsPerRule: number
  /** 똑같은 파일 후보의 윗선. 넘으면 아랫선(shared.dupFloorBytes)을 두 배로 올립니다 */
  dupCandidates: number
  bigFileBytes: number
  oldMinBytes: number
  /** 이보다 오래 고치지 않았으면 「오래된 큰 파일」 */
  oldAgeMs: number
  /** (드라이브 × 갈래)마다 담는 줄 수 */
  sizeRows: number
  folderMinBytes: number
  folderRows: number
  folderCounters: number
  /** 들어가지 않은 곳의 경로를 적어 두는 수 */
  notEnteredTop: number
}

/** 드라이브를 넘어 이어지는 값(부르는 쪽이 하나를 만들어 드라이브마다 넘깁니다) */
export interface WalkShared {
  /** 남은 항목 수(파일 + 폴더, 저장소 재기 포함). 0 이하가 되면 훑기를 끝냅니다 */
  entriesLeft: number
  /** 같은 폴더의 복사본 짝을 더 담을 수 있는 수 */
  pairsLeft: number
  /** 똑같은 파일 후보의 아랫선(이보다 작은 파일은 후보가 아닙니다 — 같은 폴더의 복사본 짝은 빼고) */
  dupFloorBytes: number
}

export interface WalkProgress {
  /** 지금 보는 폴더: 드라이브 뿌리에서 세 조각까지(구분자 /). 뿌리면 null */
  current: string | null
  entries: number
  files: number
  /** 이 드라이브에서 본 파일 크기의 합 */
  bytes: number
  /** 올린 줄 초안 + 잰 부품 · 빌드 폴더(받은 것을 가리기 전) */
  foundBytes: number
  repos: number
}

export interface WalkDriveInput {
  /** 드라이브 뿌리의 절대 경로('C:\\'). 경로는 늘 여기서 만듭니다 */
  rootAbs: string
  /** 드라이브 뿌리의 열쇠('c:') */
  rootKey: string
  nowMs: number
  /** 이 드라이브에 있는 사용자 홈의 열쇠 */
  homeKeys: readonly string[]
  /** 알려진 곳(다운로드 · 바탕 화면 · 문서)의 뿌리 열쇠 */
  knownKeys: readonly string[]
  /** 이 프로그램의 것(자료 폴더 · 소스 나무 · 실행 파일 폴더 · 화면 폴더). 들어가지 않고 "훑지 않은 곳"에 적습니다 */
  ownKeys: ReadonlySet<string>
  /** 말없이 건너뛰는 폴더(울타리의 다른 드라이브 폴더) */
  skipKeys: ReadonlySet<string>
  areaOf(relSegs: readonly string[], fullKey: string): DiskArea | null
  /** 이름 · 환경 변수로 아는 동기화 폴더(그 아래 포함)인지 */
  isCloudKey(fullKey: string): boolean
  typeGroupOf(pathKey: string, extension: string): TypeGroup
  placeKindOf(fullKey: string): DiskPlaceKind
  caps: WalkCaps
  shared: WalkShared
  /** 'discard' = 버리고 그만, 'keep' = 여기까지만 보고 끝내기, null = 계속 */
  stop(): 'discard' | 'keep' | null
  onProgress?(progress: WalkProgress): void
  /** 링크라고 알린 이름을 lstat 으로 다시 보는 부름(시험이 가짜로 바꿔 끼웁니다 — 자리 표시 파일 · 마운트 지점은 울타리에서 만들 수 없습니다) */
  direntKind?: typeof direntKind
  /** lstat 묶음을 기다리는 한도(ms). 기본 10초. 넘으면 드라이브가 끊긴 것으로 칩니다 */
  lstatStallMs?: number
}

/**
 * 들어가지 않은 곳의 갈래. system = 운영체제 · 프로그램 폴더 · 휴지통, own-data = 이 프로그램의 것,
 * other-user = 다른 사용자의 폴더, mount = 다른 볼륨을 붙인 자리로 보이는 폴더(링크라 알렸는데 lstat 은 폴더)
 */
export type NotEnteredArea = 'system' | 'own-data' | 'other-user' | 'mount'

export interface FileDraft {
  /** 드라이브 안의 상대 경로(구분자 /, 원래 모양) */
  rel: string
  name: string
  rule: DiskRule
  detail: string | null
  state: 'listed' | 'held-cloud'
  sizeBytes: number
  mtimeMs: number
  placeKind: DiskPlaceKind
}

export interface DevUnit {
  kind: 'repo' | 'loose'
  /** 저장소의 자리, 또는 저장소 밖의 부품 · 빌드 폴더 자신의 자리(드라이브 안의 상대 경로) */
  rel: string
  scan: RepoScan
}

export interface DupDraft {
  rel: string
  name: string
  sizeBytes: number
  mtimeMs: number
  placeKind: DiskPlaceKind
}

export type SizeArea = SizedArea | 'cloud' | null

export interface SizeDraft {
  rel: string
  name: string
  sizeBytes: number
  mtimeMs: number
  area: SizeArea
}

export interface FolderDraft {
  rel: string
  name: string
  bytes: number
  files: number
  area: SizeArea
  /** 다 재지 못했음(읽지 못한 것 · 윗선) */
  floor: boolean
}

export interface WalkSum {
  count: number
  bytes: number
}

export interface WalkDriveOutput {
  /** 규칙마다 큰 것부터 findingsPerRule 줄까지 */
  drafts: FileDraft[]
  /** 윗선을 넘어 밀려난 줄 */
  overflow: WalkSum
  units: DevUnit[]
  /** 똑같은 파일 후보(아랫선 이상)와, 아랫선과 상관없이 견주는 같은 폴더의 복사본 짝 */
  candidates: DupDraft[]
  pairCandidates: DupDraft[]
  /** 윗선 때문에 담지 못한 복사본 짝 */
  skippedPairs: number
  sizeRows: { big: SizeDraft[]; old: SizeDraft[]; shots: SizeDraft[] }
  sizeSums: { big: WalkSum; old: WalkSum; shots: WalkSum }
  folders: FolderDraft[]
  entries: number
  files: number
  bytes: number
  repos: number
  unreadable: number
  links: number
  truncated: boolean
  hugeDirs: number
  leftoverElsewhere: WalkSum
  notEntered: number
  notEnteredTop: Array<{ rel: string; area: NotEnteredArea }>
  sizedOnly: WalkSum
  programDirs: number
  /** 들어가지 않은 다른 사용자의 폴더 수 */
  otherUsers: number
  /** 들어가지 않은, 다른 볼륨을 붙인 자리로 보이는 폴더 수 */
  mountDirs: number
  foundBytes: number
  /** 훑는 도중 드라이브가 끊겼습니다 — 부르는 쪽은 이 드라이브에서 얻은 것을 모두 버립니다 */
  interrupted: boolean
  /** 도중에 끝낸 까닭. 끝까지 훑었으면 null */
  stopped: 'discard' | 'keep' | 'limit' | null
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const lowerOf = (name: string): string => name.normalize('NFC').toLowerCase()
const underKey = (key: string, parent: string): boolean => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`)
/** 폴더 열기가 잇달아 이만큼 실패하면 드라이브가 끊겼는지 뿌리를 다시 봅니다 */
const FAIL_STREAK_CHECK = 200
/** 이름이 너무 많은 폴더의 나머지를 흘려 읽는 묶음 */
const HUGE_CHUNK = 512
/** 폴더 하나 안에서 이만큼 볼 때마다 이벤트 루프를 내주고 사용자의 멈춤을 봅니다 */
export const INNER_YIELD_EVERY = 1000

function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

/**
 * 큰 것부터 cap 개만 남기는 더미. better(a, b) 는 a 를 b 보다 먼저 남겨야 하면 참입니다.
 * push 는 밀려난 것(자리가 없어 들어가지 못한 것 포함)을 돌려줍니다. 밀려난 것이 없으면 null.
 */
export function createTop<T>(cap: number, better: (a: T, b: T) => boolean) {
  const heap: T[] = []
  // heap[0] 이 가장 먼저 밀려날 것(가장 못한 것)입니다.
  const worse = (a: T, b: T): boolean => better(b, a)
  const up = (start: number): void => {
    let at = start
    while (at > 0) {
      const parent = (at - 1) >> 1
      if (!worse(heap[at] as T, heap[parent] as T)) break
      ;[heap[at], heap[parent]] = [heap[parent] as T, heap[at] as T]
      at = parent
    }
  }
  const down = (start: number): void => {
    let at = start
    for (;;) {
      const left = at * 2 + 1
      const right = left + 1
      let pick = at
      if (left < heap.length && worse(heap[left] as T, heap[pick] as T)) pick = left
      if (right < heap.length && worse(heap[right] as T, heap[pick] as T)) pick = right
      if (pick === at) break
      ;[heap[at], heap[pick]] = [heap[pick] as T, heap[at] as T]
      at = pick
    }
  }
  return {
    push(item: T): T | null {
      if (cap <= 0) return item
      if (heap.length < cap) {
        heap.push(item)
        up(heap.length - 1)
        return null
      }
      const worst = heap[0] as T
      if (!better(item, worst)) return item
      heap[0] = item
      down(0)
      return worst
    },
    /** 먼저 남길 것부터 */
    sorted(): T[] {
      return [...heap].sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0))
    },
    get size(): number {
      return heap.length
    },
  }
}

/** 크기 큰 것부터, 같으면 경로 차례 */
export const bySizeThenRel = <T extends { sizeBytes: number; rel: string }>(a: T, b: T): boolean => a.sizeBytes > b.sizeBytes || (a.sizeBytes === b.sizeBytes && lowerOf(a.rel) < lowerOf(b.rel))

interface Counter {
  rel: string
  name: string
  bytes: number
  files: number
  area: SizeArea
  floor: boolean
}

interface Frame {
  abs: string
  rel: string
  key: string
  segs: string[]
  depth: number
  /** 크기만 재는 방식(규칙 · 똑같은 파일 · 오래된 것 · 화면 갈무리를 보지 않습니다) */
  sizeOnly: boolean
  /** 크기만 재는 곳의 갈래. 동기화 폴더 아래의 부품 · 빌드 폴더처럼 갈래가 없는 것은 null */
  area: SizedArea | null
  /** 동기화 폴더(그 아래 포함) */
  cloud: boolean
  /** 크기를 올릴 틀: 보여 줄 수 있는 층 안의 조상들과 자신 */
  counters: Counter[]
  own: Counter | null
}

export interface MeasureContextInput {
  rootAbs: string
  rootKey: string
  ownKeys: ReadonlySet<string>
  skipKeys: ReadonlySet<string>
  areaOf(relSegs: readonly string[], fullKey: string): DiskArea | null
  isCanceled(): boolean
  /** 이번 걷기의 항목 윗선 · 깊이 윗선 */
  maxEntries: number
  maxDepth: number
  lstatStallMs?: number
}

/**
 * 저장소(또는 저장소 밖의 부품 · 빌드 폴더)를 잴 때 쓰는 값. 찾기와, 지우기 직전의 다시 판정이 같은 값을 씁니다:
 * 저장소 안에서 만난 운영체제 · 다른 사용자 · 이 프로그램의 폴더는 들어가지 않고, 캐시 · 도구 폴더는 크기만 더합니다.
 */
export function measureContextFor(input: MeasureContextInput): MeasureContext {
  const { rootAbs, rootKey } = input
  /** 저장소 안에서 만난 폴더를 어떻게 할지(measure.ts 의 classifyDir) */
  const classifyDir = (abs: string): 'skip' | 'size' | null => {
    const rest = abs.slice(rootAbs.length).replace(/^[\\/]+/, '')
    if (rest === '') return null
    const segs = rest.split(/[\\/]+/).map(lowerOf)
    const key = fullKeyOf(rootKey, segs.join('/'))
    if (input.ownKeys.has(key) || input.skipKeys.has(key)) return 'skip'
    const area = input.areaOf(segs, key)
    return area === 'system' || area === 'other-user' ? 'skip' : area === null ? null : 'size'
  }
  return { dataKeys: input.ownKeys, isCanceled: input.isCanceled, maxEntries: Math.max(1, input.maxEntries), maxDepth: input.maxDepth, classifyDir, lstatStallMs: input.lstatStallMs }
}

export async function walkDrive(input: WalkDriveInput): Promise<WalkDriveOutput> {
  const { rootAbs, rootKey, caps, shared, nowMs } = input
  const out: WalkDriveOutput = {
    drafts: [],
    overflow: { count: 0, bytes: 0 },
    units: [],
    candidates: [],
    pairCandidates: [],
    skippedPairs: 0,
    sizeRows: { big: [], old: [], shots: [] },
    sizeSums: { big: { count: 0, bytes: 0 }, old: { count: 0, bytes: 0 }, shots: { count: 0, bytes: 0 } },
    folders: [],
    entries: 0,
    files: 0,
    bytes: 0,
    repos: 0,
    unreadable: 0,
    links: 0,
    truncated: false,
    hugeDirs: 0,
    leftoverElsewhere: { count: 0, bytes: 0 },
    notEntered: 0,
    notEnteredTop: [],
    sizedOnly: { count: 0, bytes: 0 },
    programDirs: 0,
    otherUsers: 0,
    mountDirs: 0,
    foundBytes: 0,
    interrupted: false,
    stopped: null,
  }
  const ruleTops = new Map<DiskRule, ReturnType<typeof createTop<FileDraft>>>()
  const sizeTops = {
    big: createTop<SizeDraft>(caps.sizeRows, bySizeThenRel),
    old: createTop<SizeDraft>(caps.sizeRows, bySizeThenRel),
    shots: createTop<SizeDraft>(caps.sizeRows, bySizeThenRel),
  }
  const counters: Counter[] = []
  let candidates: DupDraft[] = []
  const specialKeys = [...input.homeKeys, ...input.knownKeys]
  const knownSet = new Set(input.knownKeys)
  /** 드라이브 뿌리 · 홈 · 홈이나 알려진 곳을 품은 윗폴더: .git 이 있어도 저장소로 보지 않고, 프로그램 신호로 잠그지 않습니다 */
  const isSpecial = (key: string): boolean => key === rootKey || specialKeys.some((special) => underKey(special, key))
  /** 이 드라이브의 홈들(드라이브 뿌리에서의 조각) — 보여 줄 폴더의 층을 셈하는 데 씁니다 */
  const homeSegs = input.homeKeys.filter((home) => underKey(home, rootKey)).map((home) => (home === rootKey ? [] : home.slice(rootKey.endsWith('/') ? rootKey.length : rootKey.length + 1).split('/')))

  /** 「큰 폴더」에 보여 줄 수 있는 층인지: 드라이브에서 깊이 1~2, 홈에서 깊이 1~3, 홈의 AppData 아래는 홈에서 깊이 4 까지 */
  const displayable = (segs: readonly string[]): boolean => {
    if (segs.length <= 2) return true
    for (const home of homeSegs) {
      if (segs.length <= home.length || !home.every((segment, at) => segs[at] === segment)) continue
      const deep = segs.length - home.length
      if (deep <= 3 || (deep <= 4 && segs[home.length] === 'appdata')) return true
    }
    return false
  }
  const newCounter = (rel: string, name: string, segs: readonly string[], area: SizeArea): Counter | null => {
    if (counters.length >= caps.folderCounters || !displayable(segs)) return null
    const counter: Counter = { rel, name, bytes: 0, files: 0, area, floor: false }
    counters.push(counter)
    return counter
  }
  const markFloor = (frame: Frame): void => {
    for (const counter of frame.counters) counter.floor = true
  }
  const noteNotEntered = (rel: string, area: NotEnteredArea): void => {
    out.notEntered += 1
    if (out.notEnteredTop.length < caps.notEnteredTop) out.notEnteredTop.push({ rel, area })
  }
  const progress = (frame: Frame | null): void => {
    input.onProgress?.({
      current: frame === null || frame.rel === '' ? null : frame.rel.split('/').slice(0, 3).join('/'),
      entries: out.entries,
      files: out.files,
      bytes: out.bytes,
      foundBytes: out.foundBytes,
      repos: out.repos,
    })
  }
  /** 멈춰야 하면 참(까닭을 적습니다) */
  const shouldStop = (): boolean => {
    if (out.stopped !== null || out.interrupted) return true
    const asked = input.stop()
    if (asked !== null) {
      out.stopped = asked
      return true
    }
    if (shared.entriesLeft <= 0) {
      out.stopped = 'limit'
      out.truncated = true
      return true
    }
    return false
  }
  /** 폴더 하나 안에서 숨을 고릅니다: 진행을 알리고 이벤트 루프를 내준 뒤, 사용자가 멈추라고 했으면 참(항목 윗선은 폴더를 다 본 뒤에 봅니다) */
  const breathe = async (frame: Frame): Promise<boolean> => {
    progress(frame)
    await tick()
    if (out.stopped !== null || out.interrupted) return true
    const asked = input.stop()
    if (asked === null) return false
    out.stopped = asked
    return true
  }
  const kindOf = input.direntKind ?? direntKind
  const stallMs = input.lstatStallMs ?? LSTAT_STALL_MS
  /** 돌아오지 않는 부름을 지켜봅니다(파일의 lstat 묶음 · 폴더마다의 .git 확인 · 폴더 열기). 한 번 걸리면 이 드라이브는 끊긴 것으로 칩니다 */
  const watch = createStallWatch(stallMs)
  const rootAlive = async (): Promise<boolean> => {
    try {
      const info = await lstat(rootAbs)
      return info.isDirectory() && !info.isSymbolicLink()
    } catch {
      return false
    }
  }

  const pushDraft = (draft: FileDraft): void => {
    let top = ruleTops.get(draft.rule)
    if (top === undefined) ruleTops.set(draft.rule, (top = createTop<FileDraft>(caps.findingsPerRule, bySizeThenRel)))
    if (draft.state === 'listed') out.foundBytes += draft.sizeBytes
    const pushedOut = top.push(draft)
    if (pushedOut !== null) {
      out.overflow.count += 1
      out.overflow.bytes += pushedOut.sizeBytes
    }
  }
  const pushSize = (tab: 'big' | 'old' | 'shots', row: SizeDraft): void => {
    out.sizeSums[tab].count += 1
    out.sizeSums[tab].bytes += row.sizeBytes
    sizeTops[tab].push(row)
  }
  const pushCandidate = (candidate: DupDraft): void => {
    candidates.push(candidate)
    // 후보가 넘치면 아랫선을 두 배로 올리고 그보다 작은 후보를 버립니다(되풀이).
    while (candidates.length > caps.dupCandidates) {
      shared.dupFloorBytes = Math.max(1, shared.dupFloorBytes) * 2
      const floor = shared.dupFloorBytes
      candidates = candidates.filter((one) => one.sizeBytes >= floor)
    }
  }

  const measureContext = (): MeasureContext =>
    measureContextFor({
      rootAbs,
      rootKey,
      ownKeys: input.ownKeys,
      skipKeys: input.skipKeys,
      areaOf: input.areaOf,
      isCanceled: () => input.stop() !== null,
      maxEntries: Math.min(caps.measureRepoEntries, shared.entriesLeft),
      maxDepth: caps.measureDepth,
      lstatStallMs: stallMs,
    })
  /** 잰 결과를 셈에 더합니다. 멈춤으로 끊긴 재기는 버립니다(거짓 돌려줌) */
  const account = (frame: Frame, scan: RepoScan, own: Counter | null): boolean => {
    shared.entriesLeft -= scan.entries
    out.entries += scan.entries
    // lstat 이 돌아오지 않았습니다: 드라이브가 끊긴 것으로 칩니다.
    if (scan.stalled) out.interrupted = true
    if (scan.canceled) return false
    out.files += scan.files
    out.bytes += scan.bytes
    out.unreadable += scan.unreadable
    if (scan.truncated) out.truncated = true
    for (const counter of own === null ? frame.counters : [...frame.counters, own]) {
      counter.bytes += scan.bytes
      counter.files += scan.files
      if (scan.truncated || scan.unreadable > 0) counter.floor = true
    }
    for (const dir of scan.dirs) out.foundBytes += dir.bytes
    return true
  }

  /** 저장소 하나(와 그 안쪽 저장소들)를 잽니다 */
  const scanAsRepo = async (frame: Frame): Promise<void> => {
    const queue: string[] = [frame.rel]
    while (queue.length > 0) {
      if (shouldStop()) return
      const rel = queue.shift() as string
      let scan: RepoScan | null
      try {
        scan = await scanRepo(rootAbs, rel, measureContext())
      } catch {
        scan = null
      }
      if (scan === null) {
        // 없어졌거나 링크로 바뀌었습니다(들어가는 검사에 걸림).
        out.unreadable += 1
        markFloor(frame)
        continue
      }
      if (!account(frame, scan, null)) return
      out.repos += 1
      out.units.push({ kind: 'repo', rel, scan })
      // 안쪽 저장소는 저마다 저장소로 다시 잽니다.
      for (const nested of scan.nestedRels) queue.push(`${rel}/${nested}`)
      progress(frame)
      await tick()
    }
  }

  /** 폴더 하나의 항목 묶음을 처리합니다. huge 면 파일은 크기와 「큰 파일」만 셉니다 */
  const processEntries = async (frame: Frame, dirents: readonly Dirent[], huge: boolean, first: boolean): Promise<void> => {
    out.entries += dirents.length
    shared.entriesLeft -= dirents.length
    const dirs: Array<{ name: string; lower: string }> = []
    /** reparse: 목록은 링크라 했는데 lstat 은 보통 파일이라고 한 것(동기화 폴더의 자리 표시 파일) */
    const files: Array<{ name: string; lower: string; reparse: boolean }> = []
    /** 목록은 링크라 했는데 lstat 은 보통 폴더라고 한 것: 동기화 폴더 안의 폴더이거나, 다른 볼륨을 붙인 자리입니다 */
    const reparseDirs: Array<{ name: string; lower: string }> = []
    let reparseFile = false
    let marker = false
    let looked = 0
    for (const dirent of dirents) {
      looked += 1
      if (looked % INNER_YIELD_EVERY === 0 && (await breathe(frame))) return
      let kind
      let reparsed = false
      if (dirent.isSymbolicLink()) {
        kind = await kindOf(dirent, join(frame.abs, dirent.name))
        reparsed = kind !== 'link'
      } else kind = dirent.isDirectory() ? 'dir' : dirent.isFile() ? 'file' : 'other'
      if (kind === 'link') {
        out.links += 1
        continue
      }
      const lower = lowerOf(dirent.name)
      if (CLOUD_MARKER_NAMES.has(lower)) marker = true
      if (kind === 'dir') (reparsed ? reparseDirs : dirs).push({ name: dirent.name, lower })
      else if (kind === 'file') {
        files.push({ name: dirent.name, lower, reparse: reparsed })
        if (reparsed) reparseFile = true
      }
    }

    // ── 신호 둘(목록의 첫 묶음에서만 봅니다)
    if (first) {
      // 동기화 폴더: 표식 파일이 있거나, 자리 표시 **파일**이 든 폴더. 드라이브 뿌리 · 홈 · 알려진 곳을 품은 윗폴더는
      // 자리 표시 파일 하나로 통째로 넘기지 않습니다(그 파일만 동기화 폴더의 것으로 다룹니다 — 아래의 file.reparse).
      if (marker || (reparseFile && !isSpecial(frame.key))) frame.cloud = true
      if (!frame.sizeOnly && !isSpecial(frame.key) && !knownSet.has(frame.key) && files.some((file) => file.lower.endsWith('.exe')) && files.some((file) => file.lower.endsWith('.dll'))) {
        frame.sizeOnly = true
        frame.area = 'program'
        out.sizedOnly.count += 1
        out.programDirs += 1
        if (frame.own !== null) frame.own.area = 'program'
      }
    }

    // ── 링크라 알렸는데 lstat 은 폴더인 것: 이미 동기화 폴더 안이면 그 안의 폴더로 보고 들어갑니다.
    //    아니면 다른 볼륨을 붙인 자리일 수 있어 들어가지 않고 "훑지 않은 곳"에 적습니다
    //    (들어가면 그 볼륨을 두 번 훑거나, 품은 폴더 전체를 동기화 폴더로 잘못 넘기게 됩니다).
    for (const dir of reparseDirs) {
      if (frame.cloud) dirs.push(dir)
      else {
        out.mountDirs += 1
        noteNotEntered(frame.rel === '' ? dir.name : `${frame.rel}/${dir.name}`, 'mount')
      }
    }

    // ── 아래 폴더
    let dirAt = 0
    for (const dir of dirs) {
      dirAt += 1
      if (dirAt % INNER_YIELD_EVERY === 0 && (await breathe(frame))) return
      const key = fullKeyOf(frame.key, dir.lower)
      const rel = frame.rel === '' ? dir.name : `${frame.rel}/${dir.name}`
      if (input.skipKeys.has(key)) continue
      if (input.ownKeys.has(key)) {
        noteNotEntered(rel, 'own-data')
        continue
      }
      const segs = [...frame.segs, dir.lower]
      const area = input.areaOf(segs, key)
      if (area === 'system' || area === 'other-user') {
        // 다른 사용자의 폴더는 읽히더라도 들어가지 않습니다(그 안의 파일 이름을 장부에 적지 않습니다).
        if (area === 'other-user') out.otherUsers += 1
        noteNotEntered(rel, area)
        continue
      }
      const cloud = frame.cloud || input.isCloudKey(key)
      let sizeOnly = frame.sizeOnly
      let frameArea = frame.area
      if (area !== null) {
        if (!frame.sizeOnly) {
          out.sizedOnly.count += 1
          if (area === 'program') out.programDirs += 1
        }
        sizeOnly = true
        frameArea = area
      } else if (!frame.sizeOnly && devDirKind(dir.name) !== null) {
        if (cloud) {
          // 동기화 폴더 아래의 부품 · 빌드 이름 폴더: 크기만(저장소도 보지 않습니다).
          sizeOnly = true
          frameArea = null
        } else {
          // 저장소 밖의 부품 · 빌드 이름 폴더: 통째로 잽니다(늘 "물어봄"으로 올라갑니다).
          if (shouldStop()) return
          const own = newCounter(rel, dir.name, segs, null)
          let scan: RepoScan | null
          try {
            scan = await scanLooseDir(rootAbs, rel, measureContext())
          } catch {
            scan = null
          }
          if (scan === null) {
            out.unreadable += 1
            markFloor(frame)
          } else if (account(frame, scan, own)) out.units.push({ kind: 'loose', rel, scan })
          continue
        }
      }
      if (frame.depth + 1 > caps.measureDepth) {
        out.truncated = true
        markFloor(frame)
        continue
      }
      const own = newCounter(rel, dir.name, segs, sizeOnly ? frameArea : cloud ? 'cloud' : null)
      stack.push({ abs: join(frame.abs, dir.name), rel, key, segs, depth: frame.depth + 1, sizeOnly, area: frameArea, cloud, counters: own === null ? frame.counters : [...frame.counters, own], own })
    }

    // ── 파일: 셋씩 lstat. 묶음이 한도 안에 돌아오지 않으면 드라이브가 끊긴 것으로 치고 떠납니다.
    if (files.length === 0) return
    const infos: Array<{ size: number; mtime: number } | null> = []
    for (let at = 0; at < files.length; at += LSTAT_BATCH) {
      const batch = files.slice(at, at + LSTAT_BATCH)
      const stats = await watch.run(Promise.all(batch.map((file) => lstat(join(frame.abs, file.name)).catch(() => 'failed' as const))))
      if (stats === STALLED) {
        out.interrupted = true
        return
      }
      for (const info of stats) {
        if (info === 'failed') {
          out.unreadable += 1
          markFloor(frame)
          infos.push(null)
        } else infos.push(info.isFile() ? { size: Number(info.size), mtime: Math.trunc(Number(info.mtimeMs)) } : null)
      }
    }
    const judging = !frame.sizeOnly && !huge
    // 같은 폴더의 복사본 짝: 이름이 복사본 꼴이고, 본디 이름의 파일이 같은 폴더에 있고, 크기가 같고 0 이 아님.
    const pairAt = new Set<number>()
    if (judging && !frame.cloud) {
      let byLower: Map<string, number> | null = null
      for (let at = 0; at < files.length; at += 1) {
        if (at > 0 && at % INNER_YIELD_EVERY === 0 && (await breathe(frame))) return
        const mine = infos[at]
        if (mine === null || mine === undefined || mine.size === 0) continue
        const file = files[at] as { name: string; reparse: boolean }
        // 자리 표시 파일은 내용을 읽지 않습니다(견주지 않습니다).
        if (file.reparse) continue
        const base = copyBaseOf(file.name)
        if (base === null) continue
        if (byLower === null) byLower = new Map(files.map((one, index) => [one.lower, index]))
        const other = byLower.get(lowerOf(base))
        const theirs = other === undefined ? null : infos[other]
        if (other === undefined || other === at || theirs === null || theirs === undefined || theirs.size !== mine.size || (files[other] as { reparse: boolean }).reparse) continue
        if (pairAt.has(at) && pairAt.has(other)) continue
        if (shared.pairsLeft <= 0) {
          out.skippedPairs += 1
          continue
        }
        shared.pairsLeft -= 1
        pairAt.add(at)
        pairAt.add(other)
      }
    }
    const dirLower = judging ? new Set(dirs.map((dir) => dir.lower)) : null
    let placeKind: DiskPlaceKind | null = null
    const frameSizeArea: SizeArea = frame.sizeOnly ? frame.area ?? (frame.cloud ? 'cloud' : null) : frame.cloud ? 'cloud' : null
    for (let at = 0; at < files.length; at += 1) {
      // 파일이 아주 많은 폴더 하나가 서버를 붙잡지 않게, 1,000개마다 이벤트 루프를 내주고 사용자의 멈춤을 봅니다.
      if (at > 0 && at % INNER_YIELD_EVERY === 0 && (await breathe(frame))) return
      const info = infos[at]
      if (info === null || info === undefined) continue
      const file = files[at] as { name: string; lower: string; reparse: boolean }
      /** 동기화 폴더의 것인지(폴더가 그렇거나, 이 파일이 자리 표시 파일이거나) */
      const cloudFile = frame.cloud || file.reparse
      const sizeArea: SizeArea = frameSizeArea ?? (cloudFile ? 'cloud' : null)
      const rel = frame.rel === '' ? file.name : `${frame.rel}/${file.name}`
      out.files += 1
      out.bytes += info.size
      for (const counter of frame.counters) {
        counter.bytes += info.size
        counter.files += 1
      }
      if (!judging) {
        if (frame.sizeOnly && frame.area !== null) out.sizedOnly.bytes += info.size
        // 크기만 재는 곳의 큰 파일은 「큰 파일」 갈래에 잠긴 줄로만 나옵니다.
        if (info.size >= caps.bigFileBytes) pushSize('big', { rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, area: sizeArea })
        continue
      }
      const extension = extensionOf(file.name)
      const typeGroup = input.typeGroupOf(frame.segs.length === 0 ? file.lower : `${frame.segs.join('/')}/${file.lower}`, extension)
      // 판정은 순수 함수 하나가 합니다(지우기 직전의 다시 확인이 같은 함수를 지금 값으로 다시 돕니다).
      const judged = judgeWalkFile(
        { name: file.name, lower: file.lower, extension, sizeBytes: info.size, mtimeMs: info.mtime, typeGroup, atDriveRoot: frame.depth === 0 },
        {
          nowMs,
          placeKind: () => (placeKind ??= input.placeKindOf(frame.key)),
          hasSameNameDir: () => {
            const dirName = dirLower === null ? null : extractedDirName(file.name)
            return dirName !== null && (dirLower as Set<string>).has(lowerOf(dirName))
          },
        },
      )
      // 드라이브 뿌리의 시스템 파일은 규칙에도 큰 파일에도 올리지 않습니다.
      if (judged.skip === 'root-system') continue
      // 이름으로 보는 "절대 올리지 않는 것"과 프로그램이 쓰는 자료 파일은 규칙 · 똑같은 파일 후보에서 뺍니다(크기 갈래에는 잠긴 줄로 듭니다).
      if (judged.skip === null) {
        const place: DiskPlaceKind = (placeKind ??= input.placeKindOf(frame.key))
        if (judged.leftoverElsewhere) {
          out.leftoverElsewhere.count += 1
          out.leftoverElsewhere.bytes += info.size
        }
        if (judged.rule !== null) pushDraft({ rel, name: file.name, rule: judged.rule as DiskRule, detail: judged.detail, state: cloudFile ? 'held-cloud' : 'listed', sizeBytes: info.size, mtimeMs: info.mtime, placeKind: place })
        if (!cloudFile && !PROGRAM_PART_EXTS.has(extension)) {
          if (pairAt.has(at)) out.pairCandidates.push({ rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, placeKind: place })
          else if (info.size >= shared.dupFloorBytes) pushCandidate({ rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, placeKind: place })
        }
      }
      if (info.size >= caps.bigFileBytes) pushSize('big', { rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, area: sizeArea })
      if (info.size >= caps.oldMinBytes && info.mtime < nowMs - caps.oldAgeMs) pushSize('old', { rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, area: sizeArea })
      if (isScreenshot(file.name, typeGroup)) pushSize('shots', { rel, name: file.name, sizeBytes: info.size, mtimeMs: info.mtime, area: sizeArea })
    }
  }

  const stack: Frame[] = [{ abs: rootAbs, rel: '', key: rootKey, segs: [], depth: 0, sizeOnly: false, area: null, cloud: input.isCloudKey(rootKey), counters: [], own: null }]
  let since = 0
  let failStreak = 0
  try {
  while (stack.length > 0) {
    if (shouldStop()) break
    const frame = stack.pop() as Frame

    // 1. 저장소인지 먼저 정합니다(폴더를 읽기 전에).
    if (!frame.sizeOnly && !frame.cloud && !isSpecial(frame.key)) {
      const git = await watch.run(lstat(join(frame.abs, '.git')).catch(() => null))
      if (git === STALLED) {
        out.interrupted = true
        break
      }
      if (git !== null) {
        await scanAsRepo(frame)
        continue
      }
    }

    // 2. 이름 목록을 끝까지 읽습니다.
    let handle
    try {
      const opened = await watch.run(opendir(frame.abs, { bufferSize: 256 }))
      if (opened === STALLED) {
        out.interrupted = true
        break
      }
      handle = opened
    } catch {
      out.unreadable += 1
      markFloor(frame)
      failStreak += 1
      // 폴더 열기가 잇달아 실패하면 드라이브가 끊겼는지 봅니다.
      if (failStreak >= FAIL_STREAK_CHECK) {
        failStreak = 0
        if (!(await rootAlive())) {
          out.interrupted = true
          break
        }
      }
      continue
    }
    failStreak = 0
    try {
      const names: Dirent[] = []
      let carry: Dirent | null = null
      for (;;) {
        const dirent = await handle.read()
        if (dirent === null) break
        if (names.length >= caps.dirNames) {
          carry = dirent
          break
        }
        names.push(dirent)
      }
      const huge = carry !== null
      await processEntries(frame, names, huge, true)
      if (huge && !shouldStop()) {
        // 이름이 너무 많은 폴더: 나머지를 흘려 읽으며 파일은 크기와 「큰 파일」만 셉니다. 아래 폴더는 보통대로 쌓습니다.
        out.hugeDirs += 1
        let chunk: Dirent[] = [carry as Dirent]
        for (;;) {
          const dirent = await handle.read()
          if (dirent !== null) chunk.push(dirent)
          if (dirent === null || chunk.length >= HUGE_CHUNK) {
            if (chunk.length > 0) await processEntries(frame, chunk, true, false)
            chunk = []
            if (dirent === null || shouldStop()) break
            await tick()
          }
        }
      }
      since += names.length
    } catch {
      out.unreadable += 1
      markFloor(frame)
    } finally {
      await handle.close().catch(() => undefined)
    }
    if (since >= MEASURE_YIELD_EVERY) {
      since = 0
      progress(frame)
      await tick()
    }
  }
  } finally {
    watch.stop()
  }

  // 드라이브를 다 훑은 뒤 뿌리를 다시 봅니다(도중에 끊겼는지).
  if (!out.interrupted && out.stopped !== 'discard' && !(await rootAlive())) out.interrupted = true
  progress(null)

  out.drafts = [...ruleTops.values()].flatMap((top) => top.sorted())
  out.candidates = candidates
  out.sizeRows = { big: sizeTops.big.sorted(), old: sizeTops.old.sorted(), shots: sizeTops.shots.sorted() }
  const folderTop = createTop<FolderDraft>(caps.folderRows, (a, b) => a.bytes > b.bytes || (a.bytes === b.bytes && lowerOf(a.rel) < lowerOf(b.rel)))
  for (const counter of counters) if (counter.bytes >= caps.folderMinBytes) folderTop.push({ rel: counter.rel, name: counter.name, bytes: counter.bytes, files: counter.files, area: counter.area, floor: counter.floor })
  out.folders = folderTop.sorted()
  return out
}
