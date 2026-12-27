/**
 * 조립 지점 — 꾸러미의 구현을 한데 이어 Services 를 만듭니다. 서버와 명령줄 도구가 같은 조립을 씁니다.
 *
 *     const services = await assembleServices({ init: true })   // RAGDB_HOME(없으면 <홈>/.ragdb)
 *     try { ... } finally { await services.close() }
 *
 * 뒤 꾸러미는 자기 폴더의 create* 함수만 채웁니다. create* 의 인자 모양을 바꿀 때만
 * 이 파일을 고칩니다.
 */
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createBlobStore, PART as BLOBSTORE_PART } from '@ragdb/blobstore'
import { createIdFactory, type IdFactory } from '@ragdb/contract'
import {
  failed,
  resolveDataHome,
  systemClock,
  type AuthContext,
  type BlobStore,
  type Clock,
  type Closeable,
  type DataHome,
  type Embedder,
  type Extractor,
  type Ingest,
  type ItemQueries,
  type JobQueue,
  type JobRunner,
  type PartInfo,
  type PortResult,
  type Scope,
  type SearchIndex,
  type WorkerAssemblySpec,
} from '@ragdb/core'
import { createExtractor, PART as EXTRACT_PART } from '@ragdb/extract'
import { createIngest, PART as INGEST_PART } from '@ragdb/ingest'
import { createJobQueue, createJobRunner, PART as JOBS_PART } from '@ragdb/jobs'
import { createItemQueries, PART as QUERIES_PART } from '@ragdb/queries'
import { createSearchIndex, PART as SEARCH_PART } from '@ragdb/search'
import { createLocalAuth, initStore, openStore, type FirstRunResult, type Store } from '@ragdb/store'
import { createEgressGate } from './egress.ts'
import { createEmbedderPort } from './embedding/port.ts'
import { createEmbedding } from './embedding/service.ts'

export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 5273

/** 뒤 꾸러미의 부품 표지(구현됐는지). doctor 와 /api/v1/status 가 읽습니다 */
export const PARTS: readonly PartInfo[] = [BLOBSTORE_PART, INGEST_PART, JOBS_PART, EXTRACT_PART, SEARCH_PART, QUERIES_PART]

/** 일꾼 조립 모듈의 기본 자리 */
export const DEFAULT_WORKER_ASSEMBLY: WorkerAssemblySpec = {
  modulePath: fileURLToPath(new URL('./worker-assembly.ts', import.meta.url)),
  exportName: 'assembleWorker',
}

export interface Services {
  home: DataHome
  store: Store
  clock: Clock
  ids: IdFactory
  auth: AuthContext
  blobStore: BlobStore
  ingest: Ingest
  jobs: { queue: JobQueue; runner: JobRunner }
  extractor: Extractor
  search: SearchIndex & Closeable
  embedder: Embedder
  queries: ItemQueries
  parts: readonly PartInfo[]
  /** init 으로 열었을 때의 첫 실행 결과 */
  firstRun: FirstRunResult | null
  /** 일꾼을 멈추고 연결을 닫습니다 */
  close(): Promise<void>
}

/**
 * 요청이 넣은 작업을 돌릴 일꾼을 띄웁니다(이미 돌고 있으면 그대로 둡니다). 라우트는 runner.start 대신 이것을 부릅니다.
 * 일꾼 쪽의 실패 글은 개발자의 말이라 화면에 내지 않습니다. 서버의 창에만 남기고 사람이 할 일을 적은 글로 바꿉니다.
 */
export async function startWorkers(services: Pick<Services, 'jobs'>, scope: Scope): Promise<PortResult<void>> {
  const started = await services.jobs.runner.start(scope)
  if (started.status !== 'failed') return started
  console.error(`일꾼을 띄우지 못했습니다(${started.error.kind}): ${started.error.message}`)
  return failed(started.error.kind, WORKERS_NOT_STARTED)
}

export const WORKERS_NOT_STARTED = '맡긴 일을 시작하지 못했습니다. 맡긴 일은 남아 있으니 서버를 다시 켜면 이어서 합니다.'

export interface AssembleOptions {
  /** 데이터 폴더. 없으면 환경 변수 RAGDB_HOME, 그것도 없으면 <사용자 홈>/.ragdb */
  home?: DataHome
  env?: Record<string, string | undefined>
  clock?: Clock
  ids?: IdFactory
  /** true 면 장부가 없을 때 만들고 첫 실행 씨앗을 넣습니다. false(기본)면 장부가 없을 때 not_found 오류 */
  init?: boolean
  workerAssembly?: WorkerAssemblySpec
  /** 일꾼 수. 없으면 환경 변수 RAGDB_WORKERS, 그것도 없으면 defaultWorkerCount() */
  workers?: number
}

export const WORKERS_ENV = 'RAGDB_WORKERS'
export const MAX_DEFAULT_WORKERS = 4

/** 기본 일꾼 수: 코어 수 - 1 (1 이상 MAX_DEFAULT_WORKERS 이하). 주 스레드 몫으로 하나를 남깁니다 */
export function defaultWorkerCount(): number {
  return Math.min(MAX_DEFAULT_WORKERS, Math.max(1, availableParallelism() - 1))
}

function workerCountOf(options: AssembleOptions, env: Record<string, string | undefined>): number {
  if (options.workers !== undefined) return Math.max(1, Math.trunc(options.workers))
  const fromEnv = Number(env[WORKERS_ENV])
  if (Number.isInteger(fromEnv) && fromEnv >= 1 && fromEnv <= 64) return fromEnv
  return defaultWorkerCount()
}

export async function assembleServices(options: AssembleOptions = {}): Promise<Services> {
  const env = options.env ?? process.env
  const home = options.home ?? resolveDataHome(env)
  const clock = options.clock ?? systemClock
  const ids = options.ids ?? createIdFactory({ now: () => clock.now() })

  let store: Store
  let firstRun: FirstRunResult | null = null
  if (options.init === true) {
    const initialized = await initStore(home, { clock, ids })
    store = initialized.store
    firstRun = initialized.firstRun
  } else {
    store = await openStore(home)
  }

  const blobStore = createBlobStore({ home })
  const ingest = createIngest({ store, blobStore, clock, ids })
  const queue = createJobQueue({ store, clock, ids })
  const runner = createJobRunner({ queue, home, assembly: options.workerAssembly ?? DEFAULT_WORKER_ASSEMBLY, clock, workers: workerCountOf(options, env) })
  const extractor = createExtractor({ store, blobStore, home, clock, ids })
  const search = createSearchIndex({ store, home, extractor, clock, ids })
  const queries = createItemQueries({ store, clock })
  // 임베딩(뜻으로 찾기): 기본은 꺼져 있습니다. 설정은 장부에, 벡터는 vectors.db 에 있습니다(embedding/service.ts).
  const embedding = createEmbedding({ store, home, extractor, clock, env, gate: createEgressGate({ store, clock }) })
  await embedding.refreshInfo()

  let closed = false
  return {
    home,
    store,
    clock,
    ids,
    auth: createLocalAuth(store),
    blobStore,
    ingest,
    jobs: { queue, runner },
    extractor,
    search,
    embedder: createEmbedderPort(embedding),
    queries,
    parts: PARTS,
    firstRun,
    async close(): Promise<void> {
      if (closed) return
      closed = true
      await runner.stop()
      await search.close()
      await embedding.close()
      await store.close()
    },
  }
}
