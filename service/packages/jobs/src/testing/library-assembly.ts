/**
 * 시험용 일꾼 조립 모듈 — 가상의 도서관 대출 관리 시스템의 가짜 처리기들입니다(시험 전용).
 *
 * 일꾼 스레드가 Node 의 형식 지우기로 이 파일을 그대로 불러 assembleWorker 를 부릅니다.
 * 시험은 WorkerAssemblySpec.options 로 조절합니다:
 *
 *     { logDir: '<임시 폴더>',                 처리기가 실행 기록을 적는 폴더(일꾼마다 파일 하나)
 *       kinds?: ['loan_checkout', ...],        등록할 처리기(주지 않으면 전부)
 *       capabilities?: ['extractor:hwp'] }     이 일꾼이 가졌다고 알릴 능력
 *
 * 실행 기록은 한 줄에 `<작업 ID>\t<종류>\t<시도>` 입니다. 처리기가 실제로 몇 번 불렸는지 시험이 셉니다.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isMainThread, threadId } from 'node:worker_threads'
import { dataHomeAt, type AssembleWorker, type JobHandler, type JobOutcome, type JsonObject, type NewJob } from '@ragdb/core'
import { openStore, type Store } from '@ragdb/store'

function numberOf(payload: JsonObject, key: string, fallback: number): number {
  const value = payload[key]
  return typeof value === 'number' ? value : fallback
}

/** 스레드를 붙잡고 기다립니다(동기). 처리기가 사건 순환을 막는 경우를 흉내 냅니다 */
function busyWait(ms: number): void {
  const until = performance.now() + ms
  while (performance.now() < until) {
    // 일부러 비워 둡니다.
  }
}

export const assembleWorker: AssembleWorker = async (input) => {
  const logDir = typeof input.options.logDir === 'string' ? input.options.logDir : null
  const wanted = Array.isArray(input.options.kinds) ? input.options.kinds.filter((kind): kind is string => typeof kind === 'string') : null
  const capabilities = Array.isArray(input.options.capabilities) ? input.options.capabilities.filter((value): value is string => typeof value === 'string') : []
  if (logDir !== null) mkdirSync(logDir, { recursive: true })
  const logFile = logDir === null ? null : join(logDir, `ran-${input.workerId}.log`)
  const record = (jobId: string, kind: string, attempt: number): void => {
    if (logFile !== null) appendFileSync(logFile, `${jobId}\t${kind}\t${attempt}\n`)
  }

  let ledger: Store | null = null

  const all: Record<string, JobHandler> = {
    /** 대출 처리: 기록을 남기고 끝납니다. sleepMs 를 주면 그만큼 쉽니다 */
    loan_checkout: async (context, job) => {
      record(job.id, job.kind, job.attempt)
      const sleepMs = numberOf(job.payload, 'sleepMs', 0)
      if (sleepMs > 0) await sleep(sleepMs)
      return { status: 'done', result: { memberNo: job.payload.memberNo ?? null, workerId: context.workerId, attempt: job.attempt } }
    },

    /** 연체료 계산: failUntilAttempt 번째 시도까지 실패합니다. throws 면 예외를 던집니다 */
    late_fee_calc: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      if (job.attempt <= numberOf(job.payload, 'failUntilAttempt', 0)) {
        if (job.payload.throws === true) throw new Error('연체료 규칙(late_fee_rule)을 읽지 못했습니다')
        return { status: 'failed', error: { kind: 'external', message: '연체료 규칙(late_fee_rule)을 읽지 못했습니다' }, retryable: job.payload.retryable !== false }
      }
      return { status: 'done', result: { lateFee: 100 * numberOf(job.payload, 'overdueDays', 1), attempt: job.attempt } }
    },

    /** 연체 훑기: 끝나지 않습니다(무한 루프). 제한 시간으로만 끝납니다 */
    overdue_scan: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      for (;;) {
        // 일부러 끝나지 않습니다.
      }
    },

    /** 반납 처리(느림): ms 만큼 걸립니다. sync 면 스레드를 붙잡습니다 */
    return_slow: async (context, job) => {
      record(job.id, job.kind, job.attempt)
      const ms = numberOf(job.payload, 'ms', 100)
      if (job.payload.sync === true) busyWait(ms)
      else await sleep(ms)
      return { status: 'done', result: { workerId: context.workerId, attempt: job.attempt, aborted: context.signal.aborted } }
    },

    /** 예약 알림: 이어서 넣을 작업(next)을 돌려줍니다 */
    reserve_notice: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      const next = Array.isArray(job.payload.next) ? (job.payload.next as unknown as NewJob[]) : []
      return { status: 'done', result: { queuedNext: next.length }, next }
    },

    /** 회원 등급 계산: crashUntilAttempt 번째 시도까지 일꾼 스레드를 끝내 버립니다 */
    member_grade_crash: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      if (job.attempt <= numberOf(job.payload, 'crashUntilAttempt', 1)) process.exit(3)
      return { status: 'done', result: { memberGrade: 'gold', attempt: job.attempt } }
    },

    /** 장부를 쥐고 멈춤: 자기 연결로 쓰기 트랜잭션을 연 채 끝나지 않습니다 */
    hold_ledger_forever: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      ledger ??= await openStore(dataHomeAt(input.homeRoot))
      await ledger.write(async (trx) => {
        await trx.updateTable('workspace').set({ name: '쓰다가 멈춘 이름' }).where('id', '=', input.scope.workspaceId).execute()
        for (;;) {
          // 쓰기 잠금을 쥔 채 끝나지 않습니다.
        }
      })
      return { status: 'done' }
    },

    /** 대출 신청서 읽기: 능력(extractor:hwp)이 있어야 집히는 작업의 처리기 */
    loan_form_read: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      return { status: 'done', result: { read: true } }
    },

    /** 처리기가 스스로 막힘을 돌려주는 경우 */
    reserve_blocked: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      return { status: 'blocked', reason: '예약 알림을 보낼 능력이 없습니다', needs: 'notifier:reserve' }
    },

    /** 멈춤 신호가 켜질 때까지 기다립니다(최대 ms) */
    return_wait_signal: async (context, job) => {
      record(job.id, job.kind, job.attempt)
      const until = performance.now() + numberOf(job.payload, 'ms', 5_000)
      while (!context.signal.aborted && performance.now() < until) await sleep(20)
      return { status: 'done', result: { aborted: context.signal.aborted } }
    },

    /** JobOutcome 이 아닌 값을 돌려주는 잘못된 처리기 */
    loan_bad_outcome: async (_context, job) => {
      record(job.id, job.kind, job.attempt)
      return '끝' as unknown as JobOutcome
    },

    /** 받을 프로젝트를 가지고 다니는 종류: 처리기가 받은 프로젝트를 돌려주고 payload.next 를 잇습니다. failUntilAttempt 까지 실패합니다 */
    receive_files: async (context, job) => {
      record(job.id, job.kind, job.attempt)
      if (job.attempt <= numberOf(job.payload, 'failUntilAttempt', 0)) return { status: 'failed', error: { kind: 'external', message: '대출 대장을 읽지 못했습니다' }, retryable: true }
      const next = Array.isArray(job.payload.next) ? (job.payload.next as unknown as NewJob[]) : []
      return { status: 'done', result: { projectId: context.scope.projectId }, next }
    },
    expand_archive: async (context) => ({ status: 'done', result: { projectId: context.scope.projectId } }),
    drift_sync: async (context) => ({ status: 'done', result: { projectId: context.scope.projectId } }),

    /** 일꾼이 어떻게 떴는지 알려 줍니다 */
    env_probe: async (context) => ({
      status: 'done',
      result: {
        execArgv: [...process.execArgv],
        isMainThread,
        threadId,
        assemblyFile: import.meta.url,
        workerId: context.workerId,
      },
    }),
  }

  const handlers: Record<string, JobHandler> = {}
  for (const [kind, handler] of Object.entries(all)) {
    if (wanted === null || wanted.includes(kind)) handlers[kind] = handler
  }

  return {
    handlers,
    capabilities,
    close: async () => {
      if (ledger !== null) await ledger.close()
    },
  }
}
