/**
 * 끝에서 끝까지(끊김): 처리 도중 프로세스를 끊은 뒤 다시 실행하면 이어서 끝납니다.
 *
 * 명령줄 도구를 실제 자식 프로세스로 띄워 받는 도중에 강제로 끝냅니다(일꾼 스레드도 함께 죽습니다).
 * 그 뒤 같은 명령을 다시 돌리면, 죽은 일꾼이 빌려 간 작업의 빌림이 만료된 뒤(기본 30초) 대기로 돌아가 함께 끝납니다.
 * 포트를 열지 않습니다. 시험 자료(작은 파일 3,000개)와 데이터 폴더는 운영체제 임시 폴더에 만들고 끝나면 지웁니다.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXIT, runCli, type CliIo } from '@ragdb/cli'
import { openStore } from '@ragdb/store'
import { createTempDir, createTempHome, writeBulkTree, type TempDir, type TempHome } from '@ragdb/testkit'

const FILES = 3000
const CLI_ENTRY = fileURLToPath(new URL('../apps/cli/src/main.ts', import.meta.url))

let temp: TempHome
let tree: TempDir
let out: string[]
let err: string[]
let io: CliIo

beforeEach(async () => {
  temp = await createTempHome('ragdb-e2e-resume-')
  tree = createTempDir('ragdb-e2e-bulk-')
  out = []
  err = []
  io = { env: temp.env, out: (line) => out.push(line), err: (line) => err.push(line) }
  expect(await runCli(['init'], io)).toBe(EXIT.ok)
})

afterEach(async () => {
  await temp.cleanup()
  tree.cleanup()
})

interface LedgerState {
  pendingEntries: number
  items: number
  indexed: number
  openJobs: number
  failedJobs: number
  batchStatuses: string[]
}

async function ledgerState(): Promise<LedgerState> {
  const store = await openStore(temp.home)
  try {
    const db = store.db
    const one = (row: { n: number }): number => Number(row.n)
    return {
      pendingEntries: one(await db.selectFrom('batch_entry').select((eb) => eb.fn.countAll<number>().as('n')).where('outcome', '=', 'pending').executeTakeFirstOrThrow()),
      items: one(await db.selectFrom('item').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()),
      indexed: one(await db.selectFrom('derivation').select((eb) => eb.fn.countAll<number>().as('n')).where('kind', '=', 'fts').where('status', '=', 'done').executeTakeFirstOrThrow()),
      openJobs: one(await db.selectFrom('job').select((eb) => eb.fn.countAll<number>().as('n')).where('status', 'in', ['queued', 'leased']).executeTakeFirstOrThrow()),
      failedJobs: one(await db.selectFrom('job').select((eb) => eb.fn.countAll<number>().as('n')).where('status', 'in', ['failed', 'blocked']).executeTakeFirstOrThrow()),
      batchStatuses: (await db.selectFrom('batch').select('status').orderBy('no').execute()).map((row) => row.status),
    }
  } finally {
    await store.close()
  }
}

/** ingest 를 자식 프로세스로 띄우고, 훑기가 끝났다는 줄이 나온 뒤 delayMs 가 지나면 강제로 끝냅니다 */
async function ingestAndKill(path: string, delayMs: number): Promise<{ killed: boolean; output: string }> {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', CLI_ENTRY, 'ingest', path], {
    env: { ...process.env, ...temp.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  })
  let output = ''
  let killed = false
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`훑기가 끝났다는 줄이 나오지 않았습니다: ${output}`)), 90_000)
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.includes('줄을 훑었습니다')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  await sleep(delayMs)
  if (child.exitCode === null) killed = child.kill('SIGKILL')
  await exited
  return { killed, output }
}

describe('처리 도중 끊긴 뒤 이어 하기', () => {
  it('받는 도중 프로세스를 강제로 끝낸 뒤 다시 실행하면 겹치거나 빠진 것 없이 끝납니다', async () => {
    const bulk = writeBulkTree(join(tree.path, '기록'), { count: FILES })

    const first = await ingestAndKill(bulk.root, 1_200)
    expect([first.killed, first.output.includes('줄을 훑었습니다')]).toEqual([true, true])
    const interrupted = await ledgerState()
    // 정말 도중에 끊겼는지: 받을 줄이나 돌 작업이 남아 있어야 합니다
    expect(interrupted.pendingEntries + interrupted.openJobs).toBeGreaterThan(0)
    expect(interrupted.indexed).toBeLessThan(FILES)

    // 다시 실행: 새 묶음이 생기고, 끊긴 묶음의 남은 작업도 함께 끝납니다
    const code = await runCli(['ingest', bulk.root], io)
    expect([code, err.join(' / ')]).toEqual([EXIT.ok, ''])
    expect(out.join('\n')).toMatch(new RegExp(`훑음 ${FILES} = 받음 \\d+ \\+ 이미 있음 \\d+ \\+ 제외 0 \\+ 받지 않음 0`))

    const finished = await ledgerState()
    expect(finished).toEqual({ pendingEntries: 0, items: FILES, indexed: FILES, openJobs: 0, failedJobs: 0, batchStatuses: ['done', 'done'] })

    const store = await openStore(temp.home)
    try {
      // 자료마다 판은 하나, 보관소의 내용 수는 서로 다른 내용의 수
      const revisions = await store.db.selectFrom('item_revision').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
      expect(Number(revisions.n)).toBe(FILES)
      const blobs = await store.db.selectFrom('blob').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
      expect(Number(blobs.n)).toBe(bulk.distinctContents)
      const texts = await store.db.selectFrom('derivation').select((eb) => eb.fn.countAll<number>().as('n')).where('kind', '=', 'text').where('status', '=', 'done').executeTakeFirstOrThrow()
      expect(Number(texts.n)).toBe(bulk.distinctContents)
    } finally {
      await store.close()
    }

    // 모든 파일의 첫 줄에 '기록'이 있습니다
    out.length = 0
    expect(await runCli(['search', '기록', '--limit', '1'], io)).toBe(EXIT.ok)
    expect(out.join('\n')).toContain(`'기록' — ${FILES}건`)
  }, 300_000)
})
