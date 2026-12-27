import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { sql } from 'kysely'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RagdbError, WORKER_EXEC_ARGV } from '@ragdb/core'
import { openDatabase, openSharedDatabase, type SqliteHandle } from './sqlite.ts'
import { createTempHome, type TempHome } from './testing.ts'
import { isBusyError } from './write-tx.ts'

interface CounterDb {
  counter: { id: number; n: number }
  log: { who: string; seq: number }
}

let temp: TempHome
let file: string
const handles: Array<SqliteHandle<CounterDb>> = []

function open(options: { busyTimeoutMs?: number } = {}): SqliteHandle<CounterDb> {
  const handle = openDatabase<CounterDb>(file, options)
  handles.push(handle)
  return handle
}

async function increment(handle: SqliteHandle<CounterDb>, who: string, seq: number, onRetry?: () => void): Promise<void> {
  await handle.write(
    async (trx) => {
      const row = await trx.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
      await trx.insertInto('log').values({ who, seq }).execute()
      await trx.updateTable('counter').set({ n: row.n + 1 }).where('id', '=', 1).execute()
    },
    onRetry === undefined ? {} : { onRetry },
  )
}

interface WorkerDone {
  type: 'done'
  errors: string[]
  retries: number
}

async function startWorker(data: { name: string; count: number; busyTimeoutMs?: number; maxWaitMs?: number }): Promise<{ worker: Worker; done: Promise<WorkerDone> }> {
  // 일꾼은 실행 인자를 명시해 띄웁니다(vitest 안에서도 .ts 일꾼이 떠야 합니다).
  const worker = new Worker(new URL('./write-tx.worker-fixture.ts', import.meta.url), {
    execArgv: [...WORKER_EXEC_ARGV],
    workerData: { file, ...data },
  })
  const done = new Promise<WorkerDone>((resolve, reject) => {
    worker.on('message', (message: { type: string }) => {
      if (message.type === 'done') resolve(message as WorkerDone)
    })
    worker.on('error', reject)
  })
  const [first] = (await Promise.race([once(worker, 'message'), once(worker, 'error').then(([error]) => Promise.reject(error))])) as [{ type: string }]
  expect(first.type).toBe('ready')
  return { worker, done }
}

beforeEach(async () => {
  temp = await createTempHome('ragdb-writetx-')
  file = join(temp.root, 'counter.db')
  const handle = open()
  await handle.write(async (trx) => {
    await sql`create table counter (id integer primary key, n integer not null)`.execute(trx)
    await sql`create table log (who text not null, seq integer not null)`.execute(trx)
    await trx.insertInto('counter').values({ id: 1, n: 0 }).execute()
  })
})

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close()
  await temp.cleanup()
})

describe('쓰기 트랜잭션 도우미', () => {
  it('BEGIN IMMEDIATE 로 열고, 함수가 던지면 되돌립니다', async () => {
    const handle = handles[0] as SqliteHandle<CounterDb>
    await expect(
      handle.write(async (trx) => {
        await trx.updateTable('counter').set({ n: 99 }).where('id', '=', 1).execute()
        throw new Error('일부러 실패')
      }),
    ).rejects.toThrow('일부러 실패')
    const row = await handle.db.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
    expect(row.n).toBe(0)
  })

  it('안에서 또 부르면 새 트랜잭션을 열지 않고 같은 trx 를 씁니다', async () => {
    const handle = handles[0] as SqliteHandle<CounterDb>
    await handle.write(async (outer) => {
      await outer.updateTable('counter').set({ n: 1 }).where('id', '=', 1).execute()
      await handle.write(async (inner) => {
        expect(inner).toBe(outer)
        const row = await inner.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
        expect(row.n).toBe(1)
      })
    })
  })

  it('같은 스레드의 두 연결이 동시에 읽고 쓰는 트랜잭션 1,000번에서 SQLITE_BUSY 가 새지 않습니다', async () => {
    const a = handles[0] as SqliteHandle<CounterDb>
    const b = open()
    const work: Array<Promise<void>> = []
    for (let seq = 0; seq < 500; seq += 1) {
      work.push(increment(a, 'a', seq))
      work.push(increment(b, 'b', seq))
      work.push(b.db.selectFrom('counter').select('n').execute().then(() => undefined))
    }
    const settled = await Promise.allSettled(work)
    const failures = settled.filter((result) => result.status === 'rejected')
    expect(failures).toEqual([])
    const row = await a.db.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
    expect(row.n).toBe(1000)
  })

  it('주 스레드와 일꾼 스레드의 두 연결이 동시에 읽고 쓰는 트랜잭션 1,000번에서 SQLITE_BUSY 가 새지 않습니다', async () => {
    // busy_timeout 을 1밀리초로 줄여 SQLITE_BUSY 가 실제로 나게 하고, 도우미의 다시 시도로 넘기는지 봅니다.
    const main = open({ busyTimeoutMs: 1 })
    const { worker, done } = await startWorker({ name: 'worker', count: 500, busyTimeoutMs: 1 })
    let mainRetries = 0
    const mainErrors: string[] = []
    worker.postMessage({ type: 'go' })
    for (let seq = 0; seq < 500; seq += 1) {
      try {
        await increment(main, 'main', seq, () => (mainRetries += 1))
        await main.db.selectFrom('log').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
      } catch (error) {
        mainErrors.push(String((error as { code?: string }).code ?? error))
      }
    }
    const result = await done
    expect(mainErrors).toEqual([])
    expect(result.errors).toEqual([])
    const row = await main.db.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
    expect(row.n).toBe(1000)
    const logs = await main.db.selectFrom('log').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
    expect(logs.n).toBe(1000)
    // 참고용 출력: 실제로 몇 번 다시 시도했는지
    console.log(`쓰기 트랜잭션 1,000번(주 스레드 500 + 일꾼 500): 다시 시도 주 스레드 ${mainRetries}번, 일꾼 ${result.retries}번`)
  }, 120_000)

  it('다른 연결이 쓰기 잠금을 쥐고 있으면 다시 시도해 끝냅니다', async () => {
    const main = open({ busyTimeoutMs: 1 })
    const { worker, done } = await startWorker({ name: 'worker', count: 1, busyTimeoutMs: 1 })
    await main.write(async (trx) => {
      await trx.updateTable('counter').set({ n: 10 }).where('id', '=', 1).execute()
      worker.postMessage({ type: 'go' })
      await sleep(300)
    })
    const result = await done
    expect(result.errors).toEqual([])
    expect(result.retries).toBeGreaterThan(0)
    const row = await main.db.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
    expect(row.n).toBe(11)
  })

  it('기다릴 수 있는 시간을 넘기면 SQLITE_BUSY 가 아니라 갈래가 busy 인 오류를 냅니다', async () => {
    const main = open({ busyTimeoutMs: 1 })
    const { worker, done } = await startWorker({ name: 'worker', count: 1, busyTimeoutMs: 1, maxWaitMs: 50 })
    await main.write(async (trx) => {
      await trx.updateTable('counter').set({ n: 10 }).where('id', '=', 1).execute()
      worker.postMessage({ type: 'go' })
      await sleep(500)
    })
    const result = await done
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatch(/^busy: /)
  })

  it('isBusyError 는 SQLITE_BUSY 갈래만 가립니다', () => {
    expect(isBusyError(Object.assign(new Error('x'), { code: 'SQLITE_BUSY' }))).toBe(true)
    expect(isBusyError(Object.assign(new Error('x'), { code: 'SQLITE_BUSY_SNAPSHOT' }))).toBe(true)
    expect(isBusyError(Object.assign(new Error('x'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }))).toBe(false)
    expect(isBusyError(new RagdbError('busy', 'x'))).toBe(false)
  })

  it('openSharedDatabase 는 여는 순간에 잠겨 있으면 다시 열고, 다른 오류는 그대로 냅니다', async () => {
    let tries = 0
    const handle = await openSharedDatabase<CounterDb>(file, (path) => {
      tries += 1
      if (tries < 3) throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
      return openDatabase<CounterDb>(path)
    })
    handles.push(handle)
    expect(tries).toBe(3)
    await expect(
      openSharedDatabase<CounterDb>(file, () => {
        throw new RagdbError('not_found', '없음')
      }),
    ).rejects.toMatchObject({ kind: 'not_found' })
  })
})
