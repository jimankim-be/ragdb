/**
 * 일꾼 조립 모듈의 규약.
 *
 * 일꾼은 worker_threads 이고, 실행 인자를 항상 명시해 띄웁니다:
 *
 *     new Worker(entryUrl, { execArgv: [...WORKER_EXEC_ARGV], workerData: <WorkerBootData> })
 *
 * 함수는 스레드를 넘지 못합니다. 그래서 주 스레드는 처리기 함수가 아니라 **모듈 경로**(WorkerAssemblySpec)를 넘기고,
 * 일꾼이 그 모듈을 스스로 불러 처리기를 조립합니다(loadWorkerAssembly). 일꾼은 자기 연결로 장부를 엽니다.
 *
 *   일꾼 조립 모듈   `assembleWorker`(또는 default)라는 이름으로 AssembleWorker 함수를 내보내는 .ts 파일.
 *                    실제 파일은 apps/server/src/worker-assembly.ts 입니다.
 *   일꾼 진입 파일   packages/jobs 가 가집니다. workerData 를 읽고 loadWorkerAssembly 를 부른 뒤 대기열을 돕니다.
 *
 * 약속:
 *   - 처리기가 없는 종류의 작업은 예외가 아니라 blocked 로 남기고 나머지를 계속 돕니다.
 *   - 일꾼은 HEARTBEAT_INTERVAL_MS 마다 살아 있음을 알립니다(heartbeat 메시지 + JobQueue.heartbeat).
 *   - 주 스레드는 작업별 제한 시간(LeasedJob.timeoutMs)을 넘긴 일꾼을 terminate 하고 새로 띄우며 그 작업의 시도 횟수를 올립니다.
 *   - 처리기는 예상할 수 있는 실패를 예외로 던지지 않고 JobOutcome 으로 돌려줍니다. 던진 예외는 failed(internal, 다시 시도)로 적습니다.
 */
import { pathToFileURL } from 'node:url'
import type { ErrorInfo } from './errors.ts'
import type { JsonObject } from './json.ts'
import type { JobOutcome, JobStatus, LeasedJob } from './ports/job-queue.ts'
import type { Scope } from './scope.ts'

/** 일꾼을 띄울 때 늘 주는 실행 인자(vitest 안에서도 .ts 일꾼이 뜨게 합니다) */
export const WORKER_EXEC_ARGV: readonly string[] = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']

/** 일꾼이 살아 있음을 알리는 간격 */
export const HEARTBEAT_INTERVAL_MS = 2_000
/** 빌림 한 번의 길이. heartbeat 가 이만큼 늦으면 다른 일꾼이 집을 수 있습니다 */
export const DEFAULT_LEASE_MS = 30_000

/** 주 스레드가 일꾼에게 넘기는 '어느 모듈로 조립할지' */
export interface WorkerAssemblySpec {
  /** 일꾼 조립 모듈의 절대 경로 또는 file: 주소 */
  modulePath: string
  /** 내보낸 이름. 기본 'assembleWorker'(없으면 default) */
  exportName?: string
  /** 조립 함수에 그대로 넘기는 값(직렬화할 수 있는 것만) */
  options?: JsonObject
}

/** 일꾼 조립 함수가 받는 것 */
export interface WorkerAssemblyInput {
  /** 데이터 폴더의 뿌리(RAGDB_HOME). 일꾼은 이 경로로 자기 연결을 엽니다 */
  homeRoot: string
  scope: Scope
  workerId: string
  options: JsonObject
}

export interface JobContext {
  scope: Scope
  workerId: string
  /** 멈춤 요청. 오래 걸리는 처리기는 틈틈이 봅니다 */
  signal: AbortSignal
  /** 오래 걸리는 처리기가 직접 살아 있음을 알릴 때 */
  heartbeat(): void
}

/** 작업 종류 하나의 처리기 */
export type JobHandler = (context: JobContext, job: LeasedJob) => Promise<JobOutcome>

/** 일꾼 조립 함수가 돌려주는 것 */
export interface WorkerAssembly {
  /** 작업 종류 → 처리기. 여기에 없는 종류는 blocked 로 남습니다 */
  handlers: Record<string, JobHandler>
  /** 이 일꾼이 가진 능력. 예: 'extractor:pdf' */
  capabilities: string[]
  /** 연결을 닫습니다 */
  close(): Promise<void>
}

export type AssembleWorker = (input: WorkerAssemblyInput) => Promise<WorkerAssembly>

/** new Worker 의 workerData */
export interface WorkerBootData {
  assembly: WorkerAssemblySpec
  homeRoot: string
  scope: Scope
  workerId: string
}

/** 주 스레드 → 일꾼 */
export type MainToWorkerMessage =
  /** 대기열을 돕니다. drain 이 true 면 집을 작업이 없을 때 idle 을 알리고 멈춥니다(CLI 용) */
  | { type: 'run'; drain: boolean; batchId: string | null }
  | { type: 'stop' }

/** 일꾼 → 주 스레드 */
export type WorkerToMainMessage =
  | { type: 'ready'; workerId: string; kinds: string[]; capabilities: string[] }
  | { type: 'heartbeat'; workerId: string; at: number; jobId: string | null }
  | { type: 'job-start'; workerId: string; jobId: string; kind: string; attempt: number; timeoutMs: number; at: number }
  | { type: 'job-end'; workerId: string; jobId: string; status: JobStatus }
  | { type: 'idle'; workerId: string }
  | { type: 'fatal'; workerId: string; error: ErrorInfo }

function toModuleUrl(modulePath: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(modulePath) || modulePath.startsWith('file:') ? modulePath : pathToFileURL(modulePath).href
}

/**
 * 일꾼 조립 모듈을 불러 조립 함수를 부릅니다(일꾼 스레드 안에서 부릅니다).
 * 모듈이 없거나 조립 함수가 없으면 예외를 던집니다 — 이것은 설정 오류라 일꾼이 fatal 로 알립니다.
 */
export async function loadWorkerAssembly(spec: WorkerAssemblySpec, input: Omit<WorkerAssemblyInput, 'options'>): Promise<WorkerAssembly> {
  const loaded = (await import(toModuleUrl(spec.modulePath))) as Record<string, unknown>
  const name = spec.exportName ?? 'assembleWorker'
  const candidate = loaded[name] ?? loaded.default
  if (typeof candidate !== 'function') {
    throw new Error(`일꾼 조립 모듈에 '${name}'(또는 default) 함수가 없습니다: ${spec.modulePath}`)
  }
  const assembly = (await (candidate as AssembleWorker)({ ...input, options: spec.options ?? {} })) as WorkerAssembly
  if (typeof assembly !== 'object' || assembly === null || typeof assembly.handlers !== 'object' || typeof assembly.close !== 'function') {
    throw new Error(`일꾼 조립 함수가 WorkerAssembly 를 돌려주지 않았습니다: ${spec.modulePath}`)
  }
  return assembly
}

/** 처리기가 없는 종류의 작업에 내는 결과 */
export function noHandlerOutcome(kind: string): JobOutcome {
  return { status: 'blocked', reason: `처리기가 없는 작업 종류입니다: ${kind}`, needs: `handler:${kind}` }
}
