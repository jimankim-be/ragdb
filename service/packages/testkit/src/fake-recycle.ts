/**
 * 가짜 휴지통 — 시험이 디스크 정리의 비우기를 진짜 휴지통 없이 돌려 보게 합니다.
 *
 * 진짜 휴지통 모듈(packages/ingest/src/disk/recycle.ts)과 같은 꼴(RecycleBin)을 채웁니다. 다른 프로그램을 띄우지 않습니다.
 * `send` 는 항목마다 실제 경로(realpath)가 울타리 안쪽인지 스스로 보고(아니면 던집니다), 항목을 가짜 휴지통 폴더로 옮긴 뒤
 * `recycled` 를 답합니다. 가짜 휴지통 폴더는 훑는 뿌리 밖 — 울타리 옆의 형제 폴더(`<울타리>-fake-bin`)입니다.
 *
 * `script` 로 항목마다 답을 정할 수 있습니다(실패하는 길을 시험하려고):
 *   'recycled'(기본) · 'not-recyclable' · 'failed:80070020' 따위 · 'timeout' · 'still-there' · 그 밖의 글자  → 손대지 않고 그렇게 답합니다
 *   'gone-unverified'      실제로 옮기고 그렇게 답합니다
 *   'lie-failed'           실제로 옮기고 'failed:80004005' 라 답합니다("실패"라 했는데 사라진 경우)
 *   'half-moved'           폴더 안의 첫 항목 하나만 옮기고 'failed:80004005' 라 답합니다(반만 옮겨진 폴더)
 * `probe` 는 maxBytes · usedBytes 를 줄 수 있고(too-big · bin-full), `holdProbe` 로 붙잡아 둘 수 있습니다.
 *
 * (testkit 은 ingest 를 가져오지 않습니다 — 꼴은 여기에 같은 모양으로 적어 둡니다.)
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { FENCE_ENV, requireFence } from './fenced-server.ts'

export type FakeRecycleItem = { path: string; kind: 'file' | 'dir'; bytes: number; mtimeMs: number | null }
export type FakeRecycleReply = { r: string; pre: number; post: number; detail?: string }
export interface FakeRecycleSession {
  readonly ok: boolean
  readonly why: string
  probe(item: FakeRecycleItem): Promise<FakeRecycleReply>
  send(item: FakeRecycleItem, timeoutMs: number): Promise<FakeRecycleReply>
  close(waitMs?: number): Promise<void>
}

export interface FakeRecycleScript {
  /** 첫 인사가 실패한 세션을 줍니다(why 는 'restricted' · 'not-interactive' · 'script-error' 따위) */
  unavailable?: string
  /** 휴지통의 크기와 이미 쓴 크기(미리 보기가 더해 가며 봅니다) */
  maxBytes?: number
  usedBytes?: number
  /** 항목마다의 미리 보기 답. undefined 를 돌려주면 보통대로 */
  onProbe?(item: FakeRecycleItem): string | undefined
  /** 항목마다의 보내기 답. undefined 를 돌려주면 'recycled' */
  onSend?(item: FakeRecycleItem): string | undefined
  /** 미리 보기를 붙잡아 둡니다(돌려준 약속이 풀릴 때까지) */
  holdProbe?(item: FakeRecycleItem): Promise<void> | undefined
  /** 보내기를 붙잡아 둡니다 */
  holdSend?(item: FakeRecycleItem): Promise<void> | undefined
}

export interface FakeRecycleBin {
  open(): Promise<FakeRecycleSession>
  /** 가짜 휴지통 폴더(울타리 옆) */
  readonly binDir: string
  /** 보내기를 받은 경로(차례대로) · 미리 보기를 받은 경로 */
  readonly sent: string[]
  readonly probed: string[]
  /** 실제로 옮긴 경로 */
  readonly moved: string[]
  /** 연 세션 수 · 닫은 세션 수 */
  opened: number
  closed: number
}

export function createFakeRecycleBin(fenceDir: string, script: FakeRecycleScript = {}): FakeRecycleBin {
  const fence = realpathSync(requireFence(fenceDir))
  const binDir = `${fence}-fake-bin`
  let moves = 0
  /** 그 경로의 실제 경로가 울타리 안쪽일 때만 돌려줍니다. 아니면 던집니다 */
  const inside = (path: string): string => {
    const real = join(realpathSync(dirname(resolve(path))), basename(path))
    if (!real.toLowerCase().startsWith(`${fence.toLowerCase()}${sep}`)) throw new Error(`가짜 휴지통: 울타리 밖의 경로는 옮기지 않습니다: ${path}`)
    return real
  }
  const move = (from: string): void => {
    mkdirSync(binDir, { recursive: true })
    moves += 1
    renameSync(from, join(binDir, `${String(moves).padStart(4, '0')}-${basename(from)}`))
  }
  const bin: FakeRecycleBin = {
    binDir,
    sent: [],
    probed: [],
    moved: [],
    opened: 0,
    closed: 0,
    async open() {
      bin.opened += 1
      let used = script.usedBytes ?? 0
      let open = true
      const dead: FakeRecycleReply = { r: 'trash-unavailable', pre: 0, post: 0 }
      const ok = script.unavailable === undefined
      return {
        ok,
        why: script.unavailable ?? '',
        async probe(item) {
          if (!ok || !open) return dead
          bin.probed.push(item.path)
          await script.holdProbe?.(item)
          const forced = script.onProbe?.(item)
          if (forced !== undefined) return { r: forced, pre: 0, post: 0 }
          if (!existsSync(item.path)) return { r: 'missing', pre: 0, post: 0 }
          if (script.maxBytes !== undefined) {
            if (item.bytes > script.maxBytes) return { r: 'too-big', pre: 0, post: 0 }
            if (used + item.bytes > script.maxBytes) return { r: 'bin-full', pre: 0, post: 0 }
          }
          used += item.bytes
          return { r: 'ok', pre: 0, post: 0 }
        },
        async send(item) {
          if (!ok || !open) return dead
          // 시험 러너 안에서 울타리 변수가 서 있지 않으면 아무것도 옮기지 않습니다.
          if ((process.env[FENCE_ENV] ?? '').trim() === '') throw new Error('가짜 휴지통: 울타리 변수가 없습니다')
          const real = inside(item.path)
          bin.sent.push(item.path)
          await script.holdSend?.(item)
          // 붙잡힌 사이에 세션이 닫혔으면(띄운 프로그램을 끝낸 것과 같습니다) 아무것도 옮기지 않습니다.
          if (!open) return dead
          const answer = script.onSend?.(item) ?? 'recycled'
          if (!existsSync(real)) return { r: 'missing', pre: 0, post: 0 }
          if (answer === 'recycled' || answer === 'gone-unverified' || answer === 'lie-failed') {
            move(real)
            bin.moved.push(item.path)
            if (answer === 'recycled') return { r: 'recycled', pre: 1, post: 1 }
            if (answer === 'gone-unverified') {
              open = false
              return { r: 'gone-unverified', pre: 1, post: 1 }
            }
            return { r: 'failed:80004005', pre: 1, post: 1 }
          }
          if (answer === 'half-moved') {
            const first = readdirSync(real).sort()[0]
            if (first !== undefined) {
              move(join(real, first))
              bin.moved.push(join(item.path, first))
            }
            return { r: 'failed:80004005', pre: 1, post: 1 }
          }
          if (answer === 'timeout') open = false
          return { r: answer, pre: answer === 'not-recyclable' ? 1 : 0, post: 0 }
        },
        async close() {
          if (open || ok) bin.closed += 1
          open = false
        },
      }
    },
  }
  return bin
}

/**
 * 울타리 변수를 세운 채 fn 을 돌리고, 끝나면(던져도) 앞의 값으로 되돌립니다.
 * 비우기를 서비스로 직접 시험할 때 씁니다 — 지우는 함수는 process.env 의 울타리를 보기 때문입니다. 시험 파일이 process.env 를 직접 고치지 않습니다.
 */
export async function withFenceEnv<T>(fence: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  const dir = requireFence(fence)
  const saved = process.env[FENCE_ENV]
  process.env[FENCE_ENV] = dir
  try {
    return await fn()
  } finally {
    if (saved === undefined) delete process.env[FENCE_ENV]
    else process.env[FENCE_ENV] = saved
  }
}

/** 울타리 변수를 값 그대로(검사 없이) 세운 채 fn 을 돌립니다 — 꼴이 틀린 울타리를 거절하는지 보는 시험용. undefined 면 변수를 지웁니다 */
export async function withRawFenceEnv<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const saved = process.env[FENCE_ENV]
  if (value === undefined) delete process.env[FENCE_ENV]
  else process.env[FENCE_ENV] = value
  try {
    return await fn()
  } finally {
    if (saved === undefined) delete process.env[FENCE_ENV]
    else process.env[FENCE_ENV] = saved
  }
}
