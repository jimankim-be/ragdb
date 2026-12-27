/**
 * 일꾼 진입 파일 — worker_threads 로 뜨는 쪽(core 의 worker-protocol.ts 규약).
 *
 * 주 스레드가 이렇게 띄웁니다(runner.ts):
 *
 *     new Worker(이 파일, { execArgv: [...WORKER_EXEC_ARGV], workerData: JobsWorkerBootData })
 *
 * 하는 일
 *   1. workerData 의 데이터 폴더로 자기 연결을 엽니다(주 스레드의 연결을 나눠 쓰지 않습니다).
 *   2. 일꾼 조립 모듈을 불러 처리기를 조립합니다(loadWorkerAssembly). 실패하면 fatal 을 알리고 끝납니다.
 *   3. ready 를 알리고 run 을 기다립니다. run 을 받으면 대기열에서 하나씩 집어 처리기를 부르고 결과를 적습니다.
 *   4. 집을 것이 없으면 처리기·능력이 없어 돌릴 수 없는 줄을 blocked 로 옮기고 idle 을 알립니다.
 *      drain 이면 다음 run 을 기다리고, 아니면 잠깐 쉬었다가 다시 봅니다.
 *   5. heartbeatMs 마다 살아 있음을 알립니다(메시지 + 하던 작업의 빌림 늘리기).
 *   6. stop 을 받으면 하던 작업을 끝내고(멈춤 신호를 켭니다) 연결을 닫고 끝납니다.
 *
 * 이 파일은 Node 가 형식 지우기로 그대로 실행합니다. 시험 도우미를 가져오지 않습니다.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { createIdFactory, type BatchId, type JobId } from '@ragdb/contract'
import {
  JOB_STATUSES,
  dataHomeAt,
  loadWorkerAssembly,
  systemClock,
  toErrorInfo,
  type JobContext,
  type JobOutcome,
  type JobStatus,
  type LeasedJob,
  type MainToWorkerMessage,
  type WorkerAssembly,
  type WorkerBootData,
  type WorkerToMainMessage,
  withProject,
} from '@ragdb/core'
import { openStore, type Store } from '@ragdb/store'
import { QUEUE_INTERNALS, createSqliteJobQueue, projectOfJob } from './queue.ts'
import { clampTimerMs } from './tuning.ts'

/** workerData — 규약의 WorkerBootData 에 이 꾸러미의 조절 값을 더한 것 */
export interface JobsWorkerBootData extends WorkerBootData {
  tuning: {
    leaseMs: number
    heartbeatMs: number
    pollMs: number
    retryBaseMs: number
    retryMaxMs: number
  }
}

const EXECUTOR = 'node' as const

async function main(): Promise<void> {
  const port = parentPort
  if (port === null) throw new Error('일꾼 스레드에서만 돕니다')
  const boot = workerData as JobsWorkerBootData
  const { workerId, scope, tuning } = boot
  const clock = systemClock
  const post = (message: WorkerToMainMessage): void => port.postMessage(message)

  // ── 조립 ──
  let store: Store | null = null
  let assembly: WorkerAssembly
  try {
    store = await openStore(dataHomeAt(boot.homeRoot))
    assembly = await loadWorkerAssembly(boot.assembly, { homeRoot: boot.homeRoot, scope, workerId })
  } catch (error) {
    post({ type: 'fatal', workerId, error: toErrorInfo(error) })
    if (store !== null) await store.close().catch(() => {})
    port.close()
    return
  }
  const queue = createSqliteJobQueue({
    store,
    clock,
    ids: createIdFactory({ now: () => clock.now() }),
    tuning: { leaseMs: tuning.leaseMs, retryBaseMs: tuning.retryBaseMs, retryMaxMs: tuning.retryMaxMs },
  })
  const internals = queue[QUEUE_INTERNALS]
  const kinds = Object.keys(assembly.handlers).filter((kind) => typeof assembly.handlers[kind] === 'function')
  const capabilities = Array.isArray(assembly.capabilities) ? assembly.capabilities.filter((value) => typeof value === 'string') : []

  // ── 상태 ──
  // 메시지 처리기가 바꾸는 값은 한 객체에 둡니다(반복문 안에서 형식이 좁혀져 굳지 않게).
  const state: { mode: { drain: boolean; batchId: BatchId | null } | null; stopping: boolean } = { mode: null, stopping: false }
  let current: { job: LeasedJob; abort: AbortController } | null = null
  let wake: (() => void) | null = null
  let extending = false

  const wakeUp = (): void => {
    const resume = wake
    wake = null
    resume?.()
  }
  /** 메시지가 오거나 ms 가 지날 때까지 쉽니다 */
  const rest = (ms: number | null): Promise<void> =>
    new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | null = null
      wake = () => {
        if (timer !== null) clearTimeout(timer)
        resolve()
      }
      if (ms !== null) timer = setTimeout(wakeUp, clampTimerMs(ms))
    })

  port.on('message', (message: MainToWorkerMessage) => {
    if (message.type === 'run') {
      state.mode = { drain: message.drain, batchId: message.batchId as BatchId | null }
    } else if (message.type === 'stop') {
      state.stopping = true
      current?.abort.abort()
    }
    wakeUp()
  })

  const beat = (): void => {
    post({ type: 'heartbeat', workerId, at: clock.now(), jobId: current?.job.id ?? null })
    // 하던 작업의 빌림을 늘립니다. 빌림을 잃었으면(취소됐거나 다른 일꾼이 집음) 처리기에 멈춤을 알립니다.
    if (current === null || extending) return
    const mine = current
    extending = true
    void queue
      .heartbeat(scope, mine.job.id, workerId, tuning.leaseMs)
      .then((result) => {
        if (result.status === 'failed' && result.error.kind === 'conflict' && current === mine) mine.abort.abort()
      })
      .finally(() => {
        extending = false
      })
  }
  const beatTimer = setInterval(beat, clampTimerMs(tuning.heartbeatMs))

  function checkedOutcome(value: unknown, kind: string): JobOutcome {
    if (typeof value === 'object' && value !== null) {
      const status = (value as { status?: unknown }).status
      if (status === 'done' || status === 'failed' || status === 'blocked') return value as JobOutcome
    }
    return { status: 'failed', error: { kind: 'internal', message: `처리기가 JobOutcome 이 아닌 값을 돌려줬습니다: ${kind}` }, retryable: false }
  }

  async function runJob(job: LeasedJob): Promise<void> {
    const abort = new AbortController()
    if (state.stopping) abort.abort()
    current = { job, abort }
    post({ type: 'job-start', workerId, jobId: job.id, kind: job.kind, attempt: job.attempt, timeoutMs: job.timeoutMs, at: clock.now() })
    // 일꾼은 작업 공간에만 묶여 있습니다. 받을 프로젝트가 적힌 작업은 그 프로젝트의 Scope 로 돌립니다.
    const projectId = projectOfJob(job)
    const context: JobContext = { scope: projectId === null ? scope : withProject(scope, projectId), workerId, signal: abort.signal, heartbeat: beat }
    let outcome: JobOutcome
    try {
      const handler = assembly.handlers[job.kind]
      if (typeof handler !== 'function') throw new Error(`처리기가 없는 작업을 집었습니다: ${job.kind}`)
      outcome = checkedOutcome(await handler(context, job), job.kind)
    } catch (error) {
      // 처리기가 던진 예외는 failed(다시 시도)로 적습니다.
      outcome = { status: 'failed', error: toErrorInfo(error, 'internal'), retryable: true }
    }
    const written = await queue.complete(scope, job.id, workerId, outcome)
    current = null
    let status: JobStatus
    if (written.status === 'ok') status = written.value.status
    else if (written.status === 'failed' && written.error.kind === 'conflict') {
      // 빌림을 잃었습니다(취소됐거나 만료 뒤 다른 일꾼이 집음). 결과는 적히지 않았습니다.
      const actual = written.error.detail?.status
      status = JOB_STATUSES.includes(actual as JobStatus) ? (actual as JobStatus) : 'cancelled'
    } else status = 'leased' // 끝내 적지 못했습니다. 빌림이 만료되면 대기로 돌아갑니다.
    post({ type: 'job-end', workerId, jobId: job.id, status })
  }

  post({ type: 'ready', workerId, kinds, capabilities })

  // ── 대기열 돌기 ──
  let announcedIdle = false
  while (!state.stopping) {
    const mode = state.mode
    if (mode === null) {
      await rest(null)
      continue
    }
    const batchId: BatchId | null = mode.batchId
    const leased = await queue.lease(scope, { workerId, executor: EXECUTOR, capabilities, kinds, limit: 1, leaseMs: tuning.leaseMs, batchId })
    if (leased.status === 'ok' && leased.value.length > 0) {
      announcedIdle = false
      for (const job of leased.value) await runJob(job)
      continue
    }
    if (leased.status === 'ok') {
      // 집을 것이 없습니다. 이 일꾼들이 돌릴 수 없는 줄은 막힘으로 남깁니다(나머지는 계속 돕니다).
      const unrunnable = await internals.blockUnrunnable(scope, { executor: EXECUTOR, kinds, capabilities, batchId })
      if (unrunnable.status === 'ok') {
        for (const row of unrunnable.value.blocked) post({ type: 'job-end', workerId, jobId: row.id as JobId, status: 'blocked' })
        if (unrunnable.value.more) continue
      }
    }
    if (state.stopping) break
    if (mode.drain) {
      // drain: 집을 것이 없으면 idle 을 알리고 다음 run 을 기다립니다. 그 사이에 새 run 이 왔으면 그것을 따릅니다.
      post({ type: 'idle', workerId })
      if (state.mode === mode) state.mode = null
      continue
    }
    if (!announcedIdle) {
      post({ type: 'idle', workerId })
      announcedIdle = true
    }
    await rest(tuning.pollMs)
  }

  // ── 끝 ──
  clearInterval(beatTimer)
  await assembly.close().catch(() => {})
  await store.close().catch(() => {})
  port.close()
}

await main()
