/**
 * 쓰기 트랜잭션 동시성 시험의 일꾼(시험 전용). 자기 연결로 같은 파일을 열어 읽고 씁니다.
 * `new Worker(이 파일, { execArgv: ['--experimental-strip-types'] })` 로 띄웁니다.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { openDatabase } from './sqlite.ts'

interface CounterDb {
  counter: { id: number; n: number }
  log: { who: string; seq: number }
}

interface Boot {
  file: string
  name: string
  count: number
  busyTimeoutMs?: number
  maxWaitMs?: number
}

const boot = workerData as Boot
const port = parentPort
if (port === null) throw new Error('일꾼 스레드에서만 돕니다')

const handle = openDatabase<CounterDb>(boot.file, { busyTimeoutMs: boot.busyTimeoutMs })

port.on('message', (message: { type: string }) => {
  if (message.type !== 'go') return
  void (async () => {
    const errors: string[] = []
    let retries = 0
    for (let seq = 0; seq < boot.count; seq += 1) {
      try {
        await handle.write(
          async (trx) => {
            const row = await trx.selectFrom('counter').select('n').where('id', '=', 1).executeTakeFirstOrThrow()
            await trx.insertInto('log').values({ who: boot.name, seq }).execute()
            await trx.updateTable('counter').set({ n: row.n + 1 }).where('id', '=', 1).execute()
          },
          { maxWaitMs: boot.maxWaitMs, onRetry: () => (retries += 1) },
        )
        // 트랜잭션 밖의 읽기도 섞습니다.
        await handle.db.selectFrom('log').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
      } catch (error) {
        const e = error as { kind?: string; code?: string; message?: string }
        errors.push(`${e.kind ?? e.code ?? 'error'}: ${e.message ?? String(error)}`)
      }
    }
    await handle.close()
    port.postMessage({ type: 'done', errors, retries })
  })()
})

port.postMessage({ type: 'ready' })
