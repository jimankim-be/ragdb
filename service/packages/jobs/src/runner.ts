/**
 * 일꾼을 돌리는 쪽 — 주 스레드(JobRunner 포트의 구현).
 *
 *   - 일꾼은 worker_threads 이고 실행 인자를 항상 명시해 띄웁니다(WORKER_EXEC_ARGV). vitest 안에서도 .ts 일꾼이 뜹니다.
 *   - 처리기는 넘기지 않습니다. 일꾼 조립 모듈의 경로(WorkerAssemblySpec)를 넘기고 일꾼이 스스로 조립합니다.
 *   - 일꾼이 job-start 를 알리면 그 작업의 제한 시간(timeoutMs)으로 시계를 겁니다. 넘기면 일꾼을 terminate 하고,
 *     그 작업을 '제한 시간 넘김'으로 적고(시도 한도 안이면 대기로, 닿았으면 failed), 새 일꾼을 띄웁니다.
 *   - 도는 작업의 빌림은 주 스레드가 heartbeatMs 마다 늘립니다. 처리기가 스레드를 붙잡고 있어 일꾼이 스스로
 *     알리지 못해도 빌림이 만료되지 않게 하기 위해서입니다(끝낼지 말지는 제한 시간이 정합니다).
 *   - 일꾼이 뜻밖에 끝나면 하던 작업을 실패(다시 시도)로 적고 새로 띄웁니다. 한 작업도 끝내지 못하고 잇달아 죽으면 포기합니다.
 *
 *   start(scope)   일꾼을 띄워 계속 돌립니다(서버용). 틈틈이 만료된 빌림을 되돌리고 끝난 줄을 정리합니다.
 *   drain(scope)   돌 것이 없어질 때까지 돌리고 돌아옵니다(CLI 용). start 하지 않았으면 일꾼을 띄웠다가 끝낼 때 내립니다.
 *                  두 함수의 scope 에서 쓰는 것은 작업 공간과 사람입니다. 일꾼은 프로젝트에 묶이지 않습니다(어느 프로젝트로
 *                  받는지는 작업 내용에 적혀 있습니다 — queue.ts 의 PROJECT_JOB_KINDS).
 *   stop()         하던 작업이 끝나기를 잠깐 기다렸다가 일꾼을 내립니다. 못 끝낸 작업은 시도 횟수를 세지 않고 대기로 돌립니다.
 *
 * 일꾼이 돌리는 실행 주체는 node 하나입니다. workers 는 그 동시 실행 수입니다.
 * 다른 실행 주체(python · llm · my-claude)의 작업은 집지 않고 대기로 둡니다(drain 도 그것을 기다리지 않습니다).
 */
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import type { BatchId, JobId } from '@ragdb/contract'
import {
  WORKER_EXEC_ARGV,
  failed,
  ok,
  toErrorInfo,
  type Clock,
  type DataHome,
  type DrainSummary,
  type ErrorInfo,
  type JobQueue,
  type JobRunner,
  type MainToWorkerMessage,
  type PortResult,
  type Scope,
  type WorkerAssemblySpec,
  type WorkerToMainMessage,
  withProject,
} from '@ragdb/core'
import { queueInternalsOf } from './queue.ts'
import { DEFAULT_RUNNER_TUNING, clampTimerMs, type RunnerTuning } from './tuning.ts'
import type { JobsWorkerBootData } from './worker-entry.ts'

const WORKER_ENTRY = new URL('./worker-entry.ts', import.meta.url)
const EXECUTOR = 'node' as const

export interface JobRunnerDeps {
  queue: JobQueue
  /** 일꾼은 이 데이터 폴더로 자기 연결을 엽니다 */
  home: DataHome
  /** 일꾼이 스스로 조립할 모듈(apps/server/src/worker-assembly.ts) */
  assembly: WorkerAssemblySpec
  clock: Clock
  /** 일꾼 수(node 실행 주체의 동시 실행 수). 기본 1 */
  workers?: number
  /** 빌림 길이·알림 간격 등. 주지 않은 값은 DEFAULT_RUNNER_TUNING */
  tuning?: Partial<RunnerTuning>
}

export interface WorkerSnapshot {
  workerId: string
  state: 'booting' | 'idle' | 'running' | 'busy' | 'gone'
  /** 지금 돌리는 작업 */
  jobId: string | null
  /** 이 일꾼에게서 받은 살아 있음 알림 수 */
  heartbeats: number
  /** 마지막 알림이 몇 밀리초 전인가. 아직 없으면 null */
  lastHeartbeatAgoMs: number | null
  threadId: number
}

export interface RunnerSnapshot {
  /** start 로 계속 도는 중인가 */
  continuous: boolean
  workers: WorkerSnapshot[]
  /** 지금까지 일꾼을 새로 띄운 횟수(제한 시간 넘김 + 뜻밖의 끝) */
  restarts: number
}

/** 포트에 더해 들여다보는 창을 냅니다(시험과 진단용) */
export interface SupervisedJobRunner extends JobRunner {
  snapshot(): RunnerSnapshot
}

interface RunningJob {
  jobId: JobId
  kind: string
  attempt: number
  timeoutMs: number
  timer: NodeJS.Timeout
}

interface Slot {
  index: number
  workerId: string
  worker: Worker
  /** booting: 조립 중 · idle: 집을 것이 없다고 알림 · running: 대기열을 도는 중(작업 사이) · busy: 작업 중 */
  state: 'booting' | 'idle' | 'running' | 'busy'
  kinds: string[]
  capabilities: string[]
  current: RunningJob | null
  /** 우리가 끝내기로 한 일꾼(뒤에 오는 메시지와 exit 를 뜻밖의 것으로 다루지 않습니다) */
  retired: boolean
  exited: boolean
  exit: Promise<void>
  lastError: ErrorInfo | null
  heartbeats: number
  lastHeartbeatAt: number | null
}

interface Counters {
  done: number
  failed: number
  blocked: number
  restarts: number
}

export function createSupervisedJobRunner(deps: JobRunnerDeps): SupervisedJobRunner {
  const tuning: RunnerTuning = { ...DEFAULT_RUNNER_TUNING, ...deps.tuning }
  const internals = queueInternalsOf(deps.queue)
  const workerCount = Math.max(1, Math.trunc(deps.workers ?? 1))
  const runnerTag = `w${process.pid}-${randomBytes(3).toString('hex')}`

  let slots: Slot[] = []
  let bound: Scope | null = null
  let continuous = false
  /** stop 을 부를 때마다 올라갑니다. 돌던 drain 은 자기 세대가 지났으면 물러납니다 */
  let generation = 0
  let fatal: ErrorInfo | null = null
  let serial = 0
  /** 작업이 시작되거나 끝나거나 일꾼을 새로 띄우면 올라갑니다(drain 이 '진행이 있었나'를 보는 데 씁니다) */
  let progressCount = 0
  let crashStreak = 0
  const counters: Counters = { done: 0, failed: 0, blocked: 0, restarts: 0 }
  let leaseTimer: NodeJS.Timeout | null = null
  let upkeepTimer: NodeJS.Timeout | null = null
  let upkeepRunning = false
  let extending = false
  let lastPruneAt = 0
  let drainTail: Promise<void> = Promise.resolve()
  /** 일꾼을 새로 띄우는 등 뒤에서 도는 일. stop 이 끝나기를 기다립니다 */
  const background = new Set<Promise<void>>()

  const waiters = new Set<() => void>()
  function notify(): void {
    const all = [...waiters]
    waiters.clear()
    for (const resume of all) resume()
  }
  /** 무슨 일이 생기거나 ms 가 지날 때까지 기다립니다 */
  function waitChange(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, clampTimerMs(ms))
      waiters.add(done)
    })
  }
  function track(work: Promise<void>): void {
    const guarded = work.catch(() => {})
    background.add(guarded)
    void guarded.finally(() => background.delete(guarded))
  }

  function send(slot: Slot, message: MainToWorkerMessage): void {
    if (slot.exited || slot.retired) return
    try {
      slot.worker.postMessage(message)
    } catch {
      // 막 끝난 일꾼입니다. exit 처리에 맡깁니다.
    }
  }

  function count(status: string): void {
    if (status === 'done') counters.done += 1
    else if (status === 'failed') counters.failed += 1
    else if (status === 'blocked') counters.blocked += 1
  }

  function spawn(index: number, scope: Scope): Slot {
    serial += 1
    const workerId = `${runnerTag}-${index}-${serial}`
    const boot: JobsWorkerBootData = {
      assembly: deps.assembly,
      homeRoot: deps.home.root,
      scope,
      workerId,
      tuning: { leaseMs: tuning.leaseMs, heartbeatMs: tuning.heartbeatMs, pollMs: tuning.pollMs, retryBaseMs: tuning.retryBaseMs, retryMaxMs: tuning.retryMaxMs },
    }
    // 실행 인자를 항상 명시합니다. 부모가 형식 지우기 없이 떴어도(vitest) .ts 일꾼이 뜹니다.
    const worker = new Worker(WORKER_ENTRY, { execArgv: [...WORKER_EXEC_ARGV], workerData: boot, name: `ragdb-job-worker-${index}` })
    let markExited: () => void = () => {}
    const slot: Slot = {
      index,
      workerId,
      worker,
      state: 'booting',
      kinds: [],
      capabilities: [],
      current: null,
      retired: false,
      exited: false,
      exit: new Promise<void>((resolve) => {
        markExited = resolve
      }),
      lastError: null,
      heartbeats: 0,
      lastHeartbeatAt: null,
    }
    worker.on('message', (message: WorkerToMainMessage) => onMessage(slot, message))
    worker.on('error', (error) => {
      slot.lastError = toErrorInfo(error)
    })
    worker.on('exit', (code) => {
      slot.exited = true
      markExited()
      // 우리가 내린 일꾼(retired 이거나 이미 자리에서 뺀 것)이 아니면 뜻밖의 끝입니다.
      if (!slot.retired && slots[slot.index] === slot) track(onUnexpectedExit(slot, code))
      notify()
    })
    return slot
  }

  function onMessage(slot: Slot, message: WorkerToMainMessage): void {
    if (slot.retired) return
    switch (message.type) {
      case 'ready':
        slot.kinds = message.kinds
        slot.capabilities = message.capabilities
        slot.state = 'idle'
        if (continuous) {
          slot.state = 'running'
          send(slot, { type: 'run', drain: false, batchId: null })
        }
        break
      case 'heartbeat':
        slot.heartbeats += 1
        slot.lastHeartbeatAt = performance.now()
        return // 살아 있음 알림은 '진행'으로 세지 않습니다
      case 'job-start': {
        const job: RunningJob = {
          jobId: message.jobId as JobId,
          kind: message.kind,
          attempt: message.attempt,
          timeoutMs: message.timeoutMs,
          timer: setTimeout(() => track(onDeadline(slot, job)), clampTimerMs(message.timeoutMs)),
        }
        slot.current = job
        slot.state = 'busy'
        progressCount += 1
        break
      }
      case 'job-end':
        if (slot.current !== null && slot.current.jobId === message.jobId) {
          clearTimeout(slot.current.timer)
          slot.current = null
          slot.state = 'running'
          crashStreak = 0
        }
        count(message.status)
        progressCount += 1
        break
      case 'idle':
        slot.state = 'idle'
        break
      case 'fatal':
        // 조립하지 못했습니다(설정 오류). 다시 띄워도 같으므로 포기합니다.
        slot.retired = true
        fatal ??= message.error
        break
    }
    notify()
  }

  /** 끝난 일꾼의 자리에 새 일꾼을 띄웁니다 */
  function replace(slot: Slot, myGeneration: number): void {
    if (generation !== myGeneration || bound === null || fatal !== null) return
    if (slots[slot.index] !== slot) return
    counters.restarts += 1
    slots[slot.index] = spawn(slot.index, bound)
  }

  /** 제한 시간을 넘긴 작업: 일꾼을 끝내고, 작업을 실패(다시 시도)로 적고, 새 일꾼을 띄웁니다 */
  async function onDeadline(slot: Slot, job: RunningJob): Promise<void> {
    if (slot.current !== job || slot.retired || bound === null) return
    const scope = bound
    const myGeneration = generation
    slot.retired = true
    slot.current = null
    await slot.worker.terminate().catch(() => {})
    const written = await deps.queue.complete(scope, job.jobId, slot.workerId, {
      status: 'failed',
      error: { kind: 'timeout', message: `작업이 제한 시간 ${job.timeoutMs}밀리초를 넘겨 일꾼을 끝냈습니다`, detail: { timeoutMs: job.timeoutMs, attempt: job.attempt, kind: job.kind } },
      retryable: true,
    })
    if (written.status === 'ok') count(written.value.status)
    // 끝내려던 사이에 일꾼이 결과를 적었으면(conflict) 그 결과를 셉니다.
    else if (written.status === 'failed' && written.error.kind === 'conflict') count(String(written.error.detail?.status ?? ''))
    progressCount += 1
    replace(slot, myGeneration)
    notify()
  }

  /** 일꾼이 뜻밖에 끝났습니다(처리기가 스레드를 끝냈거나, 잡히지 않은 오류) */
  async function onUnexpectedExit(slot: Slot, code: number): Promise<void> {
    if (bound === null) return
    const scope = bound
    const myGeneration = generation
    slot.retired = true
    const job = slot.current
    slot.current = null
    const detail = slot.lastError?.message ?? `끝 번호 ${code}`
    if (job !== null) {
      clearTimeout(job.timer)
      const written = await deps.queue.complete(scope, job.jobId, slot.workerId, {
        status: 'failed',
        error: { kind: 'internal', message: `일꾼이 작업 도중 끝났습니다(${detail})`, detail: { exitCode: code, attempt: job.attempt, kind: job.kind } },
        retryable: true,
      })
      if (written.status === 'ok') count(written.value.status)
    }
    if (slot.state === 'booting') {
      // 준비되기도 전에 끝났습니다. 다시 띄워도 같을 가능성이 높으므로 포기합니다.
      fatal ??= { kind: 'internal', message: `일꾼이 준비되기 전에 끝났습니다(${detail})` }
    } else {
      crashStreak += 1
      if (crashStreak > tuning.maxCrashRestarts) fatal ??= { kind: 'internal', message: `일꾼이 작업을 끝내지 못하고 ${crashStreak}번 잇달아 끝났습니다(${detail})` }
    }
    progressCount += 1
    replace(slot, myGeneration)
    notify()
  }

  /** 도는 작업의 빌림을 늘립니다 */
  async function extendLeases(): Promise<void> {
    if (extending || bound === null) return
    extending = true
    try {
      const scope = bound
      for (const slot of slots) {
        const job = slot.current
        if (job === null || slot.retired) continue
        await deps.queue.heartbeat(scope, job.jobId, slot.workerId, tuning.leaseMs)
      }
    } finally {
      extending = false
    }
  }

  /** 계속 도는 동안 틈틈이: 만료된 빌림 되돌리기, 끝난 줄 정리 */
  async function upkeep(): Promise<void> {
    if (upkeepRunning || bound === null || !continuous) return
    upkeepRunning = true
    try {
      const scope = bound
      await deps.queue.recoverExpired(scope)
      const now = performance.now()
      if (tuning.pruneKeep !== null && now - lastPruneAt >= 60_000 && slots.every((slot) => slot.state === 'idle')) {
        lastPruneAt = now
        await deps.queue.prune(scope, { keep: tuning.pruneKeep })
      }
    } finally {
      upkeepRunning = false
    }
  }

  /** 같은 일꾼을 나눠 쓸 수 있는가. 프로젝트는 보지 않습니다 */
  function sameScope(a: Scope, b: Scope): boolean {
    return a.workspaceId === b.workspaceId && a.memberId === b.memberId && a.role === b.role
  }

  async function stopWorkers(): Promise<void> {
    if (leaseTimer !== null) clearInterval(leaseTimer)
    if (upkeepTimer !== null) clearInterval(upkeepTimer)
    leaseTimer = null
    upkeepTimer = null
    const scope = bound
    const leaving = slots
    slots = []
    bound = null
    await Promise.all(
      leaving.map(async (slot) => {
        if (!slot.exited && !slot.retired) {
          try {
            slot.worker.postMessage({ type: 'stop' } satisfies MainToWorkerMessage)
          } catch {
            // 이미 끝났습니다.
          }
          // 하던 작업이 끝나기를 잠깐 기다립니다. 이 동안 오는 job-end 는 평소대로 셉니다.
          let graceTimer: NodeJS.Timeout | null = null
          await Promise.race([
            slot.exit,
            new Promise<void>((resolve) => {
              graceTimer = setTimeout(resolve, clampTimerMs(tuning.stopGraceMs))
            }),
          ])
          if (graceTimer !== null) clearTimeout(graceTimer)
        }
        const unfinished = slot.current
        slot.retired = true
        slot.current = null
        if (unfinished !== null) clearTimeout(unfinished.timer)
        if (!slot.exited) await slot.worker.terminate().catch(() => {})
        // 우리가 멈춘 것이므로 시도 횟수를 세지 않고 대기로 돌립니다.
        if (unfinished !== null && scope !== null) await internals.release(scope, unfinished.jobId, slot.workerId)
      }),
    )
    await Promise.all(background)
  }

  /** 일꾼을 (필요하면) 띄우고 모두 준비될 때까지 기다립니다 */
  async function ensureWorkers(scope: Scope, myGeneration: number): Promise<PortResult<void>> {
    if (bound !== null && !sameScope(bound, scope)) {
      if (continuous) return failed('conflict', '다른 작업 공간의 일을 하고 있어 지금은 시작할 수 없습니다')
      await stopWorkers()
    }
    if (bound === null) {
      fatal = null
      crashStreak = 0
      const workerScope = withProject(scope, null)
      bound = workerScope
      slots = Array.from({ length: workerCount }, (_, index) => spawn(index, workerScope))
      leaseTimer = setInterval(() => track(extendLeases()), clampTimerMs(tuning.heartbeatMs))
    }
    const startedAt = performance.now()
    while (slots.some((slot) => slot.state === 'booting')) {
      if (generation !== myGeneration) return failed('conflict', '멈춤 요청으로 일꾼을 띄우다 말았습니다')
      if (fatal !== null) break
      if (performance.now() - startedAt > tuning.bootTimeoutMs) {
        fatal = { kind: 'timeout', message: `일꾼이 ${tuning.bootTimeoutMs}밀리초 안에 준비되지 않았습니다` }
        break
      }
      await waitChange(100)
    }
    if (fatal !== null) {
      const error = fatal
      await stopWorkers()
      return { status: 'failed', error }
    }
    return ok(undefined)
  }

  /** 켤 때 하는 일: 만료된 빌림을 되돌리고, 이 일꾼들이 가진 처리기·능력을 기다리던 막힌 줄을 풉니다 */
  async function prepare(scope: Scope): Promise<PortResult<void>> {
    const recovered = await deps.queue.recoverExpired(scope)
    if (recovered.status === 'failed') return recovered
    const needs = new Set<string>()
    for (const slot of slots) {
      for (const kind of slot.kinds) needs.add(`handler:${kind}`)
      for (const capability of slot.capabilities) needs.add(capability)
    }
    const unblocked = await internals.unblockMany(scope, [...needs])
    if (unblocked.status === 'failed') return unblocked
    return ok(undefined)
  }

  async function start(scope: Scope): Promise<PortResult<void>> {
    const myGeneration = generation
    if (continuous && bound !== null && sameScope(bound, scope)) return ok(undefined)
    const ready = await ensureWorkers(scope, myGeneration)
    if (ready.status !== 'ok') return ready
    const prepared = await prepare(scope)
    if (prepared.status !== 'ok') return prepared
    if (generation !== myGeneration) return failed('conflict', '멈춤 요청으로 시작하지 않았습니다')
    // 함께 부른 다른 start 가 먼저 시작했습니다(틈틈이 도는 시계를 두 번 걸지 않습니다).
    if (continuous) return ok(undefined)
    continuous = true
    for (const slot of slots) {
      if (slot.state === 'idle') {
        slot.state = 'running'
        send(slot, { type: 'run', drain: false, batchId: null })
      }
    }
    upkeepTimer = setInterval(() => track(upkeep()), clampTimerMs(Math.max(tuning.leaseMs / 2, tuning.pollMs)))
    return ok(undefined)
  }

  async function drainOnce(scope: Scope, batchId: BatchId | null): Promise<PortResult<DrainSummary>> {
    const startedAt = performance.now()
    const myGeneration = generation
    const base: Counters = { ...counters }
    const stopped = (): PortResult<DrainSummary> => failed('conflict', '멈춤 요청으로 끝까지 돌리지 못했습니다')

    const ready = await ensureWorkers(scope, myGeneration)
    if (ready.status !== 'ok') return ready
    const prepared = await prepare(scope)
    if (prepared.status !== 'ok') return prepared

    let seenProgress = progressCount
    let lastProgressAt = performance.now()
    /** 집을 것이 남았다는데 일꾼이 빈손으로 돌아온 횟수(잇달아) */
    let emptyRounds = 0
    let outcome: PortResult<DrainSummary> | null = null
    while (outcome === null) {
      if (generation !== myGeneration) return stopped()
      if (fatal !== null) {
        outcome = { status: 'failed', error: fatal }
        break
      }
      if (progressCount !== seenProgress) {
        seenProgress = progressCount
        lastProgressAt = performance.now()
        emptyRounds = 0
      }
      const idle = slots.filter((slot) => slot.state === 'idle' && !slot.retired && !slot.exited)
      const allIdle = slots.length > 0 && idle.length === slots.length
      if (idle.length === 0 && !continuous) {
        // 모두 일하는 중입니다(또는 새로 뜨는 중). 무슨 일이 생길 때까지 기다립니다.
        await waitChange(tuning.pollMs)
        continue
      }

      // 장부에 돌 것이 남았는지 봅니다(끝났는지는 일꾼의 말이 아니라 표가 정합니다).
      const pending = await internals.pendingWork(scope, { executor: EXECUTOR, batchId })
      if (generation !== myGeneration) return stopped()
      if (pending.status !== 'ok') {
        outcome = pending
        break
      }
      const { ready: readyCount, waiting, leased, nextRunAfter } = pending.value
      if (readyCount === 0 && waiting === 0 && leased === 0) {
        outcome = ok({ done: 0, failed: 0, blocked: 0, restarts: 0, elapsedMs: 0 })
        break
      }
      if (readyCount === 0) {
        if (allIdle || continuous) lastProgressAt = performance.now()
        if (waiting > 0 && nextRunAfter !== null) {
          // 다시 시도를 기다리는 줄이 있습니다. 그 시각까지만 쉽니다.
          await waitChange(Math.min(Math.max(nextRunAfter - deps.clock.now(), 5), tuning.pollMs))
        } else {
          // 누군가 빌려 간 줄만 남았습니다. 우리 일꾼이 모두 쉬는데도 남았으면 다른 프로세스나 사라진 일꾼의 것이므로,
          // 만료되면 되돌려 이어 갑니다.
          if (allIdle) await deps.queue.recoverExpired(scope)
          await waitChange(tuning.pollMs)
        }
        continue
      }
      if (performance.now() - lastProgressAt > tuning.stallMs) {
        outcome = failed('timeout', `집을 수 있는 작업이 ${readyCount}건 남았지만 ${tuning.stallMs}밀리초 동안 진행이 없었습니다`)
        break
      }
      // 집을 것이 있습니다. 쉬는 일꾼만 깨웁니다(계속 도는 중이면 일꾼이 스스로 봅니다).
      // 쉬는 일꾼을 까닭 없이 깨우지 않아야 '모두 쉼'을 볼 수 있습니다.
      if (!continuous) {
        // 모두 쉬는데 집을 것이 남았다면 일꾼이 빈손으로 돌아온 것입니다(장부가 잠깐 잠겼을 수 있습니다). 거듭되면 쉬어 갑니다.
        if (allIdle) {
          emptyRounds += 1
          if (emptyRounds > 2) await sleep(tuning.pollMs)
        }
        for (const slot of idle) {
          if (slot.state !== 'idle' || slot.retired || slot.exited) continue
          slot.state = 'running'
          send(slot, { type: 'run', drain: true, batchId })
        }
      }
      await waitChange(tuning.pollMs)
    }

    if (!continuous) await stopWorkers()
    if (outcome.status !== 'ok') return outcome
    if (tuning.pruneKeep !== null) await deps.queue.prune(scope, { keep: tuning.pruneKeep })
    return ok({
      done: counters.done - base.done,
      failed: counters.failed - base.failed,
      blocked: counters.blocked - base.blocked,
      restarts: counters.restarts - base.restarts,
      elapsedMs: Math.round(performance.now() - startedAt),
    })
  }

  async function drain(scope: Scope, options: { batchId?: BatchId } = {}): Promise<PortResult<DrainSummary>> {
    // drain 은 한 번에 하나만 돕니다(뒤에 부른 것은 앞의 것이 끝난 뒤 자기 차례를 돕니다).
    const previous = drainTail
    let release: () => void = () => {}
    drainTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await drainOnce(scope, options.batchId ?? null)
    } catch (error) {
      if (!continuous) await stopWorkers().catch(() => {})
      return { status: 'failed', error: toErrorInfo(error) }
    } finally {
      release()
    }
  }

  async function stop(): Promise<void> {
    generation += 1
    continuous = false
    notify()
    await stopWorkers()
  }

  function snapshot(): RunnerSnapshot {
    const now = performance.now()
    return {
      continuous,
      restarts: counters.restarts,
      workers: slots.map((slot) => ({
        workerId: slot.workerId,
        state: slot.exited || slot.retired ? 'gone' : slot.state,
        jobId: slot.current?.jobId ?? null,
        heartbeats: slot.heartbeats,
        lastHeartbeatAgoMs: slot.lastHeartbeatAt === null ? null : Math.round(now - slot.lastHeartbeatAt),
        threadId: slot.worker.threadId,
      })),
    }
  }

  return { start, drain, stop, snapshot }
}
