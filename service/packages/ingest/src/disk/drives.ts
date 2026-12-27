/**
 * 디스크 정리 — 이 PC의 드라이브 목록. 「비울 것 찾기」 전에 사용자가 고르는 줄입니다.
 *
 * 프로그램을 띄우지 않습니다. 드라이브 글자(C~Z)마다 statfs 와 realpath 를 한 번씩만 부릅니다(파일 이름은 읽지 않습니다).
 *   - 글자를 **하나씩 차례로** 봅니다. 끊긴 드라이브에 걸린 부름이 Node 의 파일 일꾼을 여럿 붙잡지 않게 하려는 것입니다.
 *   - 제때(1.5초) 답하지 않은 글자는 목록에서 빼고 5분 동안 다시 부르지 않습니다. 앞선 부름이 아직 돌아오지 않은 글자도 다시 부르지 않습니다.
 *     늦게라도 **멀쩡히 답하면** 그 글자의 쉬는 시간을 풀고 기억해 둔 목록을 버립니다(쉬던 디스크가 깨어나느라 늦은 것 — 다음 부름에 다시 나옵니다).
 *   - realpath 가 `X:\` 그대로면 local, `\\서버\공유` 꼴이면 network, 그 밖의 다른 경로면 alias(subst 로 만든 글자 따위)입니다.
 *     network 와 alias 는 보이기만 하고 훑지 않습니다. 이동식(USB)인지는 Node 의 fs 로 알 길이 없어 가려내지 않습니다.
 *   - 결과는 30초 동안 기억합니다. 재는 중이면 그 약속을 함께 씁니다(겹쳐 재지 않습니다).
 *   - 이번 판은 Windows 만입니다. 다른 운영체제에서는 빈 목록을 냅니다.
 *
 * 시험용 울타리(sandbox)가 있으면 실제 드라이브는 하나도 내지 않습니다(운영체제와 상관없이):
 *   - 울타리 뿌리 자신이 드라이브 하나(drv_box), 그 바로 아래의 `drive-<이름>` 폴더는 따로 된 local 드라이브, `netdrive-<이름>` 폴더는 network 드라이브입니다.
 *     (`box` · `root` 는 예약 이름이라 드라이브로 보지 않습니다.)
 *   - 울타리 값이 없는 폴더 · 폴더가 아닌 것 · 드라이브 뿌리를 가리키면 빈 목록입니다(실제 드라이브로 넘어가지 않습니다).
 * 시험 러너 안(VITEST)에서 울타리도 가짜 probe 도 없으면 빈 목록을 냅니다 — 환경 변수 하나를 빠뜨려도 실제 드라이브가 나오지 않게.
 */
import { lstat, readdir, realpath, statfs } from 'node:fs/promises'
import { basename, join, parse, resolve } from 'node:path'

export type DriveKind = 'local' | 'network' | 'alias'

export interface DriveInfo {
  /** 'drv_c' — 서버가 지은 번호. 요청은 이 번호만 보냅니다 */
  id: string
  /** 'C:' */
  label: string
  /** 'C:\\' */
  path: string
  kind: DriveKind
  /** alias 일 때 풀린 경로. 아니면 null */
  target: string | null
  freeBytes: number | null
  totalBytes: number | null
}

export interface DriveProbe {
  statfs(path: string): Promise<{ bavail: number | bigint; bsize: number | bigint; blocks: number | bigint }>
  realpath(path: string): Promise<string>
  timeoutMs?: number
}

export interface ListDrivesInput {
  /** 시험용 울타리. 있으면 그 안의 가짜 드라이브만 냅니다 */
  sandbox: string | null
  platform?: NodeJS.Platform
  /** 드라이브를 확인하는 부름(시험이 가짜로 바꿔 끼웁니다). 기본은 fs.promises.statfs · realpath */
  probe?: DriveProbe
  nowMs?: number
  /** 재지 않고 기억해 둔 값만 냅니다(낡았어도). 찾기가 도는 동안의 조회가 씁니다 */
  cachedOnly?: boolean
  /** 기억해 둔 값을 쓰지 않고 한 번 잽니다(찾기를 시작할 때) */
  fresh?: boolean
  env?: Record<string, string | undefined>
}

export type DriveLister = (input: ListDrivesInput) => Promise<DriveInfo[]>

export const DRIVES_CACHE_MS = 30_000
export const DRIVE_PROBE_TIMEOUT_MS = 1500
/** 제때 답하지 않은 글자를 다시 부르지 않는 동안 */
export const DRIVE_COOLDOWN_MS = 5 * 60_000
const LETTERS = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const RESERVED_NAMES: ReadonlySet<string> = new Set(['box', 'root'])

class ProbeTimeout extends Error {}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ProbeTimeout('timeout')), timeoutMs)
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

function spaceOf(stats: { bavail: number | bigint; bsize: number | bigint; blocks: number | bigint }): { freeBytes: number | null; totalBytes: number | null } {
  const freeBytes = Number(stats.bavail) * Number(stats.bsize)
  const totalBytes = Number(stats.blocks) * Number(stats.bsize)
  if (!Number.isFinite(freeBytes) || !Number.isFinite(totalBytes) || freeBytes < 0 || totalBytes < 0) return { freeBytes: null, totalBytes: null }
  return { freeBytes: Math.trunc(freeBytes), totalBytes: Math.trunc(totalBytes) }
}

const isDriveRoot = (abs: string): boolean => {
  const resolved = resolve(abs)
  return parse(resolved).root === resolved
}

/** 울타리 안의 가짜 드라이브들. 울타리가 쓸 수 없는 값이면 빈 배열 */
async function sandboxDrives(sandbox: string): Promise<DriveInfo[]> {
  const root = resolve(sandbox)
  if (isDriveRoot(root)) return []
  try {
    const info = await lstat(root)
    if (info.isSymbolicLink() || !info.isDirectory()) return []
  } catch {
    return []
  }
  const space = await withTimeout(statfs(root), DRIVE_PROBE_TIMEOUT_MS).then(spaceOf, () => ({ freeBytes: null, totalBytes: null }))
  const out: DriveInfo[] = [{ id: 'drv_box', label: basename(root) || root, path: root, kind: 'local', target: null, ...space }]
  const seen = new Set<string>(['drv_box'])
  let dirents
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  const extra: DriveInfo[] = []
  for (const dirent of dirents) {
    if (!dirent.isDirectory() || dirent.isSymbolicLink()) continue
    const match = /^(net)?drive-([0-9a-z]+)$/i.exec(dirent.name)
    if (match === null) continue
    const name = (match[2] as string).toLowerCase()
    // 예약 이름은 드라이브로 보지 않습니다(보통 폴더로 훑입니다).
    if (RESERVED_NAMES.has(name)) continue
    const id = `drv_${name}`
    if (seen.has(id)) continue
    seen.add(id)
    extra.push({ id, label: `${name.toUpperCase()}:`, path: join(root, dirent.name), kind: match[1] === undefined ? 'local' : 'network', target: null, ...space })
  }
  extra.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return [...out, ...extra]
}

/** 울타리 안의 가짜 드라이브 폴더 이름인지(drv_box 를 훑을 때 들어가지 않는 폴더) */
export function isSandboxDriveDirName(name: string): boolean {
  const match = /^(?:net)?drive-([0-9a-z]+)$/i.exec(name)
  return match !== null && !RESERVED_NAMES.has((match[1] as string).toLowerCase())
}

/** 드라이브 목록을 내는 함수를 만듭니다. 기억(30초) · 재는 중의 약속 · 쉬는 글자는 이 함수 하나에 묶입니다 */
export function createDriveLister(): DriveLister {
  let cache: { at: number; drives: DriveInfo[] } | null = null
  let inflight: Promise<DriveInfo[]> | null = null
  /** 제때 답하지 않은 글자 → 다시 불러도 되는 때 */
  const cooldown = new Map<string, number>()
  /** 앞선 부름이 아직 돌아오지 않은 글자 */
  const pending = new Set<string>()
  /** 늦게 멀쩡히 답한 부름의 수(재는 도중에 늘었으면 그 목록은 기억하지 않습니다) */
  let wakes = 0

  async function probeLetters(probe: DriveProbe, now: () => number): Promise<DriveInfo[]> {
    const timeoutMs = probe.timeoutMs ?? DRIVE_PROBE_TIMEOUT_MS
    const out: DriveInfo[] = []
    // 하나씩 차례로 봅니다(한꺼번에 재지 않습니다).
    for (const letter of LETTERS) {
      if (pending.has(letter)) continue
      const until = cooldown.get(letter)
      if (until !== undefined) {
        if (now() < until) continue
        cooldown.delete(letter)
      }
      const path = `${letter}:\\`
      /** 제때 답하지 않은 부름: 돌아올 때까지 그 글자를 다시 부르지 않습니다 */
      const guard = <T>(work: Promise<T>): Promise<T> => {
        pending.add(letter)
        let late = false
        const settled = work.finally(() => pending.delete(letter))
        settled.then(
          () => {
            // 늦게라도 멀쩡히 답했습니다: 쉬는 시간을 풀고, 이 글자가 빠진 채 기억해 둔 목록을 버립니다.
            if (!late) return
            cooldown.delete(letter)
            wakes += 1
            cache = null
          },
          // 늦게 돌아온 실패가 잡히지 않은 거절이 되지 않게 합니다.
          () => undefined,
        )
        return withTimeout(settled, timeoutMs).catch((error: unknown) => {
          if (error instanceof ProbeTimeout) {
            late = true
            cooldown.set(letter, now() + DRIVE_COOLDOWN_MS)
          }
          throw error
        })
      }
      let space
      try {
        space = spaceOf(await guard(probe.statfs(path)))
      } catch {
        continue
      }
      let real: string
      try {
        real = await guard(probe.realpath(path))
      } catch {
        continue
      }
      const same = real.replace(/[\\/]+$/, '').toLowerCase() === `${letter}:`.toLowerCase()
      const kind: DriveKind = same ? 'local' : /^[\\/]{2}/.test(real) ? 'network' : 'alias'
      out.push({ id: `drv_${letter.toLowerCase()}`, label: `${letter}:`, path, kind, target: kind === 'alias' ? real : null, ...space })
    }
    return out
  }

  return async function listDrives(input: ListDrivesInput): Promise<DriveInfo[]> {
    const now = (): number => input.nowMs ?? Date.now()
    if (input.cachedOnly === true) return cache === null ? [] : cache.drives
    if (input.fresh !== true && cache !== null && now() - cache.at < DRIVES_CACHE_MS) return cache.drives
    if (inflight !== null) return inflight
    const work = (async (): Promise<DriveInfo[]> => {
      if (input.sandbox !== null) return sandboxDrives(input.sandbox)
      // 시험 러너 안에서 울타리도 가짜 probe 도 없으면 실제 드라이브를 내지 않습니다.
      if (input.probe === undefined && ((input.env ?? process.env).VITEST !== undefined || process.env.VITEST !== undefined)) return []
      if ((input.platform ?? process.platform) !== 'win32') return []
      const probe: DriveProbe = input.probe ?? { statfs: (path) => statfs(path), realpath: (path) => realpath(path) }
      return probeLetters(probe, now)
    })()
    inflight = work
    const wakesBefore = wakes
    try {
      const drives = await work
      // 재는 사이에 늦은 답이 왔으면 이 목록에는 그 글자가 빠져 있습니다: 기억하지 않고 다음 부름이 다시 재게 둡니다.
      cache = wakes === wakesBefore ? { at: now(), drives } : null
      return drives
    } finally {
      inflight = null
    }
  }
}
