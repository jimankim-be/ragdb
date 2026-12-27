/**
 * 디스크 정리 — 똑같은 파일 찾기. 크기 → 앞부분 → 전체의 차례로 좁힙니다. 곳을 넘나들며 견줍니다.
 *
 * 파일 내용을 읽어 해시만 계산하고, 해시도 내용도 어디에도 남기지 않습니다(돌려주는 것은 묶음뿐).
 *   1. 크기가 같은 것끼리 묶고, 온 경로가 다른 벌이 둘 이상인 묶음만 남깁니다(여기까지는 받은 값만 봅니다).
 *      앞부분을 읽을 후보 수에도 윗선이 있습니다: 얻는 크기가 큰 크기 묶음부터 담고, 넘는 묶음은 건너뛰고 셉니다
 *      (후보 하나마다 lstat + 스트림 열기 + 64KB 읽기를 하므로, 윗선이 없으면 수십만 개에서 끝이 보장되지 않습니다).
 *   2. 읽기 전에 lstat: 보통 파일이고 크기와 고친 날이 훑을 때의 값과 같아야 합니다. 같은 파일(dev + ino 가 같음 — 하드 링크, 별명 드라이브)은 한 벌로 칩니다.
 *   3. 앞부분(64KB)의 sha256 으로 다시 가릅니다.
 *   4. 남은 묶음만 전체 sha256. 얻는 크기가 큰 묶음부터. 묶음을 읽기 전에 읽을 양이 남은 양을 넘거나
 *      파일 하나가 윗선을 넘으면 그 묶음을 건너뜁니다(작은 묶음으로 이어 갑니다).
 * 동기화 폴더 아래의 파일은 읽지 않습니다(읽으면 내려받기가 일어날 수 있습니다) — 곳의 표시가 아니라 온 경로로 봅니다.
 * 스트림은 읽기 전용(flags 'r')으로만 엽니다. 읽기 전에 뿌리 안쪽인지와 윗폴더의 링크를 봅니다.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { createLinkGuard, resolveInside, safeRelParts } from '../safe-path.ts'

export interface SameCandidate {
  /** 부르는 쪽의 번호(돌려주는 묶음에 이 번호가 실립니다) */
  id: number
  rootAbs: string
  relPath: string
  /** 온 경로 열쇠(뿌리 열쇠 + '/' + 경로 열쇠) */
  fullKey: string
  sizeBytes: number
  mtimeMs: number | null
}

export interface SameInput {
  candidates: readonly SameCandidate[]
  /** 동기화 폴더의 뿌리 열쇠들. 그 아래의 파일은 읽지 않습니다 */
  cloudKeys?: readonly string[]
  isCanceled?(): boolean
  /** 파일 하나를 견줄 때마다(지금까지 견준 수) */
  onCompared?(done: number): void
  /** 견줄 파일 수가 정해졌을 때 */
  onCandidates?(total: number): void
  headBytes?: number
  /** 한 번의 찾기에서 전체를 읽는 양의 윗선 */
  readBudgetBytes?: number
  /** 전체를 읽는 파일 하나의 윗선 */
  fileMaxBytes?: number
  /** 앞부분을 읽는 후보 수의 윗선(크기 묶음을 얻는 크기가 큰 것부터 담습니다). 없으면 윗선이 없습니다 */
  headMaxCandidates?: number
  /** true 를 돌려주면 남은 견주기를 건너뛰고 그때까지 찾은 묶음만 돌려줍니다(「여기까지만 보고 끝내기」). 건너뛴 묶음은 skippedGroups 에 셉니다 */
  stopEarly?(): boolean
}

export interface SameOutput {
  /** 내용이 같은 것끼리(번호의 묶음). 묶음마다 둘 이상 */
  groups: number[][]
  /** 살펴본 뒤 크기나 고친 날이 바뀐 파일 */
  changed: number
  /** 없어졌거나 뿌리 밖 · 링크 아래라 보지 않은 파일 */
  vanished: number
  /** 읽지 못한 파일 */
  unreadable: number
  /** 읽는 양 · 후보 수의 윗선 때문에 견주지 못한 묶음 */
  skippedGroups: number
  canceled: boolean
}

export const SAME_HEAD_BYTES = 65_536

const underAny = (key: string, roots: readonly string[]): boolean => roots.some((root) => key === root || key.startsWith(`${root}/`))

export async function findSameFiles(input: SameInput): Promise<SameOutput> {
  const headBytes = input.headBytes ?? SAME_HEAD_BYTES
  const fileMax = input.fileMaxBytes ?? Number.POSITIVE_INFINITY
  let budget = input.readBudgetBytes ?? Number.POSITIVE_INFINITY
  const cloudKeys = input.cloudKeys ?? []
  const links = createLinkGuard()
  const out: SameOutput = { groups: [], changed: 0, vanished: 0, unreadable: 0, skippedGroups: 0, canceled: false }
  const canceled = (): boolean => {
    if (input.isCanceled?.() === true) out.canceled = true
    return out.canceled
  }
  let compared = 0

  // 1. 크기로 묶습니다. 같은 온 경로는 한 벌로 칩니다(자기 자신과 묶이지 않게).
  const bySize = new Map<number, Map<string, SameCandidate>>()
  for (const candidate of input.candidates) {
    if (underAny(candidate.fullKey, cloudKeys)) continue
    let group = bySize.get(candidate.sizeBytes)
    if (group === undefined) bySize.set(candidate.sizeBytes, (group = new Map()))
    if (!group.has(candidate.fullKey)) group.set(candidate.fullKey, candidate)
  }
  const gainOf = (group: readonly SameCandidate[]): number => (group[0] as SameCandidate).sizeBytes * (group.length - 1)
  const allSized = [...bySize.values()].filter((group) => group.size >= 2).map((group) => [...group.values()])
  // 얻는 크기가 큰 크기 묶음부터 담습니다. 윗선을 넘기는 묶음은 건너뛰고(더 작은 묶음으로 이어 갑니다) 셉니다.
  allSized.sort((a, b) => gainOf(b) - gainOf(a) || (a[0] as SameCandidate).id - (b[0] as SameCandidate).id)
  const headMax = input.headMaxCandidates ?? Number.POSITIVE_INFINITY
  const sized: SameCandidate[][] = []
  let admitted = 0
  for (const group of allSized) {
    if (admitted + group.length > headMax) {
      out.skippedGroups += 1
      continue
    }
    admitted += group.length
    sized.push(group)
  }
  input.onCandidates?.(admitted)

  /** 읽어도 되는 자리인지 보고 절대 경로를 돌려줍니다 */
  const pathOf = async (candidate: SameCandidate): Promise<string | null> => {
    const abs = resolveInside(candidate.rootAbs, candidate.relPath)
    const parts = safeRelParts(candidate.relPath)
    if (abs === null || parts === null) return null
    if ((await links.firstLinkDepth(candidate.rootAbs, parts, parts.length - 1)) !== null) return null
    return abs
  }

  /** 앞에서부터 limit 바이트(없으면 끝까지)의 sha256. 그 사이 바뀌었거나 읽지 못하면 null */
  const hashOf = async (abs: string, candidate: SameCandidate, limit: number | null): Promise<string | null> => {
    try {
      const hash = createHash('sha256')
      let read = 0
      const finished = await new Promise<boolean>((resolve, reject) => {
        const stream = createReadStream(abs, limit === null ? { flags: 'r' } : { flags: 'r', end: limit - 1 })
        stream.on('data', (chunk) => {
          // 큰 파일을 읽는 도중에도 멈추라는 말을 듣습니다.
          if (input.isCanceled?.() === true) {
            out.canceled = true
            stream.destroy()
            resolve(false)
            return
          }
          read += chunk.length
          hash.update(chunk)
        })
        stream.on('error', reject)
        stream.on('end', () => resolve(true))
      })
      if (!finished) return null
      const want = limit === null ? candidate.sizeBytes : Math.min(limit, candidate.sizeBytes)
      const after = await lstat(abs)
      // 읽는 사이 크기가 바뀐 파일은 뺍니다.
      if (read !== want || !after.isFile() || Number(after.size) !== candidate.sizeBytes) {
        out.changed += 1
        return null
      }
      return hash.digest('hex')
    } catch {
      out.unreadable += 1
      return null
    }
  }

  let halted = false
  const halt = (): boolean => {
    if (!halted && input.stopEarly?.() === true) halted = true
    return halted
  }

  // 2 · 3. lstat 로 다시 보고, 앞부분으로 가릅니다.
  interface Live {
    candidate: SameCandidate
    abs: string
    head: string
  }
  const headGroups: Live[][] = []
  for (let at = 0; at < sized.length; at += 1) {
    const group = sized[at] as SameCandidate[]
    if (canceled()) return out
    if (halt()) {
      // 여기까지만: 아직 보지 않은 크기 묶음은 견주지 않고 셉니다.
      out.skippedGroups += sized.length - at
      break
    }
    const seenFiles = new Set<string>()
    const byHead = new Map<string, Live[]>()
    for (const candidate of group) {
      if (canceled()) return out
      const abs = await pathOf(candidate)
      if (abs === null) {
        out.vanished += 1
        continue
      }
      let info
      try {
        // 큰 파일 번호가 뭉개져 다른 파일이 같게 보이지 않게 bigint 로 읽습니다.
        info = await lstat(abs, { bigint: true })
      } catch {
        out.vanished += 1
        continue
      }
      // 고친 날: 훑을 때의 값(소수 ms 를 버린 것)과 bigint 로 읽은 값은 반올림 때문에 1ms 까지 어긋날 수 있습니다.
      if (info.isSymbolicLink() || !info.isFile() || Number(info.size) !== candidate.sizeBytes || candidate.mtimeMs === null || Math.abs(Number(info.mtimeMs) - candidate.mtimeMs) > 1) {
        out.changed += 1
        continue
      }
      // 같은 파일(dev + ino 가 같음)은 한 벌로 칩니다 — 하드 링크든, 같은 폴더를 가리키는 두 경로(별명 드라이브)든. nlink 는 보지 않습니다.
      if (info.ino !== 0n) {
        const fileKey = `${String(info.dev)}:${String(info.ino)}`
        if (seenFiles.has(fileKey)) continue
        seenFiles.add(fileKey)
      }
      const head = await hashOf(abs, candidate, headBytes)
      compared += 1
      input.onCompared?.(compared)
      if (head === null) continue
      const same = byHead.get(head)
      if (same === undefined) byHead.set(head, [{ candidate, abs, head }])
      else same.push({ candidate, abs, head })
    }
    for (const same of byHead.values()) if (same.length >= 2) headGroups.push(same)
  }

  // 4. 전체를 견줍니다. 얻는 크기가 큰 묶음부터.
  headGroups.sort((a, b) => (b[0] as Live).candidate.sizeBytes * (b.length - 1) - (a[0] as Live).candidate.sizeBytes * (a.length - 1))
  for (let at = 0; at < headGroups.length; at += 1) {
    const group = headGroups[at] as Live[]
    if (canceled()) return out
    if (halt()) {
      out.skippedGroups += headGroups.length - at
      break
    }
    const size = (group[0] as Live).candidate.sizeBytes
    if (size <= headBytes) {
      // 앞부분이 곧 전체입니다.
      out.groups.push(group.map((live) => live.candidate.id))
      continue
    }
    if (size > fileMax || size * group.length > budget) {
      out.skippedGroups += 1
      continue
    }
    budget -= size * group.length
    const byHash = new Map<string, number[]>()
    for (const live of group) {
      if (canceled()) return out
      const full = await hashOf(live.abs, live.candidate, null)
      if (full === null) continue
      const same = byHash.get(full)
      if (same === undefined) byHash.set(full, [live.candidate.id])
      else same.push(live.candidate.id)
    }
    for (const same of byHash.values()) if (same.length >= 2) out.groups.push(same)
  }
  if (out.canceled) out.groups = []
  return out
}
