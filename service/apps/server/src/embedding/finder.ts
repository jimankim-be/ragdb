/**
 * finder — 찾기 일꾼 스레드(finder-entry.ts)의 손잡이.
 *
 *   뜨기      첫 요청 때 띄우고, 쉬면 내립니다. 다음 요청 때 다시 띄웁니다.
 *   기다림    답을 기다리는 동안만 프로세스를 붙듭니다(ref). 늘 놓아 두면 명령줄이 답을 받기 전에 끝나고, 늘 붙들면 끝나지 않습니다.
 *   한도      늦으면 일꾼을 끝내고 실패로 답합니다.
 *   죽음      기다리던 요청이 모두 실패로 끝나고 다음 요청이 다시 띄웁니다. 1분에 세 번 죽으면 1분 쉽니다.
 *
 * 던지지 않습니다. 일꾼이 답하지 못한 것은 모두 { ok: false, code: 'finder' } 입니다.
 */
import { Worker } from 'node:worker_threads'
import { WORKER_EXEC_ARGV } from '@ragdb/core'
import type { FinderCall, FinderErrorCode, FinderOp, FinderReply, FinderRequest, FinderValues } from './finder-protocol.ts'

export interface FinderLimits {
  /** 이만큼 쉬면 내립니다 */
  idleMs: number
  /** 요청 하나의 한도 */
  askMs: number
  /** 글을 서로 견주는 요청(near · near-text · near-categories · near-docs)의 한도 */
  nearMs: number
  /** 닫으라고 한 뒤 기다리는 시간 */
  closeMs: number
  /** deathWindowMs 안에 deaths 번 죽으면 restMs 동안 띄우지 않습니다 */
  deaths: number
  deathWindowMs: number
  restMs: number
}

export const FINDER_LIMITS: FinderLimits = { idleMs: 10 * 60_000, askMs: 30_000, nearMs: 120_000, closeMs: 2_000, deaths: 3, deathWindowMs: 60_000, restMs: 60_000 }

export type FinderAnswer<O extends FinderOp> = { ok: true; value: FinderValues[O] } | { ok: false; code: FinderErrorCode | 'finder' }

export interface FinderOptions {
  homeRoot: string
  limits?: Partial<FinderLimits>
  /** 일꾼 파일. 시험이 바꿔 끼웁니다 */
  entry?: URL
}

export interface Finder {
  /** quiet 는 '쉰 시간'을 되돌리지 않는 부름입니다(저절로 되풀이하는 것) */
  ask<C extends FinderCall>(call: C, options?: { quiet?: boolean }): Promise<FinderAnswer<C['op']>>
  close(): Promise<void>
}

interface Waiting {
  settle(answer: FinderAnswer<FinderOp>): void
  timer: NodeJS.Timeout
}

interface Running {
  worker: Worker
  waiting: Map<number, Waiting>
  idle: NodeJS.Timeout | null
  /** 우리가 끝낸 것이면 죽음으로 세지 않습니다 */
  retired: boolean
  exited: Promise<void>
}

const LOST: FinderAnswer<never> = { ok: false, code: 'finder' }

export function createFinder(options: FinderOptions): Finder {
  const limits: FinderLimits = { ...FINDER_LIMITS, ...options.limits }
  const entry = options.entry ?? new URL('./finder-entry.ts', import.meta.url)
  let current: Running | null = null
  let closed = false
  let nextId = 1
  let deaths: number[] = []
  let restUntil = 0
  /** 끝나는 중인 일꾼. 닫을 때 모두 기다립니다(남아 있으면 파일을 지울 수 없습니다) */
  const leaving = new Set<Promise<void>>()

  function died(): void {
    const now = performance.now()
    deaths = [...deaths.filter((at) => now - at < limits.deathWindowMs), now]
    if (deaths.length < limits.deaths) return
    deaths = []
    restUntil = now + limits.restMs
  }

  function settleAll(run: Running): void {
    for (const one of run.waiting.values()) {
      clearTimeout(one.timer)
      one.settle(LOST)
    }
    run.waiting.clear()
  }

  function forget(run: Running): void {
    if (run.idle !== null) clearTimeout(run.idle)
    run.idle = null
    if (current === run) current = null
  }

  /** 곱게 내립니다. 제때 끝나지 않으면 끊습니다 */
  function retire(run: Running): void {
    run.retired = true
    forget(run)
    run.worker.ref()
    const timer = setTimeout(() => void run.worker.terminate(), limits.closeMs)
    run.worker.postMessage({ id: 0, op: 'close' } satisfies FinderRequest)
    void run.exited.then(() => clearTimeout(timer))
  }

  function armIdle(run: Running): void {
    if (run.idle !== null) clearTimeout(run.idle)
    run.idle = setTimeout(() => {
      if (run.waiting.size > 0) armIdle(run)
      else retire(run)
    }, limits.idleMs)
    run.idle.unref()
  }

  function start(): Running {
    const worker = new Worker(entry, { execArgv: [...WORKER_EXEC_ARGV], workerData: { homeRoot: options.homeRoot } })
    const run: Running = { worker, waiting: new Map(), idle: null, retired: false, exited: new Promise((resolve) => worker.once('exit', () => resolve())) }
    worker.unref()
    worker.on('message', (reply: FinderReply) => {
      const one = run.waiting.get(reply.id)
      if (one === undefined) return
      clearTimeout(one.timer)
      run.waiting.delete(reply.id)
      if (run.waiting.size === 0 && !run.retired) worker.unref()
      one.settle(reply.ok ? { ok: true, value: reply.value } : { ok: false, code: reply.code })
    })
    // 오류의 글에는 경로가 들어 있을 수 있어 이름만 남깁니다. 뒤이어 exit 이 옵니다.
    worker.on('error', (error) => console.error(`찾기 일꾼이 멈췄습니다(${error instanceof Error ? error.name : 'Error'}). 다음 요청 때 다시 띄웁니다.`))
    worker.on('exit', () => {
      if (!run.retired) died()
      forget(run)
      settleAll(run)
    })
    leaving.add(run.exited)
    void run.exited.then(() => leaving.delete(run.exited))
    armIdle(run)
    return run
  }

  /** 답이 늦은 일꾼을 끊습니다. 함께 기다리던 요청도 실패로 끝납니다 */
  function kill(run: Running): void {
    if (!run.retired) died()
    run.retired = true
    forget(run)
    settleAll(run)
    void run.worker.terminate()
  }

  return {
    async ask<C extends FinderCall>(call: C, asked: { quiet?: boolean } = {}): Promise<FinderAnswer<C['op']>> {
      if (closed || performance.now() < restUntil) return LOST
      current ??= start()
      const run = current
      const id = nextId
      nextId += 1
      const answer = await new Promise<FinderAnswer<FinderOp>>((resolve) => {
        if (run.waiting.size === 0) run.worker.ref()
        // 이 타이머는 놓지 않습니다(unref 하지 않음). 답이 오지 않아도 부른 쪽이 끝을 봅니다.
        const timer = setTimeout(() => kill(run), call.op.startsWith('near') ? limits.nearMs : limits.askMs)
        run.waiting.set(id, { settle: resolve, timer })
        run.worker.postMessage({ ...call, id } satisfies FinderRequest)
      })
      if (asked.quiet !== true && current === run) armIdle(run)
      return answer as FinderAnswer<C['op']>
    },

    async close() {
      closed = true
      if (current !== null) retire(current)
      await Promise.all(leaving)
    },
  }
}
