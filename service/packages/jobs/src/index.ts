/**
 * @ragdb/jobs — 작업 대기열(SQLite 표 job)과 일꾼. JobQueue · JobRunner 포트의 구현입니다.
 *
 *   createJobQueue({ store, clock, ids })                          표를 다루는 쪽 — queue.ts
 *   createJobRunner({ queue, home, assembly, clock, workers? })    일꾼(worker_threads)을 띄워 대기열을 비우는 쪽 — runner.ts
 *   일꾼 진입 파일                                                  worker-entry.ts (일꾼 조립 모듈을 불러 스스로 조립합니다)
 *
 * 쓰기는 store.write(쓰기 트랜잭션 도우미)만 씁니다. 방언에 묶인 SQL(끝난 줄 정리의 `limit -1 offset`)은 queue.ts 에 있습니다.
 * 자세한 것은 이 꾸러미의 README.md 에 있습니다.
 */
import type { JobQueue, PartInfo } from '@ragdb/core'
import { createSqliteJobQueue, type JobQueueDeps, type SqliteJobQueue } from './queue.ts'
import { createSupervisedJobRunner, type JobRunnerDeps, type SupervisedJobRunner } from './runner.ts'

export const PART: PartInfo = { name: 'jobs', label: '작업 대기열과 일꾼', implemented: true }

export type { JobQueueDeps, LeaseExtras, PendingWork, QueueInternals, SqliteJobQueue, UnrunnableFilter } from './queue.ts'
export { PROJECT_JOB_KINDS, projectOfJob } from './queue.ts'
export type { JobRunnerDeps, RunnerSnapshot, SupervisedJobRunner, WorkerSnapshot } from './runner.ts'
export type { JobsWorkerBootData } from './worker-entry.ts'
export { DEFAULT_QUEUE_TUNING, DEFAULT_RUNNER_TUNING, retryDelayMs, type QueueTuning, type RunnerTuning } from './tuning.ts'

/** 작업 대기열을 만듭니다. 돌려주는 것은 JobQueue 포트를 채운 SqliteJobQueue 입니다 */
export function createJobQueue(deps: JobQueueDeps): SqliteJobQueue {
  return createSqliteJobQueue(deps)
}

/** 일꾼을 돌리는 쪽을 만듭니다. 돌려주는 것은 JobRunner 포트에 snapshot() 을 더한 것입니다 */
export function createJobRunner(deps: JobRunnerDeps): SupervisedJobRunner {
  return createSupervisedJobRunner(deps)
}

/** 포트 형식으로만 받고 싶은 자리에서 쓰는 이름 */
export type { JobQueue }
