/**
 * 쓰기 트랜잭션 도우미.
 *
 *     await withWriteTx(store, async (trx) => { ...trx 로만 읽고 씁니다... })
 *     await store.write(async (trx) => { ... })          // 같은 것
 *
 * 하는 일: `BEGIN IMMEDIATE` → 함수 → `COMMIT`. 함수가 예외를 던지면 `ROLLBACK` 하고 그 예외를 그대로 던집니다.
 * 다른 연결(다른 스레드·프로세스)이 쓰는 중이라 SQLITE_BUSY 가 나면 처음부터 다시 합니다
 * (처음 25밀리초는 곧바로, 그 뒤로는 5~200밀리초씩 쉬어 가며, 모두 합쳐 maxWaitMs 까지).
 * ingest · jobs · extract · search 의 쓰기는 이것만 씁니다.
 *
 * 지킬 것
 *   - 함수 안에서는 넘겨받은 trx 만 씁니다. 바깥의 `store.db` 를 쓰면 연결 하나를 서로 기다려 멈춥니다(교착).
 *   - 함수는 다시 불릴 수 있습니다. 파일 쓰기 같은 바깥 일은 트랜잭션 밖에서 하거나, 다시 해도 같은 결과가 되게 합니다.
 *   - 함수 안에서 withWriteTx 를 또 부르면(같은 장부) 새 트랜잭션을 열지 않고 지금 trx 를 그대로 넘깁니다.
 *   - 트랜잭션은 짧게 씁니다. 해시 계산이나 파일 읽기를 트랜잭션 안에서 하지 않습니다.
 *
 * 동시성의 세 겹
 *   1. 연결 하나 안에서는 kysely 가 한 번에 하나만 돌립니다.
 *   2. 같은 스레드의 여러 연결(같은 파일)은 이 모듈의 대기 줄로 차례를 세웁니다. better-sqlite3 는 동기라
 *      busy_timeout 으로 기다리면 그 동안 같은 스레드의 다른 트랜잭션이 끝날 수 없기 때문입니다.
 *   3. 다른 스레드·프로세스의 연결과는 여기서 다시 시도하며 차례를 맞춥니다. 잠금을 잡는 순간(begin immediate)에는
 *      SQLite 의 busy_timeout 을 쓰지 않습니다(sqlite.ts 의 ImmediateSqliteDriver 설명).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { RagdbError } from '@ragdb/core'
import type { Kysely, Transaction } from 'kysely'

export interface WriteTxOptions {
  /** SQLITE_BUSY 가 이어질 때 다시 시도하며 기다리는 최대 시간(밀리초). 기본 30초. 넘기면 RagdbError('busy') */
  maxWaitMs?: number
  /** SQLITE_BUSY 로 다시 시도할 때마다 불립니다(시험과 측정용) */
  onRetry?: (attempt: number) => void
}

export interface WriteTarget<DB> {
  db: Kysely<DB>
  /** 대기 줄의 열쇠(같은 파일이면 같은 열쇠) */
  lockKey: string
}

export const DEFAULT_WRITE_MAX_WAIT_MS = 30_000

const BUSY_CODES = new Set(['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_BUSY_RECOVERY', 'SQLITE_BUSY_TIMEOUT', 'SQLITE_LOCKED', 'SQLITE_LOCKED_SHAREDCACHE'])

/** SQLite 가 '지금은 잠겨 있다'고 알린 오류인지 */
export function isBusyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && BUSY_CODES.has(code)) return true
  // node:sqlite 는 code 가 ERR_SQLITE_ERROR 이고 errcode 에 번호가 있습니다(5: BUSY, 6: LOCKED).
  const errcode = (error as { errcode?: unknown }).errcode
  return typeof errcode === 'number' && ((errcode & 0xff) === 5 || (errcode & 0xff) === 6)
}

// 같은 스레드 안의 대기 줄(파일마다 하나).
const tails = new Map<string, Promise<void>>()

async function acquire(key: string): Promise<() => void> {
  const previous = tails.get(key) ?? Promise.resolve()
  let release: () => void = () => {}
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => mine)
  tails.set(key, tail)
  await previous
  return () => {
    release()
    if (tails.get(key) === tail) tails.delete(key)
  }
}

// 지금 비동기 흐름에서 열려 있는 쓰기 트랜잭션(장부별).
const active = new AsyncLocalStorage<Map<string, unknown>>()

/** 다시 시도 사이의 쉬는 시간: 5, 10, 20, … 최대 200밀리초 */
function backoffMs(attempt: number): number {
  return Math.min(5 * 2 ** Math.min(attempt, 6), 200)
}

/**
 * 처음 이만큼(밀리초)은 타이머 없이 곧바로 다시 시도합니다(사건 순환에 한 번 양보한 뒤).
 * 다른 연결의 쓰기 트랜잭션은 보통 1밀리초 안에 끝나는데, 타이머로 쉬면 운영체제의 단위(Windows 에서 약 15밀리초)만큼
 * 늦게 깨어납니다. 이 시간이 지나도 잠겨 있으면 backoffMs 로 쉬어 가며 기다립니다.
 */
const SPIN_MS = 25

function yieldOnce(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

export async function withWriteTx<DB, T>(
  target: WriteTarget<DB>,
  fn: (trx: Transaction<DB>) => Promise<T>,
  options: WriteTxOptions = {},
): Promise<T> {
  const open = active.getStore()
  const current = open?.get(target.lockKey)
  if (current !== undefined) return fn(current as Transaction<DB>)

  const maxWaitMs = options.maxWaitMs ?? DEFAULT_WRITE_MAX_WAIT_MS
  const startedAt = performance.now()
  const release = await acquire(target.lockKey)
  let spinUntil: number | null = null
  let slept = 0
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        // 방언의 beginTransaction 이 `begin immediate` 를 보냅니다(sqlite.ts).
        return await target.db.transaction().execute((trx) => {
          const next = new Map(open ?? [])
          next.set(target.lockKey, trx)
          return active.run(next, () => fn(trx))
        })
      } catch (error) {
        if (!isBusyError(error)) throw error
        const waited = performance.now() - startedAt
        if (waited >= maxWaitMs) {
          throw new RagdbError('busy', `장부가 잠겨 있어 쓰지 못했습니다(${Math.round(waited)}밀리초 동안 ${attempt + 1}번 시도)`, {
            cause: error,
            detail: { attempts: attempt + 1, waitedMs: Math.round(waited) },
          })
        }
        options.onRetry?.(attempt + 1)
        if (spinUntil === null) spinUntil = performance.now() + SPIN_MS
        if (performance.now() < spinUntil) await yieldOnce()
        else {
          await sleep(backoffMs(slept))
          slept += 1
        }
      }
    }
  } finally {
    release()
  }
}
