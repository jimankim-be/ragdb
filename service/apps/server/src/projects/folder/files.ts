/**
 * 받은 폴더의 표지, 지문, 판정, 쓰기, 지우기.
 *
 * 사람이 고친 파일과 전부터 있던 파일은 덮지도 지우지도 않습니다.
 *   - 우리가 쓴 글의 지문이 표지에 있고 디스크의 글이 그것과 같을 때만 덮거나 지웁니다. 그 판정은 바꾸기 바로 앞에 다시 합니다.
 *   - 쓰는 중에는 표지에 전의 지문과 새 지문을 함께 두어, 어디에서 죽어도 다음에 이어집니다.
 *   - CLAUDE.md 는 표시 두 줄 사이만 우리 것입니다. 그 밖은 글로 풀지 않고 바이트째 둡니다.
 */
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import type { v1 } from '@ragdb/contract'
import { RagdbError, toPathKey, type Clock } from '@ragdb/core'
import { exportHash, MAP_START as MAP_START_TEXT, plainText } from '@ragdb/ingest'
import { z } from 'zod'
import { MARKER_FILE, type ExportMarker } from '../../export/out-dir.ts'
import { isOurPath } from './names.ts'

export interface MarkerFile {
  /** 우리가 쓴 글의 지문. 쓰는 중에는 전에 적힌 것 모두 + 새것, 끝나면 하나 */
  hash: string[]
  /** 문서와 이음 파일: 어느 자료의 것인가 */
  item?: string | undefined
  /** 이음 파일: 셈할 때의 문서 판 */
  rev?: string | undefined
  /** 글에 이름을 실은 자료의 번호(이음 파일의 코드, 목록과 지도의 문서) */
  code?: string[] | undefined
}

export interface FolderMarker extends ExportMarker {
  tool: 'ragdb'
  kind: 'project'
  /** 프로젝트 ID */
  owner: string
  format: 1
  writtenAt: string
  state: 'writing' | 'done'
  /** 상대 경로 → 우리가 쓴 파일 */
  files: Record<string, MarkerFile>
  /** 사람이 고른 메일 · 통화 · 회의 자료 */
  picked: string[]
  /** .gitignore 가 뺀 저장소의 상대 경로. 이 폴더를 자료로 받을 때 저장소가 빠지지 않게 받기가 봅니다 */
  ignored: string[]
}

export interface FileState {
  /** new 없음 · same 새것과 같음 · changed 우리가 쓴 그대로 · edited 고침 · foreign 우리 것이 아님 · locked 읽지 못함 */
  kind: 'new' | 'same' | 'changed' | 'edited' | 'foreign' | 'locked'
  /** 고친 파일인데 새 내용이 있음 */
  behind: boolean
}

export interface NextFile {
  text: string
  item?: string | undefined
  rev?: string | undefined
  code?: string[] | undefined
}

export interface NextFolder {
  /** 프로젝트 ID(표지의 주인) */
  owner: string
  /** 상대 경로 → 글. CLAUDE.md 의 글은 표시 두 줄을 포함한 구역 */
  files: ReadonlyMap<string, NextFile>
  picked: readonly string[]
  /** .gitignore 에 적은 저장소의 상대 경로 */
  ignored: readonly string[]
  /** 지우지도 다시 쓰지도 않을 경로 */
  stay: ReadonlySet<string>
  /** 내보내지 않게 된 자료(격리 · 비밀 의심 · 정리에서 뺀 것) */
  held: ReadonlySet<string>
}

export interface WriteResult {
  written: number
  same: number
  removed: number
  map: v1.FolderMapState
  /** held 먼저 */
  kept: v1.FolderKept[]
}

/** 디스크를 바꾸는 부름. 시험에서 도중에 죽거나 잠긴 때를 만들려고 바꿔 끼웁니다 */
export interface FolderIo {
  rename(from: string, to: string): void
  unlink(path: string): void
  sleep(ms: number): Promise<void>
}
const DISK: FolderIo = { rename: renameSync, unlink: unlinkSync, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }

const MAP_FILE = 'CLAUDE.md'
const AGENTS_FILE = 'AGENTS.md'
/** 지우지 않는 파일(맨 위의 넷) */
const isTopFile = (rel: string): boolean => !rel.includes('/')
const TRIES = 8

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code
const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '')
const isBusy = (error: unknown): boolean => ['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(error) ?? '')
const tick = (): Promise<void> => new Promise((done) => setImmediate(done))
/** 파일을 이만큼 볼 때마다 다른 요청에 차례를 내줍니다 */
const LOOKS_EACH = 25

/** 링크를 따라가지 않고 봅니다. 없으면 null */
function infoOf(abs: string): Stats | null {
  try {
    return lstatSync(abs)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

// ───────────────────────────── 지문 ─────────────────────────────

const plain = plainText
export const hashOf = exportHash

/** UTF-8 로 온전히 풀리지 않으면 null(우리가 쓴 글이 아님) */
function decoded(bytes: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

const MAP_START = Buffer.from(MAP_START_TEXT)
const MAP_END = Buffer.from('<!-- ragdb:map 끝 -->')

/** 우리 구역의 자리(바이트). 온전한 구역이 꼭 하나일 때만 */
function regionOf(bytes: Buffer): { from: number; to: number } | null {
  const from = bytes.indexOf(MAP_START)
  const to = bytes.indexOf(MAP_END)
  if (from < 0 || to < from || bytes.includes(MAP_START, from + 1) || bytes.includes(MAP_END, to + 1)) return null
  return { from, to: to + MAP_END.length }
}

// ───────────────────────────── 표지 ─────────────────────────────

const Hash = z.string().regex(/^[0-9a-f]{64}$/)
const Marker = z.object({
  tool: z.literal('ragdb'),
  kind: z.literal('project'),
  owner: z.string().min(1),
  format: z.literal(1),
  writtenAt: z.string(),
  state: z.enum(['writing', 'done']),
  files: z.record(z.string(), z.object({ hash: z.array(Hash), item: z.string().optional(), rev: z.string().optional(), code: z.array(z.string()).optional() })),
  picked: z.array(z.string()),
  ignored: z.array(z.string()).default([]),
})

const unreadable = (): RagdbError =>
  new RagdbError('conflict', `이 폴더의 ${MARKER_FILE}을 읽지 못해 어느 파일이 우리가 쓴 것인지 알 수 없습니다. 새 폴더에 받아 주세요.`)

/** 없으면 null, 있는데 읽지 못하면 RagdbError(conflict). 주인이 이 프로젝트인지는 부르는 쪽이 견줍니다 */
export function readFolderMarker(dir: string): FolderMarker | null {
  const abs = join(dir, MARKER_FILE)
  let raw: unknown
  try {
    const info = infoOf(abs)
    if (info === null) return null
    if (!info.isFile()) throw unreadable()
    raw = JSON.parse(plain(readFileSync(abs, 'utf8')))
  } catch {
    throw unreadable()
  }
  const other = raw as Partial<ExportMarker> | null
  if (other?.tool === 'ragdb' && (other.kind === 'index' || other.kind === 'dataset')) {
    throw new RagdbError('conflict', '이 폴더에는 다른 것을 써 냈습니다. 새 폴더에 받아 주세요.')
  }
  const parsed = Marker.safeParse(raw)
  if (!parsed.success) throw unreadable()
  return { ...parsed.data, files: Object.fromEntries(Object.entries(parsed.data.files).filter(([rel]) => isOurPath(rel))) }
}

// ───────────────────────────── 폴더 ─────────────────────────────

const TEMP_NAME = /^\.ragdb-tmp-[0-9a-f]{12}$/

function tempsIn(dir: string, names: readonly string[]): string[] {
  return names.filter((name) => TEMP_NAME.test(name) && infoOf(join(dir, name))?.isFile() === true)
}

/** 폴더가 비었나. 첫 받기가 표지를 쓰기 전에 죽어 우리 임시 파일만 남은 폴더도 빈 것입니다 */
export function isEmptyFolder(dir: string): boolean {
  const names = readdirSync(dir)
  return tempsIn(dir, names).length === names.length
}

/** 파일이 들 하위 폴더에 쓰면 안 되는 까닭. 괜찮거나 폴더가 없으면 null */
function folderTrouble(dir: string, rel: string): string | null {
  const parts = rel.split('/').slice(0, -1)
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const shown = parts.slice(0, depth).join('/')
    const abs = join(dir, shown)
    try {
      const info = infoOf(abs)
      if (info === null) return null
      if (info.isSymbolicLink()) return `${shown} 폴더가 다른 곳을 가리키는 링크입니다. 새 폴더에 받아 주세요.`
      if (!info.isDirectory()) return `${shown} 자리에 폴더가 아닌 것이 있습니다. 새 폴더에 받아 주세요.`
      if (infoOf(join(abs, '.git')) !== null) return `${shown} 폴더가 git 저장소입니다. 새 폴더에 받아 주세요.`
    } catch {
      return `${shown} 폴더를 열지 못했습니다. 새 폴더에 받아 주세요.`
    }
  }
  return null
}

function refuseTrouble(dir: string, rel: string): void {
  const trouble = folderTrouble(dir, rel)
  if (trouble !== null) throw new RagdbError('conflict', trouble)
}

// ───────────────────────────── 판정 ─────────────────────────────

interface Look {
  kind: FileState['kind']
  /** 자리에 놓을 온 바이트. new · changed 이고 지은 글이 있을 때만 */
  bytes: Buffer | null
}

/** 디스크를 지금 다시 읽어 판정합니다 */
function look(dir: string, rel: string, ours: readonly string[] | undefined, next: string | null): Look {
  const as = (kind: Look['kind'], bytes: Buffer | null = null): Look => ({ kind, bytes })
  if (folderTrouble(dir, rel) !== null) return as('foreign')
  const abs = join(dir, rel)
  let bytes: Buffer
  try {
    const info = infoOf(abs)
    if (info === null) return as('new', next === null ? null : Buffer.from(rel === MAP_FILE ? `${next}\n` : next))
    if (!info.isFile()) return as('foreign')
    bytes = readFileSync(abs)
  } catch (error) {
    if (isMissing(error)) return as('locked') // 보는 사이에 없어짐. 다시 봅니다
    if (isBusy(error)) return as('locked')
    throw error
  }
  const region = rel === MAP_FILE ? regionOf(bytes) : { from: 0, to: bytes.length }
  if (region === null) return as('foreign')
  const text = decoded(bytes.subarray(region.from, region.to))
  const hash = text === null ? null : hashOf(text)
  if (hash !== null && next !== null && hash === hashOf(next)) return as('same')
  if (ours === undefined) return as(rel === MAP_FILE ? 'edited' : 'foreign')
  if (hash === null || !ours.includes(hash)) return as('edited')
  if (next === null) return as('changed')
  if (rel !== MAP_FILE) return as('changed', Buffer.from(next))
  const lines = text?.includes('\r\n') === true ? next.replace(/\n/g, '\r\n') : next
  return as('changed', Buffer.concat([bytes.subarray(0, region.from), Buffer.from(lines), bytes.subarray(region.to)]))
}

/** 지은 글을 쓸 꼴로. CLAUDE.md 는 표시 두 줄까지만 */
function toWrite(rel: string, text: string): string {
  if (rel !== MAP_FILE) return plain(text)
  const bytes = Buffer.from(plain(text))
  const region = regionOf(bytes)
  if (region === null) throw new RagdbError('internal', '지도의 표시 두 줄이 짝이 맞지 않습니다.')
  return bytes.toString('utf8', region.from, region.to)
}

const isBehind = (kind: FileState['kind'], ours: readonly string[] | undefined, next: string | null): boolean =>
  kind === 'edited' && next !== null && ours?.includes(hashOf(next)) !== true

/** next 는 지은 글(지문이 아님). 짓기 전이면 null 이고, 그때 우리가 쓴 그대로인 파일은 changed 입니다 */
export function stateOf(dir: string, rel: string, ours: readonly string[] | undefined, next: string | null): FileState {
  const text = next === null ? null : toWrite(rel, next)
  const { kind } = look(dir, rel, ours, text)
  return { kind, behind: isBehind(kind, ours, text) }
}

function mapStateFrom(kind: FileState['kind'], ours: readonly string[] | undefined): v1.FolderMapState {
  if (kind === 'new' || kind === 'edited' || kind === 'foreign') return kind
  return kind === 'locked' && ours === undefined ? 'foreign' : 'ours'
}

/** 고른 폴더의 CLAUDE.md 가 지금 어떤가(살펴보기에서 씀) */
export function mapStateOf(dir: string, before: FolderMarker | null): v1.FolderMapState {
  const ours = before?.files[MAP_FILE]?.hash
  return mapStateFrom(stateOf(dir, MAP_FILE, ours, null).kind, ours)
}

/** 표지에는 있고 이번에는 쓰지 않는 파일: 지울 것과 남길 것. 보기만 합니다 — 살펴보기도 이것을 씁니다 */
export async function leftoversOf(
  dir: string,
  before: FolderMarker | null,
  next: { paths: Iterable<string>; stay: ReadonlySet<string>; held: ReadonlySet<string> },
): Promise<{ removes: string[]; kept: v1.FolderKept[] }> {
  const writing = new Set([...next.paths].map(toPathKey))
  const removes: string[] = []
  const kept: v1.FolderKept[] = []
  let looked = 0
  for (const [rel, file] of Object.entries(before?.files ?? {})) {
    if (!isOurPath(rel) || isTopFile(rel) || writing.has(toPathKey(rel))) continue
    const held = isHeld(file, next.held)
    if (!held && next.stay.has(rel)) continue
    const { kind } = stateOf(dir, rel, file.hash, null)
    if ((looked += 1) % LOOKS_EACH === 0) await tick()
    if (kind === 'changed' || kind === 'locked') removes.push(rel)
    else if (kind !== 'new') kept.push({ path: rel, why: held ? 'held' : 'gone', behind: false })
  }
  return { removes, kept: keptInOrder(kept) }
}

const isHeld = (file: MarkerFile, held: ReadonlySet<string>): boolean => [file.item, ...(file.code ?? [])].some((id) => id !== undefined && held.has(id))

/** 덮지 않은 파일을 알리는 까닭. 고친 파일에 지금은 내보내지 않는 자료의 이름이 남아 있으면 held 입니다 */
export const whyKept = (kind: 'edited' | 'foreign' | 'locked', ours: MarkerFile | undefined, held: ReadonlySet<string>): v1.FolderKept['why'] => (kind === 'edited' && ours !== undefined && isHeld(ours, held) ? 'held' : kind)

const KEPT_ORDER: v1.FolderKept['why'][] = ['held', 'locked', 'edited', 'foreign', 'gone']
/** 알릴 차례대로. held 가 맨 앞 */
export const keptInOrder = (kept: readonly v1.FolderKept[]): v1.FolderKept[] => [...kept].sort((a, b) => KEPT_ORDER.indexOf(a.why) - KEPT_ORDER.indexOf(b.why))

// ───────────────────────────── 바꾸기 ─────────────────────────────

/** 우리 임시 파일을 치웁니다. 못 치워도 다음에 받을 때 치우므로 그냥 둡니다 */
function dropTemp(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // 이미 이름이 바뀌었거나 잠겨 있음
  }
}

/**
 * 임시 파일에 쓰고 이름을 바꿉니다. 이름을 바꾸기 바로 앞마다 judge 로 대상을 다시 봅니다:
 * 잠겨 있던 때는 편집기가 저장하는 때일 수 있어, 그 사이 바뀐 파일을 덮지 않아야 합니다.
 */
async function swap(dir: string, abs: string, io: FolderIo, judge: () => Look): Promise<Look['kind']> {
  let temp: { path: string; bytes: Buffer } | null = null
  const end = (kind: Look['kind']): Look['kind'] => {
    if (temp !== null) dropTemp(temp.path)
    return kind
  }
  for (let round = 0; round <= TRIES; round += 1) {
    const now = judge()
    if (now.kind !== 'locked') {
      if (now.bytes === null) return end(now.kind)
      if (temp === null || !temp.bytes.equals(now.bytes)) {
        if (temp !== null) dropTemp(temp.path)
        temp = { path: join(dir, `.ragdb-tmp-${randomBytes(6).toString('hex')}`), bytes: now.bytes }
        writeFileSync(temp.path, temp.bytes, { flag: 'wx', flush: true })
        continue
      }
      try {
        io.rename(temp.path, abs)
        return now.kind
      } catch (error) {
        if (!isBusy(error)) throw error
      }
    }
    await io.sleep(20 * (round + 1))
  }
  return end('locked')
}

/** 우리가 쓴 그대로인 파일 하나를 지웁니다. 돌려주는 것은 지우지 않은 까닭이고, 지웠으면 'changed', 이미 없으면 'new' */
async function removeOne(dir: string, rel: string, ours: readonly string[], io: FolderIo): Promise<Look['kind']> {
  for (let round = 0; round <= TRIES; round += 1) {
    refuseTrouble(dir, rel)
    const { kind } = look(dir, rel, ours, null)
    if (kind !== 'changed' && kind !== 'locked') return kind
    if (kind === 'changed') {
      try {
        io.unlink(join(dir, rel))
        return kind
      } catch (error) {
        if (!isBusy(error) && !isMissing(error)) throw error
      }
    }
    await io.sleep(20 * (round + 1))
  }
  return 'locked'
}

const union = (...lists: (readonly string[] | undefined)[]): string[] => [...new Set(lists.flatMap((list) => list ?? []))]

/** 표지의 한 줄. 없는 칸은 적지 않습니다 */
function rowOf(file: NextFile, hash: string[]): MarkerFile {
  const row: MarkerFile = { hash }
  for (const key of ['item', 'rev'] as const) if (file[key] !== undefined) row[key] = file[key]
  if (file.code !== undefined) row.code = [...file.code]
  return row
}

/**
 * 쓰는 중의 줄. 죽으면 디스크에 옛 글이 있을지 새 글이 있을지 모르므로 둘 다 맞는 말만 적습니다:
 * 지문과 코드 번호는 합집합, 문서의 판은 같을 때만.
 */
function rowWhileWriting(old: MarkerFile | undefined, file: NextFile, hash: string): MarkerFile {
  const row = rowOf(file, union(old?.hash, [hash]))
  if (old === undefined) return row
  if (old.rev !== file.rev) delete row.rev
  if (old.code !== undefined || file.code !== undefined) row.code = union(old.code, file.code)
  return row
}

/** 폴더에 씁니다. before 는 이 폴더에서 readFolderMarker 로 읽은 것 그대로여야 합니다 */
export async function writeFolder(dir: string, before: FolderMarker | null, next: NextFolder, clock: Clock, io: FolderIo = DISK): Promise<WriteResult> {
  const oldRows = new Map(Object.entries(before?.files ?? {}).filter(([rel]) => isOurPath(rel)))
  const oldByKey = new Map([...oldRows].map(([rel, row]) => [toPathKey(rel), row]))
  // 하위 폴더는 몇 개뿐이라 폴더마다 한 번만 봅니다. 파일마다 쓰기 바로 앞에 다시 봅니다.
  const oneEach = new Map([...next.files.keys(), ...oldRows.keys()].map((rel) => [rel.slice(0, rel.lastIndexOf('/') + 1), rel]))
  for (const rel of oneEach.values()) refuseTrouble(dir, rel)
  const plans: Array<{ rel: string; file: NextFile; text: string; hash: string; old: MarkerFile | undefined; kind: FileState['kind'] }> = []
  for (const [rel, file] of next.files) {
    if (!isOurPath(rel)) throw new RagdbError('internal', `쓰지 않는 자리입니다: ${rel}`)
    const text = toWrite(rel, file.text)
    const old = oldByKey.get(toPathKey(rel))
    plans.push({ rel, file, text, hash: hashOf(text), old, kind: look(dir, rel, old?.hash, text).kind })
    if (plans.length % LOOKS_EACH === 0) await tick()
  }
  // 지도를 쓴 뒤에 AGENTS.md 를 쓸지 정합니다.
  plans.sort((a, b) => Number(b.rel === MAP_FILE) - Number(a.rel === MAP_FILE))

  mkdirSync(dir, { recursive: true })
  if (infoOf(dir)?.isDirectory() !== true) throw new RagdbError('conflict', '고른 폴더가 다른 곳을 가리키는 링크이거나 폴더가 아닙니다. 새 폴더에 받아 주세요.')

  const putMarker = async (state: FolderMarker['state'], rows: ReadonlyMap<string, MarkerFile>, ignored: readonly string[]): Promise<void> => {
    const marker: FolderMarker = {
      tool: 'ragdb',
      kind: 'project',
      owner: next.owner,
      format: 1,
      writtenAt: new Date(clock.now()).toISOString(),
      state,
      files: Object.fromEntries(rows),
      picked: [...next.picked],
      ignored: [...ignored],
    }
    const bytes = Buffer.from(`${JSON.stringify(marker, null, 1)}\n`)
    const abs = join(dir, MARKER_FILE)
    const done = await swap(dir, abs, io, () => {
      const info = infoOf(abs)
      if (info !== null && !info.isFile()) throw unreadable()
      return { kind: 'changed', bytes }
    })
    if (done === 'locked') throw new RagdbError('conflict', `다른 프로그램이 ${MARKER_FILE}을 열고 있어 쓰지 못했습니다. 닫고 다시 받아 주세요.`)
  }

  // 이번에 쓸 것: 처음 볼 때 사람의 것이면 그 사이 되돌아와도 이번에는 건드리지 않습니다(표지에 새 지문을 적지 않으므로).
  const willWrite = (plan: (typeof plans)[number]): boolean => plan.kind === 'new' || plan.kind === 'changed' || (plan.kind === 'locked' && plan.old !== undefined)
  /** 쓰지 않은 파일의 줄은 전의 것 그대로. 붙여 달라고 준 지도의 지문과 번호만은 더해, 붙이면 알아봅니다 */
  const untouchedRow = (plan: (typeof plans)[number]): MarkerFile | undefined =>
    plan.rel === MAP_FILE && plan.kind === 'foreign' ? rowWhileWriting(plan.old, plan.file, plan.hash) : plan.old

  const planned = new Set(plans.map((plan) => toPathKey(plan.rel)))
  const rows = new Map([...oldRows].filter(([rel]) => !planned.has(toPathKey(rel))))
  const writingRows = new Map(rows)
  for (const plan of plans) {
    const row = willWrite(plan) || plan.kind === 'same' ? rowWhileWriting(plan.old, plan.file, plan.hash) : untouchedRow(plan)
    if (row !== undefined) writingRows.set(plan.rel, row)
  }
  // 디스크의 .gitignore 가 옛것일 수 있는 동안에는 전에 뺀 저장소도 함께 적습니다.
  const everIgnored = union(before?.ignored, next.ignored)
  await putMarker('writing', writingRows, everIgnored)

  // 사라진 문서를 먼저 지웁니다. 쓰다가 막혀도 격리된 글은 이미 없습니다.
  const result: WriteResult = { written: 0, same: 0, removed: 0, map: 'new', kept: [] }
  const left = await leftoversOf(dir, before, { paths: next.files.keys(), stay: next.stay, held: next.held })
  result.kept.push(...left.kept)
  for (const rel of left.removes) {
    const old = oldRows.get(rel) as MarkerFile
    const kind = await removeOne(dir, rel, old.hash, io)
    if (kind === 'changed') result.removed += 1
    else if (kind === 'locked') result.kept.push({ path: rel, why: 'locked', behind: false })
    else if (kind !== 'new') result.kept.push({ path: rel, why: isHeld(old, next.held) ? 'held' : 'gone', behind: false })
    await tick()
  }

  for (const plan of plans) {
    if (plan.rel === AGENTS_FILE && plan.kind === 'new' && result.map === 'foreign') continue
    if (willWrite(plan)) {
      refuseTrouble(dir, plan.rel)
      mkdirSync(join(dir, plan.rel, '..'), { recursive: true })
      refuseTrouble(dir, plan.rel)
      const first = plan.kind
      plan.kind = await swap(dir, join(dir, plan.rel), io, () => look(dir, plan.rel, plan.old?.hash, plan.text))
      if (plan.rel === MAP_FILE) result.map = plan.kind === 'locked' && first === 'new' ? 'new' : plan.kind === 'new' ? 'ours' : mapStateFrom(plan.kind, plan.old?.hash)
      if (plan.kind === 'new' || plan.kind === 'changed') {
        result.written += 1
        rows.set(plan.rel, rowOf(plan.file, [plan.hash]))
        await tick()
        continue
      }
    } else if (plan.rel === MAP_FILE) result.map = mapStateFrom(plan.kind, plan.old?.hash)
    if (plan.kind === 'same') {
      result.same += 1
      rows.set(plan.rel, rowOf(plan.file, [plan.hash]))
      continue
    }
    const row = untouchedRow(plan)
    if (row !== undefined) rows.set(plan.rel, row)
    if (plan.kind === 'edited' || plan.kind === 'foreign' || plan.kind === 'locked') {
      const why = whyKept(plan.kind, plan.old, next.held)
      result.kept.push({ path: plan.rel, why, behind: why === 'edited' && isBehind(plan.kind, plan.old?.hash, plan.text) })
    }
  }

  // 디스크에서 없어진 파일의 줄은 이제 뺍니다(글을 잠깐 읽지 못한 문서의 줄은 둡니다).
  for (const rel of rows.keys()) if (!planned.has(toPathKey(rel)) && !next.stay.has(rel) && look(dir, rel, undefined, null).kind === 'new') rows.delete(rel)
  const isIgnoreNew = plans.some(({ rel, kind }) => rel === '.gitignore' && (kind === 'new' || kind === 'changed' || kind === 'same'))
  await putMarker('done', rows, isIgnoreNew ? next.ignored : everIgnored)
  for (const name of tempsIn(dir, readdirSync(dir))) dropTemp(join(dir, name))
  result.kept = keptInOrder(result.kept)
  return result
}
